import { flushPromises, shallowMount } from '@vue/test-utils';
import { ref } from 'vue';
import LiveAssistSection from 'dashboard/components/liveAssist/LiveAssistSection.vue';
import ContactPanel from '../ContactPanel.vue';

vi.mock('dashboard/composables/store', () => ({
  useStore: () => ({ dispatch: () => {} }),
  useMapGetter: name =>
    ref(name === 'getSelectedChat' ? { id: 42 } : () => ({})),
  useFunctionGetter: () => ref({}),
}));
vi.mock('dashboard/composables/useAccount', () => ({
  useAccount: () => ({ isCloudFeatureEnabled: () => false }),
}));
vi.mock('dashboard/composables/useUISettings', () => ({
  useUISettings: () => ({
    updateUISettings: () => {},
    isContactSidebarItemOpen: () => true,
    conversationSidebarItemsOrder: ref([{ name: 'live_assist' }]),
    toggleSidebarUIState: () => {},
  }),
}));

const Draggable = {
  props: ['list'],
  template:
    '<div><slot v-for="element in list" name="item" :element="element" /></div>',
};

describe('ContactPanel', () => {
  it('has the live assistant among its sections', async () => {
    const wrapper = shallowMount(ContactPanel, {
      props: { conversationId: 42 },
      global: {
        mocks: { $t: key => key },
        stubs: { Draggable, 'woot-feature-toggle': true },
      },
    });
    await flushPromises();

    expect(wrapper.findComponent(LiveAssistSection).exists()).toBe(true);
  });
});
