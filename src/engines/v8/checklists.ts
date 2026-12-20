import type { Checklist, EngineSim, ScriptApi } from '../../core/types';
import { IDLE_RPM } from './params';

/**
 * Operating procedures and experiments for the V8 on its dynamometer. Each step
 * knows how to tell that it has been done and, for an automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

// things a check has to remember having seen; cleared when the bench is reset
const seen = { time: 0, top: false, peak: false, cut: false, knock: false, late: false, lug: false, code: false };
function memory(sim: EngineSim): typeof seen {
  if (sim.time < seen.time) {
    seen.top = seen.peak = seen.cut = seen.knock = seen.late = seen.lug = seen.code = false;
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
  description: 'From a cold, dead engine to a steady idle. The control unit does the work a choke and a careful right foot once did.',
  steps: [
    {
      text: 'Dynamometer FREE, pedal released',
      detail: 'Nothing loads the engine while it starts, and the control unit sets the throttle itself. (Pedal on the floor while cranking would tell it to inject no fuel at all: that is how a flooded engine is cleared.)',
      controls: ['dynoMode', 'throttle'],
      done: (s) => i(s).dynoMode === 0 && i(s).throttle < 0.02,
      auto: async (api) => {
        await api.set('throttle', 0, 0.3);
        await api.set('dynoMode', 0);
      },
    },
    {
      text: 'Key ON; wait for the rail pressure',
      detail: 'The control unit wakes up and runs the pump in the tank for two seconds. Watch the fuel reach the rail above the injectors: 4 bar.',
      controls: ['ignition'],
      done: (s) => i(s).ignition >= 1 && (o(s).fuelPressure > 3.4e5 || o(s).running > 0.5),
      auto: async (api) => {
        if (i(api.sim).ignition < 1) await api.set('ignition', 1);
        await api.until(() => o(api.sim).fuelPressure > 3.4e5, 6);
      },
    },
    {
      text: 'Key to START; release when it fires',
      detail: 'Every injector gives one shot as the starter first turns, so that no cylinder has to wait two turns for its fuel. After that each one is timed to its own intake stroke.',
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
      detail: 'Cold, the control unit holds a fast idle of about 1000 rpm with a rich mixture, because part of the fuel stays on the cold port walls. Both come down by themselves as the coolant warms.',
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
      detail: 'Once warm the oxygen sensors in the exhaust take over the mixture: lambda swings closely round 1.00, where the catalyst works. The thermostat begins to open near 86 °C.',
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
      detail: 'Full power is for a warm engine: cold oil is thick and cold metal has not yet grown to its running fits.',
      controls: ['warmup'],
      done: (s) => o(s).running > 0.5 && o(s).coolant > 80,
      auto: (api) => warm(api),
    },
    {
      text: 'Dynamometer to HOLD at 2000 rpm',
      detail: 'The dynamometer now keeps the speed whatever the pedal does. With the pedal released it has to drive the engine: negative torque.',
      controls: ['dynoMode', 'holdRpm'],
      done: (s) => i(s).dynoMode === 2 && (memory(s).top || Math.abs(i(s).holdRpm - 2000) <= 150),
      auto: async (api) => {
        await api.set('holdRpm', 2000);
        await api.set('dynoMode', 2);
        await api.wait(2);
      },
    },
    {
      text: 'Pedal to the floor',
      detail: 'The manifold fills to atmospheric pressure and the control unit richens the mixture to lambda 0.87: the extra fuel cools the charge and gives the most torque.',
      controls: ['throttle'],
      done: (s) => i(s).throttle > 0.95 || memory(s).top,
      auto: async (api) => {
        await api.set('throttle', 1, 0.8);
        await api.wait(2);
      },
    },
    {
      text: 'Raise the held speed step by step to 5900 rpm',
      detail: 'Torque climbs to about 585 N·m near 4000 rpm, where the cylinders fill best, then falls as the valves run out of time. Power, torque times speed, keeps rising to about 320 kW at 5900.',
      controls: ['holdRpm'],
      done: (s) => {
        const m = memory(s);
        if (i(s).dynoMode === 2 && i(s).throttle > 0.95 && o(s).rpm > 3800 && o(s).rpm < 4700 && o(s).torque > 520) m.peak = true;
        if (i(s).dynoMode === 2 && i(s).throttle > 0.95 && o(s).rpm > 5750 && o(s).power > 280e3) m.top = true;
        return m.top && m.peak;
      },
      auto: async (api) => {
        for (let rpm = 2500; rpm <= 5900; rpm += rpm < 5500 ? 500 : 400) {
          await api.set('holdRpm', rpm, 0.8);
          await api.wait(1.8);
        }
        await api.wait(1.5);
      },
    },
    {
      text: 'Release the pedal: over-run',
      detail: 'The dynamometer is still holding the speed, so it now drives the engine. FUEL CUT lights: the injectors are off and fuel flow is zero, as when coasting downhill in gear.',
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
      detail: 'Below about 1250 rpm the fuel would come back by itself, in time for the engine to catch its idle.',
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

const lug: Checklist = {
  id: 'lug',
  title: 'Load and stall',
  description: 'Drive the engine against the brake, lug it down, and find out what stalls it.',
  steps: [
    {
      text: 'Engine warm and idling, dynamometer to BRAKE with the lever at OFF',
      controls: ['dynoMode', 'brake', 'warmup'],
      done: (s) => (o(s).running > 0.5 && o(s).coolant > 80 && i(s).dynoMode === 1) || memory(s).lug,
      auto: async (api) => {
        await warm(api);
        await api.set('throttle', 0, 0.3);
        await api.set('brake', 0, 0.3);
        await api.set('dynoMode', 1);
      },
    },
    {
      text: 'Pedal to 30 %, and as the engine picks up, brake load to 40 %',
      detail: 'Pedal first: a load this size at idle would stop the engine at once. It then speeds up until its torque equals the load, about 280 N·m. Like a car on a hill, the speed is whatever balances the two.',
      controls: ['throttle', 'brake'],
      done: (s) => (i(s).brake > 0.33 && i(s).throttle > 0.24 && o(s).rpm > 1800 && Math.abs(o(s).torque - o(s).dynoTorque) < 25) || memory(s).lug,
      auto: async (api) => {
        await api.set('throttle', 0.3, 0.5);
        await api.set('brake', 0.4, 0.8);
        await api.wait(6);
      },
    },
    {
      text: 'More brake, to 60 %: the engine lugs down',
      detail: 'The speed falls and the manifold pressure climbs towards atmospheric: at low speed even this small throttle opening fills the cylinders, so the engine now gives nearly all the torque it has. There is little left in hand.',
      controls: ['brake'],
      done: (s) => {
        const m = memory(s);
        if (i(s).brake > 0.55 && o(s).rpm < 3200 && o(s).map > 80e3 && o(s).running > 0.5) m.lug = true;
        return m.lug;
      },
      auto: async (api) => {
        await api.set('brake', 0.6, 2);
        await api.until(() => o(api.sim).rpm < 3200 && o(api.sim).map > 80e3, 12);
        await api.wait(4);
      },
    },
    {
      text: 'Brake to 80 %: stall',
      detail: 'Now the load is more than the engine can give at this pedal position, at any speed. It slows, and the slower it turns the less it can do about it. (Flooring the pedal in time would have saved it: at full throttle there is over 500 N·m.)',
      controls: ['brake'],
      done: (s) => memory(s).lug && o(s).running < 0.5 && o(s).rpm < 50,
      auto: async (api) => {
        await api.set('brake', 0.8, 1.5);
        await api.until(() => o(api.sim).rpm < 20, 15);
      },
    },
    {
      text: 'Pedal released, brake OFF, dynamometer FREE',
      detail: 'The engine is ready to be started again.',
      controls: ['throttle', 'brake', 'dynoMode'],
      done: (s) => i(s).brake < 0.02 && i(s).dynoMode === 0 && i(s).throttle < 0.02,
      auto: async (api) => {
        await api.set('throttle', 0, 0.3);
        await api.set('brake', 0, 0.4);
        await api.set('dynoMode', 0);
      },
    },
  ],
};

const knock: Checklist = {
  id: 'knock',
  title: 'Spark timing and knock',
  description: 'Move the spark by hand at full load and see why the control unit puts it where it does.',
  steps: [
    {
      text: 'Engine warm, dynamometer to HOLD at 2500 rpm, pedal to the floor',
      controls: ['dynoMode', 'holdRpm', 'throttle', 'warmup'],
      done: (s) => o(s).running > 0.5 && i(s).dynoMode === 2 && Math.abs(i(s).holdRpm - 2500) <= 300 && i(s).throttle > 0.95,
      auto: async (api) => {
        await warm(api);
        await api.set('sparkTrim', 0);
        await api.set('holdRpm', 2500);
        await api.set('dynoMode', 2);
        await api.wait(1.5);
        await api.set('throttle', 1, 0.8);
        await api.wait(4);
      },
    },
    {
      text: 'Spark trim to −15°: note the torque and the exhaust temperature',
      detail: 'Lit this late, the charge is still burning as the piston goes down: less of its heat becomes work and more leaves through the exhaust valve. Torque drops and the exhaust gas gets hotter.',
      controls: ['sparkTrim'],
      done: (s) => {
        const m = memory(s);
        if (i(s).sparkTrim <= -12 && i(s).throttle > 0.95 && o(s).rpm > 1500) m.late = true;
        return m.late;
      },
      auto: async (api) => {
        await api.set('sparkTrim', -15, 1.5);
        await api.wait(5);
      },
    },
    {
      text: 'Spark trim up to +15°, a few degrees at a time, until KNOCK lights',
      detail: 'Earlier spark means higher pressure and temperature while the flame is still crossing the chamber. Past a point the last of the mixture goes off by itself before the flame reaches it: detonation. The knock sensor hears it and the control unit takes advance away again, so the trim gains nothing.',
      controls: ['sparkTrim'],
      done: (s) => {
        const m = memory(s);
        if (i(s).sparkTrim >= 6 && o(s).knockRetard > 1.5) m.knock = true;
        return m.knock;
      },
      auto: async (api) => {
        for (const trim of [-8, 0, 5, 10, 15]) {
          await api.set('sparkTrim', trim, 0.8);
          await api.wait(2.5);
          if (o(api.sim).knockRetard > 3) break;
        }
        await api.until(() => o(api.sim).knockRetard > 1.5, 8);
        await api.wait(2);
      },
    },
    {
      text: 'Spark trim back to 0, release the pedal, dynamometer FREE',
      controls: ['sparkTrim', 'throttle', 'dynoMode'],
      done: (s) => i(s).sparkTrim === 0 && i(s).throttle < 0.02 && i(s).dynoMode === 0,
      auto: async (api) => {
        await api.set('sparkTrim', 0, 0.6);
        await api.set('throttle', 0, 0.4);
        await api.wait(1.5);
        await api.set('holdRpm', 1500, 1.5);
        await api.set('dynoMode', 0);
        await api.wait(2);
      },
    },
  ],
};

const misfire: Checklist = {
  id: 'misfire',
  title: 'Find the dead cylinder',
  description: 'A coil fails. Read the signs the way a mechanic would.',
  steps: [
    {
      text: 'Engine warm and idling',
      controls: ['warmup'],
      done: (s) => o(s).running > 0.5 && o(s).coolant > 80,
      auto: (api) => warm(api),
    },
    {
      text: 'Switch on the fault "Dead ignition coil"',
      detail: 'In the Faults tab. One of the eight coils stops making its spark.',
      done: (s) => !!s.faults.deadCoil || memory(s).code,
      auto: async (api) => {
        api.sim.setFault('deadCoil', true);
        await api.wait(1);
      },
    },
    {
      text: 'Wait for CHECK ENGINE and read the code',
      detail: 'The control unit times every power stroke by the crankshaft: one that fails to speed the crank up is a misfire. The stroke display shows which cylinder stays dark, and the idle has a limp in it that you can hear.',
      done: (s) => {
        const m = memory(s);
        if (o(s).mil > 0.5 && !!s.faults.deadCoil) m.code = true;
        return m.code;
      },
      auto: async (api) => {
        await api.until(() => o(api.sim).mil > 0.5, 15);
        await api.wait(3);
      },
    },
    {
      text: 'Compare the two banks: exhaust temperature and fuel trim',
      detail: 'The dead cylinder pumps its air and fuel straight into the left exhaust. That bank runs cooler, and its oxygen sensor, seeing all that unburned oxygen, reports "lean": the fuel trim of the left bank climbs, which only makes its three good cylinders rich.',
      done: (s) => memory(s).code && o(s).trimL > 0.08 && o(s).egtL < o(s).egtR - 30,
      auto: async (api) => {
        await api.until(() => o(api.sim).trimL > 0.08 && o(api.sim).egtL < o(api.sim).egtR - 30, 40);
        await api.wait(3);
      },
    },
    {
      text: 'Repair: switch the fault off',
      detail: 'The cylinder fires again at once. The code stays stored, and the light stays on, until the ignition is next switched off.',
      done: (s) => memory(s).code && !s.faults.deadCoil,
      auto: async (api) => {
        api.sim.setFault('deadCoil', false);
        await api.wait(4);
      },
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shutdown',
  description: 'Take the load off, let the engine settle, switch off.',
  steps: [
    {
      text: 'Pedal released, brake OFF, dynamometer FREE',
      controls: ['throttle', 'brake', 'dynoMode'],
      done: (s) => i(s).throttle < 0.02 && i(s).dynoMode === 0 && i(s).brake < 0.02,
      auto: async (api) => {
        await api.set('throttle', 0, 0.4);
        await api.set('brake', 0, 0.3);
        if (i(api.sim).dynoMode === 2 && o(api.sim).rpm > 2200) await api.set('holdRpm', 2000, 2);
        await api.set('dynoMode', 0);
        await api.set('sparkTrim', 0);
        await api.set('fuelTrim', 0);
      },
    },
    {
      text: 'Let it idle for a moment',
      detail: 'After hard running the exhaust valves and manifolds are far hotter than the coolant. A short idle lets the coolant and the oil carry that heat away evenly.',
      done: (s) => o(s).running < 0.5 || o(s).rpm < 1000,
      auto: async (api) => {
        await api.until(() => o(api.sim).rpm < 1000 || o(api.sim).running < 0.5, 10);
        await api.wait(2);
      },
    },
    {
      text: 'Key OFF',
      detail: 'The injectors and the coils lose their power and the engine stops within a turn or two. (The fan may run on for a while on a hot engine.)',
      controls: ['ignition'],
      done: (s) => i(s).ignition === 0 && o(s).rpm < 20,
      auto: async (api) => {
        await api.set('ignition', 0);
        await api.until(() => o(api.sim).rpm < 5, 8);
      },
    },
  ],
};

export const checklists: Checklist[] = [start, warmup, pull, lug, knock, misfire, shutdown];
