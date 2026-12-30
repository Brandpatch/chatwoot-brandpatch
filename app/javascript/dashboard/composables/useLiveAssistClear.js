import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import {
  LONGEST_DRAFT,
  useLiveAssistClearStore,
} from 'dashboard/stores/liveAssistClear';

/**
 * [brandpatch] Says what an agent wrote so that the customer understands it, in
 * the language of the customer. It sends nothing: the agent reads it first.
 * @param {'reply'|'call'} place
 */
export function useLiveAssistClear(place) {
  const { t } = useI18n();
  const { isAvailable, me, own } = useLiveAssist();
  const store = useLiveAssistClearStore();
  const draft = computed(() => store[place]);

  // A service of before this, or without a way to do it, does not say it.
  const canClear = computed(() => isAvailable.value && !!me.value.language);

  const problem = computed(() => {
    if (!draft.value.problem) return '';
    const known = {
      409: t('LIVE_ASSIST.CLEAR.UNCLEAR'),
      429: t('LIVE_ASSIST.CLEAR.TOO_MANY'),
      long: t('LIVE_ASSIST.ADVICE.LONGEST', { count: LONGEST_DRAFT }),
    };
    return known[draft.value.problem] ?? t('LIVE_ASSIST.CLEAR.FAILED');
  });

  return {
    own,
    canClear,
    draft,
    problem,
    begin: about => store.begin(place, about),
    ask: (text, to) => store.ask(place, { text, to, from: own.value }),
  };
}
