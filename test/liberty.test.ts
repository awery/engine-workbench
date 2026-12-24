import { describe, expect, test, vi } from 'vitest';
import { DEG, TAU } from '../src/core/mathx';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/liberty/checklists';
import { CRANK, GEAR, type GearPose, ROD, STROKE, eccAngle, liftAt, newPose, solveGear, travelAt } from '../src/engines/liberty/linkgear';
import { PHASE, RATED_POWER, SWEPT, TELEGRAPH, VALVES } from '../src/engines/liberty/params';
import { ATM, BINS, FAULT_IDS, LibertySim } from '../src/engines/liberty/sim';
import { annunciators, controls, faults, gauges } from '../src/engines/liberty/spec';

/**
 * Behaviour of the Liberty ship's engine as an operator meets it: the figures
 * of its manual, the motion of the link gear, the procedures, and the
 * symptoms of every fault. Set SIM_VERBOSE=1 to print the figures behind each
 * check.
 */

vi.setConfig({ testTimeout: 60_000 });

const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};
const list = (id: string): Checklist => checklists.find((c) => c.id === id)!;
const INHG = 3386.39;

interface Watch {
  messages: string[];
  kinds: Record<string, number>;
  minRpm: number;
  maxRpm: number;
}
const watch = (): Watch => ({ messages: [], kinds: {}, minRpm: 1e9, maxRpm: -1e9 });
const said = (w: Watch, words: string) => w.messages.some((m) => m.includes(words));

function run(sim: LibertySim, seconds: number, w?: Watch): void {
  for (let k = 0; k < Math.round(seconds * 50); k++) {
    sim.step(0.02);
    for (const e of sim.drainEvents()) {
      if (!w) continue;
      w.kinds[e.kind] = (w.kinds[e.kind] ?? 0) + 1;
      if (e.kind === 'message') w.messages.push((e as { text: string }).text);
    }
    if (w) {
      w.minRpm = Math.min(w.minRpm, sim.outputs.rpm);
      w.maxRpm = Math.max(w.maxRpm, sim.outputs.rpm);
    }
  }
}
const set = (sim: LibertySim, o: Record<string, number>) => {
  for (const k in o) sim.setInput(k, o[k]);
};
/** Seconds until something is so, or `most`. */
function until(sim: LibertySim, test: () => boolean, most: number): number {
  let t = 0;
  while (!test() && t < most) {
    run(sim, 0.1);
    t += 0.1;
  }
  return t;
}
const shares = (s: LibertySim): number[] => [s.outputs.powerHP, s.outputs.powerMP, s.outputs.powerLP].map((p) => p / s.outputs.power);

/** Warm, with vacuum, at sea speed until everything has settled. */
function atSea(o: Record<string, number> = {}, prepare?: (s: LibertySim) => void, settle = 70): LibertySim {
  const s = new LibertySim();
  s.cyl.forEach((c, k) => (c.wall = [165, 137, 94][k]));
  set(s, { circ: 1, service: 1, stopValve: 1, gear: 1, drains: 1, telegraph: 7, shipRate: 30 });
  run(s, 4);
  set(s, { throttle: 0.4, bypass: 0.2 });
  run(s, 12);
  set(s, { drains: 0, bypass: 0, throttle: 1, ...o });
  prepare?.(s);
  run(s, settle);
  return s;
}

