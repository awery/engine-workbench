import { checkMemory, watch } from '../../core/memory';
import type { Checklist, EngineSim, ScriptApi } from '../../core/types';
import { IDLE_RPM, MPH, RATED_POWER } from './params';

/**
 * Operating procedures and experiments for the Napier Deltic. Each step knows
 * how to tell that it has been done and, for an automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

// things a check has to remember having seen, each by the time at which it was; cleared when a run starts and when the bench is reset
const memory = checkMemory(() => ({
  full: -1, readSince: -1, workSince: -1, choked: -1,
  cloud: -1, clear: -1, fire: -1, out: -1,
  caught: -1, tripped: -1, cold: -1,
  sixty: -1, ninety: -1, idled: -1,
}));
const { held, once } = watch(memory);

const running = (s: EngineSim) => o(s).running > 0.5;
const atIdle = (s: EngineSim) => running(s) && Math.abs(o(s).rpm - IDLE_RPM) < 35;
const FULL = 0.97 * RATED_POWER;

/** Bring the water up to working temperature with the thermal speed turned up. */
async function warm(api: ScriptApi, target = 65): Promise<void> {
  if (o(api.sim).coolant >= target) return;
  const before = i(api.sim).warmup;
  await api.set('warmup', 30);
  await api.until(() => o(api.sim).coolant >= target || !running(api.sim), 900);
  await api.set('warmup', before);
}

/** Start the engine if it is not running, the short way. */
async function ensureRunning(api: ScriptApi): Promise<void> {
  const s = api.sim;
  if (running(s)) return;
  await api.until(() => o(s).rpm < 5, 20);
  await clearTrips(api);
  await api.set('handle', 0);
  await api.set('genField', 0);
  await api.set('battery', 1);
  await api.set('fuelPump', 1);
  await api.set('start', 1);
  await api.until(() => o(s).oilPressure > 0.9e5 && o(s).fuelPressure > 1.8e5, 12);
  await api.set('start', 2);
  await api.until(() => o(s).rpm > 380 && o(s).fireRate > 0.4, 40);
  await api.set('start', 0);
  await api.until(() => atIdle(s), 20);
}

/** Running, warm, on the load bank, at idle. */
async function ready(api: ScriptApi): Promise<void> {
  await ensureRunning(api);
  await warm(api);
  await api.set('load', 0);
  await api.set('brake', 0);
  await api.set('genField', 1);
}

const tripped = (s: EngineSim): boolean => o(s).tripOverspeed + o(s).tripOil + o(s).tripWater > 0.5;

/** A trip is reset at the engine, and not while it still turns fast. */
async function clearTrips(api: ScriptApi): Promise<void> {
  if (!tripped(api.sim)) return;
  await api.until(() => o(api.sim).rpm < 5, 20);
  api.trigger('resetTrips');
}

