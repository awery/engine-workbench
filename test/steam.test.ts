import { describe, expect, test, vi } from 'vitest';
import { DEG, TAU } from '../src/core/mathx';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/steam/checklists';
import { BOILER_P, PHASE, RATED_EFFORT, SWEPT } from '../src/engines/steam/params';
import { BINS, FAULT_IDS, SteamSim } from '../src/engines/steam/sim';
import { annunciators, controls, faults, gauges } from '../src/engines/steam/spec';
import { dryV, pressureOf, satP, satT, steamH, steamT, steamV } from '../src/engines/shared/steamTable';
import { FULL_GEAR, LAP, STROKE, cutoffAt, cutoffs, dieFor, newPose, solveGear, travelAt, valveAt } from '../src/engines/steam/valvegear';

/**
 * Behaviour of the steam locomotive as an operator meets it: the published
 * figures, the motion of the valves, the procedures, and the symptoms of
 * every fault. Set SIM_VERBOSE=1 to print the figures behind each check.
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
  peakEffort: number;
  minLevel: number;
}
const watch = (): Watch => ({ messages: [], kinds: {}, peakSlip: 0, peakEffort: 0, minLevel: 9 });
const said = (w: Watch, words: string) => w.messages.some((m) => m.includes(words));

/** Run; with `hold`, the testing plant keeps the wheels at that speed whatever the engine does. */
function run(sim: SteamSim, seconds: number, w?: Watch, hold?: number): void {
  for (let k = 0; k < Math.round(seconds * 50); k++) {
    if (hold !== undefined) sim.v = sim.wheelV = hold;
    sim.step(0.02);
    for (const e of sim.drainEvents()) {
      if (!w) continue;
      w.kinds[e.kind] = (w.kinds[e.kind] ?? 0) + 1;
      if (e.kind === 'message') w.messages.push((e as { text: string }).text);
    }
    if (w) {
      w.peakSlip = Math.max(w.peakSlip, sim.outputs.slip);
      w.peakEffort = Math.max(w.peakEffort, sim.outputs.effort);
      w.minLevel = Math.min(w.minLevel, sim.outputs.level);
    }
  }
}
const set = (sim: SteamSim, o: Record<string, number>) => {
  for (const k in o) sim.setInput(k, o[k]);
};

/** Steam up, standing, brake off, in full forward gear. */
function ready(o: Record<string, number> = {}): SteamSim {
  const sim = new SteamSim();
  set(sim, { damper: 1, blower: 0.8, ...o });
  run(sim, 40);
  set(sim, { cutoff: 0.65, brake: 0 });
  run(sim, 2.5);
  return sim;
}
/** Held at a speed on the plant until everything has settled. */
function plant(kmh: number, cutoff: number, regulator = 1, prepare?: (s: SteamSim) => void, w?: Watch, settle = 45): SteamSim {
  const sim = ready();
  set(sim, { cutoff, regulator, cocks: 0, blower: 0 });
  prepare?.(sim);
  run(sim, settle + 15, w, kmh * KMH);
  return sim;
}

describe('steam', () => {
  test('the properties agree with the steam tables', () => {
    for (const [bar, T, v, h] of [
      [1, 200, 2.172, 2875],
      [5, 300, 0.5226, 3064],
      [10, 350, 0.2825, 3158],
      [15, 350, 0.1866, 3148],
      [20, 400, 0.1512, 3248],
    ]) {
      const p = bar * 1e5;
      const hh = steamH(p, T);
      expect(Math.abs(hh / 1e3 / h - 1)).toBeLessThan(0.01);
      expect(Math.abs(steamV(p, hh) / v - 1)).toBeLessThan(0.02);
      expect(steamT(p, hh)).toBeCloseTo(T, 1);
      // and back again from volume and energy, starting from a bad guess
      expect(pressureOf(steamV(p, hh), hh - p * steamV(p, hh), 2.2 * p) / p).toBeCloseTo(1, 2);
    }
    expect(satT(101325)).toBeCloseTo(100, 0);
    expect(satP(200)).toBeGreaterThan(15.3e5);
    expect(satP(200)).toBeLessThan(15.8e5);
  });

  test('expanding steam cools until it is wet, and wet steam holds its pressure better than a gas would', () => {
    let p = 14e5;
    let v = steamV(p, steamH(p, 300));
    let u = steamH(p, 300) - p * v;
    while (v < 1.6) {
      const dv = v * 0.002;
      u -= p * dv;
      v += dv;
      p = pressureOf(v, u, p);
    }
    note('after expansion', (p / 1e5).toFixed(2), 'bar, dryness', (v / dryV(p)).toFixed(3));
    expect(v / dryV(p)).toBeLessThan(0.97);
    expect(v / dryV(p)).toBeGreaterThan(0.88);
    expect(p).toBeGreaterThan(0.85e5);
    expect(p).toBeLessThan(1.15e5);
  });
});

