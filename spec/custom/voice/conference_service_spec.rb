# frozen_string_literal: true

require 'rails_helper'

RSpec.describe Custom::Voice::Provider::Twilio::ConferenceService do
  subject(:cleanup) { described_class.new(call: call).end_conference }

  let(:client) { double }
  let(:conferences) { double }
  let(:conference) { double(sid: 'CFtest') }
  let(:inbox) { double(channel: double(client: client)) }
  let(:call) { double(id: 1, provider_leg_sid: nil, inbox: inbox, conference_sid: 'call-1', terminal?: true) }
  let(:status) { 404 }
  let(:code) { 20_404 }
  let(:provider_response) { double(status_code: status, body: { 'code' => code }) }
  let(:error) { Twilio::REST::RestError.new('unable to update', provider_response) }
  let(:filter) { { friendly_name: call.conference_sid, status: 'in-progress' } }

  before do
    allow(client).to receive(:conferences).with(no_args).and_return(conferences)
    allow(client).to receive(:conferences).with(conference.sid).and_return(conference)
    allow(conferences).to receive(:list).with(filter).and_return([conference], [])
    allow(conference).to receive(:update).with(status: 'completed').and_raise(error)
  end

  it 'accepts a terminal race only after confirming no matching active conference remains' do
    expect { cleanup }.not_to raise_error
    expect(conferences).to have_received(:list).with(filter).twice
  end

  it 'keeps the original error when the conference still appears active' do
    allow(conferences).to receive(:list).with(filter).and_return([conference])
    expect { cleanup }.to raise_error(error)
  end

  it 'propagates a failed verification rather than treating a missing update as successful' do
    allow(conferences).to receive(:list).with(filter).and_invoke(->(*) { [conference] }, ->(*) { raise Timeout::Error })
    expect { cleanup }.to raise_error(Timeout::Error)
  end

  it 'propagates a failed initial listing even if the call is terminal' do
    allow(conferences).to receive(:list).with(filter).and_raise(error)
    expect { cleanup }.to raise_error(error)
  end

  it 'does not swallow failures for a nonterminal call' do
    allow(call).to receive(:terminal?).and_return(false)
    expect { cleanup }.to raise_error(error)
    expect(conferences).to have_received(:list).once
  end

  [[404, 20_003], [401, 20_003], [429, 20_429], [500, 20_404]].each do |http, provider_code|
    context "when the provider reports HTTP #{http}, error #{provider_code}" do
      let(:status) { http }
      let(:code) { provider_code }

      it 'propagates the update failure without rechecking' do
        expect { cleanup }.to raise_error(error)
        expect(conferences).to have_received(:list).once
      end
    end
  end
end
