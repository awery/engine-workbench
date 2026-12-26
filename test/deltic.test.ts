import { describe, expect, test, vi } from 'vitest';
import { DEG, wrap, wrapSigned } from '../src/core/mathx';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/deltic/checklists';
import {
  BANK,
  BANK_AXIS,
  COMPRESSION_RATIO,
  CRANK_DIR,
  CRANK_POS,
  CROWN_IDC,
  CRACK_CYL,
  DEAD_CYL,
  DEAD_GAP,
  EXHAUST,
  EXHAUST_CRANK,
  FIRE_ANGLE,
  FIRING_SEQUENCE,
  IDLE_RPM,
  INLET,
  INLET_CRANK,
  LEAD,
  MPH,
  N_CYL,
  OVERSPEED_RPM,
  RATED_POWER,
  ROW,
  ROW_FIRE,
  STROKE,
  TRIANGLE,
  V_DISP_TOTAL,
  cylName,
  cylinderVolume,
  exhaustTravel,
  handleRpm,
  inletTravel,
  phaseOf,
  pinAngle,
  pistonTravel,
  portArea,
} from '../src/engines/deltic/params';
import { DelticSim, FIRE_OIL, GENERATOR_EFF, GEN_VOLTS, HEADER } from '../src/engines/deltic/sim';

/**
 * Behaviour of the Napier Deltic as its driver meets it, and the geometry of
 * the triangle, which everything else follows from.
 * Set SIM_VERBOSE=1 to print the figures behind each check.
 */

vi.setConfig({ testTimeout: 120_000 });

const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};

interface Watch {
  minRpm: number;
  maxRpm: number;
  maxSmoke: number;
  maxBlue: number;
  maxFire: number;
  messages: string[];
}

const watch = (): Watch => ({ minRpm: 1e9, maxRpm: 0, maxSmoke: 0, maxBlue: 0, maxFire: 0, messages: [] });

function run(sim: DelticSim, seconds: number, w?: Watch): void {
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n; k++) {
    sim.step(0.01);
    for (const e of sim.drainEvents()) {
      if (w && e.kind === 'message') w.messages.push((e as { text: string }).text);
    }
    if (w) {
      const o = sim.outputs;
      w.minRpm = Math.min(w.minRpm, o.rpm);
      w.maxRpm = Math.max(w.maxRpm, o.rpm);
      w.maxSmoke = Math.max(w.maxSmoke, o.smoke);
      w.maxBlue = Math.max(w.maxBlue, o.blueSmoke);
      w.maxFire = Math.max(w.maxFire, o.stackFire);
    }
  }
}

/** A cold engine; `env` is the weather it has stood in overnight. */
function fresh(env: Record<string, number> = {}): DelticSim {
  const sim = new DelticSim();
  sim.setInput('warmup', 30);
  for (const k of Object.keys(env)) sim.setInput(k, env[k]);
  sim.reset();
  return sim;
}

/** Start the engine the way the checklist says, without the checklist. Returns how long it had to crank, or -1. */
function start(sim: DelticSim, w?: Watch, limit = 20): number {
  sim.setInput('battery', 1);
  sim.setInput('fuelPump', 1);
  sim.setInput('start', 1);
  run(sim, 3, w);
  sim.setInput('start', 2);
  let t = 0;
  while (t < limit && sim.outputs.rpm < 380) {
    run(sim, 0.1, w);
    t += 0.1;
  }
  sim.setInput('start', 0);
  run(sim, 5, w);
  return sim.outputs.running > 0.5 ? t : -1;
}

/** A started engine with warm water and oil, idling, its generator excited. */
function warmEngine(env: Record<string, number> = {}): DelticSim {
  const sim = fresh(env);
  sim.Tcool = 273.15 + 74;
  sim.Toil = 273.15 + 78;
  for (const c of sim.cyl) c.Th = 273.15 + 85;
  expect(start(sim)).toBeGreaterThan(0);
  sim.setInput('genField', 1);
  return sim;
}

