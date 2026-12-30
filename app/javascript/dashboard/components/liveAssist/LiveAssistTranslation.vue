<script setup>
// [brandpatch] What the customer wrote, in the language of the agent: under it, and
// inside its bubble.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useLiveAssistTranslation } from 'dashboard/composables/useLiveAssistTranslation';
import { useInsideMessages } from 'dashboard/composables/useMessagesBottom';
import FormattedContent from 'dashboard/components-next/message/bubbles/Text/FormattedContent.vue';
import { useMessageContext } from 'dashboard/components-next/message/provider.js';

const { t } = useI18n();
const { chatView } = useLiveAssist();
const { id, conversationId, content, contentAttributes } = useMessageContext();

const isShown = computed(
  () =>
    chatView.value?.conversationId === conversationId.value &&
    !contentAttributes.value?.deleted
);
const { own, translation } = useLiveAssistTranslation(() => ({
  view: isShown.value ? chatView.value : null,
  id: id.value,
  text: content.value,
}));

useInsideMessages(translation);
</script>

<template>
  <div
    v-if="translation"
    data-test-id="live-assist-translation"
    class="flex flex-col pt-2 -mt-1 border-t border-n-slate-6"
  >
    <span class="text-xs text-n-slate-11">
      {{
        own === 'en'
          ? t('LIVE_ASSIST.IN_LANGUAGE.EN')
          : t('LIVE_ASSIST.IN_LANGUAGE.ES')
      }}
    </span>
    <FormattedContent :content="translation" :lang="own" />
  </div>
  <template v-else />
</template>
