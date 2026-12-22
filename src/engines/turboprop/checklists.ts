import type { Checklist, EngineSim, ScriptApi } from '../../core/types';
import { ITT_LIMIT, ITT_START_LIMIT, NG_LIGHT_UP, NG_LOW_IDLE, NG_STARTER_OFF, NP_MAX, PITCH, TORQUE_LIMIT } from './spec';

/**
 * Operating procedures for the turboprop. Each step knows how to tell that it
 * has been done and, for an automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

const atIdle = (sim: EngineSim) => o(sim).running > 0.5 && Math.abs(o(sim).n - NG_LOW_IDLE) < 0.025;
const onGround = (sim: EngineSim) => i(sim).airspeed < 5;

// things a step has to remember having seen; cleared when the bench is reset
const seen = { time: 0, holdSince: -1, idleSince: -1, motorSince: -1, peakItt: 0, limit: '', torqueAtLimit: 0, ittAtLimit: 0, windmillDrag: 0, featheredDrag: 0, hot: false };
type HoldKey = 'holdSince' | 'idleSince' | 'motorSince';
function memory(sim: EngineSim): typeof seen {
  if (sim.time < seen.time) {
    seen.holdSince = seen.idleSince = seen.motorSince = -1;
    seen.peakItt = seen.torqueAtLimit = seen.ittAtLimit = seen.windmillDrag = seen.featheredDrag = 0;
    seen.limit = '';
    seen.hot = false;
  }
  seen.time = sim.time;
  return seen;
}

/** True once `test` has held without a break for `seconds` of simulated time. */
function held(sim: EngineSim, key: HoldKey, test: boolean, seconds: number): boolean {
  const m = memory(sim);
  if (!test) {
    m[key] = -1;
    return false;
  }
  if (m[key] < 0) m[key] = sim.time;
  return sim.time - m[key] >= seconds;
}

/** Which limit the engine is closest to, and how close, 0..1 and above. */
export function nearestLimit(sim: EngineSim): { which: 'torque' | 'itt' | 'ng'; fraction: number } {
  const q = o(sim).torque / TORQUE_LIMIT;
  // temperature counts from the idle region, where there is nothing in hand to speak of, up to the limit
  const t = (o(sim).itt - 400) / (ITT_LIMIT - 400);
  const n = (o(sim).n - 0.5) / (1.02 - 0.5);
  if (q >= t && q >= n) return { which: 'torque', fraction: q };
  if (t >= n) return { which: 'itt', fraction: t };
  return { which: 'ng', fraction: n };
}

/**
 * Advance the power lever a little at a time until the first limit is
 * reached, as an operator does with an eye on the torque and the ITT.
 */
async function advanceToLimit(api: ScriptApi): Promise<void> {
  const sim = api.sim;
  const atLimit = () => o(sim).torque >= TORQUE_LIMIT * 0.99 || o(sim).itt >= ITT_LIMIT - 4 || o(sim).n >= 1.01;
  let lever = Math.max(0, i(sim).power);
  while (lever < 1 && !atLimit()) {
    lever = Math.min(1, lever + (lever < 0.6 ? 0.1 : 0.015));
    await api.set('power', lever, 0.4);
    await api.wait(lever < 0.6 ? 0.5 : 1.6);
  }
  await api.wait(4);
  const m = memory(sim);
  m.limit = nearestLimit(sim).which;
  m.torqueAtLimit = o(sim).torque;
  m.ittAtLimit = o(sim).itt;
}


// ───────────────────────────── start ─────────────────────────────

