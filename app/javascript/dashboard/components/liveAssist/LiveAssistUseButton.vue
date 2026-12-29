<script setup>
// [brandpatch] Puts a sentence of the live assistant in the reply box, where the
// agent reads it, changes it and sends it.
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useTimeoutFn } from '@vueuse/core';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import Button from 'dashboard/components-next/button/Button.vue';

const props = defineProps({
  view: { type: Object, required: true },
  text: { type: String, required: true },
});

const { t } = useI18n();
const { insert } = useLiveAssist();

const isUsed = ref(false);
const { start } = useTimeoutFn(
  () => {
    isUsed.value = false;
  },
  2500,
  { immediate: false }
);

// The next sentence takes the place of this one in the same button.
watch(
  () => props.text,
  () => {
    isUsed.value = false;
  }
);

const use = () => {
  if (isUsed.value || !insert(props.view, props.text)) return;
  isUsed.value = true;
  start();
};
</script>

<template>
  <Button
    data-test-id="live-assist-use"
    class="flex-shrink-0"
    :icon="isUsed ? 'i-lucide-check' : ''"
    :label="isUsed ? t('LIVE_ASSIST.USED') : t('LIVE_ASSIST.USE')"
    :title="text"
    @click="use"
  />
</template>
