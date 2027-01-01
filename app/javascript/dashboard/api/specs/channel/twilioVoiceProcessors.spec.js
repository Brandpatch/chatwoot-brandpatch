import TwilioVoiceClient from '../../channel/voice/twilioVoiceClient';

vi.mock('@twilio/voice-sdk', () => ({ Device: vi.fn() }));
vi.mock('../../channel/voice/voiceAPIClient', () => ({ default: {} }));

const streamOf = readyState => ({ getAudioTracks: () => [{ readyState }] });

// The phone with the interpreter in the middle. The false one stops the microphone
// before asking for it again, as the SDK does.
describe('#TwilioVoiceClient processors', () => {
  const microphone = { id: 'microphone' };
  const customer = { id: 'customer' };
  let processors;
  let audio;
  let done;
  let refusals;
  // How many times the browser does not answer, and how it answers in the end.
  let silences;
  let answers;

  const askForMicrophone = async () => {
    audio.inputStream = null;
    if (silences > 0) {
      silences -= 1;
      await new Promise(resolve => {
        answers.push(resolve);
      });
    }
    if (refusals > 0) {
      refusals -= 1;
      throw new Error('NotReadableError');
    }
    audio.inputStream = streamOf('live');
  };
  const note =
    (name, action = async () => {}) =>
    (...args) => {
      const [first, isRemote] = args;
      done.push([name, first?.id ?? first, isRemote].filter(Boolean).join(' '));
      return isRemote ? Promise.resolve() : action(first);
    };

  beforeEach(() => {
    done = [];
    refusals = 0;
    silences = 0;
    answers = [];
    processors = { microphone, customer, onMicrophone: vi.fn() };
    audio = {
      inputStream: streamOf('live'),
      availableInputDevices: new Map([['default', {}]]),
      addProcessor: note('add', askForMicrophone),
      removeProcessor: note('remove', askForMicrophone),
      setInputDevice: note('set', askForMicrophone),
      unsetAudioConstraints: note('again', askForMicrophone),
      unsetInputDevice: note('unset'),
    };
    TwilioVoiceClient.device = { audio };
  });
  afterEach(() => {
    TwilioVoiceClient.device = null;
    TwilioVoiceClient.activeConnection = null;
    TwilioVoiceClient.muteMicrophone = null;
  });

  it('puts both sounds through them', async () => {
    await TwilioVoiceClient.addProcessors(processors);
    expect(done).toEqual(['add customer true', 'add microphone']);
  });

  it('leaves the call as it was when the microphone is not given', async () => {
    refusals = 1;
    await expect(
      TwilioVoiceClient.addProcessors(processors)
    ).rejects.toMatchObject({ hasNoMicrophone: false });
    expect(done.slice(2)).toEqual([
      'remove customer true',
      'remove microphone',
    ]);
  });

  it('asks for it in every way there is', async () => {
    refusals = 3;
    await expect(
      TwilioVoiceClient.addProcessors(processors)
    ).rejects.toMatchObject({ hasNoMicrophone: false });
    expect(done.slice(3)).toEqual([
      'remove microphone',
      'set default',
      'again',
    ]);
  });

  it('says that there is none in the end', async () => {
    refusals = 99;
    await expect(
      TwilioVoiceClient.addProcessors(processors)
    ).rejects.toMatchObject({ hasNoMicrophone: true });
  });

  it('goes on when the SDK throws instead of rejecting', async () => {
    audio.availableInputDevices = new Map([['headset', {}]]);
    audio.removeProcessor = () => {
      throw new Error('InvalidArgumentError');
    };
    refusals = 1;
    await expect(
      TwilioVoiceClient.addProcessors(processors)
    ).rejects.toMatchObject({ hasNoMicrophone: false });
    expect(done.at(-1)).toBe('set headset');
  });

  it('lets the microphone go after the call, in this order', async () => {
    await TwilioVoiceClient.addProcessors(processors);
    done.length = 0;
    // Another call may have begun by then, with a phone of its own.
    const other = { addProcessor: vi.fn(), removeProcessor: vi.fn() };
    TwilioVoiceClient.device = { audio: other };
    await TwilioVoiceClient.releaseProcessors(processors);
    expect(done).toEqual([
      'unset',
      'remove microphone',
      'remove customer true',
    ]);
    expect(other.removeProcessor).not.toHaveBeenCalled();
  });

  describe('when the browser does not answer about the microphone', () => {
    let result;
    const add = () => {
      result = null;
      TwilioVoiceClient.addProcessors(processors).then(
        () => {
          result = 'added';
        },
        ({ hasNoMicrophone }) => {
          result = { hasNoMicrophone };
        }
      );
    };
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('waits for a slow one', async () => {
      silences = 1;
      add();
      await vi.advanceTimersByTimeAsync(3000);
      expect(result).toBeNull();
      answers[0]();
      await vi.advanceTimersByTimeAsync(0);
      expect(result).toBe('added');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('asks in another way after four seconds', async () => {
      silences = 1;
      add();
      await vi.advanceTimersByTimeAsync(3900);
      expect(done).toEqual(['add customer true', 'add microphone']);
      await vi.advanceTimersByTimeAsync(100);
      expect(result).toEqual({ hasNoMicrophone: false });
      expect(done.slice(2)).toEqual([
        'remove customer true',
        'remove microphone',
      ]);
    });

    it('says that there is none when no way has an answer', async () => {
      silences = 99;
      add();
      await vi.advanceTimersByTimeAsync(4000 + 3 * 2000);
      expect(result).toEqual({ hasNoMicrophone: true });
      expect(processors.onMicrophone).not.toHaveBeenCalled();

      // And tells it when one comes in the end.
      answers[0]();
      await vi.advanceTimersByTimeAsync(0);
      expect(processors.onMicrophone).toHaveBeenCalledOnce();
    });

    it('lets one go that comes after the call', async () => {
      silences = 99;
      add();
      await vi.advanceTimersByTimeAsync(10000);
      silences = 0;
      await TwilioVoiceClient.releaseProcessors(processors);
      done.length = 0;
      answers[0]();
      await vi.advanceTimersByTimeAsync(0);
      expect(done).toEqual(['unset']);
      expect(processors.onMicrophone).not.toHaveBeenCalled();
    });
  });

  describe('setMuted', () => {
    const mute = vi.fn();
    beforeEach(() => {
      TwilioVoiceClient.activeConnection = { mute };
    });

    it('mutes the phone', () => {
      expect(TwilioVoiceClient.setMuted(true)).toBe(true);
      expect(mute).toHaveBeenCalledWith(true);
      expect(TwilioVoiceClient.isMuted).toBe(true);
    });

    it('mutes only the microphone while another voice is what leaves', () => {
      TwilioVoiceClient.muteMicrophone = vi.fn();
      TwilioVoiceClient.setMuted(true);
      expect(TwilioVoiceClient.muteMicrophone).toHaveBeenCalledWith(true);
      expect(mute).not.toHaveBeenCalled();
      expect(TwilioVoiceClient.isMuted).toBe(true);
    });
  });
});
