import type { Checklist, EngineSim } from '../../core/types';
import { DESIGN } from './cycle';
import { CHILLED_C } from './spec';

/**
 * Firing procedures for the rocket engine on its stand. Each step knows how
 * to tell that it has been done and, for an automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

const PC = DESIGN.pc;
const mainstage = (s: EngineSim) => o(s).mainstage > 0.5;
const valvesShut = (s: EngineSim) => i(s).mov < 0.5 && i(s).mfv < 0.5 && i(s).gglox < 0.5 && i(s).ggfuel < 0.5 && i(s).spin < 0.5;
const settledAt = (s: EngineSim, fraction: number) => mainstage(s) && Math.abs(o(s).pc - fraction * PC) < 0.04 * PC;

// things a step has to remember having seen; cleared when the bench is reset
const seen = { time: 0, purgeSince: -1, purged: false, settledSince: -1 };
function memory(sim: EngineSim): typeof seen {
  if (sim.time < seen.time) {
    seen.purgeSince = seen.settledSince = -1;
    seen.purged = false;
  }
  seen.time = sim.time;
  return seen;
}

/** True once `test` has held without a break for `seconds` of simulated time. */
function held(sim: EngineSim, key: 'purgeSince' | 'settledSince', test: boolean, seconds: number): boolean {
  const m = memory(sim);
  if (!test) {
    m[key] = -1;
    return false;
  }
  if (m[key] < 0) m[key] = sim.time;
  return sim.time - m[key] >= seconds;
}

/** The chamber has been blown through with nitrogen for a few seconds since the stand was last made ready. */
function purged(sim: EngineSim): boolean {
  const m = memory(sim);
  if (held(sim, 'purgeSince', i(sim).purge > 0.5, 3)) m.purged = true;
  return m.purged;
}

