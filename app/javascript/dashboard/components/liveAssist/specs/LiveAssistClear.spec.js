import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { createStore } from 'vuex';
import { withFullI18n } from 'test-i18n';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import ReplyBox from 'dashboard/components/widgets/conversation/ReplyBox.vue';
import LiveAssistClear from '../LiveAssistClear.vue';
import { byTestId, makeAssist, makeView } from './support';

const state = vi.hoisted(() => ({}));
vi.mock('vue-router', () => ({
  useRoute: () => ({ name: 'inbox_conversation', params: { accountId: '1' } }),
  useRouter: () => ({}),
}));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => state.assist,
}));
vi.mock('dashboard/api/liveAssist', () => ({ default: { clear: vi.fn() } }));
vi.mock('@vueuse/core', async importOriginal => {
  const { ref } = await import('vue');
  return {
    ...(await importOriginal()),
    useElementSize: element => {
      const size = { element, width: ref(state.room), height: ref(0) };
      state.sizes.push(size);
      return size;
    },
  };
});

withFullI18n();

const SIGNATURE = '\n\n--\n\nEva';
const DRAFT = 'ya le devolbimos la plata';
const ANSWER = {
  text: 'Ya le devolvimos el dinero.',
  to: 'es',
  means: 'We have refunded your money.',
};

