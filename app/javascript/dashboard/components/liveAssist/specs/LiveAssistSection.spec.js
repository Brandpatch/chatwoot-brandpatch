import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { withFullI18n } from 'test-i18n';
import { applyMark } from 'dashboard/helper/liveAssist';
import { useLiveAssistAdviceStore } from 'dashboard/stores/liveAssistAdvice';
import { useLiveAssistTranslationStore } from 'dashboard/stores/liveAssistTranslation';
import LiveAssistSection from '../LiveAssistSection.vue';
import {
  both,
  byTestId,
  makeAdvice,
  makeAssist,
  makeCard,
  makeCheck,
  makeLast,
  makeStep,
  makeTask,
  makeTimer,
  makeView,
  stubs,
} from './support';

const state = vi.hoisted(() => ({}));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => state.assist,
}));
// Its refs are of another copy of Vue here, and nothing would follow them.
vi.mock('@vueuse/core', async importOriginal => ({
  ...(await importOriginal()),
  useElementHover: () => state.isPointed,
}));
vi.mock('dashboard/composables/useUISettings', () => ({
  useUISettings: () => {
    const { uiSettings } = state;
    const updateUISettings = settings => {
      uiSettings.value = { ...uiSettings.value, ...settings };
    };
    return {
      uiSettings,
      updateUISettings,
      isContactSidebarItemOpen: key => !!uiSettings.value[key],
      toggleSidebarUIState: key =>
        updateUISettings({ [key]: !uiSettings.value[key] }),
    };
  },
}));

withFullI18n();

