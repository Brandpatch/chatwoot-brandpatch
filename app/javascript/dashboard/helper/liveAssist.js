// [brandpatch] What the live assistant shows and when it warns. Pure functions:
// the time, the views and who is asking always come from outside. Its answers are
// described in the contract of the assistant's service, which is another
// repository: a `view` is one chat or one call, a `card` the steps of what is
// happening in it, and a `timer` the time a customer has been told to wait.

const SECOND = 1000;
const MINUTE = 60 * SECOND;

export const clockText = ms => {
  const seconds = Math.max(0, Math.round(ms / SECOND));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const twoDigits = value => String(value).padStart(2, '0');
  return hours
    ? `${hours}:${twoDigits(minutes)}:${twoDigits(seconds % 60)}`
    : `${minutes}:${twoDigits(seconds % 60)}`;
};

const stateAt = ({ warnAt, dueAt }, now) => {
  if (now >= dueAt) return 'late';
  return now >= warnAt ? 'soon' : 'running';
};

// Worked out here and not taken from the answer: it goes on changing between two
// answers, and without a connection. Late, the time is the whole wait of the
// customer and not only what went over.
export const timerAt = (timer, now) => {
  const { startedAt, dueAt } = timer;
  const state = stateAt(timer, now);
  const left = Math.ceil((dueAt - now) / SECOND) * SECOND;
  const waited = Math.floor((now - startedAt) / SECOND) * SECOND;
  return { state, time: clockText(state === 'late' ? waited : left) };
};

// How far the server's clock is from the one of this page, which only counts up
// and nobody can set. An answer arrives some milliseconds after it was written,
// so the largest of several is the closest one. A big difference means that the
// computer slept, and then only the new one counts.
export const nextOffset = (held, sample) =>
  held === null || Math.abs(sample - held) > 1500
    ? sample
    : Math.max(held, sample);

// A little less than the pulse of the page, or a pulse that comes some
// milliseconds early would be missed.
const SOON_GAP = 450;

// Milliseconds between two questions. `silence` is the time since the last
// answer: a service that is down, or that this browser may not ask, is asked
// less and less. `isSoon`: it said that something new is about to be ready.
export const pollEvery = ({ isShown, silence, isSoon = false }) => {
  if (silence > MINUTE) return 30 * SECOND;
  if (silence > 12 * SECOND || !isShown) return 5 * SECOND;
  return isSoon ? SOON_GAP : 2 * SECOND;
};

const isPerson = (person, me) =>
  !!person && !!me && String(person.id) === String(me.id);

// `agent` is who attends the customer: in a chat, the last person who wrote.
// `assigned` is the one of Chatwoot, who may be another one.
export const isMine = (view, me) => isPerson(view?.agent, me);

// An administrator who is off gets the views too, but no help while they work.
const isOn = ({ kind }, me) => (kind === 'call' ? me.calls : me.chats);
export const isHelped = (view, me) => isMine(view, me) && isOn(view, me);

const isSameConversation = (one, other) =>
  String(one.conversationId) === String(other.conversationId);

// The clock is also of the person who has the chat assigned: whoever wrote in it
// once may have gone away.
const hasClock = (view, me) =>
  !!view?.timer &&
  isOn(view, me) &&
  (isMine(view, me) || isPerson(view.assigned, me));

// Whoever wrote in the chat of another person does not say for them that the
// customer needs no answer.
export const canDismiss = ({ timer, assigned }, me) =>
  timer.kind !== 'waiting' || !assigned || isPerson(assigned, me);

const isClockOf = (view, row) =>
  !!view?.timer &&
  isSameConversation(view, row) &&
  view.timer.dueAt === row.dueAt;

// While they talk on the phone, what that same customer wrote before is not a
// customer who waits for an answer. `call` is the one of Chatwoot.
export const whileTalking = (data, call) => {
  if (!call) return data;
  const isAnswered = (conversationId, timer) =>
    timer?.kind === 'waiting' && isSameConversation({ conversationId }, call);
  const { chat, timers } = data;
  return {
    ...data,
    chat:
      chat && isAnswered(chat.conversationId, chat.timer)
        ? { ...chat, timer: null }
        : chat,
    timers: timers.filter(timer => !isAnswered(timer.conversationId, timer)),
  };
};

// All the clocks of this person, the most urgent first. The ones of the views
// come from them, which are newer than the list after a press.
export const clocksOf = ({ me, chat, call, timers }, now) => {
  const views = [call, chat];
  const rows = [
    ...views
      .filter(view => hasClock(view, me))
      .map(({ conversationId, customer, timer }) => ({
        ...timer,
        conversationId,
        customer,
      })),
    ...timers.filter(row => !views.some(view => isClockOf(view, row))),
  ];
  return rows
    .map(row => ({
      id: `${row.conversationId}:${row.dueAt}`,
      conversationId: row.conversationId,
      name: row.customer?.firstName || null,
      dueAt: row.dueAt,
      ...timerAt(row, now),
    }))
    .sort((one, other) => one.dueAt - other.dueAt);
};

// The steps to do now: the server says which. An older one only says it with the
// sentences that it offers, and without them it is the first one left after the
// last one that is done, so that what was skipped does not hold back the rest.
export const stepsNow = card => {
  if (card.over) return [];
  const steps = card.steps.filter(({ needed }) => needed !== false);
  if (steps.some(({ now }) => now !== undefined)) {
    return steps.filter(({ now }) => now);
  }
  const offered = card.say.map(({ step }) => step);
  const chosen = steps.filter(({ id }) => offered.includes(id));
  if (chosen.length) return chosen;
  const isLeft = step => !step.done && !step.optional;
  const lastDone = steps.map(({ done }) => done).lastIndexOf(true);
  const next = steps.slice(lastDone + 1).find(isLeft) ?? steps.find(isLeft);
  return next ? [next] : [];
};

