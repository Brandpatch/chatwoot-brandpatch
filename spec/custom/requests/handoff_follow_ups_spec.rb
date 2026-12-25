# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Custom handoff follow-ups', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:account) { create(:account) }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:inbox) { create(:channel_twilio_sms, :with_voice, account: account).inbox }
  let(:conversation) { create(:conversation, account: account, inbox: inbox) }
  let(:url) { "/custom/api/v1/accounts/#{account.id}/handoff_follow_ups" }
  let(:outgoing) { { account: account, conversation: conversation, message_type: :outgoing, sender: agent } }

  around { |example| freeze_time { example.run } }
  before { create(:inbox_member, inbox: inbox, user: agent) }

  def follow_ups
    get url, headers: agent.create_new_auth_token, as: :json
    expect(response).to have_http_status(:ok)
    response.parsed_body
  end

  def report_handoff(chat)
    create(:reporting_event, name: 'conversation_bot_handoff', conversation: chat, account: chat.account, inbox: chat.inbox,
                             user: nil, event_start_time: chat.created_at, event_end_time: Time.current)
  end

  def record_call(**attributes)
    Custom::Call.create!(account: account, inbox: inbox, conversation: conversation, contact: conversation.contact,
                         provider: :twilio, direction: :incoming, status: 'completed', provider_call_id: "CA#{SecureRandom.hex(16)}",
                         **attributes, ended_at: Time.current.to_i)
  end

  def missed_call
    record_call(meta: { 'ai' => { 'resultado' => 'traspasada', 'handoff_outcome' => 'unconfirmed' } })
  end

  it 'groups missed calls and a chat without a note, oldest first, and counts a team without an owner as unassigned' do
    team = create(:team, account: account, allow_auto_assign: false)
    conversation.update!(team: team)
    report_handoff(conversation)
    first = Time.current.to_i
    travel 1.minute
    missed_call
    travel 1.minute
    other = create(:conversation, account: account, inbox: inbox)
    report_handoff(other)
    other.update!(assignee: agent)
    travel 1.minute
    missed_call

    expect(follow_ups).to eq(
      'assignment_retries' => false, 'total' => 2, 'unassigned' => 1,
      'items' => [
        { 'display_id' => conversation.display_id, 'inbox_id' => inbox.id, 'assignee_id' => nil, 'team_id' => team.id,
          'waiting_since' => first, 'chat' => true, 'missed_calls' => 2 },
        { 'display_id' => other.display_id, 'inbox_id' => inbox.id, 'assignee_id' => agent.id, 'team_id' => nil,
          'waiting_since' => other.status_changed_at.to_i, 'chat' => true, 'missed_calls' => 0 }
      ]
    )
  end

  it 'keeps staff visibility independent of retry eligibility and reports the current switch' do
    report_handoff(conversation)
    Custom::Conversations::HandoffRetries.enable!(account)
    expect(follow_ups).to include('assignment_retries' => true, 'total' => 1)
    account.enable_features!('assignment_v2')
    expect(follow_ups).to include('assignment_retries' => false, 'total' => 1)
    Custom::Conversations::HandoffRetries.disable!(account)
    account.disable_features!('assignment_v2')
    expect(follow_ups).to include('assignment_retries' => false, 'total' => 1)
  end

  it 'counts the entire queue while returning only the 100 oldest cases' do
    chats = create_list(:conversation, 101, account: account, inbox: inbox, contact: conversation.contact, contact_inbox: conversation.contact_inbox)
    travel 100.minutes
    chats.each_with_index { |chat, age| chat.update!(brandpatch_bot_handoff_at: age.minutes.ago) }

    result = follow_ups
    expect(result).to include('total' => 101, 'unassigned' => 101)
    expect(result['items'].pluck('waiting_since')).to eq(100.downto(1).map { |age| age.minutes.ago.to_i })
  end

  it 'drops closed episodes, then picks up a second bot handoff without another reporting event' do
    report_handoff(conversation)
    missed_call
    travel 1.minute
    conversation.resolved!
    expect(follow_ups['items']).to be_empty
    travel 1.minute
    conversation.open!
    expect(follow_ups['items']).to be_empty
    conversation.pending!
    travel 1.minute
    conversation.bot_handoff!
    expect(follow_ups['items']).to contain_exactly(include('chat' => true, 'missed_calls' => 0, 'waiting_since' => Time.current.to_i))
  end

  it 'excludes bot-owned chats and ordinary calls without an unconfirmed handoff review' do
    report_handoff(conversation)
    conversation.update!(assignee_agent_bot: create(:agent_bot, account: account))
    other = create(:conversation, account: account, inbox: inbox)
    record_call(conversation: other, contact: other.contact, meta: { 'ai' => { 'resultado' => 'traspasada' } })
    expect(follow_ups['items']).to be_empty
  end

  it 'does not mistake a private note, failed delivery, bot, automation or call record for human contact' do
    report_handoff(conversation)
    missed_call
    travel 1.minute
    create(:message, **outgoing, private: true)
    create(:message, **outgoing, status: :failed)
    create(:message, **outgoing, sender: create(:agent_bot, account: account))
    create(:message, **outgoing, content_attributes: { 'automation_rule_id' => 123 })
    create(:message, **outgoing, additional_attributes: { 'campaign_id' => 456 })
    create(:message, **outgoing, content_type: :voice_call)

    expect(follow_ups['items']).to contain_exactly(include('chat' => true, 'missed_calls' => 1))
  end

  %i[sent delivered read].each do |status|
    it "clears earlier handoffs after a #{status} public staff reply but retains a later miss" do
      report_handoff(conversation)
      missed_call
      travel 1.minute
      create(:message, **outgoing, status: status)
      expect(follow_ups['items']).to be_empty
      travel 1.minute
      missed_call
      expect(follow_ups['items']).to contain_exactly(include('chat' => false, 'missed_calls' => 1, 'waiting_since' => Time.current.to_i))
    end
  end

  it 'restores the handoff when delivery fails after the initial send' do
    report_handoff(conversation)
    travel 1.minute
    message = create(:message, **outgoing)
    expect(follow_ups['items']).to be_empty
    message.update!(status: :failed)
    expect(follow_ups['items']).to contain_exactly(include('chat' => true, 'display_id' => conversation.display_id))
  end

  it 'requires evidence that the agent joined a completed call, beyond the dashboard click' do
    report_handoff(conversation)
    missed_call
    travel 1.minute
    call = record_call(accepted_by_agent: agent, started_at: Time.current)
    expect(follow_ups['total']).to eq(1)
    call.update!(accepted_broadcast_at: Time.current.to_i)
    expect(call.reload).to be_verified_agent_join
    expect(follow_ups['items']).to be_empty
  end

  it 'scopes both counts and rows to accessible inboxes and the staff role' do
    report_handoff(conversation)
    report_handoff(create(:conversation, account: account))
    report_handoff(create(:conversation))
    expect(follow_ups).to include('total' => 1, 'unassigned' => 1, 'items' => [include('display_id' => conversation.display_id)])
    role = Custom::CustomRole.create!(account: account, name: 'Participants', permissions: ['conversation_participating_manage'])
    account.account_users.find_by!(user: agent).update!(brandpatch_custom_role: role)
    expect(follow_ups).to eq('assignment_retries' => false, 'total' => 0, 'unassigned' => 0, 'items' => [])
  end

  it 'refuses a staff member of another account' do
    get url, headers: create(:user, account: create(:account)).create_new_auth_token, as: :json
    expect(response).to have_http_status(:unauthorized)
  end
end
