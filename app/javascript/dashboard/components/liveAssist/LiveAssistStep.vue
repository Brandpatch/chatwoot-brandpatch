<script setup>
// [brandpatch] One step of a card, with what to say while it is the one for now.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { isFitted } from 'dashboard/helper/liveAssist';
import Checkbox from 'dashboard/components-next/checkbox/Checkbox.vue';
import LiveAssistSentence from './LiveAssistSentence.vue';

const props = defineProps({
  view: { type: Object, required: true },
  step: { type: Object, required: true },
  isNow: { type: Boolean, default: false },
  canSpeak: { type: Boolean, default: false },
});

const { t } = useI18n();
const { mark, words } = useLiveAssist();

const sentences = computed(() =>
  props.isNow && props.canSpeak
    ? props.view.card.say.filter(({ step }) => step === props.step.id)
    : []
);

const tick = done =>
  mark(props.view, { card: props.view.card.id, step: props.step.id, done });
</script>

<template>
  <li
    data-test-id="live-assist-step"
    class="flex flex-col gap-1"
    :aria-current="isNow ? 'step' : undefined"
  >
    <label class="flex items-start gap-2 py-1 text-sm cursor-pointer">
      <Checkbox
        class="flex-shrink-0 mt-0.5"
        :model-value="step.done"
        :disabled="!canSpeak"
        @update:model-value="tick"
      />
      <span
        class="min-w-0"
        :class="isNow ? 'font-medium text-n-slate-12' : 'text-n-slate-11'"
      >
        {{ words(step.text) }}
        <span
          v-if="step.optional && !step.done"
          class="text-xs font-normal text-n-slate-11"
        >
          {{ `· ${t('LIVE_ASSIST.STEPS.OPTIONAL')}` }}
        </span>
      </span>
    </label>
    <LiveAssistSentence
      v-for="(say, index) in sentences"
      :key="index"
      class="ms-6"
      :view="view"
      :text="say.text"
      :is-fitted="isFitted(view, say.text)"
    />
  </li>
</template>
