import { h } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { createStore } from 'vuex';
import { useAlert } from 'dashboard/composables';
import { useLiveAssist } from 'dashboard/composables/useLiveAssist';
import ReplyBox from 'dashboard/components/widgets/conversation/ReplyBox.vue';

vi.mock('vue-router', () => ({
  useRoute: () => ({ name: 'inbox_conversation', params: { accountId: '1' } }),
  useRouter: () => ({ push: () => {} }),
}));
vi.mock('dashboard/composables', async importOriginal => ({
  ...(await importOriginal()),
  useAlert: vi.fn(),
}));
vi.mock('dashboard/api/channel/voice/twilioVoiceClient', () => ({
  default: {},
}));

// The assistant knows the reply box only by two events and a saved draft, so
// this checks them against the real box and its real editor.
describe('inserting a text in the real reply box', () => {
  let screen;
  let replyBox;
  let assist;

  const chat = {
    id: 42,
    inbox_id: 7,
    can_reply: true,
    status: 'open',
    meta: { sender: { id: 2 } },
    messages: [],
  };

  const buildStore = ({ channelType, signature }) =>
    createStore({
      state: { drafts: {}, mode: 'REPLY' },
      mutations: {
        setDraft: (s, { key, message }) => {
          s.drafts = { ...s.drafts, [key]: message };
        },
        setMode: (s, mode) => {
          s.mode = mode;
        },
      },
      actions: {
        'draftMessages/set': ({ commit }, draft) => commit('setDraft', draft),
        'draftMessages/setReplyEditorMode': ({ commit }, { mode }) =>
          commit('setMode', mode),
      },
      getters: {
        getSelectedChat: () => chat,
        getCurrentUser: () => ({ id: 7, name: 'Agent', accounts: [] }),
        getCurrentRole: () => 'agent',
        getCurrentAccountId: () => 1,
        getMessageSignature: () => signature,
        getUISettings: () => ({
          channel_whatsapp_signature_enabled: !!signature,
        }),
        getLastEmailInSelectedChat: () => null,
        'globalConfig/get': () => ({}),
        'globalConfig/isMetaMessageSendingDisabled': () => false,
        'inboxes/getInbox': () => id => ({ id, channel_type: channelType }),
        'inboxes/getWhatsAppTemplates': () => () => [],
        'contacts/getContact': () => () => ({}),
        'draftMessages/get': s => key => s.drafts[key] || '',
        'draftMessages/getReplyEditorMode': s => s.mode,
        'accounts/isFeatureEnabledonAccount': () => (_id, flag) =>
          flag === 'live_assist_brandpatch',
        'accounts/getAccount': () => () => ({}),
        'portals/allPortals': () => [],
      },
    });

  const mountBoth = async ({
    channelType = 'Channel::WebWidget',
    signature = '',
  } = {}) => {
    const store = buildStore({ channelType, signature });
    screen = mount(
      {
        setup: () => {
          assist = useLiveAssist();
          return () => h(ReplyBox);
        },
      },
      {
        attachTo: document.body,
        global: {
          plugins: [store, createPinia()],
          mocks: { $t: key => key },
          directives: { 'on-clickaway': {} },
          stubs: {
            transition: false,
            AudioRecorder: true,
            ContentTemplates: true,
            ConversationResolveAttributesModal: true,
            ReplyBottomPanel: true,
            ReplyBoxBanner: true,
            ReplyTopPanel: true,
            WhatsappTemplates: true,
            'woot-confirm-modal': true,
          },
        },
      }
    );
    replyBox = screen.findComponent(ReplyBox);
    await flushPromises();
  };

  // The button that is pressed takes the focus away from the editor first.
  const insert = async text => {
    vi.advanceTimersByTime(2000);
    const editor = document.querySelector('.ProseMirror');
    editor?.dispatchEvent(new FocusEvent('blur'));
    const isInserted = assist.insert({ conversationId: 42 }, text);
    await flushPromises();
    return isInserted;
  };

  beforeEach(() => vi.useFakeTimers({ toFake: ['performance'] }));
  afterEach(() => {
    screen.unmount();
    vi.useRealTimers();
  });

  it.each(['Channel::WebWidget', 'Channel::Whatsapp', 'Channel::Api'])(
    'writes one sentence after the other on a %s',
    async channelType => {
      await mountBoth({ channelType });

      expect(await insert('Necesito 3 minutos.')).toBe(true);
      expect(replyBox.vm.message).toBe('Necesito 3 minutos.');

      expect(await insert('Necesito 5 minutos.')).toBe(true);
      expect(replyBox.vm.message).toBe(
        'Necesito 3 minutos. Necesito 5 minutos.'
      );
    }
  );

  it('writes above the signature', async () => {
    await mountBoth({ channelType: 'Channel::Whatsapp', signature: 'Eva' });
    await insert('Necesito 3 minutos.');
    await insert('Necesito 5 minutos.');

    expect(replyBox.vm.message).toBe(
      'Necesito 3 minutos. Necesito 5 minutos.\n\n--\n\nEva'
    );
  });

  it('says that it did not write while a voice message is being recorded', async () => {
    await mountBoth({ channelType: 'Channel::Whatsapp' });
    replyBox.vm.isRecordingAudio = true;
    await flushPromises();

    expect(await insert('Necesito 3 minutos.')).toBe(false);
    expect(useAlert).toHaveBeenCalledWith('LIVE_ASSIST.INSERT_CLOSED');
    expect(replyBox.vm.message).toBe('');
  });
});
