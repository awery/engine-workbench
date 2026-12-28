import { describe, expect, test, vi } from 'vitest';
import { atmosphere } from '../src/core/atmosphere';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/olympus/checklists';
import { A8_MAX, A8_MIN, DESIGN, OlympusGas, SIZING, secondaryNozzle, spoolPowers, staticInput } from '../src/engines/olympus/cycle';
import { doorSchedule, machAt, machBehind, prandtlMeyer, rampSchedule, shockAngle, shockRecovery, shocks, solveIntake } from '../src/engines/olympus/intake';
import { OlympusSim } from '../src/engines/olympus/sim';
import { EGT_START_LIMIT, RATINGS, REHEAT_CUT, VIB_LIMIT, controls, gauges } from '../src/engines/olympus/spec';

/**
 * Behaviour of the Olympus 593 as an operator meets it: the published figures,
 * the shocks in the intake, the procedures from a cold start to Mach 2 and
 * back, and the symptoms of every fault.
 * Set SIM_VERBOSE=1 to print the figures behind each check.
 */

vi.setConfig({ testTimeout: 60_000 });

const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};
const list = (id: string): Checklist => checklists.find((c) => c.id === id)!;

interface Watch {
  peakEgt: number;
  peakN1: number;
  peakN2: number;
  peakVib: number;
  minThrust: number;
  surges: number;
  messages: string[];
}
const watch = (): Watch => ({ peakEgt: 0, peakN1: 0, peakN2: 0, peakVib: 0, minThrust: Infinity, surges: 0, messages: [] });
const said = (w: Watch, words: string) => w.messages.some((m) => m.includes(words));

function run(sim: OlympusSim, seconds: number, w?: Watch): void {
  const n = Math.ceil(seconds / 0.02);
  for (let k = 0; k < n; k++) {
    sim.step(0.02);
    for (const e of sim.drainEvents()) {
      if (e.kind === 'surge' && w) w.surges++;
      if (e.kind === 'message' && w) w.messages.push((e as { text: string }).text);
    }
    if (w) {
      w.peakEgt = Math.max(w.peakEgt, sim.outputs.egt);
      w.peakN1 = Math.max(w.peakN1, sim.outputs.n1);
      w.peakN2 = Math.max(w.peakN2, sim.outputs.n2);
      w.peakVib = Math.max(w.peakVib, sim.outputs.vibration);
      w.minThrust = Math.min(w.minThrust, sim.outputs.thrust);
    }
  }
}

function fresh(setup?: (sim: OlympusSim) => void): OlympusSim {
  const sim = new OlympusSim();
  sim.setInput('warmup', 30);
  setup?.(sim);
  return sim;
}

async function running(setup?: (sim: OlympusSim) => void): Promise<OlympusSim> {
  const sim = fresh(setup);
  expect(await runChecklistHeadless(sim, list('start')), 'start checklist').toBe(-1);
  sim.drainEvents();
  return sim;
}

/** Move the aircraft to a Mach number and height at a steady rate. */
function fly(sim: OlympusSim, mach: number, altitude: number, seconds: number, w?: Watch): void {
  const m0 = sim.inputs.mach;
  const a0 = sim.inputs.altitude;
  const n = Math.round(seconds / 0.2);
  for (let k = 1; k <= n; k++) {
    sim.setInput('mach', m0 + ((mach - m0) * k) / n);
    sim.setInput('altitude', a0 + ((altitude - a0) * k) / n);
    run(sim, 0.2, w);
  }
}

/** Running, and flown to a steady Mach 2 cruise at 16,800 m. */
async function cruising(setup?: (sim: OlympusSim) => void): Promise<OlympusSim> {
  const sim = await running();
  sim.setInput('throttle', 1);
  sim.setInput('rating', 1);
  fly(sim, 0.95, 9000, 30);
  setup?.(sim);
  fly(sim, 2.02, 16800, 50);
  sim.setInput('rating', 0);
  run(sim, 15);
  sim.drainEvents();
  return sim;
}

const summary = (sim: OlympusSim) => {
  const o = sim.outputs;
  return `M ${o.mach.toFixed(2)} N1 ${(o.n1 * 100).toFixed(1)} N2 ${(o.n2 * 100).toFixed(1)} EGT ${o.egt.toFixed(0)} thrust ${(o.thrust / 1e3).toFixed(1)} kN fuel ${(o.fuelFlow * 3600).toFixed(0)} kg/h area ${o.area.toFixed(2)} OPR ${o.opr.toFixed(1)} intake ${o.intakePR.toFixed(2)} sfc ${o.tsfc.toFixed(1)}`;
};

