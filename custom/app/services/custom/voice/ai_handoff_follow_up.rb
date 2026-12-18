# frozen_string_literal: true

# Both a "completed" provider status and a dashboard click can be recorded
# without an agent joining the caller. Review this independently of permission
# to dial. This path only writes a private note and the call's own evidence.
class Custom::Voice::AiHandoffFollowUp
  def self.applies?(call)
    call.twilio? && call.incoming? && call.terminal? &&
      (call.ai_resultado == 'traspasada' || call.meta.dig('ai', 'pause_offered_at').present? || call.meta.dig('ai', 'returned_at').present?)
  end

  def initialize(call)
    @call = call
  end

  def perform
    # A late report and the terminal webhook can both schedule the same
    # review. The note and its marker must commit or roll back together.
    reviewed = call.with_lock do
      next unless self.class.applies?(call)
      next if call.meta.dig('ai', 'handoff_outcome')

      joined = connected?
      outcome = joined ? 'connected' : 'unconfirmed'
      attributes = { handoff_outcome: outcome }
      attributes[:status] = 'transferred' if call.ai_resultado == 'traspasada'
      queued_at = call.meta['queued_at']
      finish = joined ? call.accepted_broadcast_at : call.ended_at
      attributes[:handoff_wait_seconds] = [finish.to_i - queued_at.to_i, 0].max if queued_at && finish
      attributes[:handoff_note_id] = review_note!.id unless joined
      call.merge_ai!(attributes)
      !joined
    end
    call.broadcast_voice_call_event(:ai_status, ai_status: call.ai_status, ai_resultado: call.ai_resultado, kind: call.display_kind) if reviewed
  end

  private

  attr_reader :call

  # Both provider events have to fall inside this transfer. The conference
  # broadcast is a whole epoch second. A click or malformed metadata is
  # insufficient even if the carrier marked the whole call completed.
  def connected?
    return false unless call.status == 'completed' && call.accepted_by_agent_id&.positive? && call.started_at

    broadcast = call.accepted_broadcast_at
    return false unless broadcast.is_a?(Integer) && broadcast.positive?

    first = [call.created_at.to_i, call.meta['queued_at'].to_i].max
    last = (call.ended_at || call.updated_at).to_i
    broadcast.between?(first, last) && call.started_at.to_i.between?(first, last)
  end

  # Update the original prompt note if present. Do not assign a paused
  # teammate, reopen a resolved conversation, or imply consent to call.
  def review_note!
    key = 'conversations.voice.ai_missed_handoff'
    text = I18n.t(key, locale: call.account.locale, default: I18n.t(key, locale: :en))
    note_id = call.meta.dig('ai', 'wait_note_id')
    note = note_id && ::Message.find_by(id: note_id, account_id: call.account_id, conversation_id: call.conversation_id, private: true)
    return ::Messages::MessageBuilder.new(nil, call.conversation, { content: text, private: true }).perform unless note

    note.update!(content: text)
    note
  end
end
