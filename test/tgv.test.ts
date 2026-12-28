import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/tgv/checklists';
import { POINTS, conducting, firingAngle, newRecord, powerFactor, recordBridge, recordChopper } from '../src/engines/tgv/circuit';
import { INPUT_DEFAULTS } from '../src/engines/tgv/inputs';
import * as P from '../src/engines/tgv/params';
import { FAULT_IDS, TgvSim } from '../src/engines/tgv/sim';
import { annunciators, controls, faults, gauges } from '../src/engines/tgv/spec';

/**
 * Behaviour of the TGV as its driver meets it: the published figures, the
 * waves behind the thyristors, the procedures, and the symptoms of every
 * fault. Set SIM_VERBOSE=1 to print the figures behind each check.
 */

vi.setConfig({ testTimeout: 60_000 });

const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};
const list = (id: string): Checklist => checklists.find((c) => c.id === id)!;
const KMH = 1 / 3.6;

interface Watch {
  messages: string[];
  kinds: Record<string, number>;
  peakSlip: number;
  peakSparks: number;
}
const watch = (): Watch => ({ messages: [], kinds: {}, peakSlip: 0, peakSparks: 0 });
const said = (w: Watch, words: string) => w.messages.some((m) => m.includes(words));

/** Run; with `hold`, the rollers keep the train at that speed whatever the motors do. */
function run(sim: TgvSim, seconds: number, w?: Watch, hold?: number): void {
  for (let k = 0; k < Math.round(seconds * 50); k++) {
    if (hold !== undefined) sim.v = hold;
    sim.step(0.02);
    for (const e of sim.drainEvents()) {
      if (!w) continue;
      w.kinds[e.kind] = (w.kinds[e.kind] ?? 0) + 1;
      if (e.kind === 'message') w.messages.push((e as { text: string }).text);
    }
    if (w) {
      w.peakSlip = Math.max(w.peakSlip, sim.outputs.slip);
      w.peakSparks = Math.max(w.peakSparks, sim.outputs.sparks);
    }
  }
}
const set = (sim: TgvSim, o: Record<string, number>) => {
  for (const k in o) sim.setInput(k, o[k]);
};

/** Under the wire, breaker closed, brake off, forward. */
function ready(o: Record<string, number> = {}): TgvSim {
  const sim = new TgvSim();
  set(sim, { battery: 1, panto: o.wire === 2 ? 2 : 1, ...o, traction: 0 });
  run(sim, 13);
  set(sim, { breaker: 1 });
  run(sim, 10);
  set(sim, { reverser: 1, brake: 0 });
  run(sim, 2.5);
  return sim;
}
/** Full traction at a speed that is held. */
function held(kmh: number, o: Record<string, number> = {}, w?: Watch, seconds = 14): TgvSim {
  const sim = ready(o);
  set(sim, { traction: o.traction ?? 1 });
  run(sim, seconds, w, kmh * KMH);
  return sim;
}

