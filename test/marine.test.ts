import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/marine/checklists';
import { DEAD_CYL, EXHAUST, FIRE_ANGLE, FIRE_CYL, FIRING_ORDER, KNOT, LEAK_CYL, OVERSPEED_RPM, PORT_HEIGHT, RATED_POWER, RATED_RPM, SCAVENGE, SERVICE_SPEED, SLOWDOWN_RPM, START_AIR, TELEGRAPH, WAKE, portArea, pistonTravel } from '../src/engines/marine/params';
import { MarineSim, SHAFT_EFF, propeller } from '../src/engines/marine/sim';

/**
 * Behaviour of the marine diesel as an engineer on watch meets it.
 * Set SIM_VERBOSE=1 to print the figures behind each check.
 */

vi.setConfig({ testTimeout: 120_000 });

const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};

const DEAD_SLOW = TELEGRAPH[0].rpm;

interface Watch {
  minRpm: number;
  maxRpm: number;
  maxSmoke: number;
  minLambda: number;
  maxTurbineInlet: number;
  limited: boolean;
  messages: string[];
}

const watch = (): Watch => ({ minRpm: 1e9, maxRpm: -1e9, maxSmoke: 0, minLambda: 99, maxTurbineInlet: 0, limited: false, messages: [] });

function run(sim: MarineSim, seconds: number, w?: Watch): void {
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
      w.maxTurbineInlet = Math.max(w.maxTurbineInlet, o.turbineInlet);
      if (o.lambda > 0) w.minLambda = Math.min(w.minLambda, o.lambda);
      if (o.limited > 0) w.limited = true;
    }
  }
}

/** A cold engine in port, exactly as the bench hands it over. */
function fresh(setup?: (sim: MarineSim) => void): MarineSim {
  const sim = new MarineSim();
  sim.setInput('warmup', 30);
  sim.setInput('shipRate', 30);
  setup?.(sim);
  return sim;
}

/** Pumps on, jackets warm, turning gear out, air on the engine: ready for a start. */
function prepared(setup?: (sim: MarineSim) => void): MarineSim {
  const sim = fresh();
  sim.setInput('oilPump', 1);
  sim.setInput('waterPump', 1);
  sim.setInput('fuelPump', 1);
  sim.setInput('blowers', 1);
  sim.setInput('turningGear', 0);
  sim.setInput('airValve', 1);
  sim.Tcool = 273.15 + 60;
  sim.Toil = 273.15 + 45;
  for (const c of sim.cyl) c.Th = 273.15 + 60;
  setup?.(sim);
  run(sim, 4);
  return sim;
}

/** Hold the start button until the engine fires. */
function start(sim: MarineSim, rpm = DEAD_SLOW, w?: Watch, limit = 12): boolean {
  sim.setInput('lever', rpm);
  sim.setInput('start', 1);
  let t = 0;
  while (t < limit && !(sim.outputs.running > 0.5 && sim.outputs.rpmAbs > 18)) {
    run(sim, 0.1, w);
    t += 0.1;
  }
  sim.setInput('start', 0);
  run(sim, 8, w);
  return sim.outputs.running > 0.5;
}

/** Running ahead at dead slow. */
function running(setup?: (sim: MarineSim) => void): MarineSim {
  const sim = prepared(setup);
  expect(start(sim)).toBe(true);
  return sim;
}

/** At sea speed with the ship up to speed. */
function atSea(setup?: (sim: MarineSim) => void): MarineSim {
  const sim = running(setup);
  sim.setInput('lever', RATED_RPM);
  run(sim, 150);
  return sim;
}

const line = (sim: MarineSim): string => {
  const o = sim.outputs;
  return `rpm ${o.rpm.toFixed(1)} index ${(o.index * 100).toFixed(0)}%/${(o.indexLimit * 100).toFixed(0)}% scav ${(o.scavPressure / 1e5).toFixed(2)} bar (+${(o.scavDrop / 1e5).toFixed(3)}), turbo ${o.turboRpm.toFixed(0)}, air ${o.airFlow.toFixed(1)} kg/s, lambda ${o.lambda.toFixed(2)}, smoke ${(o.smoke * 100).toFixed(0)}%, TIT ${o.turbineInlet.toFixed(0)} C, pcomp ${(o.compressionPressure / 1e5).toFixed(0)} pmax ${(o.peakPressure / 1e5).toFixed(0)} bar, mip ${(o.mip / 1e5).toFixed(1)} bar, ${(o.power / 1e3).toFixed(0)} kW, sfc ${o.sfc.toFixed(0)} g/kWh, ${o.knots.toFixed(1)} kn, thrust ${o.thrustKN.toFixed(0)} kN, air bottles ${(o.startAir / 1e5).toFixed(1)} bar, water ${o.coolant.toFixed(0)} oil ${o.oilTemp.toFixed(0)} C`;
};
const byUnit = (sim: MarineSim, key: string, scale = 1): number[] => [1, 2, 3, 4, 5, 6].map((k) => sim.outputs[`${key}${k}`] * scale);

