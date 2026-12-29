# frozen_string_literal: true

class Custom::Voice::AiDropReturnJob < ApplicationJob
  queue_as :default

  # The signed report and terminal webhook can arrive in either order. The
  # source row, not ordering or queue delivery, owns the single-use claim.
  def self.schedule(call)
    return unless call.terminal? && call.incoming? && call.meta&.key?('ai')
    return unless call.meta.dig('ai', 'return_review') || Custom::Voice::AiHandoffFollowUp.applies?(call)

    set(wait: 35.seconds).perform_later(call.id)
  end

  def perform(call_id)
    source = Custom::Call.find_by(id: call_id)
    return unless source&.meta&.key?('ai')

    Custom::Voice::AiHandoffFollowUp.new(source).perform if Custom::Voice::AiHandoffFollowUp.applies?(source)
    # The review cannot enable a callback. Only an independently recorded,
    # signed request may enter the existing callback policy.
    return unless %w[requested ai_requested].include?(source.meta.dig('ai', 'return_review'))

    result = Custom::Voice::AiDropReturn.new(source).perform
    return unless result == :retry_status

    self.class.set(wait: Custom::Voice::AiDropReturn::STATUS_RETRY_SECONDS.seconds).perform_later(source.id)
  end
end
