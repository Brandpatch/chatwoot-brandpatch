# frozen_string_literal: true

# A standing permission belongs to a recorded inbound call on the same
# number and line. Never read it from editable contact attributes. The
# caller must have expressly agreed to future automated returns, separately
# from key 9 or a spoken request that applies to one call.
class Custom::Voice::AiCallbackConsent
  POLICY = Custom::Voice::AiDropReturn
  SCOPE = 'one_ai_return_per_interrupted_public_answer'
  MAX_SECONDS = 30 * 24 * 60 * 60

  def initialize(call)
    @call = call
  end

  def record!(admin_id:, scope:, recording_second:, expires_at:)
    call.with_lock do
      now = Time.current.to_i
      next false unless scope == SCOPE && recording_second.is_a?(Integer) && expires_at.is_a?(Integer)
      next false unless (0...call.meta.dig('ai', 'segundos').to_i).cover?(recording_second)
      next false unless call.ended_at.is_a?(Integer) && call.ended_at <= now && expires_at > now && expires_at <= call.ended_at + MAX_SECONDS
      next false if POLICY.opted_out?(call.contact, since: call.created_at)
      next false unless POLICY.voice_selected?(call) && evidence?(call)
      next false if call.meta.dig('ai', 'callback_consent') || call.meta.dig('ai', 'motivo') == 'no_llamar'

      prior = latest
      next false if prior && prior.created_at >= call.created_at

      # A recording made before withdrawal cannot reinstate permission.
      revoked_at = prior&.meta&.dig('ai', 'callback_consent', 'revoked_at')
      next false if revoked_at && revoked_at >= call.created_at.to_i

      consent = { 'scope' => scope, 'recording_second' => recording_second, 'admin_id' => admin_id,
                  'recorded_at' => now, 'expires_at' => expires_at, 'recording_id' => call.brandpatch_ai_recording.blob.id }
      call.merge_ai!(callback_consent: consent)
      true
    end
  end

  def revoke!(admin_id:)
    call.with_lock do
      consent = call.meta.dig('ai', 'callback_consent')
      next false unless consent && consent['scope'] == SCOPE

      unless consent['revoked_at']
        call.merge_ai!(callback_consent: consent.merge('revoked_at' => Time.current.to_i, 'revoked_by' => admin_id))
      end
      true
    end
  end

  # Cache only the identity of the grant at admission. A new grant must
  # never authorize an older stream, queued request or already ringing leg.
  def active_id
    return if call.account.brandpatch_inbound_calls_paused?

    # The provider check and the dial can run in the same job while a
    # separate request revokes permission. Never reuse its cached read.
    Custom::Call.uncached do
      prior = latest
      next unless prior && prior.created_at < call.created_at
      next if POLICY.opted_out?(call.contact, since: prior.created_at)

      grant = prior.meta.dig('ai', 'callback_consent')
      next unless grant['scope'] == SCOPE && !grant['revoked_at'] && grant['expires_at'] > Time.current.to_i
      next unless grant['recorded_at'] < call.created_at.to_i && evidence?(prior)
      next unless grant['recording_id'] == prior.brandpatch_ai_recording.blob.id

      prior.id
    end
  end

  def current?
    id = call.meta.dig('ai', 'return_consent_id')
    id && id == active_id
  end

  # The token is single-call, even though the recorded agreement persists.
  # The signed voice report still has to confirm a qualifying interruption.
  def stream_token(from, to)
    return unless call.meta.dig('ai', 'return_voice_selected') == true && call.meta.dig('ai', 'return_consent_id')
    return unless POLICY.voice_selected?(call) && call.contact&.phone_number == from && call.inbox.channel.phone_number == to
    return unless bound?(call) && current?

    OpenSSL::HMAC.hexdigest('SHA256', ENV.fetch('VOICE_AI_SHARED_SECRET'), "return-opt-in:#{call.provider_call_id}:#{from}:#{to}")
  end

  private

  attr_reader :call

  # Same indexed contact history as the recontact check. Include signed
  # opt-outs from a callback leg. Never fall back to an older grant.
  def latest
    Custom::Call.where(account_id: call.account_id, inbox_id: call.inbox_id, contact_id: call.contact_id)
                .where("calls.meta #>> '{ai,callback_consent}' IS NOT NULL").order(created_at: :desc, id: :desc).first
  end

  def evidence?(prior)
    prior.status == 'completed' && prior.brandpatch_ai_recording.attached? && bound?(prior)
  end

  def bound?(prior)
    return false unless prior.account_id == call.contact&.account_id && prior.account_id == prior.inbox.account_id

    binding = POLICY.inbound_binding(prior, call.contact.phone_number)
    return false unless binding && binding == prior.meta.dig('ai', 'return_binding')

    line = prior.inbox.channel.phone_number
    POLICY::E164.match?(line.to_s) && line != call.contact.phone_number
  end
end
