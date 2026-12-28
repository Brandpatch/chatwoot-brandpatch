# frozen_string_literal: true

module Custom
  module Voice
    class InboundCallBuilder
      # How recently the conversation has to have moved for its owner to still
      # count as the person handling this customer.
      ASSIGNEE_PREFERENCE_WINDOW = 30.minutes

      attr_reader :inbox, :call_sid, :provider, :extra_meta, :source_ids, :contact_attributes, :defer_routing

      def self.perform!(inbox:, call_sid:, caller:, provider: :twilio, extra_meta: {}, defer_routing: false)
        new(inbox: inbox, call_sid: call_sid, caller: caller, provider: provider,
            extra_meta: extra_meta, defer_routing: defer_routing).perform!
      end

      # Called once the caller has picked a language (T4), to run the routing
      # that perform! skipped when it created this call with defer_routing:
      # true. Never runs the creation steps again — the call, its contact and
      # its conversation already exist — so it rebuilds only enough state to
      # reach route!, not a real caller/source_ids.
      def self.continue_routing!(call)
        new(inbox: call.inbox, call_sid: call.provider_call_id, caller: {}, provider: call.provider)
          .send(:route!, call)
      end

      def initialize(inbox:, call_sid:, caller:, provider: :twilio, extra_meta: {}, defer_routing: false)
        @inbox = inbox
        @call_sid = call_sid
        @provider = provider.to_sym
        @extra_meta = extra_meta || {}
        @source_ids = Array(caller[:source_ids]).compact_blank
        @contact_attributes = caller[:contact_attributes] || {}
        @defer_routing = defer_routing
      end

      def perform!
        existing = find_existing_call
        return existing if existing

        call = ActiveRecord::Base.transaction do
          contact_inbox = ensure_contact_inbox!
          contact = contact_inbox.contact
          conversation = resolve_conversation!(contact, contact_inbox)
          call = create_call!(contact, conversation)
          assign_initial_ring_agent!(call) unless defer_routing
          message = Custom::Voice::CallMessageBuilder.new(call).perform!
          call.update!(message_id: message.id)
          call
        end

        # The router owns the timeout once a call enters the agent queue.
        # A caller still choosing a language has a separate deadline.
        schedule_language_menu_timeout!(call) if defer_routing
        end_superseded_calls!(call)
        call
      rescue ActiveRecord::RecordNotUnique
        find_existing_call || raise
      end

      private

      # Only the request that clears routing_deferred arms the queue timer.
      def route!(call)
        assign_initial_ring_agent!(call, mode: :resume)
        call
      end

      def account
        inbox.account
      end

      def find_existing_call
        Custom::Call.where(account_id: account.id, inbox_id: inbox.id)
                    .find_by(provider: provider, provider_call_id: call_sid)
      end

      def ensure_contact_inbox!
        ContactInboxSourceIdResolver.new(
          inbox: inbox, source_ids: source_ids, contact_attributes: contact_attributes
        ).perform
      end

      # Records on the call whether this call is what brought the conversation
      # into being, which is what decides who ends up owning it. See
      # Custom::Call#assign_conversation_to!.
      def resolve_conversation!(contact, contact_inbox)
        reusable = if inbox.lock_to_single_conversation
                     contact_inbox.conversations.last
                   else
                     contact_inbox.conversations.where.not(status: :resolved).last
                   end
        return reusable if reusable

        @conversation_created = true
        # Built and saved in two steps so the flag is set before the callbacks
        # run: auto-assignment fires on save, and skipping it is the whole point
        # — see Custom::Conversation. The owner is stamped by
        # assign_conversation_to! when an agent actually answers.
        conversation = account.conversations.new(
          contact_inbox_id: contact_inbox.id,
          inbox_id: inbox.id,
          contact_id: contact.id,
          status: :open
        )
        conversation.brandpatch_skip_auto_assignment = true
        conversation.save!
        conversation
      end

      def create_call!(contact, conversation)
        call = Custom::Call.create!(
          account: account,
          inbox: inbox,
          conversation: conversation,
          contact: contact,
          provider: provider,
          direction: :incoming,
          status: 'ringing',
          provider_call_id: call_sid,
          meta: { 'initiated_at' => Time.zone.now.to_i,
                  'conversation_created' => @conversation_created.present?,
                  # Read before the first ring can assign one: only a human agent
                  # already working the thread is an owner to respect, not an
                  # AgentBot. See Custom::Call#assign_conversation_to!.
                  'conversation_had_human_owner' => conversation.assignee_id.present?,
                  'routing_deferred' => defer_routing.present? }
                  .merge(extra_meta.stringify_keys)
        )
        call.update!(conference_sid: call.default_conference_sid) if call.twilio?
        call
      end

      # reserve_for! both picks and claims, under a lock no other call for this
      # account can hold at the same time. Choosing here and writing afterwards
      # is what let two calls arriving together ring the same person.
      def assign_initial_ring_agent!(call, mode: :initial)
        agent = Custom::Voice::CallRouter
                .new(inbox: inbox, preferred_agent_id: preferred_agent_id(call), language: call.language)
                .reserve_for!(call, mode: mode)
        return if agent == :stale
        return call.broadcast_voice_call_event(:unassigned) unless agent

        call.assign_conversation_to!(agent.id)
        call.broadcast_voice_call_event(:ring_reassigned, previous_agent_id: nil)
      end

      # The agent already working this thread gets the first turn, so a customer
      # who was just chatting with somebody reaches that same somebody instead of
      # whoever the round robin happens to favour.
      #
      # Only for a conversation that already existed. In one this call created the
      # owner is the agent the call is ringing right now, so preferring it would
      # be circular. See Custom::Call#assign_conversation_to!.
      #
      # A stale thread does not count as context either: an owner from last week
      # is somebody who has long since moved on, and holding the first turn for
      # them only makes the caller wait out the ring timeout.
      def preferred_agent_id(call)
        return if call.conversation_created

        conversation = call.conversation
        return unless conversation.open?
        return unless conversation.last_activity_at > ASSIGNEE_PREFERENCE_WINDOW.ago

        conversation.assignee_id
      end

      # The customer is on the new line, so an earlier call of theirs still open
      # on this inbox is one they abandoned — keeping it offerable is what puts
      # a second agent in an empty room. See EndSupersededCallJob.
      #
      # Incoming only: an agent dialling this customer while they call in is two
      # real calls, and neither supersedes the other.
      def end_superseded_calls!(call)
        Custom::Call.active
                    .incoming
                    .where(account_id: account.id, inbox_id: inbox.id, contact_id: call.contact_id)
                    .where.not(id: call.id)
                    .pluck(:id)
                    .each { |id| Custom::Voice::EndSupersededCallJob.perform_later(id) }
      end

      def schedule_language_menu_timeout!(call)
        Custom::Voice::LanguageMenuTimeoutJob
          .set(wait: Custom::Voice::LanguageMenuTimeoutJob::ABANDON_TIMEOUT.seconds)
          .perform_later(call.id)
      end
    end
  end
end
