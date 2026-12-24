import type { Checklist, EngineSim, ScriptApi } from '../../core/types';

/**
 * Operating procedures for the steam locomotive. Each step knows how to tell
 * that it has been done and, for an automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;
const KMH = 1 / 3.6;
const away = (sim: EngineSim) => o(sim).speed > 4;

// things a step has to remember having seen; cleared when the bench is reset
const KEYS = ['slipSeen', 'gripSince', 'cruiseSince', 'shortSince', 'longSince', 'backSince', 'climbSince', 'whistled'] as const;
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

/** Bring the engine to a speed and hold it there on the cut-off, regulator wide open. */
async function reach(api: ScriptApi, speed: number, seconds = 200): Promise<void> {
  const s = api.sim;
  await api.set('brake', 0);
  if (i(s).regulator < 0.9) await api.set('regulator', 1, 3);
  if (i(s).cocks > 0.5) await api.set('cocks', 0);
  if (o(s).speed < 0.55 * speed && i(s).cutoff < 0.36) await api.set('cutoff', 0.36, 2);
  await api.until(() => o(s).speed > 0.55 * speed, seconds);
  await api.set('cutoff', 0.27, 2);
  await api.until(() => o(s).speed > speed, seconds);
}

const start: Checklist = {
  id: 'start',
  title: 'Raise steam and move off',
  description: 'From the shed after a night with the fire banked: some warm coal at the back of the grate, eight and a half bar in the boiler, cold cylinders.',
  steps: [
    {
      text: 'Dampers OPEN, blower ON: wake the fire',
      detail: 'With the engine standing there is no exhaust to draw the fire. The blower’s steam jets do it, as long as there is a little steam to feed them.',
      controls: ['damper', 'blower'],
      done: (s) => (i(s).damper > 0.5 && i(s).blower > 0.4) || away(s),
      auto: async (api) => {
        await api.set('damper', 1, 0.5);
        await api.set('blower', 1, 0.5);
      },
    },
    {
      text: 'Fire and water: leave them to the fireman, or do both yourself',
      detail: 'He spreads the banked fire, puts on coal and starts an injector. In real life this takes the better part of an hour; the boiler clock under Conditions runs it faster.',
      controls: ['fireman', 'firing', 'injector'],
      done: (s) => o(s).coal > 240 || o(s).boilerP > 12e5 || away(s),
      auto: async (api) => {
        await api.set('fireman', 1);
        await api.until(() => o(api.sim).coal > 240 || o(api.sim).boilerP > 12e5, 60);
      },
    },
    {
      text: 'Wait for 13.5 bar, and for water a third of the way up the glass',
      detail: 'The top of the firebox must stay covered whatever happens: the water glass is the most important instrument on the footplate.',
      controls: ['blower'],
      done: (s) => (o(s).boilerP > 13.4e5 && o(s).level > 0.3) || away(s),
      auto: async (api) => {
        await api.until(() => o(api.sim).boilerP > 13.6e5 && o(api.sim).level > 0.33, 240);
      },
    },
    {
      text: 'Cylinder cocks OPEN, cut-off full FORWARD',
      detail: 'The first steam turns to water on the cold iron and must be able to leave. In full gear steam is let in for two thirds of the stroke, and with three cylinders at 120 degrees there is always one in a position to pull.',
      controls: ['cocks', 'cutoff'],
      done: (s) => (i(s).cocks > 0.5 && i(s).cutoff > 0.6 && o(s).die > 0.85) || away(s),
      auto: async (api) => {
        await api.set('cocks', 1);
        await api.set('cutoff', 0.65, 2);
        await api.until(() => o(api.sim).die > 0.9, 8);
      },
    },
    {
      text: 'Whistle, and brake OFF',
      controls: ['whistle', 'brake'],
      done: (s) => i(s).brake < 0.05,
      auto: async (api) => {
        api.trigger('whistle');
        await api.wait(1.2);
        await api.set('brake', 0, 1);
      },
    },
    {
      text: 'Regulator open a quarter: she moves',
      detail: 'Open it gently. All the pull of three cylinders goes through three pairs of wheels, and it takes little more than a wet leaf to make them slip.',
      controls: ['regulator'],
      done: (s) => o(s).running > 0.5,
      auto: async (api) => {
        await api.set('regulator', 0.3, 1.5);
        await api.until(() => o(api.sim).running > 0.5, 20);
      },
    },
    {
      text: 'After a few turns of the wheels, cylinder cocks SHUT',
      detail: 'The iron has warmed and the water is out. From here on they would only waste steam.',
      controls: ['cocks'],
      done: (s) => i(s).cocks < 0.5 && o(s).distance > 12,
      auto: async (api) => {
        await api.until(() => o(api.sim).distance > 22 && o(api.sim).cylWater < 0.6, 40);
        await api.set('cocks', 0);
      },
    },
    {
      text: 'Regulator wider, cut-off back to 35 % as the speed rises',
      detail: 'Drivers call it notching up. The valves shut earlier, and the steam does the rest of the stroke by expanding.',
      controls: ['regulator', 'cutoff'],
      done: (s) => i(s).cutoff < 0.42 && i(s).cutoff > 0.1 && i(s).regulator > 0.4 && o(s).speed > 20 * KMH,
      auto: async (api) => {
        await api.set('regulator', 0.6, 2);
        await api.until(() => o(api.sim).speed > 24 * KMH, 60);
        await api.set('cutoff', 0.35, 3);
      },
    },
    {
      text: 'Blower SHUT: the exhaust now draws the fire',
      detail: 'The harder the engine works, the more steam goes up the chimney and the more air comes through the grate. The engine looks after its own fire.',
      controls: ['blower'],
      done: (s) => i(s).blower < 0.1 && o(s).running > 0.5,
      auto: (api) => api.set('blower', 0, 1),
    },
  ],
};

