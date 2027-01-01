# frozen_string_literal: true

require 'rails_helper'

RSpec.describe 'Custom Twilio voice webhook, live assistant', type: :request do
  let(:account) { create(:account) }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:channel) { create(:channel_twilio_sms, :with_voice, account: account) }
  let(:conversation) { create(:conversation, account: account, inbox: channel.inbox) }
  let(:call) do
    Custom::Call.create!(account: account, inbox: channel.inbox, conversation: conversation, contact: conversation.contact,
                         provider: :twilio, direction: :outgoing, status: 'ringing', provider_call_id: 'CAcustomer',
                         accepted_by_agent: agent)
  end
  let(:settings) { { LIVE_ASSIST_URL: nil, VOICE_AI_STREAM_URL: 'wss://voice.example.test/stream', VOICE_AI_SHARED_SECRET: 'fixture' } }

  before do
    allow_any_instance_of(Twilio::Security::RequestValidator).to receive(:validate).and_return(true) # rubocop:disable RSpec/AnyInstance
    account.enable_features!('live_assist_brandpatch', 'live_assist_calls_brandpatch')
  end

  def twiml(params, env = settings)
    with_modified_env(env) { post "/twilio/voice/custom/call/#{channel.voice_webhook_key}", params: params }
    response.body
  end

  def agent_leg(extra = { live_assist: '1' }, env = settings)
    twiml({ From: "client:agent-#{agent.id}-account-#{account.id}", Direction: 'inbound', CallSid: 'CAleg',
            call_sid: call.provider_call_id }.merge(extra), env)
  end

  # What the agent's leg gets from a browser that never heard of the assistant.
  def usual_twiml
    agent_leg({})
  end

  it 'sends a copy of the agent leg to the assistant before the conference' do
    freeze_time
    call.update!(language: 'es')
    body = agent_leg
    stream = Nokogiri::XML(body).at_xpath('/Response/*[1][self::Start]/Stream')
    token = stream.at_xpath("Parameter[@name='token']")['value']

    expect(stream.to_h).to eq('url' => 'wss://voice.example.test/assist/stream', 'track' => 'both_tracks')
    expect(JSON.parse(Base64.urlsafe_decode64(token.split('.').first))).to eq(
      'account' => account.id, 'user' => agent.id, 'name' => agent.available_name, 'conversation' => conversation.display_id,
      'inbox' => channel.inbox.id, 'call' => 'CAcustomer', 'leg' => 'CAleg', 'direction' => 'outgoing', 'automatic' => nil,
      'language' => 'es', 'exp' => 5.minutes.from_now.to_i
    )
    # Every tag is on a line of its own.
    expect(body.sub(%r{<Start>.*</Start>\s*}m, '')).to eq(usual_twiml)
  end

  it 'keeps the parameter under the 500 characters Twilio takes' do
    agent.update!(display_name: '𝐀' * 200) # four bytes each
    call.update!(provider_call_id: "dialer-#{SecureRandom.uuid}", language: 'es')
    parameter = Nokogiri::XML(agent_leg(live_assist: '1', CallSid: "CA#{'f' * 32}")).at_xpath('//Parameter')

    expect(parameter['name'].size + parameter['value'].size).to be < 500
  end

  it 'answers the usual TwiML when the browser did not ask' do
    expect(usual_twiml).to include('<Conference')
    expect(usual_twiml).not_to include('<Start')
    expect(agent_leg(live_assist: '0')).to eq(usual_twiml)
  end

  it 'answers the usual TwiML while a flag is off' do
    %w[live_assist_brandpatch live_assist_calls_brandpatch].each do |flag|
      account.disable_features!(flag)
      expect(agent_leg).to eq(usual_twiml)
      account.enable_features!(flag)
    end
  end

  it 'hears a Training inbox with the flag of the panel alone' do
    channel.update!(training: true)
    account.disable_features!('live_assist_calls_brandpatch')
    expect(agent_leg).to match(/<Start>\s*<Stream/)

    account.disable_features!('live_assist_brandpatch')
    expect(agent_leg).to eq(usual_twiml)
  end

  it 'never hears the leg of the customer' do
    customer = { From: channel.phone_number, To: conversation.contact.phone_number, Direction: 'outbound-api', CallSid: call.provider_call_id }
    body = twiml(customer.merge(live_assist: '1'))

    expect(body).to include('<Conference')
    expect(body).not_to include('<Start')
    expect(body).to eq(twiml(customer))
  end

  it 'answers the usual TwiML when there is no address' do
    expect(agent_leg({ live_assist: '1' }, settings.merge(VOICE_AI_STREAM_URL: nil))).to eq(usual_twiml)
  end

  it 'answers the usual TwiML and leaves a trace when something fails inside' do
    allow(Rails.logger).to receive(:error)

    expect(agent_leg({ live_assist: '1' }, settings.merge(VOICE_AI_SHARED_SECRET: nil))).to eq(usual_twiml)
    expect(Rails.logger).to have_received(:error).with("LIVE_ASSIST_STREAM_FAILED call=#{call.id} error=KeyError")
  end
end