const start: Checklist = {
  id: 'start',
  title: 'Start',
  description: `From a cold engine with its propeller feathered to a steady idle at ${Math.round(NG_LOW_IDLE * 100)} %, the blades out of feather.`,
  steps: [
    {
      text: 'Master switch ON',
      detail: 'The battery feeds the starter-generator, the igniters and the boost pump.',
      controls: ['master'],
      done: (s) => i(s).master > 0.5,
      auto: (api) => api.set('master', 1),
    },
    {
      text: 'Boost pump ON, check its pressure',
      detail: 'It pushes fuel up to the engine-driven pump, which cannot be relied on to draw it up by itself.',
      controls: ['boostPump'],
      done: (s) => i(s).boostPump > 0.5 && (o(s).fuelPressure > 1e5 || o(s).running > 0.5),
      auto: async (api) => {
        await api.set('boostPump', 1);
        await api.until(() => o(api.sim).fuelPressure > 1e5, 6);
      },
    },
    {
      text: 'Power lever IDLE, propeller lever FEATHER, condition lever CUT-OFF',
      detail: 'Nothing but the gas generator has to be turned: the propeller is on a shaft of its own and stays feathered. No fuel until air is moving through the engine.',
      controls: ['power', 'propLever', 'condition'],
      done: (s) => (Math.abs(i(s).power) < 0.02 && i(s).propLever < 0.08 && i(s).condition < 0.5) || o(s).starter > 0.5 || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('condition', 0);
        await api.set('propLever', 0);
        await api.set('power', 0, 0.4);
      },
    },
    {
      text: 'Starter to START',
      detail: 'The starter-generator turns the gas generator through the accessory gearbox, and the igniters begin to snap. Watch Ng climb and the oil pressure come up.',
      controls: ['starter'],
      done: (s) => o(s).starter > 0.5 || o(s).lit > 0.5,
      auto: (api) => api.set('starter', 2),
    },
    {
      text: `At ${Math.round(NG_LIGHT_UP * 100)} % Ng or more, condition lever to LOW IDLE`,
      detail: 'Fuel goes in at the fuel control’s fixed starting flow. Admitted any earlier, it would meet too little air and overheat the turbine.',
      controls: ['condition'],
      done: (s) => i(s).condition > 0.5 && (o(s).n >= NG_LIGHT_UP - 0.01 || o(s).lit > 0.5),
      auto: async (api) => {
        await api.until(() => o(api.sim).n >= NG_LIGHT_UP, 20);
        await api.set('condition', 1);
      },
    },
    {
      text: 'Light-off: the ITT rises within ten seconds',
      detail: 'If it does not, condition lever to CUT-OFF and starter OFF: unburned fuel is collecting and has to be blown out (see “Dry motoring run”).',
      done: (s) => o(s).lit > 0.5,
      auto: async (api) => {
        if (!(await api.until(() => o(api.sim).lit > 0.5, 10))) {
          await api.set('condition', 0);
          await api.set('starter', 0);
        }
      },
    },
    {
      text: `Watch the ITT: abandon the start if it passes ${ITT_START_LIMIT} °C`,
      detail: 'The hottest moment of the engine’s day: plenty of fuel, little air, and a gas generator not yet able to drive itself. Should the ITT run away, condition lever to CUT-OFF at once and keep the starter turning.',
      done: (s) => o(s).n >= NG_STARTER_OFF - 0.005 && o(s).lit > 0.5,
      auto: async (api) => {
        const sim = api.sim;
        const ok = await api.until(() => o(sim).n >= NG_STARTER_OFF || o(sim).lit < 0.5 || o(sim).itt > ITT_START_LIMIT, 45);
        if (!ok || o(sim).lit < 0.5 || o(sim).itt > ITT_START_LIMIT) {
          // a hot or hung start is abandoned, and the engine motored to cool it
          await api.set('condition', 0);
          if (o(sim).starter > 0.5) await api.set('starter', 1);
        }
      },
    },
    {
      text: `At ${Math.round(NG_STARTER_OFF * 100)} % Ng, starter OFF`,
      detail: 'The gas generator now accelerates to idle on its own. Left on, the starter would be over-run and the battery drained.',
      controls: ['starter'],
      done: (s) => o(s).starter < 0.5 && i(s).starter === 0 && o(s).running > 0.5,
      auto: async (api) => {
        await api.set('starter', 0);
        await api.until(() => o(api.sim).running > 0.5, 10);
      },
    },
    {
      text: 'Generator ON',
      detail: 'The starter-generator, now driven by the engine, carries the electrical load and recharges the battery.',
      controls: ['generator'],
      done: (s) => i(s).generator > 0.5,
      auto: (api) => api.set('generator', 1),
    },
    {
      text: 'Propeller lever to MAX: the blades come out of feather',
      detail: `Oil from the governor drives the blades fine until they reach the flight idle stop at ${PITCH.flightIdle}°. The propeller then speeds up to about 950 rpm, well short of the governed speed: at idle there is not the power to turn it faster.`,
      controls: ['propLever'],
      done: (s) => i(s).propLever > 0.95 && o(s).pitch < PITCH.flightIdle + 1,
      auto: async (api) => {
        await api.set('propLever', 1, 1);
        await api.until(() => o(api.sim).pitch < PITCH.flightIdle + 1, 20);
      },
    },
    {
      text: `Idle at ${Math.round(NG_LOW_IDLE * 100)} %: oil pressure up, ITT steady near 520 °C`,
      detail: 'Even at idle, on the flight idle stop, the propeller pulls hard enough to need the brakes: about 2.5 kN.',
      done: (s) => atIdle(s) && o(s).oilPressure > 3e5 && o(s).itt < 650,
      auto: async (api) => {
        await api.until(() => atIdle(api.sim) && o(api.sim).itt < 650, 25);
      },
    },
  ],
};

