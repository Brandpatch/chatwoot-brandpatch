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

  context 'when a caller leaves an unanswered transfer' do
    let(:agent) { create(:user, account: account, role: :agent) }
    let(:filter) { Custom::CallFinder::AI_STATUS_FILTERS.fetch('ai_follow_up') }
    let(:scope) { account.custom_calls.where(id: source.id) }

    before do
      create(:inbox_member, inbox: channel.inbox, user: agent)
      allow(OnlineStatusTracker).to receive(:get_available_users).and_return({})
      allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id).and_return(agent.id.to_s => 'online')
      source.update!(created_at: 90.seconds.ago, meta: source.meta.merge('queued_at' => source.ended_at - 37))
      source.merge_ai!(status: 'transferred', resultado: 'traspasada', return_review: nil)
      report = { 'callSid' => source.provider_call_id, 'canal' => 'normal', 'resultado' => 'traspasada', 'codigo' => 'handoff',
                 'motivo' => 'sin_respuesta_en_kb', 'resumen' => 'Payment question' }
      with_modified_env(settings) { Custom::Voice::AiReportJob.perform_now(source.id, report) }
    end

    it 'keeps a single actionable review with the summary until a redial' do
      2.times { dial }
      expect(source.reload.meta['ai']).to include('handoff_wait_seconds' => 37, 'handoff_outcome' => 'unconfirmed', 'return_review' => 'note')
      expect(filter.call(scope)).to contain_exactly(source)
      expect(filter.call(account.custom_calls.where.not(id: source.id))).to be_empty
      expect(conversation.reload.assignee_id).to eq(agent.id)
      expect(conversation.messages.where(private: true).count).to eq(2)
      expect(conversation.messages.find(source.meta.dig('ai', 'report_note_id')).content).to include('Payment question')
      expect(conversation.messages.chat).to be_empty
      expect(calls).not_to have_received(:create)

      Custom::Call.create!(account: account, inbox: channel.inbox, conversation: conversation, contact: contact,
                           provider: :twilio, direction: :incoming, status: 'ringing', provider_call_id: 'CAredial')
      expect(filter.call(scope)).to be_empty
      expect(source.reload.display_kind).to eq('missed')
    end

    context 'when a review is assigned without a ring' do
      let(:params) { { ai_status: 'ai_follow_up', agent_id: agent.id.to_s } }
      let(:viewer) { account.account_users.find_by!(user_id: agent.id) }

      before do
        dial
        allow(Current).to receive(:account_user).and_return(viewer)
      end

      it 'shows the owner the pending review without granting ordinary call history' do
        expect(conversation.reload.assignee_id).to eq(agent.id)
        expect(Custom::CallFinder.new(agent, account, params).perform).to include(count: 1, calls: contain_exactly(source))
        expect(Custom::CallFinder.new(agent, account, params.except(:agent_id)).filtered).to contain_exactly(source)
        expect(Custom::CallFinder.new(agent, account, params.except(:ai_status)).filtered).to be_empty
        expect(Custom::CallFinder.new(agent, account, params.merge(ai_status: 'ai_handed_off')).filtered).to be_empty
      end

      it 'tracks reassignment without trusting a stale routing hint or a requested agent id' do
        teammate = create(:user, account: account, role: :agent)
        create(:inbox_member, inbox: channel.inbox, user: teammate)
        expect(Custom::CallFinder.new(agent, account, params.merge(agent_id: teammate.id)).filtered).to be_empty
        conversation.reload.update!(assignee: teammate)
        expect(Custom::CallFinder.new(agent, account, params).filtered).to be_empty
        expect(Custom::CallFinder.new(agent, account, params.merge(agent_id: teammate.id)).filtered).to be_empty
        allow(Current).to receive(:account_user).and_return(account.account_users.find_by!(user_id: teammate.id))
        expect(Custom::CallFinder.new(teammate, account, params.merge(agent_id: teammate.id)).filtered).to contain_exactly(source)
      end

      it 'does not expose the review after the owner loses inbox access' do
        expect(Custom::CallFinder.new(agent, account, params).filtered).to contain_exactly(source)
        InboxMember.where(inbox: channel.inbox, user: agent).delete_all
        expect(Custom::CallFinder.new(agent, account, params).filtered).to be_empty
      end

      it 'does not expose a call whose conversation is missing or belongs to another account' do
        other = create(:conversation)
        source.update_column(:conversation_id, other.id)
        expect(Custom::CallFinder.new(agent, account, params).filtered).to be_empty
        expect(filter.call(scope)).to be_empty
        source.update_column(:conversation_id, -1)
        expect(Custom::CallFinder.new(agent, account, params).filtered).to be_empty
        expect(filter.call(scope)).to be_empty
      end
    end

    it 'does not compete with a later human reply' do
      dial
      expect(filter.call(scope)).to contain_exactly(source)
      create(:message, account: account, conversation: conversation, sender: agent, message_type: :outgoing, private: false)
      expect(filter.call(scope)).to be_empty
      expect(calls).not_to have_received(:create)
    end

    it 'can register a delayed open case without extending the callback deadline' do
      source.reload.update!(created_at: 2.hours.ago, ended_at: 1.hour.ago.to_i, status: 'no_answer')
      source.merge_ai!(report_received_at: 1.hour.ago.iso8601, return_review: 'requested')
      2.times { dial }
      expect(filter.call(scope)).to contain_exactly(source)
      expect(source.reload.meta['return_claimed_at']).to be_nil
      expect(calls).not_to have_received(:create)
    end

    it 'ignores failed sends and automated templates before and after review until a real reply' do
      outgoing = { account: account, conversation: conversation, sender: agent, message_type: :outgoing, private: false }
      create(:message, **outgoing, status: :failed)
      create(:message, **outgoing, additional_attributes: { 'template_params' => { 'name' => 'notice' } })
      dial
      expect(filter.call(scope)).to contain_exactly(source)
      create(:message, **outgoing, content_attributes: { 'automation_rule_id' => 8 })
      create(:message, **outgoing, additional_attributes: { 'campaign_id' => 4 })
      expect(filter.call(scope)).to contain_exactly(source)
      create(:message, account: account, conversation: conversation, sender: contact, message_type: :incoming)
      expect(filter.call(scope)).to be_empty
      expect(calls).not_to have_received(:create)
    end

    it 'removes a registered case after an opt-out' do
      dial
      expect(filter.call(scope)).to contain_exactly(source)
      contact.update!(custom_attributes: { 'do_not_call' => true })
      expect(filter.call(scope)).to be_empty
      expect(calls).not_to have_received(:create)
    end

    it 'retains an unowned case while the roster is empty and retires it on resolution' do
      allow(OnlineStatusTracker).to receive(:get_available_users).with(account.id).and_return({})
      dial
      expect(filter.call(scope)).to contain_exactly(source)
      expect(conversation.reload.assignee_id).to be_nil
      params = { ai_status: 'ai_follow_up' }
      allow(Current).to receive(:account_user).and_return(account.account_users.find_by!(user_id: agent.id))
      expect(Custom::CallFinder.new(agent, account, params).filtered).to be_empty
      supervisor = create(:user, account: account, role: :administrator)
      allow(Current).to receive(:account_user).and_return(account.account_users.find_by!(user_id: supervisor.id))
      expect(Custom::CallFinder.new(supervisor, account, params).filtered).to contain_exactly(source)
      conversation.resolved!
      expect(filter.call(scope)).to be_empty
      expect(Custom::CallFinder.new(supervisor, account, params).filtered).to be_empty
      expect(calls).not_to have_received(:create)
    end

    it 'suppresses registration when another call arrives before the review job' do
      Custom::Call.create!(account: account, inbox: channel.inbox, conversation: conversation, contact: contact,
                           provider: :twilio, direction: :outgoing, status: 'completed', provider_call_id: 'CAstaff')
      dial
      expect(filter.call(scope)).to be_empty
      expect(source.reload.meta['ai']).not_to have_key('staff_review_at')
      expect(conversation.reload.assignee_id).to be_nil
      expect(calls).not_to have_received(:create)
    end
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
