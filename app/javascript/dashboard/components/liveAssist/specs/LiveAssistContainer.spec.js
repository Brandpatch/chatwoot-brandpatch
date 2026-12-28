import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useAlert } from 'dashboard/composables';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import TwilioVoiceClient from 'dashboard/api/channel/voice/twilioVoiceClient';
import { useLiveAssistStore } from 'dashboard/stores/liveAssist';
import { BUS_EVENTS } from 'shared/constants/busEvents';
import { emitter } from 'shared/helpers/mitt';
import LiveAssistContainer from '../LiveAssistContainer.vue';

const ORIGIN = 'https://assist.example.test';
const EXPIRES_AT = 1798135331000;

const state = vi.hoisted(() => ({}));

vi.mock('vue-router', () => ({
  useRoute: () => state.route,
  useRouter: () => ({ push: state.push }),
}));
vi.mock('dashboard/composables', () => ({ useAlert: vi.fn() }));
vi.mock('dashboard/api/liveAssist', () => ({ default: { get: vi.fn() } }));
vi.mock('dashboard/api/channel/voice/twilioVoiceClient', () => ({
  default: { liveAssist: false },
}));
vi.mock('dashboard/stores/calls', () => ({ useCallsStore: () => state.calls }));
vi.mock('dashboard/composables/useAdmin', async () => {
  const { ref } = await import('vue');
  return { useAdmin: () => ({ isAdmin: ref(false) }) };
});
vi.mock('dashboard/composables/useUISettings', () => ({
  useUISettings: () => ({
    uiSettings: state.uiSettings,
    updateUISettings: settings => {
      state.uiSettings.value = { ...state.uiSettings.value, ...settings };
    },
  }),
}));
vi.mock('dashboard/composables/store', () => ({
  useMapGetter: key => state.getters[key],
}));

