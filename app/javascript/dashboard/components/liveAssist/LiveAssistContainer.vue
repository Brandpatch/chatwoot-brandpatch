<script setup>
// [brandpatch] The live assistant's panel. Its page is another service inside an
// iframe; this side gives it a token and what the agent has on screen, and does
// the few things it asks for. It stays mounted while closed, because its timers
// have to keep warning.
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import {
  useEventListener,
  useMutationObserver,
  useThrottleFn,
} from '@vueuse/core';
import { useAlert } from 'dashboard/composables';
import { useMapGetter } from 'dashboard/composables/store';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import { useUISettings } from 'dashboard/composables/useUISettings';
import { useLiveAssistStore } from 'dashboard/stores/liveAssist';
import { useCallsStore } from 'dashboard/stores/calls';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import TwilioVoiceClient from 'dashboard/api/channel/voice/twilioVoiceClient';
import { REPLY_EDITOR_MODES } from 'dashboard/components/widgets/WootWriter/constants';
import {
  getEffectiveChannelType,
  removeSignature,
} from 'dashboard/helper/editorHelper';
import { isAConversationRoute } from 'dashboard/helper/routeHelpers';
import { BUS_EVENTS } from 'shared/constants/busEvents';
import { emitter } from 'shared/helpers/mitt';

// The page asks for a new token whenever the one it has stops working. If the
// tokens were refused for good (two secrets that differ), every agent would ask
// without pause, so the server gets at most one request in this time.
const TOKEN_REQUEST_GAP = 30 * 1000;
const LONGEST_RETRY_WAIT = 8 * 60 * 1000;

// Narrower than this, the panel leaves too little room for the conversation to
// open without being asked.
const WIDE_WINDOW = 1280;

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const liveAssist = useLiveAssistStore();
const callsStore = useCallsStore();
const { uiSettings } = useUISettings();
const { isEnabled, isOnConversationPage, isOpen, open, close } =
  useLiveAssist();

const currentChat = useMapGetter('getSelectedChat');
const getInbox = useMapGetter('inboxes/getInbox');
const replyMode = useMapGetter('draftMessages/getReplyEditorMode');
const getDraft = useMapGetter('draftMessages/get');
const messageSignature = useMapGetter('getMessageSignature');

const frame = useTemplateRef('frame');
const session = ref(null);
const isFrameReady = ref(false);

const frameOrigin = computed(() => new URL(session.value.url).origin);

const post = message => {
  if (!isFrameReady.value) return;
  frame.value?.contentWindow?.postMessage(message, frameOrigin.value);
};

const postToken = () => {
  const { token, expiresAt } = session.value;
  post({ type: 'assist:token', token, expiresAt });
};

const failedRequests = ref(0);

const requestToken = useThrottleFn(
  async () => {
    try {
      const { data } = await LiveAssistAPI.get();
      session.value = {
        url: data.url,
        token: data.token,
        expiresAt: data.expires_at,
      };
      postToken();
    } catch (error) {
      // The dashboard goes on without the assistant, and its page asks again.
      // The first token is what brings that page, so that one is asked for from
      // here, unless the answer was that there is no assistant.
      if (!session.value && error?.response?.status !== 404) {
        failedRequests.value += 1;
      }
    }
  },
  TOKEN_REQUEST_GAP,
  true
);

// Every failure doubles the wait, and there is never more than one timer.
let retryTimer = null;
watch(failedRequests, count => {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(
    requestToken,
    Math.min(TOKEN_REQUEST_GAP * 2 ** (count - 1), LONGEST_RETRY_WAIT)
  );
});

// The inbox view leaves its conversation selected when the agent goes to
// another screen, so the route has to say that one is open.
const openConversationId = computed(() => {
  const isOnConversation =
    isAConversationRoute(route.name) ||
    route.name === 'inbox_view_conversation';
  return (isOnConversation && currentChat.value.id) || null;
});

const isDark = ref(document.body.classList.contains('dark'));
useMutationObserver(
  document.body,
  () => {
    isDark.value = document.body.classList.contains('dark');
  },
  { attributes: true, attributeFilter: ['class'] }
);

const context = computed(() => {
  const { activeCall } = callsStore;
  return {
    type: 'assist:context',
    conversation: openConversationId.value
      ? { id: openConversationId.value }
      : null,
    call: activeCall
      ? { id: activeCall.callSid, conversationId: activeCall.conversationId }
      : null,
    open: isOpen.value,
    locale: locale.value,
    theme: isDark.value ? 'dark' : 'light',
  };
});

// The reply box listens to the first event and the editor inside it to the
// second one. Without both the text would be lost: the box has no editor while
// a voice message is being recorded, for one.
const hasReplyEditor = () =>
  [
    BUS_EVENTS.INSERT_INTO_NORMAL_EDITOR,
    BUS_EVENTS.INSERT_INTO_RICH_EDITOR,
  ].every(event => emitter.all.get(event)?.length);