describe('valve gear', () => {
  test('the rods give the travel, lead and cut-off of the real gear', () => {
    let hi = -1;
    let lo = 1;
    for (let a = 0; a < 360; a++) {
      const x = valveAt(a * DEG, 1);
      hi = Math.max(hi, x);
      lo = Math.min(lo, x);
    }
    note('travel', (1000 * (hi - lo)).toFixed(0), 'mm, full gear', (100 * FULL_GEAR).toFixed(1), '%');
    // published: 5 3/4 in of travel, 65 % cut-off, 1/8 in of lead
    expect(hi - lo).toBeGreaterThan(0.14);
    expect(hi - lo).toBeLessThan(0.156);
    expect(FULL_GEAR).toBeGreaterThan(0.63);
    expect(FULL_GEAR).toBeLessThan(0.7);
    for (const s of [0, 0.3, 0.6, 1]) {
      const lead = (valveAt(0, s) - LAP + (-valveAt(Math.PI, s) - LAP)) / 2;
      expect(lead).toBeGreaterThan(0.0025);
      expect(lead).toBeLessThan(0.0042);
    }
  });

  test('both ends of the cylinder are shut off within a few per cent of each other', () => {
    for (const s of [0.25, 0.4, 0.6, 0.8, 1]) {
      const [f, b] = cutoffs(s);
      expect(Math.abs(f - b)).toBeLessThan(0.035);
    }
    for (const c of [0.12, 0.2, 0.35, 0.5, 0.64]) expect(cutoffAt(dieFor(c))).toBeCloseTo(c, 3);
    expect(dieFor(-0.4)).toBeCloseTo(-dieFor(0.4), 6);
  });

  test('no rod changes its length as the wheels turn', () => {
    const p = newPose();
    const q = newPose();
    const d = (a: { z: number; y: number }, b: { z: number; y: number }) => Math.hypot(a.z - b.z, a.y - b.y);
    solveGear(0, 0, q);
    for (const s of [-1, -0.4, 0, 0.5, 1])
      for (let a = 0; a < 360; a += 7) {
        solveGear(a * DEG, s, p);
        expect(d(p.ecc, p.foot)).toBeCloseTo(d(q.ecc, q.foot), 6);
        expect(d(p.die, p.top)).toBeCloseTo(d(q.die, q.top), 6);
        expect(d(p.low, p.arm)).toBeCloseTo(d(q.low, q.arm), 6);
        expect(d(p.top, p.low)).toBeCloseTo(d(q.top, q.low), 6);
        // the return crank is one piece with the wheel
        expect(d(p.ecc, p.pin)).toBeCloseTo(d(q.ecc, q.pin), 6);
      }
  });

  test('the two levers give the inside valve the motion of a third gear', () => {
    for (const s of [0.3, 0.6, 1])
      for (let a = 0; a < 360; a += 15) {
        const th = a * DEG;
        const inside = -(valveAt(th + PHASE[0], s) + valveAt(th + PHASE[2], s));
        expect(Math.abs(inside - valveAt(th + PHASE[1], s))).toBeLessThan(0.0045);
      }
  });
});

