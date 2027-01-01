import { createGate } from '../gate';

const TUNING = { levelDb: -45, quietMs: 350, gateMs: 600, gateDb: 18 };
const SILENT = -100;

describe('createGate', () => {
  let gate;
  let at;

  // Says what came of each frame of 40 ms.
  const hear = (level, playedLevel = SILENT, frames = 1, isAsking = false) =>
    Array.from({ length: frames }, () => {
      const answer = gate.hear({ at, level, playedLevel, isAsking });
      at += 40;
      return answer;
    });
  const passed = answers => answers.filter(({ passes }) => passes).length;

  beforeEach(() => {
    gate = createGate(TUNING);
    at = 1000;
  });

  it('sends nothing until somebody speaks', () => {
    expect(passed(hear(-60, SILENT, 50))).toBe(0);
    expect(passed(hear(-30))).toBe(1);
  });

  it('goes on for less than a second after they stop', () => {
    hear(-30);
    expect(passed(hear(-60, SILENT, 50))).toBe(24);
  });

  it('says once that they stopped, and when it was', () => {
    hear(-30, SILENT, 5);
    const stops = hear(-60, SILENT, 50).map(({ stoppedAt }) => stoppedAt);

    expect(stops.filter(stop => stop !== null)).toEqual([1200]);
    expect(stops.findIndex(stop => stop !== null)).toBe(8);

    hear(-30);
    expect(
      hear(-60, SILENT, 50).filter(({ stoppedAt }) => stoppedAt !== null)
    ).toHaveLength(1);
  });

  it('does not take a short silence for the end', () => {
    hear(-30);
    const short = hear(-60, SILENT, 7);
    expect(short.every(({ stoppedAt }) => stoppedAt === null)).toBe(true);
    expect(hear(-30)[0].isLoud).toBe(true);
  });

  // One quiet frame inside a word, just after it began to listen, is no pause.
  it('knows of no silence from before it listened', () => {
    const silences = hear(-60, SILENT, 3).map(({ silence }) => silence);
    expect(silences).toEqual([40, 80, 120]);
    hear(-30);
    expect(hear(-60)[0].silence).toBe(40);
  });

  it('forgets who was speaking, and not our voice that is coming back', () => {
    hear(-30, -20, 5);
    gate.forget();
    const after = hear(-60, SILENT, 20);
    expect(passed(after)).toBe(0);
    expect(after.every(({ stoppedAt }) => stoppedAt === null)).toBe(true);

    hear(SILENT, -20);
    gate.forget();
    expect(passed(hear(-40))).toBe(0);
  });

  it('leaves out our own voice that comes back lower', () => {
    expect(passed(hear(-53, -20, 25))).toBe(0);
    // Also loud enough to be somebody.
    expect(passed(hear(-40, -20, 25))).toBe(0);
  });

  it('leaves out what comes back late', () => {
    hear(SILENT, -20, 10);
    expect(passed(hear(-40, SILENT, 15))).toBe(0);
    expect(passed(hear(-40, SILENT, 2))).toBe(2);
  });

  it('lets somebody speak over our voice', () => {
    expect(passed(hear(-22, -20, 25))).toBe(25);
  });

  it('stops the tail of a silence when it is an echo', () => {
    hear(-30);
    expect(passed(hear(-44, -20, 5))).toBe(0);
  });

  describe('with the recording that asks to say it again', () => {
    const ask = level => hear(level, -20, 50, true);

    it('leaves out its echo, however loud, and what is said over it', () => {
      expect(passed(ask(-20))).toBe(0);
      // What was still on its way when it ended, with the pauses of a sentence.
      expect(passed(hear(-20, SILENT, 5))).toBe(0);
      expect(passed(hear(SILENT, SILENT, 3))).toBe(0);
      expect(passed(hear(-20, SILENT, 5))).toBe(0);
    });

    it('hears an answer from its first word, after the echo', () => {
      ask(-20);
      hear(-20, SILENT, 5);
      hear(SILENT, SILENT, 5);
      // Its own pauses are not another beginning.
      expect(passed(hear(-30, SILENT, 5))).toBe(5);
      hear(SILENT, SILENT, 2);
      expect(passed(hear(-30, SILENT, 5))).toBe(5);
    });

    it('hears them again soon after it when there is no pause at all', () => {
      ask(-20);
      const heard = hear(-30, SILENT, 20);
      expect(heard.findIndex(({ passes }) => passes)).toBe(15);
      expect(passed(heard)).toBe(5);
    });

    it('says that whoever was speaking has stopped', () => {
      hear(-30, SILENT, 5);
      const stops = ask(-20).filter(({ stoppedAt }) => stoppedAt !== null);
      expect(stops).toMatchObject([{ stoppedAt: 1200 }]);
    });

    it('begins again with the next one', () => {
      ask(-20);
      hear(SILENT, SILENT, 50);
      expect(passed(hear(-20))).toBe(1);
      expect(passed(ask(-20))).toBe(0);
      expect(passed(hear(-20, SILENT, 5))).toBe(0);
    });
  });
});
