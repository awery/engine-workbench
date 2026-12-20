import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/v8/checklists';
import { bankIntervals, FIRE_ANGLE, FIRING_ORDER, IDLE_RPM, REDLINE_RPM, V_DISP_TOTAL } from '../src/engines/v8/params';
import { V8Sim } from '../src/engines/v8/sim';

/**
 * Behaviour of the V8 as an operator meets it: the procedures work, the
 * control unit does its job, and every fault shows its symptoms.
 * Set SIM_VERBOSE=1 to print the figures behind each check.
 */

// several of these run minutes of engine time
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
  messages: string[];
}

const watch = (): Watch => ({ minRpm: 1e9, maxRpm: 0, knocks: 0, messages: [] });

/** Run for a while, keeping track of the extremes and of what the engine reported. */
function run(sim: V8Sim, seconds: number, w?: Watch): void {
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n; k++) {
    sim.step(0.01);
    for (const e of sim.drainEvents()) {
      if (!w) continue;
      if (e.kind === 'knock') w.knocks++;
      if (e.kind === 'message') w.messages.push((e as { text: string }).text);
    }
    if (w) {
      w.minRpm = Math.min(w.minRpm, sim.outputs.rpm);
      w.maxRpm = Math.max(w.maxRpm, sim.outputs.rpm);
    }
  }
}

function fresh(setup?: (sim: V8Sim) => void): V8Sim {
  const sim = new V8Sim();
  sim.setInput('warmup', 30);
  setup?.(sim);
  return sim;
}

/** Turn the key the way the checklist says, without the checklist. */
function crank(sim: V8Sim, w?: Watch, limit = 8): boolean {
  sim.setInput('ignition', 1);
  run(sim, 2.2, w);
  sim.setInput('ignition', 2);
  for (let t = 0; t < limit && !(sim.outputs.rpm > 450 && sim.outputs.fireRate > 0.5); t += 0.05) run(sim, 0.05, w);
  sim.setInput('ignition', 1);
  run(sim, 2, w);
  return sim.outputs.running > 0.5;
}

/** A warm engine at idle. */
function warmEngine(setup?: (sim: V8Sim) => void): V8Sim {
  const sim = fresh(setup);
  expect(crank(sim), 'starts').toBe(true);
  for (let k = 0; k < 200 && sim.outputs.coolant < 86; k++) run(sim, 1);
  run(sim, 12);
  expect(sim.outputs.running, 'still running when warm').toBe(1);
  sim.drainEvents();
  return sim;
}

/** Hold a speed on the dynamometer at a pedal position and let things settle. */
function hold(sim: V8Sim, rpm: number, pedal: number, seconds = 6, w?: Watch): void {
  sim.setInput('holdRpm', rpm);
  sim.setInput('dynoMode', 2);
  sim.setInput('throttle', pedal);
  run(sim, seconds, w);
}

describe('layout', () => {
  test('cross-plane firing order and its uneven banks', () => {
    expect(FIRING_ORDER).toEqual([1, 8, 7, 2, 6, 5, 4, 3]);
    // one cylinder fires every 90 degrees
    expect([...FIRE_ANGLE].sort((a, b) => a - b)).toEqual([0, 90, 180, 270, 360, 450, 540, 630]);
    // but within each bank the gaps are uneven: that is the V8 burble
    expect(bankIntervals(0)).toEqual([180, 270, 180, 90]);
    expect(bankIntervals(1)).toEqual([180, 90, 180, 270]);
    expect(V_DISP_TOTAL * 1e3).toBeGreaterThan(6.1);
    expect(V_DISP_TOTAL * 1e3).toBeLessThan(6.25);
  });
});

