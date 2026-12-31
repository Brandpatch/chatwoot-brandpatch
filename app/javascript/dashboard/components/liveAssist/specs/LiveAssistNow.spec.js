import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { withFullI18n } from 'test-i18n';
import { applyMark } from 'dashboard/helper/liveAssist';
import LiveAssistNow from '../LiveAssistNow.vue';
import {
  both,
  byTestId,
  makeAssist,
  makeTask,
  makeTimer,
  makeView,
  stubs,
} from './support';

const state = vi.hoisted(() => ({}));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => state.assist,
}));

withFullI18n();

describe('LiveAssistNow', () => {
  let assist;
  let wrapper;

  const show = (view, props = {}) => {
    assist[view?.kind === 'call' ? 'callView' : 'chatView'].value = view;
    if (view?.timer) assist.clocks.value = [{ conversationId: 42 }];
    wrapper = mount(LiveAssistNow, {
      props,
      attachTo: document.body,
      global: { stubs },
    });
  };
  const row = () => wrapper.find(byTestId('now'));
  const button = id => wrapper.find(byTestId(id));

  beforeEach(() => {
    setActivePinia(createPinia());
    assist = makeAssist();
    state.assist = assist;
  });
  afterEach(() => {
    vi.useRealTimers();
    wrapper.unmount();
  });

  it.each(['greeting', 'step', 'next', 'check'])(
    'says what to do and what to say for a %s',
    async kind => {
      const view = makeView({ task: makeTask(kind) });
      show(view);

      expect(row().text()).toContain(`Do the ${kind}`);
      await button('use').trigger('click');
      expect(assist.insert).toHaveBeenCalledWith(view, `Say the ${kind}`);
      expect(button('use').text()).toBe('Added');

      await button('done').trigger('click');
      expect(assist.mark).toHaveBeenCalledWith(view, {
        check: kind,
        done: true,
      });
    }
  );

  it('only offers to tick what has nothing to say', () => {
    show(makeView({ task: makeTask('check', { say: null }) }));

    expect(button('use').exists()).toBe(false);
    expect(button('done').text()).toBe('Done');
  });

  it('asks for more time when it is running out', async () => {
    const task = makeTask('more_time', { mark: null });
    const view = makeView({ task, timer: makeTimer(0.5) });
    show(view);
    expect(button('now-clock').text()).toBe('0:30 left');
    expect(button('done').exists()).toBe(false);

    button('more-time').element.focus();
    await button('more-time').trigger('click');
    const minutes = wrapper.findAll(byTestId('minutes'));
    expect(minutes.map(one => one.text())).toEqual(['2 min', '3 min']);
    // The keyboard goes in with it, and back when it closes.
    expect(document.activeElement).toBe(minutes[0].element);
    await minutes[0].trigger('click');
    expect(assist.insert).toHaveBeenCalledWith(view, 'Give me 2 more');
    expect(button('minutes').exists()).toBe(false);
    expect(document.activeElement).toBe(button('more-time').element);
  });

  it('does not offer more time while there is some left', () => {
    show(makeView({ timer: makeTimer(3) }));

    expect(button('now-clock').text()).toBe('3:00 left');
    expect(row().text()).toContain('Get back to Carla');
    expect(button('more-time').exists()).toBe(false);
  });

  it('says what else to do when more time was asked for too often', () => {
    const task = makeTask('more_time', { mark: null });
    const timer = makeTimer(-1, { advice: { en: 'Say what is missing' } });
    show(makeView({ task, timer }));

    expect(button('now-say').text()).toBe('Say what is missing');
    expect(button('more-time').exists()).toBe(false);
    expect(button('use').exists()).toBe(false);
  });

  it.each([
    ['there is nothing to do', () => makeView()],
    [
      'the chat is of another person',
      () => makeView({ task: makeTask('step'), agent: { id: 8, name: 'Leo' } }),
    ],
    [
      'the conversation ended',
      () => makeView({ task: makeTask('step'), status: 'resolved' }),
    ],
    ['the service does not say anything', () => null],
  ])('is not there when %s', (_when, view) => {
    show(view());

    expect(row().exists()).toBe(false);
  });

  it('is not there without the assistant, nor for whoever is off', () => {
    assist.isAvailable.value = false;
    show(makeView({ task: makeTask('step') }));
    expect(row().exists()).toBe(false);
    wrapper.unmount();

    assist.isAvailable.value = true;
    assist.me.value = { id: 7, admin: true, chats: false, calls: false };
    show(makeView({ task: makeTask('step') }));
    expect(row().exists()).toBe(false);
  });

  it('says in one place at a time what goes for the call', async () => {
    const task = makeTask('step');
    const call = { id: 'call:1', kind: 'call', status: 'live' };
    assist.chatView.value = makeView({ task: makeTask('check') });

    // Over the reply box of its conversation,
    show(makeView({ ...call, task }));
    expect(row().text()).toContain('Do the step');
    wrapper.unmount();
    show(makeView({ ...call, task }), { inWidget: true });
    expect(row().exists()).toBe(false);
    wrapper.unmount();

    // and in the widget with another one open.
    assist.openConversationId.value = 43;
    show(makeView({ ...call, task }), { inWidget: true });
    expect(row().text()).toContain('Do the step');
    wrapper.unmount();
    show(makeView({ ...call, task }));
    expect(row().exists()).toBe(false);

    // With nothing to say in the call, the chat has its own help.
    assist.callView.value = makeView(call);
    await wrapper.vm.$nextTick();
    expect(row().text()).toContain('Do the check');
  });

  it('is read aloud in a call, and then ticked', async () => {
    const task = makeTask('step', { mark: { card: 'card', step: 'one' } });
    const view = makeView({ kind: 'call', status: 'live', task });
    show(view);
    expect(row().text()).toContain('Say the step');
    expect(button('use').exists()).toBe(false);

    await button('done').trigger('click');
    expect(button('done').text()).toBe('I said it');
    expect(assist.mark).toHaveBeenCalledWith(view, {
      card: 'card',
      step: 'one',
      done: true,
    });
  });

  it.each(['chat', 'call'])(
    'says in a %s what a sentence in another language means',
    async kind => {
      const say = { es: '¿Sigue ahí?', en: 'Are you there?', pt: 'Está aí?' };
      const task = makeTask('step', { say });
      const more = { kind, status: 'live', task };
      show(makeView({ ...more, language: 'pt' }));

      const means = button('now-means');
      expect(means.text()).toBe('It means: Are you there?');
      expect(means.attributes('lang')).toBe('en');
      expect(button('now-say').attributes('lang')).toBe('pt');
      expect(means.element.parentElement.title).toBe(
        'Está aí?\nIt means: Are you there?'
      );
      // Read aloud it has to be whole. In a chat, what the agent can read has
      // more room than what they cannot.
      expect(means.classes('line-clamp-2')).toBe(kind === 'chat');
      expect(button('now-say').classes('line-clamp-1')).toBe(kind === 'chat');
      wrapper.unmount();

      show(makeView({ ...more, language: 'en' }));
      expect(button('now-means').exists()).toBe(false);
      expect(button('now-say').classes('line-clamp-2')).toBe(kind === 'chat');
      expect(button('now-say').element.parentElement.title).toBe(
        'Are you there?'
      );
    }
  );

  it('says what asking for more minutes means', async () => {
    const timer = makeTimer(-1);
    timer.more[0].text = { es: 'Deme 2 más', en: 'Give me 2 more' };
    const task = makeTask('more_time', { mark: null });
    show(makeView({ kind: 'call', status: 'live', task, timer }));
    await wrapper.findAll(byTestId('minutes'))[0].trigger('click');

    expect(row().text()).toContain('Deme 2 más');
    expect(button('minutes-means').text()).toBe('It means: Give me 2 more');

    // The same in both languages.
    await wrapper.findAll(byTestId('minutes'))[1].trigger('click');
    expect(row().text()).toContain('Give me 3 more');
    expect(button('minutes-means').exists()).toBe(false);
  });

  it('starts the clock again when the agent says in a call how long', async () => {
    const task = makeTask('more_time', { mark: null });
    const timer = makeTimer(-1);
    const view = makeView({ kind: 'call', status: 'live', task, timer });
    show(view);
    expect(row().text()).not.toContain('Say the more_time');

    await wrapper.findAll(byTestId('minutes'))[1].trigger('click');
    // Each answer of the service brings the same in new objects.
    assist.callView.value = structuredClone(view);
    await wrapper.vm.$nextTick();
    expect(row().text()).toContain('Give me 3 more');
    await button('start').trigger('click');
    expect(assist.insert).not.toHaveBeenCalled();
    expect(assist.mark).toHaveBeenCalledWith(view, {
      timer: 'start',
      minutes: 3,
    });
  });

  it('marks the sentence that was chosen among the approved ones', async () => {
    const approved = makeView({ task: makeTask('step') });
    show(approved);
    expect(button('fitted').exists()).toBe(false);

    const view = makeView({
      task: makeTask('step', { insteadOf: 'before', say: both('It fits') }),
    });
    assist.chatView.value = view;
    await wrapper.vm.$nextTick();
    expect(button('fitted').text()).toBe('Chosen for this conversation');
    expect(button('now-say').text()).toContain('It fits');
    await button('use').trigger('click');
    expect(assist.insert).toHaveBeenCalledWith(view, 'It fits');
  });

  it('ignores a click that was for what was there a moment before', async () => {
    vi.useFakeTimers();
    show(makeView({ task: makeTask('step') }));
    assist.chatView.value = makeView({ task: makeTask('check') });
    await wrapper.vm.$nextTick();

    await button('use').trigger('click');
    expect(assist.insert).not.toHaveBeenCalled();

    vi.advanceTimersByTime(500);
    await button('use').trigger('click');
    expect(assist.insert).toHaveBeenCalledOnce();
  });

  it('stays through a wait that was removed while it asked for more time', async () => {
    const task = makeTask('more_time', { mark: null });
    const view = makeView({ task, timer: makeTimer(-1) });
    show(view);
    expect(button('now-clock').text()).toBe('waiting for 6:00');

    assist.clocks.value = [];
    assist.chatView.value = applyMark(view, { timer: 'dismiss' });
    await wrapper.vm.$nextTick();
    expect(row().exists()).toBe(false);
  });

  it('keeps the keyboard in the row when what it ticked goes away', async () => {
    show(makeView({ task: makeTask('check') }));
    assist.mark.mockImplementation(async () => {
      const task = makeTask('next', { mark: null });
      assist.chatView.value = makeView({ task });
    });

    button('done').element.focus();
    await button('done').trigger('click');
    await flushPromises();
    expect(button('done').exists()).toBe(false);
    expect(document.activeElement).toBe(row().element);
  });

  it('says in a small window that others wait too long, and leads to them', async () => {
    assist.clocks.value = [
      { id: 1, conversationId: 43, name: 'Leo', state: 'late', time: '6:00' },
      {
        id: 2,
        conversationId: 44,
        name: 'Eva',
        state: 'running',
        time: '1:00',
      },
    ];
    show(null);
    expect(row().classes()).toContain('md:hidden');
    expect(row().text()).toContain('Another customer has waited too long');
    expect(button('others').text()).toBe('1');

    await button('others').trigger('click');
    await wrapper.findAll(byTestId('waiting'))[0].trigger('click');
    expect(assist.goTo).toHaveBeenCalledWith(43);
    wrapper.unmount();

    // With something to do here, it is one more button of the row.
    show(makeView({ task: makeTask('step') }));
    expect(row().classes()).not.toContain('md:hidden');
    expect(row().text()).toContain('Do the step');
    expect(button('others').exists()).toBe(true);
  });

  it('opens the whole help', async () => {
    show(makeView({ task: makeTask('step') }));

    await button('show-all').trigger('click');
    expect(assist.openSection).toHaveBeenCalled();
  });
});