const start: Checklist = {
  id: 'start',
  title: 'Start',
  description: 'From a cold, dead engine to a steady idle. The main generator is the starting motor: the batteries feed it, and it turns the three crankshafts.',
  steps: [
    {
      text: 'Power handle at IDLE, generator field OFF',
      detail: 'Nothing loads the engine while it starts.',
      controls: ['handle', 'genField'],
      done: (s) => i(s).handle < 0.5 && i(s).genField < 0.5,
      auto: async (api) => {
        await api.set('handle', 0);
        await api.set('genField', 0);
      },
    },
    {
      text: 'Battery switch CLOSED, control and fuel pump ON, no trip set',
      detail: 'If a trip has stopped the engine, let it come to rest and press "Reset trips". The electric pump brings fuel from the tank to the eighteen injection pumps. Watch the fuel pressure come up to 2.5 bar.',
      controls: ['battery', 'fuelPump', 'resetTrips'],
      done: (s) => i(s).battery >= 0.5 && i(s).fuelPump >= 0.5 && !tripped(s) && (o(s).fuelPressure > 1.8e5 || running(s)),
      auto: async (api) => {
        const s = o(api.sim);
        await clearTrips(api);
        await api.set('battery', 1);
        await api.set('fuelPump', 1);
        await api.until(() => s.fuelPressure > 1.8e5, 8);
      },
    },
    {
      text: 'Hold the start switch at PRIME until the oil pressure shows',
      detail: 'The oil pumps are driven by the lower crankshaft, so a stopped engine has no oil in its twenty-one main bearings. A small electric pump fills the oil ways first, and the engine cannot be cranked until it has.',
      controls: ['start'],
      done: (s) => o(s).oilPressure > 0.9e5 || o(s).rpm > 60,
      auto: async (api) => {
        await api.set('start', 1);
        await api.until(() => o(api.sim).oilPressure > 0.9e5, 12);
      },
    },
    {
      text: 'Start switch to START; release when the engine fires',
      detail: 'With a power stroke every 20 degrees there is no jerking over one compression after the other: the engine turns as smoothly as a turbine, and once the fuel lights it is away at once, because there is no flywheel to speed up.',
      controls: ['start'],
      done: (s) => running(s) && i(s).start === 0,
      auto: async (api) => {
        await api.set('start', 2);
        await api.until(() => o(api.sim).rpm > 380 && o(api.sim).fireRate > 0.4, 40);
        await api.set('start', 0);
      },
    },
    {
      text: `Oil pressure up, idling at ${IDLE_RPM} rpm`,
      detail: 'The governor now holds the idle speed by itself, moving the fuel racks. Each cylinder fires on every turn: 180 power strokes a second already.',
      done: (s) => atIdle(s) && o(s).oilPressure > 1.5e5,
      auto: async (api) => {
        await api.until(() => atIdle(api.sim) && o(api.sim).oilPressure > 1.5e5, 25);
      },
    },
  ],
};

const warmup: Checklist = {
  id: 'warmup',
  title: 'Warm-up',
  description: 'The engine weighs four tonnes for its 1650 horsepower, less than a third of what other locomotive diesels of its day weighed for the same power. Its thin walls of light metal do not like to be hurried while they are cold.',
  steps: [
    { text: 'Engine idling', controls: ['start'], done: (s) => running(s), auto: (api) => ensureRunning(api) },
    {
      text: 'Warm the water to 65 °C',
      detail: 'Use "Thermal speed" under Conditions to shorten the wait. Until the thermostat opens near 68 °C the water goes round the engine only, so that it keeps its heat. Watch the dial of the collector drum meanwhile: oil is already gathering in the exhaust.',
      controls: ['warmup'],
      done: (s) => running(s) && o(s).coolant >= 65,
      auto: (api) => warm(api),
    },
    {
      text: 'Generator field ON',
      detail: 'The engine may now be loaded.',
      controls: ['genField'],
      done: (s) => running(s) && i(s).genField >= 0.5,
      auto: async (api) => {
        await api.set('genField', 1);
      },
    },
  ],
};

const range: Checklist = {
  id: 'range',
  title: 'Open up to full power',
  description: 'The handle has no notches. The governor holds any speed between 600 and 1500 rpm, and the generator takes a load to match.',
  steps: [
    {
      text: 'Engine warm, load bank selected, generator field ON',
      controls: ['load', 'genField'],
      done: (s) => running(s) && o(s).coolant > 60 && i(s).load < 0.5 && i(s).genField >= 0.5,
      auto: (api) => ready(api),
    },
    {
      text: 'Handle to about 40 %',
      detail: 'The note climbs with the speed and stays a single note: eighteen equal power strokes in each turn leave nothing uneven to hear. The blower is geared to the crankshafts, so its pressure climbs at once, with the square of the speed.',
      controls: ['handle'],
      done: (s) => i(s).handle >= 38 && o(s).rpm > 930,
      auto: async (api) => {
        await api.set('handle', 40, 8);
        await api.until(() => o(api.sim).rpm > 950, 15);
        await api.wait(5);
      },
    },
    {
      text: 'Handle to FULL',
      detail: '1230 kW, 1650 horsepower, at 1500 rpm: 450 power strokes a second. A turbocharged engine has to wait for its air; this one has twice what it needs all the way up.',
      controls: ['handle'],
      done: (s) => once(s, 'full', i(s).handle >= 99 && o(s).power > FULL),
      auto: async (api) => {
        await api.set('handle', 100, 10);
        await api.until(() => o(api.sim).power > FULL, 30);
        await api.wait(8);
      },
    },
    {
      text: 'Back to idle',
      detail: 'The load goes, and with so little mass turning the speed follows the handle down almost at once.',
      controls: ['handle'],
      done: (s) => memory(s).full >= 0 && i(s).handle < 0.5 && atIdle(s),
      auto: async (api) => {
        await api.set('handle', 0, 4);
        await api.until(() => atIdle(api.sim), 30);
      },
    },
  ],
};