describe('link gear', () => {
  const travel = (g: number, k: number) => {
    let hi = -9;
    let lo = 9;
    for (let a = 0; a < 360; a += 2) {
      const x = liftAt(a * DEG, g, VALVES[k].type);
      hi = Math.max(hi, x);
      lo = Math.min(lo, x);
    }
    return hi - lo;
  };
  /** share of the stroke at which the steam is shut off, for the upper end */
  const cutoff = (g: number, k: number) => {
    const s = VALVES[k].type === 'in' ? 1 : -1;
    for (let a = 178; a > 0; a--) if (s * liftAt(a * DEG, g, VALVES[k].type) > VALVES[k].lap) return travelAt(a * DEG);
    return 0;
  };

  test('no rod changes its length as the shaft turns, wherever the links stand', () => {
    const rods = (p: GearPose) => [
      Math.hypot(p.pinA.x - p.ahead.x, p.pinA.y - p.ahead.y),
      Math.hypot(p.pinB.x - p.astern.x, p.pinB.y - p.astern.y),
      Math.hypot(p.pinA.x - p.pinB.x, p.pinA.y - p.pinB.y),
      Math.hypot(p.mid.x - p.arm.x, p.mid.y - p.arm.y),
      Math.hypot(p.arm.x - GEAR.shaft.x, p.arm.y - GEAR.shaft.y),
    ];
    for (const type of ['in', 'out'] as const) {
      const pose = newPose();
      let first: number[] | null = null;
      for (const g of [1, 0.6, 0.2, 0, -0.4, -1])
        for (let a = 0; a < 360; a += 5) {
          const now = rods(solveGear(a * DEG, g, type, pose));
          first ??= now;
          now.forEach((r, i) => expect(Math.abs(r - first![i]), `rod ${i} at ${a}, gear ${g}`).toBeLessThan(2e-4));
          // and the block stays under its rod, inside the link
          expect(pose.block.x).toBe(0);
          expect(Math.hypot(pose.block.x - pose.mid.x, pose.block.y - pose.mid.y)).toBeLessThan(0.29);
        }
    }
  });

  test('full gear lets steam in for about two thirds of the stroke, ahead and astern', () => {
    for (const k of [0, 1, 2]) {
      const c = cutoff(1, k);
      note(`cylinder ${k}: travel ${(1e3 * travel(1, k)).toFixed(0)} mm, cut-off ${(100 * c).toFixed(0)} %`);
      expect(c).toBeGreaterThan(0.58);
      expect(c).toBeLessThan(0.8);
      expect(travel(-1, k) / travel(1, k)).toBeCloseTo(1, 1);
    }
  });

  test('pulling the links in shortens the travel and the cut-off; in the middle nothing starts', () => {
    for (const k of [0, 1, 2]) {
      const c = [1, 0.7, 0.45].map((g) => cutoff(g, k));
      expect(c[0]).toBeGreaterThan(c[1] + 0.05);
      expect(c[1]).toBeGreaterThan(c[2] + 0.05);
      expect(travel(0, k)).toBeLessThan(0.75 * travel(1, k));
      expect(cutoff(0, k)).toBeLessThan(0.2);
    }
  });

  test('the ahead eccentric follows the crank of a slide valve’s opposite: a piston valve with steam inside has it on the other side', () => {
    // half a turn apart, as one lets the steam in where the other lets it out
    expect(Math.abs(Math.cos(eccAngle(0, 1, 'in') - eccAngle(0, 1, 'out')) + 1)).toBeLessThan(0.02);
    expect(STROKE).toBeCloseTo(1.219, 3);
    expect(ROD / CRANK).toBeCloseTo(4, 6);
  });
});

