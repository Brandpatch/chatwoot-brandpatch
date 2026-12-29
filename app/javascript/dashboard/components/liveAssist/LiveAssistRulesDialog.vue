<script setup>
// [brandpatch] The rules that the live assistant follows, to read.
import { computed, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import Accordion from 'dashboard/components-next/Accordion/Accordion.vue';
import LiveAssistDialog from './LiveAssistDialog.vue';

const { t } = useI18n();
const { loadRules, words } = useLiveAssist();

const dialog = useTemplateRef('dialog');
const rules = ref(null);
defineExpose({ open: () => dialog.value.open() });

const placesOf = places => {
  const names = {
    chat: t('LIVE_ASSIST.RULES.CHAT'),
    incoming: t('LIVE_ASSIST.RULES.INCOMING'),
    outgoing: t('LIVE_ASSIST.RULES.OUTGOING'),
  };
  return places.map(place => names[place]).join(' · ');
};

// What changes from one customer to another is said with a word.
const example = text => {
  const blanks = {
    agente: t('LIVE_ASSIST.RULES.YOUR_NAME'),
    marca: t('LIVE_ASSIST.RULES.BRAND'),
    cliente: t('LIVE_ASSIST.RULES.CUSTOMER'),
    minutos: t('LIVE_ASSIST.RULES.HOW_MANY'),
  };
  return words(text).replace(
    /\{(\w+)\}/g,
    (_, name) => `[${blanks[name] ?? name}]`
  );
};

const duration = seconds =>
  seconds % 60
    ? t('LIVE_ASSIST.RULES.SECONDS', { seconds })
    : t('LIVE_ASSIST.MINUTES', { minutes: seconds / 60 });

const times = computed(() => {
  const { vagueMinutes, firstReplySeconds, replySeconds } = rules.value.timers;
  return [
    t('LIVE_ASSIST.RULES.FIRST_REPLY', { time: duration(firstReplySeconds) }),
    t('LIVE_ASSIST.RULES.REPLY', { time: duration(replySeconds) }),
    t('LIVE_ASSIST.RULES.VAGUE', { minutes: vagueMinutes }),
  ];
});

const sayOf = (card, step) => card.say.filter(say => say.step === step.id);
</script>

<template>
  <LiveAssistDialog
    ref="dialog"
    v-model="rules"
    :title="t('LIVE_ASSIST.RULES.TITLE')"
    :load="loadRules"
  >
    <p class="mb-0 text-sm text-n-slate-11">
      {{ t('LIVE_ASSIST.RULES.VERSION', { version: rules.version }) }}
      <span v-if="!rules.approved" class="text-n-amber-12">
        {{ `· ${t('LIVE_ASSIST.RULES.DRAFT')}` }}
      </span>
    </p>

    <div class="flex flex-col gap-2">
      <span class="text-sm font-medium text-n-slate-12">
        {{ t('LIVE_ASSIST.RULES.ALWAYS') }}
      </span>
      <Accordion
        v-for="must in rules.musts"
        :key="must.id"
        data-test-id="live-assist-must"
        :title="words(must.title)"
      >
        <div class="flex flex-col gap-2 text-sm text-n-slate-11">
          <p class="mb-0">{{ words(must.help) }}</p>
          <q v-for="(say, index) in must.say ?? []" :key="index">
            {{ example(say) }}
          </q>
          <span class="text-xs">{{ placesOf(must.in) }}</span>
        </div>
      </Accordion>
    </div>

    <div class="flex flex-col gap-2">
      <span class="text-sm font-medium text-n-slate-12">
        {{ t('LIVE_ASSIST.RULES.CARDS') }}
      </span>
      <Accordion
        v-for="card in rules.cards"
        :key="card.id"
        data-test-id="live-assist-rule-card"
        :title="words(card.title)"
      >
        <div class="flex flex-col gap-3 text-sm text-n-slate-11">
          <ol class="flex flex-col gap-2 mb-0 list-decimal ps-5">
            <li v-for="step in card.steps" :key="step.id">
              <span class="text-n-slate-12">{{ words(step.text) }}</span>
              <span v-if="step.optional" class="text-xs">
                {{ `· ${t('LIVE_ASSIST.STEPS.OPTIONAL')}` }}
              </span>
              <q
                v-for="(say, index) in sayOf(card, step)"
                :key="index"
                class="block"
              >
                {{ example(say) }}
              </q>
            </li>
          </ol>
          <div v-if="card.never.length">
            <span class="font-medium text-n-slate-12">
              {{ t('LIVE_ASSIST.STEPS.NEVER') }}
            </span>
            <p v-for="(never, index) in card.never" :key="index" class="mb-0">
              {{ words(never) }}
            </p>
          </div>
          <div v-if="card.passTo">
            <span class="font-medium text-n-slate-12">
              {{ t('LIVE_ASSIST.STEPS.PASS_TO') }}
            </span>
            <p class="mb-0">{{ words(card.passTo) }}</p>
          </div>
          <span class="text-xs">{{ placesOf(card.in) }}</span>
        </div>
      </Accordion>
    </div>

    <div class="flex flex-col gap-2">
      <span class="text-sm font-medium text-n-slate-12">
        {{ t('LIVE_ASSIST.RULES.TIMES') }}
      </span>
      <ul
        class="flex flex-col gap-1 mb-0 text-sm list-disc ps-5 text-n-slate-11"
      >
        <li v-for="time in times" :key="time">{{ time }}</li>
      </ul>
    </div>
  </LiveAssistDialog>
</template>
