import { computed } from 'vue';
import { useCallsStore } from 'dashboard/stores/calls';
import { useCallInterpreterStore } from 'dashboard/stores/callInterpreter';
import { useLiveAssistStore } from 'dashboard/stores/liveAssist';
import { VOICE_CALL_PROVIDERS } from 'dashboard/helper/inbox';

const canInterpret = () =>
  'AudioWorkletNode' in window && 'RTCPeerConnection' in window;

// The automatic dialler gives its calls this name.
const isDialer = ({ isDialer: isFromDialer, callSid }) =>
  isFromDialer || callSid.startsWith('dialer-');

/**
 * [brandpatch] Whether there is an interpreter for the call of now. The service
 * says so for each call, and until then nothing of it is loaded.
 */
export function useCallInterpreterAccess() {
  const calls = useCallsStore();
  const interpreter = useCallInterpreterStore();
  const liveAssist = useLiveAssistStore();

  const isAllowed = computed(() => {
    const call = calls.activeCall;
    if (!call || isDialer(call)) return false;
    if (call.provider === VOICE_CALL_PROVIDERS.WHATSAPP) return false;
    // One that has begun stays: it has something to say also when it is not
    // allowed any more.
    if (interpreter.callSid === call.callSid) return true;
    return (
      liveAssist.me?.interpreter === true &&
      liveAssist.answeredFor?.call === call.callSid &&
      canInterpret()
    );
  });

  return { isAllowed };
}
