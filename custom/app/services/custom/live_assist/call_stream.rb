# frozen_string_literal: true

# The address and the token with which the live assistant hears one agent's leg
# of a call.
class Custom::LiveAssist::CallStream
  TOKEN_TTL = 5.minutes
  # Twilio takes less than 500 characters per parameter, name included. The
  # rest of the token has a known size; the name is the only part that does not.
  NAME_BYTES = 80

  # identity is the one TokenService signed into the agent's browser token.
  pattr_initialize [:call!, :identity!, :leg_sid!]

  # nil when nobody may hear this call.
  def attributes
    return unless allowed?

    url = Custom::LiveAssist::Address.stream_url
    { url: url, token: token } if url
  end

  private

  # On a Training inbox the "customer" is an AI, so there is no customer to ask
  # and the flag of the panel is enough.
  def allowed?
    account.feature_enabled?('live_assist_brandpatch') &&
      (call.inbox.channel.training? || account.feature_enabled?('live_assist_calls_brandpatch'))
  end

  def token
    Custom::LiveAssist::Token.sign(
      'call',
      account: account.id,
      user: agent.id,
      name: agent.available_name.truncate_bytes(NAME_BYTES, omission: ''),
      conversation: call.conversation.display_id,
      inbox: call.inbox_id,
      call: call.provider_call_id,
      leg: leg_sid,
      direction: call.direction,
      language: call.language.presence || call.conversation.language,
      exp: TOKEN_TTL.from_now.to_i
    )
  end

  def agent
    @agent ||= account.users.find(identity.match(Custom::Voice::Conference::Manager::AGENT_LABEL_PATTERN)[1])
  end

  def account
    call.account
  end
end
