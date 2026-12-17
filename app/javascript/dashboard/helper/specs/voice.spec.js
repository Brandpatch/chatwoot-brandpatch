import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import TwilioVoiceClient from 'dashboard/api/channel/voice/twilioVoiceClient';
import { useCallsStore } from 'dashboard/stores/calls';
import {
  clearLocalCall,
  handleVoiceCallUpdated,
  isLocalCall,
  markLocalCall,
} from '../voice';

vi.mock('dashboard/api/channel/voice/twilioVoiceClient', () => ({
  default: { endClientCall: vi.fn() },
}));
vi.mock('dashboard/composables/useWhatsappCallSession', () => ({
  cleanupWhatsappSession: vi.fn(),
}));

describe('Twilio handoff message updates', () => {
  let calls;
  const sid = 'CA-handoff';
  const update = fields => {
    const message = {
      content_type: 'voice_call',
      conversation_id: 12,
      call: {
        provider_call_id: sid,
        provider: 'twilio',
        direction: 'incoming',
        status: 'ringing',
        ai_status: 'transferred',
        current_ring_agent_id: null,
        accepted_by_agent_id: null,
        ...fields,
      },
    };
    handleVoiceCallUpdated(vi.fn(), message, 7, 'online');
  };

  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    calls = useCallsStore();
    // An explicit voice_call.ring_reassigned already reached this tab.
    calls.addCall({
      callSid: sid,
      provider: 'twilio',
      callDirection: 'inbound',
    });
  });

  afterEach(() => clearLocalCall(sid));

  it.each(['active', 'transferred', 'failed'])(
    'keeps the newer ring when a queued %s snapshot arrives',
    aiStatus => {
      update({ ai_status: aiStatus });
      expect(calls.incomingCalls).toHaveLength(1);
    }
  );

  it('keeps a handoff when a delayed outbound AI callback snapshot arrives', () => {
    markLocalCall(sid);
    update({ direction: 'outgoing', ai_status: 'active' });
    expect(calls.incomingCalls).toHaveLength(1);
    expect(isLocalCall(sid)).toBe(true);
    expect(TwilioVoiceClient.endClientCall).not.toHaveBeenCalled();

    update({ direction: 'outgoing', status: 'completed', ai_status: 'ended' });
    expect(calls.calls).toHaveLength(0);
    expect(TwilioVoiceClient.endClientCall).toHaveBeenCalledTimes(1);
  });

  it('keeps an in-flight join and still tears down on a terminal update', () => {
    markLocalCall(sid);
    update({});
    expect(isLocalCall(sid)).toBe(true);
    expect(TwilioVoiceClient.endClientCall).not.toHaveBeenCalled();

    update({ status: 'completed' });
    expect(calls.calls).toHaveLength(0);
    expect(TwilioVoiceClient.endClientCall).toHaveBeenCalledTimes(1);
  });

  it.each([
    { current_ring_agent_id: 8 },
    { accepted_by_agent_id: 8 },
    { status: 'no-answer' },
    { ai_status: null },
  ])('honors a routing or status change %o', fields => {
    update(fields);
    expect(calls.calls).toHaveLength(0);
    update({});
    expect(calls.calls).toHaveLength(0);
  });
});
