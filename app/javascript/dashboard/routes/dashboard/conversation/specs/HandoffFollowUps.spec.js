import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { reactive } from 'vue';
import { withFullI18n } from 'test-i18n';
import HandoffFollowUps from '../HandoffFollowUps.vue';

withFullI18n();

const route = reactive({ params: { accountId: 7 } });
vi.mock('vue-router', () => ({ useRoute: () => route }));

const get = vi.fn();
const empty = {
  data: { total: 0, unassigned: 0, items: [], assignment_retries: false },
};
const openPage = () =>
  mount(HandoffFollowUps, {
    global: {
      config: {
        globalProperties: {
          $store: {
            getters: {
              'inboxes/getInbox': id => (id === 25 ? { name: 'Support' } : {}),
              'agents/getAgentById': id => (id === 4 ? { name: 'Taylor' } : {}),
            },
          },
        },
      },
      stubs: { RouterLink: RouterLinkStub },
    },
  });

describe('Handoff follow-up', () => {
  let wrapper;
  const changeVisibility = async value => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value,
    });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    await flushPromises();
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    vi.stubGlobal('axios', { get });
    route.params.accountId = 7;
  });

  afterEach(() => {
    wrapper?.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete document.visibilityState;
    vi.restoreAllMocks();
  });

  it('shows full counts, both channels, waits and the normal conversation link', async () => {
    const first = {
      display_id: 42,
      inbox_id: 25,
      assignee_id: null,
      waiting_since: Math.floor(Date.now() / 1000) - 3900,
      chat: true,
      missed_calls: 2,
    };
    get.mockResolvedValue({
      data: {
        total: 105,
        unassigned: 11,
        assignment_retries: true,
        items: [
          first,
          {
            ...first,
            display_id: 43,
            assignee_id: 4,
            chat: false,
            missed_calls: 1,
          },
          {
            ...first,
            display_id: 44,
            assignee_id: 5,
            inbox_id: 26,
            missed_calls: 0,
          },
          { ...first, display_id: 45, team_id: 1 },
        ],
      },
    });

    wrapper = openPage();
    expect(wrapper.text()).toContain('Checking for handoffs');
    await flushPromises();

    expect(get).toHaveBeenCalledWith(
      '/custom/api/v1/accounts/7/handoff_follow_ups',
      expect.any(Object)
    );
    expect(wrapper.text()).toContain('4 of 105');
    expect(wrapper.text()).toContain('11 unassigned');
    expect(wrapper.text()).toContain('up to 48 hours');
    const rows = wrapper.findAll('tbody tr');
    expect(rows[0].text()).toContain('1h 5m');
    expect(rows[0].text()).toContain('Chat');
    expect(rows[0].text()).toContain('2 missed calls');
    expect(rows[0].text()).toContain('Support');
    expect(rows[0].text()).toContain('Unassigned');
    expect(rows[0].getComponent(RouterLinkStub).props('to')).toMatchObject({
      name: 'inbox_conversation',
      params: { accountId: 7, conversation_id: 42 },
    });
    expect(rows[1].text()).toContain('Taylor');
    expect(rows[1].text()).toContain('1 missed call');
    expect(rows[1].text()).not.toContain('Chat');
    expect(rows[2].text()).toContain('Assigned');
    expect(rows[2].text()).toContain('Inbox #26');
    expect(rows[2].text()).not.toContain('missed call');
    expect(rows[3].text()).toContain('Team only');
  });

  it('retries errors manually and pauses polling outside the visible page', async () => {
    get.mockRejectedValueOnce(new Error()).mockResolvedValue(empty);
    wrapper = openPage();
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('Couldn’t load');
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('No handoffs');
    expect(wrapper.text()).toContain('Extra assignment retries are off');
    await vi.advanceTimersByTimeAsync(60000);
    expect(get).toHaveBeenCalledTimes(3);
    await changeVisibility('hidden');
    await vi.advanceTimersByTimeAsync(120000);
    expect(get).toHaveBeenCalledTimes(3);
    await changeVisibility('visible');
    expect(get).toHaveBeenCalledTimes(4);
    wrapper.unmount();
    wrapper = null;
    await vi.advanceTimersByTimeAsync(60000);
    expect(get).toHaveBeenCalledTimes(4);
  });

  it('clears old account data immediately and ignores late responses', async () => {
    let finish;
    get
      .mockResolvedValueOnce(empty)
      .mockReturnValueOnce(
        new Promise(resolve => {
          finish = resolve;
        })
      )
      .mockRejectedValueOnce(new Error());

    wrapper = openPage();
    await flushPromises();
    await wrapper.get('button').trigger('click');
    const { signal } = get.mock.calls[1][1];
    await vi.advanceTimersByTimeAsync(60000);
    expect(get).toHaveBeenCalledTimes(2);

    route.params.accountId = 8;
    await flushPromises();
    expect(signal.aborted).toBe(true);
    expect(get.mock.calls[2][0]).toBe(
      '/custom/api/v1/accounts/8/handoff_follow_ups'
    );
    expect(wrapper.text()).not.toContain('No handoffs');
    expect(wrapper.text()).not.toContain('Extra assignment retries are off');
    finish(empty);
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('Couldn’t load');
  });
});
