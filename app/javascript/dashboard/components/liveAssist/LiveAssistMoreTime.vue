<script setup>
// [brandpatch] Asks the customer for more minutes. In a chat it writes the
// sentence, and sending it moves the clock. In a call the agent says it, and then
// the clock starts again.
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import Button from 'dashboard/components-next/button/Button.vue';

const props = defineProps({
  view: { type: Object, required: true },
  // With the minutes under the title, where they do not fit beside it.
  isStacked: { type: Boolean, default: false },
});

const emit = defineEmits(['asked']);

const { t } = useI18n();
const { insert, mark, own, sentence, meaning } = useLiveAssist();

const isCall = computed(() => props.view.kind === 'call');
// By its number: each answer of the service brings new objects.
const minutes = ref(null);
const picked = computed(() =>
  props.view.timer.more.find(more => more.minutes === minutes.value)
);

const means = computed(() => {
  const text = picked.value && meaning(props.view, picked.value.text);
  return text && t('LIVE_ASSIST.MEANS', { text });
});

watch(
  () => props.view.timer.dueAt,
  () => {
    minutes.value = null;
  }
);

const pick = more => {
  if (isCall.value) {
    minutes.value = more.minutes;
  } else if (insert(props.view, sentence(props.view, more.text))) {
    emit('asked');
  }
};

const startClock = () => {
  mark(props.view, { timer: 'start', minutes: minutes.value });
  minutes.value = null;
  emit('asked');
};
</script>

<template>
  <div class="flex flex-col gap-2">
    <div
      role="group"
      :aria-label="t('LIVE_ASSIST.MORE_TIME')"
      class="flex"
      :class="isStacked ? 'flex-col gap-1' : 'flex-wrap items-center gap-2'"
    >
      <span class="text-xs text-n-slate-11" aria-hidden="true">
        {{ t('LIVE_ASSIST.MORE_TIME') }}
      </span>
      <div class="flex flex-wrap gap-1">
        <Button
          v-for="more in view.timer.more"
          :key="more.minutes"
          data-test-id="live-assist-minutes"
          :color="picked === more ? 'blue' : 'slate'"
          faded
          xs
          :label="t('LIVE_ASSIST.MINUTES', { minutes: more.minutes })"
          :aria-label="t('LIVE_ASSIST.ASK_MINUTES', { minutes: more.minutes })"
          :aria-pressed="isCall ? picked === more : undefined"
          @click="pick(more)"
        />
      </div>
    </div>
    <div v-if="picked" class="flex items-start gap-2">
      <div class="flex-1 min-w-0">
        <p class="mb-0 text-sm text-n-slate-12" :lang="view.language">
          {{ sentence(view, picked.text) }}
        </p>
        <p
          v-if="means"
          data-test-id="live-assist-minutes-means"
          class="mb-0 text-xs text-n-slate-11"
          :lang="own"
        >
          {{ means }}
        </p>
      </div>
      <Button
        data-test-id="live-assist-start"
        sm
        class="flex-shrink-0"
        :label="t('LIVE_ASSIST.SAID')"
        @click="startClock"
      />
    </div>
  </div>
</template>
