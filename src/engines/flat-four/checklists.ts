import type { Checklist, EngineSim, ScriptApi } from '../../core/types';

/**
 * Operating procedures for the flat-four. Each step knows how to tell that it
 * has been done and, for an automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

/** Primer strokes a start needs: more when cold, none when the engine is already warm. */
export function primerStrokes(sim: EngineSim): number {
  if (o(sim).chtMax > 70) return 0;
  const t = i(sim).oat - 0.0065 * i(sim).altitude;
  if (t > 25) return 2;
  if (t > 5) return 3;
  if (t > -8) return 5;
  return 6;
}

/** Nudge the throttle until the engine settles near a target speed. */
async function holdRpm(api: ScriptApi, target: number, tolerance = 40): Promise<void> {
  for (let k = 0; k < 14; k++) {
    await api.wait(1.4);
    const err = target - o(api.sim).rpm;
    if (Math.abs(err) < tolerance) return;
    const step = Math.max(-0.05, Math.min(0.05, err / 9000));
    await api.set('throttle', Math.max(0, Math.min(1, i(api.sim).throttle + step)), 0.4);
  }
}

// things a check has to remember having seen; cleared when the bench is reset
const seen = { time: 0, magR: false, magL: false, heat: false, prop: false };
function memory(sim: EngineSim): typeof seen {
  if (sim.time < seen.time) {
    seen.magR = seen.magL = seen.heat = seen.prop = false;
  }
  seen.time = sim.time;
  return seen;
}

const start: Checklist = {
  id: 'start',
  title: 'Cold start',
  description: 'From a cold, dead engine to a steady 1000 rpm.',
  steps: [
    {
      text: 'Master switch ON',
      detail: 'The battery powers the starter and the boost pump. The magnetos make their own electricity and do not need it.',
      controls: ['master'],
      done: (s) => i(s).master > 0.5,
      auto: (api) => api.set('master', 1),
    },
    {
      text: 'Fuel valve ON',
      controls: ['fuelValve'],
      done: (s) => i(s).fuelValve > 0.5,
      auto: (api) => api.set('fuelValve', 1),
    },
    {
      text: 'Mixture RICH',
      detail: 'Fully forward. In cut-off the carburettor delivers no fuel at all.',
      controls: ['mixture'],
      done: (s) => i(s).mixture > 0.9,
      auto: (api) => api.set('mixture', 1, 0.6),
    },
    {
      text: 'Propeller HIGH RPM, carb heat COLD',
      detail: 'Fine pitch loads the engine least. Hot air is thin and unfiltered: not for starting.',
      controls: ['prop', 'carbHeat', 'propManual'],
      done: (s) => i(s).prop > 0.9 && i(s).carbHeat < 0.5 && i(s).propManual < 0.5,
      auto: async (api) => {
        await api.set('propManual', 0);
        await api.set('carbHeat', 0);
        await api.set('prop', 1, 0.5);
      },
    },
    {
      text: 'Boost pump ON until fuel pressure shows',
      detail: 'Watch the fuel lines fill and the float chamber rise to its level.',
      controls: ['fuelPump'],
      done: (s) => o(s).fuelPressure > 2e4 && o(s).bowl > 0.9,
      auto: async (api) => {
        await api.set('fuelPump', 1);
        await api.until(() => o(api.sim).fuelPressure > 2e4 && o(api.sim).bowl > 0.9, 12);
      },
    },
    {
      text: 'Throttle open a finger width',
      detail: 'Just off the idle stop. Wide open, the cranking engine draws too little vacuum to pull fuel from the idle jet.',
      controls: ['throttle'],
      done: (s) => i(s).throttle > 0.03 && i(s).throttle < 0.16,
      auto: (api) => api.set('throttle', 0.07, 0.5),
    },
    {
      text: 'Prime: 2 to 6 strokes, by temperature',
      detail: 'About 3 strokes at 15 °C, 5 near freezing, 2 on a hot day, none if the engine is still warm. Cold fuel will not evaporate from the carburettor at cranking speed, so it is squirted into the ports. Too much floods the engine.',
      controls: ['prime'],
      done: (s) => o(s).primerCount >= primerStrokes(s) || o(s).running > 0.5,
      auto: async (api) => {
        // a stroke that draws no fuel does not count; a few more tries, then the step reports it undone
        for (let k = 0; k < 10 && o(api.sim).primerCount < primerStrokes(api.sim); k++) {
          api.trigger('prime');
          await api.wait(1.0);
        }
      },
    },
    {
      text: 'Magnetos to START; release to BOTH when it fires',
      detail: 'The starter turns the engine at about 150 rpm. The left magneto has an impulse coupling that gives a strong, late spark at this speed. Do not crank for more than ten seconds at a time.',
      controls: ['ignition'],
      done: (s) => o(s).running > 0.5 && i(s).ignition === 3,
      auto: async (api) => {
        await api.set('ignition', 4);
        await api.until(() => o(api.sim).rpm > 480 && o(api.sim).fireRate > 0.5, 12);
        await api.set('ignition', 3);
        await api.wait(1.5);
      },
    },
    {
      text: 'Set 1000 rpm and check the oil pressure',
      detail: 'Oil pressure must come up within half a minute or the engine is shut down. Cold oil is thick: the pressure starts high and settles as it warms.',
      controls: ['throttle'],
      done: (s) => o(s).running > 0.5 && o(s).rpm > 880 && o(s).rpm < 1150 && o(s).oilPressure > 1.7e5,
      auto: (api) => holdRpm(api, 1000),
    },
    {
      text: 'Boost pump OFF, alternator ON',
      detail: 'The engine-driven pump has taken over. The alternator now recharges what the starter took from the battery.',
      controls: ['fuelPump', 'alternator'],
      done: (s) => i(s).fuelPump < 0.5 && i(s).alternator > 0.5,
      auto: async (api) => {
        await api.set('fuelPump', 0);
        await api.set('alternator', 1);
      },
    },
  ],
};

