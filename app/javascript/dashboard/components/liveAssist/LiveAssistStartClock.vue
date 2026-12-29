<script setup>
// [brandpatch] A clock that the agent starts, for what they said in another way.
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import Button from 'dashboard/components-next/button/Button.vue';
import LiveAssistPopover from './LiveAssistPopover.vue';

const props = defineProps({
  view: { type: Object, required: true },
});

const MINUTES = [2, 3, 5, 10];

const { t } = useI18n();
const { mark } = useLiveAssist();

const start = minutes => mark(props.view, { timer: 'start', minutes });
</script>

<template>
  <LiveAssistPopover align="start" disable-mobile-view>
    <template #default="{ isOpen }">
      <Button
        data-test-id="live-assist-start-clock"
        ghost
        slate
        xs
        icon="i-lucide-alarm-clock"
        :label="t('LIVE_ASSIST.CLOCK.START')"
        :aria-expanded="isOpen"
      />
    </template>
    <template #content="{ hide }">
      <div class="flex gap-1 p-3">
        <Button
          v-for="minutes in MINUTES"
          :key="minutes"
          data-test-id="live-assist-start-minutes"
          faded
          slate
          xs
          :label="t('LIVE_ASSIST.MINUTES', { minutes })"
          :aria-label="t('LIVE_ASSIST.CLOCK.START_MINUTES', { minutes })"
          @click="
            start(minutes);
            hide();
          "
        />
      </div>
    </template>
  </LiveAssistPopover>
</template>
