<script setup>
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useStore } from 'vuex';
import { useMapGetter } from 'dashboard/composables/store';
import { useMessageContext } from '../provider.js';
import {
  VOICE_CALL_STATUS,
  VOICE_CALL_DIRECTION,
  VOICE_CALL_OUTBOUND_INIT_STATUS,
  VOICE_CALL_END_REASON,
  VOICE_CALL_FAILURE_REASON,
  MESSAGE_TYPES,
  ATTACHMENT_TYPES,
  isMissedInboundVoiceCall,
} from '../constants';
import { useCallActions } from 'dashboard/composables/useCallSession';
import { useWhatsappCallSession } from 'dashboard/composables/useWhatsappCallSession';
import { useCallsStore } from 'dashboard/stores/calls';
import { CALL_KIND } from 'dashboard/components-next/Calls/constants';
import {
  isOutboundVoiceCallEnabled,
  VOICE_CALL_PROVIDERS,
} from 'dashboard/helper/inbox';
import { formatDuration } from 'shared/helpers/timeHelper';
import { useAlert } from 'dashboard/composables';

import Icon from 'dashboard/components-next/icon/Icon.vue';
import BaseBubble from 'next/message/bubbles/Base.vue';
import AudioChip from 'next/message/chips/Audio.vue';
import NextButton from 'dashboard/components-next/button/Button.vue';

// A finished call is the one case where the status says nothing a reader
// needs: 'completed' covers both directions and is where almost every call in
// a mature inbox ends up, so it is answered by direction instead — same as the
// ringing case at the bottom of labelKey and iconName.
//
// The failure states keep one icon for both directions on purpose: the crossed
// phone means "never connected", which is true either way, and their labels
// already say which direction it was.
const ICON_MAP = {
  [VOICE_CALL_STATUS.IN_PROGRESS]: 'i-ph-phone-call-bold',
  [VOICE_CALL_STATUS.NO_ANSWER]: 'i-ph-phone-x-bold',
  [VOICE_CALL_STATUS.FAILED]: 'i-ph-phone-x-bold',
  [VOICE_CALL_STATUS.REJECTED]: 'i-ph-phone-x-bold',
};

const { t } = useI18n();
const store = useStore();
const {
  call,
  attachments,
  contentAttributes,
  conversationId,
  currentUserId,
  inboxId,
  sender,
  messageType,
} = useMessageContext();
const { joinCall, endCall, activeCall, hasActiveCall, isJoining } =
  useCallActions();
const whatsappCallSession = useWhatsappCallSession();
const callsStore = useCallsStore();
const contactsUiFlags = useMapGetter('contacts/getUIFlags');
const isInitiatingCall = computed(
  () => contactsUiFlags.value?.isInitiatingCall || false
);

