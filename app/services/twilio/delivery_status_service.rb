class Twilio::DeliveryStatusService
  pattr_initialize [:params!]
  # Reference: https://www.twilio.com/docs/messaging/api/message-resource#message-status-values

  # A delayed callback must not undo a later receipt observed by the poller.
  def self.advance?(current, target)
    (current == 'sent' && %w[delivered read failed].include?(target)) || (current == 'delivered' && target == 'read')
  end

  # Check uniqueness before filtering out private or incoming rows. A
  # duplicate with a different message type still makes the SID ambiguous.
  def self.public_outbound(inbox, sid, lock:)
    return if sid.blank?

    matches = inbox.messages.where(account_id: inbox.account_id, source_id: sid).limit(2).lock(lock).to_a
    message = matches.first
    message if matches.one? && !message.private? && (message.outgoing? || message.template?)
  end

  def perform
    return unless twilio_channel && supported_status?
    return if params[:AccountSid].present? && twilio_channel.account_sid != params[:AccountSid]

    ::Message.transaction do
      @message = self.class.public_outbound(twilio_channel.inbox, params[:MessageSid], lock: true)
      process_statuses if @message
    end
  end

  private

  def process_statuses
    return unless self.class.advance?(@message.status, status) || (@message.failed? && error_occurred?)

    @message.status = status
    @message.external_error = external_error if error_occurred?
    @message.save!
  end

  def supported_status?
    %w[sent delivered read failed undelivered].include?(params[:MessageStatus])
  end

  def status
    params[:MessageStatus] == 'undelivered' ? 'failed' : params[:MessageStatus]
  end

  def external_error
    return nil unless error_occurred?

    error_message = params[:ErrorMessage].presence
    error_code = params[:ErrorCode]

    if error_message.present?
      "#{error_code} - #{error_message}"
    elsif error_code.present?
      I18n.t('conversations.messages.delivery_status.error_code', error_code: error_code)
    end
  end

  def error_occurred?
    params[:ErrorCode].present? && %w[failed undelivered].include?(params[:MessageStatus])
  end

  def twilio_channel
    @twilio_channel ||= if params[:MessagingServiceSid].present?
                          ::Channel::TwilioSms.find_by(messaging_service_sid: params[:MessagingServiceSid])
                        elsif params[:AccountSid].present? && params[:From].present?
                          ::Channel::TwilioSms.find_by(account_sid: params[:AccountSid], phone_number: params[:From])
                        end
    log_channel_not_found if @twilio_channel.blank?
    @twilio_channel
  end

  def log_channel_not_found
    Rails.logger.warn(
      '[TWILIO] Delivery status channel lookup failed ' \
      "account_sid=#{params[:AccountSid]} " \
      "from=#{params[:From]} " \
      "messaging_service_sid=#{params[:MessagingServiceSid]} " \
      "message_sid=#{params[:MessageSid]}"
    )
  end
end
