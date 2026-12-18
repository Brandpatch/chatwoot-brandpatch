<script setup>
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import Avatar from 'dashboard/components-next/avatar/Avatar.vue';
import { useAccount } from 'dashboard/composables/useAccount';
import AvailabilityTimelineBar from './AvailabilityTimelineBar.vue';
import {
  AVAILABILITY_STATES,
  STATE_DOT_CLASSES,
  TIME_TICKS,
  formatDuration,
} from '../../helpers/availabilityHelper';

defineProps({
  agents: {
    type: Array,
    default: () => [],
  },
  since: {
    type: Number,
    required: true,
  },
  until: {
    type: Number,
    required: true,
  },
  now: {
    type: Number,
    default: null,
  },
  showNowMarker: {
    type: Boolean,
    default: false,
  },
});

const { t } = useI18n();
const route = useRoute();
const { accountScopedRoute } = useAccount();

const detailRoute = agent =>
  accountScopedRoute(
    'agent_availability_report_detail',
    { agentId: agent.id },
    route.query
  );

const stateLabels = computed(() => ({
  available: t('AGENT_AVAILABILITY_REPORT.STATES.AVAILABLE'),
  busy: t('AGENT_AVAILABILITY_REPORT.STATES.BUSY'),
  offline: t('AGENT_AVAILABILITY_REPORT.STATES.OFFLINE'),
  unknown: t('AGENT_AVAILABILITY_REPORT.STATES.UNKNOWN'),
}));
const stateLabel = state =>
  stateLabels.value[state] || stateLabels.value.unknown;
</script>

<template>
  <section
    class="flex flex-col gap-4 rounded-xl bg-n-solid-2 p-5 shadow outline-1 outline outline-n-container"
  >
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h3 class="text-base font-medium text-n-slate-12">
        {{ t('AGENT_AVAILABILITY_REPORT.TEAM_TIMELINE') }}
      </h3>
      <div
        class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-n-slate-11"
      >
        <span
          v-for="state in AVAILABILITY_STATES"
          :key="state"
          class="inline-flex items-center gap-1.5"
        >
          <span class="size-2.5 rounded-sm" :class="STATE_DOT_CLASSES[state]" />
          {{ stateLabel(state) }}
        </span>
        <span v-if="showNowMarker" class="inline-flex items-center gap-1.5">
          <span class="h-3 w-0.5 rounded-full bg-n-slate-12" />
          {{ t('AGENT_AVAILABILITY_REPORT.CURRENT_TIME') }}
        </span>
      </div>
    </div>

    <div class="flex flex-col gap-1.5">
      <div
        class="flex justify-between text-[11px] font-medium text-n-slate-10 tabular-nums"
      >
        <span v-for="tick in TIME_TICKS" :key="tick">{{ tick }}</span>
      </div>

      <div class="divide-y divide-n-slate-3">
        <router-link
          v-for="agent in agents"
          :key="agent.id"
          :to="detailRoute(agent)"
          class="group flex flex-col gap-3 py-3 transition-colors outline-none first:pt-0 last:pb-0 hover:bg-n-alpha-1 focus-visible:bg-n-alpha-2"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex min-w-0 items-center gap-3">
              <Avatar
                :src="agent.avatarUrl"
                :name="agent.name"
                :size="32"
                rounded-full
                hide-offline-status
              />
              <div class="min-w-0">
                <div class="truncate text-sm font-medium text-n-slate-12">
                  {{ agent.name }}
                </div>
                <div class="truncate text-xs text-n-slate-11">
                  {{ agent.email }}
                </div>
              </div>
            </div>

            <div
              class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-n-slate-11"
            >
              <span
                v-for="state in AVAILABILITY_STATES"
                :key="state"
                class="inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <span
                  class="size-2 rounded-full"
                  :class="STATE_DOT_CLASSES[state]"
                />
                <span>{{ stateLabel(state) }}</span>
                <span class="font-medium text-n-slate-12 tabular-nums">
                  {{ formatDuration(agent.totals?.[state] || 0) }}
                </span>
              </span>
            </div>
          </div>

          <div class="flex items-center gap-3">
            <AvailabilityTimelineBar
              class="min-w-0 flex-1"
              :spans="agent.spans"
              :since="since"
              :until="until"
              :now="now"
              :show-now-marker="showNowMarker"
            />
            <i
              class="i-lucide-chevron-right size-4 shrink-0 text-n-slate-9 transition-colors group-hover:text-n-slate-12"
            />
          </div>
        </router-link>
      </div>
    </div>
  </section>
</template>
