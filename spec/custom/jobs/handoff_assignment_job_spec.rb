# frozen_string_literal: true

require 'rails_helper'

RSpec.describe Custom::HandoffAssignmentJob, type: :job do # rubocop:disable RSpec/SpecFilePathFormat
  include ActiveSupport::Testing::TimeHelpers

  let(:account) { create(:account) }
  let(:inbox) { create(:channel_twilio_sms, :with_voice, account: account).inbox }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:online) { {} }

  around { |example| freeze_time { example.run } }

  before do
    inbox.update!(enable_auto_assignment: true)
    create(:inbox_member, inbox: inbox, user: agent)
    allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id) { online.dup }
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
