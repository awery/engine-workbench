import type { Checklist, EngineSim, ScriptApi } from '../../core/types';
import { IDLE_RPM } from './params';

/**
 * Operating procedures and experiments for the turbocharged four on its
 * dynamometer. Each step knows how to tell that it has been done and, for an
 * automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

// things a check has to remember having seen; cleared when the bench is reset
const seen = { time: 0, top: false, peak: false, cut: false, spooled: false, spoolTime: 0, fast: false, retard: 0, advance: 0, mapTq: 0, moving: false, second: false, hundred: false, dv: false };
function memory(sim: EngineSim): typeof seen {
  if (sim.time < seen.time) {
    seen.top = seen.peak = seen.cut = seen.spooled = seen.fast = seen.moving = seen.second = seen.hundred = seen.dv = false;
    seen.spoolTime = seen.retard = seen.advance = seen.mapTq = 0;
  }
  seen.time = sim.time;
  return seen;
}

/** Bring the coolant up to working temperature with the thermal speed turned up. */
async function warm(api: ScriptApi, target = 82): Promise<void> {
  if (o(api.sim).coolant >= target) return;
  const before = i(api.sim).warmup;
  await api.set('warmup', 30);
  await api.until(() => o(api.sim).coolant >= target || o(api.sim).running < 0.5, 600);
  await api.set('warmup', before);
}

const start: Checklist = {
  id: 'start',
  title: 'Start',
  description: 'From a cold, dead engine to a steady idle.',
  steps: [
    {
      text: 'Dynamometer FREE, pedals released',
      detail: 'Nothing loads the engine while it starts. (Pedal on the floor while cranking would tell the control unit to inject no fuel at all: that is how a flooded engine is cleared.)',
      controls: ['dynoMode', 'throttle', 'clutch'],
      done: (s) => i(s).dynoMode === 0 && i(s).throttle < 0.02,
      auto: async (api) => {
        await api.set('throttle', 0, 0.3);
        await api.set('clutch', 0, 0.3);
        await api.set('dynoMode', 0);
      },
    },
    {
      text: 'Key ON; wait for the fuel pressure',
      detail: 'The control unit wakes up and runs the pump in the tank for two seconds: 5 bar. The rail above the injectors needs far more than that; its pump is driven by a camshaft, so it can only build pressure once the engine turns.',
      controls: ['ignition'],
      done: (s) => i(s).ignition >= 1 && (o(s).fuelPressure > 4.2e5 || o(s).running > 0.5),
      auto: async (api) => {
        if (i(api.sim).ignition < 1) await api.set('ignition', 1);
        await api.until(() => o(api.sim).fuelPressure > 4.2e5, 6);
      },
    },
    {
      text: 'Key to START; release when it fires',
      detail: 'Watch the rail pressure climb in the first turns of the crankshaft. The first cylinder to reach its intake stroke gets its fuel sprayed straight in, and the engine catches within a turn or two.',
      controls: ['ignition'],
      done: (s) => o(s).running > 0.5 && i(s).ignition === 1,
      auto: async (api) => {
        await api.set('ignition', 2);
        await api.until(() => o(api.sim).rpm > 450 && o(api.sim).fireRate > 0.5, 12);
        await api.set('ignition', 1);
        await api.wait(1.5);
      },
    },
    {
      text: 'Oil pressure up, idle settling',
      detail: 'Cold, the control unit holds a fast idle with extra fuel, because part of what it sprays lands on cold metal and never burns. The intake camshaft stays locked at its retarded stop until the oil pressure can move it.',
      done: (s) => o(s).running > 0.5 && o(s).oilPressure > 1.5e5 && o(s).rpm < o(s).idleTarget + 150,
      auto: async (api) => {
        await api.until(() => o(api.sim).oilPressure > 1.5e5 && o(api.sim).rpm < o(api.sim).idleTarget + 150, 15);
      },
    },
  ],
};