const line = (sim: DelticSim): string => {
  const o = sim.outputs;
  return `rpm ${o.rpm.toFixed(0)} rack ${(o.rack * 100).toFixed(0)}% scavenge ${(o.boost / 1e5).toFixed(3)} bar, trapped ${(o.trapped / 1e5).toFixed(3)}, exhaust ${(o.exhaustPressure / 1e5).toFixed(3)}, air ${o.airFlow.toFixed(2)} kg/s, lambda ${o.lambda.toFixed(2)}, smoke ${(o.smoke * 100).toFixed(0)}/${(o.whiteSmoke * 100).toFixed(0)}/${(o.blueSmoke * 100).toFixed(0)}%, drum ${o.drumOil.toFixed(1)} L, EGT ${o.exhaustTemp.toFixed(0)} C, pmax ${(o.peakPressure / 1e5).toFixed(0)} bar, shaft ${(o.power / 1e3).toFixed(0)} kW (exhaust pistons ${(o.exhaustPower / 1e3).toFixed(0)}, inlet pistons ${(o.inletPower / 1e3).toFixed(0)}), generator ${(o.genPower / 1e3).toFixed(0)} kW ${o.genVolts.toFixed(0)} V ${o.genAmps.toFixed(0)} A, sfc ${o.sfc.toFixed(0)} g/kWh, water ${o.coolant.toFixed(0)} oil ${o.oilTemp.toFixed(0)} C`;
};

describe('the triangle', () => {
  test('eighteen cylinders fire one every 20 degrees, in the published order', () => {
    expect(FIRING_SEQUENCE.map(cylName).join('-')).toBe('C1-A6-B1-C5-A1-B5-C3-A5-B3-C4-A3-B4-C2-A4-B2-C6-A2-B6');
    expect(FIRING_SEQUENCE.map((c) => FIRE_ANGLE[c])).toEqual(Array.from({ length: N_CYL }, (_, k) => k * 20));
  });

  test('the three cylinders of a row fire 40 degrees apart', () => {
    for (let row = 0; row < 6; row++) {
      const [a, b, c] = [0, 1, 2].map((bank) => FIRE_ANGLE[bank * 6 + row]);
      expect(wrapSigned(a - b, 360)).toBe(40);
      expect(wrapSigned(c - b, 360)).toBe(-40);
    }
  });

  test('the banks join the crankshafts, and each crankshaft has one exhaust end and one inlet end', () => {
    expect([...EXHAUST_CRANK].sort()).toEqual([0, 1, 2]);
    expect([...INLET_CRANK].sort()).toEqual([0, 1, 2]);
    for (let bank = 0; bank < 3; bank++) {
      const [x0, y0] = CRANK_POS[EXHAUST_CRANK[bank]];
      const [x1, y1] = CRANK_POS[INLET_CRANK[bank]];
      expect(Math.hypot(x1 - x0, y1 - y0)).toBeCloseTo(TRIANGLE, 9);
      expect(Math.abs(wrapSigned(Math.atan2(y1 - y0, x1 - x0) - BANK_AXIS[bank], 2 * Math.PI))).toBeLessThan(1e-9);
    }
  });

  test('one crank pin serves the exhaust piston of one bank and the inlet piston of the next', () => {
    // where the pin has to be for the piston to be at its inner dead centre, worked out for either bank
    for (let i = 0; i < N_CYL; i++) {
      const fire = FIRE_ANGLE[i] * DEG;
      const exhaust = pinAngle(EXHAUST_CRANK[BANK[i]], ROW[i], fire - (LEAD / 2) * DEG);
      const inlet = pinAngle(INLET_CRANK[BANK[i]], ROW[i], fire + (LEAD / 2) * DEG);
      expect(Math.abs(wrapSigned(exhaust - BANK_AXIS[BANK[i]], 2 * Math.PI)), `${cylName(i)} exhaust`).toBeLessThan(1e-9);
      expect(Math.abs(wrapSigned(inlet - BANK_AXIS[BANK[i]] - Math.PI, 2 * Math.PI)), `${cylName(i)} inlet`).toBeLessThan(1e-9);
    }
  });

  test('each crankshaft has six throws, 60 degrees apart', () => {
    for (let crank = 0; crank < 3; crank++) {
      const at = Array.from({ length: 6 }, (_, row) => Math.round(wrap(pinAngle(crank, row, 0) / DEG, 360))).sort((a, b) => a - b);
      for (let k = 1; k < 6; k++) expect(at[k] - at[k - 1]).toBe(60);
    }
    expect([...ROW_FIRE].sort((a, b) => a - b)).toEqual([0, 60, 120, 180, 240, 300]);
  });

  test('a lead of 20 degrees comes out only with one crankshaft turning back', () => {
    // round the triangle: at each crankshaft the pin has to pass from the axis of one bank to that of the
    // next, 60 degrees on, in the time between the inlet dead centre of the one and the exhaust dead centre
    // of the other; the three times and the three leads have to make up whole turns
    const leads = (dirs: number[]): number[] => {
      const found: number[] = [];
      for (let lead = 1; lead <= 60; lead++) {
        const sum = dirs.reduce((s, d) => s + d * 60, 0) + 3 * lead;
        if (wrap(sum, 360) === 0) found.push(lead);
      }
      return found;
    };
    expect(leads([1, 1, 1])).toEqual([60]);
    expect(leads([-1, -1, -1])).toEqual([60]);
    // two one way and one the other: the exhaust ahead by 20, or behind by as much if they all turned the other way round
    expect(leads([-1, -1, 1])).toEqual([20]);
    expect(CRANK_DIR.reduce((a, b) => a + b, 0)).toBe(1);
    expect(LEAD).toBe(20);
  });
});