const status = computed(() => call.value?.status);
// Server-side call records use `outgoing`/`incoming`, while the Pinia store
// and a few API hops normalise to `outbound`/`inbound`. Accept either so the
// bubble label matches the message orientation no matter the source.
const isOutbound = computed(() => {
  const dir = call.value?.direction;
  if (
    dir === VOICE_CALL_DIRECTION.OUTGOING ||
    dir === VOICE_CALL_DIRECTION.OUTBOUND
  )
    return true;
  if (
    dir === VOICE_CALL_DIRECTION.INCOMING ||
    dir === VOICE_CALL_DIRECTION.INBOUND
  )
    return false;
  // Fall back to the message orientation: agent-authored messages sit on the
  // right (outbound) and contact-authored ones on the left.
  return messageType.value === MESSAGE_TYPES.OUTGOING;
});
const isWhatsapp = computed(
  () => call.value?.provider === VOICE_CALL_PROVIDERS.WHATSAPP
);
const acceptedByAgentId = computed(() => call.value?.acceptedByAgentId);
// Custom::Call#display_kind is the single definition of what a call is called
// — the AI states it introduces (with_ai, ai_resolved) live only there, so the
// bubble reads them off `kind` instead of growing its own copy of that logic.
const isAiActive = computed(() => call.value?.kind === CALL_KIND.WITH_AI);
const isAiResolved = computed(() => call.value?.kind === CALL_KIND.AI_RESOLVED);
// The caller hung up on the AI before it resolved or transferred anything
// (COM-1816) — its own kind, apart from ai_resolved, so a dropped call never
// reads or counts as one the AI actually solved.
const didCallerHangUpOnAi = computed(
  () => call.value?.kind === CALL_KIND.AI_ABANDONED
);
// Inbound asks whether anybody actually took the call, not what the provider
// called it: a caller who hangs up while it rings lands on 'completed' with no
// agent, and going by the status read that as answered while the call list and
// the reports counted it missed. Outbound keeps the status, since it always
// carries the agent who dialled and attendance says nothing there. A call the
// AI resolved on its own, or one the caller abandoned on it, is neither: it is
// not an agent's miss, so both are excluded here and read off isAiResolved/
// didCallerHangUpOnAi instead (see labelKey/subtext, which check those first).
const isMissedInbound = computed(
  () =>
    !isAiResolved.value &&
    !didCallerHangUpOnAi.value &&
    isMissedInboundVoiceCall({
      status: status.value,
      hasAgent: acceptedByAgentId.value != null,
      isInbound: !isOutbound.value,
    })
);
const isFailed = computed(
  () =>
    isMissedInbound.value ||
    [
      VOICE_CALL_STATUS.NO_ANSWER,
      VOICE_CALL_STATUS.FAILED,
      VOICE_CALL_STATUS.REJECTED,
    ].includes(status.value)
);
const endReason = computed(() => call.value?.endReason);

// Why an outbound call never connected, when the provider said so. Without it
// every failure read "the contact didn't pick up", which is false for a number
// that does not exist — nobody failed to answer, there was nobody to answer —
// and left the agent dialling a bad number all afternoon.
const FAILURE_SUBTEXT_KEY = {
  [VOICE_CALL_FAILURE_REASON.INVALID_NUMBER]: 'FAILURE_INVALID_NUMBER',
  [VOICE_CALL_FAILURE_REASON.UNREACHABLE_NUMBER]: 'FAILURE_UNREACHABLE_NUMBER',
  [VOICE_CALL_FAILURE_REASON.LINE_BUSY]: 'FAILURE_LINE_BUSY',
  [VOICE_CALL_FAILURE_REASON.CALL_BLOCKED]: 'FAILURE_CALL_BLOCKED',
  [VOICE_CALL_FAILURE_REASON.DESTINATION_NOT_ALLOWED]:
    'FAILURE_DESTINATION_NOT_ALLOWED',
  [VOICE_CALL_FAILURE_REASON.CARRIER_REJECTED]: 'FAILURE_CARRIER_REJECTED',
  [VOICE_CALL_FAILURE_REASON.UNREACHABLE]: 'FAILURE_UNREACHABLE',
};

const failureSubtextKey = computed(
  () => FAILURE_SUBTEXT_KEY[call.value?.failureReason]
);
const wasDeclinedByAgent = computed(
  () =>
    isMissedInbound.value &&
    endReason.value === VOICE_CALL_END_REASON.AGENT_REJECTED
);
// Who ended a call somebody actually took. Only two of the four endings are a
// person: a timeout or a carrier failure has nobody to name. Calls that ended
// before this shipped carry no reason at all, so an absent value means "not
// recorded" and the line is simply left out rather than guessed at.
const endedByKey = computed(() => {
  if (endReason.value === VOICE_CALL_END_REASON.AGENT_HANGUP) {
    return 'CONVERSATION.VOICE_CALL.ENDED_BY_AGENT';
  }
  if (endReason.value === VOICE_CALL_END_REASON.CALLER_HANGUP) {
    return 'CONVERSATION.VOICE_CALL.ENDED_BY_CONTACT';
  }
  return null;
});

const conversationAssignee = computed(() => {
  const conversation = store.getters.getConversationById?.(
    conversationId?.value
  );
  return conversation?.meta?.assignee || null;
});
const displayAgentName = computed(() => {
  if (call.value?.acceptedByAgentName) return call.value.acceptedByAgentName;
  if (acceptedByAgentId.value) {
    const agent = store.getters['agents/getAgentById'](acceptedByAgentId.value);
    if (agent?.available_name) return agent.available_name;
    if (agent?.name) return agent.name;
  }
  return conversationAssignee.value?.name || null;
});

