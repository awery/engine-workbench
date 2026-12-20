import { test } from 'vitest';
import { BLEED_CLOSES, DESIGN, HEALTHY, SIZING, chokeFlow, netPower, solveCycle, speedLinePR, staticInlet, steadyFuel, surgeFlow, surgeMargin, surgePR } from '../src/engines/turbojet/cycle';
import { TurbojetSim, fuelSchedules } from '../src/engines/turbojet/sim';

/**
 * Prints operating points of the turbojet cycle, for calibration.
 * `npm run sim:report -- -t turbojet`
 */
const f = (v: number, d = 0, w = 7) => v.toFixed(d).padStart(w);

test('turbojet running line', () => {
  console.log('sizing', JSON.stringify(SIZING, (_, v) => (typeof v === 'number' ? Number(v.toPrecision(5)) : v)));
  console.log('   N%   fuel g/s  W kg/s    PR  PRsurge margin%   T3    T4    T5(C)  thrust   far    etaC  ratio(Wf/P3 e-7)');
  for (const bleedMode of ['auto', 'closed'] as const) {
    console.log(`-- bleed ${bleedMode}`);
    for (let n = 0.2; n <= 1.041; n += 0.05) {
      const map = { ...HEALTHY, bleed: bleedMode === 'auto' && n < BLEED_CLOSES };
      const sp = steadyFuel(n, staticInlet(map));
      if (!sp) {
        console.log(`${f(n * 100, 0, 5)}   no steady point`);
        continue;
      }
      const s = sp.state;
      console.log(
        `${f(n * 100, 0, 5)} ${f(sp.fuel * 1e3, 1, 9)} ${f(s.W2, 2)} ${f(s.PR, 3)} ${f(s.PRsurge, 3, 8)} ${f(surgeMargin(s) * 100, 1)} ${f(s.T3, 0, 6)} ${f(s.T4, 0, 5)} ${f(s.T5 - 273.15, 0, 7)} ${f(s.thrust, 0, 7)} ${f(s.far, 4)} ${f(s.etaC, 3)} ${f((sp.fuel / s.P3) * 1e7, 2, 8)}`,
      );
    }
  }
  console.log('-- cranking, unlit');
  for (const n of [0.05, 0.1, 0.15, 0.2, 0.25, 0.3]) {
    const s = solveCycle({ ...staticInlet({ ...HEALTHY, bleed: true }), n, fuel: 0, lit: false });
    console.log(`${f(n * 100, 0, 5)} W ${f(s.W2, 2)} PR ${f(s.PR, 4)} net power ${f(netPower(s, n) / 1e3, 2)} kW, torque ${f(netPower(s, n) / (n * DESIGN.rpm * Math.PI / 30), 1)} N m`);
  }
});



function trace(sim: TurbojetSim, seconds: number, every: number, label = ''): void {
  const steps = Math.round(seconds / 0.01);
  const each = Math.round(every / 0.01);
  for (let k = 0; k < steps; k++) {
    sim.step(0.01);
    for (const e of sim.drainEvents()) {
      if (e.kind === 'message') console.log(`      [${sim.time.toFixed(1)}] ${(e as { level: string }).level}: ${(e as { text: string }).text}`);
      else if (e.kind !== 'surge' || sim.surgeCount % 10 === 1) console.log(`      [${sim.time.toFixed(2)}] <${e.kind}>`);
    }
    if ((k + 1) % each === 0) {
      const o = sim.outputs;
      console.log(
        `${label} t ${f(sim.time, 1, 6)} N ${f(o.n * 100, 1, 6)}% fuel ${f(o.fuelFlow * 1e3, 1, 6)} g/s (${sim.fuelLimit.padEnd(7)}) W ${f(o.airFlow, 2, 6)} PR ${f(o.pr, 2, 5)} sm ${f(o.surgeMargin * 100, 0, 3)}% TET ${f(o.tet, 0, 5)} EGT ${f(o.egt, 0, 4)} F ${f(o.thrust, 0, 6)} N oil ${f(o.oilPressure / 1e5, 1, 4)} bar ${f(o.oilTemp, 0, 3)}C V ${f(o.volts, 1, 5)} A ${f(o.amps, 0, 5)} ${o.lit ? 'LIT' : '   '} ${o.starter ? 'ST' : '  '} ${o.bleed ? 'BL' : '  '} blade ${f(sim.Tblade - 273, 0, 4)}`,
      );
    }
  }
}

test('turbojet schedules', () => {
  const s = fuelSchedules();
  console.log('   N%   acc(e-7)  dec(e-7)  steady g/s');
  for (let k = 0; k < s.n.length; k += 2) console.log(`${f(s.n[k] * 100, 1, 6)} ${f(s.acc[k] * 1e7, 2, 9)} ${f(s.dec[k] * 1e7, 2, 9)} ${f(s.steady[k] * 1e3, 1, 9)}`);
});

