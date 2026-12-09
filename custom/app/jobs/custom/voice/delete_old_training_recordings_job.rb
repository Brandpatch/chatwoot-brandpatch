# frozen_string_literal: true

module Custom
  module Voice
    # Deletes the Training inbox's own practice recordings once they are older
    # than RETENTION_DAYS (COM-1813). Real calls between agents and customers
    # are never touched here, by decision: they have never been deleted since
    # the voice channel shipped, and that stays a separate, configurable
    # question for Legal, not this job's.
    #
    # Deletes both the local attachment and the recording at Twilio, so the
    # audio does not simply move from one place nobody is looking at to
    # another. Only a count is logged, never which calls.
    class DeleteOldTrainingRecordingsJob < ApplicationJob
      queue_as :scheduled_jobs

      RETENTION_DAYS = 30

      def perform
        count = 0
        attached_calls(training_calls).find_each do |call|
          count += 1 if delete_one!(call)
        end
        Rails.logger.info("VOICE_TRAINING_RECORDINGS_DELETED: count=#{count} retention_days=#{RETENTION_DAYS}")
      end

      private

      # One call's inbox, channel or storage acting up must not stop the rest
      # of the day's batch from being cleaned up — the next call is unrelated
      # and may well succeed.
      def delete_one!(call)
        delete_attachment_and_remote!(call)
      rescue StandardError => e
        Rails.logger.info("VOICE_TRAINING_RECORDING_DELETE_ERRORED: call=#{call.id} #{e.class}: #{e.message}")
        false
      end

      # inbox.channel is polymorphic, so a plain `joins(inbox: :channel)` cannot
      # resolve it — same join written out by hand as
      # Custom::Voice::TrainingReportMatcher (COM-1812).
      def training_calls
        Custom::Call.twilio
                    .joins(:inbox)
                    .joins("INNER JOIN channel_twilio_sms ON channel_twilio_sms.id = inboxes.channel_id " \
                           "AND inboxes.channel_type = 'Channel::TwilioSms'")
                    .where("channel_twilio_sms.provider_config->>'training' = 'true'")
                    .where(calls: { created_at: ..RETENTION_DAYS.days.ago })
      end

      # Without this, a call whose recording was already deleted keeps getting
      # scanned every day forever: a 30-day-old call never ages out of the
      # scope above. Matching active_storage_attachments directly is what lets
      # a call drop out once there is nothing left on it to delete.
      def attached_calls(scope)
        scope.where(
          "EXISTS (SELECT 1 FROM active_storage_attachments asa " \
          "WHERE asa.record_type = 'Custom::Call' AND asa.record_id = calls.id AND asa.name = 'recording')"
        )
      end

      # Twilio first, local attachment second: if the remote delete fails, the
      # attachment stays in place so attached_calls finds this call again
      # tomorrow instead of leaving an orphan behind at Twilio forever.
      def delete_attachment_and_remote!(call)
        return false unless delete_from_twilio!(call)

        call.recording.purge
        true
      end

      def delete_from_twilio!(call)
        return true if call.recording_sid.blank?

        call.inbox.channel.client.recordings(call.recording_sid).delete
        true
      rescue ::Twilio::REST::RestError => e
        # Already gone at Twilio (expired, or deleted by some other means) is
        # not a failure to retry — there is nothing left there to delete, so
        # this still counts as done and the local attachment is purged.
        return true if e.status_code == 404

        Rails.logger.info("VOICE_TRAINING_RECORDING_DELETE_SKIPPED: call=#{call.id} sid=#{call.recording_sid} #{e.message}")
        false
      end
    end
  end
end