describe('layout', () => {
  test('six cylinders firing every 60 degrees in the order 1-5-3-4-2-6', () => {
    const order = [0, 1, 2, 3, 4, 5].sort((a, b) => FIRE_ANGLE[a] - FIRE_ANGLE[b]).map((c) => c + 1);
    expect(order).toEqual(FIRING_ORDER);
    expect(order.map((c) => FIRE_ANGLE[c - 1])).toEqual([0, 60, 120, 180, 240, 300]);
  });

  test('the exhaust valve opens before the ports and closes after them', () => {
    expect(EXHAUST.open).toBeLessThan(SCAVENGE.open);
    expect(EXHAUST.close).toBeGreaterThan(SCAVENGE.close);
    expect(START_AIR.close).toBeLessThan(EXHAUST.open);
    expect(portArea(pistonTravel((SCAVENGE.open - 1) * (Math.PI / 180)))).toBe(0);
    expect(portArea(pistonTravel(Math.PI))).toBeGreaterThan(0.1);
    expect(PORT_HEIGHT).toBeGreaterThan(0.1);
    expect(PORT_HEIGHT).toBeLessThan(0.2);
  });

  test('at any crank position at least one cylinder can take starting air', () => {
    for (let a = 0; a < 360; a++) {
      const open = FIRE_ANGLE.filter((f) => {
        const b = (a - f + 360) % 360;
        return b > START_AIR.open && b < START_AIR.close;
      });
      expect(open.length).toBeGreaterThan(0);
    }
  });
});

describe('propeller', () => {
  const load = { thrust: 0, torque: 0 };
  const n0 = RATED_RPM / 60;
  const va0 = SERVICE_SPEED * (1 - WAKE);

  test('it absorbs the rated power at rated speed with the ship at service speed', () => {
    propeller(n0, va0, load);
    expect(load.torque * 2 * Math.PI * n0).toBeCloseTo(RATED_POWER * SHAFT_EFF, -4);
    expect(load.thrust).toBeGreaterThan(0.9e6);
    expect(load.thrust).toBeLessThan(1.1e6);
  });

  test('in standing water it is far heavier to turn', () => {
    propeller(n0, va0, load);
    const design = load.torque;
    propeller(n0, 0, load);
    note(`bollard torque ${(load.torque / design).toFixed(2)} times the design torque`);
    expect(load.torque / design).toBeGreaterThan(1.5);
    expect(load.torque / design).toBeLessThan(2);
  });

  test('a moving ship drives a stopped propeller round, and drags on it', () => {
    propeller(0, va0, load);
    expect(load.torque).toBeLessThan(0);
    expect(load.thrust).toBeLessThan(0);
  });

  test('turned astern it pulls astern, a fifth weaker', () => {
    propeller(n0, 0, load);
    const ahead = { ...load };
    propeller(-n0, 0, load);
    expect(load.thrust).toBeCloseTo(-0.8 * ahead.thrust, -3);
    expect(load.torque).toBeCloseTo(-ahead.torque, -3);
  });

  test('astern rotation in water still streaming past ahead takes more torque than at rest', () => {
    propeller(-0.5 * n0, 0, load);
    const still = Math.abs(load.torque);
    propeller(-0.5 * n0, va0, load);
    expect(load.thrust).toBeLessThan(0);
    expect(Math.abs(load.torque)).toBeGreaterThan(1.5 * still);
  });
});