// ───────────────────────────── limits ─────────────────────────────

const limits: Checklist = {
  id: 'limits',
  title: 'Power run: torque against temperature',
  description: 'Take the engine up to its first limit on a standard day and again on a hot one. Which limit is reached first depends on the day, not on the engine.',
  steps: [
    {
      text: 'Engine idling on the ground, propeller lever MAX',
      controls: ['propLever', 'airspeed', 'altitude'],
      done: (s) => o(s).running > 0.5 && i(s).propLever > 0.95 && onGround(s) && i(s).altitude < 100,
      auto: async (api) => {
        await api.set('airspeed', 0);
        await api.set('altitude', 0);
        await api.set('propLever', 1, 0.6);
      },
    },
    {
      text: 'A standard day: air temperature 15 °C',
      controls: ['oat'],
      done: (s) => Math.abs(i(s).oat - 15) < 1,
      auto: (api) => api.set('oat', 15, 1),
    },
    {
      text: `Power lever slowly forward until the first limit: ${TORQUE_LIMIT} N·m or ${ITT_LIMIT} °C`,
      detail: 'Watch the limits panel. The propeller governor holds 2000 rpm by coarsening the blades as the power rises; the power lever only sets the gas generator’s speed.',
      controls: ['power'],
      done: (s) => o(s).torque >= TORQUE_LIMIT * 0.97 || o(s).itt >= ITT_LIMIT - 10 || o(s).n > 1.005,
      auto: (api) => advanceToLimit(api),
    },
    {
      text: 'Note which limit came first: on a standard day it is the torque',
      detail: 'The gearbox is rated for less than the gas generator can give at sea level on a cool day: the engine is flat-rated, and keeps its full rated power up to higher temperatures and altitudes.',
      done: (s) => held(s, 'holdSince', o(s).running > 0.5 && (nearestLimit(s).fraction > 0.95 || i(s).power > 0.98), 3),
      auto: (api) => api.wait(4),
    },
    {
      text: 'Power lever to IDLE',
      controls: ['power'],
      done: (s) => i(s).power < 0.02 && atIdle(s),
      auto: async (api) => {
        await api.set('power', 0, 1.5);
        await api.until(() => atIdle(api.sim), 20);
      },
    },
    {
      text: 'A hot day: air temperature 40 °C',
      detail: 'Hot air is thin: the compressor passes less of it, and the gas generator has to run hotter for the same power.',
      controls: ['oat'],
      done: (s) => i(s).oat > 39,
      auto: async (api) => {
        await api.set('oat', 40, 2);
        await api.wait(3);
      },
    },
    {
      text: 'Power lever slowly forward until the first limit again',
      controls: ['power'],
      done: (s) => o(s).torque >= TORQUE_LIMIT * 0.97 || o(s).itt >= ITT_LIMIT - 10 || o(s).n > 1.005,
      auto: (api) => advanceToLimit(api),
    },
    {
      text: 'This time the ITT stops you, well short of full torque',
      detail: 'The same engine, the same limits: now the turbine temperature is the one that binds, and the propeller gets less power.',
      done: (s) => held(s, 'holdSince', o(s).running > 0.5 && (nearestLimit(s).fraction > 0.95 || i(s).power > 0.98), 3),
      auto: (api) => api.wait(4),
    },
    {
      text: 'Power lever to IDLE, air temperature back to 15 °C',
      controls: ['power', 'oat'],
      done: (s) => i(s).power < 0.02 && Math.abs(i(s).oat - 15) < 1 && atIdle(s),
      auto: async (api) => {
        await api.set('power', 0, 1.5);
        await api.set('oat', 15, 1);
        await api.until(() => atIdle(api.sim), 20);
      },
    },
  ],
};

