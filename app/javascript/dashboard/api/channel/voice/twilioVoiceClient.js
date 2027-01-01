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

// [brandpatch]
const isListening = ({ inputStream }) =>
  !!inputStream
    ?.getAudioTracks()
    .some(({ readyState }) => readyState === 'live');

// [brandpatch] Some of what the SDK refuses is thrown and not rejected.
const attempt = async action => {
  try {
    await action();
  } catch {
    // What comes next looks at what there is.
  }
};

// [brandpatch] How long the microphone may take, and then in each other way of
// asking for it. Meanwhile the customer hears nothing.
const MICROPHONE_LIMIT = 4000;
const RETRY_LIMIT = 2000;

// [brandpatch] The browser may also not answer, neither yes nor no. One that comes
// late is told to `onMicrophone`, or let go when the call is over.
const askForMicrophone = async (processors, ask, limit) => {
  const { audio } = processors;
  const asked = ask();
  asked
    .then(() => {
      if (processors.isReleased) attempt(() => audio.unsetInputDevice());
      else if (isListening(audio)) processors.onMicrophone();
    })
    .catch(() => {});
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('No answer')), limit);
  });
  try {
    await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
};

class TwilioVoiceClient extends EventTarget {
  constructor() {
    super();
    this.device = null;
    this.activeConnection = null;
    this.initialized = false;
    this.inboxId = null;
    // Set by LiveAssistSession when this agent's calls may be heard.
    this.liveAssist = false;
    this.isMuted = false;
    // [brandpatch] Set while an interpreter speaks for the agent: mutes the
    // microphone, and not the voice that the customer is still hearing.
    this.muteMicrophone = null;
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
    this.isMuted = shouldMute;
    if (this.muteMicrophone) this.muteMicrophone(shouldMute);
    else this.activeConnection.mute(shouldMute);
    return shouldMute;
  }

  // [brandpatch] Puts both sounds of the call through a processor. Rejects with
  // the call as it was before, or with `hasNoMicrophone` when not even that.
  // `processors`: `{ microphone, customer, onMicrophone }`. It is what the other two
  // are given, because another call may have begun by then.
  async addProcessors(processors) {
    const { audio } = this.device;
    Object.assign(processors, { audio });
    const { microphone, customer } = processors;
    const addMicrophone = () => audio.addProcessor(microphone);
    try {
      await audio.addProcessor(customer, true);
      await askForMicrophone(processors, addMicrophone, MICROPHONE_LIMIT);
      if (!isListening(audio)) throw new Error('No microphone');
    } catch (error) {
      error.hasNoMicrophone = !(await this.removeProcessors(processors));
      throw error;
    }
  }

  // [brandpatch] During a call. The SDK stops the microphone before it asks for
  // it again, and leaves the agent without one when that fails, so each way of
  // asking is tried. Resolves with whether there is a microphone in the end.
  // eslint-disable-next-line class-methods-use-this
  async removeProcessors(processors) {
    const { audio, microphone, customer } = processors;
    const inputs = audio.availableInputDevices;
    const input = inputs.has('default') ? 'default' : [...inputs.keys()][0];
    const tryWith = ask =>
      attempt(() => askForMicrophone(processors, ask, RETRY_LIMIT));
    await attempt(() => audio.removeProcessor(customer, true));
    await tryWith(() => audio.removeProcessor(microphone));
    if (!isListening(audio)) await tryWith(() => audio.setInputDevice(input));
    // It does nothing for the one that it believes to be in use.
    if (!isListening(audio)) await tryWith(() => audio.unsetAudioConstraints());
    return isListening(audio);
  }

  // [brandpatch] After the call. In this order: a processor that goes away while
  // there is an input device opens the microphone again.
  // eslint-disable-next-line class-methods-use-this
  async releaseProcessors(processors) {
    const { audio, microphone, customer } = processors;
    Object.assign(processors, { isReleased: true });
    await attempt(() => audio.unsetInputDevice());
    await attempt(() => audio.removeProcessor(microphone));
    await attempt(() => audio.removeProcessor(customer, true));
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
    this.isMuted = false;

    connection.on('disconnect', this.onDisconnect);

    return connection;
  }

  onDisconnect = () => {
    this.activeConnection = null;
    this.dispatchEvent(createCallDisconnectedEvent());
  };
}

export default new TwilioVoiceClient();