const start: Checklist = {
  id: 'start',
  title: 'Start',
  description: 'From a quiet stand to mainstage: pressurise, purge, chill the oxygen pump, then the start sequence itself, which takes about two seconds.',
  steps: [
    {
      text: 'Stand serviced: run tanks full, both igniter cartridges fitted',
      detail: 'One cartridge lights the main chamber and one the gas generator, once each. After any start, good or bad, the stand has to be serviced.',
      controls: ['service'],
      done: (s) => o(s).cartridges > 1.5 || o(s).lit > 0.5,
      auto: (api) => {
        if (o(api.sim).cartridges < 2 || o(api.sim).loxQty < 18000) api.trigger('service');
      },
    },
    {
      text: 'Every propellant valve SHUT, igniters SAFE, redline cutoffs ARMED',
      detail: 'The redlines watch the engine through the firing and shut it down faster than anyone at the console could.',
      controls: ['redlines', 'igniters', 'spin', 'mov', 'mfv', 'gglox', 'ggfuel'],
      done: (s) => (valvesShut(s) && i(s).igniters < 0.5 && i(s).redlines > 0.5) || o(s).lit > 0.5,
      auto: async (api) => {
        for (const id of ['spin', 'gglox', 'ggfuel', 'mov', 'mfv', 'igniters']) if (api.sim.inputs[id] > 0.5) await api.set(id, 0);
        await api.set('redlines', 1);
      },
    },
    {
      text: 'Tank pressurisation PRESS: 3.5 bar over the oxygen, 3 bar over the kerosene',
      detail: 'The pumps take their liquid from the tanks: without pressure at their inlets the oxygen boils as they suck on it.',
      controls: ['press'],
      done: (s) => (i(s).press > 0.5 && o(s).tankPO > 3.2e5 && o(s).tankPF > 2.75e5) || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('press', 1);
        await api.until(() => o(api.sim).tankPO > 3.2e5 && o(api.sim).tankPF > 2.75e5, 15);
      },
    },
    {
      text: 'Purge ON for a few seconds, then OFF',
      detail: 'Nitrogen blows any propellant left from the last firing out of the manifolds and the chamber. Whatever lies in the chamber when the igniter fluid arrives goes off all at once.',
      controls: ['purge'],
      done: (s) => (purged(s) && i(s).purge < 0.5 && o(s).pooled < 0.3) || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('purge', 1);
        await api.wait(3.5);
        await api.set('purge', 0);
      },
    },
    {
      text: `LOX chill-down OPEN until the oxygen pump is below ${CHILLED_C.toFixed(0)} °C`,
      detail: 'Liquid oxygen runs through the pump and overboard, cooling its metal. About half a minute; the white cloud under the stand is the oxygen boiling off.',
      controls: ['chill'],
      done: (s) => o(s).chilled > 0.5 || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('chill', 1);
        await api.until(() => o(api.sim).chilled > 0.5, 60);
      },
    },
    {
      text: 'Chill-down CLOSED',
      detail: 'The pump stays cold for a minute or so: start before it warms up.',
      controls: ['chill'],
      done: (s) => i(s).chill < 0.5 && (o(s).chilled > 0.5 || o(s).lit > 0.5),
      auto: (api) => api.set('chill', 0),
    },
    {
      text: 'Igniters ARMED',
      detail: 'The igniter fluid now sits in both fuel lines, ahead of the kerosene.',
      controls: ['igniters'],
      done: (s) => i(s).igniters > 0.5 || o(s).lit > 0.5,
      auto: (api) => api.set('igniters', 1),
    },
    {
      text: 'Spin start ON: wait for 12 % turbopump speed',
      detail: 'Helium from the stand drives the turbine. The pumps begin to deliver as they speed up.',
      controls: ['spin'],
      done: (s) => (i(s).spin > 0.5 && o(s).n >= 0.12) || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('spin', 1);
        await api.until(() => o(api.sim).n >= 0.12, 10);
      },
    },
    {
      text: 'Main oxygen valve OPEN: the oxygen lead',
      detail: 'The valve opens to its first step, and oxygen fills the injector dome and starts to trickle into the chamber. Oxygen must be there before the fuel, or the igniter fluid has nothing to burn with.',
      controls: ['mov'],
      done: (s) => (i(s).mov > 0.5 && o(s).fillO >= 1) || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('mov', 1);
        await api.until(() => o(api.sim).fillO >= 1, 4);
      },
    },
    {
      text: 'Main fuel valve OPEN: green flash, ignition',
      detail: 'The kerosene fills the cooling channels and pushes the igniter fluid into the chamber, where it meets the oxygen and burns green. The main oxygen valve then opens fully. No green flash within a second or two: cut off.',
      controls: ['mfv'],
      done: (s) => o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('mfv', 1);
        if (!(await api.until(() => o(api.sim).lit > 0.5, 3))) api.trigger('cutoff');
      },
    },
    {
      text: 'Gas generator oxygen OPEN',
      detail: 'Its oxygen first, for the same reason as in the main chamber.',
      controls: ['gglox'],
      done: (s) => i(s).gglox > 0.5 || o(s).ggLit > 0.5,
      auto: (api) => api.set('gglox', 1),
    },
    {
      text: 'Gas generator fuel OPEN: it lights, and the turbine takes over',
      detail: 'A second green flash at the turbine exhaust, then a dark, sooty plume: the gas generator burns very rich, and the turbine accelerates the pumps, which feed it more.',
      controls: ['ggfuel'],
      done: (s) => o(s).ggLit > 0.5 || mainstage(s),
      auto: async (api) => {
        await api.set('ggfuel', 1);
        if (!(await api.until(() => o(api.sim).ggLit > 0.5, 3))) api.trigger('cutoff');
      },
    },
    {
      text: 'At 40 % speed, spin start OFF',
      detail: 'The turbine runs on its own gas now. The helium bank is precious: a spin start uses a fifth of it.',
      controls: ['spin'],
      done: (s) => i(s).spin < 0.5 && (o(s).n > 0.35 || mainstage(s)),
      auto: async (api) => {
        await api.until(() => o(api.sim).n > 0.4, 6);
        await api.set('spin', 0);
      },
    },
    {
      text: 'Mainstage: rated chamber pressure, mixture ratio 2.4',
      detail: 'The turbopump has bootstrapped itself to full speed. From here the controller holds the chamber pressure with the gas generator valve, and the mixture with the oxygen trim valve.',
      done: (s) => mainstage(s),
      auto: async (api) => {
        await api.until(() => mainstage(api.sim), 10);
      },
    },
  ],
};