// ───────────────────────────── beta and reverse ─────────────────────────────

const beta: Checklist = {
  id: 'beta',
  title: 'Beta range and reverse on the ground',
  description: 'Behind idle the power lever takes the blades away from the governor: first to set the thrust for taxiing, then to push backwards.',
  steps: [
    {
      text: 'Engine idling on the ground, propeller lever MAX',
      controls: ['propLever', 'airspeed'],
      done: (s) => o(s).running > 0.5 && onGround(s) && i(s).propLever > 0.95 && o(s).pitch < PITCH.flightIdle + 1,
      auto: async (api) => {
        await api.set('airspeed', 0);
        await api.set('propLever', 1, 0.6);
        await api.until(() => o(api.sim).pitch < PITCH.flightIdle + 1, 15);
      },
    },
    {
      text: 'Power lever back into the beta range, to ground fine',
      detail: `The blades leave the flight idle stop and follow the lever, from ${PITCH.flightIdle}° down to about ${PITCH.groundFine}°, where they give no thrust at all. This is how a turboprop taxis slowly without riding its brakes. The BETA light shows the blades are below the stop.`,
      controls: ['power'],
      done: (s) => o(s).betaMode > 0.5 && Math.abs(o(s).pitch - PITCH.groundFine) < 1 && Math.abs(o(s).thrust) < 800,
      auto: async (api) => {
        await api.set('power', -0.35, 2);
        await api.until(() => Math.abs(o(api.sim).pitch - PITCH.groundFine) < 0.5, 10);
        await api.wait(4);
      },
    },
    {
      text: 'Power lever further back, into full REVERSE',
      detail: `The blades go to ${PITCH.reverse}° and push the air forward, and the same lever now raises the gas generator’s speed to give them power. The fuel control’s topping governor keeps the propeller at ${Math.round(0.95 * NP_MAX)} rpm, since the governor cannot.`,
      controls: ['power'],
      done: (s) => held(s, 'holdSince', o(s).reverse > 0.5 && o(s).thrust < -3000, 2),
      auto: async (api) => {
        await api.set('power', -1, 2);
        await api.until(() => o(api.sim).thrust < -4000 && o(api.sim).n > 0.75, 15);
        await api.wait(3);
      },
    },
    {
      text: 'Power lever back to IDLE, through the beta range',
      detail: 'The blades return to the flight idle stop and the thrust is forward again.',
      controls: ['power'],
      done: (s) => i(s).power > -0.02 && o(s).pitch >= PITCH.flightIdle - 0.5 && atIdle(s),
      auto: async (api) => {
        await api.set('power', 0, 2);
        await api.until(() => atIdle(api.sim) && o(api.sim).pitch >= PITCH.flightIdle - 0.5, 15);
      },
    },
  ],
};

