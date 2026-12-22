import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/turbojet/checklists';
import { TurbojetSim } from '../src/engines/turbojet/sim';
import { EGT_LIMIT, EGT_START_LIMIT } from '../src/engines/turbojet/spec';

/**
 * Behaviour of the turbojet as an operator meets it: the procedures work, the
 * mistakes have their consequences, and every fault shows its symptoms.
 * Set SIM_VERBOSE=1 to print the figures behind each check.
 */

// with the whole suite running in parallel, the longest of these can take more than the default 5 s
vi.setConfig({ testTimeout: 60_000 });

const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};

const list = (id: string): Checklist => checklists.find((c) => c.id === id)!;

interface Watch {
  peakEgt: number;
  peakN: number;
  surges: number;
  messages: string[];
}

/** Run for a while, keeping track of the extremes and of what the engine reported. */
function run(sim: TurbojetSim, seconds: number, w?: Watch): void {
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n; k++) {
    sim.step(0.01);
    for (const e of sim.drainEvents()) {
      if (!w) continue;
      if (e.kind === 'surge') w.surges++;
      if (e.kind === 'message') w.messages.push((e as { text: string }).text);
    }
    if (w) {
      w.peakEgt = Math.max(w.peakEgt, sim.outputs.egt);
      w.peakN = Math.max(w.peakN, sim.outputs.n);
    }
  }
}

const watch = (): Watch => ({ peakEgt: 0, peakN: 0, surges: 0, messages: [] });

function fresh(setup?: (sim: TurbojetSim) => void): TurbojetSim {
  const sim = new TurbojetSim();
  sim.setInput('warmup', 30);
  setup?.(sim);
  return sim;
}

/** An engine started by the book and idling. */
async function running(setup?: (sim: TurbojetSim) => void): Promise<TurbojetSim> {
  const sim = fresh(setup);
  const failed = await runChecklistHeadless(sim, list('start'));
  expect(failed, 'start checklist').toBe(-1);
  expect(sim.outputs.running).toBe(1);
  return sim;
}

/** Start without the checklist, so the peaks can be watched. */
function manualStart(sim: TurbojetSim, w: Watch, fuelAt = 0.1): void {
  sim.setInput('master', 1);
  sim.setInput('lpPump', 1);
  run(sim, 2, w);
  sim.setInput('starter', 2);
  for (let k = 0; k < 3000 && sim.outputs.n < fuelAt; k++) run(sim, 0.01, w);
  sim.setInput('hpCock', 1);
  for (let k = 0; k < 6000 && sim.outputs.running < 0.5; k++) run(sim, 0.01, w);
}

