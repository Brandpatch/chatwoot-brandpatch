import { createPinia, setActivePinia } from 'pinia';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import { useLiveAssistAdviceStore } from '../liveAssistAdvice';

vi.mock('dashboard/api/liveAssist', () => ({
  default: { advice: vi.fn(), saveAdvice: vi.fn() },
}));

const adviceOf = (id, more = {}) => ({
  id,
  about: { es: 'Uno', en: 'One' },
  text: 'Text',
  readAt: null,
  answer: null,
  ...more,
});

describe('liveAssistAdvice store', () => {
  let store;

  const receive = (...items) => {
    LiveAssistAPI.advice.mockResolvedValueOnce({ items });
    return store.refresh();
  };
  // Answers by hand, at the moment the spec chooses.
  const hold = request => {
    let release;
    LiveAssistAPI[request].mockReturnValueOnce(
      new Promise(resolve => {
        release = resolve;
      })
    );
    return value => release(value);
  };
  const ids = items => items.map(({ id }) => id);

  beforeEach(async () => {
    setActivePinia(createPinia());
    store = useLiveAssistAdviceStore();
    await receive(adviceOf('new'), adviceOf('old', { readAt: 1 }));
  });

  it('knows what is new', () => {
    expect(ids(store.items)).toEqual(['new', 'old']);
    expect(ids(store.unread)).toEqual(['new']);
  });

  it.each([
    ['nothing', {}],
    ['a page', null],
    ['an advice that is none', { items: [null] }],
    ['an advice about nothing', { items: [{ id: 'x' }] }],
  ])('does not take half an answer: %s', async (_name, answer) => {
    LiveAssistAPI.advice.mockResolvedValueOnce(answer);
    await expect(store.refresh()).rejects.toThrow();
    expect(ids(store.items)).toEqual(['new', 'old']);
  });

  it('says that one was read, or answers it', async () => {
    store.drafts = { new: ' ' };
    LiveAssistAPI.saveAdvice.mockResolvedValueOnce(
      adviceOf('new', { readAt: 5 })
    );
    await store.save('new', '');
    expect(LiveAssistAPI.saveAdvice).toHaveBeenCalledWith({ id: 'new' });
    expect(store.unread).toEqual([]);
    expect(store.drafts).toEqual({});

    const saved = adviceOf('new', { readAt: 5, answer: 'As it was saved' });
    LiveAssistAPI.saveAdvice.mockResolvedValueOnce(saved);
    await store.save('new', 'Yes');
    expect(LiveAssistAPI.saveAdvice).toHaveBeenLastCalledWith({
      id: 'new',
      answer: 'Yes',
    });
    expect(store.items[0]).toEqual(saved);
  });

  it('keeps what was written when it is not saved', async () => {
    store.drafts = { new: 'Yes' };
    LiveAssistAPI.saveAdvice.mockRejectedValueOnce({ status: 500 });
    await expect(store.save('new', 'Yes')).rejects.toEqual({ status: 500 });
    expect(ids(store.unread)).toEqual(['new']);
    expect(store.drafts).toEqual({ new: 'Yes' });
  });

  it('does not take half an answer for one that is saved', async () => {
    LiveAssistAPI.saveAdvice.mockResolvedValueOnce(null);
    await expect(store.save('new')).rejects.toThrow();
    expect(ids(store.items)).toEqual(['new', 'old']);
  });

  it('knows which one is on its way', async () => {
    const save = hold('saveAdvice');
    const saving = store.save('new');
    expect(store.saving).toEqual({ new: true });
    save(adviceOf('new', { readAt: 5 }));
    await saving;
    expect(store.saving).toEqual({});
  });

  it('drops one that was withdrawn', async () => {
    store.drafts = { new: 'Yes' };
    LiveAssistAPI.saveAdvice.mockRejectedValueOnce({ status: 404 });
    await expect(store.save('new', 'Yes')).rejects.toEqual({ status: 404 });
    expect(ids(store.items)).toEqual(['old']);
    expect(store.drafts).toEqual({});
  });

  it('drops a list that was asked for before a change, or during it', async () => {
    const before = hold('advice');
    const first = store.refresh();
    const save = hold('saveAdvice');
    const saving = store.save('new');
    const during = hold('advice');
    const second = store.refresh();

    save(adviceOf('new', { readAt: 5 }));
    await saving;
    before({ items: [adviceOf('new')] });
    during({ items: [adviceOf('new')] });
    await Promise.all([first, second]);
    expect(store.unread).toEqual([]);
  });

  it('changes nothing while it is being read', async () => {
    store.isOpen = true;
    await receive(adviceOf('newer'));
    expect(ids(store.items)).toEqual(['new', 'old']);

    store.isOpen = false;
    await receive(adviceOf('newer'));
    expect(ids(store.items)).toEqual(['newer']);
  });

  it('forgets everything, also what was on its way', async () => {
    store.isOpen = true;
    store.drafts = { new: 'Yes' };
    const late = hold('advice');
    const refresh = store.refresh();
    store.forget();
    late({ items: [adviceOf('new')] });
    await refresh;

    expect(store.items).toEqual([]);
    expect(store.drafts).toEqual({});
    expect(store.isOpen).toBe(false);
  });
});