// ───────────────────────────── shutdown ─────────────────────────────

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shutdown',
  description: 'Cool at idle, feather the propeller, cut the fuel and watch the two shafts run down.',
  steps: [
    {
      text: 'Power lever to IDLE',
      controls: ['power'],
      done: (s) => Math.abs(i(s).power) < 0.02 || o(s).lit < 0.5,
      auto: (api) => api.set('power', 0, 1),
    },
    {
      text: 'Run at idle until the ITT has settled',
      detail: 'A minute in service; here twenty seconds. The turbine discs and the casings around them cool and shrink at different rates: letting them even out keeps the blade tips clear.',
      done: (s) => o(s).lit < 0.5 || held(s, 'idleSince', atIdle(s), 20),
      auto: async (api) => {
        await api.until(() => o(api.sim).lit < 0.5 || held(api.sim, 'idleSince', atIdle(api.sim), 20), 60);
      },
    },
    {
      text: 'Propeller lever to FEATHER',
      detail: 'The blades turn edge-on and the propeller slows to a few hundred rpm. It will be parked feathered, so it does not windmill in the wind.',
      controls: ['propLever'],
      done: (s) => i(s).propLever < 0.08 && o(s).pitch > 80,
      auto: async (api) => {
        await api.set('propLever', 0, 0.5);
        await api.until(() => o(api.sim).pitch > 80, 12);
      },
    },
    {
      text: 'Condition lever to CUT-OFF',
      detail: 'The fuel stops at the fuel control and the flame goes out. There is no ignition to switch off.',
      controls: ['condition'],
      done: (s) => i(s).condition < 0.5 && o(s).lit < 0.5,
      auto: async (api) => {
        await api.set('condition', 0);
        await api.until(() => o(api.sim).lit < 0.5, 5);
      },
    },
    {
      text: 'Watch both shafts run down',
      detail: 'The gas generator should coast for half a minute or more. The propeller, held back by its feathered blades, stops first.',
      done: (s) => o(s).n < 0.05 && o(s).propRpm < 30,
      auto: async (api) => {
        await api.until(() => o(api.sim).n < 0.05 && o(api.sim).propRpm < 30, 120);
      },
    },
    {
      text: 'Boost pump, generator, ignition and master OFF',
      controls: ['boostPump', 'generator', 'ignition', 'master'],
      done: (s) => i(s).boostPump < 0.5 && i(s).generator < 0.5 && i(s).master < 0.5,
      auto: async (api) => {
        await api.set('ignition', 0);
        await api.set('boostPump', 0);
        await api.set('generator', 0);
        await api.set('master', 0);
      },
    },
  ],
};

// ───────────────────────────── engine failure in flight ─────────────────────────────

