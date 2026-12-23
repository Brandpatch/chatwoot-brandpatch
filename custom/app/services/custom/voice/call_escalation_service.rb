# frozen_string_literal: true

# Moves a ringing call past the agent it is currently offered to: on to the next
# eligible agent, or to nobody, in which case the caller keeps waiting in the
# conference until max_wait expires. The ring timeout and an agent declining
# from the widget differ only in why the departing turn closed, which is what
# `outcome` carries.
module Custom
  module Voice
    class CallEscalationService
      pattr_initialize [:call!, :outcome!]

      # reserve_for! checks the expected turn again after locking the call.
      def perform(join_check: nil)
        previous_agent_id = call.current_ring_agent_id || call.accepted_by_agent_id
        agent = next_turn(join_check)
        return :stale if agent == :stale

        Rails.logger.info("VOICE_HANDOFF_JOIN_RELEASED call=#{call.id} reoffered=#{agent.present?}") if join_check
        if agent
          assign_to_agent!(agent, previous_agent_id)
        elsif previous_agent_id
          call.broadcast_voice_call_event(:unassigned)
        end
      end

      private

      def next_turn(join_check)
        rang_ids = Array(call.meta['rang_agent_ids']).map(&:to_i)
        rang_ids |= [call.accepted_by_agent_id] if join_check
        Custom::Voice::CallRouter.new(inbox: call.inbox, exclude_agent_ids: rang_ids, language: call.language)
                                 .reserve_for!(call, outcome: outcome, join_check: join_check)
      end

      def assign_to_agent!(agent, previous_agent_id)
        # The owner follows the turn, so the conversation always belongs to
        # whoever the phone is ringing. See Custom::Call#assign_conversation_to!.
        call.assign_conversation_to!(agent.id)

        call.broadcast_voice_call_event(:ring_reassigned,
                                        previous_agent_id: previous_agent_id,
                                        current_ring_agent_id: agent.id)
      end
    end
  end
end
