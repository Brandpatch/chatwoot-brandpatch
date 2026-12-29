<script setup>
// [brandpatch] In a small window neither the list of conversations nor the menu are
// on the screen while a chat is open: this says that other customers wait too
// long, and opens the list of who.
import { useI18n } from 'vue-i18n';
import { CLOCK_LOOKS } from 'dashboard/helper/liveAssistView';
import Button from 'dashboard/components-next/button/Button.vue';
import LiveAssistPopover from './LiveAssistPopover.vue';
import LiveAssistWaiting from './LiveAssistWaiting.vue';

defineProps({
  // `soon` or `late`, and how many are so.
  state: { type: String, required: true },
  count: { type: Number, required: true },
  title: { type: String, required: true },
});

const { t } = useI18n();
</script>

<template>
  <LiveAssistPopover disable-mobile-view>
    <template #default="{ isOpen }">
      <Button
        data-test-id="live-assist-others"
        :color="state === 'late' ? 'ruby' : 'amber'"
        faded
        xs
        :icon="CLOCK_LOOKS[state].icon"
        :label="String(count)"
        :title="title"
        :aria-label="`${title}. ${t('LIVE_ASSIST.WHO_WAITS')}`"
        :aria-expanded="isOpen"
      />
    </template>
    <template #content="{ hide }">
      <LiveAssistWaiting @leave="hide" />
    </template>
  </LiveAssistPopover>
</template>
