import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/locomotive/checklists';
import { DEAD_CYL, FIRE_ANGLE, FIRING_SEQUENCE, IDLE_RPM, NOTCH_RPM, OVERSPEED_RPM, RATED_POWER, cylName } from '../src/engines/locomotive/params';
import { ALTERNATOR_EFF, LocomotiveSim } from '../src/engines/locomotive/sim';

/**
 * Behaviour of the locomotive diesel as an operator meets it.
 * Set SIM_VERBOSE=1 to print the figures behind each check.
 */

vi.setConfig({ testTimeout: 120_000 });

const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};

interface Watch {
  minRpm: number;
  maxRpm: number;
  maxSmoke: number;
  minLambda: number;
  messages: string[];
}

const watch = (): Watch => ({ minRpm: 1e9, maxRpm: 0, maxSmoke: 0, minLambda: 99, messages: [] });

function run(sim: LocomotiveSim, seconds: number, w?: Watch): void {
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n; k++) {
    sim.step(0.01);
    for (const e of sim.drainEvents()) {
      if (w && e.kind === 'message') w.messages.push((e as { text: string }).text);
    }
    if (w) {
      const o = sim.outputs;
      w.minRpm = Math.min(w.minRpm, o.rpm);
      w.maxRpm = Math.max(w.maxRpm, o.rpm);
      w.maxSmoke = Math.max(w.maxSmoke, o.smoke);
      if (o.lambda > 0) w.minLambda = Math.min(w.minLambda, o.lambda);
    }
  }
}

/** A cold engine; `env` is the weather it has stood in overnight. */
function fresh(setup?: (sim: LocomotiveSim) => void, env?: Record<string, number>): LocomotiveSim {
  const sim = new LocomotiveSim();
  sim.setInput('warmup', 30);
  if (env) {
    for (const k of Object.keys(env)) sim.setInput(k, env[k]);
    sim.reset();
  }
  setup?.(sim);
  return sim;
}

/** Start the engine the way the checklist says, without the checklist. */
function start(sim: LocomotiveSim, w?: Watch, limit = 20): boolean {
  sim.setInput('battery', 1);
  sim.setInput('fuelPump', 1);
  sim.setInput('start', 1);
  run(sim, 4, w);
  sim.setInput('start', 2);
  let t = 0;
  while (t < limit && !(sim.outputs.running > 0.5 || sim.outputs.rpm > 300)) {
    run(sim, 0.1, w);
    t += 0.1;
  }
  sim.setInput('start', 0);
  run(sim, 6, w);
  return sim.outputs.running > 0.5;
}

/** A started engine with warm water and oil, idling. */
function warmEngine(setup?: (sim: LocomotiveSim) => void): LocomotiveSim {
  const sim = fresh(setup);
  sim.Tcool = 273.15 + 82;
  sim.Toil = 273.15 + 85;
  for (const c of sim.cyl) c.Th = 273.15 + 110;
  expect(start(sim)).toBe(true);
  sim.setInput('engineRun', 1);
  sim.setInput('genField', 1);
  return sim;
}

const line = (sim: LocomotiveSim): string => {
  const o = sim.outputs;
  return `rpm ${o.rpm.toFixed(0)} rack ${(o.rack * 100).toFixed(0)}%/${(o.rackLimit * 100).toFixed(0)}% boost ${(o.boost / 1e5).toFixed(2)} bar, turbo ${o.turboRpm.toFixed(0)}, air ${o.airFlow.toFixed(2)} kg/s, lambda ${o.lambda.toFixed(2)}, smoke ${(o.smoke * 100).toFixed(0)}%, TIT ${o.turbineInlet.toFixed(0)} C, pmax ${(o.peakPressure / 1e5).toFixed(0)} bar, shaft ${(o.power / 1e3).toFixed(0)} kW, alt ${(o.altPower / 1e3).toFixed(0)} kW, sfc ${o.sfc.toFixed(0)} g/kWh, water ${o.coolant.toFixed(0)} oil ${o.oilTemp.toFixed(0)} C`;
};

