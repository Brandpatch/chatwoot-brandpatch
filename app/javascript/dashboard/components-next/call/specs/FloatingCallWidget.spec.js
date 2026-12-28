import { flushPromises, mount } from '@vue/test-utils';
import { createStore } from 'vuex';
import { LocalStorage } from 'shared/helpers/localStorage';
import { LOCAL_STORAGE_KEYS } from 'dashboard/constants/localStorage';
import FloatingCallWidget from '../FloatingCallWidget.vue';

const state = vi.hoisted(() => ({}));

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { accountId: '1' } }),
  useRouter: () => ({ push: () => {} }),
}));
vi.mock('@vueuse/core', async importOriginal => {
  const { ref } = await import('vue');
  return {
    ...(await importOriginal()),
    useDraggable: (_target, { initialValue }) => ({
      position: ref(initialValue),
      isDragging: ref(false),
    }),
  };
});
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
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => ({ isOpen: state.isAssistOpen }),
}));
vi.mock('dashboard/composables/useWhatsappCallSession', () => ({}));
vi.mock('dashboard/api/channel/voice/twilioVoiceClient', () => ({
  default: new EventTarget(),
}));

describe('FloatingCallWidget beside the live assistant', () => {
  const POSITION = LOCAL_STORAGE_KEYS.VOICE_WIDGET_POSITION;
  const BESIDE = 'md:ltr:right-[336px]';
  let wrapper;
  let panel;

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
        stubs: { CallCard: true, Icon: true },
      },
    });
    await flushPromises();
  };

  const placePanel = ({ left, right }) =>
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ left, right });

  beforeEach(async () => {
    const { ref } = await import('vue');
    state.isAssistOpen = ref(false);
    vi.stubGlobal('Audio', function Audio() {
      this.pause = () => {};
    });
    vi.stubGlobal('innerWidth', 1366);
    vi.stubGlobal('innerHeight', 768);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 400,
      height: 186,
    });
    panel = document.createElement('div');
    panel.setAttribute('data-live-assist-panel', '');
    document.body.append(panel);
    placePanel({ left: 1046, right: 1366 });
  });

  afterEach(() => {
    wrapper.unmount();
    panel.remove();
    LocalStorage.remove(POSITION);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('starts in its corner, and beside the panel while that is open', async () => {
    await mountWidget();
    expect(wrapper.classes()).toContain('ltr:right-4');
    expect(wrapper.classes()).not.toContain(BESIDE);

    state.isAssistOpen.value = true;
    await flushPromises();
    expect(wrapper.classes()).toContain(BESIDE);
    expect(wrapper.attributes('style')).toBeUndefined();
  });

  it('leaves the place the agent gave it only when the panel opens there', async () => {
    LocalStorage.set(POSITION, { x: 900, y: 100 });
    await mountWidget();
    expect(wrapper.element.style.left).toBe('900px');

    state.isAssistOpen.value = true;
    await flushPromises();
    expect(wrapper.element.style.left).toBe('630px');
    expect(wrapper.element.style.top).toBe('100px');
    expect(wrapper.classes()).not.toContain(BESIDE);
  });

  it('makes room for a panel that was already open, on either side', async () => {
    state.isAssistOpen.value = true;
    placePanel({ left: 0, right: 320 });
    LocalStorage.set(POSITION, { x: 50, y: 100 });
    await mountWidget();

    expect(wrapper.element.style.left).toBe('336px');
  });
});
