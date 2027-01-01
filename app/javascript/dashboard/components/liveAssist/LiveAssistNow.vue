<script setup>
// [brandpatch] The one thing to do now with the customer, and the clock of what
// they were told to wait: a row over the reply box. During a call the sentence is
// read aloud, and on the other screens it is a card in the widget of the call.
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useJustMoved } from 'dashboard/composables/useJustMoved';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useLiveAssistClock } from 'dashboard/composables/useLiveAssistClock';
import { useUnderMessages } from 'dashboard/composables/useMessagesBottom';
import { isFitted, isHelped, urgentOf } from 'dashboard/helper/liveAssist';
import { CLOCK_LOOKS, isOver } from 'dashboard/helper/liveAssistView';
import Button from 'dashboard/components-next/button/Button.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';
import LiveAssistFitted from './LiveAssistFitted.vue';
import LiveAssistMoreTime from './LiveAssistMoreTime.vue';
import LiveAssistMoreTimeButton from './LiveAssistMoreTimeButton.vue';
import LiveAssistOthers from './LiveAssistOthers.vue';
import LiveAssistUseButton from './LiveAssistUseButton.vue';

const props = defineProps({
  inWidget: { type: Boolean, default: false },
});

const { t } = useI18n();
const {
  isAvailable,
  me,
  chatView,
  callView,
  clocks,
  openConversationId,
  own,
  words,
  sentence,
  meaning,
  mark,
  openSection,
} = useLiveAssist();

// Two voices at once would help with nothing: while the call has something to
// say, it says it over the reply box of its conversation, and from the widget
// when another one is open.
const view = computed(() => {
  const call = callView.value;
  const isCallOpen = call?.conversationId === openConversationId.value;
  if (props.inWidget) return isCallOpen ? null : call;
  if (isCallOpen) return call;
  return call?.task || call?.timer ? null : chatView.value;
});
const isCall = computed(() => view.value?.kind === 'call');

const isLive = computed(
  () => isHelped(view.value, me.value) && !isOver(view.value)
);
const task = computed(() => (isLive.value && view.value.task) || null);

const {
  clock,
  isOwn: hasClock,
  isUrgent: isClockUrgent,
  title: clockTitle,
  time: clockTime,
} = useLiveAssistClock(view);
const isUrgent = computed(() => hasClock.value && isClockUrgent.value);

const hasHelp = computed(() => !!task.value || hasClock.value);

// Where the list of conversations and the menu are not on the screen, nothing
// else says that somebody waits in another chat.
const others = computed(() => {
  const isOther = ({ conversationId }) =>
    conversationId !== openConversationId.value;
  return urgentOf(props.inWidget ? [] : clocks.value.filter(isOther));
});
const othersTitle = computed(() => {
  const { state, count } = others.value;
  return state === 'late'
    ? t('LIVE_ASSIST.OTHERS_LATE', { count }, count)
    : t('LIVE_ASSIST.OTHERS_SOON', { count }, count);
});

const title = computed(() => {
  if (!hasHelp.value) return othersTitle.value;
  return task.value ? words(task.value.title) : clockTitle.value;
});

const canAskForTime = computed(
  () =>
    isLive.value &&
    isUrgent.value &&
    clock.value.more.length > 0 &&
    !clock.value.advice
);

// In a call the minutes are all in sight, and each one brings its own sentence.
// After asking too many times there is something better to do than ask again.
const say = computed(() => {
  if (!task.value?.say) return '';
  const isMoreTime = task.value.kind === 'more_time';
  if (isMoreTime && (isCall.value || clock.value.advice)) return '';
  return sentence(view.value, task.value.say);
});
const hasFitted = computed(
  () => !!say.value && isFitted(view.value, task.value.say)
);
const means = computed(() => {
  const text = say.value && meaning(view.value, task.value.say);
  return text && t('LIVE_ASSIST.MEANS', { text });
});
const advice = computed(() =>
  isUrgent.value && clock.value.advice ? words(clock.value.advice) : ''
);

const row = useTemplateRef('row');

const isSaving = ref(false);
const markDone = async () => {
  if (isSaving.value) return;
  isSaving.value = true;
  await mark(view.value, { ...task.value.mark, done: true });
  isSaving.value = false;
  await nextTick();
  // The button may have gone with the task, and the focus with it to nowhere.
  if (document.activeElement === document.body) row.value?.focus();
};

const ignoreIfJustMoved = useJustMoved(() => [
  view.value?.id,
  task.value?.key,
  isUrgent.value,
]);

const urgency = computed(() => {
  if (!hasHelp.value) return others.value.state;
  return isUrgent.value ? clock.value.state : null;
});
const look = computed(() => CLOCK_LOOKS[urgency.value ?? 'running']);

