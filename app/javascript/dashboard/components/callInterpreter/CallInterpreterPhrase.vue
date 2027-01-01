<script setup>
// [brandpatch] What the agent reads aloud in English: each sentence with how it
// sounds right under it, and what all of it means for who asks.
import { computed, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { sentencesOf } from 'dashboard/helper/callInterpreter/phrase';
import Button from 'dashboard/components-next/button/Button.vue';

const props = defineProps({
  say: { type: String, required: true },
  sounds: { type: String, default: '' },
  means: { type: String, default: '' },
});

const { t } = useI18n();
const { own } = useLiveAssist();
const meaningId = useId();
const isMeaningOpen = ref(false);

const sentences = computed(() =>
  sentencesOf({ say: props.say, sounds: props.sounds })
);

// Who works in English reads it as it is.
const isForeign = computed(() => own.value !== 'en');
</script>

<template>
  <div class="flex flex-col gap-2">
    <div
      class="flex flex-col gap-2 p-3 rounded-lg bg-n-alpha-2 [@media(max-height:700px)]:gap-1 [@media(max-height:700px)]:p-2"
      data-test-id="call-interpreter-phrase"
    >
      <p
        v-for="(sentence, index) in sentences"
        :key="index"
        class="mb-0 text-sm font-medium break-words text-n-slate-12 [@media(max-height:700px)]:leading-tight"
        lang="en"
      >
        {{ sentence.say }}
        <span
          v-if="isForeign && sentence.sounds"
          class="block font-normal text-n-blue-11"
          lang="es"
          :aria-label="`${t('CALL_INTERPRETER.SOUNDS')} ${sentence.sounds}`"
        >
          {{ sentence.sounds }}
        </span>
      </p>
    </div>
    <template v-if="isForeign && means">
      <Button
        data-test-id="call-interpreter-meaning"
        link
        slate
        xs
        class="self-start"
        :icon="isMeaningOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
        :label="t('CALL_INTERPRETER.WHAT_IT_MEANS')"
        :aria-expanded="isMeaningOpen"
        :aria-controls="meaningId"
        @click="isMeaningOpen = !isMeaningOpen"
      />
      <p
        v-show="isMeaningOpen"
        :id="meaningId"
        class="mb-0 text-xs text-n-slate-11"
        lang="es"
      >
        {{ t('CALL_INTERPRETER.MEANS') }} {{ means }}
      </p>
    </template>
  </div>
</template>