describe('the air', () => {
  test('the stratosphere holds its temperature and thins out', () => {
    const at = (h: number) => atmosphere(h, 15);
    expect(at(11000).T).toBeCloseTo(216.65, 1);
    expect(at(11000).p).toBeCloseTo(22632, -2);
    expect(at(16000).T).toBeCloseTo(216.65, 1);
    // standard tables: 10,353 Pa at 16 km, 7,505 Pa at 18 km (geopotential)
    expect(Math.abs(at(16000).p / 10287 - 1)).toBeLessThan(0.01);
    expect(Math.abs(at(18000).p / 7505 - 1)).toBeLessThan(0.01);
    // no step at the join
    expect(at(11001).p / at(10999).p).toBeGreaterThan(0.999);
  });

  test('the shock relations agree with the standard tables for air', () => {
    // NACA 1135: normal shock at Mach 2 keeps 72.09 % of the total pressure; at Mach 1.4, 95.82 %
    expect(shockRecovery(2)).toBeCloseTo(0.7209, 3);
    expect(shockRecovery(1.4)).toBeCloseTo(0.9582, 3);
    expect(prandtlMeyer(2)).toBeCloseTo(26.38, 1);
    expect(machAt(26.38)).toBeCloseTo(2, 2);
    // a 10° wedge at Mach 2: shock at 39.3°, Mach 1.64 behind it
    expect(shockAngle(2, 10)).toBeCloseTo(39.3, 0);
    expect(machBehind(2, shockAngle(2, 10)!, 10)).toBeCloseTo(1.64, 2);
    // too blunt for the speed: the shock stands off
    expect(shockAngle(1.2, 7)).toBeNull();
  });

  test('the ramps are worth a tenth of the pressure at Mach 2 and nothing below Mach 1.6', () => {
    expect(rampSchedule(1.5)).toBe(0);
    expect(rampSchedule(2.02)).toBeGreaterThan(9);
    expect(rampSchedule(2.02)).toBeLessThan(12.5);
    const down = shocks(2.02, rampSchedule(2.02));
    const up = shocks(2.02, 0);
    note(`Mach 2.02: ramps down ${down.recovery.toFixed(3)}, up ${up.recovery.toFixed(3)}, plain shock ${shockRecovery(2.02).toFixed(3)}`);
    expect(down.M2).toBeCloseTo(1.4, 1);
    expect(down.recovery).toBeGreaterThan(0.93);
    expect(up.recovery).toBeLessThan(0.84);
    expect(up.recovery).toBeGreaterThan(shockRecovery(2.02));
  });

  test('an engine that takes half the air makes the door open and, with the door shut, the intake surge', () => {
    const a = atmosphere(16800, 15);
    const at = (W2: number, door: number) => solveIntake({ mach: 2.02, p: a.p, T: a.T, ramp: rampSchedule(2.02), door, W2, P2: 67000 });
    const full = at(90, 0);
    expect(full.excess).toBe(0);
    const half = at(48, 0);
    expect(half.excess).toBeGreaterThan(0.2);
    const door = doorSchedule(2.02, half.surplus);
    expect(door).toBeGreaterThan(0.4);
    expect(at(48, door).excess).toBe(0);
    expect(at(48, door).spilled).toBeGreaterThan(30);
  });
});

