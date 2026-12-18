<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import {
  addDays,
  format,
  fromUnixTime,
  isSameDay,
  isValid,
  parse,
  startOfDay,
  subDays,
} from 'date-fns';
import { getUnixStartOfDay } from 'helpers/DateHelper';
import { useAgentAvailabilityStore } from 'dashboard/stores/agentAvailability';
import ReportHeader from './components/ReportHeader.vue';
import AvailabilityTeamTimeline from './components/availability/AvailabilityTeamTimeline.vue';
import AgentAvailabilityDetail from './components/availability/AgentAvailabilityDetail.vue';
import Spinner from 'shared/components/Spinner.vue';
import V4Button from 'dashboard/components-next/button/Button.vue';

const DATE_FORMAT = 'yyyy-MM-dd';
const NOW_REFRESH_MS = 30000;

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const availabilityStore = useAgentAvailabilityStore();

const now = ref(Math.floor(Date.now() / 1000));
let nowTimer;

const today = () => startOfDay(fromUnixTime(now.value));

const parseDateParam = value => {
  if (typeof value !== 'string') return null;
  const parsed = parse(value, DATE_FORMAT, new Date());
  if (!isValid(parsed) || format(parsed, DATE_FORMAT) !== value) return null;
  return startOfDay(parsed);
};

const clampToToday = date => (date > today() ? today() : date);

const initialDate = clampToToday(parseDateParam(route.query.date) || today());
const selectedDay = ref(initialDate);
const errorMessage = ref('');

const agentId = computed(() => {
  const raw = route.params.agentId;
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) ? parsed : raw;
});

const dayStart = computed(() => getUnixStartOfDay(selectedDay.value));
const dayEnd = computed(() => getUnixStartOfDay(addDays(selectedDay.value, 1)));
const todayValue = computed(() => format(fromUnixTime(now.value), DATE_FORMAT));
const isTodaySelected = computed(() =>
  isSameDay(selectedDay.value, fromUnixTime(now.value))
);
const dayInputValue = computed(() => format(selectedDay.value, DATE_FORMAT));

const agents = computed(() => availabilityStore.agents);
const isFetching = computed(() => availabilityStore.uiFlags.isFetching);
const selectedAgent = computed(
  () => agents.value.find(agent => agent.id === agentId.value) || null
);

const fetchTimeline = async () => {
  errorMessage.value = '';
  try {
    await availabilityStore.fetchTimeline({
      since: dayStart.value,
      until: dayEnd.value,
      utcOffset: -new Date().getTimezoneOffset(),
      agentId: agentId.value || undefined,
    });
  } catch {
    errorMessage.value = t('AGENT_AVAILABILITY_REPORT.ERROR');
  }
};

const setSelectedDay = date => {
  const normalized = clampToToday(startOfDay(date));
  selectedDay.value = normalized;
  const dateParam = format(normalized, DATE_FORMAT);
  if (route.query.date !== dateParam) {
    router.replace({ query: { ...route.query, date: dateParam } });
  }
};

const goToPreviousDay = () => setSelectedDay(subDays(selectedDay.value, 1));
const goToNextDay = () => {
  if (isTodaySelected.value) return;
  setSelectedDay(addDays(selectedDay.value, 1));
};
const goToToday = () => setSelectedDay(fromUnixTime(now.value));

const onDateInputChange = event => {
  const parsed = parseDateParam(event.target.value);
  if (parsed) {
    setSelectedDay(parsed);
  } else {
    // eslint-disable-next-line no-param-reassign
    event.target.value = dayInputValue.value;
  }
};

watch(
  () => route.query.date,
  value => {
    const parsed = parseDateParam(value);
    const nextDay = parsed ? clampToToday(parsed) : today();
    if (!isSameDay(nextDay, selectedDay.value)) {
      selectedDay.value = nextDay;
    }
  }
);

watch([dayStart, agentId], fetchTimeline, { immediate: true });

onMounted(() => {
  nowTimer = setInterval(() => {
    now.value = Math.floor(Date.now() / 1000);
  }, NOW_REFRESH_MS);
});

onUnmounted(() => {
  clearInterval(nowTimer);
  availabilityStore.resetTimeline();
});
</script>

