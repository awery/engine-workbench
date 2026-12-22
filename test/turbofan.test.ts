import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/turbofan/checklists';
import { TurbofanSim, fuelSchedules } from '../src/engines/turbofan/sim';
import { EGT_LIMIT, EGT_START_LIMIT, N1_REVERSE_MAX, N2_IDLE, VIB_LIMIT } from '../src/engines/turbofan/spec';

/**
 * Behaviour of the turbofan as an operator meets it: the procedures work, the
 * control keeps both spools out of trouble, and every fault shows its symptoms.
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
  peakN1: number;
  surges: number;
  stalls: number;
  minLimit: Set<string>;
  messages: string[];
}

/** Run for a while, keeping track of the extremes and of what the engine reported. */
function run(sim: TurbofanSim, seconds: number, w?: Watch): void {
  const n = Math.ceil(seconds / 0.02);
  for (let k = 0; k < n; k++) {
    sim.step(0.02);
    for (const e of sim.drainEvents()) {
      if (!w) continue;
      if (e.kind === 'surge') {
        if ((e as { where?: number }).where === 0) w.stalls++;
        else w.surges++;
      }
      if (e.kind === 'message') w.messages.push((e as { text: string }).text);
    }
    if (w) {
      w.peakEgt = Math.max(w.peakEgt, sim.outputs.egt);
      w.peakN1 = Math.max(w.peakN1, sim.outputs.n1);
      w.minLimit.add(sim.fuelLimit);
    }
  }
}

const watch = (): Watch => ({ peakEgt: 0, peakN1: 0, surges: 0, stalls: 0, minLimit: new Set(), messages: [] });
const said = (w: Watch, words: string) => w.messages.some((m) => m.includes(words));

function fresh(setup?: (sim: TurbofanSim) => void): TurbofanSim {
  const sim = new TurbofanSim();
  sim.setInput('warmup', 30);
  setup?.(sim);
  return sim;
}

/** An engine started by the book and idling. */
async function running(setup?: (sim: TurbofanSim) => void): Promise<TurbofanSim> {
  const sim = fresh(setup);
  const failed = await runChecklistHeadless(sim, list('start'));
  expect(failed, 'start checklist').toBe(-1);
  expect(sim.outputs.running).toBe(1);
  sim.drainEvents();
  return sim;
}

/** Thrust lever to take-off and wait for the fan to settle. */
function takeoff(sim: TurbofanSim, w?: Watch): void {
  sim.setInput('throttle', 1);
  run(sim, 20, w);
}

const summary = (sim: TurbofanSim) => {
  const o = sim.outputs;
  return `N1 ${(o.n1 * 100).toFixed(1)} % N2 ${(o.n2 * 100).toFixed(1)} % thrust ${(o.thrust / 1000).toFixed(1)} kN EGT ${o.egt.toFixed(0)} C fuel ${(o.fuelFlow * 3600).toFixed(0)} kg/h BPR ${o.bpr.toFixed(2)} OPR ${o.opr.toFixed(1)}`;
};

