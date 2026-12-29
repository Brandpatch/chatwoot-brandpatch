import { shallowMount } from '@vue/test-utils';
import { createStore } from 'vuex';
import LiveAssistNow from 'dashboard/components/liveAssist/LiveAssistNow.vue';
import MessagesView from '../MessagesView.vue';

vi.mock('dashboard/composables/useLabelSuggestions', () => ({
  useLabelSuggestions: () => ({}),
}));

describe('MessagesView', () => {
  it('has the live assistant over the reply box', () => {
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
    const wrapper = shallowMount(MessagesView, {
      global: { plugins: [store], mocks: { $t: key => key } },
    });

    expect(wrapper.findComponent(LiveAssistNow).exists()).toBe(true);
    wrapper.unmount();
  });
});