describe('procedures', () => {
  test('the start checklist runs itself: fast idle on a cold engine', async () => {
    const sim = new V8Sim();
    expect(await runChecklistHeadless(sim, list('start')), 'start checklist').toBe(-1);
    const w = watch();
    run(sim, 3, w);
    const o = sim.outputs;
    note(`cold idle: ${o.rpm.toFixed(0)} rpm (target ${o.idleTarget.toFixed(0)}), map ${(o.map / 1e3).toFixed(1)} kPa, phi ${o.phi.toFixed(2)}, oil ${(o.oilPressure / 1e5).toFixed(1)} bar`);
    expect(o.running).toBe(1);
    expect(o.starter).toBe(0);
    expect(sim.inputs.ignition).toBe(1);
    expect(o.idleTarget).toBeGreaterThan(900);
    expect(Math.abs(o.rpm - o.idleTarget)).toBeLessThan(150);
    expect(o.phi).toBeGreaterThan(1.03);
    expect(o.closedLoop).toBe(0);
    expect(o.oilPressure).toBeGreaterThan(1.5e5);
    expect(o.charging).toBe(1);
  });

  test('warm-up: the idle comes down and the oxygen sensors take over', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('start')), 'start checklist').toBe(-1);
    expect(await runChecklistHeadless(sim, list('warmup')), 'warm-up checklist').toBe(-1);
    const w = watch();
    run(sim, 8, w);
    const o = sim.outputs;
    note(`warm idle: ${w.minRpm.toFixed(0)}-${w.maxRpm.toFixed(0)} rpm, map ${(o.map / 1e3).toFixed(1)} kPa, lambda ${o.lambda.toFixed(2)}, fuel ${(o.fuelFlowL * 3600).toFixed(2)} L/h, spark ${o.spark.toFixed(0)}, oil ${(o.oilPressure / 1e5).toFixed(1)} bar`);
    expect(w.minRpm).toBeGreaterThan(IDLE_RPM - 45);
    expect(w.maxRpm).toBeLessThan(IDLE_RPM + 45);
    expect(o.closedLoop).toBe(1);
    expect(o.lambdaL).toBeGreaterThan(0.96);
    expect(o.lambdaL).toBeLessThan(1.04);
    expect(o.map).toBeGreaterThan(26e3);
    expect(o.map).toBeLessThan(37e3);
    expect(o.fuelFlowL * 3600).toBeGreaterThan(1.6);
    expect(o.fuelFlowL * 3600).toBeLessThan(3.2);
    expect(o.oilPressure).toBeGreaterThan(1.5e5);
    expect(o.mil).toBe(0);
  });

  test('the power run traces the torque curve and ends back at idle', async () => {
    const sim = warmEngine();
    expect(await runChecklistHeadless(sim, list('pull')), 'power-run checklist').toBe(-1);
    run(sim, 3);
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.rpm).toBeLessThan(900);
    expect(sim.inputs.dynoMode).toBe(0);
  });

  test('load and stall: the engine lugs down and then stops', async () => {
    const sim = warmEngine();
    expect(await runChecklistHeadless(sim, list('lug')), 'load checklist').toBe(-1);
    expect(sim.outputs.running).toBe(0);
    expect(sim.outputs.rpm).toBeLessThan(20);
    // and it starts again afterwards
    expect(crank(sim)).toBe(true);
  });

  test('the knock experiment finds the limit', async () => {
    const sim = warmEngine();
    expect(await runChecklistHeadless(sim, list('knock')), 'knock checklist').toBe(-1);
    run(sim, 4);
    expect(sim.outputs.running).toBe(1);
    expect(sim.cyl.every((c) => !c.failed)).toBe(true);
  });

  test('the misfire diagnosis runs through', async () => {
    const sim = warmEngine();
    expect(await runChecklistHeadless(sim, list('misfire')), 'misfire checklist').toBe(-1);
    expect(sim.faults.deadCoil).toBeFalsy();
    run(sim, 4);
    expect(sim.cyl[6].fireRate).toBeGreaterThan(0.8);
  });

  test('shutdown: key off stops the engine', async () => {
    const sim = warmEngine();
    hold(sim, 3000, 0.4, 3);
    expect(await runChecklistHeadless(sim, list('shutdown')), 'shutdown checklist').toBe(-1);
    expect(sim.outputs.rpm).toBeLessThan(5);
    expect(sim.inputs.ignition).toBe(0);
    expect(sim.inputs.dynoMode).toBe(0);
    run(sim, 2);
    expect(sim.outputs.fuelFlow).toBeLessThan(1e-5);
  });
});