const audioAttachment = computed(() =>
  (attachments?.value || []).find(a => a.fileType === ATTACHMENT_TYPES.AUDIO)
);

const durationSeconds = computed(() => {
  const fromCall = call.value?.durationSeconds || call.value?.duration_seconds;
  if (fromCall != null) return fromCall;
  const data = contentAttributes?.value?.data;
  return data?.durationSeconds || data?.duration_seconds;
});

const formattedDuration = computed(() => formatDuration(durationSeconds.value));

// Agent who handled the call (initiator on outbound, answerer on inbound), taken
// strictly from the persisted accept fields — never the conversation's current
// assignee, which would mis-attribute a historical call after a reassignment.
const handlerName = computed(() => {
  if (call.value?.acceptedByAgentName) return call.value.acceptedByAgentName;
  if (!acceptedByAgentId.value) return null;
  const agent = store.getters['agents/getAgentById'](acceptedByAgentId.value);
  return agent?.available_name || agent?.name || null;
});

const handledBy = computed(() =>
  handlerName.value
    ? t('CONVERSATION.VOICE_CALL.HANDLED_BY', { agentName: handlerName.value })
    : null
);

const labelKey = computed(() => {
  // The AI states take precedence over everything else: a call with_ai is
  // never terminal yet reads nothing like a ringing or in-progress call, and
  // ai_resolved is a terminal, unattended call that is not a miss.
  if (isAiActive.value) return 'CONVERSATION.VOICE_CALL.WITH_AI';
  if (didCallerHangUpOnAi.value) {
    return 'CONVERSATION.VOICE_CALL.AI_CALLER_HUNG_UP';
  }
  if (isAiResolved.value) return 'CONVERSATION.VOICE_CALL.AI_RESOLVED';
  // Attendance first on purpose: an inbound call nobody took can still be
  // sitting at 'completed', which would otherwise read as "Call ended".
  if (isFailed.value) {
    return isOutbound.value
      ? 'CONVERSATION.VOICE_CALL.NO_ANSWER_OUTBOUND_LABEL'
      : 'CONVERSATION.VOICE_CALL.MISSED_CALL';
  }
  if (status.value === VOICE_CALL_STATUS.IN_PROGRESS) {
    return 'CONVERSATION.VOICE_CALL.CALL_IN_PROGRESS';
  }
  if (status.value === VOICE_CALL_STATUS.COMPLETED) {
    return isOutbound.value
      ? 'CONVERSATION.VOICE_CALL.CALL_ENDED_OUTBOUND'
      : 'CONVERSATION.VOICE_CALL.CALL_ENDED_INBOUND';
  }
  // RINGING or an as-yet-unknown/initial status: orient purely by direction so an
  // outbound call never falls through to the "Incoming call" label.
  return isOutbound.value
    ? 'CONVERSATION.VOICE_CALL.OUTGOING_CALL'
    : 'CONVERSATION.VOICE_CALL.INCOMING_CALL';
});

