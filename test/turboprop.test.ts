import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists, nearestLimit } from '../src/engines/turboprop/checklists';
import { TurbopropSim } from '../src/engines/turboprop/sim';
import { ITT_LIMIT, ITT_START_LIMIT, NP_MAX, NP_OVERSPEED, PITCH, TORQUE_LIMIT } from '../src/engines/turboprop/spec';

/**
 * Behaviour of the turboprop as an operator meets it: the procedures work, the
 * limits bind where they should, the propeller governs, reverses and feathers,
 * and every fault shows its symptoms.
 * Set SIM_VERBOSE=1 to print the figures behind each check.
 */

vi.setConfig({ testTimeout: 60_000 });

const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};

const list = (id: string): Checklist => checklists.find((c) => c.id === id)!;

interface Watch {
  peakItt: number;
  peakNp: number;
  surges: number;
  lightoffs: number;
  messages: string[];
}

const watch = (): Watch => ({ peakItt: 0, peakNp: 0, surges: 0, lightoffs: 0, messages: [] });

/** Run for a while, keeping track of the extremes and of what the engine reported. */
function run(sim: TurbopropSim, seconds: number, w?: Watch): void {
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n; k++) {
    sim.step(0.01);
    for (const e of sim.drainEvents()) {
      if (!w) continue;
      if (e.kind === 'surge') w.surges++;
      if (e.kind === 'lightoff') w.lightoffs++;
      if (e.kind === 'message') w.messages.push((e as { text: string }).text);
    }
    if (w) {
      w.peakItt = Math.max(w.peakItt, sim.outputs.itt);
      w.peakNp = Math.max(w.peakNp, sim.outputs.propRpm);
    }
  }
}

function fresh(setup?: (sim: TurbopropSim) => void): TurbopropSim {
  const sim = new TurbopropSim();
  sim.setInput('warmup', 30);
  setup?.(sim);
  return sim;
}

/** An engine started by the book, idling with the propeller lever at maximum. */
async function running(setup?: (sim: TurbopropSim) => void): Promise<TurbopropSim> {
  const sim = fresh(setup);
  const failed = await runChecklistHeadless(sim, list('start'));
  expect(failed, 'start checklist').toBe(-1);
  expect(sim.outputs.running).toBe(1);
  return sim;
}

/** Start without the checklist, so the peaks can be watched. */
function manualStart(sim: TurbopropSim, w: Watch, fuelAt = 0.13, waitAtMost = 99): void {
  sim.setInput('master', 1);
  sim.setInput('boostPump', 1);
  run(sim, 1, w);
  sim.setInput('starter', 2);
  const t0 = sim.time;
  for (let k = 0; k < 3000 && sim.outputs.n < fuelAt && sim.time - t0 < waitAtMost; k++) run(sim, 0.01, w);
  sim.setInput('condition', 1);
  for (let k = 0; k < 6000 && sim.outputs.n < 0.5 && w.peakItt < ITT_START_LIMIT + 30; k++) run(sim, 0.01, w);
}

const summary = (sim: TurbopropSim) => {
  const o = sim.outputs;
  return `Ng ${(o.n * 100).toFixed(1)} % Np ${o.propRpm.toFixed(0)} pitch ${o.pitch.toFixed(1)}° Q ${o.torque.toFixed(0)} N·m P ${(o.shp / 1e3).toFixed(0)} kW ITT ${o.itt.toFixed(0)} °C fuel ${(o.fuelFlow * 1e3).toFixed(1)} g/s thrust ${o.thrust.toFixed(0)} N`;
};

