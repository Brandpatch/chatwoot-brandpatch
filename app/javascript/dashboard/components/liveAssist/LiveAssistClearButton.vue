<script setup>
// [brandpatch] Under the reply box: asks how to say what is written so that the
// customer understands it. `LiveAssistClear` shows the answer over the editor.
import { computed, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useElementSize } from '@vueuse/core';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useLiveAssistClear } from 'dashboard/composables/useLiveAssistClear';
import { useLiveAssistReply } from 'dashboard/composables/useLiveAssistReply';
import { customerLanguage } from 'dashboard/helper/liveAssistView';
import Button from 'dashboard/components-next/button/Button.vue';

const props = defineProps({
  message: { type: String, default: '' },
});

// What the button takes with its words.
const ROOM_FOR_LABEL = 160;

const { t } = useI18n();
const { me, chatView, callView, openConversationId } = useLiveAssist();
const { canClear, draft, ask } = useLiveAssistClear('reply');
const { written } = useLiveAssistReply(() => props.message);

// On the phone it is the one of the call: its conversation may have nothing
// written. Until it is known there is no button: the wrong one would go to the
// customer.
const language = computed(() => {
  const call = callView.value;
  const isCallOpen = call && call.conversationId === openConversationId.value;
  const view = isCallOpen ? call : chatView.value;
  return view && customerLanguage(view);
});

const isShown = computed(
  () => canClear.value && me.value.chats && !!language.value && !!written.value
);

// How many buttons are at its side depends on the inbox.
const room = useTemplateRef('room');
const { width } = useElementSize(room);
const hasLabel = computed(() => width.value >= ROOM_FOR_LABEL);
const label = computed(() => t('LIVE_ASSIST.CLEAR.BUTTON'));

const askForWritten = () => {
  if (draft.value.isAsking) return;
  ask(written.value, language.value);
};
</script>

<template>
  <div
    v-if="isShown"
    ref="room"
    data-live-assist-clear
    class="flex flex-1 min-w-8 ms-2"
  >
    <Button
      v-tooltip.top-end="hasLabel ? '' : label"
      data-test-id="live-assist-clear-button"
      type="button"
      faded
      sm
      class="flex-shrink-0"
      icon="i-lucide-wand-sparkles"
      :label="hasLabel ? label : ''"
      :aria-label="label"
      :aria-disabled="draft.isAsking"
      @click="askForWritten"
    />
  </div>
  <template v-else />
</template>
