import { defineStore } from 'pinia';
import LiveAssistAPI from 'dashboard/api/liveAssist';

// What the service takes.
export const LONGEST_DRAFT = 2000;

const nothing = () => ({
  // The call that it is for. The reply box is always the one of the open chat.
  about: null,
  // What the agent wrote, and the language it goes to the customer in.
  text: '',
  to: null,
  isAsking: false,
  // `{ text, to, means }`, as the service gives it.
  answer: null,
  // The status that it failed with, or `long`: that one is not even asked.
  problem: null,
  // The answer took the place of what was written.
  isPut: false,
});

// [brandpatch] What an agent wants to say and how it is clear, in the reply box and
// in a call. It is here for longer than what shows it: a call goes on while the
// agent looks at another screen. `useLiveAssistClear` is for the components.
export const useLiveAssistClearStore = defineStore('liveAssistClear', {
  state: () => ({ reply: nothing(), call: nothing() }),

  actions: {
    // What was asked before and comes late goes to a draft that nobody has.
    begin(place, about = null) {
      this[place] = { ...nothing(), about };
    },

    async ask(place, { text, to, from }) {
      const { about, answer } = this[place];
      this[place] = { ...nothing(), about, answer, text, to, isAsking: true };
      const draft = this[place];
      // The editor writes a line break with a backslash before it.
      const asked = text.replaceAll('\\\n', '\n').trim();
      try {
        if (asked.length > LONGEST_DRAFT) {
          throw Object.assign(new Error('Live assistant'), { status: 'long' });
        }
        draft.answer = await LiveAssistAPI.clear({ text: asked, to, from });
      } catch (error) {
        draft.answer = null;
        draft.problem = error.status ?? 'unknown';
      }
      draft.isAsking = false;
    },

    forget() {
      this.begin('reply');
      this.begin('call');
    },
  },
});
