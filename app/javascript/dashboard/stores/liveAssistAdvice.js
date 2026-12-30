import { defineStore } from 'pinia';
import LiveAssistAPI from 'dashboard/api/liveAssist';

const nothingKnown = () => ({
  // As they come: the newest first.
  items: [],
  // What the agent has written and not sent, by advice.
  drafts: {},
  // The ones on their way, also while the dialog is closed and open again.
  saving: {},
  isOpen: false,
});

// Half an answer is none: the menu, which is on every screen, reads it here.
const whole = advice => {
  if (!advice?.id || !advice.about) throw new Error('Live assistant');
  return advice;
};

// [brandpatch] What the supervisors of this agent wrote to them about a chat or a
// call. `LiveAssistSession` asks for it and `useLiveAssistAdvice` reads it for the
// components.
export const useLiveAssistAdviceStore = defineStore('liveAssistAdvice', {
  state: () => ({
    ...nothingKnown(),
    // A list that was asked for before one of them does not know about it.
    changes: 0,
  }),

  getters: {
    unread: ({ items }) => items.filter(({ readAt }) => !readAt),
  },

  actions: {
    async refresh() {
      const { changes } = this;
      const { items } = await LiveAssistAPI.advice();
      // What the agent is reading does not change by itself either.
      if (this.changes !== changes || this.isOpen) return;
      this.items = items.map(whole);
    },

    // Without an answer it is only read.
    async save(id, answer) {
      this.saving[id] = true;
      try {
        const saved = whole(
          await LiveAssistAPI.saveAdvice({ id, ...(answer && { answer }) })
        );
        this.items = this.items.map(item => (item.id === id ? saved : item));
        delete this.drafts[id];
      } catch (error) {
        // Whoever wrote it has withdrawn it.
        if (error.status === 404) {
          this.items = this.items.filter(item => item.id !== id);
          delete this.drafts[id];
        }
        throw error;
      } finally {
        this.changes += 1;
        delete this.saving[id];
      }
    },

    forget() {
      this.changes += 1;
      Object.assign(this, nothingKnown());
    },
  },
});
