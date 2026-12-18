<script setup>
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  STATE_FILL_CLASSES,
  formatClock,
  formatDuration,
} from '../../helpers/availabilityHelper';

const props = defineProps({
  spans: {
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
  size: {
    type: String,
    default: 'sm',
    validator: value => ['sm', 'lg'].includes(value),
  },
});

const { t } = useI18n();

const stateLabels = computed(() => ({
  available: t('AGENT_AVAILABILITY_REPORT.STATES.AVAILABLE'),
  busy: t('AGENT_AVAILABILITY_REPORT.STATES.BUSY'),
  offline: t('AGENT_AVAILABILITY_REPORT.STATES.OFFLINE'),
  unknown: t('AGENT_AVAILABILITY_REPORT.STATES.UNKNOWN'),
}));
const stateLabel = state =>
  stateLabels.value[state] || stateLabels.value.unknown;

const VIEWBOX_WIDTH = 1440;
const SIZES = {
  sm: { height: 24, class: 'h-6' },
  lg: { height: 40, class: 'h-10' },
};

const sizeConfig = computed(() => SIZES[props.size]);
const rangeSeconds = computed(() => props.until - props.since);

const segments = computed(() => {
  if (rangeSeconds.value <= 0) return [];

  return props.spans
    .map(span => {
      const start = Math.max(span.startedAt, props.since);
      const end = Math.min(span.endedAt, props.until);
      if (end <= start) return null;

      return {
        ...span,
        x: ((start - props.since) / rangeSeconds.value) * VIEWBOX_WIDTH,
        width: ((end - start) / rangeSeconds.value) * VIEWBOX_WIDTH,
        durationSeconds: span.durationSeconds ?? end - start,
      };
    })
    .filter(Boolean);
});

const markerX = computed(() => {
  if (!props.showNowMarker || !props.now || rangeSeconds.value <= 0) {
    return null;
  }
  if (props.now < props.since || props.now > props.until) return null;

  const x = ((props.now - props.since) / rangeSeconds.value) * VIEWBOX_WIDTH;
  return Math.min(Math.max(x, 1), VIEWBOX_WIDTH - 1);
});

const tooltipFor = segment =>
  t('AGENT_AVAILABILITY_REPORT.TOOLTIP', {
    state: stateLabel(segment.state),
    start: formatClock(segment.startedAt, { endOfDay: props.until }),
    end: formatClock(segment.endedAt, { endOfDay: props.until }),
    duration: formatDuration(segment.durationSeconds),
  });
</script>

<template>
  <svg
    :viewBox="`0 0 ${VIEWBOX_WIDTH} ${sizeConfig.height}`"
    preserveAspectRatio="none"
    class="block w-full overflow-hidden rounded-md"
    :class="sizeConfig.class"
    role="img"
    :aria-label="t('AGENT_AVAILABILITY_REPORT.TIMELINE_ARIA_LABEL')"
  >
    <rect
      :width="VIEWBOX_WIDTH"
      :height="sizeConfig.height"
      class="fill-n-slate-3"
    />
    <rect
      v-for="(segment, index) in segments"
      :key="`${segment.state}-${segment.startedAt}-${index}`"
      v-tooltip="{
        content: tooltipFor(segment),
        delay: { show: 100, hide: 0 },
      }"
      :x="segment.x"
      y="0"
      :width="segment.width"
      :height="sizeConfig.height"
      :class="STATE_FILL_CLASSES[segment.state]"
      class="transition-opacity hover:opacity-80"
    />
    <line
      v-if="markerX !== null"
      :x1="markerX"
      :x2="markerX"
      y1="0"
      :y2="sizeConfig.height"
      class="stroke-n-slate-12"
      stroke-width="2"
      vector-effect="non-scaling-stroke"
    />
  </svg>
</template>
