<script setup>
// [brandpatch] What happened the last time that this customer talked with us, for
// an agent who was not there: when and how, with whom, and up to three lines that
// an AI took from that conversation. Folded it is one line.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { agoText, daysBetween, isMine } from 'dashboard/helper/liveAssist';
import { useLocale } from 'shared/composables/useLocale';
import Button from 'dashboard/components-next/button/Button.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';

const props = defineProps({
  view: { type: Object, required: true },
  last: { type: Object, required: true },
});

const { t } = useI18n();
const { resolvedLocale } = useLocale();
const { me, now, openConversationId, words, goTo, uncoverReply, foldOf, fold } =
  useLiveAssist();

const isCall = computed(() => props.last.kind === 'call');

const icon = computed(() => {
  if (!isCall.value) return 'i-lucide-message-circle';
  return props.last.direction === 'outgoing'
    ? 'i-lucide-phone-outgoing'
    : 'i-lucide-phone-incoming';
});

const formatted = options =>
  new Intl.DateTimeFormat(resolvedLocale.value, options).format(
    props.last.endedAt
  );
const moment = computed(() =>
  formatted({ dateStyle: 'long', timeStyle: 'short' })
);

// The day is enough, and of today, how long ago.
const days = computed(() => daysBetween(props.last.endedAt, now.value));
const when = computed(() => {
  if (days.value === 1) return t('LIVE_ASSIST.LAST.YESTERDAY');
  if (days.value > 1) {
    return formatted({ weekday: 'short', day: 'numeric', month: 'short' });
  }
  const time = agoText(now.value - props.last.endedAt, {
    now: t('LIVE_ASSIST.TEAM.A_MOMENT'),
    minutes: minutes => t('LIVE_ASSIST.MINUTES', { minutes }),
    hours: hours => t('LIVE_ASSIST.TEAM.HOURS', { hours }),
  });
  return t('LIVE_ASSIST.LAST.AGO', { time });
});

const title = computed(() =>
  isCall.value
    ? t('LIVE_ASSIST.LAST.BY_CALL', { when: when.value })
    : t('LIVE_ASSIST.LAST.BY_CHAT', { when: when.value })
);

const details = computed(() => {
  const { direction, agent, brand, open } = props.last;
  const isMe = isMine(props.last, me.value);
  return [
    direction === 'incoming' && t('LIVE_ASSIST.LAST.THEY_CALLED'),
    direction === 'outgoing' && t('LIVE_ASSIST.LAST.WE_CALLED'),
    isMe && t('LIVE_ASSIST.LAST.WITH_YOU'),
    !isMe && agent?.name && t('LIVE_ASSIST.LAST.WITH', { name: agent.name }),
    // Of another brand it is news; of the same one, a word more to read.
    brand && brand.id !== props.view.brand?.id && brand.name,
    open && t('LIVE_ASSIST.LAST.OPEN'),
  ]
    .filter(Boolean)
    .join(' · ');
});

// Of this contact in this conversation: the next one has something new to say.
const key = computed(() =>
  [props.view.conversationId, props.last.id, props.last.startedAt].join(' ')
);
const isFolded = computed(() => foldOf(key.value) ?? !!props.last.folded);

const canOpen = computed(
  () =>
    !!props.last.conversationId &&
    String(props.last.conversationId) !== String(openConversationId.value)
);
const openConversation = () => {
  uncoverReply();
  goTo(props.last.conversationId);
};
</script>

<template>
  <div
    data-test-id="live-assist-last"
    class="flex flex-col px-3 py-2 text-sm border rounded-lg border-n-weak text-n-slate-11"
  >
    <button
      type="button"
      data-test-id="live-assist-last-fold"
      class="flex items-start w-full gap-2 p-0 rounded-md text-start"
      :aria-expanded="!isFolded"
      :title="moment"
      @click="fold(key, !isFolded)"
    >
      <Icon :icon="icon" class="flex-shrink-0 mt-0.5 size-4" />
      <span class="flex-1 min-w-0 font-medium text-n-slate-12">
        {{ title }}
      </span>
      <Icon
        :icon="isFolded ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'"
        class="flex-shrink-0 mt-0.5 size-4"
      />
    </button>
    <div v-if="!isFolded" class="flex flex-col gap-1.5">
      <p v-if="details" class="mb-0 text-xs ps-6">{{ details }}</p>
      <ul
        v-if="last.lines.length"
        class="flex flex-col gap-1 mb-0 list-disc ps-4 text-n-slate-12"
      >
        <li
          v-for="(line, index) in last.lines"
          :key="index"
          class="leading-5 break-words"
        >
          {{ words(line) }}
        </li>
      </ul>
      <div
        class="flex flex-wrap items-center justify-between text-xs gap-x-3 gap-y-1"
      >
        <span v-if="last.lines.length" class="flex items-center gap-1">
          <Icon icon="i-lucide-sparkles" class="flex-shrink-0 size-3" />
          {{ t('LIVE_ASSIST.LAST.BY_AI') }}
        </span>
        <Button
          v-if="canOpen"
          data-test-id="live-assist-last-open"
          type="button"
          link
          xs
          :label="
            isCall
              ? t('LIVE_ASSIST.LAST.SEE_CALL')
              : t('LIVE_ASSIST.LAST.SEE_CHAT')
          "
          @click="openConversation"
        />
      </div>
    </div>
  </div>
</template>
