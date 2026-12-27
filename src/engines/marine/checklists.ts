import { checkMemory } from '../../core/memory';
import type { Checklist, EngineSim, ScriptApi } from '../../core/types';
import { LEAK_CYL, LEVER_STOP, RATED_RPM, TELEGRAPH } from './params';

/**
 * Operating procedures and experiments for the marine diesel. Each step
 * knows how to tell that it has been done and, for an automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

const DEAD_SLOW = TELEGRAPH[0].rpm;
const HALF = TELEGRAPH[2].rpm;
const FULL = TELEGRAPH[3].rpm;

// things a check has to remember having seen; cleared when a run starts and when the bench is reset
const memory = checkMemory(() => ({ air: false, limited: false, astern: false, braked: false, stopped: false, starved: false, late: false, early: false, heavy: false, leak: false, sea: false }));

const running = (s: EngineSim) => o(s).running > 0.5;
const ahead = (s: EngineSim) => running(s) && o(s).rpm > 10;
const steadyAt = (s: EngineSim, rpm: number, tol = 3) => running(s) && Math.abs(Math.abs(o(s).rpm) - rpm) < tol;

/** Bring the jacket water up to temperature with the thermal speed turned up. */
async function warm(api: ScriptApi, target = 55): Promise<void> {
  if (o(api.sim).coolant >= target) return;
  const before = i(api.sim).warmup;
  await api.set('warmup', 30);
  await api.until(() => o(api.sim).coolant >= target, 600);
  await api.set('warmup', before);
}

/** Everything a start needs, without the start. */
async function prepare(api: ScriptApi): Promise<void> {
  const s = api.sim;
  if (i(s).lever >= LEVER_STOP && !running(s)) await api.set('lever', 0);
  if (o(s).tripOverspeed > 0.5 || o(s).tripOil > 0.5) {
    await api.set('lever', 0);
    await api.set('oilPump', 1);
    api.trigger('resetTrips');
  }
  await api.set('oilPump', 1);
  await api.set('waterPump', 1);
  await api.set('preheat', 1);
  await api.set('fuelPump', 1);
  if (i(s).blowers < 0.5) await api.set('blowers', 1);
  await api.set('turningGear', 0);
  await api.set('airValve', 1);
  await api.until(() => o(s).oilPressure > 2e5 && o(s).fuelPressure > 6e5, 15);
}

/** Start in the direction the handle is set to and settle at dead slow. */
async function startOnAir(api: ScriptApi, rpm = DEAD_SLOW): Promise<void> {
  const s = api.sim;
  await api.until(() => o(s).reversing < 0.5, 8);
  await api.set('lever', rpm);
  await api.set('start', 1);
  await api.until(() => running(s) && o(s).wrongWay < 0.5 && o(s).rpmAbs > 18, 20);
  await api.set('start', 0);
  await api.until(() => steadyAt(s, rpm, 4), 30);
}

/** Running ahead, warm, at dead slow or faster. */
async function ensureAhead(api: ScriptApi): Promise<void> {
  const s = api.sim;
  if (ahead(s)) return;
  await prepare(api);
  await warm(api);
  if (o(s).rpmAbs > 3 || i(s).direction > 0.5) {
    await api.set('lever', 0);
    await api.set('direction', 0);
    await api.until(() => o(s).rpmAbs < 25, 240);
  }
  await startOnAir(api);
}

/** At sea speed with the ship up to speed, everything as built. */
async function atSea(api: ScriptApi): Promise<void> {
  const s = api.sim;
  await ensureAhead(api);
  await api.set('limiters', 1);
  await api.set('timing', 0);
  await api.set('lever', RATED_RPM);
  const before = i(s).shipRate;
  await api.set('shipRate', 30);
  await api.until(() => steadyAt(s, RATED_RPM, 2) && o(s).knots > 13.8 && o(s).limited === 0, 400);
  await api.set('shipRate', before);
  await api.wait(4);
}