describe('procedures', () => {
  test('a start by the book reaches a steady idle without overheating', async () => {
    const sim = fresh();
    const w = watch();
    manualStart(sim, w);
    run(sim, 12, w);
    const o = sim.outputs;
    note(`start: running after ${sim.time.toFixed(1)} s, peak EGT ${w.peakEgt.toFixed(0)} C, idle N ${(o.n * 100).toFixed(1)} %, EGT ${o.egt.toFixed(0)} C, fuel ${(o.fuelFlow * 3600).toFixed(0)} kg/h, thrust ${o.thrust.toFixed(0)} N`);
    expect(o.running).toBe(1);
    expect(o.starter).toBe(0);
    expect(sim.inputs.starter).toBe(0);
    expect(o.n).toBeGreaterThan(0.39);
    expect(o.n).toBeLessThan(0.41);
    expect(w.peakEgt).toBeGreaterThan(450);
    expect(w.peakEgt).toBeLessThan(EGT_START_LIMIT);
    expect(o.egt).toBeGreaterThan(300);
    expect(o.egt).toBeLessThan(480);
    expect(o.oilPressure).toBeGreaterThan(2e5);
    expect(w.surges).toBe(0);
    expect(sim.time).toBeLessThan(45);
  });

  test('the start checklist runs itself', async () => {
    const sim = await running();
    expect(sim.inputs.generator).toBe(1);
    expect(sim.outputs.volts).toBeGreaterThan(27);
  });

  test('full power run: rated thrust inside the temperature limit', async () => {
    const sim = await running();
    expect(await runChecklistHeadless(sim, list('power')), 'power checklist').toBe(-1);
    sim.setInput('throttle', 1);
    const w = watch();
    run(sim, 20, w);
    const o = sim.outputs;
    note(`full: N ${(o.n * 100).toFixed(1)} %, thrust ${o.thrust.toFixed(0)} N, EGT ${o.egt.toFixed(0)} C, TET ${o.tet.toFixed(0)} C, fuel ${(o.fuelFlow * 3600).toFixed(0)} kg/h, air ${o.airFlow.toFixed(1)} kg/s, PR ${o.pr.toFixed(2)}, jet ${o.jetVelocity.toFixed(0)} m/s, tsfc ${o.tsfc.toFixed(1)} g/kN s, oil ${o.oilTemp.toFixed(0)} C`);
    expect(o.n).toBeGreaterThan(0.99);
    expect(o.n).toBeLessThan(1.01);
    expect(o.thrust).toBeGreaterThan(14500);
    expect(o.thrust).toBeLessThan(16500);
    expect(o.egt).toBeLessThan(EGT_LIMIT);
    expect(o.egt).toBeGreaterThan(620);
    expect(o.pr).toBeGreaterThan(5.2);
    expect(o.bleed).toBe(0);
    expect(o.oilTemp).toBeLessThan(125);
    expect(w.surges).toBe(0);
    expect(sim.turbineDamage).toBe(0);
  });

  test('shutdown: the flame goes out with the fuel and the rotor coasts down', async () => {
    const sim = await running();
    const t0 = sim.time;
    expect(await runChecklistHeadless(sim, list('shutdown')), 'shutdown checklist').toBe(-1);
    note(`shutdown took ${(sim.time - t0).toFixed(0)} s`);
    expect(sim.outputs.lit).toBe(0);
    expect(sim.outputs.n).toBeLessThan(0.05);
    expect(sim.inputs.master).toBe(0);
    run(sim, 120);
    expect(sim.outputs.n).toBeLessThan(0.002);
  });
});

describe('the fuel control', () => {
  test('governed: a slammed lever is metered so the engine neither surges nor overheats', async () => {
    const sim = await running();
    run(sim, 5);
    sim.setInput('throttle', 1);
    const w = watch();
    let t95 = -1;
    for (let k = 0; k < 1500; k++) {
      run(sim, 0.01, w);
      if (t95 < 0 && sim.outputs.n > 0.95) t95 = k * 0.01;
    }
    note(`slam: 95 % after ${t95.toFixed(1)} s, peak EGT ${w.peakEgt.toFixed(0)} C, peak N ${(w.peakN * 100).toFixed(1)} %`);
    expect(w.surges).toBe(0);
    expect(t95).toBeGreaterThan(3);
    expect(t95).toBeLessThan(9);
    expect(w.peakEgt).toBeLessThan(EGT_LIMIT + 25);
    expect(w.peakN).toBeLessThan(1.02);
    // and chopped back, the flame stays in
    sim.setInput('throttle', 0);
    run(sim, 20, w);
    expect(sim.outputs.lit).toBe(1);
    expect(sim.outputs.n).toBeLessThan(0.42);
  });

  test('direct: a slammed lever surges the compressor, and left alone the surge ends in a flame-out', async () => {
    const sim = await running();
    sim.setInput('throttle', 1 / 3);
    run(sim, 10);
    const n0 = sim.outputs.n;
    sim.setInput('fuelControl', 1);
    run(sim, 4);
    // switching over does not upset the engine
    expect(Math.abs(sim.outputs.n - n0)).toBeLessThan(0.04);
    sim.setInput('throttle', 1);
    const w = watch();
    run(sim, 6, w);
    note(`direct slam: ${w.surges} surges, peak EGT ${w.peakEgt.toFixed(0)} C, lit ${sim.outputs.lit}, damage ${sim.turbineDamage.toFixed(2)}`);
    expect(w.surges).toBeGreaterThan(5);
    expect(w.peakEgt).toBeGreaterThan(EGT_LIMIT);
    expect(sim.outputs.lit).toBe(0);
  });

  test('direct: a lever pulled shut at speed starves the flame', async () => {
    const sim = await running();
    sim.setInput('throttle', 1);
    run(sim, 15);
    sim.setInput('fuelControl', 1);
    run(sim, 3);
    expect(sim.outputs.lit).toBe(1);
    sim.setInput('throttle', 0);
    run(sim, 3);
    expect(sim.outputs.lit).toBe(0);
  });

  test('the surge experiment can be run and recovered from', async () => {
    const sim = await running();
    expect(await runChecklistHeadless(sim, list('surge')), 'surge checklist').toBe(-1);
    run(sim, 10);
    note(`after the surge experiment: N ${(sim.outputs.n * 100).toFixed(1)} %, lit ${sim.outputs.lit}, surges ${sim.outputs.surges}, damage ${sim.turbineDamage.toFixed(3)}`);
    expect(sim.outputs.surges).toBeGreaterThan(0);
    expect(sim.outputs.running).toBe(1);
    expect(sim.turbineDamage).toBeLessThan(0.05);
  });

  test('direct: fuel before there is air makes a hot start', () => {
    const sim = fresh();
    sim.setInput('fuelControl', 1);
    const w = watch();
    manualStart(sim, w, 0.08);
    run(sim, 6, w);
    note(`hot start: peak EGT ${w.peakEgt.toFixed(0)} C, damage ${sim.turbineDamage.toFixed(2)}`);
    expect(w.peakEgt).toBeGreaterThan(EGT_START_LIMIT);
    expect(w.messages.some((m) => m.startsWith('Hot start'))).toBe(true);
  });
});

