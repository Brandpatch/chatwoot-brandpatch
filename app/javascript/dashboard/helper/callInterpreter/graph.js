// [brandpatch] The sound of a call with an interpreter. Each side is the voice of
// the person as it is and the one of the interpreter, with a volume for each. The
// person never goes through anything that can fail: going back to the normal
// voices is moving two volumes.
import { RATE } from './frames';
import worklet from './worklet.js?raw';

const LANES = ['agent', 'customer'];
// A volume that jumps is heard as a click.
const FADE = 0.015;
const PULSE = 250;
// Without blocks for so many turns the sound of the browser has stopped.
const MOST_MISSED = 6;

const toDb = loudness => 20 * Math.log10(Math.max(loudness, 1e-5));

const load = async context => {
  await context.resume();
  const url = URL.createObjectURL(
    new Blob([worklet], { type: 'text/javascript' })
  );
  try {
    await context.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  return new AudioWorkletNode(context, 'call-interpreter', {
    numberOfInputs: 2,
    numberOfOutputs: 2,
    outputChannelCount: [1, 1],
    channelCount: 1,
    channelCountMode: 'explicit',
  });
};

const fade = (context, { gain }, volume) => {
  const { currentTime } = context;
  gain.cancelScheduledValues(currentTime);
  gain.setValueAtTime(gain.value, currentTime);
  gain.linearRampToValueAtTime(volume, currentTime + FADE);
};

/**
 * One side of the call: a processor for the SDK of the phone, which gives the sound
 * as it is and plays what it is given. The SDK makes it again when a headset is
 * plugged in or out, and the volumes stay as they were.
 */
const createSide = ({ context, node, index, onBroken }) => {
  const person = context.createGain();
  const interpreter = context.createGain();
  interpreter.gain.value = 0;
  node.connect(interpreter, index);
  const made = new Map();

  const make = stream => {
    const source = context.createMediaStreamSource(stream);
    const output = context.createMediaStreamDestination();
    source.connect(person);
    source.connect(node, 0, index);
    person.connect(output);
    interpreter.connect(output);
    // Chrome gives the graph only silence from a call that no element plays.
    const keeper = new Audio();
    keeper.muted = true;
    keeper.srcObject = stream;
    keeper.play()?.catch(() => {});
    made.set(output.stream, { source, output, keeper });
    return output.stream;
  };

  return {
    person,
    interpreter,
    isConnected: () => made.size > 0,
    processor: {
      // It never rejects: the SDK would leave the agent without a microphone.
      async createProcessedStream(stream) {
        try {
          return make(stream);
        } catch {
          onBroken({ isSilent: false });
          // Not the same tracks: the SDK stops the ones that it is given back.
          return new MediaStream(
            stream.getAudioTracks().map(track => track.clone())
          );
        }
      },
      async destroyProcessedStream(stream) {
        const parts = made.get(stream);
        if (!parts) return;
        made.delete(stream);
        parts.source.disconnect();
        person.disconnect(parts.output);
        interpreter.disconnect(parts.output);
        parts.keeper.srcObject = null;
      },
    },
  };
};

/**
 * @param {Object} handlers
 * @param {Function} handlers.onBlock - Every 40 ms: `{ at, agent, customer }`, each
 *   one with its `samples`, how loud they are (`level`), how loud was what we were
 *   playing to that side (`playedLevel`), of which `piece`, or null, and what is
 *   `left` to say there, in seconds.
 * @param {Function} handlers.onPlayed - `{ lane, n, from, to, isCut }`: one piece.
 *   Without the times when none of it was heard.
 * @param {Function} handlers.onBroken - It cannot interpret any more. With
 *   `isSilent`, the voices of the people do not go through here either.
 */
export const createGraph = async ({ onBlock, onPlayed, onBroken }) => {
  const context = new AudioContext({ sampleRate: RATE });
  let node;
  try {
    node = await load(context);
  } catch (error) {
    context.close();
    throw error;
  }

  let isOver = false;
  let missed = 0;
  let pulse = null;
  const close = () => {
    isOver = true;
    clearInterval(pulse);
    node.port.onmessage = null;
    if (context.state !== 'closed') context.close();
  };
  const fail = problem => {
    if (isOver) return;
    isOver = true;
    onBroken(problem);
  };

  const sides = Object.fromEntries(
    LANES.map((lane, index) => [
      lane,
      createSide({ context, node, index, onBroken: fail }),
    ])
  );
  // It has to go on also when nothing is plugged in yet: it is the clock.
  const silence = context.createGain();
  silence.gain.value = 0;
  node.connect(silence, 0).connect(context.destination);

  const milliseconds = seconds => Math.round(seconds * 1000);
  node.onprocessorerror = () => fail({ isSilent: false });
  node.port.onmessage = ({ data }) => {
    if (data.type === 'played') {
      const { lane, n, from, to, isCut } = data;
      const times = from !== undefined && {
        from: milliseconds(from),
        to: milliseconds(to),
      };
      onPlayed({ lane, n, isCut, ...times });
      return;
    }
    missed = 0;
    const [agent, customer] = data.lanes.map(
      ({ samples, heard, played, piece, left }) => ({
        samples,
        level: toDb(heard),
        playedLevel: toDb(played),
        piece,
        left,
      })
    );
    onBlock({ at: milliseconds(data.at), agent, customer });
  };
  pulse = setInterval(() => {
    missed += 1;
    if (context.state !== 'running') context.resume().catch(() => {});
    if (missed >= MOST_MISSED) fail({ isSilent: true });
  }, PULSE);

  const post = message => node.port.postMessage(message);

  return {
    microphone: sides.agent.processor,
    customer: sides.customer.processor,
    isConnected: () => LANES.every(lane => sides[lane].isConnected()),
    now: () => milliseconds(context.currentTime),
    /** @param {Object} volumes - `{ agent: [person, interpreter], customer }`. */
    mix(volumes) {
      LANES.forEach(lane => {
        const [person, interpreter] = volumes[lane];
        fade(context, sides[lane].person, person);
        fade(context, sides[lane].interpreter, interpreter);
      });
    },
    say: (lane, n, samples) =>
      samples.length && post({ type: 'say', lane, n, samples }),
    finish: (lane, n) => post({ type: 'finish', lane, n }),
    /** A sound of the page, after what was being said to that side. */
    add: (lane, n, samples) => post({ type: 'add', lane, n, samples }),
    async load(url) {
      const file = await fetch(url);
      if (!file.ok) throw new Error(`No sound: ${file.status}`);
      const sound = await context.decodeAudioData(await file.arrayBuffer());
      return sound.getChannelData(0);
    },
    drop: (lane, n) => post({ type: 'drop', lane, n }),
    hush: lane => post({ type: 'hush', lane }),
    close,
  };
};
