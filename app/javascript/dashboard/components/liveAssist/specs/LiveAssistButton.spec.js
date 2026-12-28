import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useLiveAssistStore } from 'dashboard/stores/liveAssist';
import LiveAssistButton from '../LiveAssistButton.vue';

const state = vi.hoisted(() => ({}));

vi.mock('vue-router', () => ({
  useRoute: () => state.route,
  useRouter: () => ({ push: state.push }),
}));
vi.mock('dashboard/stores/calls', () => ({ useCallsStore: () => state.calls }));
vi.mock('dashboard/composables/useAdmin', () => ({
  useAdmin: () => ({ isAdmin: state.isAdmin }),
}));
vi.mock('dashboard/composables/useUISettings', () => ({
  useUISettings: () => ({
    uiSettings: state.uiSettings,
    updateUISettings: settings => {
      state.uiSettings.value = { ...state.uiSettings.value, ...settings };
    },
  }),
}));
vi.mock('dashboard/composables/store', () => ({
  useMapGetter: key => state.getters[key],
}));

describe('LiveAssistButton', () => {
  const mountButton = props =>
    mount(LiveAssistButton, { props, global: { stubs: { Icon: true } } });
  const button = wrapper => wrapper.find('[data-test-id="live-assist-toggle"]');
  const badge = wrapper => wrapper.find('[data-test-id="live-assist-badge"]');

  const setStatus = status =>
    useLiveAssistStore().setStatus({
      on: true,
      level: 'none',
      count: 0,
      ...status,
    });

  beforeEach(async () => {
    const { reactive, ref } = await import('vue');
    setActivePinia(createPinia());
    state.route = reactive({ name: 'home', params: { accountId: '1' } });
    state.push = vi.fn();
    state.calls = reactive({ activeCall: null });
    state.isAdmin = ref(false);
    state.uiSettings = ref({ is_contact_sidebar_open: true });
    state.getters = {
      getCurrentAccountId: ref(1),
      'accounts/isFeatureEnabledonAccount': ref(
        (_id, flag) => flag === 'live_assist_brandpatch'
      ),
    };
  });

  it('is not there while the flag is off', () => {
    state.getters['accounts/isFeatureEnabledonAccount'].value = () => false;
    setStatus();

    expect(button(mountButton()).exists()).toBe(false);
  });

  it('is not there until the assistant answers', async () => {
    const wrapper = mountButton();
    expect(button(wrapper).exists()).toBe(false);

    setStatus();
    await wrapper.vm.$nextTick();
    expect(button(wrapper).exists()).toBe(true);
  });

  it('is there for an administrator who is off, not for an agent who is off', async () => {
    setStatus({ on: false });
    const wrapper = mountButton();
    expect(button(wrapper).exists()).toBe(false);

    state.isAdmin.value = true;
    await wrapper.vm.$nextTick();
    expect(button(wrapper).exists()).toBe(true);
  });

  it('closes the contact and copilot panels when it opens its own, and closes it again', async () => {
    setStatus();
    const wrapper = mountButton();

    await button(wrapper).trigger('click');
    expect(state.uiSettings.value).toEqual({
      is_live_assist_panel_open: true,
      is_contact_sidebar_open: false,
      is_copilot_panel_open: false,
    });
    expect(button(wrapper).attributes('aria-expanded')).toBe('true');

    await button(wrapper).trigger('click');
    expect(state.uiSettings.value.is_live_assist_panel_open).toBe(false);
    expect(state.push).not.toHaveBeenCalled();
  });

  it('takes the agent to the conversations from a screen without the panel', async () => {
    state.route.name = 'account_overview_reports';
    state.uiSettings.value = { is_live_assist_panel_open: true };
    setStatus({ level: 'late', count: 1 });
    const wrapper = mountButton();
    expect(button(wrapper).attributes('aria-expanded')).toBe('false');
    expect(badge(wrapper).text()).toBe('1');

    await button(wrapper).trigger('click');
    expect(state.uiSettings.value.is_live_assist_panel_open).toBe(true);
    expect(state.push).toHaveBeenCalledWith({
      name: 'home',
      params: { accountId: '1' },
    });
  });

  it('opens where the agent is during a call', async () => {
    state.route.name = 'account_overview_reports';
    state.calls.activeCall = { callSid: 'CA1' };
    setStatus();
    const wrapper = mountButton();

    await button(wrapper).trigger('click');
    expect(button(wrapper).attributes('aria-expanded')).toBe('true');
    expect(state.push).not.toHaveBeenCalled();
  });

  it.each(['is_contact_sidebar_open', 'is_copilot_panel_open'])(
    'gives its room away when %s turns on',
    async setting => {
      state.uiSettings.value = { is_live_assist_panel_open: true };
      setStatus();
      const wrapper = mountButton();
      expect(button(wrapper).attributes('aria-expanded')).toBe('true');

      state.uiSettings.value = { ...state.uiSettings.value, [setting]: true };
      await wrapper.vm.$nextTick();
      expect(button(wrapper).attributes('aria-expanded')).toBe('false');
    }
  );

  it('shows what is waiting, and nothing when nothing is', async () => {
    setStatus();
    const wrapper = mountButton();
    expect(badge(wrapper).exists()).toBe(false);

    setStatus({ level: 'late', count: 2 });
    await wrapper.vm.$nextTick();
    expect(badge(wrapper).text()).toBe('2');
    expect(button(wrapper).attributes('title')).toBe(
      'LIVE_ASSIST.TITLE · LIVE_ASSIST.LATE'
    );
  });

  it('keeps the warning when the sidebar is collapsed', () => {
    setStatus({ level: 'soon', count: 1 });
    const wrapper = mountButton({ isCollapsed: true });

    expect(badge(wrapper).text()).toBe('1');
    expect(button(wrapper).text()).toBe('1');
  });
});
