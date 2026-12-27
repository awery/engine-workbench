import { checkMemory } from '../../core/memory';
import type { Checklist, EngineSim, ScriptApi } from '../../core/types';
import { IDLE_RPM, NOTCH_RPM } from './params';

/**
 * Operating procedures and experiments for the locomotive diesel. Each step
 * knows how to tell that it has been done and, for an automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

// things a check has to remember having seen; cleared when a run starts and when the bench is reset
const memory = checkMemory(() => ({ top: false, held: false, clean: false, smoked: false, late: false, early: false, tripped: false, cold: false }));

const running = (s: EngineSim) => o(s).running > 0.5;
const atIdle = (s: EngineSim) => running(s) && Math.abs(o(s).rpm - IDLE_RPM) < 30;

/** Bring the water up to working temperature with the thermal speed turned up. */
async function warm(api: ScriptApi, target = 72): Promise<void> {
  if (o(api.sim).coolant >= target) return;
  const before = i(api.sim).warmup;
  await api.set('warmup', 30);
  await api.until(() => o(api.sim).coolant >= target || !running(api.sim), 900);
  await api.set('warmup', before);
}

const tripped = (s: EngineSim): boolean => o(s).tripOverspeed + o(s).tripOil > 0.5;

/** A trip is reset at the engine, and not while it still turns fast. */
async function clearTrips(api: ScriptApi): Promise<void> {
  if (!tripped(api.sim)) return;
  await api.until(() => o(api.sim).rpm < 5, 60);
  api.trigger('resetTrips');
}

/** Start the engine if it is not running, the short way. */
async function ensureRunning(api: ScriptApi): Promise<void> {
  const s = api.sim;
  if (running(s)) return;
  await clearTrips(api);
  await api.set('throttle', 0);
  await api.set('genField', 0);
  await api.set('battery', 1);
  await api.set('fuelPump', 1);
  await api.set('start', 1);
  await api.until(() => o(s).oilPressure > 0.9e5 && o(s).fuelPressure > 2e5, 12);
  await api.set('start', 2);
  await api.until(() => o(s).rpm > 320 && o(s).fireRate > 0.5, 40);
  await api.set('start', 0);
  await api.until(() => atIdle(s), 20);
}

/** Running, warm, switches set for load, at idle. */
async function ready(api: ScriptApi): Promise<void> {
  await ensureRunning(api);
  await warm(api);
  await api.set('limiter', 1);
  await api.set('timing', 0);
  await api.set('engineRun', 1);
  await api.set('genField', 1);
}

