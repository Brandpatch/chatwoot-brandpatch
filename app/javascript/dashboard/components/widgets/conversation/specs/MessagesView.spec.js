import { shallowMount } from '@vue/test-utils';
import { createStore } from 'vuex';
import LiveAssistNow from 'dashboard/components/liveAssist/LiveAssistNow.vue';
import MessagesView from '../MessagesView.vue';

vi.mock('dashboard/composables/useLabelSuggestions', () => ({
  useLabelSuggestions: () => ({}),
}));

describe('MessagesView', () => {
  let wrapper;

  beforeEach(() => {
    const chat = { id: 42, inbox_id: 7, messages: [], meta: {} };
    const store = createStore({
      getters: {
        getSelectedChat: () => chat,
        getCurrentUserID: () => 7,
        getAllMessagesLoaded: () => true,
        getCurrentAccountId: () => 1,
        'globalConfig/isMetaMessageSendingDisabled': () => false,
        'inboxes/getInbox': () => () => ({}),
        'inboxes/getInstagramInboxByInstagramId': () => () => null,
        'conversationTypingStatus/getUserList': () => () => [],
      },
    });
    wrapper = shallowMount(MessagesView, {
      global: { plugins: [store], mocks: { $t: key => key } },
    });
  });
  afterEach(() => wrapper.unmount());

  it('has the live assistant over the reply box', () => {
    expect(wrapper.findComponent(LiveAssistNow).exists()).toBe(true);
  });

  it('goes down to the last message in spite of the row of the live assistant', () => {
    const measure = (element, name, value) =>
      Object.defineProperty(element, name, { value, configurable: true });
    const panel = document.createElement('div');
    measure(panel, 'scrollHeight', 1000);
    measure(wrapper.element, 'scrollHeight', 600);
    wrapper.vm.conversationPanel = panel;

    wrapper.vm.scrollToBottom();
    const without = panel.scrollTop;
    measure(wrapper.findComponent(LiveAssistNow).element, 'offsetHeight', 80);
    wrapper.vm.scrollToBottom();
    expect(panel.scrollTop - without).toBe(80);
  });
});