const warmup: Checklist = {
  id: 'warmup',
  title: 'Warm-up',
  description: 'What changes between a cold engine and a warm one.',
  steps: [
    {
      text: 'Engine idling',
      controls: ['ignition'],
      done: (s) => o(s).running > 0.5,
    },
    {
      text: 'Warm the coolant to 82 °C',
      detail: 'Use "Thermal speed" under Conditions to shorten the wait. Watch the idle speed and the fuel flow fall, and the thermostat stay shut so that the engine keeps its heat.',
      controls: ['warmup'],
      done: (s) => o(s).running > 0.5 && o(s).coolant >= 82,
      auto: (api) => warm(api),
    },
    {
      text: `CLOSED LOOP on, idle near ${IDLE_RPM} rpm`,
      detail: 'Once warm the oxygen sensor ahead of the catalyst takes over the mixture: lambda swings closely round 1.00, where the catalyst works. The thermostat begins to open near 88 °C.',
      done: (s) => o(s).closedLoop > 0.5 && o(s).rpm < IDLE_RPM + 90 && o(s).rpm > IDLE_RPM - 90,
      auto: async (api) => {
        await api.until(() => o(api.sim).closedLoop > 0.5 && o(api.sim).rpm < IDLE_RPM + 90, 30);
      },
    },
  ],
};

const pull: Checklist = {
  id: 'pull',
  title: 'Power run',
  description: 'Trace the torque curve: the dynamometer holds each speed while the engine gives all it has.',
  steps: [
    {
      text: 'Engine warm: coolant above 80 °C',
      detail: 'The control unit holds back the boost until the engine is warm.',
      controls: ['warmup'],
      done: (s) => o(s).running > 0.5 && o(s).coolant > 80,
      auto: (api) => warm(api),
    },
    {
      text: 'Dynamometer to HOLD at 1500 rpm',
      detail: 'The dynamometer now keeps the speed whatever the pedal does. With the pedal released it has to drive the engine: negative torque.',
      controls: ['dynoMode', 'holdRpm'],
      done: (s) => i(s).dynoMode === 2 && (memory(s).top || Math.abs(i(s).holdRpm - 1500) <= 150),
      auto: async (api) => {
        await api.set('holdRpm', 1500);
        await api.set('dynoMode', 2);
        await api.wait(2);
      },
    },
    {
      text: 'Pedal to the floor',
      detail: 'The throttle opens fully in the first part of the pedal\'s travel; the rest asks for boost. The control unit closes the wastegate and the turbocharger winds up: at 1500 rpm there is barely enough exhaust to drive it.',
      controls: ['throttle'],
      done: (s) => i(s).throttle > 0.95 || memory(s).top,
      auto: async (api) => {
        await api.set('throttle', 1, 0.8);
        await api.wait(4);
      },
    },
    {
      text: 'Raise the held speed step by step to 6000 rpm',
      detail: 'From about 2000 rpm the full boost is there and the torque stays near 390 N·m to 4000 rpm: the flat plateau of a turbocharged engine. Above that the control unit takes boost away, to spare the turbocharger and keep the exhaust cool, and power levels off near 180 kW.',
      controls: ['holdRpm'],
      done: (s) => {
        const m = memory(s);
        if (i(s).dynoMode === 2 && i(s).throttle > 0.95 && o(s).rpm > 2500 && o(s).rpm < 4200 && o(s).torque > 340) m.peak = true;
        if (i(s).dynoMode === 2 && i(s).throttle > 0.95 && o(s).rpm > 5800 && o(s).power > 155e3) m.top = true;
        return m.top && m.peak;
      },
      auto: async (api) => {
        for (let rpm = 2000; rpm <= 6000; rpm += 500) {
          await api.set('holdRpm', rpm, 0.8);
          await api.wait(2);
        }
        await api.wait(1.5);
      },
    },
    {
      text: 'Release the pedal: over-run',
      detail: 'The diverter valve opens so that the trapped boost can go round the compressor again. The dynamometer is still holding the speed, so it now drives the engine: FUEL CUT lights, as when coasting downhill in gear.',
      controls: ['throttle'],
      done: (s) => {
        const m = memory(s);
        if (i(s).throttle < 0.02 && o(s).dfco > 0.5) m.cut = true;
        return m.cut;
      },
      auto: async (api) => {
        await api.set('throttle', 0, 0.4);
        await api.until(() => o(api.sim).dfco > 0.5, 5);
        await api.wait(1.5);
      },
    },
    {
      text: 'Held speed down to 2000 rpm, then dynamometer FREE',
      detail: 'Below about 1250 rpm the fuel comes back by itself, in time for the engine to catch its idle.',
      controls: ['holdRpm', 'dynoMode'],
      done: (s) => i(s).dynoMode === 0 && o(s).rpm < 1200 && i(s).throttle < 0.02,
      auto: async (api) => {
        await api.set('holdRpm', 2000, 2.5);
        await api.wait(1);
        await api.set('dynoMode', 0);
        await api.until(() => o(api.sim).rpm < 1000, 8);
        await api.wait(1.5);
      },
    },
  ],
};