const subtext = computed(() => {
  // Same precedence as labelKey.
  if (isAiActive.value) return t('CONVERSATION.VOICE_CALL.WITH_AI_SUBTEXT');
  if (didCallerHangUpOnAi.value) {
    return t('CONVERSATION.VOICE_CALL.AI_CALLER_HUNG_UP_SUBTEXT');
  }
  if (isAiResolved.value) {
    return t('CONVERSATION.VOICE_CALL.AI_RESOLVED_SUBTEXT');
  }
  // Same precedence as labelKey: a missed call parked at 'completed' would
  // otherwise fall into the branch below and print a duration nobody spoke for.
  if (isFailed.value) {
    // Missed/failed calls have no handler, so keep the reason rather than "Handled by".
    if (isOutbound.value) {
      // An outbound call that failed without a reason falls back to the same
      // line as an unmapped one: both mean the call never connected and we
      // cannot say more. Saying the contact didn't pick up would be false —
      // a number that does not exist never rang for anybody to ignore.
      return t(
        `CONVERSATION.VOICE_CALL.${failureSubtextKey.value ?? 'FAILURE_UNREACHABLE'}`
      );
    }
    if (wasDeclinedByAgent.value && displayAgentName.value) {
      return t('CONVERSATION.VOICE_CALL.MISSED_CALL_DECLINED_BY', {
        agentName: displayAgentName.value,
      });
    }
    return t('CONVERSATION.VOICE_CALL.MISSED_CALL_INBOUND_SUBTEXT');
  }
  // Completed: "Handled by {agent} · 0:42 · Contact hung up" (drops any part
  // that is absent).
  if (status.value === VOICE_CALL_STATUS.COMPLETED) {
    return [
      handledBy.value,
      formattedDuration.value,
      endedByKey.value && t(endedByKey.value),
    ]
      .filter(Boolean)
      .join(' · ');
  }
  if (status.value === VOICE_CALL_STATUS.IN_PROGRESS) {
    return handledBy.value;
  }
  // RINGING or an as-yet-unknown/initial status.
  if (isOutbound.value) {
    return handledBy.value || t('CONVERSATION.VOICE_CALL.CALLING');
  }
  return t('CONVERSATION.VOICE_CALL.NOT_ANSWERED_YET');
});

const iconName = computed(() => {
  if (isAiActive.value || isAiResolved.value || didCallerHangUpOnAi.value) {
    return 'i-lucide-bot';
  }
  if (isMissedInbound.value) return ICON_MAP[VOICE_CALL_STATUS.NO_ANSWER];
  if (ICON_MAP[status.value]) return ICON_MAP[status.value];
  return isOutbound.value
    ? 'i-ph-phone-outgoing-bold'
    : 'i-ph-phone-incoming-bold';
});

// Subtle icon container — matches the design's tonal swatch over the bubble bg.
// Status drives the accent: teal for live, ruby for missed, neutral otherwise.
const iconContainerClass = computed(() => {
  if (isAiActive.value) return 'bg-n-teal-3 text-n-teal-11';
  if (didCallerHangUpOnAi.value) return 'bg-n-alpha-2 text-n-ruby-9';
  if (isAiResolved.value) return 'bg-n-slate-3 text-n-slate-11';
  if (status.value === VOICE_CALL_STATUS.IN_PROGRESS) {
    return 'bg-n-teal-3 text-n-teal-11';
  }
  if (status.value === VOICE_CALL_STATUS.RINGING) {
    return 'bg-n-teal-3 text-n-teal-11';
  }
  if (isMissedInbound.value) {
    return 'bg-n-alpha-2 text-n-ruby-9';
  }
  return 'bg-n-alpha-2 text-n-slate-12';
});

const callSid = computed(() => call.value?.providerCallId);

const canJoinCall = computed(() => {
  if (status.value !== VOICE_CALL_STATUS.RINGING) return false;
  if (isOutbound.value) return false;
  if (acceptedByAgentId.value) return false;
  // The AI has the call: the backend already refuses to let an agent claim it
  // (CustomExceptions::CallWithAi, 409), so Join would just error out.
  if (isAiActive.value) return false;
  if (!callSid.value || !inboxId.value || !conversationId.value) return false;
  if (hasActiveCall.value && activeCall.value?.callSid === callSid.value)
    return false;
  const assignee = conversationAssignee.value;
  if (assignee?.id && assignee.id !== currentUserId.value) return false;
  return true;
});

// A call the voice AI took part in keeps what it said in the transcript, so
// the transcript goes with the AI's own part and the conference recording,
// which is the agent's, plays without it.
const hasAi = computed(() => !!call.value?.aiStatus);

const recordingAttachment = computed(() => {
  if (audioAttachment.value) return audioAttachment.value;
  const url = call.value?.recordingUrl;
  if (!url) return null;
  return {
    dataUrl: url,
    fileType: ATTACHMENT_TYPES.AUDIO,
    extension: 'wav',
    transcribedText: hasAi.value ? '' : call.value?.transcript || '',
  };
});