const ports: Checklist = {
  id: 'ports',
  title: 'Exhaust first',
  setsFault: true,
  description: 'The exhaust piston of each cylinder runs 20 degrees ahead of the inlet piston. What that is good for, what it costs, and what happens without the blower.',
  steps: [
    {
      text: 'Engine warm, on the load bank at full power',
      controls: ['handle'],
      done: (s) => memory(s).readSince >= 0 || (running(s) && i(s).handle >= 99 && o(s).power > 0.9 * RATED_POWER),
      auto: async (api) => {
        await ready(api);
        await api.set('handle', 100, 5);
        await api.until(() => o(api.sim).power > FULL, 60);
      },
    },
    {
      text: 'Compare "Pressure when the ports close" with the exhaust pressure',
      detail: 'The exhaust opens first, so the cylinder has blown down before the inlet uncovers and no burned gas gets into the air chambers. It also shuts first: for the last few degrees the blower pushes into a cylinder that is closed at the other end, and fills it above the pressure outside. An engine whose ports open and close together loses that. Open "Port timing" on the overlay to follow it, and slow the time down.',
      done: (s) => held(s, 'readSince', memory(s).readSince >= 0 || (running(s) && o(s).trapped > o(s).exhaustPressure + 0.15e5 && i(s).handle > 90), 6),
      auto: async (api) => {
        await api.wait(7);
      },
    },
    {
      text: 'Look at the work of the two kinds of piston on the overlay',
      detail: 'When the gas burns, the exhaust piston is already on its way out and gets nearly all the push, while the inlet piston is still coming in against it. If one crankshaft had all the exhaust pistons and another all the inlet pistons, one would do the work of the whole engine. In the triangle every crankshaft has six of each, and the three share it equally.',
      done: (s) => held(s, 'workSince', memory(s).workSince >= 0 || (running(s) && o(s).exhaustPower > 5 * Math.max(1, o(s).inletPower)), 6),
      auto: async (api) => {
        await api.wait(7);
      },
    },
    {
      text: 'Handle to about 60 %, then switch on "Blower drive sheared" under Faults',
      detail: 'A two-stroke engine with ports does not breathe by itself: no piston draws the air in. The blower does all of it.',
      controls: ['handle'],
      done: (s) => s.faults.blower || memory(s).choked >= 0,
      auto: async (api) => {
        await api.set('handle', 60, 4);
        await api.until(() => o(api.sim).rpm < 1160, 15);
        await api.wait(3);
        api.sim.setFault('blower', true);
      },
    },
    {
      text: 'Watch it choke',
      detail: 'The wheel runs down in a second or two. The burned gas stays in the cylinders, the fuel finds no air and leaves as black smoke, and the engine stops.',
      done: (s) => once(s, 'choked', s.faults.blower && (o(s).smoke > 0.6 || !running(s))),
      auto: async (api) => {
        await api.until(() => o(api.sim).rpm < 60, 25);
      },
    },
    {
      text: 'Clear the fault, handle to idle, start again',
      controls: ['handle', 'start'],
      done: (s) => memory(s).choked >= 0 && !s.faults.blower && i(s).handle < 0.5 && atIdle(s),
      auto: async (api) => {
        await api.set('handle', 0);
        api.sim.setFault('blower', false);
        await api.until(() => o(api.sim).rpm < 5 || running(api.sim), 20);
        await ensureRunning(api);
      },
    },
  ],
};

