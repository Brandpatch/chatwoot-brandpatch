import LiveAssistAPI from '../liveAssist';

const URL_OF_SERVICE = 'https://assist.example.test/assist/';

describe('#LiveAssistAPI', () => {
  const answer = (body, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  const sent = () => {
    const [url, options] = fetch.mock.lastCall;
    return { url: url.toString(), ...options };
  };
  const connect = token => {
    window.axios.get.mockResolvedValue({
      data: { url: URL_OF_SERVICE, token, expires_at: 1000 },
    });
    return LiveAssistAPI.connect();
  };

  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn());
    // As in the dashboard, where every request of axios carries the session.
    vi.stubGlobal('axios', {
      get: vi.fn(),
      defaults: { headers: { common: { 'access-token': 'secret' } } },
    });
    fetch.mockImplementation(() => answer({ ok: true }));
    await connect('a.b');
  });

  afterEach(() => {
    LiveAssistAPI.disconnect();
    vi.unstubAllGlobals();
  });

  it('asks Chatwoot for the address and the token', () => {
    expect(window.axios.get).toHaveBeenCalledWith('/custom/api/v1/live_assist');
    expect(LiveAssistAPI.hasToken).toBe(true);
    expect(LiveAssistAPI.expiresAt).toBe(1000);
  });

  it.each([
    ['a page', '<!doctype html>'],
    ['nothing', {}],
    ['no token', { url: URL_OF_SERVICE }],
  ])('does not take for a token what is not one: %s', async (_name, data) => {
    LiveAssistAPI.disconnect();
    window.axios.get.mockResolvedValue({ data });

    await expect(LiveAssistAPI.connect()).rejects.toThrow();
    expect(LiveAssistAPI.hasToken).toBe(false);
  });

  it('takes only its own token to the other host', async () => {
    await LiveAssistAPI.state({ conversation: 42, call: 'CA1' });

    expect(sent()).toMatchObject({
      url: `${URL_OF_SERVICE}api/state?conversation=42&call=CA1`,
      method: 'GET',
      credentials: 'omit',
    });
    expect(sent().headers).toEqual({ Authorization: 'Bearer a.b' });
  });

  it('asks about nothing when nothing is open', async () => {
    await LiveAssistAPI.state({ conversation: null, call: null });
    expect(sent().url).toBe(`${URL_OF_SERVICE}api/state?`);
  });

  it('sends a mark and gives back the new view', async () => {
    const view = await LiveAssistAPI.mark('chat:1:42', {
      check: 'one',
      done: true,
    });

    expect(view).toEqual({ ok: true });
    expect(sent()).toMatchObject({ method: 'POST' });
    expect(JSON.parse(sent().body)).toEqual({
      id: 'chat:1:42',
      check: 'one',
      done: true,
    });
  });

  it('asks for the advice, and says that one was read or answered', async () => {
    await LiveAssistAPI.advice();
    expect(sent()).toMatchObject({
      url: `${URL_OF_SERVICE}api/advice`,
      method: 'GET',
    });

    await LiveAssistAPI.saveAdvice({ id: 'one', answer: 'Yes' });
    expect(sent()).toMatchObject({
      url: `${URL_OF_SERVICE}api/advice`,
      method: 'POST',
      body: '{"id":"one","answer":"Yes"}',
    });
  });

  it('asks how to say something, and has more patience for it', async () => {
    vi.spyOn(AbortSignal, 'timeout');
    await LiveAssistAPI.clear({ text: 'ya esta', to: 'en', from: 'es' });

    expect(sent()).toMatchObject({
      url: `${URL_OF_SERVICE}api/clear`,
      method: 'POST',
      body: '{"text":"ya esta","to":"en","from":"es"}',
    });
    expect(AbortSignal.timeout).toHaveBeenLastCalledWith(12000);
  });

  it('asks what a customer wrote by its number, never with the text', async () => {
    await LiveAssistAPI.translate({
      id: 'chat:1:42',
      messages: [9],
      to: 'es',
      text: 'What they wrote',
    });

    expect(sent()).toMatchObject({
      url: `${URL_OF_SERVICE}api/translate`,
      method: 'POST',
      body: '{"id":"chat:1:42","messages":[9],"to":"es"}',
    });
  });

  it('fails with the status, and forgets only a token that was refused', async () => {
    fetch.mockImplementation(() => answer({}, 500));
    await expect(LiveAssistAPI.rules()).rejects.toMatchObject({ status: 500 });
    expect(LiveAssistAPI.hasToken).toBe(true);

    fetch.mockImplementation(() => answer({}, 401));
    await expect(LiveAssistAPI.team()).rejects.toMatchObject({ status: 401 });
    expect(LiveAssistAPI.hasToken).toBe(false);
  });

  it('keeps a newer token when the old one is refused', async () => {
    let refuse;
    fetch.mockReturnValue(
      new Promise(resolve => {
        refuse = () => resolve(new Response('{}', { status: 401 }));
      })
    );
    const request = LiveAssistAPI.rules();
    await connect('c.d');
    refuse();

    await expect(request).rejects.toThrow();
    expect(LiveAssistAPI.hasToken).toBe(true);
  });
});
