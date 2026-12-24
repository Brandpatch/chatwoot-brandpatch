# frozen_string_literal: true

module Custom
  module Api
    module V1
      module Accounts
        # Agents who get no calls or chats until they pass their training exam.
        # The call analysis pipeline decides who and calls this; the id is the
        # user's. Administrators only, like the account-wide pause.
        class TrainingPausesController < ::Api::V1::Accounts::BaseController
          before_action :check_admin_authorization?
          before_action :set_agent, only: :update

          def index
            render json: payload
          end

          def update
            Current.account.brandpatch_pause_for_training!(@agent.id)
            render json: payload
          end

          # No lookup: somebody who left the account must still be removable.
          def destroy
            Current.account.brandpatch_resume_from_training!(params[:id])
            render json: payload
          end

          private

          def set_agent
            @agent = Current.account.users.find(params[:id])
          end

          def payload
            { payload: Current.account.brandpatch_training_paused_agents.map { |id, at| { id: id.to_i, paused_at: at } } }
          end
        end
      end
    end
  end
end
