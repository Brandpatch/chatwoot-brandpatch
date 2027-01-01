import {
  decodeFrame,
  decodeSound,
  encodeFrame,
  encodeSound,
  FRAME_SAMPLES,
} from '../frames';

const toWhole = sample => Math.round(sample * 32768);

describe('the sound of the interpreter', () => {
  it.each([
    [0, 0xff, 0],
    [100, 0xf2, 104],
    [-100, 0x72, -104],
    [1000, 0xce, 988],
    [-1000, 0x4e, -988],
    [8000, 0xa0, 7932],
    [-8000, 0x20, -7932],
    [32767, 0x80, 32124],
    [-32768, 0x00, -32124],
  ])('writes %i as the byte %i, which is read as %i', (sample, byte, read) => {
    const bytes = encodeSound(Float32Array.of(sample / 32767));

    expect([...bytes]).toEqual([byte]);
    expect([...decodeSound(bytes)].map(toWhole)).toEqual([read]);
  });

  it('stays inside of what fits', () => {
    expect([...encodeSound(Float32Array.of(3, -3))]).toEqual([0x80, 0x00]);
  });

  it('says who speaks and when it began', () => {
    const samples = new Float32Array(FRAME_SAMPLES);
    const message = encodeFrame({ lane: 'customer', at: 0x01020304, samples });

    expect(message.byteLength).toBe(968);
    expect([...new Uint8Array(message, 0, 9)]).toEqual([
      2, 0, 0, 0, 1, 2, 3, 4, 0xff,
    ]);
    expect(
      new Uint8Array(encodeFrame({ lane: 'agent', at: 0, samples }))[0]
    ).toBe(1);
  });

  it('reads whose voice it is and the number of the piece', () => {
    const message = Uint8Array.of(1, 0, 1, 2, 0, 0, 0, 0, 0x80, 0xff).buffer;
    const { lane, n, samples } = decodeFrame(message);

    expect([lane, n]).toEqual(['agent', 258]);
    expect([...samples].map(toWhole)).toEqual([32124, 0]);
  });

  it('leaves out what is of nobody', () => {
    expect(decodeFrame(new ArrayBuffer(3))).toBeNull();
    expect(decodeFrame(Uint8Array.of(7, 0, 0, 1, 0, 0, 0, 0, 1).buffer)).toBe(
      null
    );
  });
});
