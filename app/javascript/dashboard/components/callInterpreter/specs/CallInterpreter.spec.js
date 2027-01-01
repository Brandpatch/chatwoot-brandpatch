import { nextTick } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { withFullI18n } from 'test-i18n';
import en from 'dashboard/i18n/locale/en/general.json';
import es from 'dashboard/i18n/locale/es/general.json';
import { createSession } from 'dashboard/helper/callInterpreter/session';
import { useCallInterpreterStore } from 'dashboard/stores/callInterpreter';
import { useCallsStore } from 'dashboard/stores/calls';
import { useLiveAssistStore } from 'dashboard/stores/liveAssist';
import { makeAssist } from 'dashboard/components/liveAssist/specs/support';
import CallInterpreter from '../CallInterpreter.vue';

const state = vi.hoisted(() => ({}));
vi.mock('dashboard/helper/callInterpreter/session', () => ({
  createSession: vi.fn(),
}));
vi.mock('dashboard/composables/useLiveAssist', () => ({
  useLiveAssist: () => state.assist,
}));

withFullI18n();

const T = en.CALL_INTERPRETER;
const CALL = { callSid: 'CA1', conversationId: 42, isActive: true };
const OPENING = {
  say: 'Hello. Is it OK?',
  sounds: 'Jelóu. Is it oukéi?',
  means: 'Hola. ¿Le parece bien?',
};

const makeLine = (id, more = {}) => ({
  key: `one ${id}`,
  id,
  lane: id[0] === 'a' ? 'agent' : 'customer',
  said: { text: `Said ${id}`, settled: true },
  heard: { text: `Heard ${id}`, settled: true },
  voice: null,
  ...more,
});