describe('in the air', () => {
  test('thrust falls with height and with speed', async () => {
    const sim = await running();
    sim.setInput('throttle', 1);
    run(sim, 20);
    const sea = sim.outputs.thrust;
    sim.setInput('airspeed', 150);
    run(sim, 15);
    const fast = sim.outputs.thrust;
    sim.setInput('altitude', 9000);
    sim.setInput('airspeed', 220);
    run(sim, 25);
    const high = sim.outputs.thrust;
    note(`thrust: static ${sea.toFixed(0)} N, 150 m/s at sea level ${fast.toFixed(0)} N, 220 m/s at 9000 m ${high.toFixed(0)} N (N ${(sim.outputs.n * 100).toFixed(0)} %, EGT ${sim.outputs.egt.toFixed(0)} C, fuel ${(sim.outputs.fuelFlow * 3600).toFixed(0)} kg/h)`);
    expect(fast).toBeLessThan(sea * 0.95);
    expect(fast).toBeGreaterThan(sea * 0.7);
    expect(high).toBeLessThan(sea * 0.6);
    expect(high).toBeGreaterThan(sea * 0.25);
    expect(sim.outputs.lit).toBe(1);
  });

  test('a dead engine windmills, and can be relit inside the envelope', async () => {
    const sim = fresh();
    sim.setInput('airspeed', 150);
    sim.setInput('altitude', 3000);
    run(sim, 60);
    note(`windmilling at ${(sim.outputs.n * 100).toFixed(1)} %`);
    expect(sim.outputs.n).toBeGreaterThan(0.12);
    expect(sim.outputs.n).toBeLessThan(0.36);
    expect(await runChecklistHeadless(sim, list('relight')), 'relight checklist').toBe(-1);
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.starter).toBe(0);
  });

  test('too high and too fast, the flame will not catch', () => {
    const sim = fresh();
    sim.setInput('airspeed', 250);
    sim.setInput('altitude', 9000);
    run(sim, 60);
    sim.setInput('master', 1);
    sim.setInput('lpPump', 1);
    sim.setInput('igniters', 1);
    sim.setInput('hpCock', 1);
    run(sim, 25);
    expect(sim.outputs.lit).toBe(0);
  });
});

