import { defineComponent, h, nextTick, ref } from 'vue';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { withFullI18n } from 'test-i18n';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import TextBubble from 'dashboard/components-next/message/bubbles/Text/Index.vue';
import {
  MESSAGE_TYPES,
  MESSAGE_VARIANTS,
} from 'dashboard/components-next/message/constants';
import { provideMessageContext } from 'dashboard/components-next/message/provider';
import { useLiveAssistTranslationStore } from 'dashboard/stores/liveAssistTranslation';
import { byTestId, makeAssist, makeView } from './support';

const state = vi.hoisted(() => ({}));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => state.assist,
}));
vi.mock('dashboard/api/liveAssist', () => ({
  default: { translate: vi.fn() },
}));
// Its refs are of another copy of Vue here, and nothing would follow them.
vi.mock('@vueuse/core', async importOriginal => {
  const { ref: refOf } = await import('vue');
  return {
    ...(await importOriginal()),
    useLocalStorage: (_key, value) => refOf(value),
  };
});
vi.mock('dashboard/composables/useUISettings', () => ({
  useUISettings: () => ({ uiSettings: { value: {} } }),
}));
vi.mock('dashboard/composables/useAccount', () => ({
  useAccount: () => ({ currentAccount: { value: { locale: 'en' } } }),
}));

withFullI18n();

// Inside the real bubble of a message.
describe('LiveAssistTranslation', () => {
  let assist;
  let wrapper;

  const show = (...messages) => {
    const bubbles = messages.map(message =>
      defineComponent({
        setup() {
          const context = {
            id: 9,
            conversationId: 42,
            content: 'Hola',
            messageType: MESSAGE_TYPES.INCOMING,
            variant: MESSAGE_VARIANTS.USER,
            attachments: [],
            contentAttributes: {},
            ...message,
          };
          provideMessageContext(
            Object.fromEntries(
              Object.entries(context).map(([key, value]) => [key, ref(value)])
            )
          );
          return () => h(TextBubble);
        },
      })
    );
    wrapper = mount(
      () =>
        h(
          'div',
          { class: 'conversation-panel' },
          bubbles.map(bubble => h(bubble))
        ),
      {
        attachTo: document.body,
        global: {
          stubs: { BaseBubble: { template: '<div><slot /></div>' } },
          directives: {
            'dompurify-html': (element, { value }) => {
              element.innerHTML = value;
            },
          },
        },
      }
    );
    return vi.advanceTimersByTimeAsync(1000);
  };
  const translation = () => wrapper.find(byTestId('translation'));

  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    assist = makeAssist();
    assist.me.value.language = true;
    assist.chatView.value = makeView();
    state.assist = assist;
    LiveAssistAPI.translate.mockImplementation(async ({ messages }) => ({
      items: messages.map(id => ({ id, text: `**Hello** ${id}` })),
    }));
  });
  afterEach(() => {
    wrapper.unmount();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('is under what the customer wrote, and says in which language it is', async () => {
    await show({});

    expect(wrapper.text()).toMatch(/^Hola\s*In English\s*Hello 9$/);
    expect(translation().find('strong').text()).toBe('Hello');
    expect(translation().find('[lang]').attributes('lang')).toBe('en');
    expect(LiveAssistAPI.translate).toHaveBeenCalledExactlyOnceWith({
      id: 'chat:42',
      messages: [9],
      to: 'en',
    });
  });

  it.each([
    ['the customer writes in the language of the agent', { language: 'en' }],
    ['the chat on the screen is another one', { conversationId: 43 }],
  ])('is not there when %s', async (_name, view) => {
    assist.chatView.value = makeView(view);
    await show({});

    expect(wrapper.text()).toBe('Hola');
    expect(LiveAssistAPI.translate).not.toHaveBeenCalled();
  });

  it('is not there without a view, nor with a service of before', async () => {
    assist.chatView.value = null;
    await show({});
    assist.chatView.value = makeView();
    delete assist.me.value.language;
    await vi.advanceTimersByTimeAsync(1000);

    expect(wrapper.text()).toBe('Hola');
    expect(LiveAssistAPI.translate).not.toHaveBeenCalled();
  });

  it.each([
    ['an agent wrote', { messageType: MESSAGE_TYPES.OUTGOING }],
    ['a template says', { messageType: MESSAGE_TYPES.TEMPLATE }],
    ['was deleted', { contentAttributes: { deleted: true } }],
    [
      'Chatwoot translated',
      { contentAttributes: { translations: { en: 'Hi' } } },
    ],
    ['is only a file', { content: null }],
  ])('leaves alone what %s', async (_name, message) => {
    await show(message);

    expect(translation().exists()).toBe(false);
    expect(LiveAssistAPI.translate).not.toHaveBeenCalled();
  });

  it('shows nothing while there is none, or when there is nothing to translate', async () => {
    LiveAssistAPI.translate.mockResolvedValue({
      items: [{ id: 9, text: null }],
    });
    await show({});
    expect(wrapper.text()).toBe('Hola');
  });

  it('goes and comes back when the agent turns it off and on', async () => {
    await show({});
    const store = useLiveAssistTranslationStore();
    store.isOff = true;
    await nextTick();
    expect(translation().exists()).toBe(false);

    store.isOff = false;
    await nextTick();
    expect(translation().exists()).toBe(true);
    expect(LiveAssistAPI.translate).toHaveBeenCalledOnce();
  });

  describe('for whoever is reading the last message', () => {
    let list;

    const measure = (name, value) =>
      Object.defineProperty(list, name, { get: value, configurable: true });
    // Each translation makes the list 40 taller.
    const showList = async (scrollTop, ids = [1, 2]) => {
      const translate = Promise.withResolvers();
      LiveAssistAPI.translate.mockReturnValue(translate.promise);
      await show(...ids.map(id => ({ id })));
      list = document.querySelector('.conversation-panel');
      measure('clientHeight', () => 200);
      measure(
        'scrollHeight',
        () => 300 + 40 * wrapper.findAll(byTestId('translation')).length
      );
      list.scrollTop = scrollTop;
      translate.resolve({
        items: ids.map(id => ({ id, text: `Hello ${id}` })),
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(wrapper.findAll(byTestId('translation'))).toHaveLength(ids.length);
    };

    it('stays at the last one, also when several grow at once', async () => {
      await showList(100);
      expect(list.scrollTop).toBe(380);
    });

    it('stays at the last one when only that one comes', async () => {
      await showList(100, [1]);
      expect(list.scrollTop).toBe(340);
    });

    it('does not move whoever is reading further up', async () => {
      await showList(60);
      expect(list.scrollTop).toBe(60);
    });
  });
});
