import { createPinia, setActivePinia } from 'pinia';
import TwilioVoiceClient from 'dashboard/api/channel/voice/twilioVoiceClient';
import { useCallInterpreterStore } from 'dashboard/stores/callInterpreter';
import { decodeFrame, encodeFrame } from '../frames';
import { createGraph } from '../graph';
import { createSession } from '../session';

const line = vi.hoisted(() => ({}));
vi.mock('dashboard/api/callInterpreter', () => ({
  default: class {
    constructor(options) {
      Object.assign(line, options, {
        sent: [],
        sounds: [],
        isOpen: false,
        isClosed: false,
      });
      Object.assign(this, {
        open: () => {
          line.isOpen = true;
        },
        close: () => {
          line.isClosed = true;
        },
        beat: () => {},
        at: time => time - 1000,
        send: message => line.sent.push(message),
        sendSound: frame => line.sounds.push(frame),
      });
    }
  },
}));
vi.mock('dashboard/api/channel/voice/twilioVoiceClient', () => ({
  default: {},
}));
vi.mock('../graph', () => ({ createGraph: vi.fn() }));

const NORMAL = { agent: [1, 0], customer: [1, 0] };
const OPENING = { say: 'Hello', sounds: 'Jelóu', means: 'Hola' };
const INTERPRETED = { agent: [0, 1], customer: [0.16, 1] };
const SILENT = -100;
const LOUD = -20;
// The one that the interpreter waits for, in whole blocks.
const PAUSE = 320;
// And the one that it waits for when they have to say it again.
const LONG_PAUSE = 840;