describe('procedures', () => {
  test('a start by the book lights, stays inside the starting limit and settles at low idle', () => {
    const sim = fresh();
    const w = watch();
    manualStart(sim, w);
    sim.setInput('starter', 0);
    sim.setInput('generator', 1);
    run(sim, 20, w);
    note('start:', summary(sim), 'peak ITT', w.peakItt.toFixed(0));
    expect(w.lightoffs).toBe(1);
    expect(w.peakItt).toBeGreaterThan(600);
    expect(w.peakItt).toBeLessThan(ITT_START_LIMIT - 100);
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.n).toBeGreaterThan(0.5);
    expect(sim.outputs.n).toBeLessThan(0.54);
    expect(sim.outputs.turbineDamage).toBe(0);
    // the propeller lever is still at feather: the free turbine turns the propeller slowly, edge-on
    expect(sim.outputs.pitch).toBeGreaterThan(80);
    expect(sim.outputs.propRpm).toBeLessThan(500);
  });

  test('every procedure runs itself to the end', async () => {
    const sim = fresh();
    for (const id of ['start', 'limits', 'beta', 'feather']) {
      const failed = await runChecklistHeadless(sim, list(id));
      note(id, failed, summary(sim));
      expect(failed, id).toBe(-1);
    }
    sim.reset();
    sim.setInput('airspeed', 0);
    sim.setInput('altitude', 0);
    for (const id of ['start', 'shutdown', 'hotstart', 'motoring', 'start']) {
      const failed = await runChecklistHeadless(sim, list(id));
      note(id, failed, summary(sim));
      expect(failed, id).toBe(-1);
    }
  });

  test('maximum power: rated torque and power inside the temperature limit', async () => {
    const sim = await running();
    sim.setInput('power', 0.95);
    run(sim, 25);
    const o = sim.outputs;
    note('max:', summary(sim), `PR ${o.pr.toFixed(2)} W ${o.airFlow.toFixed(2)} kg/s jet ${o.jetThrust.toFixed(0)} N`);
    expect(o.propRpm).toBeGreaterThan(NP_MAX - 30);
    expect(o.propRpm).toBeLessThan(NP_MAX + 30);
    expect(o.shp).toBeGreaterThan(700e3);
    expect(o.shp).toBeLessThan(800e3);
    expect(o.torque).toBeGreaterThan(TORQUE_LIMIT * 0.94);
    expect(o.torque).toBeLessThan(TORQUE_LIMIT * 1.02);
    expect(o.itt).toBeLessThan(ITT_LIMIT);
    expect(o.itt).toBeGreaterThan(ITT_LIMIT - 80);
    expect(o.fuelFlow * 3600).toBeGreaterThan(240);
    expect(o.fuelFlow * 3600).toBeLessThan(300);
    expect(o.pr).toBeGreaterThan(7.2);
    expect(o.airFlow).toBeGreaterThan(3.3);
    // almost all the thrust comes from the propeller; the stacks add a few per cent
    expect(o.jetThrust).toBeGreaterThan(200);
    expect(o.jetThrust).toBeLessThan(0.06 * o.thrust);
    expect(o.thrust).toBeGreaterThan(12e3);
    expect(nearestLimit(sim).which).toBe('torque');
  });

  test('the propeller governor holds the speed the lever asks for', async () => {
    const sim = await running();
    sim.setInput('power', 0.7);
    run(sim, 15);
    const high = sim.outputs.propRpm;
    sim.setInput('propLever', 0.4);
    run(sim, 12);
    const low = sim.outputs.propRpm;
    note('governor:', high.toFixed(0), low.toFixed(0), sim.outputs.npRef.toFixed(0), sim.pitchMode);
    expect(Math.abs(high - NP_MAX)).toBeLessThan(25);
    expect(Math.abs(low - sim.outputs.npRef)).toBeLessThan(25);
    expect(low).toBeLessThan(high - 150);
    expect(sim.pitchMode).toBe('governor');
  });

  test('shutdown: feathered, then the flame goes out with the fuel and both shafts stop', async () => {
    const sim = await running();
    sim.setInput('propLever', 0);
    run(sim, 8);
    expect(sim.outputs.pitch).toBeGreaterThan(80);
    sim.setInput('condition', 0);
    run(sim, 2);
    expect(sim.outputs.lit).toBe(0);
    expect(sim.outputs.fuelFlow).toBe(0);
    run(sim, 90);
    expect(sim.outputs.n).toBeLessThan(0.01);
    expect(sim.outputs.propRpm).toBeLessThan(5);
  });
});

