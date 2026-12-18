# frozen_string_literal: true

# Closes the open available/busy spans of agents whose dashboard heartbeat
# expired. The span ends at last heartbeat + HEARTBEAT_GRACE (not at sweep
# time) and an offline span opens from that same instant. When Redis has no
# heartbeat score for the agent, the span is closed as offline at sweep time.
class Custom::AgentAvailability::SweepJob < ApplicationJob
  queue_as :scheduled_jobs

  def perform
    now = Time.current

    Custom::AgentAvailabilitySpan.open.where(state: %w[available busy]).find_each do |span|
      last_heartbeat = Custom::AgentAvailability::Tracker.last_heartbeat_at(span.account_id, span.user_id)
      next if last_heartbeat && now - last_heartbeat <= Custom::AgentAvailability::Tracker::HEARTBEAT_GRACE

      ended_at = last_heartbeat ? last_heartbeat + Custom::AgentAvailability::Tracker::HEARTBEAT_GRACE : now
      Custom::AgentAvailability::Tracker.transition(
        account_id: span.account_id,
        user_id: span.user_id,
        state: 'offline',
        at: ended_at
      )
    end
  end
end
