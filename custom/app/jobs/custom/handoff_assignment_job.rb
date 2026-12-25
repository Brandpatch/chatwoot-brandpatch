# frozen_string_literal: true

# V1 normally tries only as a conversation opens. If everyone was offline,
# give that same inbox another chance, without creating a ticket or dialing.
class Custom::HandoffAssignmentJob < ApplicationJob
  queue_as :handoff_assignment

  # Leave time for an overnight or holiday closure. After the retry window
  # the row remains visible until staff follow up or close the conversation.
  RETRY_WINDOW = 48.hours

  def self.schedule(conversation_id, source_at, call_id: nil, retry_in: nil)
    return unless Custom::Conversations::HandoffRetries.schedulable?(conversation_id, source_at)

    set(wait: retry_in || 2.minutes).perform_later(conversation_id, source_at, call_id: call_id)
  rescue StandardError => e
    # A worker can safely retry a failed reschedule via Sidekiq.
    raise if retry_in

    # The handoff is already committed. Keep it visible in the staff queue,
    # and don't cause a bot or provider to retry a successful transfer.
    Rails.logger.error "Handoff assignment enqueue failed for conversation #{conversation_id}: #{e.class}"
  end

  def perform(conversation_id, source_at, call_id: nil)
    return if source_at < RETRY_WINDOW.ago

    thread = ::Conversation.find_by(id: conversation_id)
    return unless thread

    retry_later = thread.with_lock { retry_needed?(thread, source_at, call_id) }
    return unless retry_later

    delay = source_at < 12.hours.ago ? 30.minutes : 10.minutes
    self.class.schedule(conversation_id, source_at, call_id: call_id, retry_in: delay)
  end

  private

  def retry_needed?(thread, source_at, call_id)
    return false unless eligible?(thread, source_at) && assignment_enabled?(thread, source_at)
    return false unless current_source?(thread, source_at, call_id)

    queue = Custom::Conversations::HandoffFollowUps.new(thread.account)
    item = queue.for_thread(thread)
    return queue.awaiting_receipt?(thread, source_at) unless item
    return true if item[:missed_calls].positive? && thread.account.brandpatch_inbound_calls_paused?

    !assign(thread)
  end

  def eligible?(thread, source_at)
    return false unless thread.open?
    return false if [thread.assignee_id, thread.team_id, thread.assignee_agent_bot_id].any?

    thread.brandpatch_assignment_changed_at.nil? || thread.brandpatch_assignment_changed_at < source_at
  end

  def assignment_enabled?(thread, source_at)
    # Serialize an assignment with an operator disabling the account. Other
    # handoffs may read concurrently. The transaction ends before rescheduling.
    account = ::Account.lock('FOR SHARE').find_by(id: thread.account_id)
    return false unless Custom::Conversations::HandoffRetries.enabled?(account, source_at)
    return false if thread.contact.blocked? || thread.inbox.account_id != thread.account_id

    thread.inbox.enable_auto_assignment?
  end

  def current_source?(thread, source_at, call_id)
    return current_miss?(thread, source_at, call_id) if call_id

    thread.brandpatch_bot_handoff_at == source_at && thread.status_changed_at == source_at
  end

  def current_miss?(thread, source_at, call_id)
    # Only the latest miss owns the retry. A failed callback is not contact.
    call = Custom::Call.twilio.incoming.where(account_id: thread.account_id, conversation_id: thread.id,
                                              inbox_id: thread.inbox_id, contact_id: thread.contact_id)
                       .where("meta #>> '{ai,handoff_outcome}' = 'unconfirmed'").order(created_at: :desc, id: :desc).first
    return false unless call&.id == call_id && call.created_at == source_at

    missed_at = call.missed_handoff_at
    missed_at && missed_at >= (thread.status_changed_at || thread.created_at)
  end

  def assign(thread)
    return false if Custom::Call.active.exists?(account_id: thread.account_id, conversation_id: thread.id)

    service = AutoAssignment::AgentAssignmentService.new(conversation: thread, allowed_agent_ids: thread.inbox.member_ids_with_assignment_capacity)
    return false unless service.assign_under_lock

    thread.save!
  end
end
