import { defineStore } from 'pinia';
import { useLocalStorage } from '@vueuse/core';
import LiveAssistAPI from 'dashboard/api/liveAssist';
import { LOCAL_STORAGE_KEYS } from 'dashboard/constants/localStorage';
import { useCallsStore } from 'dashboard/stores/calls';
import {
  applyMark,
  clocksOf,
  nextOffset,
  replaceView,
  whileTalking,
} from 'dashboard/helper/liveAssist';

const remembered = key => useLocalStorage(key, false, { writeDefaults: false });

const nothingKnown = () => ({
  // The service has answered; and then its answers stopped coming.
  isReady: false,
  isLost: false,
  me: null,
  chat: null,
  call: null,
  known: null,
  timers: [],
  // What the last answer was about: `{ conversation, call }`.
  answeredFor: null,
  // The server's clock, and how far it is from the one of this page.
  now: 0,
  offset: null,
});

// [brandpatch] What the live assistant knows. `LiveAssistSession` fills it and
// `useLiveAssist` reads it for the components.
export const useLiveAssistStore = defineStore('liveAssist', {
  state: () => ({
    ...nothingKnown(),
    // Marks made so far, and the ones without an answer yet.
    marks: 0,
    saving: 0,
    insertedAt: -Infinity,
    // Shared by all the tabs of this browser.
    isMuted: remembered(LOCAL_STORAGE_KEYS.LIVE_ASSIST_MUTED),
    isWelcomed: remembered(LOCAL_STORAGE_KEYS.LIVE_ASSIST_WELCOMED),
  }),

  getters: {
    data() {
      const { me, chat, call, timers } = this;
      return whileTalking(
        { me, chat, call, timers },
        useCallsStore().activeCall
      );
    },
    clocks() {
      return clocksOf(this.data, this.now);
    },
  },

  actions: {
    tick() {
      if (this.offset !== null) this.now = performance.now() + this.offset;
    },

    setTime(now) {
      this.offset = nextOffset(this.offset, now - performance.now());
      this.tick();
    },

    receive({ me, chat, call, known, timers }, question) {
      Object.assign(this, { me, chat, call, known, timers });
      Object.assign(this, {
        isReady: true,
        isLost: false,
        answeredFor: question,
      });
    },

    show(view) {
      const { chat, call, timers } = this;
      Object.assign(this, replaceView({ chat, call, timers }, view));
    },

    // Seen at once and then corrected by the answer. With several on their way,
    // only the last one shows its answer: the ones before do not know about it.
    async mark(view, change) {
      const shown = [this.call, this.chat].find(one => one?.id === view.id);
      if (shown) this.show(applyMark(shown, change));

      this.marks += 1;
      this.saving += 1;
      const turn = this.marks;
      let answer = shown;
      try {
        answer = await LiveAssistAPI.mark(view.id, change);
        return answer;
      } finally {
        this.saving -= 1;
        if (answer && this.marks === turn) this.show(answer);
      }
    },

    forget() {
      Object.assign(this, nothingKnown());
    },
  },
});
