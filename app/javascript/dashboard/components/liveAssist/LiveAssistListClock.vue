<script setup>
// [brandpatch] In the list of conversations: how long this customer has to wait,
// beside the time of the conversation, so that no card grows or shrinks for it.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { CLOCK_LOOKS } from 'dashboard/helper/liveAssistView';
import Icon from 'dashboard/components-next/icon/Icon.vue';

const props = defineProps({
  conversationId: { type: Number, required: true },
});

const { t } = useI18n();
const { clockOf } = useLiveAssist();

const clock = computed(() => clockOf(props.conversationId));
const look = computed(() => CLOCK_LOOKS[clock.value.state]);

const title = computed(() => {
  const { state, time } = clock.value;
  return state === 'late'
    ? t('LIVE_ASSIST.WAITED', { time })
    : t('LIVE_ASSIST.LEFT', { time });
});
</script>

<template>
  <span
    v-if="clock"
    data-test-id="live-assist-list-clock"
    class="inline-flex items-center flex-shrink-0 h-4 gap-1 px-1 text-xs font-medium rounded outline outline-1 tabular-nums"
    :class="[look.text, look.surface]"
    :title="title"
  >
    <Icon :icon="look.icon" class="flex-shrink-0 size-3" />
    {{ clock.time }}
  </span>
  <template v-else />
</template>
