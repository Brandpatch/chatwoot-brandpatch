# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Custom Twilio AI handoff', type: :request do
  include ActiveSupport::Testing::TimeHelpers

  let(:account) { create(:account) }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:channel) { create(:channel_twilio_sms, :with_voice, account: account) }
  let(:conversation) { create(:conversation, account: account, inbox: channel.inbox) }
  let(:call) do
    Custom::Call.create!(account: account, inbox: channel.inbox, conversation: conversation, contact: conversation.contact,
                         provider: :twilio, direction: :incoming, status: 'ringing', provider_call_id: 'CAhandoff',
                         meta: { 'initiated_at' => 298.seconds.ago.to_i, 'language' => 'es', 'routing_deferred' => true,
                                 'ai' => { 'status' => 'active', 'resultado' => 'traspasada' } })
  end
  let(:turns) { Custom::CallRingAttempt.where(call_id: call.id) }
  let(:payload) { { CallSid: call.provider_call_id, CallStatus: 'in-progress', Direction: 'inbound', From: '+15550001111' } }
  let(:connect) { "/twilio/voice/custom/ai_return/#{channel.voice_webhook_key}" }
  let(:choice) { "/twilio/voice/custom/ai_wait/#{channel.voice_webhook_key}" }

  before do
    create(:inbox_member, inbox: channel.inbox, user: agent)
    allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id).and_return(agent.id.to_s => 'online')
    allow_any_instance_of(Twilio::Security::RequestValidator).to receive(:validate).and_return(true) # rubocop:disable RSpec/AnyInstance
  end

  it 'offers a wait once and records a private follow-up even if the dialer is off' do
    account.brandpatch_pause_inbound_calls!
    expect do
      2.times { post connect, params: payload }
    end.to change { conversation.messages.where(private: true).count }.by(1)

    expect(response.body).to include('<Gather', 'es-MX', 'marca uno')
    expect(response.body).not_to include('<Conference')
    expect(turns).to be_empty
    expect(call.reload).to be_routing_deferred
  end

  it 'leaves silence as a missed handoff without dialing or queueing' do
    account.brandpatch_pause_inbound_calls!
    post connect, params: payload
    post choice, params: payload

    expect(response.body).to include('<Hangup')
    expect(call.reload.display_kind).to eq('missed')
    expect(turns).to be_empty
    expect(Custom::Call.outgoing.where(conversation_id: conversation.id)).to be_empty
  end

  it 'rings once after resume and gives the queue a full wait window after a long AI session' do
    account.brandpatch_pause_inbound_calls!
    post connect, params: payload
    2.times { post choice, params: payload.merge(Digits: '1') }
    expect(response.body).to include('<Conference')
    expect(turns).to be_empty
    account.brandpatch_resume_inbound_calls!
    travel 31.seconds
    Custom::Voice::CallRingTimeoutJob.perform_now(call.id, nil)
    Custom::Voice::AiWaitTimeoutJob.perform_now(call.id)
    Custom::Voice::CallRingTimeoutJob.perform_now(call.id, nil)

    expect(call.reload.current_ring_agent_id).to eq(agent.id)
    expect(turns.unfinished.pluck(:agent_id)).to eq([agent.id])
  end

  it 'expires an abandoned prompt without treating it as a resolution' do
    account.brandpatch_pause_inbound_calls!
    post connect, params: payload
    travel 36.seconds
    Custom::Voice::AiWaitTimeoutJob.perform_now(call.id)
    account.brandpatch_resume_inbound_calls!
    post choice, params: payload.merge(Digits: '1')

    expect(call.reload.status).to eq('no_answer')
    expect(call.display_kind).to eq('missed')
    expect(turns).to be_empty
  end

  it 'keeps the first reservation on a duplicate return and a stale queue timeout' do
    2.times { post connect, params: payload }
    Custom::Voice::CallRingTimeoutJob.perform_now(call.id, nil)

    expect(call.reload.current_ring_agent_id).to eq(agent.id)
    expect(turns.pluck(:agent_id)).to eq([agent.id])
  end

  it 'does not count a caller leaving at transfer as an AI resolution' do
    post connect, params: payload.merge(CallStatus: 'completed')

    expect(call.reload.display_kind).to eq('missed')
    expect(turns).to be_empty
  end
end