describe('at sea', () => {
  test('the figures of the manual: 2,500 horsepower at 76 turns, eleven knots, 26 inches', () => {
    const { outputs: o } = atSea();
    note('kW', (o.power / 1e3).toFixed(0), 'rpm', o.rpm.toFixed(1), 'kn', o.knots.toFixed(1), 'inHg', (o.vacuum / INHG).toFixed(1), 'oil kg/h', (o.oil * 3600).toFixed(0));
    expect(Math.abs(o.power / RATED_POWER - 1)).toBeLessThan(0.05);
    expect(Math.abs(o.rpm - 76)).toBeLessThan(2);
    expect(Math.abs(o.knots - 11)).toBeLessThan(0.4);
    expect(Math.abs(o.vacuum / INHG - 26)).toBeLessThan(0.8);
    // 170 barrels a day, of 159 litres, at 0.96 kg a litre
    expect(Math.abs((o.oil * 86400) / (170 * 159 * 0.96) - 1)).toBeLessThan(0.15);
    expect(o.boilerP).toBeGreaterThan(14.8e5);
    expect(o.efficiency).toBeGreaterThan(0.13);
    expect(o.efficiency).toBeLessThan(0.19);
  });

  test('three cylinders, three nearly equal shares, and the pressure falls from one to the next', () => {
    const s = atSea();
    const p = shares(s);
    note('shares', p.map((x) => x.toFixed(3)).join(' '), 'receivers', (s.outputs.receiver1 / 1e5).toFixed(2), (s.outputs.receiver2 / 1e5).toFixed(2));
    for (const x of p) expect(Math.abs(x - 1 / 3)).toBeLessThan(0.03);
    expect(s.outputs.chestP).toBeGreaterThan(3 * s.outputs.receiver1);
    expect(s.outputs.receiver1).toBeGreaterThan(3e5);
    expect(s.outputs.receiver2 + ATM).toBeLessThan(0.35 * (s.outputs.receiver1 + ATM));
    expect(s.outputs.condP).toBeLessThan(0.16e5);
  });

  test('the power on the gauges is the area of the indicator diagrams', () => {
    const s = atSea();
    s.cyl.forEach((c, k) => {
      let w = 0;
      for (let b = 0; b < BINS; b++) {
        const n = (b + 1) % BINS;
        const dt = travelAt(((n + 0.5) * TAU) / BINS) - travelAt(((b + 0.5) * TAU) / BINS);
        w += 0.5 * (c.trTop[b] + c.trTop[n] - 0.98 * (c.trBottom[b] + c.trBottom[n])) * dt * SWEPT[k];
      }
      const kw = (w * s.outputs.rpm) / 60;
      note(`cylinder ${k}: ${(c.power / 1e3).toFixed(0)} kW, from the diagram ${(kw / 1e3).toFixed(0)}`);
      expect(Math.abs(kw / c.power - 1)).toBeLessThan(0.07);
    });
  });

  test('what goes out by the propeller is what comes in by the pistons, less friction', () => {
    const { outputs: o } = atSea();
    expect(o.shaftPower / o.power).toBeGreaterThan(0.88);
    expect(o.shaftPower / o.power).toBeLessThan(0.97);
    // and thrust times speed is no more than the shaft gives
    expect((o.thrust * o.shipSpeed) / o.shaftPower).toBeLessThan(0.95);
    expect((o.thrust * o.shipSpeed) / o.shaftPower).toBeGreaterThan(0.6);
  });

  test('the same speed on the links takes less steam for the work than on the throttle', () => {
    const links = atSea({ linkHP: 1, linkMP: 0.5, linkLP: 0.3 }).outputs;
    const throttle = atSea({ throttle: 0.22 }).outputs;
    note('rpm', links.rpm.toFixed(1), throttle.rpm.toFixed(1), 'kg/kWh', links.steamPerKwh.toFixed(2), throttle.steamPerKwh.toFixed(2));
    expect(Math.abs(links.rpm - throttle.rpm)).toBeLessThan(4);
    expect(links.steamPerKwh).toBeLessThan(0.95 * throttle.steamPerKwh);
  });

  test('pulling in the link of a cylinder raises the pressure before it and gives it more of the work', () => {
    const base = atSea();
    const lp = atSea({ linkLP: 0.9 });
    const mp = atSea({ linkMP: 0.7 });
    const [b, l, m] = [base, lp, mp].map(shares);
    expect(lp.outputs.receiver2).toBeGreaterThan(base.outputs.receiver2 + 0.4e5);
    expect(l[2]).toBeGreaterThan(b[2] + 0.06);
    expect(l[1]).toBeLessThan(b[1] - 0.04);
    expect(mp.outputs.receiver1).toBeGreaterThan(base.outputs.receiver1 + 0.7e5);
    expect(m[1]).toBeGreaterThan(b[1] + 0.05);
    expect(m[0]).toBeLessThan(b[0] - 0.04);
  });

  test('six openings to the exhaust in a turn, two for each cylinder', () => {
    const s = atSea();
    const from = s.theta;
    const n = [0, 0, 0];
    while (s.theta < from + 4 * TAU) {
      s.step(0.005);
      for (const e of s.drainEvents()) if (e.kind === 'beat') n[e.cyl as number]++;
    }
    for (const x of n) expect(Math.abs(x - 8)).toBeLessThanOrEqual(1);
  });

  test('in a high sea it races, and the throttle holds it', () => {
    const w = watch();
    const s = atSea({ seaState: 1 }, undefined, 40);
    run(s, 24, w);
    note('rpm', w.minRpm.toFixed(0), w.maxRpm.toFixed(0));
    expect(w.maxRpm).toBeGreaterThan(97);
    expect(said(w, 'racing')).toBe(true);
    set(s, { throttle: 0.25 });
    run(s, 20);
    const calm = watch();
    run(s, 24, calm);
    expect(calm.maxRpm).toBeLessThan(93);
  });
});

