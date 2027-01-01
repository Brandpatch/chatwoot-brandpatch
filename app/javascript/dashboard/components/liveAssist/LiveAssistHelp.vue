<script setup>
// [brandpatch] The help for one chat or one call, from the most urgent to the
// least: in sight what is for now, and the rest behind a line.
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useJustMoved } from 'dashboard/composables/useJustMoved';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useLiveAssistClear } from 'dashboard/composables/useLiveAssistClear';
import { useLiveAssistTranslation } from 'dashboard/composables/useLiveAssistTranslation';
import { useCallInterpreterStore } from 'dashboard/stores/callInterpreter';
import { isMine } from 'dashboard/helper/liveAssist';
import { checksOf, isOver } from 'dashboard/helper/liveAssistView';
import Button from 'dashboard/components-next/button/Button.vue';
import CallInterpreter from 'dashboard/components/callInterpreter/CallInterpreter.vue';
import LiveAssistCard from './LiveAssistCard.vue';
import LiveAssistChecks from './LiveAssistChecks.vue';
import LiveAssistClock from './LiveAssistClock.vue';
import LiveAssistHowToSay from './LiveAssistHowToSay.vue';
import LiveAssistSaid from './LiveAssistSaid.vue';
import LiveAssistSentence from './LiveAssistSentence.vue';

const props = defineProps({
  view: { type: Object, required: true },
});

const { t } = useI18n();
const { me, mark, words } = useLiveAssist();
const { canClear, draft } = useLiveAssistClear('call');
const { isForeign } = useLiveAssistTranslation();

const isTheirs = computed(() => isMine(props.view, me.value));
const canSpeak = computed(() => isTheirs.value && !isOver(props.view));
const isCall = computed(() => props.view.kind === 'call');

// A service of before this does not say what the customer said. The interpreter
// says it itself, sooner.
const interpreter = useCallInterpreterStore();
const hasSaid = computed(
  () =>
    isForeign(props.view) &&
    !!props.view.said?.length &&
    interpreter.status !== 'open'
);

const attendedBy = computed(() => {
  const { name } = props.view.agent;
  return name
    ? t('LIVE_ASSIST.STATES.ATTENDED_BY', { name })
    : t('LIVE_ASSIST.STATES.ATTENDED_BY_OTHER');
});

// What to say outside a card: the first hello, or how to finish.
const offers = computed(() => {
  if (!canSpeak.value) return [];
  const { checks, greeting, next } = props.view;
  const greet = checks.find(({ id }) => id === 'greeting');
  return [
    greeting && { title: words(greet.title), say: [greeting.text] },
    next && { title: words(next.title), say: next.say },
  ].filter(Boolean);
});

// With its last step a card goes away, and also when the agent closes it: a slip
// of the finger needs a way back. A card with nothing left does not open, so the
// step that was ticked just before it went, here or in the row, is unticked.
const lastCard = ref(null);
const lastTick = ref(null);
const wasClosed = ref(false);
watch(
  () => props.view.card,
  (card, before) => {
    if (!card) return;
    const wasLeft = ({ id }) =>
      before?.steps.some(step => step.id === id && !step.done);
    const ticked = card.steps.find(
      step => step.done && step.by === 'agent' && wasLeft(step)
    );
    lastCard.value = card.id;
    lastTick.value = ticked?.id;
    wasClosed.value = false;
  },
  { immediate: true }
);

const closeCard = () => {
  mark(props.view, { card: lastCard.value, state: 'closed' });
  wasClosed.value = true;
};
const reopenCard = () => {
  const step = !wasClosed.value && lastTick.value;
  const change = step ? { step, done: false } : { state: 'open' };
  mark(props.view, { card: lastCard.value, ...change });
};

const ignoreIfJustMoved = useJustMoved(() => {
  const { timer, greeting, next, card } = props.view;
  return [
    !!timer,
    hasSaid.value,
    !!draft.value.answer,
    !!greeting,
    next?.check,
    card && [card.id, card.over, card.steps.map(({ done }) => done)],
    checksOf(props.view).open.map(({ id }) => id),
  ];
});
</script>

<template>
  <div class="flex flex-col gap-2" @click.capture="ignoreIfJustMoved">
    <p
      v-if="!isTheirs"
      data-test-id="live-assist-attended-by"
      class="mb-0 text-sm text-n-slate-11"
    >
      {{ attendedBy }}
      {{
        isCall || isOver(view)
          ? t('LIVE_ASSIST.STATES.ONLY_LOOK')
          : t('LIVE_ASSIST.STATES.TAKE_CHAT')
      }}
    </p>
    <p v-if="view.cut" class="mb-0 text-sm text-n-slate-11">
      {{ t('LIVE_ASSIST.STATES.CUT') }}
    </p>
    <LiveAssistClock :view="view" :can-speak="canSpeak" />
    <CallInterpreter
      v-if="isCall && canSpeak && interpreter.isWidgetMinimized"
    />
    <LiveAssistSaid v-if="hasSaid" :view="view" />
    <LiveAssistHowToSay v-if="isCall && canClear && canSpeak" :view="view" />
    <div
      v-for="offer in offers"
      :key="offer.title"
      data-test-id="live-assist-offer"
      class="flex flex-col gap-2"
    >
      <span class="text-sm font-medium text-n-slate-12">{{ offer.title }}</span>
      <LiveAssistSentence
        v-for="(say, index) in offer.say"
        :key="index"
        :view="view"
        :text="say"
      />
    </div>
    <LiveAssistCard
      v-if="view.card"
      :key="view.card.id"
      :view="view"
      :can-speak="canSpeak"
      @close="closeCard"
    />
    <div
      v-else-if="lastCard && canSpeak"
      data-test-id="live-assist-card-gone"
      class="flex items-center justify-between gap-2 text-sm text-n-slate-11"
    >
      {{
        wasClosed
          ? t('LIVE_ASSIST.STEPS.CLOSED')
          : t('LIVE_ASSIST.STEPS.FINISHED')
      }}
      <Button
        data-test-id="live-assist-reopen"
        ghost
        xs
        class="flex-shrink-0"
        :label="t('LIVE_ASSIST.STEPS.REOPEN')"
        @click="reopenCard"
      />
    </div>
    <LiveAssistChecks :view="view" :can-tick="isTheirs" :can-speak="canSpeak" />
  </div>
</template>