const runup: Checklist = {
  id: 'runup',
  title: 'Run-up checks',
  description: 'The pre-flight power check: magnetos, carburettor heat and the propeller governor.',
  steps: [
    {
      text: 'Warm the oil to 40 °C',
      detail: 'Cold oil does not reach every bearing. Use "Thermal speed" under Conditions to shorten the wait.',
      controls: ['warmup'],
      done: (s) => o(s).running > 0.5 && o(s).oilTemp > 40,
      auto: async (api) => {
        const before = i(api.sim).warmup;
        await api.set('warmup', 30);
        await api.until(() => o(api.sim).oilTemp > 40, 400);
        await api.set('warmup', before);
      },
    },
    {
      text: 'Throttle to 1800 rpm',
      controls: ['throttle'],
      done: (s) => o(s).rpm > 1720 && o(s).rpm < 1880,
      auto: (api) => holdRpm(api, 1800),
    },
    {
      text: 'Magnetos to R, note the drop',
      detail: 'On one magneto each cylinder burns from one plug only. The flame takes longer to cross the chamber, so power falls a little (50 to 150 rpm) and EGT rises. No drop at all, or a rough engine, means a fault.',
      controls: ['ignition'],
      done: (s) => {
        const m = memory(s);
        if (i(s).ignition === 1 && o(s).rpm > 1300) m.magR = true;
        return m.magR;
      },
      auto: async (api) => {
        await api.set('ignition', 1);
        await api.wait(4);
      },
    },
    {
      text: 'Back to BOTH, then L, then BOTH again',
      controls: ['ignition'],
      done: (s) => {
        const m = memory(s);
        if (i(s).ignition === 2 && o(s).rpm > 1300) m.magL = true;
        return m.magL && i(s).ignition === 3;
      },
      auto: async (api) => {
        await api.set('ignition', 3);
        await api.wait(2.5);
        await api.set('ignition', 2);
        await api.wait(4);
        await api.set('ignition', 3);
        await api.wait(2);
      },
    },
    {
      text: 'Carb heat HOT, note the drop, then COLD',
      detail: 'Hot air is less dense, so the engine makes less power: a drop of about 50 rpm proves the hot-air door works. If the rpm then creeps up, there was ice.',
      controls: ['carbHeat'],
      done: (s) => {
        const m = memory(s);
        if (i(s).carbHeat > 0.5 && o(s).rpm > 1300) m.heat = true;
        return m.heat && i(s).carbHeat < 0.5;
      },
      auto: async (api) => {
        await api.set('carbHeat', 1);
        await api.wait(5);
        await api.set('carbHeat', 0);
        await api.wait(2);
      },
    },
    {
      text: 'Pull the propeller lever back until rpm drops, then full forward',
      detail: 'The governor sends oil to the hub and the blades coarsen: the same power now turns a harder-biting propeller more slowly. This also fills the hub with warm oil.',
      controls: ['prop'],
      done: (s) => {
        const m = memory(s);
        if (i(s).prop < 0.3 && o(s).rpm < 1650 && o(s).rpm > 900) m.prop = true;
        return m.prop && i(s).prop > 0.95;
      },
      auto: async (api) => {
        await api.set('prop', 0.05, 1.2);
        await api.wait(3.5);
        await api.set('prop', 1, 1.0);
        await api.wait(2.5);
      },
    },
    {
      text: 'Throttle to idle: 600 to 800 rpm',
      detail: 'The engine must keep running smoothly with the throttle closed.',
      controls: ['throttle'],
      done: (s) => i(s).throttle < 0.02 && o(s).rpm > 500 && o(s).rpm < 900 && o(s).running > 0.5,
      auto: async (api) => {
        await api.set('throttle', 0, 1.5);
        await api.wait(4);
      },
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shutdown',
  description: 'Stop the engine by starving it of fuel, so no mixture is left in the cylinders.',
  steps: [
    {
      text: 'Throttle to 1000 rpm',
      controls: ['throttle'],
      done: (s) => o(s).rpm < 1150 || o(s).running < 0.5,
      auto: (api) => holdRpm(api, 1000),
    },
    {
      text: 'Mixture to IDLE CUT-OFF',
      detail: 'The engine runs on for a second or two on the fuel already in the manifold, then stops. Switching off the ignition instead would leave unburned mixture in the cylinders, where a hot spot could fire it.',
      controls: ['mixture'],
      done: (s) => i(s).mixture < 0.03 && o(s).rpm < 60,
      auto: async (api) => {
        await api.set('mixture', 0, 0.6);
        await api.until(() => o(api.sim).rpm < 30, 12);
      },
    },
    {
      text: 'Magnetos OFF',
      detail: 'A magneto that is not switched off is live: the engine could fire if the propeller were turned by hand.',
      controls: ['ignition'],
      done: (s) => i(s).ignition === 0,
      auto: (api) => api.set('ignition', 0),
    },
    {
      text: 'Alternator and master OFF',
      controls: ['alternator', 'master', 'fuelPump'],
      done: (s) => i(s).master < 0.5 && i(s).alternator < 0.5,
      auto: async (api) => {
        await api.set('fuelPump', 0);
        await api.set('alternator', 0);
        await api.set('master', 0);
      },
    },
    {
      text: 'Fuel valve OFF',
      controls: ['fuelValve'],
      done: (s) => i(s).fuelValve < 0.5,
      auto: (api) => api.set('fuelValve', 0),
    },
  ],
};

const flooded: Checklist = {
  id: 'flooded',
  title: 'Flooded start',
  description: 'Too much priming has left liquid fuel in the intake: the mixture is too rich to burn. Clear it with air.',
  steps: [
    {
      text: 'Master and fuel valve ON, boost pump OFF',
      controls: ['master', 'fuelValve', 'fuelPump'],
      done: (s) => i(s).master > 0.5 && i(s).fuelValve > 0.5 && i(s).fuelPump < 0.5,
      auto: async (api) => {
        await api.set('master', 1);
        await api.set('fuelValve', 1);
        await api.set('fuelPump', 0);
      },
    },
    {
      text: 'Mixture to IDLE CUT-OFF',
      detail: 'No more fuel from the carburettor.',
      controls: ['mixture'],
      done: (s) => i(s).mixture < 0.03 || o(s).running > 0.5,
      auto: (api) => api.set('mixture', 0, 0.4),
    },
    {
      text: 'Throttle FULL OPEN',
      detail: 'As much air as possible through the engine to carry the surplus fuel away.',
      controls: ['throttle'],
      done: (s) => i(s).throttle > 0.9 || o(s).running > 0.5,
      auto: (api) => api.set('throttle', 1, 0.6),
    },
    {
      text: 'Crank. When it fires: throttle back, mixture RICH, magnetos to BOTH',
      detail: 'As the mixture leans out through the burnable range the engine catches. Be quick: it is at full throttle with no fuel supply.',
      controls: ['ignition', 'throttle', 'mixture'],
      done: (s) => o(s).running > 0.5 && i(s).ignition === 3 && i(s).mixture > 0.9 && i(s).throttle < 0.3,
      auto: async (api) => {
        await api.set('ignition', 4);
        // it catches and races away on a full-open throttle with no fuel supply: be quick
        const fired = await api.until(() => o(api.sim).rpm > 400 && o(api.sim).fireRate > 0.2, 20);
        if (fired) {
          await api.set('mixture', 1, 0.2);
          await api.set('throttle', 0.1, 0.3);
        }
        await api.set('ignition', 3);
        await api.wait(2);
      },
    },
    {
      text: 'Set 1000 rpm, check oil pressure, alternator ON',
      controls: ['throttle', 'alternator'],
      done: (s) => o(s).running > 0.5 && o(s).rpm > 880 && o(s).rpm < 1150 && i(s).alternator > 0.5,
      auto: async (api) => {
        await holdRpm(api, 1000);
        await api.set('alternator', 1);
      },
    },
  ],
};

export const checklists: Checklist[] = [start, runup, shutdown, flooded];
