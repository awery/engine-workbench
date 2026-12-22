import type { Checklist, ChecklistStep, EngineSim, ScriptApi } from '../../core/types';

/**
 * Operating procedures for the nine-cylinder radial, after the pattern of the
 * R-985 as installed in a bush aircraft: pull the propeller through, prime
 * with the wobble pump, start on the booster coil, warm up, run up.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;
const PSI = 6894.76;
const INHG = 3386.39;

/** Primer strokes a start needs: more when cold, none when the engine is still warm. */
export function primerStrokes(sim: EngineSim): number {
  if (o(sim).chtMax > 70) return 0;
  const t = i(sim).oat - 0.0065 * i(sim).altitude;
  if (t > 25) return 3;
  if (t > 5) return 4;
  if (t > -8) return 6;
  return 8;
}

/** Nudge the throttle until the engine settles near a target speed. */
async function holdRpm(api: ScriptApi, target: number, tolerance = 40): Promise<void> {
  for (let k = 0; k < 16; k++) {
    await api.wait(1.4);
    const err = target - o(api.sim).rpm;
    if (Math.abs(err) < tolerance) return;
    const step = Math.max(-0.07, Math.min(0.07, err / 10000));
    await api.set('throttle', Math.max(0, Math.min(1, i(api.sim).throttle + step)), 0.4);
  }
}

/** Pull the propeller through until it has made `turns` revolutions, or stops dead. */
async function pullThrough(api: ScriptApi, turns: number): Promise<void> {
  for (let k = 0; k < turns * 2 + 2 && o(api.sim).handRevs < turns - 0.05; k++) {
    if (o(api.sim).handBlocked > 0.5) return;
    api.trigger('pullThrough');
    await api.until(() => o(api.sim).turning < 0.5, 6);
    await api.wait(0.4);
  }
}

// things a check has to remember having seen; cleared when the bench is reset
const seen = { time: 0, magR: false, magL: false, field: false, prop: false, dead: false, deadOk: false };
function memory(sim: EngineSim): typeof seen {
  if (sim.time < seen.time) {
    seen.magR = seen.magL = seen.field = seen.prop = seen.dead = seen.deadOk = false;
  }
  seen.time = sim.time;
  return seen;
}

const pullStep: ChecklistStep = {
  text: 'Magnetos OFF, mixture CUT-OFF: pull the propeller through two turns',
  detail:
    'Oil seeps past the rings into the cylinders that hang below the crankcase while the engine stands. Oil does not compress: a piston that rises against it stops dead, and if the starter drives it, the rod bends. Turned by hand, the propeller tells you first. If it stops hard and will not go on, do not force it: drain the lower cylinders.',
  controls: ['pullThrough', 'ignition', 'mixture'],
  done: (s) => o(s).running > 0.5 || (o(s).handRevs >= 1.95 && i(s).ignition === 0),
  auto: async (api) => {
    await api.set('ignition', 0);
    await api.set('mixture', 0);
    await pullThrough(api, 2);
    if (o(api.sim).handBlocked > 0.5) {
      // a lock: the mechanic takes out the lower plugs and lets the oil run out, then tries again
      api.trigger('drainOil');
      await api.wait(1);
      await pullThrough(api, 2);
    }
  },
};

