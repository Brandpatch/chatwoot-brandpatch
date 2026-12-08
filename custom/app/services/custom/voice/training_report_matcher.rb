# frozen_string_literal: true

module Custom
  module Voice
    # Joins a practice report (COM-1812) to the Chatwoot call it belongs to. The
    # report's callSid is the AI customer's call, never Chatwoot's, so the join
    # is by time: a Training inbox's outbound call to the AI customer, answered
    # within TIME_WINDOW of the report's respondidaEn.
    #
    # A call that already claimed a report is still a candidate here on purpose:
    # a retried report must find the same call again so the controller can
    # answer its idempotent 200, rather than fall through to 425/404 because
    # the only real candidate was filtered out from under it.
    class TrainingReportMatcher
      pattr_initialize [:origen!, :destino!, :respondida_en!]

      TIME_WINDOW = 5.seconds

      Result = Struct.new(:call, :ambiguous, keyword_init: true)

      # nil candidates means "not found yet" (the caller decides 425 vs 404 from
      # how old the report is); an empty-but-found distinction does not exist
      # here because there is nothing else to tell the two apart by.
      def find
        calls = candidates.to_a
        return Result.new(call: nil, ambiguous: false) if calls.empty?

        closest = calls.min_by { |call| (call.started_at - respondida_en).abs }
        Result.new(call: closest, ambiguous: calls.size > 1)
      end

      private

      # inbox.channel is polymorphic, so a plain `joins(inbox: :channel)` cannot
      # resolve it — the join to channel_twilio_sms is written out by hand,
      # matched on inboxes.channel_id with the type pinned to Channel::TwilioSms.
      def candidates
        Custom::Call.twilio.outgoing
                    .joins(:contact, :inbox)
                    .joins("INNER JOIN channel_twilio_sms ON channel_twilio_sms.id = inboxes.channel_id " \
                           "AND inboxes.channel_type = 'Channel::TwilioSms'")
                    .where(channel_twilio_sms: { phone_number: origen })
                    .where(contacts: { phone_number: destino })
                    .where("channel_twilio_sms.provider_config->>'training' = 'true'")
                    .where(started_at: (respondida_en - TIME_WINDOW)..(respondida_en + TIME_WINDOW))
      end
    end
  end
end
