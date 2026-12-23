# frozen_string_literal: true

require 'rails_helper'

RSpec.describe Custom::Voice::AgentJoinCheck do
  include ActiveSupport::Testing::TimeHelpers

  let(:account) { create(:account) }
  let(:channel) { create(:channel_twilio_sms, :with_voice, account: account) }
  let(:conversation) { create(:conversation, account: account, inbox: channel.inbox) }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:backup) { create(:user, account: account, role: :agent) }
  let(:call) do
    Custom::Call.create!(account: account, inbox: channel.inbox, conversation: conversation, contact: conversation.contact,
                         provider: :twilio, direction: :incoming, status: 'ringing', provider_call_id: 'CAcaller', current_ring_agent: agent,
                         meta: { 'caller_joined_at' => Time.current.to_i, 'conference_sid' => 'local', 'twilio_conference_sid' => 'CFtest',
                                 'routing_deferred' => false, 'ai' => { 'status' => 'transferred', 'resultado' => 'traspasada' },
                                 'queued_at' => Time.current.to_i, 'rang_agent_ids' => [agent.id] })
  end
  let(:turns) { Custom::CallRingAttempt.where(call_id: call.id) }
  let(:conference) { Custom::Voice::Provider::Twilio::ConferenceService.new(call: call) }
  let(:job) { Custom::Voice::CallRingTimeoutJob }
  let(:client) { double }
  let(:participants) { double }
  let(:participant_class) { Twilio::REST::Api::V2010::AccountContext::ConferenceContext::ParticipantInstance }
  let(:customer) { instance_double(participant_class, label: 'contact', call_sid: 'CAcaller', status: 'connected') }

  before do
    freeze_time
    [agent, backup].each { |user| create(:inbox_member, inbox: channel.inbox, user: user) }
    allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id).and_return(agent.id.to_s => 'online', backup.id.to_s => 'online')
    allow(Twilio::REST::Client).to receive(:new).and_return(client)
    room = instance_double(Twilio::REST::Api::V2010::AccountContext::ConferenceContext, participants: participants)
    allow(client).to receive(:conferences).with('CFtest').and_return(room)
    allow(participants).to receive(:list).and_return([customer])
    Custom::Voice::RingAttemptTracker.open!(call, agent.id)
  end

  def claim
    conference.mark_agent_joined(user: agent)
    [call.id, call.current_ring_agent_id, agent.id, call.meta.dig('agent_join_check', 'token')]
  end

  it 'schedules one grace check for repeated clicks' do
    expect { 2.times { claim } }.to have_enqueued_job(job).at(15.seconds.from_now).once
  end

  it 'reoffers once after grace, preserving the queue clock and removing the click-only answer' do
    queued_at = call.meta['queued_at']
    args = claim
    travel 15.seconds
    job.perform_now(call.id, agent.id)
    expect { 2.times { job.perform_now(*args) } }.to have_enqueued_job(job).with(call.id, backup.id).once

    expect(call.reload.accepted_by_agent_id).to be_nil
    expect(call.current_ring_agent_id).to eq(backup.id)
    expect(call.meta['queued_at']).to eq(queued_at)
    expect(turns.unfinished.pluck(:agent_id)).to eq([backup.id])
    expect(turns.find_by!(agent: agent).outcome).to eq('superseded')
    expect(participants).to have_received(:list).once
  end

  it 'does not reoffer to the same person when nobody else is available or shorten a longer original queue' do
    allow(OnlineStatusTracker).to receive(:get_available_users).and_return(agent.id.to_s => 'online')
    args = claim
    travel 15.seconds
    job.perform_now(*args)

    expect(call.reload).to be_ringing
    expect(call.accepted_by_agent_id).to be_nil
    expect(call.current_ring_agent_id).to be_nil
    expect(call.remaining_queue_seconds).to eq(channel.max_wait_seconds - 15)
    expect(turns.unfinished).to be_empty
  end

  it 'does not interrupt a real conversation if the join webhook was lost' do
    allow(participants).to receive(:list).and_return([customer, instance_double(participant_class, label: 'agent')])
    args = claim
    travel channel.max_wait_seconds.seconds
    job.perform_now(*args)

    expect(call.reload.accepted_by_agent_id).to eq(agent.id)
    expect(call).to be_ringing
    expect(turns.count).to eq(1)
  end

  it 'rechecks a timeout without duplicating work on redelivery' do
    allow(participants).to receive(:list).and_raise(Timeout::Error)
    args = claim
    travel 15.seconds
    expect { 2.times { job.perform_now(*args) } }.to have_enqueued_job(job).at(15.seconds.from_now).once
    expect(call.reload.accepted_by_agent_id).to eq(agent.id)
    expect(turns.count).to eq(1)
  end

  it 'requires a conference SID before attempting to verify the participants' do
    call.update!(twilio_conference_sid: nil)
    job.perform_now(*claim)
    expect(call.reload.accepted_by_agent_id).to eq(agent.id)
    expect(client).not_to have_received(:conferences)
  end

  it 'rejects an empty room or a participant without a matching caller identity' do
    allow(participants).to receive(:list).and_return([], [instance_double(participant_class, label: 'contact', call_sid: 'CAother')])
    2.times do
      job.perform_now(*claim)
      call.reload
    end
    expect(call.accepted_by_agent_id).to eq(agent.id)
    expect(turns.count).to eq(1)
  end

  it 'rechecks the row when a late join lands during the provider lookup' do
    args = claim
    allow(participants).to receive(:list) do
      call.update!(status: 'in_progress', started_at: Time.current)
      [customer]
    end
    job.perform_now(*args)

    expect(call.reload).to be_in_progress
    expect(call.accepted_by_agent_id).to eq(agent.id)
    expect(turns.answered.count).to eq(1)
  end

  it 'protects a browser leg that was issued while the provider was being consulted' do
    args = claim
    allow(participants).to receive(:list) do
      call.with_lock { described_class.record_leg!(call, 'CAagent') }
      [customer]
    end
    job.perform_now(*args)

    expect(call.reload.accepted_by_agent_id).to eq(agent.id)
    expect(turns.count).to eq(1)
  end

  def stub_leg(status)
    leg = instance_double(Twilio::REST::Api::V2010::AccountContext::CallInstance, status: status)
    context = instance_double(Twilio::REST::Api::V2010::AccountContext::CallContext, fetch: leg)
    allow(client).to receive(:calls).with('CAagent').and_return(context)
  end

  it 'never reoffers while an issued browser leg can still join' do
    args = claim
    described_class.record_leg!(call, 'CAagent')
    stub_leg('in-progress')
    job.perform_now(*args)
    expect(call.reload.accepted_by_agent_id).to eq(agent.id)
    expect(participants).not_to have_received(:list)
  end

  it 'recovers a confirmed failed browser leg when the caller is still alone' do
    args = claim
    described_class.record_leg!(call, 'CAagent')
    stub_leg('failed')
    job.perform_now(*args)
    expect(call.reload.current_ring_agent_id).to eq(backup.id)
    expect(call.meta['released_leg_sids']).to eq(['CAagent'])
  end

  it 'expires at the original short deadline without ringing a new agent' do
    call.update!(meta: call.meta.deep_merge('ai' => { 'wait_limit_seconds' => 45 }))
    travel 39.seconds
    args = nil
    expect { args = claim }.to have_enqueued_job(job).at(6.seconds.from_now)
    travel 6.seconds
    allow_any_instance_of(Custom::Voice::Provider::Twilio::ConferenceService).to receive(:end_conference) # rubocop:disable RSpec/AnyInstance
    2.times { job.perform_now(*args) }

    expect(call.reload.status).to eq('no_answer')
    expect(call.accepted_by_agent_id).to be_nil
    expect(turns.count).to eq(1)
    expect(participants).to have_received(:list).once
  end

  it 'only retries cleanup if provider confirmation was missing at cutoff' do
    args = claim
    travel channel.max_wait_seconds.seconds
    allow(participants).to receive(:list).and_return(nil, [customer])
    expect { job.perform_now(*args) }.to have_enqueued_job(job).at(5.seconds.from_now)
    expect(call.reload.accepted_by_agent_id).to eq(agent.id)
    travel 5.seconds
    allow_any_instance_of(Custom::Voice::Provider::Twilio::ConferenceService).to receive(:end_conference) # rubocop:disable RSpec/AnyInstance
    job.perform_now(call.id, agent.id, agent.id, call.meta.dig('agent_join_check', 'token'))
    expect(call.reload.status).to eq('no_answer')
    expect(turns.count).to eq(1)
  end

  it 'does not keep checking an ambiguous conference indefinitely' do
    allow(participants).to receive(:list).and_raise(Timeout::Error)
    args = claim
    travel channel.max_wait_seconds.seconds
    2.times do
      job.perform_now(*args)
      travel 5.seconds
      args[-1] = call.reload.meta.dig('agent_join_check', 'token')
    end
    expect { job.perform_now(*args) }.not_to have_enqueued_job(job)
    expect(call.reload).to be_ringing
    expect(call.accepted_by_agent_id).to eq(agent.id)
  end

  it 'does nothing when the actual join webhook wins the race' do
    args = claim
    label = "agent-#{agent.id}-account-#{account.id}"
    Custom::Voice::Conference::Manager.new(call: call, event: 'join', participant_label: label).process
    job.perform_now(*args)

    expect(call.reload).to be_in_progress
    expect(call.meta).not_to have_key('agent_join_check')
    expect(turns.answered.count).to eq(1)
    expect(client).not_to have_received(:conferences)
  end

  it 'ignores late provider events from a released agent after moving to the backup' do
    args = claim
    travel 15.seconds
    job.perform_now(*args)
    label = "agent-#{agent.id}-account-#{account.id}"
    %w[join leave].each do |event|
      Custom::Voice::Conference::Manager.new(call: call.reload, event: event, participant_label: label).process
    end

    expect(call.reload).to be_ringing
    expect(call.current_ring_agent_id).to eq(backup.id)
    expect(call.accepted_by_agent_id).to be_nil
    expect(turns.unfinished.pluck(:agent_id)).to eq([backup.id])
  end

  it 'ignores an agent leave loaded before recovery even after the backup connects' do
    args = claim
    label = "agent-#{agent.id}-account-#{account.id}"
    stale_leave = Custom::Voice::Conference::Manager.new(call: Custom::Call.find(call.id), event: 'leave', participant_label: label)
    travel 15.seconds
    job.perform_now(*args)
    expect(call.reload.current_ring_agent_id).to eq(backup.id)
    conference.mark_agent_joined(user: backup)
    Custom::Voice::Conference::Manager.new(call: call, event: 'join', participant_label: "agent-#{backup.id}-account-#{account.id}").process

    expect { stale_leave.process }.not_to change { call.reload.status }.from('in_progress')
    expect(call.accepted_by_agent_id).to eq(backup.id)
    expect(turns.answered.pluck(:agent_id)).to eq([backup.id])
  end

  it 'leaves non-AI pickups on the existing timer' do
    call.update!(meta: call.meta.except('ai'))
    expect { claim }.not_to have_enqueued_job(job)
  end
end
