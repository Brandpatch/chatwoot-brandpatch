# frozen_string_literal: true

module Custom
  module Api
    module V1
      module Accounts
        # The account-wide switch that stops inbound calls reaching agents
        # while leaving messaging untouched. See Custom::Concerns::Account for
        # why the pause is not expressed through availability or membership.
        #
        # Administrators only. It silences the phone for a whole business, and
        # the people who asked for it are the supervisors running the meeting.
        #
        # Singular on purpose: there is one switch per account, so there is no id
        # to address a second one with.
        class InboundCallPauseController < ::Api::V1::Accounts::BaseController
          before_action :check_admin_authorization?

          def show
            render json: payload
          end

          def update
            if paused?
              duration = params[:duration_minutes]
              return head :unprocessable_entity if params.key?(:duration_minutes) && !%w[15 30 60].include?(duration.to_s)

              Current.account.brandpatch_pause_inbound_calls!(duration_minutes: duration&.to_i)
            else
              Current.account.brandpatch_resume_inbound_calls!(expected_paused_at: params[:expected_paused_at])
            end

            render json: payload
          end

          private

          # Required rather than defaulted: a request that forgot to say which
          # way to move the switch is a bug in the caller, and guessing 'resume'
          # would quietly turn the phones back on in the middle of a meeting.
          def paused?
            ActiveModel::Type::Boolean.new.cast(params.require(:paused))
          end

          def payload
            now = Time.current
            paused_at = Current.account.brandpatch_inbound_calls_paused_at(now: now)
            deadline = paused_at && Current.account.brandpatch_inbound_calls_paused_until

            {
              paused: paused_at.present?,
              paused_at: paused_at&.to_i,
              paused_until: deadline&.to_i,
              seconds_remaining: deadline && deadline.to_i - now.to_i
            }
          end
        end
      end
    end
  end
end
