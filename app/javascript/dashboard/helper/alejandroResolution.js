import {
  CONVERSATION_STATUS,
  MESSAGE_STATUS,
  MESSAGE_TYPE,
} from 'shared/constants/messages';

// Brandpatch's Compinche deployment. Inbox 26 carries calls and WhatsApp.
// An assignment, a name or a customer quoting a private note is not a handoff.
const ACCOUNT_ID = 2;
const BOT_ID = 2;
const CHAT_INBOXES = [10, 25, 26];
const CALL_INBOXES = [17, 26];
const DAY_SECONDS = 24 * 60 * 60;

function isPosted(message) {
  return (
    Number.isSafeInteger(message.id) &&
    [
      MESSAGE_STATUS.SENT,
      MESSAGE_STATUS.DELIVERED,
      MESSAGE_STATUS.READ,
    ].includes(message.status) &&
    !message.content_attributes?.deleted
  );
}

function isPublicReply(message) {
  const attrs = message.content_attributes;
  return (
    message.message_type === MESSAGE_TYPE.OUTGOING &&
    message.private === false &&
    message.sender?.type === 'user' &&
    message.content_type !== 'voice_call' &&
    !attrs?.automation_rule_id &&
    !attrs?.campaign_id &&
    !attrs?.template_params &&
    isPosted(message)
  );
}

function isHandoffNote(message) {
  return (
    message.private === true &&
    message.message_type === MESSAGE_TYPE.OUTGOING &&
    message.sender?.type === 'agent_bot' &&
    message.sender.id === BOT_ID &&
    !message.content_attributes?.edited_at &&
    typeof message.content === 'string' &&
    message.content.startsWith('[BOT]\n') &&
    isPosted(message)
  );
}

function isJoinedTransfer(message, userId) {
  const call = message.call;
  return (
    message.message_type === MESSAGE_TYPE.INCOMING &&
    message.private === false &&
    call?.direction === 'incoming' &&
    call.ai_resultado === 'traspasada' &&
    call.accepted_by_agent_id === userId &&
    call.ai_handoff_joined === true
  );
}

// Only a hint for the human. The offline review separately checks the
// reporting event, customer confirmation, closure and repeat contacts.
export function needsResolutionMacro(chat, accountId, userId) {
  if (
    accountId !== ACCOUNT_ID ||
    chat?.account_id !== ACCOUNT_ID ||
    chat.status !== CONVERSATION_STATUS.OPEN ||
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    !Number.isSafeInteger(chat.id) ||
    !Array.isArray(chat.messages)
  ) {
    return false;
  }
  const messages = chat.messages.filter(
    m =>
      m.conversation_id === chat.id &&
      m.inbox_id === chat.inbox_id &&
      (m.account_id == null || m.account_id === accountId)
  );

  // Avoid conflicting notes, including when a supervisor already recorded one.
  if (
    messages.some(
      m =>
        m.private &&
        m.sender?.type === 'user' &&
        typeof m.content === 'string' &&
        m.content.startsWith('[Alejandro:v1:') &&
        m.status !== MESSAGE_STATUS.FAILED
    )
  ) {
    return false;
  }

  const notes = messages.filter(isHandoffNote);
  const calls = messages.filter(m => m.content_type === 'voice_call');
  const handoff = calls[0] || notes[0];
  if (
    !Number.isSafeInteger(handoff?.created_at) ||
    handoff.created_at <= Date.now() / 1000 - DAY_SECONDS
  ) {
    return false;
  }

  if (calls.length || chat.calls_count) {
    return (
      CALL_INBOXES.includes(chat.inbox_id) &&
      (chat.calls_count === 1 ||
        (chat.calls_count == null &&
          handoff.call?.ai_handoff_first_call === true)) &&
      calls.length === 1 &&
      notes.length === 0 &&
      isJoinedTransfer(handoff, userId)
    );
  }

  if (!CHAT_INBOXES.includes(chat.inbox_id) || notes.length !== 1) return false;
  const responders = messages.filter(
    m => m.id > handoff.id && isPublicReply(m)
  );
  return responders.length > 0 && responders.every(m => m.sender.id === userId);
}
