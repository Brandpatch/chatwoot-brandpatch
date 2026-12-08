# frozen_string_literal: true

module Custom
  module Voice
    # Brings what the voice AI recorded of a call into Chatwoot (COM-1743). The
    # voice server records through Twilio and tells us the recording's SID in its
    # report, but in a handoff the recording is stopped at that very moment and
    # Twilio is still preparing the file, so this asks again until it is ready.
    class AiRecordingJob < ApplicationJob
      queue_as :low

      class RecordingNotReady < StandardError; end

      retry_on RecordingNotReady, wait: 5.seconds, attempts: 12
      retry_on Down::Error, wait: 5.seconds, attempts: 3

      def perform(call_id, recording_sid)
        call = Custom::Call.find(call_id)
        recording = call.inbox.channel.client.recordings(recording_sid).fetch
        raise RecordingNotReady unless recording.status == 'completed'

        Custom::Voice::Provider::Twilio::RecordingAttachmentService.new(
          call: call,
          recording_sid: recording_sid,
          recording_url: "https://api.twilio.com#{recording.uri.delete_suffix('.json')}.wav",
          attachment: :brandpatch_ai_recording
        ).perform
      end
    end
  end
end
