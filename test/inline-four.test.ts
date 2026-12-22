import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/inline-four/checklists';
import { boostMap, camMap, plateFor, sparkMap } from '../src/engines/inline-four/ecu';
import { FIRE_ANGLE, FIRING_ORDER, IDLE_RPM, PIN_PHASE, V_DISP_TOTAL } from '../src/engines/inline-four/params';
import { InlineFourSim } from '../src/engines/inline-four/sim';

/**
 * Behaviour of the turbocharged four as an operator meets it: the procedures
 * work, the turbocharger, the cam phaser and the clutch do their jobs, and
 * every fault shows its symptoms. Set SIM_VERBOSE=1 to print the figures.
 */

vi.setConfig({ testTimeout: 90_000 });

const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};

const list = (id: string): Checklist => checklists.find((c) => c.id === id)!;

interface Watch {
  minRpm: number;
  maxRpm: number;
  knocks: number;
  surges: number;
  cuts: number;
  maxMap: number;
  messages: string[];
}

const watch = (): Watch => ({ minRpm: 1e9, maxRpm: 0, knocks: 0, surges: 0, cuts: 0, maxMap: 0, messages: [] });

function run(sim: InlineFourSim, seconds: number, w?: Watch): void {
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n; k++) {
    sim.step(0.01);
    for (const e of sim.drainEvents()) {
      if (!w) continue;
      if (e.kind === 'knock') w.knocks++;
      if (e.kind === 'surge') w.surges++;
      if (e.kind === 'boostCut') w.cuts++;
      if (e.kind === 'message') w.messages.push((e as { text: string }).text);
    }
    if (w) {
      w.minRpm = Math.min(w.minRpm, sim.outputs.rpm);
      w.maxRpm = Math.max(w.maxRpm, sim.outputs.rpm);
      w.maxMap = Math.max(w.maxMap, sim.outputs.map);
    }
  }
}

function fresh(setup?: (sim: InlineFourSim) => void): InlineFourSim {
  const sim = new InlineFourSim();
  sim.setInput('warmup', 30);
  setup?.(sim);
  return sim;
}

function crank(sim: InlineFourSim, w?: Watch, limit = 8): boolean {
  sim.setInput('ignition', 1);
  run(sim, 2.2, w);
  sim.setInput('ignition', 2);
  for (let t = 0; t < limit && !(sim.outputs.rpm > 450 && sim.outputs.fireRate > 0.5); t += 0.05) run(sim, 0.05, w);
  sim.setInput('ignition', 1);
  run(sim, 2, w);
  return sim.outputs.running > 0.5;
}

function warmEngine(setup?: (sim: InlineFourSim) => void): InlineFourSim {
  const sim = fresh(setup);
  expect(crank(sim), 'starts').toBe(true);
  for (let k = 0; k < 200 && sim.outputs.coolant < 88; k++) run(sim, 1);
  run(sim, 12);
  expect(sim.outputs.running, 'still running when warm').toBe(1);
  sim.drainEvents();
  return sim;
}

function hold(sim: InlineFourSim, rpm: number, pedal: number, seconds = 6, w?: Watch): void {
  sim.setInput('holdRpm', rpm);
  sim.setInput('dynoMode', 2);
  sim.setInput('throttle', pedal);
  run(sim, seconds, w);
}

/** Time from flooring the pedal at a held speed to the manifold reaching `share` of its final boost. */
function spool(sim: InlineFourSim, rpm: number, share = 0.9): number {
  hold(sim, rpm, 0.25, 6);
  const before = sim.outputs.map;
  sim.setInput('throttle', 1);
  const trace: number[] = [];
  for (let t = 0; t < 6; t += 0.05) {
    run(sim, 0.05);
    trace.push(sim.outputs.map);
  }
  const final = trace[trace.length - 1];
  const k = trace.findIndex((p) => p >= before + share * (final - before));
  return (k + 1) * 0.05;
}

