<script setup>
// [brandpatch] While the two talk: whose voice is going, what went wrong, what each
// one said, and the ways out.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCallInterpreter } from 'dashboard/composables/useCallInterpreter';
import Button from 'dashboard/components-next/button/Button.vue';
import CallInterpreterLight from './CallInterpreterLight.vue';
import CallInterpreterLines from './CallInterpreterLines.vue';
import CallInterpreterVoice from './CallInterpreterVoice.vue';
import CallInterpreterWarning from './CallInterpreterWarning.vue';

defineProps({
  inWidget: { type: Boolean, default: false },
});

const { t } = useI18n();
const { interpreter, toggle, setVoice, hush, askAgain, stop } =
  useCallInterpreter();

const isOpen = computed(() => interpreter.status === 'open');
const isPaused = computed(() => interpreter.status === 'paused');
const isAway = computed(() => !isOpen.value && !isPaused.value);

const isVoiceGoing = computed(() =>
  ['toCustomer', 'toAgent'].includes(interpreter.voice)
);

// One at a time, the one that matters most.
const notice = computed(() => {
  if (!isOpen.value) return '';
  const { minutesLeft: minutes } = interpreter;
  // After a break both may have something to say again.
  const again = [
    interpreter.isToRepeat && t('CALL_INTERPRETER.SAY_IT_WHOLE'),
    interpreter.isCustomerUnclear && t('CALL_INTERPRETER.THEIR_UNCLEAR'),
  ];
  return [
    interpreter.isToRepeat && again.filter(Boolean).join(' '),
    interpreter.isUnclear && t('CALL_INTERPRETER.UNCLEAR'),
    interpreter.isCustomerUnclear && t('CALL_INTERPRETER.THEIR_UNCLEAR'),
    interpreter.isBack && t('CALL_INTERPRETER.IS_BACK'),
    interpreter.isSlow && t('CALL_INTERPRETER.SLOW'),
    interpreter.isBehind && t('CALL_INTERPRETER.ONE_THING'),
    minutes && t('CALL_INTERPRETER.TIME_LEFT', { minutes }),
  ].find(Boolean);
});
</script>

<template>
  <div class="flex flex-col min-h-0 gap-3" data-test-id="call-interpreter-talk">
    <!-- In a low window this is what scrolls: the way back stays in sight, and with
    a warning the last of it goes under before the conversation does. -->
    <div class="flex flex-col gap-2 overflow-y-auto min-h-28 empty:hidden">
      <!-- Each one is read out, also when it takes the place of another. -->
      <CallInterpreterWarning
        v-if="interpreter.warning"
        :key="interpreter.warning.key"
      />
      <CallInterpreterLight v-if="!isAway" />
      <p
        v-if="notice"
        data-test-id="call-interpreter-notice"
        role="status"
        class="flex-shrink-0 p-2 mb-0 text-sm rounded-lg bg-n-amber-3 text-n-amber-12"
      >
        {{ notice }}
      </p>
      <CallInterpreterLines
        v-if="!isAway || interpreter.lines.length"
        :is-tall="!inWidget"
      />
      <template v-if="!isAway">
        <CallInterpreterVoice />
        <p
          v-if="interpreter.robot"
          class="flex-shrink-0 mb-0 text-xs text-n-slate-11"
          data-test-id="call-interpreter-robot"
        >
          {{ t('CALL_INTERPRETER.ROBOT') }}
          <span class="text-n-slate-12">{{ interpreter.robot }}</span>
        </p>
      </template>
    </div>
    <template v-if="!isAway">
      <!-- One under the other when the two do not fit whole. -->
      <div class="flex flex-wrap flex-shrink-0 gap-1">
        <Button
          data-test-id="call-interpreter-toggle"
          data-step-focus
          :variant="isPaused ? 'solid' : 'faded'"
          :color="isPaused ? 'blue' : 'slate'"
          size="md"
          class="flex-grow"
          :icon="isPaused ? 'i-lucide-languages' : 'i-lucide-mic'"
          :label="
            isPaused
              ? t('CALL_INTERPRETER.RESUME')
              : t('CALL_INTERPRETER.NORMAL')
          "
          @click="toggle"
        />
        <Button
          v-if="isOpen && interpreter.canAskAgain"
          data-test-id="call-interpreter-ask-again"
          ghost
          slate
          size="md"
          icon="i-lucide-repeat"
          :label="t('CALL_INTERPRETER.ASK_AGAIN')"
          @click="askAgain"
        />
      </div>
      <div class="flex flex-wrap items-center flex-shrink-0 gap-1">
        <Button
          v-if="isOpen"
          data-test-id="call-interpreter-hear"
          ghost
          slate
          xs
          :icon="
            interpreter.isVoiceOn ? 'i-lucide-volume-x' : 'i-lucide-volume-2'
          "
          :label="
            interpreter.isVoiceOn
              ? t('CALL_INTERPRETER.VOICE_OFF')
              : t('CALL_INTERPRETER.VOICE_ON')
          "
          @click="setVoice(!interpreter.isVoiceOn)"
        />
        <!-- It keeps its place, or the others would move under the finger. -->
        <Button
          v-if="isOpen"
          data-test-id="call-interpreter-hush"
          ghost
          slate
          xs
          icon="i-lucide-square"
          :disabled="!isVoiceGoing"
          :label="t('CALL_INTERPRETER.HUSH')"
          @click="hush"
        />
        <Button
          data-test-id="call-interpreter-stop"
          ghost
          ruby
          xs
          class="ms-auto"
          :label="t('CALL_INTERPRETER.END')"
          @click="stop"
        />
      </div>
    </template>
  </div>
</template>