describe('performance', () => {
  test('full-throttle torque and power are those of a 6.2 litre pushrod V8', () => {
    const sim = warmEngine();
    const at = (rpm: number) => {
      const w = watch();
      hold(sim, rpm, 1, 6, w);
      const o = sim.outputs;
      note(`WOT ${rpm}: ${o.torque.toFixed(0)} N·m, ${(o.power / 1e3).toFixed(0)} kW, lambda ${o.lambdaL.toFixed(2)}, spark ${o.spark.toFixed(0)}, knock retard ${o.knockRetard.toFixed(1)}, egt ${o.egtL.toFixed(0)} C`);
      expect(w.knocks, `no knock on good fuel at ${rpm}`).toBe(0);
      return { torque: o.torque, power: o.power, lambda: o.lambdaL, egt: o.egtL };
    };
    const low = at(1500);
    const mid = at(4000);
    const top = at(5900);
    expect(low.torque).toBeGreaterThan(460);
    expect(low.torque).toBeLessThan(540);
    expect(mid.torque).toBeGreaterThan(560);
    expect(mid.torque).toBeLessThan(610);
    expect(top.torque).toBeLessThan(mid.torque - 40);
    expect(top.power).toBeGreaterThan(305e3);
    expect(top.power).toBeLessThan(335e3);
    // power enrichment
    expect(mid.lambda).toBeGreaterThan(0.84);
    expect(mid.lambda).toBeLessThan(0.9);
    expect(top.egt).toBeGreaterThan(780);
    expect(top.egt).toBeLessThan(1000);
    expect(sim.outputs.coolant).toBeLessThan(112);
  });

  test('part load: stoichiometric and efficient', () => {
    const sim = warmEngine();
    hold(sim, 2500, 0.2, 10);
    const o = sim.outputs;
    const bsfc = (o.fuelFlow * 3.6e9) / Math.max(o.power, 1);
    note(`2500 rpm, 20 % pedal: ${o.torque.toFixed(0)} N·m, map ${(o.map / 1e3).toFixed(0)} kPa, lambda ${o.lambdaL.toFixed(2)}/${o.lambdaR.toFixed(2)}, bsfc ${bsfc.toFixed(0)} g/kWh`);
    expect(o.closedLoop).toBe(1);
    expect(Math.abs(o.lambdaL - 1)).toBeLessThan(0.04);
    expect(Math.abs(o.lambdaR - 1)).toBeLessThan(0.04);
    expect(Math.abs(o.trimL)).toBeLessThan(0.08);
    expect(o.torque).toBeGreaterThan(150);
    expect(o.torque).toBeLessThan(320);
    expect(bsfc).toBeGreaterThan(230);
    expect(bsfc).toBeLessThan(330);
  });

  test('thin air costs torque in proportion', () => {
    const sea = warmEngine();
    hold(sea, 4600, 1, 6);
    const high = warmEngine((s) => s.setInput('altitude', 3000));
    const w = watch();
    run(high, 4, w);
    expect(w.minRpm, 'idles at altitude').toBeGreaterThan(IDLE_RPM - 60);
    hold(high, 4600, 1, 6);
    const ratio = high.outputs.torque / sea.outputs.torque;
    note(`4600 rpm WOT: ${sea.outputs.torque.toFixed(0)} N·m at sea level, ${high.outputs.torque.toFixed(0)} at 3000 m (${(ratio * 100).toFixed(0)} %)`);
    expect(ratio).toBeGreaterThan(0.58);
    expect(ratio).toBeLessThan(0.74);
  });
});

