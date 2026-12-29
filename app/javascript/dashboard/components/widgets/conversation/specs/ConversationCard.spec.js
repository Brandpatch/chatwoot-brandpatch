import { shallowMount } from '@vue/test-utils';
import LiveAssistListClock from 'dashboard/components/liveAssist/LiveAssistListClock.vue';
import ConversationCard from '../ConversationCard.vue';

// The list of conversations goes on without the live assistant.
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => {
    throw new Error('Live assistant');
  },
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

  it('leaves the clock of the live assistant to its own component', () => {
    const wrapper = mountComponent();

    expect(wrapper.text()).toContain('Jane Doe');
    expect(wrapper.findComponent(LiveAssistListClock).exists()).toBe(true);
    expect(wrapper.findComponent({ name: 'CardLabels' }).exists()).toBe(false);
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
