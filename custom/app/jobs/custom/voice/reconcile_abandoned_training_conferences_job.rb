# frozen_string_literal: true

module Custom
  module Voice
    # A Training practice the agent dropped abruptly — network loss, a closed
    # tab, a powered-off machine — leaves the AI customer's leg connected until
    # the voice server's own 10-minute cap cuts it (COM-1906). The clean-hangup
    # path (the dashboard's own DELETE, and Conference::Manager#handle_leave!
    # off Twilio's own participant-leave event) already closes a conference the
    # moment the agent leaves it; what neither one reaches is Twilio never
    # reporting that leave at all, which is what an abrupt WebRTC drop looks
    # like from Twilio's side.
    #
    # ReconcileStuckCallsJob does not cover this either: it asks Twilio about
    # the call resource, which Training's outbound leg keeps reporting as
    # in-progress for as long as the AI customer's own leg stays connected —
    # the agent's absence only shows up one level down, in the conference's
    # participant list.
    #
    # Scoped to the Training inbox on purpose, same join already used by
    # TrainingReportMatcher and DeleteOldTrainingRecordingsJob: real calls with
    # customers hit this same gap, but fixing that is explicitly out of scope
    # here (COM-1906).
    class ReconcileAbandonedTrainingConferencesJob < ApplicationJob
      queue_as :scheduled_jobs

      CONTACT_LABEL = Custom::Voice::CallerPresence::CONTACT_LABEL

      # Short grace window: a Training practice is a single person on a known
      # network, not a customer call worth tolerating a long blip for, so this
      # stays well under ReconcileStuckCallsJob's 15 minutes to actually free
      # the conference while the agent is still there to notice.
      STUCK_AFTER = 3.minutes

      def perform
        training_calls.find_each { |call| reconcile(call) }
      end

      private

      # inbox.channel is polymorphic, so a plain `joins(inbox: :channel)` cannot
      # resolve it — same join written out by hand as
      # Custom::Voice::TrainingReportMatcher (COM-1812).
      def training_calls
        Custom::Call.active.twilio.outgoing
                    .joins(:inbox)
                    .joins("INNER JOIN channel_twilio_sms ON channel_twilio_sms.id = inboxes.channel_id " \
                           "AND inboxes.channel_type = 'Channel::TwilioSms'")
                    .where("channel_twilio_sms.provider_config->>'training' = 'true'")
                    .where("calls.meta->>'twilio_conference_sid' IS NOT NULL")
                    .where(started_at: ..STUCK_AFTER.ago)
      end

      # One call's channel or provider acting up must not stop the rest of the
      # batch from being reconciled — same shape as
      # DeleteOldTrainingRecordingsJob#delete_one!, for the same reason.
      def reconcile(call)
        participants = call.inbox.channel.client.conferences(call.twilio_conference_sid).participants.list
        return if participants.empty?
        return if agent_present?(participants)
        return unless contact_present?(participants)

        Custom::Voice::Provider::Twilio::ConferenceService.new(call: call).end_conference

        Rails.logger.info("VOICE_TRAINING_ABANDONED_CONFERENCE_RECONCILED: call=#{call.id} conference=#{call.twilio_conference_sid}")
      rescue ::Twilio::REST::RestError => e
        Rails.logger.info("VOICE_TRAINING_RECONCILE_SKIPPED: call=#{call.id} #{e.message}")
      rescue StandardError => e
        Rails.logger.info("VOICE_TRAINING_RECONCILE_ERRORED: call=#{call.id} #{e.class}: #{e.message}")
      end

      # The agent's label is the user id (see
      # Custom::Twilio::VoiceController#participant_label_for), so any label
      # other than 'contact' is the agent leg — there is only ever one of each
      # in a Training practice. Same label check Custom::Voice::CallerPresence
      # already uses; participants.list only ever returns legs still in the
      # conference, so there is no separate status to also check.
      def agent_present?(participants)
        participants.any? { |p| p.label != CONTACT_LABEL }
      end

      def contact_present?(participants)
        participants.any? { |p| p.label == CONTACT_LABEL }
      end
    end
  end
end
