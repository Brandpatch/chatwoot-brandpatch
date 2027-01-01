# frozen_string_literal: true

require 'rails_helper'

# The calls are made by the same classes as in production, because what matters is
# what each one leaves written on the call.
# The Twilio REST client builds its resources dynamically.
# rubocop:disable RSpec/VerifiedDoubles
RSpec.describe Custom::LiveAssist::CallStream do
  let(:account) { create(:account) }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:channel) { create(:channel_twilio_sms, :with_voice, account: account) }
  let(:contact) { create(:contact, account: account, phone_number: '+15550001111') }
  let(:caller) { { source_ids: ['+15550001111'], contact_attributes: { name: 'Customer', phone_number: '+15550001111' } } }

  before do
    account.enable_features!('live_assist_brandpatch', 'live_assist_calls_brandpatch')
    create(:inbox_member, inbox: channel.inbox, user: agent)
    allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id).and_return(agent.id.to_s => 'online')
    allow(Twilio::REST::Client).to receive(:new).and_return(double(calls: double(create: double(sid: 'CAdialled', status: 'queued'))))
  end

  # As the assistant reads it, from the call that is saved.
  def token_of(call)
    stream = described_class.new(call: Custom::Call.find(call.id), identity: "agent-#{agent.id}-account-#{account.id}", leg_sid: 'CAleg')
    settings = { LIVE_ASSIST_URL: 'https://assist.example.test/assist/', VOICE_AI_SHARED_SECRET: 'fixture' }
    token = with_modified_env(settings) { stream.attributes[:token] }
    JSON.parse(Base64.urlsafe_decode64(token.split('.').first))
  end

  def dialled(**)
    Custom::Voice::OutboundCallBuilder.perform!(account: account, inbox: channel.inbox, user: agent, contact: contact, **)
  end

  def received(**)
    Custom::Voice::InboundCallBuilder.perform!(inbox: channel.inbox, call_sid: 'CAreceived', caller: caller, **)
  end

  it 'says that nobody automatic dialled when the customer called' do
    expect(token_of(received)).to include('direction' => 'incoming', 'automatic' => false)
  end

  it 'says the same when the voice AI answered first and passed the call to an agent' do
    call = received(defer_routing: true)
    call.merge_ai!(status: 'active', resultado: 'traspasada')
    expect(Custom::Voice::AiHandoff.new(call).start(completed: false)).to eq(:route)

    expect(token_of(call)).to include('direction' => 'incoming', 'automatic' => false)
  end

  it 'says the same when a person pressed the button' do
    expect(token_of(dialled(by_hand: true))).to include('direction' => 'outgoing', 'automatic' => false)
  end

  it 'says that a machine dialled a lead, and an agent who returns a lost call through the dialer' do
    leads = [{ 'external_id' => 'lead-1' }, { 'external_id' => 'ai-return-1', 'return_source_id' => 1 }]

    leads.each { |lead| expect(token_of(dialled(dialer: lead.merge('phase' => 'awaiting_agent')))).to include('automatic' => true) }
  end

  # The whole way of this call, until an agent has it, is in
  # twilio_voice_ai_callback_spec.rb.
  it 'says that a machine dialled when the voice AI called back, whatever its direction is now' do
    call = dialled
    call.update!(meta: call.meta.merge('ai_callback_source_id' => 1))
    expect(token_of(call)).to include('direction' => 'outgoing', 'automatic' => true)

    call.update!(direction: :incoming)
    expect(token_of(call)).to include('direction' => 'incoming', 'automatic' => true)
  end

  it 'says that it does not know when the call has no mark, in both directions' do
    call = dialled
    expect(token_of(call).fetch('automatic')).to be_nil

    # The mark of one direction proves nothing in the other.
    call.update!(direction: :incoming, meta: { 'dialled_by_hand' => true })
    expect(token_of(call).fetch('automatic')).to be_nil
    call.update!(direction: :outgoing, meta: { 'conversation_created' => true })
    expect(token_of(call).fetch('automatic')).to be_nil
  end

  it 'keeps the mark through everything that is written on the call afterwards' do
    call = dialled(by_hand: true)
    call.update!(twilio_conference_sid: 'CFtest', language: 'en')
    Custom::Voice::CallStatus::Manager.new(call: call).process_status_update('in_progress')

    expect(token_of(call)).to include('automatic' => false, 'language' => 'en')
  end
end
# rubocop:enable RSpec/VerifiedDoubles
