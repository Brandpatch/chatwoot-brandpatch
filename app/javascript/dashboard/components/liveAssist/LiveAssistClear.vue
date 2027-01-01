<script setup>
// [brandpatch] Over the editor of the reply box: how the customer gets what the
// agent wrote, and what it means. The agent puts it in its place or not, and
// sends it: nothing here does.
import { computed, onBeforeUnmount, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useEventListener } from '@vueuse/core';
import { useJustMoved } from 'dashboard/composables/useJustMoved';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useLiveAssistClear } from 'dashboard/composables/useLiveAssistClear';
import { useLiveAssistReply } from 'dashboard/composables/useLiveAssistReply';
import { useUnderMessages } from 'dashboard/composables/useMessagesBottom';
import MessageFormatter from 'shared/helpers/MessageFormatter';
import Button from 'dashboard/components-next/button/Button.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';
import LiveAssistLanguages from './LiveAssistLanguages.vue';

const props = defineProps({
  conversationId: { type: Number, default: null },
  message: { type: String, default: '' },
});

// With the whole text of the box. The agent goes on in the editor.
const emit = defineEmits(['write']);

const { t } = useI18n();
const { isAvailable, setWriting } = useLiveAssist();
const { own, draft, problem, begin, ask } = useLiveAssistClear('reply');
const { written, withText } = useLiveAssistReply(() => props.message);

// What is suggested over the box does not change once they have begun to write.
watch(
  () => isAvailable.value && !!written.value,
  isWriting => setWriting(isWriting),
  { immediate: true }
);

const title = computed(
  () =>
    ({
      es: t('LIVE_ASSIST.CLEAR.RESULT.ES'),
      en: t('LIVE_ASSIST.CLEAR.RESULT.EN'),
      pt: t('LIVE_ASSIST.CLEAR.RESULT.PT'),
    })[draft.value.answer.to]
);

// Only for what is written now. As soon as the agent writes something else or
// sends it, it is of no use. In its place, it can be taken back for as long as it
// is there whole, also with more written around it.
const isShown = computed(() => {
  const { to, isPut, answer, text } = draft.value;
  if (!to) return false;
  return (
    written.value === text ||
    (isPut && written.value.includes(answer.text.trimEnd()))
  );
});
watch(isShown, isStill => {
  if (!isStill) begin();
});
watch(
  () => props.conversationId,
  () => begin()
);
onBeforeUnmount(() => {
  begin();
  setWriting(false);
});

// All of them take the focus to the editor, where the Enter that is still down
// after pressing one would send the message.
let isHeld = false;
useEventListener(
  document,
  'keydown',
  event => {
    if (event.key !== 'Enter') return;
    if (!event.repeat) isHeld = false;
    if (!isHeld) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  },
  { capture: true }
);

const put = () => {
  if (draft.value.isAsking) return;
  isHeld = true;
  draft.value.isPut = true;
  emit('write', withText(draft.value.answer.text.trimEnd()));
};
const keep = () => {
  isHeld = true;
  begin();
  emit('write', props.message);
};
const goBack = () => {
  isHeld = true;
  const { text, answer } = draft.value;
  const message = withText(
    written.value.replace(answer.text.trimEnd(), () => text)
  );
  begin();
  emit('write', message);
};

const block = useTemplateRef('block');
useUnderMessages(block);

const ignoreIfJustMoved = useJustMoved(() => [
  isShown.value,
  draft.value.isPut,
  !!draft.value.answer,
  problem.value,
]);

const format = text => new MessageFormatter(text).formattedMessage;
</script>

<template>
  <div
    v-if="isShown"
    ref="block"
    data-test-id="live-assist-clear"
    class="flex gap-2 py-3 border-b border-n-weak"
    :class="
      draft.isPut
        ? 'items-center justify-between'
        : [
            'flex-col',
            draft.answer &&
              'max-xl:[&~*]:hidden [@media(max-height:819px)]:[&~*]:hidden',
          ]
    "
    @click.capture="ignoreIfJustMoved"
  >
    <!-- A low or a narrow window has no room for the answer, for the editor and
    for what the customer wrote: the editor waits until the agent decides. -->
    <div
      aria-live="polite"
      :aria-busy="draft.isAsking"
      class="overflow-y-auto text-sm max-h-[25vh] [@media(max-height:819px)]:max-h-[20vh] text-n-slate-11 [&_:is(ul,ol)]:my-1 [&_li]:my-0 [&_p]:mb-1"
      :class="{ 'opacity-60': draft.isAsking }"
    >
      <span v-if="draft.isPut" class="flex items-center gap-1">
        <Icon icon="i-lucide-check" class="flex-shrink-0 size-4" />
        {{ t('LIVE_ASSIST.USED') }}
      </span>
      <template v-else-if="draft.answer">
        <span class="block text-xs">{{ title }}</span>
        <span
          v-dompurify-html="format(draft.answer.text)"
          data-test-id="live-assist-clear-text"
          class="prose prose-bubble"
          :lang="draft.answer.to"
        />
        <template v-if="draft.answer.means">
          <span class="block mt-2 text-xs">
            {{ t('LIVE_ASSIST.CLEAR.MEANS') }}
          </span>
          <span
            v-dompurify-html="format(draft.answer.means)"
            data-test-id="live-assist-clear-means"
            class="prose prose-bubble"
            :lang="own"
          />
        </template>
      </template>
      <template v-else>
        {{ problem || t('LIVE_ASSIST.CLEAR.ASKING') }}
      </template>
    </div>
    <Button
      v-if="draft.isPut"
      data-test-id="live-assist-clear-back"
      type="button"
      faded
      slate
      sm
      class="flex-shrink-0"
      :label="t('LIVE_ASSIST.CLEAR.BACK')"
      @click="goBack"
    />
    <div v-else class="flex flex-wrap items-center gap-2">
      <Button
        v-if="draft.answer"
        data-test-id="live-assist-clear-put"
        type="button"
        sm
        class="aria-disabled:opacity-50"
        :label="t('LIVE_ASSIST.CLEAR.PUT')"
        :aria-disabled="draft.isAsking"
        @click="put"
      />
      <Button
        data-test-id="live-assist-clear-keep"
        type="button"
        faded
        slate
        sm
        :label="t('LIVE_ASSIST.CLEAR.KEEP')"
        @click="keep"
      />
      <LiveAssistLanguages
        class="ms-auto"
        :to="draft.to"
        @choose="ask(draft.text, $event)"
      />
    </div>
  </div>
  <template v-else />
</template>
