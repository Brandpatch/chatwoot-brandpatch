import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useAlert } from 'dashboard/composables';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import { useCallsStore } from 'dashboard/stores/calls';
import { useLiveAssistStore } from 'dashboard/stores/liveAssist';
import { BUS_EVENTS } from 'shared/constants/busEvents';
import { emitter } from 'shared/helpers/mitt';
import { useLiveAssist } from '../useLiveAssist';

const state = vi.hoisted(() => ({}));

vi.mock('vue-router', () => ({
  useRoute: () => state.route,
  useRouter: () => ({ push: state.push }),
}));
vi.mock('dashboard/composables', () => ({ useAlert: vi.fn() }));
vi.mock('dashboard/api/liveAssist', () => ({
  default: { mark: vi.fn(), rules: vi.fn(), team: vi.fn(), setTeam: vi.fn() },
}));
vi.mock('dashboard/api/channel/voice/twilioVoiceClient', () => ({
  default: {},
}));
vi.mock('dashboard/composables/useUISettings', () => ({
  useUISettings: () => ({
    uiSettings: state.uiSettings,
    updateUISettings: state.updateUISettings,
  }),
}));
vi.mock('dashboard/composables/store', () => ({
  useMapGetter: key => state.getters[key],
}));

const ME = { id: 7, name: 'Eva', admin: false, chats: true, calls: true };
const VIEW = {
  id: 'chat:1:42',
  kind: 'chat',
  conversationId: 42,
  language: 'pt',
  agent: { id: 7 },
  checks: [{ id: 'one', state: 'open' }],
  card: null,
  timer: null,
};

