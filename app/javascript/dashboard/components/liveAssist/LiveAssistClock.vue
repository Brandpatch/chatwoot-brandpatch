<script setup>
// [brandpatch] The clock of what the customer was told to wait, or of the answer
// they wait for, with a way to ask for more time.
import { computed, toRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useLiveAssistClock } from 'dashboard/composables/useLiveAssistClock';
import { canDismiss } from 'dashboard/helper/liveAssist';
import { CLOCK_LOOKS } from 'dashboard/helper/liveAssistView';
import Button from 'dashboard/components-next/button/Button.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';
import LiveAssistMoreTimeButton from './LiveAssistMoreTimeButton.vue';

const props = defineProps({
  view: { type: Object, required: true },
  canSpeak: { type: Boolean, default: false },
});

const { t } = useI18n();
const { me, mark, words } = useLiveAssist();
const { clock, isOwn, isUrgent, title, time } = useLiveAssistClock(
  toRef(props, 'view')
);

const look = computed(() => CLOCK_LOOKS[clock.value.state]);

const reason = computed(() => {
  const { kind, minutes, vague } = clock.value;
  if (vague) return t('LIVE_ASSIST.CLOCK.VAGUE', { minutes });
  return {
    promise: t('LIVE_ASSIST.CLOCK.PROMISED', { minutes }),
    manual: t('LIVE_ASSIST.CLOCK.SET', { minutes }),
  }[kind];
});

const dismissLabel = computed(
  () =>
    ({
      promise: t('LIVE_ASSIST.CLOCK.NOT_A_WAIT'),
      waiting: t('LIVE_ASSIST.CLOCK.NO_ANSWER_NEEDED'),
      manual: t('LIVE_ASSIST.CLOCK.REMOVE'),
    })[clock.value.kind]
);

const dismiss = () =>
  mark(props.view, { timer: 'dismiss', key: clock.value.key });
</script>

<template>
  <div
    v-if="clock"
    data-test-id="live-assist-clock"
    class="flex flex-col gap-2 p-2 rounded-lg outline outline-1"
    :class="look.surface"
  >
    <div
      class="flex flex-wrap items-center text-sm font-medium gap-x-2"
      :class="look.text"
    >
      <Icon :icon="look.icon" class="flex-shrink-0 size-4" />
      <span class="flex-grow text-n-slate-12">{{ title }}</span>
      <span role="timer" class="text-xs ms-auto tabular-nums">{{ time }}</span>
    </div>
    <p v-if="reason && !isUrgent" class="mb-0 text-xs text-n-slate-11">
      {{ reason }}
    </p>
    <p v-if="clock.advice" class="mb-0 text-sm text-n-slate-12">
      {{ words(clock.advice) }}
    </p>
    <div class="flex flex-wrap items-center gap-1 empty:hidden">
      <LiveAssistMoreTimeButton
        v-if="canSpeak && clock.more.length"
        :view="view"
        has-label
      />
      <Button
        v-if="isOwn && canDismiss(view, me)"
        data-test-id="live-assist-dismiss"
        ghost
        slate
        xs
        :label="dismissLabel"
        @click="dismiss"
      />
    </div>
  </div>
  <template v-else />
</template>
