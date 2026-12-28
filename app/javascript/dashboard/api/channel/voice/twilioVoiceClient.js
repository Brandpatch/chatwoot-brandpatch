import { Device } from '@twilio/voice-sdk';
import VoiceAPI from './voiceAPIClient';

const createCallDisconnectedEvent = () => new CustomEvent('call:disconnected');

// The phone itself failing was the one thing nobody was told about: nothing
// listened for either Device error, so a Device that cannot reach Twilio dials
// nothing and the agent is left pressing buttons on a call they were never in.
// Carries the provider's code, because there is no server-side trace of any of
// this and the agent quoting it back is all we get.
const createDeviceErrorEvent = (error, phase) =>
  new CustomEvent('device:error', {
    detail: { code: error?.code ?? null, message: error?.message ?? '', phase },
  });

class TwilioVoiceClient extends EventTarget {
  constructor() {
    super();
    this.device = null;
    this.activeConnection = null;
    this.initialized = false;
    this.inboxId = null;
    // Set by the live assistant's panel when this agent's calls may be heard.
    this.liveAssist = false;
  }

  async initializeDevice(inboxId) {
    // Keep the Device that already carries a call on this inbox. Destroying it
    // drops the leg sitting inside the conference, and since the agent is the
    // participant that starts the conference, that ends it: the customer then
    // answers into a room that is gone. A different inbox still rebuilds, the
    // Device being per inbox.
    if (this.activeConnection && this.initialized && this.inboxId === inboxId) {
      return this.device;
    }

    this.destroyDevice();

    const response = await VoiceAPI.getToken(inboxId);
    const { token, account_id } = response || {};
    if (!token) throw new Error('Invalid token');

    this.device = new Device(token, {
      allowIncomingWhileBusy: true,
      disableAudioContextSounds: true,
      appParams: { account_id },
    });

    this.device.removeAllListeners();
    this.device.on('connect', conn => {
      this.activeConnection = conn;
      conn.on('disconnect', this.onDisconnect);
    });

    this.device.on('disconnect', this.onDisconnect);

    this.device.on('error', error => {
      this.dispatchEvent(createDeviceErrorEvent(error, 'device'));
    });

    this.device.on('registrationFailed', error => {
      this.dispatchEvent(createDeviceErrorEvent(error, 'registration'));
    });

    this.device.on('tokenWillExpire', async () => {
      const r = await VoiceAPI.getToken(this.inboxId);
      if (r?.token) this.device.updateToken(r.token);
    });

    this.initialized = true;
    this.inboxId = inboxId;

    return this.device;
  }

  get hasActiveConnection() {
    return !!this.activeConnection;
  }

  setMuted(shouldMute) {
    if (!this.activeConnection) return false;
    this.activeConnection.mute(shouldMute);
    return shouldMute;
  }

  endClientCall() {
    if (this.activeConnection) {
      this.activeConnection.disconnect();
    }
    this.activeConnection = null;
    if (this.device) {
      this.device.disconnectAll();
    }
  }

  destroyDevice() {
    if (this.device) {
      this.device.destroy();
    }
    this.activeConnection = null;
    this.device = null;
    this.initialized = false;
    this.inboxId = null;
  }

  async joinClientCall({ to, conversationId, callSid }) {
    if (!this.device || !this.initialized || !to) return null;
    if (this.activeConnection) return this.activeConnection;

    const params = {
      To: to,
      is_agent: 'true',
      conversation_id: conversationId,
      call_sid: callSid,
    };
    if (this.liveAssist) params.live_assist = '1';

    const connection = await this.device.connect({ params });
    this.activeConnection = connection;

    connection.on('disconnect', this.onDisconnect);

    return connection;
  }

  onDisconnect = () => {
    this.activeConnection = null;
    this.dispatchEvent(createCallDisconnectedEvent());
  };
}

export default new TwilioVoiceClient();
