# frozen_string_literal: true

# Consent is conditional on losing the call before reaching someone. Neither a
# transfer, a socket close nor a no-answer status is permission on its own.
class Custom::Voice::AiDropReturn
  CONSENT = { 'tipo' => 'si_se_corta', 'consentimiento' => 'explicito', 'intentos' => 1 }.freeze
  RESULTS = { 'colgo_cliente' => 'caller_hung_up', 'traspasada' => 'handoff' }.freeze
  E164 = /\A\+[1-9]\d{6,14}\z/
  AGE_SECONDS = (30..300).freeze
  MAX_STATUS_CHECKS = 4
  STATUS_RETRY_SECONDS = 15
  STATUS_LEASE_SECONDS = 30
  TRIAL_SECONDS = 3600

  # A shared line needs a narrower first rollout than the per-inbox switch.
  # Use a previous inbound call to bind one test window without configuring
  # either phone number in plain text. No previously ended call is eligible.
  def self.trial_scope(previous, expected_number:, issued_at: Time.current.to_i)
    return unless previous.incoming? && previous.twilio? && previous.contact&.phone_number == expected_number

    secret = ENV['VOICE_AI_SHARED_SECRET']
    number = expected_number
    line = previous.inbox.channel.phone_number
    return if secret.to_s.strip.empty? || secret == 'none' || !E164.match?(number.to_s) || !E164.match?(line.to_s)

    fields = [issued_at, previous.account_id, previous.inbox_id, previous.contact_id, line, number]
    digest = OpenSSL::HMAC.hexdigest('SHA256', secret, "return-trial:#{fields.join(':')}")
    "trial:#{issued_at}:#{digest}"
  end

  # Only explicit 'all' permits the regular AI and human workflows. A trial
  # is AI-only. A worker with missing settings must never dial by default.
  def self.full_rollout? = ENV['AI_DROP_RETURN_SCOPE'] == 'all'

  def self.trial_start
    ENV['AI_DROP_RETURN_SCOPE'].to_s[/\Atrial:([0-9]{10}):[0-9a-f]{64}\z/, 1]&.to_i
  end

  def self.in_scope?(source)
    return !source.meta.dig('ai', 'return_trial') if full_rollout?

    issued_at = trial_start
    return false if source.meta.dig('ai', 'return_binding') && source.meta.dig('ai', 'return_trial') != issued_at
    return false unless issued_at && (0...TRIAL_SECONDS).cover?(Time.current.to_i - issued_at)
    return false unless source.created_at && source.created_at.to_i >= issued_at && voice_selected?(source)

    ENV['AI_DROP_RETURN_SCOPE'] == trial_scope(source, expected_number: source.contact&.phone_number, issued_at: issued_at)
  end

  def self.enabled?(source)
    # A live AI callback transferred into the inbound queue is still a return.
    return false if source.meta['ai_callback_source_id']
    return false unless source.incoming? && source.twilio? && source.inbox.channel_type == 'Channel::TwilioSms'
    return false unless source.account.feature_enabled?('ai_drop_return_brandpatch') && source.account.feature_enabled?('auto_dialer_brandpatch')

    channel = source.inbox.channel
    channel.sms? && channel.voice_enabled? && channel.inbound_calls_enabled? && !channel.training? && in_scope?(source)
  end

  # Check all inboxes for the same account/contact. An administrator removing
  # a standing grant is distinct from a caller cancelling pending requests.
  # A late report can be attached to a call older than the pending request.
  def self.opted_out?(contact, since: 0)
    return true unless contact

    Custom::Call.uncached do
      current = ::Contact.find_by(id: contact.id, account_id: contact.account_id)
      next true unless current && current.phone_number == contact.phone_number && !current.blocked?
      next true if %w[do_not_call no_llamar].any? { |key| ActiveModel::Type::Boolean.new.cast(current.custom_attributes&.dig(key)) }

      calls = Custom::Call.where(account_id: current.account_id, contact_id: current.id)
      next true if calls.exists?([<<~SQL, since.to_i])
        meta #>> '{ai,motivo}' = 'no_llamar' OR meta #>> '{ai,callback_consent,do_not_call}' = 'true' OR
        (CASE WHEN meta #>> '{ai,callback_consent,revoked_by}' IS NULL
          THEN meta #>> '{ai,callback_consent,revoked_at}'
          ELSE meta #>> '{ai,callback_consent,caller_revoked_at}'
        END)::bigint >= ?
      SQL

      # Rails store may wrap content_attributes in a JSON string.
      ::Message.where(account_id: current.account_id, conversation_id: current.conversations.select(:id),
                      private: true, sender_type: 'AgentBot').exists?(
        ["(content_attributes #>> '{}') ~ ?", '"alejandro_handoff_reason"\\s*:\\s*"no_llamar"']
      )
    end
  end

  def self.voice_selected?(source)
    ENV.fetch('AI_VOICE_CALLBACK_INBOX_IDS', '').split(',').map(&:strip).include?(source.inbox_id.to_s) &&
      source.account.feature_enabled?('ai_voice_callback_brandpatch')
  end

  # Capture the signed inbound From before a mutable contact or conversation can
  # change. No additional phone number is saved or passed to the job.
  def self.inbound_binding(source, number)
    return unless enabled?(source)
    return unless full_rollout? || source.contact&.phone_number == number

    number_binding(source, number)
  end

  # A signed terminal webhook may arrive after a pause, opt-out or change
  # of contact number. Validate the original destination independently of
  # current eligibility so the call can still close.
  def self.number_binding(source, number)
    return unless E164.match?(number.to_s)

    secret = ENV['VOICE_AI_SHARED_SECRET']
    return if secret.to_s.strip.empty? || secret == 'none'

    identity = [source.account_id, source.inbox_id, source.contact_id, source.conversation_id,
                source.provider_call_id, source.inbox.channel.phone_number, number]
    OpenSSL::HMAC.hexdigest('SHA256', secret, "return:#{identity.join(':')}")
  end

  def self.callback?(call)
    call.dialer&.key?('return_source_id')
  end

  # A terminal write saves the full meta hash. Reload under the same lock as
  # the signed report and customer SID writers. On a return, a late answer
  # must not revive the call after its agent left.
  def self.record_status(call, status)
    return yield unless call.incoming? || callback?(call) || call.meta['ai_callback_source_id']

    call.with_lock do
      next false if call.terminal? || call.status == status

      yield
    end
  end

  def self.review_for(source, report)
    return unless source.meta.dig('ai', 'return_binding') && enabled?(source)
    return if source.meta.dig('ai', 'callback_consent', 'revoked_at')
    return unless report['callSid'] == source.provider_call_id && report['canal'] == 'normal'
    return unless RESULTS.key?(report['resultado']) && report['codigo'] == RESULTS[report['resultado']]
    return if %w[no_llamar pedir_llamada canal_pausado caso_con_persona].include?(report['motivo'])
    return if report.key?('revocarDevolucion') || report['noLlamarPermanente'] == true || report.key?('revisionInterrupcion')

    direct = report['resultado'] == 'colgo_cliente' && report['motivo'].nil?
    if report.key?('devolucionPrevia')
      return unless direct && report['devolucionPrevia'] == true && source.meta.dig('ai', 'return_voice_selected') == true
      return if report.key?('devolucion') || report.key?('devolucionIA')

      return 'ai_requested' if voice_selected?(source) && Custom::Voice::AiCallbackConsent.new(source).current?

      return
    end

    if CONSENT.eql?(report['devolucion'])
      # Record the chosen mode before queueing. An emergency shutoff must
      # suppress a pending AI return, never redirect it to the agent dialer.
      if direct && report['devolucionIA'] == true && source.meta.dig('ai', 'return_voice_selected') == true
        return 'ai_requested'
      end

      return full_rollout? ? 'requested' : nil
    end

    'note' if report['resultado'] == 'traspasada' && full_rollout?
  end

  def self.source_for(outbound)
    Custom::Call.find_by(id: outbound.dialer['return_source_id'], account_id: outbound.account_id,
                         inbox_id: outbound.inbox_id, conversation_id: outbound.conversation_id, contact_id: outbound.contact_id)
  end

  # The signed TwiML request can arrive before the create response saves the
  # customer SID. Recheck the original claim and consent before bridging.
  def self.pickup_allowed?(outbound, params)
    outbound.with_lock do
      next false unless outbound.outgoing? && !outbound.terminal? && outbound.accepted_by_agent_id
      next false unless outbound.dialer['phase'] == 'dialing' && params[:dialer_sid] == outbound.provider_call_id
      next false unless params[:CallSid].present? && params[:To].present?
      next false if outbound.dialer['customer_call_sid'] && outbound.dialer['customer_call_sid'] != params[:CallSid]

      source = source_for(outbound)
      source&.with_lock do
        next false unless source.meta['return_call_id'] == outbound.id && source.meta['return_claimed_at'] && source.meta['return_dial_claimed_at']

        new(source).eligible_number(outbound) == params[:To]
      end
    end
  end

  # The outbound lock is held first. During reservation the source only
  # creates a new outbound row, never locks an existing one. Commit the
  # single use on the source in the same transaction as the outbound phase,
  # so even a stale awaiting_agent snapshot cannot issue a second dial.
  def self.claim_target!(outbound)
    return unless outbound.outgoing? && outbound.ringing? && outbound.accepted_by_agent_id

    source = source_for(outbound)
    source&.with_lock do
      next unless source.meta['return_call_id'] == outbound.id && source.meta['return_claimed_at']
      next :already_claimed if source.meta['return_dial_claimed_at']

      age = Time.current.to_i - outbound.dialer['requested_at'].to_i
      next unless (0...Custom::Voice::DialerCallBuilder::AGENT_JOIN_TIMEOUT.to_i).cover?(age)

      target = new(source).eligible_number(outbound)
      source.update!(meta: source.meta.merge('return_dial_claimed_at' => Time.current.to_i)) if target
      target
    end
  end

  def initialize(source)
    @source = source
  end

  def perform
    check = reserve_status_check
    return unless check

    # Provider IO happens outside both the source and agent reservation locks.
    result = finish_status_check(check, provider_end)
    return result unless result == :claimed

    return Custom::Voice::AiVoiceCallback.new(source).dial! if ai['return_review'] == 'ai_requested'

    note = text(:ai_drop_return)
    Custom::Voice::DialerCallBuilder.assign!(inbox: source.inbox, note: note) do |agent|
      source.with_lock do
        next unless eligible_number

        outbound = Custom::Voice::OutboundCallBuilder.perform!(
          account: source.account, inbox: source.inbox, user: agent, contact: source.contact, conversation: source.conversation,
          dialer: { 'external_id' => "ai-return-#{source.id}", 'return_source_id' => source.id,
                    'phase' => 'awaiting_agent', 'requested_at' => Time.current.to_i }
        )
        source.update!(meta: source.meta.merge('return_call_id' => outbound.id))
        outbound
      end
    end
  rescue Custom::Voice::CallRouter::DialerUnavailable
    source.with_lock do
      next if ai['handoff_note_id'] || !eligible_number

      source.merge_ai!(return_unavailable_note_id: private_note(:ai_return_unavailable).id)
    end
  end

  # A corrected report must not create a second summary. Keep the original
  # result and replace any callback instructions in the existing private notes.
  def supersede_callback_notes!
    source.with_lock do
      requested = ai['callback_advice'] || %w[requested ai_requested].include?(ai['return_review']) || ai['motivo'] == 'pedir_llamada'
      report = existing_note('report_note_id') if requested
      unavailable = existing_note('return_unavailable_note_id')
      warning = text('ai_report.no_callback')
      if report
        replacement = [report.content.to_s.lines.first.to_s.strip, (warning unless unavailable)].compact.join("\n")
        report.update!(content: replacement) unless report.content == replacement
      end
      unavailable.update!(content: warning) if unavailable && unavailable.content != warning
    end
  end

  def eligible_number(outbound = nil, review: 'requested')
    return if review == 'requested' && !self.class.full_rollout?
    return unless ai['return_review'] == review && !ambiguous_transfer? && eligible?(outbound)

    source.contact.phone_number
  end

  private

  attr_reader :source

  def ai
    source.meta.fetch('ai', {})
  end

  def available?
    return false if source.meta.values_at('return_claimed_at', 'return_call_id', 'return_dial_claimed_at', 'return_create_failed_at').any?

    %w[requested ai_requested].include?(ai['return_review']) && !ambiguous_transfer? && eligible?
  end

  # The terminal webhook and the signed report can both enqueue this job.
  # Share one budget across workers. A crash during the read leaves a short
  # lease, never a dial claim. The next worker atomically advances its number.
  def reserve_status_check
    source.with_lock do
      count = source.meta['return_status_checks'].to_i
      due = source.meta['return_status_due_at']
      next if count >= MAX_STATUS_CHECKS || (count.positive? && (!due || due > Time.current.to_i))
      next unless available?

      source.update!(meta: source.meta.merge('return_status_checks' => count + 1, 'return_status_due_at' => Time.current.to_i + STATUS_LEASE_SECONDS))
      [ai['return_review'], ai['return_binding'], count + 1]
    end
  end

  # A pause, new contact, change of number or revocation during the fetch wins.
  # Commit the single-use claim before any agent reservation or outbound create.
  def finish_status_check(check, ended_at)
    source.with_lock do
      count = source.meta['return_status_checks']
      due = source.meta['return_status_due_at']
      next unless due && count == check.last

      meta = source.meta.except('return_status_due_at')
      ended_at = nil unless check == [ai['return_review'], ai['return_binding'], count] && available?
      now = Time.current.to_i
      ended_at = :pending if ended_at.is_a?(Integer) && now >= due
      if ended_at == :pending && count < MAX_STATUS_CHECKS && AGE_SECONDS.cover?(now + STATUS_RETRY_SECONDS - source.ended_at)
        source.update!(meta: meta.merge('return_status_due_at' => now + STATUS_RETRY_SECONDS))
        next :retry_status
      end
      unless ended_at.is_a?(Integer) && AGE_SECONDS.cover?(now - ended_at)
        source.update!(meta: meta)
        next
      end

      source.update!(meta: meta.merge('return_claimed_at' => now, 'return_provider_ended_at' => ended_at))
      :claimed
    end
  end

  def eligible?(outbound = nil)
    return false unless self.class.enabled?(source) && !source.account.brandpatch_inbound_calls_paused?
    return false unless interrupted? && current_contact? && fresh?
    return false if ai['return_saved'] && !Custom::Voice::AiCallbackConsent.new(source).current?
    return false if Custom::CallRingAttempt.exists?(account_id: source.account_id, call_id: source.id, outcome: 'answered')
    return false if ::ReportingEvent.exists?(account_id: source.account_id, conversation_id: source.conversation_id,
                                            name: 'conversation_resolved', event_end_time: source.created_at..)

    !other_contact?(outbound)
  end

  # A transfer can be marked completed without an agent or a ring. This
  # qualifies only for internal review, even with conditional permission.
  def ambiguous_transfer?
    source.status == 'completed' && source.ai_status == 'transferred' && source.ai_resultado == 'traspasada'
  end

  def interrupted?
    # A transfer offered the paused-team message has its own follow-up.
    # Resuming the team later does not turn that ending into a dropped call.
    return false if ai['pause_offered_at']
    return false if source.accepted_by_agent_id || source.started_at || source.end_reason == 'agent_hangup' || ai['motivo'] == 'no_llamar'

    # Twilio can run the Connect action while the caller is still on
    # the line after a transport failure. The automatic fallback may
    # then end without staff answering. A signed *direct* loss and an
    # independent missed-join review must agree before checking Twilio.
    if source.ai_status == 'failed'
      return %w[completed no_answer].include?(source.status) && ai['returned_at'] && ai['handoff_outcome'] == 'unconfirmed' &&
             ai['return_saved'] == true && ai['return_review'] == 'ai_requested' && ai['motivo'].nil? &&
             source.ai_resultado == 'colgo_cliente' && ai['codigo'] == 'caller_hung_up'
    end

    ambiguous_transfer? ||
      (source.status == 'completed' && source.ai_status == 'ended' && source.ai_resultado == 'colgo_cliente') ||
      (source.status == 'no_answer' && source.ai_status == 'transferred' && source.ai_resultado == 'traspasada')
  end

  def current_contact?
    contact = source.contact
    thread = source.conversation
    return false if self.class.opted_out?(contact, since: source.created_at)
    return false unless contact.account_id == source.account_id && source.inbox.account_id == source.account_id
    return false unless thread&.open? && thread.account_id == source.account_id
    return false unless thread.contact_id == contact.id && thread.inbox_id == source.inbox_id
    return false unless thread.contact_inbox&.source_id == contact.phone_number
    # The phone/account index is not unique. An opt-out or later call may live
    # on another contact, including one created while waiting for the agent.
    return false if ::Contact.where(account_id: source.account_id, phone_number: contact.phone_number).where.not(id: contact.id).exists?

    binding = self.class.inbound_binding(source, contact.phone_number)
    binding && ai['return_binding'] == binding
  end

  def fresh?
    now = Time.current.to_i
    return false unless source.ended_at.is_a?(Integer) && AGE_SECONDS.cover?(now - source.ended_at)
    return false if source.meta['return_provider_ended_at'] && !AGE_SECONDS.cover?(now - source.meta['return_provider_ended_at'])

    (0..600).cover?(now - Time.iso8601(ai['report_received_at'].to_s).to_i)
  rescue ArgumentError
    false
  end

  def other_contact?(outbound)
    calls = Custom::Call.where(account_id: source.account_id, contact_id: source.contact_id).where.not(id: [source.id, outbound&.id].compact)
    return true if calls.active.exists? || calls.where(created_at: source.created_at..).exists?
    messages = ::Message.where(account_id: source.account_id, conversation_id: source.contact.conversations.select(:id))
    messages.chat.where(created_at: source.created_at..).where.not(id: [source.message_id, outbound&.message_id].compact).exists?
  end

  # A local timeout can race another webhook. Confirm that this same inbound
  # provider leg has ended before reserving anyone. Never dial on uncertainty.
  def provider_end
    channel = source.inbox.channel
    leg = channel.client.calls(source.provider_call_id).fetch
    return unless leg.direction == 'inbound' && leg.from == source.contact.phone_number && leg.to == channel.phone_number
    return :pending if %w[queued ringing in-progress].include?(leg.status)
    return unless leg.status == 'completed'
    return :pending unless leg.end_time && Time.current.to_i - leg.end_time.to_i >= AGE_SECONDS.min

    leg.end_time.to_i
  rescue ::Twilio::REST::RestError => e
    :pending if [408, 429].include?(e.status_code.to_i) || (500..599).cover?(e.status_code.to_i)
  rescue ::Twilio::REST::TwilioError
    nil
  rescue Timeout::Error, IOError, SystemCallError, SocketError, Faraday::TimeoutError, Faraday::ConnectionFailed
    :pending
  end

  def text(key)
    I18n.t("conversations.voice.#{key}", locale: source.account.locale, default: I18n.t("conversations.voice.#{key}", locale: :en))
  end

  def private_note(key)
    Messages::MessageBuilder.new(nil, source.conversation, { content: text(key), private: true }).perform
  end

  def existing_note(key)
    ai[key] && ::Message.find_by(id: ai[key], account_id: source.account_id, conversation_id: source.conversation_id, private: true)
  end
end
