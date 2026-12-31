import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import TwilioVoiceClient from 'dashboard/api/channel/voice/twilioVoiceClient';
import { ringOnce } from 'dashboard/helper/liveAssistSound';
import { useCallsStore } from 'dashboard/stores/calls';
import { useLiveAssistStore } from 'dashboard/stores/liveAssist';
import { useLiveAssistAdviceStore } from 'dashboard/stores/liveAssistAdvice';
import { useLiveAssistClearStore } from 'dashboard/stores/liveAssistClear';
import { useLiveAssistTranslationStore } from 'dashboard/stores/liveAssistTranslation';
import LiveAssistSession from '../LiveAssistSession.vue';

const state = vi.hoisted(() => ({}));

vi.mock('vue-router', () => ({
  useRoute: () => state.route,
  useRouter: () => ({}),
}));
vi.mock('dashboard/api/liveAssist', () => ({
  default: {
    connect: vi.fn(),
    disconnect: vi.fn(),
    state: vi.fn(),
    mark: vi.fn(),
    advice: vi.fn(),
  },
}));
vi.mock('dashboard/api/channel/voice/twilioVoiceClient', () => ({
  default: { liveAssist: false },
}));
vi.mock('dashboard/helper/liveAssistSound', () => ({
  ring: vi.fn(),
  ringOnce: vi.fn(),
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

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HALF_HOUR = 30 * MINUTE;
const ME = { id: 7, name: 'Eva', admin: false, chats: true, calls: true };

const viewOf = (conversationId, more = {}) => ({
  id: `chat:1:${conversationId}`,
  kind: 'chat',
  conversationId,
  agent: { id: 7 },
  assigned: { id: 7 },
  customer: { firstName: 'Ana' },
  checks: [{ id: 'one', state: 'open' }],
  card: null,
  timer: null,
  ...more,
});

describe('LiveAssistSession', () => {
  let wrapper;
  let store;
  let answer;

  const mountSession = async () => {
    wrapper = mount(LiveAssistSession);
    await flushPromises();
  };
  const pass = ms => vi.advanceTimersByTimeAsync(ms);
  const questions = () =>
    LiveAssistAPI.state.mock.calls.map(([asked]) => asked);
  const questionsIn = async ms => {
    const before = questions().length;
    await pass(ms);
    return questions().length - before;
  };
  const openChat = async id => {
    state.getters.getSelectedChat.value = { id };
    await flushPromises();
  };
  // Answers one question by hand, at the moment the spec chooses.
  const holdNextAnswer = () => {
    let release;
    LiveAssistAPI.state.mockImplementationOnce(
      question =>
        new Promise((resolve, reject) => {
          release = { answer: () => resolve(answer(question)), reject };
        })
    );
    return () => release;
  };
  const refuse = status =>
    LiveAssistAPI.state.mockImplementation(async () => {
      if (status === 401) LiveAssistAPI.hasToken = false;
      throw Object.assign(new Error('Refused'), { status });
    });

  beforeEach(async () => {
    const { reactive, ref } = await import('vue');
    vi.useFakeTimers();
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          this.timer = setInterval(() => this.onmessage(), 500);
        }

        terminate() {
          clearInterval(this.timer);
        }
      }
    );
    URL.createObjectURL = () => 'blob:pulse';
    setActivePinia(createPinia());
    store = useLiveAssistStore();
    state.route = reactive({ name: 'inbox_conversation', params: {} });
    state.getters = {
      getCurrentAccountId: ref(1),
      'accounts/isFeatureEnabledonAccount': ref(() => true),
      getSelectedChat: ref({ id: 42 }),
    };
    state.uiSettings = ref({});
    state.updateUISettings = vi.fn();
    TwilioVoiceClient.liveAssist = false;

    LiveAssistAPI.hasToken = false;
    LiveAssistAPI.connect.mockImplementation(async () => {
      LiveAssistAPI.hasToken = true;
      LiveAssistAPI.expiresAt = Date.now() + HALF_HOUR;
    });
    answer = ({ conversation }) => ({
      me: ME,
      known: true,
      chat: conversation ? viewOf(conversation) : null,
      call: null,
      timers: [],
      now: Date.now(),
    });
    LiveAssistAPI.state.mockImplementation(async question => answer(question));
    LiveAssistAPI.advice.mockResolvedValue({ items: [] });
  });

  afterEach(() => {
    wrapper.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('does nothing while the flag is off, nor once it is turned off', async () => {
    const flag = state.getters['accounts/isFeatureEnabledonAccount'];
    flag.value = () => false;
    await mountSession();
    await pass(MINUTE);
    expect(LiveAssistAPI.connect).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    flag.value = () => true;
    await pass(SECOND);
    expect(store.isReady).toBe(true);

    flag.value = () => false;
    await flushPromises();
    expect(store.isReady).toBe(false);
    expect(TwilioVoiceClient.liveAssist).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('asks every two seconds, and every five when nobody looks', async () => {
    await mountSession();
    await pass(SECOND);
    expect(store.chat).toEqual(viewOf(42));
    expect(await questionsIn(20 * SECOND)).toBe(10);

    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    expect(await questionsIn(20 * SECOND)).toBeLessThanOrEqual(5);
    vi.restoreAllMocks();
  });

  describe('while something new is about to be ready', () => {
    const whole = question => answer(question);
    let isSoon;
    const setHidden = isHidden => {
      document.hidden = isHidden;
      document.dispatchEvent(new Event('visibilitychange'));
    };

    beforeEach(() => {
      isSoon = true;
      LiveAssistAPI.state.mockImplementation(async question => ({
        ...whole(question),
        soon: isSoon,
      }));
      Object.defineProperty(document, 'hidden', {
        value: false,
        writable: true,
        configurable: true,
      });
    });
    afterEach(() => delete document.hidden);

    it('asks at every pulse, and then every two seconds again', async () => {
      await mountSession();
      await pass(SECOND);
      expect(await questionsIn(10 * SECOND)).toBe(20);

      isSoon = false;
      await pass(500);
      expect(await questionsIn(10 * SECOND)).toBe(5);
    });

    it('asks no more than before when nobody looks', async () => {
      await mountSession();
      await pass(SECOND);
      setHidden(true);
      expect(await questionsIn(20 * SECOND)).toBeLessThanOrEqual(4);
    });

    it('waits for an answer that is slow, and asks right after it', async () => {
      await mountSession();
      await pass(SECOND);
      const held = holdNextAnswer();
      await pass(500);
      expect(await questionsIn(3 * SECOND)).toBe(0);

      held().answer();
      await flushPromises();
      // That one was not said to be soon.
      expect(await questionsIn(500)).toBe(1);
      expect(await questionsIn(5 * SECOND)).toBe(10);
    });

    it('does not ask while a mark is being saved', async () => {
      await mountSession();
      await pass(SECOND);
      LiveAssistAPI.mark.mockReturnValue(new Promise(() => {}));
      store.mark(store.chat, { check: 'one', done: true });
      expect(await questionsIn(5 * SECOND)).toBe(0);
    });

    it('goes slower at once when the service fails', async () => {
      await mountSession();
      await pass(SECOND);
      refuse();
      expect(await questionsIn(500)).toBe(1);
      expect(await questionsIn(10 * SECOND)).toBeLessThanOrEqual(5);
    });

    it('still asks about other conversations once every two seconds', async () => {
      isSoon = false;
      await mountSession();
      await pass(SECOND);
      const before = questions().length;
      for (let id = 50; id < 70; id += 1) {
        // eslint-disable-next-line no-await-in-loop
        await openChat(id);
        // eslint-disable-next-line no-await-in-loop
        await pass(500);
      }
      expect(questions().length - before).toBeLessThanOrEqual(6);
    });
  });

  describe('when the agent comes back to this tab', () => {
    const setHidden = isHidden => {
      document.hidden = isHidden;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    beforeEach(() =>
      Object.defineProperty(document, 'hidden', {
        value: false,
        writable: true,
        configurable: true,
      })
    );
    afterEach(() => delete document.hidden);

    it('asks at once, and goes on every two seconds', async () => {
      await mountSession();
      await pass(SECOND);
      setHidden(true);
      await pass(10 * SECOND);
      // Even when the last one was only a moment ago.
      while (!(await questionsIn(100))); // eslint-disable-line no-await-in-loop
      await pass(100);
      const before = questions().length;
      setHidden(false);
      expect(questions().length - before).toBe(1);
      expect(await questionsIn(11 * SECOND)).toBe(5);
    });

    it('never has two questions on their way', async () => {
      await mountSession();
      await pass(SECOND);
      const held = holdNextAnswer();
      await pass(2 * SECOND);
      const before = questions().length;
      const [, signal] = LiveAssistAPI.state.mock.lastCall;
      setHidden(true);
      setHidden(false);
      expect(questions()).toHaveLength(before);
      expect(signal.aborted).toBe(false);
      held().answer();
      await flushPromises();
      expect(store.isLost).toBe(false);
    });

    it('does nothing where there is no assistant', async () => {
      state.getters['accounts/isFeatureEnabledonAccount'].value = () => false;
      await mountSession();
      setHidden(true);
      setHidden(false);
      await pass(SECOND);
      expect(LiveAssistAPI.state).not.toHaveBeenCalled();
    });
  });

  it('lets calls be heard with no conversation open, and not once it ends', async () => {
    state.route.name = 'contacts_dashboard_index';
    await mountSession();
    await pass(SECOND);
    expect(questions()[0]).toEqual({ conversation: null, call: null });
    expect(TwilioVoiceClient.liveAssist).toBe(true);

    wrapper.unmount();
    expect(TwilioVoiceClient.liveAssist).toBe(false);
  });

  it('lets calls be heard as soon as the token comes, unless it ended', async () => {
    const comes = [];
    LiveAssistAPI.connect.mockImplementation(async () => {
      await new Promise(resolve => {
        comes.push(resolve);
      });
      LiveAssistAPI.hasToken = true;
      LiveAssistAPI.expiresAt = Date.now() + HALF_HOUR;
    });
    await mountSession();
    comes[0]();
    await flushPromises();
    expect(TwilioVoiceClient.liveAssist).toBe(true);

    wrapper.unmount();
    LiveAssistAPI.hasToken = false;
    LiveAssistAPI.state.mockClear();
    await mountSession();
    wrapper.unmount();
    comes[1]();
    await flushPromises();
    expect(LiveAssistAPI.state).not.toHaveBeenCalled();
  });

  it('asks about the call of this agent wherever it is taken', async () => {
    state.route.name = 'contacts_dashboard_index';
    await mountSession();
    useCallsStore().calls = [{ callSid: 'CA1', isActive: true }];
    await pass(SECOND);
    expect(questions().pop()).toEqual({ conversation: null, call: 'CA1' });
  });

  describe('when the agent goes to another conversation', () => {
    it('asks at once and drops the answer of the one before', async () => {
      await mountSession();
      await pass(SECOND);
      const held = holdNextAnswer();
      await pass(2 * SECOND);
      const [, signal] = LiveAssistAPI.state.mock.lastCall;

      await openChat(43);
      expect(signal.aborted).toBe(true);
      expect(questions().pop().conversation).toBe(43);
      expect(store.chat).toEqual(viewOf(43));

      held().answer();
      await flushPromises();
      expect(store.chat).toEqual(viewOf(43));
    });

    it('asks no more than once every two seconds however fast they go', async () => {
      await mountSession();
      await pass(SECOND);
      const before = questions().length;
      for (let id = 50; id < 70; id += 1) {
        // eslint-disable-next-line no-await-in-loop
        await openChat(id);
        // eslint-disable-next-line no-await-in-loop
        await pass(500);
      }
      expect(questions().length - before).toBeLessThanOrEqual(6);
      await pass(2 * SECOND);
      expect(store.chat).toEqual(viewOf(69));
    });
  });

  it('does not undo a mark with an answer that did not know about it', async () => {
    await mountSession();
    await pass(SECOND);
    const held = holdNextAnswer();
    await pass(2 * SECOND);

    const fresh = viewOf(42, { checks: [{ id: 'one', state: 'done' }] });
    LiveAssistAPI.mark.mockResolvedValue(fresh);
    await store.mark(store.chat, { check: 'one', done: true });
    held().answer();
    await flushPromises();
    expect(store.chat).toEqual(fresh);
  });

  it('asks about another conversation while a mark is being saved', async () => {
    await mountSession();
    await pass(SECOND);
    LiveAssistAPI.mark.mockReturnValue(new Promise(() => {}));
    store.mark(store.chat, { check: 'one', done: true });
    expect(await questionsIn(10 * SECOND)).toBe(0);

    await openChat(43);
    await pass(SECOND);
    expect(store.chat).toEqual(viewOf(43));
  });

  it('changes nothing under a finger', async () => {
    await mountSession();
    await pass(SECOND);
    const held = holdNextAnswer();
    await pass(2 * SECOND);
    answer = () => ({ me: ME, chat: null, call: null, timers: [], now: 0 });

    window.dispatchEvent(new Event('pointerdown'));
    held().answer();
    await flushPromises();
    expect(store.chat).toEqual(viewOf(42));

    window.dispatchEvent(new Event('pointerup'));
    await pass(2 * SECOND);
    expect(store.chat).toBeNull();
  });

  describe('the token', () => {
    it('is renewed before it ends', async () => {
      await mountSession();
      await pass(27 * MINUTE);
      expect(LiveAssistAPI.connect).toHaveBeenCalledTimes(1);
      await pass(2 * MINUTE);
      expect(LiveAssistAPI.connect).toHaveBeenCalledTimes(2);
    });

    it('is asked for less and less when it is refused for good', async () => {
      refuse(401);
      await mountSession();
      const requestsAfter = async minutes => {
        await pass(minutes * MINUTE);
        return LiveAssistAPI.connect.mock.calls.length;
      };
      expect(await requestsAfter(0.4)).toBe(1);
      expect(await requestsAfter(0.2)).toBe(2);
      expect(await requestsAfter(1)).toBe(3);
      // The next ones after 2, 4 and 8 minutes, and from then on every 8.
      expect(await requestsAfter(16)).toBe(6);
      expect(await requestsAfter(16)).toBe(8);
      expect(store.isReady).toBe(false);
    });

    it('is not asked for again where there is no assistant', async () => {
      LiveAssistAPI.connect.mockRejectedValue({ response: { status: 404 } });
      await mountSession();
      await pass(60 * MINUTE);
      expect(LiveAssistAPI.connect).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('is asked for again when there was one until now', async () => {
      await mountSession();
      LiveAssistAPI.connect.mockRejectedValueOnce({
        response: { status: 404 },
      });
      await pass(HALF_HOUR);
      expect(LiveAssistAPI.connect).toHaveBeenCalledTimes(3);
      expect(TwilioVoiceClient.liveAssist).toBe(true);
      expect(store.chat).toEqual(viewOf(42));
    });
  });

  it.each([
    ['no clocks', { timers: null }],
    ['a clock that is none', { timers: [null] }],
    ['nobody', { me: undefined }],
  ])('does not show half an answer: %s', async (_name, missing) => {
    const whole = answer;
    answer = question => ({ ...whole(question), ...missing });
    await mountSession();
    await pass(SECOND);
    expect(store.isReady).toBe(false);

    answer = whole;
    await pass(5 * SECOND);
    expect(store.isReady).toBe(true);
  });

  describe('when the service does not answer', () => {
    it('shows nothing and asks less and less', async () => {
      refuse();
      await mountSession();
      await pass(2 * MINUTE);
      expect(store.isReady).toBe(false);
      expect(wrapper.text()).toBe('');
      expect(await questionsIn(5 * MINUTE)).toBe(10);
    });

    it('gives up a question that hangs, and asks again', async () => {
      await mountSession();
      await pass(SECOND);
      holdNextAnswer();
      await pass(2 * SECOND);
      expect(await questionsIn(7 * SECOND)).toBeGreaterThanOrEqual(1);
      expect(store.isLost).toBe(false);
    });

    it('says so, and what it knew goes away when it is too old', async () => {
      await mountSession();
      await pass(SECOND);
      refuse();
      await pass(20 * SECOND);
      expect(store.isLost).toBe(true);
      expect(store.chat).toEqual(viewOf(42));

      await pass(2 * MINUTE);
      expect(store.isReady).toBe(false);

      LiveAssistAPI.state.mockImplementation(async asked => answer(asked));
      await pass(MINUTE);
      expect(store.isReady).toBe(true);
      expect(store.isLost).toBe(false);
    });

    it('still lets calls be heard, and asks as soon as there is a connection', async () => {
      await mountSession();
      await pass(SECOND);
      refuse();
      await pass(5 * MINUTE);
      expect(store.isReady).toBe(false);
      expect(TwilioVoiceClient.liveAssist).toBe(true);

      LiveAssistAPI.state.mockImplementation(async asked => answer(asked));
      window.dispatchEvent(new Event('online'));
      await pass(SECOND);
      expect(store.isReady).toBe(true);
    });
  });

  it('opens the column, once, for who had the panel that was there before', async () => {
    await mountSession();
    await pass(SECOND);
    expect(state.updateUISettings).not.toHaveBeenCalled();
    wrapper.unmount();

    state.uiSettings.value = { is_live_assist_panel_open: true };
    await mountSession();
    await pass(SECOND);
    expect(state.updateUISettings).toHaveBeenCalledExactlyOnceWith({
      is_live_assist_panel_open: false,
      is_contact_sidebar_open: true,
      is_copilot_panel_open: false,
    });
  });

  describe('the advice of the supervisors', () => {
    const ADVICE = { id: 'one', about: { es: 'Uno', en: 'One' }, readAt: null };
    const look = isLooking => {
      document.hidden = !isLooking;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const asked = () => LiveAssistAPI.advice.mock.calls.length;
    let advice;

    beforeEach(() => {
      advice = useLiveAssistAdviceStore();
      LiveAssistAPI.advice.mockResolvedValue({ items: [ADVICE] });
      Object.defineProperty(document, 'hidden', {
        value: false,
        writable: true,
        configurable: true,
      });
    });
    afterEach(() => delete document.hidden);

    it('is asked for once the assistant is there, and every two minutes', async () => {
      await mountSession();
      await pass(SECOND);
      expect(asked()).toBe(1);
      expect(advice.items).toEqual([ADVICE]);

      await pass(MINUTE);
      expect(asked()).toBe(1);
      await pass(MINUTE);
      expect(asked()).toBe(2);
    });

    it('waits until somebody looks', async () => {
      await mountSession();
      await pass(SECOND);
      look(false);
      await pass(5 * MINUTE);
      expect(asked()).toBe(1);

      look(true);
      await pass(SECOND);
      expect(asked()).toBe(2);
    });

    it('waits while it is being read', async () => {
      await mountSession();
      await pass(SECOND);
      advice.isOpen = true;
      await pass(5 * MINUTE);
      expect(asked()).toBe(1);
    });

    it('changes nothing else when it fails, or is not there', async () => {
      LiveAssistAPI.advice.mockRejectedValue({ status: 404 });
      await mountSession();
      expect(await questionsIn(10 * SECOND)).toBe(5);
      expect(store.isReady).toBe(true);
      expect(asked()).toBe(1);

      LiveAssistAPI.advice.mockReturnValue(new Promise(() => {}));
      await pass(2 * MINUTE);
      expect(asked()).toBe(2);
      expect(await questionsIn(10 * SECOND)).toBe(5);
    });

    it('is not asked for by who has no assistant, and goes away with it', async () => {
      const { me } = answer({});
      const answerAs = isOn => {
        answer = () => ({
          me: { ...me, chats: isOn, calls: isOn },
          known: true,
          chat: null,
          call: null,
          timers: [],
          now: Date.now(),
        });
      };
      answerAs(false);
      await mountSession();
      await pass(5 * MINUTE);
      expect(asked()).toBe(0);

      answerAs(true);
      await pass(10 * SECOND);
      expect(advice.items).toEqual([ADVICE]);
      wrapper.unmount();
      expect(advice.items).toEqual([]);
    });
  });

  it('forgets what was said and translated when it goes away', async () => {
    const clear = useLiveAssistClearStore();
    const translation = useLiveAssistTranslationStore();
    await mountSession();
    clear.begin('call', 'call:CA1');
    translation.texts = { one: 'Hola' };

    wrapper.unmount();
    expect(clear.call.about).toBeNull();
    expect(translation.texts).toEqual({});
  });

  describe('warnings', () => {
    let dueAt;

    beforeEach(() => {
      dueAt = Date.now() + 100 * SECOND;
      const timer = {
        kind: 'promise',
        startedAt: dueAt - 3 * MINUTE,
        warnAt: dueAt - MINUTE,
        dueAt,
      };
      const row = { ...timer, conversationId: 50, customer: null };
      answer = () => ({
        me: ME,
        known: true,
        chat: null,
        call: null,
        timers: Date.now() < dueAt + HALF_HOUR ? [row] : [],
        now: Date.now(),
      });
    });

    it('ring and are said once when a clock is soon and once when late', async () => {
      await mountSession();
      await pass(30 * SECOND);
      expect(ringOnce).not.toHaveBeenCalled();
      await pass(15 * SECOND);
      expect(ringOnce).toHaveBeenCalledTimes(1);
      expect(wrapper.text()).toBe('LIVE_ASSIST.ANNOUNCE_SOON');
      await pass(2 * MINUTE);
      expect(ringOnce).toHaveBeenCalledTimes(2);
      expect(ringOnce.mock.lastCall[0][0].state).toBe('late');
      expect(wrapper.text()).toBe('LIVE_ASSIST.ANNOUNCE_LATE');
    });

    it('go on without a connection', async () => {
      await mountSession();
      await pass(30 * SECOND);
      refuse();
      await pass(15 * SECOND);
      expect(ringOnce).toHaveBeenCalledTimes(1);
    });

    it('are silent when the agent wants no sound', async () => {
      store.isMuted = true;
      await mountSession();
      await pass(45 * SECOND);
      expect(ringOnce).not.toHaveBeenCalled();
      expect(wrapper.text()).toBe('LIVE_ASSIST.ANNOUNCE_SOON');
    });

    it.each([
      ['goes on', 60 * MINUTE],
      ['stops too', 0],
    ])(
      'say nothing of what ended in a sleep where the clock of the page %s',
      async (_name, jump) => {
        await mountSession();
        await pass(10 * SECOND);
        const held = holdNextAnswer();
        const counted = performance.now.bind(performance);
        vi.spyOn(performance, 'now').mockImplementation(() => counted() + jump);
        vi.setSystemTime(Date.now() + 60 * MINUTE);

        await pass(500);
        expect(held()).toBeDefined();
        await pass(SECOND);
        expect(ringOnce).not.toHaveBeenCalled();

        held().answer();
        await pass(SECOND);
        expect(ringOnce).not.toHaveBeenCalled();
        expect(store.timers).toEqual([]);
        expect(Math.abs(store.now - Date.now())).toBeLessThan(SECOND);
        performance.now.mockRestore();
      }
    );

    it('say a new card once', async () => {
      const card = { id: 'card', title: { en: 'Steps' }, steps: [], say: [] };
      answer = () => ({
        me: ME,
        known: true,
        chat: viewOf(42, { card }),
        call: null,
        timers: [],
        now: Date.now(),
      });
      await mountSession();
      await pass(SECOND);
      expect(wrapper.text()).toBe('LIVE_ASSIST.ANNOUNCE_CARD');
    });
  });
});
