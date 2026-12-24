# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Custom training pauses', type: :request do
  let(:account) { create(:account) }
  let(:admin) { create(:user, account: account, role: :administrator) }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:colleague) { create(:user, account: account, role: :agent) }
  let(:channel) { create(:channel_twilio_sms, :with_voice, account: account) }
  let(:inbox) { channel.inbox }
  let(:url) { "/custom/api/v1/accounts/#{account.id}/training_pauses" }
  let(:online) { { agent.id.to_s => 'online', colleague.id.to_s => 'online' } }

  before do
    [agent, colleague].each { |user| create(:inbox_member, inbox: inbox, user: user) }
    allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id).and_return(online)
  end

  def waiting_call
    conversation = create(:conversation, account: account, inbox: inbox, assignee: colleague)
    Custom::Call.create!(account: account, inbox: inbox, conversation: conversation, contact: conversation.contact,
                         provider: :twilio, direction: :incoming, status: 'ringing', provider_call_id: "CA#{SecureRandom.hex(8)}")
  end

  def pick_up(call, user)
    post "/custom/api/v1/accounts/#{account.id}/inboxes/#{inbox.id}/conference",
         params: { conversation_id: call.conversation.display_id, call_sid: call.provider_call_id },
         headers: user.create_new_auth_token, as: :json
  end

  describe 'the switch' do
    it 'pauses, keeps the first date when repeated, and resumes' do
      freeze_time
      put "#{url}/#{agent.id}", headers: admin.create_new_auth_token, as: :json
      started = Time.current.to_i
      travel 1.hour
      put "#{url}/#{agent.id}", headers: admin.create_new_auth_token, as: :json
      expect(response.parsed_body['payload']).to eq([{ 'id' => agent.id, 'paused_at' => started }])

      delete "#{url}/#{agent.id}", headers: admin.create_new_auth_token, as: :json
      expect(response.parsed_body['payload']).to be_empty
    end

    it 'keeps the other settings of the account' do
      account.brandpatch_pause_inbound_calls!
      put "#{url}/#{agent.id}", headers: admin.create_new_auth_token, as: :json

      expect(account.reload.brandpatch_inbound_calls_paused?).to be(true)
      expect(account.brandpatch_training_paused?(agent.id)).to be(true)
    end

    it 'refuses agents, and users of another account' do
      put "#{url}/#{colleague.id}", headers: agent.create_new_auth_token, as: :json
      expect(response).to have_http_status(:unauthorized)

      put "#{url}/#{create(:user).id}", headers: admin.create_new_auth_token, as: :json
      expect(response).to have_http_status(:not_found)
      expect(account.reload.brandpatch_training_paused_ids).to be_empty
    end
  end

  describe 'calls' do
    before { account.brandpatch_pause_for_training!(agent.id) }

    it 'rings only the agents who are not paused' do
      picked = Array.new(2) do
        Custom::Voice::CallRouter.new(inbox: inbox, preferred_agent_id: agent.id).reserve_for!(waiting_call)
      end

      expect(picked).to eq([colleague, nil])
    end

    it 'rings them again after they pass' do
      account.brandpatch_resume_from_training!(agent.id)

      expect(Custom::Voice::CallRouter.new(inbox: inbox, preferred_agent_id: agent.id).reserve_for!(waiting_call)).to eq(agent)
    end

    it 'does not let a paused agent take a waiting call by hand' do
      call = waiting_call
      pick_up(call, agent)

      expect(response).to have_http_status(:conflict)
      expect(call.reload.accepted_by_agent_id).to be_nil
    end

    it 'lets them finish a call that was already theirs' do
      call = waiting_call
      # With the caller's arrival on record, the pickup does not ask Twilio for it.
      call.update!(current_ring_agent: agent, meta: { 'caller_joined_at' => Time.current.to_i })
      pick_up(call, agent)

      expect(response).to have_http_status(:success)
      expect(call.reload.accepted_by_agent_id).to eq(agent.id)
    end
  end

  describe 'chats' do
    before { inbox.update!(enable_auto_assignment: true) }

    it 'gives new chats to the others' do
      account.brandpatch_pause_for_training!(agent.id)
      chats = create_list(:conversation, 3, account: account, inbox: inbox, assignee: nil)

      expect(chats.map { |chat| chat.reload.assignee }.uniq).to eq([colleague])
    end

    it 'hands on a resolved chat when the customer writes again' do
      chat = create(:conversation, account: account, inbox: inbox, assignee: agent, status: :resolved)
      account.brandpatch_pause_for_training!(agent.id)
      chat.reload.open!

      expect(chat.reload.assignee).to eq(colleague)
    end

    it 'leaves it with them when nobody else is online' do
      online.delete(colleague.id.to_s)
      chat = create(:conversation, account: account, inbox: inbox, assignee: agent, status: :resolved)
      account.brandpatch_pause_for_training!(agent.id)
      chat.reload.open!

      expect(chat.reload.assignee).to eq(agent)
    end

    it 'leaves them the conversations they open themselves, like a practice' do
      account.brandpatch_pause_for_training!(agent.id)
      Current.user = agent
      chat = create(:conversation, account: account, inbox: inbox, assignee: agent, status: :resolved)
      chat.open!

      expect(chat.reload.assignee).to eq(agent)
    ensure
      Current.reset
    end
  end
end