describe('the gas path', () => {
  test('the design point is in balance and gives the published dry thrust', () => {
    const i = { ...staticInput(), n1: DESIGN.n1, n2: DESIGN.n2, fuel: SIZING.fuel, lit: true };
    const gas = new OlympusGas(i);
    gas.settle(i, 60);
    const s = gas.s;
    expect(gas.imbalance(i)).toBeLessThan(1e-3);
    const p = spoolPowers(s, DESIGN.n2);
    expect(Math.abs(p.lp)).toBeLessThan(0.01 * s.powerLpt);
    expect(Math.abs(p.hp)).toBeLessThan(0.01 * s.powerHpt);
    // published: 186 kg/s, 15.5 : 1, 139.4 kN
    expect(Math.abs(s.W2 / 186 - 1)).toBeLessThan(0.01);
    expect(s.PRlpc * s.PRhpc).toBeCloseTo(15.5, 1);
    expect(Math.abs(s.thrust / 139.4e3 - 1)).toBeLessThan(0.02);
  });

  test('the secondary nozzle pays at Mach 2 and would cost at take-off', () => {
    // jet pipe at fifteen times the outside pressure, buckets in line
    const pa = 9120;
    const W = 92;
    const cruiseDiv = secondaryNozzle(15 * pa, 960, W, 0.55, pa, 0, 26e3);
    const cruiseOpen = secondaryNozzle(15 * pa, 960, W, 0.55, pa, 21, 26e3);
    expect(cruiseDiv.thrust).toBeGreaterThan(1.08 * cruiseOpen.thrust);
    expect(cruiseDiv.M).toBeGreaterThan(2);
    const toDiv = secondaryNozzle(3.6e5, 980, 189, 0.45, 101325, 0, 0);
    const toOpen = secondaryNozzle(3.6e5, 980, 189, 0.45, 101325, 21, 0);
    expect(toOpen.thrust).toBeGreaterThan(toDiv.thrust);
    // and across the jet they turn its push round
    expect(secondaryNozzle(3.6e5, 980, 189, 0.45, 101325, 73, 0).thrust).toBeLessThan(-0.4 * toOpen.thrust);
  });
});

describe('procedures', () => {
  test('a start with the shafts straightened reaches a steady ground idle', async () => {
    const sim = await running();
    const w = watch();
    run(sim, 8, w);
    const o = sim.outputs;
    note('idle', summary(sim), `at ${sim.time.toFixed(0)} s`);
    expect(o.n2).toBeGreaterThan(0.59);
    expect(o.n2).toBeLessThan(0.63);
    expect(o.n1).toBeGreaterThan(0.3);
    expect(o.n1).toBeLessThan(0.42);
    expect(o.egt).toBeLessThan(380);
    expect(o.thrust).toBeGreaterThan(5e3);
    expect(o.thrust).toBeLessThan(13e3);
    expect(o.surges).toBe(0);
    expect(o.vibration).toBeLessThan(0.6);
    expect(o.rubDamage).toBeLessThan(0.02);
    expect(o.oilPressure).toBeGreaterThan(1.2e5);
    expect(sim.time).toBeLessThan(150);
  });

  test('started without debowing, it shakes and rubs its blades', () => {
    // at 5 times thermal speed or less the shafts take their true minute to straighten
    const sim = fresh((s) => s.setInput('warmup', 5));
    const w = watch();
    for (const k of ['battery', 'fuelPumps', 'startAir', 'startSwitch']) sim.setInput(k, 1);
    for (let k = 0; k < 4000 && !(sim.outputs.running > 0.5); k++) {
      run(sim, 0.02, w);
      if (sim.outputs.n2 > 0.13) sim.setInput('hpValve', 1);
    }
    run(sim, 6, w);
    note(`without debow: vibration ${w.peakVib.toFixed(1)}, rub ${sim.outputs.rubDamage.toFixed(2)}, peak EGT ${w.peakEgt.toFixed(0)}`);
    expect(sim.outputs.running).toBe(1);
    expect(w.peakVib).toBeGreaterThan(VIB_LIMIT);
    expect(sim.outputs.rubDamage).toBeGreaterThan(0.02);
    expect(said(w, 'bowed')).toBe(true);
    expect(w.peakEgt).toBeLessThan(EGT_START_LIMIT);
  });

  test('every procedure runs through by itself, from cold to Mach 2 and back', async () => {
    const sim = fresh();
    for (const id of ['start', 'takeoff', 'climb', 'descent', 'shutdown']) {
      const failed = await runChecklistHeadless(sim, list(id));
      note(id, `finished at ${sim.time.toFixed(0)} s:`, summary(sim));
      expect(failed, id).toBe(-1);
    }
    expect(sim.outputs.surges, 'not one surge in the whole flight').toBe(0);
    expect(sim.outputs.buzzes).toBe(0);
    expect(sim.outputs.turbineDamage).toBe(0);
    expect(sim.outputs.lit).toBe(0);
  });

  test('it relights in flight on the windmilling air alone', async () => {
    const sim = await running();
    sim.setInput('throttle', 0.6);
    fly(sim, 0.8, 7000, 20);
    const failed = await runChecklistHeadless(sim, list('relight'));
    note('relit:', summary(sim));
    expect(failed).toBe(-1);
    expect(sim.outputs.running).toBe(1);
  });

  test('every control named in a procedure exists', () => {
    const ids = new Set(controls.map((c) => c.id));
    for (const c of checklists) for (const st of c.steps) for (const id of st.controls ?? []) expect(ids.has(id), `${c.id}: ${id}`).toBe(true);
  });
});

