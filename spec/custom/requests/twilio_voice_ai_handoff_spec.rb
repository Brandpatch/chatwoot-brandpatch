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
    # Queue entry and pickup are integer seconds. Only explicit travel
    # should advance them, even if a request crosses a wall-clock second.
    freeze_time
    create(:inbox_member, inbox: channel.inbox, user: agent)
    allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id).and_return(agent.id.to_s => 'online')
    allow_any_instance_of(Twilio::Security::RequestValidator).to receive(:validate).and_return(true) # rubocop:disable RSpec/AnyInstance
  end

  after { travel_back }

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

  it 'asks before waiting on an empty roster and retains a single private review on timeout' do
    allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id).and_return({})
    post connect, params: payload

    expect(response.body).to include('<Gather', 'no hay agentes disponibles', '45 segundos')
    expect(response.body).not_to include('<Conference')
    note = conversation.messages.find_by!(private: true)
    travel 12.seconds
    post choice, params: payload.merge(Digits: '1')
    expect(call.reload.remaining_queue_seconds).to eq(45)
    travel 30.seconds
    expect { Custom::Voice::CallRingTimeoutJob.perform_now(call.id, nil) }
      .to have_enqueued_job(Custom::Voice::CallRingTimeoutJob).with(call.id, nil).at(15.seconds.from_now)

    allow_any_instance_of(Custom::Voice::Provider::Twilio::ConferenceService).to receive(:end_conference) # rubocop:disable RSpec/AnyInstance
    travel 15.seconds
    Custom::Voice::CallRingTimeoutJob.perform_now(call.id, nil)
    2.times { Custom::Voice::AiDropReturnJob.perform_now(call.id) }
    expect(call.reload.status).to eq('no_answer')
    expect(call.meta['ai']).to include('handoff_wait_seconds' => 45, 'handoff_outcome' => 'unconfirmed', 'handoff_note_id' => note.id)
    expect(conversation.messages.where(private: true).pluck(:id)).to eq([note.id])
    expect(note.reload.content).to include('Review the AI summary')
    expect(Custom::Call.outgoing.where(conversation_id: conversation.id)).to be_empty
  end

  it 'reviews a completed transfer even when callback eligibility is absent' do
    expect { post connect, params: payload.merge(CallStatus: 'completed') }.to have_enqueued_job(Custom::Voice::AiDropReturnJob).with(call.id)
    expect { 2.times { Custom::Voice::AiDropReturnJob.perform_now(call.id) } }.to change { conversation.messages.where(private: true).count }.by(1)
    expect(call.reload.meta['ai']).to include('handoff_outcome' => 'unconfirmed')
    expect(call.meta).not_to have_key('return_claimed_at')
    expect(turns).to be_empty
  end

  it 'respects a shorter inbox limit after the paused caller chooses to wait' do
    account.brandpatch_pause_inbound_calls!
    channel.update!(max_wait_seconds: 12)
    post connect, params: payload
    expect(response.body).to include('pausa', '12 segundos')
    travel 18.seconds

    expect { post choice, params: payload.merge(Digits: '1') }
      .to have_enqueued_job(Custom::Voice::CallRingTimeoutJob).with(call.id, nil).at(12.seconds.from_now)
    expect(call.reload.remaining_queue_seconds).to eq(12)
    expect(turns).to be_empty
  end

  it 'limits the empty queue when the last available agent goes offline during reservation' do
    # Other observers can also read presence. Change it at the routing
    # boundary, after the preflight has already decided to skip the prompt.
    roster = { agent.id.to_s => 'online' }
    allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id) { roster.dup }
    allow(Custom::Voice::InboundCallBuilder).to receive(:continue_routing!).and_wrap_original do |route, source|
      roster.clear
      route.call(source)
    end

    post connect, params: payload
    expect(response.body).to include('<Conference')
    expect(turns).to be_empty
    expect(call.reload.meta['queued_at']).to eq(Time.current.to_i)
    expect(call.remaining_queue_seconds).to eq(45)
  end

  [0, 'invalid', 1, 9_999_999_999].each do |invalid_stamp|
    it "rejects missing or out-of-window conference evidence (#{invalid_stamp})" do
      post connect, params: payload
      call.reload.update!(accepted_by_agent_id: agent.id, accepted_broadcast_at: invalid_stamp, started_at: Time.current)
      Custom::Voice::CallStatus::Manager.new(call: call).process_status_update('completed')
      Custom::Voice::AiDropReturnJob.perform_now(call.id)
      expect(call.reload.meta.dig('ai', 'handoff_outcome')).to eq('unconfirmed')
      expect(call.push_event_data).not_to have_key(:ai_handoff_joined)
      expect(call).not_to be_answered
    end
  end

  it 'keeps the dashboard click for audit without counting it as a connected call' do
    post connect, params: payload
    call.reload.update!(accepted_by_agent_id: agent.id)
    Custom::Voice::RingAttemptTracker.record_answer!(call, agent.id)
    Custom::Voice::CallStatus::Manager.new(call: call).process_status_update('completed')
    Custom::Voice::AiDropReturnJob.perform_now(call.id)

    expect(call.reload.accepted_by_agent_id).to eq(agent.id)
    expect(call).not_to be_answered
    expect(call.display_kind).to eq('missed')
    expect(Custom::Call.unanswered).to include(call)
    expect(Custom::Voice::CallsCsvRows.new(Custom::Call.where(id: call.id), batch_size: 10).first.kind).to eq('missed')
  end

  it 'leaves an ordinary live call untouched and credits a late human join' do
    post connect, params: payload
    travel 16.seconds
    call.reload.update!(accepted_by_agent_id: agent.id, started_at: Time.current, status: 'in_progress', conversation_created: true)
    expect(call.push_event_data).not_to have_key(:ai_handoff_joined)
    call.update!(accepted_broadcast_at: Time.current.to_i)
    expect(call.push_event_data).to include(accepted_by_agent_id: agent.id, ai_handoff_joined: true, ai_handoff_first_call: true)
    travel 50.seconds
    Custom::Voice::CallRingTimeoutJob.perform_now(call.id, agent.id)
    expect(call.reload).to be_in_progress
    Custom::Voice::CallStatus::Manager.new(call: call).process_status_update('completed')
    expect(call.reload.push_event_data).to include(ai_handoff_joined: true)
    expect { Custom::Voice::AiDropReturnJob.perform_now(call.id) }.not_to change { conversation.messages.where(private: true).count }
    expect(call.reload.meta['ai']).to include('handoff_outcome' => 'connected', 'handoff_wait_seconds' => 16)
    expect(call).to be_answered
  end

  it 'only credits an explicit resolution and keeps dashboard totals and inbox rates consistent' do
    results = ['resuelta', 'sin_confirmar', nil, 'unknown', 'colgo_cliente', 'traspasada']
    calls = results.map.with_index do |result, index|
      status = result == 'traspasada' ? 'transferred' : 'ended'
      Custom::Call.create!(account: account, inbox: channel.inbox, conversation: conversation, contact: conversation.contact,
                           provider: :twilio, direction: :incoming, status: 'completed', provider_call_id: "CAend#{index}",
                           meta: { 'ai' => { 'status' => status, 'resultado' => result } })
    end

    scope = Custom::Call.where(id: calls.map(&:id))
    expect(scope.ai_resolved).to contain_exactly(calls.first)
    expect(scope.ai_abandoned).to contain_exactly(calls[4])
    expect(Custom::CallFinder::AI_STATUS_FILTERS.fetch('ai_unconfirmed').call(scope)).to match_array(calls[1..3])
    expect(calls.map(&:display_kind)).to eq(%w[ai_resolved ai_unconfirmed ai_unconfirmed ai_unconfirmed ai_abandoned missed])
    stats = Custom::Voice::CallStatsBuilder.new(account: account, group_by: :inbox, inbox_id: channel.inbox.id,
                                                date_range: 1.day.ago..1.day.from_now).perform
    [stats[:totals], stats[:rows].sole].each do |row|
      expect(row).to include(ai_resolved_calls: 1, ai_unconfirmed_calls: 3, ai_abandoned_calls: 1,
                             ai_handed_off_calls: 1, ai_resolution_rate: 0.1667, unattended_calls: 5)
    end
    expect(calls[2].claim_ai_report!('resuelta')).to be(true)
    expect(calls[2].reload.display_kind).to eq('ai_resolved')
    expect(scope.ai_resolved.count).to eq(2)
  end

  it 'processes a late report and retried jobs as one summary and one review' do
    call.merge_ai!(resultado: nil)
    post connect, params: payload.merge(CallStatus: 'completed')
    report = { 'resultado' => 'traspasada', 'motivo' => 'hablar_con_una_persona', 'resumen' => 'Requested help' }
    expect do
      2.times { Custom::Voice::AiReportJob.perform_now(call.id, report) }
      2.times { Custom::Voice::AiDropReturnJob.perform_now(call.id) }
    end.to change { conversation.messages.where(private: true).count }.by(2)
    expect(call.reload.meta['ai']).to include('status' => 'transferred', 'handoff_outcome' => 'unconfirmed')
    expect(conversation.messages.outgoing.where(private: false)).to be_empty
  end
end
