import { nextTick, watch } from 'vue';
import { useElementSize } from '@vueuse/core';

// [brandpatch] Whoever was reading the last message of the open conversation goes
// on reading it when the live assistant takes room from the list or adds to it.

const messagesPanel = () => document.querySelector('.conversation-panel');
const hiddenBelow = ({ scrollHeight, clientHeight, scrollTop }) =>
  scrollHeight - clientHeight - scrollTop;

/**
 * For what is under the messages: they lose at the bottom the room that it takes.
 * @param {Ref<HTMLElement>} element
 */
export function useUnderMessages(element) {
  const { height } = useElementSize(element, undefined, { box: 'border-box' });
  watch(height, (now, before) => {
    const messages = messagesPanel();
    if (!messages) return;
    const below = hiddenBelow(messages);
    if (below <= now - before + 1) messages.scrollTop += below;
  });
}

/**
 * For what is inside a message. Several can grow at once, and what is under them
 * too, so where the agent was is asked at once, before anything is drawn.
 * @param {Function|Ref} source - Changes when the message gets taller.
 */
export function useInsideMessages(source) {
  watch(
    source,
    async () => {
      const messages = messagesPanel();
      if (!messages || hiddenBelow(messages) > 1) return;
      // This is before Vue knows that it has something to draw, and then there is
      // nothing to wait for yet.
      await Promise.resolve();
      await nextTick();
      messages.scrollTop = messages.scrollHeight;
    },
    { flush: 'sync' }
  );
}