const start: Checklist = {
  id: 'start',
  title: 'Prepare and start',
  description: 'From a cold engine in port to dead slow ahead. Nothing on this engine drives its own pumps, and nothing cranks it: it is blown round by compressed air until the fuel lights.',
  steps: [
    {
      text: 'Lubricating oil pump ON',
      detail: 'Oil must be at the bearings and crossheads before the shaft moves at all. The engine shuts itself down if it ever turns without oil pressure.',
      controls: ['oilPump'],
      done: (s) => i(s).oilPump >= 0.5 && o(s).oilPressure > 2e5,
      auto: async (api) => {
        if (i(api.sim).lever >= LEVER_STOP && !running(api.sim)) await api.set('lever', 0);
        await api.set('oilPump', 1);
        if (o(api.sim).tripOverspeed > 0.5 || o(api.sim).tripOil > 0.5) api.trigger('resetTrips');
        await api.until(() => o(api.sim).oilPressure > 2e5, 12);
      },
    },
    {
      text: 'Jacket water pump and preheater ON; warm the jackets to 55 °C',
      detail: 'Use "Thermal speed" under Conditions to shorten the wait. The liners are thick cast iron with fire on one side: started cold they wear quickly and can crack. A ship in port keeps its main engine warm for exactly this reason.',
      controls: ['waterPump', 'preheat', 'warmup'],
      done: (s) => i(s).waterPump >= 0.5 && (o(s).coolant >= 55 || running(s)),
      auto: async (api) => {
        await api.set('waterPump', 1);
        await api.set('preheat', 1);
        await warm(api);
      },
    },
    {
      text: 'Fuel pumps ON, auxiliary blowers to AUTO',
      detail: 'A two-stroke has no suction stroke: air only gets into its cylinders if something blows it in. At speed that is the turbocharger; until then, two electric blowers.',
      controls: ['fuelPump', 'blowers'],
      done: (s) => i(s).fuelPump >= 0.5 && i(s).blowers >= 0.5 && (o(s).fuelPressure > 6e5 || running(s)),
      auto: async (api) => {
        await api.set('fuelPump', 1);
        if (i(api.sim).blowers < 0.5) await api.set('blowers', 1);
        await api.until(() => o(api.sim).fuelPressure > 6e5, 10);
      },
    },
    {
      text: 'Turning gear OUT, main starting air valve OPEN',
      detail: 'The turning gear is locked into the flywheel while the engine is worked on, and a start with it engaged would wreck it: so it blocks the starting air.',
      controls: ['turningGear', 'airValve'],
      done: (s) => i(s).turningGear < 0.5 && i(s).airValve >= 0.5,
      auto: async (api) => {
        await api.set('turningGear', 0);
        await api.set('airValve', 1);
      },
    },
    {
      text: `Direction AHEAD, speed lever to dead slow (${DEAD_SLOW} rpm)`,
      controls: ['direction', 'lever'],
      done: (s) => (i(s).direction < 0.5 && i(s).lever >= LEVER_STOP && i(s).lever <= 60) || ahead(s),
      auto: async (api) => {
        await api.set('direction', 0);
        await api.until(() => o(api.sim).reversing < 0.5, 8);
        await api.set('lever', DEAD_SLOW);
      },
    },
    {
      text: 'Hold START until the engine fires, then let go',
      detail: 'Air at 30 bar is let into each cylinder in turn while its piston is on the way down, and the engine is turning within a second. At about eight revolutions a minute the fuel pumps start to inject; the air shuts off by itself. Watch the bottle pressure: every start costs about a bar.',
      controls: ['start'],
      done: (s) => ahead(s) && i(s).start < 0.5,
      auto: async (api) => {
        await api.set('start', 1);
        await api.until(() => ahead(api.sim) && o(api.sim).rpmAbs > 18, 20);
        await api.set('start', 0);
      },
    },
    {
      text: `Steady at dead slow`,
      detail: 'About thirty revolutions a minute: each cylinder fires once every two seconds. The ship is starting to move.',
      done: (s) => ahead(s) && steadyAt(s, i(s).lever, 4),
      auto: async (api) => {
        await api.until(() => steadyAt(api.sim, i(api.sim).lever, 4), 30);
      },
    },
  ],
};

/** The ship moves as fast as the engine at full speed can drive her. */
const atSeaSpeed = (s: EngineSim): boolean => steadyAt(s, RATED_RPM, 2) && o(s).knots > 14;

