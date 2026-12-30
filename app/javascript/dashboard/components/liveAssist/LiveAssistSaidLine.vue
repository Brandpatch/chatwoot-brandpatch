<script setup>
// [brandpatch] One sentence that the customer said in a call, and what it means.
import { useLiveAssistTranslation } from 'dashboard/composables/useLiveAssistTranslation';
import { customerLanguage } from 'dashboard/helper/liveAssistView';

const props = defineProps({
  view: { type: Object, required: true },
  said: { type: Object, required: true },
});

const { own, translation } = useLiveAssistTranslation(() => ({
  view: props.view,
  id: props.said.id,
  text: props.said.text,
}));
</script>

<template>
  <li data-test-id="live-assist-said-line" class="break-words">
    <p class="mb-0 text-xs text-n-slate-11" :lang="customerLanguage(view)">
      {{ said.text }}
    </p>
    <p v-if="translation" class="mb-0 text-sm text-n-slate-12" :lang="own">
      {{ translation }}
    </p>
  </li>
</template>
