import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAlert } from 'dashboard/composables';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { urgentOf } from 'dashboard/helper/liveAssist';
import { useCallsStore } from 'dashboard/stores/calls';
import { useLiveAssistAdviceStore } from 'dashboard/stores/liveAssistAdvice';

/**
 * [brandpatch] The advice of the supervisors for the components of the live
 * assistant: the only thing they use of it.
 */
export function useLiveAssistAdvice() {
  const { t } = useI18n();
  const { clocks } = useLiveAssist();
  const callsStore = useCallsStore();
  const advice = useLiveAssistAdviceStore();

  const isBusy = computed(
    () =>
      callsStore.hasActiveCall ||
      callsStore.hasIncomingCall ||
      !!urgentOf(clocks.value).state
  );
  const whatIsNew = computed(() => {
    const count = advice.unread.length;
    if (!count) return '';
    const { by: name } = advice.unread[0];
    return t('LIVE_ASSIST.ADVICE.NEW', { count, name }, count);
  });
  // It can wait, and a customer cannot.
  const news = computed(() => (isBusy.value ? '' : whatIsNew.value));

  // One that is read has a line to answer only when it is asked for.
  const isWriting = ({ id, readAt }) =>
    !readAt || advice.drafts[id] !== undefined;
  const writtenOf = ({ id, answer }) => advice.drafts[id] ?? answer ?? '';
  const write = ({ id }, text) => {
    advice.drafts[id] = text;
  };

  const save = async ({ id }, answer) => {
    try {
      await advice.save(id, answer);
      if (answer) useAlert(t('LIVE_ASSIST.ADVICE.ANSWER_SENT'));
    } catch ({ status }) {
      useAlert(
        status === 404
          ? t('LIVE_ASSIST.ADVICE.GONE')
          : t('LIVE_ASSIST.ADVICE.SAVE_ERROR')
      );
    }
  };

  return {
    items: computed(() => advice.items),
    whatIsNew,
    news,
    isOpen: computed(() => advice.isOpen),
    open: () => {
      advice.isOpen = true;
    },
    close: () => {
      advice.isOpen = false;
    },
    isWriting,
    isSaving: ({ id }) => !!advice.saving[id],
    writtenOf,
    write,
    save,
  };
}