describe('CallInterpreter', () => {
  let wrapper;
  let calls;
  let liveAssist;
  let interpreter;
  let session;

  const find = id => wrapper.find(`[data-test-id="call-interpreter-${id}"]`);
  const show = async (props = { inWidget: true }) => {
    wrapper = mount(CallInterpreter, { props, attachTo: document.body });
    await flushPromises();
    await vi.dynamicImportSettled();
    await flushPromises();
  };
  const isShown = () => wrapper.find('section').exists();
  // As the controller leaves the store.
  const put = async values => {
    Object.assign(interpreter, { callSid: 'CA1' }, values);
    await nextTick();
  };
  const press = async (key, target = window) => {
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ...key,
    });
    target.dispatchEvent(event);
    await nextTick();
    return event;
  };

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.stubGlobal('AudioWorkletNode', vi.fn());
    vi.stubGlobal('RTCPeerConnection', vi.fn());
    state.assist = makeAssist();
    state.assist.own.value = 'es';
    session = Object.fromEntries(
      [
        'start',
        'stop',
        'answer',
        'toggle',
        'setVoice',
        'speakAs',
        'hush',
        'askAgain',
        'close',
      ].map(name => [name, vi.fn()])
    );
    createSession.mockReturnValue(session);
    calls = useCallsStore();
    liveAssist = useLiveAssistStore();
    interpreter = useCallInterpreterStore();
    calls.calls = [{ ...CALL }];
    liveAssist.me = { id: 7, interpreter: true };
    liveAssist.answeredFor = { call: 'CA1' };
  });
  afterEach(async () => {
    calls.calls = [];
    await nextTick();
    wrapper.unmount();
    vi.unstubAllGlobals();
  });

  describe('where there is one', () => {
    it('is in a call for which the service says so', async () => {
      await show();
      expect(find('start').text()).toBe(T.START);
      expect(createSession).not.toHaveBeenCalled();
    });

    it.each([
      [
        'it says nothing of this agent',
        () => {
          liveAssist.me = { id: 7 };
        },
      ],
      [
        'it says no',
        () => {
          liveAssist.me.interpreter = false;
        },
      ],
      [
        'it was about another call',
        () => {
          liveAssist.answeredFor = { call: 'CA0' };
        },
      ],
      [
        'there is no call',
        () => {
          calls.calls = [];
        },
      ],
      [
        'the call is of the dialler',
        () => {
          calls.calls = [{ ...CALL, isDialer: true }];
        },
      ],
      [
        'the call has the name that the dialler gives',
        () => {
          calls.calls = [{ ...CALL, callSid: 'dialer-1' }];
          liveAssist.answeredFor = { call: 'dialer-1' };
        },
      ],
      [
        'the call is of WhatsApp',
        () => {
          calls.calls = [{ ...CALL, provider: 'whatsapp' }];
        },
      ],
      [
        'the browser cannot do it',
        () => {
          vi.unstubAllGlobals();
        },
      ],
    ])('is not when %s', async (_why, change) => {
      change();
      await show();
      expect(isShown()).toBe(false);
    });

    it('stays to say what happened when it is not allowed any more', async () => {
      await show();
      await put({ status: 'stopped', reason: 'not_allowed' });
      liveAssist.me = { id: 7, interpreter: false };
      await nextTick();
      expect(find('problem').text()).toContain(T.NOT_ALLOWED);
      expect(find('again').exists()).toBe(false);
    });
  });

  it('begins with one button', async () => {
    await show();
    await find('start').trigger('click');

    expect(createSession).toHaveBeenCalledWith({
      call: expect.objectContaining({ callSid: 'CA1' }),
      store: interpreter,
    });
    expect(session.start).toHaveBeenCalledOnce();
  });

  it('closes with the call, and the next one has its own', async () => {
    await show();
    await find('start').trigger('click');
    calls.calls = [{ ...CALL, callSid: 'CA2' }];
    await nextTick();
    expect(session.close).toHaveBeenCalledOnce();
    expect(isShown()).toBe(false);

    liveAssist.answeredFor = { call: 'CA2' };
    await nextTick();
    await flushPromises();
    await find('start').trigger('click');
    expect(createSession).toHaveBeenCalledTimes(2);
  });

  describe('the sentence to read', () => {
    beforeEach(async () => {
      state.assist.callView.value = { said: [{ id: 's1', text: 'Before' }] };
      await show();
      await find('start').trigger('click');
      await put({ status: 'asking', opening: OPENING });
    });

    const parts = () =>
      wrapper
        .findAll('[data-test-id="call-interpreter-phrase"] p')
        .map(part => part.text());

    it('has how each part sounds', () => {
      expect(parts()).toEqual(['Hello. Jelóu.', 'Is it OK? Is it oukéi?']);
      expect(find('opening').text()).toContain(T.HEADSET);
    });

    it('has the question where nothing scrolls', () => {
      const isScrolled = element =>
        !!element.closest('.overflow-y-auto.min-h-14');
      expect(isScrolled(find('phrase').element)).toBe(true);
      expect(find('question').text()).toBe('Is it OK? Is it oukéi?');
      expect(isScrolled(find('question').element)).toBe(false);
      expect(find('voice').exists()).toBe(false);
    });

    it('says what it means to who asks', async () => {
      const meaning = wrapper
        .findAll('p')
        .find(one => one.text().includes('Hola. ¿Le parece bien?'));
      expect(meaning.isVisible()).toBe(false);
      expect(find('meaning').attributes('aria-expanded')).toBe('false');
      await find('meaning').trigger('click');
      expect(meaning.isVisible()).toBe(true);
      expect(find('meaning').attributes('aria-expanded')).toBe('true');
    });

    it('is only the sentence for who works in English', async () => {
      state.assist.own.value = 'en';
      await nextTick();
      expect(parts()).toEqual(['Hello.', 'Is it OK?']);
      expect(find('opening').text()).not.toContain('Hola');
    });

    it('waits for what the customer answered', async () => {
      await find('yes').trigger('click');
      await find('no').trigger('click');
      expect(session.answer.mock.calls).toEqual([['yes'], ['no']]);

      await find('cancel').trigger('click');
      expect(session.stop).toHaveBeenCalled();
    });

    it('has what the customer said since then', async () => {
      expect(find('opening').text()).not.toContain('Before');
      state.assist.callView.value = {
        said: [
          { id: 's1', text: 'Before' },
          { id: 's2', text: 'Sure, go on' },
        ],
      };
      await nextTick();
      expect(find('opening').text()).toContain('Sure, go on');
      expect(find('opening').text()).not.toContain('Before');
    });

    it('says that it begins when the agent stops speaking', async () => {
      expect(find('opening').text()).toContain(T.READ_ALOUD);
      await put({ isPauseNeeded: true });
      expect(find('opening').text()).toContain(T.PAUSE_FIRST);
    });

    it('says what to answer to a no', async () => {
      await put({
        status: 'refused',
        refused: { say: 'No problem.', sounds: 'No próblem.', means: '' },
      });
      expect(wrapper.text()).toContain(T.REFUSED);
      expect(find('phrase').text()).toContain('No problem.');
      await find('close').trigger('click');
      expect(session.stop).toHaveBeenCalled();
    });
  });

  describe('while the two talk', () => {
    beforeEach(async () => {
      await show();
      await find('start').trigger('click');
      await put({ status: 'open' });
    });

    it.each([
      [{ voice: 'agent' }, 'agent', T.YOU_SPEAK],
      [{ voice: 'customer' }, 'customer', T.THEY_SPEAK],
      [{ voice: 'toCustomer' }, 'toCustomer', T.HEARING],
      [{ voice: 'toAgent' }, 'toAgent', T.YOU_HEAR],
      [{ voice: 'toCustomer', isMuted: true }, 'toCustomer', T.HEARING],
      [{ isMuted: true }, 'muted', T.MUTED],
      [{ status: 'paused', voice: null }, 'paused', T.PAUSED],
      [{ status: 'paused', isPauseNeeded: true }, 'paused', T.PAUSE_FIRST],
      [{}, 'none', T.OPEN],
      [{ lines: [makeLine('a1')] }, 'none', T.YOUR_TURN],
    ])('the light with %o is %s', async (values, light, text) => {
      await put(values);
      expect(find('light').attributes('data-state')).toBe(light);
      expect(find('light').text()).toBe(text);
    });

    it('has the Spanish of the customer large, and the English small', async () => {
      await put({
        lines: [
          makeLine('c1', {
            said: { text: 'It does not open', settled: true },
            heard: { text: 'No abre', settled: false },
          }),
        ],
      });
      const line = find('lines').find('[data-lane="customer"]');
      const [large, small] = ['es', 'en'].map(lang =>
        line.find(`[lang="${lang}"]`)
      );
      expect(large.text()).toBe('No abre');
      expect(large.classes()).toEqual(
        expect.arrayContaining(['text-lg', 'text-n-slate-11'])
      );
      expect(small.text()).toBe('It does not open');
      expect(small.element.parentElement.className).toContain('text-xs');
    });

    it('has what the customer really heard', async () => {
      await put({
        lines: [
          makeLine('a1', { voice: 'heard' }),
          makeLine('a2', { voice: 'cut' }),
          makeLine('a3'),
        ],
      });
      const lines = find('lines').findAll('li');
      const wasHeard = `[aria-label="${T.WAS_HEARD}"]`;
      expect(lines.map(line => line.find(wasHeard).exists())).toEqual([
        true,
        false,
        false,
      ]);
      expect(lines.map(line => line.text().includes(T.NOT_HEARD))).toEqual([
        false,
        true,
        false,
      ]);
      expect(lines[0].text()).toContain('Heard a1');
      expect(lines[0].text()).toContain('Said a1');
    });

    it('leaves out a line that has no words yet', async () => {
      const none = { text: '', settled: false };
      await put({ lines: [makeLine('c1', { said: none, heard: none })] });
      expect(find('lines').text()).toBe(T.NO_LINES);
    });

    it.each([
      [
        { lane: 'agent', said: ['50'], heard: ['15'] },
        'You said “50” and the customer heard “15”.',
      ],
      [
        { lane: 'agent', said: ['3 de la tarde'], heard: ['3 a.m.'] },
        'You said “3 de la tarde” and the customer heard “3 a.m.”.',
      ],
      [
        { lane: 'agent', said: ['martes', '50 libras al mes'], heard: [] },
        'The customer did not hear “martes, 50 libras al mes”.',
      ],
      [
        { lane: 'agent', said: [], heard: ['Tuesday'] },
        'The customer heard “Tuesday”, and you did not say it.',
      ],
      [
        { lane: 'customer', said: ['Tuesday'], heard: ['jueves'] },
        T.THEIRS_WRONG,
      ],
    ])('warns in red of %o', async (warning, text) => {
      const one = { key: 'one', ...warning, again: 'Repito: 50.' };
      await put({ warnings: [one] });
      expect(find('warning').attributes('role')).toBe('alert');
      expect(find('warning').text()).toContain(text);
      expect(find('warning').text()).toContain('Say it again: “Repito: 50.”');

      await find('close-warning').trigger('click');
      expect(interpreter.warning).toBeNull();
      expect(find('warning').exists()).toBe(false);
    });

    it('has the one of the agent first, and then the others', async () => {
      const warn = (key, lane, said) => ({
        key,
        lane,
        said: [said],
        heard: [],
      });
      await put({
        warnings: [
          warn('one', 'agent', '50'),
          warn('two', 'agent', '7'),
          warn('three', 'customer', '9'),
        ],
      });
      const texts = [];
      while (find('warning').exists()) {
        texts.push(find('warning').text());
        // eslint-disable-next-line no-await-in-loop
        await find('close-warning').trigger('click');
      }
      expect(texts).toEqual([
        expect.stringMatching(/did not hear “7”.*And 2 more/),
        expect.stringMatching(/did not hear “50”.*And 1 more/),
        T.THEIRS_WRONG,
      ]);
    });

    // It may be a day, an hour or a unit.
    it.each([en, es])(
      'never says that it is a number',
      ({ CALL_INTERPRETER }) => {
        const { WRONG, LOST, ADDED, THEIRS_WRONG } = CALL_INTERPRETER;
        [WRONG, LOST, ADDED, THEIRS_WRONG].forEach(text =>
          expect(text).not.toMatch(/n[uú]m(ber|ero)/i)
        );
      }
    );

    // In a low window the last of what scrolls goes under, and the buttons stay where
    // the finger left them.
    it('has the conversation before what can wait, and the buttons apart', async () => {
      await put({
        canAskAgain: true,
        speaksAs: 'woman',
        robot: 'I am a person.',
        warnings: [{ key: 'one', lane: 'customer', said: ['7'], heard: [] }],
      });
      const { parentElement } = find('lines').element;
      const idOf = ({ dataset }) =>
        dataset.testId.replace(/^.*interpreter-/, '');
      expect([...parentElement.children].map(idOf)).toEqual([
        'warning',
        'light',
        'lines',
        'voice',
        'robot',
      ]);
      ['toggle', 'ask-again', 'hear', 'hush', 'stop'].forEach(id =>
        expect(parentElement.contains(find(id).element)).toBe(false)
      );
    });

    it('asks the customer to say it again', async () => {
      expect(find('ask-again').exists()).toBe(false);
      await put({ canAskAgain: true });
      expect(find('ask-again').text()).toBe(T.ASK_AGAIN);
      await find('ask-again').trigger('click');
      expect(session.askAgain).toHaveBeenCalledOnce();

      await put({ status: 'paused' });
      expect(find('ask-again').exists()).toBe(false);
    });

    it('says one thing at a time, the one that matters most', async () => {
      await put({ minutesLeft: 3 });
      expect(find('notice').text()).toBe(
        'The interpreter turns off in 3 minutes.'
      );
      await put({ isBehind: true });
      expect(find('notice').text()).toBe(T.ONE_THING);
      await put({ isUnclear: true });
      expect(find('notice').text()).toBe(T.UNCLEAR);
      await put({ status: 'paused' });
      expect(find('notice').exists()).toBe(false);
    });

    it('asks for what a break left in half, of one of them or of both', async () => {
      await put({ isBack: true });
      expect(find('notice').text()).toBe(T.IS_BACK);
      await put({ isToRepeat: true });
      expect(find('notice').text()).toBe(T.SAY_IT_WHOLE);
      await put({ isCustomerUnclear: true });
      expect(find('notice').text()).toBe(
        `${T.SAY_IT_WHOLE} ${T.THEIR_UNCLEAR}`
      );
      await put({ isToRepeat: false });
      expect(find('notice').text()).toBe(T.THEIR_UNCLEAR);
    });

    it('goes back to the normal voice and to the interpreter', async () => {
      expect(find('toggle').text()).toBe(T.NORMAL);
      await find('toggle').trigger('click');
      expect(session.toggle).toHaveBeenCalledOnce();

      await put({ status: 'paused' });
      expect(find('toggle').text()).toBe(T.RESUME);
      expect(find('hear').exists()).toBe(false);
    });

    it('only reads, or hears it too', async () => {
      expect(find('hear').text()).toBe(T.VOICE_OFF);
      await find('hear').trigger('click');
      expect(session.setVoice).toHaveBeenCalledWith(false);

      interpreter.isVoiceOn = false;
      wrapper.unmount();
      await show();
      expect(find('hear').text()).toBe(T.VOICE_ON);
    });

    it('stops the voice that is going', async () => {
      expect(find('hush').attributes()).toHaveProperty('disabled');
      await put({ voice: 'toAgent' });
      await find('hush').trigger('click');
      expect(session.hush).toHaveBeenCalled();
    });

    it('turns off', async () => {
      expect(find('stop').text()).toBe(T.END);
      await find('stop').trigger('click');
      expect(session.stop).toHaveBeenCalled();
    });

    describe('the voice that the customer hears', () => {
      it('cannot be chosen until the service can', () => {
        expect(find('voice').exists()).toBe(false);
      });

      it('is the one of the service, and the agent can change it', async () => {
        await put({ speaksAs: 'woman' });
        const [woman, man] = find('voice').findAll('button');
        expect(woman.attributes('aria-pressed')).toBe('true');
        await man.trigger('click');

        expect(session.speakAs).toHaveBeenCalledWith('man');
        await put({ speaksAs: 'man' });
        expect(man.attributes('aria-pressed')).toBe('true');
      });
    });

    describe('the key', () => {
      it.each([
        ['F9', { code: 'F9' }],
        ['Alt and I', { code: 'KeyI', altKey: true }],
      ])('goes back with %s', async (_name, key) => {
        const event = await press(key);
        expect(session.toggle).toHaveBeenCalledOnce();
        expect(event.defaultPrevented).toBe(true);
      });

      it('works while the agent writes', async () => {
        const field = document.createElement('textarea');
        document.body.append(field);
        field.addEventListener('keydown', event => event.preventDefault());
        await press({ code: 'F9' }, field);
        field.remove();
        expect(session.toggle).toHaveBeenCalledOnce();
      });

      it.each([
        ['is kept down', { code: 'F9', repeat: true }],
        ['comes with another', { code: 'F9', ctrlKey: true }],
        ['is another', { code: 'KeyI' }],
      ])('does nothing when it %s', async (_why, key) => {
        const event = await press(key);
        expect(session.toggle).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
      });

      it.each(['asking', 'lost', 'stopped', 'off'])(
        'does nothing while it is %s',
        async status => {
          await put({ status });
          await press({ code: 'F9' });
          expect(session.toggle).not.toHaveBeenCalled();
        }
      );

      it('does nothing after the call', async () => {
        calls.calls = [];
        await nextTick();
        await press({ code: 'F9' });
        expect(session.toggle).not.toHaveBeenCalled();
      });
    });
  });

  describe('the keyboard', () => {
    const focused = () => document.activeElement;
    const pressed = async (name, values) => {
      find(name).element.focus();
      expect(focused()).toBe(find(name).element);
      await put(values);
      await nextTick();
    };

    it('goes on in each step, and never on an answer', async () => {
      await show();
      await pressed('start', { status: 'connecting' });
      expect(focused().textContent).toContain(T.CONNECTING);
      await put({ status: 'asking', opening: OPENING });
      await nextTick();
      expect(focused().textContent.trim()).toBe(T.READ_ALOUD);

      await pressed('yes', { status: 'open' });
      expect(focused()).toBe(find('toggle').element);
      await pressed('toggle', { status: 'paused' });
      expect(focused()).toBe(find('toggle').element);

      const warning = { key: 'one', lane: 'agent', said: ['50'], heard: [] };
      await put({ warnings: [warning] });
      expect(focused()).toBe(find('toggle').element);
      await pressed('close-warning', { warnings: [] });
      expect(focused()).toBe(find('toggle').element);

      await put({ status: 'stopped', reason: 'busy' });
      await nextTick();
      expect(focused().textContent).toContain(T.BUSY);
      await pressed('close', { status: 'off' });
      expect(focused().textContent.trim()).toBe(T.WHAT_FOR);
    });

    it('goes on after a no', async () => {
      await show();
      await put({ status: 'asking', opening: OPENING });
      await pressed('no', { status: 'refused', refused: OPENING });
      expect(focused().textContent.trim()).toBe(T.REFUSED);
    });

    it('is left alone when the agent is writing somewhere else', async () => {
      await show();
      const field = document.createElement('textarea');
      document.body.append(field);
      field.focus();
      await put({ status: 'asking', opening: OPENING });
      await put({ status: 'open' });
      await nextTick();
      expect(focused()).toBe(field);
      field.remove();
    });
  });

  describe('when it is not there', () => {
    beforeEach(async () => {
      await show();
      await find('start').trigger('click');
    });

    it('says so, and what to say meanwhile', async () => {
      await put({ status: 'lost', reason: 'failed', lines: [makeLine('c1')] });
      const text = find('problem').text();
      expect(find('problem').attributes('role')).toBe('alert');
      expect(text).toContain(T.BACK_TO_NORMAL);
      expect(text).toContain(T.TRYING);
      expect(text).toContain(T.MEANWHILE_SAY);
      // What was said can still be read.
      expect(find('lines').text()).toContain('Heard c1');
      expect(find('light').exists()).toBe(false);

      await find('stop').trigger('click');
      expect(session.stop).toHaveBeenCalledOnce();
    });

    it.each(['lost', 'connecting'])(
      'says that it only needs a pause (%s)',
      async status => {
        await put({ status });
        expect(wrapper.text()).not.toContain(T.PAUSE_FIRST);
        await put({ isPauseNeeded: true });
        expect(wrapper.text()).toContain(T.PAUSE_FIRST);
      }
    );

    it.each([
      ['failed', T.BACK_TO_NORMAL, true],
      ['busy', T.BUSY, true],
      ['time', T.TIME_OVER, true],
      ['microphone', T.NO_MICROPHONE, false],
      ['not_allowed', T.NOT_ALLOWED, false],
    ])('says why it is off: %s', async (reason, text, canTryAgain) => {
      await put({ status: 'stopped', reason });
      expect(find('problem').text()).toContain(text);
      expect(find('again').exists()).toBe(canTryAgain);
    });
  });

  it('has every word in both languages, with the same gaps', () => {
    const gapsOf = words =>
      Object.fromEntries(
        Object.entries(words).map(([key, text]) => [
          key,
          text.match(/{\w+}/g)?.sort() ?? [],
        ])
      );
    expect(gapsOf(es.CALL_INTERPRETER)).toEqual(gapsOf(T));
    expect(Object.values(es.CALL_INTERPRETER).every(Boolean)).toBe(true);
  });
});
