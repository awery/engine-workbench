import { test } from 'vitest';
import { atmosphere } from '../src/core/atmosphere';
import { A8_MAX, DESIGN, type GasInput, OlympusGas, SIZING, corrected2, margin, spoolPowers, staticInput, steadyAt } from '../src/engines/olympus/cycle';
import { doorSchedule, rampSchedule, shocks, solveIntake } from '../src/engines/olympus/intake';

/**
 * Prints operating points of the Olympus 593's gas path and intake, for calibration.
 * `npm run sim:report -- -t olympus`
 */
const f = (v: number, d = 0, w = 7) => v.toFixed(d).padStart(w);

test('olympus sizing and running line', () => {
  console.log('sizing', JSON.stringify(SIZING, (_, v) => (typeof v === 'number' ? Number(v.toPrecision(5)) : v)));
  const i = { ...staticInput(), n1: DESIGN.n1, n2: DESIGN.n2, fuel: SIZING.fuel, lit: true };
  const gas = new OlympusGas(i);
  gas.settle(i, 60);
  const s = gas.s;
  const p = spoolPowers(s, DESIGN.n2);
  console.log(`design: W2 ${s.W2.toFixed(1)} PRl ${s.PRlpc.toFixed(3)} PRh ${s.PRhpc.toFixed(3)} T5 ${(s.T5 - 273.15).toFixed(0)} C thrust ${(s.thrust / 1e3).toFixed(1)} kN fuel ${(SIZING.fuel * 3600).toFixed(0)} kg/h net LP ${(p.lp / 1e3).toFixed(0)} HP ${(p.hp / 1e3).toFixed(0)} kW imbalance ${gas.imbalance(i).toExponential(1)}`);
  for (const ratio of [0.45, 0.6, 0.7, 0.8]) {
    const r: GasInput = { ...i, reheatLit: true, reheatFuel: ratio * SIZING.fuel };
    // the nozzle opens until the turbines notice nothing
    let lo = SIZING.a8;
    let hi = 2 * SIZING.a8;
    for (let k = 0; k < 30; k++) {
      r.a8 = 0.5 * (lo + hi);
      gas.settle(r, 20, 0.05);
      if (gas.s.P5 > SIZING.P5) lo = r.a8;
      else hi = r.a8;
    }
    console.log(`reheat ${ratio}: T7 ${(gas.s.T7 - 273.15).toFixed(0)} C thrust ${(gas.s.thrust / 1e3).toFixed(1)} kN a8 ${(r.a8 / SIZING.a8).toFixed(3)} (max ${(A8_MAX / SIZING.a8).toFixed(2)}) total fuel ${(3600 * SIZING.fuel * (1 + ratio)).toFixed(0)} kg/h`);
  }
  for (const [name, a8] of [['scheduled nozzle', -1], ['fixed nozzle', SIZING.a8], ['wide open', 1.34 * SIZING.a8]] as const) {
    console.log(`--- ${name}\n  N2%   N1%  fuel kg/h  W2 kg/s PRlpc PRhpc  OPR  smL%  smH%   T3    T4   EGT C  F kN  P5/P3 Wf/P3e7`);
    let guess: { n1: number; fuel: number } | undefined;
    for (let n2 = 1.04; n2 >= 0.44; n2 -= 0.04) {
      const sp = steadyAt(n2, { ...staticInput(), a8 }, guess);
      if (!sp) {
        console.log(`${f(n2 * 100, 1, 6)} no steady point`);
        continue;
      }
      guess = { n1: sp.n1, fuel: sp.fuel };
      const t = sp.state;
      console.log(`${f(n2 * 100, 1, 6)} ${f(sp.n1 * 100, 1)} ${f(sp.fuel * 3600, 0, 8)} ${f(t.W2, 1, 8)} ${f(t.PRlpc, 2, 6)} ${f(t.PRhpc, 2, 5)} ${f(t.PRlpc * t.PRhpc, 1, 5)} ${f(margin(t.PRlpc, t.surgeLpc) * 100, 0, 5)} ${f(margin(t.PRhpc, t.surgeHpc) * 100, 0, 5)} ${f(t.T3, 0, 5)} ${f(t.T4, 0, 5)} ${f(t.T5 - 273.15, 0, 6)} ${f(t.thrust / 1e3, 1, 6)} ${f(t.P5 / t.P3, 4, 6)} ${f((sp.fuel / t.P3) * 1e7, 2, 7)}`);
    }
  }
});

