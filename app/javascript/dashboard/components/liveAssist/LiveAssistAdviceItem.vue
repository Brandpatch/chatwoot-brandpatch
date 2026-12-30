<script setup>
// [brandpatch] One advice of a supervisor, with one line to answer and one button:
// «Got it», or «Send» as soon as something is written.
import { computed, nextTick, useId, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useJustMoved } from 'dashboard/composables/useJustMoved';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useLiveAssistAdvice } from 'dashboard/composables/useLiveAssistAdvice';
import { useLocale } from 'shared/composables/useLocale';
import Button from 'dashboard/components-next/button/Button.vue';

const props = defineProps({
  advice: { type: Object, required: true },
});

// As many characters as the service takes.
const LONGEST_ANSWER = 200;

const { t } = useI18n();
const { resolvedLocale } = useLocale();
const { goTo, uncoverReply, words } = useLiveAssist();
const { isWriting, isSaving, writtenOf, write, save, close } =
  useLiveAssistAdvice();

const textId = useId();
const line = useTemplateRef('line');
const reply = useTemplateRef('reply');

const isNew = computed(() => !props.advice.readAt);
const written = computed({
  get: () => writtenOf(props.advice),
  set: text => write(props.advice, text),
});
const answer = computed(() => written.value.trim());
// A text that is pasted is cut there, and nothing else says it.
const limit = computed(() =>
  written.value.length < LONGEST_ANSWER
    ? ''
    : t('LIVE_ASSIST.ADVICE.LONGEST', { count: LONGEST_ANSWER })
);

const when = computed(() =>
  new Intl.DateTimeFormat(resolvedLocale.value, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(props.advice.at)
);

const press = async () => {
  if (isSaving(props.advice)) return;
  await save(props.advice, answer.value);
  await nextTick();
  // The button may have gone with the line, and the focus with it to nowhere.
  if (document.activeElement === document.body) reply.value?.$el.focus();
};

const send = ({ repeat, isComposing }) => {
  if (answer.value && !repeat && !isComposing) press();
};

const startReply = async () => {
  written.value = props.advice.answer ?? '';
  await nextTick();
  line.value.focus();
};

const goToConversation = () => {
  close();
  uncoverReply();
  goTo(props.advice.conversation);
};

// The focus goes from «Got it» to «Answer», and a second Enter is not for it.
const ignoreIfJustMoved = useJustMoved(() => isWriting(props.advice));
</script>

<template>
  <li
    data-test-id="live-assist-advice"
    class="flex flex-col gap-1.5 py-4 text-sm first:pt-0 last:pb-1"
    @click.capture="ignoreIfJustMoved"
  >
    <div class="flex items-baseline justify-between gap-3">
      <p class="flex flex-wrap min-w-0 mb-0 gap-x-2 text-n-slate-11">
        <span class="font-medium break-words text-n-slate-12">
          {{ advice.by }}
        </span>
        <span class="tabular-nums">{{ when }}</span>
      </p>
      <Button
        v-if="advice.conversation"
        data-test-id="live-assist-advice-conversation"
        type="button"
        link
        sm
        class="flex-shrink-0"
        :label="
          advice.kind === 'call'
            ? t('LIVE_ASSIST.ADVICE.OPEN_CALL', { id: advice.conversation })
            : t('LIVE_ASSIST.ADVICE.OPEN_CHAT', { id: advice.conversation })
        "
        :aria-describedby="textId"
        @click="goToConversation"
      />
    </div>
    <p class="mb-0 text-n-slate-11">
      {{ t('LIVE_ASSIST.ADVICE.ABOUT', { about: words(advice.about) }) }}
    </p>
    <p
      :id="textId"
      class="mb-0 break-words whitespace-pre-line text-n-slate-12"
    >
      {{ advice.text }}
    </p>
    <p v-if="advice.answer" class="mb-0 break-words text-n-slate-12">
      <span class="font-medium">
        {{ t('LIVE_ASSIST.ADVICE.YOU_ANSWERED') }}
      </span>
      {{ advice.answer }}
    </p>
    <div class="flex flex-wrap gap-2 mt-1">
      <template v-if="isWriting(advice)">
        <input
          ref="line"
          v-model="written"
          type="text"
          class="flex-1 h-8 min-w-0 px-3 py-0 !mb-0 text-sm border-0 rounded-lg reset-base basis-48 outline outline-1 -outline-offset-1 outline-n-weak hover:outline-n-slate-6 focus:outline-n-brand bg-n-alpha-black2 text-n-slate-12 placeholder:text-n-slate-10"
          :maxlength="LONGEST_ANSWER"
          :readonly="isSaving(advice)"
          :placeholder="t('LIVE_ASSIST.ADVICE.ANSWER')"
          :aria-label="t('LIVE_ASSIST.ADVICE.ANSWER')"
          :aria-describedby="textId"
          @keydown.enter.prevent="send"
        />
        <Button
          data-test-id="live-assist-advice-save"
          type="button"
          sm
          class="flex-shrink-0 min-w-24 aria-disabled:opacity-50"
          :label="
            isNew && !answer
              ? t('LIVE_ASSIST.ADVICE.GOT_IT')
              : t('LIVE_ASSIST.ADVICE.SEND')
          "
          :aria-describedby="textId"
          :disabled="!isNew && !answer"
          :aria-disabled="isSaving(advice)"
          @click="press"
        />
        <!-- There before it says something, or it would not be read out. -->
        <p
          role="status"
          class="w-full mb-0 text-xs text-n-slate-11 empty:sr-only"
        >
          {{ limit }}
        </p>
      </template>
      <Button
        v-else
        ref="reply"
        data-test-id="live-assist-advice-reply"
        type="button"
        faded
        slate
        sm
        :label="
          advice.answer
            ? t('LIVE_ASSIST.ADVICE.CHANGE_ANSWER')
            : t('LIVE_ASSIST.ADVICE.REPLY')
        "
        :aria-describedby="textId"
        @click="startReply"
      />
    </div>
  </li>
</template>