describe('starting', () => {
  test('on compressed air to firing speed, then on fuel at dead slow', () => {
    const sim = prepared();
    const before = sim.outputs.startAir;
    const w = watch();
    expect(start(sim, DEAD_SLOW, w)).toBe(true);
    run(sim, 15, w);
    const o = sim.outputs;
    note('start:', line(sim), w.messages);
    expect(Math.abs(o.rpm - DEAD_SLOW)).toBeLessThan(2.5);
    expect(o.airOn).toBe(0);
    expect(o.blowers).toBeGreaterThan(0.8);
    const used = (before - o.startAir) / 1e5;
    expect(used).toBeGreaterThan(0.4);
    expect(used).toBeLessThan(3);
    expect(w.maxRpm).toBeLessThan(DEAD_SLOW + 14);
  });

  test('the turning gear blocks the start', () => {
    const sim = prepared((s) => s.setInput('turningGear', 1));
    const w = watch();
    sim.setInput('lever', DEAD_SLOW);
    sim.setInput('start', 1);
    run(sim, 3, w);
    expect(sim.outputs.rpmAbs).toBe(0);
    expect(sim.outputs.airOn).toBe(0);
    expect(w.messages.join(' ')).toMatch(/turning gear is engaged/);
  });

  test('so does a shut starting air valve', () => {
    const sim = prepared((s) => s.setInput('airValve', 0));
    const w = watch();
    sim.setInput('lever', DEAD_SLOW);
    sim.setInput('start', 1);
    run(sim, 3, w);
    expect(sim.outputs.rpmAbs).toBe(0);
    expect(w.messages.join(' ')).toMatch(/starting air valve is shut/);
  });

  test('lever at STOP: it turns on air alone and burns nothing', () => {
    const sim = prepared();
    const w = watch();
    sim.setInput('start', 1);
    run(sim, 6, w);
    note('air only:', line(sim), w.messages);
    expect(sim.outputs.rpm).toBeGreaterThan(14);
    expect(sim.outputs.rpm).toBeLessThan(30);
    expect(sim.outputs.running).toBe(0);
    expect(sim.fuelUsed).toBe(0);
    // expanding air does work and comes out cold
    expect(sim.outputs.egt1).toBeLessThan(10);
    sim.setInput('start', 0);
    run(sim, 10, w);
    expect(sim.outputs.rpmAbs).toBeLessThan(1);
  });

  test('no fuel pressure: it turns on air and never fires', () => {
    const sim = prepared((s) => s.setInput('fuelPump', 0));
    const w = watch();
    expect(start(sim, DEAD_SLOW, w, 8)).toBe(false);
    expect(w.messages.join(' ')).toMatch(/switch on the fuel pumps/);
  });

  test('without lubricating oil it is shut down within seconds', () => {
    const sim = prepared((s) => s.setInput('oilPump', 0));
    const w = watch();
    start(sim, DEAD_SLOW, w);
    run(sim, 6, w);
    expect(sim.outputs.tripOil).toBe(1);
    expect(sim.outputs.rpmAbs).toBeLessThan(2);
    // and it cannot be reset with the lever still asking for speed
    sim.trigger('resetTrips');
    expect(sim.outputs.tripOil).toBe(1);
    sim.setInput('lever', 0);
    sim.setInput('oilPump', 1);
    run(sim, 5, w);
    sim.trigger('resetTrips');
    run(sim, 0.1, w);
    expect(sim.outputs.tripOil).toBe(0);
    expect(start(sim)).toBe(true);
  });

  test('a cold engine starts too, and is told off for it', () => {
    const sim = fresh();
    sim.setInput('oilPump', 1);
    sim.setInput('waterPump', 1);
    sim.setInput('fuelPump', 1);
    sim.setInput('blowers', 1);
    sim.setInput('turningGear', 0);
    sim.setInput('airValve', 1);
    run(sim, 4);
    const w = watch();
    expect(start(sim, DEAD_SLOW, w)).toBe(true);
    run(sim, 10, w);
    expect(w.messages.join(' ')).toMatch(/cold jackets/);
  });

  test('every start costs air, and the compressors put it back', () => {
    const sim = prepared();
    const p0 = sim.outputs.startAir;
    for (let k = 0; k < 6; k++) {
      expect(start(sim)).toBe(true);
      sim.setInput('lever', 0);
      run(sim, 12);
    }
    const p1 = sim.outputs.startAir;
    note(`six starts: ${(p0 / 1e5).toFixed(1)} -> ${(p1 / 1e5).toFixed(1)} bar`);
    expect(p1).toBeLessThan(p0 - 3e5);
    expect(p1).toBeGreaterThan(14e5);
    // the compressors cut in below 25 bar and stop at 30
    run(sim, 400);
    expect(sim.outputs.startAir).toBeGreaterThan(28.5e5);
  });
});

describe('performance', () => {
  test('sea speed: rated power at 127 rpm and 14.5 knots', () => {
    const sim = atSea();
    const w = watch();
    run(sim, 20, w);
    const o = sim.outputs;
    note('sea speed:', line(sim));
    note('  exhaust by unit', byUnit(sim, 'egt').map((v) => v.toFixed(0)).join(' '), ' pmax', byUnit(sim, 'pmax', 1e-5).map((v) => v.toFixed(0)).join(' '));
    expect(Math.abs(o.rpm - RATED_RPM)).toBeLessThan(1);
    expect(w.maxRpm - w.minRpm).toBeLessThan(1.5);
    expect(o.power).toBeGreaterThan(0.94 * RATED_POWER);
    expect(o.power).toBeLessThan(1.03 * RATED_POWER);
    expect(o.knots).toBeGreaterThan(14.2);
    expect(o.knots).toBeLessThan(14.8);
    expect(o.index).toBeGreaterThan(0.8);
    expect(o.index).toBeLessThan(0.97);
    expect(o.limited).toBe(0);
    expect(o.scavPressure).toBeGreaterThan(2.2e5);
    expect(o.scavPressure).toBeLessThan(3e5);
    expect(o.scavDrop).toBeGreaterThan(0.1e5);
    expect(o.blowers).toBeLessThan(0.05);
    expect(o.turboRpm).toBeGreaterThan(12000);
    expect(o.turboRpm).toBeLessThan(14800);
    expect(o.compressionPressure).toBeGreaterThan(125e5);
    expect(o.peakPressure).toBeGreaterThan(165e5);
    expect(o.peakPressure).toBeLessThan(195e5);
    expect(o.mip).toBeGreaterThan(18.5e5);
    expect(o.mip).toBeLessThan(21.5e5);
    expect(o.lambda).toBeGreaterThan(1.6);
    expect(o.smoke).toBeLessThan(0.05);
    expect(o.turbineInlet).toBeGreaterThan(340);
    expect(o.turbineInlet).toBeLessThan(450);
    expect(o.sfc).toBeGreaterThan(165);
    expect(o.sfc).toBeLessThan(190);
    expect(o.efficiency).toBeGreaterThan(0.44);
    expect(o.thrust).toBeGreaterThan(0.9e6);
    expect(o.slip).toBeGreaterThan(0.1);
    expect(o.slip).toBeLessThan(0.4);
    expect(o.coolant).toBeGreaterThan(72);
    expect(o.coolant).toBeLessThan(88);
    expect(o.oilTemp).toBeGreaterThan(40);
    expect(o.oilTemp).toBeLessThan(56);
    expect(o.egtSpread).toBeLessThan(25);
  });

  test('the heat of the fuel oil is all found again, close to half of it at the shaft', () => {
    const sim = running();
    const q = sim.heat.watts;
    const seen = { shaft: 0, fuel: 0, found: 0 };
    const measure = (tag: string) => {
      // over some seconds: a slow engine takes its fuel in few and large portions
      seen.shaft = seen.fuel = seen.found = 0;
      for (let k = 0; k < 40; k++) {
        run(sim, 0.25);
        seen.shaft += q.shaft;
        seen.fuel += q.fuel;
        seen.found += q.shaft + q.friction + q.walls + q.cooler + q.exhaust + q.unburned;
      }
      note(tag, Object.entries(q).map(([k, w]) => `${k} ${((w / q.fuel) * 100).toFixed(1)}`).join(' '), `found ${((seen.found / seen.fuel) * 100).toFixed(1)} %`);
      expect(Math.abs(seen.found / seen.fuel - 1), tag).toBeLessThan(0.05);
    };
    run(sim, 20);
    measure('dead slow');
    expect(q.cooler / q.fuel).toBeLessThan(0.01);
    sim.setInput('lever', RATED_RPM);
    run(sim, 100);
    measure('sea speed');
    expect(seen.shaft / seen.fuel).toBeGreaterThan(0.45);
    expect(Math.abs(seen.shaft / seen.fuel - sim.outputs.efficiency)).toBeLessThan(0.01);
    expect(q.cooler / q.fuel).toBeGreaterThan(0.08);
    sim.reset();
    expect(Object.values(q).every((w) => w === 0)).toBe(true);
  });

  test('power follows the cube of the speed, as a propeller demands', () => {
    const sim = running();
    const got: number[] = [];
    for (const rpm of [TELEGRAPH[2].rpm, TELEGRAPH[3].rpm]) {
      sim.setInput('lever', rpm);
      run(sim, 150);
      run(sim, 10);
      note(`${rpm} rpm:`, line(sim));
      expect(Math.abs(sim.outputs.rpm - rpm)).toBeLessThan(1.5);
      const law = RATED_POWER * Math.pow(rpm / RATED_RPM, 3);
      expect(sim.outputs.power).toBeGreaterThan(0.8 * law);
      expect(sim.outputs.power).toBeLessThan(1.25 * law);
      got.push(sim.outputs.power);
    }
    expect(got[1]).toBeGreaterThan(1.8 * got[0]);
  });

  test('dead slow is steady, on the blowers', () => {
    const sim = running();
    run(sim, 30);
    const w = watch();
    run(sim, 20, w);
    note('dead slow:', line(sim));
    expect(w.maxRpm - w.minRpm).toBeLessThan(3);
    expect(sim.outputs.blowers).toBeGreaterThan(0.9);
    expect(sim.outputs.scavDrop).toBeGreaterThan(1500);
    expect(sim.outputs.smoke).toBeLessThan(0.05);
  });

  test('the barred range is not held', () => {
    const sim = running();
    sim.setInput('lever', 60);
    run(sim, 90);
    expect(sim.outputs.barred).toBe(1);
    expect(sim.outputs.rpm).toBeLessThan(57.5);
    expect(sim.outputs.rpm).toBeGreaterThan(53);
  });
});