const smoke: Checklist = {
  id: 'smoke',
  title: 'A long idle and a cloud of smoke',
  setsFault: true,
  description: 'At idle a little lubricating oil gets past the pistons and out through the exhaust ports. It gathers in the collector drum, and leaves all at once when the train does.',
  steps: [
    {
      text: 'Engine warm and idling, generator field ON',
      controls: ['handle', 'genField'],
      done: (s) => memory(s).idled >= 0 || (atIdle(s) && o(s).coolant > 60 && i(s).handle < 0.5 && i(s).genField >= 0.5),
      auto: async (api) => {
        await ready(api);
        await api.set('handle', 0);
        await api.until(() => atIdle(api.sim), 30);
      },
    },
    {
      text: 'Idle until nearly two litres lie in the collector drum',
      detail: 'A locomotive waiting at the head of its train does this for half an hour or more. "Thermal speed" shortens it here. The drum has drains, and what runs in and what runs out balance at about two litres.',
      controls: ['warmup'],
      done: (s) => once(s, 'idled', o(s).drumOil > 1.6),
      auto: async (api) => {
        const before = i(api.sim).warmup;
        await api.set('warmup', 30);
        await api.until(() => o(api.sim).drumOil > 1.65, 200);
        await api.set('warmup', before);
      },
    },
    {
      text: 'Handle to FULL, and look at the stack',
      detail: 'The exhaust becomes three hundred degrees hotter within seconds and boils the oil off. Whole stations disappeared in the blue haze when a Deltic left.',
      controls: ['handle'],
      done: (s) => once(s, 'cloud', o(s).blueSmoke > 0.35 && o(s).rpm > 1000),
      auto: async (api) => {
        await api.set('handle', 100, 3);
        await api.until(() => o(api.sim).blueSmoke > 0.4, 30);
        await api.wait(12);
      },
    },
    {
      text: 'Conditions: switch on "Drum drains blocked", and idle again until seven litres have gathered',
      detail: 'Carbon chokes the drains, and now nothing runs out. A fire needs five litres, and one more boils off before the exhaust is hot enough to light them.',
      controls: ['handle', 'warmup'],
      done: (s) => memory(s).fire >= 0 || (s.faults.drains && o(s).drumOil > 6.9),
      auto: async (api) => {
        api.sim.setFault('drains', true);
        await api.set('handle', 0, 3);
        const before = i(api.sim).warmup;
        await api.set('warmup', 30);
        await api.until(() => o(api.sim).drumOil > 7.1, 300);
        await api.set('warmup', before);
      },
    },
    {
      text: 'Handle to FULL again',
      detail: 'This time there is more oil than can boil off before the exhaust is hot enough to light it. Flames stand out of the stack until the drum is empty.',
      controls: ['handle'],
      done: (s) => once(s, 'fire', o(s).stackFire > 0.3),
      auto: async (api) => {
        await api.set('handle', 100, 3);
        await api.until(() => o(api.sim).stackFire > 0.5, 40);
      },
    },
    {
      text: 'Let it burn out; clear the fault, handle to idle',
      controls: ['handle'],
      done: (s) => memory(s).fire >= 0 && o(s).stackFire < 0.02 && !s.faults.drains && i(s).handle < 0.5,
      auto: async (api) => {
        await api.until(() => o(api.sim).stackFire < 0.02, 90);
        api.sim.setFault('drains', false);
        await api.set('handle', 0, 3);
        await api.until(() => atIdle(api.sim), 30);
      },
    },
  ],
};

