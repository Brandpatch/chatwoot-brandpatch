import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import { keyOf, useLiveAssistTranslationStore } from '../liveAssistTranslation';

vi.mock('dashboard/api/liveAssist', () => ({
  default: { translate: vi.fn() },
}));

const SECOND = 1000;

describe('liveAssistTranslation store', () => {
  let store;

  const keyOfMessage = (id, more = {}) =>
    keyOf({ view: 'chat:1:42', id, text: `Text ${id}`, to: 'es', ...more });
  const want = (...ids) => ids.map(id => store.want(keyOfMessage(id)));
  const textOf = (id, more) => store.texts[keyOfMessage(id, more)];
  const pass = ms => vi.advanceTimersByTimeAsync(ms);
  const asked = () =>
    LiveAssistAPI.translate.mock.calls.map(([question]) => question);

  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    store = useLiveAssistTranslationStore();
    LiveAssistAPI.translate.mockImplementation(async ({ messages }) => ({
      items: messages.map(id => ({ id, text: `Texto ${id}` })),
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('asks for what comes together in one question', async () => {
    want(1, 2, 3);
    await pass(200);
    expect(asked()).toEqual([]);

    await pass(SECOND);
    expect(asked()).toEqual([
      { id: 'chat:1:42', messages: [3, 2, 1], to: 'es' },
    ]);
    expect(textOf(2)).toBe('Texto 2');
  });

  it('asks for ten at a time, the newest first, one question after the other', async () => {
    let answer;
    LiveAssistAPI.translate.mockReturnValueOnce(
      new Promise(resolve => {
        answer = resolve;
      })
    );
    want(...Array.from({ length: 12 }, (_, index) => index + 1));
    await pass(SECOND);
    expect(asked()).toHaveLength(1);
    expect(asked()[0].messages).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);

    answer({
      items: asked()[0].messages.map(id => ({ id, text: `Texto ${id}` })),
    });
    await pass(SECOND);
    expect(asked()).toHaveLength(2);
    expect(asked()[1].messages).toEqual([2, 1]);
  });

  it('does not mix two conversations, nor two languages', async () => {
    want(1);
    store.want(keyOfMessage(2, { view: 'call:CA1' }));
    store.want(keyOfMessage(3, { to: 'en' }));
    await pass(SECOND);

    expect(asked()).toEqual([
      { id: 'chat:1:42', messages: [3], to: 'en' },
      { id: 'call:CA1', messages: [2], to: 'es' },
      { id: 'chat:1:42', messages: [1], to: 'es' },
    ]);
  });

  it('asks only once, also for what has nothing to translate', async () => {
    LiveAssistAPI.translate.mockResolvedValue({
      items: [{ id: 1, text: null }],
    });
    want(1);
    await pass(SECOND);
    expect(textOf(1)).toBeNull();

    store.leave(keyOfMessage(1));
    want(1);
    await pass(10 * 60 * SECOND);
    expect(asked()).toHaveLength(1);
  });

  it('asks again for a message that was edited', async () => {
    want(1);
    await pass(SECOND);
    store.want(keyOfMessage(1, { text: 'Another text' }));
    await pass(SECOND);

    expect(asked()).toHaveLength(2);
    expect(textOf(1, { text: 'Another text' })).toBe('Texto 1');
  });

  it.each([
    [
      'it fails',
      () => LiveAssistAPI.translate.mockRejectedValue(new Error()),
      [5, 20, 60],
    ],
    // It gets what the customer writes a moment after this page.
    [
      'the service has not read it yet',
      () => LiveAssistAPI.translate.mockResolvedValue({ items: [] }),
      [1, 3, 5, 20, 60],
    ],
  ])(
    'tries again a few times and then stops when %s',
    async (_name, fail, pauses) => {
      const times = [];
      fail();
      const answer = LiveAssistAPI.translate.getMockImplementation();
      LiveAssistAPI.translate.mockImplementation(question => {
        times.push(performance.now());
        return answer(question);
      });
      want(1);
      await pass(60 * 60 * SECOND);

      expect(
        times.slice(1).map((time, index) => (time - times[index]) / SECOND)
      ).toEqual(pauses);
      expect(store.texts).toEqual({});
    }
  );

  it('gives what a later try brings', async () => {
    LiveAssistAPI.translate.mockRejectedValueOnce(new Error());
    want(1);
    await pass(6 * SECOND);
    expect(textOf(1)).toBe('Texto 1');
  });

  it('does not ask for what is not on the screen any more', async () => {
    want(1, 2);
    store.leave(keyOfMessage(1));
    await pass(SECOND);
    expect(asked()[0].messages).toEqual([2]);

    LiveAssistAPI.translate.mockRejectedValueOnce(new Error());
    want(3);
    await pass(SECOND);
    store.leave(keyOfMessage(3));
    await pass(60 * SECOND);
    expect(asked()).toHaveLength(2);
  });

  it('forgets everything but what the agent chose', async () => {
    want(1);
    await pass(SECOND);
    want(2);
    store.isOff = true;
    store.forget();
    await pass(SECOND);

    expect(asked()).toHaveLength(1);
    expect(store.texts).toEqual({});
    await flushPromises();
    expect(localStorage.getItem('liveAssistUntranslated')).toBe('true');
  });
});
