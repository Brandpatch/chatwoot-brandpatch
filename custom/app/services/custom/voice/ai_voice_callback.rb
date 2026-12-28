# frozen_string_literal: true

# A requested return to the voice AI. The inbound row owns the only dial
# claim. Twilio's REST response, answer and final status can arrive in any
# order, so all three bind the real outbound SID under that same row lock.
class Custom::Voice::AiVoiceCallback
  SID = /\ACA[0-9a-f]{32}\z/i
  POLICY = Custom::Voice::AiDropReturn

  def initialize(source)
    @source = source
  end

  def dial!
    number = claim_dial!
    return unless number

    leg = create_leg(number)
    bind!(leg.sid)
  rescue ::Twilio::REST::TwilioError, Timeout::Error, IOError, SystemCallError, SocketError => e
    # An ambiguous create is still an attempt. Never try a second number,
    # send the request to an agent, or retry a possibly successful call.
    Rails.logger.warn("VOICE_AI_CALLBACK_FAILED source=#{source.id} error=#{e.class.name}")
    source.with_lock do
      next if source.meta['return_call_id']

      source.update!(meta: source.meta.merge('return_create_failed_at' => Time.current.to_i))
    end
  end

  # Synchronous answering-machine detection. Only an explicit human answer
  # can receive the greeting. A redial, opt-out or pause while ringing wins.
  def answer!(params)
    return unless params[:CallStatus] == 'in-progress'

    bind!(params[:CallSid]) do |call|
      next unless call.ringing? && !call.ai?

      unless params[:AnsweredBy] == 'human' && params[:To].present? && params[:To] == eligible_number(call)
        Custom::Voice::CallStatus::Manager.new(call: call).process_status_update('no_answer')
        next
      end

      call.merge_ai!(status: 'active', started_at: Time.current.iso8601)
      call.broadcast_voice_call_event(:ai_status, ai_status: call.ai_status, ai_resultado: call.ai_resultado, kind: call.display_kind)
      call
    end
  end

  def finish!(params)
    status = Custom::Voice::StatusUpdateService::TWILIO_STATUS_MAP[params[:CallStatus]]
    return unless Custom::Call::TERMINAL_STATUSES.include?(status)

    bind!(params[:CallSid]) do |call|
      next if call.terminal?

      Custom::Voice::StatusUpdateService.new(
        account: source.account, call_sid: call.provider_call_id, call_status: params[:CallStatus], payload: params.to_unsafe_h
      ).perform
    end
  end

  private

  attr_reader :source

  def channel
    source.inbox.channel
  end

  def eligible_number(call = nil)
    return unless POLICY.voice_selected?(source) && channel.ai_takes?(source.contact)
    return unless ENV['VOICE_AI_STREAM_URL'].to_s.start_with?('wss://') && SID.match?(source.provider_call_id)
    return unless source.ai_resultado == 'colgo_cliente' && %w[ended failed].include?(source.ai_status)

    POLICY.new(source).eligible_number(call, review: 'ai_requested')
  end

  def claim_dial!
    source.with_lock do
      next unless source.meta['return_claimed_at'] && !source.meta['return_dial_claimed_at'] && !source.meta['return_call_id']

      number = eligible_number
      next unless number

      source.update!(meta: source.meta.merge('return_dial_claimed_at' => Time.current.to_i))
      number
    end
  end

  def create_leg(number)
    routes = Rails.application.routes.url_helpers
    options = { phone: channel.voice_webhook_key, source_id: source.id }
    channel.client.calls.create(
      from: channel.phone_number, to: number, timeout: 25, machine_detection: 'Enable', machine_detection_timeout: 8,
      url: routes.custom_twilio_voice_ai_callback_url(**options), method: 'POST',
      status_callback: routes.custom_twilio_voice_ai_callback_status_url(**options),
      status_callback_method: 'POST', status_callback_event: %w[completed]
    )
  end

  def bind!(sid)
    return unless SID.match?(sid.to_s) && sid != source.provider_call_id

    source.with_lock do
      next unless source.meta.dig('ai', 'return_review') == 'ai_requested'
      next unless source.meta['return_dial_claimed_at'] && !source.meta['return_create_failed_at']

      call = source.meta['return_call_id'] ? find_call(sid) : create_call!(sid)
      next unless call

      block_given? ? call.with_lock { yield call } : call
    end
  end

  def find_call(sid)
    call = Custom::Call.twilio.find_by(id: source.meta['return_call_id'], provider_call_id: sid,
                                      account_id: source.account_id, inbox_id: source.inbox_id,
                                      conversation_id: source.conversation_id, contact_id: source.contact_id)
    call if call&.meta&.dig('ai_callback_source_id') == source.id
  end

  def create_call!(sid)
    call = Custom::Call.create!(
      account: source.account, inbox: source.inbox, contact: source.contact, conversation: source.conversation,
      provider: :twilio, direction: :outgoing, status: 'ringing', provider_call_id: sid,
      meta: { 'initiated_at' => source.meta['return_dial_claimed_at'], 'caller_id' => channel.phone_number,
              'language' => 'es', 'routing_deferred' => true, 'ai_callback_source_id' => source.id }
    )
    message = Custom::Voice::CallMessageBuilder.new(call).perform!
    call.update!(message_id: message.id, conference_sid: call.default_conference_sid)
    source.update!(meta: source.meta.merge('return_call_id' => call.id))
    call
  end
end
