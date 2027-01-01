import { defineStore } from 'pinia';
import { useLocalStorage } from '@vueuse/core';
import { LOCAL_STORAGE_KEYS } from 'dashboard/constants/localStorage';

const nothing = () => ({
  // The call that it is for. The words stay until it ends.
  callSid: null,
  // off, connecting, asking, open, paused, lost (it comes back by itself),
  // stopped (it does not) or refused (the customer said no).
  status: 'off',
  // Why it is lost or stopped, as the service says it, or `microphone`.
  reason: null,
  session: null,
  // What the agent reads aloud: `{ say, sounds, means }`, and a sentence.
  opening: null,
  refused: null,
  robot: '',
  lines: [],
  // The numbers that came out wrong, until they are said right or the agent closes
  // them: `{ key, session, id, lane, said, heard, again }`.
  warnings: [],
  // Whose voice is going: agent, customer, toCustomer, toAgent or null.
  voice: null,
  // The microphone, while the interpreter speaks for the agent.
  isMuted: false,
  // The customer still has to hear a good part of what the agent said.
  isBehind: false,
  // For a few seconds each. Of what the agent said, and of what the customer did.
  isSlow: false,
  isUnclear: false,
  isCustomerUnclear: false,
  // The customer did not hear whole what the agent was saying.
  isToRepeat: false,
  // The agent goes on speaking, and the interpreter begins when they stop.
  isPauseNeeded: false,
  // It was lost, and then has just come back.
  isBackSoon: false,
  isBack: false,
  minutesLeft: null,
  // Who speaks for the agent, a woman or a man, if the service can do both.
  speaksAs: null,
  // Whether there is a voice that asks the customer to say it again.
  canAskAgain: false,
});

// [brandpatch] What is on the screen of a call with an interpreter.
// `useCallInterpreter` fills it.
export const useCallInterpreterStore = defineStore('callInterpreter', {
  state: () => ({
    ...nothing(),
    // It is in the widget of the call, and while that one is small, in the section
    // of the live assistant.
    isWidgetMinimized: false,
    // Whether the agent hears the customer in their own language, or only reads.
    isVoiceOn: useLocalStorage(
      LOCAL_STORAGE_KEYS.CALL_INTERPRETER_VOICE,
      true,
      {
        writeDefaults: false,
      }
    ),
  }),

  getters: {
    // The one to see now. First what the customer heard wrong, and of that the last.
    warning: ({ warnings }) =>
      warnings.findLast(({ lane }) => lane === 'agent') ??
      warnings.at(-1) ??
      null,
    // Something that the agent has to see at once.
    isUrgent: ({ status, warnings }) =>
      warnings.length > 0 || ['lost', 'stopped'].includes(status),
  },

  actions: {
    forget() {
      Object.assign(this, nothing());
    },
    // The one that is on the screen.
    closeWarning() {
      const { warning } = this;
      this.warnings = this.warnings.filter(one => one !== warning);
    },
  },
});
