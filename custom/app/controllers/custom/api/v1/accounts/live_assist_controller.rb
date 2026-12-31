# frozen_string_literal: true

module Custom
  module Api
    module V1
      module Accounts
        # What the dashboard needs to open the live assistant: its address and a
        # token that says who the reader is. Behind live_assist_brandpatch, and
        # 404 as well when the installation has no assistant to point at.
        class LiveAssistController < ::Api::V1::Accounts::BaseController
          TOKEN_TTL = 30.minutes

          def show
            url = Custom::LiveAssist::Address.panel_url
            raise ActiveRecord::RecordNotFound unless url && Current.account.feature_enabled?('live_assist_brandpatch')

            expires_at = TOKEN_TTL.from_now.to_i
            # Milliseconds for the browser, as every time the assistant handles.
            render json: { url: url, token: token(expires_at), expires_at: expires_at * 1000 }
          end

          private

          def token(expires_at)
            Custom::LiveAssist::Token.sign(
              'panel',
              account: Current.account.id,
              user: Current.user.id,
              name: Current.user.available_name,
              admin: Current.account_user.administrator?,
              inboxes: inboxes,
              exp: expires_at
            )
          end

          # The inboxes of which they may open any conversation: the assistant shows
          # what was said in another one only to them. Some roles leave a person with
          # their own conversations, or also the ones of nobody, so the policy is
          # asked about one of somebody else.
          def inboxes
            ids = Current.user.assigned_inboxes.ids
            of_another = ::Conversation.new(inbox_id: ids.first, assignee_id: 0)
            policy(of_another).show? ? ids : []
          end
        end
      end
    end
  end
end