// Several sentences may be approved for the same moment, and the service puts
// first the one that fits this customer. `insteadOf` is the key of the task that
// was there before any of them, also when it changes a second time.
const momentOf = ({ key, insteadOf }) => insteadOf ?? key;

// One sentence in the place of another, and not something else to do.
export const isSwap = (before, task) =>
  !!before &&
  !!task &&
  before.key !== task.key &&
  momentOf(before) === momentOf(task);

// What was said is not offered again. Without a sentence it is only what to do.
const isOffered = ({ card }, { say }) =>
  !say || !card || card.say.some(({ text }) => text.es === say.es);

// What is on the screen does not change places for that, and a task stays once
// the agent has used it, for as long as it is offered. `shown` is the same view as
// it was until now, and `used` the last one in which something was used.
export const settledView = (view, { shown, used }) => {
  const own = used && used.id === view.id ? used.task : null;
  const isKept =
    isSwap(own, view.task) &&
    isOffered(view, own) &&
    // Another one has come since.
    !isSwap(own, shown?.task);
  const task = isKept ? own : view.task;
  if (!view.card || shown?.card?.id !== view.card.id) return { ...view, task };
  const before = shown.card.say.map(({ text }) => text.es);
  const placeOf = ({ text }) =>
    before.includes(text.es) ? before.indexOf(text.es) : before.length;
  const say = [...view.card.say].sort(
    (one, other) => placeOf(one) - placeOf(other)
  );
  return { ...view, task, card: { ...view.card, say } };
};

// `text`: a sentence that is offered in that view, in all its languages.
export const isFitted = ({ task }, text) =>
  !!task?.insteadOf && !!task.say && task.say.es === text?.es;

// The worst that happens to the customers of some clocks, and to how many of them.
// Nothing (null, 0) while they all have time.
export const urgentOf = clocks => {
  const withState = state => clocks.filter(clock => clock.state === state);
  const state = ['late', 'soon'].find(name => withState(name).length) ?? null;
  return { state, count: withState(state).length };
};

// Which clocks have just turned «soon» or «late». `heard` is what this gave the
// last time. The first time (null) nothing is news, or opening Chatwoot in the
// morning would ring for what was already there.
export const turnedOf = (clocks, heard) => ({
  heard: new Map(clocks.map(({ id, state }) => [id, state])),
  news: heard
    ? clocks.filter(
        ({ id, state }) => state !== 'running' && heard.get(id) !== state
      )
    : [],
});

const replaceById = (items, id, change) =>
  items.map(item => (item.id === id ? { ...item, ...change } : item));

// The press is seen at once. The answer, with everything worked out again,
// replaces it a moment later.
export const applyMark = (view, change) => {
  if (change.check) {
    const state = change.done ? 'done' : 'open';
    const marked = { state, quote: null, by: 'agent' };
    return { ...view, checks: replaceById(view.checks, change.check, marked) };
  }
  if (change.step && view.card) {
    const marked = { done: change.done, by: 'agent' };
    const steps = replaceById(view.card.steps, change.step, marked);
    return { ...view, card: { ...view.card, steps } };
  }
  if (change.card && change.state === 'closed') return { ...view, card: null };
  // The task about that clock goes with it.
  if (change.timer === 'dismiss') {
    const task = view.task?.kind === 'more_time' ? null : view.task;
    return { ...view, timer: null, task };
  }
  return view;
};

// The new view goes in the place of the old one, and the clock of the old one
// leaves the list, which is not asked for again until later. A view that is not
// on the screen any more has no place.
export const replaceView = (data, view) => {
  const place = ['call', 'chat'].find(name => data[name]?.id === view.id);
  if (!place) return data;
  return {
    ...data,
    [place]: view,
    timers: data.timers.filter(row => !isClockOf(data[place], row)),
  };
};

// Why there is something or nothing to show about the conversation on the
// screen, in one word. `isAnswered`: the last answer was about it. `isTalking`:
// they are on the phone in it, and the call has no view.
export const situationOf = (
  { me, chat, known },
  { isAnswered, isTalking = false }
) => {
  if (!me) return 'loading';
  if (!me.chats && !me.calls && !chat) return me.admin ? 'offAdmin' : 'off';
  if (!isAnswered) return 'loading';
  if (!chat && isTalking) return me.calls ? 'notHeard' : 'onlyChats';
  // It may well be theirs: the service has not read it yet.
  if (!chat && known === false && (me.chats || me.admin)) return 'unknown';
  if (!chat) return me.chats ? 'notYours' : 'onlyCalls';
  if (!chat.agent) return chat.status === 'pending' ? 'bot' : 'nobody';
  return 'chat';
};

// Midnights between two moments, where this page is: 1 is yesterday.
export const daysBetween = (before, now) => {
  const midnightOf = time => new Date(time).setHours(0, 0, 0, 0);
  // The day of a change of hour does not have 24 of them.
  return Math.round(
    (midnightOf(now) - midnightOf(before)) / (24 * 60 * MINUTE)
  );
};

// `units` has one text without a number, `now`, and three that take it.
export const agoText = (ms, units) => {
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 1) return units.now;
  if (minutes < 60) return units.minutes(minutes);
  return minutes < 48 * 60
    ? units.hours(Math.floor(minutes / 60))
    : units.days(Math.floor(minutes / 1440));
};
