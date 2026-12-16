# frozen_string_literal: true

class Custom::Voice::AiDropReturnJob < ApplicationJob
  queue_as :default

  # The signed report and terminal webhook can arrive in either order. The
  # source row, not ordering or queue delivery, owns the single-use claim.
  def self.schedule(call)
    return unless call.terminal? && call.incoming? && call.meta&.dig('ai', 'return_review')

    set(wait: 35.seconds).perform_later(call.id)
  end

  def perform(call_id)
    source = Custom::Call.find_by(id: call_id)
    Custom::Voice::AiDropReturn.new(source).perform if source
  end
end
