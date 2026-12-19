<script setup>
import { computed, nextTick } from 'vue';
import { useMapGetter } from 'dashboard/composables/store';
import { useUISettings } from 'dashboard/composables/useUISettings';
import { FEATURE_FLAGS } from 'dashboard/featureFlags';
import { needsResolutionMacro } from 'dashboard/helper/alejandroResolution';
import NextButton from 'dashboard/components-next/button/Button.vue';

const chat = useMapGetter('getSelectedChat');
const userId = useMapGetter('getCurrentUserID');
const accountId = useMapGetter('getCurrentAccountId');
const hasFeature = useMapGetter('accounts/isFeatureEnabledonAccount');
const { updateUISettings } = useUISettings();

const visible = computed(
  () =>
    needsResolutionMacro(chat.value, accountId.value, userId.value) &&
    hasFeature.value(accountId.value, FEATURE_FLAGS.MACROS)
);

async function openMacros() {
  if (!visible.value) return;
  const id = chat.value.id;
  // Expand the existing sidebar. Only its manual controls can run a macro.
  updateUISettings({
    is_contact_sidebar_open: true,
    is_copilot_panel_open: false,
    is_macro_open: true,
  });
  await nextTick();
  if (!visible.value || chat.value.id !== id) return;
  document
    .querySelector(`[data-macros-for="${id}"]`)
    ?.scrollIntoView({ block: 'nearest' });
}
</script>

<template>
  <div
    v-if="visible"
    class="flex items-center justify-between gap-2 bg-n-surface-2 px-3 py-1 text-xs text-n-slate-11"
  >
    <span>{{ $t('MACROS.ALEJANDRO_REMINDER') }}</span>
    <NextButton xs ghost :label="$t('MACROS.HEADER')" @click="openMacros" />
  </div>
</template>
