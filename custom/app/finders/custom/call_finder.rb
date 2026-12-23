# frozen_string_literal: true

module Custom
  class CallFinder
    RESULTS_PER_PAGE = 25

    # 'active' is a call the AI currently has. The AI-only outcomes are
    # Custom::Call's SQL twins of kind_for, so a chip lists exactly the calls the
    # bubble labels that way. ai_handed_off is every call that came back from
    # the AI to the agents, asked for or because the voice server failed: its
    # kind stays whatever the agents made of it, so it has no kind of its own.
    AI_STATUS_FILTERS = {
      'with_ai' => ->(scope) { scope.where("calls.meta->'ai'->>'status' = 'active'") },
      'ai_resolved' => ->(scope) { scope.ai_resolved },
      'ai_unconfirmed' => ->(scope) { scope.ai_unconfirmed },
      'ai_follow_up' => ->(scope) { Custom::Voice::AiHandoffRecovery.pending(scope) },
      'ai_handed_off' => ->(scope) { scope.where("calls.meta->'ai'->>'status' IN ('transferred', 'failed')") },
      'ai_abandoned' => ->(scope) { scope.ai_abandoned }
    }.freeze

    def initialize(current_user, current_account, params)
      @current_user = current_user
      @current_account = current_account
      @params = params
    end

    def perform
      { calls: paginated_calls, count: filtered.count }
    end

    # Every filter the list applies, without the page window. The screen takes
    # one page of this and the CSV export takes all of it, so a file downloaded
    # from the list covers exactly the calls the list was showing — including
    # the visibility rules, which is what keeps an agent's export to their own
    # calls without the export having to know anything about permissions.
    def filtered
      @filtered ||= begin
        @calls = @current_account.custom_calls
        filter_by_visibility
        filter_by_status
        filter_by_attendance
        filter_by_direction
        filter_by_inbox
        filter_by_agent
        filter_by_date_range
        filter_by_ai_status
        @calls
      end
    end

    private

    # Everyone else only ever sees their own calls, and only within the
    # conversations they are allowed to read.
    def filter_by_visibility
      return if account_wide_access?

      @calls = belonging_to(@calls, @current_user.id).where(conversation_id: accessible_conversations)
    end

    # A call is an agent's own if they took it, or if they were given a turn,
    # lost it, and nobody else ended up taking it either.
    #
    # The second half is what makes their own missed calls reachable at all: a
    # call nobody answered carries no accepted_by_agent_id, so reading that
    # column alone left the Missed tab unable to return a single row.
    #
    # It is also why the second half has to exclude the calls somebody
    # answered. Declining does not end a call — the router passes it to the
    # next agent, who often answers — so a turn the agent lost is not proof the
    # call stayed unanswered. Without that exclusion the list handed them a
    # call another agent took, with its recording and its conversation, over a
    # row reading "answered by" somebody else.
    def belonging_to(scope, agent_id)
      # A review is assigned after the call and may never have rung.
      # Follow the live owner, never a historical routing hint. The inbox
      # permission check still applies, including on the CSV export.
      if @params[:ai_status] == 'ai_follow_up'
        assigned = @current_account.conversations.where(assignee_id: agent_id).select(:id)
        return scope.where(conversation_id: assigned)
      end

      scope.where(
        "calls.accepted_by_agent_id = :agent_id OR (calls.id IN (:missed) AND NOT (#{Custom::Call::ANSWERED_SQL}))",
        agent_id: agent_id,
        missed: missed_turn_call_ids(agent_id)
      )
    end

    def missed_turn_call_ids(agent_id)
      Custom::CallRingAttempt.where(
        agent_id: agent_id,
        outcome: Custom::CallRingAttempt::MISSED_OUTCOMES
      ).select(:call_id)
    end

    def accessible_conversations
      ::Conversations::PermissionFilterService.new(
        @current_account.conversations, @current_user, @current_account
      ).perform.select(:id)
    end

    def account_wide_access?
      account_user = Current.account_user
      account_user&.administrator? ||
        account_user&.brandpatch_custom_role&.permissions&.include?('report_manage')
    end

    def filter_by_status
      @calls = @calls.where(status: Custom::Call.status_from_display(@params[:status])) if @params[:status].present?
    end

    # Whether an agent was on the call is not a status: a caller who hangs up
    # while it rings lands on 'completed' with nobody on it. Only terminal calls
    # can be judged, since a ringing one has not failed to be attended yet.
    # Shares Custom::Call's definition so this list and the reports agree.
    #
    # A call the AI resolved on its own has no agent either, so .unanswered
    # alone would put it on the Missed tab — it is excluded here the same way
    # Custom::Voice::CallStatsBuilder#unattended_calls excludes it. A call the
    # caller abandoned on the AI (COM-1816) is NOT excluded: nobody solved
    # anything there either, so it belongs on the Missed tab same as any other
    # unattended call.
    def filter_by_attendance
      return if @params[:attended].blank?

      @calls = @calls.where(status: Custom::Call::TERMINAL_STATUSES)
      @calls = if ActiveModel::Type::Boolean.new.cast(@params[:attended])
                 @calls.answered
               else
                 @calls.unanswered.where.not(id: @calls.ai_resolved.select(:id))
               end
    end

    def filter_by_ai_status
      filter = AI_STATUS_FILTERS[@params[:ai_status]]
      @calls = filter.call(@calls) if filter
    end

    def filter_by_direction
      @calls = @calls.where(direction: Custom::Call.direction_from_label(@params[:direction])) if @params[:direction].present?
    end

    def filter_by_inbox
      @calls = @calls.where(inbox_id: @params[:inbox_id]) if @params[:inbox_id].present?
    end

    # Same definition as visibility, so filtering by an agent answers the same
    # question the figures above the list do. Reading accepted_by_agent_id
    # alone here undid filter_by_visibility for the agent themselves, since the
    # page always sends their own id: their missed calls made it past the
    # visibility check and were dropped again one line later.
    def filter_by_agent
      @calls = belonging_to(@calls, @params[:agent_id]) if @params[:agent_id].present?
    end

    def filter_by_date_range
      return if @params[:since].blank? || @params[:until].blank?

      @calls = @calls.where(created_at: Time.zone.at(@params[:since].to_i)..Time.zone.at(@params[:until].to_i))
    end

    def paginated_calls
      filtered.includes(:contact, :conversation, :accepted_by_agent, inbox: :channel)
              .order(created_at: :desc)
              .page(@params[:page] || 1)
              .per(RESULTS_PER_PAGE)
    end
  end
end
