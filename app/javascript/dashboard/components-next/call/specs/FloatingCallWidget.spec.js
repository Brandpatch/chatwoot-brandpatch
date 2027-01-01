import { flushPromises, mount } from '@vue/test-utils';
import { createStore } from 'vuex';
import { createPinia, setActivePinia } from 'pinia';
import { LocalStorage } from 'shared/helpers/localStorage';
import { LOCAL_STORAGE_KEYS } from 'dashboard/constants/localStorage';
import LiveAssistNow from 'dashboard/components/liveAssist/LiveAssistNow.vue';
import CallInterpreter from 'dashboard/components/callInterpreter/CallInterpreter.vue';
import { useCallInterpreterStore } from 'dashboard/stores/callInterpreter';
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
        stubs: {
          CallCard: true,
          CallInterpreter: true,
          LiveAssistNow: true,
          Icon: true,
        },
      },
    });
    await flushPromises();
  };
  const place = () =>
    wrapper.findComponent(LiveAssistNow).element.parentElement;

  beforeEach(() => {
    setActivePinia(createPinia());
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

  it('opens when the interpreter has something that cannot wait', async () => {
    await mountWidget();
    const interpreter = useCallInterpreterStore();
    const isInside = () => wrapper.findComponent(CallInterpreter).exists();
    const minimize = async () => {
      await wrapper.find('button').trigger('click');
      expect(isInside()).toBe(false);
      expect(interpreter.isWidgetMinimized).toBe(true);
    };
    await minimize();
    interpreter.status = 'open';
    await flushPromises();
    expect(isInside()).toBe(false);

    const warn = async key => {
      const warning = { key, lane: 'agent', said: ['50'], heard: ['15'] };
      interpreter.warnings = [...interpreter.warnings, warning];
      await flushPromises();
    };
    await warn('one');
    expect(isInside()).toBe(true);
    expect(interpreter.isWidgetMinimized).toBe(false);

    // Also when there was one already.
    await minimize();
    await warn('two');
    expect(isInside()).toBe(true);

    interpreter.warnings = [];
    await flushPromises();
    await minimize();
    interpreter.status = 'lost';
    await flushPromises();
    expect(isInside()).toBe(true);
  });
});
