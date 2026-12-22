import type { Checklist, EngineSim } from '../../core/types';
import { EGT_LIMIT, EGT_START_LIMIT, N2_CUTOUT, N2_IDLE } from './spec';

/**
 * Operating procedures for the turbofan. Each step knows how to tell that it
 * has been done and, for an automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

const atIdle = (sim: EngineSim) => o(sim).running > 0.5 && Math.abs(o(sim).n2 - N2_IDLE) < 0.02 && i(sim).throttle < 0.03 && o(sim).reverser < 0.02;

// things a step has to remember having seen; cleared when the bench is reset
const seen = { time: 0, idleSince: -1, toSince: -1, motorSince: -1, revSince: -1, bleedSince: -1, egtBefore: -1, fuelBefore: -1 };
type Timer = 'idleSince' | 'toSince' | 'motorSince' | 'revSince' | 'bleedSince';
function memory(sim: EngineSim): typeof seen {
  if (sim.time < seen.time) {
    seen.idleSince = seen.toSince = seen.motorSince = seen.revSince = seen.bleedSince = seen.egtBefore = seen.fuelBefore = -1;
  }
  seen.time = sim.time;
  return seen;
}

/** True once `test` has held without a break for `seconds` of simulated time. */
function held(sim: EngineSim, key: Timer, test: boolean, seconds: number): boolean {
  const m = memory(sim);
  if (!test) {
    m[key] = -1;
    return false;
  }
  if (m[key] < 0) m[key] = sim.time;
  return sim.time - m[key] >= seconds;
}

const atTakeoff = (sim: EngineSim) => i(sim).throttle > 0.97 && Math.abs(o(sim).n1 - o(sim).takeoffN1) < 0.01;

const start: Checklist = {
  id: 'start',
  title: 'Start on APU air',
  description: 'From a cold engine to ground idle, with compressed air from the auxiliary power unit turning the starter.',
  steps: [
    {
      text: 'Battery and fuel pumps ON',
      detail: 'The battery powers the engine control until the engine’s own alternator takes over at 15 % N2. The tank pumps push fuel to the engine-driven pump.',
      controls: ['battery', 'fuelPumps'],
      done: (s) => i(s).battery > 0.5 && i(s).fuelPumps > 0.5,
      auto: async (api) => {
        await api.set('battery', 1);
        await api.set('fuelPumps', 1);
      },
    },
    {
      text: 'Thrust lever IDLE, reverser stowed, start lever CUTOFF',
      detail: 'No fuel may reach the chamber before air is moving through the core.',
      controls: ['throttle', 'reverse', 'startLever'],
      done: (s) => (i(s).throttle < 0.03 && i(s).reverse < 0.05 && i(s).startLever < 0.5) || o(s).startValve > 0.5 || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('startLever', 0);
        await api.set('reverse', 0);
        await api.set('throttle', 0, 0.4);
      },
    },
    {
      text: 'Air users OFF, APU bleed ON: duct pressure about 1.9 bar',
      detail: 'The starter needs all the pressure the APU can give. Air-conditioning packs left on rob it, and the start is slow and hot.',
      controls: ['bleedDemand', 'apuBleed', 'engineBleed'],
      done: (s) => (i(s).apuBleed > 0.5 && i(s).bleedDemand < 0.5 && o(s).ductPressure > 1.5e5) || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('bleedDemand', 0);
        await api.set('engineBleed', 0);
        await api.set('apuBleed', 1);
        await api.until(() => o(api.sim).ductPressure > 1.5e5, 8);
      },
    },
    {
      text: 'Start switch to GRD: N2 rises, then oil pressure',
      detail: 'The start valve opens and the air spins the starter turbine, which turns the core through the accessory gearbox. Only the core: the fan stays almost still until the gas begins to flow.',
      controls: ['startSwitch'],
      done: (s) => o(s).startValve > 0.5 || o(s).lit > 0.5,
      auto: (api) => api.set('startSwitch', 1),
    },
    {
      text: 'At 22 % N2, start lever to IDLE',
      detail: 'The engine control opens the fuel valve and fires the igniters. Fuel any earlier would find too little air to carry its heat away.',
      controls: ['startLever'],
      done: (s) => i(s).startLever > 0.5 && (o(s).n2 > 0.18 || o(s).lit > 0.5),
      auto: async (api) => {
        await api.until(() => o(api.sim).n2 >= 0.22, 30);
        await api.set('startLever', 1);
      },
    },
    {
      text: 'Light-off within 10 seconds: the EGT rises',
      detail: 'If it does not, start lever to CUTOFF: fuel is collecting in the engine, and must be blown out by motoring before another attempt.',
      done: (s) => o(s).lit > 0.5,
      auto: async (api) => {
        if (!(await api.until(() => o(api.sim).lit > 0.5, 12))) {
          // no flame: do not go on pouring fuel in
          await api.set('startLever', 0);
          await api.set('startSwitch', 0);
        }
      },
    },
    {
      text: `Watch the EGT stay below ${EGT_START_LIMIT} °C; the starter cuts out at ${Math.round(N2_CUTOUT * 100)} % N2`,
      detail: 'The control now meters fuel to accelerate the core at a steady rate. As the turbines take over, the fan begins to turn. The start switch drops back to OFF by itself at cut-out.',
      done: (s) => o(s).running > 0.5 && o(s).startValve < 0.5,
      auto: async (api) => {
        const ok = await api.until(() => o(api.sim).running > 0.5 || o(api.sim).lit < 0.5 || o(api.sim).egt > EGT_START_LIMIT, 60);
        if (!ok || o(api.sim).running < 0.5) {
          // a start that hangs or overheats is abandoned
          await api.set('startLever', 0);
          await api.set('startSwitch', 0);
        }
      },
    },
    {
      text: `Ground idle: N2 ${Math.round(N2_IDLE * 100)} %, N1 about 27 %, oil pressure up`,
      detail: 'About 350 °C between the turbines and 300 kg of fuel an hour, for some 6 kN of thrust: enough to taxi.',
      done: (s) => atIdle(s) && o(s).oilPressure > 1.5e5,
      auto: async (api) => {
        await api.until(() => atIdle(api.sim) && o(api.sim).oilPressure > 1.5e5, 20);
      },
    },
    {
      text: 'Generator ON, APU bleed OFF, engine bleed ON',
      detail: 'The engine now carries the aircraft: its generator takes the electrical load, and its compressor supplies the bleed duct.',
      controls: ['generator', 'apuBleed', 'engineBleed'],
      done: (s) => i(s).generator > 0.5 && i(s).apuBleed < 0.5 && i(s).engineBleed > 0.5,
      auto: async (api) => {
        await api.set('generator', 1);
        await api.set('apuBleed', 0);
        await api.set('engineBleed', 1);
      },
    },
  ],
};

