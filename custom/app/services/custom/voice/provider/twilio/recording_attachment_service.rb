# frozen_string_literal: true

module Custom
  module Voice
    module Provider
      module Twilio
        class RecordingAttachmentService
          DEFAULT_FILENAME_EXTENSION = 'wav'.freeze
          ALLOWED_CONTENT_TYPE_PREFIXES = %w[audio/].freeze
          TWILIO_API_HOST_PATTERN = /\Aapi(?:\.[a-z0-9-]+){0,2}\.twilio\.com\z/i
          # Without this SafeFetch falls back to MAXIMUM_FILE_UPLOAD_SIZE, which
          # is the limit on what a person may upload and is 40 MB here. A Twilio
          # conference recording is mono 8 kHz 16-bit WAV, 16 kB/s, so that
          # ceiling cuts the download at 43.7 minutes. Measured in production:
          # every call longer than that lost its recording and no shorter one
          # did, and the jobs died in Sidekiq where nobody was looking.
          MAX_RECORDING_BYTES = 200.megabytes

          # `attachment` is where the file goes: the conference's recording, or what
          # the voice AI recorded before it (:brandpatch_ai_recording), which says
          # nothing about the length or the SID of the call's own recording.
          pattr_initialize [:call!, :recording_sid!, :recording_url!, { recording_duration: nil, attachment: :recording }]

          def perform
            return if recording_sid.blank? || recording_url.blank?
            return if already_attached?

            SafeFetch.fetch(
              recording_url,
              http_basic_authentication: (twilio_api_url? ? [account_sid, auth_token] : nil),
              allowed_content_type_prefixes: ALLOWED_CONTENT_TYPE_PREFIXES,
              max_bytes: MAX_RECORDING_BYTES
            ) do |result|
              persist_recording!(result)
            end

            call.message&.touch # rubocop:disable Rails/SkipsModelValidations
          end

          private

          def persist_recording!(result)
            call.with_lock do
              next if already_attached?

              attach_recording!(result)
              record_conference_recording! if attachment == :recording
            end
          end

          def record_conference_recording!
            call.recording_sid = recording_sid
            call.duration_seconds ||= normalized_recording_duration
            call.save!
          end

          def already_attached?
            return call.brandpatch_ai_recording.attached? if attachment == :brandpatch_ai_recording

            call.recording.attached? && call.recording_sid.to_s == recording_sid.to_s
          end

          def attach_recording!(result)
            call.public_send(attachment).attach(
              io: result.tempfile,
              filename: recording_filename(result),
              content_type: recording_content_type(result)
            )
          end

          def normalized_recording_duration
            return if recording_duration.blank?

            recording_duration.to_i
          end

          def recording_filename(result)
            return result.original_filename if result.original_filename.present?

            "call-recording-#{recording_sid}.#{recording_extension(result)}"
          end

          def recording_extension(result)
            content_type = recording_content_type(result)
            Rack::Mime::MIME_TYPES.invert[content_type].to_s.delete_prefix('.').presence || DEFAULT_FILENAME_EXTENSION
          end

          def recording_content_type(result)
            result.content_type.presence || 'audio/wav'
          end

          def twilio_api_url?
            uri = URI.parse(recording_url)
            uri.is_a?(URI::HTTPS) && uri.host&.match?(TWILIO_API_HOST_PATTERN)
          rescue URI::InvalidURIError
            false
          end

          def account_sid
            @account_sid ||= channel.account_sid
          end

          def auth_token
            @auth_token ||= channel.auth_token
          end

          def channel
            @channel ||= call.inbox.channel
          end
        end
      end
    end
  end
end
