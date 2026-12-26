import { describe, expect, test, vi } from 'vitest';
import { forget } from '../src/core/memory';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/wankel/checklists';
import { boostMap, sparkMap } from '../src/engines/wankel/ecu';
import { ECC, IDLE_RPM, LIMIT_RPM, N_CH, R_GEN, TIP, V_DISP, WIDTH } from '../src/engines/wankel/params';
import { WankelSim } from '../src/engines/wankel/sim';

/**
 * Behaviour of the two-rotor engine as an operator meets it: the procedures
 * work, it makes the power it should, and every fault shows its symptoms. Set
 * SIM_VERBOSE=1 to print the figures.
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
  cuts: number;
  broken: number;
  exhausts: number[];
  messages: string[];
}
const watch = (): Watch => ({ minRpm: 1e9, maxRpm: 0, knocks: 0, cuts: 0, broken: 0, exhausts: [0, 0], messages: [] });

function run(sim: WankelSim, seconds: number, w?: Watch): void {
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n; k++) {
    sim.step(0.01);
    for (const e of sim.drainEvents()) {
      if (!w) continue;
      if (e.kind === 'knock') w.knocks++;
      if (e.kind === 'boostCut') w.cuts++;
      if (e.kind === 'sealBreaks') w.broken++;
      if (e.kind === 'exhaust') w.exhausts[(e as unknown as { rotor: number }).rotor]++;
      if (e.kind === 'message') w.messages.push((e as { text: string }).text);
    }
    if (w) {
      w.minRpm = Math.min(w.minRpm, sim.outputs.rpm);
      w.maxRpm = Math.max(w.maxRpm, sim.outputs.rpm);
    }
  }
}

/** Turn the key and let go when it fires. Returns how long that took, or Infinity if it did not. */
function crank(sim: WankelSim, limit = 12, w?: Watch): number {
  sim.setInput('ignition', 2);
  let t = 0;
  for (; t < limit && !(sim.outputs.rpm > 500 && sim.outputs.fireRate > 0.3); t += 0.05) run(sim, 0.05, w);
  sim.setInput('ignition', 1);
  run(sim, 3, w);
  return sim.outputs.running > 0.5 ? t : Infinity;
}

function warmEngine(setup?: (sim: WankelSim) => void): WankelSim {
  const sim = new WankelSim();
  sim.setInput('warmup', 30);
  setup?.(sim);
  expect(crank(sim), 'starts').toBeLessThan(5);
  for (let k = 0; k < 200 && sim.outputs.coolant < 84; k++) run(sim, 1);
  run(sim, 6);
  expect(sim.outputs.running, 'still running when warm').toBe(1);
  sim.setInput('warmup', 5);
  sim.drainEvents();
  return sim;
}

/** Work through a procedure by hand: the steps are looked at as the panel does it. Returns what lets time pass and tells how many are done. */
function byHand(sim: WankelSim, id: string): (seconds: number) => number {
  const { steps } = list(id);
  let done = 0;
  forget(sim);
  return (seconds) => {
    for (let t = 0; t < seconds; t += 0.1) {
      run(sim, 0.1);
      while (done < steps.length && steps[done].done(sim)) done++;
    }
    return done;
  };
}

function hold(sim: WankelSim, rpm: number, pedal: number, seconds = 6, w?: Watch): void {
  sim.setInput('holdRpm', rpm);
  sim.setInput('dynoMode', 2);
  sim.setInput('throttle', pedal);
  run(sim, seconds, w);
}

/** Crank with nothing to fire and read the six pressures, in bar. */
function test6(sim: WankelSim): number[] {
  sim.setInput('throttle', 0);
  sim.setInput('dynoMode', 0);
  sim.setInput('ignition', 0);
  run(sim, 8);
  sim.setInput('crankTest', 1);
  sim.setInput('throttle', 1);
  sim.setInput('ignition', 2);
  run(sim, 4);
  sim.setInput('ignition', 1);
  run(sim, 3);
  sim.setInput('crankTest', 0);
  sim.setInput('throttle', 0);
  return Array.from({ length: N_CH }, (_, i) => sim.outputs[`comp${i + 1}`] / 1e5);
}

