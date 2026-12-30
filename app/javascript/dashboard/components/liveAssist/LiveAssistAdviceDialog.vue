<script setup>
// [brandpatch] What the supervisors of this agent wrote to them: what is new first,
// and then what is read. There is one for all the screens, and whoever opens it
// says so in the store.
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useJustMoved } from 'dashboard/composables/useJustMoved';
import { useLiveAssistAdvice } from 'dashboard/composables/useLiveAssistAdvice';
import { useCallsStore } from 'dashboard/stores/calls';
import Dialog from 'dashboard/components-next/dialog/Dialog.vue';
import LiveAssistAdviceItem from './LiveAssistAdviceItem.vue';

const { t } = useI18n();
const { items, isOpen, close } = useLiveAssistAdvice();
const callsStore = useCallsStore();

const dialog = useTemplateRef('dialog');
const list = useTemplateRef('list');

// The one of the moment it opened: what is read now stays under the finger.
const order = ref([]);
const shown = computed(() =>
  order.value
    .map(id => items.value.find(item => item.id === id))
    .filter(Boolean)
);

watch(isOpen, async open => {
  if (!open) {
    dialog.value.close();
    return;
  }
  order.value = [...items.value]
    .sort((one, other) => !!one.readAt - !!other.readAt)
    .map(({ id }) => id);
  dialog.value.open();
  await nextTick();
  list.value.focus();
});

// One was withdrawn, and the focus went with it to nowhere.
watch(
  () => shown.value.length,
  count => {
    if (!isOpen.value) return;
    if (!count) close();
    else if (document.activeElement === document.body) list.value.focus();
  },
  { flush: 'post' }
);

// It would be over the button that answers the call. What is written is kept.
watch(
  () => callsStore.calls.length,
  async (count, before) => {
    if (count <= before || !isOpen.value) return;
    close();
    await nextTick();
    // Whoever goes on typing would press the button that opened it.
    document.activeElement.blur();
  }
);

// An answer takes one more line, and what is below moves.
const ignoreIfJustMoved = useJustMoved(() =>
  shown.value.map(({ id, answer }) => [id, answer])
);
</script>

<template>
  <Dialog
    ref="dialog"
    :title="t('LIVE_ASSIST.ADVICE.OWN')"
    width="xl"
    :show-confirm-button="false"
    :cancel-button-label="t('LIVE_ASSIST.CLOSE')"
    @close="close"
  >
    <ul
      ref="list"
      tabindex="-1"
      :aria-label="t('LIVE_ASSIST.ADVICE.OWN')"
      class="flex flex-col p-1 -m-1 overflow-y-auto scroll-py-2 list-none divide-y outline-none max-h-[60vh] divide-n-strong [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-n-brand"
      @click.capture="ignoreIfJustMoved"
    >
      <LiveAssistAdviceItem
        v-for="advice in shown"
        :key="advice.id"
        :advice="advice"
      />
    </ul>
  </Dialog>
</template>