const seaSpeed: Checklist = {
  id: 'seaSpeed',
  title: 'Up to sea speed',
  description: 'From dead slow to full power. The engine could be at full speed in seconds; the ship takes minutes, and until she moves the propeller is too heavy to turn fast.',
  steps: [
    { text: 'Engine running ahead', controls: ['start'], done: (s) => ahead(s), auto: (api) => ensureAhead(api) },
    {
      text: `Speed lever to half ahead (${HALF} rpm)`,
      detail: 'Watch the fuel index against its limit. With the ship barely moving, the water stands still in front of the propeller and every turn takes nearly twice the torque it will take at sea.',
      controls: ['lever'],
      done: (s) => ahead(s) && i(s).lever >= HALF - 5,
      auto: async (api) => {
        await api.set('limiters', 1);
        await api.set('lever', HALF);
        await api.until(() => o(api.sim).rpm > HALF - 12, 120);
      },
    },
    {
      text: 'Jacket preheater OFF',
      detail: 'At dead slow the engine makes too little heat to keep its own jackets warm, so the preheater stayed on. From half ahead up it heats its water itself, and before long it will need the cooler instead. The preheater would cut out on its own thermostat anyway; switched off, it stays off.',
      controls: ['preheat'],
      done: (s) => i(s).preheat < 0.5,
      auto: (api) => api.set('preheat', 0),
    },
    {
      text: `Speed lever to sea speed (${RATED_RPM} rpm)`,
      detail: 'Now the engine waits for two things at once: the ship, and its own turbocharger. More fuel makes more exhaust, the turbine spins the compressor faster, the scavenge pressure rises, and only then does the limiter allow more fuel. Speed up "Ship response" under Conditions if you are in a hurry.',
      controls: ['lever', 'shipRate'],
      done: (s) => {
        const m = memory(s);
        if (o(s).limited > 0) m.limited = true;
        // a ship already at speed has nothing left to hold her engine back
        return ahead(s) && i(s).lever >= RATED_RPM - 2 && (m.limited || atSeaSpeed(s));
      },
      auto: async (api) => {
        await api.set('lever', RATED_RPM);
        await api.until(() => o(api.sim).limited > 0 || atSeaSpeed(api.sim), 60);
      },
    },
    {
      text: 'The auxiliary blowers stop by themselves',
      detail: 'Past about 0.65 bar of scavenge pressure the turbocharger needs no help.',
      done: (s) => ahead(s) && o(s).scavPressure > 0.7e5 && (o(s).blowers < 0.2 || i(s).blowers > 1.5),
      auto: async (api) => {
        const before = i(api.sim).shipRate;
        await api.set('shipRate', 30);
        await api.until(() => o(api.sim).scavPressure > 0.7e5 && o(api.sim).blowers < 0.2, 300);
        await api.set('shipRate', before);
      },
    },
    {
      text: `${RATED_RPM} rpm, the limiters off the index, the ship above 14 knots`,
      detail: 'About 9300 kW on one shaft, turning as slowly as a clock: 127 revolutions a minute, each cylinder giving nearly 1600 kW from a single firing every half second. Half the heat in the fuel reaches the propeller shaft; no other heat engine does better.',
      done: (s) => atSeaSpeed(s) && o(s).limited === 0,
      auto: async (api) => {
        const before = i(api.sim).shipRate;
        await api.set('shipRate', 30);
        await api.until(() => atSeaSpeed(api.sim) && o(api.sim).limited === 0, 400);
        await api.set('shipRate', before);
      },
    },
  ],
};