describe('the interpreter of a call', () => {
  let store;
  let session;
  let graph;
  let sound;
  let at;
  // Everything that changes what somebody hears, in its order.
  let done;

  const ready = (state, more = {}) =>
    line.handlers.onReady({
      type: 'ready',
      session: 'one',
      state,
      opening: OPENING,
      refused: OPENING,
      robot: 'No',
      ...more,
    });
  const tell = message => line.handlers.onMessage(message);
  // Lets some time pass, with both people as loud as it says.
  const hear = (ms, { agent = SILENT, customer = SILENT, ...more } = {}) => {
    const { toCustomer = SILENT, toAgent = SILENT, left = 0, piece } = more;
    const samples = new Float32Array(960);
    for (let end = at + ms; at < end; at += 40) {
      sound.onBlock({
        at,
        agent: { samples, level: agent, playedLevel: toCustomer, piece, left },
        customer: { samples, level: customer, playedLevel: toAgent, left: 0 },
      });
    }
  };
  const lanes = () => line.sounds.map(frame => decodeFrame(frame).lane);
  const sent = type => line.sent.filter(message => message.type === type);
  // A sentence of one of them, and what the other one heard of it.
  const whole = (id, said, heard) => {
    const lane = id[0] === 'a' ? 'agent' : 'customer';
    Object.entries({ said, heard }).forEach(([part, text]) =>
      tell({ type: 'text', id, lane, part, text, settled: true })
    );
    const n = Number(id.slice(1));
    sound.onPlayed({ lane, n, from: at, to: at + 40, isCut: false });
  };

  const start = async () => {
    await session.start();
    ready('asking');
  };
  const open = async () => {
    await start();
    session.answer('yes');
    tell({ type: 'state', state: 'open' });
    hear(PAUSE);
    done.length = 0;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    store = useCallInterpreterStore();
    done = [];
    line.isOpen = false;
    at = 5000 - PAUSE;
    graph = {
      microphone: {},
      customer: {},
      isConnected: vi.fn(() => true),
      now: () => at,
      mix: vi.fn(volumes => done.push(['mix', volumes])),
      say: vi.fn(),
      finish: vi.fn(),
      drop: vi.fn(),
      hush: vi.fn(),
      add: vi.fn(),
      load: vi.fn(async url => url),
      close: vi.fn(),
    };
    createGraph.mockImplementation(async handlers => {
      sound = handlers;
      return graph;
    });
    const mute = isMuted => done.push(['mute', isMuted]);
    Object.assign(TwilioVoiceClient, {
      isMuted: false,
      muteMicrophone: null,
      activeConnection: { mute },
      // As the real one.
      setMuted(isMuted) {
        this.isMuted = isMuted;
        if (this.muteMicrophone) this.muteMicrophone(isMuted);
        else mute(isMuted);
      },
      addProcessors: vi.fn(async () => {}),
      removeProcessors: vi.fn(async () => true),
      releaseProcessors: vi.fn(async () => {}),
    });
    session = createSession({
      call: { callSid: 'CA1', conversationId: 42 },
      store,
    });
  });
  afterEach(() => {
    localStorage.clear();
    vi.useRealTimers();
  });

  describe('until the customer says yes', () => {
    it('has the sentence to read, and nobody hears anything else', async () => {
      await start();
      hear(2000, { agent: LOUD, customer: LOUD });

      expect(line.about).toEqual({ call: 'CA1', conversation: 42 });
      expect(store.status).toBe('asking');
      expect(store.opening).toEqual(OPENING);
      expect(graph.mix).not.toHaveBeenCalled();
      expect(line.sounds).toEqual([]);
      expect(sent('quiet')).toEqual([]);
    });

    it('opens when the service knows of the yes', async () => {
      await start();
      session.answer('yes');
      expect(sent('consent')).toEqual([{ type: 'consent', answer: 'yes' }]);
      expect(store.status).toBe('asking');

      tell({ type: 'state', state: 'open' });
      // It waits for the service, and somebody may press twice.
      session.answer('no');
      expect(sent('consent')).toHaveLength(1);
      hear(PAUSE);
      expect(store.status).toBe('open');
      expect(graph.mix).toHaveBeenCalledWith(INTERPRETED);
    });

    it('waits for the two sounds: nobody would hear the agent read', async () => {
      graph.isConnected.mockReturnValue(false);
      let give;
      TwilioVoiceClient.addProcessors.mockReturnValue(
        new Promise(resolve => {
          give = resolve;
        })
      );
      await start();
      hear(8000);
      expect(store.status).toBe('connecting');
      expect(store.opening).toEqual(OPENING);

      give();
      await vi.advanceTimersByTimeAsync(0);
      hear(4000);
      expect(store.status).toBe('connecting');
      graph.isConnected.mockReturnValue(true);
      hear(40);
      expect(store.status).toBe('asking');
      expect(graph.mix).not.toHaveBeenCalled();
    });

    it('stays with what to say when they say no', async () => {
      await start();
      session.answer('no');
      line.handlers.onLost('customer_no', false);

      expect(store.status).toBe('refused');
      expect(store.refused).toEqual(OPENING);
      expect(graph.mix).not.toHaveBeenCalled();
    });
  });

  describe('while it is open', () => {
    beforeEach(open);

    it('sends who speaks, with its time, and says when they stop', () => {
      hear(400, { agent: LOUD });
      hear(2000);

      // The four hundred, and less than a second of silence.
      expect(lanes()).toEqual(Array(34).fill('agent'));
      expect(new DataView(line.sounds[0]).getUint32(4)).toBe(4000);
      expect(sent('quiet')).toEqual([
        { type: 'quiet', lane: 'agent', at: 4400 },
      ]);
    });

    it('does not send back the voice that it is saying', () => {
      hear(800, { customer: -53, toCustomer: LOUD });
      hear(800, { agent: -40, toAgent: LOUD });
      expect(line.sounds).toEqual([]);

      hear(400, { customer: LOUD, toCustomer: LOUD });
      expect(lanes()).toEqual(Array(10).fill('customer'));
    });

    it('does not say that a voice was heard when the service could not end it', () => {
      const voices = () => store.lines.map(({ voice }) => voice);
      const said = { lane: 'agent', part: 'heard', text: 'Hi', settled: true };
      ['a1', 'a2'].forEach(id => tell({ type: 'text', id, ...said }));
      tell({ type: 'voice', id: 'a1', lane: 'agent', ms: 40, cut: true });
      tell({ type: 'voice', id: 'a2', lane: 'agent', ms: 0, cut: true });
      // What there is of it is played.
      expect(graph.finish.mock.calls).toEqual([['agent', 1]]);
      sound.onPlayed({ lane: 'agent', n: 1, from: at, to: at, isCut: false });
      expect(voices()).toEqual(['cut', 'cut']);
    });

    it('plays each voice, and says when it was heard', () => {
      const samples = new Float32Array(3);
      const voice = new Uint8Array(encodeFrame({ lane: 'agent', at, samples }));
      voice[3] = 7;
      line.handlers.onSound(voice.buffer);
      expect(graph.say).toHaveBeenCalledWith('agent', 7, expect.anything());
      tell({ type: 'voice', id: 'a7', lane: 'agent', ms: 40 });
      expect(graph.finish).toHaveBeenCalledWith('agent', 7);

      sound.onPlayed({
        lane: 'agent',
        n: 7,
        from: 6000,
        to: 6040,
        isCut: false,
      });
      expect(sent('played')).toEqual([
        { type: 'played', id: 'a7', from: 5000, to: 5040, cut: false },
      ]);
    });

    it('lights the voice that is going, without going off at each word', () => {
      const lit = options => {
        hear(40, options);
        return store.voice;
      };
      expect(lit()).toBeNull();
      expect(lit({ agent: LOUD })).toBe('agent');
      expect(lit({ toCustomer: LOUD })).toBe('toCustomer');
      expect(lit({ customer: LOUD })).toBe('toCustomer');
      hear(400);
      expect(lit()).toBeNull();
      expect(lit({ customer: LOUD })).toBe('customer');
      expect(lit({ toAgent: LOUD })).toBe('toAgent');
    });

    it('says that the customer still has a lot to hear', () => {
      hear(40, { left: 6 });
      expect(store.isBehind).toBe(true);
      hear(40, { left: 2 });
      expect(store.isBehind).toBe(false);
    });

    it('writes the lines, and takes off what was nothing', () => {
      const text = (id, part, words) =>
        tell({
          type: 'text',
          id,
          lane: 'customer',
          part,
          text: words,
          settled: false,
        });
      text('c1', 'said', 'Hi');
      text('c1', 'heard', 'Hola');
      text('c2', 'said', 'Hm');
      tell({ type: 'drop', id: 'c2' });

      expect(store.lines.map(({ heard }) => heard.text)).toEqual(['Hola']);
      expect(graph.drop).toHaveBeenCalledWith('customer', 2);
    });

    describe('a number that came out wrong', () => {
      const warn = (id, said, heard, again = null) =>
        tell({
          type: 'warn',
          kind: 'number',
          id,
          lane: id[0] === 'a' ? 'agent' : 'customer',
          said: [said],
          heard: [heard],
          again,
        });
      beforeEach(() => {
        warn('a1', '50', '15', 'Repito: 50.');
        whole('a1', 'Son 50 dólares.', 'It is 15 dollars.');
      });

      it('is there until it is said right', () => {
        expect(store.warning).toMatchObject({
          said: ['50'],
          heard: ['15'],
          again: 'Repito: 50.',
        });
        expect(store.isUrgent).toBe(true);

        whole('a2', '¿Verdad?', 'Right?');
        whole('a3', 'Cierre la aplicación.', 'Close the app.');
        expect(store.warning).toMatchObject({ said: ['50'] });

        whole('a4', 'Repito: 50.', 'I repeat: 50.');
        expect(store.warning).toBeNull();
        expect(store.isUrgent).toBe(false);
      });

      it('is not lost with one of the other person', () => {
        warn('c1', '7', '17');
        whole('c1', 'Seven days.', '17 días.');
        expect(store.warnings).toHaveLength(2);
        // First what the customer heard.
        expect(store.warning).toMatchObject({ lane: 'agent' });

        whole('c2', 'Okay.', 'Está bien.');
        expect(store.warnings).toHaveLength(2);

        store.closeWarning();
        expect(store.warnings).toMatchObject([{ lane: 'customer' }]);
        store.closeWarning();
        expect(store.warning).toBeNull();
      });

      it('is still there when the line comes back', () => {
        line.handlers.onLost('failed', true);
        ready('open', { session: 'two' });
        expect(store.warning).toMatchObject({ said: ['50'] });
        whole('a1', 'Repito: 50.', 'I repeat: 50.');
        expect(store.warning).toBeNull();
      });
    });

    describe('asking the customer to say it again', () => {
      const own = () => store.lines.filter(({ id }) => id.startsWith('ar'));

      it('says it at once, and writes it', async () => {
        expect(store.canAskAgain).toBe(true);
        await session.askAgain();
        expect(graph.add).toHaveBeenCalledWith(
          'agent',
          'r1',
          '/audio/dashboard/say-again-woman.mp3'
        );
        expect(own()).toMatchObject([
          { lane: 'agent', heard: { settled: true } },
        ]);

        // Once, until it has been heard.
        await session.askAgain();
        expect(graph.add).toHaveBeenCalledOnce();
        const played = { from: 6000, to: 8000, isCut: false };
        sound.onPlayed({ lane: 'agent', n: 'r1', ...played });
        expect(own()[0].voice).toBe('heard');
        await session.askAgain();
        expect(graph.add).toHaveBeenCalledTimes(2);
      });

      it('tells the service once the customer has heard it, and only then', async () => {
        const told = () => line.sent.filter(({ t }) => t);
        await session.askAgain();
        expect(told()).toEqual([]);
        const played = { lane: 'agent', from: 6000, to: 8000 };
        sound.onPlayed({ ...played, n: 'r1', isCut: false });
        expect(told()).toEqual([{ t: 'asked_again' }]);
        // It is no piece of the service.
        expect(sent('played')).toEqual([]);

        await session.askAgain();
        sound.onPlayed({ ...played, n: 'r2', isCut: true });
        sound.onPlayed({ lane: 'agent', n: 'r3', isCut: true });
        sound.onPlayed({ ...played, n: 7, isCut: false });
        expect(told()).toHaveLength(1);
      });

      it('does not send its echo, and sends the answer from the first word', () => {
        const customers = () => lanes().filter(lane => lane === 'customer');
        // From a telephone without hands: as loud as the recording.
        const echo = { customer: LOUD, toCustomer: LOUD };
        hear(2000, { ...echo, piece: 'r1' });
        hear(400, { customer: LOUD });
        expect(customers()).toEqual([]);

        hear(200);
        line.sounds.length = 0;
        hear(400, { customer: LOUD });
        expect(customers()).toHaveLength(10);

        // A sentence of the interpreter is no recording: they can speak over it.
        line.sounds.length = 0;
        hear(400, { ...echo, piece: 7 });
        expect(customers()).toHaveLength(10);
      });

      it('has the voice that speaks for the agent', async () => {
        session.speakAs('man');
        await session.askAgain();
        expect(graph.add.mock.calls[0][2]).toContain('say-again-man');
      });

      it('says nothing with the normal voices', async () => {
        session.toggle();
        await session.askAgain();
        expect(graph.add).not.toHaveBeenCalled();
        expect(own()).toEqual([]);
      });

      it('is not offered when there is no sound for it', async () => {
        graph.load.mockRejectedValue(new Error('No sound'));
        await session.close();
        session = createSession({ call: { callSid: 'CA2' }, store });
        await open();
        expect(store.status).toBe('open');
        expect(store.canAskAgain).toBe(false);
      });
    });

    it('says for five seconds what does not last', () => {
      tell({ type: 'warn', kind: 'slow', lane: 'agent' });
      tell({ type: 'warn', kind: 'unclear', lane: 'customer', id: 'c1' });
      expect([store.isSlow, store.isUnclear, store.isCustomerUnclear]).toEqual([
        true,
        false,
        true,
      ]);
      vi.advanceTimersByTime(5000);
      expect([store.isSlow, store.isCustomerUnclear]).toEqual([false, false]);
    });

    it('counts the minutes that are left', () => {
      tell({ type: 'warn', kind: 'time', seconds: 180 });
      hear(40);
      expect(store.minutesLeft).toBe(3);
      hear(70 * 1000);
      expect(store.minutesLeft).toBe(2);
    });

    it('only reads, with the customer as loud as always', () => {
      session.setVoice(false);

      expect(graph.mix).toHaveBeenLastCalledWith({
        agent: [0, 1],
        customer: [1, 0],
      });
      expect(graph.hush.mock.calls).toEqual([['customer']]);
      expect(sent('voice').at(-1)).toEqual({
        type: 'voice',
        on: false,
      });
    });

    it('stops the voices, and knows that they were not heard', () => {
      tell({
        type: 'text',
        id: 'a1',
        lane: 'agent',
        part: 'said',
        text: 'Hola',
        settled: true,
      });
      session.hush();

      expect(sent('hush').map(({ lane }) => lane)).toEqual([
        'agent',
        'customer',
      ]);
      expect(graph.hush).toHaveBeenCalledTimes(2);
      expect(store.lines[0].voice).toBe('cut');
    });
  });

  describe('the key', () => {
    beforeEach(open);

    it('gives back the normal voices first, and then says it', () => {
      line.sent.length = 0;
      graph.mix.mockImplementation(() => {
        expect(line.sent).toEqual([]);
      });
      session.toggle();

      expect(graph.mix).toHaveBeenLastCalledWith(NORMAL);
      expect(sent('pause')).toEqual([{ type: 'pause', on: true }]);
      expect(store.status).toBe('paused');
      hear(1000, { agent: LOUD, customer: LOUD });
      expect(line.sounds).toEqual([]);

      graph.mix.mockReset();
      session.toggle();
      // Twice in a row is once.
      session.toggle();
      hear(PAUSE);
      expect(graph.mix.mock.calls).toEqual([[INTERPRETED]]);
      expect(sent('pause').slice(1)).toEqual([{ type: 'pause', on: false }]);
      expect(store.status).toBe('open');
    });

    it('begins at once when nobody was speaking', () => {
      session.toggle();
      hear(1000);
      session.toggle();
      hear(40);
      hear(80, { agent: LOUD });
      expect(store.status).toBe('open');
      expect(lanes()).toEqual(['agent', 'agent']);
    });

    it('stays with the normal voices when the line comes back', () => {
      session.toggle();
      line.handlers.onLost('restart', true);
      line.sent.length = 0;
      ready('open', { session: 'two' });
      hear(1000);

      expect(store.status).toBe('paused');
      expect(sent('pause')).toEqual([{ type: 'pause', on: true }]);
      expect(graph.mix).toHaveBeenLastCalledWith(NORMAL);

      // Nothing was broken when it is the agent who goes on.
      session.toggle();
      hear(40);
      expect([store.status, store.isBack]).toEqual(['open', false]);
    });
  });

  describe('with the microphone off', () => {
    it('lets the voice end, and hears nobody', async () => {
      await open();
      hear(400, { agent: LOUD });
      line.sounds.length = 0;
      TwilioVoiceClient.setMuted(true);
      hear(2000, { agent: LOUD, toCustomer: LOUD });

      // Not the phone: what leaves is the voice of the interpreter.
      expect(done).toEqual([]);
      expect(graph.hush).not.toHaveBeenCalled();
      expect(line.sounds).toEqual([]);
      expect(sent('quiet')).toEqual([
        { type: 'quiet', lane: 'agent', at: 4400 },
      ]);
      expect(store.isMuted).toBe(true);
    });

    it('is still off with the normal voices, before they are back', async () => {
      await open();
      TwilioVoiceClient.setMuted(true);
      session.toggle();

      expect(done).toEqual([
        ['mute', true],
        ['mix', NORMAL],
      ]);
      expect(TwilioVoiceClient.muteMicrophone).toBeNull();
    });

    it('lets the interpreter be heard only once the agent is not', async () => {
      await start();
      TwilioVoiceClient.setMuted(true);
      done.length = 0;
      tell({ type: 'state', state: 'open' });
      // There is no pause to wait for.
      hear(40, { agent: LOUD });
      expect(done.map(([what]) => what)).toEqual(['mix']);

      hear(200, { agent: LOUD });
      expect(done.map(([what]) => what)).toEqual(['mix', 'mute']);
      expect(done[1]).toEqual(['mute', false]);
      expect(line.sounds).toEqual([]);
    });
  });

  describe('when something fails', () => {
    // In the same turn: nobody waits for anything.
    const isBackToNormal = () => {
      expect(done).toEqual([['mix', NORMAL]]);
      expect(graph.hush.mock.calls.map(([lane]) => lane)).toEqual([
        'agent',
        'customer',
      ]);
      expect(TwilioVoiceClient.muteMicrophone).toBeNull();
    };

    it('comes back by itself without asking the customer again', async () => {
      await open();
      line.handlers.onLost('failed', true);
      isBackToNormal();
      expect(store.status).toBe('lost');
      expect(store.isUrgent).toBe(true);

      ready('open', { session: 'two' });
      // Not in the middle of a word.
      hear(600, { agent: LOUD });
      expect(store.status).toBe('lost');
      hear(240);
      expect(store.status).toBe('lost');
      hear(80);
      expect(store.status).toBe('open');
      expect(store.isBack).toBe(true);
      vi.advanceTimersByTime(5000);
      expect(store.isBack).toBe(false);
    });

    describe('with the customer in the middle of a sentence', () => {
      const comeBack = more => {
        line.handlers.onLost('failed', true);
        ready('open', { session: 'two' });
        hear(320, more);
        expect([store.status, store.isBack]).toEqual(['open', true]);
      };

      it('has them say it again when the agent had not heard it', async () => {
        await open();
        tell({
          type: 'text',
          id: 'c1',
          lane: 'customer',
          part: 'said',
          text: 'On Tuesday I paid',
          settled: false,
        });
        comeBack();
        expect(store.isCustomerUnclear).toBe(true);

        // Once: the next time there is nothing of theirs in half.
        vi.advanceTimersByTime(5000);
        comeBack();
        expect(store.isCustomerUnclear).toBe(false);
      });

      it('also when nothing of it was written yet', async () => {
        await open();
        hear(400, { customer: LOUD });
        comeBack();
        expect(store.isCustomerUnclear).toBe(true);
      });

      it('also when they go on while it comes back', async () => {
        await open();
        comeBack({ customer: LOUD });
        expect(store.isCustomerUnclear).toBe(true);
      });

      it('remembers it when it falls again before it is back', async () => {
        await open();
        hear(400, { customer: LOUD });
        line.handlers.onLost('failed', true);
        comeBack();
        expect(store.isCustomerUnclear).toBe(true);
      });

      it('asks for nothing when the agent had heard all of it', async () => {
        await open();
        whole('c1', 'I paid twice', 'Pagué dos veces');
        hear(1000);
        comeBack();
        expect(store.isCustomerUnclear).toBe(false);
      });
    });

    it('does not mix what comes now with what was before', async () => {
      const text = words =>
        tell({
          type: 'text',
          id: 'a1',
          lane: 'agent',
          part: 'said',
          text: words,
          settled: true,
        });
      await open();
      text('Hola');
      line.handlers.onLost('failed', true);
      ready('open', { session: 'two' });
      text('Buenas');

      expect(store.lines.map(({ said }) => said.text)).toEqual([
        'Hola',
        'Buenas',
      ]);
    });

    it.each(['busy', 'time', 'not_allowed', 'replaced', 'bad'])(
      'stays off when the service ends it with %s',
      async reason => {
        await open();
        line.handlers.onLost(reason, false);
        isBackToNormal();
        expect([store.status, store.reason]).toEqual(['stopped', reason]);
      }
    );

    it('has nothing to say when the call was over for the service', async () => {
      await open();
      line.handlers.onLost('stopped', false);
      isBackToNormal();
      expect(store.status).toBe('off');
    });

    it('gives back the microphone when the sound of the page stops', async () => {
      await open();
      sound.onBroken({ isSilent: true });
      isBackToNormal();
      expect(line.isClosed).toBe(true);
      expect(store.status).toBe('stopped');
      await vi.advanceTimersByTimeAsync(0);
      expect(TwilioVoiceClient.removeProcessors).toHaveBeenCalled();
      expect(graph.close).toHaveBeenCalled();
      expect(store.reason).toBe('failed');
    });

    it('says it when there is no microphone after that', async () => {
      TwilioVoiceClient.removeProcessors.mockResolvedValue(false);
      await open();
      sound.onBroken({ isSilent: true });
      await vi.advanceTimersByTimeAsync(0);
      expect(store.reason).toBe('microphone');
    });

    it('leaves the phone alone while the two hear each other', async () => {
      await open();
      sound.onBroken({ isSilent: false });
      isBackToNormal();
      await vi.advanceTimersByTimeAsync(0);
      expect(TwilioVoiceClient.removeProcessors).not.toHaveBeenCalled();

      // And makes all of it again to try once more.
      await session.start();
      expect(TwilioVoiceClient.removeProcessors).toHaveBeenCalledOnce();
      expect(createGraph).toHaveBeenCalledTimes(2);
      expect(store.status).toBe('connecting');
    });

    it('says it when the sound cannot be made', async () => {
      createGraph.mockRejectedValue(new Error('No worklet'));
      await session.start();
      expect([store.status, store.reason]).toEqual(['stopped', 'failed']);
      expect(TwilioVoiceClient.addProcessors).not.toHaveBeenCalled();
    });

    it.each([
      [false, 'failed'],
      [true, 'microphone'],
    ])(
      'says it when the phone does not take it (no microphone: %s)',
      async (hasNoMicrophone, reason) => {
        TwilioVoiceClient.addProcessors.mockRejectedValue(
          Object.assign(new Error('Busy'), { hasNoMicrophone })
        );
        await session.start();
        await vi.advanceTimersByTimeAsync(0);
        expect([store.status, store.reason]).toEqual(['stopped', reason]);
        expect(!line.isOpen || line.isClosed).toBe(true);
      }
    );

    it.each([
      [false, 'off', null],
      [true, 'stopped', 'microphone'],
    ])(
      'when it was turned off meanwhile (no microphone: %s) it is %s',
      async (hasNoMicrophone, status, reason) => {
        let refuse;
        TwilioVoiceClient.addProcessors.mockReturnValue(
          new Promise((_, reject) => {
            refuse = reject;
          })
        );
        await session.start();
        session.stop();
        refuse(Object.assign(new Error('No'), { hasNoMicrophone }));
        await vi.advanceTimersByTimeAsync(0);
        expect([store.status, store.reason]).toEqual([status, reason]);
        expect(graph.close).toHaveBeenCalled();
      }
    );

    it('knows of a microphone that comes in the end', async () => {
      TwilioVoiceClient.addProcessors.mockRejectedValue(
        Object.assign(new Error('No'), { hasNoMicrophone: true })
      );
      await session.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(store.reason).toBe('microphone');
      const [[processors]] = TwilioVoiceClient.addProcessors.mock.calls;
      processors.onMicrophone();
      expect([store.status, store.reason]).toEqual(['stopped', 'failed']);
    });

    it('does not open without the sound of both', async () => {
      await start();
      graph.isConnected.mockReturnValue(false);
      session.answer('yes');
      tell({ type: 'state', state: 'open' });
      hear(5000);
      expect(store.status).toBe('asking');
      hear(80);
      expect([store.status, store.reason]).toEqual(['stopped', 'failed']);
      expect(graph.mix).not.toHaveBeenCalled();
    });
  });

  // The half of a word or of a number is translated as another one.
  describe('the agent goes from a pause on', () => {
    const agentSays = ms => hear(ms, { agent: LOUD });
    const breakLine = () => line.handlers.onLost('failed', true);
    const comesBack = () => ready('open', { session: 'two' });
    const isInterpreted = () => graph.mix.mock.calls.at(-1)?.[0].agent[1] === 1;
    // How each way of beginning gets to the moment when the interpreter is there.
    const WAYS = {
      async 'after the yes'() {
        await start();
        agentSays(400);
        session.answer('yes');
        tell({ type: 'state', state: 'open' });
      },
      async 'after a break'() {
        await open();
        breakLine();
        agentSays(400);
        comesBack();
      },
      async 'with the key'() {
        await open();
        session.toggle();
        agentSays(400);
        session.toggle();
      },
      async 'when the agent tries again'() {
        await open();
        line.handlers.onLost('busy', false);
        await session.start();
        agentSays(400);
        comesBack();
      },
      // The yes was given to somebody else, before the call came here.
      async 'in a call that has the yes'() {
        await session.start();
        agentSays(400);
        comesBack();
      },
      async 'when the microphone was not there yet'() {
        graph.isConnected.mockReturnValue(false);
        await session.start();
        comesBack();
        hear(400);
        graph.isConnected.mockReturnValue(true);
      },
    };
    const ways = Object.entries(WAYS);

    it.each(ways)('%s', async (_, act) => {
      await act();
      // A quiet moment inside a word.
      hear(40);
      agentSays(400);
      hear(280);
      agentSays(40);
      expect(isInterpreted()).toBe(false);
      expect(store.isPauseNeeded).toBe(true);
      hear(280);
      expect(isInterpreted()).toBe(false);

      hear(40);
      expect([isInterpreted(), store.status]).toEqual([true, 'open']);
      expect(store.isPauseNeeded).toBe(false);
      expect(store.isToRepeat).toBe(true);
      // The next digits of a code, after a pause like that one.
      agentSays(400);
      hear(600);
      agentSays(400);
      expect(line.sounds).toEqual([]);
      hear(LONG_PAUSE);
      agentSays(400);
      expect(lanes()).toEqual(Array(10).fill('agent'));
    });

    it.each(ways)('%s, with no pause at all', async (_, act) => {
      await act();
      // A television, or somebody who does not stop.
      agentSays(5000);
      expect(isInterpreted()).toBe(false);
      agentSays(120);
      expect([isInterpreted(), store.status]).toEqual([true, 'open']);
      // What was going on is not translated from the middle.
      expect(store.isToRepeat).toBe(true);
      hear(400, { agent: LOUD, customer: LOUD });
      expect(lanes()).toEqual(Array(10).fill('customer'));

      hear(LONG_PAUSE);
      agentSays(400);
      expect(lanes().filter(lane => lane === 'agent')).toHaveLength(10);
    });

    it('takes no quiet moment for a pause when it has waited enough', async () => {
      await WAYS['after a break']();
      agentSays(4920);
      hear(200);
      expect(store.status).toBe('open');
      agentSays(400);
      expect(line.sounds).toEqual([]);
    });

    it('at once after a break when nothing was cut', async () => {
      await open();
      breakLine();
      hear(400);
      comesBack();
      hear(PAUSE);
      agentSays(400);
      expect(lanes()).toEqual(Array(10).fill('agent'));
      expect(store.isToRepeat).toBe(false);
    });

    describe('when they have been told to say it again', () => {
      // Quiet all the time, and the customer had not heard them.
      const isTold = async () => {
        await open();
        agentSays(400);
        breakLine();
        hear(1000);
        comesBack();
        hear(PAUSE);
        expect([store.status, store.isToRepeat]).toEqual(['open', true]);
        line.sounds.length = 0;
      };

      it('not before they can have read it', async () => {
        await isTold();
        hear(600);
        agentSays(400);
        expect(line.sounds).toEqual([]);
      });

      it('whole, when they begin after that', async () => {
        await isTold();
        hear(LONG_PAUSE);
        agentSays(400);
        expect(lanes()).toEqual(Array(10).fill('agent'));
      });

      it('at most five seconds later, if they never stop', async () => {
        await isTold();
        agentSays(5000);
        expect(line.sounds).toEqual([]);
        agentSays(200);
        expect(lanes()).toContain('agent');
      });

      it('at once if it was with the microphone off', async () => {
        await open();
        agentSays(400);
        breakLine();
        TwilioVoiceClient.setMuted(true);
        comesBack();
        hear(2000);
        line.sounds.length = 0;
        TwilioVoiceClient.setMuted(false);
        hear(40);
        agentSays(400);
        expect(lanes()).toEqual(Array(10).fill('agent'));
      });
    });

    it('does not leave the agent without a voice because of a television', async () => {
      await WAYS['after a break']();
      agentSays(5120);
      expect(store.isToRepeat).toBe(true);
      agentSays(2960);
      expect(line.sounds).toEqual([]);
      vi.advanceTimersByTime(4900);
      agentSays(400);
      expect(lanes()).toContain('agent');
      // And they know that it has to be said from the beginning.
      expect(store.isToRepeat).toBe(true);
    });

    it('does not say that they stopped when nobody had heard them', async () => {
      await WAYS['after a break']();
      hear(280);
      hear(40, { customer: LOUD });
      hear(2000);
      expect(store.status).toBe('open');
      expect(sent('quiet')).toEqual([]);
      expect(line.sounds).toEqual([]);
    });

    it('does not wait longer because the key is pressed again', async () => {
      await WAYS['with the key']();
      agentSays(3000);
      session.toggle();
      agentSays(2120);
      expect([isInterpreted(), store.status]).toEqual([true, 'open']);
    });

    describe('when the microphone comes back', () => {
      beforeEach(open);

      it('not from the middle of what they were saying', () => {
        TwilioVoiceClient.setMuted(true);
        agentSays(400);
        TwilioVoiceClient.setMuted(false);
        line.sent.length = 0;
        agentSays(200);
        hear(40);
        agentSays(200);
        expect(line.sounds).toEqual([]);
        expect(store.voice).toBeNull();
        expect(store.isToRepeat).toBe(true);

        hear(LONG_PAUSE);
        expect(sent('quiet')).toEqual([]);
        agentSays(400);
        expect(lanes()).toEqual(Array(10).fill('agent'));
      });

      // What they say then is usually for somebody else.
      describe('after they said something with it off', () => {
        const saysMuted = ms => {
          TwilioVoiceClient.setMuted(true);
          agentSays(ms);
          hear(PAUSE);
          TwilioVoiceClient.setMuted(false);
          line.sounds.length = 0;
          hear(40);
          agentSays(400);
        };

        it('not if it was one more digit of a code', () => {
          agentSays(400);
          hear(600);
          saysMuted(280);
          expect(line.sounds).toEqual([]);
          expect(store.isToRepeat).toBe(true);
        });

        it.each([
          ['what they were saying was over', 1000, 2000],
          ['it was a click', 200, 80],
        ])('at once if %s', (_, quiet, ms) => {
          agentSays(400);
          hear(quiet);
          saysMuted(ms);
          expect(lanes()).toEqual(Array(10).fill('agent'));
          expect(store.isToRepeat).toBe(false);
        });

        it('at once if there was a long pause in it', () => {
          agentSays(400);
          TwilioVoiceClient.setMuted(true);
          agentSays(400);
          hear(1000);
          agentSays(400);
          hear(PAUSE);
          TwilioVoiceClient.setMuted(false);
          line.sounds.length = 0;
          hear(40);
          agentSays(400);
          expect(lanes()).toEqual(Array(10).fill('agent'));
          expect(store.isToRepeat).toBe(false);
        });
      });

      it('at once when they were quiet', () => {
        TwilioVoiceClient.setMuted(true);
        hear(400);
        TwilioVoiceClient.setMuted(false);
        hear(40);
        agentSays(400);
        expect(lanes()).toEqual(Array(10).fill('agent'));
        expect(store.isToRepeat).toBe(false);
      });

      it('also after the headset is unplugged', () => {
        agentSays(400);
        expect(lanes()).toHaveLength(10);
        graph.isConnected.mockReturnValue(false);
        hear(400);
        graph.isConnected.mockReturnValue(true);
        line.sounds.length = 0;
        expect(store.isToRepeat).toBe(true);
        hear(40);
        agentSays(200);
        expect(line.sounds).toEqual([]);
        hear(LONG_PAUSE);
        agentSays(40);
        expect(lanes()).toEqual(['agent']);
      });

      it('also when it was unplugged between two words', () => {
        agentSays(400);
        hear(600);
        graph.isConnected.mockReturnValue(false);
        hear(200);
        graph.isConnected.mockReturnValue(true);
        line.sounds.length = 0;
        hear(PAUSE);
        agentSays(400);
        expect(line.sounds).toEqual([]);
        expect(store.isToRepeat).toBe(true);
      });
    });

    describe('and says again what broke in the middle', () => {
      const text = (id, more) =>
        tell({
          type: 'text',
          id,
          lane: id[0] === 'a' ? 'agent' : 'customer',
          part: 'said',
          text: 'Son quince',
          settled: false,
          ...more,
        });
      const comeBack = () => {
        breakLine();
        comesBack();
        hear(PAUSE);
        expect([store.status, store.isBack]).toEqual(['open', true]);
      };
      beforeEach(open);

      it('while they were speaking', () => {
        agentSays(400);
        comeBack();
        expect(store.isToRepeat).toBe(true);
        expect(store.isCustomerUnclear).toBe(false);

        vi.advanceTimersByTime(5000);
        expect(store.isToRepeat).toBe(false);
      });

      it('while the customer was still hearing it', () => {
        text('a1', { settled: true });
        comeBack();
        expect(store.isToRepeat).toBe(true);

        // Once: the next time there is nothing of theirs in half.
        hear(LONG_PAUSE);
        vi.advanceTimersByTime(5000);
        comeBack();
        expect(store.isToRepeat).toBe(false);
      });

      it.each(['agent', 'customer'])(
        'when it was not written yet: %s',
        lane => {
          const asked = () => [store.isToRepeat, store.isCustomerUnclear];
          hear(400, { [lane]: LOUD });
          hear(1000);
          comeBack();
          expect(asked()).toEqual([lane === 'agent', lane === 'customer']);
        }
      );

      it.each([
        ['just before the line went dead', 3200, true],
        ['long before, and nothing came of it', 6200, false],
      ])('when they said one word %s', (_, ms, isAsked) => {
        agentSays(240);
        hear(ms);
        comeBack();
        expect(store.isToRepeat).toBe(isAsked);
      });

      it.each([
        ['key', () => [session.toggle(), session.toggle()]],
        ['line', () => [breakLine(), comesBack()]],
      ])(
        'when they said it with the voice of another sentence going: %s',
        (_, cutIt) => {
          const from = at;
          hear(200);
          agentSays(240);
          text('a1', { settled: true });
          sound.onPlayed({ lane: 'agent', n: 1, from, to: at, isCut: false });
          hear(600);
          cutIt();
          hear(PAUSE);
          expect([store.status, store.isToRepeat]).toEqual(['open', true]);
        }
      );

      it('when they only spoke while it was broken', () => {
        breakLine();
        agentSays(1000);
        hear(1000);
        comesBack();
        hear(PAUSE);
        expect(store.isToRepeat).toBe(true);
      });

      it.each([
        ['one short word', 240, true],
        ['a click', 120, false],
      ])('when what they said meanwhile was %s: %s ms', (_, ms, isAsked) => {
        breakLine();
        agentSays(ms);
        comeBack();
        expect(store.isToRepeat).toBe(isAsked);
      });

      it('when it breaks again before it is back', () => {
        agentSays(400);
        breakLine();
        comeBack();
        expect(store.isToRepeat).toBe(true);
      });

      it('when it is the agent who turns it on again', async () => {
        agentSays(400);
        line.handlers.onLost('failed', false);
        await session.start();
        comesBack();
        hear(PAUSE);
        expect([store.status, store.isToRepeat]).toEqual(['open', true]);
      });

      it('when it is the sound of the page that fails', async () => {
        agentSays(400);
        sound.onBroken({ isSilent: false });
        expect(store.status).toBe('stopped');
        await session.start();
        comesBack();
        hear(PAUSE);
        expect([store.status, store.isToRepeat]).toEqual(['open', true]);
      });

      it('when the key was pressed twice between two of their words', () => {
        agentSays(400);
        hear(PAUSE);
        line.sounds.length = 0;
        session.toggle();
        session.toggle();
        hear(200);
        agentSays(400);
        expect([store.status, store.isToRepeat]).toEqual(['open', true]);
        expect(line.sounds).toEqual([]);
      });

      it('when they were asked for it and pressed the key', () => {
        TwilioVoiceClient.setMuted(true);
        TwilioVoiceClient.setMuted(false);
        agentSays(400);
        session.toggle();
        vi.advanceTimersByTime(5000);
        hear(2000);
        session.toggle();
        hear(200);
        agentSays(400);
        expect([store.status, store.isToRepeat]).toEqual(['open', true]);
        expect(line.sounds).toEqual([]);
      });

      it('when the microphone came back while it was broken', () => {
        agentSays(400);
        whole('a1', 'Son quince días', 'It is fifteen days');
        hear(440);
        TwilioVoiceClient.setMuted(true);
        breakLine();
        TwilioVoiceClient.setMuted(false);
        agentSays(400);
        hear(1000);
        comeBack();
        expect(store.isToRepeat).toBe(true);
      });

      it('when the key cut what the customer was saying', () => {
        hear(400, { customer: LOUD });
        session.toggle();
        hear(1000);
        session.toggle();
        hear(40);
        expect([store.isToRepeat, store.isCustomerUnclear]).toEqual([
          false,
          true,
        ]);
      });

      it('together with what the customer was saying', () => {
        text('a1', { settled: true });
        hear(400, { customer: LOUD });
        comeBack();
        expect([store.isToRepeat, store.isCustomerUnclear]).toEqual([
          true,
          true,
        ]);
      });

      it('but not what the customer had heard', () => {
        agentSays(400);
        whole('a1', 'Son quince días', 'It is fifteen days');
        hear(1000);
        comeBack();
        expect(store.isToRepeat).toBe(false);
      });

      it('nor what ended without a voice', () => {
        text('a1', { settled: true });
        agentSays(80);
        hear(1000);
        tell({ type: 'voice', id: 'a1', lane: 'agent', ms: 0, cut: true });
        comeBack();
        expect(store.isToRepeat).toBe(false);
      });

      it('nor what they said with the microphone off', () => {
        breakLine();
        TwilioVoiceClient.setMuted(true);
        agentSays(1000);
        comesBack();
        hear(PAUSE);
        expect([store.status, store.isToRepeat]).toEqual(['open', false]);
      });

      it('nor what they have already been asked for', () => {
        TwilioVoiceClient.setMuted(true);
        TwilioVoiceClient.setMuted(false);
        agentSays(400);
        expect(store.isToRepeat).toBe(true);
        hear(LONG_PAUSE);
        vi.advanceTimersByTime(5000);
        session.toggle();
        session.toggle();
        hear(PAUSE);
        expect([store.status, store.isToRepeat]).toEqual(['open', false]);
      });

      it('nor what was nothing', () => {
        agentSays(80);
        text('a1');
        hear(1000);
        tell({ type: 'drop', id: 'a1' });
        comeBack();
        expect(store.isToRepeat).toBe(false);
      });

      it('nor the recording of the page', async () => {
        await session.askAgain();
        comeBack();
        expect(store.isToRepeat).toBe(false);
      });

      it('nor after turning it off', async () => {
        agentSays(400);
        breakLine();
        session.stop();
        await session.start();
        comesBack();
        hear(PAUSE);
        expect([store.status, store.isToRepeat]).toEqual(['open', false]);
      });
    });

    it('has the customer say again what it began in the middle of', async () => {
      await open();
      session.toggle();
      hear(1000, { customer: LOUD });
      session.toggle();
      hear(40, { customer: LOUD });
      expect([store.status, store.isCustomerUnclear]).toEqual(['open', true]);
    });

    it('asks nothing of a customer who is ending a yes', async () => {
      await start();
      session.answer('yes');
      tell({ type: 'state', state: 'open' });
      hear(PAUSE, { customer: LOUD });
      expect([store.status, store.isCustomerUnclear]).toEqual(['open', false]);
    });
  });

  describe('off and on in the same call', () => {
    it('uses the same sound, and does not touch the microphone', async () => {
      await open();
      session.stop();
      expect(done).toEqual([['mix', NORMAL]]);
      expect(line.isClosed).toBe(true);
      expect(store.status).toBe('off');

      await session.start();
      ready('open', { as: 'man' });
      hear(400);
      expect(createGraph).toHaveBeenCalledOnce();
      expect(TwilioVoiceClient.addProcessors).toHaveBeenCalledOnce();
      expect(store.status).toBe('open');
      expect(sent('voice')).toEqual([{ type: 'voice', on: true }]);
    });

    it('speaks as the service says until the agent chooses', async () => {
      await open();
      expect(store.speaksAs).toBeUndefined();
      ready('open', { as: 'man' });
      expect(store.speaksAs).toBe('man');
      expect(sent('voice').at(-1)).toEqual({ type: 'voice', on: true });

      session.speakAs('woman');
      expect(store.speaksAs).toBe('woman');
      const chosen = { type: 'voice', on: true, as: 'woman' };
      expect(sent('voice').at(-1)).toEqual(chosen);
      // The service that it comes back to may not know it yet.
      ready('open', { as: 'man' });
      expect(store.speaksAs).toBe('woman');
      expect(sent('voice').at(-1)).toEqual(chosen);
    });

    it('is off when it was turned off before it began', async () => {
      const starting = session.start();
      session.stop();
      line.isOpen = false;
      await starting;
      expect(line.isOpen).toBe(false);
      expect(store.status).toBe('off');
    });
  });

  describe('when the call ends', () => {
    it('waits for a microphone that was still coming, and lets it go', async () => {
      let give;
      TwilioVoiceClient.addProcessors.mockReturnValue(
        new Promise(resolve => {
          give = resolve;
        })
      );
      await session.start();
      const closing = session.close();
      await vi.advanceTimersByTimeAsync(0);
      expect(line.isClosed).toBe(true);
      expect(store.callSid).toBeNull();
      expect(TwilioVoiceClient.releaseProcessors).not.toHaveBeenCalled();

      give();
      await closing;
      expect(TwilioVoiceClient.releaseProcessors).toHaveBeenCalled();
      expect(graph.close).toHaveBeenCalled();
    });

    it('closes a sound that was still being made', async () => {
      let give;
      createGraph.mockReturnValue(
        new Promise(resolve => {
          give = () => resolve(graph);
        })
      );
      const starting = session.start();
      await vi.advanceTimersByTimeAsync(0);
      const closing = session.close();
      give();
      await Promise.all([starting, closing]);
      expect(graph.close).toHaveBeenCalled();
      expect(TwilioVoiceClient.addProcessors).not.toHaveBeenCalled();
    });
  });
});
