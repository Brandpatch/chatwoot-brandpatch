json.id call.id
json.call_id call.provider_call_id
json.provider call.provider
json.status call.display_status
json.direction call.direction_label
# What the row is called on screen. status and direction are still sent because
# the filters and the widget read them, but neither says on its own whether a
# call was missed — see Custom::Call#display_kind.
json.kind call.display_kind
json.language call.language
json.duration_seconds call.duration_seconds
json.end_reason call.end_reason
json.failure_reason call.failure_reason
json.started_at call.started_at&.to_i
json.created_at call.created_at.to_i
json.message_id call.message_id
json.recording_url call.recording_url
json.ai_recording_url call.ai_recording_url
json.ai_status call.ai_status
json.ai_resultado call.ai_resultado
json.transcript call.transcript

json.conversation do
  json.id call.conversation_id
  json.display_id call.conversation.display_id
end

json.inbox do
  json.id call.inbox_id
  json.name call.inbox.name
  json.channel_type call.inbox.channel_type
  json.medium call.inbox.channel.try(:medium)
  # The call-analysis pipeline keys its "sistema" off the inbox's own number,
  # and the name will not do: the inbox Chatwoot calls "PARIPE/CHISPITA
  # Notificaciones" is BATCHES4YOU over there. try() because an inbox reached
  # through a messaging service SID has no number of its own.
  json.phone_number call.inbox.channel.try(:phone_number)
end

if call.accepted_by_agent
  json.agent do
    json.id call.accepted_by_agent.id
    json.name call.accepted_by_agent.available_name
    json.avatar call.accepted_by_agent.avatar_url
  end
else
  json.agent nil
end

contact = call.contact
json.contact do
  json.id contact.id
  json.name contact.name
  json.phone_number contact.phone_number
  json.avatar contact.avatar_url
end