const lag: Checklist = {
  id: 'lag',
  title: 'Turbo lag',
  description: 'Boost is not instant: the turbocharger has to be spun up by the exhaust before it can blow. How long that takes depends on how much exhaust there is.',
  steps: [
    {
      text: 'Engine warm; HOLD at 1800 rpm, pedal at a quarter',
      detail: 'A gentle cruise: the throttle is mostly shut, the wastegate stands open and the turbocharger idles along at a fraction of its speed.',
      controls: ['dynoMode', 'holdRpm', 'throttle', 'warmup'],
      done: (s) => (o(s).running > 0.5 && o(s).coolant > 80 && i(s).dynoMode === 2 && Math.abs(o(s).rpm - 1800) < 200 && i(s).throttle > 0.15 && i(s).throttle < 0.35) || memory(s).spooled,
      auto: async (api) => {
        await warm(api);
        await api.set('holdRpm', 1800);
        await api.set('dynoMode', 2);
        await api.set('throttle', 0.25, 0.5);
        await api.wait(4);
      },
    },
    {
      text: 'Floor the pedal and watch the turbocharger speed',
      detail: 'The torque jumps at once to what the engine can do without boost, then climbs as the turbocharger winds up from about 40 000 to 150 000 rpm. Full boost takes well over a second at this speed.',
      controls: ['throttle'],
      done: (s) => {
        const m = memory(s);
        if (i(s).throttle > 0.95 && o(s).map > 200e3 && o(s).rpm < 2100) m.spooled = true;
        return m.spooled;
      },
      auto: async (api) => {
        await api.set('throttle', 1, 0.15);
        await api.until(() => o(api.sim).map > 205e3, 6);
        await api.wait(1);
      },
    },
    {
      text: 'Release the pedal and listen',
      detail: 'The throttle slams shut on a pipe full of boost. The diverter valve opens and lets the charge go round the compressor again with a hiss, so that it does not beat back through the wheel.',
      controls: ['throttle'],
      done: (s) => {
        const m = memory(s);
        if (o(s).diverter > 0.5) m.dv = true;
        return m.dv && i(s).throttle < 0.05 && o(s).map < 120e3;
      },
      auto: async (api) => {
        await api.set('throttle', 0, 0.1);
        await api.until(() => o(api.sim).map < 110e3, 4);
        await api.wait(1.5);
      },
    },
    {
      text: 'Now the same at 3500 rpm',
      detail: 'Pedal at a quarter, then to the floor. With twice the exhaust flowing the turbocharger is already spinning faster and spools in about half a second: lag is a low-speed problem.',
      controls: ['holdRpm', 'throttle'],
      done: (s) => {
        const m = memory(s);
        if (i(s).throttle > 0.95 && o(s).map > 195e3 && o(s).rpm > 3200) m.fast = true;
        return m.fast;
      },
      auto: async (api) => {
        await api.set('holdRpm', 3500, 1);
        await api.set('throttle', 0.3, 0.3);
        await api.wait(4);
        await api.set('throttle', 1, 0.15);
        await api.until(() => o(api.sim).map > 200e3, 4);
        await api.wait(1.5);
        await api.set('throttle', 0, 0.3);
        await api.wait(2);
      },
    },
  ],
};

