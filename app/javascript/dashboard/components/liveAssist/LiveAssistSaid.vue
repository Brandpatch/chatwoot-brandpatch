<script setup>
// [brandpatch] The last sentences of the customer in a call, for an agent who does
// not speak their language.
import { useId } from 'vue';
import { useI18n } from 'vue-i18n';
import LiveAssistSaidLine from './LiveAssistSaidLine.vue';

defineProps({
  view: { type: Object, required: true },
});

const { t } = useI18n();
const titleId = useId();
</script>

<template>
  <div data-test-id="live-assist-said" class="flex flex-col gap-2">
    <span :id="titleId" class="text-sm font-medium text-n-slate-12">
      {{ t('LIVE_ASSIST.TRANSLATION.SAID') }}
    </span>
    <!-- Always as tall, or all that is under it would move at each sentence. In
    reverse it stays at the last one by itself. It is not read out: a screen reader
    would talk over the customer. -->
    <div
      role="group"
      tabindex="0"
      :aria-labelledby="titleId"
      class="flex flex-col-reverse overflow-y-auto h-40 [@media(max-height:599px)]:h-24 p-2 rounded-lg bg-n-alpha-2 outline-none focus-visible:outline-2 focus-visible:outline-n-brand"
    >
      <ul class="flex flex-col gap-2 mb-auto list-none reset-base">
        <LiveAssistSaidLine
          v-for="said in view.said"
          :key="said.id"
          :view="view"
          :said="said"
        />
      </ul>
    </div>
  </div>
</template>
