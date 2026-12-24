import type { Checklist, EngineSim } from '../../core/types';
import { EGT_START_LIMIT, N2_CUTOUT } from './spec';

/**
 * Operating procedures for the Olympus 593. Each step knows how to tell that
 * it has been done and, for an automatic run, how to do itself. The flight
 * from the runway to Mach 2 is told in three of them, each starting where the
 * one before it ends.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

const atIdle = (sim: EngineSim) => o(sim).running > 0.5 && i(sim).throttle < 0.03 && Math.abs(o(sim).n2 - o(sim).idleN2) < 0.02 && o(sim).reverse < 0.02;

// things a step has to remember having seen; cleared when the bench is reset
const seen = { time: 0, idleSince: -1, toSince: -1, cruiseSince: -1, revSeen: -1, doorSeen: -1, coolSince: -1 };
type Key = 'idleSince' | 'toSince' | 'cruiseSince' | 'revSeen' | 'doorSeen' | 'coolSince';
function memory(sim: EngineSim): typeof seen {
  if (sim.time < seen.time) seen.idleSince = seen.toSince = seen.cruiseSince = seen.revSeen = seen.doorSeen = seen.coolSince = -1;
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

const start: Checklist = {
  id: 'start',
  title: 'Start from the ground cart',
  description: 'From an engine that was stopped hot a few hours ago to ground idle. Its shafts have bent as they cooled, and must be given a minute to straighten.',
  steps: [
    {
      text: 'Battery and fuel pumps ON',
      detail: 'The battery powers the start valve, the igniters and the engine’s controls until the engine powers them itself.',
      controls: ['battery', 'fuelPumps'],
      done: (s) => i(s).battery > 0.5 && i(s).fuelPumps > 0.5,
      auto: async (api) => {
        await api.set('battery', 1);
        await api.set('fuelPumps', 1);
      },
    },
    {
      text: 'Throttle IDLE, reverse stowed, reheat OFF, HP valve SHUT',
      detail: 'No fuel may reach the burners before air is moving through the engine.',
      controls: ['throttle', 'reverse', 'reheat', 'hpValve'],
      done: (s) => (i(s).throttle < 0.03 && i(s).reverse < 0.05 && i(s).reheat < 0.5 && i(s).hpValve < 0.5) || o(s).startValve > 0.5 || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('hpValve', 0);
        await api.set('reheat', 0);
        await api.set('reverse', 0);
        await api.set('throttle', 0, 0.4);
      },
    },
    {
      text: 'Air cart ON: about 3 bar in the hose',
      detail: 'Concorde has no auxiliary power unit. The first engine is started on air from the ground; it can then supply the others.',
      controls: ['startAir'],
      done: (s) => o(s).airPressure > 2.4e5 || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('startAir', 1);
        await api.until(() => o(api.sim).airPressure > 2.4e5, 8);
      },
    },
    {
      text: 'Debow switch to DEBOW',
      detail: 'The top of a hot engine cools more slowly than the bottom, and the long shafts bend upward. Run up like that they shake, and the blades rub on their seals.',
      controls: ['debow'],
      done: (s) => i(s).debow > 0.5 || o(s).bow < 0.12,
      auto: (api) => api.set('debow', 1),
    },
    {
      text: 'Start switch to START: N2 rises',
      detail: 'The air drives a turbine on the gearbox, which turns the high-pressure spool. The low-pressure spool follows only once gas begins to flow.',
      controls: ['startSwitch'],
      done: (s) => o(s).startValve > 0.5 || o(s).lit > 0.5,
      auto: (api) => api.set('startSwitch', 1),
    },
    {
      text: 'At 13 % N2, HP valve OPEN',
      detail: 'Fuel flows and the igniters fire.',
      controls: ['hpValve'],
      done: (s) => i(s).hpValve > 0.5 && (o(s).n2 > 0.12 || o(s).lit > 0.5),
      auto: async (api) => {
        await api.until(() => o(api.sim).n2 >= 0.13, 30);
        await api.set('hpValve', 1);
      },
    },
    {
      text: `Light-off: the EGT rises, and stays below ${EGT_START_LIMIT} °C`,
      detail: 'If nothing lights within ten seconds, shut the HP valve: fuel is collecting in the engine.',
      done: (s) => o(s).lit > 0.5,
      auto: async (api) => {
        if (!(await api.until(() => o(api.sim).lit > 0.5, 12))) {
          await api.set('hpValve', 0);
          await api.set('startSwitch', 0);
        }
      },
    },
    {
      text: 'Hold at 31 % N2 until the shafts are straight',
      detail: 'About a minute. The control keeps the engine alight and turning gently, below its first critical speed, while the heat evens out.',
      done: (s) => o(s).bow < 0.12,
      auto: async (api) => {
        await api.until(() => o(api.sim).bow < 0.12, 90);
      },
    },
    {
      text: `Debow switch to NORM: the engine runs up; the starter cuts out at ${Math.round(N2_CUTOUT * 100)} % N2`,
      controls: ['debow'],
      done: (s) => i(s).debow < 0.5 && o(s).running > 0.5 && o(s).startValve < 0.5,
      auto: async (api) => {
        await api.set('debow', 0);
        await api.until(() => o(api.sim).running > 0.5 || o(api.sim).lit < 0.5, 60);
      },
    },
    {
      text: 'Ground idle: N2 61 %, N1 about 36 %, oil pressure up',
      detail: 'Under 300 °C behind the turbines and some 1,500 kg of fuel an hour, for barely 9 kN of thrust.',
      done: (s) => atIdle(s) && o(s).oilPressure > 1.2e5,
      auto: async (api) => {
        await api.until(() => atIdle(api.sim) && o(api.sim).oilPressure > 1.2e5, 20);
      },
    },
    {
      text: 'Generator ON, air cart OFF',
      controls: ['generator', 'startAir'],
      done: (s) => i(s).generator > 0.5 && i(s).startAir < 0.5,
      auto: async (api) => {
        await api.set('generator', 1);
        await api.set('startAir', 0);
      },
    },
  ],
};

const takeoff: Checklist = {
  id: 'takeoff',
  title: 'Take-off with reheat',
  description: 'Full power, with fuel burned a second time in the jet pipe for a fifth more thrust; then the reheat off, as soon after lift-off as the noise over the town allows.',
  steps: [
    {
      text: 'On the ground at idle, intake control AUTO',
      detail: 'Start the engine first with “Start from the ground cart”. Mach number and altitude at zero.',
      controls: ['throttle', 'reverse', 'intakeAuto', 'mach', 'altitude'],
      done: (s) => (o(s).running > 0.5 && i(s).altitude < 5 && i(s).mach < 0.05 && i(s).reverse < 0.05 && i(s).intakeAuto > 0.5) || o(s).reheat > 0.5,
      auto: async (api) => {
        await api.set('reverse', 0);
        await api.set('intakeAuto', 1);
        await api.set('mach', 0, 1);
        await api.set('altitude', 0, 1);
      },
    },
    {
      text: 'Rating T/O, reheat ON (preselected)',
      detail: 'The reheat waits for N1 to pass 81 % before it lights.',
      controls: ['rating', 'reheat'],
      done: (s) => Math.round(i(s).rating) === 2 && i(s).reheat > 0.5,
      auto: async (api) => {
        await api.set('rating', 2);
        await api.set('reheat', 1);
      },
    },
    {
      text: 'Throttle fully open in one movement',
      detail: 'The fuel control sees to it that the compressors are not surged. On the runway the pilots simply push all four levers to the stops.',
      controls: ['throttle'],
      done: (s) => i(s).throttle > 0.98,
      auto: (api) => api.set('throttle', 1, 0.6),
    },
    {
      text: 'Reheat lights: watch the primary nozzle open, and the EGT and N1 stay put',
      detail: 'The gas in the jet pipe is heated by some 350 °C and needs a fifth more room. The nozzle makes that room, and the turbines never notice.',
      done: (s) => o(s).reheat > 0.5 && o(s).area > 1.1,
      auto: async (api) => {
        await api.until(() => o(api.sim).reheat > 0.5 && o(api.sim).area > 1.1, 14);
      },
    },
    {
      text: 'Full thrust: about 165 kN for ten seconds',
      detail: 'Nearly 20 tonnes of fuel an hour. Without reheat it would be 140 kN for 13 tonnes.',
      done: (s) => held(s, 'toSince', o(s).thrust > 1.55e5 && o(s).reheat > 0.5, 8) || (i(s).mach > 0.2 && o(s).reheat > 0.5),
      auto: async (api) => {
        await api.until(() => held(api.sim, 'toSince', o(api.sim).thrust > 1.55e5 && o(api.sim).reheat > 0.5, 8), 25);
      },
    },
    {
      text: 'Accelerate to Mach 0.35 and climb away to 500 m',
      controls: ['mach', 'altitude'],
      done: (s) => i(s).mach > 0.33 && i(s).altitude > 400,
      auto: async (api) => {
        await api.set('mach', 0.35, 14);
        await api.set('altitude', 500, 6);
      },
    },
    {
      text: 'Reheat OFF, rating CLIMB',
      detail: 'The noise abatement cutback. The nozzle closes again as the flame goes out.',
      controls: ['reheat', 'rating'],
      done: (s) => i(s).reheat < 0.5 && Math.round(i(s).rating) === 1,
      auto: async (api) => {
        await api.set('reheat', 0);
        await api.set('rating', 1);
      },
    },
  ],
};

const climb: Checklist = {
  id: 'climb',
  title: 'Through Mach 1 to Mach 2',
  description: 'A subsonic climb, the push through the speed of sound with the reheat lit, and on to cruise at 55,000 ft. Watch the buckets, the ramps and the intake pressure take over from the engine as the speed rises.',
  steps: [
    {
      text: 'Engine running, throttle fully open, rating CLIMB, intake AUTO',
      controls: ['throttle', 'rating', 'intakeAuto'],
      done: (s) => o(s).running > 0.5 && i(s).throttle > 0.98 && Math.round(i(s).rating) === 1 && i(s).intakeAuto > 0.5 && i(s).reverse < 0.05,
      auto: async (api) => {
        await api.set('reverse', 0);
        await api.set('intakeAuto', 1);
        await api.set('rating', 1);
        await api.set('throttle', 1, 1);
      },
    },
    {
      text: 'Climb to 8,500 m at up to Mach 0.95',
      detail: 'From Mach 0.55 on, the buckets of the secondary nozzle begin to close from 21° toward 0°.',
      controls: ['mach', 'altitude'],
      done: (s) => i(s).altitude >= 8400 && o(s).mach > 0.93,
      auto: async (api) => {
        if (i(api.sim).altitude < 8500) await Promise.all([api.set('altitude', 8500, 24), api.set('mach', 0.95, 24)]);
        else await api.set('mach', 0.95, 5);
      },
    },
    {
      text: 'Reheat ON for the push through Mach 1',
      detail: 'The drag of the airframe peaks just above the speed of sound. Better to be through it quickly, reheat and all, than to linger there without.',
      controls: ['reheat'],
      done: (s) => o(s).reheat > 0.5 || o(s).mach > 1.68,
      auto: async (api) => {
        await api.set('reheat', 1);
        await api.until(() => o(api.sim).reheat > 0.5, 10);
      },
    },
    {
      text: 'Accelerate to Mach 1.7, climbing to 13,500 m',
      detail: 'Above Mach 1.3 a slanting shock springs from the front of the intake’s roof. At Mach 1.1 the buckets are in line, and the jet goes on expanding between them.',
      controls: ['mach', 'altitude'],
      done: (s) => o(s).mach > 1.68 && i(s).altitude > 13000,
      auto: async (api) => {
        await Promise.all([api.set('altitude', 13500, 30), api.set('mach', 1.7, 30)]);
      },
    },
    {
      text: 'Reheat OFF at Mach 1.7',
      detail: 'From here the intake does so much of the work that the engine can manage alone. Concorde cruises at twice the speed of sound without reheat.',
      controls: ['reheat'],
      done: (s) => i(s).reheat < 0.5 && o(s).mach > 1.68,
      auto: (api) => api.set('reheat', 0),
    },
    {
      text: 'On to Mach 2.02 at 16,800 m; rating CRUISE',
      detail: 'The ramps come down as the speed rises, holding the last shock at Mach 1.4.',
      controls: ['mach', 'altitude', 'rating'],
      done: (s) => o(s).mach > 2 && i(s).altitude > 16500 && Math.round(i(s).rating) === 0,
      auto: async (api) => {
        await Promise.all([api.set('altitude', 16800, 24), api.set('mach', 2.02, 24)]);
        await api.set('rating', 0);
      },
    },
    {
      text: 'Steady at Mach 2: about 40 kN, and over seven times the outside pressure at the engine face',
      detail: 'The air leaves the compressor at 80 times the pressure outside. Look at the display: where the thrust acts has moved from the engine to the intake and the nozzle.',
      done: (s) => held(s, 'cruiseSince', o(s).mach > 2 && o(s).running > 0.5 && o(s).thrust > 3e4 && o(s).intakePR > 7, 5),
      auto: async (api) => {
        await api.until(() => held(api.sim, 'cruiseSince', o(api.sim).mach > 2 && o(api.sim).thrust > 3e4 && o(api.sim).intakePR > 7, 5), 25);
      },
    },
  ],
};

const descent: Checklist = {
  id: 'descent',
  title: 'Down from Mach 2 and reverse',
  description: 'Throttles closed at twice the speed of sound, with the intake getting rid of what the engine no longer takes; then the landing, and the jet turned forward.',
  steps: [
    {
      text: 'At Mach 2, intake control AUTO',
      detail: 'Get there with “Through Mach 1 to Mach 2”.',
      controls: ['intakeAuto', 'mach', 'altitude'],
      done: (s) => (o(s).mach > 1.95 && i(s).intakeAuto > 0.5 && o(s).running > 0.5) || (memory(s).doorSeen >= 0 && o(s).running > 0.5),
      auto: (api) => api.set('intakeAuto', 1),
    },
    {
      text: 'Throttle to IDLE: the spill door opens',
      detail: 'The mouth of the intake goes on catching nearly 100 kg of air a second. The engine now takes half of it, and the rest leaves through the floor. With the door shut the shocks would be thrown out of the mouth.',
      controls: ['throttle'],
      done: (s) => once(s, 'doorSeen', i(s).throttle < 0.05 && o(s).door > 0.3),
      auto: async (api) => {
        await api.set('throttle', 0, 1.5);
        await api.until(() => once(api.sim, 'doorSeen', o(api.sim).door > 0.3), 12);
      },
    },
    {
      text: 'Slow down to Mach 0.9 at 10,000 m: the ramps rise again',
      controls: ['mach', 'altitude'],
      done: (s) => i(s).mach <= 0.92 && i(s).altitude <= 10500,
      auto: async (api) => {
        await Promise.all([api.set('altitude', 10000, 26), api.set('mach', 0.9, 26)]);
      },
    },
    {
      text: 'Descend and land: Mach 0.23 on the runway',
      controls: ['mach', 'altitude', 'rating'],
      done: (s) => (i(s).altitude < 5 && i(s).mach < 0.25) || memory(s).revSeen >= 0,
      auto: async (api) => {
        await Promise.all([api.set('altitude', 0, 24), api.set('mach', 0.23, 24)]);
        await api.set('rating', 2);
      },
    },
    {
      text: 'Reverse to MAX: the buckets swing to 73°',
      detail: 'They meet across the jet and send it out forward, above and below the nacelle. Power comes up only when they are fully across.',
      controls: ['reverse'],
      done: (s) => once(s, 'revSeen', o(s).reverse > 0.97 && o(s).thrust < -3e4),
      auto: async (api) => {
        await api.set('throttle', 0);
        await api.set('reverse', 1, 0.5);
        await api.until(() => once(api.sim, 'revSeen', o(api.sim).reverse > 0.97 && o(api.sim).thrust < -3e4), 16);
      },
    },
    {
      text: 'Slow to a walk, then reverse STOWED',
      detail: 'Stow it before the aircraft is slow enough to breathe its own hot exhaust.',
      controls: ['mach', 'reverse'],
      done: (s) => i(s).mach < 0.03 && i(s).reverse < 0.05 && o(s).reverse < 0.02 && memory(s).revSeen >= 0,
      auto: async (api) => {
        await api.set('mach', 0, 8);
        await api.set('reverse', 0, 0.5);
        await api.until(() => o(api.sim).reverse < 0.02, 8);
      },
    },
  ],
};

const relight: Checklist = {
  id: 'relight',
  title: 'Relight in flight',
  description: 'The engine is stopped at Mach 0.8 and lit again with nothing but the rush of air through it to turn it.',
  steps: [
    {
      text: 'Mach 0.8 at 7,000 m',
      controls: ['mach', 'altitude'],
      done: (s) => Math.abs(i(s).mach - 0.8) < 0.06 && Math.abs(i(s).altitude - 7000) < 800,
      auto: async (api) => {
        await Promise.all([api.set('altitude', 7000, 12), api.set('mach', 0.8, 12)]);
      },
    },
    {
      text: 'Battery and fuel pumps ON, throttle IDLE, reheat OFF, HP valve SHUT: the flame goes out',
      controls: ['battery', 'fuelPumps', 'throttle', 'reheat', 'hpValve'],
      done: (s) => (i(s).battery > 0.5 && i(s).fuelPumps > 0.5 && i(s).throttle < 0.03 && i(s).hpValve < 0.5 && o(s).lit < 0.5) || (i(s).startSwitch > 1.5 && o(s).lit > 0.5),
      auto: async (api) => {
        await api.set('battery', 1);
        await api.set('fuelPumps', 1);
        await api.set('reheat', 0);
        await api.set('throttle', 0, 0.5);
        await api.set('hpValve', 0);
        await api.until(() => o(api.sim).lit < 0.5, 8);
      },
    },
    {
      text: 'Let it windmill: N2 settles',
      detail: 'The air driven in by the speed of flight turns both spools through their turbines.',
      done: (s) => (o(s).lit < 0.5 && o(s).n2 < 0.47 && o(s).n2 > 0.08) || (i(s).startSwitch > 1.5 && o(s).lit > 0.5),
      auto: async (api) => {
        await api.until(() => o(api.sim).n2 < 0.45, 60);
      },
    },
    {
      text: 'Start switch to RELIGHT, HP valve OPEN',
      controls: ['startSwitch', 'hpValve'],
      done: (s) => i(s).startSwitch > 1.5 && i(s).hpValve > 0.5,
      auto: async (api) => {
        await api.set('startSwitch', 2);
        await api.set('hpValve', 1);
      },
    },
    {
      text: 'The EGT rises and N2 climbs back to idle',
      done: (s) => o(s).running > 0.5,
      auto: async (api) => {
        await api.until(() => o(api.sim).running > 0.5, 90);
      },
    },
    {
      text: 'Start switch OFF',
      controls: ['startSwitch'],
      done: (s) => i(s).startSwitch < 0.5 && o(s).running > 0.5,
      auto: (api) => api.set('startSwitch', 0),
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shut down',
  description: 'Cool the turbine at idle, then cut the fuel.',
  steps: [
    {
      text: 'Throttle IDLE, reheat OFF, reverse stowed',
      controls: ['throttle', 'reheat', 'reverse'],
      done: (s) => (i(s).throttle < 0.03 && i(s).reheat < 0.5 && i(s).reverse < 0.05) || o(s).lit < 0.5,
      auto: async (api) => {
        await api.set('reheat', 0);
        await api.set('reverse', 0, 0.5);
        await api.set('throttle', 0, 1);
      },
    },
    {
      text: 'Hold idle for 15 seconds to even out the temperatures',
      detail: 'Turbine discs and blades cool at different rates. A few minutes is better still.',
      done: (s) => held(s, 'coolSince', o(s).lit > 0.5 && i(s).throttle < 0.03 && o(s).n2 < o(s).idleN2 + 0.06, 15) || o(s).lit < 0.5,
      auto: async (api) => {
        await api.until(() => held(api.sim, 'coolSince', o(api.sim).lit > 0.5 && o(api.sim).n2 < o(api.sim).idleN2 + 0.06, 15), 45);
      },
    },
    {
      text: 'HP valve SHUT',
      detail: 'The flame goes out and both spools run down.',
      controls: ['hpValve'],
      done: (s) => i(s).hpValve < 0.5 && o(s).lit < 0.5,
      auto: async (api) => {
        await api.set('startSwitch', 0);
        await api.set('hpValve', 0);
        await api.until(() => o(api.sim).lit < 0.5, 6);
      },
    },
    {
      text: 'Generator, fuel pumps and cabin air OFF, then the battery',
      controls: ['generator', 'fuelPumps', 'bleed', 'battery'],
      done: (s) => i(s).generator < 0.5 && i(s).fuelPumps < 0.5 && i(s).battery < 0.5,
      auto: async (api) => {
        await api.set('generator', 0);
        await api.set('fuelPumps', 0);
        await api.set('bleed', 0);
        await api.set('startAir', 0);
        await api.set('battery', 0);
      },
    },
  ],
};

export const checklists: Checklist[] = [start, takeoff, climb, descent, relight, shutdown];