const start: Checklist = {
  id: 'start',
  title: 'Start',
  description: 'From an engine that has stood overnight to a steady 800 rpm, the way the manual says.',
  steps: [
    pullStep,
    {
      text: 'Master ON, fuel selector ON',
      detail: 'The 24 V battery works the starter and the booster coil. The magnetos make their own electricity.',
      controls: ['master', 'fuelValve'],
      done: (s) => i(s).master > 0.5 && i(s).fuelValve > 0.5,
      auto: async (api) => {
        await api.set('master', 1);
        await api.set('fuelValve', 1);
      },
    },
    {
      text: 'Propeller full DECREASE RPM, carb heat COLD, cowl flaps OPEN',
      detail: 'With the lever back, the counterweights hold the blades coarse until there is oil pressure to work the hub. Hot air is unfiltered. The cylinders need all the cooling air they can get on the ground.',
      controls: ['prop', 'carbHeat', 'cowlFlaps', 'propManual'],
      done: (s) => i(s).prop < 0.05 && i(s).carbHeat < 0.5 && i(s).cowlFlaps > 0.9 && i(s).propManual < 0.5,
      auto: async (api) => {
        await api.set('propManual', 0);
        await api.set('carbHeat', 0);
        await api.set('cowlFlaps', 1, 0.5);
        await api.set('prop', 0, 0.6);
      },
    },
    {
      text: 'Mixture AUTO RICH, throttle open half an inch',
      detail: 'A crack of throttle: about 8 %. Wider, and the cranking engine draws too little suction to lift fuel from the idle jet.',
      controls: ['mixture', 'throttle'],
      done: (s) => i(s).mixture === 2 && i(s).throttle > 0.04 && i(s).throttle < 0.14,
      auto: async (api) => {
        await api.set('mixture', 2);
        await api.set('throttle', 0.08, 0.5);
      },
    },
    {
      text: 'Wobble pump to 4 or 5 psi',
      detail: 'The engine-driven pump only works once the engine turns. The hand pump fills the carburettor and gives the primer something to spray.',
      controls: ['wobble'],
      done: (s) => (o(s).fuelPressure > 3.5 * PSI && o(s).bowl > 0.9) || o(s).running > 0.5,
      auto: async (api) => {
        for (let k = 0; k < 14 && !(o(api.sim).fuelPressure > 4.2 * PSI && o(api.sim).bowl > 0.95); k++) {
          api.trigger('wobble');
          await api.wait(0.45);
        }
      },
    },
    {
      text: 'Prime: 4 strokes at 15 °C, more in the cold',
      detail: 'About 4 strokes on a mild day, 6 near freezing, 8 in hard frost, 3 on a hot day and none when the engine is still warm. The primer sprays into the blower case; the impeller spreads it to every cylinder. Too much and liquid fuel runs down into the lower cylinders.',
      controls: ['prime', 'wobble'],
      done: (s) => o(s).primerCount >= primerStrokes(s) || o(s).running > 0.5,
      auto: async (api) => {
        // a stroke made without fuel pressure sprays nothing and does not count: wobble and go again
        for (let k = 0; k < 16 && o(api.sim).primerCount < primerStrokes(api.sim); k++) {
          if (o(api.sim).fuelPressure < 2.5 * PSI) {
            api.trigger('wobble');
            await api.wait(0.45);
          }
          api.trigger('prime');
          await api.wait(0.8);
        }
      },
    },
    {
      text: 'Magnetos BOTH',
      controls: ['ignition'],
      done: (s) => i(s).ignition === 3,
      auto: (api) => api.set('ignition', 3),
    },
    {
      text: 'Starter to START + BOOST; release the moment it fires',
      detail:
        'The starter turns the engine at about 100 rpm, too slowly for the magnetos to spark well; the booster coil fires the rear plugs through the left magneto, late, so a cylinder cannot kick back. Release both as soon as the engine catches. Do not crank for more than 30 seconds at a time.',
      controls: ['starter'],
      done: (s) => o(s).running > 0.5 && i(s).starter === 0,
      auto: async (api) => {
        await api.set('starter', 2);
        await api.until(() => (o(api.sim).rpm > 220 && o(api.sim).fireRate > 0.3) || o(api.sim).locked > 0.5, 20);
        await api.set('starter', 0);
        await api.wait(1.5);
      },
    },
    {
      text: 'Throttle to 800 rpm; oil pressure within 30 seconds',
      detail: 'No oil pressure after half a minute and the engine is stopped. Cold oil is thick: the pressure starts high.',
      controls: ['throttle'],
      done: (s) => o(s).running > 0.5 && o(s).rpm > 700 && o(s).rpm < 920 && o(s).oilPressure > 40 * PSI,
      auto: (api) => holdRpm(api, 800),
    },
    {
      text: 'At 50 psi steady: propeller full INCREASE RPM, generator ON',
      detail: 'Now there is oil pressure to push the blades to fine pitch. The generator cuts in once the engine passes 1400 rpm.',
      controls: ['prop', 'generator'],
      done: (s) => i(s).prop > 0.95 && i(s).generator > 0.5,
      auto: async (api) => {
        await api.until(() => o(api.sim).oilPressure > 50 * PSI, 30);
        await api.set('prop', 1, 0.6);
        await api.set('generator', 1);
        await api.wait(2);
      },
    },
  ],
};

