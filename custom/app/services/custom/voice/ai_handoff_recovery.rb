# frozen_string_literal: true

# A queue for the team to review, never permission to call. Keep the original
# private report, outcome and ring history. An open conversation can have an
# owner already, including the last agent whose phone rang.
class Custom::Voice::AiHandoffRecovery
  def initialize(call)
    @call = call
  end

  def perform
    call.with_lock do
      ai = call.meta.fetch('ai', {})
      next unless ai['handoff_outcome'] == 'unconfirmed' && ai['handoff_note_id'] && !ai['staff_review_at']

      conversation = call.conversation
      next unless conversation

      conversation.with_lock do
        next if conversation.assignee_agent_bot_id
        next unless Custom::Voice::AiDropReturn.new(call).staff_review?

        assign_owner!(conversation) unless conversation.assignee_id
        call.merge_ai!(staff_review_at: Time.current.to_i)
      end
    end
  end

  # CallFinder has already applied the viewer's permissions. Compute what is
  # still pending at read time, so a redial or staff reply after registration
  # immediately retires the item without losing the original missed call.
  def self.pending(scope)
    scope.incoming.where(status: %w[completed no_answer], accepted_by_agent_id: nil, started_at: nil)
         .where("calls.meta #>> '{ai,staff_review_at}' IS NOT NULL")
         .where("calls.meta #>> '{ai,handoff_outcome}' = 'unconfirmed'")
         .where("calls.meta #>> '{ai,resultado}' = 'traspasada'")
         .where("calls.meta #>> '{ai,return_review}' IN ('note', 'requested')")
         .where("calls.meta->>'return_claimed_at' IS NULL AND calls.meta->>'return_call_id' IS NULL")
         .where(open_case_sql, open_status: ::Conversation.statuses.fetch('open'))
         .where(no_recontact_sql, activity: ::Message.message_types.fetch('activity'), opt_out: Custom::Voice::AiDropReturn::NO_CALL_NOTE)
  end

  def self.open_case_sql
    <<~SQL.squish
      EXISTS (
        SELECT 1 FROM conversations c JOIN contacts person ON person.id = c.contact_id AND person.account_id = c.account_id
        JOIN contact_inboxes ci ON ci.id = c.contact_inbox_id AND ci.contact_id = person.id AND ci.inbox_id = c.inbox_id
        WHERE c.id = calls.conversation_id AND c.account_id = calls.account_id AND c.contact_id = calls.contact_id
        AND c.inbox_id = calls.inbox_id AND c.status = :open_status AND c.assignee_agent_bot_id IS NULL AND NOT person.blocked
        AND ci.source_id = person.phone_number AND NOT EXISTS (
          SELECT 1 FROM contacts other WHERE other.account_id = person.account_id
          AND other.phone_number = person.phone_number AND other.id <> person.id
        )
        AND COALESCE(person.custom_attributes->>'no_llamar', 'false') IN ('false', '0', '')
        AND COALESCE(person.custom_attributes->>'do_not_call', 'false') IN ('false', '0', '')
      ) AND NOT EXISTS (
        SELECT 1 FROM reporting_events r WHERE r.account_id = calls.account_id AND r.conversation_id = calls.conversation_id
        AND r.name = 'conversation_resolved' AND r.event_end_time >= calls.created_at
      )
    SQL
  end

  def self.no_recontact_sql
    <<~SQL.squish
      NOT EXISTS (
        SELECT 1 FROM calls later WHERE later.account_id = calls.account_id AND later.contact_id = calls.contact_id
        AND later.id <> calls.id AND later.created_at >= calls.created_at
      ) AND NOT EXISTS (
        SELECT 1 FROM conversations c JOIN messages m ON m.conversation_id = c.id AND m.account_id = c.account_id
        WHERE c.account_id = calls.account_id AND c.contact_id = calls.contact_id AND m.created_at >= calls.created_at
        AND m.id IS DISTINCT FROM calls.message_id
        AND ((NOT m.private AND m.message_type <> :activity)
          OR (m.private AND m.sender_type = 'AgentBot' AND (m.content_attributes #>> '{}') ~ :opt_out))
      )
    SQL
  end
  private_class_method :open_case_sql, :no_recontact_sql

  private

  attr_reader :call

  def assign_owner!(conversation)
    agent = Custom::Voice::CallRouter.new(inbox: call.inbox).follow_up_agent
    return unless agent

    owner = ::Conversations::AssignmentService.new(conversation: conversation, assignee_id: agent.id).perform
    call.update!(meta: call.meta.merge('follow_up_agent_id' => owner.id)) if owner
  end
end
