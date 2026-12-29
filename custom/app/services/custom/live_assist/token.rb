# frozen_string_literal: true

# Tells the live assistant who is asking (purpose "panel") or which call a
# stream of audio belongs to (purpose "call").
#
# The key comes from the secret already shared with the voice server, so there
# is no second secret to keep, and from the address of this installation: a test
# one may share the secret, and what it signs must be worth nothing in
# production. The purpose is signed too: a token made for one use is worth
# nothing in the other.
class Custom::LiveAssist::Token
  KEY_LABEL = 'live-assist:v1'

  def self.sign(purpose, payload)
    body = encode(payload.to_json)
    "#{body}.#{encode(OpenSSL::HMAC.digest('SHA256', key, "#{purpose}.#{body}"))}"
  end

  # Without FRONTEND_URL the assistant refuses the token, but nothing fails here.
  def self.key
    issuer = ENV['FRONTEND_URL'].to_s.chomp('/')
    OpenSSL::HMAC.digest('SHA256', ENV.fetch('VOICE_AI_SHARED_SECRET'), "#{KEY_LABEL}:#{issuer}")
  end
  private_class_method :key

  def self.encode(bytes)
    Base64.urlsafe_encode64(bytes, padding: false)
  end
  private_class_method :encode
end
