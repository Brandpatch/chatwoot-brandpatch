<script setup>
// [brandpatch] Keeps the live assistant up to date on every screen, for as long
// as the dashboard is open: it asks the service, warns, and says whether the
// calls of this agent may be heard. What it learns goes to the store, and it
// draws nothing. While the service does not answer, nothing of the assistant is
// on the screen, and that is no error to tell the agent about.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useEventListener } from '@vueuse/core';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import TwilioVoiceClient from 'dashboard/api/channel/voice/twilioVoiceClient';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useUISettings } from 'dashboard/composables/useUISettings';
import { isHelped, pollEvery, turnedOf } from 'dashboard/helper/liveAssist';
import { ringOnce } from 'dashboard/helper/liveAssistSound';
import { useCallsStore } from 'dashboard/stores/calls';
import { useLiveAssistStore } from 'dashboard/stores/liveAssist';
import { useLiveAssistAdviceStore } from 'dashboard/stores/liveAssistAdvice';
import { useLiveAssistClearStore } from 'dashboard/stores/liveAssistClear';
import { useLiveAssistTranslationStore } from 'dashboard/stores/liveAssistTranslation';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

// If the tokens were refused for good (two secrets that differ), every agent
// would ask for another one without pause: each refusal doubles the wait.
const TOKEN_GAP = 30 * SECOND;
const LONGEST_TOKEN_GAP = 8 * MINUTE;
const RENEW_BEFORE = 2 * MINUTE;

const QUESTION_GAP = 2 * SECOND;
const ANSWER_LIMIT = 6 * SECOND;
const LONGEST_PRESS = SECOND;

// Without answers for so long, the agent is told; and then what was known is too
// old to be of any use.
const LOST_AFTER = 12 * SECOND;
const GONE_AFTER = 2 * MINUTE;

const SLEPT_AFTER = 10 * SECOND;

const ADVICE_GAP = 2 * MINUTE;

// A browser slows down the timers of a tab that nobody is looking at to one a
// minute, but not the ones of a worker, and that is when an agent needs the
// warning. Twice a second, or a second of the countdown would be skipped.
const PULSE = 'setInterval(() => postMessage(null), 500)';

const { t } = useI18n();
const liveAssist = useLiveAssistStore();
const advice = useLiveAssistAdviceStore();
const clear = useLiveAssistClearStore();
const translation = useLiveAssistTranslationStore();
const callsStore = useCallsStore();
const { isEnabled, isAvailable, openConversationId, words } = useLiveAssist();
const { uiSettings, updateUISettings } = useUISettings();

const callSid = computed(() => callsStore.activeCall?.callSid ?? null);
const announcement = ref('');

let pulse = null;
let beatAt = 0;
let tokenAskedAt = -Infinity;
let refusals = 0;
// The question on its way, and when the last one counts as asked.
let request = null;
let askedAt = -Infinity;
let answeredAt = 0;
let isNewQuestion = false;
// The last answer said that something new is about to be ready.
let isSoon = false;
let pressedAt = -Infinity;
// What the clocks were the last time, to warn only about what changes. After a
// sleep nobody knows what happened meanwhile, so it waits for an answer.
let heard = null;
let isBehind = false;
let adviceAskedAt = -Infinity;
const announcedCards = new Set();

const drop = () => {
  request?.abort();
  request = null;
};

const stop = () => {
  pulse?.terminate();
  pulse = null;
  drop();
  heard = null;
  adviceAskedAt = -Infinity;
  LiveAssistAPI.disconnect();
  liveAssist.forget();
  advice.forget();
  clear.forget();
  translation.forget();
};

const askToken = async time => {
  const gap = TOKEN_GAP * 2 ** Math.max(0, refusals - 1);
  if (time - tokenAskedAt < Math.min(gap, LONGEST_TOKEN_GAP)) return;
  tokenAskedAt = time;
  try {
    await LiveAssistAPI.connect();
  } catch (error) {
    refusals += 1;
    // There is no assistant here, and asking again would not bring it. Where
    // there was one until now, it may.
    if (error.response?.status === 404 && !liveAssist.me) stop();
    return;
  }
  // A call that begins now is not heard until the service says that it may be.
  pulse?.onmessage();
};

const ask = async time => {
  const question = {
    conversation: openConversationId.value,
    call: callSid.value,
  };
  const { marks } = liveAssist;
  const current = new AbortController();
  request = current;
  // A question about another conversation does not wait for its turn: it takes the
  // next one, so there is never more than one for each gap.
  askedAt = isNewQuestion ? Math.max(time, askedAt + QUESTION_GAP) : time;
  isNewQuestion = false;
  isSoon = false;
  try {
    const answer = await LiveAssistAPI.state(question, current.signal);
    if (request !== current) return;
    // Half an answer is none: the list of conversations reads its clocks here.
    if (!answer?.me || !answer.timers?.every(Boolean)) {
      throw new Error('Live assistant');
    }
    answeredAt = performance.now();
    refusals = 0;
    isSoon = !!answer.soon;
    liveAssist.setTime(answer.now);
    // What was asked before a mark does not know about it, and what is under a
    // finger has to be the same when it is lifted. The next answer will do.
    const isPressing = answeredAt - pressedAt < LONGEST_PRESS;
    if (liveAssist.marks === marks && !isPressing) {
      liveAssist.receive(answer, question);
      isBehind = false;
    }
  } catch (error) {
    if (error.status === 401) refusals += 1;
  } finally {
    if (request === current) request = null;
  }
};