const feather: Checklist = {
  id: 'feather',
  title: 'Engine failure in flight: feather',
  description: 'Cruising at 3000 m, the engine stops. The propeller goes on turning in the airstream, governed and dragging, until it is feathered.',
  steps: [
    {
      text: 'In flight: 3000 m, 320 km/h (175 kt), cruise power',
      detail: 'Set under Conditions. Cruise is about 400 kW with the propeller at 1800 rpm.',
      controls: ['altitude', 'airspeed', 'power', 'propLever'],
      done: (s) => o(s).running > 0.5 && i(s).airspeed > 80 && i(s).altitude > 2500 && i(s).power > 0.6 && i(s).propLever > 0.4,
      auto: async (api) => {
        await api.set('altitude', 3000, 1.5);
        await api.set('airspeed', 90, 3);
        await api.set('propLever', 0.55, 1);
        await api.set('power', 0.75, 2);
        await api.wait(8);
      },
    },
    {
      text: 'The engine fails: condition lever to CUT-OFF',
      detail: 'This stands in for any failure that puts the flame out. The torque drops to nothing.',
      controls: ['condition'],
      done: (s) => o(s).lit < 0.5 && i(s).airspeed > 40,
      auto: async (api) => {
        await api.set('condition', 0);
        await api.until(() => o(api.sim).lit < 0.5, 5);
      },
    },
    {
      text: 'The propeller windmills: the governor holds its speed and it drags',
      detail: 'The airstream now drives the propeller, which drives the power turbine. The governor still holds the speed set by the lever, finding the blade angle at which the air just turns the train. The thrust reading goes negative.',
      done: (s) => {
        const ok = held(s, 'holdSince', o(s).lit < 0.5 && o(s).propRpm > 1000 && o(s).thrust < 0, 4);
        if (ok) memory(s).windmillDrag = -o(s).thrust;
        return ok;
      },
      auto: (api) => api.wait(5),
    },
    {
      text: 'Power lever IDLE, propeller lever to FEATHER',
      detail: 'Oil is let out of the hub, and springs and counterweights turn the blades edge-on. The propeller stops, and most of the drag goes with it.',
      controls: ['power', 'propLever'],
      done: (s) => {
        const ok = i(s).propLever < 0.08 && o(s).pitch > 84 && o(s).propRpm < 60;
        if (ok) memory(s).featheredDrag = -o(s).thrust;
        return ok;
      },
      auto: async (api) => {
        await api.set('power', 0, 0.6);
        await api.set('propLever', 0);
        await api.until(() => o(api.sim).pitch > 84 && o(api.sim).propRpm < 60, 20);
      },
    },
    {
      text: 'Compare the drag, windmilling and feathered',
      detail: 'A free power turbine is light to turn, so this propeller windmills with less drag than one that must also turn its engine’s compressor. Feathering still takes most of it away.',
      done: (s) => o(s).pitch > 84 && o(s).thrust > -memory(s).windmillDrag * 0.75,
      auto: (api) => api.wait(2),
    },
  ],
};

// ───────────────────────────── dry motoring ─────────────────────────────

const motoring: Checklist = {
  id: 'motoring',
  title: 'Dry motoring run',
  description: 'After a start that did not light, or one abandoned hot: turn the gas generator with the starter alone, to blow out the fuel and cool the turbine.',
  steps: [
    {
      text: 'Condition lever CUT-OFF, ignition AUTO, starter OFF',
      controls: ['condition', 'ignition', 'starter'],
      done: (s) => i(s).condition < 0.5 && i(s).ignition < 0.5 && (o(s).starter < 0.5 || i(s).starter === 1),
      auto: async (api) => {
        await api.set('condition', 0);
        await api.set('ignition', 0);
        if (i(api.sim).starter !== 1) await api.set('starter', 0);
      },
    },
    {
      text: 'Master ON, gas generator slowed below 40 %',
      controls: ['master'],
      done: (s) => (o(s).n < 0.4 && i(s).master > 0.5) || o(s).starter > 0.5,
      auto: async (api) => {
        await api.set('master', 1);
        await api.until(() => o(api.sim).n < 0.4, 60);
      },
    },
    {
      text: 'Starter to MOTOR for 15 seconds',
      detail: 'The gas generator turns without fuel or sparks. The air blows unburned fuel out of the stacks as mist, and carries heat out of the turbine.',
      controls: ['starter'],
      done: (s) => held(s, 'motorSince', o(s).starter > 0.5 && i(s).starter === 1 && o(s).n > 0.08, 15),
      auto: async (api) => {
        await api.set('starter', 1);
        await api.until(() => held(api.sim, 'motorSince', o(api.sim).starter > 0.5 && o(api.sim).n > 0.08, 15), 40);
      },
    },
    {
      text: 'Starter OFF',
      detail: 'Give the starter a minute to cool before the next attempt.',
      controls: ['starter'],
      done: (s) => o(s).starter < 0.5 && i(s).starter === 0,
      auto: (api) => api.set('starter', 0),
    },
  ],
};

// ───────────────────────────── hot start ─────────────────────────────