describe('the limits', () => {
  test('on a hot day the temperature binds before the torque', async () => {
    const sim = await running((s) => s.setInput('oat', 40));
    sim.setInput('power', 0.95);
    run(sim, 25);
    note('hot day:', summary(sim));
    expect(sim.outputs.itt).toBeGreaterThan(ITT_LIMIT);
    expect(sim.outputs.torque).toBeLessThan(TORQUE_LIMIT * 0.92);
    expect(nearestLimit(sim).which).toBe('itt');
  });

  test('on a cold day the torque binds long before the temperature', async () => {
    const sim = await running((s) => s.setInput('oat', -20));
    sim.setInput('power', 0.86);
    run(sim, 25);
    note('cold day:', summary(sim));
    expect(sim.outputs.torque).toBeGreaterThan(TORQUE_LIMIT * 0.95);
    expect(sim.outputs.itt).toBeLessThan(ITT_LIMIT - 120);
    expect(nearestLimit(sim).which).toBe('torque');
  });

  test('high and fast, the gas generator speed binds', async () => {
    const sim = await running((s) => {
      s.setInput('altitude', 6000);
      s.setInput('airspeed', 100);
    });
    sim.setInput('power', 1);
    run(sim, 25);
    note('altitude:', summary(sim));
    expect(sim.outputs.torque).toBeLessThan(TORQUE_LIMIT * 0.8);
    expect(sim.outputs.itt).toBeLessThan(ITT_LIMIT);
    expect(nearestLimit(sim).which).toBe('ng');
  });
});

describe('the propeller', () => {
  test('a slammed power lever: the governor catches the propeller with a small overshoot', async () => {
    const sim = await running();
    run(sim, 5);
    const w = watch();
    sim.setInput('power', 0.95);
    run(sim, 15, w);
    note(`slam: peak Np ${w.peakNp.toFixed(0)} rpm, then ${sim.outputs.propRpm.toFixed(0)} rpm`);
    expect(w.peakNp).toBeLessThan(NP_MAX * 1.03);
    expect(Math.abs(sim.outputs.propRpm - NP_MAX)).toBeLessThan(5);
    expect(w.messages.some((m) => m.includes('overspeed'))).toBe(false);
  });

  test('standing still on a cold day, too much power stalls the blades and the thrust falls', async () => {
    // a normal start and idle on the flight idle stop is no reason to warn
    const quiet = fresh();
    // the checklist runner drains the events as it goes: keep a copy of what it drains
    const startMessages: string[] = [];
    const drain = quiet.drainEvents.bind(quiet);
    quiet.drainEvents = () => {
      const events = drain();
      for (const e of events) if (e.kind === 'message') startMessages.push((e as { text: string }).text);
      return events;
    };
    expect(await runChecklistHeadless(quiet, list('start')), 'start checklist').toBe(-1);
    const idle = watch();
    run(quiet, 20, idle);
    expect([...startMessages, ...idle.messages].some((m) => m.includes('blades have stalled'))).toBe(false);

    const sim = await running((s) => s.setInput('oat', -20));
    sim.setInput('power', 0.95);
    run(sim, 20);
    const f95 = sim.outputs.thrust;
    const w = watch();
    sim.setInput('power', 1);
    run(sim, 20, w);
    note(`cold day: ${(f95 / 1000).toFixed(1)} kN at lever 0.95, ${(sim.outputs.thrust / 1000).toFixed(1)} kN at 1.0 with ${(sim.outputs.bladeStall * 100).toFixed(0)} % of the blade stalled`);
    expect(sim.outputs.bladeStall).toBeGreaterThan(0.8);
    expect(sim.outputs.thrust).toBeLessThan(f95);
    expect(w.messages.some((m) => m.includes('blades have stalled'))).toBe(true);
    // at a normal setting the blades are not stalled enough to warn
    sim.setInput('power', 0.8);
    run(sim, 20);
    expect(sim.outputs.bladeStall).toBeLessThan(0.5);
  });

  test('beta and reverse: the power lever sets the blade angle, and the thrust turns round', async () => {
    const sim = await running();
    sim.setInput('power', -0.3);
    run(sim, 10);
    note('beta:', summary(sim));
    expect(sim.outputs.betaMode).toBe(1);
    expect(sim.outputs.pitch).toBeLessThan(PITCH.flightIdle - 2);
    expect(Math.abs(sim.outputs.thrust)).toBeLessThan(1500);
    sim.setInput('power', -1);
    run(sim, 12);
    note('reverse:', summary(sim));
    expect(sim.outputs.pitch).toBeLessThan(PITCH.reverse + 1);
    expect(sim.outputs.reverse).toBe(1);
    expect(sim.outputs.thrust).toBeLessThan(-4000);
    expect(sim.outputs.propRpm).toBeLessThan(NP_MAX);
    expect(sim.outputs.itt).toBeLessThan(ITT_LIMIT);
    sim.setInput('power', 0);
    run(sim, 10);
    expect(sim.outputs.betaMode).toBe(0);
    expect(sim.outputs.thrust).toBeGreaterThan(1000);
  });

  test('in flight, after a failure: the windmilling propeller drags until it is feathered', async () => {
    // started on the ground, then taken up to cruise
    const sim = await running();
    sim.setInput('altitude', 3000);
    sim.setInput('airspeed', 90);
    sim.setInput('power', 0.75);
    sim.setInput('propLever', 0.6);
    run(sim, 20);
    note('cruise:', summary(sim));
    expect(sim.outputs.thrust).toBeGreaterThan(2500);
    sim.setInput('condition', 0);
    run(sim, 15);
    const windmill = sim.outputs.thrust;
    note('windmilling:', summary(sim));
    expect(sim.outputs.lit).toBe(0);
    expect(windmill).toBeLessThan(-250);
    expect(sim.outputs.propRpm).toBeGreaterThan(1500); // the governor still fines the blades to hold its speed
    sim.setInput('power', 0);
    sim.setInput('propLever', 0);
    run(sim, 15);
    note('feathered:', summary(sim));
    expect(sim.outputs.feathered).toBe(1);
    expect(sim.outputs.propRpm).toBeLessThan(30);
    expect(sim.outputs.thrust).toBeLessThan(0);
    expect(sim.outputs.thrust).toBeGreaterThan(windmill / 1.8);
  });
});