test('olympus intake and flight points', () => {
  console.log(' Mach ramp  beta   M1    M2   rec');
  for (let M = 1; M <= 2.21; M += 0.1) {
    const r = rampSchedule(M);
    const s = shocks(M, r);
    console.log(`${f(M, 2, 5)} ${f(r, 1, 5)} ${f(s.beta, 1, 5)} ${f(s.M1, 2, 5)} ${f(s.M2, 2, 5)} ${f(s.recovery, 3, 6)}  ramps up ${f(shocks(M, 0).recovery, 3, 6)}`);
  }
  console.log('  alt   Mach  N2  | N1% N1c N2c  T2C  P2kPa rec  W2  surplus door | EGT T4 OPR  P2/p | fuel kg/h  F kN  SFC  | intake engine nozzle');
  for (const [alt, M, n2, a8k] of [[0, 0, 0.965, 1], [0, 0.3, 0.965, 1], [9000, 0.95, 0.945, 1], [11000, 0.95, 0.92, 1], [13000, 1.3, 0.97, 1.1], [14000, 1.7, 1.0, 1.2], [15500, 2.02, 1.02, 1.3], [16764, 2.02, 1.02, 1.1], [16764, 2.02, 1.02, 1.2], [16764, 2.02, 1.02, 1.3], [16764, 2.02, 1.04, 1.3], [18000, 2.02, 1.02, 1.3], [18000, 2.02, 0.95, 1.3]] as const) {
    const a = atmosphere(alt, 15);
    const T2 = a.T * (1 + 0.2 * M * M);
    const v0 = M * Math.sqrt(1.4 * 287.05 * a.T);
    let P2 = a.p * Math.pow(1 + 0.2 * M * M, 3.5) * 0.93;
    let sp = null as ReturnType<typeof steadyAt>;
    let intake = solveIntake({ mach: M, p: a.p, T: a.T, ramp: rampSchedule(M), door: 0, W2: 0, P2 });
    let door = 0;
    const base: GasInput = { ...staticInput(), T2, pAmb: a.p, v0, mach: M, P2, a8: a8k * SIZING.a8, buckets: 21 * (1 - Math.min(1, Math.max(0, (M - 0.55) / 0.55))) };
    for (let k = 0; k < 8; k++) {
      base.P2 = P2;
      sp = steadyAt(n2, base, sp ?? undefined);
      if (!sp) break;
      intake = solveIntake({ mach: M, p: a.p, T: a.T, ramp: rampSchedule(M), door, W2: sp.state.W2, P2 });
      door = doorSchedule(M, intake.surplus);
      P2 = intake.total * a.p * Math.pow(1 + 0.2 * M * M, 3.5);
    }
    if (!sp) {
      console.log(`${f(alt, 0, 6)} ${f(M, 2, 5)} no steady point`);
      continue;
    }
    const t = sp.state;
    const net = t.thrust - intake.spillDrag;
    // where the push acts: momentum and pressure at the engine face and in the primary throat
    const A2 = 1.13;
    const mach2 = (() => {
      const q = (t.W2 * Math.sqrt(T2)) / P2 / A2 / 0.0404;
      let lo = 0, hi = 1;
      for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (m * Math.pow(1.2 / (1 + 0.2 * m * m), 3) < q) lo = m; else hi = m; }
      return lo;
    })();
    const ps = P2 / Math.pow(1 + 0.2 * mach2 * mach2, 3.5);
    const face = (ps - a.p) * A2 + t.W2 * mach2 * Math.sqrt(1.4 * 287.05 * T2 / (1 + 0.2 * mach2 * mach2));
    console.log(`${f(alt, 0, 6)} ${f(M, 2, 5)} ${f(n2 * 100, 0, 4)} |${f(sp.n1 * 100, 1, 6)} ${f(t.nLpc, 3, 5)} ${f(corrected2(n2, T2), 3, 5)} ${f(T2 - 273.15, 0, 4)} ${f(P2 / 1e3, 1, 6)} ${f(intake.total, 3, 5)} ${f(t.W2, 0, 4)} ${f(intake.surplus, 3, 6)} ${f(door, 2, 5)} |${f(t.T5 - 273.15, 0, 5)} ${f(t.T4, 0, 5)} ${f(t.P3 / P2, 1, 5)} ${f(P2 / a.p, 2, 5)} |${f(sp.fuel * 3600, 0, 6)} ${f(net / 1e3, 1, 6)} ${f((sp.fuel / net) * 1e6, 1, 5)} | ${f((face - t.ramDrag - intake.spillDrag) / net * 100, 0, 4)} ${f((t.grossPrimary - face) / net * 100, 0, 4)} ${f((t.gross - t.grossPrimary) / net * 100, 0, 4)}  smL ${f(margin(t.PRlpc, t.surgeLpc) * 100, 0, 3)} smH ${f(margin(t.PRhpc, t.surgeHpc) * 100, 0, 3)} P5/P3 ${f(t.P5 / t.P3, 3, 5)}`);
  }
  void DESIGN;
});

