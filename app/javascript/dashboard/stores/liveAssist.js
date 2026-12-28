import { defineStore } from 'pinia';

// What the live assistant's page last said about itself. The page keeps running
// while its panel is closed, so this is how the button knows what to show.
export const useLiveAssistStore = defineStore('liveAssist', {
  state: () => ({
    isReady: false,
    isOn: false,
    level: 'none',
    count: 0,
  }),

  actions: {
    setStatus({ on, level, count }) {
      this.isReady = true;
      this.isOn = on === true;
      this.level = level;
      this.count = count;
    },
  },
});
