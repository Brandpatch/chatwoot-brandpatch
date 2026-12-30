import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useLiveAssistAdviceStore } from 'dashboard/stores/liveAssistAdvice';
import LiveAssistButton from '../LiveAssistButton.vue';
import {
  byTestId,
  makeAdvice,
  makeAssist,
  makeCard,
  makeView,
  stubs,
} from './support';

const state = vi.hoisted(() => ({}));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => state.assist,
}));

describe('LiveAssistButton', () => {
  let assist;
  let wrapper;

  const show = props => {
    wrapper = mount(LiveAssistButton, {
      props,
      attachTo: document.body,
      global: { stubs },
    });
  };
  const button = () => wrapper.find(byTestId('toggle'));
  const badge = () => wrapper.find(byTestId('badge'));
  const dot = () => wrapper.find(byTestId('dot'));
  const waiting = () => wrapper.findAll(byTestId('waiting'));

  beforeEach(() => {
    setActivePinia(createPinia());
    assist = makeAssist();
    state.assist = assist;
  });
  afterEach(() => wrapper.unmount());

  it('is not there without the assistant', () => {
    assist.isAvailable.value = false;
    show();

    expect(button().exists()).toBe(false);
  });

  it('takes the agent to the help when nobody waits too long', async () => {
    assist.chatView.value = makeView({ card: makeCard() });
    show();
    expect(badge().exists()).toBe(false);

    await button().trigger('click');
    expect(assist.openSection).toHaveBeenCalled();
    expect(button().attributes('aria-expanded')).toBe('false');
  });

  it('says where the help is when no conversation is open', async () => {
    assist.openConversationId.value = null;
    show();

    await button().trigger('click');
    expect(assist.openSection).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('LIVE_ASSIST.WHERE');
  });

  it('still leads to the help while somebody waits', async () => {
    assist.clocks.value = [{ id: 1, conversationId: 43, state: 'soon' }];
    show();

    await button().trigger('click');
    await wrapper.find(byTestId('help')).trigger('click');
    expect(assist.openSection).toHaveBeenCalledOnce();
    expect(waiting()).toHaveLength(0);
  });

  it('counts who waits too long and goes to each one', async () => {
    assist.clocks.value = [
      { id: 1, conversationId: 42, name: 'Carla', state: 'late', time: '6:00' },
      { id: 2, conversationId: 43, name: null, state: 'soon', time: '0:30' },
    ];
    show();
    expect(badge().text()).toBe('1');
    expect(button().attributes('title')).toBe(
      'LIVE_ASSIST.TITLE · LIVE_ASSIST.LATE'
    );

    await button().trigger('click');
    expect(assist.openSection).not.toHaveBeenCalled();
    expect(waiting()[0].text()).toContain('Carla');
    expect(waiting()[1].text()).toContain('LIVE_ASSIST.CUSTOMER');

    await waiting()[1].trigger('click');
    expect(assist.goTo).toHaveBeenCalledWith(43);
    expect(waiting()).toHaveLength(0);
  });

  it('has a dot, and not a number, for a new advice', async () => {
    const advice = useLiveAssistAdviceStore();
    advice.items = [makeAdvice('one')];
    show();
    expect(dot().exists()).toBe(true);
    expect(badge().exists()).toBe(false);
    expect(button().attributes('title')).toBe(
      'LIVE_ASSIST.TITLE · LIVE_ASSIST.ADVICE.NEW'
    );

    // The list opens in spite of the help of the open conversation.
    button().element.focus();
    await button().trigger('click');
    expect(assist.openSection).not.toHaveBeenCalled();
    wrapper.find(byTestId('advice-read')).element.focus();
    await wrapper.find(byTestId('advice-read')).trigger('click');
    expect(advice.isOpen).toBe(true);
    expect(wrapper.find('[data-popover-content]').exists()).toBe(false);
    expect(document.activeElement).toBe(button().element);
  });

  it('has only the number when somebody waits too long', () => {
    useLiveAssistAdviceStore().items = [makeAdvice('one')];
    assist.clocks.value = [{ id: 1, conversationId: 42, state: 'soon' }];
    show();

    expect(badge().text()).toBe('1');
    expect(dot().exists()).toBe(false);
    expect(button().attributes('title')).toBe(
      'LIVE_ASSIST.TITLE · LIVE_ASSIST.SOON'
    );
  });

  it('takes the keyboard to the list in a small window too', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    assist.clocks.value = [{ id: 1, conversationId: 43, state: 'soon' }];
    show();
    await button().trigger('click');
    await flushPromises();
    vi.unstubAllGlobals();

    expect(wrapper.find('[data-popover-backdrop]').exists()).toBe(true);
    expect(waiting()[0].element.contains(document.activeElement)).toBe(true);
  });

  it('keeps the warning when the sidebar is collapsed', () => {
    assist.clocks.value = [{ id: 1, conversationId: 42, state: 'soon' }];
    show({ isCollapsed: true });

    expect(button().text()).toBe('1');
  });
});
