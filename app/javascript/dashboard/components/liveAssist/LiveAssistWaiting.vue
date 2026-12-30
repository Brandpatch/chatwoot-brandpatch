<script setup>
// [brandpatch] The customers who wait, the most urgent first, with the way to each
// one: what opens from the menu and, in a small window, from the row over the
// reply box.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useJustMoved } from 'dashboard/composables/useJustMoved';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { CLOCK_LOOKS } from 'dashboard/helper/liveAssistView';
import Button from 'dashboard/components-next/button/Button.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';
import LiveAssistAdviceNotice from './LiveAssistAdviceNotice.vue';

const emit = defineEmits(['leave']);

const { t } = useI18n();
const { clocks, openConversationId, callView, goTo, openSection } =
  useLiveAssist();

const hasHelp = computed(() => !!(openConversationId.value || callView.value));

const timeOf = ({ state, time }) =>
  state === 'late'
    ? t('LIVE_ASSIST.WAITED', { time })
    : t('LIVE_ASSIST.LEFT', { time });

const showHelp = () => {
  openSection();
  emit('leave');
};

const attend = ({ conversationId }) => {
  if (conversationId === openConversationId.value) {
    showHelp();
    return;
  }
  goTo(conversationId);
  emit('leave');
};

const ignoreIfJustMoved = useJustMoved(() => clocks.value.map(({ id }) => id));
</script>

<template>
  <div
    class="flex flex-col gap-1 p-2 min-w-64 max-w-80"
    @click.capture="ignoreIfJustMoved"
  >
    <span class="px-2 py-1 text-xs font-medium text-n-slate-11">
      {{
        clocks.length ? t('LIVE_ASSIST.WAITING') : t('LIVE_ASSIST.NOBODY_WAITS')
      }}
    </span>
    <ul v-if="clocks.length" class="flex flex-col p-0 m-0 list-none">
      <li v-for="clock in clocks" :key="clock.id">
        <button
          type="button"
          data-test-id="live-assist-waiting"
          class="flex items-center w-full h-8 gap-2 px-2 text-sm rounded-lg hover:bg-n-alpha-2"
          @click="attend(clock)"
        >
          <Icon
            :icon="CLOCK_LOOKS[clock.state].icon"
            class="flex-shrink-0 size-4"
            :class="CLOCK_LOOKS[clock.state].text"
          />
          <span class="flex-1 min-w-0 truncate text-start text-n-slate-12">
            {{ clock.name ?? t('LIVE_ASSIST.CUSTOMER') }}
          </span>
          <span
            class="flex-shrink-0 text-xs tabular-nums"
            :class="CLOCK_LOOKS[clock.state].text"
          >
            {{ timeOf(clock) }}
          </span>
        </button>
      </li>
    </ul>
    <LiveAssistAdviceNotice class="px-2 py-1" @leave="emit('leave')" />
    <Button
      v-if="hasHelp"
      data-test-id="live-assist-help"
      ghost
      sm
      justify="start"
      class="!px-2"
      icon="i-lucide-list-checks"
      :label="t('LIVE_ASSIST.SHOW_ALL')"
      @click="showHelp"
    />
    <p v-else class="px-2 pb-1 mb-0 text-sm text-n-slate-11">
      {{ t('LIVE_ASSIST.WHERE') }}
    </p>
  </div>
</template>
