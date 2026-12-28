import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/flat-four/checklists';
import { FlatFourSim } from '../src/engines/flat-four/sim';

/**
 * Behaviour of the flat-four as an operator meets it: the procedures work, the
 * mistakes have their consequences, and every fault shows its symptoms.
 * Set SIM_VERBOSE=1 to print the figures behind each check.
 */

// with the whole suite running in parallel, the longest of these can take more than the default 5 s
vi.setConfig({ testTimeout: 60_000 });

const PSI = 6894.76;
const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};

const list = (id: string): Checklist => checklists.find((c) => c.id === id)!;

function run(sim: FlatFourSim, seconds: number): void {
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n; k++) {
    sim.step(0.01);
    sim.drainEvents();
  }
}

/** A sim with thermal time sped up, so warm-up does not dominate the tests. */
function fresh(setup?: (sim: FlatFourSim) => void): FlatFourSim {
  const sim = new FlatFourSim();
  sim.setInput('warmup', 30);
  setup?.(sim);
  return sim;
}

/** An engine started by the book and idling. */
async function running(setup?: (sim: FlatFourSim) => void): Promise<FlatFourSim> {
  const sim = fresh(setup);
  const failed = await runChecklistHeadless(sim, list('start'));
  expect(failed, 'start checklist').toBe(-1);
  expect(sim.outputs.running).toBe(1);
  return sim;
}

/** Hold the starter for a while with the engine set up for a start, without the checklist. */
function crank(sim: FlatFourSim, primes: number, seconds: number): void {
  sim.setInput('master', 1);
  sim.setInput('fuelValve', 1);
  sim.setInput('fuelPump', 1);
  sim.setInput('mixture', 1);
  sim.setInput('throttle', 0.08);
  run(sim, 2);
  for (let k = 0; k < primes; k++) sim.trigger('prime');
  run(sim, 1);
  sim.setInput('ignition', 4);
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n && sim.outputs.running < 0.5; k++) {
    sim.step(0.01);
    sim.drainEvents();
  }
  sim.setInput('ignition', 3);
  run(sim, 1.5);
}

describe('procedures', () => {
  test('the cold start checklist ends with a steady idle and oil pressure', async () => {
    const sim = await running();
    const o = sim.outputs;
    note('idle', o.rpm.toFixed(0), 'rpm, oil', (o.oilPressure / PSI).toFixed(0), 'psi,', o.volts.toFixed(1), 'V');
    expect(o.rpm).toBeGreaterThan(850);
    expect(o.rpm).toBeLessThan(1200);
    expect(o.oilPressure).toBeGreaterThan(25 * PSI);
    expect(o.volts).toBeGreaterThan(13);
    expect(sim.inputs.fuelPump).toBe(0);
  });

  test('full throttle gives rated power, held at 2700 rpm by the governor', async () => {
    const sim = await running();
    sim.setInput('throttle', 1);
    run(sim, 8);
    const o = sim.outputs;
    note('full power', o.rpm.toFixed(0), 'rpm', (o.power / 745.7).toFixed(0), 'hp', o.thrust.toFixed(0), 'N', ((o.fuelFlow / 0.72) * 3600).toFixed(0), 'L/h');
    expect(o.rpm).toBeGreaterThan(2640);
    expect(o.rpm).toBeLessThan(2760);
    expect(o.power / 745.7).toBeGreaterThan(165);
    expect(o.power / 745.7).toBeLessThan(195);
    expect(o.thrust).toBeGreaterThan(3200);
    expect(o.thrust).toBeLessThan(4400);
    expect(o.knock).toBeLessThan(0.1);
  });

  test('the heat of the fuel is all found again, and leaning the mixture wastes less of it', async () => {
    const sim = await running();
    const q = sim.heat.watts;
    const found = () => (q.shaft + q.friction + q.walls + q.exhaust + q.unburned) / q.fuel;
    const report = (tag: string) => note(tag, Object.entries(q).map(([k, w]) => `${k} ${((w / q.fuel) * 100).toFixed(1)}`).join(' '), `found ${(found() * 100).toFixed(1)} %`);
    run(sim, 6);
    report('idle');
    expect(Math.abs(found() - 1)).toBeLessThan(0.05);
    expect(q.shaft / q.fuel).toBeLessThan(0.16);
    expect(q.friction / q.shaft).toBeGreaterThan(0.6);
    sim.setInput('throttle', 0.7);
    run(sim, 10);
    report('rich');
    const rich = { ...q };
    expect(Math.abs(found() - 1)).toBeLessThan(0.05);
    expect(rich.unburned / rich.fuel).toBeGreaterThan(0.12);
    sim.setInput('mixture', 0.7);
    run(sim, 10);
    report('lean');
    expect(Math.abs(found() - 1)).toBeLessThan(0.05);
    expect(q.unburned / q.fuel).toBeLessThan(0.06);
    expect(q.shaft / q.fuel).toBeGreaterThan(rich.shaft / rich.fuel + 0.02);
    // in flight the wind goes on turning the propeller, and all the fuel goes to waste
    sim.setInput('airspeed', 60);
    sim.setInput('ignition', 0);
    run(sim, 5);
    expect(q.unburned / q.fuel).toBeGreaterThan(0.95);
    sim.reset();
    expect(Object.values(q).every((w) => w === 0)).toBe(true);
  });

  test('the run-up checks pass on a healthy engine', async () => {
    const sim = await running();
    expect(await runChecklistHeadless(sim, list('runup'))).toBe(-1);
    expect(sim.outputs.running).toBe(1);
  });

  test('the shutdown checklist stops the engine and leaves it safe', async () => {
    const sim = await running();
    expect(await runChecklistHeadless(sim, list('shutdown'))).toBe(-1);
    expect(sim.outputs.rpm).toBeLessThan(5);
    expect(sim.outputs.running).toBe(0);
    expect(sim.inputs.ignition).toBe(0);
    expect(sim.inputs.master).toBe(0);
  });

  test('a second cold start goes by the book too: the primer counts afresh', async () => {
    // cold enough that it will not start unprimed
    const sim = await running((s) => s.setInput('oat', -5));
    expect(sim.outputs.primerCount).toBe(0);
    expect(await runChecklistHeadless(sim, list('shutdown'))).toBe(-1);
    for (let k = 0; k < 120 && sim.outputs.chtMax > 60; k++) run(sim, 2);
    expect(sim.outputs.chtMax).toBeLessThan(70);
    expect(await runChecklistHeadless(sim, list('start'))).toBe(-1);
    expect(sim.outputs.running).toBe(1);
  });

  test('a primer stroke that draws no fuel does not count', () => {
    const sim = fresh();
    // fuel valve shut: every stroke is dry
    for (let k = 0; k < 4; k++) {
      sim.trigger('prime');
      run(sim, 0.5);
    }
    expect(sim.outputs.primerCount).toBe(0);
    expect(sim.outputs.film).toBe(0);
    const prime = list('start').steps.find((s) => s.controls?.includes('prime'))!;
    expect(prime.done(sim)).toBe(false);
  });
});