describe('manoeuvring', () => {
  test('stop, reverse, start astern: the shaft turns the other way and pulls', () => {
    const sim = running();
    const w = watch();
    sim.setInput('lever', 0);
    run(sim, 20, w);
    expect(sim.outputs.rpmAbs).toBeLessThan(2);
    sim.setInput('direction', 1);
    run(sim, 0.5, w);
    expect(sim.outputs.reversing).toBe(1);
    // nothing happens while the gear is moving
    sim.setInput('start', 1);
    run(sim, 0.6, w);
    expect(sim.outputs.airOn).toBe(0);
    expect(w.messages.join(' ')).toMatch(/reversing gear is still moving/);
    sim.setInput('start', 0);
    run(sim, 3, w);
    expect(sim.outputs.astern).toBe(1);
    expect(sim.outputs.reversing).toBe(0);
    expect(start(sim, TELEGRAPH[1].rpm, w)).toBe(true);
    run(sim, 60, w);
    note('astern:', line(sim));
    expect(sim.outputs.rpm).toBeLessThan(-(TELEGRAPH[1].rpm - 3));
    expect(sim.outputs.thrust).toBeLessThan(-0.5e5);
    expect(sim.outputs.knots).toBeLessThan(-1);
    expect(sim.outputs.speedSet).toBeLessThan(0);
  });

  test('fuel off at sea: the ship keeps the shaft turning', () => {
    const sim = atSea();
    const w = watch();
    sim.setInput('lever', 0);
    run(sim, 6, w);
    note('windmilling:', line(sim));
    expect(sim.outputs.running).toBe(0);
    expect(sim.outputs.index).toBeLessThan(0.01);
    expect(sim.outputs.rpm).toBeGreaterThan(20);
    expect(sim.outputs.rpm).toBeLessThan(75);
    expect(sim.outputs.thrust).toBeLessThan(0.3e5);
    expect(w.messages.join(' ')).toMatch(/water turns the propeller/);
  });

  test('crash stop: no fuel against the rotation, air brakes it, then full astern stops the ship', () => {
    const sim = atSea();
    sim.setInput('shipRate', 10);
    const w = watch();
    sim.setInput('lever', 0);
    sim.setInput('direction', 1);
    run(sim, 4, w);
    sim.setInput('lever', TELEGRAPH[2].rpm);
    // wait for the windmilling shaft to slow down
    let t = 0;
    while (sim.outputs.rpm > 40 && t < 120) {
      run(sim, 0.5, w);
      t += 0.5;
    }
    run(sim, 2, w);
    expect(sim.outputs.rpm).toBeGreaterThan(15);
    expect(sim.outputs.wrongWay).toBe(1);
    expect(sim.outputs.index).toBeLessThan(0.01);
    expect(sim.outputs.running).toBe(0);
    const air = sim.outputs.startAir;
    sim.setInput('start', 1);
    t = 0;
    while (!(sim.outputs.running > 0.5 && sim.outputs.rpm < -18) && t < 15) {
      run(sim, 0.1, w);
      t += 0.1;
    }
    sim.setInput('start', 0);
    note(`braked and reversed in ${t.toFixed(1)} s, ${((air - sim.outputs.startAir) / 1e5).toFixed(1)} bar of air:`, line(sim));
    expect(t).toBeLessThan(10);
    expect(sim.outputs.rpm).toBeLessThan(-15);
    expect(w.messages.join(' ')).toMatch(/air now brakes it/);
    sim.setInput('lever', TELEGRAPH[3].rpm);
    t = 0;
    while (sim.outputs.knots > 0.3 && t < 300) {
      run(sim, 0.5, w);
      t += 0.5;
    }
    note(`ship stopped ${t.toFixed(0)} s later (ten times faster than life):`, line(sim));
    expect(sim.outputs.knots).toBeLessThan(0.4);
    expect(w.limited).toBe(true);
    expect(w.maxSmoke).toBeLessThan(0.3);
    expect(sim.outputs.thrust).toBeLessThan(-2e5);
  });
});

