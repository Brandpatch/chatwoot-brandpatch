// [brandpatch] The interpreter of one call: it puts together the sound of the call,
// the line with the service and what is on the screen. It belongs to no component,
// so it goes on when the widget is minimised or the agent opens another page.
import CallInterpreterConnection from 'dashboard/api/callInterpreter';
import TwilioVoiceClient from 'dashboard/api/channel/voice/twilioVoiceClient';
import { decodeFrame, encodeFrame, FRAME_MS } from './frames';
import { createGate } from './gate';
import { createGraph } from './graph';
import {
  addWarning,
  applyText,
  applyVoice,
  cutVoices,
  dropLine,
  openWarnings,
  settleLines,
} from './lines';

const LANES = ['agent', 'customer'];
const LANE_OF = { a: 'agent', c: 'customer' };

// The service says its own, and these are the ones of a service that does not.
const TUNING = {
  levelDb: -45,
  quietMs: 350,
  gateMs: 600,
  gateDb: 18,
  under: 0.16,
};

// What the agent says goes to the interpreter from a pause on. The half of a word or
// of a number is translated as another one.
const PAUSE = 300;
// Between two digits of a code there are pauses like that one. Somebody who is told
// to say it again goes on after a longer one, which begins when they are told, or
// the end of the code would be translated alone.
const LONG_PAUSE = 800;
// Nobody says a word in less than this: it is a click, or a cough.
const WORD = 120;
// It waits so long for either of them. With a television beside the agent there may
// be none: the interpreter begins without it, and nothing of the agent goes until
// there is one, for three seconds more at most.
const PAUSE_LIMIT = 5000;
const HOLD_LIMIT = 3000;
// What the phone may take to give both sounds, once it has the microphone.
const CONNECT_LIMIT = 5000;
// The light does not go off between two words.
const LIGHT_MS = 400;
// By then what somebody said has been written, or it was nothing.
const WRITTEN_BY = 3000;
// A line that went dead is known to be lost three seconds later, and nothing was
// written in them.
const WRITTEN_BY_LOST = 2 * WRITTEN_BY;
// More than this waiting to be said, in seconds, and the agent has to wait.
const BEHIND = 5;
const NOTICE = 5000;
// What the volumes take to change, with room to spare.
const FADE = 80;
const MINUTE = 60 * 1000;

// What a voice says without anything to translate, as each of the two voices.
const SAY_AGAIN = {
  said: 'Disculpe, ¿lo puede repetir, por favor?',
  heard: 'Sorry, could you say that again, please?',
};
const VOICES = ['woman', 'man'];
const isOfPage = n => typeof n === 'string';
const ASKED = /^ar/;

const NORMAL = { agent: [1, 0], customer: [1, 0] };
const NOTHING = { isLoud: false, passes: false, stoppedAt: null };

/**
 * @param {Object} options
 * @param {Object} options.call - `{ callSid, conversationId }`.
 * @param {Object} options.store - `useCallInterpreterStore`.
 */
