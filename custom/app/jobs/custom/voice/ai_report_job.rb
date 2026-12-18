# frozen_string_literal: true

module Custom
  module Voice
    # Puts what the voice AI reported about a call where the agents will see it:
    # its figures in meta['ai'], its transcript in the call, and a private note
    # for whoever picks the conversation up (COM-1742). The controller took the
    # report once and answered, so this runs once per call. It does not close the
    # call: that is ai_return's, which Twilio asks for however the call ends.
    class AiReportJob < ApplicationJob
      # A handoff has an agent waiting for the note, so it must not sit behind the
      # slow jobs of the default queue.
      queue_as :high

      REPORT_KEYS = %w[resultado codigo motivo resumen inicio fin segundos metricas].freeze

      def perform(call_id, report)
        call = Custom::Call.find(call_id)
        call.with_lock do
          attributes = ai_attributes(call, report)
          attributes['report_note_id'] = add_note!(call, report).id unless call.meta.dig('ai', 'report_note_id')
          call.merge_ai!(attributes)
        end
        Custom::Voice::AiDropReturnJob.schedule(call)
        call.update!(transcript: transcript_text(call, report['transcripcion'])) if report['transcripcion'].present?
        Custom::Voice::AiRecordingJob.perform_later(call.id, report['recordingSid']) if report['recordingSid'].present?
        # The report can land after ai_return already closed the call, with the
        # 'resuelta'/'colgo_cliente' distinction the list and the bubble show as
        # ai_resolved vs. ai_abandoned (COM-1816) — ai_return's own broadcast ran
        # before this existed, so this is the one that corrects a list already on
        # screen.
        call.broadcast_voice_call_event(:ai_status, ai_status: call.ai_status, ai_resultado: call.ai_resultado, kind: call.display_kind)
      end

      private

      # A call that already came back from the AI was labelled before this report
      # reached us, from whatever the report said by then. This corrects it.
      def ai_attributes(call, report)
        attributes = report.slice(*REPORT_KEYS).merge('recording_sid' => report['recordingSid'])
        review = Custom::Voice::AiDropReturn.review_for(call, report)
        attributes['return_review'] = review if review
        result = report['resultado']
        # A caller can hang up at the handoff before the report arrives.
        # Reconcile a terminal 'ended' too, but never move an active call
        # out of the AI or the paused-team prompt from this worker.
        if %w[transferred failed ended].include?(call.ai_status) && %w[traspasada error].include?(result)
          attributes['status'] = result == 'traspasada' ? 'transferred' : 'failed'
        end
        attributes
      end

      def transcript_text(call, turns)
        turns.map do |turn|
          line = "#{text(call, "speaker.#{turn['rol']}", default: turn['rol'].to_s)}: #{turn['texto']}"
          turn['cortada'] ? "#{line} #{text(call, 'cut')}" : line
        end.join("\n")
      end

      def add_note!(call, report)
        lines = [text(call, 'title', result: text(call, "result.#{report['resultado']}", default: report['resultado'].to_s))]
        lines << text(call, 'reason', reason: report['motivo']) if report['motivo'].present?
        lines << text(call, 'summary', summary: report['resumen']) if report['resumen'].present?
        Messages::MessageBuilder.new(nil, call.conversation, { content: lines.join("\n"), private: true }).perform
      end

      def text(call, key, **options)
        I18n.t("conversations.voice.ai_report.#{key}", locale: call.account.locale, **options)
      end
    end
  end
end