describe('limiters and the load', () => {
  test('pulling away with the limiters on: the index waits for the air, the funnel stays clean', () => {
    const sim = running();
    const w = watch();
    sim.setInput('lever', RATED_RPM);
    run(sim, 60, w);
    note('pulling away:', line(sim), `least lambda ${w.minLambda.toFixed(2)}, most smoke ${(w.maxSmoke * 100).toFixed(0)}%`);
    expect(w.limited).toBe(true);
    expect(w.maxSmoke).toBeLessThan(0.15);
    expect(w.minLambda).toBeGreaterThan(1.2);
    expect(w.maxTurbineInlet).toBeLessThan(520);
  });

  test('with the limiters off it gets there sooner, in a cloud of smoke', () => {
    const on = running();
    on.setInput('lever', RATED_RPM);
    const off = running((s) => s.setInput('limiters', 0));
    off.setInput('lever', RATED_RPM);
    const w = watch();
    run(on, 35);
    run(off, 35, w);
    note('limiters off:', line(off), `least lambda ${w.minLambda.toFixed(2)}, hottest turbine inlet ${w.maxTurbineInlet.toFixed(0)}`);
    expect(off.outputs.rpm).toBeGreaterThan(on.outputs.rpm + 8);
    expect(w.maxSmoke).toBeGreaterThan(0.5);
    expect(w.minLambda).toBeLessThan(1);
    expect(w.maxTurbineInlet).toBeGreaterThan(500);
    expect(w.messages.join(' ')).toMatch(/Black smoke/);
  });

  test('moored to the quay the propeller holds the engine far below full speed', () => {
    const sim = running((s) => s.setInput('moored', 1));
    const w = watch();
    sim.setInput('lever', RATED_RPM);
    run(sim, 120, w);
    note('moored:', line(sim));
    expect(sim.outputs.knots).toBeCloseTo(0, 1);
    expect(sim.outputs.rpm).toBeGreaterThan(50);
    expect(sim.outputs.rpm).toBeLessThan(90);
    expect(sim.outputs.limited).toBeGreaterThan(0);
    expect(sim.outputs.thrust).toBeGreaterThan(3.5e5);
  });

  test('a heavy hull: slower ship, more fuel for the same revolutions', () => {
    const clean = atSea();
    const heavy = atSea((s) => s.setInput('hull', 1.4));
    run(clean, 10);
    run(heavy, 10);
    note('clean:', line(clean));
    note('heavy:', line(heavy));
    expect(heavy.outputs.knots).toBeLessThan(clean.outputs.knots - 1);
    expect(heavy.outputs.index).toBeGreaterThan(clean.outputs.index + 0.04);
    expect(heavy.outputs.turbineInlet).toBeGreaterThan(clean.outputs.turbineInlet + 8);
  });

  test('injection timing: later is softer and thirstier, earlier harder and leaner', () => {
    const base = atSea();
    const late = atSea((s) => s.setInput('timing', -5));
    const early = atSea((s) => s.setInput('timing', 5));
    for (const s of [base, late, early]) run(s, 15);
    note('as built:', line(base));
    note('late:    ', line(late));
    note('early:   ', line(early));
    expect(late.outputs.peakPressure).toBeLessThan(base.outputs.peakPressure - 12e5);
    expect(early.outputs.peakPressure).toBeGreaterThan(base.outputs.peakPressure + 15e5);
    expect(late.fuelRate).toBeGreaterThan(base.fuelRate * 1.01);
    expect(early.fuelRate).toBeLessThan(base.fuelRate * 0.995);
    expect(late.outputs.turbineInlet).toBeGreaterThan(base.outputs.turbineInlet + 5);
  });

  test('in a seaway the propeller races; in a heavy one the engine trips', () => {
    const rough = atSea((s) => s.setInput('seaState', 0.5));
    const w = watch();
    run(rough, 30, w);
    note(`rough sea: ${w.minRpm.toFixed(1)} to ${w.maxRpm.toFixed(1)} rpm`, w.messages);
    expect(w.maxRpm - w.minRpm).toBeGreaterThan(5);
    expect(w.maxRpm).toBeLessThan(OVERSPEED_RPM);
    expect(rough.outputs.tripOverspeed).toBe(0);
    expect(w.messages.join(' ')).toMatch(/coming out of the water/);

    const storm = running((s) => s.setInput('seaState', 1));
    const w2 = watch();
    storm.setInput('lever', RATED_RPM);
    run(storm, 200, w2);
    expect(storm.outputs.tripOverspeed).toBe(1);
    expect(w2.messages.join(' ')).toMatch(/Overspeed/);
    // slower, she rides it out
    const eased = running((s) => s.setInput('seaState', 1));
    eased.setInput('lever', 95);
    run(eased, 200);
    expect(eased.outputs.tripOverspeed).toBe(0);
    expect(eased.outputs.running).toBe(1);
  });

  test('tropical water: warmer scavenge air, hotter exhaust', () => {
    const cool = atSea((s) => s.setInput('sea', 5));
    const warm = atSea((s) => s.setInput('sea', 32));
    note('5 C sea:', line(cool));
    note('32 C sea:', line(warm));
    expect(warm.outputs.scavTemp).toBeGreaterThan(cool.outputs.scavTemp + 15);
    expect(warm.outputs.turbineInlet).toBeGreaterThan(cool.outputs.turbineInlet + 6);
    // the turbocharger delivers the same mass of thinner air at a higher pressure
    expect(warm.outputs.scavPressure).toBeGreaterThan(cool.outputs.scavPressure + 0.05e5);
  });
});

