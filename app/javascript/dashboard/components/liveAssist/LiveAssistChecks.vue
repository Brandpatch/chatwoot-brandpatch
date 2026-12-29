<script setup>
// [brandpatch] What cannot be missing in the conversation, behind a line that says
// how much is left: first that, and what is done folded behind its number.
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { checksOf } from 'dashboard/helper/liveAssistView';
import Button from 'dashboard/components-next/button/Button.vue';
import LiveAssistCheck from './LiveAssistCheck.vue';
import LiveAssistFold from './LiveAssistFold.vue';

const props = defineProps({
  view: { type: Object, required: true },
  canTick: { type: Boolean, default: false },
  canSpeak: { type: Boolean, default: false },
});

const { t } = useI18n();
const { mark } = useLiveAssist();

const checks = computed(() => checksOf(props.view));
const title = computed(() => {
  const count = checks.value.open.length;
  return t('LIVE_ASSIST.CHECKS.TITLE', { count }, count);
});
const isDoneOpen = ref(false);
const root = useTemplateRef('root');

const tick = async (check, done) => {
  mark(props.view, { check: check.id, done });
  await nextTick();
  // It went to the other list: the next one is near this line.
  if (!root.value.contains(document.activeElement)) {
    root.value.querySelector('button').focus();
  }
};
</script>

<template>
  <div v-if="checks.total" ref="root" data-test-id="live-assist-checks">
    <LiveAssistFold name="checks" :title="title">
      <ul v-if="checks.open.length" class="flex flex-col p-0 m-0 list-none">
        <LiveAssistCheck
          v-for="check in checks.open"
          :key="check.id"
          :view="view"
          :check="check"
          :can-tick="canTick"
          :can-speak="canSpeak"
          @tick="done => tick(check, done)"
        />
      </ul>
      <Button
        v-if="checks.open.length && checks.done.length"
        data-test-id="live-assist-checks-done"
        ghost
        slate
        xs
        trailing-icon
        class="self-start -ms-2"
        :icon="isDoneOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
        :label="
          t(
            'LIVE_ASSIST.CHECKS.DONE',
            { count: checks.done.length },
            checks.done.length
          )
        "
        :aria-expanded="isDoneOpen"
        @click="isDoneOpen = !isDoneOpen"
      />
      <ul
        v-if="isDoneOpen || !checks.open.length"
        class="flex flex-col p-0 m-0 list-none"
      >
        <LiveAssistCheck
          v-for="check in checks.done"
          :key="check.id"
          :view="view"
          :check="check"
          :can-tick="canTick"
          @tick="done => tick(check, done)"
        />
      </ul>
    </LiveAssistFold>
  </div>
  <template v-else />
</template>
