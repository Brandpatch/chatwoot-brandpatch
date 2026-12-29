import { watch } from 'vue';

const READING_TIME = 400;

/**
 * Nobody has read in so little time what has just been put on the screen: a click
 * that comes right after a change was for what was in that place before.
 * @param {Function} source - What is shown and in which order. Never the seconds of a clock.
 * @returns {Function} Handler for `@click.capture`, which stops those clicks.
 */
export function useJustMoved(source) {
  let movedAt = -Infinity;
  watch(
    () => JSON.stringify(source()),
    () => {
      movedAt = performance.now();
    }
  );

  return event => {
    if (performance.now() - movedAt > READING_TIME) return;
    event.preventDefault();
    event.stopPropagation();
  };
}
