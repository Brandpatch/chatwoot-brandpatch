# frozen_string_literal: true

module Custom
  module VoiceAi
    # The voice server reports each AI voice trainer practice it ran (COM-1811,
    # COM-1812). Its own callSid is the AI customer's call, never Chatwoot's, so
    # the call it belongs to is found by time — see Custom::Voice::TrainingReportMatcher.
    # Signed exactly like Custom::VoiceAi::ReportsController (COM-1742): same
    # shared secret, checked before the body is read.
    class TrainingReportsController < ApplicationController
      # Mirrors ReportsController's RETRY_WINDOW: the server retries at 1s and
      # 3s, long before this window closes, so a call not matched yet may
      # simply be about to exist.
      RETRY_WINDOW = 2.minutes

      before_action :verify_signature!

      def create
        report = JSON.parse(request.raw_post)
        match = matcher(report).find
        return head(recent?(report) ? :too_early : :not_found) if match.call.nil?
        return head :ok unless match.call.claim_training_report!

        Custom::Voice::TrainingReportJob.perform_later(match.call.id, report, ambiguous: match.ambiguous)
        head :accepted
      end

      private

      def matcher(report)
        Custom::Voice::TrainingReportMatcher.new(
          origen: report['origen'], destino: report['destino'],
          respondida_en: Time.zone.parse(report['respondidaEn'].to_s)
        )
      end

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
