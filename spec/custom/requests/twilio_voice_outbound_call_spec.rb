# frozen_string_literal: true

require 'rails_helper'

# The Twilio REST client builds its resources dynamically.
# rubocop:disable RSpec/VerifiedDoubles
RSpec.describe 'Custom call to a contact', type: :request do
  let(:account) { create(:account) }
  let(:agent) { create(:user, account: account, role: :agent) }
  let(:channel) { create(:channel_twilio_sms, :with_voice, account: account) }
  let(:contact) { create(:contact, account: account, phone_number: '+15550001111') }

  before do
    create(:inbox_member, inbox: channel.inbox, user: agent)
    allow(Twilio::REST::Client).to receive(:new).and_return(double(calls: double(create: double(sid: 'CAdialled', status: 'queued'))))
  end

  def dial(headers)
    post "/custom/api/v1/accounts/#{account.id}/contacts/#{contact.id}/call",
         params: { inbox_id: channel.inbox.id }, headers: headers, as: :json
    expect(response).to have_http_status(:ok)
    Custom::Call.find_by!(provider_call_id: 'CAdialled')
  end

  it 'writes on the call that a person dialled it from the dashboard' do
    expect(dial(agent.create_new_auth_token)).to have_attributes(
      direction: 'outgoing', accepted_by_agent_id: agent.id, dialer: nil, meta: a_hash_including('dialled_by_hand' => true)
    )
  end

  # A program can dial with it in the name of an agent, whose dashboard joins.
  it 'does not say who dialled when the request came with an API key' do
    expect(dial(api_access_token: agent.access_token.token).meta).not_to have_key('dialled_by_hand')
  end
end
# rubocop:enable RSpec/VerifiedDoubles
