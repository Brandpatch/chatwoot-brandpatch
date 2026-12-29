# frozen_string_literal: true

# Twilio's RCS sender is rcs:+E164, which is not a valid SMS ContactInbox
# source. Confirm the opt-out with Twilio before matching the underlying phone.
# The suppression ledger is independent. Never send a reply or fire bot events.
class Custom::Twilio::RcsOptOut
  KEYWORDS = ['stop', 'stopall', 'stop all', 'unsubscribe', 'cancel', 'end', 'quit', 'revoke', 'optout', 'opt out', 'opt-out',
              'alto', 'parar', 'detener', 'cancelar', 'baja', 'darme de baja', 'no mas', 'no mas mensajes'].freeze
  FROM = /\Arcs:\+[1-9]\d{7,14}\z/
  TO = /\Arcs:[A-Za-z0-9._-]{1,128}\z/

  def self.matches?(params)
    FROM.match?(params[:From]) && keyword?(params[:Body])
  end

  def self.keyword?(body)
    return false unless body.is_a?(String) && body.length.between?(1, 80)

    KEYWORDS.include?(body.downcase.unicode_normalize(:nfd).gsub(/\p{Mn}/, '').gsub(/[^[:alnum:]-]+/, ' ').strip)
  end

  def initialize(inbox)
    @inbox = inbox
    @channel = inbox.channel
    raise ArgumentError, 'Expected a Twilio SMS service' unless valid_channel?
  end

  def receive(params)
    return :mismatch unless params[:AccountSid] == channel.account_sid && params[:MessagingServiceSid] == channel.messaging_service_sid
    return :mismatch unless TO.match?(params[:To]) && self.class.matches?(params)

    record(params[:SmsSid].presence || params[:MessageSid], params[:To], from: params[:From], repair: true)
  end

  # Operator recovery uses the same provider look-up as live intake. Preview
  # is read only. Never trust the webhook body, timestamps or a supplied phone.
  def record(sid, destination, from: nil, repair: false)
    return :mismatch unless Custom::Twilio::EventRecovery::MESSAGE_SID.match?(sid) && TO.match?(destination)

    event = channel.client.messages(sid).fetch
    return :mismatch unless verified?(event, sid, destination) && (!from || event.from == from)

    return inspect_target(event, false) unless repair == true

    result = nil
    ::Twilio::MessageLock.synchronize(inbox, sid, rcs_source: event.from) do
      result = inspect_target(event, true)
    end
    result
  end

  private

  attr_reader :channel, :inbox

  def valid_channel?
    inbox.channel_type == 'Channel::TwilioSms' && channel.sms? && channel.account_id == inbox.account_id &&
      channel.messaging_service_sid.present? && !channel.training?
  end

  def verified?(event, sid, destination)
    event.sid == sid && event.account_sid == channel.account_sid && event.messaging_service_sid == channel.messaging_service_sid &&
      event.to == destination && FROM.match?(event.from) && event.direction == 'inbound' && event.status == 'received' &&
      event.num_media.to_s == '0' && (event.date_sent || event.date_created) &&
      (event.date_sent || event.date_created).to_time <= Time.current && self.class.keyword?(event.body)
  end

  def inspect_target(event, repair)
    prior = ::Message.where(account_id: inbox.account_id, source_id: event.sid).limit(2).to_a
    return prior_status(prior, event) if prior.any?

    number = event.from.delete_prefix('rcs:')
    link = ::ContactInbox.where(inbox_id: inbox.id, source_id: number).lock(repair).first
    contacts = ::Contact.where(account_id: inbox.account_id, phone_number: number).limit(2).lock(repair).to_a
    return :conflict if contacts.many? || (link && link.contact_id != contacts.first&.id)
    return :preview unless repair

    insert(event, number, contacts.first, link)
    :recorded_now
  end

  def prior_status(prior, event)
    receipt = prior.first
    return :conflict unless prior.one? && receipt.inbox_id == inbox.id && receipt.incoming? && receipt.sender_type == 'Contact'

    contact = receipt.sender
    return :conflict unless contact&.account_id == inbox.account_id && contact.phone_number == event.from.delete_prefix('rcs:')

    :recorded
  end

  # Bypass callbacks like InboundRecovery. Keep the original time, never
  # re-open or reassign a thread, and do not change any consent settings.
  def insert(event, number, contact, link)
    at = (event.date_sent || event.date_created).to_time
    contact_id = contact&.id || ::Contact.insert!({ account_id: inbox.account_id, phone_number: number, name: number }).rows.first.first
    link_id = link&.id || ::ContactInbox.insert!({ inbox_id: inbox.id, contact_id: contact_id, source_id: number,
                                                  pubsub_token: ::ContactInbox.generate_unique_secure_token }).rows.first.first
    scope = { account_id: inbox.account_id, inbox_id: inbox.id, contact_id: contact_id, contact_inbox_id: link_id }
    thread = ::Conversation.where(scope).where(created_at: ..at).order(created_at: :desc, id: :desc).lock.first
    thread_id = thread&.id || ::Conversation.insert!(scope.merge(status: :resolved, created_at: at, last_activity_at: at)).rows.first.first

    ::Message.insert!({ account_id: inbox.account_id, inbox_id: inbox.id, conversation_id: thread_id,
                        content: event.body, processed_message_content: event.body, content_type: :text, message_type: :incoming,
                        sender_type: 'Contact', sender_id: contact_id, source_id: event.sid, created_at: at, updated_at: Time.current,
                        additional_attributes: { twilio_transport: 'rcs', twilio_opt_out: true }, content_attributes: {} })
  end
end