const express: Checklist = {
  id: 'express',
  title: 'Up to express speed',
  description: 'From a moving train to a hundred kilometres an hour, and then as little steam as will hold it.',
  steps: [
    {
      text: 'Under way, brake off, cocks shut',
      controls: ['brake', 'cocks'],
      done: (s) => o(s).running > 0.5 && i(s).brake < 0.05 && i(s).cocks < 0.5,
      auto: async (api) => {
        if (o(api.sim).running < 0.5) {
          await api.set('damper', 1);
          await api.set('cutoff', 0.65, 2);
          await api.set('brake', 0);
          await api.set('regulator', 0.3, 1.5);
          await api.until(() => o(api.sim).distance > 25, 40);
        }
        await api.set('brake', 0);
        await api.set('cocks', 0);
      },
    },
    {
      text: 'Regulator wide OPEN, cut-off about 35 %',
      detail: 'With the regulator wide open the steam reaches the cylinders at nearly the pressure of the boiler.',
      controls: ['regulator', 'cutoff'],
      done: (s) => i(s).regulator > 0.9 && i(s).cutoff < 0.45,
      auto: async (api) => {
        await api.set('regulator', 1, 3);
        await api.set('cutoff', 0.36, 2);
      },
    },
    {
      text: 'Over 60 km/h, cut-off to about 27 %',
      controls: ['cutoff'],
      done: (s) => o(s).speed > 60 * KMH && i(s).cutoff < 0.31,
      auto: async (api) => {
        await api.until(() => o(api.sim).speed > 62 * KMH, 200);
        await api.set('cutoff', 0.27, 2);
      },
    },
    {
      text: 'Reach 100 km/h',
      detail: 'Six exhaust beats for every turn of the wheels, twenty-six a second: they have run together into a roar. Watch the inside cylinder in the bars: at speed it does more than its share.',
      done: (s) => o(s).speed > 100 * KMH,
      auto: async (api) => {
        await api.until(() => o(api.sim).speed > 100 * KMH, 300);
      },
    },
    {
      text: 'Hold it with the cut-off at 15 to 20 %, regulator still wide open',
      detail: 'Fold open the indicator diagram: the steam is shut off after a sixth of the stroke, and its pressure falls away along the curve as it expands.',
      controls: ['cutoff'],
      done: (s) => held(s, 'cruiseSince', i(s).cutoff < 0.215 && i(s).cutoff > 0.1 && i(s).regulator > 0.8 && o(s).speed > 92 * KMH, 6),
      auto: async (api) => {
        await api.set('cutoff', 0.19, 2);
        await api.wait(9);
      },
    },
  ],
};

