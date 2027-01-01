import {
  addWarning,
  applyText,
  applyVoice,
  cutVoices,
  dropLine,
  openWarnings,
  settleLines,
} from '../lines';

const text = (id, part, words, settled = false) => ({
  id,
  lane: id[0] === 'a' ? 'agent' : 'customer',
  part,
  text: words,
  settled,
});

describe('the lines of a call with an interpreter', () => {
  const build = (...messages) =>
    messages.reduce((lines, message) => applyText(lines, 'one', message), []);
  const words = lines =>
    lines.map(({ said, heard }) => [said.text, heard.text]);

  it('replaces the whole text each time, also with a shorter one', () => {
    const lines = build(
      text('c1', 'said', 'the app will'),
      text('c1', 'heard', 'la aplicación va a'),
      text('c1', 'said', 'the app'),
      text('c1', 'heard', 'la app')
    );
    expect(words(lines)).toEqual([['the app', 'la app']]);
  });

  it('never changes what is settled', () => {
    const lines = build(
      text('c1', 'said', 'fifty', true),
      text('c1', 'said', 'fifteen')
    );
    expect(words(lines)).toEqual([['fifty', '']]);
  });

  it('keeps the order in which they began', () => {
    const lines = build(
      text('a1', 'said', 'uno'),
      text('c1', 'said', 'one'),
      text('a1', 'heard', 'one')
    );
    expect(lines.map(({ id }) => id)).toEqual(['a1', 'c1']);
  });

  it('does not mix the lines of two connections', () => {
    const lines = applyText(
      build(text('a1', 'said', 'uno', true)),
      'two',
      text('a1', 'said', 'dos')
    );
    expect(words(lines)).toEqual([
      ['uno', ''],
      ['dos', ''],
    ]);
    expect(words(dropLine(lines, 'two', 'a1'))).toEqual([['uno', '']]);
  });

  it('keeps the last two hundred', () => {
    const all = Array.from({ length: 205 }, (_, n) =>
      text(`a${n + 1}`, 'said', String(n + 1))
    );
    const lines = build(...all);
    expect(lines).toHaveLength(200);
    expect(lines[0].id).toBe('a6');
  });

  it('knows what the other person did not hear', () => {
    const lines = build(text('a1', 'said', 'uno'), text('a2', 'said', 'dos'));
    const heard = applyVoice(lines, 'one', 'a1', 'heard');

    expect(cutVoices(heard).map(({ voice }) => voice)).toEqual([
      'heard',
      'cut',
    ]);
    // What was heard was heard, whatever comes later.
    expect(applyVoice(heard, 'one', 'a1', 'cut')[0].voice).toBe('heard');
  });

  it('settles what a cut connection left, without empty lines', () => {
    const lines = settleLines(
      build(text('a1', 'said', 'uno'), text('a2', 'said', ''))
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].said.settled && lines[0].heard.settled).toBe(true);
  });

  describe('the numbers that came out wrong', () => {
    let lines;
    let warnings;
    const LANES = { a: 'agent', c: 'customer' };
    // One sentence, and what the other person heard of it.
    const tell = (
      id,
      said,
      heard,
      { session = 'one', voice = 'heard' } = {}
    ) => {
      lines = applyText(lines, session, text(id, 'said', said, true));
      lines = applyText(lines, session, text(id, 'heard', heard, true));
      if (voice) lines = applyVoice(lines, session, id, voice);
      warnings = openWarnings(warnings, lines);
    };
    const warn = (id, said, heard, session = 'one') => {
      const warning = { session, id, lane: LANES[id[0]], said, heard };
      warnings = addWarning(warnings, lines, warning);
    };
    const open = () => warnings.map(({ id }) => id);

    beforeEach(() => {
      lines = [];
      warnings = [];
      tell('a1', 'Son 50 dólares.', 'It is 15 dollars.');
      warn('a1', ['50'], ['15']);
    });

    it('stay whatever else the same person says', () => {
      tell('a2', '¿Verdad?', 'Right?');
      tell(
        'a3',
        'Cierre la aplicación y ábrala.',
        'Close the app and open it.'
      );
      tell('a4', 'Son 7 días.', 'It is 7 days.');
      expect(open()).toEqual(['a1']);
    });

    it('are over when it is said again and comes out right', () => {
      tell('a2', 'Repito: cincuenta dólares.', 'I repeat: fifty dollars.');
      expect(open()).toEqual([]);
    });

    it('are not while the customer has not heard it', () => {
      const again = ['Repito: 50 dólares.', 'I repeat: 50 dollars.'];
      tell('a2', ...again, { voice: null });
      tell('a3', ...again, { voice: 'cut' });
      expect(open()).toEqual(['a1']);
    });

    it('are not when the other person says it', () => {
      tell('c1', 'So 50 dollars?', '¿Entonces 50 dólares?');
      expect(open()).toEqual(['a1']);
    });

    it('are not because of what was said before', () => {
      lines = [];
      warnings = [];
      tell('a1', 'Son 50 dólares.', 'It is 50 dollars.');
      // The service may warn before it gives any text.
      warn('a2', ['50'], ['15']);
      tell('a2', 'Sí, 50.', 'Yes, 15.');
      expect(open()).toEqual(['a2']);
    });

    it('are one when it is said again and is still wrong', () => {
      warn('a2', ['50'], ['15']);
      tell('a2', 'Repito: 50.', 'I repeat: 15.');
      expect(open()).toEqual(['a2']);
      tell('a3', 'Repito: 50.', 'I repeat: 50.');
      expect(open()).toEqual([]);
    });

    it('may be put right little by little', () => {
      warn('a2', ['3', '30'], []);
      tell('a2', '3 días y 30 dólares.', 'Days and dollars.');
      tell('a3', 'Repito: 3 días.', 'I repeat: 3 days.');
      expect(open()).toEqual(['a1', 'a2']);
      tell('a4', 'Y 30 dólares.', 'And 30 dollars.');
      expect(open()).toEqual(['a1']);
    });

    it('do not take the place of each other', () => {
      warn('c1', ['7'], ['17']);
      tell('c1', 'Seven days.', '17 días.', { voice: null });
      tell('c2', 'Okay.', 'Está bien.', { voice: null });
      expect(open()).toEqual(['a1', 'c1']);
      // What the customer says is read, also without a voice.
      tell('c3', 'I said seven.', 'Dije siete.', { voice: null });
      expect(open()).toEqual(['a1']);
    });

    it('can be put right after the line came back', () => {
      tell('a1', 'Repito: 50.', 'I repeat: 50.', { session: 'two' });
      expect(open()).toEqual([]);
    });

    it('stay when nobody said the number: only the agent can tell', () => {
      warnings = [];
      warn('a2', [], ['15']);
      tell('a2', 'Le escribo.', 'I will write to you at 15.');
      tell('a3', 'Le escribo luego.', 'I will write to you later.');
      expect(open()).toEqual(['a2']);
    });
  });
});
