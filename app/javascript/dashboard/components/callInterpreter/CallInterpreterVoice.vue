<script setup>
// [brandpatch] Whether a man or a woman speaks for the agent. The service
// remembers it.
import { useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCallInterpreter } from 'dashboard/composables/useCallInterpreter';
import Button from 'dashboard/components-next/button/Button.vue';

const VOICES = ['woman', 'man'];

const { t } = useI18n();
const { interpreter, speakAs } = useCallInterpreter();
const titleId = useId();

const labelOf = one =>
  one === 'man' ? t('CALL_INTERPRETER.MAN') : t('CALL_INTERPRETER.WOMAN');
</script>

<template>
  <div
    v-if="interpreter.speaksAs"
    data-test-id="call-interpreter-voice"
    role="group"
    :aria-labelledby="titleId"
    class="flex flex-wrap items-center gap-1"
  >
    <span :id="titleId" class="text-xs me-auto text-n-slate-11">
      {{ t('CALL_INTERPRETER.VOICE_OF') }}
    </span>
    <Button
      v-for="one in VOICES"
      :key="one"
      :variant="one === interpreter.speaksAs ? 'faded' : 'ghost'"
      :color="one === interpreter.speaksAs ? 'blue' : 'slate'"
      size="xs"
      :label="labelOf(one)"
      :aria-pressed="one === interpreter.speaksAs"
      @click="speakAs(one)"
    />
  </div>
  <template v-else />
</template>