const hotStart: Checklist = {
  id: 'hotstart',
  title: 'Experiment: a hot start',
  description: 'Start on a worn-out battery. The starter cannot carry the gas generator through the light-off quickly, and the turbine soaks in gas that is too hot for it.',
  steps: [
    {
      text: 'Engine stopped, on the ground on a standard day; fit the worn-out battery',
      detail: 'This sets the “Weak battery” fault. (On a cold day a worn battery may not turn the engine at all.)',
      controls: ['oat', 'altitude', 'airspeed'],
      done: (s) => s.faults.weakBattery && o(s).n < 0.05 && o(s).lit < 0.5 && i(s).oat >= 10 && i(s).altitude < 500 && onGround(s),
      auto: async (api) => {
        memory(api.sim).hot = false;
        memory(api.sim).peakItt = 0;
        await api.set('condition', 0);
        await api.set('starter', 0);
        await api.set('airspeed', 0);
        await api.set('altitude', 0);
        if (i(api.sim).oat < 10) await api.set('oat', 15, 1);
        await api.until(() => o(api.sim).n < 0.05, 90);
        api.sim.setFault('weakBattery', true);
        await api.wait(0.5);
      },
    },
    {
      text: 'Master and boost pump ON, propeller lever FEATHER, starter to START',
      detail: 'Watch the bus voltage sag under the starter’s load, and Ng creep up far more slowly than usual.',
      controls: ['master', 'boostPump', 'propLever', 'starter'],
      done: (s) => o(s).starter > 0.5 || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('master', 1);
        await api.set('boostPump', 1);
        await api.set('propLever', 0);
        await api.set('power', 0);
        await api.set('starter', 2);
      },
    },
    {
      text: 'When Ng stops rising, condition lever to LOW IDLE',
      detail: `The starter gives up at about ${Math.round(NG_LIGHT_UP * 100)} %. Fuel goes in at the usual starting flow, but there is less air than usual to take it, and no help to speed the gas generator out of the heat.`,
      controls: ['condition'],
      done: (s) => i(s).condition > 0.5 || o(s).lit > 0.5,
      auto: async (api) => {
        const sim = api.sim;
        let last = o(sim).n;
        // wait for the starter to reach its best
        for (let k = 0; k < 40; k++) {
          await api.wait(1);
          if (o(sim).n >= NG_LIGHT_UP || (o(sim).n > 0.08 && o(sim).n - last < 0.002)) break;
          last = o(sim).n;
        }
        await api.set('condition', 1);
      },
    },
    {
      text: `Watch the ITT: it climbs past ${ITT_START_LIMIT} °C`,
      detail: 'The HOT START message and the ITT light come on. In service this means an inspection of the hot section.',
      done: (s) => {
        const m = memory(s);
        m.peakItt = Math.max(m.peakItt, o(s).itt);
        if (o(s).itt > ITT_START_LIMIT) m.hot = true;
        return m.hot;
      },
      auto: async (api) => {
        await api.until(() => o(api.sim).itt > ITT_START_LIMIT, 40);
      },
    },
    {
      text: 'Abandon the start: condition lever CUT-OFF, starter to MOTOR',
      detail: 'Cutting the fuel stops the heating; keeping the starter turning blows cool air through the turbine.',
      controls: ['condition', 'starter'],
      done: (s) => i(s).condition < 0.5 && o(s).lit < 0.5,
      auto: async (api) => {
        await api.set('condition', 0);
        await api.set('starter', 1);
        await api.until(() => o(api.sim).lit < 0.5, 5);
      },
    },
    {
      text: 'Motor until the ITT is below 200 °C, then starter OFF',
      controls: ['starter'],
      done: (s) => o(s).itt < 200 && o(s).lit < 0.5 && i(s).starter === 0,
      auto: async (api) => {
        await api.until(() => o(api.sim).itt < 200, 30);
        await api.set('starter', 0);
      },
    },
    {
      text: 'Fit a good battery',
      detail: 'This clears the fault. A start with a healthy starter passes through the same speeds in a fraction of the time, and peaks near 800 °C.',
      done: (s) => !s.faults.weakBattery,
      auto: async (api) => {
        api.sim.setFault('weakBattery', false);
        await api.wait(0.5);
      },
    },
  ],
};

export const checklists: Checklist[] = [start, limits, beta, shutdown, feather, motoring, hotStart];