describe('fire and boiler', () => {
  test('left alone in the shed, nothing happens in a hurry', () => {
    const sim = new SteamSim();
    let beats = 0;
    for (let i = 0; i < 60 * 50; i++) {
      sim.step(0.02);
      for (const e of sim.drainEvents()) if (e.kind === 'beat') beats++;
    }
    expect(beats, 'no steam is left in any cylinder').toBe(0);
    expect(sim.outputs.speed).toBe(0);
    expect(sim.outputs.boilerP).toBeGreaterThan(7e5);
    expect(sim.outputs.boilerP).toBeLessThan(10e5);
  });

  test('blower and dampers wake the fire, and the safety valves hold 220 psi', () => {
    const sim = new SteamSim();
    set(sim, { damper: 1, blower: 1 });
    const w = watch();
    run(sim, 5);
    expect(sim.outputs.fireTemp).toBeGreaterThan(900);
    run(sim, 75, w);
    note('after 80 s', (sim.outputs.boilerP / 1e5).toFixed(2), 'bar, level', sim.outputs.level.toFixed(2), 'coal', sim.outputs.coal.toFixed(0));
    expect(w.kinds.pop).toBeGreaterThan(0);
    expect(sim.outputs.boilerP).toBeGreaterThan(BOILER_P - 0.6e5);
    expect(sim.outputs.boilerP).toBeLessThan(BOILER_P + 0.4e5);
    expect(sim.outputs.level).toBeGreaterThan(0.6);
    expect(sim.outputs.level).toBeLessThan(0.95);
    // built up from the 210 kg left over from the night, as fast as there is air for it
    expect(sim.outputs.coal).toBeGreaterThan(320);
  });

  test('without draught the fire sleeps', () => {
    const sim = new SteamSim();
    set(sim, { damper: 1 });
    run(sim, 30);
    expect(sim.outputs.burn).toBeLessThan(0.08);
  });

  test('coal thrown on without air over the fire makes black smoke; the open door clears it', () => {
    const make = (door: number) => {
      const sim = plant(90, 0.3);
      set(sim, { fireman: 0, injector: 1, firing: 45, door });
      run(sim, 15, undefined, 90 * KMH);
      return sim.outputs.smoke;
    };
    const shut = make(0);
    const open = make(0.7);
    note('smoke', shut.toFixed(2), 'door open', open.toFixed(2));
    expect(shut).toBeGreaterThan(0.5);
    expect(open).toBeLessThan(0.25);
  });

  test('with no water put in, the top of the firebox comes dry and the plugs melt', () => {
    const w = watch();
    const sim = plant(80, 0.35, 1, (s) => set(s, { fireman: 0, firing: 30 }), w, 30);
    expect(said(w, 'almost out of the glass')).toBe(true);
    expect(w.kinds.plug).toBe(1);
    expect(sim.outputs.plug).toBe(1);
    run(sim, 20, w);
    expect(sim.outputs.burn).toBeLessThan(0.05);
    sim.reset();
    expect(sim.outputs.plug).toBe(0);
  });

  test('too much water primes', () => {
    const w = watch();
    const sim = ready();
    set(sim, { fireman: 0, injector: 1 });
    run(sim, 40);
    expect(sim.outputs.level).toBeGreaterThan(1.05);
    set(sim, { regulator: 1, cutoff: 0.5, cocks: 0 });
    run(sim, 12, w);
    expect(said(w, 'Priming')).toBe(true);
    expect(sim.outputs.cylWater).toBeGreaterThan(0.5);
  });

  test('shutting the regulator at speed with no blower brings the fire into the cab', () => {
    const go = (blower: number) => {
      const w = watch();
      const sim = plant(90, 0.3);
      set(sim, { blower, door: 0.3 });
      run(sim, 1);
      set(sim, { regulator: 0 });
      run(sim, 6, w);
      return w.kinds.blowback ?? 0;
    };
    expect(go(0)).toBe(1);
    expect(go(0.5)).toBe(0);
  });
});