const cam: Checklist = {
  id: 'cam',
  title: 'Cam timing',
  description: 'Why the intake camshaft is turned against its sprocket: the best moment to close the intake valves depends on the speed.',
  steps: [
    {
      text: 'Engine warm; HOLD at 1500 rpm, pedal to the floor',
      detail: 'Low speed and full load: the control unit has the intake cam well advanced. Note the torque.',
      controls: ['dynoMode', 'holdRpm', 'throttle', 'warmup'],
      done: (s) => {
        const m = memory(s);
        const ok = o(s).running > 0.5 && i(s).dynoMode === 2 && Math.abs(o(s).rpm - 1500) < 150 && i(s).throttle > 0.95 && i(s).camMode === 0 && o(s).camPhase > 25;
        if (ok) m.mapTq = Math.max(m.mapTq, o(s).torque);
        return (ok && o(s).map > 170e3) || m.retard > 0;
      },
      auto: async (api) => {
        await warm(api);
        await api.set('camMode', 0);
        await api.set('holdRpm', 1500);
        await api.set('dynoMode', 2);
        await api.set('throttle', 1, 0.5);
        await api.until(() => o(api.sim).map > 180e3, 8);
        await api.wait(3);
      },
    },
    {
      text: 'Intake cam to RETARD',
      detail: 'The intake valves now close 50° later, well after the piston has started back up: it pushes part of the charge back into the manifold before they shut. Less air is trapped, less exhaust drives the turbocharger, and the torque falls by a quarter.',
      controls: ['camMode'],
      done: (s) => {
        const m = memory(s);
        if (i(s).camMode === 1 && o(s).camPhase < 3 && Math.abs(o(s).rpm - 1500) < 150 && i(s).throttle > 0.95) m.retard = Math.max(m.retard, 1);
        return m.retard > 0 && o(s).torque < m.mapTq - 30;
      },
      auto: async (api) => {
        await api.set('camMode', 1);
        await api.wait(5);
      },
    },
    {
      text: 'Back to MAP; pedal released, dynamometer FREE',
      detail: 'The engine returns to its idle, where the control unit keeps the cam retarded on purpose.',
      controls: ['camMode', 'throttle', 'dynoMode'],
      done: (s) => i(s).camMode === 0 && i(s).dynoMode === 0 && i(s).throttle < 0.02 && o(s).rpm < 1000,
      auto: async (api) => {
        await api.set('camMode', 0);
        await api.set('throttle', 0, 0.3);
        await api.set('dynoMode', 0);
        await api.until(() => o(api.sim).rpm < 950, 8);
        await api.wait(2);
      },
    },
    {
      text: 'At idle, intake cam to ADVANCE',
      detail: 'Now both valves are open together for a long time around top centre, and the manifold vacuum draws exhaust back into the cylinder. The idle stumbles and misfires on a charge that is half burned gas. This is why the cam is retarded at idle.',
      controls: ['camMode'],
      done: (s) => {
        const m = memory(s);
        if (i(s).camMode === 2 && o(s).camPhase > 30 && o(s).rpm < 1300) m.advance = Math.max(m.advance, 1);
        return m.advance > 0 && (o(s).weakest < 0.8 || o(s).running < 0.5);
      },
      auto: async (api) => {
        await api.set('camMode', 2);
        await api.until(() => o(api.sim).weakest < 0.8 || o(api.sim).running < 0.5, 6);
        await api.wait(1);
      },
    },
    {
      text: 'Back to MAP',
      controls: ['camMode'],
      done: (s) => i(s).camMode === 0,
      auto: async (api) => {
        await api.set('camMode', 0);
        await api.wait(2);
      },
    },
  ],
};

