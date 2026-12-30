<script setup>
// [brandpatch] The language that what the agent wrote goes to the customer in.
// It starts with the one of the customer, which is not always known.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import Button from 'dashboard/components-next/button/Button.vue';

defineProps({
  to: { type: String, required: true },
  size: { type: String, default: 'sm' },
});

defineEmits(['choose']);

const { t } = useI18n();

const languages = computed(() => ({
  es: t('LIVE_ASSIST.CLEAR.LANGUAGES.ES'),
  en: t('LIVE_ASSIST.CLEAR.LANGUAGES.EN'),
  pt: t('LIVE_ASSIST.CLEAR.LANGUAGES.PT'),
}));
</script>

<template>
  <div role="group" :aria-label="t('LIVE_ASSIST.CLEAR.LANGUAGE')" class="flex">
    <Button
      v-for="(name, language) in languages"
      :key="language"
      data-test-id="live-assist-clear-language"
      type="button"
      ghost
      :size="size"
      :color="language === to ? 'blue' : 'slate'"
      :label="name"
      :aria-pressed="language === to"
      @click="$emit('choose', language)"
    />
  </div>
</template>
