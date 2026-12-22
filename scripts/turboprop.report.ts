import { test } from 'vitest';
import { BladeElementPropeller } from '../src/engines/shared/propeller';
import { nearestLimit } from '../src/engines/turboprop/checklists';
import { BLEED_CLOSES, HEALTHY, OMEGA_PROP, SIZING, netPower, solveCycle, staticInlet, steadyFuel, surgeMargin } from '../src/engines/turboprop/cycle';
import { PROPELLER, TurbopropSim, fuelSchedules } from '../src/engines/turboprop/sim';

/**
 * Prints operating points of the turboprop, for calibration.
 * `npm run sim:report -- -t turboprop`
 */
const f = (v: number, d = 0, w = 7) => v.toFixed(d).padStart(w);
const DEG = Math.PI / 180;

test('turboprop running line', () => {
  console.log('sizing', JSON.stringify(SIZING, (_, v) => (typeof v === 'number' ? Number(v.toPrecision(5)) : v)));
  console.log('   Ng%  npt  fuel g/s  W kg/s   PR  margin%  T3   T4   ITT(C)  T5(C)  PT kW  Qpt N m  jet N');
  for (const npt of [1, 0.6, 0.3]) {
    console.log(`-- power turbine at ${npt * 100} %`);
    for (let n = 0.45; n <= 1.031; n += 0.05) {
      const sp = steadyFuel(n, staticInlet({ ...HEALTHY, bleed: n < BLEED_CLOSES }, npt));
      if (!sp) {
        console.log(`${f(n * 100, 0, 5)}   no steady point`);
        continue;
      }
      const s = sp.state;
      console.log(`${f(n * 100, 0, 5)} ${f(npt, 1, 4)} ${f(sp.fuel * 1e3, 1, 8)} ${f(s.W2, 2)} ${f(s.PR, 2, 5)} ${f(surgeMargin(s) * 100, 0)} ${f(s.T3, 0, 5)} ${f(s.T4, 0, 5)} ${f(s.T45 - 273.15, 0, 6)} ${f(s.T5 - 273.15, 0, 6)} ${f(s.powerPT / 1e3, 0, 6)} ${f(s.torquePT, 1, 8)} ${f(s.jetThrust, 0, 6)}`);
    }
  }
  console.log('-- cranking, unlit');
  for (const n of [0.05, 0.1, 0.15, 0.2, 0.3]) {
    const s = solveCycle({ ...staticInlet({ ...HEALTHY, bleed: true }, 0), n, fuel: 0, lit: false });
    console.log(`${f(n * 100, 0, 5)} W ${f(s.W2, 3)} PR ${f(s.PR, 4)} net ${f(netPower(s, n) / 1e3, 2)} kW  PT torque ${f(s.torquePT, 2)} N m`);
  }
});

test('turboprop schedules', () => {
  const s = fuelSchedules();
  console.log('   Ng%   acc(e-7)  dec(e-7)  steady g/s');
  for (let k = 0; k < s.n.length; k += 2) console.log(`${f(s.n[k] * 100, 1, 6)} ${f(s.acc[k] * 1e7, 2, 9)} ${f(s.dec[k] * 1e7, 2, 9)} ${f(s.steady[k] * 1e3, 1, 9)}`);
});