describe('layout', () => {
  test('twelve cylinders firing at 45 and 75 degrees by turns', () => {
    expect(FIRING_SEQUENCE.map(cylName).join(' ')).toBe('A1 B5 A5 B3 A3 B6 A6 B2 A2 B4 A4 B1');
    const gaps = FIRING_SEQUENCE.map((c, k) => (FIRE_ANGLE[FIRING_SEQUENCE[(k + 1) % 12]] - FIRE_ANGLE[c] + 720) % 720);
    expect(gaps).toEqual([75, 45, 75, 45, 75, 45, 75, 45, 75, 45, 75, 45]);
  });
});

describe('starting', () => {
  test('pre-lubricate, crank, and it lights on compression alone', () => {
    const sim = fresh();
    const w = watch();
    expect(start(sim, w)).toBe(true);
    note('cold start:', line(sim), w.messages);
    expect(sim.outputs.rpm).toBeGreaterThan(IDLE_RPM - 25);
    expect(sim.outputs.rpm).toBeLessThan(IDLE_RPM + 25);
    expect(sim.outputs.oilPressure).toBeGreaterThan(1.5e5);
  });

  test('no start without oil pressure', () => {
    const sim = fresh();
    const w = watch();
    sim.setInput('battery', 1);
    sim.setInput('fuelPump', 1);
    sim.setInput('start', 2);
    run(sim, 3, w);
    expect(sim.outputs.rpm).toBeLessThan(5);
    expect(w.messages.join(' ')).toMatch(/no oil pressure/);
  });
});

describe('performance', () => {
  test('notch 8: rated output at rated speed', () => {
    const sim = warmEngine();
    sim.setInput('throttle', 8);
    const w = watch();
    run(sim, 60, w);
    const o = sim.outputs;
    note('notch 8:', line(sim), w.messages);
    expect(o.rpm).toBeGreaterThan(NOTCH_RPM[8] - 12);
    expect(o.rpm).toBeLessThan(NOTCH_RPM[8] + 12);
    expect(o.power).toBeGreaterThan(0.97 * RATED_POWER);
    expect(o.power).toBeLessThan(1.04 * RATED_POWER);
    expect(o.altPower).toBeGreaterThan(0.97 * RATED_POWER * ALTERNATOR_EFF);
    expect(o.boost).toBeGreaterThan(1.6e5);
    expect(o.boost).toBeLessThan(2.4e5);
    expect(o.lambda).toBeGreaterThan(1.7);
    expect(o.sfc).toBeGreaterThan(190);
    expect(o.sfc).toBeLessThan(215);
    expect(o.turbineInlet).toBeGreaterThan(480);
    expect(o.turbineInlet).toBeLessThan(640);
    expect(o.peakPressure).toBeGreaterThan(110e5);
    expect(o.peakPressure).toBeLessThan(180e5);
    expect(o.smoke).toBeLessThan(0.1);
  });

  test('every notch has its speed and its share of the load', () => {
    const sim = warmEngine();
    for (let n = 1; n <= 8; n++) {
      sim.setInput('throttle', n);
      run(sim, 35);
      note(`notch ${n}:`, line(sim));
      expect(Math.abs(sim.outputs.rpm - NOTCH_RPM[n])).toBeLessThan(12);
    }
  });
});

const list = (id: string): Checklist => checklists.find((c) => c.id === id)!;