const whyNotInsert = conversationId => {
  if (conversationId !== openConversationId.value) {
    return t('LIVE_ASSIST.INSERT_ELSEWHERE');
  }
  if (!currentChat.value.can_reply || !hasReplyEditor()) {
    return t('LIVE_ASSIST.INSERT_CLOSED');
  }
  if (replyMode.value === REPLY_EDITOR_MODES.NOTE) {
    return t('LIVE_ASSIST.INSERT_ON_NOTE');
  }
  return null;
};

// The reply box saves its draft when it loses the focus, so by the time the
// agent presses anything in the panel it says what is written. A signature is
// in it from the start, below the place where the agent writes.
const hasTextWithoutSpace = conversationId => {
  const draft = getDraft.value(
    `draft-${conversationId}-${REPLY_EDITOR_MODES.REPLY}`
  );
  const { channel_type: channelType, medium } = getInbox.value(
    currentChat.value.inbox_id
  );
  const written = removeSignature(
    draft,
    messageSignature.value || '',
    getEffectiveChannelType(channelType, medium)
  );
  return !!written.trim() && /\S$/.test(draft);
};

// As plain text on every channel: the event for rich text drops the space that
// keeps two sentences apart, and reaches every editor on the screen.
const insertIntoReply = ({ key, conversationId, text }) => {
  const problem = whyNotInsert(conversationId);
  if (problem) {
    useAlert(problem);
  } else {
    emitter.emit(
      BUS_EVENTS.INSERT_INTO_NORMAL_EDITOR,
      hasTextWithoutSpace(conversationId) ? ` ${text}` : text
    );
  }
  post({ type: 'assist:inserted', key, ok: !problem });
};

const goToConversation = ({ conversationId }) =>
  router.push({
    name: 'inbox_conversation',
    params: {
      accountId: route.params.accountId,
      conversation_id: conversationId,
    },
  });

const setStatus = ({ on, calls, level, count }) => {
  liveAssist.setStatus({ on, level, count });
  TwilioVoiceClient.liveAssist = calls === true;
};

const handlers = {
  'assist:ready': () => {
    isFrameReady.value = true;
    postToken();
    post(context.value);
  },
  'assist:need-token': requestToken,
  'assist:insert': insertIntoReply,
  'assist:go': goToConversation,
  'assist:close': close,
  'assist:status': setStatus,
};

// Any window can post a message here. Only the assistant's own page, in this
// very iframe, is listened to.
useEventListener(window, 'message', ({ source, origin, data }) => {
  if (!frame.value || source !== frame.value.contentWindow) return;
  if (origin !== frameOrigin.value) return;
  handlers[data?.type]?.(data);
});

// An iframe swallows the pointer, so whatever is dragged across it gets stuck:
// first of all the call widget, which can be taken anywhere. While a button is
// held anywhere else, the page lets the pointer through.
const isPointerDown = ref(false);
useEventListener(
  window,
  'pointerdown',
  () => {
    isPointerDown.value = true;
  },
  { capture: true }
);
useEventListener(
  window,
  ['pointerup', 'pointercancel'],
  () => {
    isPointerDown.value = false;
  },
  { capture: true }
);

watch(context, post);

// Nobody goes looking for a panel they have not heard of, so it opens by itself
// the first time. Opening and closing are both saved, so it never does it again.
watch(
  () => liveAssist.isOn && isOnConversationPage.value,
  canShow => {
    const isNew = uiSettings.value.is_live_assist_panel_open === undefined;
    if (canShow && isNew && window.innerWidth >= WIDE_WINDOW) open();
  }
);

watch(
  isEnabled,
  enabled => {
    if (enabled) requestToken();
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  clearTimeout(retryTimer);
  liveAssist.$reset();
  TwilioVoiceClient.liveAssist = false;
});
</script>

<template>
  <div
    v-if="isEnabled && session"
    data-live-assist-panel
    class="bg-n-surface-2 h-full overflow-hidden flex-col fixed top-0 ltr:right-0 rtl:left-0 z-40 w-full max-w-sm md:static md:w-[320px] md:min-w-[320px] ltr:border-l rtl:border-r border-n-weak 2xl:min-w-[360px] 2xl:w-[360px] shadow-lg md:shadow-none"
    :class="isOpen ? 'flex' : 'hidden'"
  >
    <iframe
      ref="frame"
      :src="session.url"
      :title="t('LIVE_ASSIST.TITLE')"
      allow="autoplay; clipboard-write"
      class="w-full h-full border-0"
      :class="{ 'pointer-events-none': isPointerDown }"
    />
  </div>
  <template v-else />
</template>
