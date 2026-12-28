# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Voice call conversation assignment' do
  let(:account) { create(:account) }
  let(:channel) { create(:channel_twilio_sms, :with_voice, account: account) }
  let(:inbox) { channel.inbox }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:backup_agent) { create(:user, account: account, role: :agent) }
  let(:prior_agent) { create(:user, account: account, role: :agent) }
  let(:agent_bot) { create(:agent_bot) }
  let(:contact) { create(:contact, account: account, phone_number: '+15550001111') }
  let(:contact_inbox) { create(:contact_inbox, contact: contact, inbox: inbox, source_id: contact.phone_number) }
  let(:conversation) { create(:conversation, account: account, inbox: inbox, contact: contact, contact_inbox: contact_inbox) }
  let(:conversation_created) { false }
  let(:conversation_had_human_owner) { conversation.assignee_id.present? }
  let(:meta) do
    { 'conversation_created' => conversation_created,
      'conversation_had_human_owner' => conversation_had_human_owner }
  end
  let(:call) do
    Custom::Call.create!(account: account, inbox: inbox, conversation: conversation, contact: contact,
                         provider: :twilio, direction: :incoming, status: 'ringing',
                         provider_call_id: "CA#{SecureRandom.hex(16)}", meta: meta)
  end

  describe '#assign_conversation_to!' do
    it 'assigns a preexisting conversation owned only by an AgentBot to the answering agent' do
      conversation.update!(status: :pending, assignee_agent_bot: agent_bot)

      call.assign_conversation_to!(agent.id)

      expect(conversation.reload).to have_attributes(assignee_id: agent.id, assignee_agent_bot_id: nil, status: 'open')
    end

    it 'keeps the human owner of a preexisting conversation' do
      conversation.update!(assignee: prior_agent)

      call.assign_conversation_to!(agent.id)

      expect(conversation.reload.assignee_id).to eq(prior_agent.id)
      expect(conversation.assignee_agent_bot_id).to be_nil
    end

    it 'assigns a preexisting conversation with no owner to the answering agent' do
      conversation.reload

      call.assign_conversation_to!(agent.id)

      expect(conversation.reload).to have_attributes(assignee_id: agent.id, assignee_agent_bot_id: nil)
    end

    context 'when the call created the conversation' do
      let(:conversation_created) { true }

      it 'assigns it to the answering agent even after a ring turn gave it an owner' do
        conversation.update!(assignee: prior_agent)

        call.assign_conversation_to!(agent.id)

        expect(conversation.reload.assignee_id).to eq(agent.id)
      end
    end

    context 'when the call was created before the human-owner flag existed' do
      let(:meta) { { 'conversation_created' => false } }

      it 'keeps an existing human owner' do
        conversation.update!(assignee: prior_agent)

        call.assign_conversation_to!(agent.id)

        expect(conversation.reload.assignee_id).to eq(prior_agent.id)
      end

      it 'assigns a conversation owned only by an AgentBot' do
        conversation.update!(status: :pending, assignee_agent_bot: agent_bot)

        call.assign_conversation_to!(agent.id)

        expect(conversation.reload).to have_attributes(assignee_id: agent.id, assignee_agent_bot_id: nil)
      end
    end
  end

  describe 'ringing a preexisting AgentBot conversation' do
    before do
      conversation.update!(status: :pending, assignee_agent_bot: agent_bot)
      create(:inbox_member, inbox: inbox, user: agent)
      create(:inbox_member, inbox: inbox, user: backup_agent)
      allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id)
                                                                 .and_return(agent.id.to_s => 'online', backup_agent.id.to_s => 'online')
    end

    def build_call(call_sid)
      Custom::Voice::InboundCallBuilder.perform!(
        inbox: inbox, call_sid: call_sid, provider: :twilio,
        caller: { source_ids: [contact.phone_number],
                  contact_attributes: { name: contact.name, phone_number: contact.phone_number } }
      )
    end

    it 'assigns the conversation to the first agent it rings' do
      call = build_call('CAringbot1')
      ringing_agent = [agent, backup_agent].find { |candidate| candidate.id == call.current_ring_agent_id }

      expect(call.reload.meta).to include('conversation_created' => false, 'conversation_had_human_owner' => false)
      expect(ringing_agent).to be_present
      expect(conversation.reload).to have_attributes(assignee_id: ringing_agent.id, assignee_agent_bot_id: nil, status: 'open')
    end

    it 'moves the conversation to the next agent when the first one misses it' do
      call = build_call('CAringbot2')
      first_agent = [agent, backup_agent].find { |candidate| candidate.id == call.current_ring_agent_id }
      next_agent = [agent, backup_agent].find { |candidate| candidate.id != first_agent.id }
      expect(conversation.reload.assignee_id).to eq(first_agent.id)

      Custom::Voice::CallEscalationService.new(call: call, outcome: Custom::CallRingAttempt::TIMEOUT).perform

      expect(call.reload.current_ring_agent_id).to eq(next_agent.id)
      expect(conversation.reload.assignee_id).to eq(next_agent.id)
    end
  end

  describe 'answering a preexisting conversation' do
    let(:label) { "agent-#{agent.id}-account-#{account.id}" }

    it 'assigns an AgentBot-owned conversation to the agent who answers' do
      conversation.update!(status: :pending, assignee_agent_bot: agent_bot)
      call.update!(meta: call.meta.merge('caller_joined_at' => Time.current.to_i))

      Custom::Voice::Conference::Manager.new(call: call, event: 'join', participant_label: label).process

      expect(call.reload.accepted_by_agent_id).to eq(agent.id)
      expect(conversation.reload).to have_attributes(assignee_id: agent.id, assignee_agent_bot_id: nil, status: 'open')
    end

    it 'keeps the human owner when another agent answers the call' do
      conversation.update!(assignee: prior_agent)
      call.update!(meta: call.meta.merge('caller_joined_at' => Time.current.to_i))

      Custom::Voice::Conference::Manager.new(call: call, event: 'join', participant_label: label).process

      expect(call.reload.accepted_by_agent_id).to eq(agent.id)
      expect(conversation.reload.assignee_id).to eq(prior_agent.id)
    end
  end
end
