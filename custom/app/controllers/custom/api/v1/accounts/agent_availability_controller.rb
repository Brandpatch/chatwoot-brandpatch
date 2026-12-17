# frozen_string_literal: true

module Custom
  module Api
    module V1
      module Accounts
        # Daily availability timeline for the whole team or one agent.
        # Behind agent_availability_brandpatch (404 when off) and the reports
        # permission (administrators and roles with report_manage).
        class AgentAvailabilityController < ::Api::V1::Accounts::BaseController
          before_action :ensure_agent_availability_enabled
          before_action :check_authorization

          def show
            range = requested_range
            return render_invalid_range if range.nil?

            render json: Custom::AgentAvailability::TimelineBuilder.new(
              account: Current.account,
              from: range.first,
              to: range.last,
              utc_offset: utc_offset_minutes,
              agent_id: params[:agent_id].presence
            ).perform
          end

          private

          def ensure_agent_availability_enabled
            raise ActiveRecord::RecordNotFound unless Current.account.feature_enabled?('agent_availability_brandpatch')
          end

          def check_authorization
            authorize :report, :view?
          end

          def requested_range
            from = timestamp(params[:since])
            to = timestamp(params[:until])
            from && to && to >= from ? from..to : nil
          end

          def timestamp(value)
            return unless value.to_s.match?(/\A\d+\z/)

            epoch = value.to_i
            Time.zone.at(epoch) if epoch.positive?
          end

          # Minutes east of UTC, as sent by the dashboard (-getTimezoneOffset).
          def utc_offset_minutes
            @utc_offset_minutes ||= params[:utc_offset].to_i.clamp(-14 * 60, 14 * 60)
          end

          def render_invalid_range
            render json: { error: 'since and until are required, as unix timestamps, with until no earlier than since' },
                   status: :unprocessable_entity
          end
        end
      end
    end
  end
end