describe('layout', () => {
  test('two rotors of 654 cc', () => {
    // each chamber sweeps 3·√3·e·R·b
    expect(V_DISP).toBeCloseTo(3 * Math.sqrt(3) * ECC * (R_GEN + TIP) * WIDTH, 9);
    expect(V_DISP * 1e6).toBeGreaterThan(650);
    expect(V_DISP * 1e6).toBeLessThan(658);
  });

  test('the control unit maps', () => {
    // less boost towards the red line, less advance the more there is of it
    expect(boostMap(3500)).toBeGreaterThan(155e3);
    expect(boostMap(7000)).toBeLessThan(boostMap(3500) - 15e3);
    expect(sparkMap(3000, 1.6)).toBeLessThan(sparkMap(3000, 0.6));
  });
});

describe('procedures', () => {
  test('start: a fast idle on a cold engine', async () => {
    const sim = new WankelSim();
    expect(await runChecklistHeadless(sim, list('start'))).toBe(-1);
    run(sim, 15);
    const o = sim.outputs;
    note(`cold idle ${o.rpm.toFixed(0)} rpm, target ${o.idleTarget.toFixed(0)}`);
    expect(o.running).toBe(1);
    expect(o.starter).toBe(0);
    expect(o.idleTarget).toBeGreaterThan(1000);
    expect(Math.abs(o.rpm - o.idleTarget)).toBeLessThan(180);
    expect(o.oilPressure).toBeGreaterThan(1.5e5);
    expect(o.charging).toBe(1);
  });

  test('warm-up: the idle comes down, uneven but steady', async () => {
    const sim = new WankelSim();
    expect(await runChecklistHeadless(sim, list('start'))).toBe(-1);
    expect(await runChecklistHeadless(sim, list('warmup'))).toBe(-1);
    const w = watch();
    run(sim, 8, w);
    note(`warm idle ${w.minRpm.toFixed(0)}-${w.maxRpm.toFixed(0)} rpm, λ ${sim.outputs.lambda.toFixed(2)}, plug side ${sim.outputs.housingHot.toFixed(0)}, intake side ${sim.outputs.housingCold.toFixed(0)} C`);
    expect(w.minRpm).toBeGreaterThan(IDLE_RPM - 60);
    expect(w.maxRpm).toBeLessThan(IDLE_RPM + 60);
    expect(sim.outputs.lambda).toBeGreaterThan(0.96);
    expect(sim.outputs.lambda).toBeLessThan(1.04);
    expect(sim.outputs.mil).toBe(0);
  });

  test.each(['pull', 'revs', 'plugs', 'knock'])('%s runs itself, from a cold and dead engine too', async (id) => {
    const sim = new WankelSim();
    expect(await runChecklistHeadless(sim, list(id))).toBe(-1);
    run(sim, 14);
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.rpm).toBeLessThan(1100);
    expect(sim.rot.some((r) => r.broken.includes(true))).toBe(false);
  });

  test('compression test, twice over', async () => {
    const sim = new WankelSim();
    for (let k = 0; k < 2; k++) expect(await runChecklistHeadless(sim, list('compression'))).toBe(-1);
    expect(crank(sim), 'starts again afterwards').toBeLessThan(5);
    // what an earlier test has shown does not count for this one
    sim.setFault('apexSeal', true);
    expect(await runChecklistHeadless(sim, list('compression')), 'with a worn seal').toBe(-1);
    const later = byHand(sim, 'compression');
    sim.setInput('crankTest', 1);
    sim.setInput('throttle', 1);
    expect(later(3), 'by hand, before cranking').toBe(2);
  });

  test('the two plugs, by hand and in no hurry', () => {
    const sim = warmEngine();
    const after = byHand(sim, 'plugs');
    hold(sim, 4000, 1, 0);
    expect(after(10)).toBe(1);
    sim.setInput('plugs', 1);
    expect(after(6)).toBe(2);
    sim.setInput('plugs', 2);
    expect(after(6)).toBe(3);
  });

  test('a flooded engine by hand: the lamp says how long to crank', () => {
    for (const id of ['flood', 'start']) {
      const sim = new WankelSim();
      sim.setFault('flooded', true);
      const after = byHand(sim, id);
      after(0.5);
      sim.setInput('ignition', 2);
      after(3);
      sim.setInput('throttle', 1);
      for (let t = 0; t < 30 && sim.outputs.flooded > 0.5; t += 0.1) after(0.1);
      expect(sim.outputs.flooded).toBe(0);
      sim.setInput('throttle', 0);
      expect(after(0.5), id).toBeGreaterThanOrEqual(3);
      after(3);
      sim.setInput('ignition', 1);
      expect(after(12), id).toBe(list(id).steps.length);
    }
  });

  test('warm-up from hard running on the brake', async () => {
    const sim = warmEngine();
    hold(sim, 6000, 1, 5);
    expect(await runChecklistHeadless(sim, list('warmup'))).toBe(-1);
  });

  test('flood it and clear it, cold, twice, and warm', async () => {
    const sim = new WankelSim();
    expect(await runChecklistHeadless(sim, list('flood')), 'cold').toBe(-1);
    expect(await runChecklistHeadless(sim, list('flood')), 'again').toBe(-1);
    const hot = warmEngine();
    expect(await runChecklistHeadless(hot, list('flood')), 'warm').toBe(-1);
  });

  test('shutdown after hard running: cooled first, no complaint', async () => {
    const sim = warmEngine();
    hold(sim, 5000, 1, 8);
    expect(sim.outputs.turbineTemp).toBeGreaterThan(600);
    expect(await runChecklistHeadless(sim, list('shutdown'))).toBe(-1);
    expect(sim.outputs.rpm).toBeLessThan(30);
    expect(sim.outputs.wet).toBeLessThan(0.2);
  });
});

