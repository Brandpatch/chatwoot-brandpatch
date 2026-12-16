<script setup>
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAlert } from 'dashboard/composables';
import { useAccount } from 'dashboard/composables/useAccount';
import { format, fromUnixTime, isToday } from 'date-fns';
import VoiceAPI from 'dashboard/api/channel/voice/voiceAPIClient';
import NextButton from 'dashboard/components-next/button/Button.vue';
import SectionLayout from './SectionLayout.vue';

const { t } = useI18n();
const { accountId } = useAccount();
const pause = ref(null);
const duration = ref('');
const busy = ref(false);

const localTime = epoch => {
  const when = fromUnixTime(epoch);
  return format(when, isToday(when) ? 'HH:mm' : 'd/M HH:mm');
};

const refresh = async () => {
  if (busy.value) return;

  const account = accountId.value;
  busy.value = true;
  try {
    const state = await VoiceAPI.getInboundCallPause();
    if (account === accountId.value) pause.value = state;
  } catch (error) {
    if (account === accountId.value) pause.value = null;
  } finally {
    if (account === accountId.value) busy.value = false;
  }
};

watch(
  accountId,
  () => {
    busy.value = false;
    pause.value = null;
    duration.value = '';
    refresh();
  },
  { immediate: true }
);

// Ask the server again at expiry. Never send a resume request from a timer,
// since another admin may already have started a different pause.
watch(pause, (state, previous, onCleanup) => {
  if (!state?.seconds_remaining) return;

  const timer = setTimeout(refresh, state.seconds_remaining * 1000);
  onCleanup(() => clearTimeout(timer));
});

const togglePause = async () => {
  if (busy.value || !pause.value) return;
  const desired = !pause.value.paused;
  if (desired && !duration.value) return;

  const account = accountId.value;
  busy.value = true;
  try {
    const state = await VoiceAPI.setInboundCallPause(desired, {
      duration: duration.value === 'manual' ? undefined : duration.value,
      startedAt: pause.value.paused_at,
    });
    if (account !== accountId.value) return;
    pause.value = state;
    duration.value = '';
    if (state.paused !== desired) {
      useAlert(t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.CHANGED'));
      return;
    }
    useAlert(
      t(
        desired
          ? 'GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.API.PAUSED'
          : 'GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.API.RESUMED'
      )
    );
  } catch (error) {
    if (account !== accountId.value) return;
    pause.value = null;
    useAlert(t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.API.ERROR'));
  } finally {
    if (account === accountId.value) busy.value = false;
  }
};
</script>

<template>
  <SectionLayout
    :title="t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.TITLE')"
    :description="t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.NOTE')"
    with-border
  >
    <div class="flex flex-wrap items-center gap-3" aria-live="polite">
      <template v-if="pause?.paused">
        <div class="text-sm">
          <p class="font-medium text-n-amber-11">
            {{
              t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.PAUSED_SINCE', {
                time: localTime(pause.paused_at),
              })
            }}
          </p>
          <p v-if="pause.paused_until">
            {{
              t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.RESUMES_AT', {
                time: localTime(pause.paused_until),
              })
            }}
          </p>
          <p v-else>
            {{ t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.MANUAL_NOTICE') }}
          </p>
        </div>
        <NextButton type="button" :disabled="busy" @click="togglePause">
          {{ t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.RESUME') }}
        </NextButton>
      </template>
      <template v-else-if="pause">
        <label for="call-pause-duration" class="text-sm">
          {{ t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.DURATION') }}
        </label>
        <select
          id="call-pause-duration"
          v-model="duration"
          class="!mb-0 !w-auto max-w-full text-sm"
          :disabled="busy"
        >
          <option disabled value="">
            {{ t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.CHOOSE_DURATION') }}
          </option>
          <option
            v-for="minutes in [15, 30, 60]"
            :key="minutes"
            :value="minutes"
          >
            {{
              t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.MINUTES', {
                count: minutes,
              })
            }}
          </option>
          <option value="manual">
            {{ t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.MANUAL') }}
          </option>
        </select>
        <NextButton
          type="button"
          amber
          :disabled="busy || !duration"
          @click="togglePause"
        >
          {{ t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.PAUSE') }}
        </NextButton>
      </template>
      <template v-else-if="!busy">
        <span class="text-sm text-n-ruby-11">
          {{ t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.API.LOAD_ERROR') }}
        </span>
        <NextButton type="button" slate outline @click="refresh">
          {{ t('GENERAL_SETTINGS.FORM.INBOUND_CALL_PAUSE.RETRY') }}
        </NextButton>
      </template>
    </div>
  </SectionLayout>
</template>
