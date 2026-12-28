# frozen_string_literal: true

module Custom
  class Call < ApplicationRecord
    self.table_name = 'calls'

    STATUSES = %w[ringing in_progress completed no_answer failed rejected].freeze
    TERMINAL_STATUSES = %w[completed no_answer failed rejected].freeze

    # Who hung up on a call that was connected. Only these two endings are a
    # person: a ring that timed out or a carrier failure is already spelled out
    # by the status, and has nobody to name. Declining is not an ending either
    # — the router hands the call to the next agent and the caller waits on, so
    # a decline always ends later by one of these. It stays per turn, in
    # call_ring_attempts.outcome, the only place a call with several turns can
    # record a different answer for each agent.
    AGENT_HANGUP = 'agent_hangup'
    CALLER_HANGUP = 'caller_hangup'

    # Why an outbound call never connected, as far as the agent needs to care.
    #
    # Only the endings that change what they do next earn a name: fix the
    # number, try later, or ask somebody to look at the account. Twilio has
    # dozens of codes and translating all of them would be a table nobody reads
    # and everybody has to maintain, so the rest fall to UNREACHABLE, which at
    # least does not claim something untrue.
    INVALID_NUMBER = 'invalid_number'
    UNREACHABLE_NUMBER = 'unreachable_number'
    LINE_BUSY = 'line_busy'
    CALL_BLOCKED = 'call_blocked'
    DESTINATION_NOT_ALLOWED = 'destination_not_allowed'
    CARRIER_REJECTED = 'carrier_rejected'
    UNREACHABLE = 'unreachable'

    # Twilio's own codes, grouped by what the agent should do about them.
    # Documented at twilio.com/docs/api/errors; the mapping is deliberately
    # partial, and anything missing lands on UNREACHABLE with the raw code kept
    # in meta so an unmapped ending can be diagnosed without digging through
    # logs.
    FAILURE_REASON_BY_CODE = {
      # The number does not exist or is not assigned to anyone.
      '21217' => UNREACHABLE_NUMBER,
      '21214' => UNREACHABLE_NUMBER,
      '13224' => UNREACHABLE_NUMBER,
      # Malformed, or not a number Twilio can dial at all.
      '21211' => INVALID_NUMBER,
      '13223' => INVALID_NUMBER,
      # The carrier or Twilio refused to place it.
      '13225' => CARRIER_REJECTED,
      '32009' => CARRIER_REJECTED,
      # Blocked on purpose, by Twilio or by the recipient.
      '13226' => CALL_BLOCKED,
      '21610' => CALL_BLOCKED,
      # The account cannot call that destination: geo permissions or no funds.
      '21215' => DESTINATION_NOT_ALLOWED,
      '20003' => DESTINATION_NOT_ALLOWED
      # LINE_BUSY has no code here on purpose: Twilio reports a busy line as a
      # call status, not as an error, so it never arrives with one. The name
      # exists for the day that changes, or for a provider that does send it.
    }.freeze
    DISPLAY_DIRECTION = { 'incoming' => 'inbound', 'outgoing' => 'outbound' }.freeze
    DEFAULT_STUN_URL = 'stun:stun.l.google.com:19302'.freeze

    store_accessor :meta, :conference_sid, :twilio_conference_sid, :recording_sid,
                   :parent_call_sid, :initiated_at, :ended_at, :accepted_broadcast_at,
                   :conversation_created, :conversation_had_human_owner, :failure_reason, :provider_error_code,
                   :routing_deferred, :language, :caller_id, :dialer

    enum :provider, { twilio: 0, whatsapp: 1 }
    enum :direction, { incoming: 0, outgoing: 1 }

    belongs_to :account
    belongs_to :inbox
    # Explicit ::Conversation because this class lives under Custom::, where a
    # bare Conversation now resolves to the Custom::Conversation prepend module
    # and Rails refuses it as an association target. Same trap as the other
    # prepend modules under this namespace.
    belongs_to :conversation, class_name: '::Conversation'
    belongs_to :contact
    belongs_to :message, class_name: '::Message', optional: true, inverse_of: :custom_call
    belongs_to :accepted_by_agent, class_name: 'User', optional: true
    belongs_to :current_ring_agent, class_name: 'User', optional: true

    has_one_attached :recording
    # What the voice AI recorded of the call, before the agents. Named apart from
    # :recording, which is the conference's, and from anything Enterprise uses.
    has_one_attached :brandpatch_ai_recording

    validates :provider_call_id, presence: true
    validates :provider, presence: true
    validates :direction, presence: true
    validates :status, presence: true, inclusion: { in: STATUSES }

    # Whether an agent was actually on the call. Neither column says so alone: a
    # caller who hangs up while it rings lands on 'completed' with no agent, and
    # finalize_call! stamps accepted_by_agent_id when an agent declines, so that
    # column by itself credits a rejection as an answer. The reports and the
    # call list share this definition so their figures agree.
    # Keep the click actor for audit, but don't credit a reviewed transfer
    # that never recorded an agent joining the caller.
    NO_MISSED_HANDOFF_SQL = "(calls.meta #>> '{ai,handoff_outcome}') IS DISTINCT FROM 'unconfirmed'"
    ANSWERED_SQL = "calls.accepted_by_agent_id IS NOT NULL AND calls.status <> 'rejected' AND #{NO_MISSED_HANDOFF_SQL}".freeze

    scope :answered,                 -> { where(ANSWERED_SQL) }
    scope :unanswered,               -> { where.not(ANSWERED_SQL) }
    scope :active,                   -> { where.not(status: TERMINAL_STATUSES) }
    scope :by_conference_sid,        ->(sid) { where("meta->>'conference_sid' = ?", sid) }
    scope :by_twilio_conference_sid, ->(sid) { where("meta->>'twilio_conference_sid' = ?", sid) }

    # Keep the filters and the labels in kind_for aligned. A provider can
    # close the call before the AI report arrives. Silence is not a resolution.
    AI_RESOLVED_RESULT = 'resuelta'
    AI_CALLER_HUNG_UP = 'colgo_cliente'
    scope :ai_ended_alone, -> { incoming.where("calls.meta->'ai'->>'status' = 'ended'").where(accepted_by_agent_id: nil) }
    scope :ai_resolved,    -> { ai_ended_alone.where("calls.meta->'ai'->>'resultado' = ?", AI_RESOLVED_RESULT) }
    scope :ai_abandoned,   -> { ai_ended_alone.where("calls.meta->'ai'->>'resultado' = ?", AI_CALLER_HUNG_UP) }
    scope :ai_unconfirmed, lambda {
      ai_ended_alone.where("COALESCE(calls.meta->'ai'->>'resultado', '') NOT IN (?)", [AI_RESOLVED_RESULT, AI_CALLER_HUNG_UP])
    }

    def self.find_by_provider_call_id(provider, sid)
      find_by(provider: provider, provider_call_id: sid)
    end

    def self.default_ice_servers
      urls = ENV.fetch('VOICE_CALL_STUN_URLS', DEFAULT_STUN_URL).split(',').filter_map { |u| u.strip.presence }
      [{ urls: urls }]
    end

    def self.direction_from_label(value)
      DISPLAY_DIRECTION.key(value) || value
    end

    def self.status_from_display(value)
      value.to_s.tr('-', '_')
    end

    def default_conference_sid
      "conf_account_#{account_id}_call_#{id}"
    end

    # A call placed by the auto-dialer. Its agent joins the conference before
    # the customer is dialled, so the row has to exist before Twilio has a SID
    # to give it: provider_call_id holds a placeholder for the whole life of
    # the call, the customer's real SID lands in dialer['customer_call_sid'],
    # and every Twilio request about that leg carries the placeholder back in
    # its URL. See Custom::Voice::DialerCustomerLeg.
    def dialer? = dialer.present?

    # Written under the row lock so the dialer keys never overwrite each other:
    # the agent's join, the AMD webhook and the join timeout all add to this
    # hash from different requests.
    def merge_dialer!(attrs)
      with_lock { update!(dialer: dialer.merge(attrs.stringify_keys)) }
    end

    # The SID Twilio knows the customer's leg by. Only differs from
    # provider_call_id on a dialer call; before its customer is dialled it is
    # the placeholder, which Twilio answers with a 404 that the callers below
    # already treat as a leg that is gone.
    def provider_leg_sid
      dialer&.dig('customer_call_sid') || provider_call_id
    end

    # The conversation of a call belongs to whoever answers it, unless a human
    # agent was already working it.
    #
    # For a conversation this call created, the owner follows the call: each ring
    # turn hands it to the agent whose phone is ringing, and answering leaves it
    # with whoever picked up. So it always belongs to somebody who was actually
    # offered the call — and a call nobody answers ends up with the last agent
    # who let it ring, which is at least a real relationship to explain.
    #
    # That is also why Chatwoot's own auto-assignment is skipped for these
    # conversations (see Custom::Conversation): it stamps an owner on creation by
    # a round robin that knows nothing about calls, and would pick the very
    # agents the router just refused to ring.
    #
    # A conversation that already existed is respected only when a person was
    # working it: an AgentBot (or no owner at all) has not taken the chat, so the
    # conversation follows the call the same way a new one does. InboundCallBuilder
    # stamps conversation_had_human_owner before the first ring, because a human
    # assigned by an earlier ring turn of this same call is not the pre-existing
    # owner the guard has to protect.
    def assign_conversation_to!(user_id)
      return if !conversation_created && conversation_owned_by_human?

      # Silently: the call is what the agent has to be told about, and the
      # assignment alert would announce it as a chat. See Custom::Conversation.
      conversation.brandpatch_silent_assignment = true
      ::Conversations::AssignmentService.new(conversation: conversation, assignee_id: user_id).perform
    end

    def ringing?      = status == 'ringing'
    def in_progress?  = status == 'in_progress'
    def terminal?     = TERMINAL_STATUSES.include?(status)
    def display_status = status.to_s.tr('_', '-')
    def direction_label = DISPLAY_DIRECTION[direction]

    # True only while this call is sitting in the voice IVR's language menu
    # (T4), waiting on a digit before anyone gets rung. Set by
    # InboundCallBuilder when it defers routing, and cleared by
    # InboundCallBuilder.continue_routing! once the caller picks a language —
    # never by anything that merely finds no agent to ring, which is a
    # resolved, legitimate wait and not this.
    #
    # Deliberately NOT "language is absent from meta": every call made before
    # T4 existed, and every call on an inbox with the menu off, also lacks a
    # language forever — that would exclude them from Conference::Manager's
    # pickup query for good instead of just while this call is in the menu.
    def routing_deferred? = ActiveModel::Type::Boolean.new.cast(routing_deferred)

    # The part of the call that the voice AI answers (COM-1692) lives in
    # meta['ai']. Its status is 'active' while the AI has the call, 'transferred'
    # or 'failed' once the call went back to the agents (the AI asked for a person,
    # or the voice server did not report and was gone), and 'ended' when the call
    # finished with the AI. A call with the AI stays routing_deferred, so the
    # router and the queue leave it alone, exactly as they do in the language menu.
    def ai? = meta['ai'].present?
    def ai_active? = meta.dig('ai', 'status') == 'active'

    # The report distinguishes confirmed resolution, explicit uncertainty
    # (sin_confirmar), a caller hang-up, transfer, and error.
    def ai_resultado = meta.dig('ai', 'resultado')

    # Only callers who opted into a short wait receive a shorter deadline.
    # The clock starts when an agent can take the call, after the IVR.
    def remaining_queue_seconds
      limit = meta.dig('ai', 'wait_limit_seconds') || inbox.channel.max_wait_seconds
      since = (meta['queued_at'] || initiated_at || created_at).to_i
      limit - (Time.current.to_i - since)
    end

    # Written under the row lock so the keys of the AI never overwrite each
    # other: the return from the AI and its report come from different requests.
    #
    # Touching the message is what makes the bubble pick up the new kind/
    # ai_status without a reload: Message#after_update_commit is the dispatcher
    # for message.updated, and a Call update on its own never reaches it — Call
    # is its own table, not a column on Message.
    def merge_ai!(attrs)
      with_lock { update!(meta: meta.merge('ai' => (meta['ai'] || {}).merge(attrs.stringify_keys))) }
      message&.touch
    end

    # True only for the first report of the call: the voice server sends the same
    # one again when it does not get the answer. The result is kept right away
    # because ai_return reads it to tell a call the AI passed to a person from one
    # that failed, and it can run before the job that stores the rest.
    def claim_ai_report!(result, revoke_callback: false, do_not_call: false)
      with_lock do
        attributes = meta['ai'].dup
        first = !attributes['report_received_at']
        attributes.merge!('report_received_at' => Time.current.iso8601, 'resultado' => result) if first

        # A corrected signed report may withdraw permission, but never replace
        # the first result, enqueue another job or move the withdrawal forward.
        if revoke_callback || do_not_call
          consent = attributes.fetch('callback_consent', {}).dup
          consent['revoked_at'] ||= Time.current.to_i
          consent['caller_revoked_at'] ||= Time.current.to_i if consent['revoked_by']
          # A permanent refusal can accompany another reason for the handoff.
          consent['do_not_call'] = true if do_not_call
          attributes['callback_consent'] = consent
        end
        update!(meta: meta.merge('ai' => attributes)) if attributes != meta['ai']
        first
      end
    end

    # A Training inbox's outbound call (COM-1811) claims the voice server's
    # practice report (COM-1812) the first time it arrives. The report's own
    # callSid is the AI customer's call, not this one, so the join is by time
    # — see Custom::Voice::TrainingReportMatcher — and this is what keeps a
    # retried report from being joined, and noted, twice.
    def claim_training_report!
      with_lock do
        next false if meta['training_report'].present?

        update!(meta: meta.merge('training_report' => { 'received_at' => Time.current.iso8601 }))
        true
      end
    end

    # The row-level twin of ANSWERED_SQL, for a record already in memory. Kept
    # next to it on purpose: a scope filters with the SQL and anything holding
    # a call asks this, so the two have to say the same thing.
    def answered? = accepted_by_agent_id.present? && status != 'rejected' && meta&.dig('ai', 'handoff_outcome') != 'unconfirmed'

    # Both provider events must fall inside the transfer. The dashboard
    # needs this before close, even while the call is still in progress.
    # The delayed follow-up still requires a completed call.
    def verified_agent_join?
      return false unless accepted_by_agent_id&.positive? && started_at

      broadcast = accepted_broadcast_at
      return false unless broadcast.is_a?(Integer) && broadcast.positive?

      first = [created_at.to_i, meta['queued_at'].to_i].max
      last = (ended_at || updated_at).to_i
      broadcast.between?(first, last) && started_at.to_i.between?(first, last)
    end

    # What a call is called once it is over, which is not what the provider
    # called it: 'ongoing', 'incoming', 'outgoing', 'missed', 'no_reply' or
    # 'failed'. Status and direction each answer half the question and neither
    # answers it alone — the most common missed call in production is an
    # inbound one Twilio reports as 'completed', because the call did happen
    # and the caller simply hung up before anyone picked up. 549 in 30 days.
    #
    # This is the single definition. It is served to the dashboard as `kind`
    # and written into the CSV export, so the list and the file cannot disagree
    # about whether a call was missed.
    #
    # The order matters and each branch is a real case:
    #
    # - with_ai: the voice AI has the call right now. Checked before the
    #   terminal/ongoing split below because a call with the AI is never
    #   terminal from Twilio's own status (it is still routing_deferred), but
    #   it would otherwise fall into the generic 'ongoing' bucket and look no
    #   different from a call ringing for an agent.
    # - AI-only endings use the reported outcome. Missing, unknown, or
    #   explicitly unconfirmed results remain unconfirmed. Handoffs still
    #   use the outcome of the agent leg below.
    # - not terminal yet: it is on the phone right now, whichever way it went.
    # - failed: the call never connected at all, which is its own answer.
    # - no_answer: nobody picked up. Inbound that is the agents' miss; outbound
    #   it is the customer who did not answer, which is not anyone's miss.
    # - terminal inbound that nobody attended: the caller hung up while it rang
    #   ('completed') or an agent declined it ('rejected'). Both are missed, and
    #   this is the branch the raw status gets backwards.
    # - anything left connected a person to a person.
    #
    # Outbound never reaches the missed branch: it always carries the agent who
    # dialled it.
    def display_kind
      self.class.kind_for(status: status, direction: direction, accepted_by_agent_id: answered? ? accepted_by_agent_id : nil,
                           ai_status: ai_status, ai_resultado: ai_resultado)
    end

    # The same answer from the five columns that decide it, so the CSV export
    # can label thousands of rows without building a Call for each. Answered is
    # the definition of #answered? and ANSWERED_SQL, written out.
    def self.kind_for(status:, direction:, accepted_by_agent_id:, ai_status: nil, ai_resultado: nil)
      incoming = direction == 'incoming'
      return 'with_ai' if ai_status == 'active'
      if incoming && ai_status == 'ended' && accepted_by_agent_id.blank?
        return 'ai_resolved' if ai_resultado == AI_RESOLVED_RESULT
        return 'ai_abandoned' if ai_resultado == AI_CALLER_HUNG_UP

        return 'ai_unconfirmed'
      end
      return 'ongoing' unless TERMINAL_STATUSES.include?(status)
      return 'failed' if status == 'failed'
      return incoming ? 'missed' : 'no_reply' if status == 'no_answer'
      return 'missed' if incoming && !(accepted_by_agent_id.present? && status != 'rejected')

      incoming ? 'incoming' : 'outgoing'
    end

    def broadcast_voice_call_event(event, **extra)
      ActionCable.server.broadcast("account_#{account_id}", voice_call_event_payload(event, **extra))
    end

    def voice_call_event_payload(event, **extra)
      {
        event: "voice_call.#{event}",
        data: { id: id, call_id: provider_call_id, provider: provider,
                # The display_id, as every other conversation payload sends:
                # the dashboard addresses conversations by it and so does the
                # conference endpoint. Sending the primary key instead only
                # looked right while a single account existed, where the two
                # sequences happened to march together.
                conversation_id: conversation.display_id, account_id: account_id,
                inbox_id: inbox_id,
                current_ring_agent_id: current_ring_agent_id,
                # Set once the caller picks a language (T4) and nil before
                # that. ring_reassigned is what actually tells the chosen
                # agent's browser to ring for a call that went through the
                # menu — the eligible agent is only known after the language
                # is, so by the time this fires the call always has one if
                # it is ever going to. See T7: the widget has to show this
                # before the agent answers, not after.
                language: language,
                # Who is calling, on every event. Without it the ring event
                # carries no identity at all, and the dashboard has nothing to
                # show until the call's message arrives over a separate
                # broadcast — so the card and the desktop notification both
                # name an "Unknown caller" we have known all along.
                #
                # After merge(extra) so a caller passed in by a provider that
                # knows better still wins.
                caller: { name: contact.name, phone: contact.phone_number, avatar: contact.avatar_url } }.merge(extra)
      }
    end

    # On an outbound call, the number the customer saw, which is the inbox's own
    # unless the inbox was set to call out with another. The call keeps it
    # because the inbox's setting can change afterwards.
    def from_number = incoming? ? contact.phone_number : (caller_id.presence || inbox.channel&.phone_number)
    def to_number   = incoming? ? inbox.channel&.phone_number : contact.phone_number

    def recording_url
      return nil unless recording.attached?

      Rails.application.routes.url_helpers.rails_blob_url(recording)
    end

    def ai_recording_url
      return nil unless brandpatch_ai_recording.attached?

      Rails.application.routes.url_helpers.rails_blob_url(brandpatch_ai_recording)
    end

    def ai_status = meta.dig('ai', 'status')

    # An unmapped code still gets an answer rather than nothing: UNREACHABLE is
    # vague but true, and the raw code stays in meta for whoever has to find out
    # what it was.
    def self.failure_reason_for(error_code)
      return if error_code.blank?

      FAILURE_REASON_BY_CODE.fetch(error_code.to_s, UNREACHABLE)
    end

    def push_event_data
      data = {
        id: id,
        provider_call_id: provider_call_id,
        provider: provider,
        direction: direction,
        status: display_status,
        # What the bubble and the call list call this call — see
        # Custom::Call#display_kind. Read off it here too so a call the AI
        # took or resolved reads the same inside the conversation as it does
        # in the Calls list; this hash is this message's own, separate copy
        # of what _call.json.jbuilder serves to the list.
        kind: display_kind,
        language: language,
        duration_seconds: duration_seconds,
        end_reason: end_reason,
        failure_reason: failure_reason,
        conference_sid: conference_sid,
        accepted_by_agent_id: accepted_by_agent_id,
        accepted_by_agent_name: accepted_by_agent&.available_name,
        current_ring_agent_id: current_ring_agent_id,
        started_at: started_at&.to_i,
        ended_at: ended_at,
        from_number: from_number,
        to_number: to_number,
        recording_url: recording_url,
        ai_recording_url: ai_recording_url,
        ai_status: ai_status,
        ai_resultado: ai_resultado,
        transcript: transcript
      }
      if incoming? && twilio? && ai_resultado == 'traspasada' && answered? && (in_progress? || status == 'completed') && verified_agent_join?
        data[:ai_handoff_joined] = true
        # The conversation.created event lacks the call count supplied by
        # the dashboard list. Never infer a new conversation from its inbox.
        data[:ai_handoff_first_call] = true if conversation_created == true
      end
      data
    end

    private

    # Whether the conversation already had a human agent working it when this
    # call arrived. The flag is stamped on the call before the first ring; calls
    # created before the flag existed fall back to the owner the conversation
    # has now, which is the old rule (and a bot-only conversation has nobody).
    def conversation_owned_by_human?
      return conversation.assignee_id.present? unless meta&.key?('conversation_had_human_owner')

      ActiveModel::Type::Boolean.new.cast(meta['conversation_had_human_owner'])
    end
  end
end
