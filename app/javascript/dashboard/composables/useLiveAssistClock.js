import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { timerAt } from 'dashboard/helper/liveAssist';

/**
 * [brandpatch] The clock of a view of the live assistant, as it is now.
 * @param {Ref<Object|null>} view
 */
export function useLiveAssistClock(view) {
  const { t } = useI18n();
  const { now, clockOf } = useLiveAssist();

  const clock = computed(() => {
    const timer = view.value?.timer;
    return timer ? { ...timer, ...timerAt(timer, now.value) } : null;
  });

  // An administrator also sees the clocks of others, but does not answer them.
  const isOwn = computed(
    () => !!clock.value && !!clockOf(view.value.conversationId)
  );

  const isUrgent = computed(() =>
    ['soon', 'late'].includes(clock.value?.state)
  );

  const title = computed(() => {
    if (!clock.value) return '';
    const { firstName } = view.value.customer;
    const who = { name: firstName || t('LIVE_ASSIST.YOUR_CUSTOMER') };
    return clock.value.kind === 'waiting'
      ? t('LIVE_ASSIST.CLOCK.ANSWER', who)
      : t('LIVE_ASSIST.CLOCK.BACK', who);
  });

  // The number alone would mean two opposite things: the time that is left and,
  // once late, the time that they have waited.
  const time = computed(() => {
    if (!clock.value) return '';
    return clock.value.state === 'late'
      ? t('LIVE_ASSIST.WAITED', { time: clock.value.time })
      : t('LIVE_ASSIST.LEFT', { time: clock.value.time });
  });

  return { clock, isOwn, isUrgent, title, time };
}