describe('power', () => {
  test('slammed open it reaches full thrust without surging, and closes down without going out', async () => {
    const sim = await running();
    const w = watch();
    const t0 = sim.time;
    sim.setInput('throttle', 1);
    while (sim.outputs.thrust < 0.95 * 139e3 && sim.time - t0 < 20) run(sim, 0.1, w);
    const took = sim.time - t0;
    run(sim, 12, w);
    note(`slam: ${took.toFixed(1)} s to 95 %, peak EGT ${w.peakEgt.toFixed(0)}, peak N1 ${(w.peakN1 * 100).toFixed(1)}`, summary(sim));
    expect(took).toBeGreaterThan(3);
    expect(took).toBeLessThan(9);
    expect(w.surges).toBe(0);
    expect(w.peakEgt).toBeLessThan(810);
    expect(w.peakN1).toBeLessThan(1.02);
    expect(Math.abs(sim.outputs.thrust / 139.4e3 - 1)).toBeLessThan(0.03);
    expect(Math.abs(sim.outputs.area - 1)).toBeLessThan(0.04);
    sim.setInput('throttle', 0);
    run(sim, 22, w);
    expect(sim.outputs.lit).toBe(1);
    expect(w.surges).toBe(0);
    expect(sim.outputs.n2).toBeLessThan(0.65);
  });

  test('the reheat adds a fifth to the thrust; the nozzle opens and the turbines do not notice', async () => {
    const sim = await running();
    sim.setInput('throttle', 1);
    run(sim, 14);
    const dry = { ...sim.outputs };
    sim.setInput('reheat', 1);
    const w = watch();
    run(sim, 14, w);
    const wet = { ...sim.outputs };
    note(`dry ${(dry.thrust / 1e3).toFixed(1)} kN ${(dry.fuelFlow * 3600).toFixed(0)} kg/h; wet ${(wet.thrust / 1e3).toFixed(1)} kN ${(wet.fuelFlow * 3600).toFixed(0)} kg/h, area ${wet.area.toFixed(2)}`);
    expect(wet.reheat).toBe(1);
    expect(wet.thrust / dry.thrust).toBeGreaterThan(1.13);
    expect(wet.thrust / dry.thrust).toBeLessThan(1.22);
    expect(wet.fuelFlow / dry.fuelFlow).toBeGreaterThan(1.45);
    expect(wet.area).toBeGreaterThan(1.12);
    expect(Math.abs(wet.n1 - dry.n1)).toBeLessThan(0.006);
    expect(Math.abs(wet.egt - dry.egt)).toBeLessThan(10);
    expect(w.surges).toBe(0);
    // the most it can give: contingency, published as 169.2 kN
    sim.setInput('rating', 3);
    run(sim, 12);
    note('contingency', summary(sim));
    expect(Math.abs(sim.outputs.thrust / 169.2e3 - 1)).toBeLessThan(0.03);
    // and it goes out by itself when the engine slows
    sim.setInput('throttle', 0.2);
    run(sim, 10);
    expect(sim.outputs.n1).toBeLessThan(REHEAT_CUT);
    expect(sim.outputs.reheat).toBe(0);
  });

  test('at Mach 2 the figures are those of the aircraft in cruise', async () => {
    const sim = await cruising();
    const o = sim.outputs;
    note('cruise', summary(sim), `efficiency ${(o.efficiency * 100).toFixed(0)} %, total ${o.totalPR.toFixed(0)} : 1`);
    const parts = sim.thrustParts();
    note('acts on', JSON.stringify(parts));
    expect(o.mach).toBeCloseTo(2.02, 2);
    // published: intake 7.3 : 1, engine 11.3 : 1, together some 80 : 1; 36 to 44 kN; 33.8 g/(kN s)
    expect(Math.abs(o.intakePR / 7.3 - 1)).toBeLessThan(0.04);
    expect(Math.abs(o.opr / 11.3 - 1)).toBeLessThan(0.05);
    expect(o.totalPR).toBeGreaterThan(76);
    expect(o.totalPR).toBeLessThan(90);
    expect(o.thrust).toBeGreaterThan(36e3);
    expect(o.thrust).toBeLessThan(44.5e3);
    expect(o.tsfc).toBeLessThan(38);
    expect(o.tsfc).toBeGreaterThan(32);
    expect(o.egt).toBeLessThan(RATINGS[0].egt);
    expect(o.tat).toBeGreaterThan(110);
    expect(o.tat).toBeLessThan(127);
    expect(o.reheat).toBe(0);
    // the parts of the thrust add up, and the intake and the nozzle have most of it
    expect(Math.abs(parts.intake + parts.engine + parts.nozzle - o.thrust)).toBeLessThan(1);
    expect((parts.intake + parts.nozzle) / o.thrust).toBeGreaterThan(0.5);
    expect(o.surges).toBe(0);
  });

  test('the heat of the kerosene is all found again: none of it is work standing still, over a third is at Mach 2', async () => {
    const check = (sim: OlympusSim, tag: string) => {
      const q = sim.heatFlows();
      const found = (q.thrust + q.wake + q.exhaust + q.unburned) / q.fuel;
      note(tag, Object.entries(q).map(([k, w]) => `${k} ${((w / q.fuel) * 100).toFixed(1)}`).join(' '), `found ${(found * 100).toFixed(1)} %`);
      expect(Math.abs(found - 1), tag).toBeLessThan(0.05);
      return { thrust: q.thrust / q.fuel, wake: q.wake / q.fuel, exhaust: q.exhaust / q.fuel, unburned: q.unburned / q.fuel };
    };
    const sim = await running();
    check(sim, 'idle');
    sim.setInput('throttle', 1);
    run(sim, 14);
    const dry = check(sim, 'full power, standing');
    expect(dry.thrust).toBe(0);
    expect(dry.wake).toBeGreaterThan(0.15);
    sim.setInput('reheat', 1);
    run(sim, 8);
    expect(check(sim, 'reheat').unburned).toBeGreaterThan(dry.unburned + 0.02);
    sim.setInput('reheat', 0);
    fly(sim, 0.95, 9000, 30);
    expect(check(sim, 'Mach 0.95').thrust).toBeGreaterThan(0.15);

    const fast = await cruising();
    const cruise = check(fast, 'Mach 2');
    expect(cruise.thrust).toBeCloseTo(fast.outputs.efficiency, 6);
    expect(cruise.thrust).toBeGreaterThan(0.34);
    expect(cruise.exhaust).toBeLessThan(dry.exhaust - 0.2);
    fast.setInput('bleed', 1);
    run(fast, 5);
    check(fast, 'Mach 2, air bled off');
  });

  test('the ground is no place for Mach 2', async () => {
    const sim = await running();
    const w = watch();
    sim.setInput('mach', 2);
    run(sim, 3, w);
    expect(sim.outputs.mach).toBeLessThan(0.75);
    expect(said(w, 'too dense')).toBe(true);
  });

  test('the nozzle stays between its stops and all gauges stay in finite numbers wherever it is flown', async () => {
    const sim = await running();
    sim.setInput('throttle', 1);
    sim.setInput('reheat', 1);
    for (const [m, h, oat] of [[0.5, 3000, 40], [1.2, 9000, -20], [2.2, 18300, 30], [2.2, 18300, -25], [0.3, 18300, 15], [0, 0, 45]] as const) {
      sim.setInput('oat', oat);
      fly(sim, m, h, 12);
      run(sim, 6);
      note(`oat ${oat}, ${h} m:`, summary(sim));
      expect(sim.a8).toBeGreaterThanOrEqual(A8_MIN - 1e-9);
      expect(sim.a8).toBeLessThanOrEqual(A8_MAX + 1e-9);
      for (const g of gauges) expect(Number.isFinite(sim.outputs[g.source as string]), `${g.id} at Mach ${m}`).toBe(true);
      expect(sim.outputs.n1).toBeLessThan(1.04);
      expect(sim.outputs.n2).toBeLessThan(1.065);
    }
    expect(sim.outputs.turbineDamage).toBe(0);
  });

  test('reverse: locked out with power on, forty per cent of the push once the buckets are across', async () => {
    const sim = await running();
    sim.setInput('throttle', 0.8);
    run(sim, 6);
    sim.setInput('reverse', 1);
    run(sim, 1);
    expect(sim.inputs.reverse).toBe(0);
    sim.setInput('throttle', 0);
    run(sim, 10);
    sim.setInput('reverse', 1);
    run(sim, 12);
    note('reverse', summary(sim));
    expect(sim.outputs.buckets).toBeCloseTo(73, 0);
    expect(sim.outputs.thrust).toBeLessThan(-40e3);
    expect(sim.outputs.surges).toBe(0);
    sim.setInput('reverse', 0);
    run(sim, 14);
    expect(sim.outputs.thrust).toBeGreaterThan(0);
  });
});

