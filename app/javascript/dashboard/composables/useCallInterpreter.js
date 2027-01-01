import { watch } from 'vue';
import { useCallsStore } from 'dashboard/stores/calls';
import { useCallInterpreterStore } from 'dashboard/stores/callInterpreter';
import { createSession } from 'dashboard/helper/callInterpreter/session';

// One call at a time, and so one interpreter.
let session = null;

const isToggleKey = ({ code, altKey, ctrlKey, metaKey, shiftKey }) => {
  if (ctrlKey || metaKey || shiftKey) return false;
  return altKey ? code === 'KeyI' : code === 'F9';
};

const begin = call => {
  const calls = useCallsStore();
  const store = useCallInterpreterStore();
  const created = createSession({ call, store });
  session = created;

  // Also while the agent writes: the key is for when something goes wrong.
  const onKey = event => {
    if (event.repeat || !isToggleKey(event)) return;
    if (!['open', 'paused'].includes(store.status)) return;
    event.preventDefault();
    created.toggle();
  };
  window.addEventListener('keydown', onKey);

  // Both outlive the component that began it.
  const unwatch = watch(
    () => calls.activeCall?.callSid,
    callSid => {
      if (callSid === call.callSid) return;
      unwatch();
      window.removeEventListener('keydown', onKey);
      session = null;
      created.close();
    },
    { flush: 'sync' }
  );
};

/**
 * [brandpatch] The interpreter of a call for the components: the only thing they
 * use. What there is to see is in the store.
 */
export function useCallInterpreter() {
  const calls = useCallsStore();
  const store = useCallInterpreterStore();

  const start = () => {
    if (!calls.activeCall) return;
    if (!session) begin(calls.activeCall);
    session.start();
  };

  return {
    interpreter: store,
    start,
    stop: () => session?.stop(),
    answer: answer => session?.answer(answer),
    toggle: () => session?.toggle(),
    setVoice: isOn => session?.setVoice(isOn),
    speakAs: chosen => session?.speakAs(chosen),
    hush: () => session?.hush(),
    askAgain: () => session?.askAgain(),
    closeWarning: () => store.closeWarning(),
  };
}