describe('LiveAssistSection', () => {
  let assist;
  let wrapper;

  const show = view => {
    assist.chatView.value = view;
    wrapper = mount(LiveAssistSection, {
      attachTo: document.body,
      global: {
        stubs: {
          ...stubs,
          'fluent-icon': true,
          EmojiOrIcon: true,
          LiveAssistRulesDialog: true,
          LiveAssistTeamDialog: true,
        },
      },
    });
  };
  const find = id => wrapper.find(byTestId(id));
  const unfold = name => find(`fold-${name}`).trigger('click');
  const textsOf = id => wrapper.findAll(byTestId(id)).map(one => one.text());

  beforeEach(async () => {
    const { ref } = await import('vue');
    setActivePinia(createPinia());
    assist = makeAssist();
    state.assist = assist;
    state.uiSettings = ref({});
    state.isPointed = ref(false);
  });
  afterEach(() => {
    vi.useRealTimers();
    wrapper.unmount();
    localStorage.clear();
  });

  it('is not there without the assistant', () => {
    assist.isAvailable.value = false;
    show(makeView());

    expect(wrapper.find('[data-live-assist-section]').exists()).toBe(false);
  });

  it('is open until it is folded, and then its header says how it goes', async () => {
    show(makeView({ timer: makeTimer(-2) }));
    expect(find('checks').exists()).toBe(true);
    expect(find('summary').exists()).toBe(false);

    await wrapper.find('.drag-handle').trigger('click');
    expect(state.uiSettings.value).toEqual({ is_live_assist_open: false });
    expect(find('checks').exists()).toBe(false);
    expect(find('summary').text()).toBe('7:00 1 left');
  });

  it('has in sight only what is for now, and remembers what the agent opens', async () => {
    const view = makeView({ card: makeCard() });
    show(view);
    expect(textsOf('step')).toHaveLength(1);
    expect(find('check').exists()).toBe(false);
    expect(find('fold-steps').text()).toBe('1 more step');
    expect(find('fold-checks').text()).toContain('1 left');

    await unfold('steps');
    expect(textsOf('step')).toEqual([
      expect.stringContaining('Step one'),
      'Step two',
    ]);
    wrapper.unmount();
    show(view);
    expect(textsOf('step')).toHaveLength(2);
  });

  it.each([
    ['bot', 'The bot is answering'],
    ['nobody', 'Nobody has taken it yet'],
    ['notYours', 'not yours'],
    ['onlyCalls', 'only for your calls'],
    ['onlyChats', 'only for your chats'],
    ['notHeard', 'does not hear this call yet'],
    ['offAdmin', 'not turned on for you'],
    ['unknown', 'Looking for this chat'],
  ])('says why there is nothing: %s', (situation, text) => {
    assist.situation.value = situation;
    show(null);

    expect(find('nothing').text()).toContain(text);
    expect(find('summary').exists()).toBe(false);
  });

  it('shows the help of the call while they talk with this customer', () => {
    assist.callView.value = makeView({
      id: 'call:1',
      kind: 'call',
      card: makeCard(),
    });
    show(makeView());
    expect(find('copy').exists()).toBe(true);
    wrapper.unmount();

    assist.openConversationId.value = 43;
    show(makeView({ conversationId: 43 }));
    expect(find('card').exists()).toBe(false);
  });

  it('says in which language a sentence is, and what it means', () => {
    const text = { es: 'Hola', en: 'Hello', pt: 'Olá' };
    const card = makeCard({ say: [{ step: 'one', text }] });
    show(makeView({ card, language: 'pt' }));
    expect(find('sentence-note').text()).toBe(
      'In Portuguese · It means: Hello'
    );
    expect(find('sentence-note').attributes('lang')).toBe('en');
    wrapper.unmount();

    show(makeView({ card, language: 'en' }));
    expect(find('sentence').text()).toBe('Hello');
  });

  it('turns the translation of the chat off and on where it is of any use', async () => {
    const translation = useLiveAssistTranslationStore();
    assist.me.value.language = true;
    show(makeView({ language: 'en' }));
    expect(find('translate').exists()).toBe(false);
    wrapper.unmount();

    show(makeView({ language: 'es' }));
    expect(find('translate').attributes()).toMatchObject({
      'aria-label': 'Translate what the customer writes',
      'aria-pressed': 'true',
    });
    await find('translate').trigger('click');
    expect(translation.isOff).toBe(true);
    wrapper.unmount();

    // A service of before this does not translate.
    delete assist.me.value.language;
    show(makeView({ language: 'es' }));
    expect(find('translate').exists()).toBe(false);
  });

  it('puts what to say under the step for now, and ticks a step', async () => {
    const view = makeView({ card: makeCard() });
    show(view);
    const one = find('step');
    expect(one.attributes('aria-current')).toBe('step');
    expect(one.text()).toContain('Sentence of one');
    await unfold('limits');
    expect(find('card').text()).toContain('Not this');
    expect(find('card').text()).toContain('Another team');

    await one.find('input').setValue(true);
    expect(assist.mark).toHaveBeenCalledWith(view, {
      card: 'card',
      step: 'one',
      done: true,
    });
  });

  it('brings back a card that was closed by mistake', async () => {
    vi.useFakeTimers();
    const view = makeView({ card: makeCard() });
    show(view);
    await find('close-card').trigger('click');
    expect(assist.mark).toHaveBeenCalledWith(view, {
      card: 'card',
      state: 'closed',
    });

    assist.chatView.value = makeView();
    await wrapper.vm.$nextTick();
    vi.advanceTimersByTime(500);
    await find('reopen').trigger('click');
    expect(assist.mark).toHaveBeenLastCalledWith(assist.chatView.value, {
      card: 'card',
      state: 'open',
    });
  });

  it('brings back a card that went away with a step ticked by mistake', async () => {
    vi.useFakeTimers();
    const view = makeView({ card: makeCard() });
    const tick = { card: 'card', step: 'two', done: true };
    show(view);
    // The press is seen at once, and the answer has nothing left to do.
    assist.chatView.value = applyMark(view, tick);
    await wrapper.vm.$nextTick();
    assist.chatView.value = makeView();
    await wrapper.vm.$nextTick();
    expect(find('card-gone').text()).toContain('Steps finished');

    vi.advanceTimersByTime(500);
    await find('reopen').trigger('click');
    expect(assist.mark).toHaveBeenLastCalledWith(assist.chatView.value, {
      ...tick,
      done: false,
    });
  });

  it('asks for a card that the agent did not finish', async () => {
    vi.useFakeTimers();
    const view = makeView({ card: makeCard() });
    show(view);
    // Ticked, answered, and later the assistant saw the rest in the chat.
    const ticked = applyMark(view, { card: 'card', step: 'one', done: true });
    assist.chatView.value = ticked;
    await wrapper.vm.$nextTick();
    assist.chatView.value = structuredClone(ticked);
    await wrapper.vm.$nextTick();
    assist.chatView.value = makeView();
    await wrapper.vm.$nextTick();

    vi.advanceTimersByTime(500);
    await find('reopen').trigger('click');
    expect(assist.mark).toHaveBeenLastCalledWith(assist.chatView.value, {
      card: 'card',
      state: 'open',
    });
  });

  it('folds the card once they said goodbye, with what was left', async () => {
    const steps = [makeStep('one', { done: true }), makeStep('two')];
    show(makeView({ card: makeCard({ over: true, steps }) }));
    expect(find('step').exists()).toBe(false);
    expect(find('fold-limits').exists()).toBe(false);
    expect(find('fold-steps').text()).toBe('1 step left');

    await unfold('steps');
    expect(textsOf('step')).toEqual(['Step one', 'Step two']);
  });

  it('puts first what is left, and folds what is done', async () => {
    const checks = [
      makeCheck('hello', 'done'),
      makeCheck('slow', 'late', { at: 1 }),
      makeCheck('forgotten', 'late'),
      makeCheck('goodbye'),
      makeCheck('other', 'na'),
    ];
    const view = makeView({ checks });
    show(view);
    expect(find('fold-checks').text()).toContain('2 left');
    await unfold('checks');
    expect(textsOf('check')).toEqual(['Check forgottenLate', 'Check goodbye']);

    await find('checks-done').trigger('click');
    expect(textsOf('check')).toContain('Check hello');

    await find('check').find('input').setValue(true);
    expect(assist.mark).toHaveBeenCalledWith(view, {
      check: 'forgotten',
      done: true,
    });
  });

  it('keeps the focus when what was ticked goes to the other list', async () => {
    const view = makeView();
    show(view);
    await unfold('checks');
    assist.mark.mockImplementation(async () => {
      const checks = [makeCheck('hello', 'done'), makeCheck('goodbye', 'done')];
      assist.chatView.value = makeView({ checks });
    });

    const box = find('check').find('input');
    box.element.focus();
    await box.setValue(true);
    await flushPromises();
    expect(find('fold-checks').text()).toContain('all done');
    expect(document.activeElement).toBe(find('fold-checks').element);
  });

  it('only shows what another person attends', async () => {
    const agent = { id: 8, name: 'Leo' };
    show(makeView({ agent, assigned: agent, card: makeCard() }));
    await unfold('steps');
    await unfold('checks');

    expect(find('attended-by').text()).toContain('Leo');
    expect(find('sentence').exists()).toBe(false);
    expect(find('close-card').exists()).toBe(false);
    expect(
      wrapper.findAll('input').every(({ element }) => element.disabled)
    ).toBe(true);
  });

  it('starts and removes a clock', async () => {
    show(makeView());
    await find('start-clock').trigger('click');
    await find('start-minutes').trigger('click');
    expect(assist.mark).toHaveBeenCalledWith(assist.chatView.value, {
      timer: 'start',
      minutes: 2,
    });
    wrapper.unmount();

    assist.clocks.value = [{ conversationId: 42 }];
    show(makeView({ timer: makeTimer(3) }));
    expect(find('start-clock').exists()).toBe(false);
    expect(find('clock').text()).toContain('You said 5 min.');
    await find('dismiss').trigger('click');
    expect(assist.mark).toHaveBeenLastCalledWith(assist.chatView.value, {
      timer: 'dismiss',
      key: 'timer',
    });
  });

  it('keeps the focus when what was pressed goes away', async () => {
    assist.clocks.value = [{ conversationId: 42 }];
    show(makeView({ timer: makeTimer(3) }));
    find('dismiss').element.focus();

    assist.chatView.value = makeView();
    await flushPromises();
    expect(find('dismiss').exists()).toBe(false);
    expect(
      wrapper
        .find('[data-live-assist-section]')
        .element.contains(document.activeElement)
    ).toBe(true);
  });

  it('does not say for the owner of a chat that no answer is needed', async () => {
    assist.clocks.value = [{ conversationId: 42 }];
    const timer = makeTimer(3, { kind: 'waiting' });
    show(makeView({ timer }));
    expect(find('dismiss').exists()).toBe(true);

    assist.chatView.value = makeView({ timer, assigned: { id: 8 } });
    await wrapper.vm.$nextTick();
    expect(find('clock').exists()).toBe(true);
    expect(find('dismiss').exists()).toBe(false);
  });

  it('has the advice of the supervisors only when there is any', async () => {
    const advice = useLiveAssistAdviceStore();
    show(makeView());
    expect(find('advice-all').exists()).toBe(false);

    advice.items = [makeAdvice('one', { readAt: 1 })];
    await flushPromises();
    expect(find('advice-read').exists()).toBe(false);
    await find('advice-all').trigger('click');
    expect(advice.isOpen).toBe(true);
  });

  it('does not move the buttons when a customer goes before the advice', async () => {
    useLiveAssistAdviceStore().items = [makeAdvice('one')];
    show(makeView());
    const buttons = () =>
      ['rules', 'advice-all', 'mute', 'advice-read'].map(id =>
        wrapper
          .findAll('button')
          .findIndex(
            one => one.attributes('data-test-id') === `live-assist-${id}`
          )
      );
    const before = buttons();
    expect(before).toEqual([...before].sort((one, other) => one - other));

    assist.clocks.value = [{ id: 1, conversationId: 43, state: 'soon' }];
    await flushPromises();
    expect(buttons()).toEqual(before);
  });

  it('keeps the focus when the line that opened the advice goes away', async () => {
    const advice = useLiveAssistAdviceStore();
    advice.items = [makeAdvice('one')];
    show(makeView());
    find('advice-read').element.focus();
    await find('advice-read').trigger('click');

    advice.items = [makeAdvice('one', { readAt: 1 })];
    advice.isOpen = false;
    await flushPromises();
    expect(find('advice-read').exists()).toBe(false);
    expect(
      wrapper
        .find('[data-live-assist-section]')
        .element.contains(document.activeElement)
    ).toBe(true);
  });

  describe('the note of the last contact', () => {
    const point = async isOver => {
      state.isPointed.value = isOver;
      await flushPromises();
    };
    const change = async more => {
      assist.chatView.value = makeView(more);
      await flushPromises();
    };

    it('goes over the help, and leaves no gap when there is none', async () => {
      show(makeView({ card: makeCard(), last: makeLast() }));
      const ids = wrapper
        .findAll('[data-test-id]')
        .map(one => one.attributes('data-test-id'));
      expect(ids.indexOf('live-assist-last')).toBeGreaterThan(-1);
      expect(ids.indexOf('live-assist-last')).toBeLessThan(
        ids.indexOf('live-assist-card')
      );

      await change({ id: 'chat:43', conversationId: 43 });
      expect(find('last').exists()).toBe(false);
    });

    it('waits to come while the pointer is over what it would move', async () => {
      show(makeView({ card: makeCard() }));
      await point(true);
      await change({ card: makeCard(), last: makeLast() });
      expect(find('last').exists()).toBe(false);

      await point(false);
      expect(find('last').exists()).toBe(true);
    });

    it('does not wait in a conversation that has just been opened', async () => {
      show(makeView());
      await point(true);
      await change({ id: 'chat:43', conversationId: 43, last: makeLast() });
      expect(find('last').exists()).toBe(true);
    });

    it('takes what is new under the pointer too', async () => {
      show(makeView({ last: makeLast({ lines: [] }) }));
      await point(true);
      await change({ last: makeLast() });
      expect(find('last').text()).toContain('What we did');
    });

    it('goes when that visit ends, and the next one brings its own', async () => {
      const card = makeCard();
      show(makeView({ card, last: makeLast() }));
      expect(find('last').text()).toContain('with Bruno');

      // Whatever is pointed at: about another visit it would be wrong.
      await point(true);
      await change({ status: 'resolved' });
      expect(find('last').exists()).toBe(false);
      await change({ card });
      expect(find('last').exists()).toBe(false);

      await point(false);
      const agent = { id: 9, name: 'Clara' };
      await change({ card, last: makeLast({ id: 'chat:42', agent }) });
      expect(find('last').text()).toContain('with Clara');
    });

    it('goes when the customer comes back to a chat that was never closed', async () => {
      show(makeView({ last: makeLast() }));
      await change({});
      expect(find('last').exists()).toBe(false);
    });

    it('does not take a click that was for what was there before', async () => {
      vi.useFakeTimers();
      show(makeView({ card: makeCard() }));
      await change({ card: makeCard(), last: makeLast() });
      await find('use').trigger('click');
      expect(assist.insert).not.toHaveBeenCalled();

      vi.advanceTimersByTime(500);
      await find('use').trigger('click');
      expect(assist.insert).toHaveBeenCalledOnce();
    });
  });

  it('marks the sentence that was chosen, and copying it is using it', async () => {
    const say = ['First', 'Second'].map(text => ({
      step: 'one',
      text: both(text),
    }));
    const view = makeView({
      kind: 'call',
      card: makeCard({ say }),
      task: makeTask('step', { say: both('Second'), insteadOf: 'before' }),
    });
    show(view);
    const marks = wrapper
      .findAll(byTestId('sentence'))
      .map(one => one.find(byTestId('fitted')).exists());
    expect(marks).toEqual([false, true]);

    await wrapper.findAll(byTestId('copy'))[1].trigger('click');
    expect(assist.use).toHaveBeenCalledExactlyOnceWith(view);
    expect(assist.copy).toHaveBeenCalledWith('Second');
  });

  it('gives the team only to administrators', async () => {
    show(makeView());
    expect(find('team').exists()).toBe(false);

    assist.isAdmin.value = true;
    await wrapper.vm.$nextTick();
    expect(find('team').exists()).toBe(true);
  });
});
