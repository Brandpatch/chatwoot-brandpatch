import TwilioVoiceClient from '../../channel/voice/twilioVoiceClient';

vi.mock('@twilio/voice-sdk', () => ({ Device: vi.fn() }));
vi.mock('../../channel/voice/voiceAPIClient', () => ({ default: {} }));

describe('#TwilioVoiceClient', () => {
  const connect = vi.fn();
  const join = () =>
    TwilioVoiceClient.joinClientCall({
      to: 'conf_1',
      conversationId: 42,
      callSid: 'CA1',
    });
  const params = {
    To: 'conf_1',
    is_agent: 'true',
    conversation_id: 42,
    call_sid: 'CA1',
  };

  beforeEach(() => {
    connect.mockResolvedValue({ on: vi.fn() });
    TwilioVoiceClient.device = { connect };
    TwilioVoiceClient.initialized = true;
    TwilioVoiceClient.activeConnection = null;
    TwilioVoiceClient.liveAssist = false;
  });

  it('dials with the parameters it always had', async () => {
    await join();

    expect(connect).toHaveBeenCalledWith({ params });
  });

  it('asks for the live assistant only when its session said so', async () => {
    TwilioVoiceClient.liveAssist = true;
    await join();

    expect(connect).toHaveBeenCalledWith({
      params: { ...params, live_assist: '1' },
    });
  });
});
