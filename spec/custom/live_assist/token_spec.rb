# frozen_string_literal: true

require 'rails_helper'

# The assistant checks these tokens in another repository. The expected values
# were worked out with Python and Node, not with this class, and the same ones
# are checked there: if one side changes its format, its own spec fails.
RSpec.describe Custom::LiveAssist::Token do
  let(:person) { { account: 2, user: 51, name: 'José Prueba' } }

  def sign(purpose, payload, address: 'https://chat.example.com')
    with_modified_env(VOICE_AI_SHARED_SECRET: 'live-assist-fixture', FRONTEND_URL: address) { described_class.sign(purpose, payload) }
  end

  it 'signs the token of the panel' do
    expect(sign('panel', person.merge(admin: false, exp: 1_798_135_331))).to eq(
      'eyJhY2NvdW50IjoyLCJ1c2VyIjo1MSwibmFtZSI6Ikpvc8OpIFBydWViYSIsImFkbWluIjpmYWxzZSwiZXhwIjoxNzk4MTM1MzMxfQ' \
      '.aKqBekhZUpGEHKNfDmeJe_fWRce9Erd4ztYrhhDq3WM'
    )
  end

  it 'signs the token of a call' do
    payload = person.merge(conversation: 185_028, inbox: 10, call: 'CA0123456789abcdef0123456789abcdef',
                           leg: 'CAfedcba9876543210fedcba9876543210', direction: 'incoming', language: 'es', exp: 1_798_135_331)

    expect(sign('call', payload)).to eq(
      'eyJhY2NvdW50IjoyLCJ1c2VyIjo1MSwibmFtZSI6Ikpvc8OpIFBydWViYSIsImNvbnZlcnNhdGlvbiI6MTg1MDI4LCJpbmJveCI6MTAsImNhbGwiOiJD' \
      'QTAxMjM0NTY3ODlhYmNkZWYwMTIzNDU2Nzg5YWJjZGVmIiwibGVnIjoiQ0FmZWRjYmE5ODc2NTQzMjEwZmVkY2JhOTg3NjU0MzIxMCIsImRpcmVjdGlv' \
      'biI6ImluY29taW5nIiwibGFuZ3VhZ2UiOiJlcyIsImV4cCI6MTc5ODEzNTMzMX0.rCXeP_s_1zUCQhDiObTSKrNJFzUu-bBgrP6Q-O0TeIQ'
    )
  end

  it 'gives different signatures to different purposes' do
    signatures = %w[panel call].map { |purpose| sign(purpose, person).split('.').last }

    expect(signatures.uniq.size).to eq(2)
  end

  it 'gives different signatures to different installations that share the secret' do
    production, test = %w[https://chat.example.com https://chat-dev.example.com].map { |address| sign('panel', person, address: address) }

    expect(test.split('.').first).to eq(production.split('.').first)
    expect(test).not_to eq(production)
  end

  it 'does not mind a final slash in the address, nor fail without one' do
    expect(sign('panel', person, address: 'https://chat.example.com/')).to eq(sign('panel', person))
    expect { sign('call', person, address: nil) }.not_to raise_error
  end
end