<template>
  <div class="flex flex-col gap-4 pb-6">
    <ReportHeader
      :header-title="t('AGENT_AVAILABILITY_REPORT.HEADER')"
      :header-description="t('AGENT_AVAILABILITY_REPORT.DESCRIPTION')"
    />

    <div class="flex flex-wrap items-center gap-2">
      <V4Button
        variant="outline"
        color="slate"
        size="sm"
        icon="i-lucide-chevron-left"
        :aria-label="t('AGENT_AVAILABILITY_REPORT.PREVIOUS_DAY')"
        :title="t('AGENT_AVAILABILITY_REPORT.PREVIOUS_DAY')"
        @click="goToPreviousDay"
      />
      <input
        type="date"
        :value="dayInputValue"
        :max="todayValue"
        :aria-label="t('AGENT_AVAILABILITY_REPORT.SELECT_DAY')"
        class="h-8 rounded-lg bg-n-solid-2 px-3 text-sm text-n-slate-12 outline outline-1 outline-n-strong focus:outline-n-brand"
        @change="onDateInputChange"
      />
      <V4Button
        variant="outline"
        color="slate"
        size="sm"
        icon="i-lucide-chevron-right"
        :aria-label="t('AGENT_AVAILABILITY_REPORT.NEXT_DAY')"
        :title="t('AGENT_AVAILABILITY_REPORT.NEXT_DAY')"
        :disabled="isTodaySelected"
        @click="goToNextDay"
      />
      <V4Button
        variant="outline"
        color="slate"
        size="sm"
        :label="t('AGENT_AVAILABILITY_REPORT.TODAY')"
        :disabled="isTodaySelected"
        @click="goToToday"
      />
    </div>

    <div
      v-if="isFetching"
      class="flex items-center justify-center gap-2 rounded-xl bg-n-solid-2 p-8 text-sm text-n-slate-11 shadow outline-1 outline outline-n-container"
    >
      <Spinner size="small" />
      <span>{{ t('AGENT_AVAILABILITY_REPORT.LOADING') }}</span>
    </div>

    <div
      v-else-if="errorMessage"
      class="flex flex-col items-center justify-center gap-3 rounded-xl bg-n-solid-2 p-8 text-center shadow outline-1 outline outline-n-container"
    >
      <i class="i-lucide-triangle-alert size-8 text-n-ruby-9" />
      <p class="text-sm text-n-slate-11">{{ errorMessage }}</p>
      <V4Button
        variant="outline"
        color="slate"
        size="sm"
        :label="t('AGENT_AVAILABILITY_REPORT.RETRY')"
        @click="fetchTimeline"
      />
    </div>

    <div
      v-else-if="!agents.length"
      class="flex flex-col items-center justify-center gap-2 rounded-xl bg-n-solid-2 p-12 text-center shadow outline-1 outline outline-n-container"
    >
      <div
        class="mb-2 flex size-16 items-center justify-center rounded-full bg-n-alpha-2"
      >
        <i class="i-lucide-user-round size-8 text-n-slate-10" />
      </div>
      <h3 class="text-base font-medium text-n-slate-12">
        {{ t('AGENT_AVAILABILITY_REPORT.EMPTY_TITLE') }}
      </h3>
      <p class="max-w-sm text-sm text-n-slate-10">
        {{ t('AGENT_AVAILABILITY_REPORT.EMPTY_DESCRIPTION') }}
      </p>
    </div>

    <div
      v-else-if="agentId && !selectedAgent"
      class="flex flex-col items-center justify-center gap-2 rounded-xl bg-n-solid-2 p-12 text-center shadow outline-1 outline outline-n-container"
    >
      <div
        class="mb-2 flex size-16 items-center justify-center rounded-full bg-n-alpha-2"
      >
        <i class="i-lucide-user-round size-8 text-n-slate-10" />
      </div>
      <h3 class="text-base font-medium text-n-slate-12">
        {{ t('AGENT_AVAILABILITY_REPORT.EMPTY_AGENT_TITLE') }}
      </h3>
      <p class="max-w-sm text-sm text-n-slate-10">
        {{ t('AGENT_AVAILABILITY_REPORT.EMPTY_AGENT_DESCRIPTION') }}
      </p>
    </div>

    <AgentAvailabilityDetail
      v-else-if="agentId && selectedAgent"
      :agent="selectedAgent"
      :since="dayStart"
      :until="dayEnd"
      :now="now"
      :show-now-marker="isTodaySelected"
    />

    <AvailabilityTeamTimeline
      v-else
      :agents="agents"
      :since="dayStart"
      :until="dayEnd"
      :now="now"
      :show-now-marker="isTodaySelected"
    />
  </div>
</template>
