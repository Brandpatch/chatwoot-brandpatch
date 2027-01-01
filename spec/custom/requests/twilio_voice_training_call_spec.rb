# frozen_string_literal: true

require 'rails_helper'

# The Twilio REST client builds its resources dynamically.
# rubocop:disable RSpec/VerifiedDoubles
RSpec.describe 'Custom call from a Training inbox', type: :request do
  let(:account) { create(:account) }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:channel) { create(:channel_twilio_sms, :with_voice, account: account) }
  let(:inbox) { channel.inbox }
  let(:contact) { create(:contact, account: account, phone_number: '+15550001111') }
  let(:calls) { double(create: double(sid: 'CAdialled', status: 'queued')) }
  let(:contact_path) { "api/v1/accounts/#{account.id}/contacts/#{contact.id}/call" }

  before do
    create(:inbox_member, inbox: inbox, user: agent)
    channel.update!(training: true)
    allow(Twilio::REST::Client).to receive(:new).and_return(double(calls: calls))
  end

  def dial(path: "/custom/#{contact_path}", headers: agent.create_new_auth_token, **params)
    post path, params: { inbox_id: inbox.id, **params }, headers: headers, as: :json
  end

  def saved
    [Custom::Call.count, Conversation.count, ContactInbox.count, Message.count]
  end

  it 'refuses a contact without the label before anything is created or dialled' do
    contact.update!(label_list: %w[customer])

    expect { dial }.not_to(change { saved })
    expect(response).to have_http_status(:conflict)
    expect(response.parsed_body).to eq('message' => 'This inbox is only for practice calls. Call this contact from another inbox.')
    expect(calls).not_to have_received(:create)
  end

  it 'says it in the language of the page' do
    agent.update!(ui_settings: { locale: 'es' })
    dial

    expect(response.parsed_body['message']).to eq('Esta bandeja es solo para llamadas de práctica. Llama a este contacto desde otra bandeja.')
  end

  it 'refuses the same with an API key, and in the Enterprise endpoint' do
    key = { api_access_token: agent.access_token.token }
    requests = [{ headers: key }, { path: "/#{contact_path}", headers: key }, { path: "/#{contact_path}" }]

    requests.each do |request|
      expect { dial(**request) }.not_to(change { saved })
      expect(response).to have_http_status(:conflict)
    end
    expect(calls).not_to have_received(:create)
  end

  it 'refuses to call back from a conversation, and leaves it without an agent' do
    conversation = create(:conversation, account: account, inbox: inbox, contact: contact, assignee: nil)
    dial(conversation_id: conversation.display_id)

    expect(response).to have_http_status(:conflict)
    expect(conversation.reload.assignee).to be_nil
    expect(calls).not_to have_received(:create)
  end

  it 'calls a contact with the label, and the agent joins even if it is taken off meanwhile' do
    contact.update!(label_list: %w[practice-customer customer])
    dial
    expect(response).to have_http_status(:ok)
    expect(calls).to have_received(:create).with(hash_including(to: contact.phone_number)).once

    contact.update!(label_list: [])
    post "/custom/api/v1/accounts/#{account.id}/inboxes/#{inbox.id}/conference",
         params: { conversation_id: response.parsed_body['conversation_id'], call_sid: 'CAdialled' },
         headers: agent.create_new_auth_token, as: :json
    expect(response).to have_http_status(:ok)
  end

  it 'does not look at the label in the other inboxes' do
    channel.update!(training: false)
    dial

    expect(response).to have_http_status(:ok)
    expect(calls).to have_received(:create).with(hash_including(to: contact.phone_number)).once
  end
end
# rubocop:enable RSpec/VerifiedDoubles
