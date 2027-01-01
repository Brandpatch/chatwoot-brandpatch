// [brandpatch] The sound that goes to the interpreter of a call and comes back: one
// channel, 24,000 samples a second, in µ-law, which is half of what the line would
// carry otherwise. Each message is a header of eight bytes and the sound.

export const RATE = 24000;
export const FRAME_SAMPLES = 960;
export const FRAME_MS = 40;

const HEADER_BYTES = 8;
const LANE_CODES = { agent: 1, customer: 2 };

const LOUDEST = 32767;
const CLIP = 32635;
const BIAS = 0x84;

const toUlaw = sample => {
  const value = Math.max(-CLIP, Math.min(CLIP, Math.trunc(sample)));
  const sign = value < 0 ? 0x80 : 0;
  const magnitude = Math.abs(value) + BIAS;
  const exponent = 24 - Math.clz32(magnitude);
  const mantissa = Math.floor(magnitude / 2 ** (exponent + 3)) % 16;
  return 255 - (sign + exponent * 16 + mantissa);
};

const fromUlaw = byte => {
  const value = 255 - byte;
  const magnitude =
    ((value % 16) * 8 + BIAS) * 2 ** (Math.floor(value / 16) % 8) - BIAS;
  return value >= 0x80 ? 0 - magnitude : magnitude;
};

const LINEAR = Float32Array.from(
  { length: 256 },
  (_, byte) => fromUlaw(byte) / (LOUDEST + 1)
);

export const encodeSound = samples =>
  Uint8Array.from(samples, sample => toUlaw(Math.round(sample * LOUDEST)));

export const decodeSound = bytes =>
  Float32Array.from(bytes, byte => LINEAR[byte]);

/**
 * @param {Object} frame
 * @param {string} frame.lane - Who speaks: `agent` or `customer`.
 * @param {number} frame.at - When its first sample was heard, in milliseconds.
 * @param {Float32Array} frame.samples
 * @returns {ArrayBuffer}
 */
export const encodeFrame = ({ lane, at, samples }) => {
  const message = new Uint8Array(HEADER_BYTES + samples.length);
  message[0] = LANE_CODES[lane];
  new DataView(message.buffer).setUint32(4, at);
  message.set(encodeSound(samples), HEADER_BYTES);
  return message.buffer;
};

/**
 * @param {ArrayBuffer} message
 * @returns {{ lane: string, n: number, samples: Float32Array } | null} `n`: the
 *   number of the piece. Nothing when it is of nobody.
 */
export const decodeFrame = message => {
  if (message.byteLength < HEADER_BYTES) return null;
  const view = new DataView(message);
  const lane = Object.keys(LANE_CODES).find(
    name => LANE_CODES[name] === view.getUint8(0)
  );
  if (!lane) return null;
  return {
    lane,
    n: view.getUint16(2),
    samples: decodeSound(new Uint8Array(message, HEADER_BYTES)),
  };
};