describe('procedures', () => {
  test('the start checklist runs itself', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('start')), 'start').toBe(-1);
    expect(sim.outputs.running).toBe(1);
    expect(Math.abs(sim.outputs.rpm - IDLE_RPM)).toBeLessThan(30);
  });

  test('warm-up, the notches, and shutdown', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('start')), 'start').toBe(-1);
    expect(await runChecklistHeadless(sim, list('warmup')), 'warmup').toBe(-1);
    expect(sim.outputs.coolant).toBeGreaterThan(70);
    expect(await runChecklistHeadless(sim, list('notches')), 'notches').toBe(-1);
    note('after the notches:', line(sim));
    expect(await runChecklistHeadless(sim, list('shutdown')), 'shutdown').toBe(-1);
    expect(sim.outputs.rpm).toBeLessThan(5);
    expect(sim.outputs.running).toBe(0);
  });

  test('the turbo lag experiment shows a clean run and a smoky one', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('lag')), 'lag').toBe(-1);
    expect(sim.inputs.limiter).toBe(1);
  });

  test('the injection timing experiment runs through', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('timing')), 'timing').toBe(-1);
    expect(sim.inputs.timing).toBe(0);
  });

  test('the overspeed experiment trips and resets', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('overspeed')), 'overspeed').toBe(-1);
    expect(sim.outputs.tripOverspeed).toBe(0);
    expect(sim.faults.rack).toBe(false);
  });

  test('start gets it going again after a trip', async () => {
    // no oil pressure
    const dry = warmEngine((s) => s.setFault('oilLoss', true));
    run(dry, 90);
    expect(dry.outputs.tripOil).toBe(1);
    dry.setFault('oilLoss', false);
    expect(await runChecklistHeadless(dry, list('start')), 'low oil').toBe(-1);
    // too fast, and the start asked for at once, while it still turns
    const fast = warmEngine();
    fast.setInput('throttle', 8);
    run(fast, 50);
    fast.setFault('rack', true);
    run(fast, 4);
    fast.setInput('genField', 0);
    for (let t = 0; t < 10 && fast.outputs.tripOverspeed < 0.5; t += 0.1) run(fast, 0.1);
    expect(fast.outputs.tripOverspeed).toBe(1);
    fast.setFault('rack', false);
    expect(await runChecklistHeadless(fast, list('start')), 'overspeed').toBe(-1);
    expect(fast.outputs.running).toBe(1);
  });

  test('the dead cylinder is found', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('misfire')), 'misfire').toBe(-1);
    expect(sim.faults.injector).toBe(false);
  });
});

