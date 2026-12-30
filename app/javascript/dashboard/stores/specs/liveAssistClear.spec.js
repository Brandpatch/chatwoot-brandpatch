import { createPinia, setActivePinia } from 'pinia';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import { useLiveAssistClearStore } from '../liveAssistClear';

vi.mock('dashboard/api/liveAssist', () => ({
  default: { clear: vi.fn() },
}));

const ANSWER = { text: 'It is ready.', to: 'en', means: 'Ya está.' };

describe('liveAssistClear store', () => {
  let store;

  const ask = (text = 'ya esta', to = 'en') =>
    store.ask('reply', { text, to, from: 'es' });
  // Answers by hand, at the moment the spec chooses.
  const hold = () => {
    let release;
    LiveAssistAPI.clear.mockReturnValueOnce(
      new Promise(resolve => {
        release = resolve;
      })
    );
    return answer => release(answer);
  };

  beforeEach(() => {
    setActivePinia(createPinia());
    store = useLiveAssistClearStore();
    LiveAssistAPI.clear.mockResolvedValue(ANSWER);
  });

  it('has the answer, and nothing while it is asked', async () => {
    const request = ask();
    expect(store.reply).toMatchObject({ isAsking: true, answer: null });

    await request;
    expect(store.reply).toMatchObject({
      text: 'ya esta',
      to: 'en',
      isAsking: false,
      answer: ANSWER,
      problem: null,
    });
    expect(store.call.answer).toBeNull();
  });

  it('asks with the line breaks as a person writes them', async () => {
    await ask('ya esta\\\nespere ');
    expect(LiveAssistAPI.clear).toHaveBeenCalledWith({
      text: 'ya esta\nespere',
      to: 'en',
      from: 'es',
    });
    expect(store.reply.text).toBe('ya esta\\\nespere ');
  });

  it('keeps the answer in sight while it asks for another language', async () => {
    await ask();
    const release = hold();
    const request = ask('ya esta', 'pt');
    expect(store.reply).toMatchObject({
      to: 'pt',
      isAsking: true,
      answer: ANSWER,
    });

    release({ text: 'Está pronto.', to: 'pt', means: 'Está listo.' });
    await request;
    expect(store.reply.answer.text).toBe('Está pronto.');
  });

  it('says why it failed, without an answer that was for something else', async () => {
    await ask();
    LiveAssistAPI.clear.mockRejectedValueOnce(
      Object.assign(new Error(), { status: 409 })
    );
    await ask('ya esta', 'pt');
    expect(store.reply).toMatchObject({
      isAsking: false,
      answer: null,
      problem: 409,
    });

    LiveAssistAPI.clear.mockRejectedValueOnce(new Error('Network'));
    await ask();
    expect(store.reply.problem).toBe('unknown');
  });

  it('does not ask for more than the service takes', async () => {
    await ask('a'.repeat(2001));
    expect(LiveAssistAPI.clear).not.toHaveBeenCalled();
    expect(store.reply.problem).toBe('long');

    await ask('a'.repeat(2000));
    expect(store.reply.answer).toEqual(ANSWER);
  });

  it('does not show what comes after it was left', async () => {
    const release = hold();
    const request = ask();
    store.begin('reply');
    release(ANSWER);
    await request;

    expect(store.reply).toMatchObject({ to: null, answer: null });
  });

  it('remembers the call that it is for', async () => {
    store.begin('call', 'call:CA1');
    await store.ask('call', { text: 'ya esta', to: 'en', from: 'es' });
    expect(store.call).toMatchObject({ about: 'call:CA1', answer: ANSWER });

    store.forget();
    expect(store.call).toMatchObject({ about: null, text: '', answer: null });
  });
});