test('olympus flight', async () => {
  const { OlympusSim, fuelSchedules } = await import('../src/engines/olympus/sim');
  const t0 = performance.now();
  const sch = fuelSchedules();
  console.log(`schedules built in ${(performance.now() - t0).toFixed(0)} ms`);
  for (let k = 0; k < sch.n2.length; k += 2) console.log(`${f(sch.n2[k] * 100, 0, 5)} N1c ${f(sch.n1[k] * 100, 1, 6)} ratio ${f(sch.ratio[k], 3, 6)} acc ${f(sch.acc[k] * 1e7, 1, 6)} dec ${f(sch.dec[k] * 1e7, 1, 6)} steady ${f(sch.steady[k], 2, 5)}`);
  const sim = new OlympusSim();
  const line = () => {
    const o = sim.outputs;
    const p = sim.thrustParts();
    console.log(
      `${f(sim.time, 1, 6)} M ${f(o.mach, 2, 4)} N1 ${f(o.n1 * 100, 1, 5)} N2 ${f(o.n2 * 100, 1, 5)}/${f(sim.n2Target * 100, 1, 5)} EGT ${f(o.egt, 0, 4)} Wf ${f(o.mainFuel * 3600, 0, 5)}+${f(o.reheatFuel * 3600, 0, 4)} F ${f(o.thrust / 1e3, 1, 6)} sm ${f(o.lpcMargin * 100, 0, 3)}/${f(o.hpcMargin * 100, 0, 3)} a8 ${f(o.area, 2, 4)} bkt ${f(o.buckets, 0, 2)} ramp ${f(o.ramp, 1, 4)} door ${f(o.door, 2, 4)} rec ${f(o.recovery, 3, 5)} bz ${f(o.buzz, 1, 3)} opr ${f(o.opr, 1, 4)} sfc ${f(o.tsfc, 1, 4)} vib ${f(o.vibration, 1, 3)} oil ${f(o.oilPressure / 1e5, 1, 3)} Tb ${f(sim.Tblade, 0, 4)} ${sim.fuelLimit.padEnd(5)} ${sim.lit ? 'lit' : '---'}${sim.reheatLit ? ' RH' : ''} | ${f(p.intake / 1e3, 0, 4)}${f(p.engine / 1e3, 0, 4)}${f(p.nozzle / 1e3, 0, 4)}`,
    );
  };
  const run = (secs: number, every = 1, until?: () => boolean) => {
    let next = every > 1e8 ? Infinity : sim.time;
    const end = sim.time + secs;
    while (sim.time < end - 1e-6) {
      sim.step(0.05);
      if (sim.time >= next - 1e-6) {
        line();
        next += every;
      }
      for (const e of sim.drainEvents()) if (e.kind !== 'surge') console.log('   >>', e.kind === 'message' ? e.text : e.kind);
      if (until && until()) break;
    }
  };
  /** move the environment steadily */
  const fly = (mach: number, alt: number, secs: number, every: number) => {
    const m0 = sim.inputs.mach, a0 = sim.inputs.altitude, n = Math.round(secs / 0.5);
    for (let k = 1; k <= n; k++) {
      sim.setInput('mach', m0 + ((mach - m0) * k) / n);
      sim.setInput('altitude', a0 + ((alt - a0) * k) / n);
      run(0.5, every === 0 ? 1e9 : k % Math.round(every / 0.5) === 0 ? 1 : 1e9);
    }
  };
  sim.setInput('battery', 1);
  sim.setInput('fuelPumps', 1);
  sim.setInput('startAir', 1);
  sim.setInput('debow', 1);
  run(1, 1);
  sim.setInput('startSwitch', 1);
  run(60, 1, () => sim.outputs.n2 > 0.13);
  sim.setInput('hpValve', 1);
  run(12, 1);
  run(80, 8, () => sim.bow <= 0.1);
  sim.setInput('debow', 0);
  run(60, 1.5, () => sim.running);
  run(8, 2);
  sim.setInput('startAir', 0);
  sim.setInput('generator', 1);
  console.log('--- slam to take-off, reheat preselected');
  sim.setInput('reheat', 1);
  sim.setInput('throttle', 1);
  run(20, 1);
  console.log('--- contingency');
  sim.setInput('rating', 3);
  run(8, 2);
  sim.setInput('rating', 2);
  sim.setInput('reheat', 0);
  run(6, 2);
  console.log('--- chop');
  sim.setInput('throttle', 0);
  run(12, 1);
  console.log('--- climb');
  sim.setInput('throttle', 1);
  run(10, 10);
  sim.setInput('rating', 1);
  fly(0.95, 8500, 40, 8);
  sim.setInput('reheat', 1);
  fly(1.7, 13500, 60, 6);
  sim.setInput('reheat', 0);
  fly(2.02, 15500, 40, 8);
  sim.setInput('rating', 0);
  fly(2.02, 16764, 20, 5);
  run(10, 5);
  console.log('--- throttle closed at Mach 2');
  sim.setInput('throttle', 0);
  run(12, 1);
  sim.setInput('throttle', 1);
  run(12, 3);
  console.log('--- the same with the spill door shut by hand');
  sim.setInput('ramp', sim.ramp / 12.5);
  sim.setInput('intakeAuto', 0);
  sim.setInput('throttle', 0);
  run(12, 1);
  sim.setInput('intakeAuto', 1);
  run(5, 1);
  sim.setInput('throttle', 0.3);
  fly(0.9, 10000, 60, 10);
  fly(0.3, 0, 60, 10);
  console.log('--- reverse');
  sim.setInput('throttle', 0);
  sim.setInput('reverse', 1);
  run(12, 1);
  sim.setInput('reverse', 0);
  fly(0, 0, 10, 5);
  sim.setInput('hpValve', 0);
  run(60, 6, () => sim.outputs.n2 < 0.02);
});
