import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/radial/checklists';
import { RadialSim } from '../src/engines/radial/sim';

/**
 * Behaviour of the radial as an operator meets it: the procedures work, the
 * mistakes have their consequences, and every fault shows its symptoms.
 * Set SIM_VERBOSE=1 to print the figures behind each check.
 */

// nine cylinders resolved to the crank degree: these runs take a while
vi.setConfig({ testTimeout: 240_000 });

const PSI = 6894.76;
const INHG = 3386.39;
const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};

const list = (id: string): Checklist => checklists.find((c) => c.id === id)!;

/** Run for a while, collecting the messages. */
function run(sim: RadialSim, seconds: number, messages?: string[]): void {
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n; k++) {
    sim.step(0.01);
    for (const e of sim.drainEvents()) if (e.kind === 'message' && messages) messages.push((e as { text: string }).text);
  }
}

/** A sim with thermal time sped up, so warm-up does not dominate the tests. */
function fresh(setup?: (sim: RadialSim) => void): RadialSim {
  const sim = new RadialSim();
  sim.setInput('warmup', 30);
  setup?.(sim);
  return sim;
}

/** An engine started by the book and idling. */
async function running(setup?: (sim: RadialSim) => void): Promise<RadialSim> {
  const sim = fresh(setup);
  const failed = await runChecklistHeadless(sim, list('start'));
  expect(failed, 'start checklist').toBe(-1);
  expect(sim.outputs.running).toBe(1);
  return sim;
}

/** Set up for a start and hold the starter, without the checklist. */
function crank(sim: RadialSim, primes: number, seconds: number, starter = 2): void {
  sim.setInput('master', 1);
  sim.setInput('fuelValve', 1);
  sim.setInput('mixture', 2);
  sim.setInput('throttle', 0.08);
  for (let k = 0; k < 10; k++) {
    sim.trigger('wobble');
    run(sim, 0.4);
  }
  for (let k = 0; k < primes; k++) {
    sim.trigger('prime');
    run(sim, 0.5);
    if (k % 3 === 2) sim.trigger('wobble');
  }
  sim.setInput('ignition', 3);
  sim.setInput('starter', starter);
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n && sim.outputs.running < 0.5; k++) {
    sim.step(0.01);
    sim.drainEvents();
  }
  sim.setInput('starter', 0);
  run(sim, 1.5);
}

/** Throttle to a speed. */
function toRpm(sim: RadialSim, target: number): void {
  for (let k = 0; k < 30; k++) {
    const err = target - sim.outputs.rpm;
    if (Math.abs(err) < 15) break;
    sim.setInput('throttle', Math.max(0, Math.min(1, sim.inputs.throttle + err / 12000)));
    run(sim, 1.5);
  }
  run(sim, 3);
}