describe('scavenging', () => {
  test('without the blowers at low speed: no pressure difference, and the cylinders slowly choke on their own gas', () => {
    const sim = running();
    run(sim, 20);
    const before = { lambda: sim.outputs.lambda, egt: sim.outputs.egt1 };
    const w = watch();
    sim.setInput('blowers', 0);
    run(sim, 60, w);
    note('no blowers, a minute:', line(sim), w.messages);
    expect(sim.outputs.scavDrop).toBeLessThan(800);
    expect(sim.outputs.airFlow).toBeLessThan(1);
    expect(w.messages.join(' ')).toMatch(/auxiliary blowers should be running/);
    expect(sim.outputs.lambda).toBeLessThan(0.7 * before.lambda);
    expect(sim.outputs.egt1).toBeGreaterThan(before.egt + 80);
    run(sim, 180, w);
    note('no blowers, four minutes:', line(sim));
    expect(w.maxSmoke).toBeGreaterThan(0.5);
    expect(w.messages.join(' ')).toMatch(/Black smoke/);
  });

  test('without the blowers the engine cannot pull away from rest', () => {
    const sim = prepared((s) => s.setInput('blowers', 0));
    const w = watch();
    start(sim, DEAD_SLOW, w);
    sim.setInput('lever', TELEGRAPH[3].rpm);
    run(sim, 90, w);
    note('pulling away without blowers:', line(sim));
    expect(sim.outputs.rpm).toBeLessThan(45);
    expect(w.maxSmoke).toBeGreaterThan(0.3);
    // with them it goes
    sim.setInput('lever', 0);
    sim.setInput('blowers', 1);
    run(sim, 30);
    expect(start(sim)).toBe(true);
    sim.setInput('lever', TELEGRAPH[3].rpm);
    run(sim, 90);
    expect(sim.outputs.rpm).toBeGreaterThan(TELEGRAPH[3].rpm - 4);
  });

  test('on AUTO the blowers hand over to the turbocharger and take over again', () => {
    const sim = running();
    expect(sim.outputs.blowers).toBeGreaterThan(0.5);
    sim.setInput('lever', RATED_RPM);
    run(sim, 150);
    expect(sim.outputs.blowers).toBeLessThan(0.05);
    sim.setInput('lever', DEAD_SLOW);
    run(sim, 60);
    expect(sim.outputs.blowers).toBeGreaterThan(0.9);
    // and they stop with the engine
    sim.setInput('lever', 0);
    run(sim, 200);
    expect(sim.outputs.rpmAbs).toBeLessThan(1);
    expect(sim.outputs.blowers).toBeLessThan(0.1);
  });
});

describe('thermal', () => {
  test('the preheater warms the jackets and then holds them', () => {
    const sim = fresh();
    sim.setInput('waterPump', 1);
    sim.setInput('preheat', 1);
    run(sim, 120);
    note(`preheated to ${sim.outputs.coolant.toFixed(0)} C`);
    expect(sim.outputs.coolant).toBeGreaterThan(55);
    run(sim, 120);
    expect(sim.outputs.coolant).toBeGreaterThan(57);
    expect(sim.outputs.coolant).toBeLessThan(67);
  });

  test('without circulation the preheater does nothing', () => {
    const sim = fresh();
    sim.setInput('preheat', 1);
    run(sim, 60);
    expect(sim.outputs.heater).toBe(0);
    expect(sim.outputs.coolant).toBeLessThan(27);
  });
});

