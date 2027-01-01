import axios from 'axios';
import { flushPromises, mount } from '@vue/test-utils';
import { createStore } from 'vuex';
import { createPinia, setActivePinia } from 'pinia';
import { useAlert } from 'dashboard/composables';
import contacts from 'dashboard/store/modules/contacts';
import { useCallsStore } from 'dashboard/stores/calls';
import VoiceCallButton from '../VoiceCallButton.vue';

vi.mock('axios');
vi.mock('dashboard/composables', () => ({ useAlert: vi.fn() }));
vi.mock('dashboard/composables/useWhatsappCallSession', () => ({
  useWhatsappCallSession: () => ({}),
}));
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { accountId: '1' } }),
  useRouter: () => ({ push: () => {} }),
}));
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: key => key }) }));

describe('VoiceCallButton', () => {
  const inbox = {
    id: 7,
    channel_type: 'Channel::TwilioSms',
    medium: 'sms',
    voice_enabled: true,
  };

  const call = async () => {
    const wrapper = mount(VoiceCallButton, {
      props: { phone: '+15550001111', contactId: 3 },
      global: {
        plugins: [
          createStore({
            modules: { contacts },
            getters: { 'inboxes/getInboxes': () => [inbox] },
          }),
        ],
        mocks: { $t: key => key },
      },
    });
    await wrapper.find('button').trigger('click');
    await flushPromises();
    wrapper.unmount();
  };

  beforeEach(() => {
    vi.stubGlobal('axios', axios);
    setActivePinia(createPinia());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('shows why the API refused the call', async () => {
    const message = 'This inbox is only for practice calls.';
    axios.post.mockRejectedValue({
      response: { status: 409, data: { message } },
    });
    await call();

    expect(useAlert).toHaveBeenCalledOnce();
    expect(useAlert).toHaveBeenCalledWith(message);
    expect(useCallsStore().calls).toEqual([]);
  });
});
