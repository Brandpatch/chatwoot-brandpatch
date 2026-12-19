<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { relativeDayTimestamp } from 'shared/helpers/timeHelper';
import { getInboxVoiceIcon } from 'dashboard/helper/inbox';
import Avatar from 'dashboard/components-next/avatar/Avatar.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';
import AudioPlayer from 'dashboard/components-next/audio/AudioPlayer.vue';
import {
  VOICE_CALL_DIRECTION,
  VOICE_CALL_STATUS,
  VOICE_CALL_FAILURE_REASON,
} from 'dashboard/components-next/message/constants';
import CallStatusBadge from './CallStatusBadge.vue';
import { CALL_KIND, AI_HANDOFF_LABEL } from './constants';

const props = defineProps({
  call: {
    type: Object,
    required: true,
  },
});

const { t } = useI18n();
const route = useRoute();

// Served by the API, not worked out here: the CSV export needs the same answer
// and a second implementation of "was this missed" is how the list and the file
// end up disagreeing. See Custom::Call#display_kind.
const kind = computed(() => props.call.kind);

// A call the AI resolved on its own has no agent recording, only its own —
// falling back to it is what lets the row still play something instead of
// going silent just because no agent ever picked up.
const playableRecordingUrl = computed(
  () => props.call.recordingUrl || props.call.aiRecordingUrl
);

// Set only on a call the AI gave back to the agents. Its badge still says
// whether a person picked it up; this is what tells it went through the AI.
const aiHandoff = computed(() => AI_HANDOFF_LABEL[props.call.aiStatus]);

// Only set once the caller has picked a language in the voice IVR's menu
// (T4); most calls have none, and the badge just doesn't render for those.
const languageLabel = computed(() => {
  if (!props.call.language) return '';
  return props.call.language === 'en'
    ? t('CALLS_PAGE.LANGUAGE.EN')
    : t('CALLS_PAGE.LANGUAGE.ES');
});

const contactName = computed(() =>
  (props.call.contact.name || props.call.contact.phoneNumber || '').replace(
    /^\+/,
    ''
  )
);

const agentActionLabel = computed(() => {
  if (!props.call.agent) return '';
  if (kind.value === CALL_KIND.OUTGOING) return t('CALLS_PAGE.ROW.DIALED_BY');
  if (kind.value === CALL_KIND.INCOMING) return t('CALLS_PAGE.ROW.PICKED_BY');
  // Ongoing collapses direction, so resolve dialed-vs-picked from the raw value.
  if (kind.value === CALL_KIND.ONGOING) {
    return props.call.direction === VOICE_CALL_DIRECTION.OUTBOUND
      ? t('CALLS_PAGE.ROW.DIALED_BY')
      : t('CALLS_PAGE.ROW.PICKED_BY');
  }
  return '';
});

// Why an outbound call never connected, when the provider said so. Shares the
// bubble's strings so the same call reads the same in both places.
const FAILURE_LABEL_KEY = {
  [VOICE_CALL_FAILURE_REASON.INVALID_NUMBER]: 'FAILURE_INVALID_NUMBER',
  [VOICE_CALL_FAILURE_REASON.UNREACHABLE_NUMBER]: 'FAILURE_UNREACHABLE_NUMBER',
  [VOICE_CALL_FAILURE_REASON.LINE_BUSY]: 'FAILURE_LINE_BUSY',
  [VOICE_CALL_FAILURE_REASON.CALL_BLOCKED]: 'FAILURE_CALL_BLOCKED',
  [VOICE_CALL_FAILURE_REASON.DESTINATION_NOT_ALLOWED]:
    'FAILURE_DESTINATION_NOT_ALLOWED',
  [VOICE_CALL_FAILURE_REASON.CARRIER_REJECTED]: 'FAILURE_CARRIER_REJECTED',
  [VOICE_CALL_FAILURE_REASON.UNREACHABLE]: 'FAILURE_UNREACHABLE',
};