describe('the published figures', () => {
  test('one motor: 535 kW at 1100 V and 530 A, near 246 km/h', () => {
    const m = P.bestPoint(246 * KMH);
    const w = P.motorOmega(246 * KMH);
    const phi = P.flux(m.field * m.amps);
    const shaft = phi * m.amps * w - P.ironLoss(w, phi);
    note('246 km/h', m, shaft);
    expect(m.volts).toBeGreaterThan(1085);
    expect(m.volts).toBeLessThan(1101);
    expect(m.amps).toBeGreaterThan(515);
    expect(m.amps).toBeLessThan(545);
    expect(shaft).toBeGreaterThan(520e3);
    expect(shaft).toBeLessThan(550e3);
    // 1800 N m on the shaft, as an examination question gives it
    expect(shaft / w).toBeGreaterThan(1750);
    expect(shaft / w).toBeLessThan(1950);
    expect(P.RATIO).toBeCloseTo(1.934, 2);
  });

  test('the train pulls about 200 kN away from a stand, and falls off with the speed', () => {
    const start = held(60).outputs;
    const fast = held(240).outputs;
    note('60 km/h', start.effort, '240 km/h', fast.effort, fast.power);
    expect(start.effort).toBeGreaterThan(185e3);
    expect(start.effort).toBeLessThan(205e3);
    expect(fast.power).toBeGreaterThan(6.1e6);
    expect(fast.power).toBeLessThan(6.6e6);
    expect(fast.motorI).toBeGreaterThan(510);
    expect(fast.motorI).toBeLessThan(550);
    expect(start.motorI).toBeGreaterThan(820);
  });

  test('3100 kW under the old wire, with seven times the current', () => {
    const dc = held(160, { wire: 2 }).outputs;
    const ac = held(160).outputs;
    note('dc', dc.power, dc.lineI, dc.lineV, 'ac', ac.power, ac.lineI);
    expect(dc.power).toBeGreaterThan(2.9e6);
    expect(dc.power).toBeLessThan(3.3e6);
    expect(dc.lineI).toBeGreaterThan(2300);
    expect(ac.power).toBeGreaterThan(5.8e6);
    expect(dc.lineI / ac.lineI).toBeGreaterThan(5);
  });

  test('about 300 km/h on the level, 135 up the steepest climb', () => {
    expect(P.balance(0) * 3.6).toBeGreaterThan(285);
    expect(P.balance(0) * 3.6).toBeLessThan(320);
    expect(P.balance(35) * 3.6).toBeGreaterThan(115);
    expect(P.balance(35) * 3.6).toBeLessThan(150);
  });

  test('the simulation settles where pull and resistance balance', () => {
    const sim = ready({ haste: 12 });
    set(sim, { traction: 1 });
    run(sim, 3);
    set(sim, { grade: 35 });
    run(sim, 120);
    note('35 per mille:', sim.outputs.speed * 3.6);
    expect(Math.abs(sim.outputs.speed - P.balance(35))).toBeLessThan(8 * KMH);
  });

  test('260 km/h in about five minutes and fifteen kilometres', () => {
    const sim = ready({ haste: 1 });
    set(sim, { traction: 1 });
    const t0 = sim.time;
    while (sim.outputs.speed < 260 * KMH && sim.time - t0 < 600) run(sim, 1);
    note('260 km/h after', sim.time - t0, 's,', sim.outputs.km, 'km');
    expect(sim.time - t0).toBeGreaterThan(230);
    expect(sim.time - t0).toBeLessThan(400);
    expect(sim.outputs.km).toBeGreaterThan(10);
    expect(sim.outputs.km).toBeLessThan(20);
  });

  test('the train clock changes the time, not the forces nor the way', () => {
    const at = (haste: number) => {
      const sim = ready({ haste });
      set(sim, { traction: 1 });
      while (sim.outputs.speed < 160 * KMH) run(sim, 0.1);
      return sim.outputs;
    };
    const slow = at(1);
    const quick = at(6);
    note('way to 160 km/h', slow.km, quick.km, 'pull', slow.effort, quick.effort, 'heat', slow.motorT2, quick.motorT2);
    expect(quick.km / slow.km).toBeGreaterThan(0.85);
    expect(quick.km / slow.km).toBeLessThan(1.25);
    expect(quick.effort / slow.effort).toBeCloseTo(1, 1);
    expect(Math.abs(quick.motorT2 - slow.motorT2)).toBeLessThan(8);
  });

  test('a full brake stops it from 260 km/h within some three and a half kilometres', () => {
    const sim = ready();
    sim.v = 260 * KMH;
    run(sim, 0.1);
    set(sim, { brake: 1 });
    run(sim, 40);
    note('stopped in', sim.outputs.stopKm, 'km');
    expect(sim.outputs.speed).toBe(0);
    expect(sim.outputs.stopKm).toBeGreaterThan(2.9);
    expect(sim.outputs.stopKm).toBeLessThan(4.3);
  });

  test('the gears come back to their places after the period the lamp uses', () => {
    const { motor, body, pinion, axle } = P.TEETH;
    const shaft = (P.GEAR_PERIOD * axle) / pinion;
    const rotor = (shaft * body) / motor;
    // the teeth pass one by one: it is enough that whole teeth have gone by at every wheel
    expect((shaft * pinion) % 1).toBeCloseTo(0, 6);
    expect(Math.abs(shaft - Math.round(shaft)) < 1e-9 && Math.abs(rotor - Math.round(rotor)) < 1e-9).toBe(true);
  });
});