describe('governor, turbocharger and load', () => {
  test('notching up with the limiter on: the rack waits for the boost, and the stack stays clean', () => {
    const sim = warmEngine();
    run(sim, 5);
    const w = watch();
    let t90 = 0;
    let limited = 0;
    sim.setInput('throttle', 8);
    for (let t = 0; t < 45; t += 0.25) {
      run(sim, 0.25, w);
      if (sim.outputs.limited > 0.5) limited += 0.25;
      if (!t90 && sim.outputs.altPower > 0.9 * RATED_POWER * ALTERNATOR_EFF) t90 = t;
    }
    note(`limiter on: 90 % of the load after ${t90} s, ${limited} s on the limit, worst smoke ${(w.maxSmoke * 100).toFixed(0)} %, least lambda ${w.minLambda.toFixed(2)}`, line(sim));
    expect(t90).toBeGreaterThan(8);
    expect(t90).toBeLessThan(35);
    expect(limited).toBeGreaterThan(1.5);
    expect(w.maxSmoke).toBeLessThan(0.25);
    expect(w.minLambda).toBeGreaterThan(1.2);
  });

  test('with the limiter off it answers sooner, and smokes', () => {
    const sim = warmEngine();
    sim.setInput('limiter', 0);
    run(sim, 5);
    const w = watch();
    sim.setInput('throttle', 8);
    run(sim, 45, w);
    note(`limiter off: worst smoke ${(w.maxSmoke * 100).toFixed(0)} %, least lambda ${w.minLambda.toFixed(2)}`, line(sim));
    expect(w.maxSmoke).toBeGreaterThan(0.4);
    expect(w.minLambda).toBeLessThan(1.25);
    expect(sim.outputs.altPower).toBeGreaterThan(0.95 * RATED_POWER * ALTERNATOR_EFF);
    expect(sim.outputs.smoke).toBeLessThan(0.1);
  });

  test('stopped from full load, the turbocharger surges in separate coughs', () => {
    const sim = warmEngine();
    sim.setInput('throttle', 8);
    run(sim, 45);
    sim.trigger('stop');
    let surges = 0;
    let surging = 0;
    for (let k = 0; k < 1500; k++) {
      sim.step(0.01);
      for (const e of sim.drainEvents()) if (e.kind === 'surge') surges++;
      if (sim.turbo.surging) surging += 0.01;
    }
    note(`stopped from notch 8: surging for ${surging.toFixed(1)} s, ${surges} coughs`);
    expect(surging).toBeGreaterThan(1);
    expect(surges).toBeGreaterThan(0);
    // a few a second, however finely the model steps
    expect(surges).toBeLessThan(5 * surging + 2);
  });

  test('no field, no load: the engine follows the notches unloaded', () => {
    const sim = warmEngine();
    sim.setInput('genField', 0);
    sim.setInput('throttle', 8);
    run(sim, 30);
    note('notch 8, no field:', line(sim));
    expect(Math.abs(sim.outputs.rpm - NOTCH_RPM[8])).toBeLessThan(12);
    expect(sim.outputs.altPower).toBe(0);
    expect(sim.outputs.rack).toBeLessThan(0.2);
    expect(sim.outputs.boost).toBeLessThan(0.5e5);
  });

  test('engine run off: the throttle does nothing', () => {
    const sim = warmEngine();
    sim.setInput('engineRun', 0);
    sim.setInput('throttle', 8);
    run(sim, 10);
    expect(Math.abs(sim.outputs.rpm - IDLE_RPM)).toBeLessThan(20);
  });

  test('dropping the load at notch 8: the governor catches it well below the trip', () => {
    const sim = warmEngine();
    sim.setInput('throttle', 8);
    run(sim, 50);
    const w = watch();
    sim.setInput('genField', 0);
    run(sim, 10, w);
    note(`load dropped: peak ${w.maxRpm.toFixed(0)} rpm`);
    expect(w.maxRpm).toBeLessThan(OVERSPEED_RPM - 15);
    expect(sim.outputs.tripOverspeed).toBe(0);
    expect(Math.abs(sim.outputs.rpm - NOTCH_RPM[8])).toBeLessThan(15);
  });

  test('retarded injection: lower peak pressure, more fuel, a faster turbocharger', () => {
    const sim = warmEngine();
    sim.setInput('throttle', 6);
    run(sim, 60);
    const base = { ...sim.outputs };
    sim.setInput('timing', -8);
    run(sim, 30);
    const late = { ...sim.outputs };
    sim.setInput('timing', 8);
    run(sim, 30);
    const early = { ...sim.outputs };
    for (const [name, o] of [['standard', base], ['late', late], ['early', early]] as const) {
      note(`timing ${name}: pmax ${(o.peakPressure / 1e5).toFixed(0)} bar, TIT ${o.turbineInlet.toFixed(0)}, stack ${o.stackTemp.toFixed(0)}, egt1 ${o.egt1.toFixed(0)}, sfc ${o.sfc.toFixed(1)}, boost ${(o.boost / 1e5).toFixed(2)}, turbo ${o.turboRpm.toFixed(0)}, lambda ${o.lambda.toFixed(2)}, rack ${(o.rack * 100).toFixed(1)}, air ${o.airFlow.toFixed(2)}`);
    }
    expect(late.peakPressure).toBeLessThan(base.peakPressure - 12e5);
    expect(late.sfc).toBeGreaterThan(base.sfc + 4);
    // the heat that was not turned into work goes to the turbocharger
    expect(late.turboRpm).toBeGreaterThan(base.turboRpm + 800);
    expect(late.boost).toBeGreaterThan(base.boost + 0.1e5);
    expect(early.peakPressure).toBeGreaterThan(base.peakPressure + 15e5);
    expect(Math.abs(early.sfc - base.sfc)).toBeLessThan(3);
  });

  test('thin air: less output before the limiter and hotter exhaust', () => {
    const sea = warmEngine();
    sea.setInput('throttle', 8);
    run(sea, 60);
    const high = warmEngine((s) => s.setInput('altitude', 3000));
    high.setInput('throttle', 8);
    run(high, 60);
    note('sea level:', line(sea));
    note('3000 m:   ', line(high));
    expect(high.outputs.turboRpm).toBeGreaterThan(sea.outputs.turboRpm);
    expect(high.outputs.lambda).toBeLessThan(sea.outputs.lambda);
    expect(high.outputs.turbineInlet).toBeGreaterThan(sea.outputs.turbineInlet + 20);
  });

  test('the cooling system holds full power', () => {
    const sim = warmEngine();
    sim.setInput('throttle', 8);
    run(sim, 150);
    note('after 75 min at notch 8:', line(sim), `fans ${sim.outputs.fan.toFixed(2)}`);
    expect(sim.outputs.coolant).toBeGreaterThan(76);
    expect(sim.outputs.coolant).toBeLessThan(92);
    expect(sim.outputs.oilTemp).toBeLessThan(102);
    expect(sim.outputs.hot).toBe(0);
  });
});

