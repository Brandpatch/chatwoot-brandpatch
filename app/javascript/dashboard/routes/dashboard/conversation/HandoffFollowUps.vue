<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useIntervalFn } from '@vueuse/core';
import { useAccount } from 'dashboard/composables/useAccount';
import { useMapGetter } from 'dashboard/composables/store';
import HandoffFollowUpsAPI from 'dashboard/api/handoffFollowUps';
import Button from 'dashboard/components-next/button/Button.vue';

const { t } = useI18n();
const { accountId, accountScopedRoute } = useAccount();
const getInbox = useMapGetter('inboxes/getInbox');
const getAgent = useMapGetter('agents/getAgentById');
const visibility = ref(document.visibilityState);
const syncVisibility = () => {
  visibility.value = document.visibilityState;
};
onMounted(() => document.addEventListener('visibilitychange', syncVisibility));
onUnmounted(() =>
  document.removeEventListener('visibilitychange', syncVisibility)
);

const queue = ref(null);
const loading = ref(false);
const failed = ref(false);
const refreshCount = ref(0);

const refresh = () => {
  if (!loading.value && visibility.value === 'visible') refreshCount.value += 1;
};

useIntervalFn(refresh, 60000);

watch(
  [accountId, visibility, refreshCount],
  async ([id, state], [previousId], onCleanup) => {
    if (id !== previousId) queue.value = null;
    if (state !== 'visible') return;

    const controller = new AbortController();
    const { signal } = controller;
    onCleanup(() => controller.abort());
    loading.value = true;
    failed.value = false;
    try {
      const { data } = await HandoffFollowUpsAPI.get(id, signal);
      if (!signal.aborted) queue.value = data;
    } catch {
      if (!signal.aborted) {
        queue.value = null;
        failed.value = true;
      }
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  },
  { immediate: true }
);

const owner = (id, teamId) => {
  if (!id && teamId) return t('HANDOFF_FOLLOW_UP.TEAM_ONLY');
  if (!id) return t('HANDOFF_FOLLOW_UP.UNASSIGNED');
  const agent = getAgent.value(id);
  return agent.available_name || agent.name || t('HANDOFF_FOLLOW_UP.ASSIGNED');
};

const waitTime = since => {
  const minutes = Math.floor((Date.now() / 1000 - since) / 60);
  if (minutes < 1) return t('HANDOFF_FOLLOW_UP.LESS_THAN_MINUTE');
  if (minutes < 60) return t('HANDOFF_FOLLOW_UP.MINUTES', { minutes });
  return t('HANDOFF_FOLLOW_UP.HOURS', {
    hours: Math.floor(minutes / 60),
    minutes: minutes % 60,
  });
};
</script>

<template>
  <section class="flex-1 min-w-0 p-5 overflow-auto text-n-slate-12">
    <header class="flex items-center justify-between gap-3">
      <h1 class="text-xl font-semibold">{{ t('HANDOFF_FOLLOW_UP.TITLE') }}</h1>
      <Button
        outline
        slate
        icon="i-lucide-refresh-cw"
        :label="t('HANDOFF_FOLLOW_UP.REFRESH')"
        :disabled="loading"
        :is-loading="loading"
        @click="refresh"
      />
    </header>
    <p class="mt-2 mb-5 text-sm text-n-slate-11">
      {{ t('HANDOFF_FOLLOW_UP.DESCRIPTION') }}
      <span v-if="queue" class="block">
        {{
          queue.assignment_retries
            ? t('HANDOFF_FOLLOW_UP.RETRIES_ON')
            : t('HANDOFF_FOLLOW_UP.RETRIES_OFF')
        }}
      </span>
    </p>
    <p v-if="failed" role="alert" class="text-n-ruby-11">
      {{ t('HANDOFF_FOLLOW_UP.ERROR') }}
    </p>
    <p v-else-if="!queue" role="status">
      {{ t('HANDOFF_FOLLOW_UP.LOADING') }}
    </p>
    <p v-else-if="!queue.total" role="status">
      {{ t('HANDOFF_FOLLOW_UP.EMPTY') }}
    </p>
    <template v-else>
      <p class="mb-3 text-sm text-n-slate-11" role="status">
        {{
          t('HANDOFF_FOLLOW_UP.COVERAGE', {
            shown: queue.items.length,
            total: queue.total,
            unassigned: queue.unassigned,
          })
        }}
      </p>
      <div class="overflow-x-auto">
        <table class="w-full text-sm text-start">
          <thead class="text-n-slate-11">
            <tr>
              <th class="py-3 pe-4 text-start">
                {{ t('HANDOFF_FOLLOW_UP.CONVERSATION') }}
              </th>
              <th class="pe-4 text-start">
                {{ t('HANDOFF_FOLLOW_UP.WAITING') }}
              </th>
              <th class="pe-4 text-start">
                {{ t('HANDOFF_FOLLOW_UP.CHANNEL') }}
              </th>
              <th class="pe-4 text-start">
                {{ t('HANDOFF_FOLLOW_UP.INBOX') }}
              </th>
              <th class="text-start">{{ t('HANDOFF_FOLLOW_UP.OWNER') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in queue.items"
              :key="row.display_id"
              class="border-t border-n-weak"
            >
              <td class="py-3 pe-4">
                <router-link
                  class="font-medium text-n-blue-11 hover:underline"
                  :to="
                    accountScopedRoute('inbox_conversation', {
                      conversation_id: row.display_id,
                    })
                  "
                >
                  #{{ row.display_id }}
                </router-link>
              </td>
              <td class="pe-4 whitespace-nowrap tabular-nums">
                {{ waitTime(row.waiting_since) }}
              </td>
              <td class="pe-4">
                <span v-if="row.chat" class="block">{{
                  t('HANDOFF_FOLLOW_UP.CHAT')
                }}</span>
                <span v-if="row.missed_calls" class="whitespace-nowrap">
                  {{ t('HANDOFF_FOLLOW_UP.MISSED_CALLS', row.missed_calls) }}
                </span>
              </td>
              <td class="pe-4">
                {{
                  getInbox(row.inbox_id).name ||
                  t('HANDOFF_FOLLOW_UP.INBOX_NUMBER', { id: row.inbox_id })
                }}
              </td>
              <td>{{ owner(row.assignee_id, row.team_id) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>