const drop: Checklist = {
  id: 'drop',
  title: 'Drop the load',
  setsFault: true,
  description: 'Eighteen even power strokes need no flywheel. That makes the engine light, and quick: when the load goes there is nothing to hold it back but the governor.',
  steps: [
    {
      text: 'Engine warm, on the load bank at full power',
      controls: ['handle', 'genField'],
      done: (s) => memory(s).caught >= 0 || (running(s) && i(s).handle >= 99 && o(s).power > FULL),
      auto: async (api) => {
        await ready(api);
        await api.set('handle', 100, 5);
        await api.until(() => o(api.sim).power > FULL, 60);
        await api.wait(3);
      },
    },
    {
      text: 'Generator field OFF',
      detail: 'More than a megawatt vanishes. With the fuel still on, the engine would gain two thousand revolutions a minute in every second. The governor has the racks back within a tenth of one, and the speed overshoots by no more than about seventy.',
      controls: ['genField'],
      done: (s) => once(s, 'caught', i(s).genField < 0.5 && o(s).genPower < 50e3 && running(s) && o(s).rpm < 1530 && i(s).handle > 90),
      auto: async (api) => {
        await api.set('genField', 0);
        await api.until(() => o(api.sim).genPower < 50e3 && o(api.sim).rpm < 1525, 20);
        await api.wait(3);
      },
    },
    {
      text: 'Field ON again, and "Sticking governor" on under Faults',
      detail: 'The racks now follow the governor late. The speed hunts a little.',
      controls: ['genField'],
      done: (s) => memory(s).tripped >= 0 || (s.faults.governor && i(s).genField > 0.5 && o(s).power > 0.85 * RATED_POWER),
      auto: async (api) => {
        await api.set('genField', 1);
        await api.until(() => o(api.sim).power > FULL, 40);
        api.sim.setFault('governor', true);
        await api.wait(4);
      },
    },
    {
      text: 'Generator field OFF once more',
      detail: 'The racks obey most of a second too late. That is enough: the overspeed trip shuts the fuel off, whatever the governor says.',
      controls: ['genField'],
      done: (s) => once(s, 'tripped', o(s).tripOverspeed > 0.5),
      auto: async (api) => {
        await api.set('genField', 0);
        await api.until(() => o(api.sim).tripOverspeed > 0.5, 20);
      },
    },
    {
      text: 'Let it run down; clear the fault, handle to idle, reset the trip',
      detail: 'The trip stays out until someone resets it at the engine: an engine that has oversped is not to be restarted without a look.',
      controls: ['handle', 'resetTrips'],
      done: (s) => memory(s).tripped >= 0 && !s.faults.governor && i(s).handle < 0.5 && o(s).tripOverspeed < 0.5,
      auto: async (api) => {
        await api.set('handle', 0);
        await api.until(() => o(api.sim).rpm < 200, 60);
        api.sim.setFault('governor', false);
        api.trigger('resetTrips');
        await api.wait(1);
      },
    },
  ],
};

const misfire: Checklist = {
  id: 'misfire',
  title: 'Find the dead cylinder',
  setsFault: true,
  description: 'One injector in eighteen stops delivering. The engine still makes its power and hardly sounds different; the exhaust temperatures say which cylinder it is.',
  steps: [
    {
      text: 'Handle at about 60 %, steady',
      controls: ['handle'],
      done: (s) => memory(s).cold >= 0 || (running(s) && Math.abs(i(s).handle - 60) <= 10 && Math.abs(o(s).rpm - o(s).speedRef) < 15 && o(s).genPower > 300e3),
      auto: async (api) => {
        await ready(api);
        await api.set('handle', 60, 4);
        await api.until(() => Math.abs(o(api.sim).rpm - 1140) < 12 && o(api.sim).genPower > 480e3, 60);
        await api.wait(6);
      },
    },
    {
      text: 'Conditions: switch on "Injector stuck shut"',
      detail: 'The governor holds the speed by giving the other seventeen a little more fuel. Listen for a slow beat in the drone: one stroke in eighteen is missing, once a turn.',
      done: (s) => s.faults.injector || memory(s).cold >= 0,
      auto: async (api) => {
        api.sim.setFault('injector', true);
      },
    },
    {
      text: 'Read the exhaust temperatures',
      detail: 'Seventeen bars stand together and one sinks: a cylinder that only compresses air and lets it out again.',
      done: (s) => once(s, 'cold', s.faults.injector && o(s).egtSpread > 90),
      auto: async (api) => {
        await api.until(() => o(api.sim).egtSpread > 90, 60);
        await api.wait(5);
      },
    },
    {
      text: 'Clear the fault, handle to idle',
      controls: ['handle'],
      done: (s) => memory(s).cold >= 0 && !s.faults.injector && i(s).handle < 0.5,
      auto: async (api) => {
        api.sim.setFault('injector', false);
        await api.set('handle', 0);
        await api.until(() => atIdle(api.sim), 30);
      },
    },
  ],
};

