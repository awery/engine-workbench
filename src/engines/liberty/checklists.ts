import type { Checklist, EngineSim, ScriptApi } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { TELEGRAPH_STOP } from './params';

/**
 * Operating procedures and experiments for the Liberty ship's engine. Each
 * step knows how to tell that it has been done and, for an automatic run, how
 * to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

const FULL_ASTERN = 0;
const HALF_AHEAD = 5;
const FULL_AHEAD = 6;
const SEA_SPEED = 7;

/** iron warm enough for steam to stay steam on it, °C */
const WARM = 90;
const coldest = (s: EngineSim) => Math.min(o(s).wallHP, o(s).wallMP, o(s).wallLP);
const ahead = (s: EngineSim) => o(s).running > 0.5 && o(s).rpm > 8;
const share = (s: EngineSim, id: string) => o(s)[id] / Math.max(1, o(s).power);
/** At sea speed, or near it. */
const atSea = (s: EngineSim) => ahead(s) && o(s).knots > 10 && o(s).rpm > 70;

// things a step has to remember having seen; cleared when the bench is reset
const KEYS = ['evenSince', 'spoiltSince', 'raced', 'calmSince', 'lostVacuum', 'throttledSince', 'linkedSince', 'crossed', 'stopped', 'warmSea'] as const;
type Key = (typeof KEYS)[number];
const seen = { time: 0 } as Record<Key | 'time', number>;
function memory(sim: EngineSim): typeof seen {
  if (seen.time === 0 || sim.time < seen.time) for (const k of KEYS) seen[k] = -1;
  seen.time = sim.time;
  return seen;
}
/** True once `test` has held without a break for `seconds` of simulated time. */
function held(sim: EngineSim, key: Key, test: boolean, seconds: number): boolean {
  const m = memory(sim);
  if (!test) {
    m[key] = -1;
    return false;
  }
  if (m[key] < 0) m[key] = sim.time;
  return sim.time - m[key] >= seconds;
}
/** True once `test` has been true at any moment since the bench was reset. */
function once(sim: EngineSim, key: Key, test: boolean): boolean {
  const m = memory(sim);
  if (test && m[key] < 0) m[key] = sim.time;
  return m[key] >= 0;
}

// ───────────────────────────── what several procedures need ─────────────────────────────

/** Steam on, drains open, the turning engine at work, until the iron is warm. */
async function warmThrough(api: ScriptApi): Promise<void> {
  const s = api.sim;
  if (o(s).running > 0.5) return;
  await api.set('circ', 1);
  await api.set('service', 1);
  await api.set('drains', 1);
  if (coldest(s) > WARM) {
    await api.set('stopValve', 1);
    return;
  }
  await api.set('throttle', 0);
  await api.set('turning', 1);
  await api.set('stopValve', 1);
  await api.set('bypass', 0.25, 1);
  await api.set('throttle', 0.05, 0.5);
  await api.until(() => coldest(s) > WARM, 240);
}

/** Give steam in the direction the links are set for, and help with the bypass if the engine stands on a dead point. */
async function giveSteam(api: ScriptApi, throttle: number): Promise<void> {
  const s = api.sim;
  const way = i(s).gear > 0 ? 1 : -1;
  const turns = () => o(s).rpm * way > 10;
  await api.set('throttle', throttle, 1.5);
  await api.until(turns, 5);
  if (!turns()) {
    await api.set('bypass', 0.7, 0.5);
    await api.until(turns, 15);
  }
  await api.set('bypass', 0, 0.5);
}

/** Running ahead with drains and bypass shut. */
async function getUnderWay(api: ScriptApi): Promise<void> {
  const s = api.sim;
  if (!ahead(s)) {
    await warmThrough(api);
    await api.set('turning', 0);
    await api.set('throttle', 0, 0.5);
    await api.set('gear', 1, 1);
    await api.until(() => o(s).gear > 0.95, 12);
    await giveSteam(api, 0.2);
    await api.wait(6);
  }
  await api.set('bypass', 0);
  await api.set('drains', 0);
}

