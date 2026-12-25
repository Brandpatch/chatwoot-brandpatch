# frozen_string_literal: true

class Custom::Api::V1::Accounts::HandoffFollowUpsController < Api::V1::Accounts::BaseController
  def index
    return head :forbidden unless Current.account_user

    render json: Custom::Conversations::HandoffFollowUps.new(Current.account).for_user(Current.user)
  end
end