const express: Checklist = {
  id: 'express',
  title: 'An express out of London',
  description: 'A Class 55 with two engines like this one and eleven coaches: five hundred tonnes, from a stand to ninety miles an hour and to a stop again.',
  steps: [
    {
      text: 'Engine warm and idling; generator feeds TRAIN, train brake full, track level',
      controls: ['handle', 'load', 'brake', 'genField', 'gradient'],
      done: (s) => memory(s).sixty >= 0 || (running(s) && o(s).coolant > 60 && i(s).load > 0.5 && i(s).genField > 0.5 && i(s).brake > 0.9 && i(s).handle < 0.5 && Math.abs(i(s).gradient) < 0.5),
      auto: async (api) => {
        await ready(api);
        await api.set('handle', 0);
        await api.set('brake', 1);
        await api.set('load', 1);
        await api.set('coaches', 11);
        await api.set('gradient', 0);
        await api.set('haste', 10);
      },
    },
    {
      text: 'Brake off, handle to about 30 %, and then slowly on',
      detail: 'Standing motors take as much current as they are given: 2000 amperes at a hundred volts or so. That is a great pull for little power, and the driver opens up by the ammeter so that the wheels do not slip.',
      controls: ['brake', 'handle'],
      done: (s) => o(s).trainSpeed > 5 || memory(s).sixty >= 0,
      auto: async (api) => {
        await api.set('brake', 0);
        await api.set('handle', 30, 4);
        await api.until(() => o(api.sim).trainSpeed > 6, 40);
      },
    },
    {
      text: 'Handle to FULL, up to 60 mph',
      detail: 'The motors turn faster and push back a voltage of their own; the current falls and the voltage rises, while the power stays the same. At some 40 mph the generators give all the volts they can, and from there on the field of the motors is weakened. The pull falls as the speed rises: power is force times speed.',
      controls: ['handle'],
      done: (s) => once(s, 'sixty', o(s).trainSpeed > 60 * MPH),
      auto: async (api) => {
        await api.set('handle', 100, 4);
        await api.until(() => o(api.sim).trainSpeed > 60 * MPH, 120);
      },
    },
    {
      text: 'On to 90 mph',
      detail: 'Now the air takes nearly all of the pull and the last miles an hour come slowly. On the level it levels off near the hundred it is allowed.',
      controls: ['handle'],
      done: (s) => once(s, 'ninety', o(s).trainSpeed > 90 * MPH),
      auto: async (api) => {
        await api.until(() => o(api.sim).trainSpeed > 90 * MPH, 200);
        await api.wait(2);
      },
    },
    {
      text: 'Handle to IDLE, brake on, and stop',
      controls: ['handle', 'brake'],
      done: (s) => memory(s).ninety >= 0 && o(s).trainSpeed < 0.1 && i(s).handle < 0.5,
      auto: async (api) => {
        await api.set('handle', 0, 2);
        await api.wait(2);
        await api.set('brake', 0.6, 2);
        await api.until(() => o(api.sim).trainSpeed < 0.1, 60);
        await api.set('haste', 5);
      },
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shutdown',
  description: 'Take the load off, let the engine cool evenly for a few minutes, then cut the fuel. A diesel stops when it gets none; there is no ignition to switch off.',
  steps: [
    {
      text: 'Handle to IDLE, generator field OFF',
      controls: ['handle', 'genField'],
      done: (s) => i(s).handle < 0.5 && i(s).genField < 0.5,
      auto: async (api) => {
        await api.set('handle', 0);
        await api.set('genField', 0);
      },
    },
    {
      text: 'Idle until the exhaust is below 130 °C',
      detail: 'The air that the blower drives through cools the pistons and the ports from inside, the water cools the liners from outside. Not too long, though: the drum fills with oil meanwhile.',
      done: (s) => o(s).exhaustTemp < 130 || !running(s),
      auto: async (api) => {
        await api.until(() => o(api.sim).exhaustTemp < 130 || !running(api.sim), 240);
      },
    },
    {
      text: 'Press STOP',
      detail: 'The governor pulls the racks to no fuel. Without a flywheel the engine is at a stand in a second or two.',
      controls: ['stop'],
      done: (s) => o(s).rpm < 20,
      auto: async (api) => {
        api.trigger('stop');
        await api.until(() => o(api.sim).rpm < 5, 30);
      },
    },
    {
      text: 'Control and fuel pump OFF, battery switch OPEN',
      controls: ['fuelPump', 'battery'],
      done: (s) => i(s).fuelPump < 0.5 && i(s).battery < 0.5,
      auto: async (api) => {
        await api.set('fuelPump', 0);
        await api.set('battery', 0);
      },
    },
  ],
};

export const checklists: Checklist[] = [start, warmup, range, ports, smoke, drop, misfire, express, shutdown];
