import { test } from 'vitest';
import { BOOSTER, DESIGN, FAN, HPC, SIZING, TurbofanGas, margin, spoolPowers, staticInput, steadyAt } from '../src/engines/turbofan/cycle';

/**
 * Prints operating points of the turbofan's gas path, for calibration.
 * `npm run sim:report -- -t turbofan`
 */
const f = (v: number, d = 0, w = 7) => v.toFixed(d).padStart(w);

test('turbofan sizing and running line', () => {
  console.log('sizing', JSON.stringify(SIZING, (_, v) => (typeof v === 'number' ? Number(v.toPrecision(5)) : v)));
  console.log(`design: thrust ${(SIZING.thrust / 1e3).toFixed(1)} kN (bypass ${(SIZING.bypassThrust / 1e3).toFixed(1)}, core ${(SIZING.coreThrust / 1e3).toFixed(1)}), fuel ${(SIZING.fuel * 3600).toFixed(0)} kg/h, T45 ${(SIZING.T45 - 273.15).toFixed(0)} C`);
  // the design point itself, solved by the dynamic gas path
  const i = { ...staticInput(), n1: 1, n2: 1, fuel: SIZING.fuel, lit: true };
  const gas = new TurbofanGas(i);
  gas.settle(i, 60);
  const s = gas.s;
  const p = spoolPowers(s, 1);
  console.log(`settled at design: W13 ${s.W13.toFixed(1)} W25 ${s.W25.toFixed(1)} W3 ${s.W3.toFixed(1)} W4 ${s.W4.toFixed(1)} PRf ${s.PRfan.toFixed(3)} PRb ${s.PRbooster.toFixed(3)} PRc ${s.PRhpc.toFixed(2)} T45 ${(s.T45 - 273.15).toFixed(0)} C thrust ${(s.thrust / 1e3).toFixed(1)} kN net LP ${(p.lp / 1e3).toFixed(0)} kW HP ${(p.hp / 1e3).toFixed(0)} kW imbalance ${gas.imbalance(i).toExponential(2)}`);

  console.log('  N2%   N1%  fuel kg/h  W2 kg/s  BPR  PRfan PRboost PRhpc OPR  smB%  smC%   T3    T4   EGT C  T5 C  F kN  byp% Wf/P3e7');
  let guess: { n1: number; fuel: number } | undefined;
  for (let n2 = 1.04; n2 >= 0.5; n2 -= 0.02) {
    const sp = steadyAt(n2, { ...staticInput(), vbv: -1 }, guess);
    if (!sp) {
      console.log(`${f(n2 * 100, 1, 6)} no steady point`);
      continue;
    }
    guess = { n1: sp.n1, fuel: sp.fuel };
    const t = sp.state;
    console.log(
      `${f(n2 * 100, 1, 6)} ${f(sp.n1 * 100, 1)} ${f(sp.fuel * 3600, 0, 8)} ${f(t.W2, 1, 8)} ${f(t.W13 / Math.max(1e-3, t.W25), 2, 5)} ${f(t.PRfan, 3, 6)} ${f(t.PRbooster, 3, 6)} ${f(t.PRhpc, 2, 6)} ${f(t.P3 / t.P13 * t.PRfan, 1, 5)} ${f(margin(t.PRbooster, t.surgeBooster) * 100, 0, 5)} ${f(margin(t.PRhpc, t.surgeHpc) * 100, 0, 5)} ${f(t.T3, 0, 5)} ${f(t.T4, 0, 5)} ${f(t.T45 - 273.15, 0, 6)} ${f(t.T5 - 273.15, 0, 5)} ${f(t.thrust / 1e3, 1, 6)} ${f((t.thrustBypass / t.thrust) * 100, 0, 5)} ${f((sp.fuel / t.P3) * 1e7, 2, 7)}`,
    );
  }
  void FAN;
  void BOOSTER;
  void HPC;
  void DESIGN;
});

test('turbofan start, slam acceleration and chop', async () => {
  const { TurbofanSim, fuelSchedules } = await import('../src/engines/turbofan/sim');
  const t0 = performance.now();
  const sch = fuelSchedules();
  console.log(`schedules built in ${(performance.now() - t0).toFixed(0)} ms`);
  console.log('  N2c%  N1c%  acc Wf/P3e7 dec Wf/P3e7');
  for (let k = 0; k < sch.n2.length; k += 2) console.log(`${f(sch.n2[k] * 100, 1, 6)} ${f(sch.n1[k] * 100, 1, 6)} ${f(sch.acc[k] * 1e7, 2, 8)} ${f(sch.dec[k] * 1e7, 2, 8)}`);
  const sim = new TurbofanSim();
  const line = (tag = '') => {
    const o = sim.outputs;
    console.log(
      `${f(sim.time, 1, 6)} N1 ${f(o.n1 * 100, 1, 5)} N2 ${f(o.n2 * 100, 1, 5)} EGT ${f(o.egt, 0, 5)} Wf ${f(o.fuelFlow * 3600, 0, 5)} F ${f(o.thrust / 1e3, 1, 6)} smB ${f(o.boosterMargin * 100, 0, 4)} smC ${f(o.hpcMargin * 100, 0, 4)} duct ${f(o.ductPressure / 1e5, 2, 5)} oil ${f(o.oilPressure / 1e5, 1, 4)} lim ${sim.fuelLimit.padEnd(6)} vbv ${f(o.vbv, 2, 4)} lit ${o.lit} run ${o.running} sv ${o.startValve} ${tag}`,
    );
  };
  const run = (secs: number, every = 1, until?: () => boolean) => {
    let next = sim.time;
    const end = sim.time + secs;
    while (sim.time < end - 1e-6) {
      sim.step(0.05);
      if (sim.time >= next - 1e-6) {
        line();
        next += every;
      }
      for (const e of sim.drainEvents()) if (e.kind === 'message') console.log('   >>', e.text);
      if (until && until()) break;
    }
  };
  sim.setInput('battery', 1);
  sim.setInput('fuelPumps', 1);
  sim.setInput('apuBleed', 1);
  run(2, 1);
  sim.setInput('startSwitch', 1);
  run(60, 1, () => sim.outputs.n2 > 0.22);
  sim.setInput('startLever', 1);
  run(60, 1, () => sim.outputs.running > 0.5 && Math.abs(sim.outputs.n2 - 0.6) < 0.005);
  run(10, 2);
  sim.setInput('apuBleed', 0);
  sim.setInput('generator', 1);
  run(5, 1);
  console.log('--- slam to take-off');
  sim.setInput('throttle', 1);
  run(14, 0.5);
  console.log('--- chop to idle');
  sim.setInput('throttle', 0);
  run(20, 0.5);
  console.log('--- reverse');
  sim.setInput('reverse', 1);
  run(14, 1);
  sim.setInput('reverse', 0);
  run(12, 1);
  console.log('--- cutoff');
  sim.setInput('startLever', 0);
  run(80, 4, () => sim.outputs.n2 < 0.02);
});
