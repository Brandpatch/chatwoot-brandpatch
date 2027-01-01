<script setup>
// [brandpatch] What both said, the newest at the bottom: large in the language that
// matters, which is Spanish for what the customer said and what was really heard for
// what the agent did.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCallInterpreter } from 'dashboard/composables/useCallInterpreter';
import Icon from 'dashboard/components-next/icon/Icon.vue';

defineProps({
  isTall: { type: Boolean, default: false },
});

const { t } = useI18n();
const { interpreter } = useCallInterpreter();

const rows = computed(() =>
  interpreter.lines
    .filter(({ said, heard }) => said.text || heard.text)
    .map(({ key, lane, said, heard, voice }) => {
      const isCustomer = lane === 'customer';
      return {
        key,
        isCustomer,
        said,
        heard,
        isCut: !isCustomer && voice === 'cut',
        wasHeard: !isCustomer && voice === 'heard',
      };
    })
);
</script>

<template>
  <!-- In reverse it stays at the last one by itself. It is not read out: a screen
  reader would talk over the customer. -->
  <div
    data-test-id="call-interpreter-lines"
    role="group"
    tabindex="0"
    :aria-label="t('CALL_INTERPRETER.LINES')"
    class="flex flex-col-reverse overflow-y-auto p-3 rounded-lg bg-n-alpha-2 outline-none min-h-[5.5rem] focus-visible:outline-2 focus-visible:outline-n-brand"
    :class="isTall ? 'h-72' : 'h-52'"
  >
    <span v-if="!rows.length" class="mb-auto text-sm text-n-slate-11">
      {{ t('CALL_INTERPRETER.NO_LINES') }}
    </span>
    <ul v-else class="flex flex-col gap-3 mb-auto list-none reset-base">
      <li
        v-for="row in rows"
        :key="row.key"
        :data-lane="row.isCustomer ? 'customer' : 'agent'"
        class="flex flex-col break-words"
        :class="{ 'ps-6': !row.isCustomer }"
      >
        <span class="flex items-center gap-1 text-xs text-n-slate-11">
          {{
            row.isCustomer
              ? t('CALL_INTERPRETER.THEY_SAID')
              : t('CALL_INTERPRETER.THEY_HEARD')
          }}
          <span
            v-if="row.wasHeard"
            role="img"
            class="flex text-n-teal-11"
            :aria-label="t('CALL_INTERPRETER.WAS_HEARD')"
          >
            <Icon icon="i-lucide-check" class="size-3.5" />
          </span>
        </span>
        <span
          v-if="row.heard.text"
          :class="[
            row.isCustomer ? 'text-lg font-medium' : 'text-sm',
            row.heard.settled ? 'text-n-slate-12' : 'text-n-slate-11',
          ]"
          :lang="row.isCustomer ? 'es' : 'en'"
        >
          {{ row.heard.text }}
        </span>
        <span v-if="row.isCut" class="text-xs font-medium text-n-ruby-11">
          {{ t('CALL_INTERPRETER.NOT_HEARD') }}
        </span>
        <span class="text-xs text-n-slate-11">
          <span v-if="!row.isCustomer" class="me-1">
            {{ t('CALL_INTERPRETER.YOU_SAID') }}
          </span>
          <span :lang="row.isCustomer ? 'en' : 'es'">{{ row.said.text }}</span>
        </span>
      </li>
    </ul>
  </div>
</template>
