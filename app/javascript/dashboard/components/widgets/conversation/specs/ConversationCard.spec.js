import { shallowMount } from '@vue/test-utils';
import LiveAssistListClock from 'dashboard/components/liveAssist/LiveAssistListClock.vue';
import ConversationCard from '../ConversationCard.vue';

const state = vi.hoisted(() => ({ clock: null }));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => ({ clockOf: () => state.clock }),
}));

const defaultChat = {
  id: 1,
  labels: [],
  messages: [],
  priority: null,
  unread_count: 0,
  timestamp: 1700000000,
  created_at: 1700000000,
};

const mountComponent = (chat, currentContact = {}) =>
  shallowMount(ConversationCard, {
    props: {
      chat: { ...defaultChat, ...chat },
      currentContact: {
        name: 'Jane Doe',
        thumbnail: '',
        availability_status: 'offline',
        ...currentContact,
      },
      inbox: { id: 1 },
    },
    global: {
      stubs: {
        'fluent-icon': true,
      },
    },
  });

describe('ConversationCard', () => {
  it('does not reserve the labels row when only a persisted SLA policy id is present', () => {
    const wrapper = mountComponent({ sla_policy_id: 1, applied_sla: null });

    expect(wrapper.findComponent({ name: 'CardLabels' }).exists()).toBe(false);
  });

  it('shows the labels row when an active applied SLA is present', () => {
    const wrapper = mountComponent({
      sla_policy_id: 1,
      applied_sla: { id: 1 },
    });

    expect(wrapper.findComponent({ name: 'CardLabels' }).exists()).toBe(true);
  });

  it('is as high while the customer waits', () => {
    state.clock = { conversationId: 1 };
    const wrapper = mountComponent();
    state.clock = null;

    expect(wrapper.findComponent({ name: 'CardLabels' }).exists()).toBe(false);
    expect(wrapper.findComponent(LiveAssistListClock).exists()).toBe(true);
  });

  it('does not reserve the labels row when the contact is blocked', () => {
    const wrapper = mountComponent(
      {
        sla_policy_id: 1,
        applied_sla: { id: 1 },
      },
      { blocked: true }
    );

    expect(wrapper.findComponent({ name: 'CardLabels' }).exists()).toBe(false);
  });
});
