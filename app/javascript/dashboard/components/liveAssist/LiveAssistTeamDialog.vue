<script setup>
// [brandpatch] Who has the live assistant, in chats and in calls. Only for
// administrators.
import { ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { agoText } from 'dashboard/helper/liveAssist';
import Avatar from 'dashboard/components-next/avatar/Avatar.vue';
import Switch from 'dashboard/components-next/switch/Switch.vue';
import LiveAssistDialog from './LiveAssistDialog.vue';

const { t } = useI18n();
const { loadTeam, setTeam, now } = useLiveAssist();

const dialog = useTemplateRef('dialog');
const team = ref(null);
defineExpose({ open: () => dialog.value.open() });

const seen = ({ seenAt }) => {
  if (!seenAt) return t('LIVE_ASSIST.TEAM.NEVER_SEEN');
  const time = agoText(now.value - seenAt, {
    now: t('LIVE_ASSIST.TEAM.A_MOMENT'),
    minutes: minutes => t('LIVE_ASSIST.MINUTES', { minutes }),
    hours: hours => t('LIVE_ASSIST.TEAM.HOURS', { hours }),
    days: days => t('LIVE_ASSIST.TEAM.DAYS', { days }),
  });
  return t('LIVE_ASSIST.TEAM.SEEN', { time });
};

// Seen at once. The answer, with the whole team, says how it was left.
const turn = async (person, change) => {
  const before = { chats: person.chats, calls: person.calls };
  Object.assign(person, change);
  const saved = await setTeam(person, change);
  if (saved) team.value = saved;
  else Object.assign(person, before);
};
</script>

<template>
  <LiveAssistDialog
    ref="dialog"
    v-model="team"
    :title="t('LIVE_ASSIST.TEAM.TITLE')"
    :description="t('LIVE_ASSIST.TEAM.HELP')"
    :load="loadTeam"
  >
    <p v-if="!team.people.length" class="mb-0 text-sm text-n-slate-11">
      {{ t('LIVE_ASSIST.TEAM.NOBODY') }}
    </p>
    <table v-else class="w-full text-sm">
      <thead class="text-n-slate-11">
        <tr class="border-b border-n-weak">
          <th class="py-2 font-medium text-start">
            {{ t('LIVE_ASSIST.TEAM.NAME') }}
          </th>
          <th class="w-20 py-2 font-medium text-center">
            {{ t('LIVE_ASSIST.TEAM.CHATS') }}
          </th>
          <th class="w-20 py-2 font-medium text-center">
            {{ t('LIVE_ASSIST.TEAM.CALLS') }}
          </th>
        </tr>
      </thead>
      <tbody class="divide-y divide-n-weak">
        <tr
          v-for="person in team.people"
          :key="person.id"
          data-test-id="live-assist-person"
        >
          <td class="py-2">
            <div class="flex items-center gap-2">
              <Avatar :name="person.name" :size="32" rounded-full />
              <div class="min-w-0">
                <p class="mb-0 truncate text-n-slate-12">{{ person.name }}</p>
                <p class="mb-0 text-xs text-n-slate-11">{{ seen(person) }}</p>
              </div>
            </div>
          </td>
          <td class="py-2 text-center">
            <Switch
              :model-value="person.chats"
              :aria-label="`${t('LIVE_ASSIST.TEAM.CHATS')}: ${person.name}`"
              @update:model-value="chats => turn(person, { chats })"
            />
          </td>
          <td class="py-2 text-center">
            <Switch
              :model-value="person.calls"
              :aria-label="`${t('LIVE_ASSIST.TEAM.CALLS')}: ${person.name}`"
              @update:model-value="calls => turn(person, { calls })"
            />
          </td>
        </tr>
      </tbody>
    </table>
  </LiveAssistDialog>
</template>
