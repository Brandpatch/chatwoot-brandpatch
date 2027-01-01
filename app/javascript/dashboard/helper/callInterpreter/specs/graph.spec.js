import { createGraph } from '../graph';

// The sound of the browser, false: it keeps what is joined to what, and the volumes.
class FakeNode {
  constructor(kind) {
    this.kind = kind;
    this.to = new Set();
    this.gain = {
      value: 1,
      cancelScheduledValues: () => {},
      setValueAtTime: () => {},
      linearRampToValueAtTime: value => {
        this.gain.value = value;
      },
    };
  }

  connect(node) {
    this.to.add(node);
    return node;
  }

  disconnect(node) {
    if (node) this.to.delete(node);
    else this.to.clear();
  }
}

describe('createGraph', () => {
  let context;
  let worklet;
  let handlers;
  let isRefused;
  let options;

  function FakeStream(tracks = []) {
    this.tracks = tracks;
    this.getAudioTracks = () => tracks;
  }
  const streamOf = name => {
    const track = { name, clone: () => ({ name, isClone: true }) };
    return new FakeStream([track]);
  };

  // How loud each voice is in what the phone is given.
  const volumesIn = output => {
    const into = [...context.nodes].filter(node => node.to.has(output));
    return into.map(({ gain }) => gain.value);
  };
  const outputOf = stream => context.nodes.find(node => node.stream === stream);

  beforeEach(() => {
    vi.useFakeTimers();
    isRefused = false;
    vi.stubGlobal('MediaStream', FakeStream);
    vi.stubGlobal('Audio', function Audio() {
      this.play = async () => {};
    });
    vi.stubGlobal('AudioContext', function AudioContext(wanted) {
      const nodes = [];
      const make = (kind, more) => {
        const node = Object.assign(new FakeNode(kind), more);
        nodes.push(node);
        return node;
      };
      context = this;
      Object.assign(this, {
        wanted,
        nodes,
        state: 'running',
        currentTime: 2,
        destination: new FakeNode('speakers'),
        audioWorklet: { addModule: vi.fn(async () => {}) },
        resume: vi.fn(async () => {}),
        close: vi.fn(() => {
          this.state = 'closed';
        }),
        createGain: () => make('gain'),
        createMediaStreamSource: stream => {
          if (isRefused) throw new Error('NotSupportedError');
          return make('source', { from: stream });
        },
        createMediaStreamDestination: () =>
          make('output', { stream: new FakeStream() }),
      });
    });
    vi.stubGlobal(
      'AudioWorkletNode',
      function AudioWorkletNode(_context, name, wanted) {
        worklet = new FakeNode(name);
        worklet.port = { postMessage: vi.fn() };
        options = wanted;
        return worklet;
      }
    );
    URL.createObjectURL = vi.fn(() => 'blob:one');
    URL.revokeObjectURL = vi.fn();
    handlers = { onBlock: vi.fn(), onPlayed: vi.fn(), onBroken: vi.fn() };
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });

  const block = () =>
    worklet.port.onmessage({
      data: {
        type: 'block',
        at: 1.5,
        lanes: [
          { samples: [], heard: 0.1, played: 0, piece: null, left: 0 },
          { samples: [], heard: 0, played: 1, piece: 7, left: 2 },
        ],
      },
    });

  it('is of one channel, at the pace of the interpreter', async () => {
    await createGraph(handlers);
    expect(context.wanted).toEqual({ sampleRate: 24000 });
    expect(options).toMatchObject({
      numberOfInputs: 2,
      numberOfOutputs: 2,
      channelCount: 1,
      channelCountMode: 'explicit',
    });
  });

  it('closes the context when it cannot be loaded', async () => {
    vi.stubGlobal('AudioWorkletNode', function Broken() {
      throw new Error('No worklet');
    });
    await expect(createGraph(handlers)).rejects.toThrow('No worklet');
    expect(context.close).toHaveBeenCalled();
  });

  it('gives the people as they are until it is told otherwise', async () => {
    const graph = await createGraph(handlers);
    expect(graph.isConnected()).toBe(false);
    const toCustomer = outputOf(
      await graph.microphone.createProcessedStream(streamOf('microphone'))
    );
    const toAgent = outputOf(
      await graph.customer.createProcessedStream(streamOf('customer'))
    );
    expect(graph.isConnected()).toBe(true);
    expect(volumesIn(toCustomer)).toEqual([1, 0]);
    expect(volumesIn(toAgent)).toEqual([1, 0]);

    graph.mix({ agent: [0, 1], customer: [0.16, 1] });
    expect(volumesIn(toCustomer)).toEqual([0, 1]);
    expect(volumesIn(toAgent)).toEqual([0.16, 1]);
  });

  it('keeps the volumes when another headset is plugged in', async () => {
    const graph = await createGraph(handlers);
    const before = await graph.microphone.createProcessedStream(
      streamOf('one')
    );
    graph.mix({ agent: [0, 1], customer: [1, 0] });
    await graph.microphone.destroyProcessedStream(before);
    expect(volumesIn(outputOf(before))).toEqual([]);

    const after = await graph.microphone.createProcessedStream(streamOf('two'));
    expect(volumesIn(outputOf(after))).toEqual([0, 1]);
  });

  it('gives a copy of the voice when it cannot take it', async () => {
    const graph = await createGraph(handlers);
    isRefused = true;
    const { tracks } = await graph.microphone.createProcessedStream(
      streamOf('microphone')
    );
    expect(tracks).toEqual([{ name: 'microphone', isClone: true }]);
    expect(handlers.onBroken).toHaveBeenCalledWith({ isSilent: false });
  });

  it('says how loud each side is', async () => {
    await createGraph(handlers);
    block();
    expect(handlers.onBlock).toHaveBeenCalledWith({
      at: 1500,
      agent: {
        samples: [],
        level: expect.closeTo(-20),
        playedLevel: -100,
        piece: null,
        left: 0,
      },
      customer: {
        samples: [],
        level: -100,
        playedLevel: 0,
        piece: 7,
        left: 2,
      },
    });
  });

  it('says when each piece was heard', async () => {
    await createGraph(handlers);
    const tell = data =>
      worklet.port.onmessage({ data: { type: 'played', ...data } });
    tell({ lane: 'agent', n: 1, from: 1.5, to: 2, isCut: false });
    tell({ lane: 'agent', n: 2, isCut: true });
    expect(handlers.onPlayed.mock.calls).toEqual([
      [{ lane: 'agent', n: 1, from: 1500, to: 2000, isCut: false }],
      [{ lane: 'agent', n: 2, isCut: true }],
    ]);
  });

  it('plays a sound of the page to one side', async () => {
    const graph = await createGraph(handlers);
    const samples = new Float32Array(3);
    context.decodeAudioData = vi.fn(async () => ({
      getChannelData: () => samples,
    }));
    const file = { ok: true, arrayBuffer: async () => 'bytes' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => file)
    );

    expect(await graph.load('/one.mp3')).toBe(samples);
    expect(context.decodeAudioData).toHaveBeenCalledWith('bytes');
    graph.add('agent', 'r1', samples);
    expect(worklet.port.postMessage).toHaveBeenCalledWith({
      type: 'add',
      lane: 'agent',
      n: 'r1',
      samples,
    });

    file.ok = false;
    await expect(graph.load('/one.mp3')).rejects.toThrow('No sound');
  });

  it('knows once that the sound of the browser stopped', async () => {
    await createGraph(handlers);
    for (let turn = 0; turn < 20; turn += 1) {
      vi.advanceTimersByTime(250);
      block();
    }
    expect(handlers.onBroken).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1250);
    expect(handlers.onBroken).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(handlers.onBroken.mock.calls).toEqual([[{ isSilent: true }]]);
  });

  it('wakes the sound up when the browser puts it to sleep', async () => {
    await createGraph(handlers);
    context.state = 'suspended';
    vi.advanceTimersByTime(250);
    expect(context.resume).toHaveBeenCalledTimes(2);
  });

  it('knows that the processor failed', async () => {
    await createGraph(handlers);
    worklet.onprocessorerror();
    expect(handlers.onBroken).toHaveBeenCalledWith({ isSilent: false });
  });

  it('says nothing more once it is closed', async () => {
    const graph = await createGraph(handlers);
    graph.close();
    vi.advanceTimersByTime(60000);
    worklet.onprocessorerror();
    expect(handlers.onBroken).not.toHaveBeenCalled();
    expect(context.close).toHaveBeenCalledOnce();
  });
});
