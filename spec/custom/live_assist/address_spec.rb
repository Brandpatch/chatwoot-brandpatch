# frozen_string_literal: true

require 'rails_helper'

RSpec.describe Custom::LiveAssist::Address do
  def addresses(page: nil, voice: nil)
    with_modified_env(LIVE_ASSIST_URL: page, VOICE_AI_STREAM_URL: voice) { [described_class.panel_url, described_class.stream_url] }
  end

  it 'uses its own address when there is one, with or without the last slash' do
    expected = ['https://assist.example.test/assist/', 'wss://assist.example.test/assist/stream']

    expect(addresses(page: 'https://assist.example.test/assist/', voice: 'wss://voice.example.test/stream')).to eq(expected)
    expect(addresses(page: 'https://assist.example.test/assist')).to eq(expected)
  end

  it 'falls back to the host of the voice server' do
    expect(addresses(voice: 'wss://voice.example.test:8443/stream'))
      .to eq(['https://voice.example.test:8443/assist/', 'wss://voice.example.test:8443/assist/stream'])
  end

  it 'has no address when neither is set' do
    expect(addresses).to eq([nil, nil])
    expect(addresses(page: '', voice: '')).to eq([nil, nil])
  end
end