describe('the control unit', () => {
  test('a free rev runs into the limiter and comes back to idle without stalling', () => {
    const sim = warmEngine();
    const up = watch();
    sim.setInput('throttle', 0.5);
    run(sim, 1.6, up);
    // held on the limiter with the fuel cut, it still counts as running
    expect(sim.outputs.running).toBe(1);
    sim.setInput('throttle', 0);
    const down = watch();
    run(sim, 7, down);
    const settled = watch();
    run(sim, 4, settled);
    note(`blip: peak ${up.maxRpm.toFixed(0)} rpm, lowest on the way back ${down.minRpm.toFixed(0)}, then ${settled.minRpm.toFixed(0)}-${settled.maxRpm.toFixed(0)}`);
    expect(up.maxRpm).toBeGreaterThan(REDLINE_RPM - 100);
    expect(up.maxRpm).toBeLessThan(REDLINE_RPM + 450);
    expect(down.minRpm).toBeGreaterThan(IDLE_RPM - 150);
    expect(settled.minRpm).toBeGreaterThan(IDLE_RPM - 50);
    expect(settled.maxRpm).toBeLessThan(IDLE_RPM + 60);
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.mil).toBe(0);
  });

  test('over-run: the fuel is cut while the dynamometer drives the engine, and comes back', () => {
    const sim = warmEngine();
    hold(sim, 3000, 0.3, 4);
    expect(sim.outputs.dfco).toBe(0);
    hold(sim, 3000, 0, 4);
    const o = sim.outputs;
    note(`over-run at 3000: fuel ${(o.fuelFlow * 1e3).toFixed(2)} g/s, dyno ${o.dynoTorque.toFixed(0)} N·m, map ${(o.map / 1e3).toFixed(0)} kPa`);
    expect(o.dfco).toBe(1);
    expect(o.running).toBe(1);
    expect(o.fuelFlow).toBeLessThan(2e-5);
    expect(o.dynoTorque).toBeLessThan(-40);
    sim.setInput('dynoMode', 0);
    const w = watch();
    run(sim, 8, w);
    expect(sim.outputs.dfco).toBe(0);
    expect(sim.outputs.running).toBe(1);
    expect(w.minRpm).toBeGreaterThan(IDLE_RPM - 150);
    expect(sim.outputs.mil).toBe(0);
  });

  test('a load at idle is met with more air', () => {
    const sim = warmEngine();
    const before = sim.outputs.map;
    sim.setInput('dynoMode', 1);
    // 35 N·m, arriving unannounced within a third of a second: the speed dips before the air can follow
    sim.setInput('brake', 0.05);
    const w = watch();
    run(sim, 10, w);
    const o = sim.outputs;
    note(`idle against the brake: ${w.minRpm.toFixed(0)}-${w.maxRpm.toFixed(0)} rpm, ${o.dynoTorque.toFixed(0)} N·m, map ${(before / 1e3).toFixed(0)} -> ${(o.map / 1e3).toFixed(0)} kPa`);
    expect(o.running).toBe(1);
    expect(o.dynoTorque).toBeGreaterThan(30);
    expect(o.map).toBeGreaterThan(before + 3e3);
    expect(w.minRpm).toBeGreaterThan(IDLE_RPM - 280);
    expect(Math.abs(o.rpm - IDLE_RPM)).toBeLessThan(60);
  });

  test('driving a load: the speed settles where torque meets the brake', () => {
    const sim = warmEngine();
    sim.setInput('dynoMode', 1);
    sim.setInput('throttle', 0.3);
    run(sim, 0.4);
    sim.setInput('brake', 0.4);
    run(sim, 10);
    const o = sim.outputs;
    note(`30 % pedal against 280 N·m: ${o.rpm.toFixed(0)} rpm, ${o.torque.toFixed(0)} N·m`);
    expect(o.rpm).toBeGreaterThan(2000);
    expect(o.rpm).toBeLessThan(REDLINE_RPM);
    expect(Math.abs(o.dynoTorque - 280)).toBeLessThan(8);
    expect(Math.abs(o.torque - o.dynoTorque)).toBeLessThan(20);
  });

  test('retarded spark costs torque and heats the exhaust', () => {
    const sim = warmEngine();
    hold(sim, 2500, 1, 6);
    const base = { torque: sim.outputs.torque, egt: sim.outputs.egtL };
    sim.setInput('sparkTrim', -15);
    run(sim, 8);
    const o = sim.outputs;
    note(`2500 WOT: ${base.torque.toFixed(0)} N·m / ${base.egt.toFixed(0)} C at the map's spark, ${o.torque.toFixed(0)} N·m / ${o.egtL.toFixed(0)} C at -15`);
    expect(o.torque).toBeLessThan(base.torque - 25);
    expect(o.egtL).toBeGreaterThan(base.egt + 30);
  });

  test('too much advance knocks, and the knock sensor takes it back', () => {
    const sim = warmEngine();
    hold(sim, 2500, 1, 5);
    sim.setInput('sparkTrim', 15);
    const w = watch();
    run(sim, 6, w);
    note(`+15 at 2500 WOT: ${w.knocks} knocks, retard ${sim.outputs.knockRetard.toFixed(1)}`);
    expect(w.knocks).toBeGreaterThan(5);
    expect(sim.outputs.knockRetard).toBeGreaterThan(3);
    expect(w.messages.some((m) => m.includes('Detonation'))).toBe(true);
  });

  test('the fuel trim really changes the mixture', () => {
    const sim = warmEngine();
    hold(sim, 2500, 0.2, 6);
    sim.setInput('fuelTrim', 0.2);
    run(sim, 6);
    note(`+20 % fuel: lambda ${sim.outputs.lambdaL.toFixed(2)}`);
    expect(sim.outputs.closedLoop).toBe(0);
    expect(sim.outputs.lambdaL).toBeGreaterThan(0.78);
    expect(sim.outputs.lambdaL).toBeLessThan(0.88);
    sim.setInput('fuelTrim', -0.2);
    run(sim, 6);
    note(`-20 % fuel: lambda ${sim.outputs.lambdaL.toFixed(2)}`);
    expect(sim.outputs.lambdaL).toBeGreaterThan(1.17);
  });

  test('a start at -25 C: rich, fast idle, thick oil', () => {
    const sim = new V8Sim();
    sim.setInput('oat', -25);
    sim.reset();
    sim.setInput('oat', -25);
    expect(sim.outputs.coolant).toBeLessThan(-20);
    const w = watch();
    expect(crank(sim, w, 12)).toBe(true);
    run(sim, 6, w);
    const o = sim.outputs;
    note(`-25 C: idle ${o.rpm.toFixed(0)} rpm, phi ${o.phi.toFixed(2)}, oil ${(o.oilPressure / 1e5).toFixed(1)} bar`);
    expect(o.running).toBe(1);
    expect(o.rpm).toBeGreaterThan(950);
    expect(o.phi).toBeGreaterThan(1.05);
    expect(o.oilPressure).toBeGreaterThan(3.5e5);
  });

  test('pedal on the floor while cranking injects nothing', () => {
    const sim = fresh();
    sim.setInput('ignition', 1);
    run(sim, 2.2);
    sim.setInput('throttle', 1);
    sim.setInput('ignition', 2);
    const w = watch();
    run(sim, 4.5, w);
    expect(sim.outputs.clearFlood).toBe(1);
    expect(sim.outputs.running).toBe(0);
    expect(sim.outputs.fuelFlow).toBeLessThan(1e-5);
    expect(w.messages.some((m) => m.includes('clear a flooded engine'))).toBe(true);
    sim.setInput('throttle', 0);
    for (let t = 0; t < 6 && sim.outputs.rpm < 450; t += 0.1) run(sim, 0.1);
    sim.setInput('ignition', 1);
    run(sim, 2);
    expect(sim.outputs.running).toBe(1);
  });

  test('the cooling system holds full power', () => {
    const sim = warmEngine((s) => s.setInput('oat', 35));
    hold(sim, 5900, 1, 40);
    const o = sim.outputs;
    note(`full power at 35 C: coolant ${o.coolant.toFixed(0)} C, oil ${o.oilTemp.toFixed(0)} C, fan ${(o.fan * 100).toFixed(0)} %, thermostat ${(o.thermostat * 100).toFixed(0)} %`);
    expect(o.coolant).toBeLessThan(116);
    expect(o.coolant).toBeGreaterThan(90);
    expect(o.fan).toBeGreaterThan(0.3);
    expect(o.thermostat).toBeGreaterThan(0.9);
    expect(o.oilTemp).toBeLessThan(150);
    expect(o.boiling).toBe(0);
  });
});