const takeoff: Checklist = {
  id: 'takeoff',
  title: 'Take-off power run',
  description: 'Idle to take-off thrust and back, watching the two spools and the control.',
  steps: [
    {
      text: 'Engine at ground idle, reverser stowed',
      controls: ['reverse', 'throttle'],
      done: (s) => atIdle(s),
      auto: async (api) => {
        await api.set('reverse', 0);
        await api.set('throttle', 0, 0.5);
        await api.until(() => atIdle(api.sim), 20);
      },
    },
    {
      text: 'Thrust lever smoothly to TO',
      detail: 'The core leads: N2 rises at once while the heavy fan follows. ACCEL LIMIT shows the control holding the fuel back to keep the core compressor out of stall. The bleed valves close as the core passes 80 %.',
      controls: ['throttle'],
      done: (s) => i(s).throttle > 0.97 && o(s).n1 > o(s).takeoffN1 - 0.03,
      auto: async (api) => {
        await api.set('throttle', 1, 1.5);
        await api.until(() => o(api.sim).n1 > o(api.sim).takeoffN1 - 0.01, 20);
      },
    },
    {
      text: `Take-off: N1 steady, EGT below ${EGT_LIMIT} °C`,
      detail: 'About 340 kg of air a second, of which more than five parts in six go round the core. The bypass stream makes three quarters of the thrust, at a jet speed half that of the core.',
      done: (s) => held(s, 'toSince', atTakeoff(s) && o(s).egt < EGT_LIMIT, 5),
      auto: (api) => api.until(() => held(api.sim, 'toSince', atTakeoff(api.sim) && o(api.sim).egt < EGT_LIMIT, 5), 15).then(() => undefined),
    },
    {
      text: 'Thrust lever back to IDLE',
      detail: 'The control lets the core down no faster than the flame can stand, and opens the bleed valves on the way to keep the booster from stalling.',
      controls: ['throttle'],
      done: (s) => i(s).throttle < 0.03 && atIdle(s),
      auto: async (api) => {
        await api.set('throttle', 0, 1);
        await api.until(() => atIdle(api.sim), 30);
      },
    },
  ],
};