const economy: Checklist = {
  id: 'economy',
  title: 'Regulator or cut-off?',
  description: 'The same speed in two ways. Compare the steam used for each kilowatt-hour, in the gauges under Cylinders.',
  steps: [
    {
      text: 'Run at 90 km/h or more',
      controls: ['regulator', 'cutoff'],
      done: (s) => o(s).speed > 88 * KMH,
      auto: (api) => reach(api, 92 * KMH),
    },
    {
      text: 'Regulator wide OPEN, cut-off about 18 %: wait for the figures to settle',
      detail: 'Little steam at full pressure, left to expand to five times its volume. About 7.7 kg of it for a kilowatt-hour.',
      controls: ['regulator', 'cutoff'],
      done: (s) => held(s, 'shortSince', i(s).regulator > 0.9 && i(s).cutoff < 0.22 && i(s).cutoff > 0.1 && o(s).speed > 75 * KMH, 8),
      auto: async (api) => {
        await api.set('regulator', 1, 1);
        await api.set('cutoff', 0.18, 2);
        await api.wait(12);
      },
    },
    {
      text: 'Now regulator about 40 %, cut-off 45 %',
      detail: 'Much steam at a third of the pressure. It still has push left in it when the valve lets it go, and takes that up the chimney: half as much steam again for the same work.',
      controls: ['regulator', 'cutoff'],
      done: (s) => held(s, 'longSince', i(s).regulator < 0.55 && i(s).regulator > 0.2 && i(s).cutoff > 0.38 && o(s).speed > 60 * KMH, 8),
      auto: async (api) => {
        await api.set('regulator', 0.4, 2);
        await api.set('cutoff', 0.45, 2);
        await api.wait(12);
      },
    },
    {
      text: 'Back to a wide regulator and a short cut-off',
      controls: ['regulator', 'cutoff'],
      done: (s) => held(s, 'backSince', i(s).regulator > 0.9 && i(s).cutoff < 0.25, 4),
      auto: async (api) => {
        await api.set('cutoff', 0.2, 2);
        await api.set('regulator', 1, 2);
        await api.wait(5);
      },
    },
  ],
};

const bank: Checklist = {
  id: 'bank',
  title: 'Up a bank',
  description: 'A climb of 1 in 100. The engine can pull harder than its boiler can steam: for a while it lives on what is stored in the hot water.',
  steps: [
    {
      text: 'Take a run at it: 80 km/h or more',
      controls: ['regulator', 'cutoff'],
      done: (s) => o(s).speed > 80 * KMH || i(s).grade > 5,
      auto: (api) => reach(api, 84 * KMH),
    },
    {
      text: 'Under Conditions, gradient 1 in 100 up',
      detail: 'Every tonne now has to be lifted as well as rolled: the pull needed trebles.',
      controls: ['grade'],
      done: (s) => i(s).grade > 7,
      auto: (api) => api.set('grade', 10, 2),
    },
    {
      text: 'Lengthen the cut-off to about 40 %, and watch the boiler',
      detail: 'Speed falls until pull and climb balance. Steam goes out faster than the fire can make it; pressure and water both sink. Firemen call it mortgaging the boiler.',
      controls: ['cutoff', 'regulator'],
      done: (s) => held(s, 'climbSince', i(s).grade > 7 && i(s).cutoff > 0.34 && i(s).regulator > 0.8 && o(s).speed > 5, 15),
      auto: async (api) => {
        await api.set('regulator', 1, 1);
        await api.set('cutoff', 0.4, 3);
        await api.wait(20);
      },
    },
    {
      text: 'Over the top: level again, cut-off back to 20 %',
      detail: 'Now the debt is paid back: a light load on the engine, a hot fire, and both injectors filling the boiler.',
      controls: ['grade', 'cutoff'],
      done: (s) => Math.abs(i(s).grade) < 1 && i(s).cutoff < 0.26,
      auto: async (api) => {
        await api.set('grade', 0, 2);
        await api.set('cutoff', 0.2, 2);
      },
    },
  ],
};

