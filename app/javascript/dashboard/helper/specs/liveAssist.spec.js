import {
  agoText,
  applyMark,
  clocksOf,
  clockText,
  daysBetween,
  isFitted,
  isMine,
  nextOffset,
  pollEvery,
  replaceView,
  settledView,
  situationOf,
  stepsNow,
  timerAt,
  turnedOf,
  urgentOf,
  whileTalking,
} from '../liveAssist';

const NOW = 1798000000000;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const ME = { id: 7, name: 'Eva', admin: false, chats: true, calls: true };

// A wait of three minutes with so many seconds left.
const waitOf = (left, more = {}) => ({
  key: '900',
  kind: 'promise',
  startedAt: NOW + left * SECOND - 3 * MINUTE,
  warnAt: NOW + (left - 60) * SECOND,
  dueAt: NOW + left * SECOND,
  ...more,
});
const rowOf = (conversationId, left, more = {}) => ({
  conversationId,
  customer: { firstName: `Customer ${conversationId}` },
  ...waitOf(left, more),
});
const stepOf = (id, more = {}) => ({
  id,
  done: false,
  needed: true,
  optional: false,
  ...more,
});
const cardOf = (steps, more = {}) => ({
  id: 'card',
  over: false,
  say: [],
  steps,
  ...more,
});
const viewOf = (more = {}) => ({
  id: 'chat:1:100',
  kind: 'chat',
  conversationId: 100,
  status: 'open',
  agent: { id: 7, name: 'Eva' },
  assigned: { id: 7, name: 'Eva' },
  customer: { firstName: 'Ana' },
  checks: [
    { id: 'first', state: 'done', quote: 'Hello', by: 'rule' },
    { id: 'last', state: 'open', quote: null, by: null },
  ],
  card: null,
  timer: null,
  ...more,
});
const dataOf = (more = {}) => ({
  me: ME,
  chat: null,
  call: null,
  timers: [],
  ...more,
});
const clocksAt = (data, seconds = 0) => clocksOf(data, NOW + seconds * SECOND);