const aiRecordingAttachment = computed(() => {
  const url = call.value?.aiRecordingUrl;
  if (!url) return null;
  return {
    dataUrl: url,
    fileType: ATTACHMENT_TYPES.AUDIO,
    extension: 'wav',
    transcribedText: call.value?.transcript || '',
  };
});

// Without a recording of the AI's part, its transcript is still worth showing.
const aiTranscriptOnly = computed(() =>
  hasAi.value && !aiRecordingAttachment.value
    ? call.value?.transcript || ''
    : ''
);
const isAiTranscriptExpanded = ref(false);
const AI_TRANSCRIPT_PREVIEW_LENGTH = 200;
const isAiTranscriptLong = computed(
  () => aiTranscriptOnly.value.length > AI_TRANSCRIPT_PREVIEW_LENGTH
);
const displayedAiTranscript = computed(() => {
  const text = aiTranscriptOnly.value;
  if (!isAiTranscriptLong.value || isAiTranscriptExpanded.value) return text;
  return `${text.slice(0, AI_TRANSCRIPT_PREVIEW_LENGTH).trimEnd()}…`;
});

const handleJoinCall = async () => {
  if (!canJoinCall.value || isJoining.value) return;

  if (hasActiveCall.value && activeCall.value?.callSid !== callSid.value) {
    await endCall({
      conversationId: activeCall.value.conversationId,
      inboxId: activeCall.value.inboxId,
      callSid: activeCall.value.callSid,
    });
  }

  // The floating widget renders from the store, and the call is dropped from
  // there once the ring moves past this agent — on escalation, or when the
  // queue runs out of agents and the call waits unassigned. Answering from the
  // conversation would then connect the agent with no controls to mute or hang
  // up, so put the call back first. WhatsApp is excluded: its accept path needs
  // the SDP offer that only a live store entry carries.
  if (
    !isWhatsapp.value &&
    !callsStore.calls.some(c => c.callSid === callSid.value)
  ) {
    callsStore.addCall({
      callSid: callSid.value,
      callId: call.value?.id,
      provider: call.value?.provider,
      conversationId: conversationId.value,
      inboxId: inboxId.value,
      callDirection: VOICE_CALL_DIRECTION.INBOUND,
    });
  }

  await joinCall({
    conversationId: conversationId.value,
    inboxId: inboxId.value,
    callSid: callSid.value,
  });
};

const inbox = computed(() => store.getters['inboxes/getInbox'](inboxId.value));

// Also offered on a call the AI resolved on its own: Cristhian's call is that
// an agent may still want to follow up even though nobody was left waiting.
// Same for one the caller abandoned on the AI (COM-1816) — that one left
// nothing resolved at all, so it is offered the same as any other missed
// call. isOutboundVoiceCallEnabled is what already keeps this off a WhatsApp
// inbox — a call there cannot be dialled back at all.
const canCallBack = computed(
  () =>
    (isMissedInbound.value || isAiResolved.value || didCallerHangUpOnAi.value) &&
    !!inboxId.value &&
    !!conversationId.value &&
    isOutboundVoiceCallEnabled(inbox.value) &&
    !hasActiveCall.value &&
    !callsStore.hasIncomingCall
);

const handleCallBack = async () => {
  if (!canCallBack.value || isInitiatingCall.value) return;
  try {
    if (isWhatsapp.value) {
      const response = await whatsappCallSession.initiateOutboundCall({
        conversationId: conversationId.value,
      });
      if (response?.status === VOICE_CALL_OUTBOUND_INIT_STATUS.LOCKED) return;
      // Permission template path returns no call id — show banner, no widget yet.
      if (!response?.id) {
        useAlert(
          response?.status ===
            VOICE_CALL_OUTBOUND_INIT_STATUS.PERMISSION_PENDING
            ? t('CONVERSATION.HEADER.WHATSAPP_CALL_PERMISSION_PENDING')
            : t('CONVERSATION.HEADER.WHATSAPP_CALL_PERMISSION_REQUESTED')
        );
        return;
      }
      callsStore.addCall({
        callSid: response.call_id,
        callId: response.id,
        conversationId: conversationId.value,
        inboxId: inboxId.value,
        callDirection: VOICE_CALL_DIRECTION.OUTBOUND,
        provider: VOICE_CALL_PROVIDERS.WHATSAPP,
      });
      return;
    }
    const response = await store.dispatch('contacts/initiateCall', {
      contactId: sender.value?.id,
      inboxId: inboxId.value,
      conversationId: conversationId.value,
    });
    callsStore.addCall({
      callSid: response?.call_sid,
      conversationId: response?.conversation_id ?? conversationId.value,
      inboxId: inboxId.value,
      callDirection: VOICE_CALL_DIRECTION.OUTBOUND,
    });
  } catch (error) {
    useAlert(error?.message || t('CONTACT_PANEL.CALL_FAILED'));
  }
};
</script>