const surface = computed(() => {
  if (props.inWidget) {
    return 'p-4 bg-n-call-widget rounded-2xl shadow-xl outline outline-1 outline-n-call-widget-border backdrop-blur-md';
  }
  return [
    // The handle that resizes the reply box is over the last 16 pixels.
    'px-3 pt-1 pb-4 outline-none',
    { soon: 'bg-n-amber-2', late: 'bg-n-ruby-2' }[urgency.value] ??
      'bg-n-surface-2',
    {
      // Too low to give it any room, unless somebody is waiting.
      '[@media(max-height:319px)]:hidden':
        !urgency.value && !others.value.count,
      // On a wider one the others are in the list and in the menu.
      'md:hidden': !hasHelp.value,
    },
  ];
});

if (!props.inWidget) useUnderMessages(row);
</script>

<template>
  <div
    v-if="isAvailable && (hasHelp || others.count)"
    ref="row"
    tabindex="-1"
    data-test-id="live-assist-now"
    :class="surface"
    @click.capture="ignoreIfJustMoved"
  >
    <!-- The widget of a call is dark in both themes. -->
    <div
      class="flex flex-wrap items-center min-h-8 gap-x-2 gap-y-1"
      :class="{
        dark: inWidget,
        '[@media(max-height:599px)]:flex-nowrap': !isCall,
      }"
    >
      <div
        class="flex flex-wrap items-center flex-1 min-w-0 gap-x-2"
        :class="[
          say || advice ? 'basis-full' : 'basis-60',
          { '[@media(max-height:599px)]:basis-0': !isCall },
        ]"
      >
        <Icon
          :icon="urgency ? look.icon : 'i-lucide-list-checks'"
          class="flex-shrink-0 size-4"
          :class="look.text"
        />
        <p
          class="flex-1 min-w-0 mb-0 text-sm font-medium basis-24 text-n-slate-12"
          :class="[
            say && !isCall ? 'line-clamp-1' : 'line-clamp-2',
            { '[@media(max-height:599px)]:line-clamp-1': !isCall },
          ]"
          :title="title"
        >
          {{ title }}
        </p>
        <span
          v-if="hasClock"
          data-test-id="live-assist-now-clock"
          role="timer"
          class="flex-shrink-0 text-sm font-medium ms-auto tabular-nums"
          :class="look.text"
          :title="clockTitle"
        >
          {{ clockTime }}
        </span>
        <span v-if="others.count" class="flex flex-shrink-0 md:hidden">
          <LiveAssistOthers
            :state="others.state"
            :count="others.count"
            :title="othersTitle"
          />
        </span>
      </div>
      <!-- What is read aloud has to be in sight, and whole. In a chat, what it
      means goes first: it is what the agent can read. -->
      <div
        v-if="say || advice"
        class="flex-1 min-w-0 basis-48 ps-6"
        :class="{ '[@media(max-height:599px)]:hidden': !isCall }"
        :title="[say || advice, means].filter(Boolean).join('\n')"
      >
        <p
          data-test-id="live-assist-now-say"
          class="mb-0 text-sm text-n-slate-11"
          :class="!isCall && (means ? 'line-clamp-1' : 'line-clamp-2')"
          :lang="say ? view.language : undefined"
        >
          <LiveAssistFitted v-if="hasFitted" />
          {{ say || advice }}
        </p>
        <p
          v-if="means"
          data-test-id="live-assist-now-means"
          class="mb-0 text-xs text-n-slate-11"
          :class="{ 'line-clamp-2': !isCall }"
          :lang="own"
        >
          {{ means }}
        </p>
      </div>
      <!-- With a longer sentence in the same place, the buttons do not move. -->
      <div
        v-if="hasHelp"
        class="flex items-center flex-shrink-0 gap-2 ms-auto"
        :class="{ 'self-end': hasFitted }"
      >
        <Button
          v-if="task?.mark && say && !isCall"
          v-tooltip.top="t('LIVE_ASSIST.DONE')"
          data-test-id="live-assist-done"
          ghost
          slate
          sm
          icon="i-lucide-check"
          class="flex-shrink-0"
          :aria-label="t('LIVE_ASSIST.DONE')"
          :aria-disabled="isSaving"
          @click="markDone"
        />
        <Button
          v-else-if="task?.mark"
          data-test-id="live-assist-done"
          :color="isCall ? 'blue' : 'slate'"
          sm
          class="flex-shrink-0"
          :label="say ? t('LIVE_ASSIST.SAID') : t('LIVE_ASSIST.DONE')"
          :aria-disabled="isSaving"
          @click="markDone"
        />
        <LiveAssistMoreTimeButton
          v-if="canAskForTime && !isCall"
          :view="view"
        />
        <LiveAssistUseButton
          v-if="say && !isCall"
          :view="view"
          :text="say"
          sm
        />
        <Button
          v-if="!inWidget"
          v-tooltip.top="t('LIVE_ASSIST.SHOW_ALL')"
          data-test-id="live-assist-show-all"
          ghost
          slate
          sm
          icon="ltr:i-lucide-chevron-right rtl:i-lucide-chevron-left"
          class="flex-shrink-0"
          :aria-label="t('LIVE_ASSIST.SHOW_ALL')"
          @click="openSection"
        />
      </div>
      <LiveAssistMoreTime
        v-if="canAskForTime && isCall"
        :view="view"
        class="w-full ps-6"
      />
    </div>
  </div>
  <template v-else />
</template>
