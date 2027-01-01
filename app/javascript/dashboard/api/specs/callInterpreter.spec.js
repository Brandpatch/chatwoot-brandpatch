import CallInterpreterConnection from '../callInterpreter';
import LiveAssistAPI from '../liveAssist';

vi.mock('../liveAssist', () => ({ default: {} }));

const NOW = 1_800_000_000_000;

describe('CallInterpreterConnection', () => {
  let sockets;
  let handlers;
  let connection;

  class FakeSocket {
    static OPEN = 1;

    constructor(url) {
      Object.assign(this, {
        url: String(url),
        readyState: 0,
        bufferedAmount: 0,
      });
      this.sent = [];
      this.close = vi.fn();
      sockets.push(this);
    }

    send(message) {
      this.sent.push(
        typeof message === 'string' ? JSON.parse(message) : message
      );
    }

    accept() {
      this.readyState = FakeSocket.OPEN;
      this.onopen();
    }

    tell(message) {
      this.onmessage({ data: JSON.stringify(message) });
    }

    // As the browser does with one that was refused or cut.
    fall() {
      this.readyState = 3;
      this.onclose?.();
    }
  }

  const last = () => sockets.at(-1);
  const wait = ms => vi.advanceTimersByTimeAsync(ms);
  // One after the other.
  const inTurn = (all, act) =>
    all.reduce((before, one) => before.then(() => act(one)), Promise.resolve());
  // The sound calls it each 40 ms.
  const beatFor = ms =>
    inTurn(Array(ms / 200).fill(200), async step => {
      await wait(step);
      connection.beat();
    });
  const ready = async () => {
    last().accept();
    last().tell({ type: 'ready', session: 'one' });
  };
  const lost = () => handlers.onLost.mock.calls;

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW });
    sockets = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    LiveAssistAPI.hasToken = true;
    LiveAssistAPI.expiresAt = NOW + 60 * 60 * 1000;
    LiveAssistAPI.access = { url: 'https://assist.test/assist/', token: 'old' };
    LiveAssistAPI.connect = vi.fn(async () => {
      LiveAssistAPI.access = { ...LiveAssistAPI.access, token: 'new' };
      LiveAssistAPI.expiresAt = Date.now() + 60 * 60 * 1000;
      LiveAssistAPI.hasToken = true;
    });
    LiveAssistAPI.disconnect = vi.fn(() => {
      LiveAssistAPI.hasToken = false;
    });
    handlers = {
      onReady: vi.fn(),
      onMessage: vi.fn(),
      onSound: vi.fn(),
      onLost: vi.fn(),
    };
    connection = new CallInterpreterConnection({
      about: { call: 'CA1', conversation: 42 },
      now: () => performance.now(),
      handlers,
    });
    await connection.open();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('says who it is in the first message, and not in the address', () => {
    expect(last().url).toBe('wss://assist.test/assist/interpreter');
    last().accept();

    expect(last().sent).toEqual([
      { type: 'start', v: 1, token: 'old', call: 'CA1', conversation: 42 },
    ]);
  });

  it('gives each thing to who wants it', async () => {
    await ready();
    last().tell({ type: 'state', state: 'open' });
    const sound = new ArrayBuffer(9);
    last().onmessage({ data: sound });

    expect(handlers.onReady).toHaveBeenCalledWith({
      type: 'ready',
      session: 'one',
    });
    expect(handlers.onMessage.mock.calls).toEqual([
      [{ type: 'state', state: 'open' }],
    ]);
    expect(handlers.onSound).toHaveBeenCalledWith(sound);
  });

  it('counts the time from its first message', async () => {
    await wait(300);
    last().accept();
    const at = performance.now();

    expect(connection.at(at + 40)).toBe(40);
    expect(connection.at(at - 40)).toBe(0);
  });

  it('says every second that it is there', async () => {
    await ready();
    const answers = setInterval(() => last().tell({ type: 'pong' }), 500);
    await beatFor(3000);
    clearInterval(answers);

    expect(last().sent.slice(1)).toEqual([
      { type: 'ping', at: 1000 },
      { type: 'ping', at: 2000 },
      { type: 'ping', at: 3000 },
    ]);
  });

  it('knows a line that is dead without being closed', async () => {
    await ready();
    await beatFor(3000);
    expect(lost()).toEqual([]);
    await beatFor(200);
    expect(lost()).toEqual([['failed', true]]);
    expect(sockets[0].close).toHaveBeenCalled();
  });

  it('does not wait for ever for the service', async () => {
    last().accept();
    await beatFor(12000);
    expect(lost()).toEqual([]);
    await beatFor(200);
    expect(lost()).toEqual([['failed', true]]);
  });

  it('gives up a line that cannot take the sound', async () => {
    await ready();
    connection.sendSound(new ArrayBuffer(968));
    expect(last().sent.at(-1)).toHaveProperty('byteLength', 968);

    last().bufferedAmount = 97 * 1024;
    connection.sendSound(new ArrayBuffer(968));
    expect(lost()).toEqual([['failed', true]]);
  });

  it('comes back, each time later, and then stops', async () => {
    last().fall();
    await inTurn([0.5, 1, 2, 4, 8], async seconds => {
      const before = sockets.length;
      await wait(seconds * 1000 - 1);
      expect(sockets).toHaveLength(before);
      await wait(1);
      expect(sockets).toHaveLength(before + 1);
      last().fall();
    });
    await wait(60000);

    expect(sockets).toHaveLength(6);
    expect(lost().map(([, isBack]) => isBack)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
  });

  it('counts again from the beginning after a good while', async () => {
    last().fall();
    await wait(500);
    last().fall();
    await wait(1000);
    await ready();
    await wait(30000);
    last().tell({ type: 'end', reason: 'restart', retry: true });
    await wait(500);

    expect(sockets).toHaveLength(4);
  });

  it('stops after failing three times in a call', async () => {
    await ready();
    await inTurn([0.5, 1], async seconds => {
      last().tell({ type: 'end', reason: 'failed', retry: true });
      await wait(seconds * 1000);
      await ready();
    });
    last().tell({ type: 'end', reason: 'failed', retry: true });

    expect(lost().at(-1)).toEqual(['failed', false]);
  });

  it('does not come back when the service says so', async () => {
    await ready();
    last().tell({ type: 'end', reason: 'customer_no', retry: false });
    await wait(60000);

    expect(lost()).toEqual([['customer_no', false]]);
    expect(sockets).toHaveLength(1);
  });

  it('asks for another token when it is about to end', async () => {
    LiveAssistAPI.expiresAt = Date.now() + 30 * 1000;
    last().fall();
    await wait(500);
    last().accept();

    expect(last().sent[0].token).toBe('new');
  });

  it('asks once for another when the service does not take it', async () => {
    last().accept();
    last().tell({ type: 'end', reason: 'token', retry: true });
    await wait(0);
    last().accept();
    expect(last().sent[0].token).toBe('new');

    last().tell({ type: 'end', reason: 'token', retry: true });
    expect(lost()).toEqual([
      ['token', true],
      ['token', false],
    ]);
  });

  it('counts as a try that there was no token', async () => {
    LiveAssistAPI.hasToken = false;
    LiveAssistAPI.connect.mockRejectedValue(new Error('Network'));
    last().fall();
    await wait(500);

    expect(lost()).toHaveLength(2);
    expect(sockets).toHaveLength(1);
  });

  it('says goodbye and never comes back once it is closed', async () => {
    await ready();
    connection.close();
    expect(sockets[0].sent.at(-1)).toEqual({ type: 'stop' });

    sockets[0].fall();
    await wait(60000);
    expect(lost()).toEqual([]);
    expect(sockets).toHaveLength(1);
  });

  it('opens nothing when it is closed while the token comes', async () => {
    LiveAssistAPI.hasToken = false;
    last().fall();
    let give;
    LiveAssistAPI.connect.mockReturnValue(
      new Promise(resolve => {
        give = resolve;
      })
    );
    await wait(500);
    connection.close();
    give();
    await wait(0);

    expect(sockets).toHaveLength(1);
  });
});