describe('the waves', () => {
  const mean = (a: ArrayLike<number>) => Array.from(a).reduce((s, x) => s + x, 0) / a.length;

  test('firing later gives less voltage and a worse power factor', () => {
    let last = -1;
    for (const volts of [100, 400, 800, 1100]) {
      const angle = firingAngle(1500, volts, 1060);
      const r = newRecord();
      recordBridge(r, 1500, angle, 1060);
      note(volts, 'V: angle', (angle * 180) / Math.PI, 'mean', mean(r.volts), 'pf', powerFactor(angle));
      // what the bridge loses in commutation is not in the picture of the wave
      expect(mean(r.volts)).toBeGreaterThan(volts - 30);
      expect(mean(r.volts)).toBeLessThan(volts + 170);
      expect(mean(r.amps)).toBeGreaterThan(1000);
      expect(mean(r.amps)).toBeLessThan(1120);
      expect(powerFactor(angle)).toBeGreaterThan(last);
      last = powerFactor(angle);
    }
  });

  test('thyristor and diode carry the current in turns, and the coil keeps it going between', () => {
    const angle = Math.PI / 2;
    expect(conducting(0.1, angle, false)).not.toBe(1);
    expect(conducting(0.35, angle, false)).toBe(1);
    expect(conducting(0.85, angle, false)).toBe(2);
    // with one of them dead its half wave is missing
    const whole = newRecord();
    const half = newRecord();
    recordBridge(whole, 1500, 0.3, 1060);
    recordBridge(half, 1500, 0.3, 1060, true);
    expect(mean(half.volts) / mean(whole.volts)).toBeCloseTo(0.5, 1);
    expect(half.volts.length).toBe(POINTS);
  });

  test('the chopper gives the share of the wire that its pulses take', () => {
    const r = newRecord();
    recordChopper(r, 1500, 0.4, 1060);
    expect(mean(r.volts) / 1500).toBeGreaterThan(0.33);
    expect(mean(r.volts) / 1500).toBeLessThan(0.47);
  });
});

