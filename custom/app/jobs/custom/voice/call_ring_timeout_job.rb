# frozen_string_literal: true

module Custom
  module Voice
    class CallRingTimeoutJob < ApplicationJob
      queue_as :default

      def perform(call_id, expected_agent_id, claimed_agent_id = nil)
        call = Custom::Call.find_by(id: call_id)
        return unless call
        return end_wait!(call) if call.status == 'no_answer' && call.meta['queue_cleanup_pending']
        return unless awaiting_turn?(call, expected_agent_id)

        if claimed_agent_id || remaining_wait(call) <= 0
          expire_call!(call, expected_agent_id, claimed_agent_id)
        elsif !call.accepted_by_agent_id
          Custom::Voice::CallEscalationService.new(call: call, outcome: Custom::CallRingAttempt::TIMEOUT).perform
        end

        # A dashboard click claims the turn before the browser joins. Do
        # not ring another agent while it connects, or leave a failed join
        # waiting forever. reserve_for! refreshes the row on a concurrent click.
        return unless !claimed_agent_id && call.accepted_by_agent_id && awaiting_turn?(call, expected_agent_id)

        self.class.set(wait: [remaining_wait(call), 15].max.seconds).perform_later(call.id, expected_agent_id, call.accepted_by_agent_id)
      end

      private

      def remaining_wait(call)
        waiting_since = (call.meta['queued_at'] || call.meta['initiated_at'] || call.created_at).to_i
        call.inbox.channel.max_wait_seconds - (Time.current.to_i - waiting_since)
      end

      def awaiting_turn?(call, agent_id)
        call.incoming? && call.ringing? && !call.routing_deferred? && call.current_ring_agent_id == agent_id
      end

      def expire_call!(call, expected_agent_id, claimed_agent_id)
        expired = call.with_lock do
          next false unless awaiting_turn?(call, expected_agent_id) && call.accepted_by_agent_id == claimed_agent_id

          Custom::Voice::RingAttemptTracker.close!(call, Custom::CallRingAttempt::TIMEOUT)
          call.update!(current_ring_agent_id: nil, meta: call.meta.merge('queue_cleanup_pending' => true))
          Custom::Voice::CallStatus::Manager.new(call: call).process_status_update('no_answer')
          true
        end
        end_wait!(call) if expired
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
