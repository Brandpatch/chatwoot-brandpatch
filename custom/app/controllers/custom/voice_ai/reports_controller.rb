# frozen_string_literal: true

module Custom
  module VoiceAi
    # The voice server reports each call it handled: how it ended, what was said
    # and what the caller needs (COM-1736). Only that server may call this, so the
    # body is checked against the secret both sides know before anything is read.
    class ReportsController < ApplicationController
      # The report of a handoff goes out before the call comes back from the
      # voice server, so a call that is not found yet may simply be about to be.
      # The server tries again at 1 s and 3 s, long before this window closes.
      RETRY_WINDOW = 2.minutes

      before_action :verify_signature!

      def create
        report = JSON.parse(request.raw_post)
        call = Custom::Call.twilio.find_by(provider_call_id: report['callSid'])
        return head(call.nil? && recent?(report) ? :too_early : :not_found) unless call&.ai?
        # The same report arrives again when the server does not get the answer.
        revoke = report['canal'] == 'normal' && (report['revocarDevolucion'] == true || report['motivo'] == 'no_llamar')
        return head :ok unless call.claim_ai_report!(report['resultado'], revoke_callback: revoke)

        Custom::Voice::AiReportJob.perform_later(call.id, report)
        head :accepted
      end

      private

      def verify_signature!
        expected = "sha256=#{OpenSSL::HMAC.hexdigest('SHA256', ENV.fetch('VOICE_AI_SHARED_SECRET'), request.raw_post)}"
        head :unauthorized unless ActiveSupport::SecurityUtils.secure_compare(expected, request.headers['X-Voice-Signature'].to_s)
      end

      def recent?(report)
        sent_at = Time.zone.parse(report['enviadoEn'].to_s)
        sent_at.present? && sent_at > RETRY_WINDOW.ago
      end
    end
  end
end