/** At sea speed in calm water with everything as it should be. */
async function goToSea(api: ScriptApi): Promise<void> {
  const s = api.sim;
  await getUnderWay(api);
  for (const id of ['linkHP', 'linkMP', 'linkLP', 'hull', 'moored', 'seaState', 'sea']) if (i(s)[id] !== INPUT_DEFAULTS[id]) await api.set(id, INPUT_DEFAULTS[id]);
  await api.set('circ', 1);
  await api.set('service', 1);
  await api.set('gear', 1);
  await api.set('telegraph', SEA_SPEED);
  if (i(s).throttle < 0.99) await api.set('throttle', 1, 3);
  if (atSea(s) && o(s).knots > 10.6) return;
  // nobody wants to sit through the half hour a loaded ship takes
  const before = i(s).shipRate;
  await api.set('shipRate', 30);
  await api.until(() => o(s).knots > 10.8 && o(s).vacuum > 84e3, 240);
  await api.set('shipRate', before);
}

const seaStep = {
  text: 'At sea speed, calm water',
  detail: 'Throttle wide open, drains shut, 75 turns a minute or so and eleven knots.',
  controls: ['throttle', 'telegraph'],
  auto: goToSea,
};

// ───────────────────────────── procedures ─────────────────────────────

const start: Checklist = {
  id: 'start',
  title: 'Warm through and get under way',
  description: 'From a cold engine alongside, with steam in the boilers. In life the warming alone took hours; the heat clock under Conditions shortens it to a minute or so.',
  steps: [
    {
      text: 'Circulating pump and cooling water ON',
      detail: 'The condenser comes first. Steam that finds it warm stays steam, and there is no vacuum.',
      controls: ['circ', 'service'],
      done: (s) => i(s).circ > 0.5 && i(s).service > 0.5,
      auto: async (api) => {
        await api.set('circ', 1);
        await api.set('service', 1);
      },
    },
    {
      text: 'Drains OPEN, turning gear IN',
      detail: 'The first steam turns to water on the cold iron and has to be able to run off. The turning engine keeps the shaft creeping round, so that no piston stays in one place and warms on one side.',
      controls: ['drains', 'turning'],
      done: (s) => (i(s).drains > 0.5 && i(s).turning > 0.5) || coldest(s) > WARM || ahead(s),
      auto: async (api) => {
        if (o(api.sim).running > 0.5) return;
        await api.set('throttle', 0);
        await api.set('drains', 1);
        await api.set('turning', 1);
      },
    },
    {
      text: 'Main stop valve OPEN, bypass a quarter open, throttle just off its seat',
      detail: 'A little steam to all three chests. Too much would move the pistons against the worm of the turning gear, and the worm would lose.',
      controls: ['stopValve', 'bypass', 'throttle'],
      done: (s) => i(s).stopValve > 0.5 && ((i(s).bypass > 0.08 && i(s).throttle > 0.015) || coldest(s) > WARM || ahead(s)),
      auto: async (api) => {
        await api.set('stopValve', 1);
        if (coldest(api.sim) > WARM || o(api.sim).running > 0.5) return;
        await api.set('bypass', 0.25, 1);
        await api.set('throttle', 0.05, 0.5);
      },
    },
    {
      text: 'Wait until all three cylinders are over 90 °C',
      detail: 'The bars under Cylinders show the iron. The big low pressure cylinder holds the most of it, yet it only ever works at about 95 °C; the high pressure one will go on warming to 165 °C under way.',
      controls: ['bypass', 'warmup'],
      done: (s) => coldest(s) > WARM || ahead(s),
      auto: async (api) => {
        if (o(api.sim).running > 0.5) return;
        await api.until(() => coldest(api.sim) > WARM, 240);
      },
    },
    {
      text: 'Throttle SHUT, turning gear OUT',
      detail: 'More than one engineer forgot it.',
      controls: ['throttle', 'turning'],
      done: (s) => i(s).turning < 0.5 && (i(s).throttle < 0.02 || ahead(s)),
      auto: async (api) => {
        if (!ahead(api.sim)) await api.set('throttle', 0, 0.5);
        await api.set('turning', 0);
      },
    },
    {
      text: 'The bridge rings HALF AHEAD: reversing gear full AHEAD',
      detail: 'Telegraph first, then the lever. The little reversing engine takes three seconds to pull the three links across.',
      controls: ['telegraph', 'gear'],
      done: (s) => i(s).telegraph > TELEGRAPH_STOP + 0.5 && o(s).gear > 0.9,
      auto: async (api) => {
        await api.set('telegraph', HALF_AHEAD);
        await api.set('gear', 1, 1);
        await api.until(() => o(api.sim).gear > 0.95, 12);
      },
    },
    {
      text: 'Throttle to about 20 %: she turns',
      detail: 'If nothing moves, the high pressure crank stands on a dead point, or where its valve is shut: half the places it can stop in are like that. Then open the bypass, and the other two pistons take the engine over it.',
      controls: ['throttle', 'bypass'],
      done: ahead,
      auto: async (api) => {
        if (!ahead(api.sim)) await giveSteam(api, 0.2);
      },
    },
    {
      text: 'After a few turns, drains SHUT and bypass SHUT',
      detail: 'Watch the vacuum come up: open drains let air into the low pressure cylinder, and from there it goes to the condenser.',
      controls: ['drains', 'bypass'],
      done: (s) => ahead(s) && i(s).drains < 0.5 && i(s).bypass < 0.03,
      auto: async (api) => {
        await api.wait(5);
        await api.set('drains', 0);
        await api.set('bypass', 0);
      },
    },
    {
      text: 'FULL AHEAD on the telegraph: throttle so that she makes about 62 turns',
      detail: 'As the ship gathers way the propeller turns more easily, and the same steam gives more revolutions. About a quarter open will do it.',
      controls: ['telegraph', 'throttle'],
      done: (s) => i(s).telegraph > FULL_AHEAD - 0.5 && o(s).unanswered < 0.01 && ahead(s) && o(s).vacuum > 78e3,
      auto: async (api) => {
        const s = api.sim;
        await api.set('telegraph', FULL_AHEAD);
        await api.set('throttle', 0.27, 2);
        await api.until(() => o(s).unanswered < 0.01 && o(s).vacuum > 80e3, 120);
      },
    },
  ],
};

