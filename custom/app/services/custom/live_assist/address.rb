# frozen_string_literal: true

# Where the live assistant answers. LIVE_ASSIST_URL is its page
# (https://host/assist/). Without it, it is behind the same host as the voice
# server. Both are nil when neither is set, which leaves the assistant off.
class Custom::LiveAssist::Address
  PATH = '/assist/'

  def self.panel_url
    page = ENV['LIVE_ASSIST_URL'].presence
    return "#{page.chomp('/')}/" if page

    voice = ENV['VOICE_AI_STREAM_URL'].presence
    URI.join(voice.sub(/\Aws/, 'http'), PATH).to_s if voice
  end

  def self.stream_url
    page = panel_url
    "#{page.sub(/\Ahttp/, 'ws')}stream" if page
  end
end
