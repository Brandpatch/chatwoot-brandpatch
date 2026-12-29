<script setup>
// [brandpatch] A dialog of the live assistant, which asks for what it shows each
// time it opens.
import { ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import Button from 'dashboard/components-next/button/Button.vue';
import Dialog from 'dashboard/components-next/dialog/Dialog.vue';
import Spinner from 'dashboard/components-next/spinner/Spinner.vue';

const props = defineProps({
  title: { type: String, required: true },
  description: { type: String, default: '' },
  // Resolves with what was loaded, or with null.
  load: { type: Function, required: true },
});

const { t } = useI18n();

const dialog = useTemplateRef('dialog');
const isLoading = ref(false);
const content = defineModel({ type: Object, default: null });

const start = async () => {
  isLoading.value = true;
  content.value = await props.load();
  isLoading.value = false;
};

const open = () => {
  dialog.value.open();
  start();
};

defineExpose({ open });
</script>

<template>
  <Dialog
    ref="dialog"
    :title="title"
    :description="description"
    width="2xl"
    :show-confirm-button="false"
    :cancel-button-label="t('LIVE_ASSIST.CLOSE')"
  >
    <div class="flex flex-col gap-4 overflow-y-auto max-h-[60vh]">
      <Spinner v-if="isLoading" class="self-center text-n-slate-11" />
      <slot v-else-if="content" :content="content" />
      <div
        v-else
        data-test-id="live-assist-not-loaded"
        class="flex items-center gap-2 text-sm text-n-slate-11"
      >
        {{ t('LIVE_ASSIST.NOT_LOADED') }}
        <Button
          type="button"
          ghost
          sm
          :label="t('LIVE_ASSIST.RETRY')"
          @click="start"
        />
      </div>
    </div>
  </Dialog>
</template>