const passage: Checklist = {
  id: 'passage',
  title: 'Full away: throttle or links?',
  description: 'Clear of the harbour the throttle is opened wide and the power is set with the links. Here is why: the same speed, both ways.',
  steps: [
    { ...seaStep, done: atSea },
    {
      text: 'Slow down the wrong way: throttle to about 22 %, and wait for the figures to settle',
      detail: 'The steam is wrung through a narrow gap and arrives in the first cylinder at half its pressure, having done nothing for it. Note the steam used for each kilowatt-hour, under Cylinders.',
      controls: ['throttle'],
      done: (s) => held(s, 'throttledSince', i(s).throttle < 0.3 && i(s).throttle > 0.12 && i(s).linkHP < 0.7 && ahead(s) && o(s).knots < 10.2, 6),
      auto: async (api) => {
        const s = api.sim;
        const before = i(s).shipRate;
        await api.set('throttle', 0.22, 2);
        await api.set('shipRate', 30);
        await api.until(() => o(s).knots < 9.7, 120);
        await api.set('shipRate', before);
        await api.wait(9);
      },
    },
    {
      text: 'Now the right way: throttle wide OPEN, HP link all the way in, MP link half',
      detail: 'The valves let the steam in at full pressure and shut early, and it expands further in each cylinder. Nearly the same speed, with about a tenth less steam for each kilowatt-hour. The indicator diagrams show it: the loop gets shorter at its top, not lower.',
      controls: ['throttle', 'linkHP', 'linkMP'],
      done: (s) => held(s, 'linkedSince', i(s).throttle > 0.95 && i(s).linkHP > 0.9 && i(s).linkMP > 0.4 && ahead(s), 12),
      auto: async (api) => {
        await api.set('linkHP', 1, 3);
        await api.set('linkMP', 0.5, 1);
        await api.set('linkLP', 0.3, 1);
        await api.set('throttle', 1, 3);
        await api.wait(16);
      },
    },
    {
      text: 'HP link back to about 45 %, MP to 25 %, LP to 10 %: full power again',
      controls: ['linkHP', 'linkMP', 'linkLP'],
      done: (s) => i(s).linkHP < 0.55 && i(s).linkMP < 0.45 && ahead(s) && o(s).power > 1.68e6,
      auto: async (api) => {
        await api.set('linkHP', INPUT_DEFAULTS.linkHP, 2);
        await api.set('linkMP', INPUT_DEFAULTS.linkMP, 1);
        await api.set('linkLP', INPUT_DEFAULTS.linkLP, 1);
        await api.until(() => o(api.sim).power > 1.72e6, 60);
      },
    },
  ],
};

