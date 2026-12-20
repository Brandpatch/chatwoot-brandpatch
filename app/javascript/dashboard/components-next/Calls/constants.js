import {
  VOICE_CALL_STATUS,
  VOICE_CALL_DIRECTION,
} from 'dashboard/components-next/message/constants';

// The values Custom::Call#display_kind can return, which the API sends as
// `kind` on every row. That method is where a call's kind is decided; these
// are only the labels and styling for it.
export const CALL_KIND = {
  ONGOING: 'ongoing',
  INCOMING: 'incoming',
  OUTGOING: 'outgoing',
  MISSED: 'missed',
  NO_REPLY: 'no_reply',
  FAILED: 'failed',
  WITH_AI: 'with_ai',
  AI_RESOLVED: 'ai_resolved',
  AI_UNCONFIRMED: 'ai_unconfirmed',
  AI_ABANDONED: 'ai_abandoned',
};

// Filter chips map to the status/direction params supported by CallFinder.
export const CALL_ACTIVITY_PARAMS = {
  // Missed asks whether anybody attended, not what the provider called it, so
  // it filters on attendance rather than status — the same reason
  // Custom::Call#display_kind cannot read the status alone.
  missed: {
    attended: false,
    direction: VOICE_CALL_DIRECTION.INBOUND,
  },
  no_reply: {
    status: VOICE_CALL_STATUS.NO_ANSWER,
    direction: VOICE_CALL_DIRECTION.OUTBOUND,
  },
  incoming: { direction: VOICE_CALL_DIRECTION.INBOUND },
  outgoing: { direction: VOICE_CALL_DIRECTION.OUTBOUND },
  in_progress: { status: VOICE_CALL_STATUS.IN_PROGRESS },
  // Read off CallFinder's ai_status param directly, same as missed reads off
  // attended — neither chip recomputes Custom::Call.kind_for on its own.
  with_ai: { ai_status: CALL_KIND.WITH_AI },
  ai_resolved: { ai_status: CALL_KIND.AI_RESOLVED },
  ai_unconfirmed: { ai_status: CALL_KIND.AI_UNCONFIRMED },
  ai_handed_off: { ai_status: 'ai_handed_off' },
  ai_follow_up: { ai_status: 'ai_follow_up' },
  ai_abandoned: { ai_status: CALL_KIND.AI_ABANDONED },
};

// meta['ai']['status'] of a call the AI gave back to the agents, mapped to the
// row's explanation. Such a call keeps an ordinary kind (incoming or missed),
// since whether a person picked it up is still the kind's to say.
export const AI_HANDOFF_LABEL = {
  transferred: { tooltip: 'AI_HANDED_OFF', noAgent: 'NO_AGENT_AFTER_AI' },
  failed: { tooltip: 'AI_FAILED', noAgent: 'NO_AGENT_AFTER_AI_FAILED' },
};
