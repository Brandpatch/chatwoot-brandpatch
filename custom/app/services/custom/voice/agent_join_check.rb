# frozen_string_literal: true

# A dashboard pickup reserves the call before the browser connects. Each
# timeout belongs to a single reservation, even if the same person retries.
class Custom::Voice::AgentJoinCheck
  KEY = 'agent_join_check'
  GRACE_SECONDS = 15
  DEADLINE_RETRIES = 2
  ENDED_STATUSES = %w[completed canceled failed busy no-answer].freeze

  def self.handoff?(call)
    call.twilio? && call.incoming? && call.ai? && !call.ai_active? && !call.routing_deferred? && call.meta['queued_at'].present?
  end

  # A delayed hangup or webhook from a released reservation cannot control
  # the replacement turn. A fresh manual pickup has its own reservation.
  def self.released?(call, user_id)
    call.accepted_by_agent_id != user_id && Array(call.meta['released_pickup_ids']).include?(user_id)
  end

  # An agent can pick up again. Only the previous browser legs are stale.
  def self.released_leg?(call, sid)
    sid.present? && Array(call.meta['released_leg_sids']).include?(sid)
  end

  def self.pending?(call)
    handoff?(call) && call.ringing? && !call.started_at && !call.accepted_broadcast_at
  end

  # Called inside the click transaction. The queue clock never restarts.
  def self.arm!(call)
    return unless pending?(call)

    schedule!(call, { 'leg_sids' => [] })
  end

  def self.schedule!(call, check)
    token = SecureRandom.uuid
    call.update!(meta: call.meta.merge(KEY => check.merge('token' => token)))
    wait = check['deadline_retry'] ? 5 : call.remaining_queue_seconds.clamp(0, GRACE_SECONDS)
    Custom::Voice::CallRingTimeoutJob.set(wait: wait.seconds).perform_later(call.id, call.current_ring_agent_id, call.accepted_by_agent_id, token)
  end

  # Under the same row lock as entitlement. A leg may be on its way to
  # Twilio but not visible in the conference yet. Track every issued leg.
  def self.record_leg!(call, sid)
    check = call.meta[KEY]
    return unless check

    updated = check.merge('leg_sids' => check.fetch('leg_sids') | [sid])
    call.update!(meta: call.meta.merge(KEY => updated))
  end

  def initialize(call, token, agent_id)
    @call = call
    @token = token
    @agent_id = agent_id
    @ring_agent_id = call.current_ring_agent_id
    @conference_sid = call.twilio_conference_sid
    @customer_sid = call.provider_leg_sid
    @check = call.meta[KEY]
  end

  # Check the full snapshot under lock after all provider IO.
  def current?
    same_claim? && call.meta[KEY] == @check && call.twilio_conference_sid == @conference_sid && call.provider_leg_sid == @customer_sid
  end

  def caller_alone?
    return false if @conference_sid.blank? || @customer_sid.blank? || !browser_legs_ended?

    participants = client.conferences(@conference_sid).participants.list
    participants&.length == 1 && connected_caller?(participants.first)
  rescue ::Twilio::REST::TwilioError, Timeout::Error => e
    Rails.logger.warn("VOICE_JOIN_CHECK_UNAVAILABLE call=#{call.id} error=#{e.class}")
    false
  end

  # Rotate the token before scheduling so duplicate deliveries cannot fork
  # the timer. After cutoff only verify safe cleanup, never offer a new turn.
  def retry_if_pending!
    call.with_lock do
      next unless same_claim?

      check = call.meta.fetch(KEY)
      if call.remaining_queue_seconds <= 0
        check = check.merge('deadline_retry' => check['deadline_retry'].to_i + 1)
        if check['deadline_retry'] > DEADLINE_RETRIES
          Rails.logger.warn("VOICE_JOIN_UNCONFIRMED_AT_DEADLINE call=#{call.id}")
          next
        end
      end
      self.class.schedule!(call, check)
    end
  end

  # The caller has already been verified alone. Save with the next turn
  # (or terminal transition) in the same transaction, never in isolation.
  def release!
    supersede_pickup!
    meta = released_pickup_meta
    meta['rang_agent_ids'] = Array(meta['rang_agent_ids']).map(&:to_i) | [@agent_id]
    meta['ai'] = { 'wait_limit_seconds' => call.inbox.channel.max_wait_seconds }.merge(meta['ai'])
    call.assign_attributes(accepted_by_agent_id: nil, meta: meta)
  end

  private

  attr_reader :call

  def released_pickup_meta
    meta = call.meta.except(KEY)
    meta['released_pickup_ids'] = Array(meta['released_pickup_ids']) | [@agent_id]
    meta['released_leg_sids'] = Array(meta['released_leg_sids']) | @check.fetch('leg_sids')
    meta
  end

  def supersede_pickup!
    turn = Custom::CallRingAttempt.answered.where(call_id: call.id, agent_id: @agent_id).order(:id).last
    turn&.update!(outcome: Custom::CallRingAttempt::SUPERSEDED)
  end

  def client
    @client ||= call.inbox.channel.client
  end

  def same_claim?
    @token.present? && call.meta.dig(KEY, 'token') == @token && @agent_id.present? && call.accepted_by_agent_id == @agent_id &&
      call.current_ring_agent_id == @ring_agent_id && self.class.pending?(call)
  end

  def browser_legs_ended?
    @check.fetch('leg_sids').all? { |sid| sid.present? && ENDED_STATUSES.include?(client.calls(sid).fetch.status) }
  end

  def connected_caller?(participant)
    participant&.label == Custom::Voice::CallerPresence::CONTACT_LABEL && participant.call_sid == @customer_sid && participant.status == 'connected'
  end
end