describe('running', () => {
  test('the firing angle moves forward as the train gathers speed, and the power factor with it', () => {
    const [a, b, c] = [20, 100, 200].map((v) => held(v).outputs);
    note([a, b, c].map((x) => [x.angle, x.powerFactor, x.motorV]));
    expect(a.angle).toBeGreaterThan(b.angle);
    expect(b.angle).toBeGreaterThan(c.angle);
    expect(a.powerFactor).toBeLessThan(b.powerFactor);
    expect(b.powerFactor).toBeLessThan(c.powerFactor);
  });

  test('full field until the voltage is used up, then a weaker and weaker one', () => {
    expect(held(150).outputs.field).toBeGreaterThan(0.99);
    const a = held(220).outputs;
    const b = held(270).outputs;
    expect(a.field).toBeLessThan(0.95);
    expect(b.field).toBeLessThan(a.field);
    expect(b.field).toBeGreaterThan(0.4);
  });

  test('without field weakening half the pull is gone at 260 km/h', () => {
    const w = held(260).outputs;
    const o = held(260, { shunt: 0 }).outputs;
    note('with', w.effort, w.motorI, 'without', o.effort, o.motorI);
    expect(o.effort / w.effort).toBeLessThan(0.65);
    expect(o.field).toBe(1);
  });

  test('all the power is accounted for', () => {
    for (const [kmh, wire] of [[40, 1], [150, 1], [250, 1], [90, 2]]) {
      const o = held(kmh, { wire }).outputs;
      const sum = o.power + o.motorLoss + o.convLoss + o.aux;
      note(kmh, 'km/h:', o.linePower, 'into', o.power, o.motorLoss, o.convLoss, o.aux);
      expect(Math.abs(sum - o.linePower) / o.linePower).toBeLessThan(0.02);
      expect(o.motorLoss).toBeGreaterThan(0);
    }
    expect(held(250).outputs.efficiency).toBeGreaterThan(0.8);
  });

  test('speed control settles at the set speed and holds it downhill with the motors', () => {
    const sim = ready();
    set(sim, { cruise: 1, setSpeed: 160, traction: 1 });
    run(sim, 60);
    note('set 160:', sim.outputs.speed * 3.6);
    expect(Math.abs(sim.outputs.speed * 3.6 - 160)).toBeLessThan(6);
    set(sim, { grade: -15 });
    run(sim, 60);
    note('down 15 per mille:', sim.outputs.speed * 3.6, sim.outputs.electricBrake, sim.outputs.friction);
    expect(Math.abs(sim.outputs.speed * 3.6 - 160)).toBeLessThan(14);
    expect(sim.outputs.modeBrake).toBe(1);
    expect(sim.outputs.friction).toBeLessThan(2000);
  });

  test('backwards it runs too', () => {
    const sim = ready();
    set(sim, { reverser: -1 });
    set(sim, { traction: 0.6 });
    run(sim, 12);
    expect(sim.outputs.velocity).toBeLessThan(-3);
    set(sim, { reverser: 1 });
    expect(sim.inputs.reverser).toBe(-1);
    set(sim, { traction: 0, brake: 0.6 });
    run(sim, 25);
    expect(sim.outputs.speed).toBe(0);
  });

  test('it starts on the steepest climb, motors against the brake', () => {
    const sim = ready();
    set(sim, { brake: 1, grade: 35 });
    run(sim, 3);
    set(sim, { brake: 0.55, traction: 1 });
    run(sim, 3);
    expect(Math.abs(sim.outputs.speed)).toBeLessThan(0.3);
    set(sim, { brake: 0 });
    run(sim, 12);
    note('up 35 per mille after 12 s:', sim.outputs.velocity * 3.6);
    expect(sim.outputs.velocity).toBeGreaterThan(3);
  });

  test('rolling back on a hill is no reason to pull the wrong way', () => {
    const sim = ready({ grade: 20 });
    run(sim, 6);
    expect(sim.outputs.velocity).toBeLessThan(-3);
    const w = watch();
    set(sim, { traction: 1 });
    run(sim, 4, w);
    expect(said(w, 'rolling the other way')).toBe(true);
    set(sim, { traction: 0, brake: 1 });
    run(sim, 20);
    set(sim, { brake: 0 });
    set(sim, { traction: 1 });
    run(sim, 20);
    expect(sim.outputs.velocity).toBeGreaterThan(3);
  });
});