describe('faults', () => {
  test('weak battery: the starter turns too slowly, and fuel at the usual time makes a hot start', () => {
    const sim = fresh((s) => s.setFault('weakBattery', true));
    const w = watch();
    manualStart(sim, w, 0.13, 15);
    note('weak battery: peak ITT', w.peakItt.toFixed(0), 'Ng', (sim.outputs.n * 100).toFixed(1));
    expect(w.peakItt).toBeGreaterThan(ITT_START_LIMIT);
    expect(w.messages.some((m) => /hot start/i.test(m))).toBe(true);
  });

  test('dead igniters: no light-up, fuel collects, and motoring blows it out', () => {
    const sim = fresh((s) => s.setFault('igniters', true));
    const w = watch();
    sim.setInput('master', 1);
    sim.setInput('boostPump', 1);
    sim.setInput('starter', 2);
    run(sim, 6, w);
    sim.setInput('condition', 1);
    run(sim, 10, w);
    expect(w.lightoffs).toBe(0);
    expect(sim.outputs.lit).toBe(0);
    expect(sim.outputs.pooled).toBeGreaterThan(0.01);
    sim.setInput('condition', 0);
    sim.setInput('starter', 1);
    run(sim, 25, w);
    note('wet start: pooled', sim.outputs.pooled.toFixed(3));
    expect(sim.outputs.pooled).toBeLessThan(0.01);
  });

  test('fuel control air leak: the gas generator rolls back and the power lever does nothing', async () => {
    const sim = await running();
    sim.setInput('power', 0.8);
    run(sim, 15);
    const before = sim.outputs.torque;
    sim.setFault('pyLeak', true);
    run(sim, 15);
    note('py leak:', before.toFixed(0), summary(sim));
    expect(sim.outputs.n).toBeLessThan(0.6);
    expect(sim.outputs.torque).toBeLessThan(before * 0.25);
    sim.setInput('power', 1);
    run(sim, 8);
    expect(sim.outputs.n).toBeLessThan(0.6);
  });

  test('governor failed fine: the propeller overspeeds until the overspeed governor catches it', async () => {
    const sim = await running();
    sim.setInput('power', 0.8);
    run(sim, 12);
    const w = watch();
    sim.setFault('govFine', true);
    run(sim, 12, w);
    note('gov fine: peak Np', w.peakNp.toFixed(0), summary(sim), sim.pitchMode);
    expect(w.peakNp).toBeGreaterThan(NP_MAX * 1.03);
    expect(sim.outputs.propRpm).toBeLessThan(NP_MAX * (NP_OVERSPEED + 0.02));
    expect(sim.outputs.propRpm).toBeGreaterThan(NP_MAX * (NP_OVERSPEED - 0.03));
  });

  test('oil leak: the pressure goes, the propeller drifts to feather, and a bearing fails', async () => {
    const sim = await running();
    sim.setInput('power', 0.5);
    sim.setFault('oilLeak', true);
    run(sim, 150);
    note('oil leak:', summary(sim), 'oil', sim.outputs.oilQty.toFixed(2), 'seized', sim.outputs.seized);
    expect(sim.outputs.oilPressure).toBeLessThan(2.8e5);
    expect(sim.outputs.pitch).toBeGreaterThan(60);
    expect(sim.outputs.seized).toBe(1);
  });

  test('metal in the gearbox: the chip light, and at high torque the gears wear', async () => {
    const sim = await running();
    sim.setFault('chips', true);
    run(sim, 1);
    expect(sim.outputs.chip).toBe(1);
    sim.setInput('power', 0.95);
    run(sim, 90);
    note('chips: gear damage', sim.outputs.gearDamage.toFixed(3));
    expect(sim.outputs.gearDamage).toBeGreaterThan(0);
  });

  test('worn hot section: more fuel and a hotter ITT for the same torque', async () => {
    const healthy = await running();
    healthy.setInput('power', 0.8);
    run(healthy, 20);
    const target = healthy.outputs.torque;
    // the same torque from the worn engine: find the lever position that gives it
    const worn = await running((s) => s.setFault('hotSection', true));
    let lo = 0.5;
    let hi = 0.8;
    for (let k = 0; k < 8; k++) {
      const p = (lo + hi) / 2;
      worn.setInput('power', p);
      run(worn, 8);
      if (worn.outputs.torque > target) hi = p;
      else lo = p;
    }
    note('healthy:', summary(healthy));
    note('worn:   ', summary(worn));
    expect(Math.abs(worn.outputs.torque - target)).toBeLessThan(0.03 * target);
    expect(worn.outputs.fuelFlow).toBeGreaterThan(healthy.outputs.fuelFlow * 1.02);
    expect(worn.outputs.itt).toBeGreaterThan(healthy.outputs.itt + 40);
  });

  test('icing: ice on the screen costs torque, and the separator stops it', async () => {
    const sim = await running((s) => s.setInput('oat', -2));
    sim.setInput('power', 0.8);
    sim.setInput('airspeed', 60);
    run(sim, 10);
    const clean = sim.outputs.torque;
    sim.setFault('icing', true);
    run(sim, 60);
    note('icing:', clean.toFixed(0), summary(sim), 'ice', sim.outputs.ice.toFixed(2));
    expect(sim.outputs.ice).toBeGreaterThan(0.05);
    expect(sim.outputs.torque).toBeLessThan(clean * 0.97);
    const iced = sim.outputs.ice;
    sim.setInput('separator', 1);
    run(sim, 60);
    expect(sim.outputs.ice).toBeLessThan(iced);
  });
});