describe('the engine at work', () => {
  test('starting effort is what the rule for tractive effort says', () => {
    const sim = ready({ train: 600 });
    set(sim, { regulator: 1, sand: 1 });
    run(sim, 15, undefined, 0.8); // drained and warmed
    set(sim, { cocks: 0 });
    const w = watch();
    run(sim, 15, w, 0.8);
    note('rated', (RATED_EFFORT / 1e3).toFixed(0), 'kN, found', (w.peakEffort / 1e3).toFixed(0));
    // 32,910 lbf by the book
    expect(RATED_EFFORT).toBeGreaterThan(145e3);
    expect(RATED_EFFORT).toBeLessThan(148e3);
    expect(w.peakEffort).toBeGreaterThan(0.9 * RATED_EFFORT);
    expect(w.peakEffort).toBeLessThan(1.05 * RATED_EFFORT);
  });

  test('power, steam and coal at 100 km/h are those of test runs', () => {
    const sim = plant(100, 0.25);
    const o = sim.outputs;
    note(`${(o.power / 1e3).toFixed(0)} kW, steam ${o.steam.toFixed(2)} kg/s, ${o.steamPerKwh.toFixed(1)} kg/kWh, burn ${o.burn.toFixed(3)}, superheat ${o.steamTemp.toFixed(0)}, eff ${(100 * o.efficiency).toFixed(1)} %, draught ${o.draught.toFixed(0)}`);
    expect(o.power).toBeGreaterThan(1.15e6);
    expect(o.power).toBeLessThan(1.5e6);
    expect(o.steamPerKwh).toBeGreaterThan(7);
    expect(o.steamPerKwh).toBeLessThan(8.6);
    expect(o.steamTemp).toBeGreaterThan(320);
    expect(o.steamTemp).toBeLessThan(385);
    expect(o.efficiency).toBeGreaterThan(0.07);
    expect(o.efficiency).toBeLessThan(0.115);
    expect(o.boilerP).toBeGreaterThan(BOILER_P - 0.8e5);
    // four to ten inches of water
    expect(o.draught).toBeGreaterThan(900);
    expect(o.draught).toBeLessThan(2500);
  });

  test('the harder it works, the harder its own exhaust draws the fire', () => {
    const light = plant(100, 0.15).outputs;
    const hard = plant(100, 0.32).outputs;
    expect(hard.draught).toBeGreaterThan(2.5 * light.draught);
    expect(hard.burn).toBeGreaterThan(1.35 * light.burn);
  });

  test('short cut-off with a wide regulator needs a third less steam than the opposite', () => {
    const short = plant(95, 0.18, 1).outputs;
    const long = plant(95, 0.45, 0.42).outputs;
    note('kW', (short.power / 1e3).toFixed(0), (long.power / 1e3).toFixed(0), 'kg/kWh', short.steamPerKwh.toFixed(1), long.steamPerKwh.toFixed(1));
    expect(Math.abs(long.power / short.power - 1)).toBeLessThan(0.4);
    expect(long.steamPerKwh).toBeGreaterThan(1.3 * short.steamPerKwh);
  });

  test('more is asked than the boiler can give: the pressure falls', () => {
    const sim = plant(100, 0.55, 1, undefined, undefined, 90);
    note('pressure', (sim.outputs.boilerP / 1e5).toFixed(1), 'level', sim.outputs.level.toFixed(2));
    expect(sim.outputs.boilerP).toBeLessThan(BOILER_P - 2.5e5);
  });

  test('the indicator diagram: full pressure to the cut-off, then the curve of expansion', () => {
    const sim = plant(60, 0.3);
    const c = sim.cyl[0];
    const at = (deg: number) => c.trFront[Math.round((deg / 360) * BINS) % BINS] / 1e5;
    const x = (deg: number) => travelAt(deg * DEG);
    note([5, 30, 60, 90, 120, 150, 180, 240, 300, 340].map((a) => `${(100 * x(a)).toFixed(0)}%:${at(a).toFixed(1)}`).join('  '));
    expect(at(12)).toBeGreaterThan(13);
    expect(at(90)).toBeLessThan(0.8 * at(30));
    expect(at(120)).toBeLessThan(at(90));
    // back stroke: open to the chimney, then what is left is squeezed into the clearance
    expect(at(240)).toBeLessThan(1.8);
    expect(at(352)).toBeGreaterThan(1.8 * at(300));
    expect(SWEPT).toBeGreaterThan(0.12);
    expect(STROKE).toBeCloseTo(0.66, 2);
  });

  test('six beats to the turn, evenly spaced', () => {
    const sim = plant(20, 0.45, 0.6);
    const angles: number[] = [];
    const from = sim.theta;
    while (sim.theta < from + 2 * TAU) {
      sim.v = sim.wheelV = 20 * KMH;
      sim.step(0.004);
      for (const e of sim.drainEvents()) if (e.kind === 'beat') angles.push(sim.theta - from);
    }
    expect(angles.length).toBeGreaterThanOrEqual(11);
    expect(angles.length).toBeLessThanOrEqual(13);
    for (let k = 1; k < angles.length; k++) expect(Math.abs((angles[k] - angles[k - 1]) / DEG - 60)).toBeLessThan(14);
  });

  test('three cylinders share the work at low speed; at high speed the inside one takes more', () => {
    const slow = plant(35, 0.4).outputs;
    const fast = plant(130, 0.22).outputs;
    expect(Math.abs(slow.powerM / slow.powerR - 1)).toBeLessThan(0.06);
    expect(fast.powerM / fast.powerR).toBeGreaterThan(1.12);
    expect(fast.powerM / fast.powerR).toBeLessThan(1.6);
  });

  test('it runs backwards as readily as forwards', () => {
    const sim = ready();
    set(sim, { cutoff: -0.65 });
    run(sim, 6);
    set(sim, { regulator: 0.35 });
    run(sim, 12);
    expect(sim.outputs.velocity).toBeLessThan(-1.5);
    expect(sim.theta).toBeLessThan(0);
  });

  test('water left in cold cylinders knocks, unless the cocks are open', () => {
    const go = (cocks: number) => {
      const w = watch();
      const sim = ready();
      set(sim, { cocks, regulator: 0.45 });
      run(sim, 14, w);
      note('cocks', cocks, 'hammer', w.kinds.hammer ?? 0, 'water', sim.outputs.cylWater.toFixed(1));
      return w.kinds.hammer ?? 0;
    };
    expect(go(1)).toBe(0);
    expect(go(0)).toBeGreaterThan(0);
  });

  test('on a wet rail it slips, on sand it grips', () => {
    const go = (sand: number, rail: number) => {
      const w = watch();
      const sim = ready({ rail, sand });
      set(sim, { regulator: 1 });
      run(sim, 6, w);
      return { slip: w.peakSlip, speed: sim.outputs.speed };
    };
    const dry = go(0, 1);
    const wet = go(0, 0.5);
    const sanded = go(1, 0.5);
    note('slip dry / wet / sanded', dry.slip.toFixed(1), wet.slip.toFixed(1), sanded.slip.toFixed(1));
    expect(dry.slip).toBeLessThan(0.3);
    expect(wet.slip).toBeGreaterThan(4);
    expect(sanded.slip).toBeLessThan(0.3);
    expect(sanded.speed).toBeGreaterThan(wet.speed);
  });

  test('the brake stops the train, and the climb slows it', () => {
    const sim = plant(100, 0.25);
    set(sim, { regulator: 0, brake: 0.8, blower: 0.5 });
    run(sim, 30);
    expect(sim.outputs.speed).toBe(0);
    run(sim, 5);
    expect(sim.outputs.speed).toBe(0);
    const up = plant(80, 0.25);
    set(up, { grade: 15 });
    run(up, 25);
    expect(up.outputs.speed).toBeLessThan(70 * KMH);
  });
});

