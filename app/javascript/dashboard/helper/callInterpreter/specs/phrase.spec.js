import { partsOf, sentencesOf } from '../phrase';

const OPENING = {
  say: 'Hello, this is Ana. We record the call. Is it OK to go on?',
  sounds: 'Jelóu, dis is Ana. Ui ricórd de col. Is it oukéi tu gou on?',
  means: 'Hola, soy Ana.',
};

describe('what the agent reads aloud', () => {
  it('has each sentence with how it sounds', () => {
    expect(sentencesOf(OPENING)[1]).toEqual({
      say: 'We record the call.',
      sounds: 'Ui ricórd de col.',
    });
    expect(sentencesOf({ say: 'One. Two.', sounds: 'Uan tu.' })).toEqual([
      { say: 'One. Two.', sounds: 'Uan tu.' },
    ]);
  });

  it('has the question at the end apart', () => {
    expect(partsOf(OPENING)).toEqual({
      before: {
        say: 'Hello, this is Ana. We record the call.',
        sounds: 'Jelóu, dis is Ana. Ui ricórd de col.',
        means: 'Hola, soy Ana.',
      },
      question: {
        say: 'Is it OK to go on?',
        sounds: 'Is it oukéi tu gou on?',
      },
    });
  });

  it('never leaves the question out', () => {
    expect(partsOf({ say: 'Is it OK?', sounds: 'Is it oukéi?' })).toEqual({
      before: null,
      question: { say: 'Is it OK?', sounds: 'Is it oukéi?' },
    });
    const { before, question } = partsOf({
      ...OPENING,
      sounds: 'Jelóu. Is it oukéi?',
    });
    expect(before.say).toBe(OPENING.say);
    expect(question).toEqual({
      say: 'Is it OK to go on?',
      sounds: 'Is it oukéi?',
    });
  });
});
