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

  it('forgets what it knew and keeps what the agent chose', () => {
    store.isMuted = true;
    store.forget();
    expect(store.isReady).toBe(false);
    expect(store.chat).toBeNull();
    expect(store.isMuted).toBe(true);
  });
});