describe('procedures', () => {
  for (const c of checklists)
    test(`${c.id}: every step can be done, and is seen to be done`, async () => {
      const sim = new SteamSim();
      if (c.id !== 'start') expect(await runChecklistHeadless(sim, list('start')), 'start').toBe(-1);
      expect(await runChecklistHeadless(sim, c)).toBe(-1);
      const w = watch();
      run(sim, 1, w);
      note(c.id, sim.time.toFixed(0), 's', (sim.outputs.speed * 3.6).toFixed(0), 'km/h', (sim.outputs.boilerP / 1e5).toFixed(1), 'bar', 'level', sim.outputs.level.toFixed(2), 'damage', sim.outputs.damage.toFixed(2));
      expect(sim.outputs.plug).toBe(0);
      expect(sim.outputs.damage).toBeLessThan(0.05);
    });

  test('the start takes less than a minute and a half', async () => {
    const sim = new SteamSim();
    await runChecklistHeadless(sim, list('start'));
    note('start', sim.time.toFixed(0), 's');
    expect(sim.time).toBeLessThan(90);
    expect(sim.outputs.running).toBe(1);
  });
});

describe('faults', () => {
  test('worn conjugated gear: the inside cylinder does far more than its share at speed, and runs hot', () => {
    const good = plant(130, 0.22).outputs;
    const worn = plant(130, 0.22, 1, (s) => s.setFault('conjugated', true)).outputs;
    note('inside / right', (good.powerM / good.powerR).toFixed(2), (worn.powerM / worn.powerR).toFixed(2), 'big end', good.bigEnd.toFixed(0), worn.bigEnd.toFixed(0));
    expect(worn.powerM / worn.powerR).toBeGreaterThan(good.powerM / good.powerR + 0.25);
    expect(worn.bigEnd).toBeGreaterThan(good.bigEnd + 12);
    const slow = plant(30, 0.35, 1, (s) => s.setFault('conjugated', true)).outputs;
    expect(Math.abs(slow.powerM / slow.powerR - 1)).toBeLessThan(0.08);
  });

  test('big end short of oil: it heats until it can be smelt', () => {
    const w = watch();
    const sim = plant(110, 0.22, 1, (s) => s.setFault('bigEnd', true), w, 60);
    expect(sim.outputs.bigEnd).toBeGreaterThan(105);
    expect(said(w, 'big end is running hot')).toBe(true);
    expect(plant(110, 0.22, 1, undefined, undefined, 60).outputs.bigEnd).toBeLessThan(90);
  });

  test('broken valve rings: more steam for the same work', () => {
    const good = plant(80, 0.25).outputs;
    const bad = plant(80, 0.25, 1, (s) => s.setFault('valveRings', true)).outputs;
    note('kg/kWh', good.steamPerKwh.toFixed(1), bad.steamPerKwh.toFixed(1));
    expect(bad.steamPerKwh).toBeGreaterThan(1.15 * good.steamPerKwh);
  });

  test('a leaking smokebox door: no vacuum, and no steam', () => {
    const good = plant(100, 0.32).outputs;
    const bad = plant(100, 0.32, 1, (s) => s.setFault('airLeak', true), undefined, 70).outputs;
    note('vacuum', good.draught.toFixed(0), bad.draught.toFixed(0), 'pressure', (bad.boilerP / 1e5).toFixed(1));
    expect(bad.draught).toBeLessThan(0.55 * good.draught);
    expect(bad.boilerP).toBeLessThan(good.boilerP - 1e5);
  });

  test('dirty tubes: a hotter smokebox and less steam', () => {
    const good = plant(100, 0.3).outputs;
    const bad = plant(100, 0.3, 1, (s) => s.setFault('tubes', true), undefined, 70).outputs;
    note('smokebox', good.smokeboxTemp.toFixed(0), bad.smokeboxTemp.toFixed(0), 'pressure', (bad.boilerP / 1e5).toFixed(1));
    expect(bad.smokeboxTemp).toBeGreaterThan(good.smokeboxTemp + 50);
    expect(bad.boilerP).toBeLessThan(good.boilerP - 0.4e5);
  });

  test('clinker chokes the fire until it is cleaned', () => {
    const good = plant(100, 0.3).outputs;
    const w = watch();
    const sim = plant(100, 0.3, 1, (s) => s.setFault('clinker', true), w);
    expect(sim.outputs.burn).toBeLessThan(0.75 * good.burn);
    sim.trigger('clean');
    run(sim, 0.1, w);
    expect(said(w, 'only be cleaned standing still')).toBe(true);
    set(sim, { regulator: 0, brake: 1, blower: 0.5 });
    run(sim, 30);
    sim.trigger('clean');
    expect(sim.ash).toBeLessThan(50);
  });

  test('a failed injector gives no water, and says so', () => {
    const sim = ready();
    sim.setFault('injector', true);
    set(sim, { fireman: 0, injector: 1 });
    const w = watch();
    run(sim, 3, w);
    expect(sim.outputs.feed).toBe(0);
    expect(said(w, 'will not pick up')).toBe(true);
  });

  test('a weak safety valve keeps the pressure down', () => {
    const sim = new SteamSim();
    sim.setFault('safetyValve', true);
    set(sim, { damper: 1, blower: 1 });
    run(sim, 60);
    expect(sim.outputs.boilerP).toBeLessThan(12.6e5);
    expect(sim.outputs.boilerP).toBeGreaterThan(10.5e5);
  });

  test('cocks stuck shut: the water stays in', () => {
    const w = watch();
    const sim = ready();
    sim.setFault('cocksStuck', true);
    set(sim, { cocks: 1, regulator: 0.45 });
    run(sim, 14, w);
    expect(sim.outputs.cocksOpen).toBe(0);
    expect(w.kinds.hammer ?? 0).toBeGreaterThan(0);
  });

  test('foaming water primes at a level that is safe with clean water', () => {
    const good = plant(90, 0.3).outputs.priming;
    const bad = plant(90, 0.3, 1, (s) => s.setFault('foaming', true)).outputs.priming;
    expect(good).toBeLessThan(0.02);
    expect(bad).toBeGreaterThan(0.08);
  });
});