describe('performance', () => {
  test('about 275 N·m at 3500 rpm and 150 kW at 6500, running rich', () => {
    const sim = warmEngine();
    hold(sim, 1500, 1, 6);
    const low = sim.outputs.torque;
    hold(sim, 3500, 1, 6);
    const peak = { ...sim.outputs };
    const w = watch();
    hold(sim, 6500, 1, 6, w);
    const top = { ...sim.outputs };
    note(`1500: ${low.toFixed(0)} N·m; 3500: ${peak.torque.toFixed(0)} N·m at ${(peak.map / 1e5).toFixed(2)} bar; 6500: ${(top.power / 1e3).toFixed(0)} kW, λ ${top.lambda.toFixed(2)}, exhaust ${top.egt.toFixed(0)} C, ${((top.fuelFlow * 3.6e9) / top.power).toFixed(0)} g/kWh`);
    expect(low).toBeLessThan(0.75 * peak.torque);
    expect(peak.torque).toBeGreaterThan(260);
    expect(peak.torque).toBeLessThan(290);
    expect(top.power).toBeGreaterThan(142e3);
    expect(top.power).toBeLessThan(157e3);
    expect(top.lambda).toBeLessThan(0.92);
    // thirstier than any piston engine of its day
    expect((top.fuelFlow * 3.6e9) / top.power).toBeGreaterThan(320);
    expect(w.knocks).toBe(0);
    expect(w.cuts).toBe(0);
  });

  test('starts and idles wherever the bench can take it', () => {
    for (const [altitude, oat] of [[0, -25], [0, 40], [4500, -25], [4500, 15], [4500, 40]]) {
      const sim = new WankelSim();
      sim.setInput('altitude', altitude);
      sim.setInput('oat', oat);
      sim.reset();
      expect(crank(sim), `${altitude} m, ${oat} °C`).toBeLessThan(5);
      run(sim, 15);
      expect(Math.abs(sim.outputs.rpm - sim.outputs.idleTarget), `${altitude} m, ${oat} °C`).toBeLessThan(150);
    }
  });

  test('one exhaust pulse from each rotor for every turn of the shaft', () => {
    const sim = warmEngine();
    hold(sim, 3000, 0.4, 4);
    const w = watch();
    run(sim, 2, w);
    expect(w.exhausts[0]).toBeGreaterThanOrEqual(98);
    expect(w.exhausts[0]).toBeLessThanOrEqual(102);
    expect(Math.abs(w.exhausts[0] - w.exhausts[1])).toBeLessThanOrEqual(1);
    expect(sim.outputs.rotorRpm).toBeCloseTo(sim.outputs.rpm / 3);
  });

  test('revs freely to the limiter and comes back to idle', () => {
    const sim = warmEngine();
    const w = watch();
    sim.setInput('throttle', 0.6);
    run(sim, 4, w);
    expect(w.maxRpm).toBeGreaterThan(LIMIT_RPM - 100);
    expect(w.maxRpm).toBeLessThan(LIMIT_RPM + 350);
    expect(w.messages.some((m) => m.includes('buzzer'))).toBe(true);
    sim.setInput('throttle', 0);
    const back = watch();
    run(sim, 14, back);
    note(`back at idle: lowest ${back.minRpm.toFixed(0)}, now ${sim.outputs.rpm.toFixed(0)}`);
    expect(back.minRpm).toBeGreaterThan(550);
    expect(sim.outputs.rpm).toBeLessThan(IDLE_RPM + 100);
  });

  test.each([-20, 0, 30])('starts at %i °C and settles at its fast idle', (oat) => {
    const sim = new WankelSim();
    sim.setInput('oat', oat);
    sim.reset();
    expect(crank(sim)).toBeLessThan(4);
    run(sim, 17);
    note(`${oat} C: ${sim.outputs.rpm.toFixed(0)} rpm, target ${sim.outputs.idleTarget.toFixed(0)}`);
    expect(Math.abs(sim.outputs.rpm - sim.outputs.idleTarget)).toBeLessThan(150);
  });

  test('burns oil by design', () => {
    const sim = warmEngine();
    const before = sim.oilQty;
    sim.setInput('warmup', 30);
    hold(sim, 5000, 1, 40);
    const litresAnHour = ((before - sim.oilQty) / (40 * 30)) * 3600;
    note(`oil: ${litresAnHour.toFixed(2)} L an hour at full load`);
    expect(litresAnHour).toBeGreaterThan(0.05);
    expect(litresAnHour).toBeLessThan(0.6);
  });
});