export const createSession = ({ call, store }) => {
  let graph = null;
  let line = null;
  let preparing = null;
  let processors = null;
  let attached = Promise.resolve();
  let attachedAt = null;
  let givenBack = Promise.resolve();
  let isBroken = false;
  let isOver = false;

  // Who speaks for the agent: `woman` or `man`.
  // Until the agent chooses one, it is the voice that the service says.
  let chosenVoice = null;
  let sayAgain = Promise.resolve(null);
  let timesAsked = 0;

  let tuning = TUNING;
  let gates = {};
  // The sound of both goes to the service and the voices of the interpreter come.
  let isSounding = false;
  // What comes once the phone gives both sounds: `asking`, or `open`, which waits
  // for a pause of the agent too.
  let waitsFor = null;
  let readyAt = 0;
  let listensFrom = 0;
  let wasPaused = false;
  // Who said something that the other one did not hear whole, and how long the agent
  // has spoken without anybody to translate it.
  let isCut = {};
  let unheard = 0;
  // Since when nothing of the agent goes, although the interpreter is there, and
  // until when at most.
  let held = null;
  // The microphone was turned off in the middle of a sentence, and it goes on.
  let isMutedInHalf = false;
  // The SDK goes on muted until the voice of the agent is out of the way.
  let unmuteAt = null;
  let endsAt = null;
  // When each one was last heard, since when without a pause, and when what they had
  // said was over.
  let seenAt = {};
  let beganAt = {};
  let settledAt = {};
  const notices = {};

  const resetGates = () => {
    gates = Object.fromEntries(LANES.map(lane => [lane, createGate(tuning)]));
  };

  const notice = name => {
    clearTimeout(notices[name]);
    store[name] = true;
    notices[name] = setTimeout(() => {
      store[name] = false;
    }, NOTICE);
  };

  const interpreted = () => ({
    agent: [0, 1],
    customer: store.isVoiceOn ? [tuning.under, 1] : [1, 0],
  });

  const hush = lanes => {
    lanes.forEach(lane => {
      graph?.hush(lane);
      line?.send({ type: 'hush', lane });
    });
    const isHushed = one => lanes.includes(one.lane);
    store.lines = store.lines.flatMap(one =>
      isHushed(one) ? cutVoices([one]) : [one]
    );
  };

  const hold = (limit = PAUSE_LIMIT) => {
    const now = graph.now();
    held = { since: held?.since ?? now, until: now + limit };
  };

  // The agent has to say it again, from the beginning.
  const isInHalf = () => isCut.agent || unheard > WORD;

  const isInSentence = () => graph.now() - seenAt.agent < LONG_PAUSE;

  // The person who mutes stops at once, and not after a silence. One who is already
  // speaking when the microphone comes back has begun without it.
  const muteMicrophone = isMuted => {
    store.isMuted = isMuted;
    isMutedInHalf = isMuted && isInSentence();
    if (isMuted) {
      line?.send({ type: 'quiet', lane: 'agent', at: line.at(graph.now()) });
    } else {
      hold();
    }
  };

  const stopWaiting = () => {
    waitsFor = null;
    store.isPauseNeeded = false;
  };

  const soundInterpreted = () => {
    isSounding = true;
    stopWaiting();
    LANES.forEach(lane => gates[lane].forget());
    graph.mix(interpreted());
    // The customer has to go on hearing the interpreter while the agent is muted,
    // so it is the microphone that is off, and not what leaves.
    TwilioVoiceClient.muteMicrophone = muteMicrophone;
    unmuteAt = TwilioVoiceClient.isMuted ? graph.now() + FADE : null;
    store.isMuted = TwilioVoiceClient.isMuted;
    store.status = 'open';
  };

  // Before anything else, whatever happened. It cannot fail.
  const soundNormal = () => {
    stopWaiting();
    if (!isSounding) return;
    isSounding = false;
    held = null;
    isMutedInHalf = false;
    unmuteAt = null;
    TwilioVoiceClient.muteMicrophone = null;
    if (TwilioVoiceClient.isMuted) TwilioVoiceClient.setMuted(true);
    graph.mix(NORMAL);
    LANES.forEach(graph.hush);
    store.lines = cutVoices(store.lines);
    store.voice = null;
    store.isBehind = false;
  };

  const closeLine = () => {
    line?.close();
    line = null;
  };

  const isSpeaking = lane => graph.now() - seenAt[lane] < LIGHT_MS;

  const isHalfHeard = (lane, writtenBy) => {
    const isToBeWritten =
      graph.now() - seenAt[lane] < writtenBy &&
      !(settledAt[lane] > seenAt[lane]);
    return (
      isSpeaking(lane) ||
      isToBeWritten ||
      store.lines.some(
        one => one.lane === lane && !one.voice && !ASKED.test(one.id)
      )
    );
  };

  // Before the voices change, which leaves nothing of it to be heard.
  const rememberCut = (writtenBy = WRITTEN_BY) => {
    LANES.forEach(lane => {
      isCut[lane] ||= isSounding && isHalfHeard(lane, writtenBy);
    });
    isCut.agent = isInHalf();
  };

  const stopFor = reason => {
    rememberCut();
    soundNormal();
    closeLine();
    store.lines = settleLines(store.lines);
    store.warnings = [];
    store.reason = reason;
    store.status = 'stopped';
  };

  const sayPreferences = () =>
    line.send({
      type: 'voice',
      on: store.isVoiceOn,
      ...(chosenVoice && { as: chosenVoice }),
    });

  const showVoice = ({ at, agent, customer }, isLoud) => {
    const isSaid = ({ playedLevel }) => playedLevel >= tuning.levelDb;
    const going = {
      toCustomer: isSaid(agent),
      agent: isLoud.agent,
      toAgent: isSaid(customer),
      customer: isLoud.customer,
    };
    Object.keys(going).forEach(name => {
      if (!going[name]) return;
      if (!(at - seenAt[name] < LIGHT_MS)) beganAt[name] = at;
      seenAt[name] = at;
    });
    const isLit = name => at - seenAt[name] < LIGHT_MS;
    store.voice = Object.keys(going).find(isLit) ?? null;
    store.isBehind = agent.left > BEHIND;
  };

  // Not before: without the microphone nobody would hear the agent read.
  const ask = () => {
    waitsFor = null;
    store.isBackSoon = false;
    store.status = 'asking';
  };

  const waitForPause = () => {
    waitsFor = 'open';
    readyAt = graph.now();
    listensFrom = readyAt;
    if (!store.isBackSoon) unheard = 0;
  };

  // From here on what the agent says is translated.
  const letGo = () => {
    held = null;
    isCut.agent = false;
    unheard = 0;
    gates.agent.forget();
  };

  const begin = ({ isPause, isCustomerQuiet }) => {
    const { status, isBackSoon } = store;
    // Half a sentence of theirs is translated as if it were a whole one. What is left
    // of a yes is not.
    isCut.customer ||= status !== 'asking' && !isCustomerQuiet;
    soundInterpreted();
    if (status === 'paused') line.send({ type: 'pause', on: false });
    if (isBackSoon) notice('isBack');
    if (isInHalf()) notice('isToRepeat');
    if (isCut.customer) notice('isCustomerUnclear');
    store.isBackSoon = false;
    isCut.customer = false;
    if (!isPause) hold(HOLD_LIMIT);
    else if (isInHalf()) hold();
    else letGo();
  };

  const waitFor = (at, { agent, customer }) => {
    if (!graph.isConnected()) {
      const since = Math.max(readyAt, attachedAt ?? at);
      if (at - since > CONNECT_LIMIT) stopFor('failed');
      // A microphone that is not there is not somebody who is quiet.
      resetGates();
      listensFrom = at;
    } else if (waitsFor === 'asking') {
      ask();
    } else {
      const isPause = TwilioVoiceClient.isMuted || agent.silence >= PAUSE;
      if (isPause || at - listensFrom > PAUSE_LIMIT) {
        begin({ isPause, isCustomerQuiet: customer.silence >= PAUSE });
      } else if (agent.isLoud) {
        store.isPauseNeeded = true;
      }
    }
  };

  // Until the agent makes a pause. Meanwhile they read that nobody hears them.
  const keepHolding = (at, { silence }) => {
    if (isInHalf()) notice('isToRepeat');
    const hasPaused = isInHalf()
      ? Math.min(silence, at - held.since) >= LONG_PAUSE
      : silence >= PAUSE;
    if (hasPaused || at > held.until) letGo();
  };

  // A headset was unplugged, and the microphone comes back when it can.
  const loseMicrophone = () => {
    if (!held) isCut.agent = isInSentence();
    if (isInHalf()) notice('isToRepeat');
    hold();
    gates.agent = createGate(tuning);
  };

  const onBlock = block => {
    if (!line) return;
    line.beat();
    if (!line) return;
    const { at, agent, customer } = block;
    const isMuted = TwilioVoiceClient.isMuted;
    // What sounds on one side is what was said on the other.
    const heard = {
      agent: gates.agent.hear({
        at,
        level: agent.level,
        playedLevel: customer.playedLevel,
      }),
      customer: gates.customer.hear({
        at,
        level: customer.level,
        playedLevel: agent.playedLevel,
        isAsking: isOfPage(agent.piece),
      }),
    };

    if (endsAt) {
      store.minutesLeft = Math.max(1, Math.ceil((endsAt - at) / MINUTE));
    }
    if (isMutedInHalf && heard.agent.silence >= LONG_PAUSE) {
      // It was over, and what they said was for somebody else.
      isMutedInHalf = false;
      unheard = 0;
    }
    const isForNobody = isMuted
      ? isMutedInHalf
      : waitsFor || store.isBackSoon || held;
    if (isForNobody && heard.agent.isLoud) unheard += FRAME_MS;
    if (waitsFor) {
      waitFor(at, heard);
      return;
    }
    if (!isSounding) return;

    if (unmuteAt !== null && at >= unmuteAt) {
      unmuteAt = null;
      TwilioVoiceClient.activeConnection?.mute(false);
    }
    const isAgentOn = !isMuted && !held;
    if (!graph.isConnected()) loseMicrophone();
    else if (held && !isMuted) keepHolding(at, heard.agent);
    if (!isAgentOn) heard.agent = NOTHING;
    LANES.forEach(lane => {
      const { passes, stoppedAt } = heard[lane];
      if (passes) {
        line?.sendSound(
          encodeFrame({ lane, at: line.at(at), samples: block[lane].samples })
        );
      }
      if (stoppedAt !== null) {
        line?.send({ type: 'quiet', lane, at: line.at(stoppedAt) });
      }
    });
    if (isSounding) {
      showVoice(block, {
        agent: heard.agent.isLoud,
        customer: heard.customer.isLoud,
      });
    }
  };

  const checkWarnings = () => {
    store.warnings = openWarnings(store.warnings, store.lines);
  };

  const onPlayed = ({ lane, n, from, to, isCut: isHalf }) => {
    const id = `${lane[0]}${n}`;
    store.lines = applyVoice(
      store.lines,
      store.session,
      id,
      isHalf || from === undefined ? 'cut' : 'heard'
    );
    checkWarnings();
    // What they began to say with that voice already going is not in it, as far as
    // is known here.
    if (!isOfPage(n) && !(beganAt[lane] > from)) settledAt[lane] = graph.now();
    if (from === undefined) return;
    if (isOfPage(n)) {
      // The service did not make it, and knows of it only by this.
      if (!isHalf) line?.send({ t: 'asked_again' });
      return;
    }
    line?.send({
      type: 'played',
      id,
      from: line.at(from),
      to: line.at(to),
      cut: isHalf,
    });
  };

  const onWarn = ({ kind, id, lane, ...warning }) => {
    if (kind === 'number') {
      const { session } = store;
      store.warnings = addWarning(store.warnings, store.lines, {
        ...warning,
        session,
        id,
        lane,
      });
    }
    if (kind === 'slow') notice('isSlow');
    if (kind === 'unclear') {
      notice(lane === 'customer' ? 'isCustomerUnclear' : 'isUnclear');
    }
    if (kind === 'time') endsAt = graph.now() + warning.seconds * 1000;
  };

  const ON = {
    // Everything else that changes the voices was decided here.
    state({ state }) {
      if (state === 'open' && store.status === 'asking') waitForPause();
    },
    text(message) {
      store.lines = applyText(store.lines, store.session, message);
      checkWarnings();
    },
    // `cut`: it had more to say, and nobody will hear it.
    voice({ id, lane, ms, cut }) {
      if (cut || !ms) {
        const outcome = cut ? 'cut' : 'none';
        store.lines = applyVoice(store.lines, store.session, id, outcome);
      }
      if (ms) graph.finish(lane, Number(id.slice(1)));
      else settledAt[lane] = graph.now();
    },
    drop({ id }) {
      const lane = LANE_OF[id[0]];
      settledAt[lane] = graph.now();
      graph.drop(lane, Number(id.slice(1)));
      store.lines = dropLine(store.lines, store.session, id);
    },
    warn: onWarn,
  };

  const handlers = {
    onReady(message) {
      const { session, state, opening, refused, robot, as } = message;
      tuning = { ...TUNING, ...message.tuning };
      resetGates();
      store.lines = settleLines(store.lines);
      Object.assign(store, { session, opening, refused, robot });
      store.speaksAs = as && (chosenVoice ?? as);
      store.reason = null;
      sayPreferences();
      sayAgain.then(sounds => {
        store.canAskAgain = !!sounds;
      });
      if (state === 'asking') {
        readyAt = graph.now();
        if (graph.isConnected()) ask();
        else waitsFor = 'asking';
      } else if (wasPaused) {
        line.send({ type: 'pause', on: true });
        store.isBackSoon = false;
        store.status = 'paused';
      } else {
        waitForPause();
      }
    },
    onMessage: message => ON[message.type]?.(message),
    onSound(buffer) {
      const frame = isSounding && decodeFrame(buffer);
      if (frame) graph.say(frame.lane, frame.n, frame.samples);
    },
    onLost(reason, willRetry) {
      rememberCut(WRITTEN_BY_LOST);
      soundNormal();
      endsAt = null;
      store.minutesLeft = null;
      if (reason === 'customer_no') {
        closeLine();
        store.status = 'refused';
      } else if (reason === 'stopped') {
        closeLine();
        store.forget();
      } else if (!willRetry) {
        stopFor(reason);
      } else if (store.status !== 'connecting') {
        store.reason = reason;
        store.isBackSoon = true;
        store.status = 'lost';
      }
    },
  };

  const giveBackMicrophone = async () => {
    const broken = graph;
    graph = null;
    await attached.catch(() => {});
    const hasMicrophone = await TwilioVoiceClient.removeProcessors(processors);
    broken.close();
    if (!hasMicrophone) stopFor('microphone');
  };

  const onBroken = ({ isSilent }) => {
    isBroken = true;
    stopFor('failed');
    // The people hear each other still: nothing else is touched until it is needed.
    if (isSilent && !isOver) givenBack = giveBackMicrophone();
  };

  const loadSayAgain = async made => {
    const sounds = await Promise.all(
      VOICES.map(voice => made.load(`/audio/dashboard/say-again-${voice}.mp3`))
    );
    return Object.fromEntries(VOICES.map((voice, n) => [voice, sounds[n]]));
  };

  const prepareSound = async () => {
    if (graph && isBroken) givenBack = giveBackMicrophone();
    await givenBack;
    if (graph || isOver) return;
    isBroken = false;
    const made = await createGraph({ onBlock, onPlayed, onBroken });
    if (isOver) {
      made.close();
      return;
    }
    graph = made;
    // Without it there is no button for it, and that is all.
    sayAgain = loadSayAgain(made).catch(() => null);
    attachedAt = null;
    processors = {
      microphone: made.microphone,
      customer: made.customer,
      // Also one that nobody waited for any more: the customer hears them again.
      onMicrophone() {
        if (store.reason === 'microphone') store.reason = 'failed';
      },
    };
    attached = TwilioVoiceClient.addProcessors(processors);
    attached
      .then(() => {
        attachedAt = made.now();
      })
      .catch(({ hasNoMicrophone }) => {
        if (isOver) return;
        if (hasNoMicrophone) stopFor('microphone');
        else if (store.status !== 'off') stopFor(store.reason ?? 'failed');
        graph?.close();
        graph = null;
      });
  };

  // Off and on again in the same second: there is one sound for each call.
  const prepareOnce = () => {
    preparing ??= prepareSound().finally(() => {
      preparing = null;
    });
    return preparing;
  };

  return {
    async start() {
      wasPaused = false;
      // What a failure cut has to be said again also when it is the agent who turns
      // it on.
      if (store.status !== 'stopped') isCut = {};
      store.forget();
      store.callSid = call.callSid;
      store.status = 'connecting';
      try {
        await prepareOnce();
      } catch {
        if (!isOver) stopFor('failed');
        return;
      }
      // It may have been turned off, or have failed, in the meantime.
      if (isOver || !graph || store.status !== 'connecting' || line) return;
      resetGates();
      seenAt = {};
      beganAt = {};
      line = new CallInterpreterConnection({
        about: { call: call.callSid, conversation: call.conversationId },
        now: graph.now,
        handlers,
      });
      line.open();
    },

    answer(answer) {
      if (store.status !== 'asking' || waitsFor) return;
      line.send({ type: 'consent', answer });
    },

    // The key and the button: the voice of the agent, or the interpreter again.
    toggle() {
      if (store.status === 'open') {
        wasPaused = true;
        rememberCut();
        soundNormal();
        store.status = 'paused';
        line.send({ type: 'pause', on: true });
      } else if (store.status === 'paused' && !waitsFor) {
        wasPaused = false;
        waitForPause();
      }
    },

    setVoice(isOn) {
      store.isVoiceOn = isOn;
      if (!line) return;
      sayPreferences();
      if (!isOn) hush(['customer']);
      if (isSounding) graph.mix(interpreted());
    },

    // Another voice for what the agent says, from the next sentence on.
    speakAs(chosen) {
      chosenVoice = chosen;
      store.speaksAs = chosen;
      if (line) sayPreferences();
    },

    hush: () => hush(LANES),

    // In English at once, and after what the customer is still hearing.
    async askAgain() {
      const samples = (await sayAgain)?.[store.speaksAs ?? 'woman'];
      const isGoing = store.lines.some(
        ({ id, voice }) => id === `ar${timesAsked}` && !voice
      );
      if (!samples || !isSounding || isGoing) return;
      timesAsked += 1;
      const n = `r${timesAsked}`;
      Object.entries(SAY_AGAIN).forEach(([part, text]) => {
        store.lines = applyText(store.lines, store.session, {
          id: `a${n}`,
          lane: 'agent',
          part,
          text,
          settled: true,
        });
      });
      graph.add('agent', n, samples);
    },

    stop() {
      soundNormal();
      closeLine();
      store.forget();
    },

    // The call is over, or it is another one.
    async close() {
      isOver = true;
      Object.values(notices).forEach(clearTimeout);
      soundNormal();
      closeLine();
      store.forget();
      // The microphone may still be on its way.
      await preparing?.catch(() => {});
      await attached.catch(() => {});
      await givenBack;
      if (processors) await TwilioVoiceClient.releaseProcessors(processors);
      graph?.close();
    },
  };
};