describe('mistakes', () => {
  test('a cold engine will not start without priming', () => {
    const sim = fresh((s) => s.setInput('oat', -5));
    crank(sim, 0, 9);
    note('unprimed cold start: rpm', sim.outputs.rpm.toFixed(0), 'running', sim.outputs.running);
    expect(sim.outputs.running).toBe(0);
  });

  test('far too much priming floods it, and the flooded-start procedure recovers', async () => {
    const sim = fresh();
    crank(sim, 14, 6);
    note('over-primed: film', (sim.outputs.film * 1000).toFixed(1), 'g, running', sim.outputs.running);
    expect(sim.outputs.running).toBe(0);
    sim.setInput('ignition', 0);
    run(sim, 1);
    expect(await runChecklistHeadless(sim, list('flooded'))).toBe(-1);
    expect(sim.outputs.running).toBe(1);
  });

  test('switching the magnetos off, or pulling the mixture, stops the engine', async () => {
    const a = await running();
    a.setInput('ignition', 0);
    run(a, 5);
    expect(a.outputs.running).toBe(0);

    const b = await running();
    b.setInput('mixture', 0);
    run(b, 8);
    expect(b.outputs.running).toBe(0);
  });

  test('closing the fuel valve starves the engine once the float chamber is empty', async () => {
    const sim = await running();
    sim.setInput('throttle', 0.7);
    run(sim, 4);
    sim.setInput('fuelValve', 0);
    let t = 0;
    while (sim.outputs.running > 0.5 && t < 120) {
      run(sim, 1);
      t += 1;
    }
    note('fuel valve off: died after', t, 's');
    expect(sim.outputs.running).toBe(0);
    expect(t).toBeGreaterThan(2);
  });
});