describe('the intake in flight', () => {
  test('closing the throttle at Mach 2: the door gets rid of the air in AUTO, and in MAN with the door shut the intake surges', async () => {
    const sim = await cruising();
    const w = watch();
    sim.setInput('throttle', 0);
    run(sim, 10, w);
    note('AUTO:', summary(sim), `door ${sim.outputs.door.toFixed(2)}`);
    expect(sim.outputs.door).toBeGreaterThan(0.4);
    expect(sim.outputs.buzzes).toBe(0);
    expect(w.surges).toBe(0);
    sim.setInput('throttle', 1);
    run(sim, 14, w);
    expect(sim.outputs.door).toBeLessThan(0.15);
    sim.setInput('ramp', sim.outputs.ramp / 12.5);
    sim.setInput('intakeAuto', 0);
    sim.setInput('throttle', 0);
    run(sim, 3, w);
    note('MAN:', summary(sim), `buzz ${sim.outputs.buzz.toFixed(2)}, surges ${w.surges}`);
    expect(sim.outputs.buzz).toBeGreaterThan(0.3);
    expect(said(w, 'INTAKE SURGE')).toBe(true);
    expect(w.surges).toBeGreaterThan(0);
    // opening the door by hand cures it
    sim.setInput('spill', 0.9);
    run(sim, 5);
    expect(sim.outputs.buzz).toBeLessThan(0.05);
  });
});