const resultLabel = computed(() => {
  // Ahead of the per-kind lines below: the provider's reason is the specific
  // answer, and those are the generic ones. It lands on both FAILED and
  // NO_REPLY because Twilio does not always call the same ending by the same
  // name — one unreachable number came back as 'busy'.
  const failureKey = FAILURE_LABEL_KEY[props.call.failureReason];
  if (failureKey) return t(`CONVERSATION.VOICE_CALL.${failureKey}`);

  if (kind.value === CALL_KIND.AI_ABANDONED) {
    return t('CONVERSATION.VOICE_CALL.AI_CALLER_HUNG_UP');
  }
  if (kind.value === CALL_KIND.AI_UNCONFIRMED) {
    return t('CONVERSATION.VOICE_CALL.AI_UNCONFIRMED');
  }
  if (kind.value === CALL_KIND.AI_RESOLVED) {
    return t('CONVERSATION.VOICE_CALL.AI_RESOLVED');
  }
  if (kind.value === CALL_KIND.MISSED) {
    // A declined call was missed too, but somebody made that call — saying no
    // agent answered would hide who did.
    if (props.call.endReason === 'agent_rejected' && props.call.agent) {
      return t('CALLS_PAGE.ROW.DECLINED_BY', {
        agentName: props.call.agent.name,
      });
    }
    return aiHandoff.value
      ? t(`CALLS_PAGE.ROW.${aiHandoff.value.noAgent}`)
      : t('CALLS_PAGE.ROW.NO_AGENT');
  }
  if (kind.value === CALL_KIND.NO_REPLY) {
    return t('CALLS_PAGE.ROW.NO_CONTACT_ANSWER');
  }
  if (kind.value === CALL_KIND.FAILED) return t('CALLS_PAGE.ROW.FAILED');
  if (kind.value === CALL_KIND.ONGOING) {
    return props.call.status === VOICE_CALL_STATUS.RINGING
      ? t('CALLS_PAGE.ROW.RINGING')
      : t('CALLS_PAGE.ROW.IN_PROGRESS');
  }
  return t('CALLS_PAGE.ROW.ANSWERED');
});

const providerIcon = computed(() =>
  getInboxVoiceIcon(props.call.inbox.channelType, props.call.inbox.medium)
);

const createdAtLabel = computed(() =>
  relativeDayTimestamp(props.call.createdAt, t('CALLS_PAGE.ROW.YESTERDAY'))
);

const conversationRoute = computed(() => ({
  name: 'inbox_conversation',
  params: {
    accountId: route.params.accountId,
    conversation_id: props.call.conversation.displayId,
  },
  query: { messageId: props.call.messageId },
}));
</script>