const throttle: Checklist = {
  id: 'throttle',
  title: 'Throttle and mixture',
  description: 'Down to 40 % and back up, then a richer mixture: what the turbopump, the nozzle and the flame do.',
  steps: [
    {
      text: 'Engine at mainstage, throttle 100 %',
      controls: ['throttle'],
      done: (s) => mainstage(s) && i(s).throttle > 0.99,
      auto: (api) => api.set('throttle', 1, 0.5),
    },
    {
      text: 'Throttle to 70 %',
      detail: 'The controller closes the gas generator valve: less hot gas, a slower turbopump, less propellant. The chamber pressure falls in step; the specific impulse hardly changes.',
      controls: ['throttle'],
      done: (s) => i(s).throttle < 0.72 && held(s, 'settledSince', settledAt(s, i(s).throttle), 1),
      auto: async (api) => {
        await api.set('throttle', 0.7, 1);
        await api.until(() => settledAt(api.sim, 0.7), 12);
        await api.wait(1.2);
      },
    },
    {
      text: 'Throttle to 40 %: watch the plume and the vibration',
      detail: 'At sea level the exhaust now leaves the nozzle at a quarter of the outside pressure: the air pushes in, the flow tears away from the wall inside the bell, and the side loads shake it. And the injector drop is now so small that the flame and the feed lines push each other about: chugging.',
      controls: ['throttle'],
      done: (s) => i(s).throttle < 0.42 && mainstage(s) && o(s).pc < 0.46 * PC,
      auto: async (api) => {
        await api.set('throttle', 0.4, 2);
        await api.until(() => o(api.sim).pc < 0.46 * PC, 12);
        await api.wait(2);
      },
    },
    {
      text: 'Throttle back to 100 %',
      detail: 'The controller moves the throttle at half the rated chamber pressure a second, so that the turbopump can follow.',
      controls: ['throttle'],
      done: (s) => i(s).throttle > 0.99 && settledAt(s, 1),
      auto: async (api) => {
        await api.set('throttle', 1, 1);
        await api.until(() => settledAt(api.sim, 1), 12);
      },
    },
    {
      text: 'Mixture ratio to 2.1',
      detail: 'More kerosene for the same oxygen: a cooler, sootier flame, and a few seconds of specific impulse lost. Engines are often run a little rich of the best mixture to spare the throat.',
      controls: ['mixture'],
      done: (s) => i(s).mixture < 2.15 && mainstage(s) && Math.abs(o(s).mr - 2.1) < 0.04,
      auto: async (api) => {
        await api.set('mixture', 2.1, 0.5);
        await api.until(() => Math.abs(o(api.sim).mr - 2.1) < 0.04, 10);
        await api.wait(1.5);
      },
    },
    {
      text: 'Mixture ratio back to 2.4',
      controls: ['mixture'],
      done: (s) => Math.abs(i(s).mixture - 2.4) < 0.015 && Math.abs(o(s).mr - 2.4) < 0.04,
      auto: async (api) => {
        await api.set('mixture', 2.4, 0.5);
        await api.until(() => Math.abs(o(api.sim).mr - 2.4) < 0.04, 10);
      },
    },
  ],
};