describe('the wire', () => {
  test('no battery, no pantograph, no breaker', () => {
    const sim = new TgvSim();
    const w = watch();
    set(sim, { panto: 1 });
    run(sim, 10, w);
    expect(sim.outputs.panto).toBe(0);
    set(sim, { breaker: 1 });
    run(sim, 0.1, w);
    expect(sim.inputs.breaker).toBe(0);
    expect(said(w, 'battery switch is open')).toBe(true);
    set(sim, { battery: 1 });
    run(sim, 1);
    set(sim, { breaker: 1 });
    expect(sim.inputs.breaker).toBe(0);
    run(sim, 12);
    set(sim, { breaker: 1 });
    expect(sim.inputs.breaker).toBe(1);
  });

  test('the wrong pantograph under 25 kV blows the arrester', () => {
    const sim = new TgvSim();
    const w = watch();
    set(sim, { battery: 1, panto: 2 });
    run(sim, 14, w);
    expect(said(w, 'surge arrester')).toBe(true);
    expect(sim.inputs.panto).toBe(0);
  });

  test('the 25 kV pantograph under 1500 V: the breaker refuses', () => {
    const sim = new TgvSim();
    const w = watch();
    set(sim, { battery: 1, panto: 1, wire: 2 });
    run(sim, 14, w);
    set(sim, { breaker: 1 });
    run(sim, 0.1, w);
    expect(sim.inputs.breaker).toBe(0);
    expect(said(w, 'will not close')).toBe(true);
  });

  test('the wire changes to 1500 V over the 25 kV pantograph: the breaker trips', () => {
    const sim = held(160);
    const w = watch();
    expect(sim.outputs.motorI).toBeGreaterThan(100);
    set(sim, { wire: 2 });
    run(sim, 2, w);
    expect(sim.inputs.breaker).toBe(0);
    expect(sim.outputs.motorI).toBeLessThan(1);
    expect(said(w, 'the main breaker opens')).toBe(true);
  });

  test('a neutral section: quiet with the breaker open, an arc with it closed', () => {
    const good = held(160);
    const w = watch();
    good.trigger('neutral');
    set(good, { traction: 0 });
    run(good, 3, w);
    set(good, { breaker: 0 });
    run(good, 9, w);
    expect(w.kinds.arc ?? 0).toBe(0);
    expect(said(w, 'Past the neutral section')).toBe(true);

    const bad = held(160);
    const u = watch();
    bad.trigger('neutral');
    run(bad, 9, u);
    expect(u.kinds.arc).toBeGreaterThan(0);
    expect(bad.inputs.breaker).toBe(0);
  });

  test('after a trip the handle has to go back to zero once', () => {
    const sim = held(100);
    set(sim, { breaker: 0 });
    run(sim, 2);
    expect(sim.outputs.motorI).toBeLessThan(1);
    set(sim, { breaker: 1 });
    run(sim, 3);
    expect(sim.outputs.motorI).toBeLessThan(1);
    set(sim, { traction: 0 });
    run(sim, 0.2);
    set(sim, { traction: 1 });
    run(sim, 4);
    expect(sim.outputs.motorI).toBeGreaterThan(300);
  });

  test('no wire at all, or too little in it', () => {
    const sim = held(100);
    set(sim, { wire: 0 });
    run(sim, 2);
    expect(sim.inputs.breaker).toBe(0);
    const low = held(100, { wireLevel: 0.72 });
    note('72 % of the voltage: breaker', low.inputs.breaker);
    expect(low.inputs.breaker).toBe(0);
  });
});

describe('braking', () => {
  test('the electric brake needs no wire, and fades at low speed', () => {
    const sim = held(220);
    set(sim, { traction: 0 });
    run(sim, 1);
    set(sim, { breaker: 0, panto: 0, brake: 0.4 });
    run(sim, 6, undefined, 220 * KMH);
    const fast = { ...sim.outputs };
    run(sim, 4, undefined, 60 * KMH);
    const slow = { ...sim.outputs };
    note('220 km/h', fast.electricBrake, fast.brakePower, 'at 60', slow.electricBrake, slow.friction);
    expect(fast.lineV).toBe(0);
    expect(fast.electricBrake).toBeGreaterThan(70e3);
    // 1300 kW for each of the six bogies is what the resistors are built for
    expect(fast.brakePower).toBeGreaterThan(5.5e6);
    expect(fast.brakePower).toBeLessThan(8.6e6);
    expect(slow.electricBrake).toBeLessThan(fast.electricBrake * 0.75);
    expect(slow.friction).toBeGreaterThan(fast.friction);
  });

  test('without the battery there is no electric brake', () => {
    const sim = held(200);
    set(sim, { traction: 0, brake: 0.5 });
    run(sim, 3, undefined, 200 * KMH);
    expect(sim.outputs.electricBrake).toBeGreaterThan(5e4);
    set(sim, { battery: 0 });
    run(sim, 3, undefined, 200 * KMH);
    expect(sim.outputs.electricBrake).toBeLessThan(500);
    expect(sim.outputs.friction).toBeGreaterThan(1e5);
  });

  test('parked, the brakes are on from the start and stay as they are', () => {
    const sim = new TgvSim();
    const full = sim.friction;
    expect(full).toBeGreaterThan(3e5);
    const still = () => {
      for (let k = 0; k < 250; k++) {
        run(sim, 0.02);
        expect(sim.outputs.friction).toBeCloseTo(full, 0);
      }
      expect(sim.outputs.speed).toBe(0);
      expect(sim.outputs.discT).toBeCloseTo(INPUT_DEFAULTS.oat, 3);
    };
    still();
    // and again after a reset with the brake off
    set(sim, { brake: 0 });
    run(sim, 5);
    sim.reset();
    still();
  });

  test('using it leaves the discs cooler', () => {
    const stop = (ebrake: number) => {
      const sim = ready({ ebrake });
      sim.v = 260 * KMH;
      run(sim, 0.1);
      set(sim, { brake: 0.6 });
      while (sim.outputs.speed > 0) run(sim, 0.2);
      return sim.outputs;
    };
    const w = stop(1);
    const o = stop(0);
    note('discs', w.discT, o.discT, 'resistors', w.gridT, 'way', w.stopKm, o.stopKm);
    expect(o.discT - w.discT).toBeGreaterThan(60);
    expect(Math.abs(o.stopKm - w.stopKm)).toBeLessThan(0.8);
  });

  test('the emergency brake stops it sooner and takes the traction off', () => {
    const sim = held(200);
    sim.trigger('emergency');
    expect(sim.inputs.traction).toBe(0);
    run(sim, 30);
    expect(sim.outputs.speed).toBe(0);
    const from = sim.outputs.stopKm;
    const other = held(200);
    set(other, { traction: 0, brake: 1 });
    run(other, 30);
    note('emergency', from, 'full', other.outputs.stopKm);
    expect(from).toBeLessThan(other.outputs.stopKm);
  });
});