describe('faults', () => {
  test('dead igniters: a wet start, cleared by motoring', async () => {
    const sim = fresh((s) => s.setFault('igniters', true));
    const failed = await runChecklistHeadless(sim, list('start'));
    note(`dead igniters: start stopped at step ${failed}, fuel in engine ${sim.outputs.pooled.toFixed(3)} kg`);
    expect(failed).toBeGreaterThanOrEqual(5);
    expect(sim.outputs.lit).toBe(0);
    expect(sim.outputs.pooled).toBeGreaterThan(0.04);
    expect(sim.inputs.hpCock).toBe(0);
    expect(await runChecklistHeadless(sim, list('blowout')), 'blow-out checklist').toBe(-1);
    note(`after motoring: ${sim.outputs.pooled.toFixed(3)} kg`);
    expect(sim.outputs.pooled).toBeLessThan(0.03);
    sim.setFault('igniters', false);
    run(sim, 30);
    expect(await runChecklistHeadless(sim, list('start')), 'second start').toBe(-1);
    expect(sim.outputs.running).toBe(1);
  });

  test('weak battery: a hung start', () => {
    const sim = fresh((s) => s.setFault('weakBattery', true));
    const w = watch();
    manualStart(sim, w);
    run(sim, 10, w);
    note(`weak battery: N ${(sim.outputs.n * 100).toFixed(1)} %, peak N ${(w.peakN * 100).toFixed(1)} %, peak EGT ${w.peakEgt.toFixed(0)} C, lit ${sim.outputs.lit}, running ${sim.outputs.running}\n  ${w.messages.join('\n  ')}`);
    expect(sim.outputs.running).toBe(0);
    expect(w.peakN).toBeLessThan(0.3);
  });

  test('bleed valve stuck shut: a quick acceleration surges at part speed', async () => {
    const sim = await running();
    sim.setFault('bleedClosed', true);
    run(sim, 5);
    expect(sim.outputs.running).toBe(1);
    sim.setInput('throttle', 1);
    const w = watch();
    run(sim, 6, w);
    note(`bleed shut: ${w.surges} surges, N ${(sim.outputs.n * 100).toFixed(0)} %`);
    expect(w.surges).toBeGreaterThan(0);
  });

  test('bleed valve stuck open: less thrust and a hotter turbine at full speed', async () => {
    const healthy = await running();
    healthy.setInput('throttle', 1);
    run(healthy, 25);
    const sim = await running();
    sim.setFault('bleedOpen', true);
    sim.setInput('throttle', 1);
    run(sim, 25);
    note(`bleed open: tsfc ${sim.outputs.tsfc.toFixed(1)} against ${healthy.outputs.tsfc.toFixed(1)}, thrust ${sim.outputs.thrust.toFixed(0)} against ${healthy.outputs.thrust.toFixed(0)} N, EGT ${sim.outputs.egt.toFixed(0)} against ${healthy.outputs.egt.toFixed(0)} C, N ${(sim.outputs.n * 100).toFixed(1)} %`);
    expect(sim.outputs.bleed).toBe(1);
    expect(sim.outputs.thrust).toBeLessThan(healthy.outputs.thrust * 0.95);
    expect(sim.outputs.tsfc).toBeGreaterThan(healthy.outputs.tsfc * 1.04);
  });

  test('compressor damage: less thrust for more temperature', async () => {
    const healthy = await running();
    healthy.setInput('throttle', 0.8);
    run(healthy, 25);
    const sim = await running();
    sim.setFault('fod', true);
    sim.setInput('throttle', 0.8);
    run(sim, 25);
    note(`damage: thrust ${sim.outputs.thrust.toFixed(0)} against ${healthy.outputs.thrust.toFixed(0)} N, EGT ${sim.outputs.egt.toFixed(0)} against ${healthy.outputs.egt.toFixed(0)} C, margin ${(sim.outputs.surgeMargin * 100).toFixed(0)} against ${(healthy.outputs.surgeMargin * 100).toFixed(0)} %`);
    expect(sim.outputs.thrust).toBeLessThan(healthy.outputs.thrust * 0.97);
    expect(sim.outputs.egt).toBeGreaterThan(healthy.outputs.egt + 10);
    expect(sim.outputs.surgeMargin).toBeLessThan(healthy.outputs.surgeMargin);
  });

  test('intake icing: the surge margin shrinks', async () => {
    const sim = await running();
    sim.setInput('throttle', 0.5);
    run(sim, 15);
    const before = sim.outputs.surgeMargin;
    sim.setFault('inletIce', true);
    const w = watch();
    run(sim, 10, w);
    note(`icing: margin ${(before * 100).toFixed(0)} -> ${(sim.outputs.surgeMargin * 100).toFixed(0)} %, surges ${w.surges}`);
    expect(sim.outputs.surgeMargin).toBeLessThan(before - 0.08);
    sim.setInput('throttle', 1);
    run(sim, 8, w);
    note(`icing, slammed: surges ${w.surges}`);
    expect(w.surges).toBeGreaterThan(0);
  });

  test('tank pump failed: idles, but starves when asked for power', async () => {
    const sim = await running();
    sim.setFault('lpPump', true);
    run(sim, 6);
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.fuelPressure).toBeLessThan(0.3e5);
    sim.setInput('throttle', 1);
    run(sim, 15);
    note(`no tank pump: N ${(sim.outputs.n * 100).toFixed(0)} %, fuel ${(sim.outputs.fuelFlow * 1e3).toFixed(0)} g/s, limit ${sim.fuelLimit}`);
    expect(sim.outputs.n).toBeLessThan(0.6);
    expect(sim.fuelLimit).toBe('starved');
  });

  test('oil leak: pressure collapses and the rotor seizes', async () => {
    const sim = await running();
    sim.setFault('oilLeak', true);
    sim.setInput('throttle', 0.6);
    const w = watch();
    let tLow = -1;
    const t0 = sim.time;
    for (let k = 0; k < 400 && sim.outputs.seized < 0.5; k++) {
      run(sim, 0.5, w);
      if (tLow < 0 && sim.outputs.oilPressure < 1e5) tLow = sim.time - t0;
    }
    note(`oil leak: pressure lost after ${tLow.toFixed(0)} s, seized after ${(sim.time - t0).toFixed(0)} s`);
    expect(tLow).toBeGreaterThan(20);
    expect(sim.outputs.seized).toBe(1);
    expect(sim.outputs.n).toBe(0);
    expect(sim.outputs.lit).toBe(0);
  });
});