describe('liveAssist helper', () => {
  it('writes the time short, with hours only when there are', () => {
    const times = [0, 9, 180, 725, 3900, -5].map(s => clockText(s * SECOND));
    expect(times).toEqual(['0:00', '0:09', '3:00', '12:05', '1:05:00', '0:00']);
  });

  it('goes from calm to soon and to late at the moment the server said', () => {
    const at = seconds => {
      const { state, time } = timerAt(waitOf(180), NOW + seconds * SECOND);
      return `${state} ${time}`;
    };
    expect(at(0)).toBe('running 3:00');
    expect(at(119.9)).toBe('running 1:01');
    expect(at(120)).toBe('soon 1:00');
    expect(at(179.5)).toBe('soon 0:01');
    // Late, it is the whole wait of the customer and not only what went over.
    expect(at(180)).toBe('late 3:00');
    expect(at(250.7)).toBe('late 4:10');
  });

  it('keeps the time of the quickest answer, and starts again after a sleep', () => {
    expect(nextOffset(null, 5000)).toBe(5000);
    expect(nextOffset(5000, 4800)).toBe(5000);
    expect(nextOffset(5000, 5120)).toBe(5120);
    expect(nextOffset(5000, 65000)).toBe(65000);
    expect(nextOffset(5000, 1000)).toBe(1000);
  });

  it('asks less when nobody looks, and less and less when nobody answers', () => {
    expect(pollEvery({ isShown: true, silence: 0 })).toBe(2000);
    expect(pollEvery({ isShown: false, silence: 0 })).toBe(5000);
    expect(pollEvery({ isShown: true, silence: 13 * SECOND })).toBe(5000);
    expect(pollEvery({ isShown: true, silence: 2 * MINUTE })).toBe(30000);
  });

  it('asks more often while something is about to be ready, and only then', () => {
    const soon = { isShown: true, silence: 0, isSoon: true };
    expect(pollEvery(soon)).toBe(450);
    expect(pollEvery({ ...soon, isShown: false })).toBe(5000);
    expect(pollEvery({ ...soon, silence: 13 * SECOND })).toBe(5000);
  });

  it('knows a view of this agent from the one of somebody else', () => {
    expect(isMine(viewOf(), ME)).toBe(true);
    expect(isMine(viewOf({ agent: { id: 8 } }), ME)).toBe(false);
    expect(isMine(viewOf({ agent: null }), ME)).toBe(false);
    expect(isMine(null, ME)).toBe(false);
  });

  describe('clocks', () => {
    it('puts the most urgent first and does not repeat the one on screen', () => {
      const chat = viewOf({ timer: waitOf(100) });
      const timers = [rowOf(100, 100), rowOf(300, 40)];
      const clocks = clocksAt(dataOf({ chat, timers }));

      expect(clocks.map(({ conversationId }) => conversationId)).toEqual([
        300, 100,
      ]);
      expect(clocks[1]).toMatchObject({
        name: 'Ana',
        dueAt: NOW + 100 * SECOND,
        state: 'running',
        time: '1:40',
      });
    });

    it('counts a chat assigned to this agent where somebody else wrote', () => {
      const timer = waitOf(-10);
      const attended = viewOf({ agent: { id: 8 }, timer });
      const ofOther = { ...attended, assigned: { id: 8 } };
      expect(clocksAt(dataOf({ chat: attended }))).toHaveLength(1);
      expect(clocksAt(dataOf({ chat: ofOther }))).toEqual([]);
    });

    it('does not take a customer on the phone for one who waits', () => {
      const data = dataOf({
        chat: viewOf({ timer: waitOf(-10, { kind: 'waiting' }) }),
        timers: [
          rowOf(100, -10, { kind: 'waiting' }),
          rowOf(300, -10, { kind: 'waiting' }),
        ],
      });
      const waiting = call =>
        clocksAt(whileTalking(data, call)).map(clock => clock.conversationId);
      expect(waiting(null)).toEqual([100, 300]);
      expect(waiting({ conversationId: 100 })).toEqual([300]);

      // What the agent promised goes on.
      const promised = dataOf({ chat: viewOf({ timer: waitOf(50) }) });
      const talking = whileTalking(promised, { conversationId: 100 });
      expect(clocksAt(talking)).toHaveLength(1);
    });

    it('counts the ones that are worst, and not a card nor who has time', () => {
      const chat = viewOf({ card: cardOf([]), timer: waitOf(100) });
      const urgentAt = (timers, seconds) =>
        urgentOf(clocksAt(dataOf({ chat, timers }), seconds));
      const timers = [rowOf(300, 30), rowOf(301, -1), rowOf(302, -90)];

      expect(urgentAt([])).toEqual({ state: null, count: 0 });
      expect(urgentAt(timers.slice(0, 1))).toEqual({ state: 'soon', count: 1 });
      expect(urgentAt(timers)).toEqual({ state: 'late', count: 2 });
      // It goes on without another answer.
      expect(urgentAt([], 101).state).toBe('late');
    });

    it('does not warn an administrator who is off about their own chats', () => {
      const me = { ...ME, admin: true, chats: false, calls: false };
      const chat = viewOf({ card: cardOf([]), timer: waitOf(-1) });
      const data = dataOf({ me, chat });

      expect(clocksAt(data)).toEqual([]);
    });

    it('is news once when soon and once when late, and not on arrival', () => {
      let heard = null;
      const newsAt = (seconds, left = 90) => {
        const timers = [rowOf(300, left), rowOf(301, -5)];
        const turned = turnedOf(clocksAt(dataOf({ timers }), seconds), heard);
        heard = turned.heard;
        return turned.news.map(
          ({ conversationId, state }) => `${conversationId} ${state}`
        );
      };
      expect([0, 10, 30, 31, 90, 91].map(seconds => newsAt(seconds))).toEqual([
        [],
        [],
        ['300 soon'],
        [],
        ['300 late'],
        [],
      ]);
      // More time was asked for: it is another wait, and it warns again.
      expect([newsAt(92, 390), newsAt(331, 390)]).toEqual([[], ['300 soon']]);
    });
  });

  describe('steps for now', () => {
    const ids = card => stepsNow(card).map(({ id }) => id);

    it('are the ones that the server says, or the ones of its sentences', () => {
      const stepsWith = nows =>
        ['one', 'two', 'three'].map((id, at) => stepOf(id, { now: nows[at] }));
      const say = [{ step: 'two' }];
      const idsWith = (...nows) => ids(cardOf(stepsWith(nows), { say }));
      expect(idsWith(false, true, true)).toEqual(['two', 'three']);
      expect(idsWith(false, false, false)).toEqual([]);
      expect(idsWith()).toEqual(['two']);
    });

    it('are, without a sentence, the first one left after the last one done', () => {
      const steps = [
        stepOf('one'),
        stepOf('two', { done: true }),
        stepOf('three', { needed: false }),
        stepOf('four', { optional: true }),
        stepOf('five'),
      ];
      expect(ids(cardOf(steps))).toEqual(['five']);
      expect(ids(cardOf(steps.slice(0, 4)))).toEqual(['one']);
      expect(ids(cardOf(steps, { over: true }))).toEqual([]);
    });
  });

  describe('the sentence that fits best', () => {
    const sayOf = es => ({ step: 'one', text: { es, en: es } });
    const taskOf = (key, es, more = {}) => ({
      key,
      say: es && { es, en: es },
      ...more,
    });
    const withSay = (says, task) =>
      viewOf({ card: { id: 'card', say: says.map(sayOf) }, task });
    const says = ({ card }) => card.say.map(({ text }) => text.es);
    const approved = withSay(['A', 'B'], taskOf('a', 'A'));
    const chosen = withSay(['B', 'A'], taskOf('b', 'B', { insteadOf: 'a' }));

    it('comes in the place of the task, and the rest stays where it was', () => {
      const view = settledView(chosen, { shown: approved, used: null });
      expect(view.task).toEqual(chosen.task);
      expect(says(view)).toEqual(['A', 'B']);
    });

    it('stays out once the agent has used the one that was there', () => {
      const next = { shown: approved, used: approved };
      expect(settledView(chosen, next).task).toEqual(approved.task);
      // Until there is something else to do.
      const other = withSay(['C'], taskOf('c', 'C'));
      expect(settledView(other, next)).toEqual(other);
      // The one of another conversation says nothing about this one.
      const elsewhere = { ...approved, id: 'chat:1:43' };
      const { task } = settledView(chosen, { shown: null, used: elsewhere });
      expect(task).toEqual(chosen.task);
    });

    describe('when it changes more than once', () => {
      // The three are for the same moment, and `insteadOf` is always the first.
      const NAMES = ['A', 'B', 'C'];
      const third = withSay(NAMES, taskOf('c', 'C', { insteadOf: 'a' }));
      const onScreen = { shown: chosen, used: chosen };
      const taskNow = (view, state) => settledView(view, state).task;

      it('stays out too, also when the first one comes back', () => {
        expect(taskNow(third, onScreen)).toEqual(chosen.task);
        const first = withSay(NAMES, approved.task);
        expect(taskNow(first, onScreen)).toEqual(chosen.task);
        // In the list of the card they all are.
        expect(says(settledView(third, onScreen))).toEqual(['B', 'A', 'C']);
      });

      it('comes once the one that was used is not offered any more', () => {
        const left = withSay(['A', 'C'], third.task);
        expect(taskNow(left, onScreen)).toEqual(third.task);
        // And then the other one does not take its place.
        const state = { shown: third, used: chosen };
        expect(taskNow(third, state)).toEqual(third.task);
      });

      it('takes what is new of the same sentence', () => {
        const same = withSay(NAMES, { ...chosen.task, title: 'new' });
        expect(taskNow(same, onScreen)).toEqual(same.task);
      });
    });

    it('is the first one for who opens the conversation then', () => {
      const view = settledView(chosen, { shown: null, used: null });
      expect(says(view)).toEqual(['B', 'A']);
    });

    it('puts the sentences that are new after the ones that were there', () => {
      const next = withSay(['C', 'B', 'A'], null);
      const view = settledView(next, { shown: approved, used: null });
      expect(says(view)).toEqual(['A', 'B', 'C']);
    });

    it('leaves another card, and a view without any, as they come', () => {
      const other = { ...chosen, card: { ...chosen.card, id: 'other' } };
      const next = { shown: approved, used: null };
      expect(settledView(other, next)).toEqual(other);
      expect(settledView(viewOf(), next)).toEqual(viewOf());
    });

    it('is known by the task that it took the place of', () => {
      expect(isFitted(chosen, { es: 'B' })).toBe(true);
      expect(isFitted(chosen, { es: 'A' })).toBe(false);
      expect(isFitted(approved, { es: 'A' })).toBe(false);
      expect(isFitted(viewOf({ task: null }), { es: 'A' })).toBe(false);
      const without = viewOf({ task: taskOf('c', null, { insteadOf: 'a' }) });
      expect(isFitted(without, undefined)).toBe(false);
    });
  });

  it('counts the midnights between two moments', () => {
    const at = (day, hour) => new Date(2026, 10, day, hour).getTime();
    expect(daysBetween(at(20, 0), at(20, 23))).toBe(0);
    expect(daysBetween(at(20, 23), at(21, 1))).toBe(1);
    expect(daysBetween(at(20, 1), at(29, 23))).toBe(9);
    // Over a change of hour.
    expect(daysBetween(at(1, 0), at(2, 0))).toBe(1);
    expect(daysBetween(at(1, 0), at(1, 23))).toBe(0);
  });

  describe('marks', () => {
    const card = cardOf([stepOf('one'), stepOf('two')]);
    const view = viewOf({ card, timer: waitOf(100) });

    it('are seen at once', () => {
      const unticked = applyMark(view, { check: 'first', done: false });
      expect(unticked.checks[0]).toMatchObject({
        state: 'open',
        quote: null,
        by: 'agent',
      });
      const stepped = applyMark(view, {
        card: 'card',
        step: 'one',
        done: true,
      });
      expect(stepped.card.steps.map(({ done }) => done)).toEqual([true, false]);
      const closed = applyMark(view, { card: 'card', state: 'closed' });
      expect(closed.card).toBeNull();
      expect(applyMark(view, { timer: 'dismiss' }).timer).toBeNull();
      expect(applyMark(view, { timer: 'start', minutes: 5 })).toBe(view);
    });

    it('take the task to ask for more time away with its clock', () => {
      const withTask = kind => ({ ...view, task: { key: kind, kind } });
      const taskAfter = kind =>
        applyMark(withTask(kind), { timer: 'dismiss' }).task;
      expect(taskAfter('more_time')).toBeNull();
      expect(taskAfter('step')).toMatchObject({ kind: 'step' });
    });

    it('take the clock that was removed out of the list too', () => {
      const timers = [rowOf(100, 100), rowOf(300, 40)];
      const data = replaceView(
        dataOf({ chat: view, timers }),
        applyMark(view, { timer: 'dismiss' })
      );
      expect(clocksAt(data).map(clock => clock.conversationId)).toEqual([300]);
    });

    it('change nothing once that conversation is not on the screen', () => {
      const data = dataOf({ chat: view });
      expect(replaceView(data, viewOf({ id: 'chat:1:999' }))).toBe(data);
    });
  });

  it('has one word for each situation', () => {
    const situation = (more = {}, about = {}) =>
      situationOf(
        { me: ME, chat: null, known: true, ...more },
        { isAnswered: true, ...about }
      );
    const off = { ...ME, chats: false, calls: false };

    expect(situation({ me: null })).toBe('loading');
    expect(situation({}, { isAnswered: false })).toBe('loading');
    expect(situation({ me: off })).toBe('off');
    expect(situation({ me: { ...off, admin: true } })).toBe('offAdmin');
    expect(situation({ me: { ...ME, chats: false } })).toBe('onlyCalls');
    expect(situation()).toBe('notYours');
    expect(situation({ known: false })).toBe('unknown');
    const isTalking = { isTalking: true };
    expect(situation({ known: false }, isTalking)).toBe('notHeard');
    expect(situation({ me: { ...ME, calls: false } }, isTalking)).toBe(
      'onlyChats'
    );
    const nobody = viewOf({ agent: null });
    expect(situation({ chat: nobody })).toBe('nobody');
    expect(situation({ chat: { ...nobody, status: 'pending' } })).toBe('bot');
    expect(situation({ chat: viewOf() })).toBe('chat');
  });

  it('says how long ago', () => {
    const units = {
      now: 'now',
      minutes: value => `${value} min`,
      hours: value => `${value} h`,
      days: value => `${value} d`,
    };
    const ago = [1 / 3, 5, 90, 3000].map(m => agoText(m * MINUTE, units));
    expect(ago).toEqual(['now', '5 min', '1 h', '2 d']);
  });
});