describe('layout', () => {
  test('firing order and crankshaft', () => {
    expect(FIRING_ORDER).toEqual([1, 3, 4, 2]);
    expect([...FIRE_ANGLE].sort((a, b) => a - b)).toEqual([0, 180, 360, 540]);
    // a flat crankshaft: the outer pistons rise together, the inner pair fall
    expect(PIN_PHASE[0]).toBeCloseTo(PIN_PHASE[3]);
    expect(PIN_PHASE[1]).toBeCloseTo(PIN_PHASE[2]);
    expect(Math.abs(PIN_PHASE[0] - PIN_PHASE[1])).toBeCloseTo(Math.PI);
    expect(V_DISP_TOTAL * 1e3).toBeGreaterThan(1.98);
    expect(V_DISP_TOTAL * 1e3).toBeLessThan(2.01);
  });

  test('the control unit maps', () => {
    // the first part of the pedal opens the throttle progressively, the rest asks for boost
    expect(plateFor(0)).toBe(0);
    expect(plateFor(0.25)).toBeLessThan(0.1);
    expect(plateFor(0.6)).toBeCloseTo(1);
    expect(boostMap(1000)).toBeLessThan(110e3);
    expect(boostMap(2500)).toBeGreaterThan(210e3);
    expect(boostMap(6500)).toBeLessThan(boostMap(4000));
    // less advance under boost, more at light load and at speed
    expect(sparkMap(2000, 2.2)).toBeLessThan(sparkMap(2000, 1));
    expect(sparkMap(4000, 0.5)).toBeGreaterThan(sparkMap(2000, 0.5));
    // the cam is retarded at idle and advanced at part load
    expect(camMap(760, 0.3)).toBeLessThan(2);
    expect(camMap(2500, 0.6)).toBeGreaterThan(25);
  });
});