describe('housekeeping', () => {
  test('reset returns a cold, still, healthy engine', async () => {
    const sim = await running();
    sim.setFault('chips', true);
    sim.setInput('power', 1);
    run(sim, 10);
    sim.reset();
    const o = sim.outputs;
    expect(o.n).toBe(0);
    expect(o.propRpm).toBe(0);
    expect(o.lit).toBe(0);
    expect(o.itt).toBeCloseTo(15, 0);
    expect(o.pitch).toBe(PITCH.feather);
    expect(sim.faults.chips).toBe(false);
    expect(sim.inputs.power).toBe(0);
    expect(sim.inputs.condition).toBe(0);
    expect(o.fuelQty).toBeCloseTo(380, 0);
  });

  test('nothing ever goes non-finite, whatever the operator does', () => {
    const sim = fresh();
    const ids = Object.keys(sim.inputs);
    const faultIds = Object.keys(sim.faults);
    let seed = 12345;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let k = 0; k < 400; k++) {
      const id = ids[Math.floor(rnd() * ids.length)];
      let v: number;
      if (id === 'power') v = rnd() * 2 - 1;
      else if (id === 'propLever') v = rnd();
      else if (id === 'airspeed') v = rnd() * 140;
      else if (id === 'altitude') v = rnd() * 9000;
      else if (id === 'oat') v = rnd() * 75 - 30;
      else if (id === 'warmup') v = 1 + rnd() * 29;
      else if (id === 'starter' || id === 'condition') v = Math.floor(rnd() * 3);
      else v = Math.round(rnd());
      sim.setInput(id, v);
      if (rnd() < 0.05) sim.setFault(faultIds[Math.floor(rnd() * faultIds.length)], rnd() < 0.5);
      run(sim, 0.4);
      for (const [key, value] of Object.entries(sim.outputs)) expect(Number.isFinite(value), `${key} at step ${k}`).toBe(true);
    }
  });
});