describe('faults', () => {
  test('dead coil: a misfire code, a cool bank and a fooled oxygen sensor', () => {
    const sim = warmEngine();
    sim.setFault('deadCoil', true);
    const w = watch();
    run(sim, 14, w);
    hold(sim, 2500, 0.25, 12, w);
    const o = sim.outputs;
    note(`dead coil: code ${sim.milCode}, fire rate cyl 7 ${sim.cyl[6].fireRate.toFixed(2)}, trim ${(o.trimL * 100).toFixed(0)}/${(o.trimR * 100).toFixed(0)} %, egt ${o.egtL.toFixed(0)}/${o.egtR.toFixed(0)}`);
    expect(o.mil).toBe(1);
    expect(sim.milCode).toBe('P0307');
    expect(sim.cyl[6].fireRate).toBeLessThan(0.05);
    expect(sim.cyl[0].fireRate).toBeGreaterThan(0.9);
    expect(o.trimL).toBeGreaterThan(0.1);
    expect(Math.abs(o.trimR)).toBeLessThan(0.08);
    expect(o.egtL).toBeLessThan(o.egtR - 60);
    expect(w.messages.some((m) => m.includes('P0307'))).toBe(true);
  });

  test('clogged injector: one lean cylinder drags its bank rich', () => {
    const sim = warmEngine();
    sim.setFault('cloggedInjector', true);
    const w = watch();
    run(sim, 14, w);
    hold(sim, 2500, 0.25, 14, w);
    const o = sim.outputs;
    note(`clogged: code ${sim.milCode}, fire rate cyl 4 ${sim.cyl[3].fireRate.toFixed(2)}, trim ${(o.trimL * 100).toFixed(0)}/${(o.trimR * 100).toFixed(0)} %`);
    expect(o.mil).toBe(1);
    expect(o.trimR).toBeGreaterThan(0.15);
    expect(Math.abs(o.trimL)).toBeLessThan(0.08);
    expect(sim.cyl[3].fireRate).toBeLessThan(0.5);
    expect(w.messages.some((m) => m.includes('P0304') || m.includes('P0174'))).toBe(true);
  });

  test('vacuum leak: lean at idle, harmless at load', () => {
    const sim = warmEngine();
    sim.setFault('vacuumLeak', true);
    const w = watch();
    run(sim, 22, w);
    const o = sim.outputs;
    note(`leak at idle: ${o.rpm.toFixed(0)} rpm, trim ${(o.trimL * 100).toFixed(0)}/${(o.trimR * 100).toFixed(0)} %, code ${sim.milCode}`);
    expect(o.running).toBe(1);
    expect(o.trimL).toBeGreaterThan(0.15);
    expect(o.trimR).toBeGreaterThan(0.15);
    expect(o.rpm).toBeLessThan(IDLE_RPM + 150);
    expect(o.mil).toBe(1);
    expect(['P0171', 'P0174']).toContain(sim.milCode);
    hold(sim, 3000, 0.3, 10);
    note(`leak at 3000 rpm, 30 %: trim ${(sim.outputs.trimL * 100).toFixed(0)} %`);
    expect(Math.abs(sim.outputs.trimL)).toBeLessThan(0.08);
  });

  test('weak pump: fine at idle, starved at full power', () => {
    const sim = warmEngine();
    hold(sim, 5500, 1, 5);
    const healthy = sim.outputs.torque;
    hold(sim, 800, 0, 2);
    sim.setInput('dynoMode', 0);
    run(sim, 3);
    sim.setFault('weakPump', true);
    const w = watch();
    run(sim, 6, w);
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.fuelPressure).toBeGreaterThan(3.3e5);
    expect(w.messages.length, 'no complaint at idle').toBe(0);
    hold(sim, 5500, 1, 8, w);
    const o = sim.outputs;
    note(`weak pump at 5500 WOT: rail ${(o.fuelPressure / 1e5).toFixed(1)} bar, ${o.torque.toFixed(0)} N·m (healthy ${healthy.toFixed(0)})`);
    expect(o.fuelPressure).toBeLessThan(2.6e5);
    expect(o.torque).toBeLessThan(healthy - 150);
    expect(w.messages.some((m) => m.includes('Fuel pressure is low'))).toBe(true);
  });

  test('low octane: knock, retard and lost torque at full load', () => {
    const sim = warmEngine();
    hold(sim, 2500, 1, 6);
    const good = { torque: sim.outputs.torque, egt: sim.outputs.egtL };
    expect(sim.outputs.knockRetard).toBeLessThan(0.5);
    sim.setFault('lowOctane', true);
    const w = watch();
    run(sim, 10, w);
    const o = sim.outputs;
    note(`low octane at 2500 WOT: ${w.knocks} knocks, retard ${o.knockRetard.toFixed(1)}, ${o.torque.toFixed(0)} N·m (was ${good.torque.toFixed(0)}), egt ${o.egtL.toFixed(0)} (was ${good.egt.toFixed(0)})`);
    expect(w.knocks).toBeGreaterThan(10);
    expect(o.knockRetard).toBeGreaterThan(4);
    expect(o.torque).toBeLessThan(good.torque - 8);
    expect(w.messages.some((m) => m.includes('Detonation'))).toBe(true);
    // light load is untroubled
    hold(sim, 2500, 0.15, 14);
    expect(sim.outputs.knockRetard).toBeLessThan(0.5);
  });

  test('thermostat stuck shut: boil-over, head gasket, seizure', () => {
    const sim = warmEngine();
    sim.setFault('thermostat', true);
    const w = watch();
    hold(sim, 3000, 0.4, 1, w);
    let boiled = false;
    for (let k = 0; k < 120 && sim.outputs.seized < 0.5; k++) {
      run(sim, 1, w);
      boiled ||= sim.outputs.boiling > 0.5;
    }
    note(`stuck thermostat: seized after ${sim.time.toFixed(0)} s, coolant level ${(sim.outputs.coolantLevel * 100).toFixed(0)} %`, w.messages);
    expect(boiled).toBe(true);
    expect(sim.gasket).toBe(true);
    expect(sim.outputs.seized).toBe(1);
    expect(sim.outputs.coolantLevel).toBeLessThan(0.5);
    expect(w.messages.some((m) => m.includes('Coolant temperature above the limit'))).toBe(true);
    expect(w.messages.some((m) => m.includes('boiling'))).toBe(true);
    expect(w.messages.some((m) => m.includes('Head gasket'))).toBe(true);
  });

  test('broken belt: no charge, and no coolant flow', () => {
    const sim = warmEngine();
    sim.setFault('belt', true);
    const w = watch();
    hold(sim, 2500, 0.3, 12, w);
    const o = sim.outputs;
    note(`belt off: ${o.volts.toFixed(1)} V, ${o.amps.toFixed(0)} A, coolant ${o.coolant.toFixed(0)} C`);
    expect(o.charging).toBe(0);
    expect(o.volts).toBeLessThan(12.9);
    expect(o.amps).toBeLessThan(-10);
    expect(o.coolant).toBeGreaterThan(112);
    expect(w.messages.some((m) => m.includes('alternator is not charging'))).toBe(true);
  });

  test('oil loss: pressure collapses and the engine seizes', () => {
    const sim = warmEngine();
    sim.setFault('oilLoss', true);
    const w = watch();
    hold(sim, 3000, 0.3, 1, w);
    for (let k = 0; k < 120 && sim.outputs.seized < 0.5; k++) run(sim, 1, w);
    note(`oil loss: seized after ${sim.time.toFixed(0)} s`);
    expect(sim.outputs.oilQty).toBeLessThan(0.5);
    expect(sim.outputs.seized).toBe(1);
    expect(sim.outputs.rpm).toBeLessThan(5);
    expect(w.messages.some((m) => m.includes('No oil pressure'))).toBe(true);
    // a seized engine cannot be cranked
    sim.setInput('dynoMode', 0);
    sim.setInput('throttle', 0);
    expect(crank(sim, undefined, 3)).toBe(false);
  });

  test('flat battery: a click and no start', () => {
    const sim = fresh((s) => s.setFault('flatBattery', true));
    const w = watch();
    expect(crank(sim, w, 4)).toBe(false);
    note(`flat battery: peak ${w.maxRpm.toFixed(0)} rpm`, w.messages);
    expect(w.maxRpm).toBeLessThan(80);
    expect(w.messages.some((m) => m.includes('Battery too weak'))).toBe(true);
  });
});