describe('useLiveAssist', () => {
  let store;
  let assist;

  const receive = (more = {}, conversation = 42) =>
    store.receive(
      { me: ME, chat: VIEW, call: null, known: true, timers: [], ...more },
      { conversation, call: null }
    );

  beforeEach(async () => {
    const { reactive, ref } = await import('vue');
    setActivePinia(createPinia());
    state.route = reactive({
      name: 'inbox_conversation',
      params: { accountId: '1' },
    });
    state.push = vi.fn();
    state.uiSettings = ref({ is_contact_sidebar_open: true });
    state.updateUISettings = vi.fn();
    state.getters = {
      getCurrentAccountId: ref(1),
      'accounts/isFeatureEnabledonAccount': ref(
        (_id, flag) => flag === 'live_assist_brandpatch'
      ),
      getSelectedChat: ref({ id: 42, inbox_id: 7, can_reply: true }),
      getMessageSignature: ref(''),
      'inboxes/getInbox': ref(() => ({ channel_type: 'Channel::WebWidget' })),
      'draftMessages/get': ref(() => ''),
      'draftMessages/getReplyEditorMode': ref('REPLY'),
    };
    store = useLiveAssistStore();
    mount({
      setup: () => {
        assist = useLiveAssist();
        return () => null;
      },
    });
  });

  afterEach(() => localStorage.clear());

  it('is there for who is on and for administrators, once it answers', () => {
    const off = { ...ME, chats: false, calls: false };
    expect(assist.isAvailable.value).toBe(false);
    receive();
    expect(assist.isAvailable.value).toBe(true);
    receive({ me: off });
    expect(assist.isAvailable.value).toBe(false);
    receive({ me: { ...off, admin: true } });
    expect(assist.isAvailable.value).toBe(true);

    state.getters['accounts/isFeatureEnabledonAccount'].value = () => false;
    expect(assist.isAvailable.value).toBe(false);
  });

  it('shows the chat only while its conversation is on the screen', () => {
    receive();
    expect(assist.chatView.value).toEqual(VIEW);
    expect(assist.situation.value).toBe('chat');

    state.getters.getSelectedChat.value = { id: 43 };
    expect(assist.chatView.value).toBeNull();
    expect(assist.situation.value).toBe('loading');

    // Still selected, but the agent is looking at something else.
    state.getters.getSelectedChat.value = { id: 42 };
    state.route.name = 'contacts_dashboard_index';
    expect(assist.chatView.value).toBeNull();
    state.route.name = 'inbox_view_conversation';
    expect(assist.chatView.value).toEqual(VIEW);
  });

  it('shows the call only while it is the one of this agent', () => {
    const call = { ...VIEW, id: 'call:CA1', kind: 'call', callId: 'CA1' };
    receive({ call });
    expect(assist.callView.value).toBeNull();
    const active = { callSid: 'CA1', conversationId: 42, isActive: true };
    useCallsStore().calls = [active];
    expect(assist.callView.value).toEqual(call);

    receive({ chat: null });
    expect(assist.situation.value).toBe('notHeard');
  });

  it('finds the clock of a conversation', () => {
    const row = { startedAt: 0, warnAt: 1, dueAt: 2, customer: null };
    receive({ timers: [{ ...row, conversationId: 50 }] });
    expect(assist.clockOf(50)).toMatchObject({ state: 'running', name: null });
    expect(assist.clockOf(42)).toBeNull();
  });

  it('speaks to the agent in one language and to the customer in theirs', () => {
    const text = { es: 'Hola', en: 'Hello', pt: 'Olá' };
    expect(assist.words(text)).toBe('Hello');
    expect(assist.sentence(VIEW, text)).toBe('Olá');
    expect(assist.sentence({ language: 'fr' }, text)).toBe('Hola');
  });

  it('says what a sentence means only when the agent cannot read it', () => {
    const text = { es: 'Hola', en: 'Hello', pt: 'Olá' };
    expect(assist.own.value).toBe('en');
    expect(assist.meaning(VIEW, text)).toBe('Hello');
    expect(assist.meaning({ language: 'en' }, text)).toBe('');
    // It goes in Spanish when there is none in the language of the customer.
    expect(assist.meaning(VIEW, { es: 'Hola', en: 'Hello' })).toBe('Hello');
    expect(assist.meaning(VIEW, { es: 'Ok', en: 'Ok', pt: 'Ok' })).toBe('');
  });

  it('says so when a mark is not saved', async () => {
    receive();
    LiveAssistAPI.mark.mockRejectedValue(new Error('Network'));
    const saved = await assist.mark(VIEW, { check: 'one', done: true });

    expect(saved).toBeNull();
    expect(useAlert).toHaveBeenCalledWith('LIVE_ASSIST.NOT_SAVED');
    expect(assist.chatView.value.checks[0].state).toBe('open');
  });

  describe('inserting a text', () => {
    // The reply box and the editor inside it.
    const events = [
      BUS_EVENTS.INSERT_INTO_NORMAL_EDITOR,
      BUS_EVENTS.INSERT_INTO_RICH_EDITOR,
    ];
    const listen = () => {};
    const insert = (conversationId = 42) =>
      assist.insert({ conversationId }, 'Hello, Ana');

    const expectRefused = notice => {
      expect(insert()).toBe(false);
      expect(emitter.emit).not.toHaveBeenCalled();
      expect(useAlert).toHaveBeenCalledWith(notice);
    };

    beforeEach(() => {
      events.forEach(event => emitter.on(event, listen));
      vi.spyOn(emitter, 'emit');
    });
    afterEach(() => {
      events.forEach(event => emitter.off(event, listen));
      vi.restoreAllMocks();
    });

    it('reaches the reply box, once for a double click', () => {
      expect(insert()).toBe(true);
      expect(insert()).toBe(false);
      expect(emitter.emit).toHaveBeenCalledExactlyOnceWith(
        BUS_EVENTS.INSERT_INTO_NORMAL_EDITOR,
        'Hello, Ana'
      );
      expect(useAlert).not.toHaveBeenCalled();
    });

    it('counts as using it, also when it could not get there', () => {
      state.getters.getSelectedChat.value.can_reply = false;
      assist.insert(VIEW, 'Hello, Ana');
      expect(store.used).toEqual(VIEW);
    });

    it('leaves the reply box in sight where the column is over it', () => {
      insert();
      expect(state.updateUISettings).not.toHaveBeenCalled();

      vi.stubGlobal('innerWidth', 756);
      store.insertedAt = -Infinity;
      insert();
      vi.unstubAllGlobals();
      expect(state.updateUISettings).toHaveBeenCalledWith({
        is_contact_sidebar_open: false,
      });
    });

    it.each([
      ['One moment.', ' Hello, Ana'],
      ['One moment.\n', 'Hello, Ana'],
      ['One moment. ', 'Hello, Ana'],
      ['\n\n--\n\nEva', 'Hello, Ana'],
      ['One moment.\n\n--\n\nEva', ' Hello, Ana'],
    ])('keeps apart from what is written: %j', (draft, text) => {
      state.getters.getMessageSignature.value = 'Eva';
      state.getters['draftMessages/get'].value = key =>
        key === 'draft-42-REPLY' ? draft : 'something else';
      insert();
      expect(emitter.emit).toHaveBeenCalledWith(expect.any(String), text);
    });

    it('does nothing when another conversation is open', () => {
      state.getters.getSelectedChat.value = { id: 43, can_reply: true };
      expectRefused('LIVE_ASSIST.INSERT_ELSEWHERE');
    });

    it('never writes over a private note', () => {
      state.getters['draftMessages/getReplyEditorMode'].value = 'NOTE';
      expectRefused('LIVE_ASSIST.INSERT_ON_NOTE');
    });

    it('does nothing once the time to reply is over', () => {
      state.getters.getSelectedChat.value.can_reply = false;
      expectRefused('LIVE_ASSIST.INSERT_CLOSED');
    });

    it.each(events)('does nothing when nobody listens to %s', event => {
      emitter.off(event, listen);
      expectRefused('LIVE_ASSIST.INSERT_CLOSED');
    });
  });

  it('keeps for this conversation whether its note is folded', () => {
    expect(assist.foldOf('42 call:CA0')).toBeUndefined();
    assist.fold('42 call:CA0', true);
    expect(assist.foldOf('42 call:CA0')).toBe(true);
    expect(assist.foldOf('43 call:CA0')).toBeUndefined();
    assist.fold('42 call:CA0', false);
    expect(assist.foldOf('42 call:CA0')).toBe(false);
  });

  it('tells the store what is used and that they write', () => {
    assist.use(VIEW);
    expect(store.used).toEqual(VIEW);
    assist.setWriting(true);
    expect(store.isWriting).toBe(true);
  });

  describe('opening the section', () => {
    const SETTINGS = {
      is_contact_sidebar_open: true,
      is_copilot_panel_open: false,
      is_live_assist_open: true,
    };

    it('unfolds it in the column of the conversation and goes to it', async () => {
      const section = document.createElement('div');
      section.setAttribute('data-live-assist-section', '');
      section.innerHTML = '<button></button><button></button>';
      document.body.append(section);
      await assist.openSection();

      expect(state.updateUISettings).toHaveBeenCalledWith(SETTINGS);
      expect(document.activeElement).toBe(section.firstChild);
      expect(state.push).not.toHaveBeenCalled();
      section.remove();
    });

    it('saves nothing when it is already in sight', async () => {
      state.uiSettings.value = { ...SETTINGS, something_else: 1 };
      await assist.openSection();
      expect(state.updateUISettings).not.toHaveBeenCalled();
    });

    it('goes from another screen to the conversation of the call', async () => {
      state.route.name = 'contacts_dashboard_index';
      useCallsStore().calls = [
        { callSid: 'CA1', conversationId: 44, isActive: true },
      ];
      receive({ call: { conversationId: 44, callId: 'CA1' } });
      await assist.openSection();
      expect(state.push).toHaveBeenLastCalledWith({
        name: 'inbox_conversation',
        params: { accountId: '1', conversation_id: 44 },
      });
    });
  });

  it('remembers the sound and the welcome in this browser', async () => {
    assist.toggleMute();
    assist.welcome();
    await flushPromises();
    setActivePinia(createPinia());
    const { isMuted, isWelcomed } = useLiveAssistStore();
    expect([isMuted, isWelcomed]).toEqual([true, true]);
  });

  it('turns one person on or off, and gives null for what did not load', async () => {
    const team = { people: [] };
    LiveAssistAPI.setTeam.mockResolvedValue(team);
    LiveAssistAPI.rules.mockRejectedValue(new Error('Network'));

    expect(await assist.setTeam({ id: 9 }, { calls: true })).toEqual(team);
    expect(LiveAssistAPI.setTeam).toHaveBeenCalledWith({ id: 9, calls: true });
    expect(await assist.loadRules()).toBeNull();

    LiveAssistAPI.setTeam.mockRejectedValue(new Error('Network'));
    expect(await assist.setTeam({ id: 9 }, { calls: false })).toBeNull();
    expect(useAlert).toHaveBeenCalledWith('LIVE_ASSIST.NOT_SAVED');
  });
});
