// [brandpatch] What both people said in a call with an interpreter, line by line.
// Texts come whole each time and may change until they are settled.
import { isInBoth } from './numbers';

const MOST_LINES = 200;
const LANGUAGES = { agent: ['es', 'en'], customer: ['en', 'es'] };

const keyOf = (session, id) => `${session} ${id}`;

/**
 * @param {Object[]} lines
 * @param {string} session - Ids begin again in each connection.
 * @param {Object} message - `{ id, lane, part, text, settled }`. `part`: what was
 *   `said`, or what the other person `heard`.
 */
export const applyText = (lines, session, message) => {
  const { id, lane, part, text, settled } = message;
  const key = keyOf(session, id);
  const line = lines.find(one => one.key === key);
  if (!line) {
    const parts = { said: { text: '' }, heard: { text: '' } };
    parts[part] = { text, settled };
    const order = (lines.at(-1)?.order ?? 0) + 1;
    const added = { key, session, id, lane, order, ...parts };
    return [...lines, added].slice(-MOST_LINES);
  }
  if (line[part].settled) return lines;
  return lines.map(one =>
    one === line ? { ...one, [part]: { text, settled } } : one
  );
};

/**
 * What came of the voice of a line.
 * @param {string} outcome - `heard`, or `cut` when the other person did not hear
 *   all of it.
 */
export const applyVoice = (lines, session, id, outcome) =>
  lines.map(line =>
    line.key === keyOf(session, id) && !line.voice
      ? { ...line, voice: outcome }
      : line
  );

// Everything that was still to be said aloud is not said any more.
export const cutVoices = lines =>
  lines.map(line => (line.voice ? line : { ...line, voice: 'cut' }));

export const dropLine = (lines, session, id) =>
  lines.filter(({ key }) => key !== keyOf(session, id));

// A connection that was cut leaves lines that nobody will finish.
export const settleLines = lines =>
  lines
    .filter(({ said, heard }) => said.text || heard.text)
    .map(line => ({
      ...line,
      said: { ...line.said, settled: true },
      heard: { ...line.heard, settled: true },
    }));

/**
 * What came out wrong and nobody has put right: a number, a day, an hour or a unit.
 * @param {Object[]} warnings
 * @param {Object[]} lines
 * @param {Object} warning - `{ session, id, lane, said, heard, again }`.
 */
export const addWarning = (warnings, lines, warning) => {
  const key = keyOf(warning.session, warning.id);
  const { order = 0 } =
    lines.find(line => line.key === key) ?? lines.at(-1) ?? {};
  // It was said again and it is still wrong: it is one warning, the new one.
  const isTheSame = ({ lane, said }) =>
    lane === warning.lane &&
    said.length > 0 &&
    said.every(one => warning.said.includes(one));
  return [
    ...warnings.filter(one => one.key !== key && !isTheSame(one)),
    { ...warning, key, order },
  ];
};

// A warning is over when the same person has said again what came out wrong, and it
// came out right. Of the agent, once the customer has heard it. Nothing else that
// they say takes it away.
export const openWarnings = (warnings, lines) => {
  const isRight = line =>
    line.said.settled &&
    line.heard.settled &&
    (line.lane === 'customer' || line.voice === 'heard') &&
    !warnings.some(({ key }) => key === line.key);
  const isOver = ({ lane, order, said }) => {
    const later = lines
      .filter(line => line.lane === lane && line.order > order && isRight(line))
      .map(line => ({ said: line.said.text, heard: line.heard.text }));
    return (
      said.length > 0 &&
      said.every(one =>
        later.some(texts => isInBoth(one, texts, LANGUAGES[lane]))
      )
    );
  };
  const open = warnings.filter(warning => !isOver(warning));
  return open.length < warnings.length ? open : warnings;
};