describe('propeller pitch', () => {
  test('there is a best pitch: too fine overspeeds, too coarse stalls the blades', async () => {
    const sim = await running();
    sim.setInput('throttle', 0.6);
    sim.setInput('propManual', 1);
    const at = (pitch: number) => {
      sim.setInput('pitchManual', pitch);
      run(sim, 6);
      const o = sim.outputs;
      note(`pitch ${pitch}: ${o.rpm.toFixed(0)} rpm, ${o.thrust.toFixed(0)} N, alpha ${o.bladeAlpha.toFixed(1)}, stall ${o.bladeStall.toFixed(2)}`);
      return { rpm: o.rpm, thrust: o.thrust, stall: o.bladeStall };
    };
    const fine = at(7);
    const best = at(14);
    const coarse = at(27);
    expect(fine.rpm).toBeGreaterThan(2760);
    expect(best.thrust).toBeGreaterThan(fine.thrust);
    expect(best.thrust).toBeGreaterThan(coarse.thrust * 1.5);
    expect(coarse.stall).toBeGreaterThan(0.5);
    expect(coarse.rpm).toBeLessThan(best.rpm);
  });

  test('in flight a coarse pitch works: the air arrives at a shallower angle', async () => {
    const sim = await running();
    sim.setInput('throttle', 0.6);
    sim.setInput('propManual', 1);
    sim.setInput('pitchManual', 27);
    run(sim, 6);
    const still = sim.outputs.bladeStall;
    sim.setInput('airspeed', 55);
    run(sim, 6);
    note('coarse pitch at 55 m/s: stall', sim.outputs.bladeStall.toFixed(2), 'efficiency', sim.outputs.propEff.toFixed(2));
    expect(still).toBeGreaterThan(0.5);
    expect(sim.outputs.bladeStall).toBeLessThan(0.3);
    expect(sim.outputs.propEff).toBeGreaterThan(0.6);
  });
});

describe('conditions', () => {
  test('thin air at altitude costs power', async () => {
    const sim = await running();
    sim.setInput('throttle', 1);
    run(sim, 8);
    const sea = sim.outputs.power;
    sim.setInput('altitude', 3000);
    run(sim, 10);
    note('power at 3000 m:', ((sim.outputs.power / sea) * 100).toFixed(0), '% of sea level');
    expect(sim.outputs.power).toBeLessThan(0.8 * sea);
    expect(sim.outputs.power).toBeGreaterThan(0.5 * sea);
  });
});

