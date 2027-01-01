<script setup>
// [brandpatch] Whose voice is going now, so that the agent knows when to speak.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCallInterpreter } from 'dashboard/composables/useCallInterpreter';
import Icon from 'dashboard/components-next/icon/Icon.vue';

const { t } = useI18n();
const { interpreter } = useCallInterpreter();

const LOOKS = {
  toCustomer: {
    icon: 'i-lucide-volume-2',
    class: 'bg-n-teal-3 text-n-teal-11',
  },
  toAgent: { icon: 'i-lucide-headphones', class: 'bg-n-blue-3 text-n-blue-11' },
  agent: { icon: 'i-lucide-mic', class: 'bg-n-teal-3 text-n-teal-11' },
  customer: { icon: 'i-lucide-user', class: 'bg-n-blue-3 text-n-blue-11' },
  paused: { icon: 'i-lucide-pause', class: 'bg-n-amber-3 text-n-amber-12' },
  muted: { icon: 'i-lucide-mic-off', class: 'bg-n-amber-3 text-n-amber-12' },
  none: { icon: 'i-lucide-mic', class: 'bg-n-alpha-2 text-n-slate-12' },
};

const state = computed(() => {
  if (interpreter.status === 'paused') return 'paused';
  if (interpreter.voice) return interpreter.voice;
  return interpreter.isMuted ? 'muted' : 'none';
});

const text = computed(
  () =>
    ({
      toCustomer: t('CALL_INTERPRETER.HEARING'),
      toAgent: t('CALL_INTERPRETER.YOU_HEAR'),
      agent: t('CALL_INTERPRETER.YOU_SPEAK'),
      customer: t('CALL_INTERPRETER.THEY_SPEAK'),
      paused: interpreter.isPauseNeeded
        ? t('CALL_INTERPRETER.PAUSE_FIRST')
        : t('CALL_INTERPRETER.PAUSED'),
      muted: t('CALL_INTERPRETER.MUTED'),
      none: interpreter.lines.length
        ? t('CALL_INTERPRETER.YOUR_TURN')
        : t('CALL_INTERPRETER.OPEN'),
    })[state.value]
);
</script>

<template>
  <p
    data-test-id="call-interpreter-light"
    :data-state="state"
    class="flex items-center flex-shrink-0 gap-2 px-3 py-2 mb-0 text-sm font-medium transition-colors rounded-lg"
    :class="LOOKS[state].class"
  >
    <Icon :icon="LOOKS[state].icon" class="flex-shrink-0 size-4" />
    {{ text }}
  </p>
</template>
