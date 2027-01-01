<script setup>
// [brandpatch] The interpreter of the call: one button, and then what the moment
// asks for. In the widget of the call or in the section of the live assistant.
import { computed, nextTick, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCallInterpreter } from 'dashboard/composables/useCallInterpreter';
import Button from 'dashboard/components-next/button/Button.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';
import Spinner from 'dashboard/components-next/spinner/Spinner.vue';
import CallInterpreterOpening from './CallInterpreterOpening.vue';
import CallInterpreterPhrase from './CallInterpreterPhrase.vue';
import CallInterpreterProblem from './CallInterpreterProblem.vue';
import CallInterpreterTalk from './CallInterpreterTalk.vue';

const props = defineProps({
  inWidget: { type: Boolean, default: false },
});

const { t } = useI18n();
const { interpreter, start, stop } = useCallInterpreter();

const status = computed(() => interpreter.status);

// What was pressed goes away with its step, and the keyboard would begin again from
// the top of the page. It goes on from what the new step has marked: a text where
// pressing twice would answer for the customer, or turn it on again.
const root = useTemplateRef('root');
const isInside = () => root.value?.contains(document.activeElement);
watch(
  () => [interpreter.status, interpreter.warning],
  async () => {
    if (!isInside()) return;
    await nextTick();
    if (!isInside()) root.value?.querySelector('[data-step-focus]')?.focus();
  }
);

const surface = computed(() =>
  props.inWidget
    ? 'flex flex-col min-h-0 p-4 [@media(max-height:700px)]:p-3 bg-n-call-widget rounded-2xl shadow-xl outline outline-1 outline-n-call-widget-border backdrop-blur-md'
    : 'p-3 rounded-lg bg-n-alpha-2'
);
</script>

<template>
  <section
    ref="root"
    data-test-id="call-interpreter"
    :aria-label="t('CALL_INTERPRETER.TITLE')"
    :class="surface"
  >
    <!-- The widget of a call is dark in both themes. -->
    <div
      class="flex flex-col min-h-0 gap-3 overflow-y-auto"
      :class="{ dark: inWidget }"
    >
      <div
        v-if="status === 'off'"
        class="flex flex-wrap items-center justify-end gap-x-3 gap-y-2"
      >
        <p
          data-step-focus
          tabindex="-1"
          class="flex-1 mb-0 text-sm outline-none basis-40 text-n-slate-11"
        >
          {{ t('CALL_INTERPRETER.WHAT_FOR') }}
        </p>
        <Button
          data-test-id="call-interpreter-start"
          sm
          icon="i-lucide-languages"
          class="flex-shrink-0"
          :label="t('CALL_INTERPRETER.START')"
          @click="start"
        />
      </div>

      <template v-else-if="status === 'connecting'">
        <p
          data-step-focus
          tabindex="-1"
          role="status"
          class="flex items-center gap-2 mb-0 text-sm font-medium outline-none text-n-slate-12"
        >
          <Spinner :size="16" class="flex-shrink-0 text-n-slate-11" />
          {{
            interpreter.isPauseNeeded
              ? t('CALL_INTERPRETER.PAUSE_FIRST')
              : t('CALL_INTERPRETER.CONNECTING')
          }}
          <Button
            data-test-id="call-interpreter-cancel"
            ghost
            slate
            xs
            class="flex-shrink-0 ms-auto"
            :label="t('CALL_INTERPRETER.CANCEL')"
            @click="stop"
          />
        </p>
        <p class="flex items-start gap-2 mb-0 text-sm text-n-slate-11">
          <Icon
            icon="i-lucide-headphones"
            class="flex-shrink-0 mt-0.5 size-4"
          />
          {{ t('CALL_INTERPRETER.HEADSET') }}
        </p>
      </template>

      <CallInterpreterOpening
        v-else-if="status === 'asking'"
        :in-widget="inWidget"
      />

      <template v-else-if="status === 'refused'">
        <p
          data-step-focus
          tabindex="-1"
          class="mb-0 text-sm font-medium outline-none text-n-slate-12"
        >
          {{ t('CALL_INTERPRETER.REFUSED') }}
        </p>
        <CallInterpreterPhrase
          v-if="interpreter.refused"
          v-bind="interpreter.refused"
        />
        <Button
          data-test-id="call-interpreter-close"
          faded
          slate
          sm
          class="self-end"
          :label="t('CALL_INTERPRETER.CLOSE')"
          @click="stop"
        />
      </template>

      <template v-else>
        <CallInterpreterProblem
          v-if="status === 'lost' || status === 'stopped'"
        />
        <CallInterpreterTalk :in-widget="inWidget" />
      </template>
    </div>
  </section>
</template>
