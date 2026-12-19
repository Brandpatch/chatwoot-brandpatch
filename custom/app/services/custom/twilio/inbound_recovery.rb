# frozen_string_literal: true

class Custom::Twilio::InboundRecovery
  def initialize(inbox, kind, event, repair:)
    @inbox = inbox
    @kind = kind
    @event = event
    @repair = repair
    @time = event.date_created.to_time
    @scope = { inbox_id: inbox.id, account_id: inbox.account_id }
  end

  def perform
    return if recorded?
    return recover unless repair

    ::Twilio::MessageLock.synchronize(inbox, event.sid) { recover unless recorded? }
  end

  private

  attr_reader :inbox, :event, :kind, :time, :scope, :repair

  def recorded?
    return true if kind == :call && Custom::Call.twilio.exists?(**scope, provider_call_id: event.sid)

    ::Message.exists?(**scope, source_id: [event.sid, review_id])
  end

  # A review marker must never suppress a later real webhook.
  def review_id
    "twilio-review:#{event.sid}"
  end

  def recover
    thread = existing_thread
    return :review_no_thread unless thread

    action = if kind == :call
               :review_call
             elsif time < 15.minutes.ago || !thread.open?
               :review_history
             elsif !plain_text?
               :review_content
             else
               :restore_text
             end
    insert(thread, action) if repair
    action
  end

  def plain_text?
    event.num_media.to_s == '0' && event.body.present? && event.body.length <= 150_000 && event.body.exclude?("\x00")
  end

  # Do not infer a contact from a phone suffix, a newer conversation, or
  # a matching number in another account. Never create a contact or thread.
  def existing_thread
    link = verified_contact_inbox
    return unless link

    threads = ::Conversation.where(**scope, contact_id: link.contact_id, contact_inbox_id: link.id)
                            .where.not(status: :resolved).limit(2).lock(repair).to_a
    threads.first if threads.one? && threads.first.created_at <= time
  end

  def verified_contact_inbox
    number = event.from.to_s.delete_prefix('whatsapp:')
    return unless number.match?(RegexHelper::TWILIO_CHANNEL_SMS_REGEX)
    return unless event.from == (inbox.channel.whatsapp? ? "whatsapp:#{number}" : number)

    link = ::ContactInbox.lock(repair).find_by(inbox_id: inbox.id, source_id: event.from)
    link if link && unique_contact?(number, link)
  end

  def unique_contact?(number, link)
    contacts = ::Contact.where(account_id: inbox.account_id, phone_number: number).limit(2).lock(repair).to_a
    contacts.one? && contacts.first.id == link.contact_id && !contacts.first.blocked?
  end

  def insert(thread, action)
    restore = action == :restore_text
    content = restore ? event.body : review_note
    # insert! intentionally avoids dispatch, bot and send callbacks. Keep
    # provider order without changing assignment, waiting_since or status.
    ::Message.insert!( # rubocop:disable Rails/SkipsModelValidations
      scope.merge(conversation_id: thread.id, content: content, processed_message_content: content,
                  content_type: :text, message_type: restore ? :incoming : :outgoing, private: !restore,
                  sender_type: restore ? 'Contact' : nil, sender_id: restore ? thread.contact_id : nil,
                  source_id: restore ? event.sid : review_id, created_at: time, updated_at: Time.current,
                  additional_attributes: { twilio_recovery: action }, content_attributes: {})
    )
    thread.update_columns(last_activity_at: time, updated_at: Time.current) if thread.last_activity_at < time # rubocop:disable Rails/SkipsModelValidations
  end

  def review_note
    key = "conversations.twilio_recovery.#{kind}"
    I18n.t(key, locale: inbox.account.locale, default: I18n.t(key, locale: :en))
  end
end
