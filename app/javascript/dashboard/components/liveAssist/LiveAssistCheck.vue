<script setup>
// [brandpatch] One thing that cannot be missing: ticked by the live assistant
// when it sees it, or by the agent when it did not.
import { computed, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { isOver } from 'dashboard/helper/liveAssistView';
import Button from 'dashboard/components-next/button/Button.vue';
import Checkbox from 'dashboard/components-next/checkbox/Checkbox.vue';
import Label from 'dashboard/components-next/label/Label.vue';
import LiveAssistSentence from './LiveAssistSentence.vue';

const props = defineProps({
  view: { type: Object, required: true },
  check: { type: Object, required: true },
  canTick: { type: Boolean, default: false },
  canSpeak: { type: Boolean, default: false },
});

const emit = defineEmits(['tick']);

const { t } = useI18n();
const { words } = useLiveAssist();

const isOpen = ref(false);
const detailsId = useId();

const isDone = computed(() => props.check.state === 'done');
const isCall = computed(() => props.view.kind === 'call');

const seen = computed(() => {
  if (!isDone.value) {
    return isCall.value
      ? t('LIVE_ASSIST.CHECKS.NOT_HEARD')
      : t('LIVE_ASSIST.CHECKS.NOT_SEEN');
  }
  if (props.check.by === 'agent') return t('LIVE_ASSIST.CHECKS.BY_HAND');
  return isCall.value
    ? t('LIVE_ASSIST.CHECKS.HEARD')
    : t('LIVE_ASSIST.CHECKS.SEEN');
});
</script>

<template>
  <li data-test-id="live-assist-check" class="flex flex-col gap-1">
    <div class="flex items-start gap-2">
      <label
        class="flex items-start flex-1 min-w-0 gap-2 py-1 text-sm cursor-pointer"
      >
        <Checkbox
          class="flex-shrink-0 mt-0.5"
          :model-value="isDone"
          :disabled="!canTick"
          @update:model-value="done => emit('tick', done)"
        />
        <span
          class="min-w-0"
          :class="isDone ? 'text-n-slate-11' : 'text-n-slate-12'"
        >
          {{ words(check.title) }}
        </span>
      </label>
      <Label
        v-if="check.state === 'late'"
        :label="
          isOver(view)
            ? t('LIVE_ASSIST.CHECKS.MISSED')
            : t('LIVE_ASSIST.CHECKS.LATE')
        "
        color="ruby"
        compact
        class="mt-0.5"
      />
      <Button
        v-tooltip.left="t('LIVE_ASSIST.CHECKS.DETAILS')"
        data-test-id="live-assist-check-details"
        slate
        ghost
        xs
        icon="i-lucide-info"
        class="flex-shrink-0 mt-0.5"
        :aria-label="
          t('LIVE_ASSIST.CHECKS.DETAILS_OF', { title: words(check.title) })
        "
        :aria-expanded="isOpen"
        :aria-controls="isOpen ? detailsId : undefined"
        @click="isOpen = !isOpen"
      />
    </div>
    <div v-if="isOpen" :id="detailsId" class="flex flex-col gap-2 pb-2 ms-6">
      <p v-if="!isDone" class="mb-0 text-sm text-n-slate-11">
        {{ words(check.help) }}
      </p>
      <p class="mb-0 text-xs break-words text-n-slate-11">
        {{ seen }}
        <q v-if="check.quote" :lang="view.language">{{ check.quote }}</q>
      </p>
      <template v-if="!isDone && canSpeak">
        <LiveAssistSentence
          v-for="(say, index) in check.say"
          :key="index"
          :view="view"
          :text="say"
        />
      </template>
    </div>
  </li>
</template>