describe('condenser', () => {
  test('without sea water the vacuum goes, and the low pressure cylinder with it', () => {
    const s = atSea();
    const before = s.cyl.map((c) => c.power);
    const w = watch();
    set(s, { circ: 0 });
    run(s, 80, w);
    note('vacuum', (s.outputs.vacuum / INHG).toFixed(1), 'LP', (s.cyl[2].power / before[2]).toFixed(2), 'HP', (s.cyl[0].power / before[0]).toFixed(2));
    expect(s.outputs.vacuum).toBeLessThan(15 * INHG);
    expect(s.cyl[2].power / before[2]).toBeLessThan(0.65);
    expect(s.cyl[0].power / before[0]).toBeGreaterThan(0.85);
    expect(said(w, 'No sea water')).toBe(true);
    set(s, { circ: 1 });
    expect(until(s, () => s.outputs.vacuum > 24 * INHG, 60)).toBeLessThan(40);
  });

  test('a cold sea gives a better vacuum than a warm one', () => {
    const cold = atSea({ sea: 4 }).outputs;
    const warm = atSea({ sea: 30 }).outputs;
    note('inHg', (cold.vacuum / INHG).toFixed(1), (warm.vacuum / INHG).toFixed(1));
    expect(cold.vacuum).toBeGreaterThan(warm.vacuum + 2 * INHG);
    expect(cold.power).toBeGreaterThan(warm.power);
  });

  test('open drains let air in and spoil it', () => {
    const s = atSea({ drains: 1 });
    expect(s.outputs.vacuum).toBeLessThan(23 * INHG);
  });
});

