# frozen_string_literal: true

require 'rails_helper'

# The Twilio REST client builds its resources dynamically.
# rubocop:disable RSpec/VerifiedDoubles
RSpec.describe 'Custom Twilio AI callback', type: :request do
  let(:account) { create(:account) }
  let(:channel) { create(:channel_twilio_sms, :with_voice, account: account) }
  let(:contact) { create(:contact, account: account, phone_number: '+15550001111') }
  let(:contact_inbox) { create(:contact_inbox, contact: contact, inbox: channel.inbox, source_id: contact.phone_number) }
  let(:conversation) { create(:conversation, account: account, inbox: channel.inbox, contact: contact, contact_inbox: contact_inbox) }
  let(:settings) do
    { VOICE_AI_SHARED_SECRET: 'callback-fixture', VOICE_AI_STREAM_URL: 'wss://voice.example.test/stream',
      AI_DROP_RETURN_SCOPE: 'all', AI_VOICE_CALLBACK_INBOX_IDS: channel.inbox.id.to_s }
  end
  let(:source) do
    Custom::Call.create!(
      account: account, inbox: channel.inbox, conversation: conversation, contact: contact,
      provider: :twilio, direction: :incoming, status: 'completed', provider_call_id: "CA#{'1' * 32}",
      meta: { 'ended_at' => 40.seconds.ago.to_i, 'ai' => { 'status' => 'ended', 'resultado' => 'colgo_cliente',
                                                         'report_received_at' => 40.seconds.ago.iso8601, 'return_review' => 'ai_requested' } }
    )
  end
  let(:return_sid) { "CA#{'2' * 32}" }
  let(:client) { double }
  let(:calls) { double }
  let(:leg) do
    double(status: 'completed', direction: 'inbound', from: contact.phone_number, to: channel.phone_number, end_time: 40.seconds.ago)
  end
  let(:payload) do
    { 'CallSid' => return_sid, 'CallStatus' => 'in-progress', 'Direction' => 'outbound-api',
      'From' => channel.phone_number, 'To' => contact.phone_number, 'AnsweredBy' => 'human' }
  end
  let(:outbound) { Custom::Call.twilio.find_by!(provider_call_id: return_sid) }

  before do
    account.enable_features!('ai_drop_return_brandpatch', 'auto_dialer_brandpatch', 'ai_voice_callback_brandpatch')
    allow(Twilio::REST::Client).to receive(:new).and_return(client)
    allow(client).to receive(:calls).with(no_args).and_return(calls)
    allow(client).to receive(:calls).with(source.provider_call_id).and_return(double(fetch: leg))
    allow(calls).to receive(:create).and_return(double(sid: return_sid))
    with_modified_env(settings) do
      channel.update!(voice_ai_percent: 100)
      source.merge_ai!(return_binding: Custom::Voice::AiDropReturn.inbound_binding(source, contact.phone_number))
    end
  end

  def dial
    with_modified_env(settings) { Custom::Voice::AiDropReturnJob.perform_now(source.id) }
  end

  def webhook(fields = payload, action: 'ai_callback')
    url = "https://www.example.com/twilio/voice/custom/#{action}/#{channel.voice_webhook_key}?source_id=#{source.id}"
    signature = Twilio::Security::RequestValidator.new(channel.auth_token).build_signature_for(url, fields)
    with_modified_env(settings) { post url, params: fields, headers: { 'X-Twilio-Signature' => signature } }
  end

  it 'accepts an unconfirmed hangup once without scheduling a callback or counting a resolution' do
    source.merge_ai!(resultado: nil, return_review: nil, return_voice_selected: true, report_received_at: nil)
    report = { 'callSid' => source.provider_call_id, 'canal' => 'normal', 'resultado' => 'sin_confirmar', 'codigo' => 'hangup',
               'devolucion' => Custom::Voice::AiDropReturn::CONSENT, 'devolucionIA' => true }
    body = report.to_json
    signature = OpenSSL::HMAC.hexdigest('SHA256', settings[:VOICE_AI_SHARED_SECRET], body)
    headers = { 'Content-Type' => 'application/json', 'X-Voice-Signature' => "sha256=#{signature}" }

    with_modified_env(settings) do
      expect(Custom::Voice::AiDropReturn.enabled?(source)).to be(true)
      expect(source.display_kind).to eq('ai_unconfirmed')
      expect do
        post '/voice_ai/report', params: body, headers: headers
        expect(response).to have_http_status(:accepted)
        post '/voice_ai/report', params: body, headers: headers
        expect(response).to have_http_status(:ok)
      end.to have_enqueued_job(Custom::Voice::AiReportJob).once
      expect { Custom::Voice::AiReportJob.perform_now(source.id, report) }.not_to have_enqueued_job(Custom::Voice::AiDropReturnJob)
      Custom::Voice::AiDropReturnJob.perform_now(source.id)
    end

    expect(calls).not_to have_received(:create)
    expect(source.reload.meta['ai']).to include('resultado' => 'sin_confirmar', 'return_review' => nil)
    expect(source.display_kind).to eq('ai_unconfirmed')
    expect(conversation.messages.where(private: true).sole.content).to include('without confirmation')
    expect(Custom::Voice::CallsCsvRows.new(Custom::Call.where(id: source.id), batch_size: 10).first.kind).to eq('ai_unconfirmed')
  end

  it 'claims one dial without reserving an agent or texting the voice bubble' do
    2.times { dial }
    expect(calls).to have_received(:create).once.with(
      hash_including(to: contact.phone_number, from: channel.phone_number, machine_detection: 'Enable',
                     url: a_string_including('/ai_callback/', "source_id=#{source.id}"),
                     status_callback: a_string_including('/ai_callback_status/', "source_id=#{source.id}"))
    )
    expect(outbound).to have_attributes(conversation_id: conversation.id, accepted_by_agent_id: nil, direction: 'outgoing')
    expect(outbound.message).to have_attributes(sender: nil, content_type: 'voice_call', message_type: 'outgoing')
    expect(client).not_to receive(:messages)
    SendReplyJob.perform_now(outbound.message_id)
  end

  context 'with a recorded future-callback preference' do
    let(:admin) { create(:user, account: account, role: :administrator) }
    let(:evidence) do
      Custom::Call.create!(
        account: account, inbox: channel.inbox, conversation: conversation, contact: contact,
        provider: :twilio, direction: :incoming, status: 'completed', provider_call_id: "CA#{'3' * 32}",
        created_at: 15.minutes.ago,
        meta: { 'ended_at' => 13.minutes.ago.to_i, 'ai' => { 'status' => 'ended', 'segundos' => 92 } }
      )
    end
    let(:preference_url) { "/custom/api/v1/accounts/#{account.id}/calls/#{evidence.id}/ai_callback_consent" }
    let(:agreement) { { scope: Custom::Voice::AiCallbackConsent::SCOPE, recording_second: 25, expires_at: 7.days.from_now.to_i } }
    let(:signal) do
      { 'callSid' => source.provider_call_id, 'canal' => 'normal', 'resultado' => 'colgo_cliente',
        'codigo' => 'caller_hung_up', 'devolucionPrevia' => true }
    end

    before do
      create(:inbox_member, inbox: channel.inbox, user: admin)
      evidence.brandpatch_ai_recording.attach(io: StringIO.new('fixture'), filename: 'call.wav', content_type: 'audio/wav')
      source.merge_ai!(return_review: nil, return_voice_selected: true)
      with_modified_env(settings) do
        evidence.merge_ai!(return_binding: Custom::Voice::AiDropReturn.inbound_binding(evidence, contact.phone_number))
      end
    end

    it 'requires admin attestation, excludes older calls and refuses a replay of a revoked grant' do
      agent = create(:user, account: account, role: :agent)
      create(:inbox_member, inbox: channel.inbox, user: agent)
      with_modified_env(settings) do
        put preference_url, headers: agent.create_new_auth_token, params: agreement, as: :json
        expect(response).to have_http_status(:unauthorized)
        expect(evidence.reload.meta.dig('ai', 'callback_consent')).to be_nil
        put preference_url, headers: admin.create_new_auth_token, params: agreement, as: :json
        expect(response).to have_http_status(:no_content)
        expect(evidence.reload.meta.dig('ai', 'callback_consent', 'admin_id')).to eq(admin.id)
        expect(Custom::Voice::AiCallbackConsent.new(source).active_id).to be_nil
        delete preference_url, headers: admin.create_new_auth_token, as: :json
        expect(response).to have_http_status(:no_content)
        put preference_url, headers: admin.create_new_auth_token, params: agreement, as: :json
        expect(response).to have_http_status(:unprocessable_entity)
      end
      expect(calls).not_to have_received(:create)
    end

    def signed_report(report)
      body = report.to_json
      signature = OpenSSL::HMAC.hexdigest('SHA256', settings[:VOICE_AI_SHARED_SECRET], body)
      with_modified_env(settings) do
        post '/voice_ai/report', params: body, headers: { 'Content-Type' => 'application/json', 'X-Voice-Signature' => "sha256=#{signature}" }
      end
    end

    def submit_saved_return
      with_modified_env(settings) do
        travel_to(10.minutes.ago) do
          put preference_url, headers: admin.create_new_auth_token, params: agreement, as: :json
          expect(response).to have_http_status(:no_content)
        end
      end
      source.update!(status: 'ringing', meta: { 'routing_deferred' => true })
      fields = { 'CallSid' => source.provider_call_id, 'CallStatus' => 'in-progress', 'Direction' => 'inbound',
                 'From' => contact.phone_number, 'To' => channel.phone_number, 'Digits' => '1' }
      webhook(fields, action: 'language')
      proof = Nokogiri::XML(response.body).at_xpath('//Parameter[@name="callback_opt_in"]/@value')
      data = ['return-opt-in', source.provider_call_id, contact.phone_number, channel.phone_number].join(':')
      expect(proof&.value).to eq(OpenSSL::HMAC.hexdigest('SHA256', settings[:VOICE_AI_SHARED_SECRET], data))
      expect(source.reload.meta.dig('ai', 'return_consent_id')).to eq(evidence.id)
      source.update!(status: 'completed', ended_at: 40.seconds.ago.to_i)
      source.merge_ai!(status: 'ended')
      signed_report(signal)
      expect(response).to have_http_status(:accepted)
      with_modified_env(settings) { Custom::Voice::AiReportJob.perform_now(source.id, signal) }
      expect(source.reload.meta['ai']).to include('return_review' => 'ai_requested', 'return_saved' => true)
      2.times { dial }
      expect(calls).to have_received(:create).once
    end

    it 'refuses pickup after revocation during ringing' do
      submit_saved_return
      delete preference_url, headers: admin.create_new_auth_token, as: :json
      expect(response).to have_http_status(:no_content)
      webhook
      expect(response.body).to include('<Hangup')
      expect(outbound.reload.status).to eq('no_answer')
      expect(outbound).not_to be_ai_active
    end

    it 'honors a wrong-number opt-out on the submitted leg immediately and never calls back a callback' do
      submit_saved_return
      webhook
      expect(outbound).to be_ai_active
      expect(response.body).not_to include('callback_opt_in')
      refusal = signal.except('devolucionPrevia').merge('callSid' => return_sid, 'revocarDevolucion' => true)
      signed_report(refusal)
      expect(response).to have_http_status(:accepted)
      expect(outbound.reload.meta.dig('ai', 'callback_consent', 'revoked_at')).to be_present
      signed_report(refusal)
      expect(response).to have_http_status(:ok)
      with_modified_env(settings) do
        travel 1.minute do
          future = Custom::Call.create!(account: account, inbox: channel.inbox, conversation: conversation, contact: contact,
                                        provider: :twilio, direction: :incoming, status: 'ringing', provider_call_id: "CA#{'4' * 32}")
          expect(Custom::Voice::AiCallbackConsent.new(future).active_id).to be_nil
        end
        Custom::Voice::AiReportJob.perform_now(outbound.id, refusal)
        Custom::Voice::AiDropReturnJob.perform_now(outbound.id)
      end
      expect(calls).to have_received(:create).once
    end

    it 'honors a signed opt-out before the report worker and rejects unsigned revocations' do
      source.merge_ai!(report_received_at: nil)
      refusal = signal.except('devolucionPrevia').merge('revocarDevolucion' => true)
      with_modified_env(settings) do
        post '/voice_ai/report', params: refusal.to_json, headers: { 'Content-Type' => 'application/json' }
        expect(response).to have_http_status(:unauthorized)
        expect(source.reload.meta.dig('ai', 'callback_consent')).to be_nil
      end
      signed_report(refusal)
      expect(response).to have_http_status(:accepted)
      expect(source.reload.meta.dig('ai', 'callback_consent', 'revoked_at')).to be_present
      expect(calls).not_to have_received(:create)
    end
  end

  it 'checks an unfinished provider status again before claiming the one AI callback' do
    freeze_time
    pending = double(status: 'in-progress', direction: 'inbound', from: contact.phone_number, to: channel.phone_number)
    status = double
    allow(status).to receive(:fetch).and_return(pending, leg)
    allow(client).to receive(:calls).with(source.provider_call_id).and_return(status)

    expect { 2.times { dial } }.to have_enqueued_job(Custom::Voice::AiDropReturnJob).with(source.id).at(15.seconds.from_now).once
    expect(source.reload.meta).not_to have_key('return_claimed_at')
    expect(calls).not_to have_received(:create)
    travel 15.seconds
    2.times { dial }
    expect(status).to have_received(:fetch).twice
    expect(calls).to have_received(:create).once
    webhook
    expect(outbound.reload).to be_ai_active
    expect(outbound.meta['ai_callback_source_id']).to eq(source.id)
  end

  it 'never retries a create timeout after the source was claimed' do
    allow(calls).to receive(:create).and_raise(Timeout::Error)
    expect { dial }.not_to have_enqueued_job(Custom::Voice::AiDropReturnJob)
    expect(source.reload.meta).to include('return_claimed_at', 'return_dial_claimed_at', 'return_create_failed_at')
    travel 20.seconds
    dial
    expect(calls).to have_received(:create).once
  end

  it 'binds the voice stream to both legs with the original caller and business line' do
    dial
    webhook
    params = Nokogiri::XML(response.body).xpath('/Response/Connect/Stream/Parameter').to_h { |node| [node['name'], node['value']] }
    value = ['voice-callback', return_sid, source.provider_call_id, contact.phone_number, channel.phone_number].join(':')
    token = Base64.urlsafe_encode64(OpenSSL::HMAC.digest('SHA256', channel.auth_token, value), padding: false)
    expect(params).to include('from' => contact.phone_number, 'to' => channel.phone_number, 'callback_source_sid' => source.provider_call_id,
                              'token' => token, 'channel' => 'normal')
    expect(outbound).to be_ai_active
    expect(outbound.meta['ai_callback_source_id']).to eq(source.id)
    webhook
    expect(response.body).to include('<Hangup')
  end

  # An agent gets it as an incoming call, and nothing else of it says so any more.
  it 'tells the live assistant that a machine dialled, also once an agent has the call' do
    agent = create(:user, account: account, role: :agent)
    create(:inbox_member, inbox: channel.inbox, user: agent)
    account.enable_features!('live_assist_brandpatch', 'live_assist_calls_brandpatch')
    allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id).and_return(agent.id.to_s => 'online')
    dial
    webhook
    expect(outbound).to be_ai_active
    webhook(payload.except('AnsweredBy'), action: 'ai_return')
    expect(outbound.reload).to have_attributes(direction: 'incoming', current_ring_agent_id: agent.id, ai_active?: false)

    stream = Custom::LiveAssist::CallStream.new(call: outbound, identity: "agent-#{agent.id}-account-#{account.id}", leg_sid: 'CAleg')
    token = with_modified_env(settings) { stream.attributes[:token] }
    expect(JSON.parse(Base64.urlsafe_decode64(token.split('.').first))).to include('direction' => 'incoming', 'automatic' => true)
  end

  it 'requires the original trial window when answering an outbound call' do
    policy = Custom::Voice::AiDropReturn
    issued = 2.minutes.ago.to_i
    with_modified_env(settings) do
      settings[:AI_DROP_RETURN_SCOPE] = policy.trial_scope(source, expected_number: contact.phone_number, issued_at: issued)
    end
    source.merge_ai!(return_trial: issued)
    dial
    expect(calls).to have_received(:create).once
    with_modified_env(settings) do
      settings[:AI_DROP_RETURN_SCOPE] = policy.trial_scope(source, expected_number: contact.phone_number, issued_at: issued + 1)
    end
    webhook
    expect(response.body).to include('<Hangup')
    expect(outbound).to be_terminal
  end

  it 'refuses voicemail, then ignores a late human answer' do
    dial
    webhook(payload.merge('AnsweredBy' => 'machine_start'))
    expect(response.body).to include('<Hangup')
    webhook
    expect(response.body).not_to include('<Stream')
    expect(outbound).to be_terminal
  end

  it 'rejects the wrong destination and respects a pause while the phone is ringing' do
    dial
    webhook(payload.merge('To' => '+15550002222'))
    expect(response.body).to include('<Hangup')
    expect(outbound).to be_ringing
    account.brandpatch_pause_inbound_calls!
    webhook
    expect(response.body).not_to include('<Stream')
    expect(outbound.reload).to be_terminal
  end

  it 'records a busy status arriving before the REST response without reopening the call' do
    allow(calls).to receive(:create) do
      webhook(payload.except('AnsweredBy').merge('CallStatus' => 'busy'), action: 'ai_callback_status')
      expect(response).to have_http_status(:no_content)
      double(sid: return_sid)
    end
    2.times { dial }
    expect(outbound.status).to eq('no_answer')
    expect(calls).to have_received(:create).once
    expect(Custom::Call.where(conversation_id: conversation.id).count).to eq(2)
  end
end
# rubocop:enable RSpec/VerifiedDoubles