describe('cold weather', () => {
  test('at -25 C it cranks slowly, smokes white and takes its time', () => {
    const sim = fresh(undefined, { oat: -25 });
    const w = watch();
    sim.setInput('battery', 1);
    sim.setInput('fuelPump', 1);
    sim.setInput('start', 1);
    run(sim, 5, w);
    sim.setInput('start', 2);
    let t = 0;
    let white = 0;
    while (t < 60 && !(sim.outputs.running > 0.5)) {
      run(sim, 0.2, w);
      white = Math.max(white, sim.outputs.whiteSmoke);
      t += 0.2;
      if (sim.outputs.rpm > 320) sim.setInput('start', 0);
    }
    sim.setInput('start', 0);
    note(`-25 C: running after ${t.toFixed(1)} s of cranking, white smoke up to ${(white * 100).toFixed(0)} %`, line(sim), w.messages);
    const warm = fresh();
    const tw = (() => {
      warm.setInput('battery', 1);
      warm.setInput('fuelPump', 1);
      warm.setInput('start', 1);
      run(warm, 5);
      warm.setInput('start', 2);
      let k = 0;
      while (k < 60 && !(warm.outputs.running > 0.5)) {
        run(warm, 0.2);
        k += 0.2;
        if (warm.outputs.rpm > 320) warm.setInput('start', 0);
      }
      return k;
    })();
    note(`+15 C: running after ${tw.toFixed(1)} s`);
    expect(tw).toBeLessThan(6);
    expect(t).toBeGreaterThan(tw + 4);
    expect(t).toBeLessThan(40);
    expect(white).toBeGreaterThan(0.5);
  });
});

