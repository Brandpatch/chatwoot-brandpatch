# frozen_string_literal: true

require 'timeout'

# Fetch up to two pages per stream. The report doubles as a review list
# for events we cannot safely attribute to a Chatwoot conversation.
class Custom::Twilio::EventRecovery
  PAGE = 100
  LIMIT = 2 * PAGE
  SETTLE = 2.minutes
  WINDOW = 30.minutes
  MESSAGE_SID = /\A(?:SM|MM)[a-fA-F0-9]{32}\z/
  CALL_SID = /\ACA[a-fA-F0-9]{32}\z/
  TERMINAL_CALLS = %w[busy no-answer failed canceled completed].freeze

  def initialize(inbox, repair: false, through: SETTLE.ago)
    raise ArgumentError, 'Invalid recovery window' unless through.between?(24.hours.ago, SETTLE.ago)
    raise ArgumentError, 'Invalid Twilio inbox' unless inbox.channel_type == 'Channel::TwilioSms' && inbox.channel.account_id == inbox.account_id

    @inbox = inbox
    @channel = inbox.channel
    @repair = repair == true
    @window = (through - WINDOW)..through
  end

  def perform
    return scan_streams if repair

    ActiveRecord::Base.while_preventing_writes { scan_streams }
  end

  # For an authorized operator in a private console only. Keep provider IDs
  # out of job arguments, reports and logs, and never look up a partial match.
  def review_sid(kind:, ref:)
    filter = streams.fetch(kind)
    matches = fetch(kind, filter).select { |event| relevant?(kind, event) && reference(event) == ref }
    matches.first.sid if matches.one?
  end

  private

  attr_reader :inbox, :channel, :repair, :window, :report

  def streams
    raise ArgumentError, 'A dedicated Twilio number is required' if channel.phone_number.blank? || channel.training?

    filters = channel.whatsapp? ? { message: { to: address }, receipt: { from: address } } : {}
    filters[:call] = { to: address } if channel.voice_enabled? && channel.inbound_calls_enabled?
    filters
  end

  def scan_streams
    @report = { inbox: inbox.id, repair: repair, through: window.end.utc.iso8601, events: [], streams: {} }
    streams.each { |kind, filter| scan(kind, filter) }
    report[:complete] = complete?
    report
  end

  def complete?
    report[:streams].any? && report[:streams].values.all? { |result| result[:covered] } && report[:events].none? { |event| event[:error] }
  end

  def address
    channel.whatsapp? ? "whatsapp:#{channel.phone_number.delete_prefix('whatsapp:')}" : channel.phone_number
  end

  def fetch(kind, filter)
    Timeout.timeout(8) do
      collection = kind == :call ? channel.client.calls : channel.client.messages
      collection.list(**filter, limit: LIMIT, page_size: PAGE)
    end
  end

  def scan(kind, filter)
    rows = fetch(kind, filter)
    report[:streams][kind] = coverage(kind, rows)
    rows.uniq(&:sid).each { |event| inspect_event(kind, event) }
  rescue StandardError => e
    report[:streams][kind] = { error: e.class.name }
  end

  def coverage(kind, rows)
    # Provider lists are by send/creation time. An update on an older
    # outbound message may fall outside even a fully covered send window.
    capped = rows.size == LIMIT
    covered = !capped || rows.any? { |row| row.date_created && row.date_created.to_time < window.begin }
    result = { fetched: rows.size, capped: capped, covered: covered }
    result[:older_updates] = :best_effort if kind == :receipt && capped
    result
  end

  def reference(event)
    Digest::SHA256.hexdigest(event.sid).first(12)
  end

  def inspect_event(kind, event)
    time = kind == :receipt ? event.date_updated : event.date_created
    return unless time && window.cover?(time.to_time)
    return unless relevant?(kind, event)

    result = reconcile(kind, event)
    return unless result

    report[:events] << { kind: kind, time: time.to_time.utc.iso8601, action: result, ref: reference(event) }
  rescue StandardError => e
    report[:events] << { kind: kind, error: e.class.name }
  end

  def relevant?(kind, event)
    return false unless routed_here?(kind, event)
    return receipt?(event) if kind == :receipt
    return false unless event.direction == 'inbound' && event.to == address
    return terminal_call?(event) if kind == :call

    event.sid.to_s.match?(MESSAGE_SID) && event.status == 'received'
  end

  def routed_here?(kind, event)
    return false unless event.account_sid == channel.account_sid
    return true if kind == :call || event.messaging_service_sid.blank?

    # Configured messaging services take precedence over a matching number
    # during live intake, and their messages use a different inbox/SID lock.
    !::Channel::TwilioSms.exists?(messaging_service_sid: event.messaging_service_sid)
  end

  def terminal_call?(event)
    event.sid.to_s.match?(CALL_SID) && event.parent_call_sid.blank? && TERMINAL_CALLS.include?(event.status)
  end

  def receipt?(event)
    event.sid.to_s.match?(MESSAGE_SID) && event.direction == 'outbound-api' && event.from == address &&
      %w[delivered read failed undelivered].include?(event.status)
  end

  def reconcile(kind, event)
    return Custom::Twilio::InboundRecovery.new(inbox, kind, event, repair: repair).perform unless kind == :receipt
    return receipt(event) unless repair

    ::Message.transaction { receipt(event) }
  end

  def receipt(event)
    message = ::Twilio::DeliveryStatusService.public_outbound(inbox, event.sid, lock: repair)
    return :review_receipt unless message && same_recipient?(message, event)

    update_receipt(message, event)
  end

  def same_recipient?(message, event)
    thread = message.conversation
    link = thread.contact_inbox
    thread.inbox_id == inbox.id && thread.account_id == inbox.account_id && link && link.inbox_id == inbox.id && link.source_id == event.to
  end

  def update_receipt(message, event)
    status = event.status == 'undelivered' ? 'failed' : event.status
    return unless ::Twilio::DeliveryStatusService.advance?(message.status, status)

    if repair
      # Avoid message.updated dispatch. Provider error text can contain PII.
      message.update_columns(status: status, updated_at: Time.current) # rubocop:disable Rails/SkipsModelValidations
    end
    status
  end
end