describe('starting and stopping', () => {
  const standing = (deg: number, gear: number) => {
    const s = atSea({ moored: 1 }, undefined, 5);
    set(s, { throttle: 0, gear });
    run(s, 25);
    s.theta = deg * DEG;
    s.omega = 0;
    run(s, 0.5);
    return s;
  };
  for (const gear of [1, -1])
    test(`it starts ${gear > 0 ? 'ahead' : 'astern'} from any place it can stop in, half of them only with the bypass`, () => {
      let alone = 0;
      for (let d = 0; d < 360; d += 30) {
        const s = standing(d, gear);
        set(s, { throttle: 0.35 });
        const t = until(s, () => s.outputs.rpm * gear > 8, 4);
        if (t < 4) alone++;
        else {
          set(s, { bypass: 0.7 });
          expect(
            until(s, () => s.outputs.rpm * gear > 8, 10),
            `from ${d}`,
          ).toBeLessThan(6);
        }
        expect(s.outputs.damage).toBeLessThan(0.02);
      }
      note('by itself from', alone, 'of 12');
      expect(alone).toBeGreaterThanOrEqual(4);
      expect(alone).toBeLessThanOrEqual(9);
    });

  test('from full ahead to steam astern in a few seconds; the ship takes far longer', () => {
    const s = atSea({ shipRate: 1 }, (x) => set(x, { shipRate: 30 }));
    set(s, { shipRate: 1, throttle: 0, gear: -1, telegraph: 0 });
    run(s, 7);
    set(s, { throttle: 0.4 });
    const t = until(s, () => s.outputs.rpm < -10, 20);
    note('astern after', t.toFixed(1), 's, still', s.outputs.knots.toFixed(1), 'kn');
    expect(t).toBeLessThan(8);
    expect(s.outputs.knots).toBeGreaterThan(8);
    set(s, { throttle: 0.55 });
    const stop = until(s, () => s.outputs.knots < 0, 600);
    note('ship stopped after', stop.toFixed(0), 's');
    expect(stop).toBeGreaterThan(150);
    expect(stop).toBeLessThan(500);
  });

  test('steam on cold cylinders with the drains shut knocks; with drains and warming it does not', () => {
    const w = watch();
    const s = new LibertySim();
    set(s, { circ: 1, service: 1, stopValve: 1, gear: 1, drains: 0, throttle: 0.4 });
    run(s, 25, w);
    expect(w.kinds.hammer ?? 0).toBeGreaterThan(0);
    expect(said(w, 'cold cylinders')).toBe(true);
    const good = watch();
    const g = atSea({}, undefined, 1);
    run(g, 20, good);
    expect(good.kinds.hammer ?? 0).toBe(0);
  });

  test('the turning engine turns the shaft slowly, and full steam on it strips the worm', () => {
    const s = new LibertySim();
    set(s, { turning: 1, circ: 1 });
    run(s, 10);
    expect(s.outputs.rpm).toBeGreaterThan(0.8);
    expect(s.outputs.rpm).toBeLessThan(1.6);
    expect(s.outputs.running).toBe(0);
    set(s, { stopValve: 1, throttle: 0.5, gear: 1 });
    run(s, 15);
    expect(s.inputs.turning).toBe(0);
    expect(s.outputs.damage).toBeGreaterThan(0.05);
  });

  test('the telegraph rings, and is not content until the engine obeys', () => {
    const s = atSea();
    const w = watch();
    set(s, { telegraph: 4 });
    run(s, 15, w);
    expect(w.kinds.bell).toBe(1);
    expect(s.outputs.unanswered).toBeGreaterThan(13);
    set(s, { throttle: 0.05 });
    run(s, 60);
    note('slow ahead', s.outputs.rpm.toFixed(0), TELEGRAPH[4].rpm);
    expect(s.outputs.unanswered).toBe(0);
  });
});

describe('boilers and bearings', () => {
  test('the fireman holds the pressure; left alone, too much fire lifts the safety valves', () => {
    const s = atSea();
    expect(Math.abs(s.outputs.boilerP / 15.17e5 - 1)).toBeLessThan(0.02);
    const w = watch();
    set(s, { fireman: 0, burners: 8, throttle: 0.2 });
    run(s, 40, w);
    expect(w.kinds.pop).toBeGreaterThan(0);
    expect(s.outputs.boilerP).toBeLessThan(16.4e5);
    // the hot water goes on boiling for a while without a fire
    set(s, { burners: 0, throttle: 1 });
    run(s, 100);
    expect(s.outputs.boilerP).toBeLessThan(11e5);
  });

  test('without the oilers the bearings run hot, and a round cools them again', () => {
    const s = atSea({ oilers: 0 }, undefined, 60);
    const w = watch();
    run(s, 45, w);
    const hot = s.outputs.guides;
    note('guides', hot.toFixed(0), '°C, oil left', s.outputs.oilLeft.toFixed(2));
    expect(hot).toBeGreaterThan(78);
    expect(said(w, 'Hot bearing')).toBe(true);
    s.trigger('oilRound');
    run(s, 60);
    expect(s.outputs.guides).toBeLessThan(hot - 10);
  });
});