describe('housekeeping', () => {
  test('reset returns a cold, still, healthy engine', async () => {
    const sim = await running();
    sim.setFault('fod', true);
    sim.setInput('throttle', 1);
    run(sim, 10);
    sim.reset();
    const o = sim.outputs;
    expect(o.n).toBe(0);
    expect(o.lit).toBe(0);
    expect(o.egt).toBeCloseTo(15, 0);
    expect(sim.faults.fod).toBe(false);
    expect(sim.inputs.throttle).toBe(0);
    expect(sim.inputs.hpCock).toBe(0);
    expect(o.fuelQty).toBe(600);
  });

  test('nothing ever goes non-finite, whatever the operator does', () => {
    const sim = fresh();
    const ids = Object.keys(sim.inputs);
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let k = 0; k < 400; k++) {
      const id = ids[Math.floor(rnd() * ids.length)];
      const max = id === 'airspeed' ? 280 : id === 'altitude' ? 11000 : id === 'oat' ? 45 : id === 'warmup' ? 30 : id === 'starter' ? 2 : 1;
      const v = id === 'throttle' || max > 2 ? rnd() * max : Math.round(rnd() * max);
      sim.setInput(id, v);
      if (rnd() < 0.05) sim.setFault(Object.keys(sim.faults)[Math.floor(rnd() * 8)], rnd() < 0.5);
      run(sim, 0.4);
      for (const [key, value] of Object.entries(sim.outputs)) expect(Number.isFinite(value), `${key} at step ${k}`).toBe(true);
    }
  });
});