const astern: Checklist = {
  id: 'astern',
  title: 'Stop and go astern',
  description: 'The propeller is bolted to the crankshaft with nothing in between. To pull the ship backwards, the whole engine is stopped and started again the other way round.',
  steps: [
    { text: 'Engine running ahead at dead slow', controls: ['start'], done: (s) => ahead(s) || memory(s).stopped, auto: (api) => ensureAhead(api) },
    {
      text: 'Speed lever to STOP; wait for the shaft to stop',
      detail: 'No fuel, and the engine stops within a turn or two against its own compression: unless the ship has way on, when the water keeps turning the propeller and the engine with it.',
      controls: ['lever'],
      done: (s) => {
        const m = memory(s);
        if (i(s).lever < LEVER_STOP && o(s).rpmAbs < 3) m.stopped = true;
        return m.stopped;
      },
      auto: async (api) => {
        await api.set('lever', 0);
        const before = i(api.sim).shipRate;
        await api.set('shipRate', 30);
        await api.until(() => o(api.sim).rpmAbs < 3, 300);
        await api.set('shipRate', before);
      },
    },
    {
      text: 'Direction to ASTERN',
      detail: 'The fuel cams are turned a third of a turn on the camshaft, and the starting air distributor is set over likewise, so that fuel and air come at the right moment for the other direction. The exhaust cams stay as they are: their timing is almost the same either way round. Watch the REVERSING light.',
      controls: ['direction'],
      done: (s) => i(s).direction >= 0.5 && o(s).astern > 0.5 && o(s).reversing < 0.5,
      auto: async (api) => {
        await api.set('direction', 1);
        await api.until(() => o(api.sim).astern > 0.5 && o(api.sim).reversing < 0.5, 8);
      },
    },
    {
      text: `Lever to dead slow, hold START until it fires`,
      detail: 'The same compressed air, now admitted in the opposite firing order. The tachometer swings to the left.',
      controls: ['lever', 'start'],
      done: (s) => {
        const m = memory(s);
        if (running(s) && o(s).rpm < -15 && i(s).start < 0.5) m.astern = true;
        return m.astern;
      },
      auto: async (api) => {
        await startOnAir(api);
      },
    },
    {
      text: `Half astern (${HALF} rpm): the thrust is negative`,
      detail: 'Run backwards, the blades meet the water with their backs: the propeller makes about a fifth less thrust for the same torque.',
      controls: ['lever'],
      done: (s) => running(s) && o(s).rpm < -(HALF - 12) && o(s).thrust < -1e5,
      auto: async (api) => {
        await api.set('lever', HALF);
        await api.until(() => o(api.sim).rpm < -(HALF - 12) && o(api.sim).thrust < -1e5, 150);
        await api.wait(5);
      },
    },
    {
      text: 'Lever to STOP, direction back to AHEAD',
      controls: ['lever', 'direction'],
      done: (s) => i(s).lever < LEVER_STOP && i(s).direction < 0.5,
      auto: async (api) => {
        await api.set('lever', 0);
        await api.set('direction', 0);
      },
    },
  ],
};

const crash: Checklist = {
  id: 'crash',
  title: 'Crash stop',
  description: 'Full ahead to full astern, the hardest thing a ship asks of her engine. The ship weighs forty-five thousand tonnes and keeps the propeller turning ahead long after the fuel is off.',
  steps: [
    {
      text: 'At sea speed, above 14 knots',
      controls: ['lever'],
      done: (s) => (steadyAt(s, RATED_RPM, 3) && o(s).knots > 14) || memory(s).braked,
      auto: (api) => atSea(api),
    },
    {
      text: 'Speed lever to STOP, direction to ASTERN',
      detail: 'The fuel goes off, but the shaft does not stop: the ship drags the propeller through the water and the propeller turns the engine, like a windmill, at a third of its speed. The WRONG WAY light comes on. No fuel can be given while it turns ahead with the cams set astern.',
      controls: ['lever', 'direction'],
      done: (s) => (i(s).lever < LEVER_STOP && i(s).direction >= 0.5 && o(s).reversing < 0.5) || memory(s).braked,
      auto: async (api) => {
        await api.set('lever', 0);
        await api.set('direction', 1);
        await api.until(() => o(api.sim).reversing < 0.5 && o(api.sim).astern > 0.5, 10);
      },
    },
    {
      text: 'Wait until the shaft has slowed to 40 rpm',
      detail: 'Braking air only works against a slow engine: at speed the pistons would push most of it straight back into the pipe.',
      done: (s) => o(s).rpmAbs < 40 || memory(s).braked,
      auto: async (api) => {
        await api.until(() => o(api.sim).rpmAbs < 40, 240);
      },
    },
    {
      text: `Lever to half astern, hold START: the air brakes the engine, then starts it backwards`,
      detail: 'Set astern, the distributor lets air into cylinders whose pistons are still coming up. They are driven against 30 bar, stop within a turn, and go back down the other way. Then the fuel comes on.',
      controls: ['lever', 'start'],
      done: (s) => {
        const m = memory(s);
        if (running(s) && o(s).rpm < -15 && i(s).start < 0.5) m.braked = true;
        return m.braked;
      },
      auto: async (api) => {
        await api.set('lever', HALF);
        await api.set('start', 1);
        await api.until(() => running(api.sim) && o(api.sim).rpm < -18, 25);
        await api.set('start', 0);
      },
    },
    {
      text: `Full astern (${FULL} rpm) until the ship has stopped`,
      detail: 'The propeller turns astern in water still streaming past ahead: an enormous torque, and the limiter holds the engine well below the speed asked for. A real ship of this size travels about a mile before she stops.',
      controls: ['lever', 'shipRate'],
      done: (s) => memory(s).braked && o(s).knots < 0.5,
      auto: async (api) => {
        await api.set('lever', FULL);
        await api.until(() => o(api.sim).knots < 0.5, 600);
      },
    },
    {
      text: 'Lever to STOP',
      controls: ['lever'],
      done: (s) => memory(s).braked && i(s).lever < LEVER_STOP,
      auto: async (api) => {
        await api.set('lever', 0);
        await api.set('direction', 0);
      },
    },
  ],
};

