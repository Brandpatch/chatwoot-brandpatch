<script setup>
// [brandpatch] In a call: the agent writes what they want to say, and reads aloud
// how to say it. What is here stays for as long as the call goes on.
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useTimeoutFn } from '@vueuse/core';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useLiveAssistClear } from 'dashboard/composables/useLiveAssistClear';
import { LONGEST_DRAFT } from 'dashboard/stores/liveAssistClear';
import { customerLanguage } from 'dashboard/helper/liveAssistView';
import Button from 'dashboard/components-next/button/Button.vue';
import LiveAssistLanguages from './LiveAssistLanguages.vue';

const props = defineProps({
  view: { type: Object, required: true },
});

const { t } = useI18n();
const { copy } = useLiveAssist();
const { own, draft, problem, begin, ask } = useLiveAssistClear('call');
const fieldId = useId();

if (draft.value.about !== props.view.id) begin(props.view.id);

const canAsk = computed(
  () => !!draft.value.text.trim() && !draft.value.isAsking
);
// The agent hears it better than anybody.
const chosen = ref(null);
const askHow = () => {
  if (!canAsk.value) return;
  ask(draft.value.text, chosen.value ?? customerLanguage(props.view));
};
const choose = language => {
  chosen.value = language;
  askHow();
};
// The key that stays down, or that ends a letter with an accent, is not for it.
const onEnter = ({ repeat, isComposing }) => {
  if (!repeat && !isComposing) askHow();
};

// At the end of the column it would be under the widget of the call.
const result = useTemplateRef('result');
watch(
  () => draft.value.answer,
  answer => {
    if (answer) result.value.scrollIntoView({ block: 'center' });
  },
  { flush: 'post' }
);

const isCopied = ref(false);
const { start } = useTimeoutFn(
  () => {
    isCopied.value = false;
  },
  2500,
  { immediate: false }
);
const copyAnswer = async () => {
  isCopied.value = await copy(draft.value.answer.text);
  start();
};
</script>

<template>
  <div data-test-id="live-assist-how" class="flex flex-col gap-2">
    <label :for="fieldId" class="!leading-normal text-n-slate-12">
      {{ t('LIVE_ASSIST.CLEAR.HOW') }}
    </label>
    <div class="flex flex-wrap items-end justify-end gap-2">
      <textarea
        :id="fieldId"
        v-model="draft.text"
        rows="2"
        class="flex-1 !h-auto min-w-0 !px-3 !py-1.5 !mb-0 text-sm resize-none basis-48"
        :maxlength="LONGEST_DRAFT"
        :placeholder="t('LIVE_ASSIST.CLEAR.HOW_HELP')"
        @keydown.enter.exact.prevent="onEnter"
      />
      <Button
        data-test-id="live-assist-how-ask"
        type="button"
        sm
        class="flex-shrink-0 aria-disabled:opacity-50"
        :label="t('LIVE_ASSIST.CLEAR.BUTTON')"
        :aria-disabled="!canAsk"
        @click="askHow"
      />
    </div>
    <!-- There before it says something, or it would not be read out. -->
    <div
      ref="result"
      aria-live="polite"
      :aria-busy="draft.isAsking"
      class="text-sm text-n-slate-11 empty:sr-only"
      :class="{ 'opacity-60': draft.isAsking }"
    >
      <template v-if="draft.answer">
        <p
          data-test-id="live-assist-how-text"
          class="mb-0 text-lg break-words whitespace-pre-line text-n-slate-12"
          :lang="draft.answer.to"
        >
          {{ draft.answer.text }}
        </p>
        <p
          v-if="draft.answer.means"
          data-test-id="live-assist-how-means"
          class="mb-0 text-xs whitespace-pre-line"
          :lang="own"
        >
          {{ t('LIVE_ASSIST.MEANS', { text: draft.answer.means }) }}
        </p>
      </template>
      <template v-else-if="problem">{{ problem }}</template>
      <template v-else-if="draft.isAsking">
        {{ t('LIVE_ASSIST.CLEAR.ASKING') }}
      </template>
    </div>
    <div
      v-if="draft.answer"
      class="flex flex-wrap items-center justify-between gap-2"
    >
      <LiveAssistLanguages size="xs" :to="draft.answer.to" @choose="choose" />
      <Button
        data-test-id="live-assist-how-copy"
        type="button"
        faded
        slate
        xs
        class="ms-auto"
        :icon="isCopied ? 'i-lucide-check' : 'i-lucide-copy'"
        :label="isCopied ? t('LIVE_ASSIST.COPIED') : t('LIVE_ASSIST.COPY')"
        @click="copyAnswer"
      />
    </div>
  </div>
</template>
