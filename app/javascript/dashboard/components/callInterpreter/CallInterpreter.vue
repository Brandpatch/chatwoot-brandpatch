<script setup>
// [brandpatch] Where the interpreter of a call goes. Without permission for this
// call there is nothing here, and nothing of it is loaded.
import { defineAsyncComponent } from 'vue';
import { useCallInterpreterAccess } from 'dashboard/composables/useCallInterpreterAccess';

defineProps({
  inWidget: { type: Boolean, default: false },
});

const CallInterpreterPanel = defineAsyncComponent(
  () => import('./CallInterpreterPanel.vue')
);

const { isAllowed } = useCallInterpreterAccess();
</script>

<template>
  <CallInterpreterPanel v-if="isAllowed" :in-widget="inWidget" />
  <template v-else />
</template>
