const LATE = { id: '42:1', state: 'late' };
const SOON = { id: '43:1', state: 'soon' };

describe('live assistant sound', () => {
  let tones;
  let audio;
  let taken;

  // Each tab loads the file for itself, and all of them share the locks.
  const openTab = () => {
    vi.resetModules();
    return import('../liveAssistSound');
  };

  beforeEach(() => {
    tones = [];
    taken = new Set();
    const param = {
      setValueAtTime: () => {},
      linearRampToValueAtTime: () => {},
      exponentialRampToValueAtTime: () => {},
    };
    audio = { state: 'running', currentTime: 0, resume: async () => {} };
    vi.stubGlobal('AudioContext', function AudioContext() {
      const node = { connect: target => target };
      return Object.assign(audio, {
        createGain: () => ({ ...node, gain: param }),
        createOscillator: () => {
          const frequency = { value: 0 };
          const start = () => tones.push(frequency.value);
          return { ...node, frequency, start, stop: () => {} };
        },
      });
    });
    vi.stubGlobal('navigator', {
      locks: {
        request: async (name, _options, callback) => {
          if (taken.has(name)) return callback(null);
          taken.add(name);
          return callback({ name });
        },
      },
    });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('has one note for soon and two for late, whatever the clocks', async () => {
    const { ringOnce } = await openTab();
    await ringOnce([SOON]);
    expect(tones).toHaveLength(1);
    await ringOnce([{ ...SOON, id: '44:1' }, LATE]);
    expect(tones).toHaveLength(3);
  });

  it('rings in one tab only', async () => {
    const first = await openTab();
    const second = await openTab();
    await first.ringOnce([LATE]);
    await second.ringOnce([LATE]);
    expect(tones).toHaveLength(2);
  });

  it('does not ring late, nor takes the turn of a tab that can', async () => {
    const { ringOnce } = await openTab();
    audio.state = 'suspended';
    audio.resume = () =>
      new Promise(resolve => {
        setTimeout(resolve, 5000);
      });
    const rung = ringOnce([LATE]);
    await vi.advanceTimersByTimeAsync(5000);
    await rung;
    expect(tones).toEqual([]);
    expect(taken.size).toBe(0);
  });
});
