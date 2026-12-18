<script setup>
import { useI18n } from 'vue-i18n';
import ReportHeader from './components/ReportHeader.vue';

const { t } = useI18n();
</script>

<template>
  <div class="flex flex-col gap-4">
    <ReportHeader
      :header-title="t('AGENT_AVAILABILITY_REPORT.HEADER')"
      :header-description="t('AGENT_AVAILABILITY_REPORT.DESCRIPTION')"
    />
  </div>
</template>