const reverse: Checklist = {
  id: 'reverse',
  title: 'Reverse thrust',
  description: 'Deploy the thrust reverser on the ground, run up to maximum reverse and stow it again.',
  steps: [
    {
      text: 'On the ground, engine at idle, thrust lever IDLE',
      detail: 'The reverser is locked out in the air and with the thrust lever forward.',
      controls: ['altitude', 'airspeed', 'throttle'],
      done: (s) => atIdle(s) && i(s).altitude < 5,
      auto: async (api) => {
        await api.set('altitude', 0);
        await api.set('throttle', 0, 0.5);
        await api.until(() => atIdle(api.sim), 20);
      },
    },
    {
      text: 'Lift the reverse lever to reverse idle',
      detail: 'Hydraulic actuators run the sleeves aft. Blocker doors fold into the bypass duct and the fan air escapes forward through the cascades. REV UNLKD while they travel, REVERSE once they are out.',
      controls: ['reverse'],
      done: (s) => o(s).reverser > 0.97,
      auto: async (api) => {
        await api.set('reverse', 0.15);
        await api.until(() => o(api.sim).reverser > 0.97, 6);
      },
    },
    {
      text: 'Reverse lever up to maximum reverse',
      detail: 'The control raises N1 to about 84 %. The core jet still pushes forward; the fan stream, turned by the cascades, pulls back harder.',
      controls: ['reverse'],
      done: (s) => held(s, 'revSince', o(s).reverser > 0.97 && i(s).reverse > 0.95 && o(s).n1 > 0.8 && o(s).thrust < 0, 3),
      auto: async (api) => {
        await api.set('reverse', 1, 1.5);
        await api.until(() => held(api.sim, 'revSince', o(api.sim).n1 > 0.8 && o(api.sim).thrust < 0, 3), 20);
      },
    },
    {
      text: 'Back to reverse idle, then stow',
      detail: 'In service, reverse is cancelled at walking speed: at low speed the turned air is drawn back into the intake with debris from the runway.',
      controls: ['reverse'],
      done: (s) => i(s).reverse < 0.05 && o(s).reverser < 0.02 && o(s).n1 < 0.35,
      auto: async (api) => {
        await api.set('reverse', 0.15, 1);
        await api.until(() => o(api.sim).n1 < 0.35, 15);
        await api.set('reverse', 0);
        await api.until(() => o(api.sim).reverser < 0.02, 6);
      },
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shutdown',
  description: 'Cool the engine at idle, then cut the fuel and watch the two spools run down.',
  steps: [
    {
      text: 'Thrust lever IDLE, reverser stowed',
      controls: ['throttle', 'reverse'],
      done: (s) => (i(s).throttle < 0.03 && i(s).reverse < 0.05) || o(s).lit < 0.5,
      auto: async (api) => {
        await api.set('reverse', 0);
        await api.set('throttle', 0, 1);
      },
    },
    {
      text: 'Run at idle for 20 seconds',
      detail: 'Three minutes in service. The turbine discs and the casings round them cool and shrink at different rates; letting them even out keeps the blade tips from rubbing.',
      done: (s) => o(s).lit < 0.5 || held(s, 'idleSince', atIdle(s), 20),
      auto: async (api) => {
        await api.until(() => o(api.sim).lit < 0.5 || held(api.sim, 'idleSince', atIdle(api.sim), 20), 60);
      },
    },
    {
      text: 'Engine bleed OFF, start lever CUTOFF',
      detail: 'The fuel valve closes and the flame goes out at once.',
      controls: ['engineBleed', 'startLever'],
      done: (s) => i(s).startLever < 0.5 && o(s).lit < 0.5,
      auto: async (api) => {
        await api.set('engineBleed', 0);
        await api.set('startLever', 0);
      },
    },
    {
      text: 'Watch the run-down',
      detail: 'The light core stops within a minute or two. The fan, with five times the inertia and a breeze through it, can windmill for much longer.',
      done: (s) => o(s).n2 < 0.05,
      auto: async (api) => {
        await api.until(() => o(api.sim).n2 < 0.05, 150);
      },
    },
    {
      text: 'Generator, fuel pumps and battery OFF',
      controls: ['generator', 'fuelPumps', 'battery'],
      done: (s) => i(s).generator < 0.5 && i(s).fuelPumps < 0.5 && i(s).battery < 0.5,
      auto: async (api) => {
        await api.set('generator', 0);
        await api.set('fuelPumps', 0);
        await api.set('battery', 0);
      },
    },
  ],
};

const motoring: Checklist = {
  id: 'motoring',
  title: 'Failed start: dry motoring',
  description: 'A start that did not light has left fuel lying in the engine. Blow it out with air before trying again, or the next light-off burns it all at once in a long flame from the exhaust.',
  steps: [
    {
      text: 'Start lever CUTOFF, start switch OFF',
      controls: ['startLever', 'startSwitch'],
      done: (s) => i(s).startLever < 0.5 && i(s).startSwitch < 0.5,
      auto: async (api) => {
        await api.set('startLever', 0);
        await api.set('startSwitch', 0);
      },
    },
    {
      text: 'Battery and APU bleed ON, air users OFF',
      controls: ['battery', 'apuBleed', 'bleedDemand'],
      done: (s) => i(s).battery > 0.5 && i(s).apuBleed > 0.5 && i(s).bleedDemand < 0.5,
      auto: async (api) => {
        await api.set('battery', 1);
        await api.set('bleedDemand', 0);
        await api.set('apuBleed', 1);
      },
    },
    {
      text: 'Start switch to GRD for a minute, start lever left at CUTOFF',
      detail: 'The starter turns the core without fuel or sparks. The air passing through carries the fuel out of the exhaust as mist; at cranking speed it takes about a minute to clear.',
      controls: ['startSwitch'],
      done: (s) => held(s, 'motorSince', o(s).startValve > 0.5 && i(s).startLever < 0.5 && o(s).n2 > 0.1, 60) || (o(s).pooled < 0.02 && o(s).startValve > 0.5 && i(s).startLever < 0.5 && o(s).n2 > 0.1),
      auto: async (api) => {
        await api.set('startSwitch', 1);
        await api.until(() => held(api.sim, 'motorSince', o(api.sim).startValve > 0.5 && o(api.sim).n2 > 0.1, 60) || (o(api.sim).pooled < 0.02 && o(api.sim).n2 > 0.1), 90);
      },
    },
    {
      text: 'Start switch OFF',
      detail: 'Let the core slow down; the starter may then be used again for a normal start.',
      controls: ['startSwitch'],
      done: (s) => i(s).startSwitch < 0.5 && o(s).startValve < 0.5,
      auto: (api) => api.set('startSwitch', 0),
    },
  ],
};

const bleed: Checklist = {
  id: 'bleed',
  title: 'Experiment: the price of bleed air',
  description: 'Take air from the engine for the aircraft and watch what it costs at the same fan speed.',
  steps: [
    {
      text: 'Engine running, set about 80 % N1',
      controls: ['throttle'],
      done: (s) => o(s).running > 0.5 && o(s).reverser < 0.02 && Math.abs(o(s).n1 - 0.8) < 0.02,
      auto: async (api) => {
        await api.set('reverse', 0);
        await api.set('bleedDemand', 0);
        const idle = o(api.sim).idleN1;
        await api.set('throttle', (0.8 - idle) / (o(api.sim).takeoffN1 - idle), 1.5);
        await api.until(() => Math.abs(o(api.sim).n1 - 0.8) < 0.005, 25);
        await api.wait(3);
      },
    },
    {
      text: 'Note the EGT and the fuel flow',
      done: (s) => {
        const m = memory(s);
        if (i(s).bleedDemand < 0.5 && o(s).running > 0.5) {
          m.egtBefore = o(s).egt;
          m.fuelBefore = o(s).fuelFlow;
        }
        return m.egtBefore > 0;
      },
      auto: (api) => api.wait(1),
    },
    {
      text: 'Engine bleed ON, air users to PACKS + anti-ice',
      detail: 'Some 1.7 kg of air a second leaves the core behind the compressor. It has been compressed at the engine’s expense and will never reach the turbines.',
      controls: ['engineBleed', 'bleedDemand', 'apuBleed'],
      done: (s) => i(s).engineBleed > 0.5 && i(s).bleedDemand > 1.5 && o(s).bleedFlow > 1,
      auto: async (api) => {
        await api.set('apuBleed', 0);
        await api.set('engineBleed', 1);
        await api.set('bleedDemand', 2);
        await api.until(() => o(api.sim).bleedFlow > 1, 8);
      },
    },
    {
      text: 'At the same N1: a hotter turbine, more fuel',
      detail: 'The control holds the fan speed, so the thrust hardly changes, but the core must burn more to drive the compressor for air it then gives away. On a hot day this is the margin between a legal take-off and an over-temperature.',
      done: (s) => {
        const m = memory(s);
        return held(s, 'bleedSince', m.egtBefore > 0 && o(s).bleedFlow > 1 && o(s).egt > m.egtBefore + 5 && o(s).fuelFlow > m.fuelBefore, 3);
      },
      auto: async (api) => {
        await api.until(() => held(api.sim, 'bleedSince', o(api.sim).bleedFlow > 1 && o(api.sim).egt > memory(api.sim).egtBefore + 5, 3), 20);
      },
    },
    {
      text: 'Air users OFF, thrust lever IDLE',
      controls: ['bleedDemand', 'throttle'],
      done: (s) => i(s).bleedDemand < 0.5 && i(s).throttle < 0.03,
      auto: async (api) => {
        await api.set('bleedDemand', 0);
        await api.set('throttle', 0, 1);
      },
    },
  ],
};

export const checklists: Checklist[] = [start, takeoff, reverse, shutdown, motoring, bleed];