const even = (s: EngineSim) => {
  const p = ['powerHP', 'powerMP', 'powerLP'].map((id) => share(s, id));
  return Math.max(...p) - Math.min(...p) < 0.06;
};
const sharing: Checklist = {
  id: 'sharing',
  title: 'Share out the work',
  description: 'Three cranks should push equally hard, or the shaft runs rough and one crank pin wears before the others. Nothing sets the pressures between the cylinders directly; the linking-up screws do it, in a way that surprises at first.',
  steps: [
    { ...seaStep, done: atSea },
    {
      text: 'Pull the LP link right in, to 90 %',
      detail: 'Less steam is let into the big cylinder at each stroke, and one would expect it to do less. The opposite happens: the steam piles up in the receiver before it until it is dense enough for just as much to pass, and at that higher pressure the low pressure cylinder does nearly half of all the work.',
      controls: ['linkLP'],
      done: (s) => held(s, 'spoiltSince', atSea(s) && share(s, 'powerLP') > 0.41, 3),
      auto: async (api) => {
        await api.set('linkLP', 0.9, 3);
        await api.wait(12);
      },
    },
    {
      text: 'Find who pays for it: the MP cylinder',
      detail: 'What stands before the last piston stands behind the middle one, and holds it back. The LP receiver has gone from 0.3 to about 1 bar. The high pressure cylinder hardly notices.',
      done: (s) => (o(s).receiver2 > 0.85e5 && share(s, 'powerMP') < 0.29) || held(s, 'evenSince', atSea(s) && even(s), 4),
      auto: async (api) => {
        await api.until(() => o(api.sim).receiver2 > 0.95e5, 20);
        await api.wait(4);
      },
    },
    {
      text: 'Put it right: turn the screws until the three shares are within 6 % of each other',
      detail: 'LP link back to about 10 %. Then try the MP link: pulled in, it takes work from the high pressure cylinder in the same way.',
      controls: ['linkHP', 'linkMP', 'linkLP'],
      done: (s) => held(s, 'evenSince', atSea(s) && even(s), 4),
      auto: async (api) => {
        await api.set('linkLP', INPUT_DEFAULTS.linkLP, 3);
        await api.set('linkMP', INPUT_DEFAULTS.linkMP);
        await api.set('linkHP', INPUT_DEFAULTS.linkHP);
        await api.wait(12);
      },
    },
  ],
};