describe('faults', () => {
  test('leaking exhaust valve: low compression and peak pressure, hot exhaust on that unit', () => {
    const sim = atSea((s) => s.setFault('exhaustValve', true));
    run(sim, 30);
    const pmax = byUnit(sim, 'pmax', 1e-5);
    const egt = byUnit(sim, 'egt');
    note('leaking valve: pmax', pmax.map((v) => v.toFixed(0)).join(' '), ' exhaust', egt.map((v) => v.toFixed(0)).join(' '));
    const others = pmax.filter((_, k) => k !== LEAK_CYL);
    expect(pmax[LEAK_CYL]).toBeLessThan(0.9 * Math.min(...others));
    expect(egt[LEAK_CYL]).toBe(Math.max(...egt));
    expect(sim.cyl[LEAK_CYL].pCompression).toBeLessThan(0.9 * sim.cyl[0].pCompression);
  });

  test('fuel pump cut out: one cold unit, five overworked ones', () => {
    const sim = atSea();
    const healthy = { ...sim.outputs };
    const w = watch();
    sim.setFault('fuelPump', true);
    run(sim, 120, w);
    const egt = byUnit(sim, 'egt');
    const firing = egt.filter((_, k) => k !== DEAD_CYL);
    note('one unit out:', line(sim), ' exhaust', egt.map((v) => v.toFixed(0)).join(' '));
    expect(egt[DEAD_CYL]).toBeLessThan(120);
    expect(Math.min(...firing)).toBeGreaterThan(330);
    // five units cannot hold sea speed: less gas for the turbine, less air, and the limiter holds the fuel back
    expect(sim.outputs.rpm).toBeLessThan(RATED_RPM - 8);
    expect(sim.outputs.rpm).toBeGreaterThan(90);
    expect(sim.outputs.limited).toBe(2);
    expect(sim.outputs.scavPressure).toBeLessThan(healthy.scavPressure - 0.5e5);
    expect(Math.max(...firing)).toBeGreaterThan(healthy.egt1 + 30);
    expect(sim.outputs.egtSpread).toBeGreaterThan(250);
    expect(sim.outputs.smoke).toBeLessThan(0.1);
    expect(w.messages.join(' ')).toMatch(new RegExp(`unit ${DEAD_CYL + 1}`));
    // and back again once it is put right
    sim.setFault('fuelPump', false);
    run(sim, 90);
    expect(Math.abs(sim.outputs.rpm - RATED_RPM)).toBeLessThan(1.5);
  });

  test('scavenge fire: hot box, hot unit, automatic slow-down, and back when it is out', () => {
    const sim = atSea();
    const w = watch();
    sim.setFault('scavFire', true);
    run(sim, 60, w);
    const egt = byUnit(sim, 'egt');
    note('scavenge fire:', line(sim), ' exhaust', egt.map((v) => v.toFixed(0)).join(' '), w.messages);
    expect(sim.outputs.scavBoxTemp).toBeGreaterThan(300);
    expect(sim.outputs.slowdown).toBe(1);
    expect(Math.abs(sim.outputs.rpm - SLOWDOWN_RPM)).toBeLessThan(3);
    expect(egt[FIRE_CYL]).toBe(Math.max(...egt));
    expect(egt[FIRE_CYL]).toBeGreaterThan(Math.min(...egt) + 100);
    sim.setFault('scavFire', false);
    run(sim, 200, w);
    expect(sim.outputs.slowdown).toBe(0);
    expect(sim.outputs.rpm).toBeGreaterThan(RATED_RPM - 3);
  });

  test('starting air leak: the bottles run down until the engine cannot be started', () => {
    const sim = prepared((s) => s.setFault('airLeak', true));
    const w = watch();
    run(sim, 600, w);
    note(`air leak: ${(sim.outputs.startAir / 1e5).toFixed(1)} bar after ten minutes`);
    expect(sim.outputs.startAir).toBeLessThan(7e5);
    expect(w.messages.join(' ')).toMatch(/not many starts left/);
    expect(start(sim, DEAD_SLOW, w, 8)).toBe(false);
    expect(w.messages.join(' ')).toMatch(/Too little air pressure/);
  });

  test('blowers failed: nothing at sea speed, a starved engine at dead slow', () => {
    const sim = atSea();
    sim.setFault('blowers', true);
    run(sim, 30);
    expect(Math.abs(sim.outputs.rpm - RATED_RPM)).toBeLessThan(1.5);
    expect(sim.outputs.smoke).toBeLessThan(0.05);
    sim.setInput('lever', DEAD_SLOW);
    run(sim, 90);
    note('blowers failed, dead slow:', line(sim));
    expect(sim.outputs.blowers).toBeLessThan(0.05);
    expect(sim.outputs.scavDrop).toBeLessThan(900);
    expect(sim.outputs.lambda).toBeLessThan(4);
  });

  test('jacket water pump failed: the water overheats and the engine is slowed down', () => {
    const sim = atSea();
    const w = watch();
    sim.setFault('waterPump', true);
    run(sim, 90, w);
    note('no jacket water flow:', line(sim), w.messages);
    expect(sim.outputs.slowdown).toBe(1);
    expect(sim.outputs.rpm).toBeLessThan(SLOWDOWN_RPM + 3);
    expect(w.messages.join(' ')).toMatch(/Jacket water too hot/);
  });

  test('fouled turbocharger: less air, hotter exhaust', () => {
    const sim = atSea();
    const healthy = { ...sim.outputs };
    note('healthy:', line(sim));
    sim.setFault('turbo', true);
    run(sim, 90);
    note('fouled: ', line(sim));
    expect(sim.outputs.scavPressure).toBeLessThan(healthy.scavPressure - 0.25e5);
    expect(sim.outputs.turbineInlet).toBeGreaterThan(healthy.turbineInlet + 30);
    expect(sim.outputs.lambda).toBeLessThan(healthy.lambda - 0.15);
    expect(sim.outputs.peakPressure).toBeLessThan(healthy.peakPressure - 8e5);
    expect(sim.outputs.rpm).toBeGreaterThan(RATED_RPM - 4);
    // from a standing start the limiter, short of air, lets the fouled engine work up only slowly
    const slow = running((s) => s.setFault('turbo', true));
    slow.setInput('lever', RATED_RPM);
    run(slow, 150);
    note('fouled, worked up from dead slow:', line(slow));
    expect(slow.outputs.rpm).toBeLessThan(RATED_RPM - 10);
    expect(slow.outputs.limited).toBe(2);
  });
});

