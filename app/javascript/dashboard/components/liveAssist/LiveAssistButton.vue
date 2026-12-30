<script setup>
// [brandpatch] The live assistant in the menu, the one place that is on every
// screen: how many customers wait, who, and the way to the help of the
// conversation, also after the agent closed it. A dot is something new to read.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useLiveAssistAdvice } from 'dashboard/composables/useLiveAssistAdvice';
import { urgentOf } from 'dashboard/helper/liveAssist';
import { CLOCK_LOOKS } from 'dashboard/helper/liveAssistView';
import Icon from 'dashboard/components-next/icon/Icon.vue';
import LiveAssistPopover from './LiveAssistPopover.vue';
import LiveAssistWaiting from './LiveAssistWaiting.vue';

defineProps({
  isCollapsed: {
    type: Boolean,
    default: false,
  },
});

const { t } = useI18n();
const { isAvailable, clocks, openConversationId, callView, openSection } =
  useLiveAssist();
const { news } = useLiveAssistAdvice();

const BADGES = {
  soon: 'bg-n-amber-4 text-n-amber-12',
  late: 'bg-n-ruby-9 text-white motion-safe:animate-loader-pulse',
};

// A number here is somebody who waits, and nothing else.
const urgent = computed(() => urgentOf(clocks.value));

const title = computed(() => {
  const states = {
    soon: t('LIVE_ASSIST.SOON'),
    late: t('LIVE_ASSIST.LATE'),
  };
  return [t('LIVE_ASSIST.TITLE'), states[urgent.value.state] ?? news.value]
    .filter(Boolean)
    .join(' · ');
});

// The popover opens with any click that reaches it.
const openHelpIfNothingWaits = event => {
  const hasHelp = openConversationId.value || callView.value;
  if (clocks.value.length || news.value || !hasHelp) return;
  event.stopPropagation();
  openSection();
};
</script>

<template>
  <div
    v-if="isAvailable"
    class="flex w-full"
    :class="isCollapsed ? 'justify-center' : 'px-2 [&>span]:w-full'"
  >
    <LiveAssistPopover align="start">
      <template #default="{ isOpen }">
        <button
          type="button"
          data-test-id="live-assist-toggle"
          class="relative flex items-center h-8 rounded-lg text-sm font-medium hover:bg-n-alpha-2"
          :class="[
            isCollapsed ? 'justify-center size-8' : 'gap-2 w-full ps-2 pe-1.5',
            CLOCK_LOOKS[urgent.state ?? 'running'].text,
            { 'bg-n-alpha-2': isOpen },
          ]"
          :title="title"
          :aria-label="title"
          :aria-expanded="isOpen"
          @click="openHelpIfNothingWaits"
        >
          <Icon icon="i-lucide-list-checks" class="size-4 flex-shrink-0" />
          <span v-if="!isCollapsed" class="truncate min-w-0">
            {{ t('LIVE_ASSIST.TITLE') }}
          </span>
          <span
            v-if="urgent.count"
            data-test-id="live-assist-badge"
            class="flex items-center justify-center min-w-4 h-4 px-1 rounded-full text-xxs leading-none tabular-nums"
            :class="[
              BADGES[urgent.state],
              isCollapsed
                ? 'absolute -top-1 ltr:-right-1 rtl:-left-1'
                : 'ms-auto flex-shrink-0',
            ]"
          >
            {{ urgent.count }}
          </span>
          <span
            v-else-if="news"
            data-test-id="live-assist-dot"
            class="rounded-full size-2 bg-n-brand"
            :class="
              isCollapsed
                ? 'absolute top-0.5 ltr:right-0.5 rtl:left-0.5'
                : 'ms-auto me-1 flex-shrink-0'
            "
          />
        </button>
      </template>
      <template #content="{ hide }">
        <LiveAssistWaiting @leave="hide" />
      </template>
    </LiveAssistPopover>
  </div>
  <template v-else />
</template>