describe('grip', () => {
  test('dry rail holds the full pull', () => {
    const w = watch();
    held(40, {}, w);
    expect(w.peakSlip).toBeLessThan(0.05);
  });

  test('leaves: the protection saves the pull, without it the motors race and trip the breaker', () => {
    const go = (antislip: number) => {
      const sim = ready({ rail: 0.3, antislip });
      const w = watch();
      set(sim, { traction: 1 });
      run(sim, 35, w);
      return { sim, w };
    };
    const on = go(1);
    const off = go(0);
    note('protected', on.sim.outputs.speed * 3.6, on.w.peakSlip, 'not', off.sim.outputs.speed * 3.6, off.w.peakSlip);
    expect(on.w.peakSlip).toBeGreaterThan(0.4);
    expect(on.w.peakSlip).toBeLessThan(6);
    expect(on.sim.inputs.breaker).toBe(1);
    expect(on.sim.outputs.speed).toBeGreaterThan(off.sim.outputs.speed);
    expect(off.w.peakSlip).toBeGreaterThan(10);
    expect(off.sim.inputs.breaker).toBe(0);
    expect(said(off.w, 'overspeed relay')).toBe(true);
  });

  test('wheels that have let go in braking turn slower, and catch again', () => {
    const stop = (rail: number) => {
      const sim = held(200);
      set(sim, { traction: 0, rail });
      run(sim, 1.5);
      set(sim, { brake: 1 });
      const w = watch();
      run(sim, 60, w);
      expect(sim.outputs.speed).toBe(0);
      expect(sim.outputs.slip).toBeLessThan(0.1);
      return { slip: w.peakSlip, km: sim.outputs.stopKm };
    };
    const dry = stop(1);
    const leaves = stop(0.2);
    note('braking from 200 km/h, dry', dry, 'leaves', leaves);
    expect(dry.slip).toBeLessThan(0.05);
    expect(leaves.slip).toBeGreaterThan(0.3);
    expect(leaves.km).toBeGreaterThan(dry.km * 1.5);
  });
});

describe('procedures', () => {
  for (const c of checklists)
    test(c.title, async () => {
      const sim = new TgvSim();
      if (c.id !== 'start') expect(await runChecklistHeadless(sim, list('start')), 'start').toBe(-1);
      expect(await runChecklistHeadless(sim, c)).toBe(-1);
      note(c.id, 'done after', sim.time.toFixed(0), 's');
    });

  test('the train starts by itself even if the traction handle was moved first', async () => {
    const asleep = new TgvSim();
    set(asleep, { traction: 1 });
    expect(await runChecklistHeadless(asleep, list('start')), 'moved before anything else').toBe(-1);

    // awake, and the breaker closed by hand with the handle up: the traction is locked
    for (const id of ['start', 'express']) {
      const locked = new TgvSim();
      set(locked, { battery: 1, panto: 1, traction: 1 });
      run(locked, 13);
      set(locked, { breaker: 1 });
      run(locked, 1);
      expect(locked.inputs.breaker).toBe(1);
      expect(await runChecklistHeadless(locked, list(id)), id).toBe(-1);
    }
  });

  test('one after another, in the order of the list', async () => {
    const sim = new TgvSim();
    for (const c of checklists) expect(await runChecklistHeadless(sim, c), c.id).toBe(-1);
    // and once more from the bed it was put into
    expect(await runChecklistHeadless(sim, list('start'))).toBe(-1);
  });
});

