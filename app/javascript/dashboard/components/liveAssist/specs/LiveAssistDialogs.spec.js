import { flushPromises, mount } from '@vue/test-utils';
import { withFullI18n } from 'test-i18n';
import LiveAssistRulesDialog from '../LiveAssistRulesDialog.vue';
import LiveAssistTeamDialog from '../LiveAssistTeamDialog.vue';
import { byTestId, makeAssist, makeCard, NOW, stubs } from './support';

const state = vi.hoisted(() => ({}));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => state.assist,
}));

withFullI18n();

describe('dialogs of the live assistant', () => {
  let assist;
  let wrapper;

  const open = async dialog => {
    wrapper = mount(dialog, { global: { stubs } });
    wrapper.vm.open();
    await flushPromises();
  };

  beforeEach(() => {
    HTMLDialogElement.prototype.showModal ??= () => {};
    assist = makeAssist();
    state.assist = assist;
  });
  afterEach(() => wrapper.unmount());

  it('shows the rules, with a word for what changes with each customer', async () => {
    const { say, ...card } = makeCard();
    assist.loadRules.mockResolvedValue({
      version: '7',
      approved: false,
      timers: { vagueMinutes: 3, firstReplySeconds: 90, replySeconds: 180 },
      musts: [
        {
          id: 'hello',
          title: { en: 'Say hello' },
          help: { en: 'Always' },
          in: ['chat', 'incoming'],
          say: [{ en: 'Hello {cliente}, I am {agente}' }],
        },
      ],
      cards: [{ ...card, in: ['chat'], say: [{ step: 'one', en: 'Why?' }] }],
    });
    await open(LiveAssistRulesDialog);
    expect(wrapper.text()).toContain('not approved yet');
    expect(wrapper.text()).toContain('less than 90 s');
    expect(wrapper.text()).toContain('no more than 3 min');

    await wrapper.find(`${byTestId('must')} button`).trigger('click');
    expect(wrapper.text()).toContain('Hello [the customer], I am [your name]');
    expect(wrapper.text()).toContain('Chat · Incoming call');

    await wrapper.find(`${byTestId('rule-card')} button`).trigger('click');
    expect(wrapper.text()).toContain('Why?');
    expect(say).toHaveLength(1);
  });

  it('says that it was not loaded and asks again', async () => {
    assist.loadRules.mockResolvedValue(null);
    await open(LiveAssistRulesDialog);

    await wrapper.find(`${byTestId('not-loaded')} button`).trigger('click');
    expect(assist.loadRules).toHaveBeenCalledTimes(2);
  });

  it('turns a person on, and back when it was not saved', async () => {
    const person = {
      id: 8,
      name: 'Leo',
      chats: true,
      calls: false,
      seenAt: NOW - 5 * 60 * 1000,
    };
    assist.loadTeam.mockResolvedValue({ people: [person] });
    await open(LiveAssistTeamDialog);
    const calls = () => wrapper.findAll('[role="switch"]')[1];
    expect(wrapper.text()).toContain('Online 5 min ago');

    let answer;
    assist.setTeam.mockReturnValue(
      new Promise(resolve => {
        answer = resolve;
      })
    );
    await calls().trigger('click');
    expect(assist.setTeam.mock.calls[0][1]).toEqual({ calls: true });
    expect(calls().attributes('aria-checked')).toBe('true');

    answer(null);
    await flushPromises();
    expect(calls().attributes('aria-checked')).toBe('false');
  });
});
