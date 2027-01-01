<script setup>
// [brandpatch] The live assistant in the column of the customer: one more
// section, which the agent folds and moves like the others.
import { computed, shallowRef, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useElementHover } from '@vueuse/core';
import { useJustMoved } from 'dashboard/composables/useJustMoved';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useLiveAssistAdvice } from 'dashboard/composables/useLiveAssistAdvice';
import { useLiveAssistClock } from 'dashboard/composables/useLiveAssistClock';
import { useLiveAssistTranslation } from 'dashboard/composables/useLiveAssistTranslation';
import { useUISettings } from 'dashboard/composables/useUISettings';
import { isMine } from 'dashboard/helper/liveAssist';
import { checksOf, CLOCK_LOOKS, isOver } from 'dashboard/helper/liveAssistView';
import AccordionItem from 'dashboard/components/Accordion/AccordionItem.vue';
import Button from 'dashboard/components-next/button/Button.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';
import LiveAssistAdviceNotice from './LiveAssistAdviceNotice.vue';
import LiveAssistHelp from './LiveAssistHelp.vue';
import LiveAssistLast from './LiveAssistLast.vue';
import LiveAssistRulesDialog from './LiveAssistRulesDialog.vue';
import LiveAssistStartClock from './LiveAssistStartClock.vue';
import LiveAssistTeamDialog from './LiveAssistTeamDialog.vue';

const { t } = useI18n();
const {
  isAvailable,
  me,
  isAdmin,
  isLost,
  chatView,
  callView,
  openConversationId,
  situation,
  isMuted,
  toggleMute,
  isWelcomed,
  welcome,
} = useLiveAssist();
const {
  items: advice,
  isOpen: isAdviceOpen,
  open: openAdvice,
} = useLiveAssistAdvice();
const {
  canTurnOff: canTurnOffTranslation,
  isOff: isTranslationOff,
  toggle: toggleTranslation,
} = useLiveAssistTranslation();
const { uiSettings, updateUISettings } = useUISettings();

const rulesDialog = useTemplateRef('rulesDialog');
const teamDialog = useTemplateRef('teamDialog');

// Open until the agent folds it.
const isOpen = computed(() => uiSettings.value.is_live_assist_open !== false);
const toggle = () => updateUISettings({ is_live_assist_open: !isOpen.value });

// While they talk on the phone with this customer, the help is the one of the
// call. A chat that no person attends has nothing to help with yet.
const view = computed(() => {
  if (callView.value?.conversationId === openConversationId.value) {
    return callView.value;
  }
  return situation.value === 'chat' ? chatView.value : null;
});

// What the agent presses often goes away with what it did, and the focus with it
// to nowhere: it stays in the section.
const body = useTemplateRef('body');
let hadFocus = false;
watch(view, () => {
  hadFocus = !!body.value?.contains(document.activeElement);
});
watch(
  view,
  () => {
    if (hadFocus && document.activeElement === document.body) {
      body.value.focus({ preventScroll: true });
    }
  },
  { flush: 'post' }
);
// So does the line that opened the advice, once all of it is read.
watch(
  isAdviceOpen,
  isShown => {
    if (!isShown && document.activeElement === document.body) {
      body.value?.focus({ preventScroll: true });
    }
  },
  { flush: 'post' }
);

// The note of the last contact goes over the rest and may come after it: then it
// waits until the pointer is somewhere else, or what the agent is about to press
// would move from under it. It is only of this visit of the customer: without it
// in the answer another one has begun, and what it said is not the last any more.
const last = shallowRef(null);
const isPointed = useElementHover(body);
watch(
  [() => view.value?.id, () => view.value?.last, isPointed],
  ([id, note], [before]) => {
    const isLate = id === before && !!note && !last.value;
    if (!isLate || !isPointed.value) last.value = note ?? null;
  },
  { immediate: true }
);
const ignoreIfJustMoved = useJustMoved(() => [view.value?.id, !!last.value]);

const muteLabel = computed(() =>
  isMuted.value ? t('LIVE_ASSIST.UNMUTE') : t('LIVE_ASSIST.MUTE')
);

// An administrator who is off sees the help all the same.
const isOff = computed(() => !me.value.chats && !me.value.calls);

const { clock, title: clockTitle } = useLiveAssistClock(view);

const missing = computed(() => {
  const count = checksOf(view.value).open.length;
  return t('LIVE_ASSIST.CHECKS.MISSING', { count }, count);
});

// Without ears nothing would stop the clock when the agent is back.
const canStartClock = computed(() => {
  if (!isMine(view.value, me.value) || isOver(view.value)) return false;
  return !view.value.timer && !view.value.cut;
});

const whyNothing = computed(
  () =>
    ({
      loading: t('LIVE_ASSIST.STATES.LOADING'),
      offAdmin: t('LIVE_ASSIST.STATES.OFF'),
      onlyCalls: t('LIVE_ASSIST.STATES.ONLY_CALLS'),
      onlyChats: t('LIVE_ASSIST.STATES.ONLY_CHATS'),
      notHeard: t('LIVE_ASSIST.STATES.NOT_HEARD'),
      unknown: t('LIVE_ASSIST.STATES.UNKNOWN'),
      notYours: t('LIVE_ASSIST.STATES.NOT_YOURS'),
      bot: t('LIVE_ASSIST.STATES.BOT'),
      nobody: t('LIVE_ASSIST.STATES.NOBODY'),
    })[situation.value]
);
</script>