const isTurnToAsk = time => {
  if (isNewQuestion) return time >= askedAt;
  const isShown =
    isAvailable.value &&
    !document.hidden &&
    !!(openConversationId.value || callSid.value);
  const gap = pollEvery({ isShown, isSoon, silence: time - answeredAt });
  return time - askedAt >= gap;
};

// It has no hurry: one that fails, or a service that does not have it, is asked for
// again at the next turn, and nobody is told.
const askAdvice = time => {
  if (!isAvailable.value || document.hidden || advice.isOpen) return;
  if (!LiveAssistAPI.hasToken || time - adviceAskedAt < ADVICE_GAP) return;
  adviceAskedAt = time;
  advice.refresh().catch(() => {});
};

const announceCards = () =>
  [liveAssist.call, liveAssist.chat]
    .filter(
      view => view?.card && !view.card.over && isHelped(view, liveAssist.me)
    )
    .filter(({ id, card }) => {
      const key = `${id} ${card.id}`;
      const isNew = !announcedCards.has(key);
      announcedCards.add(key);
      return isNew;
    })
    .map(({ card }) =>
      t('LIVE_ASSIST.ANNOUNCE_CARD', { title: words(card.title) })
    );

const announceClock = ({ state, name }) => {
  const who = { name: name ?? t('LIVE_ASSIST.YOUR_CUSTOMER') };
  return state === 'late'
    ? t('LIVE_ASSIST.ANNOUNCE_LATE', who)
    : t('LIVE_ASSIST.ANNOUNCE_SOON', who);
};

const warn = () => {
  const turned = turnedOf(liveAssist.clocks, heard);
  heard = turned.heard;
  if (turned.news.length && !liveAssist.isMuted) ringOnce(turned.news);
  const news = [...turned.news.map(announceClock), ...announceCards()];
  if (news.length) announcement.value = news.join(' ');
};

const beat = () => {
  const time = performance.now();
  // The clock of the page may stop while the computer sleeps; this one does not.
  const date = Date.now();
  if (date - beatAt > SLEPT_AFTER) {
    drop();
    answeredAt = time;
    isNewQuestion = true;
    isBehind = true;
  }
  beatAt = date;

  const silence = time - answeredAt;
  if (liveAssist.isReady && silence > GONE_AFTER) {
    // Who is asking does not get old, and a call that begins now is heard as soon
    // as the service is back.
    const { me } = liveAssist;
    liveAssist.forget();
    liveAssist.me = me;
    heard = null;
  }
  liveAssist.isLost = silence > LOST_AFTER;
  liveAssist.tick();

  const isTokenEnding =
    liveAssist.offset !== null &&
    LiveAssistAPI.expiresAt - liveAssist.now < RENEW_BEFORE;
  if (!LiveAssistAPI.hasToken || isTokenEnding) askToken(time);

  if (request && time - askedAt > ANSWER_LIMIT) drop();
  // While a mark is being saved the next answer may not know about it. Another
  // conversation does not wait for that.
  const canAsk = isNewQuestion || !liveAssist.saving;
  if (LiveAssistAPI.hasToken && !request && canAsk && isTurnToAsk(time)) {
    ask(time);
  }
  askAdvice(time);

  if (liveAssist.isReady && !isBehind) warn();
};

const start = () => {
  answeredAt = performance.now();
  beatAt = Date.now();
  pulse = new Worker(URL.createObjectURL(new Blob([PULSE])));
  pulse.onmessage = beat;
  beat();
};

// What was asked about the conversation that the agent left is of no use, nor is
// the long wait that began without a connection.
const askAgain = () => {
  drop();
  isNewQuestion = true;
  if (pulse) beat();
};
watch([openConversationId, callSid], askAgain);
useEventListener('online', askAgain);

// Whoever comes back to this tab sees what is new at once, and not at the next
// turn of a tab that nobody was looking at. It is no new question: one that is on
// its way will do, and so does the mark that is being saved.
useEventListener(document, 'visibilitychange', () => {
  if (!pulse || document.hidden) return;
  if (!request) askedAt = -Infinity;
  beat();
});

// Before, this was a panel of its own that closed the column of the customer.
// Whoever had it open finds it now in the column, and once is enough.
watch(isAvailable, available => {
  if (!available || !uiSettings.value.is_live_assist_panel_open) return;
  updateUISettings({
    is_live_assist_panel_open: false,
    is_contact_sidebar_open: true,
    is_copilot_panel_open: false,
  });
});

// It is what makes a call be heard, so it may not depend on what is open. In
// sync, because the last change comes when this component goes away.
watch(
  () => !!liveAssist.me?.calls,
  isHeard => {
    TwilioVoiceClient.liveAssist = isHeard;
  },
  { flush: 'sync' }
);

const pressTarget = () => (isEnabled.value ? window : null);
useEventListener(
  pressTarget,
  'pointerdown',
  () => {
    pressedAt = performance.now();
  },
  { capture: true }
);
useEventListener(
  pressTarget,
  ['pointerup', 'pointercancel'],
  () => {
    pressedAt = -Infinity;
  },
  { capture: true }
);

watch(isEnabled, enabled => (enabled ? start() : stop()), { immediate: true });

onBeforeUnmount(stop);
</script>

<template>
  <p v-if="isAvailable" class="sr-only" aria-live="polite">
    {{ announcement }}
  </p>
  <template v-else />
</template>