const astern: Checklist = {
  id: 'astern',
  title: 'Full astern',
  description: 'A ship crosses ahead. Fourteen thousand tonnes at eleven knots, and nothing to stop them with but the engine.',
  steps: [
    { ...seaStep, done: (s) => atSea(s) || once(s, 'crossed', o(s).rpm < -10) },
    {
      text: 'The bridge rings FULL ASTERN: throttle SHUT',
      controls: ['telegraph', 'throttle'],
      done: (s) => (i(s).telegraph < 0.5 && i(s).throttle < 0.03) || once(s, 'crossed', o(s).rpm < -10),
      auto: async (api) => {
        await api.set('telegraph', FULL_ASTERN);
        await api.wait(1);
        await api.set('throttle', 0, 1);
      },
    },
    {
      text: 'Reversing gear full ASTERN',
      detail: 'The links go across in six seconds. The shaft still turns ahead: the propeller is now driven by the water, like a windmill.',
      controls: ['gear'],
      done: (s) => o(s).gear < -0.9,
      auto: async (api) => {
        await api.set('gear', -1, 1);
        await api.until(() => o(api.sim).gear < -0.95, 15);
      },
    },
    {
      text: 'Throttle to 40 %',
      detail: 'Steam now meets the pistons on their way. It stops them within a turn or two and drives them back; no gearbox, no clutch, and full power in either direction.',
      controls: ['throttle', 'bypass'],
      done: (s) => o(s).rpm < -10 || once(s, 'crossed', o(s).rpm < -10),
      auto: (api) => giveSteam(api, 0.4),
    },
    {
      text: 'Hold it until the ship lies still',
      detail: 'Look at the arrow at the thrust block: the propeller pulls the ship back by the shaft. At her true pace she would run on for nearly five minutes; the ship response under Conditions shortens that.',
      done: (s) => once(s, 'crossed', o(s).rpm < -10) && o(s).knots < 0.4,
      auto: async (api) => {
        await api.set('throttle', 0.55, 1);
        await api.until(() => o(api.sim).knots < 0.3, 240);
      },
    },
    {
      text: 'STOP: throttle SHUT',
      controls: ['telegraph', 'throttle'],
      done: (s) => i(s).throttle < 0.03 && Math.abs(o(s).rpm) < 6 && i(s).telegraph === TELEGRAPH_STOP,
      auto: async (api) => {
        await api.set('telegraph', TELEGRAPH_STOP);
        await api.set('throttle', 0, 1);
        await api.until(() => Math.abs(o(api.sim).rpm) < 5, 90);
      },
    },
  ],
};

const weather: Checklist = {
  id: 'weather',
  title: 'Standing by the throttle',
  description: 'In a head sea the stern rises, the propeller comes out of the water, and an engine without a governor runs away with nothing to hold it. So a hand stays on the throttle, watch after watch.',
  steps: [
    { ...seaStep, done: atSea },
    {
      text: 'Under Conditions, a very high sea',
      detail: 'The waves come every eight seconds. Listen: the beat of the engine quickens each time the blades beat air.',
      controls: ['seaState'],
      done: (s) => once(s, 'raced', o(s).rpmAbs > 95),
      auto: async (api) => {
        await api.set('seaState', 1, 2);
        await api.until(() => o(api.sim).rpmAbs > 96, 30);
        await api.wait(8);
      },
    },
    {
      text: 'Ease the throttle until she no longer goes over 92 turns',
      detail: 'About a quarter open. An engineer with a feeling for it did better still, shutting the throttle just before the stern rose and opening it again as it fell.',
      controls: ['throttle'],
      done: (s) => held(s, 'calmSince', i(s).seaState > 0.6 && o(s).rpmAbs < 92 && ahead(s), 17),
      auto: async (api) => {
        await api.set('throttle', 0.25, 1);
        await api.wait(24);
      },
    },
    {
      text: 'The weather passes: calm sea, throttle OPEN',
      controls: ['seaState', 'throttle'],
      done: (s) => i(s).seaState < 0.1 && i(s).throttle > 0.9,
      auto: async (api) => {
        await api.set('seaState', 0, 3);
        await api.set('throttle', 1, 3);
      },
    },
  ],
};

