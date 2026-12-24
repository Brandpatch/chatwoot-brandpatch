# frozen_string_literal: true

module Custom
  module Voice
    class CallRouter
      # Namespace for the reservation lock. Postgres keeps the two-argument
      # advisory lock space separate from the one-argument one, which is the
      # form DataImports::Importer uses, so these cannot collide. The value is
      # arbitrary and fixed: "VOIC" read as ASCII.
      RESERVATION_LOCK_NAMESPACE = 0x564F4943

      # language is always an explicit argument, never read off the inbox or
      # the account: the caller decides what to filter by. An outbound call
      # (the auto-dialer, PR #84) has no language to speak of, and passing
      # nothing here — rather than this router reaching for a language on
      # its own — is what keeps that call from inheriting a filter that was
      # never meant for it.
      def initialize(inbox:, exclude_agent_ids: [], preferred_agent_id: nil, language: nil)
        @inbox = inbox
        @exclude_agent_ids = Array(exclude_agent_ids).compact
        @preferred_agent_id = preferred_agent_id
        @language = language
      end

      # Advisory only. The actual reservation still checks presence and the
      # supervisor's pause under the account lock after the caller chooses.
      def handoff_wait_reason
        return 'paused' if inbox.account.reload.brandpatch_inbound_calls_paused?

        'busy' unless eligible_agents.exists?
      end

      # Picks an agent and writes the reservation onto the call in the same
      # breath, which next_agent on its own cannot do.
      #
      # Occupancy is read from current_ring_agent_id, and every caller used to
      # choose first and write afterwards. Two calls arriving together both read
      # before either had written, so both walked away with the same person:
      # measured over 45 days, 101 overlapping turns across 25 agents, and 82 of
      # them under one second apart — many at exactly 0,0 s, which is the
      # signature of a race and not of a rule. 48 left one of the two turns as a
      # missed call against an agent who could not have taken it, 4,67% of every
      # missed turn in the period.
      #
      # The lock is per account, not per inbox, because occupancy is: one pair
      # of ears however many inboxes somebody belongs to. It is the transaction
      # flavour, so it is released on commit and on rollback alike and cannot be
      # leaked onto a pooled connection.
      #
      # The call row also serializes a manual pickup against delayed timeouts.
      # A stale caller must do *nothing*, including leaving the new turn's
      # timer alone. nil instead means we tried but nobody could take the call.
      def reserve_for!(call, mode: :waiting, outcome: nil, join_check: nil)
        resume = mode == :resume
        previous = outcome && call.current_ring_agent_id
        Custom::Call.transaction do
          lock_account_reservations!
          call.lock!
          next :stale unless current_turn?(call, previous, resume)
          next :stale unless valid_pickup?(call, join_check)

          agent = next_agent
          next :stale if join_check && call.remaining_queue_seconds <= 0

          join_check&.release!
          commit_turn!(call, agent, mode, outcome, join_check)
          agent
        end
      end

      # Raised with the reason the dialer may not place a call right now, which
      # the API hands back to the caller as is.
      DialerUnavailable = Class.new(StandardError)

      # The auto-dialer's way in: picks a free agent and yields it, so the caller
      # creates the call inside the same transaction and under the same account
      # lock reserve_for! takes. The new call is active and carries the agent in
      # accepted_by_agent_id, which is exactly what occupied_agent_ids reads, so
      # the agent is busy for inbound routing and for the next dialer request
      # from the moment this commits — not from the moment their browser joins.
      #
      # Inbound comes first. A caller already waiting in the queue would go on
      # waiting while the dialer handed the free agent to somebody who had not
      # asked to talk to us, so the dialer stands down until the queue is empty.
      # The pause stops it too: it is the supervisors taking the team off the
      # phones, whichever direction the call would go.
      #
      # Nothing here dials. The customer is only called once the agent is in the
      # conference, so whoever picks up always finds somebody there.
      def reserve_for_dialer!
        Custom::Call.transaction do
          lock_account_reservations!
          raise DialerUnavailable, 'paused' if inbox.account.brandpatch_inbound_calls_paused?
          raise DialerUnavailable, 'inbound_waiting' if inbound_waiting?

          agents = eligible_agents.where.not(id: agents_in_wrap_up_ids)
          raise DialerUnavailable, 'no_agent_available' if agents.empty?

          yield round_robin_pick(agents)
        end
      end

      # Who takes a conversation whose caller left before anyone was rung: the
      # online member who was last given one of these the longest ago. Ringing
      # rotates on answered calls, which an abandoned one never adds to, so
      # reusing it would hand every one of them to the same agent. Nothing is
      # reserved, and an agent already on a call still qualifies: this is a call
      # to return later, not one being offered now. Nobody when the account has
      # paused inbound calls, which leaves the conversation for the team by
      # design (see next_agent).
      def follow_up_agent
        return if inbox.account.brandpatch_inbound_calls_paused?

        agents = inbox.members.where(id: online_agent_ids - training_paused_ids)
        return if agents.empty?

        last_given_at = Custom::Call.where(account_id: inbox.account_id)
                                    .where("calls.meta->>'follow_up_agent_id' IS NOT NULL")
                                    .group(Arel.sql("calls.meta->>'follow_up_agent_id'")).maximum(:created_at)
        agents.min_by { |agent| last_given_at[agent.id.to_s] || Time.zone.at(0) }
      end

      private

      # The dialer would otherwise hand an agent the next lead the moment their
      # last call ends: a run of voicemails, each hung up within seconds, kept
      # agents joining call after call with no time to note or breathe. Only the
      # dialer waits; an inbound caller is still offered to them straight away.
      DIALER_WRAP_UP = 20.seconds

      def agents_in_wrap_up_ids
        Custom::Call.where(account_id: inbox.account_id).where.not(accepted_by_agent_id: nil)
                    .where("(meta->>'ended_at')::bigint > ?", DIALER_WRAP_UP.ago.to_i)
                    .distinct.pluck(:accepted_by_agent_id)
      end

      # Account-wide, like occupancy: a caller queued on any voice inbox is one
      # that any of these agents might be offered.
      # A caller still in the language menu is not waiting for an agent yet:
      # nobody can be rung until they pick (see Custom::Call#routing_deferred?).
      def inbound_waiting?
        Custom::Call.incoming.where(account_id: inbox.account_id, status: 'ringing', current_ring_agent_id: nil)
                    .exists?(["meta->>'routing_deferred' IS DISTINCT FROM 'true'"])
      end

      # Private since the reservation fix: picking without claiming under the
      # same lock is what the race was, so reserve_for! is the only way in.
      #
      # A preferred agent only ever jumps the queue: they still have to be
      # online, free and a member of the inbox, so a caller never waits on
      # somebody who cannot pick up. Whoever asks for one decides what earns
      # the preference; here it is only honoured when it is also eligible.
      #
      # The account-wide pause is answered here rather than in eligible_agents
      # because every reservation comes through here, so a paused account cannot
      # be reached by adding a fourth caller. See Custom::Concerns::Account.
      #
      # Returning nobody is the whole pause feature: the call is already built
      # and its conversation already exists by this point, so it stays in the
      # inbox unassigned for the team to answer by message, waits out max_wait,
      # and ends as an unattended call of the inbox with no turn opened against
      # any agent.
      def next_agent
        return nil if inbox.account.brandpatch_inbound_calls_paused?

        agents = eligible_agents
        return nil if agents.empty?

        preferred = preferred_agent_id && agents.find { |agent| agent.id == preferred_agent_id }
        preferred || round_robin_pick(agents)
      end

      def lock_account_reservations!
        Custom::Call.connection.execute(
          "SELECT pg_advisory_xact_lock(#{RESERVATION_LOCK_NAMESPACE}, #{inbox.account_id.to_i})"
        )
        # The inbox may have loaded its account before waiting for the lock.
        # Respect a supervisor's pause or resume committed in the meantime.
        inbox.account.reload
      end

      def current_turn?(call, previous, resume)
        call.incoming? && call.ringing? && call.current_ring_agent_id == previous && call.routing_deferred?.present? == resume && !call.ai_active?
      end

      def valid_pickup?(call, join_check)
        join_check ? join_check.current? : call.accepted_by_agent_id.nil?
      end

      # Arm before assignment and browser notifications, which can fail
      # independently. A queue wake with no free agent keeps its old timer.
      def commit_turn!(call, agent, mode, outcome, join_check)
        previous = call.current_ring_agent_id
        write_turn!(call, agent, mode == :resume, previous, outcome) if mode == :resume || agent || previous || join_check
        schedule_timeout!(call, agent, mode, outcome)
      end

      def schedule_timeout!(call, agent, mode, outcome)
        return unless agent || mode != :waiting || outcome

        delay = inbox.channel.ring_timeout_seconds
        delay = [delay, call.remaining_queue_seconds].min if call.meta.dig('ai', 'wait_limit_seconds')
        CallRingTimeoutJob.set(wait: [delay, 0].max.seconds).perform_later(call.id, agent&.id)
      end

      # Commit the claim and its evidence together. Only leaving the AI
      # starts a new wait budget. Retries and escalation never reset it.
      def write_turn!(call, agent, resume, previous, outcome)
        meta = call.meta.dup
        meta['routing_deferred'] = false if resume
        meta['queued_at'] = Time.current.to_i if resume && call.ai?
        # Availability can change between the prompt and reservation, or
        # after a missed ring. Never restart the clock on a later attempt.
        if !agent && call.ai? && meta['queued_at'] && !meta.dig('ai', 'wait_limit_seconds')
          limit = [Custom::Voice::AiHandoff::SHORT_WAIT_SECONDS, inbox.channel.max_wait_seconds].min
          meta['ai'] = meta['ai'].merge('wait_limit_seconds' => limit)
        end
        meta['rang_agent_ids'] = previously_rung(call) | [agent.id] if agent
        call.update!(current_ring_agent_id: agent&.id, meta: meta)
        RingAttemptTracker.close!(call, outcome, agent_id: previous) if previous
        RingAttemptTracker.open!(call, agent.id) if agent
      end

      def previously_rung(call)
        Array(call.meta['rang_agent_ids']).map(&:to_i)
      end

      attr_reader :inbox, :exclude_agent_ids, :preferred_agent_id, :language

      # The language filter is a preference, not a hard requirement: with
      # nobody online who speaks it, the call still has to ring somebody
      # rather than sit unanswered over a language mismatch. This runs
      # inside reserve_for!'s own lock (called from next_agent, under
      # lock_account_reservations!), the same one that fixed the
      # simultaneous-calls race in October — filtering here, rather than
      # picking the language-aware agent outside that lock, is what keeps
      # that fix intact.
      def eligible_agents
        base = inbox.members
                    .where(id: online_agent_ids)
                    .where.not(id: exclude_agent_ids + occupied_agent_ids + training_paused_ids)
        return base if language.blank?

        speaking = base.where(id: speaking_user_ids)
        speaking.exists? ? speaking : base
      end

      # Out of every turn, the dialer's included, until they pass their exam.
      def training_paused_ids
        inbox.account.brandpatch_training_paused_ids
      end

      # ::AccountUser, not AccountUser: this class lives under Custom::, where
      # a bare reference resolves to the Custom::AccountUser prepend module
      # instead of the real model — the same trap as the belongs_to calls in
      # Custom::Concerns::AccountUser. Caught by actually running this in dev,
      # not by reading the code.
      def speaking_user_ids
        ::AccountUser.where(account_id: inbox.account_id)
                     .where('brandpatch_voice_languages @> ARRAY[?]::text[]', language)
                     .select(:user_id)
      end

      # users.availability is vestigial and reads 'online' for everyone; the real
      # per-account status lives in Redis, same source core round-robin uses.
      def online_agent_ids
        statuses = ::OnlineStatusTracker.get_available_users(inbox.account_id)
        statuses.select { |_id, status| status == 'online' }.keys.map(&:to_i)
      end

      # Being on a call is a property of the agent, not of the inbox — one pair
      # of ears however many inboxes they belong to. Scoped per inbox, a call
      # arriving on inbox B rang an agent already talking on inbox A, and
      # answering it re-initialized the Twilio Device (which is per inbox and
      # destroys the previous one), dropping the first caller mid-sentence.
      #
      # `active` here is the call's own state — ringing or in_progress, the same
      # two the previous version named one by one. Reading the scope rather than
      # the statuses also covers the agent who has claimed a call that is still
      # filed as ringing: when they claimed it from the conversation the turn
      # belongs to somebody else, so current_ring_agent_id alone misses them.
      def occupied_agent_ids
        live_calls = Custom::Call.active.where(account_id: inbox.account_id)

        accepted = live_calls.where.not(accepted_by_agent_id: nil).pluck(:accepted_by_agent_id)
        being_rung = live_calls.where.not(current_ring_agent_id: nil).pluck(:current_ring_agent_id)

        (accepted + being_rung).uniq
      end

      # Fairness has to be measured over the agent's whole workload, which spans
      # every voice inbox they belong to. Scoped per inbox, an agent who had
      # just taken a call elsewhere looked like the one longest idle here and
      # was picked first, so the router preferred exactly the agent who was
      # already busy.
      def round_robin_pick(agents)
        agent_ids = agents.pluck(:id)

        last_answered_at = Custom::Call
          .where(account_id: inbox.account_id, accepted_by_agent_id: agent_ids)
          .where.not(started_at: nil)
          .group(:accepted_by_agent_id)
          .maximum(:started_at)

        sorted_id = agent_ids.min_by { |id| last_answered_at[id] || Time.at(0) }
        agents.find { |a| a.id == sorted_id }
      end
    end
  end
end