describe('procedures', () => {
  test('the start checklist ends with a steady 800 rpm and oil pressure', async () => {
    const sim = await running();
    const o = sim.outputs;
    note('after start', o.rpm.toFixed(0), 'rpm, oil', (o.oilPressure / PSI).toFixed(0), 'psi,', o.volts.toFixed(1), 'V, pitch', o.pitch.toFixed(1));
    expect(o.rpm).toBeGreaterThan(650);
    expect(o.rpm).toBeLessThan(1000);
    expect(o.oilPressure).toBeGreaterThan(50 * PSI);
    expect(o.locked).toBe(0);
    expect(sim.inputs.prop).toBe(1);
    expect(sim.inputs.starter).toBe(0);
  });

  test('full throttle gives take-off power, 450 hp at 2300 rpm and 36.5 inHg', async () => {
    const sim = await running();
    sim.setInput('throttle', 1);
    run(sim, 10);
    const o = sim.outputs;
    note('take-off', o.rpm.toFixed(0), 'rpm', (o.map / INHG).toFixed(1), 'inHg', (o.power / 745.7).toFixed(0), 'hp', o.thrust.toFixed(0), 'N', ((o.fuelFlow / 0.72) * 3600).toFixed(0), 'L/h');
    expect(o.rpm).toBeGreaterThan(2250);
    expect(o.rpm).toBeLessThan(2350);
    expect(o.map / INHG).toBeGreaterThan(35.5);
    expect(o.map / INHG).toBeLessThan(37.5);
    expect(o.power / 745.7).toBeGreaterThan(420);
    expect(o.power / 745.7).toBeLessThan(485);
    expect(o.knock).toBeLessThan(0.1);
    expect(o.blowerRatio).toBeGreaterThan(1.15);
  });

  test('the ground checks pass: magneto drop, field-pressure rpm, propeller, dead cut', async () => {
    const sim = await running();
    expect(await runChecklistHeadless(sim, list('runup'))).toBe(-1);
    expect(sim.outputs.running).toBe(1);
  });

  test('on the fine stop with the manifold at field pressure the engine turns 2100 rpm', async () => {
    const sim = await running();
    for (let k = 0; k < 40; k++) {
      const err = sim.outputs.fieldPressure - sim.outputs.map;
      if (Math.abs(err) < 150 && k > 3) break;
      sim.setInput('throttle', Math.max(0, Math.min(1, sim.inputs.throttle + err / 2e5)));
      run(sim, 1.5);
    }
    run(sim, 3);
    note('field-pressure check', sim.outputs.rpm.toFixed(0), 'rpm, pitch', sim.outputs.pitch.toFixed(1));
    expect(sim.outputs.pitch).toBeLessThan(11.6);
    expect(Math.abs(sim.outputs.rpm - 2100)).toBeLessThan(40);
  });

  test('a magneto drop of 50 to 100 rpm at 1750', async () => {
    const sim = await running();
    toRpm(sim, 1750);
    const both = sim.outputs.rpm;
    const drops: number[] = [];
    for (const pos of [1, 2]) {
      sim.setInput('ignition', pos);
      run(sim, 5);
      drops.push(both - sim.outputs.rpm);
      sim.setInput('ignition', 3);
      run(sim, 4);
    }
    note('magneto drops', drops.map((d) => d.toFixed(0)).join(' / '));
    for (const d of drops) {
      expect(d).toBeGreaterThan(35);
      expect(d).toBeLessThan(100);
    }
  });

  test('the shutdown checklist stops the engine and leaves it safe', async () => {
    const sim = await running();
    expect(await runChecklistHeadless(sim, list('shutdown'))).toBe(-1);
    expect(sim.outputs.rpm).toBeLessThan(5);
    expect(sim.outputs.running).toBe(0);
    expect(sim.inputs.ignition).toBe(0);
    expect(sim.inputs.master).toBe(0);
    expect(sim.outputs.pitch).toBeGreaterThan(20);
  });

  test('a second cold start goes by the book too: the primer counts afresh', async () => {
    const sim = await running();
    expect(sim.outputs.primerCount).toBe(0);
    expect(await runChecklistHeadless(sim, list('shutdown'))).toBe(-1);
    // let the heads cool to where the engine needs priming again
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

describe('ignition', () => {
  test('the booster coil sparks every cylinder while cranking', () => {
    const sim = fresh((s) => s.setInput('standHours', 0));
    const proto = RadialSim.prototype as unknown as { spark: (...a: unknown[]) => void };
    const spy = vi.spyOn(proto, 'spark');
    try {
      // no fuel, so it cannot start: only the sparks are counted
      sim.setInput('master', 1);
      sim.setInput('ignition', 3);
      sim.setInput('starter', 2);
      run(sim, 6);
      sim.setInput('starter', 0);
      const sparks = new Array<number>(9).fill(0);
      // the booster's sparks are the left magneto's at full energy; the magnetos' own are feeble at cranking speed
      for (const [, i, mag, , energy] of spy.mock.calls) if (mag === 'L' && energy === 1) sparks[i as number]++;
      note('booster sparks per cylinder', sparks.join(' '));
      for (const n of sparks) expect(n).toBeGreaterThanOrEqual(2);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('oil in the lower cylinders', () => {
  test('the longer it stands, the more oil; a week makes a lock that the hand feels', () => {
    const turned: number[] = [];
    for (const hours of [2, 24, 168]) {
      const sim = fresh((s) => s.setInput('standHours', hours));
      run(sim, 0.1);
      for (let k = 0; k < 6 && sim.outputs.handBlocked < 0.5; k++) {
        sim.trigger('pullThrough');
        run(sim, 3.5);
      }
      note(`stood ${hours} h: ${(sim.outputs.oil5 * 1000).toFixed(0)} ml in cylinder 5, turned ${sim.outputs.handRevs.toFixed(2)} rev`);
      turned.push(sim.outputs.handRevs);
    }
    expect(turned[0]).toBeGreaterThan(2.5);
    expect(turned[1]).toBeGreaterThan(2.5);
    expect(turned[2]).toBeLessThan(1.5);
  });

  test('the start checklist finds a lock by hand and drains it before cranking', async () => {
    const sim = await running((s) => s.setFault('hydraulicLock', true));
    expect(sim.faults.hydraulicLock).toBe(false);
    expect(sim.outputs.rodBent).toBe(0);
  });

  test('cranking into a lock stops the engine dead, or bends a rod', () => {
    const sim = fresh((s) => s.setFault('hydraulicLock', true));
    const msgs: string[] = [];
    crank(sim, 4, 6);
    run(sim, 1, msgs);
    note('cranked into a lock: locked', sim.outputs.locked, 'bent', sim.outputs.rodBent);
    expect(sim.outputs.running).toBe(0);
    expect(sim.outputs.locked + sim.outputs.rodBent).toBeGreaterThan(0);
  });

  test('the clearing procedure frees a locked engine', async () => {
    const sim = fresh((s) => s.setFault('hydraulicLock', true));
    for (let k = 0; k < 4; k++) {
      sim.trigger('pullThrough');
      run(sim, 3.5);
    }
    expect(sim.outputs.handBlocked).toBe(1);
    expect(await runChecklistHeadless(sim, list('lock'))).toBe(-1);
    expect(sim.outputs.handRevs).toBeGreaterThan(1.9);
    expect(sim.faults.hydraulicLock).toBe(false);
  });

  test('clearing the oil fault frees the propeller that was stopped by it', () => {
    const sim = fresh((s) => s.setFault('hydraulicLock', true));
    for (let k = 0; k < 6 && sim.outputs.handBlocked < 0.5; k++) {
      sim.trigger('pullThrough');
      run(sim, 3.5);
    }
    expect(sim.outputs.handBlocked).toBe(1);
    const before = sim.outputs.handRevs;
    sim.setFault('hydraulicLock', false);
    sim.trigger('pullThrough');
    run(sim, 3.5);
    expect(sim.outputs.handRevs).toBeGreaterThan(before + 0.4);
  });

  test('a standing time set while the propeller turns applies once it stops', () => {
    const sim = fresh((s) => s.setInput('standHours', 0));
    run(sim, 0.1);
    sim.trigger('pullThrough');
    run(sim, 0.3);
    expect(sim.outputs.turning).toBe(1);
    sim.setInput('standHours', 72);
    run(sim, 4);
    expect(sim.outputs.turning).toBe(0);
    expect(sim.outputs.oil5).toBeGreaterThan(0);
  });

  test('turns by hand count afresh once the oil is drained or the starter has turned the engine', () => {
    const sim = fresh((s) => s.setInput('standHours', 0));
    run(sim, 0.1);
    for (let k = 0; k < 4; k++) {
      sim.trigger('pullThrough');
      run(sim, 3.5);
    }
    expect(sim.outputs.handRevs).toBeGreaterThan(1.9);
    sim.trigger('drainOil');
    run(sim, 0.1);
    expect(sim.outputs.handRevs).toBe(0);
    for (let k = 0; k < 2; k++) {
      sim.trigger('pullThrough');
      run(sim, 3.5);
    }
    expect(sim.outputs.handRevs).toBeGreaterThan(0.9);
    // cranked on the starter, magnetos off: the engine has been turned, though not by hand
    sim.setInput('master', 1);
    sim.setInput('starter', 1);
    run(sim, 2);
    sim.setInput('starter', 0);
    run(sim, 2);
    expect(sim.outputs.handRevs).toBe(0);
  });

  test('the propeller is not pulled through with the magnetos on', () => {
    const sim = fresh();
    sim.setInput('ignition', 3);
    const msgs: string[] = [];
    sim.trigger('pullThrough');
    run(sim, 3, msgs);
    expect(sim.outputs.handRevs).toBe(0);
    expect(msgs.some((m) => /live/.test(m))).toBe(true);
  });
});

describe('mistakes', () => {
  test('cranking without the booster coil does not start it', () => {
    const sim = fresh((s) => s.setInput('standHours', 0));
    crank(sim, 4, 10, 1);
    expect(sim.outputs.running).toBe(0);
  });

  test('AUTO LEAN at take-off power detonates', async () => {
    const sim = await running();
    sim.setInput('throttle', 1);
    run(sim, 8);
    sim.setInput('mixture', 1);
    let knock = 0;
    for (let k = 0; k < 20 && knock < 0.25; k++) {
      run(sim, 1);
      knock = Math.max(knock, sim.outputs.knock);
    }
    note('auto lean at full throttle: knock', knock.toFixed(2), 'CHT', sim.outputs.chtMax.toFixed(0));
    expect(knock).toBeGreaterThan(0.25);
  });

  test('a cold engine will not start unprimed; far too much priming floods it and the procedure clears it', async () => {
    const cold = fresh((s) => {
      s.setInput('oat', -5);
      s.setInput('standHours', 0);
    });
    crank(cold, 0, 10);
    expect(cold.outputs.running).toBe(0);

    const sim = fresh((s) => s.setInput('standHours', 0));
    crank(sim, 22, 8);
    note('over-primed: film', (sim.outputs.film * 1000).toFixed(1), 'g, running', sim.outputs.running);
    expect(sim.outputs.running).toBe(0);
    expect(await runChecklistHeadless(sim, list('overprimed'))).toBe(-1);
    crank(sim, 0, 12);
    expect(sim.outputs.running).toBe(1);
  });

  test('the magnetos off, or the mixture to cut-off, stops the engine', async () => {
    const a = await running();
    a.setInput('ignition', 0);
    run(a, 5);
    expect(a.outputs.running).toBe(0);

    const b = await running();
    b.setInput('mixture', 0);
    run(b, 8);
    expect(b.outputs.running).toBe(0);
  });
});

describe('faults', () => {
  test('a dead left magneto: no starting spark from the booster', async () => {
    const sim = fresh((s) => s.setFault('magLeft', true));
    expect(await runChecklistHeadless(sim, list('start'))).toBeGreaterThan(-1);
    expect(sim.outputs.running).toBe(0);
  });

  test('a live magneto: the dead-cut check fails', async () => {
    const sim = await running((s) => s.setFault('hotMag', true));
    toRpm(sim, 600);
    sim.setInput('ignition', 0);
    run(sim, 3);
    note('ignition OFF with a live magneto:', sim.outputs.rpm.toFixed(0), 'rpm, fire', sim.outputs.fireRate.toFixed(2));
    expect(sim.outputs.running).toBe(1);
  });

  test('a fouled plug: a large drop on L', async () => {
    const sim = await running((s) => s.setFault('fouledPlug', true));
    toRpm(sim, 1750);
    const both = sim.outputs.rpm;
    sim.setInput('ignition', 2);
    run(sim, 5);
    note('fouled plug, drop on L', (both - sim.outputs.rpm).toFixed(0));
    expect(both - sim.outputs.rpm).toBeGreaterThan(110);
  });

  test('a bent push rod: cylinder 3 goes cold and power falls', async () => {
    const ok = await running();
    ok.setInput('throttle', 0.6);
    run(ok, 8);
    const sim = await running((s) => s.setFault('pushRod', true));
    sim.setInput('throttle', 0.6);
    run(sim, 8);
    note('push rod: power', (sim.outputs.power / 745.7).toFixed(0), 'vs', (ok.outputs.power / 745.7).toFixed(0), 'hp, EGT3', sim.outputs.egt3.toFixed(0));
    expect(sim.outputs.power).toBeLessThan(ok.outputs.power * 0.92);
    expect(sim.outputs.egt3).toBeLessThan(sim.outputs.egt4 - 150);
  });

  test('low-octane fuel knocks at take-off power', async () => {
    const sim = await running((s) => s.setFault('lowOctane', true));
    sim.setInput('throttle', 1);
    let knock = 0;
    for (let k = 0; k < 12; k++) {
      run(sim, 1);
      knock = Math.max(knock, sim.outputs.knock);
    }
    expect(knock).toBeGreaterThan(0.25);
  });

  test('a flat battery cannot start it', async () => {
    const sim = fresh((s) => s.setFault('flatBattery', true));
    expect(await runChecklistHeadless(sim, list('start'))).toBeGreaterThan(-1);
    expect(sim.outputs.running).toBe(0);
  });
});

describe('conditions', () => {
  test('on a cold day the blower overboosts the engine at full throttle', async () => {
    const sim = await running((s) => s.setInput('oat', -20));
    sim.setInput('throttle', 1);
    run(sim, 10);
    note('-20 °C full throttle', (sim.outputs.map / INHG).toFixed(1), 'inHg', (sim.outputs.power / 745.7).toFixed(0), 'hp');
    expect(sim.outputs.map / INHG).toBeGreaterThan(37);
  });

  test('the supercharger holds manifold pressure better than the air outside', async () => {
    const sim = await running();
    sim.setInput('throttle', 1);
    run(sim, 8);
    const sea = sim.outputs.map;
    sim.setInput('altitude', 3000);
    run(sim, 8);
    note('full throttle MAP: sea level', (sea / INHG).toFixed(1), 'at 3000 m', (sim.outputs.map / INHG).toFixed(1), 'outside', (sim.outputs.fieldPressure / INHG).toFixed(1));
    expect(sim.outputs.map).toBeLessThan(sea);
    expect(sim.outputs.map).toBeGreaterThan(sim.outputs.fieldPressure * 1.1);
  });
});