const slip: Checklist = {
  id: 'slip',
  title: 'Slip, and how to stop it',
  description: 'A start on a wet rail, done badly on purpose, and then well.',
  steps: [
    {
      text: 'Stand still, with steam up, full forward gear, cocks open',
      controls: ['regulator', 'brake', 'cutoff'],
      done: (s) => (o(s).speed < 0.3 && o(s).boilerP > 11e5 && i(s).cutoff > 0.6) || once(s, 'slipSeen', o(s).slip > 2),
      auto: async (api) => {
        const s = api.sim;
        await api.set('blower', 0.8);
        await api.set('damper', 1);
        await api.set('regulator', 0, 0.5);
        await api.set('brake', 1, 1);
        await api.until(() => o(s).speed < 0.2 && o(s).boilerP > 12e5, 200);
        await api.set('cocks', 1);
        await api.set('cutoff', 0.65, 2);
        await api.until(() => o(s).die > 0.9, 8);
      },
    },
    {
      text: 'Under Conditions, make the rail greasy; sanding OFF',
      controls: ['rail', 'sand'],
      done: (s) => (i(s).rail < 0.56 && i(s).sand < 0.5) || once(s, 'slipSeen', o(s).slip > 2),
      auto: async (api) => {
        await api.set('rail', 0.45);
        await api.set('sand', 0);
      },
    },
    {
      text: 'Brake OFF and the regulator thrown wide open',
      detail: 'The wheels let go and race, the train hardly moves, and the blast tears at the fire. A sliding wheel holds the rail with half the grip of a rolling one, so it does not catch again by itself.',
      controls: ['brake', 'regulator'],
      done: (s) => once(s, 'slipSeen', o(s).slip > 2),
      auto: async (api) => {
        await api.set('brake', 0, 0.3);
        await api.set('regulator', 1, 0.6);
        await api.until(() => o(api.sim).slip > 2.5, 20);
      },
    },
    {
      text: 'Regulator SHUT at once: the wheels grip again',
      controls: ['regulator'],
      done: (s) => once(s, 'slipSeen', o(s).slip > 2) && (i(s).regulator < 0.05 || i(s).sand > 0.5) && o(s).slip < 0.3,
      auto: async (api) => {
        await api.set('regulator', 0, 0.3);
        await api.until(() => o(api.sim).slip < 0.05, 30);
      },
    },
    {
      text: 'Sanding ON, and the regulator opened a quarter',
      detail: 'Crushed between wheel and rail, dry sand bites through the grease.',
      controls: ['sand', 'regulator'],
      done: (s) => once(s, 'slipSeen', false) && held(s, 'gripSince', i(s).sand > 0.5 && o(s).slip < 0.1 && o(s).speed > 2, 4),
      auto: async (api) => {
        await api.set('sand', 1);
        await api.set('regulator', 0.32, 2);
        await api.until(() => o(api.sim).speed > 3, 60);
        await api.wait(5);
        await api.set('cocks', 0);
      },
    },
  ],
};

const stop: Checklist = {
  id: 'stop',
  title: 'Stop, and leave her safe',
  description: 'From speed to a stand. The order of the first two steps matters.',
  steps: [
    {
      text: 'Blower ON, before anything else',
      detail: 'When the regulator shuts, the exhaust that draws the fire stops with it. Without the blower the flames come out of the fire hole into the cab.',
      controls: ['blower'],
      done: (s) => i(s).blower > 0.25 || (o(s).speed < 0.2 && i(s).regulator < 0.02),
      auto: (api) => api.set('blower', 0.6, 0.5),
    },
    {
      text: 'Regulator SHUT',
      controls: ['regulator'],
      done: (s) => i(s).regulator < 0.02,
      auto: (api) => api.set('regulator', 0, 1.5),
    },
    {
      text: 'Brake on, until she stands',
      controls: ['brake'],
      done: (s) => o(s).speed < 0.2 && i(s).brake > 0.3,
      auto: async (api) => {
        await api.set('brake', 0.6, 2);
        await api.until(() => o(api.sim).speed < 0.2, 200);
        await api.set('brake', 1, 1);
      },
    },
    {
      text: 'Cut-off to the middle, cylinder cocks OPEN',
      detail: 'With the valves in the middle and the cylinders drained, a leaking regulator cannot make her move by herself.',
      controls: ['cutoff', 'cocks'],
      done: (s) => Math.abs(i(s).cutoff) < 0.04 && i(s).cocks > 0.5,
      auto: async (api) => {
        await api.set('cutoff', 0, 2);
        await api.set('cocks', 1);
      },
    },
    {
      text: 'Dampers nearly SHUT, blower almost off: the fire goes quiet',
      controls: ['damper', 'blower'],
      done: (s) => i(s).damper < 0.3 && i(s).blower < 0.3,
      auto: async (api) => {
        await api.set('damper', 0.1, 1);
        await api.set('blower', 0.15, 1);
      },
    },
  ],
};

export const checklists: Checklist[] = [start, express, economy, bank, slip, stop];