<template>
  <AccordionItem
    v-if="isAvailable"
    data-live-assist-section
    :title="t('LIVE_ASSIST.TITLE')"
    :is-open="isOpen"
    compact
    @toggle="toggle"
  >
    <!-- Unfolded, all of it is right below. -->
    <template v-if="view && !isOpen" #button>
      <span
        data-test-id="live-assist-summary"
        class="flex items-center gap-2 text-xs tabular-nums me-2 text-n-slate-11"
      >
        <span
          v-if="clock"
          class="flex items-center gap-1 font-medium"
          :class="CLOCK_LOOKS[clock.state].text"
          :title="clockTitle"
        >
          <Icon
            :icon="CLOCK_LOOKS[clock.state].icon"
            class="flex-shrink-0 size-3.5"
          />
          {{ clock.time }}
        </span>
        {{ missing }}
      </span>
    </template>
    <div
      ref="body"
      tabindex="-1"
      class="flex flex-col gap-3 px-4 pt-3 pb-2 outline-none"
      @click.capture="ignoreIfJustMoved"
    >
      <div
        v-if="!isWelcomed"
        data-test-id="live-assist-welcome"
        class="flex flex-col gap-2 p-3 text-sm rounded-lg bg-n-alpha-2 text-n-slate-11"
      >
        <span class="font-medium text-n-slate-12">
          {{ t('LIVE_ASSIST.WELCOME.TITLE') }}
        </span>
        <ul class="flex flex-col gap-1 mb-0 list-disc ps-4">
          <li>{{ t('LIVE_ASSIST.WELCOME.WARNS') }}</li>
          <li>{{ t('LIVE_ASSIST.WELCOME.TICKS') }}</li>
          <li>{{ t('LIVE_ASSIST.WELCOME.PRIVATE') }}</li>
        </ul>
        <Button
          sm
          class="self-start"
          :label="t('LIVE_ASSIST.WELCOME.ACCEPT')"
          @click="welcome"
        />
      </div>
      <p v-if="isLost" class="mb-0 text-sm text-n-amber-12">
        {{ t('LIVE_ASSIST.STATES.LOST') }}
      </p>
      <p v-if="view && isOff" class="mb-0 text-sm text-n-slate-11">
        {{ t('LIVE_ASSIST.STATES.OFF') }}
      </p>
      <LiveAssistLast v-if="view && last" :view="view" :last="last" />
      <LiveAssistHelp v-if="view" :key="view.id" :view="view" />
      <p
        v-else
        data-test-id="live-assist-nothing"
        class="mb-0 text-sm text-n-slate-11"
      >
        {{ whyNothing }}
      </p>
      <div
        class="flex flex-wrap items-center pt-2 -mx-2 border-t border-n-weak"
      >
        <LiveAssistStartClock v-if="canStartClock" :view="view" />
        <Button
          data-test-id="live-assist-rules"
          ghost
          slate
          xs
          :label="t('LIVE_ASSIST.RULES.TITLE')"
          @click="rulesDialog.open()"
        />
        <Button
          v-if="isAdmin"
          data-test-id="live-assist-team"
          ghost
          slate
          xs
          :label="t('LIVE_ASSIST.TEAM.TITLE')"
          @click="teamDialog.open()"
        />
        <Button
          v-if="advice.length"
          data-test-id="live-assist-advice-all"
          ghost
          slate
          xs
          :label="t('LIVE_ASSIST.ADVICE.TITLE')"
          @click="openAdvice"
        />
        <div class="flex ms-auto">
          <Button
            v-if="canTurnOffTranslation"
            v-tooltip.left="t('LIVE_ASSIST.TRANSLATION.SWITCH')"
            data-test-id="live-assist-translate"
            ghost
            xs
            icon="i-lucide-languages"
            :color="isTranslationOff ? 'slate' : 'blue'"
            :aria-label="t('LIVE_ASSIST.TRANSLATION.SWITCH')"
            :aria-pressed="!isTranslationOff"
            @click="toggleTranslation"
          />
          <Button
            v-tooltip.left="muteLabel"
            data-test-id="live-assist-mute"
            ghost
            slate
            xs
            :icon="isMuted ? 'i-lucide-volume-x' : 'i-lucide-volume-2'"
            :aria-label="muteLabel"
            @click="toggleMute"
          />
        </div>
      </div>
      <!-- The last one, or the buttons would move with it. -->
      <LiveAssistAdviceNotice keeps-place />
      <LiveAssistRulesDialog ref="rulesDialog" />
      <LiveAssistTeamDialog v-if="isAdmin" ref="teamDialog" />
    </div>
  </AccordionItem>
  <template v-else />
</template>
