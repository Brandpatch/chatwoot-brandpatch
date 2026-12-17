# frozen_string_literal: true

class Custom::Voice::AiWaitTimeoutJob < ApplicationJob
  queue_as :default

  def perform(call_id)
    call = Custom::Call.find_by(id: call_id)
    return unless call && Custom::Voice::AiHandoff.new(call).expire

    call.broadcast_voice_call_event(:ai_status, ai_status: call.ai_status, ai_resultado: call.ai_resultado, kind: call.display_kind)
  end
end