describe('procedures', () => {
  for (const c of checklists)
    test(`${c.id}: every step can be done, and is seen to be done`, async () => {
      const sim = new LibertySim();
      if (c.id !== 'start') expect(await runChecklistHeadless(sim, list('start'), 0.02), 'start').toBe(-1);
      expect(await runChecklistHeadless(sim, c, 0.02)).toBe(-1);
      note(c.id, sim.time.toFixed(0), 's', sim.outputs.rpm.toFixed(0), 'rpm', sim.outputs.knots.toFixed(1), 'kn', 'damage', sim.outputs.damage.toFixed(2));
      expect(sim.outputs.damage).toBeLessThan(0.05);
    });

  test('the start takes less than two minutes, wherever the shaft stands', async () => {
    for (const theta of [0, 2, 3.2, 5]) {
      const sim = new LibertySim();
      sim.theta = theta;
      expect(await runChecklistHeadless(sim, list('start'), 0.02), `from ${theta}`).toBe(-1);
      expect(sim.time).toBeLessThan(120);
      expect(sim.outputs.running).toBe(1);
      expect(sim.outputs.damage).toBeLessThan(0.02);
    }
  });

  test('the engine can be stopped from full speed, from astern and in the middle of warming through', async () => {
    const full = atSea();
    const back = atSea();
    set(back, { throttle: 0, gear: -1 });
    run(back, 7);
    set(back, { throttle: 0.5 });
    run(back, 40);
    const warming = new LibertySim();
    set(warming, { circ: 1, turning: 1, stopValve: 1, bypass: 0.25, throttle: 0.05 });
    run(warming, 20);
    for (const [name, s] of Object.entries({ full, back, warming })) {
      expect(await runChecklistHeadless(s, list('stop'), 0.02), name).toBe(-1);
      run(s, 5);
      note(name, 'stopped at', s.time.toFixed(0), 's');
      expect(s.outputs.rpmAbs, name).toBeLessThan(1.5);
      expect(s.outputs.damage, name).toBeLessThan(0.02);
    }
  });
});

describe('faults', () => {
  const both = (id: string, settle = 90, o: Record<string, number> = {}) => {
    const w = watch();
    const good = atSea(o, undefined, settle);
    const bad = atSea(o, (s) => s.setFault(id, true), settle - 20);
    run(bad, 20, w);
    const line = (s: LibertySim) => `${s.outputs.rpm.toFixed(0)} rpm, ${(s.outputs.power / 1e3).toFixed(0)} kW (${shares(s).map((x) => (100 * x).toFixed(0)).join('/')}), ${(s.outputs.vacuum / INHG).toFixed(1)} inHg, ${s.outputs.steamPerKwh.toFixed(1)} kg/kWh`;
    note(id, '|', line(good), '|', line(bad));
    return { good: good.outputs, bad: bad.outputs, g: shares(good), b: shares(bad), w, sim: bad };
  };

  test('air leaking in: less vacuum, though the sea water is as cold as ever', () => {
    const { good, bad, g, b } = both('airLeak');
    expect(bad.vacuum).toBeLessThan(good.vacuum - 2.5 * INHG);
    expect(b[2]).toBeLessThan(g[2] - 0.02);
    expect(Math.abs(bad.seaOut - good.seaOut)).toBeLessThan(4);
  });

  test('broken air pump: the vacuum goes slowly', () => {
    const { good, bad } = both('airPump', 150);
    expect(bad.vacuum).toBeLessThan(good.vacuum - 2.5 * INHG);
  });

  test('weed over the inlet: the little water that comes leaves far too hot', () => {
    const { good, bad } = both('weed');
    expect(bad.seaOut).toBeGreaterThan(good.seaOut + 15);
    expect(bad.vacuum).toBeLessThan(good.vacuum - 2.5 * INHG);
  });

  test('leaking condenser tube: salt, then priming', () => {
    const { bad, w } = both('condLeak', 130);
    note('salt', bad.salt.toFixed(2), 'priming', bad.priming.toFixed(2));
    expect(bad.salt).toBeGreaterThan(0.7);
    expect(said(w, 'Salt') || said(w, 'priming')).toBe(true);
    expect(bad.priming).toBeGreaterThan(0.2);
  });

  test('broken HP rings: the first cylinder does less, the others more, on more steam', () => {
    const { good, bad, g, b } = both('hpRings');
    expect(b[0]).toBeLessThan(g[0] - 0.02);
    expect(bad.receiver1).toBeGreaterThan(good.receiver1);
    expect(bad.steamPerKwh).toBeGreaterThan(1.02 * good.steamPerKwh);
  });

  test('MP valve off its face: the MP cylinder falls behind', () => {
    const { good, bad, g, b } = both('mpValve');
    expect(b[1]).toBeLessThan(g[1] - 0.03);
    expect(bad.receiver1).toBeLessThan(good.receiver1);
    expect(bad.receiver2).toBeGreaterThan(good.receiver2);
  });

  test('slipped eccentric: the MP valve comes late for everything', () => {
    const { g, b } = both('eccentric');
    expect(b[1]).toBeLessThan(g[1] - 0.05);
  });

  test('dry crank pin: it runs hot however often the oilers go round', () => {
    const { good, bad, w } = both('dryPin');
    note('MP pin', good.pinMP.toFixed(0), bad.pinMP.toFixed(0));
    expect(bad.pinMP).toBeGreaterThan(good.pinMP + 25);
    expect(Math.abs(bad.pinHP - good.pinHP)).toBeLessThan(6);
    expect(said(w, 'MP crank pin')).toBe(true);
  });

  test('water in the oil: every burner lit, and still the pressure falls', () => {
    const { good, bad } = both('burners');
    expect(bad.lit).toBeGreaterThan(7.5);
    expect(bad.boilerP).toBeLessThan(good.boilerP - 2e5);
    expect(bad.rpm).toBeLessThan(good.rpm - 3);
  });
});

