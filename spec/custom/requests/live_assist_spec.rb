# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Custom live assistant', type: :request do
  let(:account) { create(:account) }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:admin) { create(:user, account: account, role: :administrator) }
  let(:settings) { { LIVE_ASSIST_URL: 'https://assist.example.test/assist/', VOICE_AI_STREAM_URL: nil, VOICE_AI_SHARED_SECRET: 'fixture' } }

  before { account.enable_features!('live_assist_brandpatch') }

  def ask(user, env = settings)
    with_modified_env(env) do
      get "/custom/api/v1/accounts/#{account.id}/live_assist", headers: user.create_new_auth_token, as: :json
    end
  end

  def payload
    JSON.parse(Base64.urlsafe_decode64(response.parsed_body['token'].split('.').first))
  end

  it 'gives the address and a token of 30 minutes in the name of whoever asks' do
    freeze_time
    ask(agent)

    expires_at = 30.minutes.from_now.to_i
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body).to include('url' => 'https://assist.example.test/assist/', 'expires_at' => expires_at * 1000)
    expect(payload).to eq(
      'account' => account.id, 'user' => agent.id, 'name' => agent.available_name, 'admin' => false, 'inboxes' => [], 'exp' => expires_at
    )
  end

  it 'says so when the person is an administrator' do
    ask(admin)

    expect(payload).to include('user' => admin.id, 'admin' => true)
  end

  describe 'the inboxes of which they may open any conversation' do
    let(:inbox) { create(:inbox, account: account) }

    before do
      create(:inbox, account: account)
      create(:inbox_member, user: agent, inbox: inbox)
      create(:inbox_member, user: agent, inbox: create(:inbox))
    end

    def limit(permissions)
      role = Custom::CustomRole.create!(account: account, name: 'Fixture', permissions: permissions)
      agent.account_users.find_by!(account: account).update!(brandpatch_custom_role: role)
    end

    it 'are all the ones of the account for an administrator' do
      ask(admin)

      expect(payload['inboxes']).to match_array(account.inboxes.ids)
      expect(payload['inboxes'].size).to eq(2)
    end

    it 'are the ones of this account in which an agent is' do
      ask(agent)

      expect(payload['inboxes']).to eq([inbox.id])
    end

    it 'are the same with a role that opens every conversation' do
      limit(%w[conversation_manage report_manage])
      ask(agent)

      expect(payload['inboxes']).to eq([inbox.id])
    end

    [%w[conversation_unassigned_manage], %w[conversation_participating_manage], %w[contact_manage]].each do |permissions|
      it "are none with a role that only has #{permissions.first}" do
        limit(permissions)
        ask(agent)

        expect(payload['inboxes']).to eq([])
      end
    end
  end

  it 'is not found while the flag is off' do
    account.disable_features!('live_assist_brandpatch')
    ask(agent)

    expect(response).to have_http_status(:not_found)
  end

  it 'is not found when the installation has no assistant' do
    ask(agent, settings.merge(LIVE_ASSIST_URL: nil))

    expect(response).to have_http_status(:not_found)
  end

  it 'refuses a person of another account' do
    ask(create(:user, account: create(:account), role: :administrator))

    expect(response).to have_http_status(:unauthorized)
  end
end
