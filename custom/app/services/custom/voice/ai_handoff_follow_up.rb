# frozen_string_literal: true

# Both a "completed" provider status and a dashboard click can be recorded
# without an agent joining the caller. Review this independently of permission
# to dial. Opted-in accounts can also retry staff assignment after a miss.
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

      review_transfer
    end
    return unless reviewed

    Custom::HandoffAssignmentJob.schedule(call.conversation_id, call.created_at, call_id: call.id)
    call.broadcast_voice_call_event(:ai_status, ai_status: call.ai_status, ai_resultado: call.ai_resultado, kind: call.display_kind)
  end

  private

  attr_reader :call

  def review_transfer
    joined = call.status == 'completed' && call.verified_agent_join?
    attributes = { handoff_outcome: joined ? 'connected' : 'unconfirmed' }
    attributes[:status] = 'transferred' if call.ai_resultado == 'traspasada'
    elapsed = wait_seconds(joined)
    attributes[:handoff_wait_seconds] = elapsed if elapsed
    attributes[:handoff_note_id] = review_note!.id unless joined
    call.merge_ai!(attributes)
    !joined
  end

  def wait_seconds(joined)
    finish = joined ? call.accepted_broadcast_at : call.ended_at
    [finish.to_i - call.meta['queued_at'].to_i, 0].max if finish && call.meta['queued_at']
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
