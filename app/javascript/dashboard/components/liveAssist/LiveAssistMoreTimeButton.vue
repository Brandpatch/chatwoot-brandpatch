<script setup>
// [brandpatch] The button that opens the minutes to ask the customer for.
import { useI18n } from 'vue-i18n';
import Button from 'dashboard/components-next/button/Button.vue';
import LiveAssistMoreTime from './LiveAssistMoreTime.vue';
import LiveAssistPopover from './LiveAssistPopover.vue';

defineProps({
  view: { type: Object, required: true },
  hasLabel: { type: Boolean, default: false },
});

const { t } = useI18n();
</script>

<template>
  <LiveAssistPopover disable-mobile-view>
    <template #default="{ isOpen }">
      <Button
        v-tooltip.top="hasLabel ? '' : t('LIVE_ASSIST.MORE_TIME')"
        data-test-id="live-assist-more-time"
        faded
        slate
        :size="hasLabel ? 'xs' : 'sm'"
        :icon="hasLabel ? '' : 'i-lucide-alarm-clock-plus'"
        :label="hasLabel ? t('LIVE_ASSIST.MORE_TIME') : ''"
        :aria-label="t('LIVE_ASSIST.MORE_TIME')"
        :aria-expanded="isOpen"
      />
    </template>
    <template #content="{ hide }">
      <LiveAssistMoreTime
        :view="view"
        is-stacked
        class="p-3 max-w-80"
        @asked="hide"
      />
    </template>
  </LiveAssistPopover>
</template>