describe('procedures', () => {
  const list = (id: string): Checklist => checklists.find((c) => c.id === id)!;

  test('prepare and start, up to sea speed, crash stop, finished with engines', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('start'))).toBe(-1);
    expect(sim.outputs.running).toBe(1);
    expect(sim.outputs.coolant).toBeGreaterThan(50);
    expect(await runChecklistHeadless(sim, list('seaSpeed'))).toBe(-1);
    expect(sim.outputs.knots).toBeGreaterThan(14);
    expect(await runChecklistHeadless(sim, list('crash'))).toBe(-1);
    expect(Math.abs(sim.outputs.knots)).toBeLessThan(1.5);
    expect(await runChecklistHeadless(sim, list('shutdown'))).toBe(-1);
    expect(sim.outputs.rpmAbs).toBeLessThan(1);
    expect(sim.outputs.turningGear).toBe(1);
  });

  test('stop and go astern runs itself from a cold engine', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('astern'))).toBe(-1);
    expect(sim.inputs.lever).toBe(0);
    expect(sim.outputs.knots).toBeLessThan(0);
  });

  test('the no-blowers experiment', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('blowers'))).toBe(-1);
    expect(sim.inputs.blowers).toBe(1);
  });

  test('the heavy propeller experiment', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('moored'))).toBe(-1);
    expect(sim.inputs.moored).toBe(0);
  });

  test('the injection timing experiment', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('timing'))).toBe(-1);
    expect(sim.inputs.timing).toBe(0);
  });

  test('the leaking valve is found', async () => {
    const sim = fresh();
    expect(await runChecklistHeadless(sim, list('leak'))).toBe(-1);
    expect(sim.faults.exhaustValve).toBe(false);
  });
});

describe('turning gear', () => {
  test('it will not mesh with a turning shaft, and meshes once the shaft stands', () => {
    const sim = running();
    const w = watch();
    const before = sim.outputs.rpmAbs;
    expect(before).toBeGreaterThan(10);
    sim.setInput('turningGear', 1);
    run(sim, 3, w);
    note(`gear asked for at ${before.toFixed(1)} rpm: ${sim.outputs.rpmAbs.toFixed(1)} rpm after 3 s, gear ${sim.outputs.turningGear}`);
    expect(sim.outputs.turningGear).toBe(0);
    expect(sim.outputs.rpmAbs).toBeGreaterThan(0.8 * before);
    expect(w.messages.some((m) => /turning gear/i.test(m))).toBe(true);
    // stop the engine with the switch left at ENGAGED: the gear goes in when the shaft stands
    sim.setInput('lever', 0);
    for (let k = 0; k < 120 && sim.outputs.turningGear < 0.5; k++) run(sim, 1);
    expect(sim.outputs.turningGear).toBe(1);
    expect(sim.outputs.rpmAbs).toBeLessThan(1);
  });
});

describe('housekeeping', () => {
  test('reset brings back a cold engine in port', () => {
    const sim = atSea();
    sim.setFault('turbo', true);
    sim.reset();
    const o = sim.outputs;
    expect(o.rpm).toBe(0);
    expect(o.knots).toBe(0);
    expect(o.turningGear).toBe(1);
    expect(o.startAir).toBeGreaterThan(28e5);
    expect(sim.faults.turbo).toBe(false);
    expect(sim.inputs.lever).toBe(0);
    expect(o.coolant).toBeCloseTo(sim.inputs.oat, 0);
    // conditions survive a reset
    expect(sim.inputs.shipRate).toBe(30);
  });

  test('no value ever goes bad through a full manoeuvre', () => {
    const sim = running();
    const check = () => {
      for (const k of Object.keys(sim.outputs)) expect(Number.isFinite(sim.outputs[k]), k).toBe(true);
    };
    sim.setInput('lever', RATED_RPM);
    for (let k = 0; k < 60; k++) {
      run(sim, 1);
      check();
    }
    sim.setInput('lever', 0);
    sim.setInput('direction', 1);
    run(sim, 6);
    sim.setInput('lever', 80);
    sim.setInput('start', 1);
    for (let k = 0; k < 10; k++) {
      run(sim, 1);
      check();
    }
    sim.setInput('start', 0);
    for (let k = 0; k < 40; k++) {
      run(sim, 1);
      check();
    }
  });

  test('ship speed is published in knots', () => {
    const sim = atSea();
    expect(sim.outputs.knots).toBeCloseTo(sim.outputs.shipSpeed / KNOT, 6);
  });
});
