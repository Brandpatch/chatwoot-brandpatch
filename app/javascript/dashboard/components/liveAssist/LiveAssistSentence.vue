<script setup>
// [brandpatch] A sentence for the customer, inside the section of the live
// assistant: written with a button in a chat, read aloud or copied in a call.
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useTimeoutFn } from '@vueuse/core';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import Button from 'dashboard/components-next/button/Button.vue';
import LiveAssistFitted from './LiveAssistFitted.vue';
import LiveAssistUseButton from './LiveAssistUseButton.vue';

const props = defineProps({
  view: { type: Object, required: true },
  text: { type: Object, required: true },
  isFitted: { type: Boolean, default: false },
});

const { t } = useI18n();
const { use, copy, own, sentence, meaning } = useLiveAssist();

const isCall = computed(() => props.view.kind === 'call');
const say = computed(() => sentence(props.view, props.text));

// Said only when it is not the language of the agent, with what it means.
const note = computed(() => {
  const names = {
    es: t('LIVE_ASSIST.IN_LANGUAGE.ES'),
    en: t('LIVE_ASSIST.IN_LANGUAGE.EN'),
    pt: t('LIVE_ASSIST.IN_LANGUAGE.PT'),
  };
  const { language } = props.view;
  const text = meaning(props.view, props.text);
  return [
    language !== own.value && names[language],
    text && t('LIVE_ASSIST.MEANS', { text }),
  ]
    .filter(Boolean)
    .join(' · ');
});

const isCopied = ref(false);
const { start } = useTimeoutFn(
  () => {
    isCopied.value = false;
  },
  2500,
  { immediate: false }
);
const copySentence = async () => {
  use(props.view);
  isCopied.value = await copy(say.value);
  start();
};
</script>

<template>
  <div
    class="flex flex-wrap items-end justify-end gap-2 p-2 rounded-lg bg-n-alpha-2"
  >
    <p
      data-test-id="live-assist-sentence"
      class="flex-1 mb-0 text-sm break-words basis-40 text-n-slate-12"
      :lang="view.language"
    >
      <LiveAssistFitted v-if="isFitted" />
      {{ say }}
      <span
        v-if="note"
        data-test-id="live-assist-sentence-note"
        class="block text-xs text-n-slate-11"
        :lang="own"
      >
        {{ note }}
      </span>
    </p>
    <!-- The blue one is over the reply box: only one thing comes next. -->
    <LiveAssistUseButton
      v-if="!isCall"
      :view="view"
      :text="say"
      faded
      slate
      xs
    />
    <Button
      v-else
      data-test-id="live-assist-copy"
      faded
      slate
      xs
      class="flex-shrink-0"
      :icon="isCopied ? 'i-lucide-check' : 'i-lucide-copy'"
      :label="isCopied ? t('LIVE_ASSIST.COPIED') : t('LIVE_ASSIST.COPY')"
      @click="copySentence"
    />
  </div>
</template>