describe('procedures', () => {
  test('a start on APU air reaches a steady ground idle without overheating', async () => {
    const sim = fresh();
    const w = watch();
    // the start checklist, watched step by step
    const done = runChecklistHeadless(sim, list('start'));
    const failed = await done;
    expect(failed, 'start checklist').toBe(-1);
    run(sim, 10, w);
    const o = sim.outputs;
    note(`start: running after ${sim.time.toFixed(1)} s; idle ${summary(sim)}`);
    expect(o.running).toBe(1);
    expect(o.lit).toBe(1);
    expect(o.n2).toBeGreaterThan(N2_IDLE - 0.02);
    expect(o.n2).toBeLessThan(N2_IDLE + 0.02);
    expect(o.n1).toBeGreaterThan(0.24);
    expect(o.n1).toBeLessThan(0.31);
    expect(o.egt).toBeGreaterThan(280);
    expect(o.egt).toBeLessThan(450);
    expect(o.thrust).toBeGreaterThan(4000);
    expect(o.thrust).toBeLessThan(9000);
    // the starter is off line, the start air shut off, the generator carrying the bus
    expect(o.starter).toBe(0);
    expect(o.startValve).toBe(0);
    expect(o.igniting).toBe(0);
    expect(sim.inputs.apuBleed).toBe(0);
    expect(sim.inputs.generator).toBe(1);
    expect(o.volts).toBeGreaterThan(26);
    expect(o.oilPressure).toBeGreaterThan(1.5e5);
    expect(o.surges + o.stalls).toBe(0);
    expect(sim.time).toBeLessThan(120);
  });

  test('the start stays inside its temperature limit, and the light-off is reported', () => {
    const sim = fresh();
    const w = watch();
    sim.setInput('battery', 1);
    sim.setInput('fuelPumps', 1);
    sim.setInput('apuBleed', 1);
    run(sim, 2, w);
    sim.setInput('startSwitch', 1);
    for (let k = 0; k < 6000 && !(sim.outputs.running > 0.5 && !sim.startMode); k++) {
      run(sim, 0.02, w);
      if (sim.outputs.n2 > 0.22) sim.setInput('startLever', 1);
    }
    note(`manual start: running at ${sim.time.toFixed(1)} s, peak EGT ${w.peakEgt.toFixed(0)} C`);
    expect(sim.outputs.running).toBe(1);
    expect(w.peakEgt).toBeGreaterThan(330);
    expect(w.peakEgt).toBeLessThan(EGT_START_LIMIT);
    expect(said(w, 'Light-off')).toBe(true);
    expect(said(w, 'Starter cut-out')).toBe(true);
    expect(sim.inputs.startSwitch).toBe(0);
  });

  test('take-off: rated thrust from a fan that does most of the work', async () => {
    const sim = await running();
    const w = watch();
    expect(await runChecklistHeadless(sim, list('takeoff')), 'take-off checklist').toBe(-1);
    // the checklist ends back at idle; hold take-off power for the figures
    takeoff(sim, w);
    const o = sim.outputs;
    note(`take-off: ${summary(sim)} bypass share ${(o.bypassShare * 100).toFixed(0)} % tsfc ${o.tsfc.toFixed(1)}`);
    expect(o.n1).toBeGreaterThan(0.99);
    expect(o.n1).toBeLessThan(1.01);
    expect(o.thrust).toBeGreaterThan(102000);
    expect(o.thrust).toBeLessThan(114000);
    expect(o.egt).toBeLessThan(EGT_LIMIT - 40);
    expect(o.egt).toBeGreaterThan(780);
    expect(o.fuelFlow * 3600).toBeGreaterThan(3700);
    expect(o.fuelFlow * 3600).toBeLessThan(4500);
    expect(o.bpr).toBeGreaterThan(4.6);
    expect(o.bpr).toBeLessThan(6.0);
    expect(o.opr).toBeGreaterThan(24);
    expect(o.opr).toBeLessThan(30);
    expect(o.bypassShare).toBeGreaterThan(0.68);
    expect(o.bypassShare).toBeLessThan(0.85);
    expect(o.vibN1).toBeLessThan(VIB_LIMIT);
    expect(w.surges + w.stalls).toBe(0);
    expect(sim.turbineDamage).toBe(0);
  });

  test('a slammed lever: the control meters the fuel, take-off thrust in about five seconds', async () => {
    const sim = await running();
    const w = watch();
    const f0 = sim.outputs.thrust;
    sim.setInput('throttle', 1);
    let t95 = -1;
    for (let k = 0; k < 1000 && t95 < 0; k++) {
      run(sim, 0.02, w);
      if (sim.outputs.thrust > 0.95 * 107700) t95 = k * 0.02;
    }
    run(sim, 10, w);
    note(`slam: ${(f0 / 1000).toFixed(1)} kN to 95 % thrust in ${t95.toFixed(1)} s, peak EGT ${w.peakEgt.toFixed(0)} C, peak N1 ${(w.peakN1 * 100).toFixed(1)} %`);
    expect(t95).toBeGreaterThan(3);
    expect(t95).toBeLessThan(6.5);
    expect(w.minLimit.has('acc')).toBe(true);
    expect(w.surges + w.stalls).toBe(0);
    expect(w.peakEgt).toBeLessThan(EGT_LIMIT);
    expect(w.peakN1).toBeLessThan(1.03);
  });

  test('a chopped lever: the heavy fan lags the core down, and the flame holds', async () => {
    const sim = await running();
    takeoff(sim);
    const w = watch();
    sim.setInput('throttle', 0);
    run(sim, 1.5, w);
    // the fan's inertia holds it above the steady running line for the core's speed
    const sch = fuelSchedules();
    const n2c = sim.n2Corrected;
    const k = sch.n2.findIndex((v) => v >= n2c);
    const steadyN1 = sch.n1[k - 1] + ((sch.n1[k] - sch.n1[k - 1]) * (n2c - sch.n2[k - 1])) / (sch.n2[k] - sch.n2[k - 1]);
    note(`chop: after 1.5 s N1c ${(sim.n1Corrected * 100).toFixed(1)} % against ${(steadyN1 * 100).toFixed(1)} % steady at N2c ${(n2c * 100).toFixed(1)} %`);
    expect(sim.n1Corrected).toBeGreaterThan(steadyN1 + 0.03);
    run(sim, 13.5, w);
    note(`chop: after 15 s ${summary(sim)}`);
    expect(w.minLimit.has('dec')).toBe(true);
    expect(sim.outputs.lit).toBe(1);
    expect(sim.outputs.n1).toBeLessThan(0.31);
    expect(sim.outputs.n2).toBeGreaterThan(N2_IDLE - 0.03);
    expect(w.surges + w.stalls).toBe(0);
  });

  test('reverse thrust: the sleeves slide aft and the fan air is turned forward', async () => {
    const sim = await running();
    sim.setInput('reverse', 0.15);
    run(sim, 3);
    expect(sim.outputs.reverser).toBeGreaterThan(0.97);
    sim.setInput('reverse', 1);
    const w = watch();
    run(sim, 12, w);
    const o = sim.outputs;
    note(`reverse: ${summary(sim)} fan ${(o.thrustBypass / 1000).toFixed(1)} kN core ${(o.thrustCore / 1000).toFixed(1)} kN`);
    expect(o.thrust).toBeLessThan(-15000);
    expect(o.thrustBypass).toBeLessThan(-25000);
    // the core still pushes forward: its jet is not reversed
    expect(o.thrustCore).toBeGreaterThan(0);
    expect(w.peakN1).toBeLessThan(N1_REVERSE_MAX + 0.015);
    expect(w.surges + w.stalls).toBe(0);
    // and back
    sim.setInput('reverse', 0.15);
    run(sim, 10);
    sim.setInput('reverse', 0);
    run(sim, 6);
    expect(sim.outputs.reverser).toBeLessThan(0.01);
    expect(sim.outputs.thrust).toBeGreaterThan(0);
  });

  test('the reverse checklist runs itself, and the reverser stays locked in the air', async () => {
    const sim = await running();
    expect(await runChecklistHeadless(sim, list('reverse')), 'reverse checklist').toBe(-1);
    expect(sim.outputs.reverser).toBeLessThan(0.02);
    sim.setInput('altitude', 3000);
    sim.setInput('reverse', 1);
    const w = watch();
    run(sim, 6, w);
    expect(sim.outputs.reverser).toBe(0);
    expect(said(w, 'locked out in the air')).toBe(true);
  });

  test('shutdown: the flame goes out with the fuel and both spools coast down', async () => {
    const sim = await running();
    const t0 = sim.time;
    expect(await runChecklistHeadless(sim, list('shutdown')), 'shutdown checklist').toBe(-1);
    note(`shutdown took ${(sim.time - t0).toFixed(0)} s`);
    expect(sim.outputs.lit).toBe(0);
    expect(sim.outputs.fuelFlow).toBe(0);
    expect(sim.inputs.battery).toBe(0);
    run(sim, 180);
    expect(sim.outputs.n2).toBeLessThan(0.01);
    expect(sim.outputs.n1).toBeLessThan(0.01);
  });

  test('the price of bleed air: at the same fan speed, more fuel and a hotter turbine', async () => {
    const sim = await running();
    expect(await runChecklistHeadless(sim, list('bleed')), 'bleed checklist').toBe(-1);
    // and the same by hand, to see the figures
    sim.setInput('bleedDemand', 0);
    sim.setInput('engineBleed', 1);
    sim.setInput('throttle', 0.75);
    run(sim, 15);
    const egt0 = sim.outputs.egt;
    const fuel0 = sim.outputs.fuelFlow;
    const n10 = sim.outputs.n1;
    sim.setInput('bleedDemand', 2);
    run(sim, 15);
    note(`bleed: EGT ${egt0.toFixed(0)} -> ${sim.outputs.egt.toFixed(0)} C, fuel ${(fuel0 * 3600).toFixed(0)} -> ${(sim.outputs.fuelFlow * 3600).toFixed(0)} kg/h, bleed ${sim.outputs.bleedFlow.toFixed(2)} kg/s`);
    expect(Math.abs(sim.outputs.n1 - n10)).toBeLessThan(0.01);
    expect(sim.outputs.bleedFlow).toBeGreaterThan(0.5);
    expect(sim.outputs.egt).toBeGreaterThan(egt0 + 10);
    expect(sim.outputs.fuelFlow).toBeGreaterThan(fuel0 * 1.02);
  });
});