describe('cylinder and ports', () => {
  test('displacement and compression ratio', () => {
    expect(V_DISP_TOTAL * 1000).toBeGreaterThan(88);
    expect(V_DISP_TOTAL * 1000).toBeLessThan(88.6);
    let lo = 1;
    let hi = 0;
    for (let a = 0; a < 360; a++) {
      const v = cylinderVolume(a * DEG);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    expect(hi / lo).toBeCloseTo(COMPRESSION_RATIO, 2);
    expect(cylinderVolume(0)).toBeCloseTo(lo, 9);
  });

  test('the pistons never touch, though one is still coming in when the other is on its way out', () => {
    for (let a = 0; a < 360; a++) expect(DEAD_GAP + exhaustTravel(a * DEG) + inletTravel(a * DEG)).toBeGreaterThan(0.018);
    expect(2 * CROWN_IDC + DEAD_GAP).toBeCloseTo(TRIANGLE, 9);
  });

  test('exhaust opens 34.5 degrees before the inlet, both are open for 101.5, and the inlet shuts 5.5 after it', () => {
    expect(INLET.open - EXHAUST.open).toBeCloseTo(34.5, 6);
    expect(EXHAUST.close - INLET.open).toBeCloseTo(101.5, 6);
    expect(INLET.close - EXHAUST.close).toBeCloseTo(5.5, 6);
    // and the pistons do it: a port is open exactly where its piston has uncovered it
    for (let a = 0; a < 360; a += 0.5) {
      expect(portArea(EXHAUST, exhaustTravel(a * DEG)) > 1e-9, `exhaust at ${a}`).toBe(a > EXHAUST.open && a < EXHAUST.close);
      expect(portArea(INLET, inletTravel(a * DEG)) > 1e-9, `inlet at ${a}`).toBe(a > INLET.open && a < INLET.close);
    }
    expect(pistonTravel(Math.PI)).toBeCloseTo(STROKE, 9);
  });

  test('the strokes follow one another', () => {
    const seen: string[] = [];
    for (let a = 0; a < 360; a++) if (seen[seen.length - 1] !== phaseOf(a)) seen.push(phaseOf(a));
    expect(seen).toEqual(['power', 'blowdown', 'scavenge', 'fill', 'compression']);
  });
});

describe('starting', () => {
  test('prime, crank on the generator, and it lights on compression alone', () => {
    const sim = fresh();
    const w = watch();
    const t = start(sim, w);
    note(`cold start after ${t.toFixed(1)} s:`, line(sim), w.messages);
    expect(t).toBeGreaterThan(0.5);
    expect(t).toBeLessThan(6);
    expect(Math.abs(sim.outputs.rpm - IDLE_RPM)).toBeLessThan(15);
    expect(sim.outputs.oilPressure).toBeGreaterThan(1.5e5);
  });

  test('no start without oil pressure', () => {
    const sim = fresh();
    const w = watch();
    sim.setInput('battery', 1);
    sim.setInput('fuelPump', 1);
    sim.setInput('start', 2);
    run(sim, 3, w);
    expect(sim.outputs.rpm).toBeLessThan(5);
    expect(w.messages.join(' ')).toMatch(/no oil pressure/);
  });

  test('in the frost it has to crank longer; on flat batteries it hardly turns', () => {
    const mild = start(fresh({ oat: 15 }));
    const frost = start(fresh({ oat: -25 }));
    note(`cranked ${mild.toFixed(1)} s at 15 C, ${frost.toFixed(1)} s at -25 C`);
    expect(frost).toBeGreaterThan(mild + 0.5);
    const flat = fresh();
    flat.setFault('battery', true);
    const w = watch();
    expect(start(flat, w, 8)).toBe(-1);
    expect(w.maxRpm).toBeLessThan(60);
    expect(w.messages.join(' ')).toMatch(/turns too slowly/);
  });
});

describe('performance', () => {
  test('full power: 1650 hp at 1500 rpm', () => {
    const sim = warmEngine();
    sim.setInput('handle', 100);
    const w = watch();
    run(sim, 60, w);
    const o = sim.outputs;
    note('full power:', line(sim), w.messages);
    expect(Math.abs(o.rpm - 1500)).toBeLessThan(8);
    expect(o.power).toBeGreaterThan(0.98 * RATED_POWER);
    expect(o.power).toBeLessThan(1.02 * RATED_POWER);
    expect(o.genPower).toBeGreaterThan(0.98 * RATED_POWER * GENERATOR_EFF);
    expect(Math.abs(o.genVolts - GEN_VOLTS)).toBeLessThan(40);
    // published: 0.363 lb of fuel per horsepower-hour for the commercial engine, 221 g/kWh
    expect(o.sfc).toBeGreaterThan(212);
    expect(o.sfc).toBeLessThan(230);
    expect(o.boost).toBeGreaterThan(0.22e5);
    expect(o.boost).toBeLessThan(0.34e5);
    expect(o.lambda).toBeGreaterThan(1.7);
    expect(o.peakPressure).toBeGreaterThan(70e5);
    expect(o.peakPressure).toBeLessThan(110e5);
    expect(o.exhaustTemp).toBeGreaterThan(300);
    expect(o.exhaustTemp).toBeLessThan(450);
    expect(o.smoke).toBeLessThan(0.05);
    expect(o.coolant).toBeLessThan(85);
    expect(o.firing).toBeCloseTo(450, -1);
  });

  test('any speed between idle and full, wherever the handle stands', () => {
    const sim = warmEngine();
    let last = 0;
    for (const h of [0, 17, 33, 52, 71, 90]) {
      sim.setInput('handle', h);
      run(sim, 14);
      note(`handle ${h}:`, line(sim));
      expect(Math.abs(sim.outputs.rpm - handleRpm(h / 100))).toBeLessThan(10);
      expect(sim.outputs.power).toBeGreaterThan(last - 1e4);
      last = sim.outputs.power;
    }
  });

  test('the exhaust shuts first, and the blower fills the cylinder above the pressure outside', () => {
    const sim = warmEngine();
    sim.setInput('handle', 100);
    run(sim, 25);
    const o = sim.outputs;
    expect(o.trapped).toBeGreaterThan(o.exhaustPressure + 0.15e5);
    // and with the lead the exhaust pistons get by far the most of the work
    expect(o.exhaustPower).toBeGreaterThan(5 * Math.abs(o.inletPower));
    expect(o.exhaustPower + o.inletPower).toBeGreaterThan(o.power);
  });

  test('it takes the whole load in about ten seconds, without smoke', () => {
    const sim = warmEngine();
    sim.setInput('handle', 100);
    const w = watch();
    let t = 0;
    while (t < 40 && sim.outputs.power < 0.95 * RATED_POWER) {
      run(sim, 0.25, w);
      t += 0.25;
    }
    note(`95 % of the power after ${t} s, worst smoke ${(w.maxSmoke * 100).toFixed(0)} %`);
    expect(t).toBeGreaterThan(4);
    expect(t).toBeLessThan(15);
    expect(w.maxSmoke).toBeLessThan(0.15);
  });

  test('thin air: the blower cannot make up for it', () => {
    const sea = warmEngine();
    sea.setInput('handle', 100);
    run(sea, 25);
    const high = warmEngine({ altitude: 3000 });
    high.setInput('handle', 100);
    run(high, 25);
    note('sea level:', line(sea));
    note('3000 m:   ', line(high));
    expect(high.outputs.boost).toBeLessThan(0.85 * sea.outputs.boost);
    expect(high.outputs.lambda).toBeLessThan(sea.outputs.lambda - 0.3);
    expect(high.outputs.exhaustTemp).toBeGreaterThan(sea.outputs.exhaustTemp + 30);
  });
});

describe('governor and protection', () => {
  test('dropping the whole load: the governor catches it well below the trip', () => {
    const sim = warmEngine();
    sim.setInput('handle', 100);
    run(sim, 25);
    const w = watch();
    sim.setInput('genField', 0);
    run(sim, 6, w);
    note(`load dropped: peak ${w.maxRpm.toFixed(0)} rpm`);
    expect(w.maxRpm).toBeGreaterThan(1520);
    expect(w.maxRpm).toBeLessThan(OVERSPEED_RPM - 60);
    expect(Math.abs(sim.outputs.rpm - 1500)).toBeLessThan(10);
  });

  test('with a sticking governor it runs away within a second', () => {
    const sim = warmEngine();
    sim.setInput('handle', 100);
    run(sim, 25);
    sim.setFault('governor', true);
    run(sim, 3);
    sim.setInput('genField', 0);
    let t = 0;
    while (t < 5 && sim.outputs.tripOverspeed < 0.5) {
      run(sim, 0.05);
      t += 0.05;
    }
    note(`tripped after ${t.toFixed(2)} s`);
    expect(t).toBeLessThan(1.5);
    run(sim, 6);
    expect(sim.outputs.rpm).toBeLessThan(5);
    // it stays out until it is reset
    sim.setFault('governor', false);
    expect(start(sim, undefined, 3)).toBe(-1);
    sim.trigger('resetTrips');
    expect(start(sim)).toBeGreaterThan(0);
  });
});

describe('faults', () => {
  const at = (handle: number, seconds = 20): DelticSim => {
    const sim = warmEngine();
    sim.setInput('handle', handle);
    run(sim, seconds);
    return sim;
  };

  test('a dead injector shows in one exhaust temperature', () => {
    const sim = at(60);
    expect(sim.outputs.egtSpread).toBeLessThan(25);
    sim.setFault('injector', true);
    run(sim, 10);
    const egt = Array.from({ length: N_CYL }, (_, k) => sim.outputs[`egt${k + 1}`]);
    expect(egt.indexOf(Math.min(...egt))).toBe(DEAD_CYL);
    expect(sim.outputs.egtSpread).toBeGreaterThan(90);
    expect(Math.abs(sim.outputs.rpm - handleRpm(0.6))).toBeLessThan(12);
  });

  test('a cracked liner loses water until the low-water trip', () => {
    const sim = at(60);
    sim.setFault('liner', true);
    const w = watch();
    run(sim, 6, w);
    expect(sim.outputs.whiteSmoke).toBeGreaterThan(0.3);
    expect(sim.outputs.water).toBeLessThan(HEADER - 3);
    expect(w.messages.join(' ')).toContain(cylName(CRACK_CYL));
    run(sim, 60, w);
    expect(sim.outputs.tripWater).toBe(1);
    expect(sim.outputs.rpm).toBeLessThan(5);
    sim.setFault('liner', false);
    sim.trigger('resetTrips');
    expect(start(sim)).toBeGreaterThan(0);
  });

  test('without its blower the engine chokes and stops', () => {
    const sim = at(60);
    sim.setFault('blower', true);
    const w = watch();
    run(sim, 15, w);
    note('blower gone:', line(sim), w.messages);
    expect(w.maxSmoke).toBeGreaterThan(0.7);
    expect(sim.outputs.rpm).toBeLessThan(5);
    expect(w.messages.join(' ')).toMatch(/Engine stopped/);
    // and it cannot be started either
    sim.setInput('handle', 0);
    expect(start(sim, undefined, 6)).toBe(-1);
    sim.setFault('blower', false);
    run(sim, 5);
    expect(start(sim)).toBeGreaterThan(0);
  });

  test('without the fan the water gets too hot and the load is cut back', () => {
    const sim = at(80);
    expect(sim.outputs.hot).toBe(0);
    sim.setFault('fan', true);
    const w = watch();
    run(sim, 45, w);
    expect(sim.outputs.hot).toBe(1);
    expect(sim.outputs.genPower).toBeLessThan(0.45 * RATED_POWER);
  });

  test('without the pumps the oil pressure is gone in a second or two', () => {
    const sim = at(60);
    sim.setFault('pumps', true);
    run(sim, 8);
    expect(sim.outputs.tripOil).toBe(1);
    expect(sim.outputs.rpm).toBeLessThan(5);
  });
});

describe('oil in the exhaust', () => {
  test('a long idle leaves two litres in the drum, and a cloud when the engine is opened up', () => {
    const sim = warmEngine();
    run(sim, 150);
    const oil = sim.outputs.drumOil;
    note(`after ${((150 * 30) / 60).toFixed(0)} minutes of idling:`, line(sim));
    expect(oil).toBeGreaterThan(1.5);
    expect(oil).toBeLessThan(3);
    expect(sim.outputs.blueSmoke).toBeLessThan(0.2);
    sim.setInput('handle', 100);
    const w = watch();
    run(sim, 20, w);
    note(`opened up: ${(w.maxBlue * 100).toFixed(0)} % blue`);
    expect(w.maxBlue).toBeGreaterThan(0.4);
    expect(w.maxFire).toBe(0);
    run(sim, 60);
    expect(sim.outputs.blueSmoke).toBeLessThan(0.2);
  });

  test('with blocked drains it is enough for a fire, which burns itself out', () => {
    const sim = warmEngine();
    sim.setFault('drains', true);
    run(sim, 110);
    expect(sim.outputs.drumOil).toBeGreaterThan(FIRE_OIL);
    sim.setInput('handle', 100);
    const w = watch();
    run(sim, 15, w);
    note(`fire ${w.maxFire.toFixed(2)}, blue ${w.maxBlue.toFixed(2)}`, w.messages);
    expect(w.maxFire).toBeGreaterThan(0.6);
    run(sim, 45);
    expect(sim.outputs.stackFire).toBe(0);
    expect(sim.outputs.drumOil).toBeLessThan(1.2);
  });

  test('the seven litres of the procedure light whenever the engine is opened up, cold or warm', () => {
    for (const hot of [false, true])
      for (const dt of [0.01, 0.02])
        for (const seconds of [0, 6]) {
          const sim = hot ? warmEngine() : fresh();
          if (!hot) expect(start(sim)).toBeGreaterThan(0);
          sim.setInput('warmup', 5);
          sim.setInput('genField', 1);
          sim.setFault('drains', true);
          run(sim, 3);
          sim.drumOil = 6.9;
          let fire = 0;
          for (let t = 0; t < 40 && fire < 0.4; t += dt) {
            sim.setInput('handle', seconds ? Math.min(100, (100 * t) / seconds) : 100);
            sim.step(dt);
            sim.drainEvents();
            if (fire === 0 && sim.outputs.stackFire > 0) note(`${hot ? 'warm' : 'cold'}, steps of ${dt} s, handle in ${seconds} s: lit after ${t.toFixed(1)} s with ${sim.outputs.drumOil.toFixed(1)} L`);
            fire = Math.max(fire, sim.outputs.stackFire);
          }
          expect(fire, `${hot ? 'warm' : 'cold'}, steps of ${dt} s, handle in ${seconds} s`).toBeGreaterThan(0.3);
        }
  });
});

describe('the train', () => {
  test('it starts eleven coaches with more than twenty tonnes of pull, and nears a hundred miles an hour', () => {
    const sim = warmEngine({ haste: 2 });
    sim.setInput('load', 1);
    sim.setInput('handle', 100);
    let pull = 0;
    let sixty = 0;
    let clock = 0;
    for (let t = 0; t < 70; t += 0.1) {
      if (t > 15) sim.setInput('haste', 12);
      run(sim, 0.1);
      clock += 0.1 * sim.inputs.haste;
      pull = Math.max(pull, sim.outputs.pull);
      if (!sixty && sim.outputs.trainSpeed > 60 * MPH) sixty = clock;
    }
    note(`pull ${(pull / 1e3).toFixed(0)} kN, 60 mph after ${sixty.toFixed(0)} s, now ${(sim.outputs.trainSpeed / MPH).toFixed(0)} mph after ${sim.outputs.distanceKm.toFixed(1)} km`, line(sim));
    // published: 222 kN at most
    expect(pull).toBeGreaterThan(195e3);
    expect(pull).toBeLessThan(230e3);
    expect(sixty).toBeGreaterThan(90);
    expect(sixty).toBeLessThan(260);
    expect(sim.outputs.trainSpeed).toBeGreaterThan(90 * MPH);
    expect(sim.outputs.trainSpeed).toBeLessThan(106 * MPH);
  });

  test('at 32.5 mph the pull is the published 136 kN', () => {
    const sim = warmEngine({ haste: 1 });
    sim.setInput('load', 1);
    sim.setInput('handle', 100);
    for (let t = 0; t < 20; t += 0.1) {
      sim.v = 32.5 * MPH;
      run(sim, 0.1);
    }
    note(`at ${(sim.v / MPH).toFixed(1)} mph:`, line(sim), `${(sim.outputs.pull / 1e3).toFixed(0)} kN`);
    expect(sim.outputs.pull).toBeGreaterThan(128e3);
    expect(sim.outputs.pull).toBeLessThan(146e3);
    expect(sim.outputs.genAmps).toBeGreaterThan(1500);
    expect(sim.outputs.genAmps).toBeLessThan(1800);
  });

  test('the brake takes the field off and stops the train', () => {
    const sim = warmEngine({ haste: 10 });
    sim.setInput('load', 1);
    sim.setInput('handle', 60);
    run(sim, 20);
    expect(sim.outputs.trainSpeed).toBeGreaterThan(15);
    sim.setInput('brake', 1);
    run(sim, 10);
    expect(sim.outputs.genPower).toBe(0);
    expect(sim.outputs.trainSpeed).toBe(0);
  });
});

describe('procedures', () => {
  test.each(checklists.map((c): [string, Checklist] => [c.id, c]))('%s runs itself from cold', async (_id, list) => {
    // as the bench hands it over, with nothing hurried but what the procedure hurries itself
    const sim = new DelticSim();
    expect(await runChecklistHeadless(sim, list)).toBe(-1);
    for (const id of Object.keys(sim.faults)) expect(sim.faults[id], id).toBe(false);
    expect(sim.outputs.tripOverspeed + sim.outputs.tripOil + sim.outputs.tripWater).toBe(0);
  });

  test('start gets it going again after a trip', async () => {
    const list = checklists.find((c) => c.id === 'start')!;
    // no oil pressure
    const dry = warmEngine();
    dry.setInput('handle', 60);
    dry.setFault('pumps', true);
    for (let t = 0; t < 30 && dry.outputs.tripOil < 0.5; t++) run(dry, 1);
    expect(dry.outputs.tripOil).toBe(1);
    dry.setFault('pumps', false);
    expect(await runChecklistHeadless(dry, list), 'low oil').toBe(-1);
    // too fast, and the start asked for at once, while it still turns
    const fast = warmEngine();
    fast.setInput('handle', 100);
    run(fast, 15);
    fast.setFault('governor', true);
    fast.setInput('genField', 0);
    for (let t = 0; t < 10 && fast.outputs.tripOverspeed < 0.5; t += 0.1) run(fast, 0.1);
    expect(fast.outputs.tripOverspeed).toBe(1);
    fast.setFault('governor', false);
    expect(await runChecklistHeadless(fast, list), 'overspeed').toBe(-1);
  });

  test('the express sets the train up whatever was set before', async () => {
    const sim = warmEngine();
    sim.setInput('load', 1);
    sim.setInput('gradient', 10);
    expect(await runChecklistHeadless(sim, checklists.find((c) => c.id === 'express')!)).toBe(-1);
  });
});

test('a reset brings everything back, and the same run gives the same figures', () => {
  const sim = fresh();
  const once = (): number[] => {
    start(sim);
    sim.setInput('genField', 1);
    sim.setInput('handle', 70);
    run(sim, 8);
    return [sim.outputs.rpm, sim.outputs.power, sim.outputs.drumOil, sim.outputs.coolant];
  };
  const first = once();
  sim.reset();
  expect(sim.outputs.rpm).toBe(0);
  expect(once()).toEqual(first);
});
