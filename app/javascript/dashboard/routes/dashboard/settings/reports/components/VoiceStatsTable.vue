<script setup>
import { computed, h, ref } from 'vue';
import {
  useVueTable,
  createColumnHelper,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
} from '@tanstack/vue-table';
import { useI18n } from 'vue-i18n';
import { useUISettings } from 'dashboard/composables/useUISettings';

import Table from 'dashboard/components/table/Table.vue';
import Pagination from 'dashboard/components/table/Pagination.vue';
import BaseCell from 'dashboard/components/table/BaseCell.vue';
import EmptyState from 'dashboard/components/widgets/EmptyState.vue';
import AgentCell from './overview/AgentCell.vue';

const props = defineProps({
  grouping: {
    type: String,
    required: true,
    validator: value => ['agent', 'inbox'].includes(value),
  },
  rows: {
    type: Array,
    default: () => [],
  },
  section: {
    type: String,
    required: true,
    validator: value =>
      ['attention', 'outbound', 'conversations'].includes(value),
  },
});

const { t } = useI18n();
const { uiSettings, updateUISettings } = useUISettings();

const PAGE_SIZE_KEY = 'voice_report_table_page_size';

const getPageSize = () => uiSettings.value[PAGE_SIZE_KEY] || 10;
const handlePageSizeChange = pageSize =>
  updateUISettings({ [PAGE_SIZE_KEY]: pageSize });

// Blank rather than a zero where the metric had nothing behind it: an agent
// who never picked up has no time to answer, and a zero there would read as
// answering instantly. BaseCell turns a blank into the same dash the other
// report tables use.
const formatSeconds = value => {
  if (value === null || value === undefined) return '';
  if (value < 60) return `${value}s`;

  return `${Math.floor(value / 60)}m ${Math.round(value % 60)}s`;
};

const FORMATTERS = {
  // A real agent always gets a number here, zero included, since a zero is
  // itself the finding. Only the unassigned row sends nothing, and that must
  // read as blank rather than as a zero it did not earn.
  count: value =>
    value === null || value === undefined ? '' : String(value),
  percent: value =>
    value === null || value === undefined ? '' : `${Math.round(value * 100)}%`,
  seconds: formatSeconds,
  minutes: value =>
    value === null || value === undefined ? '' : value.toFixed(2),
};

const cellFor = format => cellProps =>
  h(BaseCell, { content: FORMATTERS[format](cellProps.getValue()) });

// Grouped by the question each section answers, so no table carries more
// columns than can be read at a glance. Missed calls and response rate exist
// only per agent — they count turns an agent was offered, which an inbox does
// not have — so the inbox measures the same section by what nobody took.
const SECTION_COLUMNS = {
  attention: {
    agent: [
      ['callsAnswered', 'ANSWERED', 'count'],
      ['missedCalls', 'MISSED', 'count'],
      ['responseRate', 'RESPONSE_RATE', 'percent'],
      ['avgTimeToAnswer', 'TIME_TO_ANSWER', 'seconds'],
      ['callMinutes', 'MINUTES', 'minutes'],
    ],
    inbox: [
      ['callsAnswered', 'ANSWERED', 'count'],
      ['unattendedCalls', 'UNATTENDED', 'count'],
      ['avgTimeToAnswer', 'TIME_TO_ANSWER', 'seconds'],
      ['callMinutes', 'MINUTES', 'minutes'],
      ['aiResolvedCalls', 'AI_RESOLVED', 'count'],
      ['aiUnconfirmedCalls', 'AI_UNCONFIRMED', 'count'],
      ['aiHandedOffCalls', 'AI_HANDED_OFF', 'count'],
      ['aiAbandonedCalls', 'AI_ABANDONED', 'count'],
      ['aiResolutionRate', 'AI_RESOLUTION_RATE', 'percent'],
      ['aiMinutes', 'AI_MINUTES', 'minutes'],
    ],
  },
  outbound: {
    agent: [
      ['outboundCalls', 'OUTBOUND', 'count'],
      ['outboundCallMinutes', 'OUTBOUND_MINUTES', 'minutes'],
      ['avgOutboundDuration', 'AVG_OUTBOUND', 'seconds'],
    ],
    inbox: [
      ['outboundCalls', 'OUTBOUND', 'count'],
      ['outboundCallMinutes', 'OUTBOUND_MINUTES', 'minutes'],
      ['avgOutboundDuration', 'AVG_OUTBOUND', 'seconds'],
    ],
  },
  conversations: {
    agent: [
      ['notes', 'NOTES', 'count'],
      ['resolvedConversations', 'RESOLVED', 'count'],
    ],
    inbox: [
      ['notes', 'NOTES', 'count'],
      ['resolvedConversations', 'RESOLVED', 'count'],
    ],
  },
};

const columnHelper = createColumnHelper();

// The default metric of each section: what somebody opening the report wants
// ranked, rather than the alphabetical order that made them page through every
// agent to find the ones who worked.
const DEFAULT_SORT_BY = {
  attention: 'callsAnswered',
  outbound: 'outboundCalls',
  conversations: 'resolvedConversations',
};