const blowers: Checklist = {
  id: 'blowers',
  title: 'Experiment: no blowers',
  description: 'Why a two-stroke needs to be blown through, shown by taking the blowing away.',
  steps: [
    {
      text: 'Running ahead at dead slow, blowers on AUTO',
      controls: ['lever', 'blowers'],
      done: (s) => (ahead(s) && o(s).rpm < 50 && o(s).blowers > 0.5) || memory(s).starved,
      auto: async (api) => {
        await ensureAhead(api);
        await api.set('lever', DEAD_SLOW);
        await api.set('blowers', 1);
        await api.until(() => steadyAt(api.sim, DEAD_SLOW, 4) && o(api.sim).blowers > 0.8, 200);
        await api.wait(6);
      },
    },
    {
      text: 'Note "Scavenge over exhaust": a few hundredths of a bar',
      detail: 'That small difference is all that moves air through the cylinders. While the piston is at the bottom, air enters through the ports low in the liner, sweeps up the whole length of the cylinder, and pushes the burned gas out through the valve at the top.',
      done: (s) => (ahead(s) && o(s).scavDrop > 1500) || memory(s).starved,
      auto: async (api) => {
        await api.wait(4);
      },
    },
    {
      text: 'Auxiliary blowers OFF',
      detail: 'At this speed the turbocharger is barely turning. The difference falls to nothing: when the ports open, hardly anything comes in, and the cylinders keep most of their burned gas. Watch the air excess fall and the exhaust temperatures climb turn by turn. Left like this for a few minutes the fuel no longer finds enough air: the engine smokes and stalls.',
      controls: ['blowers'],
      done: (s) => {
        const m = memory(s);
        if (i(s).blowers < 0.5 && o(s).rpmAbs > 5 && o(s).scavDrop < 800 && o(s).blowers < 0.2) m.starved = true;
        return m.starved;
      },
      auto: async (api) => {
        await api.set('blowers', 0);
        await api.until(() => memory(api.sim).starved, 60);
        await api.wait(20);
      },
    },
    {
      text: 'Blowers back to AUTO',
      controls: ['blowers'],
      done: (s) => memory(s).starved && i(s).blowers >= 0.5,
      auto: async (api) => {
        await api.set('blowers', 1);
        await api.wait(8);
      },
    },
  ],
};

