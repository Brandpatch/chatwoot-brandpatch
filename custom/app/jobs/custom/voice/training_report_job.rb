# frozen_string_literal: true

module Custom
  module Voice
    # Writes a Training inbox practice's evaluation into its conversation
    # (COM-1812): the transcript, and a private note in Spanish for the
    # colleague to read. The controller already claimed the report and found
    # the call by time; this runs once per practice.
    class TrainingReportJob < ApplicationJob
      queue_as :high

      NIVEL_LABEL = { 'basico' => 'básico', 'intermedio' => 'intermedio', 'dificil' => 'difícil' }.freeze

      RESULTADO_LABEL = {
        'completa' => 'terminó la llamada',
        'tiempo_agotado' => 'se acabó el tiempo de la práctica',
        'colgo_agente' => 'colgaste la llamada',
        'error' => 'la práctica falló'
      }.freeze

      SIN_EVALUACION_LABEL = {
        'error' => 'la práctica falló antes de terminar',
        'menos_de_30_segundos' => 'la práctica duró menos de 30 segundos',
        'sin_habla_del_agente' => 'no se registró que hablaras durante la llamada',
        'evaluacion_fallida' => 'no se pudo generar la evaluación a tiempo',
        'evaluacion_no_disponible' => 'esta práctica no tiene evaluación disponible'
      }.freeze

      AMBIGUOUS_WARNING = 'Hubo otra práctica que empezó al mismo tiempo; esta evaluación podría ser de otra llamada. ' \
                           'Revisa la transcripción.'

      def perform(call_id, report, ambiguous: false)
        call = Custom::Call.find(call_id)
        call.update!(transcript: transcript_text(report['transcripcion'])) if report['transcripcion'].present?
        save_cost!(call, report)
        add_note!(call, report, ambiguous: ambiguous)
      end

      private

      def save_cost!(call, report)
        cost = { 'costo_usd' => report['costoUsd'], 'costo_evaluacion_usd' => report['costoEvaluacionUsd'] }.compact
        return if cost.empty?

        call.update!(meta: call.meta.merge('training_report' => call.meta['training_report'].merge(cost)))
      end

      def transcript_text(turns)
        turns.map do |turn|
          speaker = turn['rol'] == 'agente' ? 'Tú' : 'Cliente'
          line = "#{speaker}: #{turn['texto']}"
          turn['cortada'] ? "#{line} (interrumpida)" : line
        end.join("\n")
      end

      def add_note!(call, report, ambiguous:)
        lines = header_lines(report)
        lines += report['evaluacion'].present? ? evaluation_lines(report['evaluacion']) : no_evaluation_lines(report)
        lines << '' << AMBIGUOUS_WARNING if ambiguous
        Messages::MessageBuilder.new(nil, call.conversation, { content: lines.join("\n"), private: true }).perform
      end

      def header_lines(report)
        escenario = report['escenario']
        lines = []
        lines << "Práctica: #{escenario['titulo']} (nivel #{NIVEL_LABEL.fetch(escenario['nivel'], escenario['nivel'])})" if escenario
        lines << "Duración: #{report['segundos'].to_i} segundos"
        lines << "Resultado: #{RESULTADO_LABEL.fetch(report['resultado'], report['resultado'])}"
        lines << cost_line(report) if report['costoUsd'].present? || report['costoEvaluacionUsd'].present?
        lines
      end

      def cost_line(report)
        parts = []
        parts << "llamada $#{format('%.4f', report['costoUsd'])}" if report['costoUsd'].present?
        parts << "evaluación $#{format('%.4f', report['costoEvaluacionUsd'])}" if report['costoEvaluacionUsd'].present?
        "Costo: #{parts.join(', ')}"
      end

      def evaluation_lines(evaluacion)
        lines = ['', "Puntaje general: #{evaluacion['puntajeGeneral']}/5", '', 'Por criterio:']
        evaluacion['criterios'].each do |criterio|
          lines << "- #{criterio['nombre']}: #{criterio['puntaje']}/5. #{criterio['comentario']}"
        end
        lines += list_section('Fortalezas', evaluacion['fortalezas'])
        lines += list_section('A mejorar', evaluacion['mejoras'])
        lines += phrase_section(evaluacion['frases'])
        lines << '' << evaluacion['aviso']
      end

      def list_section(title, items)
        return [] if items.blank?

        ['', "#{title}:"] + items.map { |item| "- #{item}" }
      end

      def phrase_section(frases)
        return [] if frases.blank?

        ['', 'Frases para la próxima:'] + frases.map { |frase| "- Dijiste: \"#{frase['dijo']}\" — Mejor: \"#{frase['mejor']}\"" }
      end

      def no_evaluation_lines(report)
        reason = SIN_EVALUACION_LABEL.fetch(report['motivoSinEvaluacion'], report['motivoSinEvaluacion'].to_s)
        ['', "Esta práctica no tiene evaluación: #{reason}."]
      end
    end
  end
end
