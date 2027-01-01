<script setup>
// [brandpatch] The interpreter is not there: the customer hears the agent, and
// something short to say meanwhile.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCallInterpreter } from 'dashboard/composables/useCallInterpreter';
import Button from 'dashboard/components-next/button/Button.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';
import Spinner from 'dashboard/components-next/spinner/Spinner.vue';
import CallInterpreterPhrase from './CallInterpreterPhrase.vue';

const { t } = useI18n();
const { interpreter, start, stop } = useCallInterpreter();

const isComingBack = computed(() => interpreter.status === 'lost');
const canTryAgain = computed(
  () =>
    !isComingBack.value &&
    !['microphone', 'not_allowed'].includes(interpreter.reason)
);

const why = computed(
  () =>
    ({
      busy: t('CALL_INTERPRETER.BUSY'),
      not_allowed: t('CALL_INTERPRETER.NOT_ALLOWED'),
      time: t('CALL_INTERPRETER.TIME_OVER'),
      microphone: t('CALL_INTERPRETER.NO_MICROPHONE'),
    })[interpreter.reason] ?? t('CALL_INTERPRETER.BACK_TO_NORMAL')
);
</script>

<template>
  <div
    data-test-id="call-interpreter-problem"
    role="alert"
    class="flex flex-col flex-shrink-0 gap-2 p-3 rounded-lg bg-n-ruby-3"
  >
    <p
      data-step-focus
      tabindex="-1"
      class="flex items-start gap-2 mb-0 text-sm font-medium outline-none text-n-ruby-12"
    >
      <Icon icon="i-lucide-unplug" class="flex-shrink-0 mt-0.5 size-4" />
      {{ why }}
    </p>
    <p
      v-if="isComingBack"
      class="flex items-center gap-2 mb-0 text-sm text-n-ruby-12"
    >
      <Spinner :size="16" class="flex-shrink-0" />
      {{
        interpreter.isPauseNeeded
          ? t('CALL_INTERPRETER.PAUSE_FIRST')
          : t('CALL_INTERPRETER.TRYING')
      }}
      <Button
        data-test-id="call-interpreter-stop"
        ghost
        ruby
        xs
        class="flex-shrink-0 ms-auto"
        :label="t('CALL_INTERPRETER.END')"
        @click="stop"
      />
    </p>
    <template v-if="isComingBack">
      <span class="text-xs text-n-ruby-12">
        {{ t('CALL_INTERPRETER.MEANWHILE') }}
      </span>
      <CallInterpreterPhrase
        :say="t('CALL_INTERPRETER.MEANWHILE_SAY')"
        :sounds="t('CALL_INTERPRETER.MEANWHILE_SOUNDS')"
      />
    </template>
    <div v-else class="flex justify-end gap-2">
      <Button
        data-test-id="call-interpreter-close"
        ghost
        slate
        sm
        :label="t('CALL_INTERPRETER.CLOSE')"
        @click="stop"
      />
      <Button
        v-if="canTryAgain"
        data-test-id="call-interpreter-again"
        sm
        icon="i-lucide-rotate-cw"
        :label="t('CALL_INTERPRETER.TRY_AGAIN')"
        @click="start"
      />
    </div>
  </div>
</template>
