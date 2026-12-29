<script setup>
// [brandpatch] What is happening in the conversation: the step for now in sight,
// and the other ones and the limits behind a line each.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { stepsNow } from 'dashboard/helper/liveAssist';
import { stepsLeft, stepsOf } from 'dashboard/helper/liveAssistView';
import Button from 'dashboard/components-next/button/Button.vue';
import LiveAssistFold from './LiveAssistFold.vue';
import LiveAssistStep from './LiveAssistStep.vue';

const props = defineProps({
  view: { type: Object, required: true },
  canSpeak: { type: Boolean, default: false },
});

const emit = defineEmits(['close']);

const { t } = useI18n();
const { words } = useLiveAssist();

const card = computed(() => props.view.card);
// Once they said goodbye none is for now.
const now = computed(() => stepsNow(card.value));
const others = computed(() =>
  stepsOf(card.value).filter(step => !now.value.includes(step))
);
const othersTitle = computed(() => {
  const count = others.value.length;
  if (now.value.length) return t('LIVE_ASSIST.STEPS.MORE', { count }, count);
  const left = stepsLeft(card.value).length;
  return t('LIVE_ASSIST.STEPS.LEFT', { count: left }, left);
});

const limits = computed(() => {
  const { over, never, passTo } = card.value;
  if (over) return [];
  return [
    { title: t('LIVE_ASSIST.STEPS.NEVER'), lines: never },
    {
      title: t('LIVE_ASSIST.STEPS.PASS_TO'),
      lines: [passTo].filter(Boolean),
    },
  ].filter(({ lines }) => lines.length);
});
</script>

<template>
  <div data-test-id="live-assist-card" class="flex flex-col">
    <div class="flex items-center justify-between gap-2">
      <span class="flex-1 min-w-0 text-sm font-medium text-n-slate-12">
        {{ words(card.title) }}
      </span>
      <Button
        v-if="canSpeak && !card.over"
        v-tooltip.left="t('LIVE_ASSIST.STEPS.CLOSE')"
        data-test-id="live-assist-close-card"
        ghost
        slate
        xs
        icon="i-lucide-x"
        :aria-label="t('LIVE_ASSIST.STEPS.CLOSE')"
        @click="emit('close')"
      />
    </div>
    <p
      v-if="card.quote && !card.over"
      class="mb-0 text-xs break-words text-n-slate-11"
    >
      {{
        view.kind === 'call'
          ? t('LIVE_ASSIST.STEPS.THEY_SAID')
          : t('LIVE_ASSIST.STEPS.THEY_WROTE')
      }}
      <q :lang="view.language">{{ card.quote }}</q>
    </p>
    <ol
      v-if="now.length"
      class="flex flex-col gap-1 p-0 mx-0 mt-1 mb-2 list-none"
    >
      <LiveAssistStep
        v-for="step in now"
        :key="step.id"
        :view="view"
        :step="step"
        :can-speak="canSpeak"
        is-now
      />
    </ol>
    <LiveAssistFold v-if="others.length" name="steps" :title="othersTitle">
      <ol class="flex flex-col p-0 m-0 list-none">
        <LiveAssistStep
          v-for="step in others"
          :key="step.id"
          :view="view"
          :step="step"
          :can-speak="canSpeak"
        />
      </ol>
    </LiveAssistFold>
    <LiveAssistFold
      v-if="limits.length"
      name="limits"
      :title="limits.map(({ title }) => title).join(' · ')"
    >
      <div
        v-for="{ title, lines } in limits"
        :key="title"
        class="pb-1 text-sm text-n-slate-11"
      >
        <p class="mb-0 font-medium text-n-slate-12">{{ title }}</p>
        <p v-for="(line, index) in lines" :key="index" class="mb-0">
          {{ words(line) }}
        </p>
      </div>
    </LiveAssistFold>
  </div>
</template>
