# frozen_string_literal: true

# While automatic ringing is paused the team can still answer manually. Let
# callers opt in to that wait. Until then keep the call deferred and with the
# AI so neither the queue nor a manual pickup can claim an empty conference.
class Custom::Voice::AiHandoff
  def initialize(call)
    @call = call
  end

  def start(completed:)
    call.with_lock do
      next reconcile_close! if call.terminal?
      next existing_route unless call.ai_active?
      next close_unattended! if completed && offered?
      next finish_ai! if completed
      next :prompt if offered?
      next offer_wait! if call.account.brandpatch_inbound_calls_paused?

      route!
    end
  end

  def choose(wait:)
    call.with_lock do
      next :closed unless offered?
      next reconcile_close! if call.terminal?
      next existing_route unless call.ai_active?

      wait ? route! : close_unattended!
    end
  end

  # A disconnect during Gather can mean its action never reaches us. A late
  # timeout must never close a caller who already chose to join the queue.
  def expire
    call.with_lock do
      next unless offered? && call.ai_active?

      call.terminal? ? reconcile_close! : close_unattended!
    end
  end

  private

  attr_reader :call

  def offered?
    call.meta.dig('ai', 'pause_offered_at').present?
  end

  def existing_route
    call.routing_deferred? ? :route : :conference
  end

  # A terminal provider status can beat the Connect or Gather action.
  # Keep its original end time, and never reopen the caller's line.
  def reconcile_close!
    return :closed unless call.ai_active?

    if offered? || call.ai_resultado == 'traspasada'
      call.merge_ai!(status: handoff_status)
    else
      call.merge_ai!(status: 'ended', ended_at: Time.current.iso8601)
      Custom::Voice::AiDropReturnJob.schedule(call)
    end
    :reconciled
  end

  def offer_wait!
    call.merge_ai!(pause_offered_at: Time.current.iso8601)
    note = I18n.t('conversations.voice.ai_pause', locale: call.account.locale, default: I18n.t('conversations.voice.ai_pause', locale: :en))
    ::Messages::MessageBuilder.new(nil, call.conversation, { content: note, private: true }).perform
    Custom::Voice::AiWaitTimeoutJob.set(wait: 35.seconds).perform_later(call.id)
    :prompt
  end

  def route!
    # The customer is already on the line. From this point the agent-facing
    # leg follows the inbound queue, including presence checks and timeouts.
    # The provider SID, outbound message and source link remain unchanged.
    call.update!(direction: :incoming) if call.meta['ai_callback_source_id']
    call.merge_ai!(status: handoff_status, returned_at: Time.current.iso8601)
    :route
  end

  def handoff_status
    call.ai_resultado == 'traspasada' ? 'transferred' : 'failed'
  end

  def close_unattended!
    call.merge_ai!(status: handoff_status, pause_ended_at: Time.current.iso8601)
    finish!('no_answer')
  end

  def finish_ai!
    # If the caller left just as the handoff was requested, no one
    # answered. 'ended' would give the AI credit for a resolution.
    status = call.ai_resultado == 'traspasada' ? 'transferred' : 'ended'
    call.merge_ai!(status: status, ended_at: Time.current.iso8601)
    finish!('completed')
  end

  def finish!(status)
    duration = [Time.current.to_i - call.initiated_at.to_i, 0].max
    Custom::Voice::CallStatus::Manager.new(call: call).process_status_update(status, duration: duration)
    :finished
  end
end
