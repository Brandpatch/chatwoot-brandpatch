// [brandpatch] What the components of the live assistant ask about a view that is
// already here. What it is and when it warns is in `helper/liveAssist.js`.

const CLOSED = ['resolved', 'snoozed', 'ended'];

// How a clock looks, wherever it is.
export const CLOCK_LOOKS = {
  running: {
    icon: 'i-lucide-alarm-clock',
    text: 'text-n-slate-11',
    surface: 'bg-n-alpha-2 outline-transparent',
  },
  soon: {
    icon: 'i-lucide-alarm-clock',
    text: 'text-n-amber-12',
    surface: 'bg-n-amber-2 outline-n-amber-4',
  },
  late: {
    icon: 'i-lucide-triangle-alert',
    text: 'text-n-ruby-11',
    surface: 'bg-n-ruby-2 outline-n-ruby-4',
  },
};

// In a call the sentences that are offered go in the language of both sides, and
// the customer can speak another one. It is only said when there is no doubt.
export const customerLanguage = view => view.speaks ?? view.language;

// A call that is no longer heard goes on: only the ears of the assistant ended.
export const isOver = view => CLOSED.includes(view.status) && !view.cut;

// A reply that was given late cannot be given again: there is nothing left to do
// about it. One that nobody gave has no `at`, and stays.
export const checksOf = view => {
  const checks = view.checks.filter(
    ({ state, at }) => state !== 'na' && !(state === 'late' && at)
  );
  return {
    open: checks.filter(({ state }) => state !== 'done'),
    done: checks.filter(({ state }) => state === 'done'),
    total: checks.length,
  };
};

// A step that another one made unnecessary is not shown.
export const stepsOf = card =>
  card.steps.filter(({ needed }) => needed !== false);

export const stepsLeft = card =>
  stepsOf(card).filter(({ done, optional }) => !done && !optional);