const start: Checklist = {
  id: 'start',
  title: 'Start',
  description: 'From a cold, dead engine to a steady idle. There is no spark and no choke: the fuel lights when the air in the cylinders is squeezed hot enough.',
  steps: [
    {
      text: 'Throttle at IDLE, generator field OFF',
      detail: 'Nothing loads the engine while it starts.',
      controls: ['throttle', 'genField'],
      done: (s) => i(s).throttle < 0.5 && i(s).genField < 0.5,
      auto: async (api) => {
        await api.set('throttle', 0);
        await api.set('genField', 0);
      },
    },
    {
      text: 'Battery switch CLOSED, control and fuel pump ON, no trip set',
      detail: 'If a trip has stopped the engine, let it come to rest and press "Reset trips". The electric pump brings fuel from the tank to the twelve injection pumps. Watch the fuel pressure come up to about 2.8 bar.',
      controls: ['battery', 'fuelPump', 'resetTrips'],
      done: (s) => i(s).battery >= 0.5 && i(s).fuelPump >= 0.5 && !tripped(s) && (o(s).fuelPressure > 2.2e5 || running(s)),
      auto: async (api) => {
        await clearTrips(api);
        await api.set('battery', 1);
        await api.set('fuelPump', 1);
        await api.until(() => o(api.sim).fuelPressure > 2.2e5, 8);
      },
    },
    {
      text: 'Hold the start switch at PRIME until the oil pressure shows',
      detail: 'A stopped engine has no oil in its bearings: the oil pump is driven by the crankshaft. A small electric pump fills the oil ways first, and the starting motors are locked out until it has.',
      controls: ['start'],
      done: (s) => o(s).oilPressure > 0.9e5 || o(s).rpm > 60,
      auto: async (api) => {
        await api.set('start', 1);
        await api.until(() => o(api.sim).oilPressure > 0.9e5, 12);
      },
    },
    {
      text: 'Start switch to START; release when the engine fires',
      detail: 'The starting motors turn the engine at about a hundred revolutions a minute. Each compression heats the air to several hundred degrees; when that is enough, the injected fuel lights by itself. A cold engine takes a few turns, with white smoke from the fuel that did not light.',
      controls: ['start'],
      done: (s) => running(s) && i(s).start === 0,
      auto: async (api) => {
        await api.set('start', 2);
        await api.until(() => o(api.sim).rpm > 320 && o(api.sim).fireRate > 0.5, 40);
        await api.set('start', 0);
      },
    },
    {
      text: `Oil pressure up, idling at ${IDLE_RPM} rpm`,
      detail: 'The governor now holds the idle speed by itself, moving the fuel racks. Cold oil is thick: the pressure is high and so is the fuel needed just to turn the engine.',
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
  description: 'Four tonnes of iron, a thousand litres of oil and several hundred of water have to come up to temperature before the engine is asked for power.',
  steps: [
    { text: 'Engine idling', controls: ['start'], done: (s) => running(s), auto: (api) => ensureRunning(api) },
    {
      text: 'Warm the water to 72 °C',
      detail: 'Use "Thermal speed" under Conditions to shorten the wait. Until the thermostat opens near 71 °C the water goes round the engine only, so that it keeps its heat; the radiator fans stay off.',
      controls: ['warmup'],
      done: (s) => running(s) && o(s).coolant >= 72,
      auto: (api) => warm(api),
    },
    {
      text: 'Engine run ON, generator field ON',
      detail: 'The engine may now be loaded. Compare the fuel rack with what it was when cold: thin oil takes far less fuel to shear.',
      controls: ['engineRun', 'genField'],
      done: (s) => running(s) && i(s).engineRun >= 0.5 && i(s).genField >= 0.5,
      auto: async (api) => {
        await api.set('engineRun', 1);
        await api.set('genField', 1);
      },
    },
  ],
};

const notches: Checklist = {
  id: 'notches',
  title: 'Through the notches',
  description: 'The driver has eight notches, not an accelerator. Each asks for a speed and a share of the output; governor and load regulator do the rest.',
  steps: [
    {
      text: 'Engine warm, engine run and generator field ON',
      controls: ['engineRun', 'genField'],
      done: (s) => running(s) && o(s).coolant > 68 && i(s).engineRun >= 0.5 && i(s).genField >= 0.5,
      auto: (api) => ready(api),
    },
    {
      text: 'Notch 1 to notch 4, a few seconds in each',
      detail: 'The speed climbs in steps and the alternator takes more at each. There is hardly any boost yet: at low power the exhaust has too little energy to spin the turbocharger up, and the air excess shrinks.',
      controls: ['throttle'],
      done: (s) => i(s).throttle >= 4 && o(s).rpm > NOTCH_RPM[4] - 20,
      auto: async (api) => {
        for (let n = 1; n <= 4; n++) {
          await api.set('throttle', n);
          await api.until(() => Math.abs(o(api.sim).rpm - NOTCH_RPM[n]) < 10, 25);
          await api.wait(4);
        }
      },
    },
    {
      text: 'On to notch 8: full output',
      detail: 'From here the turbocharger feeds on its own work: more fuel, hotter exhaust, more boost, room for more fuel. At notch 8 the engine gives 2400 kW at 1050 rpm with more than two bar of boost and twice the air the fuel needs.',
      controls: ['throttle'],
      done: (s) => {
        const m = memory(s);
        if (i(s).throttle >= 8 && o(s).rpm > NOTCH_RPM[8] - 15 && o(s).altPower > 2.1e6) m.top = true;
        return m.top;
      },
      auto: async (api) => {
        for (let n = 5; n <= 8; n++) {
          await api.set('throttle', n);
          await api.until(() => Math.abs(o(api.sim).rpm - NOTCH_RPM[n]) < 10, 30);
          await api.wait(5);
        }
        await api.until(() => o(api.sim).altPower > 2.1e6, 30);
        await api.wait(6);
      },
    },
    {
      text: 'Back to idle',
      detail: 'Coming down, the load goes first and the speed follows. Let the engine idle a while before stopping it: the turbocharger is still very hot.',
      controls: ['throttle'],
      done: (s) => memory(s).top && i(s).throttle < 0.5 && atIdle(s),
      auto: async (api) => {
        await api.set('throttle', 0);
        await api.until(() => atIdle(api.sim), 40);
      },
    },
  ],
};

const lag: Checklist = {
  id: 'lag',
  title: 'Turbo lag and smoke',
  description: 'Fuel can be had at once; air has to wait for the turbocharger. Slam the throttle open with the fuel limiter on, then with it off.',
  steps: [
    {
      text: 'Engine warm and idling, fuel limiter ON',
      controls: ['limiter', 'throttle'],
      done: (s) => atIdle(s) && o(s).coolant > 68 && i(s).limiter >= 0.5 && i(s).throttle < 0.5 && i(s).genField >= 0.5,
      auto: async (api) => {
        await ready(api);
        await api.set('throttle', 0);
        await api.until(() => atIdle(api.sim), 40);
      },
    },
    {
      text: 'Throttle straight to notch 8',
      detail: 'FUEL LIMIT comes on: the rack rides the limit, which rises only as fast as the boost. The engine takes a quarter of a minute to reach full output, and stays clean.',
      controls: ['throttle'],
      done: (s) => {
        const m = memory(s);
        if (i(s).limiter >= 0.5 && i(s).throttle >= 8 && o(s).altPower > 2.0e6) m.clean = true;
        return m.clean;
      },
      auto: async (api) => {
        await api.set('throttle', 8);
        await api.until(() => o(api.sim).altPower > 2.0e6, 60);
        await api.wait(4);
      },
    },
    {
      text: 'Back to idle, then fuel limiter OFF',
      detail: 'The governor may now give all the fuel it likes, whatever the air.',
      controls: ['throttle', 'limiter'],
      done: (s) => memory(s).clean && i(s).limiter < 0.5 && (atIdle(s) || memory(s).smoked),
      auto: async (api) => {
        await api.set('throttle', 0);
        await api.until(() => atIdle(api.sim), 40);
        await api.wait(6);
        await api.set('limiter', 0);
      },
    },
    {
      text: 'Throttle straight to notch 8 again',
      detail: 'The rack goes to its stop at once. For some seconds there is more fuel than air to burn it: lambda falls toward 1, the stack pours black smoke and the turbine inlet runs hot. The engine does pick up sooner, which is why the limiter is a compromise.',
      controls: ['throttle'],
      done: (s) => {
        const m = memory(s);
        if (i(s).limiter < 0.5 && o(s).smoke > 0.35) m.smoked = true;
        return m.smoked && o(s).altPower > 2.0e6;
      },
      auto: async (api) => {
        await api.set('throttle', 8);
        await api.until(() => o(api.sim).altPower > 2.0e6, 60);
        await api.wait(3);
      },
    },
    {
      text: 'Idle, fuel limiter back ON',
      controls: ['throttle', 'limiter'],
      done: (s) => memory(s).smoked && i(s).limiter >= 0.5 && i(s).throttle < 0.5,
      auto: async (api) => {
        await api.set('throttle', 0);
        await api.set('limiter', 1);
        await api.until(() => atIdle(api.sim), 40);
      },
    },
  ],
};

const timing: Checklist = {
  id: 'timing',
  title: 'Injection timing',
  description: 'When the fuel goes in decides where in the stroke it burns, and with that the peak pressure, the economy and how much heat is left for the turbocharger.',
  steps: [
    {
      text: 'Notch 6, steady',
      controls: ['throttle'],
      done: (s) => running(s) && i(s).throttle === 6 && Math.abs(o(s).rpm - NOTCH_RPM[6]) < 12 && o(s).altPower > 1.2e6,
      auto: async (api) => {
        await ready(api);
        await api.set('throttle', 6);
        await api.until(() => Math.abs(o(api.sim).rpm - NOTCH_RPM[6]) < 10 && o(api.sim).altPower > 1.35e6, 90);
        await api.wait(10);
      },
    },
    {
      text: 'Retard the injection by 8°',
      detail: 'The fuel now burns after the piston has started down. Peak pressure falls by some twenty bar, but the heat is released too late to be turned into work. More of it leaves with the exhaust: the turbocharger speeds up, the boost rises, and each kilowatt-hour costs more fuel.',
      controls: ['timing'],
      done: (s) => {
        const m = memory(s);
        if (i(s).timing <= -8 && running(s)) m.late = true;
        return m.late;
      },
      auto: async (api) => {
        await api.set('timing', -8, 2);
        await api.wait(12);
      },
    },
    {
      text: 'Advance it to 8° early',
      detail: 'Now most of the fuel burns near top dead centre. The peak pressure climbs by twenty-five bar and the knock gets harder, for hardly any gain in fuel: the standard timing is already close to the best, and what lies beyond it is only load on the bearings and the head studs.',
      controls: ['timing'],
      done: (s) => {
        const m = memory(s);
        if (i(s).timing >= 8 && running(s)) m.early = true;
        return m.early;
      },
      auto: async (api) => {
        await api.set('timing', 8, 3);
        await api.wait(12);
      },
    },
    {
      text: 'Timing back to standard, throttle to idle',
      controls: ['timing', 'throttle'],
      done: (s) => memory(s).late && memory(s).early && i(s).timing === 0 && i(s).throttle < 0.5,
      auto: async (api) => {
        await api.set('timing', 0, 1.5);
        await api.set('throttle', 0);
        await api.until(() => atIdle(api.sim), 40);
      },
    },
  ],
};

const overspeed: Checklist = {
  id: 'overspeed',
  title: 'Overspeed trip',
  setsFault: true,
  description: 'A diesel that loses its load with the fuel still on runs away. Make the fuel racks stick, drop the load, and let the trip do its work.',
  steps: [
    {
      text: 'Notch 8, full load',
      controls: ['throttle'],
      done: (s) => (running(s) && i(s).throttle >= 8 && o(s).altPower > 2.0e6) || memory(s).tripped,
      auto: async (api) => {
        await ready(api);
        await api.set('throttle', 8);
        await api.until(() => o(api.sim).altPower > 2.1e6, 90);
        await api.wait(4);
      },
    },
    {
      text: 'Conditions: switch on "Sticking fuel rack"',
      detail: 'The racks now follow the governor late. Under a steady load nobody would notice.',
      done: (s) => s.faults.rack || memory(s).tripped,
      auto: async (api) => {
        api.sim.setFault('rack', true);
        await api.wait(3);
      },
    },
    {
      text: 'Generator field OFF',
      detail: 'Two megawatts of load vanish in an instant. The governor calls for no fuel, the racks do not obey in time, and the engine accelerates until the overspeed trip, a spring-loaded weight on the camshaft, shuts the fuel off whatever the governor says.',
      controls: ['genField'],
      done: (s) => {
        const m = memory(s);
        if (o(s).tripOverspeed > 0.5) m.tripped = true;
        return m.tripped;
      },
      auto: async (api) => {
        await api.set('genField', 0);
        await api.until(() => o(api.sim).tripOverspeed > 0.5, 20);
      },
    },
    {
      text: 'Let it run down; clear the fault, throttle to idle, reset the trip',
      detail: 'The trip stays out until someone resets it at the engine: an engine that has oversped is not to be restarted from the cab without a look.',
      controls: ['throttle', 'resetTrips'],
      done: (s) => memory(s).tripped && !s.faults.rack && i(s).throttle < 0.5 && o(s).tripOverspeed < 0.5,
      auto: async (api) => {
        await api.set('throttle', 0);
        await api.until(() => o(api.sim).rpm < 200, 60);
        api.sim.setFault('rack', false);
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
  description: 'One injector in twelve stops delivering. The engine still runs and still makes its power; the exhaust temperatures say which cylinder it is.',
  steps: [
    {
      text: 'Notch 4, steady',
      controls: ['throttle'],
      done: (s) => (running(s) && i(s).throttle === 4 && Math.abs(o(s).rpm - NOTCH_RPM[4]) < 12) || memory(s).cold,
      auto: async (api) => {
        await ready(api);
        await api.set('throttle', 4);
        await api.until(() => Math.abs(o(api.sim).rpm - NOTCH_RPM[4]) < 10 && o(api.sim).altPower > 6.5e5, 90);
        await api.wait(8);
      },
    },
    {
      text: 'Conditions: switch on "Injector stuck shut"',
      detail: 'Note the fuel rack before and after: the governor holds the speed by giving the other eleven more fuel.',
      done: (s) => s.faults.injector || memory(s).cold,
      auto: async (api) => {
        api.sim.setFault('injector', true);
      },
    },
    {
      text: 'Read the exhaust temperatures',
      detail: 'Eleven bars stand together and one sinks: a cylinder that only compresses air and lets it out again. This is how a dead or weak cylinder is found on any large engine.',
      done: (s) => {
        const m = memory(s);
        if (s.faults.injector && o(s).egtSpread > 150) m.cold = true;
        return m.cold;
      },
      auto: async (api) => {
        await api.until(() => o(api.sim).egtSpread > 150, 60);
        await api.wait(5);
      },
    },
    {
      text: 'Clear the fault, throttle to idle',
      controls: ['throttle'],
      done: (s) => memory(s).cold && !s.faults.injector && i(s).throttle < 0.5,
      auto: async (api) => {
        api.sim.setFault('injector', false);
        await api.set('throttle', 0);
        await api.until(() => atIdle(api.sim), 40);
      },
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shutdown',
  description: 'Take the load off, let the turbocharger cool, then cut the fuel. A diesel stops when it gets no fuel; there is no ignition to switch off.',
  steps: [
    {
      text: 'Throttle to IDLE, generator field OFF',
      controls: ['throttle', 'genField'],
      done: (s) => i(s).throttle < 0.5 && i(s).genField < 0.5,
      auto: async (api) => {
        await api.set('throttle', 0);
        await api.set('genField', 0);
        await api.set('engineRun', 0);
      },
    },
    {
      text: 'Idle until the turbine inlet is below 300 °C',
      detail: 'The turbocharger has been running at over twenty thousand revolutions a minute in gas at five hundred degrees, and its bearings are cooled by the engine oil. Stop the engine hot and that oil cooks in them.',
      done: (s) => o(s).turbineInlet < 300 || !running(s),
      auto: async (api) => {
        await api.until(() => o(api.sim).turbineInlet < 300 || !running(api.sim), 240);
      },
    },
    {
      text: 'Press STOP',
      detail: 'The governor pulls the racks to no fuel. Compression stops the engine within a couple of turns.',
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

export const checklists: Checklist[] = [start, warmup, notches, lag, timing, overspeed, misfire, shutdown];
