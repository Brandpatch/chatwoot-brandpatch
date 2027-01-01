import LiveAssistAPI from './liveAssist';

const SECOND = 1000;

const VERSION = 1;
const WAITS = [0.5, 1, 2, 4, 8].map(seconds => seconds * SECOND);
const RENEW_BEFORE = 60 * SECOND;
const READY_LIMIT = 12 * SECOND;
const SILENCE_LIMIT = 3 * SECOND;
const PING_EVERY = SECOND;
// One that lasted so long was a good one: the count begins again.
const GOOD_AFTER = 30 * SECOND;
const MOST_FAILURES = 3;
// Two seconds of both people. With more the line cannot take it, and it is the
// same line as the call.
const LONGEST_BACKLOG = 96 * 1024;

const FAILED = { reason: 'failed', retry: true };

// [brandpatch] The line with the interpreter of one call: it is in the service of
// the live assistant, and is opened with the same token. It comes back by itself.
// What happens is told to `handlers`:
//   onReady(message)        signed in
//   onMessage(message)      anything else that the service says
//   onSound(buffer)         a frame of a voice
//   onLost(reason, isBack)  there is no interpreter from this moment on; `isBack`,
//                           whether it tries again by itself
export default class CallInterpreterConnection {
  /**
   * @param {Object} options
   * @param {Object} options.about - `{ call, conversation }`.
   * @param {Function} options.now - The clock of the sound, in milliseconds.
   * @param {Object} options.handlers
   */
  constructor({ about, now, handlers }) {
    Object.assign(this, { about, now, handlers });
    this.socket = null;
    this.retry = null;
    this.isClosed = false;
    this.isReady = false;
    // How many in a row, and how many times it failed in this call.
    this.tries = 0;
    this.failures = 0;
    this.hasNewToken = false;
  }

  async open() {
    this.isReady = false;
    this.openedAt = this.now();
    this.startedAt = null;
    // Another one may begin, or all may be over, while the token comes.
    const socket = {};
    this.socket = socket;
    try {
      if (!this.hasFreshToken()) await LiveAssistAPI.connect();
      if (this.socket === socket) this.connect();
    } catch {
      if (this.socket === socket) this.lose(FAILED);
    }
  }

  // eslint-disable-next-line class-methods-use-this
  hasFreshToken() {
    const { hasToken, expiresAt } = LiveAssistAPI;
    return hasToken && expiresAt - Date.now() > RENEW_BEFORE;
  }

  connect() {
    const { url, token } = LiveAssistAPI.access;
    const address = new URL('interpreter', url);
    address.protocol = address.protocol.replace('http', 'ws');
    const socket = new WebSocket(address);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => {
      this.startedAt = this.now();
      this.heardAt = this.startedAt;
      this.pingedAt = this.startedAt;
      this.send({ type: 'start', v: VERSION, token, ...this.about });
    };
    socket.onmessage = ({ data }) => {
      this.heardAt = this.now();
      if (typeof data === 'string') this.receive(JSON.parse(data));
      else this.handlers.onSound(data);
    };
    socket.onclose = () => this.lose(FAILED);
  }

  receive(message) {
    if (message.type === 'end') {
      this.lose(message);
      return;
    }
    if (message.type !== 'ready') {
      this.handlers.onMessage(message);
      return;
    }
    this.isReady = true;
    this.readyAt = this.now();
    this.handlers.onReady(message);
  }

  // From the clock of the sound to the one that the service was told about.
  at(time) {
    return Math.max(0, time - this.startedAt);
  }

  send(message) {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify(message));
  }

  sendSound(frame) {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    if (this.socket.bufferedAmount > LONGEST_BACKLOG) this.lose(FAILED);
    else this.socket.send(frame);
  }

  // The timers of a page that nobody looks at are slow, and its sound is not: it
  // is the sound that calls this.
  beat() {
    if (!this.socket) return;
    const now = this.now();
    if (!this.isReady && now - this.openedAt > READY_LIMIT) {
      this.lose(FAILED);
      return;
    }
    if (this.isReady && now - this.heardAt > SILENCE_LIMIT) {
      this.lose(FAILED);
      return;
    }
    if (this.startedAt === null || now - this.pingedAt < PING_EVERY) return;
    this.pingedAt = now;
    this.send({ type: 'ping', at: this.at(now) });
  }

  drop() {
    const { socket } = this;
    this.socket = null;
    if (!socket) return;
    Object.assign(socket, { onopen: null, onmessage: null, onclose: null });
    socket.close?.();
  }

  // The voices of the two people come first, and then everything else.
  lose({ reason, retry }) {
    const wait = retry ? this.nextWait(reason) : null;
    const isBack = wait !== null;
    this.handlers.onLost(reason, isBack);
    this.drop();
    if (isBack && !this.isClosed) {
      this.retry = setTimeout(() => this.open(), wait);
    }
  }

  // How long to wait before trying again, or null when it is enough.
  nextWait(reason) {
    if (this.isReady && this.now() - this.readyAt >= GOOD_AFTER) {
      this.tries = 0;
      this.hasNewToken = false;
    }
    if (reason === 'token') {
      if (this.hasNewToken) return null;
      this.hasNewToken = true;
      LiveAssistAPI.disconnect();
      return 0;
    }
    if (reason === 'failed' && this.isReady) this.failures += 1;
    if (this.failures >= MOST_FAILURES) return null;
    this.tries += 1;
    return WAITS[this.tries - 1] ?? null;
  }

  close() {
    this.isClosed = true;
    clearTimeout(this.retry);
    this.send({ type: 'stop' });
    this.drop();
  }
}