describe('faults', () => {
  test('damaged compressor: vibration, and less thrust for the same speed', async () => {
    const good = await running();
    const bad = await running((s) => s.setFault('fodDamage', true));
    for (const s of [good, bad]) {
      s.setInput('throttle', 1);
      run(s, 15);
    }
    note('good', summary(good), '\nbad', summary(bad), `vib ${bad.outputs.vibration.toFixed(1)}`);
    expect(bad.outputs.vibration).toBeGreaterThan(VIB_LIMIT);
    expect(bad.outputs.thrust).toBeLessThan(0.97 * good.outputs.thrust);
    expect(bad.outputs.lpcMargin).toBeLessThan(good.outputs.lpcMargin);
  });

  test('primary nozzle jammed: the reheat chokes the jet pipe and holds N1 down', async () => {
    const sim = await running();
    sim.setInput('throttle', 1);
    run(sim, 15);
    const before = { ...sim.outputs };
    sim.setFault('nozzleJam', true);
    sim.setInput('reheat', 1);
    const w = watch();
    run(sim, 8, w);
    note(`jammed: N1 ${(before.n1 * 100).toFixed(1)} -> ${(sim.outputs.n1 * 100).toFixed(1)}, EGT ${before.egt.toFixed(0)} -> ${sim.outputs.egt.toFixed(0)}, HP margin ${before.hpcMargin.toFixed(2)} -> ${sim.outputs.hpcMargin.toFixed(2)}, surges ${w.surges}`);
    expect(sim.outputs.area).toBeCloseTo(before.area, 2);
    expect(sim.outputs.n1).toBeLessThan(before.n1 - 0.05);
    expect(said(w, 'nozzle')).toBe(true);
  });

  test('ramps jammed up: a tenth of the intake pressure is missing at Mach 2, and the thrust with it', async () => {
    const good = await cruising();
    const bad = await cruising((s) => s.setFault('rampJam', true));
    note('good', summary(good), '\nbad', summary(bad), `recovery ${bad.outputs.recovery.toFixed(3)}`);
    expect(bad.outputs.ramp).toBeLessThan(0.5);
    expect(bad.outputs.recovery).toBeLessThan(0.86);
    expect(bad.outputs.thrust).toBeLessThan(0.85 * good.outputs.thrust);
  });

  test('buckets jammed at 21°: a good part of the cruise thrust is missing', async () => {
    const good = await cruising();
    // jammed on the ground, before the climb begins to close them
    const bad = await running((s) => s.setFault('bucketJam', true));
    bad.setInput('throttle', 1);
    bad.setInput('rating', 1);
    const w = watch();
    fly(bad, 0.95, 9000, 30, w);
    fly(bad, 2.02, 16800, 50, w);
    bad.setInput('rating', 0);
    run(bad, 15, w);
    note(`cruise thrust ${(good.outputs.thrust / 1e3).toFixed(1)} -> ${(bad.outputs.thrust / 1e3).toFixed(1)} kN at ${bad.outputs.buckets.toFixed(0)}°`);
    expect(bad.outputs.buckets).toBeCloseTo(21, 0);
    expect(bad.outputs.thrust).toBeLessThan(0.75 * good.outputs.thrust);
    expect(said(w, 'buckets have stopped')).toBe(true);
  });

  test('dead reheat igniter: fuel for four seconds, then the control gives up', async () => {
    const sim = await running((s) => s.setFault('reheatIgniter', true));
    sim.setInput('throttle', 1);
    run(sim, 12);
    sim.setInput('reheat', 1);
    const w = watch();
    run(sim, 2, w);
    expect(sim.outputs.reheatFuel).toBeGreaterThan(0.5);
    run(sim, 6, w);
    expect(sim.outputs.reheat).toBe(0);
    expect(sim.outputs.reheatFuel).toBe(0);
    expect(sim.outputs.reheatFailed).toBe(1);
    expect(said(w, 'has not lit')).toBe(true);
    // mended, and switched off and on, it works
    sim.setFault('reheatIgniter', false);
    sim.setInput('reheat', 0);
    run(sim, 0.5);
    sim.setInput('reheat', 1);
    run(sim, 5);
    expect(sim.outputs.reheat).toBe(1);
  });

  test('without the acceleration control a slammed throttle surges the engine; a gentle one does not', async () => {
    const slam = await running((s) => s.setFault('accelLimiter', true));
    const w = watch();
    slam.setInput('throttle', 1);
    run(slam, 8, w);
    note(`slam: ${w.surges} surges, peak EGT ${w.peakEgt.toFixed(0)}`);
    expect(w.surges).toBeGreaterThan(2);
    const gentle = await running((s) => s.setFault('accelLimiter', true));
    const v = watch();
    for (let k = 1; k <= 40; k++) {
      gentle.setInput('throttle', k / 40);
      run(gentle, 0.6, v);
    }
    expect(v.surges).toBe(0);
  });

  test('worn turbine: the same speed, a hotter exhaust', async () => {
    const good = await running();
    const bad = await running((s) => s.setFault('hotSection', true));
    for (const s of [good, bad]) {
      s.setInput('throttle', 0.9);
      run(s, 15);
    }
    note(`EGT ${good.outputs.egt.toFixed(0)} -> ${bad.outputs.egt.toFixed(0)}`);
    expect(Math.abs(good.outputs.n2 - bad.outputs.n2)).toBeLessThan(0.005);
    expect(bad.outputs.egt).toBeGreaterThan(good.outputs.egt + 25);
    expect(bad.outputs.fuelFlow).toBeGreaterThan(good.outputs.fuelFlow);
  });

  test('dead igniters: no light-off, and the fuel collects', async () => {
    const sim = fresh((s) => s.setFault('igniters', true));
    const w = watch();
    for (const k of ['battery', 'fuelPumps', 'startAir', 'startSwitch']) sim.setInput(k, 1);
    run(sim, 10, w);
    sim.setInput('hpValve', 1);
    run(sim, 14, w);
    expect(sim.outputs.lit).toBe(0);
    expect(sim.outputs.pooled).toBeGreaterThan(0.2);
    expect(said(w, 'No light-off')).toBe(true);
  });

  test('oil leak: the pressure goes, and in the end a bearing', async () => {
    const sim = await running();
    sim.setFault('oilLeak', true);
    sim.setInput('throttle', 0.7);
    const w = watch();
    run(sim, 100, w);
    expect(sim.outputs.oilPressure).toBeLessThan(0.35e5);
    expect(said(w, 'No oil pressure')).toBe(true);
    run(sim, 60, w);
    expect(sim.outputs.seized).toBe(1);
    expect(sim.outputs.lit).toBe(0);
  });
});

test('the same inputs give the same run', async () => {
  const a = await running();
  const b = await running();
  for (const s of [a, b]) {
    s.setInput('throttle', 1);
    s.setInput('reheat', 1);
    run(s, 6);
  }
  expect(a.time).toBe(b.time);
  expect(a.outputs).toEqual(b.outputs);
});
