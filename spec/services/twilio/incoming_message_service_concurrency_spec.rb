# frozen_string_literal: true

require 'rails_helper'

RSpec.describe Twilio::IncomingMessageService do
  # Each worker must see committed setup data and own its database transaction.
  self.use_transactional_tests = false

  let(:account) { create(:account) }
  let(:channel) { create(:channel_twilio_sms, :with_phone_number, :whatsapp, account: account, phone_number: 'whatsapp:+14155550110') }
  let(:inbox) { channel.inbox.reload }
  let(:sender) { 'whatsapp:+14155550111' }
  let(:files) { %w[avatar sample].index_with { |name| File.binread("spec/assets/#{name}.png") } }
  let(:images) do
    files.map do |name, body|
      url = "https://chatwoot-assets.local/#{name}.png"
      stub_request(:get, url).to_return(status: 200, body: body, headers: { 'Content-Type' => 'image/png' })
      { AccountSid: channel.account_sid, To: channel.phone_number, From: sender, MessageSid: "MM#{name}", NumMedia: '1', MediaUrl0: url }
    end
  end

  before do
    allow(Audited).to receive(:auditing_enabled).and_return(false)
    allow(Resolv).to receive(:getaddresses).with('chatwoot-assets.local').and_return(['93.184.216.34'])
    allow(GlobalConfigService).to receive(:load).and_call_original
    allow(GlobalConfigService).to receive(:load).with('MAXIMUM_FILE_UPLOAD_SIZE', 40).and_return(40)
    inbox
  end

  after do
    perform_enqueued_jobs(only: [ActiveRecord::DestroyAssociationAsyncJob, ActiveStorage::PurgeJob]) do
      account.contacts.destroy_all
      account.reload.destroy!
    end
  end

  it 'keeps simultaneous WhatsApp images on one new thread and deduplicates a webhook retry' do
    contact = create(:contact, account: account, phone_number: '+14155550111')
    create(:contact_inbox, inbox: inbox, contact: contact, source_id: sender)

    deliver_overlapping_images
    described_class.new(params: images.last).perform

    messages = inbox.conversations.sole.messages.incoming.order(:source_id)
    expect(messages.map(&:source_id)).to eq(%w[MMavatar MMsample])
    expect(messages.map { |message| message.attachments.sole.file.download }).to eq(files.values)
  end

  it 'also serializes the first two images from a brand new sender' do
    deliver_overlapping_images

    expect(inbox.contact_inboxes.sole.contact).to eq(account.contacts.sole)
    expect(inbox.conversations.sole.messages.incoming.pluck(:source_id)).to contain_exactly('MMavatar', 'MMsample')
  end

  it 'keeps the phone reply address when only one of two simultaneous photos also carries a BSUID' do
    images.first[:ExternalUserId] = 'IN.2081978709342942'

    deliver_overlapping_images

    thread = inbox.conversations.sole
    expect(thread.contact_inbox.source_id).to eq(sender)
    expect(thread.messages.incoming.pluck(:source_id)).to contain_exactly('MMavatar', 'MMsample')
    expect(inbox.contact_inboxes.pluck(:source_id)).to contain_exactly(sender, 'whatsapp:IN.2081978709342942')
    expect(inbox.contact_inboxes.pluck(:contact_id).uniq).to eq([thread.contact_id])
  end

  # Hold the first insert uncommitted until the second worker either blocks
  # on this transaction or finishes. Timing alone can hide the race.
  def deliver_overlapping_images
    worker = nil
    pid = Queue.new
    Message.transaction do
      described_class.new(params: images.first).perform
      worker = Thread.new do
        Message.connection_pool.with_connection do |connection|
          pid << connection.raw_connection.backend_pid
          described_class.new(params: images.last).perform
        end
      end
      wait_for_worker(worker, pid.pop(timeout: 5))
    end
  ensure
    worker&.value
  end

  def wait_for_worker(worker, pid)
    expect(pid).to be_a(Integer)
    blocked = "SELECT pg_backend_pid() = ANY(pg_blocking_pids(#{pid}))"
    Timeout.timeout(10) do
      Message.uncached do
        loop do
          break if worker.join(0.01)
          break if Message.connection.select_value(blocked)
        end
      end
    end
  end
end
