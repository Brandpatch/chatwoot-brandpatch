import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { withFullI18n } from 'test-i18n';
import LiveAssistLast from '../LiveAssistLast.vue';
import { byTestId, makeAssist, makeLast, makeView, NOW } from './support';

const state = vi.hoisted(() => ({}));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => state.assist,
}));

const i18n = withFullI18n();

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
// The same hour of so many days before.
const ago = ms => ({ startedAt: NOW - ms - MINUTE, endedAt: NOW - ms });

describe('LiveAssistLast', () => {
  let assist;
  let wrapper;

  const show = (more = {}, view = {}) => {
    wrapper = mount(LiveAssistLast, {
      props: {
        view: makeView({ brand: { id: 'demo', name: 'Demo' }, ...view }),
        last: makeLast(more),
      },
    });
  };
  const find = id => wrapper.find(byTestId(id));
  const title = () => find('last-fold').text();
  const lines = () => wrapper.findAll('li').map(one => one.text());

  beforeEach(() => {
    setActivePinia(createPinia());
    assist = makeAssist();
    state.assist = assist;
  });
  afterEach(() => {
    wrapper.unmount();
    i18n.global.locale.value = 'en';
  });

  it('says when and how, with whom, and what happened', () => {
    show();
    expect(title()).toBe('Last time: yesterday, by\u00a0phone');
    expect(find('last-fold').attributes('title')).toContain('2027');
    expect(find('last').text()).toContain('They called us · with Bruno');
    expect(lines()).toEqual(['What they wanted', 'What we did']);
    expect(find('last').text()).toContain('AI summary');
  });

  it('says it in the language of the agent', () => {
    i18n.global.locale.value = 'es';
    assist.words = text => text.es;
    const text = { es: 'Lo que quería', en: 'What they wanted' };
    show({ lines: [text] });
    expect(title()).toBe('Última vez: ayer, por\u00a0teléfono');
    expect(find('last').text()).toContain('Nos llamó · con Bruno');
    expect(lines()).toEqual(['Lo que quería']);
    expect(find('last').text()).toContain('Resumen de IA');
    expect(find('last-open').text()).toBe('Ver la llamada');
  });

  it.each([
    [{ ...ago(25 * MINUTE) }, 'Last time: 25 min ago, by\u00a0phone'],
    [
      { ...ago(9 * DAY), kind: 'chat', direction: null },
      /^Last time: \w{3}, \w{3} \d+, by\u00a0chat$/,
    ],
  ])('says how long ago it was today, and else the day', (more, text) => {
    show(more);
    expect(title()).toMatch(text);
  });

  it('says who called, and what is not as usual', () => {
    show({ direction: 'outgoing', agent: { id: 7, name: 'Ana' } });
    expect(find('last').text()).toContain('We called them · with you');
    wrapper.unmount();

    show({
      kind: 'chat',
      direction: null,
      agent: null,
      brand: { id: 'other', name: 'Other brand' },
      open: true,
    });
    expect(find('last').text()).toContain('Other brand · still open');
    expect(find('last').text()).not.toContain('with');
    expect(find('last-open').text()).toBe('See the chat');
  });

  it('does not speak of a summary where there is none', () => {
    show({ lines: [] });
    expect(title()).toContain('yesterday');
    expect(lines()).toEqual([]);
    expect(find('last').text()).not.toContain('AI summary');
    expect(find('last-open').exists()).toBe(true);
  });

  it('leads to that conversation, unless it is the one on the screen', async () => {
    show();
    await find('last-open').trigger('click');
    expect(assist.goTo).toHaveBeenCalledExactlyOnceWith(41);
    expect(assist.uncoverReply).toHaveBeenCalledOnce();
    wrapper.unmount();

    show({ conversationId: 42 });
    expect(find('last-open').exists()).toBe(false);
    wrapper.unmount();

    show({ conversationId: null });
    expect(find('last-open').exists()).toBe(false);
  });

  it('is folded to its title, and stays so in this conversation', async () => {
    show();
    expect(find('last-fold').attributes('aria-expanded')).toBe('true');
    await find('last-fold').trigger('click');
    expect(find('last-fold').attributes('aria-expanded')).toBe('false');
    expect(find('last').text()).toBe('Last time: yesterday, by\u00a0phone');
    wrapper.unmount();

    show();
    expect(lines()).toEqual([]);
    // A newer contact in it has something new to say, and so has another one.
    await wrapper.setProps({ last: makeLast(ago(MINUTE)) });
    expect(lines()).toHaveLength(2);
    wrapper.unmount();
    show({}, { conversationId: 43 });
    expect(lines()).toHaveLength(2);
  });

  it('comes folded when the service says so, and opens', async () => {
    show({ folded: true });
    expect(lines()).toEqual([]);
    await find('last-fold').trigger('click');
    expect(lines()).toHaveLength(2);
  });
});