const moored: Checklist = {
  id: 'moored',
  title: 'Experiment: heavy propeller',
  description: 'A fixed propeller is matched to one ship at one speed. Tie the ship to the quay and ask for full speed.',
  steps: [
    {
      text: 'Conditions: "Moored to the quay" YES; engine running ahead',
      controls: ['moored'],
      done: (s) => (i(s).moored >= 0.5 && ahead(s)) || memory(s).heavy,
      auto: async (api) => {
        await api.set('moored', 1);
        await ensureAhead(api);
      },
    },
    {
      text: `Speed lever to sea speed (${RATED_RPM} rpm)`,
      detail: 'The engine never gets there. In water that is not moving, the blades bite at a much steeper angle: the propeller asks for full torque at about two thirds of full speed, and the limiters refuse to give more.',
      controls: ['lever'],
      done: (s) => {
        const m = memory(s);
        if (i(s).moored >= 0.5 && i(s).lever >= RATED_RPM - 2 && o(s).limited > 0 && o(s).rpm > 50 && o(s).rpm < 100) m.heavy = true;
        return m.heavy;
      },
      auto: async (api) => {
        await api.set('limiters', 1);
        await api.set('lever', RATED_RPM);
        await api.until(() => memory(api.sim).heavy, 120);
        await api.wait(25);
      },
    },
    {
      text: 'Read the thrust: the bollard pull',
      detail: 'This is how the pull of a tug is measured. Note the speed the engine is held at and the index against its limit.',
      done: (s) => memory(s).heavy && o(s).thrust > 3e5,
      auto: async (api) => {
        await api.wait(6);
      },
    },
    {
      text: 'Lever to dead slow, cast off ("Moored" NO)',
      controls: ['lever', 'moored'],
      done: (s) => memory(s).heavy && i(s).moored < 0.5 && i(s).lever <= 60,
      auto: async (api) => {
        await api.set('lever', DEAD_SLOW);
        await api.set('moored', 0);
      },
    },
  ],
};

const timing: Checklist = {
  id: 'timing',
  title: 'Experiment: injection timing',
  description: 'When the fuel goes in decides how high the pressure rises and how much of the heat becomes work. Watch the cylinder display: the pressure trace changes shape.',
  steps: [
    {
      text: 'At sea speed, timing as built',
      detail: 'Note the peak pressure and the fuel per kWh.',
      controls: ['lever', 'timing'],
      done: (s) => (steadyAt(s, RATED_RPM, 3) && o(s).knots > 13.5 && i(s).timing === 0) || memory(s).late,
      auto: async (api) => {
        await atSea(api);
        await api.wait(10);
      },
    },
    {
      text: 'Timing 5° later',
      detail: 'The fuel now burns while the piston is already on its way down. The peak pressure hardly rises above the compression pressure, the exhaust is hotter, and each kilowatt-hour takes more fuel: the governor raises the index to hold the speed.',
      controls: ['timing'],
      done: (s) => {
        const m = memory(s);
        if (i(s).timing <= -4 && running(s) && o(s).peakPressure > 0 && o(s).peakPressure < o(s).compressionPressure + 14e5) m.late = true;
        return m.late;
      },
      auto: async (api) => {
        await api.set('timing', -5);
        await api.until(() => memory(api.sim).late, 60);
        await api.wait(15);
      },
    },
    {
      text: 'Timing 5° earlier',
      detail: 'Now most of the fuel burns before and at top dead centre. The peak pressure goes up by fifty bar, and the fuel per kWh down. The limit is what the bearings, the cover studs and the piston rings will stand.',
      controls: ['timing'],
      done: (s) => {
        const m = memory(s);
        if (m.late && i(s).timing >= 4 && running(s) && o(s).peakPressure > o(s).compressionPressure + 55e5) m.early = true;
        return m.early;
      },
      auto: async (api) => {
        await api.set('timing', 5);
        await api.until(() => memory(api.sim).early, 60);
        await api.wait(15);
      },
    },
    {
      text: 'Timing back to 0°',
      controls: ['timing'],
      done: (s) => memory(s).early && i(s).timing === 0,
      auto: async (api) => {
        await api.set('timing', 0);
      },
    },
  ],
};

