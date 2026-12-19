# frozen_string_literal: true

require 'rails_helper'

RSpec.describe Custom::Twilio::EventRecovery do
  let(:account) { create(:account) }
  let(:inbox) do
    create(:channel_twilio_sms, :with_phone_number, :whatsapp, phone_number: 'whatsapp:+14155550110', account: account).inbox.reload
  end
  let(:channel) { inbox.channel }
  let(:contact) { create(:contact, account: account, phone_number: '+14155550111') }
  let(:link) { create(:contact_inbox, inbox: inbox, contact: contact, source_id: "whatsapp:#{contact.phone_number}") }
  let!(:thread) do
    create(:conversation, account: account, inbox: inbox, contact: contact, contact_inbox: link, created_at: 1.hour.ago, last_activity_at: 1.hour.ago)
  end
  let(:messages) { instance_double(Twilio::REST::Api::V2010::AccountContext::MessageList) }
  let(:calls) { instance_double(Twilio::REST::Api::V2010::AccountContext::CallList) }
  let(:sid) { "SM#{'a' * 32}" }
  let(:payload) do
    { 'account_sid' => channel.account_sid, 'date_created' => 5.minutes.ago.utc.rfc2822, 'sid' => sid, 'from' => link.source_id,
      'to' => channel.phone_number, 'direction' => 'inbound', 'status' => 'received', 'body' => 'A private request', 'num_media' => '0' }
  end
  let(:incoming) { [Twilio::REST::Api::V2010::AccountContext::MessageInstance.new(nil, payload)] }
  let(:receipts) { [] }
  let(:repair) { described_class.new(inbox, repair: true) }

  around { |example| freeze_time { example.run } }

  before do
    client = channel.client
    allow(channel).to receive(:client).and_return(client)
    allow(client).to receive_messages(messages: messages, calls: calls)
    allow(messages).to receive(:list).with(to: channel.phone_number, limit: 200, page_size: 100).and_return(incoming)
    allow(messages).to receive(:list).with(from: channel.phone_number, limit: 200, page_size: 100).and_return(receipts)
  end

  it 'previews without writing or exposing message, phone or SID' do
    report = described_class.new(inbox).perform
    expect(report[:events].pluck(:action)).to eq([:restore_text])
    expect(report.to_json).not_to include(payload['body'], contact.phone_number, sid, channel.account_sid)
    expect(thread.messages).to be_empty
  end

  it 'restores one original text and ignores overlapping scans and a delayed live MessageSid' do
    expect do
      2.times { described_class.new(inbox, repair: true).perform }
      Twilio::IncomingMessageService.new(params: { AccountSid: channel.account_sid, To: channel.phone_number,
                                                   MessageSid: sid, From: link.source_id, Body: 'duplicate' }).perform
    end.not_to have_enqueued_job
    message = thread.messages.sole
    expect(message).to have_attributes(source_id: sid, content: payload['body'], sender: contact, created_at: 5.minutes.ago, private: false)
    expect(message).to be_incoming
    expect(thread.reload.last_activity_at).to eq(5.minutes.ago)
  end

  it 'skips media download on a duplicate live webhook' do
    create(:message, source_id: sid, account: account, inbox: inbox, conversation: thread, sender: contact)
    params = { AccountSid: channel.account_sid, To: channel.phone_number, SmsSid: sid, From: link.source_id,
               NumMedia: '1', MediaUrl0: 'https://example.com/media' }

    expect(Twilio::MediaDownloadService).not_to receive(:new)
    expect { Twilio::IncomingMessageService.new(params: params).perform }.not_to change(Message, :count)
  end

  it 'keeps the live message transaction usable when another SID has just registered the same WhatsApp alias' do
    source = 'whatsapp:IN.2081978709342942'
    create(:contact_inbox, inbox: inbox, contact: contact, source_id: source)
    # Simulate a stale pre-insert check. Exercise a real unique violation
    # because stubbing RecordNotUnique would not abort the SQL transaction.
    allow(link.inbox.contact_inboxes).to receive(:exists?).and_call_original
    allow(link.inbox.contact_inboxes).to receive(:exists?).with(source_id: source).and_return(false)

    Twilio::MessageLock.synchronize(inbox, sid) do
      Whatsapp::IdentifierSyncService.new(contact_inbox: link, contact: contact).perform(source_ids: [source])
      create(:message, account: account, inbox: inbox, conversation: thread, sender: contact, source_id: sid)
    end

    expect(thread.messages.sole.source_id).to eq(sid)
    expect(inbox.contact_inboxes.where(source_id: source).sole.contact).to eq(contact)
  end

  it 'does not recover messages or receipts routed to a configured messaging service' do
    service = create(:channel_twilio_sms, :whatsapp, account: account, account_sid: channel.account_sid)
    routed = payload.merge('messaging_service_sid' => service.messaging_service_sid)
    incoming.replace([Twilio::REST::Api::V2010::AccountContext::MessageInstance.new(nil, routed)])
    receipt = routed.merge('sid' => "SM#{'b' * 32}", 'from' => channel.phone_number, 'to' => link.source_id, 'direction' => 'outbound-api',
                           'date_updated' => 4.minutes.ago.utc.rfc2822, 'status' => 'delivered')
    receipts << Twilio::REST::Api::V2010::AccountContext::MessageInstance.new(nil, receipt)
    message = create(:message, source_id: receipt['sid'], account: account, inbox: inbox, conversation: thread, message_type: :outgoing)

    expect(repair.perform[:events]).to be_empty
    expect(thread.messages.sole).to eq(message)
    expect(message.reload).to be_sent
  end

  it 'checks again under the SID lock when a live insert wins' do
    allow(Twilio::MessageLock).to receive(:synchronize).and_wrap_original do |method, *args, &block|
      create(:message, source_id: sid, account: account, inbox: inbox, conversation: thread, sender: contact, content: 'original')
      method.call(*args, &block)
    end

    expect(repair.perform[:events]).to be_empty
    expect(thread.messages.sole.content).to eq('original')
  end

  it 'preserves distinct SIDs with identical text and skips recent, expired and wrong-account records' do
    [{ 'sid' => "SM#{'b' * 32}" }, { 'date_created' => 1.minute.ago.utc.rfc2822 }, { 'date_created' => 1.hour.ago.utc.rfc2822 },
     { 'account_sid' => 'different' }, { 'to' => link.source_id }].each_with_index do |overrides, index|
      incoming << Twilio::REST::Api::V2010::AccountContext::MessageInstance.new(nil, payload.merge('sid' => "MM#{index.to_s * 32}").merge(overrides))
    end
    expect(repair.perform[:events].pluck(:action)).to eq([:restore_text, :restore_text])
    expect(thread.messages.count).to eq(2)
  end

  it 'makes a single private note per stale or media event without fetching content' do
    incoming.clear
    [{ 'date_created' => 20.minutes.ago.utc.rfc2822 }, { 'num_media' => '1', 'sid' => "MM#{'1' * 32}" }].each do |overrides|
      incoming << Twilio::REST::Api::V2010::AccountContext::MessageInstance.new(nil, payload.merge(overrides))
    end
    expect(Twilio::MediaDownloadService).not_to receive(:new)
    expect(repair.perform[:events].pluck(:action)).to contain_exactly(:review_history, :review_content)
    expect(described_class.new(inbox, repair: true).perform[:events]).to be_empty
    expect(thread.messages.where(private: true).count).to eq(2)
    expect(thread.messages.pluck(:content)).not_to include(payload['body'])
  end

  it 'keeps ambiguous contacts out of customer threads' do
    # The model validates uniqueness, but the database permits historical
    # duplicates or concurrent inserts that passed validation together.
    create(:contact, account: account).update_column(:phone_number, contact.phone_number) # rubocop:disable Rails/SkipsModelValidations
    expect(repair.perform[:events].pluck(:action)).to eq([:review_no_thread])
    expect(thread.messages).to be_empty
    recovery = described_class.new(inbox)
    ref = recovery.perform[:events].sole[:ref]
    expect(recovery.review_sid(kind: :message, ref: ref)).to eq(sid)
    expect(recovery.review_sid(kind: :message, ref: 'partial')).to be_nil
  end

  it 'separates an unbound call from a busy caller with a known thread and never creates a call' do
    incoming.clear
    allow(channel).to receive(:voice_enabled?).and_return(true)
    busy = payload.merge('sid' => "CA#{'1' * 32}", 'status' => 'busy')
    rows = [busy, busy.merge('from' => 'whatsapp:+14155550121', 'sid' => "CA#{'2' * 32}"), busy.merge('status' => 'ringing')]
    allow(calls).to receive(:list).with(to: channel.phone_number, limit: 200, page_size: 100)
                                  .and_return(rows.map { |row| Twilio::REST::Api::V2010::AccountContext::CallInstance.new(nil, row) })

    expect { expect(repair.perform[:events].pluck(:action)).to contain_exactly(:review_call, :review_no_thread) }
      .not_to change(Custom::Call, :count)
    described_class.new(inbox, repair: true).perform
    expect(thread.messages.sole).to be_private
  end

  it 'advances matching public receipts and prevents a later callback from downgrading them' do
    incoming.clear
    message = create(:message, source_id: sid, account: account, inbox: inbox, conversation: thread, message_type: :outgoing)
    data = payload.merge('from' => channel.phone_number, 'to' => link.source_id, 'direction' => 'outbound-api',
                         'date_updated' => 4.minutes.ago.utc.rfc2822, 'status' => 'read')
    receipts << Twilio::REST::Api::V2010::AccountContext::MessageInstance.new(nil, data)
    expect(described_class.new(inbox).perform[:events].pluck(:action)).to eq(['read'])
    expect(message.reload).to be_sent
    expect { repair.perform }.not_to have_enqueued_job
    expect(message.reload).to be_read
    %w[delivered undelivered sent].each do |status|
      Twilio::DeliveryStatusService.new(params: { AccountSid: channel.account_sid, From: channel.phone_number,
                                                  MessageSid: sid, MessageStatus: status }).perform
    end
    expect(message.reload).to be_read
  end

  it 'leaves duplicate delivery references untouched' do
    incoming.clear
    2.times { create(:message, source_id: sid, account: account, inbox: inbox, conversation: thread, message_type: :outgoing) }
    data = payload.merge('from' => channel.phone_number, 'to' => link.source_id, 'direction' => 'outbound-api',
                         'date_updated' => 4.minutes.ago.utc.rfc2822, 'status' => 'delivered')
    receipts << Twilio::REST::Api::V2010::AccountContext::MessageInstance.new(nil, data)
    expect(repair.perform[:events].pluck(:action)).to eq([:review_receipt])
    Twilio::DeliveryStatusService.new(params: { AccountSid: channel.account_sid, From: channel.phone_number,
                                                MessageSid: sid, MessageStatus: 'delivered' }).perform
    expect(thread.messages.sent.count).to eq(2)
  end

  it 'rejects incoming and private messages but accepts a public template for live delivery' do
    records = [{ message_type: :incoming }, { message_type: :outgoing, private: true }, { message_type: :template }]
    records.each_with_index do |attrs, index|
      message = create(:message, source_id: "SM#{index.to_s * 32}", account: account, inbox: inbox, conversation: thread, **attrs)
      Twilio::DeliveryStatusService.new(params: { AccountSid: channel.account_sid, From: channel.phone_number,
                                                  MessageSid: message.source_id, MessageStatus: 'delivered' }).perform
    end
    expect(thread.messages.reorder(:id).pluck(:status)).to eq(%w[sent sent delivered])
  end

  it 'reports a failed page without leaking the exception or losing other streams' do
    allow(messages).to receive(:list).with(from: channel.phone_number, limit: 200, page_size: 100).and_raise(Timeout::Error, contact.phone_number)
    report = repair.perform
    expect(report[:complete]).to be(false)
    expect(report.dig(:streams, :receipt, :error)).to eq('Timeout::Error')
    expect(report.to_json).not_to include(contact.phone_number)
    expect(thread.messages.sole.source_id).to eq(sid)
  end

  it 'distinguishes a covered full page from a truncated window' do
    incoming.replace(Array.new(200, incoming.first))
    expect(described_class.new(inbox).perform[:complete]).to be(false)
    incoming[-1] = Twilio::REST::Api::V2010::AccountContext::MessageInstance.new(nil, payload.merge('date_created' => 1.hour.ago.utc.rfc2822))
    report = described_class.new(inbox).perform
    expect(report[:complete]).to be(true)
    expect(report.dig(:streams, :message)).to include(capped: true, covered: true)
  end

  it 'keeps scheduling disabled without a valid explicit allowlist and mode' do
    expect(described_class).not_to receive(:new)
    expect(Rails.error).to receive(:report).with(an_instance_of(Custom::Twilio::RecoverEventsJob::IncompleteScan))
    with_modified_env(TWILIO_RECOVERY_MODE: nil) { Custom::Twilio::RecoverEventsJob.perform_now }
    with_modified_env(TWILIO_RECOVERY_MODE: 'repair', TWILIO_RECOVERY_ACCOUNT_ID: account.id.to_s,
                      TWILIO_RECOVERY_INBOX_IDS: "#{inbox.id},*") { Custom::Twilio::RecoverEventsJob.perform_now }
  end
end