test('turbojet start and run', () => {
  const sim = new TurbojetSim();
  sim.setInput('master', 1);
  sim.setInput('lpPump', 1);
  trace(sim, 2, 2, 'pre ');
  sim.setInput('starter', 2);
  for (let k = 0; k < 4000 && sim.outputs.n < 0.12; k++) sim.step(0.01);
  sim.drainEvents();
  console.log(`reached 12 % at t=${sim.time.toFixed(1)}`);
  sim.setInput('hpCock', 1);
  trace(sim, 40, 2, 'strt');
  sim.setInput('generator', 1);
  console.log('-- slam to full');
  sim.setInput('throttle', 1);
  trace(sim, 12, 1, 'acc ');
  trace(sim, 20, 10, 'full');
  console.log('-- chop to idle');
  sim.setInput('throttle', 0);
  trace(sim, 12, 1, 'dec ');
  console.log('-- direct: slam to full');
  sim.setInput('fuelControl', 1);
  trace(sim, 3, 1, 'dir ');
  sim.setInput('throttle', 1);
  trace(sim, 6, 0.5, 'dslm');
  sim.setInput('throttle', 0.2);
  trace(sim, 6, 1, 'drec');
  console.log('-- shut down');
  sim.setInput('throttle', 0);
  sim.setInput('fuelControl', 0);
  trace(sim, 8, 4, 'idle');
  sim.setInput('hpCock', 0);
  trace(sim, 60, 5, 'rund');
});

test('turbojet windmill', () => {
  for (const [v, alt] of [[100, 0], [150, 3000], [200, 6000], [250, 9000]] as const) {
    const sim = new TurbojetSim();
    sim.setInput('airspeed', v);
    sim.setInput('altitude', alt);
    for (let k = 0; k < 6000; k++) sim.step(0.01);
    const o = sim.outputs;
    console.log(`v ${v} m/s at ${alt} m: windmills at ${(o.n * 100).toFixed(1)} %, W ${o.airFlow.toFixed(2)} kg/s, PR ${o.pr.toFixed(3)}, drag ${o.thrust.toFixed(0)} N, p3 ${(o.p3 / 1e5).toFixed(2)} bar`);
  }
});

test('turbojet unassisted acceleration', () => {
  const s = fuelSchedules();
  const at = (x: number, ys: number[]) => {
    const k = Math.min(s.n.length - 2, Math.max(0, Math.floor((x - s.n[0]) / 0.025)));
    const f = (x - s.n[k]) / 0.025;
    return ys[k] + (ys[k + 1] - ys[k]) * f;
  };
  console.log('   N%   acc fuel g/s   T4    T5(C)   net torque N m   margin%');
  for (let n = 0.08; n <= 0.42; n += 0.02) {
    const base = staticInlet({ ...HEALTHY, bleed: true });
    let c = solveCycle({ ...base, n, fuel: 0.02, lit: true });
    let fuel = 0.02;
    for (let k = 0; k < 6; k++) {
      fuel = Math.max(0.012, at(n, s.acc) * c.P3);
      c = solveCycle({ ...base, n, fuel, lit: true });
    }
    console.log(`${f(n * 100, 0, 5)} ${f(fuel * 1e3, 1, 10)} ${f(c.T4, 0, 8)} ${f(c.T5 - 273.15, 0, 7)} ${f(netPower(c, n) / (n * DESIGN.rpm * Math.PI / 30), 1, 12)} ${f(surgeMargin(c) * 100, 0, 10)}`);
  }
});

test('turbojet weak battery', () => {
  const sim = new TurbojetSim();
  sim.setFault('weakBattery', true);
  sim.setInput('master', 1);
  sim.setInput('lpPump', 1);
  trace(sim, 2, 2, 'pre ');
  sim.setInput('starter', 2);
  for (let k = 0; k < 4000 && sim.outputs.n < 0.1; k++) sim.step(0.01);
  sim.setInput('hpCock', 1);
  trace(sim, 60, 2, 'weak');
});

test('turbojet map', () => {
  for (const bleed of [false, true]) {
    const c = { bleed, wear: 0, distortion: 0 };
    console.log(`surge line, bleed ${bleed}`);
    for (let n = 0.2; n <= 1.101; n += 0.1) console.log(`  n ${n.toFixed(2)}  w ${surgeFlow(n, c).toFixed(3)}  PR ${surgePR(n, c).toFixed(3)}  choke ${chokeFlow(n, c).toFixed(3)} PRchoke ${speedLinePR(n, chokeFlow(n, c), c).toFixed(3)}`);
  }
  console.log('running line');
  for (let n = 0.2; n <= 1.051; n += 0.05) {
    const p = steadyFuel(n, staticInlet({ bleed: n < BLEED_CLOSES, wear: 0, distortion: 0 }));
    if (p) console.log(`  n ${n.toFixed(2)}  w ${p.state.wCorr.toFixed(3)}  PR ${p.state.PR.toFixed(3)}  surge ${p.state.PRsurge.toFixed(3)}`);
    else console.log(`  n ${n.toFixed(2)}  none`);
  }
});
