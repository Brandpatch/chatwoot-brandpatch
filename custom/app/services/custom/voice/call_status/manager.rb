# frozen_string_literal: true

module Custom
  module Voice
    module CallStatus
      class Manager
        pattr_initialize [:call!]

        # end_reason says who ended the call, and only the caller that caused
        # the ending knows: 'completed' reaches here both from the agent
        # dropping and from the customer hanging up. Whoever writes the terminal
        # status first wins, here as everywhere, so the reason that sticks is
        # the one from the path that actually ended it.
        def process_status_update(status, duration: nil, timestamp: nil, end_reason: nil, failure: nil)
          return unless Custom::Call::STATUSES.include?(status)
          return if call.status == status
          return if Custom::Call::TERMINAL_STATUSES.include?(call.status)

          changed = Custom::Voice::AiDropReturn.record_status(call, status) do
            apply_call_updates!(status, duration: duration, timestamp: timestamp, end_reason: end_reason, failure: failure)
          end
          return unless changed

          if Custom::Call::TERMINAL_STATUSES.include?(status)
            close_open_ring_attempt!
            close_ai_callback! if call.meta['ai_callback_source_id'] && call.ai_active?
          end
          call.conversation.update!(last_activity_at: Time.zone.now)
          call.message&.touch # rubocop:disable Rails/SkipsModelValidations
          Custom::Voice::LanguageMenuHangupFollowUp.new(call: call).perform
          Custom::Voice::AiDropReturnJob.schedule(call)
        end

        private

        # Either the final status or provider reconciliation can arrive
        # without the Connect action. Don't leave a closed return with AI.
        def close_ai_callback!
          Custom::Voice::AiHandoff.new(call).start(completed: true)
          call.broadcast_voice_call_event(:ai_status, ai_status: call.ai_status, ai_resultado: call.ai_resultado, kind: call.display_kind)
        end

        # A turn still open when the call ends terminally was cut short by the
        # caller giving up, not by the agent. Paths where the agent owns the
        # outcome (answered, rejected, ring timeout) close the turn themselves
        # before reaching here, and the first close wins.
        def close_open_ring_attempt!
          Custom::Voice::RingAttemptTracker.close!(call, Custom::CallRingAttempt::CALLER_HANGUP)
        end

        def apply_call_updates!(status, duration:, timestamp:, end_reason:, failure: nil)
          # A completed phone leg without an approved human answer never
          # reached the voice AI, even when the provider recorded a duration.
          status = 'no_answer' if status == 'completed' && call.meta['ai_callback_source_id'] && !call.ai?
          attrs = { status: status }
          ts = timestamp || now_seconds

          if status == 'in_progress'
            started_at = Time.zone.at(ts)
            attrs[:started_at] = started_at if call.started_at.nil? || started_at < call.started_at
          elsif Custom::Call::TERMINAL_STATUSES.include?(status)
            call.ended_at = ts
            # Both live in meta, so they are written onto the record before the
            # hash is read into attrs — assigning after it would be dropped.
            apply_failure!(failure)
            attrs[:meta] = call.meta
            attrs[:duration_seconds] = resolved_duration(duration, ts)
            attrs[:end_reason] = end_reason if end_reason
          end

          call.update!(attrs)
        end

        # Only the first writer to reach a terminal status gets here, which is
        # also the one that knows why the call ended — a later writer would only
        # be guessing from a status it did not cause.
        def apply_failure!(failure)
          return if failure.blank?

          call.failure_reason = failure[:reason]
          call.provider_error_code = failure[:error_code]
        end

        def resolved_duration(provided_duration, timestamp)
          return provided_duration if provided_duration
          return unless call.started_at

          [timestamp - call.started_at.to_i, 0].max
        end

        def now_seconds
          Time.zone.now.to_i
        end
      end
    end
  end
end