describe('procedures', () => {
  test('the start checklist runs itself: fast idle on a cold engine', async () => {
    const sim = new InlineFourSim();
    expect(await runChecklistHeadless(sim, list('start')), 'start checklist').toBe(-1);
    run(sim, 3);
    const o = sim.outputs;
    note(`cold idle: ${o.rpm.toFixed(0)} rpm (target ${o.idleTarget.toFixed(0)}), map ${(o.map / 1e3).toFixed(1)} kPa, rail ${(o.railPressure / 1e5).toFixed(0)} bar, oil ${(o.oilPressure / 1e5).toFixed(1)} bar`);
    expect(o.running).toBe(1);
    expect(o.starter).toBe(0);
    expect(o.idleTarget).toBeGreaterThan(1000);
    expect(Math.abs(o.rpm - o.idleTarget)).toBeLessThan(150);
    expect(o.railPressure).toBeGreaterThan(35e5);
    expect(o.oilPressure).toBeGreaterThan(1.5e5);
    expect(o.camPhase).toBeLessThan(6);
    expect(o.charging).toBe(1);
  });

  test('warm-up: the idle comes down and the oxygen sensor takes over', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('start')), 'start checklist').toBe(-1);
    expect(await runChecklistHeadless(sim, list('warmup')), 'warm-up checklist').toBe(-1);
    const w = watch();
    run(sim, 8, w);
    const o = sim.outputs;
    note(`warm idle: ${w.minRpm.toFixed(0)}-${w.maxRpm.toFixed(0)} rpm, map ${(o.map / 1e3).toFixed(1)} kPa, lambda ${o.lambda.toFixed(2)}, fuel ${(o.fuelFlowL * 3600).toFixed(2)} L/h`);
    expect(w.minRpm).toBeGreaterThan(IDLE_RPM - 45);
    expect(w.maxRpm).toBeLessThan(IDLE_RPM + 45);
    expect(o.closedLoop).toBe(1);
    expect(o.lambda).toBeGreaterThan(0.96);
    expect(o.lambda).toBeLessThan(1.04);
    expect(o.fuelFlowL * 3600).toBeGreaterThan(0.6);
    expect(o.fuelFlowL * 3600).toBeLessThan(1.4);
    expect(o.mil).toBe(0);
  });

  test('the power run traces the torque curve and ends back at idle', async () => {
    const sim = warmEngine();
    expect(await runChecklistHeadless(sim, list('pull')), 'power-run checklist').toBe(-1);
    run(sim, 3);
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.rpm).toBeLessThan(1000);
    expect(sim.inputs.dynoMode).toBe(0);
  });

  test('turbo lag: slow at 1800 rpm, quick at 3500', async () => {
    const sim = warmEngine();
    expect(await runChecklistHeadless(sim, list('lag')), 'lag checklist').toBe(-1);
    expect(sim.outputs.running).toBe(1);
  });

  test('cam timing: retarding costs low-speed torque, advancing ruins the idle', async () => {
    const sim = warmEngine();
    expect(await runChecklistHeadless(sim, list('cam')), 'cam checklist').toBe(-1);
    run(sim, 4);
    expect(sim.inputs.camMode).toBe(0);
  });

  test('pull away: from rest to 100 km/h through the gears', async () => {
    const sim = warmEngine();
    const w = watch();
    expect(await runChecklistHeadless(sim, list('road')), 'road checklist').toBe(-1);
    run(sim, 2, w);
    note(`0-100 km/h: ${sim.sprint.toFixed(1)} s, clutch ${sim.outputs.clutchTemp.toFixed(0)} C`);
    expect(sim.outputs.running).toBe(1);
    expect(sim.sprint).toBeGreaterThan(5);
    expect(sim.sprint).toBeLessThan(10);
  });

  test('shutdown: idles the turbocharger cool, then key off', async () => {
    const sim = warmEngine();
    hold(sim, 4500, 1, 8);
    expect(sim.outputs.turbineTemp).toBeGreaterThan(600);
    const w = watch();
    sim.drainEvents();
    expect(await runChecklistHeadless(sim, list('shutdown')), 'shutdown checklist').toBe(-1);
    run(sim, 2, w);
    expect(sim.outputs.rpm).toBeLessThan(5);
    expect(sim.inputs.ignition).toBe(0);
    expect(sim.outputs.fuelFlow).toBeLessThan(1e-5);
    expect(w.messages.some((m) => m.includes('cooks'))).toBe(false);
  });
});

describe('performance', () => {
  test('full-load torque and power of a two-litre turbocharged four', () => {
    const sim = warmEngine();
    const at = (rpm: number) => {
      const w = watch();
      hold(sim, rpm, 1, 7, w);
      const o = sim.outputs;
      note(`WOT ${rpm}: ${o.torque.toFixed(0)} N·m, ${(o.power / 1e3).toFixed(0)} kW, map ${(o.map / 1e3).toFixed(0)} kPa, turbo ${(o.turboRpm / 1e3).toFixed(0)}k, lambda ${o.lambda.toFixed(2)}, spark ${o.spark.toFixed(0)}, kr ${o.knockRetard.toFixed(1)}, egt ${o.egt.toFixed(0)} C, surge margin ${o.surgeMargin.toFixed(2)}`);
      expect(w.surges, `no surge at ${rpm}`).toBe(0);
      expect(w.cuts, `no overboost at ${rpm}`).toBe(0);
      return { torque: o.torque, power: o.power, map: o.map, egt: o.egt, lambda: o.lambda };
    };
    const low = at(1500);
    const plateau = at(3000);
    const top = at(6000);
    expect(low.torque).toBeGreaterThan(250);
    expect(low.torque).toBeLessThan(340);
    expect(plateau.torque).toBeGreaterThan(360);
    expect(plateau.torque).toBeLessThan(420);
    expect(plateau.map).toBeGreaterThan(200e3);
    expect(top.power).toBeGreaterThan(160e3);
    expect(top.power).toBeLessThan(200e3);
    // full power runs rich to keep the turbine below its limit
    expect(top.lambda).toBeLessThan(0.97);
    expect(top.egt).toBeLessThan(1000);
  });

  test('turbo lag shrinks with speed', () => {
    const sim = warmEngine();
    const slow = spool(sim, 1800);
    const quick = spool(sim, 3500);
    note(`spool to 90 %: ${slow.toFixed(2)} s at 1800 rpm, ${quick.toFixed(2)} s at 3500 rpm`);
    expect(slow).toBeGreaterThan(0.9);
    expect(slow).toBeLessThan(3);
    expect(quick).toBeLessThan(slow * 0.6);
  });

  test('thin air: the turbocharger makes up for it, up to its limit', () => {
    const sea = warmEngine();
    hold(sea, 3000, 1, 7);
    const high = warmEngine((s) => s.setInput('altitude', 3000));
    hold(high, 3000, 1, 7);
    note(`3000 rpm full load: sea level ${sea.outputs.torque.toFixed(0)} N·m at ${(sea.outputs.turboRpm / 1e3).toFixed(0)}k; 3000 m ${high.outputs.torque.toFixed(0)} N·m at ${(high.outputs.turboRpm / 1e3).toFixed(0)}k`);
    // the air is a quarter thinner, but the torque falls by much less
    expect(high.outputs.torque).toBeGreaterThan(0.8 * sea.outputs.torque);
    expect(high.outputs.turboRpm).toBeGreaterThan(sea.outputs.turboRpm);
  });
});