describe('housekeeping', () => {
  test('controls, gauges, lights and faults all exist in the simulation', () => {
    const sim = new SteamSim();
    for (const c of controls) {
      if (c.kind === 'action') continue;
      expect(sim.inputs, c.id).toHaveProperty(c.id);
      expect(sim.inputs[c.id], c.id).toBe(c.default);
      if (c.min !== undefined) expect(c.default).toBeGreaterThanOrEqual(c.min);
      if (c.max !== undefined) expect(c.default).toBeLessThanOrEqual(c.max);
      if (c.format) expect(typeof c.format(c.default, sim, 'metric')).toBe('string');
    }
    for (const g of gauges) for (const s of Array.isArray(g.source) ? g.source : [g.source]) expect(Number.isFinite(sim.outputs[s]), s).toBe(true);
    for (const a of annunciators) expect(typeof a.active(sim.outputs, sim)).toBe('boolean');
    expect(faults.map((f) => f.id).sort()).toEqual([...FAULT_IDS].sort());
    for (const c of checklists) for (const s of c.steps) for (const id of s.controls ?? []) expect(controls.some((k) => k.id === id), id).toBe(true);
  });

  test('no figure is ever lost, whatever is done to it', () => {
    const sim = new SteamSim();
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 60; k++) {
      const c = controls[Math.floor(rnd() * controls.length)];
      if (c.kind === 'action') sim.trigger(c.id);
      else if (c.kind === 'toggle') sim.setInput(c.id, rnd() > 0.5 ? 1 : 0);
      else sim.setInput(c.id, c.min! + (c.max! - c.min!) * rnd());
      if (rnd() > 0.8) sim.setFault(FAULT_IDS[Math.floor(rnd() * FAULT_IDS.length)], rnd() > 0.4);
      run(sim, 1.5);
      for (const key in sim.outputs) expect(Number.isFinite(sim.outputs[key]), `${key} after ${c.id}`).toBe(true);
    }
  });

  test('two runs are alike', () => {
    const go = () => {
      const sim = ready();
      set(sim, { regulator: 0.6 });
      run(sim, 10);
      return [sim.theta, sim.boilerP, sim.outputs.coal];
    };
    expect(go()).toEqual(go());
  });

  test('stepping by hand moves the wheels a few degrees at a time', () => {
    const sim = plant(100, 0.25);
    const a = sim.theta;
    sim.advanceFine();
    expect((sim.theta - a) / DEG).toBeGreaterThan(2);
    expect((sim.theta - a) / DEG).toBeLessThan(9);
  });
});
