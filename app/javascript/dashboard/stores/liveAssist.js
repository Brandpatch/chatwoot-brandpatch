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
  settledView,
  whileTalking,
} from 'dashboard/helper/liveAssist';

const remembered = (key, unset = false) =>
  useLocalStorage(key, unset, { writeDefaults: false });

// In a call the sentence is read aloud: after so long on the screen, the agent
// may be in the middle of it.
const READING_AFTER = 3000;

const MOST_FOLDS = 100;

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
  // The last view whose sentence the agent used, see `settledView`, and since when
  // the task of the call is on the screen.
  used: null,
  callTaskAt: null,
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
    // There is something of the agent in the reply box.
    isWriting: false,
    // Shared by all the tabs of this browser.
    isMuted: remembered(LOCAL_STORAGE_KEYS.LIVE_ASSIST_MUTED),
    isWelcomed: remembered(LOCAL_STORAGE_KEYS.LIVE_ASSIST_WELCOMED),
    // The notes of the last contact that were folded (true) or opened (false) by
    // hand, the newest ones: `[key, isFolded]`.
    folds: remembered(LOCAL_STORAGE_KEYS.LIVE_ASSIST_FOLDS, []),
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

    // Another sentence may fit better, but it does not come under the eyes of who
    // is using the one that was there.
    settled(view) {
      if (!view) return view;
      const shown = [this.call, this.chat].find(one => one?.id === view.id);
      const isUsing =
        view.kind === 'call'
          ? this.now - this.callTaskAt > READING_AFTER
          : this.isWriting;
      if (isUsing && shown?.task && shown.task.key === view.task?.insteadOf) {
        this.used = shown;
      }
      return settledView(view, { shown, used: this.used });
    },

    // What is on the screen from now on.
    put({ chat, call, timers }) {
      if (call?.task?.key !== this.call?.task?.key) this.callTaskAt = this.now;
      Object.assign(this, { chat, call, timers });
    },

    receive({ me, chat, call, known, timers }, question) {
      this.put({ chat: this.settled(chat), call: this.settled(call), timers });
      Object.assign(this, {
        me,
        known,
        isReady: true,
        isLost: false,
        answeredFor: question,
      });
    },

    show(view) {
      const { chat, call, timers } = this;
      this.put(replaceView({ chat, call, timers }, this.settled(view)));
    },

    fold(key, isFolded) {
      const others = this.folds.filter(([other]) => other !== key);
      this.folds = [...others, [key, isFolded]].slice(-MOST_FOLDS);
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