describe('turbocharger, clutch and control unit', () => {
  test('lifting off at boost: the diverter valve opens and nothing surges', () => {
    const sim = warmEngine();
    hold(sim, 3000, 1, 5);
    const w = watch();
    let dv = 0;
    sim.setInput('throttle', 0);
    for (let t = 0; t < 2; t += 0.02) {
      run(sim, 0.02, w);
      dv = Math.max(dv, sim.outputs.diverter);
    }
    expect(dv).toBeGreaterThan(0.8);
    expect(w.surges).toBe(0);
  });

  test('dumping the clutch at idle in first gear stalls the engine', () => {
    const sim = warmEngine();
    sim.setInput('dynoMode', 3);
    run(sim, 0.5);
    sim.setInput('clutch', 1);
    run(sim, 0.5);
    sim.setInput('gear', 1);
    run(sim, 0.5);
    expect(sim.outputs.gear).toBe(1);
    const w = watch();
    sim.setInput('clutch', 0);
    run(sim, 3, w);
    expect(sim.outputs.running).toBe(0);
    expect(w.messages.some((m) => m.includes('clutch'))).toBe(true);
  });

  test('a gear will not go in with the clutch up', () => {
    const sim = warmEngine();
    sim.setInput('dynoMode', 3);
    run(sim, 0.5);
    const w = watch();
    sim.setInput('gear', 2);
    run(sim, 0.5, w);
    expect(sim.outputs.gear).toBe(0);
    expect(sim.inputs.gear).toBe(0);
    expect(w.messages.some((m) => m.includes('clutch'))).toBe(true);
  });

  test('the starter needs the clutch pressed in ROAD mode', () => {
    const sim = fresh();
    sim.setInput('dynoMode', 3);
    run(sim, 0.2);
    sim.setInput('ignition', 1);
    run(sim, 2.2);
    sim.setInput('ignition', 2);
    run(sim, 1);
    expect(sim.outputs.starter).toBe(0);
    sim.setInput('clutch', 1);
    run(sim, 0.15);
    expect(sim.outputs.starter).toBe(1);
    run(sim, 2);
    expect(sim.outputs.running).toBe(1);
  });

  test('over-run in gear: the fuel is cut while the car drives the engine', () => {
    const sim = warmEngine();
    sim.setInput('dynoMode', 3);
    run(sim, 0.5);
    sim.setInput('clutch', 1);
    run(sim, 0.3);
    sim.setInput('gear', 3);
    run(sim, 0.3);
    sim.vCar = 25;
    sim.omegaD = (25 * 5.0) / 0.317;
    sim.setInput('clutch', 0);
    run(sim, 2.5);
    expect(sim.outputs.dfco).toBe(1);
    expect(sim.outputs.fuelFlow).toBeLessThan(2e-4);
  });

  test('more boost trim, more torque, until the knock sensor and the cut stop it', () => {
    const sim = warmEngine();
    hold(sim, 3000, 1, 6);
    const base = sim.outputs.torque;
    sim.setInput('boostTrim', 0.3);
    const w = watch();
    hold(sim, 3000, 1, 6, w);
    note(`boost trim +0.3 bar: ${base.toFixed(0)} -> ${sim.outputs.torque.toFixed(0)} N·m, map ${(sim.outputs.map / 1e3).toFixed(0)} kPa, kr ${sim.outputs.knockRetard.toFixed(1)}`);
    expect(sim.outputs.map).toBeGreaterThan(230e3);
    expect(sim.outputs.torque).toBeGreaterThan(base);
  });
});

