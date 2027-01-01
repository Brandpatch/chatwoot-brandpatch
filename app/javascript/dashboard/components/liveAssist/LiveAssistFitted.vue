<script setup>
// [brandpatch] A quiet mark before a sentence of the live assistant: of the ones
// that are approved for this moment, it is the one that fits this customer.
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import Icon from 'dashboard/components-next/icon/Icon.vue';

const { t } = useI18n();
const { own } = useLiveAssist();
</script>

<template>
  <!-- Whoever copies the sentence by hand does not take this with it. -->
  <span
    v-tooltip.top="t('LIVE_ASSIST.FITTED')"
    data-test-id="live-assist-fitted"
    class="inline-flex select-none me-0.5 align-[-0.125em] text-n-slate-11"
  >
    <Icon icon="i-lucide-sparkles" class="size-3.5" />
    <span class="sr-only" :lang="own">{{ t('LIVE_ASSIST.FITTED') }}</span>
  </span>
</template>
