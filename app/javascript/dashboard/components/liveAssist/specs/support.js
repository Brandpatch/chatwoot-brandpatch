import { ref } from 'vue';

const MINUTE = 60 * 1000;
export const NOW = 1_800_000_000_000;

export const both = text => ({ es: text, en: text, pt: text });

export const makeCheck = (id, state = 'open', more = {}) => ({
  id,
  state,
  title: both(`Check ${id}`),
  help: both(`Help of ${id}`),
  quote: null,
  at: null,
  by: null,
  say: [both(`Sentence of ${id}`)],
  ...more,
});

export const makeStep = (id, more = {}) => ({
  id,
  text: both(`Step ${id}`),
  done: false,
  needed: true,
  optional: false,
  now: false,
  ...more,
});

export const makeCard = (more = {}) => ({
  id: 'card',
  title: both('The matter'),
  quote: 'What they wrote',
  over: false,
  steps: [makeStep('one', { now: true }), makeStep('two')],
  say: [{ step: 'one', text: both('Sentence of one') }],
  never: [both('Not this')],
  passTo: both('Another team'),
  ...more,
});

// `left`: the minutes until it ends, of a clock of five that warns in the last.
export const makeTimer = (left, more = {}) => ({
  key: 'timer',
  kind: 'promise',
  startedAt: NOW + (left - 5) * MINUTE,
  dueAt: NOW + left * MINUTE,
  warnAt: NOW + (left - 1) * MINUTE,
  minutes: 5,
  vague: false,
  quote: null,
  more: [2, 3].map(minutes => ({
    minutes,
    text: both(`Give me ${minutes} more`),
  })),
  advice: null,
  ...more,
});

export const makeTask = (kind, more = {}) => ({
  key: kind,
  kind,
  title: both(`Do the ${kind}`),
  say: both(`Say the ${kind}`),
  mark: { check: kind },
  ...more,
});

export const makeView = (more = {}) => ({
  id: 'chat:42',
  kind: 'chat',
  conversationId: 42,
  status: 'open',
  language: 'es',
  customer: { firstName: 'Carla' },
  agent: { id: 7, name: 'Ana' },
  assigned: { id: 7, name: 'Ana' },
  cut: false,
  checks: [makeCheck('hello', 'done'), makeCheck('goodbye')],
  card: null,
  timer: null,
  greeting: null,
  next: null,
  task: null,
  ...more,
});

// The contact before this one: by phone, yesterday, with somebody else.
const DAY = 24 * 60 * MINUTE;
export const makeLast = (more = {}) => ({
  id: 'call:CA0',
  kind: 'call',
  direction: 'incoming',
  conversationId: 41,
  brand: { id: 'demo', name: 'Demo' },
  startedAt: NOW - DAY - 9 * MINUTE,
  endedAt: NOW - DAY,
  open: false,
  agent: { id: 8, name: 'Bruno' },
  lines: ['What they wanted', 'What we did'].map(both),
  folded: false,
  ...more,
});

export const makeAdvice = (id, more = {}) => ({
  id,
  about: both(`About ${id}`),
  text: `Text of ${id}`,
  by: 'Marta',
  at: NOW,
  conversation: 42,
  kind: 'chat',
  readAt: null,
  answer: null,
  ...more,
});

// What `useLiveAssist` gives, with everything in reach of the spec.
export const makeAssist = () => {
  const now = ref(NOW);
  const clocks = ref([]);
  const folds = ref({});
  return {
    isAvailable: ref(true),
    isAdmin: ref(false),
    isLost: ref(false),
    isMuted: ref(false),
    isWelcomed: ref(true),
    me: ref({ id: 7, name: 'Ana', admin: false, chats: true, calls: true }),
    openConversationId: ref(42),
    chatView: ref(null),
    callView: ref(null),
    situation: ref('chat'),
    now,
    clocks,
    clockOf: id =>
      clocks.value.find(({ conversationId }) => conversationId === id) ?? null,
    own: ref('en'),
    words: text => text.en,
    sentence: (view, text) => text[view.language],
    meaning: (view, text) => (text[view.language] === text.en ? '' : text.en),
    mark: vi.fn(async () => ({})),
    use: vi.fn(),
    setWriting: vi.fn(),
    insert: vi.fn(() => true),
    copy: vi.fn(async () => true),
    openSection: vi.fn(),
    goTo: vi.fn(),
    uncoverReply: vi.fn(),
    toggleMute: vi.fn(),
    welcome: vi.fn(),
    foldOf: key => folds.value[key],
    fold: (key, isFolded) => {
      folds.value = { ...folds.value, [key]: isFolded };
    },
    loadRules: vi.fn(),
    loadTeam: vi.fn(),
    setTeam: vi.fn(),
  };
};

// What opens over the page stays inside of the wrapper.
export const stubs = {
  TeleportWithDirection: { template: '<div><slot /></div>' },
  OnClickOutside: { template: '<div><slot /></div>' },
};

export const byTestId = id => `[data-test-id="live-assist-${id}"]`;