describe('housekeeping', () => {
  test('controls, gauges, lights and faults all exist in the simulation', () => {
    const sim = new LibertySim();
    for (const c of controls) {
      if (c.kind === 'action') continue;
      expect(sim.inputs, c.id).toHaveProperty(c.id);
      expect(sim.inputs[c.id], c.id).toBe(c.default);
    }
    for (const g of gauges) for (const s of Array.isArray(g.source) ? g.source : [g.source]) expect(sim.outputs, `${g.id}: ${s}`).toHaveProperty(s);
    for (const a of annunciators) expect(typeof a.active(sim.outputs, sim), a.id).toBe('boolean');
    expect(faults.map((f) => f.id).sort()).toEqual([...FAULT_IDS].sort());
    const ids = new Set(controls.map((c) => c.id));
    for (const c of checklists) for (const s of c.steps) for (const id of s.controls ?? []) expect(ids.has(id), `${c.id}: ${id}`).toBe(true);
    expect(PHASE.length).toBe(3);
  });

  test('no figure is ever lost, whatever is done to it', () => {
    const sim = new LibertySim();
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let n = 0; n < 160; n++) {
      const c = controls[Math.floor(rnd() * controls.length)];
      if (c.kind === 'action') sim.trigger(c.id);
      else if (c.kind === 'toggle') sim.setInput(c.id, rnd() > 0.5 ? 1 : 0);
      else sim.setInput(c.id, (c.min ?? 0) + rnd() * ((c.max ?? 1) - (c.min ?? 0)));
      if (n % 10 === 5) sim.setFault(FAULT_IDS[Math.floor(rnd() * FAULT_IDS.length)], rnd() > 0.4);
      run(sim, 1.5);
      for (const k in sim.outputs) if (!Number.isFinite(sim.outputs[k])) throw new Error(`${k} is ${sim.outputs[k]} after ${c.id}`);
    }
    expect(sim.outputs.rpmAbs).toBeLessThan(140);
  });

  test('two runs are alike', () => {
    const [a, b] = [atSea({}, undefined, 20), atSea({}, undefined, 20)];
    expect(a.outputs).toEqual(b.outputs);
    a.reset();
    expect(a.outputs).toEqual(new LibertySim().outputs);
  });

  test('stepping by hand moves the shaft a few degrees at a time', () => {
    const s = atSea({}, undefined, 20);
    const from = s.theta;
    s.advanceFine();
    expect((s.theta - from) / DEG).toBeGreaterThan(2);
    expect((s.theta - from) / DEG).toBeLessThan(12);
  });
});
