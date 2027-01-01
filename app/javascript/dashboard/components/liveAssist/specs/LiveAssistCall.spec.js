import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { withFullI18n } from 'test-i18n';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import CallInterpreter from 'dashboard/components/callInterpreter/CallInterpreter.vue';
import { useCallInterpreterStore } from 'dashboard/stores/callInterpreter';
import LiveAssistHelp from '../LiveAssistHelp.vue';
import { byTestId, makeAssist, makeView, stubs } from './support';

const state = vi.hoisted(() => ({}));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => state.assist,
}));
vi.mock('dashboard/composables/useUISettings', () => ({
  useUISettings: () => ({ isContactSidebarItemOpen: () => false }),
}));
vi.mock('dashboard/api/liveAssist', () => ({
  default: { clear: vi.fn(), translate: vi.fn() },
}));

withFullI18n();

const ANSWER = {
  text: 'Vuelva a abrir\nla aplicación.',
  to: 'es',
  means: 'Open the app again.',
};

// What only a call has, for an agent and a customer who do not speak the same.
describe('LiveAssistHelp in a call', () => {
  let assist;
  let wrapper;

  const makeCall = (more = {}) =>
    makeView({
      id: 'call:CA1',
      kind: 'call',
      status: 'live',
      said: [
        { id: 's1', at: 1, text: 'No abre' },
        { id: 's2', at: 2, text: 'Ya la apagué' },
      ],
      ...more,
    });
  const show = async view => {
    wrapper = mount(LiveAssistHelp, {
      props: { view },
      attachTo: document.body,
      global: { stubs },
    });
    await vi.advanceTimersByTimeAsync(1000);
  };
  const find = id => wrapper.find(byTestId(id));
  const lines = () =>
    wrapper
      .findAll(byTestId('said-line'))
      .map(line => line.findAll('p').map(one => one.text()));
  const field = () => find('how').find('textarea');
  const write = async (text, key = {}) => {
    await field().setValue(text);
    await field().trigger('keydown', { key: 'Enter', ...key });
    await flushPromises();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    Element.prototype.scrollIntoView = vi.fn();
    assist = makeAssist();
    assist.me.value.language = true;
    state.assist = assist;
    LiveAssistAPI.clear.mockResolvedValue(ANSWER);
    LiveAssistAPI.translate.mockImplementation(async ({ messages }) => ({
      items: messages.map(id => ({ id, text: `Meaning of ${id}` })),
    }));
  });
  afterEach(() => {
    wrapper.unmount();
    vi.useRealTimers();
    delete Element.prototype.scrollIntoView;
  });

  it('has the last sentences of the customer, each with what it means', async () => {
    await show(makeCall());

    expect(find('said').text()).toContain('The customer said');
    expect(lines()).toEqual([
      ['No abre', 'Meaning of s1'],
      ['Ya la apagué', 'Meaning of s2'],
    ]);
    const [said, means] = find('said-line').findAll('p');
    expect(said.attributes('lang')).toBe('es');
    expect(means.attributes('lang')).toBe('en');
    // Every few seconds it would talk over the customer.
    expect(find('said').find('[aria-live]').exists()).toBe(false);
  });

  it('asks only for what is new, and has the sentence before its meaning', async () => {
    await show(makeCall());
    LiveAssistAPI.translate.mockReturnValue(new Promise(() => {}));
    const { said } = makeCall();
    await wrapper.setProps({
      view: makeCall({ said: [said[1], { id: 's3', at: 3, text: 'Listo' }] }),
    });
    await vi.advanceTimersByTimeAsync(1000);

    expect(LiveAssistAPI.translate).toHaveBeenLastCalledWith({
      id: 'call:CA1',
      messages: ['s3'],
      to: 'en',
    });
    expect(lines()).toEqual([['Ya la apagué', 'Meaning of s2'], ['Listo']]);
  });

  it.each([
    ['they speak the same', { language: 'en' }],
    ['nobody has said anything', { said: [] }],
    ['the service is of before', { said: undefined }],
  ])('has no sentences when %s', async (_name, more) => {
    await show(makeCall(more));
    expect(find('said').exists()).toBe(false);
    expect(LiveAssistAPI.translate).not.toHaveBeenCalled();
  });

  it('says how to say something, to read it aloud or to copy it', async () => {
    await show(makeCall());
    expect(find('how').find('label').attributes('for')).toBe(
      field().attributes('id')
    );
    await write('open it agen');

    expect(LiveAssistAPI.clear).toHaveBeenCalledExactlyOnceWith({
      text: 'open it agen',
      to: 'es',
      from: 'en',
    });
    expect(find('how-text').element.textContent).toContain(ANSWER.text);
    expect(find('how-text').attributes('lang')).toBe('es');
    expect(find('how-means').text()).toBe('It means: Open the app again.');
    expect(find('how').find('[aria-live]').text()).toContain('Vuelva a abrir');
    // It would be under the widget of the call.
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledOnce();

    // A click that comes right with the answer was for what was there before.
    await find('how-copy').trigger('click');
    expect(assist.copy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    await find('how-copy').trigger('click');
    await flushPromises();
    expect(assist.copy).toHaveBeenCalledWith(ANSWER.text);
  });

  it('does it also when they speak the same', async () => {
    LiveAssistAPI.clear.mockResolvedValue({
      text: 'Open it again.',
      to: 'en',
      means: null,
    });
    await show(makeCall({ language: 'en' }));
    await write('open it agen');

    expect(LiveAssistAPI.clear.mock.lastCall[0].to).toBe('en');
    expect(find('how-text').text()).toBe('Open it again.');
    expect(find('how-means').exists()).toBe(false);
  });

  it('goes by the customer when the sentences are in the language of the agent', async () => {
    await show(makeCall({ language: 'en', speaks: 'es' }));
    expect(lines()).toHaveLength(2);
    expect(find('said-line').find('p').attributes('lang')).toBe('es');
    await write('open it agen');
    expect(LiveAssistAPI.clear.mock.lastCall[0].to).toBe('es');
  });

  it('can be asked in another language, and goes on in that one', async () => {
    await show(makeCall());
    await write('open it agen');
    vi.advanceTimersByTime(1000);
    const languages = () => find('how').findAll(byTestId('clear-language'));
    const pressed = () =>
      languages()
        .filter(one => one.attributes('aria-pressed') === 'true')
        .map(one => one.text());
    expect(pressed()).toEqual(['Spanish']);

    LiveAssistAPI.clear.mockResolvedValue({ ...ANSWER, to: 'pt' });
    await languages()[2].trigger('click');
    await flushPromises();
    expect(LiveAssistAPI.clear).toHaveBeenLastCalledWith({
      text: 'open it agen',
      to: 'pt',
      from: 'en',
    });
    expect(pressed()).toEqual(['Portuguese']);

    await write('and wait');
    expect(LiveAssistAPI.clear.mock.lastCall[0].to).toBe('pt');
  });

  it('asks with the button too, and once', async () => {
    await show(makeCall());
    await find('how-ask').trigger('click');
    expect(LiveAssistAPI.clear).not.toHaveBeenCalled();

    LiveAssistAPI.clear.mockReturnValue(new Promise(() => {}));
    await field().setValue('open it agen');
    await find('how-ask').trigger('click');
    await find('how-ask').trigger('click');
    expect(LiveAssistAPI.clear).toHaveBeenCalledOnce();
    expect(find('how').text()).toContain('One moment');
  });

  it.each([{ repeat: true }, { isComposing: true }, { shiftKey: true }])(
    'does not take for an Enter one with %o',
    async key => {
      await show(makeCall());
      await write('open it agen', key);
      expect(LiveAssistAPI.clear).not.toHaveBeenCalled();
    }
  );

  it('says why it failed, and keeps what was written', async () => {
    LiveAssistAPI.clear.mockRejectedValue(
      Object.assign(new Error('Live assistant'), { status: 429 })
    );
    await show(makeCall());
    await write('open it agen');

    expect(find('how').text()).toContain('You asked many times');
    expect(find('how-copy').exists()).toBe(false);
    expect(field().element.value).toBe('open it agen');
  });

  it('is still there after looking at something else, but not in another call', async () => {
    await show(makeCall());
    await write('open it agen');
    wrapper.unmount();

    await show(makeCall());
    expect(field().element.value).toBe('open it agen');
    expect(find('how-text').exists()).toBe(true);
    wrapper.unmount();

    await show(makeCall({ id: 'call:CA2' }));
    expect(field().element.value).toBe('');
    expect(find('how-text').exists()).toBe(false);
  });

  it.each([
    ['in a chat', { kind: 'chat', status: 'open' }],
    ['once it ended', { status: 'ended' }],
    ['for who only looks', { agent: { id: 8 }, assigned: { id: 8 } }],
  ])('has no box to write %s', async (_name, more) => {
    await show(makeCall(more));
    expect(find('how').exists()).toBe(false);
  });

  it('leaves what the customer said to the interpreter', async () => {
    const interpreter = useCallInterpreterStore();
    await show(makeCall());
    expect(find('said').exists()).toBe(true);
    expect(wrapper.findComponent(CallInterpreter).exists()).toBe(false);

    // It is here only while the widget of the call is small.
    interpreter.$patch({ status: 'open', isWidgetMinimized: true });
    await flushPromises();
    expect(find('said').exists()).toBe(false);
    expect(wrapper.findComponent(CallInterpreter).exists()).toBe(true);

    interpreter.status = 'paused';
    await flushPromises();
    expect(find('said').exists()).toBe(true);
  });

  it('has nothing of this with a service of before', async () => {
    delete assist.me.value.language;
    await show(makeCall());
    expect(find('how').exists()).toBe(false);
    expect(find('said').exists()).toBe(false);
  });
});
