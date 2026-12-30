import ApiClient from './ApiClient';

const ANSWER_LIMIT = 10 * 1000;
// Two questions, one after the other.
const CLEAR_LIMIT = 12 * 1000;

// [brandpatch] The live assistant is another service, on another host. Chatwoot
// only says where it is and gives a token for it; the browser asks the rest
// itself, with `fetch` and not with the axios of the dashboard, whose headers
// carry the session of the agent and must never leave for another host.
class LiveAssistAPI extends ApiClient {
  constructor() {
    // Singular resource: the token says who is asking, so there is no id.
    super('live_assist', { accountScoped: true, custom: true });
    this.access = null;
  }

  get hasToken() {
    return !!this.access;
  }

  get expiresAt() {
    return this.access?.expires_at;
  }

  async connect() {
    const { data } = await this.get();
    if (!data?.url || !data.token) throw new Error('Live assistant');
    this.access = data;
  }

  disconnect() {
    this.access = null;
  }

  state({ conversation, call }, signal) {
    const query = new URLSearchParams();
    if (conversation) query.set('conversation', conversation);
    if (call) query.set('call', call);
    return this.ask(`state?${query}`, { signal });
  }

  mark(id, change) {
    return this.ask('mark', { body: { id, ...change } });
  }

  rules() {
    return this.ask('rules');
  }

  team() {
    return this.ask('team');
  }

  setTeam(change) {
    return this.ask('team', { body: change });
  }

  advice() {
    return this.ask('advice');
  }

  saveAdvice(change) {
    return this.ask('advice', { body: change });
  }

  // `{ text, to, from }`. What it answers is of nobody yet: it is not sent.
  clear(draft) {
    return this.ask('clear', {
      body: draft,
      signal: AbortSignal.timeout(CLEAR_LIMIT),
    });
  }

  // The text of the messages never leaves from here: the service has it.
  translate({ id, messages, to }) {
    return this.ask('translate', { body: { id, messages, to } });
  }

  async ask(path, { body, signal = AbortSignal.timeout(ANSWER_LIMIT) } = {}) {
    const { access } = this;
    const response = await fetch(new URL(`api/${path}`, access.url), {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${access.token}`,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      credentials: 'omit',
      signal,
    });
    // Refused: the session asks for another one. It may already have.
    if (response.status === 401 && this.access === access) this.access = null;
    if (!response.ok) {
      throw Object.assign(new Error('Live assistant'), {
        status: response.status,
      });
    }
    return response.json();
  }
}

export default new LiveAssistAPI();
