import { computed } from 'vue';
import { useMapGetter } from 'dashboard/composables/store';
import { useUISettings } from 'dashboard/composables/useUISettings';
import {
  getEffectiveChannelType,
  removeSignature,
} from 'dashboard/helper/editorHelper';

/**
 * [brandpatch] What the agent wrote in the reply box, apart from the signature
 * that goes under it.
 * @param {Function} message - Gives the text of the box.
 */
export function useLiveAssistReply(message) {
  const { fetchSignatureFlagFromUISettings } = useUISettings();
  const currentChat = useMapGetter('getSelectedChat');
  const getInbox = useMapGetter('inboxes/getInbox');
  const messageSignature = useMapGetter('getMessageSignature');

  const written = computed(() => {
    const { channel_type: channelType, medium } = getInbox.value(
      currentChat.value.inbox_id
    );
    // Without it, a text that ends like the signature is only a text.
    const isSigned = fetchSignatureFlagFromUISettings(channelType);
    const text = isSigned
      ? removeSignature(
          message(),
          messageSignature.value || '',
          getEffectiveChannelType(channelType, medium)
        )
      : message();
    // The spaces and the empty lines before the signature are not of the text.
    return text.replace(/(\\\n|\s)+$/, '');
  });

  return {
    written,
    // The same message with another text over the signature.
    withText: text => text + message().slice(written.value.length),
  };
}
