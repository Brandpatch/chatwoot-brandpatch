<script setup>
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import Avatar from 'dashboard/components-next/avatar/Avatar.vue';
import BackButton from 'dashboard/components/widgets/BackButton.vue';
import { useAccount } from 'dashboard/composables/useAccount';
import AvailabilityTimelineBar from './AvailabilityTimelineBar.vue';
import {
  AVAILABILITY_STATES,
  STATE_BADGE_CLASSES,
  STATE_DOT_CLASSES,
  TIME_TICKS,
  formatClock,
  formatDuration,
} from '../../helpers/availabilityHelper';

const props = defineProps({
  agent: {
    type: Object,
    required: true,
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

const backRoute = computed(() =>
  accountScopedRoute('agent_availability_report', {}, route.query)
);

const stateLabels = computed(() => ({
  available: t('AGENT_AVAILABILITY_REPORT.STATES.AVAILABLE'),
  busy: t('AGENT_AVAILABILITY_REPORT.STATES.BUSY'),
  offline: t('AGENT_AVAILABILITY_REPORT.STATES.OFFLINE'),
  unknown: t('AGENT_AVAILABILITY_REPORT.STATES.UNKNOWN'),
}));
const stateLabel = state =>
  stateLabels.value[state] || stateLabels.value.unknown;

const spanDuration = span =>
  formatDuration(
    span.durationSeconds ?? Math.max(0, span.endedAt - span.startedAt)
  );

const spanClock = timestamp =>
  formatClock(timestamp, { withSeconds: true, endOfDay: props.until });
</script>

<template>
  <div class="flex flex-col gap-4">
    <div>
      <BackButton
        :back-url="backRoute"
        :button-label="t('AGENT_AVAILABILITY_REPORT.DETAIL.BACK')"
        compact
      />
    </div>

    <section
      class="flex items-center gap-3 rounded-xl bg-n-solid-2 p-5 shadow outline-1 outline outline-n-container"
    >
      <Avatar
        :src="agent.avatarUrl"
        :name="agent.name"
        :size="44"
        rounded-full
        hide-offline-status
      />
      <div class="min-w-0">
        <h3 class="truncate text-lg font-medium text-n-slate-12">
          {{ agent.name }}
        </h3>
        <p class="truncate text-sm text-n-slate-11">{{ agent.email }}</p>
      </div>
    </section>

    <section
      class="flex flex-col gap-4 rounded-xl bg-n-solid-2 p-5 shadow outline-1 outline outline-n-container"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h4 class="text-base font-medium text-n-slate-12">
          {{ t('AGENT_AVAILABILITY_REPORT.DETAIL.TIMELINE') }}
        </h4>
        <div
          class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-n-slate-11"
        >
          <span
            v-for="state in AVAILABILITY_STATES"
            :key="state"
            class="inline-flex items-center gap-1.5"
          >
            <span
              class="size-2.5 rounded-sm"
              :class="STATE_DOT_CLASSES[state]"
            />
            {{ stateLabel(state) }}
          </span>
          <span v-if="showNowMarker" class="inline-flex items-center gap-1.5">
            <span class="h-3 w-0.5 rounded-full bg-n-slate-12" />
            {{ t('AGENT_AVAILABILITY_REPORT.CURRENT_TIME') }}
          </span>
        </div>
      </div>

      <div class="flex flex-col gap-2">
        <AvailabilityTimelineBar
          :spans="agent.spans"
          :since="since"
          :until="until"
          :now="now"
          :show-now-marker="showNowMarker"
          size="lg"
        />
        <div
          class="flex justify-between text-[11px] font-medium text-n-slate-10 tabular-nums"
        >
          <span v-for="tick in TIME_TICKS" :key="tick">{{ tick }}</span>
        </div>
      </div>
    </section>

    <section
      class="grid grid-cols-2 gap-3 lg:grid-cols-4"
      :aria-label="t('AGENT_AVAILABILITY_REPORT.DETAIL.TOTALS')"
    >
      <div
        v-for="state in AVAILABILITY_STATES"
        :key="state"
        class="flex flex-col gap-1 rounded-xl bg-n-solid-2 p-4 shadow outline-1 outline outline-n-container"
      >
        <span
          class="inline-flex items-center gap-1.5 text-xs font-medium text-n-slate-11"
        >
          <span class="size-2 rounded-full" :class="STATE_DOT_CLASSES[state]" />
          {{ stateLabel(state) }}
        </span>
        <span class="text-2xl font-medium text-n-slate-12 tabular-nums">
          {{ formatDuration(agent.totals?.[state] || 0) }}
        </span>
      </div>
    </section>

    <section
      class="flex flex-col gap-4 rounded-xl bg-n-solid-2 p-5 shadow outline-1 outline outline-n-container"
    >
      <h4 class="text-base font-medium text-n-slate-12">
        {{ t('AGENT_AVAILABILITY_REPORT.DETAIL.SPANS') }}
      </h4>

      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr
              class="border-b border-n-container text-left text-xs font-medium uppercase tracking-wide text-n-slate-11"
            >
              <th class="py-2 pr-4 font-medium">
                {{ t('AGENT_AVAILABILITY_REPORT.DETAIL.TABLE.STATE') }}
              </th>
              <th class="py-2 pr-4 font-medium">
                {{ t('AGENT_AVAILABILITY_REPORT.DETAIL.TABLE.START') }}
              </th>
              <th class="py-2 pr-4 font-medium">
                {{ t('AGENT_AVAILABILITY_REPORT.DETAIL.TABLE.END') }}
              </th>
              <th class="py-2 font-medium">
                {{ t('AGENT_AVAILABILITY_REPORT.DETAIL.TABLE.DURATION') }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-n-slate-2">
            <tr
              v-for="(span, index) in agent.spans"
              :key="`${span.state}-${span.startedAt}-${index}`"
            >
              <td class="py-2 pr-4 whitespace-nowrap">
                <span
                  class="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium"
                  :class="STATE_BADGE_CLASSES[span.state]"
                >
                  <span
                    class="size-1.5 rounded-full"
                    :class="STATE_DOT_CLASSES[span.state]"
                  />
                  {{ stateLabel(span.state) }}
                </span>
              </td>
              <td
                class="py-2 pr-4 text-n-slate-11 tabular-nums whitespace-nowrap"
              >
                {{ spanClock(span.startedAt) }}
              </td>
              <td
                class="py-2 pr-4 text-n-slate-11 tabular-nums whitespace-nowrap"
              >
                {{ spanClock(span.endedAt) }}
              </td>
              <td class="py-2 text-n-slate-12 tabular-nums whitespace-nowrap">
                {{ spanDuration(span) }}
              </td>
            </tr>
            <tr v-if="!agent.spans.length">
              <td colspan="4" class="py-6 text-center text-sm text-n-slate-11">
                {{ t('AGENT_AVAILABILITY_REPORT.DETAIL.NO_SPANS') }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
