import { flushPromises, mount } from '@vue/test-utils';
import { createStore } from 'vuex';
import { LocalStorage } from 'shared/helpers/localStorage';
import { LOCAL_STORAGE_KEYS } from 'dashboard/constants/localStorage';
import LiveAssistNow from 'dashboard/components/liveAssist/LiveAssistNow.vue';
import FloatingCallWidget from '../FloatingCallWidget.vue';

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { accountId: '1' } }),
  useRouter: () => ({ push: () => {} }),
}));
vi.mock('dashboard/composables/useCallSession', async () => {
  const { ref } = await import('vue');
  return {
    useCallSession: () => ({
      activeCall: ref({ callSid: 'CA1', conversationId: 42, inboxId: 7 }),
      incomingCalls: ref([]),
      hasActiveCall: ref(true),
      isJoining: ref(false),
      formattedCallDuration: ref('00:10'),
    }),
  };
});
vi.mock('dashboard/composables/useWhatsappCallSession', () => ({}));
vi.mock('dashboard/api/channel/voice/twilioVoiceClient', () => ({
  default: new EventTarget(),
}));

describe('the live assistant in the FloatingCallWidget', () => {
  const POSITION = LOCAL_STORAGE_KEYS.VOICE_WIDGET_POSITION;
  let wrapper;
  let resize;

  const mountWidget = async () => {
    wrapper = mount(FloatingCallWidget, {
      global: {
        plugins: [
          createStore({
            getters: {
              getConversationById: () => () => null,
              'inboxes/getInbox': () => () => ({ name: 'Phone' }),
            },
          }),
        ],
        mocks: { $t: key => key },
        stubs: { CallCard: true, LiveAssistNow: true, Icon: true },
      },
    });
    await flushPromises();
  };
  const place = () =>
    wrapper.findComponent(LiveAssistNow).element.parentElement;

  beforeEach(() => {
    vi.stubGlobal('Audio', function Audio() {
      this.pause = () => {};
    });
    vi.stubGlobal('ResizeObserver', function ResizeObserver(callback) {
      resize = callback;
      this.observe = () => {};
      this.disconnect = () => {};
    });
    vi.stubGlobal('innerHeight', 768);
  });
  afterEach(() => {
    wrapper.unmount();
    LocalStorage.remove(POSITION);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('grows away from the button to hang up', async () => {
    await mountWidget();
    expect([...place().classList]).not.toContain('order-last');
    wrapper.unmount();

    LocalStorage.set(POSITION, { x: 100, y: 100 });
    await mountWidget();
    expect([...place().classList]).toContain('order-last');
  });

  it('stays whole on the screen when it grows', async () => {
    LocalStorage.set(POSITION, { x: 100, y: 500 });
    await mountWidget();

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 400,
      height: 400,
    });
    resize([]);
    await flushPromises();
    expect(wrapper.vm.position).toEqual({ x: 100, y: 352 });

    // It goes back to where the agent put it.
    HTMLElement.prototype.getBoundingClientRect.mockReturnValue({
      width: 400,
      height: 200,
    });
    resize([]);
    await flushPromises();
    expect(wrapper.vm.position).toEqual({ x: 100, y: 500 });
    expect(LocalStorage.get(POSITION)).toEqual({ x: 100, y: 500 });
  });
});
