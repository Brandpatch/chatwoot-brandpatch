# frozen_string_literal: true

# Derive pending work from the current open episode. A note, assignment or
# pickup click is not contact. Failed deliveries can surface again, without
# relying on a worker to restore a flag cleared when the message was sent.
class Custom::Conversations::HandoffFollowUps
  LIMIT = 100

  def initialize(account)
    @account = account
  end

  def for_user(user)
    visible = ::Conversations::PermissionFilterService.new(account.conversations, user, account).perform
    pending = []
    visible.open.where(assignee_agent_bot_id: nil)
           .select(:id, :display_id, :inbox_id, :assignee_id, :team_id, :created_at, :status_changed_at, :brandpatch_bot_handoff_at)
           .find_in_batches(batch_size: 250) do |threads|
      pending.concat(for_threads(threads))
    end

    { assignment_retries: Custom::Conversations::HandoffRetries.enabled?(account),
      total: pending.size, unassigned: pending.count { |item| item[:assignee_id].nil? },
      items: pending.min_by(LIMIT) { |item| [item[:waiting_since], item[:display_id]] } }
  end

  def for_thread(thread)
    for_threads([thread]).first
  end

  # A sent WhatsApp message can still fail. Keep checking a previously
  # unowned handoff, without assigning while the receipt is outstanding.
  def awaiting_receipt?(thread, source_at)
    return false unless thread.inbox.twilio? || thread.inbox.whatsapp?

    staff_messages([thread.id]).where(created_at: source_at..).order(created_at: :desc, id: :desc)
                               .find { |message| !message.deleted && message.human_response? }&.sent?
  end

  private

  attr_reader :account

  def for_threads(threads)
    ids = threads.map(&:id)
    chats = historical_handoffs(ids)
    calls = call_history(ids)
    replies = last_replies(ids)
    threads.filter_map do |thread|
      entry(thread, thread.brandpatch_bot_handoff_at || chats[thread.id], calls.fetch(thread.id, []), replies[thread.id])
    end
  end

  # Prior installations only have the first handoff per conversation. The
  # open-episode boundary prevents an old event from following a reopen.
  def historical_handoffs(ids)
    ::ReportingEvent.where(account_id: account.id, conversation_id: ids, name: 'conversation_bot_handoff')
                    .joins(:conversation).where('reporting_events.inbox_id = conversations.inbox_id')
                    .group(:conversation_id).maximum(:event_end_time)
  end

  def call_history(ids)
    Custom::Call.twilio.where(account_id: account.id, conversation_id: ids).joins(:conversation)
                .where('calls.inbox_id = conversations.inbox_id AND calls.contact_id = conversations.contact_id')
                .where('calls.updated_at >= COALESCE(conversations.status_changed_at, conversations.created_at)')
                .select(:id, :conversation_id, :provider, :direction, :status, :meta, :created_at, :updated_at, :started_at, :accepted_by_agent_id)
                .group_by(&:conversation_id)
  end

  def staff_messages(ids)
    ::Message.outgoing.where(account_id: account.id, conversation_id: ids, private: false, sender_type: ['User', nil])
             .where.not(status: :failed).where.not(content_type: :voice_call).joins(:conversation)
             .where('messages.inbox_id = conversations.inbox_id')
             .where('messages.created_at >= COALESCE(conversations.status_changed_at, conversations.created_at)')
             .select(:id, :conversation_id, :sender_id, :sender_type, :created_at, :content_attributes,
                     :status, :additional_attributes, :message_type, :content_type).preload(:sender)
  end

  def last_replies(ids)
    staff_messages(ids).each_with_object({}) do |message, latest|
      next if message.deleted || !message.human_response?

      latest[message.conversation_id] = [latest[message.conversation_id], message.created_at].compact.max
    end
  end

  def entry(thread, chat, calls, reply)
    last_contact = [reply, last_join(calls)].compact.max
    chat = nil unless pending_chat?(thread, chat, last_contact)
    missed = missed_handoffs(calls, thread.status_changed_at || thread.created_at, last_contact)
    return unless chat || missed.any?

    { display_id: thread.display_id, inbox_id: thread.inbox_id, assignee_id: thread.assignee_id, team_id: thread.team_id,
      waiting_since: [chat, *missed].compact.min.to_i, chat: chat.present?, missed_calls: missed.size }
  end

  def pending_chat?(thread, chat, last_contact)
    return false unless chat && chat >= (thread.status_changed_at || thread.created_at)

    last_contact.nil? || chat > last_contact
  end

  def last_join(calls)
    calls.filter_map do |call|
      next unless call.status == 'completed' && call.verified_agent_join?

      [call.started_at, Time.zone.at(call.accepted_broadcast_at)].max
    end.max
  end

  def missed_handoffs(calls, opened_at, last_contact)
    calls.filter_map(&:missed_handoff_at).select do |missed_at|
      missed_at >= opened_at && (last_contact.nil? || missed_at > last_contact)
    end
  end
end
