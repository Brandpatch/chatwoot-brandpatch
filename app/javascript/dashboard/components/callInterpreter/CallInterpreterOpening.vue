<script setup>
// [brandpatch] Before the interpreter speaks the agent asks the customer, with
// their own voice, and marks what they answered.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCallInterpreter } from 'dashboard/composables/useCallInterpreter';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { partsOf } from 'dashboard/helper/callInterpreter/phrase';
import Button from 'dashboard/components-next/button/Button.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';
import LiveAssistSaidLine from 'dashboard/components/liveAssist/LiveAssistSaidLine.vue';
import CallInterpreterPhrase from './CallInterpreterPhrase.vue';

const props = defineProps({
  inWidget: { type: Boolean, default: false },
});

const { t } = useI18n();
const { interpreter, answer, stop } = useCallInterpreter();
const { callView } = useLiveAssist();

const parts = computed(
  () => interpreter.opening && partsOf(interpreter.opening)
);

// In the section it is right below. What they said before is not the answer.
const saidSoFar = () => callView.value?.said ?? [];
const before = new Set(saidSoFar().map(({ id }) => id));
const answered = computed(() =>
  props.inWidget
    ? saidSoFar()
        .filter(({ id }) => !before.has(id))
        .slice(-2)
    : []
);
</script>

<template>
  <div
    class="flex flex-col min-h-0 gap-3 [@media(max-height:700px)]:gap-2"
    data-test-id="call-interpreter-opening"
  >
    <div class="flex items-center flex-shrink-0 gap-2">
      <p
        data-step-focus
        tabindex="-1"
        class="flex-1 mb-0 text-sm font-medium outline-none text-n-slate-12"
      >
        {{
          interpreter.isPauseNeeded
            ? t('CALL_INTERPRETER.PAUSE_FIRST')
            : t('CALL_INTERPRETER.READ_ALOUD')
        }}
      </p>
      <Button
        data-test-id="call-interpreter-cancel"
        ghost
        slate
        xs
        class="flex-shrink-0"
        :label="t('CALL_INTERPRETER.CANCEL')"
        @click="stop"
      />
    </div>
    <!-- In a low window this is what scrolls: the question and the two answers stay
    in sight. Everything is tighter there, so that what is read aloud fits whole. -->
    <div class="flex flex-col gap-3 overflow-y-auto min-h-14">
      <CallInterpreterPhrase
        v-if="parts?.before"
        class="flex-shrink-0"
        v-bind="parts.before"
      />
      <p class="flex-shrink-0 mb-0 text-xs text-n-slate-11">
        {{ t('CALL_INTERPRETER.ASK_HINT') }}
      </p>
      <p
        class="flex items-start flex-shrink-0 gap-2 mb-0 text-xs text-n-slate-11"
      >
        <Icon icon="i-lucide-headphones" class="flex-shrink-0 size-4" />
        {{ t('CALL_INTERPRETER.HEADSET') }}
      </p>
    </div>
    <CallInterpreterPhrase
      v-if="parts"
      data-test-id="call-interpreter-question"
      class="flex-shrink-0"
      v-bind="parts.question"
    />
    <div
      v-if="answered.length"
      class="flex flex-col flex-shrink-0 gap-1 [@media(max-height:700px)]:flex-row [@media(max-height:700px)]:gap-2"
    >
      <span class="flex-shrink-0 text-xs text-n-slate-11">
        {{ t('CALL_INTERPRETER.THEY_SAID') }}
      </span>
      <ul class="flex flex-col min-w-0 gap-1 list-none reset-base">
        <LiveAssistSaidLine
          v-for="said in answered"
          :key="said.id"
          :view="callView"
          :said="said"
        />
      </ul>
    </div>
    <!-- One under the other when the two do not fit whole. -->
    <div class="flex flex-wrap flex-shrink-0 gap-2">
      <Button
        data-test-id="call-interpreter-yes"
        teal
        icon="i-lucide-check"
        class="flex-1 basis-36 [@media(max-height:700px)]:!h-8"
        :label="t('CALL_INTERPRETER.SAID_YES')"
        @click="answer('yes')"
      />
      <Button
        data-test-id="call-interpreter-no"
        faded
        slate
        icon="i-lucide-x"
        class="flex-1 basis-36 [@media(max-height:700px)]:!h-8"
        :label="t('CALL_INTERPRETER.SAID_NO')"
        @click="answer('no')"
      />
    </div>
  </div>
</template>
