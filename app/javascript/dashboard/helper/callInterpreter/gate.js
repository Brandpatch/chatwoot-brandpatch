// [brandpatch] Whether what is heard from one side of a call is somebody who
// speaks, a silence, or the echo of the voice that is sounding on that side.
import { FRAME_MS } from './frames';

// After somebody stops, the silence goes on being sent for so long.
const TAIL_MS = 1000;
// Longer than any pause in the last second of the recordings that ask somebody to
// say it again, so after it nobody hears their echo.
const PAUSE_MS = 200;

export const createGate = ({ levelDb, quietMs, gateMs, gateDb }) => {
  // How loud each of the last frames of our own voice was.
  let played = [];
  // Since when it listens, and when they last spoke.
  let beganAt = null;
  let spokeAt = -Infinity;
  let isSpeaking = false;
  // When the recording last sounded, and how long it has been quiet since.
  let askedAt = -Infinity;
  let quiet = 0;

  // Nothing passes while the recording sounds, however loud: whoever hears it is
  // asked to begin again. After it, their answer comes behind a pause, and what
  // comes at once is the echo.
  const isAsked = ({ at, level, isAsking }) => {
    if (isAsking) {
      askedAt = at;
      quiet = 0;
    } else if (quiet < PAUSE_MS) {
      quiet = level < levelDb ? quiet + FRAME_MS : 0;
    }
    return at - askedAt <= gateMs && quiet < PAUSE_MS;
  };

  return {
    /**
     * @param {Object} frame - Forty milliseconds of one side.
     * @param {number} frame.at - When it began.
     * @param {number} frame.level - How loud it is, in dBFS.
     * @param {number} frame.playedLevel - And what we were playing to that side.
     * @param {boolean} [frame.isAsking] - Whether it was the recording.
     * @returns {Object} `silence`: how long they have been quiet for sure. Of what was
     *   before the first frame nobody knows.
     */
    hear({ at, level, playedLevel, isAsking = false }) {
      beganAt ??= at;
      played = [
        ...played.filter(frame => at - frame.at <= gateMs),
        { at, level: playedLevel },
      ];
      const loudest = Math.max(...played.map(frame => frame.level));
      const isEcho =
        isAsked({ at, level, isAsking }) ||
        (loudest >= levelDb && level <= loudest - gateDb);
      const isLoud = level >= levelDb && !isEcho;

      const end = at + FRAME_MS;
      if (isLoud) {
        spokeAt = end;
        isSpeaking = true;
      }
      const silence = end - Math.max(spokeAt, beganAt);
      const hasStopped = isSpeaking && silence >= quietMs;
      if (hasStopped) isSpeaking = false;

      return {
        isLoud,
        silence,
        // Once for each time that they stop, with when it was.
        stoppedAt: hasStopped ? spokeAt : null,
        passes: isLoud || (!isEcho && end - spokeAt < TAIL_MS),
      };
    },

    /** What they said until now was for nobody here: it has no end and no tail. */
    forget() {
      spokeAt = -Infinity;
      isSpeaking = false;
    },
  };
};