describe('faults', () => {
  test('wastegate stuck shut: overboost, fuel cut, a stored code', () => {
    const sim = warmEngine();
    sim.setFault('wastegate', true);
    const w = watch();
    hold(sim, 3500, 1, 8, w);
    note(`stuck wastegate: max map ${(w.maxMap / 1e3).toFixed(0)} kPa, cuts ${w.cuts}, code ${sim.milCode}`);
    expect(w.maxMap).toBeGreaterThan(260e3);
    expect(w.cuts).toBeGreaterThan(0);
    expect(sim.milCode).toBe('P0234');
  });

  test('split charge-air hose: underboost, a hard-working turbocharger and a rich mixture', () => {
    const healthy = warmEngine();
    hold(healthy, 3000, 1, 7);
    const sim = warmEngine();
    sim.setFault('boostLeak', true);
    run(sim, 5);
    const idle = sim.outputs.rpm;
    hold(sim, 3000, 1, 8);
    const o = sim.outputs;
    note(`boost leak: idle ${idle.toFixed(0)}, ${o.torque.toFixed(0)} vs ${healthy.outputs.torque.toFixed(0)} N·m, map ${(o.map / 1e3).toFixed(0)}, turbo ${(o.turboRpm / 1e3).toFixed(0)}k vs ${(healthy.outputs.turboRpm / 1e3).toFixed(0)}k, phi ${o.phi.toFixed(2)}, code ${sim.milCode}`);
    expect(Math.abs(idle - IDLE_RPM)).toBeLessThan(60);
    expect(o.map).toBeLessThan(healthy.outputs.map - 15e3);
    expect(o.torque).toBeLessThan(healthy.outputs.torque - 40);
    expect(o.turboRpm).toBeGreaterThan(healthy.outputs.turboRpm);
    expect(o.phi).toBeGreaterThan(healthy.outputs.phi + 0.05);
    expect(sim.milCode).toBe('P0299');
  });

  test('failed diverter valve: the compressor surges on every lift-off', () => {
    const sim = warmEngine();
    sim.setFault('diverter', true);
    hold(sim, 3000, 1, 5);
    const w = watch();
    sim.setInput('throttle', 0);
    run(sim, 2, w);
    note(`diverter failed: ${w.surges} surge beats`);
    expect(w.surges).toBeGreaterThan(2);
  });

  test('stuck cam phaser: less torque low down and a timing code', () => {
    const healthy = warmEngine();
    hold(healthy, 1800, 1, 8);
    const sim = warmEngine();
    sim.setFault('camPhaser', true);
    const w = watch();
    hold(sim, 1800, 1, 8, w);
    note(`stuck phaser: ${sim.outputs.torque.toFixed(0)} vs ${healthy.outputs.torque.toFixed(0)} N·m at 1800, code ${sim.milCode}`);
    expect(sim.outputs.camPhase).toBeLessThan(1);
    expect(sim.outputs.torque).toBeLessThan(healthy.outputs.torque - 30);
    expect(sim.milCode).toBe('P0011');
  });

  test('dead coil: a quarter of the torque gone and a misfire code for cylinder 3', () => {
    const sim = warmEngine();
    sim.setFault('deadCoil', true);
    const w = watch();
    run(sim, 14, w);
    hold(sim, 2500, 0.3, 10, w);
    note(`dead coil: code ${sim.milCode}, fire rate cyl 3 ${sim.cyl[2].fireRate.toFixed(2)}, trim ${(sim.outputs.trim * 100).toFixed(0)} %`);
    expect(sim.outputs.mil).toBe(1);
    expect(sim.milCode).toBe('P0303');
    expect(sim.cyl[2].fireRate).toBeLessThan(0.05);
    expect(sim.cyl[0].fireRate).toBeGreaterThan(0.9);
    expect(sim.outputs.trim).toBeGreaterThan(0.1);
  });

  test('low-octane fuel: knock under boost, and torque taken away', () => {
    const healthy = warmEngine();
    hold(healthy, 2500, 1, 8);
    const sim = warmEngine();
    sim.setFault('lowOctane', true);
    hold(sim, 2500, 0.2, 4);
    const w = watch();
    hold(sim, 2500, 1, 8, w);
    note(`low octane: ${sim.outputs.torque.toFixed(0)} vs ${healthy.outputs.torque.toFixed(0)} N·m, kr ${sim.outputs.knockRetard.toFixed(1)}, knocks ${w.knocks}`);
    expect(w.knocks).toBeGreaterThan(5);
    expect(sim.outputs.knockRetard).toBeGreaterThan(4);
    expect(sim.outputs.torque).toBeLessThan(healthy.outputs.torque - 40);
  });

  test('worn clutch: it slips once the boost arrives', () => {
    const sim = warmEngine();
    sim.setFault('clutch', true);
    hold(sim, 2000, 0.2, 4);
    expect(sim.outputs.slipping).toBe(0);
    hold(sim, 3000, 1, 4);
    note(`worn clutch: engine ${sim.outputs.rpm.toFixed(0)} rpm, dyno ${sim.outputs.dynoRpm.toFixed(0)} rpm, clutch ${sim.outputs.clutchTemp.toFixed(0)} C`);
    expect(sim.outputs.rpm - sim.outputs.dynoRpm).toBeGreaterThan(200);
    expect(sim.outputs.clutchTemp).toBeGreaterThan(60);
  });

  test('thermostat stuck open: the engine never gets warm in cold air', () => {
    const sim = fresh((s) => {
      s.setInput('oat', 0);
      s.setFault('thermostat', true);
    });
    expect(crank(sim)).toBe(true);
    const w = watch();
    run(sim, 60, w);
    note(`thermostat open: coolant ${sim.outputs.coolant.toFixed(0)} C after 30 min, code ${sim.milCode}`);
    expect(sim.outputs.coolant).toBeLessThan(70);
    expect(sim.milCode).toBe('P0128');
  });

  test('oil loss: the cam phaser falls back, then the engine seizes', () => {
    const sim = warmEngine();
    hold(sim, 2500, 0.3, 4);
    sim.setFault('oilLoss', true);
    let phaserFell = false;
    for (let t = 0; t < 90 && sim.outputs.seized < 0.5; t += 1) {
      run(sim, 1);
      if (sim.outputs.oilPressure < 0.8e5 && sim.outputs.camPhase < 5 && sim.outputs.camCmd > 15) phaserFell = true;
    }
    expect(phaserFell).toBe(true);
    expect(sim.outputs.seized).toBe(1);
  });

  test('flat battery: no start', () => {
    const sim = fresh((s) => s.setFault('flatBattery', true));
    expect(crank(sim)).toBe(false);
  });
});