const runup: Checklist = {
  id: 'runup',
  title: 'Warm-up and ground checks',
  description: 'Warm the oil, then check the magnetos, the full-throttle power, the propeller and the ignition switch.',
  steps: [
    {
      text: 'Warm up at 1000 rpm until the oil reaches 40 °C',
      detail: 'Use "Thermal speed" under Conditions to shorten the wait. Keep the ground running short above 1400 rpm: the cylinders get only the propeller wash to cool them.',
      controls: ['throttle', 'warmup'],
      done: (s) => o(s).running > 0.5 && o(s).oilTemp > 40,
      auto: async (api) => {
        await holdRpm(api, 1000);
        const before = i(api.sim).warmup;
        await api.set('warmup', 30);
        await api.until(() => o(api.sim).oilTemp > 40, 400);
        await api.set('warmup', before);
      },
    },
    {
      text: 'Throttle to 1750 rpm',
      controls: ['throttle'],
      done: (s) => o(s).rpm > 1690 && o(s).rpm < 1810,
      auto: (api) => holdRpm(api, 1750, 30),
    },
    {
      text: 'Magnetos to R, note the drop, back to BOTH',
      detail: 'On one magneto every cylinder burns from one plug: the flame takes longer to cross the chamber and power falls. A drop of 50 to 75 rpm is normal, 100 the most allowed. No drop at all means the switch is not grounding the other magneto.',
      controls: ['ignition'],
      done: (s) => {
        const m = memory(s);
        if (i(s).ignition === 1 && o(s).rpm > 1300) m.magR = true;
        return m.magR && i(s).ignition === 3;
      },
      auto: async (api) => {
        await api.set('ignition', 1);
        await api.wait(5);
        await api.set('ignition', 3);
        await api.wait(3);
      },
    },
    {
      text: 'Magnetos to L, note the drop, back to BOTH',
      controls: ['ignition'],
      done: (s) => {
        const m = memory(s);
        if (i(s).ignition === 2 && o(s).rpm > 1300) m.magL = true;
        return m.magL && i(s).ignition === 3;
      },
      auto: async (api) => {
        await api.set('ignition', 2);
        await api.wait(5);
        await api.set('ignition', 3);
        await api.wait(3);
      },
    },
    {
      text: 'Throttle until the manifold reads the field pressure: 2100 rpm',
      detail:
        'With the manifold at the outside air pressure and the blades on their fine stop, a healthy engine turns the propeller at 2100 rpm, give or take 20. Less means lost power. Keep it brief.',
      controls: ['throttle'],
      done: (s) => {
        const m = memory(s);
        if (Math.abs(o(s).map - o(s).fieldPressure) < 0.4 * INHG && o(s).rpm > 1900) m.field = true;
        return m.field;
      },
      auto: async (api) => {
        for (let k = 0; k < 30; k++) {
          const err = o(api.sim).fieldPressure - o(api.sim).map;
          if (Math.abs(err) < 0.25 * INHG && k > 2) break;
          await api.set('throttle', Math.max(0, Math.min(1, i(api.sim).throttle + err / 2.2e5)), 0.3);
          await api.wait(1.2);
        }
        await api.wait(2);
      },
    },
    {
      text: 'At 1600 rpm: propeller lever back, then full forward',
      detail: 'Pulling the lever back lets the oil out of the hub and the counterweights swing the blades coarse: rpm falls. Forward again, oil pushes them back to fine and the rpm returns to 1600.',
      controls: ['throttle', 'prop'],
      done: (s) => {
        const m = memory(s);
        if (i(s).prop < 0.3 && o(s).rpm < 1450 && o(s).rpm > 700) m.prop = true;
        return m.prop && i(s).prop > 0.95;
      },
      auto: async (api) => {
        await holdRpm(api, 1600);
        await api.set('prop', 0, 1);
        await api.wait(5);
        await api.set('prop', 1, 1);
        await api.wait(5);
      },
    },
    {
      text: 'Throttle closed, about 600 rpm: magnetos OFF for a moment, then BOTH',
      detail:
        'The dead-cut check. The engine must stop firing at once: if it runs on, a magneto earth lead is broken, the magneto is live whatever the switch says, and nobody may touch the propeller. Switch back before it stops.',
      controls: ['throttle', 'ignition'],
      done: (s) => {
        const m = memory(s);
        if (i(s).ignition === 0 && o(s).rpm > 300) {
          m.dead = true;
          if (o(s).fireRate < 0.5) m.deadOk = true;
        }
        return m.dead && i(s).ignition === 3 && o(s).running > 0.5;
      },
      auto: async (api) => {
        await api.set('throttle', 0, 1.5);
        await api.wait(6);
        await api.set('ignition', 0);
        await api.wait(0.7);
        await api.set('ignition', 3);
        await api.wait(3);
      },
    },
    {
      text: 'Idle on the stop: 500 to 650 rpm',
      controls: ['throttle'],
      done: (s) => i(s).throttle < 0.02 && o(s).rpm > 450 && o(s).rpm < 700 && o(s).running > 0.5,
      auto: async (api) => {
        await api.set('throttle', 0, 1.2);
        await api.wait(5);
      },
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shutdown',
  description: 'Cool the heads, set the blades coarse, then stop the engine by starving it of fuel.',
  steps: [
    {
      text: 'Throttle to 1000 rpm until the heads cool below 150 °C',
      detail: 'Hot heads shrink unevenly if the cooling air stops at once.',
      controls: ['throttle'],
      done: (s) => o(s).running < 0.5 || (o(s).rpm < 1150 && o(s).chtMax < 150),
      auto: async (api) => {
        await holdRpm(api, 1000);
        await api.until(() => o(api.sim).chtMax < 150, 90);
      },
    },
    {
      text: 'Propeller full DECREASE RPM',
      detail: 'The blades go to coarse pitch and the hub piston retracts, so the engine is left ready for the next start.',
      controls: ['prop'],
      done: (s) => i(s).prop < 0.05,
      auto: async (api) => {
        await api.set('prop', 0, 0.8);
        await api.wait(3);
      },
    },
    {
      text: 'Mixture to CUT-OFF',
      detail: 'The engine runs on for a moment on the mixture in the manifold, then stops. Switching off the ignition instead would leave fuel in the cylinders, where a hot spot could fire it.',
      controls: ['mixture'],
      done: (s) => i(s).mixture === 0 && o(s).rpm < 60,
      auto: async (api) => {
        await api.set('mixture', 0);
        await api.until(() => o(api.sim).rpm < 30, 15);
      },
    },
    {
      text: 'Magnetos OFF, generator and master OFF, fuel OFF',
      detail: 'A magneto that is not switched off is live: the engine could fire if the propeller were turned.',
      controls: ['ignition', 'generator', 'master', 'fuelValve'],
      done: (s) => i(s).ignition === 0 && i(s).master < 0.5 && i(s).generator < 0.5 && i(s).fuelValve < 0.5,
      auto: async (api) => {
        await api.set('ignition', 0);
        await api.set('generator', 0);
        await api.set('master', 0);
        await api.set('fuelValve', 0);
      },
    },
  ],
};

const lock: Checklist = {
  id: 'lock',
  title: 'Clearing a hydraulic lock',
  description: 'The propeller stops dead when pulled through: oil fills the room above a piston. Never force it, and never turn the engine backwards.',
  steps: [
    {
      text: 'Magnetos OFF, master OFF',
      detail: 'Nobody touches a propeller that could fire.',
      controls: ['ignition', 'master'],
      done: (s) => i(s).ignition === 0 && i(s).master < 0.5,
      auto: async (api) => {
        await api.set('ignition', 0);
        await api.set('master', 0);
      },
    },
    {
      text: 'Take out a plug of each lower cylinder and drain the oil',
      detail: 'Turning backwards would only push the oil up the intake pipe, to be swallowed by the next cylinder. Oil must leave through a plug hole.',
      controls: ['drainOil'],
      done: (s) => o(s).oilInCylinders < 0.05,
      auto: async (api) => {
        api.trigger('drainOil');
        await api.wait(1);
      },
    },
    {
      text: 'Pull the propeller through two turns: it should turn freely',
      controls: ['pullThrough'],
      done: (s) => o(s).handRevs >= 1.95,
      auto: (api) => pullThrough(api, 2),
    },
  ],
};

const overprimed: Checklist = {
  id: 'overprimed',
  title: 'Over-primed engine',
  description: 'Too much priming has left liquid fuel in the blower case and the cylinders: the mixture is too rich to burn. Clear it with air, by hand.',
  steps: [
    {
      text: 'Magnetos OFF, mixture CUT-OFF, throttle FULL OPEN',
      detail: 'No spark while the propeller is turned by hand, no more fuel from the carburettor, and as much air as possible through the engine.',
      controls: ['ignition', 'mixture', 'throttle'],
      done: (s) => i(s).ignition === 0 && i(s).mixture === 0 && i(s).throttle > 0.9,
      auto: async (api) => {
        await api.set('ignition', 0);
        await api.set('mixture', 0);
        await api.set('throttle', 1, 0.6);
      },
    },
    {
      text: 'Pull the propeller through four turns, in the direction of rotation',
      detail: 'Each turn draws air through the intake and pushes the wet charge out of the exhaust. Never turn it backwards: that sends fuel and oil back up the intake pipes.',
      controls: ['pullThrough'],
      done: (s) => o(s).handRevs >= 3.95 || o(s).film < 0.006,
      auto: (api) => pullThrough(api, 4),
    },
    {
      text: 'Throttle back to half an inch and start without priming',
      detail: 'Use the normal start from "Magnetos BOTH" on.',
      controls: ['throttle'],
      done: (s) => i(s).throttle > 0.04 && i(s).throttle < 0.14,
      auto: (api) => api.set('throttle', 0.08, 0.6),
    },
  ],
};

export const checklists: Checklist[] = [start, runup, shutdown, lock, overprimed];