<template>
  <BaseBubble class="!p-3 !max-w-md min-w-[240px]" hide-meta>
    <div class="flex flex-col gap-3 w-full">
      <!-- Header row: icon + title + duration/subtext -->
      <div class="flex gap-2.5 items-start">
        <div
          class="flex justify-center items-center rounded-xl size-11 shrink-0"
          :class="iconContainerClass"
        >
          <Icon class="size-4" :icon="iconName" />
        </div>
        <div class="flex flex-col flex-1 min-w-0 self-center">
          <span
            class="font-display text-sm font-medium leading-tight truncate tracking-tight"
          >
            {{ $t(labelKey) }}
          </span>
          <span
            v-if="subtext"
            class="text-sm leading-tight truncate tracking-tight opacity-75"
          >
            {{ subtext }}
          </span>
        </div>
      </div>

      <!-- The part with the voice AI: its recording with the transcript, or the transcript alone -->
      <div
        v-if="aiRecordingAttachment || aiTranscriptOnly"
        class="flex flex-col gap-1"
      >
        <span class="text-xs font-medium text-n-slate-11">
          {{ $t('CONVERSATION.VOICE_CALL.AI_PART') }}
        </span>
        <AudioChip
          v-if="aiRecordingAttachment"
          :attachment="aiRecordingAttachment"
          show-transcribed-text
        />
        <div
          v-else
          class="text-n-slate-12 p-3 text-sm bg-n-alpha-1 rounded-lg w-full break-words whitespace-pre-line"
        >
          {{ displayedAiTranscript }}
          <button
            v-if="isAiTranscriptLong"
            type="button"
            class="block mt-1 p-0 border-0 bg-transparent text-n-slate-11 hover:text-n-slate-12 font-medium"
            @click="isAiTranscriptExpanded = !isAiTranscriptExpanded"
          >
            {{
              isAiTranscriptExpanded
                ? $t('CONVERSATION.VOICE_CALL.TRANSCRIPT_SHOW_LESS')
                : $t('CONVERSATION.VOICE_CALL.TRANSCRIPT_SHOW_MORE')
            }}
          </button>
        </div>
      </div>

      <!-- Audio player (when there's a recording) -->
      <div v-if="recordingAttachment" class="flex flex-col gap-1">
        <span
          v-if="aiRecordingAttachment || aiTranscriptOnly"
          class="text-xs font-medium text-n-slate-11"
        >
          {{ $t('CONVERSATION.VOICE_CALL.AGENT_PART') }}
        </span>
        <AudioChip :attachment="recordingAttachment" show-transcribed-text />
      </div>

      <!-- Call back button (missed inbound) -->
      <NextButton
        v-if="canCallBack"
        type="button"
        :label="$t('CONVERSATION.VOICE_CALL.CALL_BACK')"
        icon="i-ph-phone-bold"
        teal
        class="!rounded-full"
        :disabled="isInitiatingCall"
        @click="handleCallBack"
      />

      <!-- Join call button (ringing inbound) -->
      <NextButton
        v-if="canJoinCall"
        type="button"
        :label="$t('CONVERSATION.VOICE_CALL.JOIN_CALL')"
        icon="i-ph-phone-bold"
        teal
        class="!rounded-full"
        :disabled="isJoining"
        @click="handleJoinCall"
      />
    </div>
  </BaseBubble>
</template>
