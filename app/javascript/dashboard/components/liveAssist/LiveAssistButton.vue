<script setup>
// [brandpatch] Opens and closes the live assistant from the sidebar, the one
// place that is on every screen and covers neither the reply box nor the call
// widget. Its colour and number say what is waiting while the panel is closed.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useLiveAssistStore } from 'dashboard/stores/liveAssist';
import Icon from 'dashboard/components-next/icon/Icon.vue';

defineProps({
  isCollapsed: {
    type: Boolean,
    default: false,
  },
});

const { t } = useI18n();
const liveAssist = useLiveAssistStore();
const { isAvailable, isOpen, toggle } = useLiveAssist();

const LEVEL_STYLES = {
  soon: { text: 'text-n-amber-11', badge: 'bg-n-amber-4 text-n-amber-11' },
  late: {
    text: 'text-n-ruby-11',
    badge: 'bg-n-ruby-9 text-white motion-safe:animate-loader-pulse',
  },
  card: { text: 'text-n-iris-11', badge: 'bg-n-iris-9 text-white' },
};

const levelStyle = computed(() => LEVEL_STYLES[liveAssist.level]);

const title = computed(() => {
  const levels = {
    soon: t('LIVE_ASSIST.SOON'),
    late: t('LIVE_ASSIST.LATE'),
    card: t('LIVE_ASSIST.CARD'),
  };
  return [t('LIVE_ASSIST.TITLE'), levels[liveAssist.level]]
    .filter(Boolean)
    .join(' · ');
});
</script>

<template>
  <div
    v-if="isAvailable"
    class="flex w-full"
    :class="isCollapsed ? 'justify-center' : 'px-2'"
  >
    <button
      type="button"
      data-test-id="live-assist-toggle"
      class="relative flex items-center h-8 rounded-lg text-sm font-medium hover:bg-n-alpha-2"
      :class="[
        isCollapsed ? 'justify-center size-8' : 'gap-2 w-full ps-2 pe-1.5',
        levelStyle ? levelStyle.text : 'text-n-slate-11',
        { 'bg-n-alpha-2': isOpen },
      ]"
      :title="title"
      :aria-label="title"
      :aria-expanded="isOpen"
      @click="toggle"
    >
      <Icon icon="i-lucide-list-checks" class="size-4 flex-shrink-0" />
      <span v-if="!isCollapsed" class="truncate min-w-0">
        {{ t('LIVE_ASSIST.TITLE') }}
      </span>
      <span
        v-if="levelStyle"
        data-test-id="live-assist-badge"
        class="flex items-center justify-center min-w-4 h-4 px-1 rounded-full text-xxs leading-none tabular-nums"
        :class="[
          levelStyle.badge,
          isCollapsed
            ? 'absolute -top-1 ltr:-right-1 rtl:-left-1'
            : 'ms-auto flex-shrink-0',
        ]"
      >
        {{ liveAssist.count || '' }}
      </span>
    </button>
  </div>
  <template v-else />
</template>