// In the real reply box, with its real editor and its real row of buttons.
describe('LiveAssistClear', () => {
  let assist;
  let wrapper;
  let replyBox;

  const buildStore = ({ channelType, signature }) =>
    createStore({
      actions: {
        'draftMessages/set': () => {},
        'draftMessages/setReplyEditorMode': () => {},
      },
      getters: {
        getSelectedChat: () => ({
          id: 42,
          inbox_id: 7,
          can_reply: true,
          status: 'open',
          meta: { sender: { id: 2 } },
          messages: [],
        }),
        getCurrentUser: () => ({ id: 7, name: 'Agent', accounts: [] }),
        getCurrentRole: () => 'agent',
        getCurrentAccountId: () => 1,
        getMessageSignature: () => 'Eva',
        getUISettings: () => ({
          channel_whatsapp_signature_enabled: signature,
          channel_web_widget_signature_enabled: signature,
        }),
        getLastEmailInSelectedChat: () => null,
        'globalConfig/get': () => ({}),
        'globalConfig/isMetaMessageSendingDisabled': () => false,
        'inboxes/getInbox': () => id => ({ id, channel_type: channelType }),
        'inboxes/getWhatsAppTemplates': () => () => [],
        'contacts/getContact': () => () => ({}),
        'draftMessages/get': () => () => '',
        'draftMessages/getReplyEditorMode': () => 'REPLY',
        'accounts/isFeatureEnabledonAccount': () => () => false,
        'accounts/getAccount': () => () => ({}),
        'portals/allPortals': () => [],
      },
    });

  const show = async ({
    channelType = 'Channel::Whatsapp',
    signature = false,
    component = ReplyBox,
    props = {},
  } = {}) => {
    wrapper = mount(component, {
      props,
      attachTo: document.body,
      global: {
        plugins: [buildStore({ channelType, signature }), createPinia()],
        directives: {
          'on-clickaway': {},
          'dompurify-html': (element, { value }) => {
            element.innerHTML = value;
          },
        },
        stubs: {
          AudioRecorder: true,
          ContentTemplates: true,
          ConversationResolveAttributesModal: true,
          CopilotEditorSection: true,
          CopilotReplyBottomPanel: true,
          FileUpload: true,
          // The setup of the specs gives an empty one.
          NextButton: false,
          ReplyBoxBanner: true,
          ReplyTopPanel: true,
          VideoCallButton: true,
          WhatsappTemplates: true,
          'woot-confirm-modal': true,
        },
      },
    });
    replyBox = wrapper.vm;
    await flushPromises();
  };
  const find = id => wrapper.find(byTestId(id));
  const block = () => find('clear');
  const button = () => find('clear-button');
  // The time that a person takes to read what has just come.
  const read = () => vi.advanceTimersByTime(1000);
  const press = async id => {
    read();
    await find(id).trigger('click');
    await flushPromises();
  };
  const write = async text => {
    replyBox.message = text;
    await flushPromises();
  };
  const askFor = async text => {
    await write(text);
    await press('clear-button');
  };
  const isInEditor = () =>
    document.activeElement.classList.contains('ProseMirror');

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
    state.room = 0;
    state.sizes = [];
    assist = makeAssist();
    assist.me.value.language = true;
    assist.chatView.value = makeView();
    state.assist = assist;
    LiveAssistAPI.clear.mockResolvedValue(ANSWER);
  });
  afterEach(() => {
    wrapper.unmount();
    vi.useRealTimers();
  });

  it('tells the assistant whether there is something in the box', async () => {
    await show({ signature: true });
    expect(assist.setWriting).toHaveBeenLastCalledWith(false);
    await write(SIGNATURE);
    expect(assist.setWriting).toHaveBeenLastCalledWith(false);
    await write(DRAFT + SIGNATURE);
    expect(assist.setWriting).toHaveBeenLastCalledWith(true);
    await write('');
    expect(assist.setWriting).toHaveBeenLastCalledWith(false);

    await write(DRAFT);
    wrapper.unmount();
    expect(assist.setWriting).toHaveBeenLastCalledWith(false);
    await show();
  });

  it('says how the customer gets what is written, and what it means', async () => {
    await show({ signature: true });
    await askFor(DRAFT + SIGNATURE);

    expect(LiveAssistAPI.clear).toHaveBeenCalledExactlyOnceWith({
      text: DRAFT,
      to: 'es',
      from: 'en',
    });
    expect(block().text()).toContain('This is what they get, in Spanish:');
    expect(find('clear-text').text()).toBe(ANSWER.text);
    expect(find('clear-text').attributes('lang')).toBe('es');
    expect(find('clear-means').text()).toBe(ANSWER.means);
    expect(find('clear-means').attributes('lang')).toBe('en');
    // Where there is no room for both, the editor waits.
    expect(block().classes().join()).toContain('hidden');
    expect(replyBox.message).toBe(DRAFT + SIGNATURE);
  });

  it('puts it over the signature, sends nothing, and gives back what was there', async () => {
    await show({ signature: true });
    const send = vi.spyOn(replyBox.$store, 'dispatch');
    await askFor(DRAFT + SIGNATURE);
    await press('clear-put');

    expect(replyBox.message).toBe(ANSWER.text + SIGNATURE);
    expect(document.querySelector('.ProseMirror').textContent).toBe(
      `${ANSWER.text}--Eva`
    );
    expect(isInEditor()).toBe(true);
    expect(block().text()).toContain('Added');
    expect(find('clear-put').exists()).toBe(false);

    await press('clear-back');
    expect(replyBox.message).toBe(DRAFT + SIGNATURE);
    expect(isInEditor()).toBe(true);
    expect(block().exists()).toBe(false);
    expect(send).not.toHaveBeenCalledWith(
      expect.stringMatching(/send/i),
      expect.anything()
    );
  });

  it('does not take for a signature the end of a text without one', async () => {
    await show();
    await askFor('le habla Eva');
    expect(LiveAssistAPI.clear.mock.lastCall[0].text).toBe('le habla Eva');

    await press('clear-put');
    expect(replyBox.message).toBe(ANSWER.text);
  });

  it('leaves lists, bold and variables as they are', async () => {
    const text = 'Hi {{contact.name}}:\n\n- **Turn it off**\n- Wait';
    LiveAssistAPI.clear.mockResolvedValue({ ...ANSWER, text });
    await show({ channelType: 'Channel::WebWidget' });
    await askFor(DRAFT);
    expect(find('clear-text').findAll('li')).toHaveLength(2);

    await press('clear-put');
    expect(replyBox.message).toBe(text);
    const editor = document.querySelector('.ProseMirror');
    expect(editor.querySelectorAll('li')).toHaveLength(2);
    expect(editor.querySelector('strong').textContent).toBe('Turn it off');
    expect(editor.textContent).toContain('{{contact.name}}');
  });

  it('is asked in another language from the same place', async () => {
    await show();
    await askFor(DRAFT);
    const languages = () => wrapper.findAll(byTestId('clear-language'));
    expect(languages().map(one => one.text())).toEqual([
      'Spanish',
      'English',
      'Portuguese',
    ]);
    const pressed = () =>
      languages().map(one => one.attributes('aria-pressed'));
    expect(pressed()).toEqual(['true', 'false', 'false']);

    LiveAssistAPI.clear.mockResolvedValue({
      text: 'We have refunded it.',
      to: 'en',
      means: null,
    });
    read();
    await languages()[1].trigger('click');
    await flushPromises();
    expect(LiveAssistAPI.clear).toHaveBeenLastCalledWith({
      text: DRAFT,
      to: 'en',
      from: 'en',
    });
    expect(pressed()).toEqual(['false', 'true', 'false']);
    expect(block().text()).toContain('in English');
    expect(find('clear-means').exists()).toBe(false);
  });

  it('is not offered until the language of the customer is known', async () => {
    assist.chatView.value = null;
    // In another conversation it says nothing about this one.
    assist.callView.value = makeView({ kind: 'call', conversationId: 43 });
    await show();
    await write(DRAFT);
    expect(button().exists()).toBe(false);

    assist.chatView.value = makeView({ language: 'pt' });
    await flushPromises();
    await press('clear-button');
    expect(LiveAssistAPI.clear.mock.lastCall[0].to).toBe('pt');
  });

  it('goes in the language of the call while they talk', async () => {
    const call = { id: 'call:1', kind: 'call', status: 'live' };
    assist.callView.value = makeView({ ...call, language: 'pt' });
    await show();
    await askFor(DRAFT);
    expect(LiveAssistAPI.clear.mock.lastCall[0].to).toBe('pt');
  });

  it('leaves the last message in sight when the buttons take another row', async () => {
    const list = document.createElement('div');
    list.className = 'conversation-panel';
    document.body.append(list);
    Object.defineProperty(list, 'scrollHeight', { value: 1000 });
    Object.defineProperty(list, 'clientHeight', { value: 360 });
    await show();
    const row = state.sizes.find(({ element }) =>
      element.value?.querySelector('[type="submit"]')
    );
    row.height.value = 56;
    await flushPromises();

    list.scrollTop = 600;
    row.height.value = 96;
    await flushPromises();
    expect(list.scrollTop).toBe(640);
    list.remove();
  });

  it('leaves what is written when the agent prefers it', async () => {
    await show({ signature: true });
    await askFor(DRAFT + SIGNATURE);
    await press('clear-keep');

    expect(block().exists()).toBe(false);
    expect(replyBox.message).toBe(DRAFT + SIGNATURE);
    expect(isInEditor()).toBe(true);
  });

  it('goes away as soon as something else is written, also while it is asked', async () => {
    await show();
    await askFor(DRAFT);
    await write(`${DRAFT} toda`);
    expect(block().exists()).toBe(false);
    await write(DRAFT);
    expect(block().exists()).toBe(false);

    const answer = Promise.withResolvers();
    LiveAssistAPI.clear.mockReturnValue(answer.promise);
    await press('clear-button');
    expect(block().text()).toContain('One moment');
    expect(block().classes().join()).not.toContain('hidden');
    await write(`${DRAFT} toda`);
    answer.resolve(ANSWER);
    await flushPromises();
    expect(block().exists()).toBe(false);
  });

  it('gives back what was there also with more written around it', async () => {
    const text = 'It was $14.99, and $& too.';
    await show({ signature: true });
    LiveAssistAPI.clear.mockResolvedValue({ ...ANSWER, text });
    await askFor(`${DRAFT} $'${SIGNATURE}`);
    await press('clear-put');
    await write(`Hola. ${text} Gracias${SIGNATURE}`);
    expect(find('clear-back').exists()).toBe(true);

    await press('clear-back');
    expect(replyBox.message).toBe(`Hola. ${DRAFT} $' Gracias${SIGNATURE}`);
  });

  it('forgets what was there once the agent changes the answer or sends it', async () => {
    await show();
    await askFor(DRAFT);
    await press('clear-put');
    await write(ANSWER.text.replace('dinero', 'pago'));
    expect(block().exists()).toBe(false);

    await askFor(DRAFT);
    await press('clear-put');
    replyBox.clearMessage();
    await flushPromises();
    expect(block().exists()).toBe(false);
    expect(button().exists()).toBe(false);
  });

  it.each([
    ['a note', box => box.setReplyMode('NOTE')],
    ['a voice message', box => Object.assign(box, { isRecordingAudio: true })],
    [
      'the copilot',
      box => Object.assign(box.copilot.showEditor, { value: true }),
    ],
  ])('goes away with %s', async (_name, change) => {
    await show();
    await askFor(DRAFT);
    expect(block().exists()).toBe(true);
    change(replyBox);

    // The copilot comes in with an animation.
    await vi.waitFor(() => expect(block().exists()).toBe(false));
    expect(button().exists()).toBe(false);
  });

  it('goes away with the conversation', async () => {
    await show({
      component: LiveAssistClear,
      props: { conversationId: 42, message: DRAFT },
    });
    const { useLiveAssistClearStore } = await import(
      'dashboard/stores/liveAssistClear'
    );
    await useLiveAssistClearStore().ask('reply', {
      text: DRAFT,
      to: 'es',
      from: 'en',
    });
    await flushPromises();
    expect(block().exists()).toBe(true);

    // Also when the same was written in both.
    await wrapper.setProps({ conversationId: 43 });
    expect(block().exists()).toBe(false);
  });

  it.each([
    [409, 'without changing a fact'],
    [429, 'You asked many times in a row'],
    [503, 'It did not work'],
    [undefined, 'It did not work'],
  ])('says in words why it failed: %s', async (status, words) => {
    LiveAssistAPI.clear.mockRejectedValue(
      Object.assign(new Error('Live assistant'), { status })
    );
    await show();
    await askFor(DRAFT);

    expect(block().text()).toContain(words);
    expect(find('clear-put').exists()).toBe(false);
    expect(replyBox.message).toBe(DRAFT);
  });

  it('says that a text is too long without asking', async () => {
    await show();
    await askFor('a'.repeat(2001));
    expect(block().text()).toContain('2000');
    expect(LiveAssistAPI.clear).not.toHaveBeenCalled();
  });

  it('is offered only when there is something to say clearly', async () => {
    await show({ signature: true });
    expect(replyBox.message.trim()).toBe(SIGNATURE.trim());
    expect(button().exists()).toBe(false);

    await write(DRAFT + SIGNATURE);
    expect(button().exists()).toBe(true);
  });

  it.each([
    ['the service cannot do it', me => ({ ...me, language: false })],
    ['the service is of before', ({ language, ...me }) => me],
    ['the agent is off for chats', me => ({ ...me, chats: false })],
  ])('is not offered when %s', async (_name, change) => {
    assist.me.value = change(assist.me.value);
    await show();
    await write(DRAFT);
    expect(button().exists()).toBe(false);
  });

  it.each([
    [300, 'Make it clear'],
    [40, ''],
  ])('has its words where they fit: %s', async (room, words) => {
    state.room = room;
    await show();
    await write(DRAFT);

    expect(button().text()).toBe(words);
    expect(button().attributes('aria-label')).toBe('Make it clear');
  });

  it('does not undo with a double click', async () => {
    await show();
    await askFor(DRAFT);
    await press('clear-put');
    await find('clear-back').trigger('click');
    expect(replyBox.message).toBe(ANSWER.text);
  });

  it.each([['clear-put'], ['clear-keep'], ['clear-back', 'clear-put']])(
    'does not send with the Enter still down of %s',
    async (id, before) => {
      await show();
      await askFor(DRAFT);
      if (before) await press(before);

      // As the reply box hears the key that sends.
      const heard = vi.fn();
      document.addEventListener('keydown', heard);
      const enter = more =>
        document.activeElement.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...more })
        );
      find(id).element.focus();
      enter();
      await press(id);
      expect(isInEditor()).toBe(true);
      heard.mockClear();
      enter({ repeat: true });
      enter({ repeat: true });
      expect(heard).not.toHaveBeenCalled();
      enter({ key: 'a', repeat: true });
      expect(heard).toHaveBeenCalledOnce();

      // Pressed again, it is for the editor.
      enter();
      enter({ repeat: true });
      expect(heard).toHaveBeenCalledTimes(3);
      document.removeEventListener('keydown', heard);
    }
  );
});