describe('faults', () => {
  test('worn apex seal: two chambers low, the third sound', () => {
    const healthy = test6(warmEngine());
    const sim = warmEngine();
    sim.setFault('apexSeal', true);
    run(sim, 20);
    expect(sim.outputs.running, 'still idles').toBe(1);
    const worn = test6(sim);
    note(`sound ${healthy.map((p) => p.toFixed(1)).join(' ')}; worn ${worn.map((p) => p.toFixed(1)).join(' ')} bar`);
    for (const p of healthy) expect(p).toBeGreaterThan(7.4);
    const low = worn.map((p) => p < 6.8);
    expect(low.slice(0, 3).filter(Boolean)).toHaveLength(2);
    expect(low.slice(3).filter(Boolean)).toHaveLength(0);
    // oil in the plug holes brings it back up
    sim.setInput('ignition', 0);
    run(sim, 3);
    sim.trigger('oilShot');
    const oiled = test6(sim);
    expect(Math.min(...oiled)).toBeGreaterThan(Math.min(...worn) + 0.8);
  });

  test('flooded: will not start until the pedal is held down', () => {
    const sim = new WankelSim();
    sim.setFault('flooded', true);
    const before = crank(sim, 25);
    expect(before).toBe(Infinity);
    expect(sim.outputs.flooded, 'trying makes it no drier').toBe(1);
    sim.setInput('throttle', 1);
    sim.setInput('ignition', 2);
    run(sim, 14);
    expect(sim.outputs.flooded).toBe(0);
    sim.setInput('throttle', 0);
    expect(crank(sim, 10)).toBeLessThan(10);
  });

  test('failed metering pump: the seals run dry and wear', () => {
    const sim = warmEngine();
    sim.setFault('oilMetering', true);
    hold(sim, 5000, 1, 3);
    const before = sim.outputs.torque;
    sim.setInput('warmup', 30);
    const w = watch();
    hold(sim, 5000, 1, 25, w);
    note(`dry seals: film ${sim.outputs.film.toFixed(2)}, wear ${sim.outputs.wear.toFixed(2)}, ${before.toFixed(0)} -> ${sim.outputs.torque.toFixed(0)} N·m`);
    expect(sim.outputs.film).toBeLessThan(0.1);
    expect(sim.outputs.wear).toBeGreaterThan(0.3);
    expect(sim.outputs.torque).toBeLessThan(0.7 * before);
    expect(w.messages.some((m) => m.includes('running dry'))).toBe(true);
  });

  test('leaking coolant seal: white smoke and a falling level', () => {
    const healthy = warmEngine();
    const sim = warmEngine();
    sim.setFault('coolantSeal', true);
    run(sim, 10);
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.smokeWater).toBeGreaterThan(healthy.outputs.smokeWater + 0.2);
    sim.setInput('warmup', 30);
    run(sim, 20);
    expect(sim.outputs.coolantLevel).toBeLessThan(0.95);
  });

  test('leaking coolant seal: starts all the same, in a white cloud, cold and warm', () => {
    for (const sim of [new WankelSim(), warmEngine()]) {
      sim.setInput('ignition', 0);
      run(sim, 8);
      sim.setFault('coolantSeal', true);
      run(sim, 1);
      expect(crank(sim)).toBeLessThan(6);
      const cloud = sim.outputs.smokeWater;
      run(sim, 25);
      expect(sim.outputs.smokeWater).toBeLessThan(0.75 * cloud);
    }
  });

  test('dead leading plug: runs on, with less torque and hotter exhaust from that rotor', () => {
    const sim = warmEngine();
    hold(sim, 4000, 1, 6);
    const before = { ...sim.outputs };
    sim.setFault('leadingPlug', true);
    run(sim, 6);
    note(`dead plug: ${before.torque.toFixed(0)} -> ${sim.outputs.torque.toFixed(0)} N·m, exhaust ${before.egt.toFixed(0)} -> ${sim.outputs.egt.toFixed(0)} C`);
    expect(sim.outputs.torque).toBeLessThan(0.94 * before.torque);
    expect(sim.outputs.torque).toBeGreaterThan(0.75 * before.torque);
    expect(sim.outputs.egt).toBeGreaterThan(before.egt + 10);
  });

  test('wastegate stuck shut: overboost and fuel cuts', () => {
    const sim = warmEngine();
    sim.setFault('wastegate', true);
    const w = watch();
    hold(sim, 4500, 1, 8, w);
    expect(w.cuts).toBeGreaterThan(0);
    expect(sim.milCode).toBe('OVERBOOST');
  });

  test('split hose: boost falls short, mixture rich, a stored code', () => {
    const sim = warmEngine();
    hold(sim, 3500, 1, 6);
    const before = { ...sim.outputs };
    sim.setFault('boostLeak', true);
    run(sim, 10);
    note(`split hose: ${before.torque.toFixed(0)} -> ${sim.outputs.torque.toFixed(0)} N·m, map ${(before.map / 1e3).toFixed(0)} -> ${(sim.outputs.map / 1e3).toFixed(0)} kPa`);
    expect(sim.outputs.map).toBeLessThan(before.map - 15e3);
    expect(sim.outputs.turboRpm).toBeGreaterThan(before.turboRpm);
    expect(sim.outputs.phi).toBeGreaterThan(before.phi + 0.1);
    expect(sim.milCode).toBe('UNDERBOOST');
  });

  test('low octane: knock takes the torque, and forcing it breaks a seal for good', () => {
    const sim = warmEngine();
    hold(sim, 4000, 1, 6);
    const before = sim.outputs.torque;
    sim.setFault('lowOctane', true);
    const w = watch();
    let marked = false;
    for (let t = 0; t < 8; t += 0.02) {
      run(sim, 0.02, w);
      marked ||= sim.ch.some((c) => c.trKnock.includes(1));
    }
    note(`low octane: ${before.toFixed(0)} -> ${sim.outputs.torque.toFixed(0)} N·m, retard ${sim.outputs.knockRetard.toFixed(1)}`);
    expect(w.knocks).toBeGreaterThan(0);
    expect(marked, 'the view can tell in which chamber').toBe(true);
    expect(sim.outputs.torque).toBeLessThan(0.9 * before);
    expect(w.broken).toBe(0);
    sim.setInput('sparkTrim', 15);
    sim.setInput('boostTrim', 0.3);
    run(sim, 30, w);
    expect(w.broken).toBeGreaterThan(0);
    // the pattern of a broken seal: two of three gone
    sim.setInput('sparkTrim', 0);
    sim.setInput('boostTrim', 0);
    const p = test6(sim);
    expect(p.filter((x) => x < 2).length).toBeGreaterThanOrEqual(2);
  });

  test('blocked oil cooler: the coolant looks fine while the oil boils away its strength', () => {
    const sim = warmEngine();
    sim.setFault('oilCooler', true);
    sim.setInput('warmup', 20);
    hold(sim, 5500, 1, 5);
    note(`blocked cooler: oil ${sim.outputs.oilTemp.toFixed(0)} C, coolant ${sim.outputs.coolant.toFixed(0)} C`);
    expect(sim.outputs.oilTemp).toBeGreaterThan(125);
    expect(sim.outputs.coolant).toBeLessThan(108);
    run(sim, 20);
    expect(sim.outputs.seized).toBe(1);
  });

  test('flat battery: the starter only clicks', () => {
    const sim = new WankelSim();
    sim.setFault('flatBattery', true);
    expect(crank(sim, 6)).toBe(Infinity);
  });
});