const road: Checklist = {
  id: 'road',
  title: 'Pull away',
  description: 'The dynamometer plays the part of a 1450 kg car. Move off from rest with the clutch, then go up through the gears.',
  steps: [
    {
      text: 'Engine warm and idling; dynamometer to ROAD',
      detail: 'The car stands still, in neutral.',
      controls: ['dynoMode', 'warmup'],
      done: (s) => (o(s).running > 0.5 && o(s).coolant > 60 && i(s).dynoMode === 3) || memory(s).moving,
      auto: async (api) => {
        await warm(api, 60);
        await api.set('throttle', 0, 0.3);
        await api.set('dynoMode', 3);
        await api.wait(1);
      },
    },
    {
      text: 'Clutch pressed, first gear',
      detail: 'With the clutch pressed the gearbox is free of the engine, and the synchromesh can bring the gear to the speed of the shaft before it meshes.',
      controls: ['clutch', 'gear'],
      done: (s) => (i(s).clutch > 0.85 && o(s).gear === 1) || memory(s).moving,
      auto: async (api) => {
        await api.set('clutch', 1, 0.4);
        await api.wait(0.3);
        await api.set('gear', 1);
        await api.wait(0.5);
      },
    },
    {
      text: 'A little pedal, then let the clutch up slowly',
      detail: 'About 1500 rpm. As the clutch bites the engine speed sags: the clutch is slipping, passing torque by friction and heating up. Once the two sides turn together it can come up the rest of the way.',
      controls: ['throttle', 'clutch'],
      done: (s) => {
        const m = memory(s);
        if (o(s).speed > 3 && i(s).clutch < 0.2 && o(s).running > 0.5) m.moving = true;
        return m.moving;
      },
      auto: async (api) => {
        await api.set('throttle', 0.16, 0.3);
        await api.wait(0.6);
        await api.set('clutch', 0.55, 0.5);
        await api.set('clutch', 0.3, 1.2);
        await api.set('clutch', 0, 0.5);
        await api.wait(1);
      },
    },
    {
      text: 'Accelerate, and change up through the gears',
      detail: 'Pedal down; near 5500 rpm, pedal up, clutch pressed, next gear, clutch up, pedal down. Each gear asks less of the engine for the same speed of the car. The 0 to 100 km/h time appears under Clutch and road.',
      controls: ['throttle', 'clutch', 'gear'],
      done: (s) => {
        const m = memory(s);
        if (o(s).gear >= 2) m.second = true;
        if (o(s).speed > 100 / 3.6) m.hundred = true;
        return m.second && m.hundred;
      },
      auto: async (api) => {
        await api.set('throttle', 1, 0.3);
        for (let g = 2; g <= 4 && o(api.sim).speed < 100 / 3.6; g++) {
          await api.until(() => o(api.sim).rpm > 5600 || o(api.sim).speed > 100 / 3.6, 15);
          if (o(api.sim).speed > 100 / 3.6) break;
          await api.set('throttle', 0, 0.1);
          await api.set('clutch', 1, 0.15);
          await api.set('gear', g);
          await api.set('clutch', 0, 0.3);
          await api.set('throttle', 1, 0.2);
        }
        await api.until(() => o(api.sim).speed > 100 / 3.6, 15);
        await api.wait(0.5);
      },
    },
    {
      text: 'Pedal up, brake to a stop with the clutch pressed, neutral',
      detail: 'On the over-run the fuel is cut while the car drives the engine. Press the clutch before the engine speed falls to idle, or the car stalls it.',
      controls: ['throttle', 'brake', 'clutch', 'gear'],
      done: (s) => o(s).speed < 0.5 && o(s).gear === 0 && o(s).running > 0.5,
      auto: async (api) => {
        await api.set('throttle', 0, 0.3);
        await api.set('brake', 0.6, 0.5);
        await api.until(() => o(api.sim).rpm < 1500 || o(api.sim).speed < 3, 15);
        await api.set('clutch', 1, 0.2);
        await api.until(() => o(api.sim).speed < 0.3, 15);
        await api.set('gear', 0);
        await api.set('clutch', 0, 0.4);
        await api.set('brake', 0, 0.3);
        await api.wait(1);
      },
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shutdown',
  description: 'Stop the engine, and spare the turbocharger.',
  steps: [
    {
      text: 'Pedal released, dynamometer FREE, clutch up, neutral',
      controls: ['throttle', 'dynoMode', 'clutch', 'gear'],
      done: (s) => i(s).throttle < 0.02 && i(s).dynoMode === 0 && i(s).clutch < 0.2,
      auto: async (api) => {
        await api.set('throttle', 0, 0.4);
        await api.set('gear', 0);
        await api.set('dynoMode', 0);
        await api.set('clutch', 0, 0.3);
        await api.set('brake', 0, 0.3);
        await api.wait(1);
      },
    },
    {
      text: 'Let it idle until the turbocharger has cooled',
      detail: 'After hard running the turbine housing glows. The bearing is cooled by the engine\'s oil, which stops with the engine: let it idle until the turbine is below about 500 °C, or the oil left in the bearing cooks.',
      done: (s) => o(s).turbineTemp < 500 || o(s).running < 0.5,
      auto: async (api) => {
        const before = i(api.sim).warmup;
        await api.set('warmup', 30);
        await api.until(() => o(api.sim).turbineTemp < 480, 120);
        await api.set('warmup', before);
      },
    },
    {
      text: 'Key OFF',
      detail: 'The control unit stops the injectors and the coils at once. The rail keeps much of its pressure for a while.',
      controls: ['ignition'],
      done: (s) => i(s).ignition === 0 && o(s).rpm < 30,
      auto: async (api) => {
        await api.set('ignition', 0);
        await api.until(() => o(api.sim).rpm < 30, 10);
      },
    },
  ],
};

export const checklists: Checklist[] = [start, warmup, pull, lag, cam, road, shutdown];