describe('the air around it', () => {
  test('flat rated: the same thrust up to 30 °C, then less, inside the limit', async () => {
    const sim = await running();
    takeoff(sim);
    const f15 = sim.outputs.thrust;
    sim.setInput('oat', 30);
    run(sim, 20);
    const f30 = sim.outputs.thrust;
    const n130 = sim.outputs.n1;
    sim.setInput('oat', 45);
    run(sim, 20);
    note(`flat rating: ${(f15 / 1000).toFixed(1)} kN at 15 C, ${(f30 / 1000).toFixed(1)} kN at 30 C (N1 ${(n130 * 100).toFixed(1)} %), ${(sim.outputs.thrust / 1000).toFixed(1)} kN at 45 C, EGT ${sim.outputs.egt.toFixed(0)} C`);
    expect(Math.abs(f30 - f15) / f15).toBeLessThan(0.02);
    expect(n130).toBeGreaterThan(1.0);
    expect(sim.outputs.thrust).toBeLessThan(f15 * 0.95);
    expect(sim.outputs.egt).toBeLessThan(EGT_LIMIT);
  });

  test('thrust falls with speed and with height', async () => {
    const sim = await running();
    takeoff(sim);
    const f0 = sim.outputs.thrust;
    sim.setInput('airspeed', 120);
    run(sim, 15);
    const fSpeed = sim.outputs.thrust;
    sim.setInput('airspeed', 0);
    sim.setInput('altitude', 6000);
    run(sim, 15);
    note(`thrust ${(f0 / 1000).toFixed(1)} kN static, ${(fSpeed / 1000).toFixed(1)} kN at 120 m/s, ${(sim.outputs.thrust / 1000).toFixed(1)} kN at 6000 m`);
    expect(fSpeed).toBeLessThan(f0 * 0.85);
    expect(sim.outputs.thrust).toBeLessThan(f0 * 0.7);
    for (const v of Object.values(sim.outputs)) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('faults', () => {
  test('fan blade damage: the fan shakes and gives less thrust', async () => {
    const sim = await running((s) => s.setFault('fanDamage', true));
    const w = watch();
    takeoff(sim, w);
    note(`fan damage: ${summary(sim)} vib ${sim.outputs.vibN1.toFixed(1)}`);
    expect(sim.outputs.vibN1).toBeGreaterThan(VIB_LIMIT);
    expect(sim.outputs.thrust).toBeLessThan(103000);
    expect(said(w, 'Fan vibration high')).toBe(true);
  });

  test('worn turbine: a hotter engine, over its limit on a hot day', async () => {
    const healthy = await running();
    takeoff(healthy);
    const sim = await running((s) => s.setFault('hotSection', true));
    takeoff(sim);
    const egt15 = sim.outputs.egt;
    const w = watch();
    sim.setInput('oat', 30);
    run(sim, 20, w);
    note(`worn turbine: EGT ${egt15.toFixed(0)} C against ${healthy.outputs.egt.toFixed(0)} C healthy; ${sim.outputs.egt.toFixed(0)} C at 30 C`);
    expect(egt15).toBeGreaterThan(healthy.outputs.egt + 20);
    expect(sim.outputs.egt).toBeGreaterThan(EGT_LIMIT);
    expect(said(w, 'turbine is worn')).toBe(true);
  });

  test('bleed valves stuck shut: the booster stalls when the lever is chopped', async () => {
    for (const stuck of [false, true]) {
      const sim = await running((s) => s.setFault('vbvStuck', stuck));
      takeoff(sim);
      const w = watch();
      sim.setInput('throttle', 0);
      run(sim, 12, w);
      note(`chop with valves ${stuck ? 'stuck' : 'working'}: ${w.stalls} booster stalls`);
      if (stuck) {
        expect(w.stalls).toBeGreaterThan(0);
        expect(said(w, 'Booster stall')).toBe(true);
      } else expect(w.stalls).toBe(0);
      // either way the engine carries on
      expect(sim.outputs.lit).toBe(1);
    }
  });

  test('stator vanes misrigged: the core compressor surges as the engine accelerates', async () => {
    const sim = await running((s) => s.setFault('vsvRigging', true));
    const w = watch();
    takeoff(sim, w);
    note(`misrigged vanes: ${w.surges} surges, ${w.stalls} booster stalls, then ${summary(sim)}`);
    expect(w.surges).toBeGreaterThan(0);
    expect(said(w, 'Compressor stall')).toBe(true);
    // the control's surge recovery gets it to power in the end
    expect(sim.outputs.n1).toBeGreaterThan(0.97);
  });

  test('start valve stuck open: the start checklist stops, and the starter races and fails', async () => {
    const sim = fresh((s) => s.setFault('startValve', true));
    const failed = await runChecklistHeadless(sim, list('start'));
    // the checklist cannot get past the step that waits for the valve to close
    const step = list('start').steps[failed];
    note(`stuck valve: the start checklist stops at "${step?.text}"`);
    expect(failed).toBeGreaterThan(-1);
    expect(step.text).toContain('starter cuts out');
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.startValve).toBe(1);
    sim.setInput('engineBleed', 1);
    sim.setInput('bleedDemand', 1);
    const w = watch();
    run(sim, 60, w);
    expect(said(w, 'START VALVE OPEN')).toBe(true);
    expect(sim.outputs.starterFailed).toBe(1);
    // a starter that has failed will not start the engine again
    expect(said(w, 'cannot be started again')).toBe(true);
  });

  test('dead igniters: a wet start, cleared by motoring', async () => {
    const sim = fresh((s) => s.setFault('igniters', true));
    const w = watch();
    sim.setInput('battery', 1);
    sim.setInput('fuelPumps', 1);
    sim.setInput('apuBleed', 1);
    sim.setInput('startSwitch', 1);
    run(sim, 12, w);
    sim.setInput('startLever', 1);
    run(sim, 20, w);
    expect(sim.outputs.lit).toBe(0);
    expect(sim.outputs.pooled).toBeGreaterThan(0.2);
    expect(said(w, 'igniters give no spark')).toBe(true);
    // fuel off, then the motoring procedure blows the fuel out
    sim.setInput('startLever', 0);
    sim.setInput('startSwitch', 0);
    run(sim, 20);
    expect(await runChecklistHeadless(sim, list('motoring')), 'motoring checklist').toBe(-1);
    note(`wet start: ${sim.outputs.pooled.toFixed(3)} left after motoring`);
    // far below what makes a torching light-off
    expect(sim.outputs.pooled).toBeLessThan(0.08);
  });

  test('a wet start not blown out: the next light-off torches', async () => {
    const sim = fresh((s) => s.setFault('igniters', true));
    sim.setInput('battery', 1);
    sim.setInput('fuelPumps', 1);
    sim.setInput('apuBleed', 1);
    sim.setInput('startSwitch', 1);
    run(sim, 12);
    sim.setInput('startLever', 1);
    run(sim, 20);
    // the plugs are changed, and the start tried again straight away
    sim.setFault('igniters', false);
    const w = watch();
    let torch = 0;
    for (let k = 0; k < 1500 && !sim.outputs.lit; k++) {
      sim.step(0.02);
      for (const e of sim.drainEvents()) {
        if (e.kind === 'lightoff') torch = (e as unknown as { torch: number }).torch;
        if (e.kind === 'message') w.messages.push((e as { text: string }).text);
      }
    }
    note(`wet light-off: torch ${torch.toFixed(2)}`);
    expect(sim.outputs.lit).toBe(1);
    expect(torch).toBeGreaterThan(0.4);
    expect(said(w, 'long flame')).toBe(true);
  });

  test('oil leak: the pressure collapses and the core seizes', async () => {
    const sim = await running((s) => s.setFault('oilLeak', true));
    const w = watch();
    run(sim, 200, w);
    expect(said(w, 'No oil pressure')).toBe(true);
    expect(sim.outputs.seized).toBe(1);
    expect(sim.outputs.n2).toBe(0);
    expect(sim.outputs.lit).toBe(0);
  });

  test('reverser jammed: the control holds the engine at reverse idle', async () => {
    const sim = await running((s) => s.setFault('reverserJam', true));
    const w = watch();
    sim.setInput('reverse', 1);
    run(sim, 10, w);
    expect(sim.outputs.reverser).toBeGreaterThan(0.05);
    expect(sim.outputs.reverser).toBeLessThan(0.5);
    expect(sim.outputs.n1).toBeLessThan(0.3);
    expect(said(w, 'jammed')).toBe(true);
  });
});

describe('housekeeping', () => {
  test('reset returns a cold, still, healthy engine', async () => {
    const sim = await running();
    sim.setFault('fanDamage', true);
    sim.setInput('throttle', 1);
    run(sim, 10);
    sim.reset();
    const o = sim.outputs;
    expect(o.n1).toBe(0);
    expect(o.n2).toBe(0);
    expect(o.lit).toBe(0);
    expect(o.egt).toBeCloseTo(15, 0);
    expect(sim.faults.fanDamage).toBe(false);
    expect(sim.inputs.throttle).toBe(0);
    expect(sim.inputs.startLever).toBe(0);
    expect(o.reverser).toBe(0);
    expect(o.oilQty).toBeGreaterThan(19);
  });

  test('nothing ever goes non-finite, whatever the operator does', () => {
    const sim = fresh();
    const ids = Object.keys(sim.inputs);
    let seed = 24680;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const faults = Object.keys(sim.faults);
    for (let k = 0; k < 400; k++) {
      const id = ids[Math.floor(rnd() * ids.length)];
      const max = id === 'airspeed' ? 260 : id === 'altitude' ? 11000 : id === 'oat' ? 50 : id === 'warmup' ? 30 : id === 'startSwitch' || id === 'bleedDemand' ? 2 : 1;
      const v = id === 'throttle' || id === 'reverse' || max > 2 ? rnd() * max : Math.round(rnd() * max);
      sim.setInput(id, v);
      if (rnd() < 0.05) sim.setFault(faults[Math.floor(rnd() * faults.length)], rnd() < 0.5);
      run(sim, 0.4);
      for (const [key, value] of Object.entries(sim.outputs)) expect(Number.isFinite(value), `${key} at step ${k}`).toBe(true);
    }
  });
});
