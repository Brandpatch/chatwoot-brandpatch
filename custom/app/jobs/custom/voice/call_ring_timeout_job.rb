# frozen_string_literal: true

module Custom
  module Voice
    class CallRingTimeoutJob < ApplicationJob
      queue_as :default

      def perform(call_id, expected_agent_id, claimed_agent_id = nil, join_token = nil)
        call = Custom::Call.find_by(id: call_id)
        return unless call
        return end_wait!(call) if call.status == 'no_answer' && call.meta['queue_cleanup_pending']
        return unless awaiting_turn?(call, expected_agent_id)
        return reconcile_join!(call, claimed_agent_id, join_token) if join_token
        return if call.meta[AgentJoinCheck::KEY]

        handle_ring_timeout!(call, expected_agent_id, claimed_agent_id)
      end

      private

      def handle_ring_timeout!(call, expected_agent_id, claimed_agent_id)
        if claimed_agent_id || call.remaining_queue_seconds <= 0
          expire_call!(call, expected_agent_id, claimed_agent_id)
        elsif !call.accepted_by_agent_id
          Custom::Voice::CallEscalationService.new(call: call, outcome: Custom::CallRingAttempt::TIMEOUT).perform
        end

        # reserve_for! may have refreshed the row on a concurrent click.
        return if claimed_agent_id || call.meta[AgentJoinCheck::KEY]

        schedule_legacy_timeout(call, expected_agent_id)
      end

      def schedule_legacy_timeout(call, expected_agent_id)
        return unless call.accepted_by_agent_id && awaiting_turn?(call, expected_agent_id)

        self.class.set(wait: [call.remaining_queue_seconds, 15].max.seconds).perform_later(call.id, expected_agent_id, call.accepted_by_agent_id)
      end

      def awaiting_turn?(call, agent_id)
        call.incoming? && call.ringing? && !call.routing_deferred? && call.current_ring_agent_id == agent_id
      end

      def reconcile_join!(call, agent_id, token)
        check = AgentJoinCheck.new(call, token, agent_id)
        return unless check.current?
        return check.retry_if_pending! unless check.caller_alone?

        if call.remaining_queue_seconds.positive?
          result = CallEscalationService.new(call: call, outcome: Custom::CallRingAttempt::SUPERSEDED).perform(join_check: check)
          return unless result == :stale
        end

        if call.remaining_queue_seconds <= 0
          expire_call!(call, call.current_ring_agent_id, agent_id, join_check: check)
        else
          check.retry_if_pending!
        end
      end

      def expire_call!(call, expected_agent_id, claimed_agent_id, join_check: nil)
        expired = call.with_lock do
          next false unless awaiting_turn?(call, expected_agent_id) && call.accepted_by_agent_id == claimed_agent_id

          next false if join_check ? !join_check.current? : call.meta[AgentJoinCheck::KEY].present?

          join_check&.release!
          Custom::Voice::RingAttemptTracker.close!(call, Custom::CallRingAttempt::TIMEOUT)
          call.update!(current_ring_agent_id: nil, meta: call.meta.merge('queue_cleanup_pending' => true))
          Custom::Voice::CallStatus::Manager.new(call: call).process_status_update('no_answer')
          true
        end
        return end_wait!(call) if expired

        join_check&.retry_if_pending!
      end

      # The terminal decision is committed before provider IO. If the
      # provider is unavailable, a retry can still finish the same teardown.
      def end_wait!(call)
        Custom::Voice::Provider::Twilio::ConferenceService.new(call: call).end_conference
        call.with_lock { call.update!(meta: call.meta.except('queue_cleanup_pending')) }
        call.broadcast_voice_call_event(:unassigned)
      end
    end
  end
end
