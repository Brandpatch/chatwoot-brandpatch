<script setup>
// [brandpatch] A number, a day, an hour or a unit came out wrong: what was said, what
// was heard, and what to say to put it right.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCallInterpreter } from 'dashboard/composables/useCallInterpreter';
import Button from 'dashboard/components-next/button/Button.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';

const { t } = useI18n();
const { interpreter, closeWarning } = useCallInterpreter();

const others = computed(() => interpreter.warnings.length - 1);

const what = computed(() => {
  const { lane, said, heard } = interpreter.warning;
  if (lane === 'customer') return t('CALL_INTERPRETER.THEIRS_WRONG');
  const words = { said: said.join(', '), heard: heard.join(', ') };
  if (!heard.length) return t('CALL_INTERPRETER.LOST', words);
  if (!said.length) return t('CALL_INTERPRETER.ADDED', words);
  return t('CALL_INTERPRETER.WRONG', words);
});
</script>

<template>
  <div
    data-test-id="call-interpreter-warning"
    role="alert"
    class="flex items-start flex-shrink-0 gap-2 px-3 py-2 text-white rounded-lg bg-n-ruby-9"
  >
    <Icon icon="i-lucide-triangle-alert" class="flex-shrink-0 mt-0.5 size-5" />
    <div class="flex flex-col flex-1 min-w-0 gap-1">
      <p class="mb-0 text-sm font-medium break-words">{{ what }}</p>
      <!-- To be read aloud, so it is large where there is room for it. -->
      <p
        v-if="interpreter.warning.again"
        class="mb-0 text-base font-medium [@media(max-height:700px)]:text-sm"
      >
        {{
          t('CALL_INTERPRETER.SAY_AGAIN', { again: interpreter.warning.again })
        }}
      </p>
      <p v-if="others" class="mb-0 text-xs">
        {{ t('CALL_INTERPRETER.MORE_WARNINGS', { count: others }) }}
      </p>
    </div>
    <Button
      data-test-id="call-interpreter-close-warning"
      ghost
      slate
      xs
      icon="i-lucide-x"
      class="flex-shrink-0 !text-white"
      :aria-label="t('CALL_INTERPRETER.CLOSE')"
      @click="closeWarning"
    />
  </div>
</template>
