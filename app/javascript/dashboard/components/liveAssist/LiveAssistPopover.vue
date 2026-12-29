<script setup>
// [brandpatch] A popover of the live assistant. It is drawn at the end of the
// page, far from its button, so the keyboard goes in with it and comes back.
import { nextTick, useTemplateRef } from 'vue';
import Popover from 'dashboard/components-next/popover/Popover.vue';

const content = useTemplateRef('content');
let opener = null;

const enter = async () => {
  opener = document.activeElement;
  // In a small window it says that it is open before it draws anything.
  await nextTick();
  content.value?.querySelector('button')?.focus({ preventScroll: true });
};

const leave = () => {
  if (content.value.contains(document.activeElement)) opener.focus();
};
</script>

<template>
  <Popover @show="enter" @hide="leave">
    <template #default="{ isOpen }">
      <slot :is-open="isOpen" />
    </template>
    <template #content="{ hide }">
      <div ref="content">
        <slot name="content" :hide="hide" />
      </div>
    </template>
  </Popover>
</template>
