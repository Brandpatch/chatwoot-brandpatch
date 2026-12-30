import { defineStore } from 'pinia';
import { useLocalStorage } from '@vueuse/core';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import { LOCAL_STORAGE_KEYS } from 'dashboard/constants/localStorage';

const SECOND = 1000;

// The messages of a conversation that opens come all at once.
const GATHERING = 0.3 * SECOND;
const BATCH = 10;

// After each failure. After the last one it is left alone, until the agent opens
// the conversation again.
const PAUSES = [5 * SECOND, 20 * SECOND, 60 * SECOND];
// Before those, for what the service has not read yet: it gets what the customer
// writes a moment after this page.
const SOON = [SECOND, 3 * SECOND];

const nothingKnown = () => ({
  // By message, see `keyOf`: null when there was nothing to translate.
  texts: {},
  // On the screen and without an answer yet: `{ missed, failures, at }`. It was not
  // read yet, it failed, and its next turn.
  waiting: {},
});

// One text of a customer in a chat or a call, for an agent who reads `to`. With
// its text: a message that is edited is another one.
export const keyOf = ({ view, id, text, to }) =>
  JSON.stringify([view, id, to, text]);

const partsOf = key => {
  const [view, id, to] = JSON.parse(key);
  return { key, view, id, to };
};

// The last one is what the agent has to answer.
const newestFirst = ({ id }, other) =>
  String(other.id).localeCompare(String(id), undefined, { numeric: true });

// [brandpatch] What the customers write and say, in the language of the agent.
// `useLiveAssistTranslation` asks for it and reads it for the components.
export const useLiveAssistTranslationStore = defineStore(
  'liveAssistTranslation',
  {
    state: () => ({
      ...nothingKnown(),
      timer: null,
      isAsking: false,
      isOff: useLocalStorage(
        LOCAL_STORAGE_KEYS.LIVE_ASSIST_UNTRANSLATED,
        false,
        { writeDefaults: false }
      ),
    }),

    actions: {
      want(key) {
        if (key in this.texts) return;
        this.waiting[key] = {
          missed: 0,
          failures: 0,
          at: performance.now() + GATHERING,
        };
        this.plan();
      },

      leave(key) {
        delete this.waiting[key];
      },

      plan() {
        clearTimeout(this.timer);
        const turns = Object.values(this.waiting).map(({ at }) => at);
        if (this.isAsking || !turns.length) return;
        const wait = Math.min(...turns) - performance.now();
        this.timer = setTimeout(this.ask, Math.max(0, wait));
      },

      // One question at a time, about one conversation.
      async ask() {
        const time = performance.now();
        const due = Object.keys(this.waiting)
          .filter(key => this.waiting[key].at <= time)
          .map(partsOf)
          .sort(newestFirst);
        const batch = due
          .filter(({ view, to }) => view === due[0].view && to === due[0].to)
          .slice(0, BATCH);
        if (batch.length) {
          const [{ view, to }] = batch;
          this.isAsking = true;
          try {
            const messages = batch.map(({ id }) => id);
            const { items } = await LiveAssistAPI.translate({
              id: view,
              messages,
              to,
            });
            batch.forEach(({ key, id }) => {
              const item = items.find(one => one.id === id);
              if (!item) {
                this.postpone(key, { isMissing: true });
                return;
              }
              this.texts[key] = item.text;
              this.leave(key);
            });
          } catch {
            // The rest would fail too, and it is over its limit or down.
            due.forEach(({ key }) => this.postpone(key));
          }
          this.isAsking = false;
        }
        this.plan();
      },

      postpone(key, { isMissing = false } = {}) {
        const asked = this.waiting[key];
        this.leave(key);
        // The agent went to another conversation.
        if (!asked) return;
        const { missed, failures } = asked;
        const isSoon = isMissing && missed < SOON.length;
        // It was the last time.
        if (!isSoon && failures === PAUSES.length) return;
        this.waiting[key] = {
          missed: missed + (isSoon ? 1 : 0),
          failures: failures + (isSoon ? 0 : 1),
          at: performance.now() + (isSoon ? SOON[missed] : PAUSES[failures]),
        };
      },

      forget() {
        clearTimeout(this.timer);
        Object.assign(this, nothingKnown());
      },
    },
  }
);