const leak: Checklist = {
  id: 'leak',
  title: 'Find the leaking valve',
  setsFault: true,
  description: 'One exhaust valve in six no longer seals. The engine still runs; the pressures inside the cylinders say which one it is.',
  steps: [
    {
      text: `Full ahead (${FULL} rpm), steady`,
      controls: ['lever'],
      done: (s) => (ahead(s) && steadyAt(s, FULL, 4)) || memory(s).leak,
      auto: async (api) => {
        await ensureAhead(api);
        await api.set('lever', FULL);
        const before = i(api.sim).shipRate;
        await api.set('shipRate', 30);
        await api.until(() => steadyAt(api.sim, FULL, 3) && o(api.sim).limited === 0, 400);
        await api.set('shipRate', before);
        await api.wait(8);
      },
    },
    {
      text: 'Conditions: switch on "Leaking exhaust valve"',
      done: (s) => s.faults.exhaustValve || memory(s).leak,
      auto: async (api) => {
        api.sim.setFault('exhaustValve', true);
      },
    },
    {
      text: 'Compare the six peak pressures and exhaust temperatures',
      detail: `Unit ${LEAK_CYL + 1} stands out twice: its peak pressure is the lowest, because part of its charge blows past the valve during compression, and its exhaust is the hottest, because burning gas escapes through the gap. Engineers take these "indicator cards" from every cylinder at regular intervals to catch exactly this.`,
      done: (s) => {
        const m = memory(s);
        if (s.faults.exhaustValve && running(s)) {
          const out = o(s);
          let others = 0;
          for (let k = 1; k <= 6; k++) if (k !== LEAK_CYL + 1) others += out[`pmax${k}`] / 5;
          if (out[`pmax${LEAK_CYL + 1}`] < 0.9 * others && out.egtSpread > 40) m.leak = true;
        }
        return m.leak;
      },
      auto: async (api) => {
        await api.until(() => memory(api.sim).leak, 90);
        await api.wait(8);
      },
    },
    {
      text: 'Clear the fault',
      done: (s) => memory(s).leak && !s.faults.exhaustValve,
      auto: async (api) => {
        api.sim.setFault('exhaustValve', false);
      },
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Finished with engines',
  description: 'Stop the engine and make it safe. The pumps go on running: the pistons and liners are still hot, and the next start may be an hour away.',
  steps: [
    {
      text: 'Speed lever to STOP',
      detail: 'A diesel stops when it gets no fuel. If the ship still has way on, the propeller goes on turning the engine for a while.',
      controls: ['lever'],
      done: (s) => i(s).lever < LEVER_STOP,
      auto: async (api) => {
        await api.set('lever', 0);
      },
    },
    {
      text: 'Wait for the shaft to stop',
      controls: ['shipRate'],
      done: (s) => o(s).rpmAbs < 1,
      auto: async (api) => {
        const before = i(api.sim).shipRate;
        await api.set('shipRate', 30);
        await api.until(() => o(api.sim).rpmAbs < 1, 900);
        await api.set('shipRate', before);
      },
    },
    {
      text: 'Main starting air valve SHUT, turning gear ENGAGED',
      detail: 'Nobody can now start the engine by accident, and the shaft cannot be turned by the tide on the propeller.',
      controls: ['airValve', 'turningGear'],
      done: (s) => i(s).airValve < 0.5 && i(s).turningGear >= 0.5,
      auto: async (api) => {
        await api.set('airValve', 0);
        await api.set('turningGear', 1);
      },
    },
    {
      text: 'Auxiliary blowers OFF, fuel pumps OFF, direction AHEAD',
      controls: ['blowers', 'fuelPump', 'direction'],
      done: (s) => i(s).blowers < 0.5 && i(s).fuelPump < 0.5 && i(s).direction < 0.5,
      auto: async (api) => {
        await api.set('blowers', 0);
        await api.set('fuelPump', 0);
        await api.set('direction', 0);
      },
    },
    {
      text: 'Leave the oil and water pumps running, preheater ON',
      detail: 'The oil carries the heat out of the piston crowns and the water out of the liners; stopped at once, both would boil where they stand. The preheater then keeps the engine warm for the next start.',
      controls: ['preheat'],
      done: (s) => i(s).preheat >= 0.5 && i(s).oilPump >= 0.5 && i(s).waterPump >= 0.5,
      auto: async (api) => {
        await api.set('oilPump', 1);
        await api.set('waterPump', 1);
        await api.set('preheat', 1);
      },
    },
  ],
};

export const checklists: Checklist[] = [start, seaSpeed, astern, crash, blowers, moored, timing, leak, shutdown];
