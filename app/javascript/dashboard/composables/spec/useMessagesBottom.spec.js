import { mount } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { useUnderMessages } from '../useMessagesBottom';

const state = vi.hoisted(() => ({}));
vi.mock('@vueuse/core', () => ({
  useElementSize: () => ({ height: state.height }),
}));

// `useInsideMessages` is in the spec of LiveAssistTranslation, with real bubbles.
describe('useUnderMessages', () => {
  let wrapper;
  let list;

  // The list has 1000 of messages, and room for 400 until something comes.
  const show = scrollTop => {
    state.height = ref(0);
    wrapper = mount(
      {
        setup: () => useUnderMessages(ref(null)),
        template: '<div class="conversation-panel" />',
      },
      { attachTo: document.body }
    );
    list = document.querySelector('.conversation-panel');
    Object.defineProperty(list, 'scrollHeight', { value: 1000 });
    Object.defineProperty(list, 'clientHeight', {
      get: () => 400 - state.height.value,
    });
    list.scrollTop = scrollTop;
  };

  afterEach(() => wrapper.unmount());

  it('leaves the last message in sight of who was reading it', async () => {
    show(600);
    state.height.value = 80;
    await nextTick();
    expect(list.scrollTop).toBe(680);

    state.height.value = 200;
    await nextTick();
    expect(list.scrollTop).toBe(800);
  });

  it('does not move who was reading further up', async () => {
    show(500);
    state.height.value = 80;
    await nextTick();
    expect(list.scrollTop).toBe(500);
  });
});
