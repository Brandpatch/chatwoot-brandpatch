# frozen_string_literal: true

# The timestamp in account settings acts as both opt-in and cutoff. Re-enabling
# after a rollback must never revive handoffs from a previous activation.
module Custom::Conversations::HandoffRetries
  SINCE = 'brandpatch_handoff_retries_since'

  # Read the current switch at each enqueue, even after waiting on a
  # conversation lock. Never rely on a cached account from an earlier attempt.
  def self.schedulable?(conversation_id, source_at)
    account = ::Account.uncached do
      ::Account.joins(conversations: :inbox).merge(::Conversation.open)
               .where(inboxes: { enable_auto_assignment: true })
               .find_by(conversations: { id: conversation_id, assignee_id: nil, team_id: nil, assignee_agent_bot_id: nil })
    end
    enabled?(account, source_at)
  end

  def self.enabled?(account, source_at = Time.current)
    return false unless eligible?(account)

    since = account.settings.to_h[SINCE]
    since.is_a?(String) && Time.iso8601(since) <= source_at
  rescue ArgumentError
    false
  end

  def self.enable!(account)
    account.with_lock do
      raise ArgumentError, 'Requires an active account with V1 assignment' unless eligible?(account)
      next if enabled?(account)

      account.update!(settings: account.settings.to_h.merge(SINCE => Time.current.iso8601(6)))
    end
  end

  def self.disable!(account)
    account.with_lock { account.update!(settings: account.settings.to_h.except(SINCE)) }
  end

  # V2 schedules periodic assignment using its own policy and limits.
  def self.eligible?(account)
    account&.active? && !account.feature_enabled?('assignment_v2')
  end
  private_class_method :eligible?
end
