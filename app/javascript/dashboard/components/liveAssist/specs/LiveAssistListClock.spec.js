import { mount } from '@vue/test-utils';
import LiveAssistListClock from '../LiveAssistListClock.vue';
import { byTestId, makeAssist } from './support';

const state = vi.hoisted(() => ({}));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => state.assist,
}));

describe('LiveAssistListClock', () => {
  const mountClock = () =>
    mount(LiveAssistListClock, { props: { conversationId: 42 } }).find(
      byTestId('list-clock')
    );

  beforeEach(() => {
    state.assist = makeAssist();
  });

  it('is only on the card of who waits', () => {
    state.assist.clocks.value = [
      { conversationId: 43, state: 'late', time: '6:00' },
    ];

    expect(mountClock().exists()).toBe(false);
  });

  it.each([
    ['running', 'text-n-slate-11', 'LIVE_ASSIST.LEFT'],
    ['soon', 'text-n-amber-12', 'LIVE_ASSIST.LEFT'],
    ['late', 'text-n-ruby-11', 'LIVE_ASSIST.WAITED'],
  ])('looks and reads as %s', (name, color, title) => {
    state.assist.clocks.value = [
      { conversationId: 42, state: name, time: '1:30' },
    ];
    const clock = mountClock();

    expect(clock.text()).toBe('1:30');
    expect(clock.classes()).toContain(color);
    expect(clock.attributes('title')).toBe(title);
  });
});