const altitude: Checklist = {
  id: 'altitude',
  title: 'Climb to vacuum',
  description: 'The same engine, the outside pressure taken away: how the nozzle and the plume change on the way up.',
  steps: [
    {
      text: 'Engine at mainstage, throttle 100 %, at sea level',
      controls: ['throttle', 'altitude'],
      done: (s) => mainstage(s) && i(s).throttle > 0.99 && i(s).altitude < 100,
      auto: async (api) => {
        await api.set('throttle', 1, 0.5);
        await api.set('altitude', 0, 1);
      },
    },
    {
      text: 'Altitude 4 km: the exit pressure matches the air',
      detail: 'At sea level the plume is pinched by the air pressing in on it, and shows a string of bright shock diamonds. Here the gas leaves the nozzle at the pressure of the air around it: the plume runs straight.',
      controls: ['altitude'],
      done: (s) => i(s).altitude >= 3500 && i(s).altitude <= 4500,
      auto: async (api) => {
        await api.set('altitude', 4000, 2);
        await api.wait(1.5);
      },
    },
    {
      text: 'Altitude 30 km: under-expanded, the plume balloons',
      detail: 'The gas leaves the nozzle at far more than the outside pressure and goes on expanding after it, sideways as much as down.',
      controls: ['altitude'],
      done: (s) => i(s).altitude >= 29000,
      auto: async (api) => {
        await api.set('altitude', 30000, 3);
        await api.wait(1.5);
      },
    },
    {
      text: 'Vacuum: some 940 kN, specific impulse 310 s',
      detail: 'Nothing pushes back on the exit any more. The same chamber, the same propellant: a tenth more thrust than at sea level.',
      controls: ['altitude'],
      done: (s) => i(s).altitude >= 99000 && o(s).isp > 300,
      auto: async (api) => {
        await api.set('altitude', 100000, 2);
        await api.wait(2);
      },
    },
    {
      text: 'Back to sea level',
      controls: ['altitude'],
      done: (s) => i(s).altitude < 100,
      auto: (api) => api.set('altitude', 0, 3),
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shutdown',
  description: 'Gas generator first, oxygen before fuel, then the purge. The CUTOFF button does the same, faster.',
  steps: [
    {
      text: 'Gas generator oxygen SHUT',
      detail: 'Oxygen first, so that the gas generator goes out fuel-rich, never hotter than the turbine can stand. The turbine loses its gas and the turbopump begins to run down.',
      controls: ['gglox'],
      done: (s) => i(s).gglox < 0.5,
      auto: (api) => api.set('gglox', 0),
    },
    {
      text: 'Gas generator fuel SHUT',
      controls: ['ggfuel'],
      done: (s) => i(s).ggfuel < 0.5,
      auto: (api) => api.set('ggfuel', 0),
    },
    {
      text: 'Main oxygen valve SHUT',
      detail: 'Again oxygen before fuel: the chamber ends fuel-rich. Hot copper meeting oxygen on its own burns.',
      controls: ['mov'],
      done: (s) => i(s).mov < 0.5,
      auto: (api) => api.set('mov', 0),
    },
    {
      text: 'Main fuel valve SHUT',
      controls: ['mfv'],
      done: (s) => i(s).mfv < 0.5 && i(s).mov < 0.5,
      auto: (api) => api.set('mfv', 0),
    },
    {
      text: 'Purge ON: blow out the cooling channels and the manifolds',
      detail: 'Kerosene left in the channels would otherwise drip into the hot chamber and cook into coke, or wait for the next ignition.',
      controls: ['purge'],
      done: (s) => i(s).purge > 0.5 && o(s).fillF < 0.05 && o(s).fillO < 0.05 && o(s).pooled < 0.2,
      auto: async (api) => {
        await api.set('purge', 1);
        await api.until(() => o(api.sim).fillF < 0.05 && o(api.sim).fillO < 0.05 && o(api.sim).pooled < 0.2, 20);
      },
    },
    {
      text: 'Purge OFF, spin start OFF, igniters SAFE',
      controls: ['purge', 'spin', 'igniters'],
      done: (s) => i(s).purge < 0.5 && i(s).spin < 0.5 && i(s).igniters < 0.5,
      auto: async (api) => {
        await api.set('purge', 0);
        await api.set('spin', 0);
        await api.set('igniters', 0);
      },
    },
    {
      text: 'Tank pressurisation VENT',
      detail: 'The tanks are let down to a little over atmospheric. The liquid oxygen boils gently in them, which keeps it at its boiling point.',
      controls: ['press'],
      done: (s) => i(s).press < 0.5,
      auto: (api) => api.set('press', 0),
    },
  ],
};

export const checklists: Checklist[] = [start, throttle, altitude, shutdown];