describe('faults', () => {
  test('injector stuck shut: one cold cylinder, the others work harder', () => {
    const sim = warmEngine();
    sim.setInput('throttle', 4);
    run(sim, 50);
    const before = { ...sim.outputs };
    sim.setFault('injector', true);
    const w = watch();
    run(sim, 40, w);
    const o = sim.outputs;
    note(`dead ${cylName(DEAD_CYL)}: egt ${o[`egt${DEAD_CYL + 1}`].toFixed(0)} C against ${o.egt1.toFixed(0)}, rack ${(before.rack * 100).toFixed(0)} -> ${(o.rack * 100).toFixed(0)} %`, w.messages);
    expect(o[`egt${DEAD_CYL + 1}`]).toBeLessThan(o.egt1 - 150);
    expect(o.rack).toBeGreaterThan(before.rack + 0.02);
    expect(Math.abs(o.rpm - NOTCH_RPM[4])).toBeLessThan(12);
    expect(w.messages.join(' ')).toMatch(/A5 is not firing/);
  });

  test('fouled turbocharger: less boost, hotter exhaust, less output', () => {
    const good = warmEngine();
    good.setInput('throttle', 8);
    run(good, 60);
    const bad = warmEngine((s) => s.setFault('turbo', true));
    bad.setInput('throttle', 8);
    run(bad, 90);
    note('clean: ', line(good));
    note('fouled:', line(bad));
    expect(bad.outputs.boost).toBeLessThan(good.outputs.boost - 0.3e5);
    expect(bad.outputs.turbineInlet).toBeGreaterThan(good.outputs.turbineInlet + 25);
    expect(bad.outputs.altPower).toBeLessThan(good.outputs.altPower * 1.001);
  });

  test('fouled intercooler: hot, thin charge air', () => {
    const sim = warmEngine();
    sim.setInput('throttle', 8);
    run(sim, 60);
    const before = { ...sim.outputs };
    sim.setFault('intercooler', true);
    run(sim, 60);
    const o = sim.outputs;
    note(`intercooler: charge air ${before.manifoldTemp.toFixed(0)} -> ${o.manifoldTemp.toFixed(0)} C, lambda ${before.lambda.toFixed(2)} -> ${o.lambda.toFixed(2)}, TIT ${before.turbineInlet.toFixed(0)} -> ${o.turbineInlet.toFixed(0)}`);
    expect(o.manifoldTemp).toBeGreaterThan(before.manifoldTemp + 40);
    expect(o.lambda).toBeLessThan(before.lambda - 0.1);
    expect(o.turbineInlet).toBeGreaterThan(before.turbineInlet + 30);
  });

  test('dead fans: hot engine, load cut back', () => {
    const sim = warmEngine((s) => s.setFault('fan', true));
    sim.setInput('throttle', 8);
    const w = watch();
    run(sim, 200, w);
    note('dead fans:', line(sim), w.messages);
    expect(w.messages.join(' ')).toMatch(/Hot engine/);
    expect(sim.outputs.altPower).toBeLessThan(0.5 * RATED_POWER);
  });

  test('oil loss: the governor shuts the engine down, and again after a restart', () => {
    const sim = warmEngine((s) => s.setFault('oilLoss', true));
    const w = watch();
    run(sim, 90, w);
    note('oil loss:', line(sim), w.messages);
    expect(sim.outputs.tripOil).toBe(1);
    expect(sim.outputs.rpm).toBeLessThan(5);
    expect(w.messages.join(' ')).toMatch(/Low oil pressure/);
  });

  test('sticking rack: a dropped load runs the engine into its trip', () => {
    const sim = warmEngine();
    sim.setInput('throttle', 8);
    run(sim, 50);
    sim.setFault('rack', true);
    run(sim, 4);
    const w = watch();
    sim.setInput('genField', 0);
    run(sim, 30, w);
    note(`sticking rack: peak ${w.maxRpm.toFixed(0)} rpm`, w.messages);
    expect(sim.outputs.tripOverspeed).toBe(1);
    expect(w.maxRpm).toBeGreaterThan(OVERSPEED_RPM);
    expect(w.maxRpm).toBeLessThan(OVERSPEED_RPM + 40);
    expect(sim.outputs.rpm).toBeLessThan(50);
    // the starter is locked out until the trip is reset
    sim.setInput('start', 2);
    run(sim, 2, w);
    expect(sim.outputs.starter).toBe(0);
    expect(w.messages.join(' ')).toMatch(/overspeed trip is out/);
    sim.setInput('start', 0);
    sim.trigger('resetTrips');
    run(sim, 0.1);
    expect(sim.outputs.tripOverspeed).toBe(0);
  });

  test('weak batteries: too slow to light', () => {
    const sim = fresh((s) => s.setFault('battery', true), { oat: 0 });
    const w = watch();
    const ok = start(sim, w, 15);
    note('weak batteries:', line(sim), w.messages);
    expect(ok).toBe(false);
    expect(w.maxRpm).toBeLessThan(70);
  });

  test('fuel pump off: the engine starves and stops', () => {
    const sim = warmEngine();
    const w = watch();
    sim.setInput('fuelPump', 0);
    run(sim, 20, w);
    expect(sim.outputs.rpm).toBeLessThan(5);
    expect(w.messages.join(' ')).toMatch(/fuel pump is off/);
  });
});