describe('LiveAssistContainer', () => {
  let wrapper;
  let frameWindow;

  const mountContainer = async () => {
    wrapper = mount(LiveAssistContainer, { attachTo: document.body });
    await flushPromises();
    const iframe = wrapper.find('iframe');
    if (!iframe.exists()) return;
    frameWindow = iframe.element.contentWindow;
    vi.spyOn(frameWindow, 'postMessage').mockImplementation(() => {});
  };

  const receive = async (
    data,
    { source = frameWindow, origin = ORIGIN } = {}
  ) => {
    window.dispatchEvent(new MessageEvent('message', { data, source, origin }));
    await flushPromises();
  };

  const sent = type =>
    frameWindow.postMessage.mock.calls
      .map(([message]) => message)
      .filter(message => message.type === type);
  const lastContext = () => sent('assist:context').pop();

  const turnOn = () =>
    receive({
      type: 'assist:status',
      on: true,
      calls: false,
      level: 'none',
      count: 0,
    });

  beforeEach(async () => {
    const { reactive, ref } = await import('vue');
    setActivePinia(createPinia());
    state.route = reactive({
      name: 'inbox_conversation',
      params: { accountId: '1' },
    });
    state.push = vi.fn();
    state.calls = reactive({ activeCall: null });
    state.uiSettings = ref({ is_live_assist_panel_open: true });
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
    TwilioVoiceClient.liveAssist = false;
    LiveAssistAPI.get.mockResolvedValue({
      data: {
        url: `${ORIGIN}/assist/`,
        token: 'a.b',
        expires_at: EXPIRES_AT,
      },
    });
    vi.spyOn(emitter, 'emit');
  });

  afterEach(() => {
    wrapper?.unmount();
    vi.useRealTimers();
  });

  it('loads nothing while the flag is off', async () => {
    state.getters['accounts/isFeatureEnabledonAccount'].value = () => false;
    await mountContainer();

    expect(LiveAssistAPI.get).not.toHaveBeenCalled();
    expect(wrapper.find('iframe').exists()).toBe(false);
  });

  it('leaves the dashboard alone when there is no assistant to open', async () => {
    vi.useFakeTimers();
    LiveAssistAPI.get.mockRejectedValue({ response: { status: 404 } });
    await mountContainer();
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);

    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(LiveAssistAPI.get).toHaveBeenCalledTimes(1);
  });

  describe('when the first token does not come', () => {
    const MINUTE = 60 * 1000;

    beforeEach(() => {
      vi.useFakeTimers();
      LiveAssistAPI.get.mockRejectedValue(new Error('Network Error'));
    });

    it('asks again until it comes, waiting twice as long every time', async () => {
      await mountContainer();
      const requestsAfter = async minutes => {
        await vi.advanceTimersByTimeAsync(minutes * MINUTE);
        return LiveAssistAPI.get.mock.calls.length;
      };

      expect(await requestsAfter(0.4)).toBe(1);
      expect(await requestsAfter(0.2)).toBe(2);
      expect(await requestsAfter(0.8)).toBe(2);
      expect(await requestsAfter(0.2)).toBe(3);
      // The next ones after 2, 4 and 8 minutes, and from then on every 8.
      expect(await requestsAfter(14)).toBe(6);
      expect(await requestsAfter(16)).toBe(8);
      expect(vi.getTimerCount()).toBe(1);

      LiveAssistAPI.get.mockResolvedValue({
        data: { url: `${ORIGIN}/assist/`, token: 'a.b', expires_at: 1 },
      });
      expect(await requestsAfter(8)).toBe(9);
      expect(wrapper.find('iframe').exists()).toBe(true);
      expect(await requestsAfter(60)).toBe(9);
    });

    it('stops asking when the dashboard goes away', async () => {
      await mountContainer();
      wrapper.unmount();
      await vi.advanceTimersByTimeAsync(60 * MINUTE);

      expect(LiveAssistAPI.get).toHaveBeenCalledTimes(1);
    });
  });

  it('loads the page with permission to play sounds and to copy', async () => {
    await mountContainer();

    const iframe = wrapper.find('iframe');
    expect(iframe.attributes('src')).toBe(`${ORIGIN}/assist/`);
    expect(iframe.attributes('allow')).toBe('autoplay; clipboard-write');
  });

  it('sends the token and the context to its exact origin once it is ready', async () => {
    await mountContainer();
    expect(frameWindow.postMessage).not.toHaveBeenCalled();

    await receive({ type: 'assist:ready' });

    expect(frameWindow.postMessage).toHaveBeenCalledWith(
      { type: 'assist:token', token: 'a.b', expiresAt: EXPIRES_AT },
      ORIGIN
    );
    expect(frameWindow.postMessage).toHaveBeenCalledWith(
      {
        type: 'assist:context',
        conversation: { id: 42 },
        call: null,
        open: false,
        locale: 'en',
        theme: 'light',
      },
      ORIGIN
    );
  });

  it.each([
    ['another origin', () => ({ origin: 'https://evil.example.test' })],
    ['another window', () => ({ source: window })],
    ['no window', () => ({ source: null })],
  ])('ignores messages from %s', async (_name, sender) => {
    await mountContainer();

    await receive({ type: 'assist:ready' }, sender());
    await receive(
      { type: 'assist:status', on: true, calls: true, level: 'late', count: 1 },
      sender()
    );
    await receive(
      { type: 'assist:insert', conversationId: 42, text: 'Hola' },
      sender()
    );
    await receive({ type: 'assist:go', conversationId: 43 }, sender());

    expect(frameWindow.postMessage).not.toHaveBeenCalled();
    expect(useLiveAssistStore().isReady).toBe(false);
    expect(TwilioVoiceClient.liveAssist).toBe(false);
    expect(emitter.emit).not.toHaveBeenCalled();
    expect(state.push).not.toHaveBeenCalled();
  });

  it('keeps the same page while it is closed and opened', async () => {
    await mountContainer();
    const iframe = wrapper.find('iframe').element;
    expect(wrapper.classes()).toContain('hidden');

    await receive({ type: 'assist:ready' });
    await turnOn();
    expect(wrapper.classes()).not.toContain('hidden');
    expect(lastContext().open).toBe(true);

    await receive({ type: 'assist:close' });
    expect(wrapper.classes()).toContain('hidden');
    expect(lastContext().open).toBe(false);
    expect(wrapper.find('iframe').element).toBe(iframe);
  });

  it('shows beside a conversation or a call, and stays loaded elsewhere', async () => {
    await mountContainer();
    await receive({ type: 'assist:ready' });
    await turnOn();
    const iframe = wrapper.find('iframe').element;

    state.route.name = 'contacts_dashboard_index';
    await flushPromises();
    expect(wrapper.classes()).toContain('hidden');
    expect(lastContext().open).toBe(false);
    expect(wrapper.find('iframe').element).toBe(iframe);
    expect(useLiveAssistStore().isReady).toBe(true);

    state.calls.activeCall = { callSid: 'CA1', conversationId: 44 };
    await flushPromises();
    expect(wrapper.classes()).not.toContain('hidden');
    expect(lastContext().open).toBe(true);
  });

  it.each(['home', 'inbox_dashboard', 'inbox_view', 'inbox_view_conversation'])(
    'also shows on %s',
    async name => {
      state.route.name = name;
      await mountContainer();
      await turnOn();

      expect(wrapper.classes()).not.toContain('hidden');
    }
  );

  describe('the first time', () => {
    const isOpen = () => !wrapper.classes().includes('hidden');

    beforeEach(() => {
      vi.stubGlobal('innerWidth', 1280);
      state.uiSettings.value = { is_contact_sidebar_open: true };
    });

    afterEach(() => vi.unstubAllGlobals());

    it('opens by itself, and never again once it was closed', async () => {
      await mountContainer();
      expect(isOpen()).toBe(false);

      await turnOn();
      expect(isOpen()).toBe(true);
      expect(state.uiSettings.value).toEqual({
        is_live_assist_panel_open: true,
        is_contact_sidebar_open: false,
        is_copilot_panel_open: false,
      });

      await receive({ type: 'assist:close' });
      wrapper.unmount();
      setActivePinia(createPinia());
      await mountContainer();
      await turnOn();
      expect(isOpen()).toBe(false);
    });

    it('waits for a conversation page', async () => {
      state.route.name = 'contacts_dashboard_index';
      await mountContainer();
      await turnOn();
      expect(state.uiSettings.value).toEqual({ is_contact_sidebar_open: true });

      state.route.name = 'home';
      await flushPromises();
      expect(isOpen()).toBe(true);
      expect(state.push).not.toHaveBeenCalled();
    });

    it('stays closed in a narrow window', async () => {
      window.innerWidth = 1279;
      await mountContainer();
      await turnOn();

      expect(isOpen()).toBe(false);
      expect(state.uiSettings.value).toEqual({ is_contact_sidebar_open: true });
    });

    it('stays closed for a person who is off', async () => {
      await mountContainer();
      await receive({ type: 'assist:status', on: false, level: 'none' });

      expect(state.uiSettings.value).toEqual({ is_contact_sidebar_open: true });
    });
  });

  it('lets calls be heard only while the page says so', async () => {
    await mountContainer();
    const status = { type: 'assist:status', on: true, level: 'none', count: 0 };

    await receive({ ...status, calls: true });
    expect(TwilioVoiceClient.liveAssist).toBe(true);

    await receive({ ...status, calls: false });
    expect(TwilioVoiceClient.liveAssist).toBe(false);

    await receive({ ...status, calls: true });
    wrapper.unmount();
    expect(TwilioVoiceClient.liveAssist).toBe(false);
  });

  it('follows the conversation, the call and the theme', async () => {
    await mountContainer();
    await receive({ type: 'assist:ready' });

    state.getters.getSelectedChat.value = { id: 43, inbox_id: 7 };
    state.calls.activeCall = { callSid: 'CA1', conversationId: 44 };
    document.body.classList.add('dark');
    await flushPromises();
    expect(lastContext()).toMatchObject({
      conversation: { id: 43 },
      call: { id: 'CA1', conversationId: 44 },
      theme: 'dark',
    });
    document.body.classList.remove('dark');

    // Still selected in the store, but the agent is looking at something else.
    state.route.name = 'contacts_dashboard_index';
    await flushPromises();
    expect(lastContext().conversation).toBeNull();
  });

  describe('inserting a text', () => {
    // The reply box and the editor inside it.
    const events = [
      BUS_EVENTS.INSERT_INTO_NORMAL_EDITOR,
      BUS_EVENTS.INSERT_INTO_RICH_EDITOR,
    ];
    const listen = () => {};

    const insert = async (conversationId = 42) => {
      await mountContainer();
      await receive({ type: 'assist:ready' });
      await receive({
        type: 'assist:insert',
        key: 'say:1',
        conversationId,
        text: 'Hola, Ana',
      });
    };

    const expectRefused = notice => {
      expect(emitter.emit).not.toHaveBeenCalled();
      expect(useAlert).toHaveBeenCalledWith(notice);
      expect(sent('assist:inserted')).toEqual([
        { type: 'assist:inserted', key: 'say:1', ok: false },
      ]);
    };

    beforeEach(() => events.forEach(event => emitter.on(event, listen)));
    afterEach(() => events.forEach(event => emitter.off(event, listen)));

    it('reaches the reply box, and the page is told', async () => {
      await insert();

      expect(emitter.emit).toHaveBeenCalledExactlyOnceWith(
        BUS_EVENTS.INSERT_INTO_NORMAL_EDITOR,
        'Hola, Ana'
      );
      expect(useAlert).not.toHaveBeenCalled();
      expect(sent('assist:inserted')).toEqual([
        { type: 'assist:inserted', key: 'say:1', ok: true },
      ]);
    });

    it.each([
      ['Un momento.', ' Hola, Ana'],
      ['Un momento.\n', 'Hola, Ana'],
      ['Un momento. ', 'Hola, Ana'],
      ['\n\n--\n\nEva', 'Hola, Ana'],
      ['Un momento.\n\n--\n\nEva', ' Hola, Ana'],
    ])('keeps apart from what is written: %j', async (draft, text) => {
      state.getters.getMessageSignature.value = 'Eva';
      state.getters['draftMessages/get'].value = key =>
        key === 'draft-42-REPLY' ? draft : 'something else';
      await insert();

      expect(emitter.emit).toHaveBeenCalledWith(expect.any(String), text);
    });

    it('does nothing when another conversation is open', async () => {
      await insert(43);

      expectRefused('LIVE_ASSIST.INSERT_ELSEWHERE');
    });

    it('never writes over a private note', async () => {
      state.getters['draftMessages/getReplyEditorMode'].value = 'NOTE';
      await insert();

      expectRefused('LIVE_ASSIST.INSERT_ON_NOTE');
    });

    it('does nothing once the time to reply is over', async () => {
      state.getters.getSelectedChat.value.can_reply = false;
      await insert();

      expectRefused('LIVE_ASSIST.INSERT_CLOSED');
    });

    it.each(events)('does nothing when nobody listens to %s', async event => {
      emitter.off(event, listen);
      await insert();

      expectRefused('LIVE_ASSIST.INSERT_CLOSED');
    });
  });

  it('opens the conversation it is asked for', async () => {
    await mountContainer();
    await receive({ type: 'assist:go', conversationId: 43 });

    expect(state.push).toHaveBeenCalledWith({
      name: 'inbox_conversation',
      params: { accountId: '1', conversation_id: 43 },
    });
  });

  it('asks for another token at most once every 30 seconds', async () => {
    vi.useFakeTimers();
    await mountContainer();
    await receive({ type: 'assist:ready' });

    await receive({ type: 'assist:need-token' });
    await receive({ type: 'assist:need-token' });
    expect(LiveAssistAPI.get).toHaveBeenCalledTimes(1);

    LiveAssistAPI.get.mockResolvedValue({
      data: { url: `${ORIGIN}/assist/`, token: 'c.d', expires_at: EXPIRES_AT },
    });
    await vi.advanceTimersByTimeAsync(30 * 1000);

    expect(LiveAssistAPI.get).toHaveBeenCalledTimes(2);
    expect(frameWindow.postMessage).toHaveBeenLastCalledWith(
      { type: 'assist:token', token: 'c.d', expiresAt: EXPIRES_AT },
      ORIGIN
    );
  });

  it('lets a drag that started outside go over it', async () => {
    await mountContainer();
    const iframe = wrapper.find('iframe');

    window.dispatchEvent(new Event('pointerdown'));
    await flushPromises();
    expect(iframe.classes()).toContain('pointer-events-none');

    window.dispatchEvent(new Event('pointerup'));
    await flushPromises();
    expect(iframe.classes()).not.toContain('pointer-events-none');
  });
});
