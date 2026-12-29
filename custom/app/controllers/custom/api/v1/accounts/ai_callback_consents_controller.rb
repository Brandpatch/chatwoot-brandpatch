# frozen_string_literal: true

# Admin attestation after reviewing explicit consent on a recorded call.
# Neither endpoint starts a call, enrolls old calls or changes inbox flags.
class Custom::Api::V1::Accounts::AiCallbackConsentsController < ::Api::V1::Accounts::BaseController
  before_action :check_admin_authorization?

  def update
    recorded = consent.record!(admin_id: Current.user.id, scope: params.require(:scope),
                               recording_second: params.require(:recording_second), expires_at: params.require(:expires_at))
    head(recorded ? :no_content : :unprocessable_entity)
  end

  def destroy
    head(consent.revoke!(admin_id: Current.user.id) ? :no_content : :not_found)
  end

  private

  def consent
    call = Current.account.custom_calls.find(params[:call_id])
    authorize call.inbox, :show?
    Custom::Voice::AiCallbackConsent.new(call)
  end
end
