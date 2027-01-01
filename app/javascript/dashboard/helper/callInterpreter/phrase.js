// [brandpatch] What the agent reads aloud, sentence by sentence, with how each one
// sounds.

const split = text => text.split(/(?<=[.?!])\s+/);

/** @returns {Object[]} `{ say, sounds }`: all in one when they do not match. */
export const sentencesOf = ({ say, sounds = '' }) => {
  const [said, sounding] = [split(say), split(sounds)];
  if (said.length !== sounding.length) return [{ say, sounds }];
  return said.map((text, index) => ({ say: text, sounds: sounding[index] }));
};

/**
 * The question at the end apart from what comes before it, which can be long.
 * @returns {Object} `{ before, question }`. Without `before` when it is all there is.
 */
export const partsOf = ({ say, sounds = '', means = '' }) => {
  if (split(say).length === 1)
    return { before: null, question: { say, sounds } };
  const sentences = sentencesOf({ say, sounds });
  // When they do not match, the question is in both places and never out of sight.
  const rest = sentences.length > 1 ? sentences.slice(0, -1) : sentences;
  return {
    before: {
      say: rest.map(one => one.say).join(' '),
      sounds: rest.map(one => one.sounds).join(' '),
      means,
    },
    question: { say: split(say).at(-1), sounds: split(sounds).at(-1) },
  };
};
