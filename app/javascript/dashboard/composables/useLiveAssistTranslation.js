import { computed, watch } from 'vue';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { customerLanguage } from 'dashboard/helper/liveAssistView';
import {
  keyOf,
  useLiveAssistTranslationStore,
} from 'dashboard/stores/liveAssistTranslation';

/**
 * [brandpatch] What a customer writes or says, in the language of the agent.
 * @param {Function} [source] - Gives `{ view, id, text }`: one message, and the
 *   chat or the call it is in, or nothing instead of it while it is not wanted.
 */
export function useLiveAssistTranslation(source = () => ({})) {
  const { me, own, chatView } = useLiveAssist();
  const store = useLiveAssistTranslationStore();

  // A service of before this, or without a way to translate, does not say it.
  const isForeign = view =>
    !!me.value?.language && !!view && customerLanguage(view) !== own.value;

  // As a text: each answer of the service brings new objects with the same.
  const wanted = computed(() => {
    const { view, id, text } = source();
    const isOff = view?.kind === 'chat' && store.isOff;
    if (!isForeign(view) || isOff || !text) return '';
    return keyOf({ view: view.id, id, text, to: own.value });
  });

  watch(
    wanted,
    (key, _before, onCleanup) => {
      if (!key) return;
      store.want(key);
      onCleanup(() => store.leave(key));
    },
    { immediate: true }
  );

  return {
    own,
    isForeign,
    translation: computed(() => store.texts[wanted.value] ?? ''),
    // Only what is written in the chat can be turned off.
    canTurnOff: computed(() => isForeign(chatView.value)),
    isOff: computed(() => store.isOff),
    toggle: () => {
      store.isOff = !store.isOff;
    },
  };
}
