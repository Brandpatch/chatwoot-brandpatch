<script setup>
// [brandpatch] One quiet line that says that a supervisor wrote something new to
// this agent, where they look for the help anyway.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useJustMoved } from 'dashboard/composables/useJustMoved';
import { useLiveAssistAdvice } from 'dashboard/composables/useLiveAssistAdvice';
import Button from 'dashboard/components-next/button/Button.vue';
import Icon from 'dashboard/components-next/icon/Icon.vue';

const props = defineProps({
  // Leaves its room empty while a customer or a call goes first: nothing around it
  // moves.
  keepsPlace: { type: Boolean, default: false },
});
const emit = defineEmits(['leave']);

const { t } = useI18n();
const { whatIsNew, news, open } = useLiveAssistAdvice();
const text = computed(() => (props.keepsPlace ? whatIsNew.value : news.value));

const read = () => {
  emit('leave');
  open();
};

const ignoreIfJustMoved = useJustMoved(() => news.value);
</script>

<template>
  <!-- There before it says something, or it would not be read out. -->
  <div role="status" class="empty:sr-only" @click.capture="ignoreIfJustMoved">
    <div
      v-if="text"
      class="flex items-center gap-2 text-sm"
      :class="{ invisible: !news }"
    >
      <Icon
        icon="i-lucide-lightbulb"
        class="flex-shrink-0 size-4 text-n-slate-11"
      />
      <span class="flex-1 min-w-0 break-words text-n-slate-12">{{ text }}</span>
      <Button
        data-test-id="live-assist-advice-read"
        faded
        slate
        xs
        class="flex-shrink-0"
        :label="t('LIVE_ASSIST.ADVICE.READ')"
        @click="read"
      />
    </div>
  </div>
</template>