describe('robustness', () => {
  test('nothing goes out of bounds whatever is done to the controls', () => {
    const sim = new WankelSim();
    let seed = 4242;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const faults = Object.keys(sim.faults);
    for (let k = 0; k < 90; k++) {
      sim.setInput('ignition', rnd() < 0.15 ? 0 : rnd() < 0.3 ? 2 : 1);
      sim.setInput('throttle', rnd() < 0.4 ? 0 : rnd());
      sim.setInput('dynoMode', Math.floor(rnd() * 3));
      sim.setInput('brake', rnd());
      sim.setInput('holdRpm', 1000 + 6000 * rnd());
      sim.setInput('plugs', Math.floor(rnd() * 3));
      sim.setInput('sparkTrim', -15 + 30 * rnd());
      sim.setInput('boostTrim', -0.4 + 0.7 * rnd());
      sim.setInput('altitude', 4500 * rnd());
      sim.setInput('oat', -25 + 65 * rnd());
      sim.setInput('crankTest', rnd() < 0.1 ? 1 : 0);
      sim.setInput('warmup', 1 + 29 * rnd());
      if (rnd() < 0.3) sim.setFault(faults[Math.floor(rnd() * faults.length)], rnd() < 0.5);
      if (rnd() < 0.1) sim.trigger('oilShot');
      if (rnd() < 0.04) sim.reset();
      run(sim, 1 + 2 * rnd());
      for (const [name, v] of Object.entries(sim.outputs)) expect(Number.isFinite(v), name).toBe(true);
      expect(sim.outputs.rpm).toBeLessThan(9000);
      expect(sim.outputs.map).toBeGreaterThan(5e3);
      expect(sim.outputs.map).toBeLessThan(4e5);
      expect(sim.outputs.egt).toBeLessThan(1300);
    }
  });

  test('the same inputs give the same run', () => {
    const [a, b] = [new WankelSim(), new WankelSim()];
    for (const s of [a, b]) {
      crank(s);
      hold(s, 3000, 0.7, 2);
    }
    expect(b.outputs).toEqual(a.outputs);
  });

  test('a reset gives a new engine, whatever was done to the old one', () => {
    const sim = warmEngine();
    sim.setFault('lowOctane', true);
    sim.setInput('sparkTrim', 15);
    sim.setInput('boostTrim', 0.3);
    hold(sim, 4000, 1, 25);
    expect(sim.rot.some((r) => r.broken.includes(true))).toBe(true);
    sim.reset();
    const fresh = new WankelSim();
    sim.step(0.01);
    fresh.step(0.01);
    for (const [name, v] of Object.entries(fresh.outputs)) expect(sim.outputs[name], name).toBeCloseTo(v, 9);
    expect(crank(sim)).toBeLessThan(4);
  });
});