<template>
  <div class="flex flex-col gap-2 py-3.5 border-b border-n-weak lg:hidden">
    <div class="flex items-center gap-2 min-w-0">
      <Avatar
        :src="call.contact.avatar"
        :name="contactName"
        :size="24"
        rounded-full
      />
      <span
        v-tooltip.top="{ content: contactName, delay: { show: 500, hide: 0 } }"
        class="text-heading-3 font-medium truncate text-n-slate-12 min-w-0"
      >
        {{ contactName }}
      </span>
      <CallStatusBadge :kind="kind" class="ms-auto shrink-0" />
      <span
        v-if="aiHandoff"
        v-tooltip.top="t(`CALLS_PAGE.ROW.${aiHandoff.tooltip}`)"
        class="inline-flex shrink-0"
      >
        <Icon icon="i-lucide-bot" class="size-4 text-n-slate-11" />
      </span>
      <span
        v-if="languageLabel"
        class="text-label-small text-n-slate-11 shrink-0"
      >
        {{ languageLabel }}
      </span>
      <RouterLink
        :to="conversationRoute"
        class="inline-flex items-center h-6 gap-1 px-2 text-label-small outline outline-1 -outline-offset-1 rounded-md outline-n-weak text-n-slate-11 hover:bg-n-alpha-1 shrink-0"
      >
        <Icon icon="i-lucide-message-circle" class="size-3.5 text-n-slate-11" />
        {{ call.conversation.displayId }}
        <Icon icon="i-lucide-arrow-up-right" class="size-3.5 text-n-slate-11" />
      </RouterLink>
    </div>
    <div class="flex items-center gap-1.5 min-w-0">
      <template v-if="agentActionLabel">
        <span class="text-label-small text-n-slate-10 shrink-0">
          {{ agentActionLabel }}
        </span>
        <Avatar
          :src="call.agent.avatar"
          :name="call.agent.name"
          :size="20"
          rounded-full
        />
        <span class="text-body-main truncate text-n-slate-12 min-w-0">
          {{ call.agent.name }}
        </span>
      </template>
      <span v-else class="text-body-main truncate text-n-slate-10 min-w-0">
        {{ resultLabel }}
      </span>
      <span class="w-px h-3 bg-n-strong shrink-0" />
      <Icon :icon="providerIcon" class="size-4 text-n-slate-11 shrink-0" />
      <span class="text-body-main truncate text-n-slate-11 min-w-0">
        {{ call.inbox.name }}
      </span>
      <span
        v-if="!playableRecordingUrl"
        class="ms-auto shrink-0 text-label-small text-n-slate-11 tabular-nums"
      >
        {{ createdAtLabel }}
      </span>
    </div>
    <div
      v-if="playableRecordingUrl"
      class="flex items-center gap-2 min-w-0 justify-between"
    >
      <AudioPlayer
        :src="playableRecordingUrl"
        :fallback-duration="call.durationSeconds || 0"
        class="flex-1 sm:flex-[0.7] min-w-0"
      />
      <span class="shrink-0 text-label-small text-n-slate-11 tabular-nums">
        {{ createdAtLabel }}
      </span>
    </div>
  </div>

  <div
    class="hidden items-center gap-x-1.5 gap-y-2.5 border-b border-n-weak lg:flex lg:items-center lg:gap-1.5"
  >
    <div class="flex items-center gap-2.5 min-w-0 w-52 shrink-0 py-3.5">
      <Avatar
        :src="call.contact.avatar"
        :name="contactName"
        :size="24"
        rounded-full
      />
      <span
        v-tooltip.top="{ content: contactName, delay: { show: 500, hide: 0 } }"
        class="text-heading-3 font-medium truncate text-n-slate-12"
      >
        {{ contactName }}
      </span>
    </div>
    <div
      class="flex flex-nowrap items-center gap-x-2 gap-y-2 min-w-0 grow shrink"
    >
      <div class="flex items-center gap-x-2 min-w-0 lg:contents py-3.5">
        <CallStatusBadge :kind="kind" class="shrink-0" />
        <span
          v-if="aiHandoff"
          v-tooltip.top="t(`CALLS_PAGE.ROW.${aiHandoff.tooltip}`)"
          class="inline-flex shrink-0"
        >
          <Icon icon="i-lucide-bot" class="size-4 text-n-slate-11" />
        </span>
        <span
          v-if="languageLabel"
          class="text-label-small text-n-slate-11 shrink-0"
        >
          {{ languageLabel }}
        </span>
        <div
          v-if="agentActionLabel"
          class="gap-x-1.5 min-w-0 flex items-center"
        >
          <span
            class="text-label-small text-n-slate-10 truncate shrink min-w-8 xl:min-w-14"
          >
            {{ agentActionLabel }}
          </span>
          <span class="flex items-center gap-1.5 min-w-16 shrink-[20]">
            <Avatar
              :src="call.agent.avatar"
              :name="call.agent.name"
              :size="20"
              rounded-full
            />
            <span
              v-tooltip.top="{
                content: call.agent.name,
                delay: { show: 500, hide: 0 },
              }"
              class="text-body-main truncate text-n-slate-12 min-w-0"
            >
              {{ call.agent.name }}
            </span>
          </span>
        </div>
        <span
          v-else-if="resultLabel"
          class="text-body-main truncate text-n-slate-10 min-w-0 shrink-[20]"
        >
          {{ resultLabel }}
        </span>
      </div>
      <AudioPlayer
        v-if="playableRecordingUrl"
        :src="playableRecordingUrl"
        :fallback-duration="call.durationSeconds || 0"
        class="w-auto min-w-44 shrink mx-auto"
      />
    </div>
    <div
      v-tooltip.top="{
        content: call.inbox.name,
        delay: { show: 500, hide: 0 },
      }"
      class="flex items-center gap-1 justify-end w-40 min-w-4 shrink-[100] py-3.5"
    >
      <Icon :icon="providerIcon" class="size-4 text-n-slate-11 shrink-0" />
      <span class="text-body-main truncate text-n-slate-11 min-w-0">
        {{ call.inbox.name }}
      </span>
    </div>
    <RouterLink
      :to="conversationRoute"
      class="inline-flex items-center h-6 gap-1 px-2 text-label-small py-3.5 outline outline-1 -outline-offset-1 rounded-md outline-n-weak text-n-slate-11 hover:bg-n-alpha-1 shrink-0 justify-self-start"
    >
      <Icon icon="i-lucide-message-circle" class="size-3.5 text-n-slate-11" />
      {{ call.conversation.displayId }}
      <Icon icon="i-lucide-arrow-up-right" class="size-3.5 text-n-slate-11" />
    </RouterLink>
    <span
      v-tooltip.top="{
        content: createdAtLabel,
        delay: { show: 500, hide: 0 },
      }"
      class="text-label-small text-end text-n-slate-11 truncate py-3.5 tabular-nums justify-self-end min-w-16 max-w-20 shrink-0"
    >
      {{ createdAtLabel }}
    </span>
  </div>
</template>
