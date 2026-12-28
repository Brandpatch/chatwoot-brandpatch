import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useMapGetter } from 'dashboard/composables/store';
import { useAdmin } from 'dashboard/composables/useAdmin';
import { useUISettings } from 'dashboard/composables/useUISettings';
import { useCallsStore } from 'dashboard/stores/calls';
import { useLiveAssistStore } from 'dashboard/stores/liveAssist';
import { FEATURE_FLAGS } from 'dashboard/featureFlags';
import {
  isAConversationRoute,
  isAInboxViewRoute,
} from 'dashboard/helper/routeHelpers';

/**
 * Who has the live assistant and whether its panel is open. Shared by the panel,
 * by the button that opens it and by the call widget, which makes room for it.
 */
export function useLiveAssist() {
  const route = useRoute();
  const router = useRouter();
  const callsStore = useCallsStore();
  const liveAssist = useLiveAssistStore();
  const { uiSettings, updateUISettings } = useUISettings();
  const { isAdmin } = useAdmin();
  const accountId = useMapGetter('getCurrentAccountId');
  const isFeatureEnabledonAccount = useMapGetter(
    'accounts/isFeatureEnabledonAccount'
  );

  const isEnabled = computed(() =>
    isFeatureEnabledonAccount.value(
      accountId.value,
      FEATURE_FLAGS.LIVE_ASSIST_BRANDPATCH
    )
  );

  // Administrators turn people on and off from the panel itself, so they get it
  // even while they are off. Everybody else sees nothing while they are off, and
  // nobody does when the assistant does not answer.
  const isAvailable = computed(
    () =>
      isEnabled.value &&
      liveAssist.isReady &&
      (liveAssist.isOn || isAdmin.value)
  );

  const isOnConversationPage = computed(
    () =>
      isAConversationRoute(route.name, true) ||
      isAInboxViewRoute(route.name, true)
  );

  // Beside the conversations, or a call wherever it is taken. On any other
  // screen it would only take room; its button keeps warning there.
  const hasPlace = computed(
    () => isOnConversationPage.value || !!callsStore.activeCall
  );

  // One side panel at a time: there is no room for two. The contact and copilot
  // panels win as soon as one of them opens, wherever that happens, without
  // having to know about this one.
  const isOpen = computed(() => {
    const {
      is_live_assist_panel_open: isLiveAssistPanelOpen,
      is_contact_sidebar_open: isContactSidebarOpen,
      is_copilot_panel_open: isCopilotPanelOpen,
    } = uiSettings.value;
    return (
      isAvailable.value &&
      hasPlace.value &&
      !!isLiveAssistPanelOpen &&
      !isContactSidebarOpen &&
      !isCopilotPanelOpen
    );
  });

  // From a screen where the panel does not show, the button takes the agent to
  // the conversations, as the rest of the sidebar does, and it is open there.
  const open = () => {
    updateUISettings({
      is_live_assist_panel_open: true,
      is_contact_sidebar_open: false,
      is_copilot_panel_open: false,
    });
    if (!hasPlace.value) {
      router.push({
        name: 'home',
        params: { accountId: route.params.accountId },
      });
    }
  };

  const close = () => updateUISettings({ is_live_assist_panel_open: false });

  const toggle = () => (isOpen.value ? close() : open());

  return {
    isEnabled,
    isAvailable,
    isOnConversationPage,
    isOpen,
    open,
    close,
    toggle,
  };
}