const vacuum: Checklist = {
  id: 'vacuum',
  title: 'What the vacuum is worth',
  description: 'The largest of the three cylinders lives on the difference between a little steam and nearly nothing. Take the nothing away and see.',
  steps: [
    { ...seaStep, done: (s) => (atSea(s) && o(s).vacuum > 84e3) || once(s, 'lostVacuum', o(s).running > 0.5 && o(s).knots > 6 && o(s).vacuum < 45e3) },
    {
      text: 'Circulating pump OFF: wait until half the vacuum is gone',
      detail: 'The water that stands in the tubes takes the heat for a while, then the condenser warms up. Watch the green bar in the display: the low pressure cylinder loses nearly half its power, the other two only a little.',
      controls: ['circ'],
      done: (s) => once(s, 'lostVacuum', o(s).running > 0.5 && o(s).vacuum < 45e3 && i(s).circ < 0.5),
      auto: async (api) => {
        await api.set('circ', 0);
        await api.until(() => o(api.sim).vacuum < 40e3, 150);
        await api.wait(3);
      },
    },
    {
      text: 'Circulating pump ON again',
      detail: 'With cold water in the tubes the steam falls together, and the air pump carries off what air has come in. Over 80 kPa, or 24 inches of mercury, within half a minute.',
      controls: ['circ'],
      done: (s) => i(s).circ > 0.5 && o(s).vacuum > 81e3,
      auto: async (api) => {
        await api.set('circ', 1);
        await api.until(() => o(api.sim).vacuum > 83e3, 90);
      },
    },
    {
      text: 'Now a warm sea: 30 °C, as in the tropics',
      detail: 'The steam cannot get colder than the water that cools it, and its pressure goes with its temperature. An inch and a half of vacuum less, and with it some 50 kilowatts, for nothing but the latitude.',
      controls: ['sea'],
      done: (s) => once(s, 'warmSea', i(s).sea > 27 && o(s).vacuum < 83.5e3),
      auto: async (api) => {
        await api.set('sea', 30, 3);
        await api.until(() => o(api.sim).vacuum < 82.5e3, 40);
        await api.wait(4);
        await api.set('sea', INPUT_DEFAULTS.sea, 2);
      },
    },
  ],
};

const stop: Checklist = {
  id: 'stop',
  title: 'Finished with engines',
  description: 'From any speed, ahead or astern, to a cold and quiet engine room.',
  steps: [
    {
      text: 'Telegraph to STOP, throttle and bypass SHUT',
      detail: 'The engine does not stop at once: as long as the ship has way on, the water turns the propeller.',
      controls: ['telegraph', 'throttle', 'bypass'],
      done: (s) => i(s).telegraph === TELEGRAPH_STOP && i(s).throttle < 0.02 && i(s).bypass < 0.02,
      auto: async (api) => {
        await api.set('telegraph', TELEGRAPH_STOP);
        await api.set('bypass', 0);
        await api.set('throttle', 0, 2);
      },
    },
    {
      text: 'Wait for the ship to lose her way and the shaft to stand',
      detail: 'A touch of steam the other way takes the last turns out of it.',
      controls: ['gear', 'shipRate'],
      done: (s) => o(s).rpmAbs < 2 || i(s).turning > 0.5,
      auto: async (api) => {
        const s = api.sim;
        const before = i(s).shipRate;
        await api.set('shipRate', 30);
        await api.until(() => o(s).rpmAbs < 1 || Math.abs(o(s).knots) < 3.2, 240);
        if (o(s).rpmAbs > 1) {
          const way = Math.sign(o(s).rpm);
          await api.set('gear', -way, 1);
          await api.until(() => o(s).gear * way < -0.9 || o(s).rpmAbs < 1, 12);
          await api.set('throttle', 0.12, 0.5);
          await api.until(() => o(s).rpm * way < 2, 12);
          await api.set('throttle', 0);
        }
        await api.until(() => o(s).rpmAbs < 1, 60);
        await api.set('gear', 0, 1);
        await api.set('shipRate', before);
      },
    },
    {
      text: 'Main stop valve SHUT, drains OPEN',
      controls: ['stopValve', 'drains'],
      done: (s) => i(s).stopValve < 0.5 && i(s).drains > 0.5,
      auto: async (api) => {
        await api.set('stopValve', 0);
        await api.set('drains', 1);
      },
    },
    {
      text: 'Turning gear IN while she cools',
      detail: 'The iron stays warm for hours. Turned slowly, it cools evenly and the oil stays where it is needed.',
      controls: ['turning'],
      done: (s) => i(s).turning > 0.5 || once(s, 'stopped', i(s).turning > 0.5),
      auto: async (api) => {
        await api.set('turning', 1);
        await api.wait(8);
      },
    },
    {
      text: 'Turning gear OUT, circulating pump and cooling water OFF',
      controls: ['turning', 'circ', 'service'],
      done: (s) => i(s).turning < 0.5 && i(s).circ < 0.5 && i(s).service < 0.5,
      auto: async (api) => {
        await api.set('turning', 0);
        await api.set('circ', 0);
        await api.set('service', 0);
      },
    },
  ],
};

export const checklists: Checklist[] = [start, passage, sharing, astern, weather, vacuum, stop];
