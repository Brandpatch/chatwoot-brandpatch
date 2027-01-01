import { createPinia, setActivePinia } from 'pinia';
import { flushPromises } from '@vue/test-utils';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import { useCallsStore } from 'dashboard/stores/calls';
import { useLiveAssistStore } from '../liveAssist';

vi.mock('dashboard/api/liveAssist', () => ({ default: { mark: vi.fn() } }));
vi.mock('dashboard/api/channel/voice/twilioVoiceClient', () => ({
  default: {},
}));

const NOW = 1798000000000;
const ME = { id: 7, name: 'Eva', admin: false, chats: true, calls: true };
const QUESTION = { conversation: 42, call: null };

const viewWith = (done, more = {}) => ({
  id: 'chat:1:42',
  kind: 'chat',
  conversationId: 42,
  agent: { id: 7 },
  assigned: { id: 7 },
  customer: { firstName: 'Ana' },
  checks: ['one', 'two'].map(id => ({
    id,
    state: done.includes(id) ? 'done' : 'open',
  })),
  card: null,
  timer: null,
  ...more,
});

describe('liveAssist store', () => {
  let store;
  let answers;

  const receive = (chat, more = {}, question = QUESTION) =>
    store.receive(
      { me: ME, chat, call: null, known: true, timers: [], ...more },
      question
    );
  const done = () =>
    store.chat.checks.filter(({ state }) => state === 'done').map(c => c.id);
  const tick = check => store.mark(store.chat, { check, done: true });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
    setActivePinia(createPinia());
    store = useLiveAssistStore();
    answers = [];
    LiveAssistAPI.mark.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          answers.push({ resolve, reject });
        })
    );
    receive(viewWith([]));
    vi.advanceTimersByTime(1000);
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('counts the clocks with the time of the server', () => {
    const timer = {
      startedAt: NOW - 60000,
      warnAt: NOW + 30000,
      dueAt: NOW + 90000,
    };
    receive(viewWith([], { timer }));
    store.setTime(NOW);
    expect(store.clocks[0]).toMatchObject({ state: 'running', time: '1:30' });

    vi.advanceTimersByTime(40000);
    store.tick();
    expect(store.clocks[0]).toMatchObject({ state: 'soon', time: '0:50' });
  });

  it('does not say that the customer on the phone waits in the chat', () => {
    const timer = { kind: 'waiting', startedAt: 0, warnAt: 1, dueAt: 2 };
    receive(viewWith([], { timer }));
    expect(store.clocks).toHaveLength(1);

    useCallsStore().calls = [
      { callSid: 'CA1', conversationId: 42, isActive: true },
    ];
    expect(store.clocks).toEqual([]);
    expect(store.data.chat.timer).toBeNull();
  });

  it('shows a mark at once and then the answer', async () => {
    const saved = tick('one');
    expect(done()).toEqual(['one']);
    expect(store.saving).toBe(1);

    const fresh = viewWith(['one', 'two']);
    answers[0].resolve(fresh);
    expect(await saved).toEqual(fresh);
    expect(done()).toEqual(['one', 'two']);
    expect(store.saving).toBe(0);
  });

  it('puts back what was there when a mark fails', async () => {
    const saved = tick('one');
    answers[0].reject(new Error('Network'));
    await expect(saved).rejects.toThrow('Network');
    expect(done()).toEqual([]);
  });

  it('does not lose a second mark to the answer of the first one', async () => {
    tick('one');
    tick('two');
    answers[0].resolve(viewWith(['one']));
    await flushPromises();
    expect(done()).toEqual(['one', 'two']);

    answers[1].resolve(viewWith(['one', 'two']));
    await flushPromises();
    expect(done()).toEqual(['one', 'two']);
  });

  it('leaves alone the conversation that is open when the answer comes', async () => {
    tick('one');
    const other = viewWith([], { id: 'chat:1:43', conversationId: 43 });
    receive(other, {}, { conversation: 43, call: null });
    answers[0].resolve(viewWith(['one']));
    await flushPromises();
    expect(store.chat).toEqual(other);
  });

  describe('another sentence that fits better', () => {
    const taskOf = (key, more = {}) => ({ key, say: { es: key }, ...more });
    const APPROVED = taskOf('approved');
    const CHOSEN = taskOf('chosen', { insteadOf: 'approved' });
    const callWith = task =>
      viewWith([], { id: 'call:CA1', kind: 'call', task });
    const receiveCall = task => receive(null, { call: callWith(task) });

    beforeEach(() => {
      store.setTime(NOW);
      receive(viewWith([], { task: APPROVED }));
    });

    it('takes the place of the approved one while nobody has touched it', () => {
      receive(viewWith([], { task: CHOSEN }));
      expect(store.chat.task).toEqual(CHOSEN);
    });

    it('does not come while they write, nor after', () => {
      store.isWriting = true;
      receive(viewWith([], { task: CHOSEN }));
      expect(store.chat.task).toEqual(APPROVED);

      store.isWriting = false;
      receive(viewWith([], { task: CHOSEN }));
      expect(store.chat.task).toEqual(APPROVED);

      const next = taskOf('next');
      receive(viewWith([], { task: next }));
      expect(store.chat.task).toEqual(next);
    });

    it('does not come once they used the one that was there', async () => {
      store.used = store.chat;
      receive(viewWith([], { task: CHOSEN }));
      expect(store.chat.task).toEqual(APPROVED);

      // Nor with the answer to a mark.
      const saved = tick('one');
      answers[0].resolve(viewWith(['one'], { task: CHOSEN }));
      await saved;
      expect(done()).toEqual(['one']);
      expect(store.chat.task).toEqual(APPROVED);
    });

    describe('and later still another one', () => {
      const OTHER = taskOf('other', { insteadOf: 'approved' });
      const cardOf = keys => ({
        id: 'card',
        say: keys.map(key => ({ step: 'one', text: { es: key } })),
      });
      const offered = keys => ({ card: cardOf(keys) });
      const ALL = offered(['approved', 'chosen', 'other']);

      it('does not come while they write, nor once they used the second', () => {
        receive(viewWith([], { ...ALL, task: CHOSEN }));
        store.used = store.chat;
        receive(viewWith([], { ...ALL, task: OTHER }));
        expect(store.chat.task).toEqual(CHOSEN);

        store.used = null;
        store.isWriting = true;
        receive(viewWith([], { ...ALL, task: OTHER }));
        expect(store.chat.task).toEqual(CHOSEN);
      });

      it('comes when nobody has touched the second', () => {
        receive(viewWith([], { ...ALL, task: CHOSEN }));
        receive(viewWith([], { ...ALL, task: OTHER }));
        expect(store.chat.task).toEqual(OTHER);
      });

      it('comes in a call when the second was said, and stays', () => {
        const say = (task, card) =>
          receive(null, { call: { ...callWith(task), ...card } });
        const wait = seconds => {
          vi.advanceTimersByTime(seconds * 1000);
          store.tick();
        };
        say(APPROVED, ALL);
        wait(1);
        say(CHOSEN, ALL);
        wait(10);
        say(OTHER, ALL);
        expect(store.call.task).toEqual(CHOSEN);

        say(OTHER, offered(['approved', 'other']));
        expect(store.call.task).toEqual(OTHER);
        wait(10);
        say(OTHER, ALL);
        expect(store.call.task).toEqual(OTHER);
      });
    });

    it('stays while they write when it was there before', () => {
      receive(viewWith([], { task: CHOSEN }));
      store.isWriting = true;
      receive(viewWith([], { task: CHOSEN }));
      expect(store.chat.task).toEqual(CHOSEN);
    });

    it('comes in a call only before they can be reading aloud', () => {
      receiveCall(APPROVED);
      vi.advanceTimersByTime(2000);
      store.tick();
      receiveCall(CHOSEN);
      expect(store.call.task).toEqual(CHOSEN);

      receiveCall(taskOf('next'));
      vi.advanceTimersByTime(4000);
      store.tick();
      receiveCall(taskOf('other', { insteadOf: 'next' }));
      expect(store.call.task).toEqual(taskOf('next'));
    });

    it('counts that time from the last mark too', async () => {
      receiveCall(taskOf('before'));
      vi.advanceTimersByTime(60000);
      store.tick();
      const saved = store.mark(store.call, { check: 'one', done: true });
      answers[0].resolve(callWith(APPROVED));
      await saved;
      vi.advanceTimersByTime(1000);
      store.tick();
      receiveCall(CHOSEN);
      expect(store.call.task).toEqual(CHOSEN);
    });

    it('is not kept from the reply box of a chat by a call, nor the other way', () => {
      store.isWriting = true;
      receiveCall(APPROVED);
      receiveCall(CHOSEN);
      expect(store.call.task).toEqual(CHOSEN);
    });
  });

  it('remembers the notes that were folded, the newest hundred', () => {
    for (let one = 0; one < 101; one += 1) store.fold(`note ${one}`, true);
    store.fold('note 1', false);
    expect(store.folds).toHaveLength(100);
    expect(store.folds[0]).toEqual(['note 2', true]);
    expect(store.folds.at(-1)).toEqual(['note 1', false]);
  });

  it('forgets what it knew and keeps what the agent chose', () => {
    store.isMuted = true;
    store.forget();
    expect(store.isReady).toBe(false);
    expect(store.chat).toBeNull();
    expect(store.isMuted).toBe(true);
  });
});
