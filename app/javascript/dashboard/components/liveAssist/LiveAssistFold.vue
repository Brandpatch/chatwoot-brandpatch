<script setup>
// [brandpatch] One line of the live assistant with the rest of the help behind it.
// It stays as the agent leaves it, like the sections of the column.
import { computed } from 'vue';
import { useUISettings } from 'dashboard/composables/useUISettings';
import Icon from 'dashboard/components-next/icon/Icon.vue';

const props = defineProps({
  name: { type: String, required: true },
  title: { type: String, required: true },
});

const { isContactSidebarItemOpen, toggleSidebarUIState } = useUISettings();

const key = computed(() => `is_live_assist_${props.name}_open`);
const isOpen = computed(() => isContactSidebarItemOpen(key.value));
</script>

<template>
  <div class="flex flex-col">
    <button
      type="button"
      :data-test-id="`live-assist-fold-${name}`"
      class="flex items-center justify-between w-full gap-2 p-0 min-h-7 text-sm rounded-md text-start text-n-slate-11 hover:text-n-slate-12"
      :aria-expanded="isOpen"
      @click="toggleSidebarUIState(key)"
    >
      {{ title }}
      <Icon
        :icon="isOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
        class="flex-shrink-0 size-4"
      />
    </button>
    <slot v-if="isOpen" />
  </div>
</template>