describe('faults', () => {
  test('dead left magneto: no start, because it carries the impulse coupling', async () => {
    const sim = fresh((s) => s.setFault('magLeft', true));
    const failed = await runChecklistHeadless(sim, list('start'));
    expect(failed).toBeGreaterThanOrEqual(0);
    expect(sim.outputs.running).toBe(0);
  });

  test('dead right magneto: starts and runs, dies when R alone is selected', async () => {
    const sim = await running((s) => s.setFault('magRight', true));
    sim.setInput('throttle', 0.35);
    run(sim, 4);
    sim.setInput('ignition', 1);
    run(sim, 5);
    expect(sim.outputs.running).toBe(0);
  });

  test('fouled plug: one cylinder drops out on the magneto that fires it', async () => {
    const sim = await running((s) => s.setFault('fouledPlug', true));
    sim.setInput('throttle', 0.35);
    run(sim, 6);
    const both = sim.cyl[2].fireRate;
    const rates: number[] = [];
    for (const position of [1, 2]) {
      sim.setInput('ignition', position);
      run(sim, 5);
      rates.push(sim.cyl[2].fireRate);
      sim.setInput('ignition', 3);
      run(sim, 3);
    }
    note('cylinder 3 firing: BOTH', both.toFixed(2), 'R', rates[0].toFixed(2), 'L', rates[1].toFixed(2));
    expect(both).toBeGreaterThan(0.9);
    expect(Math.min(...rates)).toBeLessThan(0.15);
    expect(Math.max(...rates)).toBeGreaterThan(0.9);
  });

  test('carburettor ice chokes the engine and carb heat clears it', async () => {
    const sim = await running((s) => s.setInput('humidity', 0.8));
    sim.setInput('throttle', 0.3);
    run(sim, 6);
    const before = { map: sim.outputs.map, rpm: sim.outputs.rpm };
    sim.setFault('carbIce', true);
    let t = 0;
    while (sim.outputs.carbIce < 0.5 && t < 40) {
      run(sim, 1);
      t += 1;
    }
    const iced = { map: sim.outputs.map, rpm: sim.outputs.rpm };
    note(`ice ${sim.outputs.carbIce.toFixed(2)} after ${t} s: MAP ${(before.map / 1000).toFixed(1)} -> ${(iced.map / 1000).toFixed(1)} kPa, ${before.rpm.toFixed(0)} -> ${iced.rpm.toFixed(0)} rpm`);
    expect(sim.outputs.carbIce).toBeGreaterThanOrEqual(0.5);
    expect(sim.outputs.running).toBe(1);
    expect(iced.map).toBeLessThan(before.map - 3000);
    expect(iced.rpm).toBeLessThan(before.rpm - 100);

    sim.setInput('carbHeat', 1);
    run(sim, 40);
    note(`carb heat for 40 s: ice ${sim.outputs.carbIce.toFixed(2)}, ${sim.outputs.rpm.toFixed(0)} rpm`);
    expect(sim.outputs.carbIce).toBeLessThan(0.05);
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.rpm).toBeGreaterThan(iced.rpm + 100);
  });

  test('left alone, carburettor ice stops the engine', async () => {
    const sim = await running((s) => s.setInput('humidity', 0.8));
    sim.setInput('throttle', 0.3);
    run(sim, 6);
    sim.setFault('carbIce', true);
    let t = 0;
    while (sim.outputs.running > 0.5 && t < 90) {
      run(sim, 1);
      t += 1;
    }
    note('iced up and stopped after', t, 's');
    expect(sim.outputs.running).toBe(0);
  });

  test('oil leak: quantity falls, pressure collapses, and the engine seizes if kept running', async () => {
    const sim = await running();
    sim.setInput('throttle', 0.5);
    run(sim, 5);
    sim.setFault('oilLeak', true);
    let t = 0;
    while (sim.outputs.oilPressure > 25 * PSI && t < 400) {
      run(sim, 2);
      t += 2;
    }
    note('oil pressure lost after', t, 's with', sim.outputs.oilQty.toFixed(1), 'L left');
    expect(sim.outputs.oilPressure).toBeLessThan(25 * PSI);
    expect(sim.outputs.oilQty).toBeLessThan(3);
    while (sim.outputs.seized < 0.5 && t < 900) {
      run(sim, 2);
      t += 2;
    }
    note('seized after', t, 's');
    expect(sim.outputs.seized).toBe(1);
    expect(sim.outputs.rpm).toBeLessThan(5);
  });

  test('clogged air filter: low manifold pressure at full throttle, restored by carb heat', async () => {
    const healthy = await running();
    healthy.setInput('throttle', 1);
    run(healthy, 8);
    const sim = await running((s) => s.setFault('airFilter', true));
    sim.setInput('throttle', 1);
    run(sim, 8);
    const clogged = sim.outputs.map;
    sim.setInput('carbHeat', 1);
    run(sim, 8);
    note('MAP healthy', (healthy.outputs.map / 1000).toFixed(1), 'clogged', (clogged / 1000).toFixed(1), 'with carb heat', (sim.outputs.map / 1000).toFixed(1), 'kPa');
    expect(clogged).toBeLessThan(healthy.outputs.map - 8000);
    expect(sim.outputs.map).toBeGreaterThan(clogged + 4000);
  });

  test('stuck exhaust valve: cylinder 2 goes cold and power falls', async () => {
    const healthy = await running();
    healthy.setInput('throttle', 0.6);
    run(healthy, 8);
    const sim = await running();
    sim.setInput('throttle', 0.6);
    sim.setFault('stuckValve', true);
    run(sim, 10);
    const o = sim.outputs;
    note('EGT', [o.egt1, o.egt2, o.egt3, o.egt4].map((v) => v.toFixed(0)).join(' / '), 'power', (o.power / 1000).toFixed(0), 'vs', (healthy.outputs.power / 1000).toFixed(0), 'kW');
    expect(o.egt2).toBeLessThan(Math.min(o.egt1, o.egt3, o.egt4) - 150);
    expect(o.power).toBeLessThan(healthy.outputs.power * 0.9);
  });

  test('blocked fuel line: pressure goes, and the engine dies when the float chamber is empty', async () => {
    const sim = await running();
    sim.setInput('throttle', 0.7);
    run(sim, 4);
    sim.setFault('fuelLine', true);
    let t = 0;
    while (sim.outputs.running > 0.5 && t < 120) {
      run(sim, 1);
      t += 1;
    }
    note('blocked line: died after', t, 's');
    expect(sim.outputs.running).toBe(0);
    expect(sim.outputs.fuelPressure).toBeLessThan(0.3 * PSI);
  });

  test('low-octane fuel detonates at high power but not at low power', async () => {
    const sim = await running((s) => s.setFault('lowOctane', true));
    sim.setInput('throttle', 0.3);
    run(sim, 8);
    const low = sim.outputs.knock;
    sim.setInput('throttle', 1);
    run(sim, 10);
    note('knock at low power', low.toFixed(2), 'at full power', sim.outputs.knock.toFixed(2));
    expect(low).toBeLessThan(0.1);
    expect(sim.outputs.knock).toBeGreaterThan(0.25);
  });

  test('flat battery: the starter cannot turn the engine', () => {
    const sim = fresh((s) => s.setFault('flatBattery', true));
    crank(sim, 3, 6);
    note('flat battery: best rpm', sim.outputs.rpm.toFixed(0), 'volts', sim.outputs.volts.toFixed(1));
    expect(sim.outputs.running).toBe(0);
  });
});
