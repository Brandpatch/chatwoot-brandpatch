# frozen_string_literal: true

require 'rails_helper'

RSpec.describe Custom::HandoffAssignmentJob, type: :job do # rubocop:disable RSpec/SpecFilePathFormat
  include ActiveSupport::Testing::TimeHelpers

  let(:account) { create(:account) }
  let(:inbox) { create(:channel_twilio_sms, :with_voice, account: account).inbox }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:online) { {} }
  let(:opted_in_account) { account }
  let(:retries) { Custom::Conversations::HandoffRetries }

  around { |example| freeze_time { example.run } }

  before do
    retries.enable!(opted_in_account) if opted_in_account
    inbox.update!(enable_auto_assignment: true)
    create(:inbox_member, inbox: inbox, user: agent)
    allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id) { online.dup }
  end

  it 'keeps retries off the shared queues used by workers from earlier releases' do
    config = ERB.new(Rails.root.join('config/sidekiq.yml').read).result
    expect(described_class.queue_name).to eq('handoff_assignment')
    expect(YAML.safe_load(config, permitted_classes: [Symbol]).fetch(:queues)).to include(described_class.queue_name)
  end

  it 'does not arm future retries on V2 accounts' do
    retries.disable!(account)
    account.enable_features!('assignment_v2')
    expect { retries.enable!(account) }.to raise_error(ArgumentError, /V1 assignment/)
    account.disable_features!('assignment_v2')
    expect(retries.enabled?(account)).to be(false)
  end

  it 'preserves active handoffs on repeated opt-in and unrelated account settings on opt-out' do
    started = Time.current
    account.brandpatch_pause_inbound_calls!
    travel 1.minute
    retries.enable!(account)
    expect(retries.enabled?(account.reload, started)).to be(true)
    retries.disable!(account)
    expect(account.reload).to be_brandpatch_inbound_calls_paused
  end

  context 'when a chat bot hands off with nobody online' do
    let(:conversation) do
      create(:conversation, account: account, inbox: inbox, status: :pending, assignee_agent_bot: create(:agent_bot, account: account))
    end
    let!(:source_at) do
      Current.user = conversation.assignee_agent_bot
      conversation.bot_handoff!
      conversation.reload.brandpatch_bot_handoff_at
    ensure
      Current.reset
    end

    before { travel 5.minutes }

    def retry_chat
      described_class.perform_now(conversation.id, source_at)
    end

    context 'without account opt-in' do
      let(:opted_in_account) { create(:account) }

      it 'keeps the handoff visible while another account has retries on' do
        expect(described_class).not_to have_been_enqueued
        expect(Custom::Conversations::HandoffFollowUps.new(account).for_user(agent)).to include(assignment_retries: false, total: 1)
        online[agent.id.to_s] = 'online'
        expect { retry_chat }.not_to have_enqueued_job(described_class)
        expect(conversation.reload.assignee).to be_nil
      end

      it 'does not replay older handoffs when retries are enabled later' do
        retries.enable!(account)
        expect { described_class.schedule(conversation.id, source_at) }.not_to have_enqueued_job(described_class)
      end
    end

    it 'rechecks the switch at execution, including after a disable and re-enable' do
      retries.disable!(account)
      online[agent.id.to_s] = 'online'
      expect { perform_enqueued_jobs(only: described_class, at: Time.current) }.not_to have_enqueued_job(described_class)
      expect(conversation.reload.assignee).to be_nil

      retries.enable!(account)
      expect { retry_chat }.not_to have_enqueued_job(described_class)
      expect(conversation.reload.assignee).to be_nil
    end

    it 'rechecks the switch if staff disable it between the worker check and a delayed retry' do
      allow(described_class).to receive(:schedule).and_wrap_original do |schedule, *args, **options|
        retries.disable!(account)
        schedule.call(*args, **options)
      end

      expect { retry_chat }.not_to have_enqueued_job(described_class)
      expect(retries.enabled?(account.reload)).to be(false)
    end

    it 'fails closed for malformed activation settings' do
      account.update!(settings: account.settings.to_h.merge('brandpatch_handoff_retries_since' => 'invalid'))
      online[agent.id.to_s] = 'online'
      expect { retry_chat }.not_to have_enqueued_job(described_class)
      expect(conversation.reload.assignee).to be_nil
    end

    it 'leaves the initial handoff intact but lets the worker retry a failed reschedule' do
      allow(retries).to receive(:schedulable?).and_raise(ActiveRecord::ConnectionNotEstablished)
      expect { described_class.schedule(conversation.id, source_at) }.not_to raise_error
      expect { retry_chat }.to raise_error(ActiveRecord::ConnectionNotEstablished)
      expect(conversation.reload.assignee).to be_nil
    end

    it 'retries until an eligible member is online and leaves an assigned conversation alone on redelivery' do
      expect(described_class).to have_been_enqueued.at(source_at + 2.minutes).once
      expect { perform_enqueued_jobs(only: described_class, at: Time.current) }.to have_enqueued_job(described_class).at(10.minutes.from_now).once
      online[agent.id.to_s] = 'online'
      account.brandpatch_pause_for_training!(agent.id)
      retry_chat
      expect(conversation.reload.assignee).to be_nil

      account.brandpatch_resume_from_training!(agent.id)
      expect { retry_chat }.to change { conversation.reload.assignee }.from(nil).to(agent)
      expect { retry_chat }.not_to have_enqueued_job(described_class)
      expect(conversation.reload.assignee).to eq(agent)
    end

    it 'respects a manual unassignment even when the owner is blank again' do
      conversation.update!(assignee: agent)
      conversation.update!(assignee: nil)
      online[agent.id.to_s] = 'online'
      expect { retry_chat }.not_to have_enqueued_job(described_class)
      expect(conversation.reload.assignee).to be_nil
    end

    it 'checks the outcome of a sent WhatsApp reply before retiring an unowned handoff' do
      reply = create(:message, account: account, conversation: conversation, sender: agent, message_type: :outgoing, status: :sent)
      online[agent.id.to_s] = 'online'
      expect { retry_chat }.to have_enqueued_job(described_class).at(10.minutes.from_now).once
      expect(conversation.reload.assignee).to be_nil

      reply.update!(status: :failed)
      expect { retry_chat }.to change { conversation.reload.assignee }.from(nil).to(agent)
      expect(conversation.messages.outgoing.where(private: false).count).to eq(1)
    end

    it 'does not revive a resolved episode when the conversation reopens' do
      conversation.resolved!
      conversation.open!
      online[agent.id.to_s] = 'online'
      retry_chat
      expect(conversation.reload.assignee).to be_nil
    end

    it 'leaves a team assignment intact' do
      team = create(:team, account: account)
      conversation.update!(team: team)
      online[agent.id.to_s] = 'online'
      retry_chat
      expect(conversation.reload).to have_attributes(team: team, assignee: nil)
    end

    it 'keeps a new bot owner even if the conversation is open' do
      bot = create(:agent_bot, account: account)
      conversation.update!(assignee_agent_bot: bot)
      online[agent.id.to_s] = 'online'
      retry_chat
      expect(conversation.reload.assigned_entity).to eq(bot)
    end

    it 'honors an inbox that disabled auto-assignment while waiting' do
      inbox.update!(enable_auto_assignment: false)
      online[agent.id.to_s] = 'online'
      expect { retry_chat }.not_to have_enqueued_job(described_class)
      expect(conversation.reload.assignee).to be_nil
    end

    it 'checks less often overnight and assigns when staff return the next day' do
      travel 16.hours
      expect { retry_chat }.to have_enqueued_job(described_class).at(30.minutes.from_now).once
      travel 12.hours
      online[agent.id.to_s] = 'online'
      expect { retry_chat }.to change { conversation.reload.assignee }.from(nil).to(agent)
    end

    it 'keeps older handoffs visible without assigning or retrying after two days' do
      travel 48.hours
      online[agent.id.to_s] = 'online'
      expect { retry_chat }.not_to have_enqueued_job(described_class)
      expect(conversation.reload.assignee).to be_nil
      expect(Custom::Conversations::HandoffFollowUps.new(account).for_user(agent)[:total]).to eq(1)
    end

    it 'does not bypass V2 or enqueue a bulk scan if assignment mode changed' do
      account.enable_features!('assignment_v2')
      online[agent.id.to_s] = 'online'
      expect(AutoAssignment::AssignmentJob).not_to receive(:enqueue_for_inbox)
      retry_chat
      expect(conversation.reload.assignee).to be_nil
    end
  end

  context 'when a voice transfer ends' do
    let(:conversation) { create(:conversation, account: account, inbox: inbox) }
    let(:call) do
      Custom::Call.create!(account: account, inbox: inbox, conversation: conversation, contact: conversation.contact,
                           provider: :twilio, direction: :incoming, status: 'completed', provider_call_id: 'CAhandoff',
                           meta: { 'ended_at' => Time.current.to_i, 'ai' => { 'status' => 'transferred', 'resultado' => 'traspasada' } })
    end

    def retry_voice
      online[agent.id.to_s] = 'online'
      described_class.perform_now(conversation.id, call.created_at, call_id: call.id)
    end

    context 'without account opt-in' do
      let(:opted_in_account) { nil }

      it 'still records and shows a missed call, without scheduling or assigning' do
        expect { Custom::Voice::AiHandoffFollowUp.new(call).perform }.not_to have_enqueued_job(described_class)
        expect(call.reload.meta['ai']).to include('handoff_outcome' => 'unconfirmed', 'handoff_note_id' => be_present)
        expect(Custom::Conversations::HandoffFollowUps.new(account).for_thread(conversation)).to include(missed_calls: 1)
        expect { retry_voice }.not_to have_enqueued_job(described_class)
        expect(conversation.reload.assignee).to be_nil
      end
    end

    it 'enqueues once on a missed transfer and assigns follow-up without a ring, callback or answered credit' do
      expect { 2.times { Custom::Voice::AiHandoffFollowUp.new(call).perform } }.to have_enqueued_job(described_class).once
      travel 5.minutes
      online[agent.id.to_s] = 'online'
      expect { perform_enqueued_jobs(only: described_class, at: Time.current) }.to change { conversation.reload.assignee }.from(nil).to(agent)
      expect(call.reload).not_to be_answered
      expect(Custom::CallRingAttempt.where(call_id: call.id)).to be_empty
      expect(Custom::Call.outgoing.where(conversation_id: conversation.id)).to be_empty
    end

    it 'leaves a paused inbox untouched even when staff are online' do
      Custom::Voice::AiHandoffFollowUp.new(call).perform
      account.brandpatch_pause_inbound_calls!
      expect { retry_voice }.to have_enqueued_job(described_class).at(10.minutes.from_now).once
      expect(conversation.reload.assignee).to be_nil
      account.brandpatch_resume_inbound_calls!
      expect { retry_voice }.to change { conversation.reload.assignee }.from(nil).to(agent)
    end

    it 'does not schedule ownership recovery for a verified pickup' do
      call.update!(accepted_by_agent: agent, started_at: Time.current, accepted_broadcast_at: Time.current.to_i)
      expect { Custom::Voice::AiHandoffFollowUp.new(call).perform }.not_to have_enqueued_job(described_class)
      expect(call.reload.meta.dig('ai', 'handoff_outcome')).to eq('connected')
    end

    it 'does not schedule an already owned voice transfer' do
      conversation.update!(assignee: agent)
      expect { Custom::Voice::AiHandoffFollowUp.new(call).perform }.not_to have_enqueued_job(described_class)
      expect(Custom::Conversations::HandoffFollowUps.new(account).for_thread(conversation)).to include(missed_calls: 1, assignee_id: agent.id)
    end

    it 'stops after a public reply from a person' do
      Custom::Voice::AiHandoffFollowUp.new(call).perform
      travel 1.minute
      create(:message, account: account, conversation: conversation, sender: agent, message_type: :outgoing)
      retry_voice
      expect(conversation.reload.assignee).to be_nil
    end

    it 'includes a call created before its voice message reopens the snoozed thread' do
      conversation.update!(status: :snoozed, snoozed_until: 1.hour.from_now)
      call.update!(status: 'ringing', ended_at: nil)
      travel 1.second
      Custom::Voice::CallMessageBuilder.new(call).perform!
      expect(conversation.reload).to be_open
      expect(conversation.status_changed_at).to be > call.created_at

      travel 1.minute
      call.update!(status: 'no_answer', ended_at: Time.current.to_i)
      Custom::Voice::AiHandoffFollowUp.new(call).perform
      expect { retry_voice }.to change { conversation.reload.assignee }.from(nil).to(agent)
    end

    it 'gives the newest miss the retry, even after an unsuccessful return attempt' do
      Custom::Voice::AiHandoffFollowUp.new(call).perform
      travel 1.minute
      newer = call.dup
      newer.update!(provider_call_id: 'CAsecond', created_at: Time.current, ended_at: Time.current.to_i)
      travel 1.minute
      call.dup.update!(provider_call_id: 'CAfailed', direction: :outgoing, status: 'no_answer', meta: {}, created_at: Time.current)

      retry_voice
      expect(conversation.reload.assignee).to be_nil
      described_class.perform_now(conversation.id, newer.created_at, call_id: newer.id)
      expect(conversation.reload.assignee).to eq(agent)
    end

    it 'does not compete with a fresh inbound call' do
      Custom::Voice::AiHandoffFollowUp.new(call).perform
      travel 1.minute
      call.dup.update!(provider_call_id: 'CAreturn', status: 'ringing', meta: {})
      retry_voice
      expect(conversation.reload.assignee).to be_nil
    end
  end
end