// Held here rather than inside the table because the comparator needs to know
// which way the column points before it can place the rows with no value.
const sorting = ref([{ id: DEFAULT_SORT_BY[props.section], desc: true }]);

// A metric with nothing behind it belongs at the bottom whichever way the
// column points: it is not a low score, it is an absence. The builder sends
// real nulls for it — every agent metric on the unassigned row, and
// responseRate/avgTimeToAnswer for anyone who answered nothing — plus the name
// of that same row.
//
// Neither of TanStack's own answers does that on 8.20. A null sorts as an
// ordinary value, and sortUndefined only takes a number there, which places the
// missing ones before the direction is applied, so they surface on top
// descending — the one place they should never be. The string form that is
// applied afterwards only arrives in 8.21.
//
// So the comparator carries the rule. getSortedRowModel negates it for a
// descending sort, which is why the absent side returns a value already
// inverted: negated, it still points down the table. Cells are untouched —
// they render from the original row.
const isMissing = value => value === null || value === undefined;

const compareValues = (a, b) =>
  typeof a === 'string' || typeof b === 'string'
    ? String(a).localeCompare(String(b))
    : a - b;

const sortMissingLast = desc => (rowA, rowB, columnId) => {
  const a = rowA.getValue(columnId);
  const b = rowB.getValue(columnId);
  if (isMissing(a) && isMissing(b)) return 0;
  if (isMissing(a)) return desc ? -1 : 1;
  if (isMissing(b)) return desc ? 1 : -1;

  return compareValues(a, b);
};

// AgentCell reads agent/email/thumbnail off the row, so the rows are shaped to
// match it and the avatar treatment is shared with the overview report rather
// than reimplemented.
const columns = computed(() => {
  const isAgent = props.grouping === 'agent';
  // Read reactively so the comparator is rebuilt whenever the direction flips.
  const sortingFn = sortMissingLast(sorting.value[0]?.desc ?? false);

  const nameColumn = isAgent
    ? columnHelper.accessor('agent', {
        sortingFn,
        header: t('VOICE_REPORTS.COLUMNS.AGENT'),
        // The unassigned row is not a person, so it gets the plain label
        // instead of an avatar and an email it does not have.
        cell: cellProps =>
          cellProps.row.original.id === null
            ? h(BaseCell, { content: t('VOICE_REPORTS.UNASSIGNED') })
            : h(AgentCell, cellProps),
        size: 260,
      })
    : columnHelper.accessor('agent', {
        sortingFn,
        header: t('VOICE_REPORTS.COLUMNS.INBOX'),
        cell: cellProps => h(BaseCell, { content: cellProps.getValue() }),
        size: 260,
      });

  const sectionColumns = SECTION_COLUMNS[props.section][props.grouping];
  const metrics = sectionColumns.map(([key, label, format]) =>
    columnHelper.accessor(key, {
      sortingFn,
      header: t(`VOICE_REPORTS.COLUMNS.${label}`),
      cell: cellFor(format),
      size: 120,
    })
  );

  return [nameColumn, ...metrics];
});

// A row whose every metric in this section is empty has nothing to say here,
// so it is left out rather than shown as a line of dashes. That is the
// unassigned row in the sections it carries no figures for. Zeros are not
// empty: an agent who answered nothing still belongs in the table, and that
// zero is the point.
const tableData = computed(() => {
  const keys = SECTION_COLUMNS[props.section][props.grouping].map(
    ([key]) => key
  );

  return props.rows
    .filter(row =>
      keys.some(key => row[key] !== null && row[key] !== undefined)
    )
    .map(row => ({ ...row, agent: row.name }));
});

const table = useVueTable({
  get data() {
    return tableData.value;
  },
  get columns() {
    return columns.value;
  },
  state: {
    get sorting() {
      return sorting.value;
    },
  },
  onSortingChange: updater => {
    sorting.value =
      typeof updater === 'function' ? updater(sorting.value) : updater;
  },
  getCoreRowModel: getCoreRowModel(),
  // Ahead of pagination in TanStack, so page one is the top of whichever
  // criterion is selected rather than the first ten names.
  getSortedRowModel: getSortedRowModel(),
  getPaginationRowModel: getPaginationRowModel(),
  initialState: {
    pagination: { pageSize: getPageSize() },
  },
});
</script>

<template>
  <div class="flex flex-col flex-1 min-w-0">
    <Table :table="table" />
    <!-- Three sections share the page, so the pager only earns its space once
         a list is actually longer than a page. -->
    <Pagination
      v-if="tableData.length > getPageSize()"
      class="mt-2"
      :table="table"
      show-page-size-selector
      :default-page-size="getPageSize()"
      @page-size-change="handlePageSizeChange"
    />
    <EmptyState v-if="!tableData.length" :title="t('VOICE_REPORTS.EMPTY')" />
  </div>
</template>
