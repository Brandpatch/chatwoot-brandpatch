# frozen_string_literal: true

require 'rails_helper'

RSpec.describe Custom::Twilio::RcsOptOut do
  let(:channel) { create(:channel_twilio_sms) }
  let(:inbox) { channel.inbox.reload }
  let(:sid) { "SM#{'a' * 32}" }
  let(:number) { '+14155550110' }
  let(:destination) { 'rcs:example-agent' }
  let(:time) { 3.days.ago.utc.change(usec: 0) }
  let(:params) do
    { From: "rcs:#{number}", To: destination, MessagingServiceSid: channel.messaging_service_sid,
      AccountSid: channel.account_sid, MessageSid: sid, Body: 'STOP' }
  end
  let(:payload) do
    { 'account_sid' => channel.account_sid, 'date_created' => (time - 1.second).rfc2822, 'date_sent' => time.rfc2822, 'sid' => sid, 'from' => params[:From],
      'to' => destination, 'messaging_service_sid' => channel.messaging_service_sid, 'direction' => 'inbound',
      'status' => 'received', 'body' => ' Cancelar! ', 'num_media' => '0' }
  end
  let(:resource) { instance_double(Twilio::REST::Api::V2010::AccountContext::MessageContext) }
  let(:event) { Twilio::REST::Api::V2010::AccountContext::MessageInstance.new(nil, payload) }
  let(:service) { described_class.new(inbox) }

  before do
    client = channel.client
    allow(Channel::TwilioSms).to receive(:find_by).and_call_original
    allow(Channel::TwilioSms).to receive(:find_by).with(messaging_service_sid: channel.messaging_service_sid).and_return(channel)
    allow(channel).to receive(:client).and_return(client)
    allow(client).to receive(:messages).with(sid).and_return(resource)
    allow(resource).to receive(:fetch).and_return(event)
    allow(inbox).to receive(:channel).and_return(channel)
  end

  it 'stores a verified opt-out once without dispatching a reply or opening a support issue' do
    expect(Rails.configuration.dispatcher).not_to receive(:dispatch)
    expect { Webhooks::TwilioEventsJob.perform_now(params) }.to change(Message, :count).by(1)
    message = Message.find_by!(source_id: sid)
    expect(message).to be_incoming
    expect(message.created_at).to eq(time)
    expect(message.content).to eq(payload['body'])
    expect(message.additional_attributes).to include('twilio_transport' => 'rcs')
    expect(message.conversation).to be_resolved
    expect(message.conversation.contact_inbox.source_id).to eq(number)
    expect(message.sender.phone_number).to eq(number)
    expect { service.record(sid, destination, repair: true) }.not_to change(Message, :count)
  end

  it 'previews without writing and preserves an existing conversation and blocked contact' do
    contact = create(:contact, account: inbox.account, blocked: true, phone_number: number)
    link = create(:contact_inbox, inbox: inbox, contact: contact, source_id: number)
    thread = create(:conversation, account: inbox.account, inbox: inbox, contact: contact, contact_inbox: link,
                                   status: :resolved, created_at: time - 1.hour)
    expect { expect(service.record(sid, destination)).to eq(:preview) }.not_to change(Message, :count)
    expect(service.record(sid, destination, repair: true)).to eq(:recorded_now)
    expect(Message.find_by!(source_id: sid).conversation).to eq(thread)
    expect(thread.reload).to be_resolved
    expect(contact.reload).to be_blocked
  end

  it 'leaves conflicting provider references for review' do
    create(:message, account: inbox.account, inbox: inbox, source_id: sid, message_type: :outgoing)
    expect(service.record(sid, destination, repair: true)).to eq(:conflict)
    expect(Message.where(account_id: inbox.account_id, source_id: sid).count).to eq(1)
  end

  it 'does not infer a STOP from the callback when the original is different' do
    payload['body'] = 'Please stop the bot'
    allow(resource).to receive(:fetch).and_return(Twilio::REST::Api::V2010::AccountContext::MessageInstance.new(nil, payload))
    expect(service.receive(params)).to eq(:mismatch)
    expect(Message.exists?(source_id: sid)).to be(false)
  end

  it 'rejects other destinations, senders, services and account IDs' do
    expect(service.receive(params.merge(To: 'rcs:someone-else'))).to eq(:mismatch)
    expect(service.receive(params.merge(From: 'rcs:+14155550112'))).to eq(:mismatch)
    expect(service.receive(params.merge(AccountSid: 'other'))).to eq(:mismatch)
    expect(service.receive(params.merge(MessagingServiceSid: 'other'))).to eq(:mismatch)
  end

  it 'does not change SMS, WhatsApp, unknown or unrelated RCS messages' do
    expect(described_class.matches?(params.merge(From: number))).to be(false)
    expect(described_class.matches?(params.merge(From: "whatsapp:#{number}"))).to be(false)
    expect(described_class.matches?(params.merge(Body: nil))).to be(false)
    expect(described_class.matches?(params.merge(Body: 'stop my account'))).to be(false)
    expect(described_class.matches?(params.merge(Body: ' Cancelar! '))).to be(true)
  end
end