describe('faults', () => {
  const pair = (kmh: number, fault: string, seconds = 14, o: Record<string, number> = {}) => {
    const w = watch();
    const good = held(kmh, o, undefined, seconds);
    const bad = ready(o);
    bad.setFault(fault, true);
    set(bad, { traction: o.traction ?? 1 });
    run(bad, seconds, w, kmh * KMH);
    return { good: good.outputs, bad: bad.outputs, w, sim: bad };
  };

  test('a dead thyristor costs the first bogie its speed, not its start', () => {
    const slow = pair(30, 'thyristor');
    const fast = pair(200, 'thyristor');
    note('30 km/h', slow.bad.amps1, slow.bad.amps2, '200 km/h', fast.bad.amps1, fast.bad.amps2);
    expect(slow.bad.amps1 / slow.bad.amps2).toBeGreaterThan(0.95);
    expect(fast.bad.amps1 / fast.bad.amps2).toBeLessThan(0.75);
    expect(fast.bad.effort).toBeLessThan(fast.good.effort * 0.97);
  });
  test('one bogie cut out: a sixth of the pull', () => {
    const { good, bad } = pair(150, 'cutout');
    expect(bad.effort / good.effort).toBeCloseTo(5 / 6, 1);
    expect(bad.amps2).toBe(0);
    expect(bad.motorI).toBeGreaterThan(400);
  });
  test('a motor without its blower runs hot', () => {
    const { bad, w } = pair(200, 'blower', 220);
    note('motors', bad.motorT1, bad.motorT2);
    expect(bad.motorT1 - bad.motorT2).toBeGreaterThan(40);
    expect(said(w, '165 °C')).toBe(true);
    expect(bad.motorT2).toBeLessThan(165);
  });
  test('without its oil pump the transformer trips the breaker', () => {
    const { good, bad, w, sim } = pair(200, 'oilPump', 180);
    note('transformer', good.trafoT, bad.trafoT);
    expect(good.trafoT).toBeLessThan(105);
    expect(sim.inputs.breaker).toBe(0);
    expect(said(w, 'thermostat')).toBe(true);
  });
  test('worn brushes spark, then flash over', () => {
    const soft = pair(200, 'brushes', 14, { traction: 0.4 });
    const hard = pair(200, 'brushes', 20);
    note('sparks', soft.w.peakSparks, hard.w.peakSparks);
    expect(soft.sim.inputs.breaker).toBe(1);
    expect(hard.w.peakSparks).toBeGreaterThan(soft.w.peakSparks);
    expect(said(hard.w, 'Flashover')).toBe(true);
    expect(hard.sim.inputs.breaker).toBe(0);
  });
  test('blocked resistors glow and drop out', () => {
    const sim = held(220);
    sim.setFault('grid', true);
    const w = watch();
    set(sim, { traction: 0 });
    run(sim, 1);
    set(sim, { brake: 0.6 });
    run(sim, 40, w, 220 * KMH);
    note('resistors', sim.blocks.map((b) => b.gridT));
    expect(said(w, 'cut out')).toBe(true);
    expect(sim.blocks[1].gridT).toBeLessThan(700);
  });
  test('a bouncing pantograph flashes at speed only', () => {
    expect(pair(80, 'bounce').w.kinds.arc ?? 0).toBe(0);
    const { w, sim } = pair(220, 'bounce', 20);
    expect(w.kinds.arc).toBeGreaterThan(5);
    expect(sim.inputs.breaker).toBe(1);
  });
  test('a weak substation carries half the power, not all of it', () => {
    const full = pair(180, 'weakLine');
    const half = pair(180, 'weakLine', 14, { traction: 0.45 });
    note('at 45 %', half.bad.lineV);
    expect(full.sim.inputs.breaker).toBe(0);
    expect(half.sim.inputs.breaker).toBe(1);
    expect(half.bad.lineV).toBeLessThan(half.good.lineV - 1500);
  });
  test('a leaking brake pipe stops the train', () => {
    const sim = held(120);
    sim.setFault('leak', true);
    const w = watch();
    run(sim, 60, w);
    expect(said(w, 'go on by themselves')).toBe(true);
    expect(sim.outputs.speed).toBe(0);
  });
  test('a failing battery takes everything with it', () => {
    const sim = held(120);
    sim.setFault('battery', true);
    const w = watch();
    run(sim, 20, w);
    note('battery', sim.outputs.battery);
    expect(sim.inputs.breaker).toBe(0);
    expect(sim.outputs.panto).toBe(0);
  });
  test('a dragging brake is seen by the track, not by the driver', () => {
    const { good, bad, w } = pair(200, 'drag', 60);
    expect(said(w, 'hot axle')).toBe(true);
    expect(Math.abs(bad.motorI - good.motorI)).toBeLessThan(10);
  });
});

