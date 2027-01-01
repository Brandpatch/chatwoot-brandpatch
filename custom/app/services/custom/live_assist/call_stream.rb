# frozen_string_literal: true

# The address and the token with which the live assistant hears one agent's leg
# of a call.
class Custom::LiveAssist::CallStream
  TOKEN_TTL = 5.minutes
  # Twilio takes less than 500 characters per parameter, name included. The
  # rest of the token has a known size; the name is the only part that does not.
  NAME_BYTES = 80
  # What a call that a machine dialled carries from the moment it is created: the
  # auto-dialer, its returns included, and the voice AI calling back.
  MACHINE_KEYS = %w[dialer ai_callback_source_id].freeze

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
      automatic: automatic,
      language: language,
      exp: TOKEN_TTL.from_now.to_i
    )
  end

  # Whether a machine dialled this call: true, false, or nil when the call does
  # not say. The direction does not tell: AiHandoff turns a call that the voice AI
  # dialled into an incoming one when it reaches an agent. So false needs a proof
  # too: what InboundCallBuilder, and nobody else, writes on a call that arrives,
  # or the mark of a person who pressed the button.
  def automatic
    marks = call.meta.to_h.keys
    return true if marks.intersect?(MACHINE_KEYS) || call.provider_call_id.start_with?('dialer-')

    false if marks.include?(call.incoming? ? 'conversation_created' : 'dialled_by_hand')
  end

  def language
    call.language.presence || call.conversation.language
  end

  def agent
    @agent ||= account.users.find(identity.match(Custom::Voice::Conference::Manager::AGENT_LABEL_PATTERN)[1])
  end

  def account
    call.account
  end
end
