import { computed, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { useAlert } from 'dashboard/composables';
import { useMapGetter } from 'dashboard/composables/store';
import { useUISettings } from 'dashboard/composables/useUISettings';
import { useCallsStore } from 'dashboard/stores/calls';
import { useLiveAssistStore } from 'dashboard/stores/liveAssist';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import { REPLY_EDITOR_MODES } from 'dashboard/components/widgets/WootWriter/constants';
import wootConstants from 'dashboard/constants/globals';
import { FEATURE_FLAGS } from 'dashboard/featureFlags';
import {
  getEffectiveChannelType,
  removeSignature,
} from 'dashboard/helper/editorHelper';
import { situationOf } from 'dashboard/helper/liveAssist';
import { ring } from 'dashboard/helper/liveAssistSound';
import {
  isAConversationRoute,
  isAInboxViewRoute,
} from 'dashboard/helper/routeHelpers';
import { BUS_EVENTS } from 'shared/constants/busEvents';
import { copyTextToClipboard } from 'shared/helpers/clipboard';
import { emitter } from 'shared/helpers/mitt';

// Two buttons one after the other, or a double click: one sentence.
const INSERT_GAP = 1000;

// The settings of the profile with the section in the column and unfolded.
const IN_SIGHT = {
  is_contact_sidebar_open: true,
  is_copilot_panel_open: false,
  is_live_assist_open: true,
};

/**
 * [brandpatch] The live assistant for the components: the only thing they use.
 * `LiveAssistSession` keeps it up to date, and nothing here asks for it.
 */
export function useLiveAssist() {
  const { t, locale } = useI18n();
  const route = useRoute();
  const router = useRouter();
  const callsStore = useCallsStore();
  const liveAssist = useLiveAssistStore();
  const { uiSettings, updateUISettings } = useUISettings();

  const accountId = useMapGetter('getCurrentAccountId');
  const isFeatureEnabledonAccount = useMapGetter(
    'accounts/isFeatureEnabledonAccount'
  );
  const currentChat = useMapGetter('getSelectedChat');
  const getInbox = useMapGetter('inboxes/getInbox');
  const replyMode = useMapGetter('draftMessages/getReplyEditorMode');
  const getDraft = useMapGetter('draftMessages/get');
  const messageSignature = useMapGetter('getMessageSignature');

  const isEnabled = computed(() =>
    isFeatureEnabledonAccount.value(
      accountId.value,
      FEATURE_FLAGS.LIVE_ASSIST_BRANDPATCH
    )
  );
  const me = computed(() => liveAssist.me);
  const isAdmin = computed(() => !!me.value?.admin);

  // Administrators turn people on and off from here, so they get it even while
  // they are off. Nobody does when the assistant does not answer.
  const isAvailable = computed(
    () =>
      isEnabled.value &&
      liveAssist.isReady &&
      (me.value.chats || me.value.calls || isAdmin.value)
  );

  // The inbox view leaves its conversation selected when the agent goes to
  // another screen, so the route has to say that one is open.
  const openConversationId = computed(() => {
    const isOnConversation =
      isAConversationRoute(route.name) || isAInboxViewRoute(route.name);
    return (isOnConversation && currentChat.value.id) || null;
  });

  const chatView = computed(() => {
    const { chat } = liveAssist.data;
    return chat?.conversationId === openConversationId.value ? chat : null;
  });

  const callView = computed(() => {
    const { call } = liveAssist.data;
    return call?.callId === callsStore.activeCall?.callSid ? call : null;
  });

  // Why `chatView` has something or nothing to show, see `situationOf`:
  // loading, off, offAdmin, onlyCalls, onlyChats, notHeard, unknown, notYours,
  // bot, nobody or chat.
  const situation = computed(() =>
    situationOf(
      { me: me.value, chat: chatView.value, known: liveAssist.known },
      {
        isAnswered:
          liveAssist.answeredFor?.conversation === openConversationId.value,
        isTalking:
          !callView.value &&
          callsStore.activeCall?.conversationId === openConversationId.value,
      }
    )
  );

  const clockOf = conversationId =>
    liveAssist.clocks.find(clock => clock.conversationId === conversationId) ??
    null;

  // Nearly all the agents speak Spanish, whatever the language of their browser.
  const own = computed(() => (/^en\b/i.test(locale.value) ? 'en' : 'es'));
  const words = text => text[own.value];
  const sentence = (view, text) => text[view.language] ?? text.es;
  // What a sentence for the customer says. Nothing when the agent can read it: a
  // text that is not in the language of the customer comes in Spanish.
  const meaning = (view, text) =>
    sentence(view, text) === words(text) ? '' : words(text);

  // Resolves with the new view, or with nothing when it was not saved.
  const mark = async (view, change) => {
    try {
      return await liveAssist.mark(view, change);
    } catch {
      useAlert(t('LIVE_ASSIST.NOT_SAVED'));
      return null;
    }
  };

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
  // agent presses a button it says what is written: a button that keeps the
  // focus in the box (`mousedown.prevent`) would break this. A signature is in
  // it from the start, below the place where the agent writes.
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

  // In a small window the column is over the conversation and its reply box.
  const uncoverReply = () => {
    const isSmallScreen =
      window.innerWidth < wootConstants.SMALL_SCREEN_BREAKPOINT;
    if (isSmallScreen && uiSettings.value.is_contact_sidebar_open) {
      updateUISettings({ is_contact_sidebar_open: false });
    }
  };

  // What the agent used, or tried to, stays where it is, see `settledView`.
  const use = view => {
    liveAssist.used = view;
  };
  const setWriting = isWriting => {
    liveAssist.isWriting = isWriting;
  };

  // As plain text on every channel: the event for rich text drops the space that
  // keeps two sentences apart, and reaches every editor on the screen.
  const insert = (view, text) => {
    const { conversationId } = view;
    use(view);
    if (performance.now() - liveAssist.insertedAt < INSERT_GAP) return false;
    const problem = whyNotInsert(conversationId);
    if (problem) {
      useAlert(problem);
      return false;
    }
    liveAssist.insertedAt = performance.now();
    emitter.emit(
      BUS_EVENTS.INSERT_INTO_NORMAL_EDITOR,
      hasTextWithoutSpace(conversationId) ? ` ${text}` : text
    );
    uncoverReply();
    return true;
  };

  const copy = async text => {
    try {
      await copyTextToClipboard(text);
      return true;
    } catch {
      useAlert(t('LIVE_ASSIST.NOT_COPIED'));
      return false;
    }
  };

  const goTo = conversationId =>
    router.push({
      name: 'inbox_conversation',
      params: {
        accountId: route.params.accountId,
        conversation_id: conversationId,
      },
    });

  // The section is the element with `data-live-assist-section`, and its first
  // button is its header. On a screen without a conversation it is the one of the
  // call.
  const openSection = async () => {
    const isInSight = Object.keys(IN_SIGHT).every(
      key => uiSettings.value[key] === IN_SIGHT[key]
    );
    if (!isInSight) updateUISettings(IN_SIGHT);
    if (!openConversationId.value) await goTo(callView.value.conversationId);
    await nextTick();
    // The focus brings it into view, and moves nothing when it already is: the
    // name and the phone of the customer are right above.
    document.querySelector('[data-live-assist-section] button')?.focus();
  };

  const toggleMute = () => {
    liveAssist.isMuted = !liveAssist.isMuted;
    if (!liveAssist.isMuted) ring('soon');
  };

  const welcome = () => {
    liveAssist.isWelcomed = true;
  };

  // `undefined` for a note that the agent has neither folded nor opened.
  const foldOf = key => liveAssist.folds.find(([one]) => one === key)?.[1];

  // What was loaded, or null: the dialog says so in its own place.
  const orNull = request => request.catch(() => null);
  const loadRules = () => orNull(LiveAssistAPI.rules());
  const loadTeam = () => orNull(LiveAssistAPI.team());

  // `change` is `{ chats }` or `{ calls }`. Resolves with the whole team.
  const setTeam = async (person, change) => {
    const team = await orNull(
      LiveAssistAPI.setTeam({ id: person.id, ...change })
    );
    if (!team) useAlert(t('LIVE_ASSIST.NOT_SAVED'));
    return team;
  };

  return {
    isEnabled,
    isAvailable,
    me,
    isAdmin,
    isLost: computed(() => liveAssist.isLost),
    openConversationId,
    chatView,
    callView,
    situation,
    now: computed(() => liveAssist.now),
    clocks: computed(() => liveAssist.clocks),
    clockOf,
    own,
    words,
    sentence,
    meaning,
    mark,
    use,
    setWriting,
    insert,
    copy,
    openSection,
    goTo,
    uncoverReply,
    isMuted: computed(() => liveAssist.isMuted),
    toggleMute,
    isWelcomed: computed(() => liveAssist.isWelcomed),
    welcome,
    foldOf,
    fold: (key, isFolded) => liveAssist.fold(key, isFolded),
    loadRules,
    loadTeam,
    setTeam,
  };
}
