// [brandpatch] The soft notes of the live assistant: one for «soon», and a
// second one below it for «late».

// A browser may keep the sound asleep until somebody touches the page. A warning
// that could not ring at its moment must not ring later.
const LATEST = 1000;
// The tab that rings keeps the turn for so long, so that the others, which see
// the same clock a few seconds later, stay silent.
const TURN = 60 * 1000;

let audio = null;

const playNote = (hertz, delay) => {
  const from = audio.currentTime + delay;
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = hertz;
  volume.gain.setValueAtTime(0, from);
  volume.gain.linearRampToValueAtTime(0.09, from + 0.03);
  volume.gain.exponentialRampToValueAtTime(0.0001, from + 0.45);
  tone.connect(volume).connect(audio.destination);
  tone.start(from);
  tone.stop(from + 0.5);
};

const canPlay = async () => {
  audio ??= new AudioContext();
  const askedAt = performance.now();
  if (audio.state !== 'running') await audio.resume();
  return performance.now() - askedAt < LATEST;
};

export const ring = async state => {
  if (!(await canPlay())) return;
  playNote(660, 0);
  if (state === 'late') playNote(495, 0.22);
};

// A lock and not the storage of the browser, which two tabs can read at once.
const takesTurn = ({ id, state }) =>
  new Promise(resolve => {
    navigator.locks.request(
      `live-assist:${state}:${id}`,
      { ifAvailable: true },
      lock => {
        resolve(!!lock);
        return (
          lock &&
          new Promise(free => {
            setTimeout(free, TURN);
          })
        );
      }
    );
  });

// Once for each clock among all the tabs. A tab that cannot play takes no turn.
export const ringOnce = async clocks => {
  if (!(await canPlay())) return;
  const turns = await Promise.all(clocks.map(takesTurn));
  const mine = clocks.filter((_, index) => turns[index]);
  if (!mine.length) return;
  ring(mine.some(({ state }) => state === 'late') ? 'late' : 'soon');
};
