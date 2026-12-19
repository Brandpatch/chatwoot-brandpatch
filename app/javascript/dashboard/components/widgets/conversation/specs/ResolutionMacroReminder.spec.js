import { createApp, nextTick, reactive } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import ResolutionMacroReminder from '../ResolutionMacroReminder.vue';

vi.mock('dashboard/components-next/button/Button.vue', async () => {
  const { h } = await import('vue');
  return { default: { render: () => h('button') } };
});

describe('ResolutionMacroReminder', () => {
  it('opens the existing sidebar only on click and hides on a macro note', async () => {
    const message = {
      id: 13,
      conversation_id: 3,
      inbox_id: 17,
      message_type: 0,
      private: false,
      content_type: 'voice_call',
      created_at: Math.floor(Date.now() / 1000),
      call: {
        direction: 'incoming',
        ai_resultado: 'traspasada',
        accepted_by_agent_id: 8,
        ai_handoff_joined: true,
      },
    };
    const getters = reactive({
      getSelectedChat: {
        id: 3,
        account_id: 2,
        inbox_id: 17,
        status: 'open',
        calls_count: 1,
        messages: [message],
      },
      getCurrentUserID: 8,
      getCurrentAccountId: 2,
      getUISettings: {},
      'accounts/isFeatureEnabledonAccount': () => false,
    });
    const dispatch = vi.fn();
    const root = document.createElement('div');
    const panel = document.createElement('div');
    panel.dataset.macrosFor = '3';
    panel.scrollIntoView = vi.fn();
    document.body.append(panel);
    const app = createApp(ResolutionMacroReminder);
    app.config.globalProperties.$store = { getters, dispatch };
    app.config.globalProperties.$t = key => key;
    app.mount(root);
    try {
      expect(root.querySelector('button')).toBeNull();
      getters['accounts/isFeatureEnabledonAccount'] = (id, flag) =>
        id === 2 && flag === 'macros';
      await nextTick();
      expect(dispatch).not.toHaveBeenCalled();
      root.querySelector('button').click();
      await nextTick();
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch).toHaveBeenCalledWith('updateUISettings', {
        uiSettings: {
          is_contact_sidebar_open: true,
          is_copilot_panel_open: false,
          is_macro_open: true,
        },
      });
      expect(panel.scrollIntoView).toHaveBeenCalledOnce();
      getters.getSelectedChat.messages.push({
        id: 14,
        conversation_id: 3,
        inbox_id: 17,
        private: true,
        sender: { type: 'user', id: 8 },
        content: '[Alejandro:v1:guidance] Example',
      });
      await nextTick();
      expect(root.querySelector('button')).toBeNull();
      expect(dispatch).toHaveBeenCalledTimes(1);
    } finally {
      app.unmount();
      panel.remove();
    }
  });
});
