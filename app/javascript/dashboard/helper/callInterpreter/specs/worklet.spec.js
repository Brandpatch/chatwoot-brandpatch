// The processor runs alone in the thread of the sound. Here it runs in a scope that
// has what the one of the browser has.
import source from '../worklet.js?raw';

const RATE = 24000;
const LOUD = 0.5;

describe('the processor of the interpreter', () => {
  let processor;
  let scope;
  let posted;

  const load = () => {
    let Processor;
    scope = { sampleRate: RATE, currentTime: 0 };
    posted = [];
    class AudioWorkletProcessor {
      port = { postMessage: message => posted.push(message) };
    }
    // eslint-disable-next-line no-new-func
    new Function(
      'scope',
      'AudioWorkletProcessor',
      'registerProcessor',
      `with (scope) { ${source} }`
    )(scope, AudioWorkletProcessor, (_name, one) => {
      Processor = one;
    });
    processor = new Processor();
  };
  const tell = (type, lane, n, samples) =>
    processor.port.onmessage({ data: { type, lane, n, samples } });
  const sound = (ms, value = LOUD) =>
    new Float32Array((ms * RATE) / 1000).fill(value);
  const say = (lane, n, ms, value) => tell('say', lane, n, sound(ms, value));

  // Lets some time pass. Gives what came out of each side, and what went in.
  const run = (ms, inputs = [[], []]) => {
    const out = [[], []];
    for (let left = (ms * RATE) / 1000; left > 0; left -= 120) {
      const outputs = out.map(() => [new Float32Array(120)]);
      processor.process(inputs, outputs);
      outputs.forEach(([channel], side) => out[side].push(...channel));
      scope.currentTime += 120 / RATE;
    }
    return out;
  };
  const msOf = samples =>
    (samples.filter(sample => sample !== 0).length * 1000) / RATE;
  const played = () =>
    posted
      .filter(({ type }) => type === 'played')
      .map(({ lane, n, from, to, isCut }) => ({
        lane,
        n,
        from: from && Math.round(from * 1000),
        to: to && Math.round(to * 1000),
        isCut,
      }));

  beforeEach(load);

  it('gives both sides in blocks of 40 ms with their time', () => {
    const samples = new Float32Array(120).fill(0.25);
    run(80, [[samples], []]);

    expect(posted).toHaveLength(2);
    const [first, second] = posted;
    expect([first.at, second.at]).toEqual([0, expect.closeTo(0.04)]);
    const [agent, customer] = first.lanes;
    expect(agent.samples).toHaveLength(960);
    expect(agent.heard).toBeCloseTo(0.25);
    // Not connected yet.
    expect(customer.heard).toBe(0);
  });

  it('says to each side what is for it', () => {
    say('agent', 1, 100);
    say('customer', 1, 200, 0.2);
    const [toCustomer, toAgent] = run(300);

    expect(msOf(toCustomer)).toBe(100);
    expect(msOf(toAgent)).toBe(200);
    expect(posted[0].lanes.map(({ played: loudness }) => loudness)).toEqual([
      expect.closeTo(0.5),
      expect.closeTo(0.2),
    ]);
  });

  it('says which piece sounds in each block, and none in a silence', () => {
    say('agent', 1, 40);
    tell('finish', 'agent', 1);
    // The pause inside of it is a silence too.
    const [word, pause] = [sound(40, 0.2), new Float32Array(1200)];
    tell('add', 'agent', 'r1', new Float32Array([...word, ...pause, ...word]));
    run(240);
    const pieces = posted
      .filter(({ type }) => type === 'block')
      .map(({ lanes }) => lanes.map(({ piece }) => piece));
    expect(pieces.map(([toCustomer]) => toCustomer)).toEqual([
      1,
      'r1',
      null,
      'r1',
      'r1',
      null,
    ]);
    expect(pieces.every(([, toAgent]) => toAgent === null)).toBe(true);
  });

  it('begins with 60 ms in the queue, or with all that there is', () => {
    say('agent', 1, 40);
    expect(msOf(run(200)[0])).toBe(0);
    say('agent', 1, 20);
    expect(msOf(run(200)[0])).toBe(60);

    say('customer', 1, 40);
    tell('finish', 'customer', 1);
    expect(msOf(run(200)[1])).toBe(40);
  });

  it('waits again when the line is behind, and loses nothing', () => {
    say('agent', 1, 60);
    run(100);
    say('agent', 1, 40);
    expect(msOf(run(100)[0])).toBe(0);
    say('agent', 1, 40);
    expect(msOf(run(100)[0])).toBe(80);
  });

  it('says when each piece was heard, once it has ended', () => {
    say('agent', 1, 100);
    run(200);
    expect(played()).toEqual([]);
    say('agent', 2, 100);
    tell('finish', 'agent', 2);
    run(200);

    expect(played()).toEqual([
      { lane: 'agent', n: 1, from: 0, to: 100, isCut: false },
      { lane: 'agent', n: 2, from: 200, to: 300, isCut: false },
    ]);
  });

  it('leaves out the silence before the first word', () => {
    say('agent', 1, 500, 0);
    say('agent', 1, 100);
    const [toCustomer] = run(100);
    expect(msOf(toCustomer)).toBe(100);
  });

  it('keeps a pause, and shortens it when there is more to say', () => {
    const withPause = n => {
      say('agent', n, 100);
      say('agent', n, 400, 0);
      say('agent', n, 100);
      tell('finish', 'agent', n);
    };
    withPause(1);
    run(1000);
    expect(played()[0]).toMatchObject({ n: 1, from: 0, to: 600 });

    posted = [];
    withPause(2);
    say('agent', 3, 100);
    run(1000);
    expect(played()[0]).toMatchObject({ n: 2, from: 1000, to: 1280 });
  });

  it('forgets one piece, or all of a side', () => {
    say('agent', 1, 100);
    say('agent', 2, 100);
    say('agent', 3, 100);
    say('customer', 1, 100);
    run(50);
    tell('drop', 'agent', 2);
    tell('hush', 'agent');
    const [toCustomer, toAgent] = run(200);

    expect(msOf(toCustomer)).toBe(0);
    expect(msOf(toAgent)).toBe(50);
    expect(played()).toEqual([
      // Nobody heard any of the second.
      { lane: 'agent', n: 2, from: undefined, to: undefined, isCut: true },
      { lane: 'agent', n: 1, from: 0, to: 50, isCut: true },
      { lane: 'agent', n: 3, from: undefined, to: undefined, isCut: true },
    ]);
  });

  it('says a sound of the page after what is still coming', () => {
    say('agent', 1, 100);
    tell('add', 'agent', 'r1', sound(200, 0.2));
    run(50);
    say('agent', 1, 100);
    run(100);
    expect(played()).toEqual([]);
    tell('finish', 'agent', 1);
    run(400);
    expect(played()).toEqual([
      { lane: 'agent', n: 1, from: 0, to: expect.any(Number), isCut: false },
      { lane: 'agent', n: 'r1', from: 200, to: 400, isCut: false },
    ]);

    // And what comes next is another one.
    say('agent', 2, 100);
    tell('finish', 'agent', 2);
    expect(msOf(run(200)[0])).toBe(100);
  });

  it('says how much is left to say', () => {
    say('agent', 1, 1000);
    run(40);
    expect(posted[0].lanes[0].left).toBeCloseTo(0.96);
  });
});