describe('housekeeping', () => {
  test('every control, gauge, lamp, fault and step refers to something that exists', () => {
    const sim = new TgvSim();
    for (const c of controls) if (c.kind !== 'action') expect(c.id in sim.inputs, c.id).toBe(true);
    for (const g of gauges) for (const s of [g.source].flat()) expect(s in sim.outputs, s).toBe(true);
    expect(faults.map((f) => f.id).sort()).toEqual([...FAULT_IDS].sort());
    for (const c of checklists) for (const s of c.steps) for (const id of s.controls ?? []) expect(controls.some((k) => k.id === id), id).toBe(true);
    for (const a of annunciators) expect(typeof a.active(sim.outputs, sim), a.id).toBe('boolean');
    for (const c of controls) if (c.kind !== 'action') expect(c.default, c.id).toBe(INPUT_DEFAULTS[c.id]);
  });

  test('the lamps read figures that the simulation gives', () => {
    const sim = new TgvSim();
    const o = new Proxy(sim.outputs, {
      get(t, k) {
        expect(k in t, String(k)).toBe(true);
        return t[k as string];
      },
    });
    for (const a of annunciators) a.active(o, sim);
  });

  test('random handling never breaks the arithmetic', () => {
    const sim = new TgvSim();
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 900; k++) {
      const c = controls[Math.floor(rnd() * controls.length)];
      if (c.kind === 'action') sim.trigger(c.id);
      else if (c.options) sim.setInput(c.id, c.options[Math.floor(rnd() * c.options.length)].value);
      else if (c.kind === 'toggle') sim.setInput(c.id, rnd() > 0.35 ? 1 : 0);
      else sim.setInput(c.id, c.min! + rnd() * (c.max! - c.min!));
      if (rnd() < 0.05) sim.setFault(FAULT_IDS[Math.floor(rnd() * FAULT_IDS.length)], rnd() > 0.5);
      for (let j = 0; j < 40; j++) sim.step(0.02 + 0.03 * rnd());
      for (const id in sim.outputs) expect(Number.isFinite(sim.outputs[id]), `${id} after ${c.id}`).toBe(true);
      expect(sim.outputs.speed).toBeLessThan(200);
      expect(sim.outputs.motorI).toBeLessThan(1300);
    }
  });

  test('the same handling gives the same run', () => {
    const go = () => {
      const s = held(180);
      s.setFault('bounce', true);
      run(s, 10);
      return { ...s.outputs };
    };
    expect(go()).toEqual(go());
  });

  test('reset puts everything back; the fine step is a thirtieth of a wave', () => {
    const sim = held(200);
    sim.setFault('leak', true);
    sim.reset();
    expect(sim.inputs).toEqual(INPUT_DEFAULTS);
    expect(sim.outputs).toEqual(new TgvSim().outputs);
    sim.advanceFine();
    expect(sim.time).toBeCloseTo(0.02 / 30, 6);
  });
});