test('turboprop propeller', () => {
  const prop = new BladeElementPropeller(PROPELLER);
  console.log(`-- ${PROPELLER.blades} blades, ${PROPELLER.radius * 2} m, chord x${PROPELLER.chordScale}, static at ${f(OMEGA_PROP * 9.549, 0, 0)} rpm`);
  for (const b of [-15, -10, -5, 0, 5, 10, 14, 18, 22, 26, 30, 85]) {
    const r = prop.steady(OMEGA_PROP, 0, b * DEG, 1.225);
    console.log(`  beta ${f(b, 0, 4)}  T ${f(r.thrust, 0)} N  Q ${f(r.torque, 0)} N m  P ${f((r.torque * OMEGA_PROP) / 1e3, 0)} kW stall ${f(r.stalled, 2, 5)}`);
  }
  for (const V of [60, 100, 130]) {
    for (const b of [14, 25, 35, 45, 85]) {
      const r = prop.steady(OMEGA_PROP, V, b * DEG, 1.0);
      console.log(`  V ${V} beta ${f(b, 0, 3)}  T ${f(r.thrust, 0)} N  P ${f((r.torque * OMEGA_PROP) / 1e3, 0)} kW`);
    }
  }
  for (const b of [85, 20]) {
    for (const w of [0, 30, 100]) {
      const r = prop.steady(w, 90, b * DEG, 1.0);
      console.log(`  windmill V 90 beta ${b} omega ${w}: T ${f(r.thrust, 0)} Q ${f(r.torque, 0)}`);
    }
  }
});

function run(sim: TurbopropSim, seconds: number): void {
  for (let k = 0, n = Math.round(seconds / 0.01); k < n; k++) {
    sim.step(0.01);
    sim.drainEvents();
  }
}

function started(setup: (s: TurbopropSim) => void): TurbopropSim {
  const sim = new TurbopropSim();
  sim.setInput('warmup', 30);
  sim.setInput('master', 1);
  sim.setInput('boostPump', 1);
  run(sim, 1);
  sim.setInput('starter', 2);
  for (let k = 0; k < 2000 && sim.outputs.n < 0.13; k++) run(sim, 0.01);
  sim.setInput('condition', 1);
  for (let k = 0; k < 6000 && sim.outputs.n < 0.5; k++) run(sim, 0.01);
  sim.setInput('starter', 0);
  sim.setInput('generator', 1);
  sim.setInput('propLever', 1);
  setup(sim);
  run(sim, 30);
  return sim;
}

const row = (label: string, sim: TurbopropSim) => {
  const o = sim.outputs;
  const lim = nearestLimit(sim);
  console.log(
    `${label.padEnd(8)} Ng ${f(o.n * 100, 1, 5)}% Np ${f(o.propRpm, 0, 5)} pitch ${f(o.pitch, 1, 5)} Q ${f(o.torque, 0, 5)} P ${f(o.shp / 1e3, 0, 4)} kW ITT ${f(o.itt, 0, 4)} TET ${f(o.tet, 0, 5)} fuel ${f(o.fuelFlow * 3600, 0, 4)} kg/h W ${f(o.airFlow, 2, 5)} PR ${f(o.pr, 2, 5)} thrust ${f(o.thrust, 0, 6)} (jet ${f(o.jetThrust, 0, 4)}) nearest ${lim.which} ${f(lim.fraction * 100, 0, 4)}%`,
  );
};

test('turboprop power lever sweeps', () => {
  const cases: [string, number, number, number][] = [
    ['ISA, sea level, static', 15, 0, 0],
    ['40 °C, sea level, static', 40, 0, 0],
    ['-20 °C, sea level, static', -20, 0, 0],
    ['ISA, 3000 m, 90 m/s', 15, 3000, 90],
    ['ISA, 6000 m, 100 m/s', 15, 6000, 100],
  ];
  for (const [name, oat, alt, v] of cases) {
    console.log(`-- ${name}`);
    const sim = started((s) => {
      s.setInput('oat', oat);
      s.setInput('altitude', alt);
      s.setInput('airspeed', v);
    });
    row('idle', sim);
    for (const p of [0.4, 0.6, 0.8, 0.9, 0.95, 1]) {
      sim.setInput('power', p);
      run(sim, 15);
      row(`p ${p.toFixed(2)}`, sim);
    }
  }
  console.log('-- beta and reverse, ISA static');
  const sim = started(() => {});
  for (const p of [-0.1, -0.3, -0.5, -0.75, -1]) {
    sim.setInput('power', p);
    run(sim, 12);
    row(`p ${p.toFixed(2)}`, sim);
  }
});
