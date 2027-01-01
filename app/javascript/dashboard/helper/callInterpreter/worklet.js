/* global currentTime, sampleRate */
// [brandpatch] Runs in the thread of the sound, where the page cannot delay it. It
// hears both sides of the call in blocks of 40 ms, and says to each one what the
// interpreter has for it. Input and output 0 are the side of the agent's
// microphone, which the customer hears; 1 is what comes from the customer.
// It is loaded as text, so it imports nothing.

const BLOCK = 960;
const LANES = ['agent', 'customer'];

// What is in the queue before a piece begins, or a late message would cut it.
const HEAD_START = 0.06 * sampleRate;
// Less than this is a silence, about -50 dB.
const FAINT = 0.003;
// The longest pause while there is more to say behind.
const SHORT_PAUSE = 0.08 * sampleRate;

const newBlock = () => ({
  heard: new Float32Array(BLOCK),
  said: 0,
  piece: null,
});

class CallInterpreterProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.filled = 0;
    this.startedAt = 0;
    this.blocks = LANES.map(newBlock);
    this.queues = LANES.map(() => []);
    this.port.onmessage = ({ data }) => {
      const { type, lane, n, samples } = data;
      this[type](LANES.indexOf(lane), n, samples);
    };
  }

  say(lane, n, samples) {
    const queue = this.queues[lane];
    let piece = queue.find(one => one.n === n);
    if (!piece) {
      // They come in order: with the next one, the ones before are whole.
      queue.forEach(one => {
        one.isWhole = true;
      });
      piece = { n, chunks: [], offset: 0, left: 0, pause: 0 };
      queue.push(piece);
    }
    piece.chunks.push(samples);
    piece.left += samples.length;
  }

  // One that the page has whole. What was being said before it may still be coming.
  add(lane, n, samples) {
    const { length: left } = samples;
    const piece = { n, chunks: [samples], offset: 0, left, pause: 0 };
    this.queues[lane].push({ ...piece, isWhole: true });
  }

  finish(lane, n) {
    const piece = this.queues[lane].find(one => one.n === n);
    if (piece) piece.isWhole = true;
  }

  drop(lane, n) {
    const queue = this.queues[lane];
    const index = queue.findIndex(one => one.n === n);
    if (index >= 0) this.tell(lane, queue.splice(index, 1)[0], true);
  }

  hush(lane) {
    this.queues[lane].splice(0).forEach(piece => this.tell(lane, piece, true));
  }

  // Without `from` and `to` when nobody heard any of it.
  tell(lane, { n, from, to }, isCut) {
    this.port.postMessage({
      type: 'played',
      lane: LANES[lane],
      n,
      from,
      to,
      isCut,
    });
  }

  static take(piece) {
    const [chunk] = piece.chunks;
    const sample = chunk[piece.offset];
    piece.offset += 1;
    piece.left -= 1;
    if (piece.offset === chunk.length) {
      piece.chunks.shift();
      piece.offset = 0;
    }
    return sample;
  }

  next(lane, time) {
    const queue = this.queues[lane];
    while (queue.length) {
      const [piece] = queue;
      if (!piece.isGoing && !piece.isWhole && piece.left < HEAD_START) return 0;
      piece.isGoing = true;
      // Before the first word no silence is of any use, and when there is more to
      // say a long one only makes the other person wait.
      const isLate = queue.length > 1;
      while (piece.left) {
        const sample = CallInterpreterProcessor.take(piece);
        if (Math.abs(sample) >= FAINT) {
          piece.from ??= time;
          piece.to = time;
          piece.pause = 0;
          this.blocks[lane].piece = piece.n;
          return sample;
        }
        piece.pause += 1;
        const isPause = piece.from !== undefined;
        if (isPause && (!isLate || piece.pause <= SHORT_PAUSE)) return sample;
      }
      if (!piece.isWhole) {
        // The line is behind: it begins again with something in the queue.
        piece.isGoing = false;
        return 0;
      }
      this.tell(lane, queue.shift(), false);
    }
    return 0;
  }

  send() {
    const { blocks, startedAt } = this;
    const loudness = samples =>
      Math.sqrt(samples.reduce((sum, one) => sum + one * one, 0) / BLOCK);
    this.port.postMessage(
      {
        type: 'block',
        at: startedAt,
        lanes: blocks.map(({ heard, said, piece }, lane) => ({
          samples: heard,
          heard: loudness(heard),
          played: Math.sqrt(said / BLOCK),
          piece,
          left:
            this.queues[lane].reduce((sum, { left }) => sum + left, 0) /
            sampleRate,
        })),
      },
      blocks.map(({ heard }) => heard.buffer)
    );
    this.blocks = LANES.map(newBlock);
    this.filled = 0;
  }

  process(inputs, outputs) {
    const { length } = outputs[0][0];
    for (let index = 0; index < length; index += 1) {
      const time = currentTime + index / sampleRate;
      if (!this.filled) this.startedAt = time;
      for (let lane = 0; lane < LANES.length; lane += 1) {
        const block = this.blocks[lane];
        const sample = this.next(lane, time);
        outputs[lane][0][index] = sample;
        block.said += sample * sample;
        // A side that is not connected yet has no channels.
        block.heard[this.filled] = inputs[lane][0]?.[index] ?? 0;
      }
      this.filled += 1;
      if (this.filled === BLOCK) this.send();
    }
    return true;
  }
}

registerProcessor('call-interpreter', CallInterpreterProcessor);
