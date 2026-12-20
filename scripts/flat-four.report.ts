import { test } from 'vitest';
import { FlatFourSim } from '../src/engines/flat-four/sim';
import { propellerSteady } from '../src/engines/flat-four/propeller';
import { DEG } from '../src/core/mathx';

/**
 * Prints operating points of the flat-four model, for calibration against
 * published figures. Run everything with `npm run sim:report`, or one section
 * with `npm run sim:report -- -t sweep`.
 */

const f = (v: number, d = 0, w = 7) => v.toFixed(d).padStart(w);

function run(sim: FlatFourSim, seconds: number, log = false): void {
  const n = Math.ceil(seconds / 0.01);
  for (let i = 0; i < n; i++) {
    sim.step(0.01);
    for (const e of sim.drainEvents()) if (log && e.kind === 'message') console.log(`   [${sim.time.toFixed(1)}s] ${(e as any).text}`);
  }
}

function line(sim: FlatFourSim, tag = ''): string {
  const o = sim.outputs;
  return (
    `${tag.padEnd(14)} rpm${f(o.rpm, 0, 5)} MAP${f(o.map / 3386.39, 1, 5)}inHg P${f(o.power / 745.7, 1, 6)}hp Tq${f(o.torque, 0, 4)}Nm ` +
    `thrust${f(o.thrust, 0, 5)}N pitch${f(o.pitch, 1, 5)} FF${f((o.fuelFlow / 0.72) * 3600, 1, 5)}L/h phi${f(o.phi, 2, 5)} ` +
    `EGT${f(o.egtMax, 0, 4)}C CHT${f(o.chtMax, 0, 4)}C oilT${f(o.oilTemp, 0, 4)}C oilP${f(o.oilPressure / 6894.76, 0, 4)}psi fire${f(o.fireRate, 2, 5)} imep${f(o.imep / 1e5, 1, 5)}bar`
  );
}

function balance(sim: FlatFourSim, tag: string): void {
  const o = sim.outputs;
  const fuelP = o.fuelFlow * 43.5e6;
  const qw = sim.cyl.reduce((a, c) => a + c.qWall, 0);
  const ind = o.imep * 5.92e-3 * (o.rpm / 120);
  const c = sim.cyl[0];
  console.log(
    `   ${tag}: fuel ${(fuelP / 1e3).toFixed(0)} kW, indicated(net) ${(ind / 1e3).toFixed(1)} kW (${((ind / fuelP) * 100).toFixed(0)}%), walls ${(qw / 1e3).toFixed(1)} kW (${((qw / fuelP) * 100).toFixed(0)}%), ` +
      `brake ${(o.power / 1e3).toFixed(1)} kW, air ${(o.airFlow * 1e3).toFixed(1)} g/s, residual ${c.trBurned[299].toFixed(2)}, peakP ${(c.peakPLast / 1e5).toFixed(1)} bar, burn ${(c.burnDur / DEG).toFixed(0)}deg, knock margin ${sim.cyl.map((x) => x.knockMargin.toFixed(2)).join('/')}, Tivc ${c.trT[299].toFixed(0)}K fric ${sim.frictionTorque.toFixed(0)}Nm`,
  );
}

function start(sim: FlatFourSim, primes = 3, log = true, trace = false): number {
  sim.setInput('master', 1);
  sim.setInput('fuelValve', 1);
  sim.setInput('fuelPump', 1);
  sim.setInput('mixture', 1);
  sim.setInput('throttle', 0.08);
  sim.setInput('alternator', 1);
  for (let i = 0; i < primes; i++) sim.trigger('prime');
  run(sim, 1);
  sim.setInput('ignition', 4);
  let t = 0;
  let started = -1;
  let maxCrank = 0;
  let nextTrace = 0.5;
  while (t < 25) {
    sim.step(0.01);
    t += 0.01;
    for (const e of sim.drainEvents()) if (e.kind === 'message' && log) console.log(`   [${t.toFixed(1)}s] ${(e as any).text}`);
    if (sim.outputs.starter) maxCrank = Math.max(maxCrank, sim.outputs.rpm);
    if (trace && t >= nextTrace) {
      nextTrace += 1;
      console.log(`      t=${t.toFixed(1)} rpm ${sim.outputs.rpm.toFixed(0)} air ${(sim.airFlow * 1e3).toFixed(1)} g/s MAP ${(sim.pMan / 1e3).toFixed(0)} kPa phi ${sim.cyl.map((c) => c.lastPhi.toFixed(2)).join(' ')} film ${(sim.film * 1e3).toFixed(2)} g manFuel ${(sim.manFuel * 1e3).toFixed(2)} g volts ${sim.busVolts.toFixed(1)}`);
    }
    if (sim.outputs.rpm > 500) {
      started = t;
      break;
    }
  }
  sim.setInput('ignition', 3);
  if (log) console.log(`   primes=${primes} cranking rpm≈${maxCrank.toFixed(0)}  started after ${started.toFixed(2)} s`);
  return started;
}

function warmEngine(): FlatFourSim {
  const sim = new FlatFourSim();
  sim.setInput('warmup', 20);
  start(sim, 3, false);
  sim.setInput('fuelPump', 0);
  sim.setInput('throttle', 0.25);
  run(sim, 25);
  return sim;
}

test('prop', () => {
  console.log('\n── propeller alone (sea level) ──');
  for (const beta of [6, 10, 14, 18, 24, 30]) {
    const r = propellerSteady(2700 * 0.10472, 0, beta * DEG, 1.225);
    console.log(`static 2700rpm pitch ${beta}: T=${r.thrust.toFixed(0)} N  Q=${r.torque.toFixed(0)} Nm  P=${((r.torque * 2700 * 0.10472) / 745.7).toFixed(0)} hp  vi=${r.induced.toFixed(1)} stalled=${r.stalled.toFixed(2)}`);
  }
  for (const V of [0, 30, 50, 70]) {
    const r = propellerSteady(2400 * 0.10472, V, 22 * DEG, 1.225);
    const P = r.torque * 2400 * 0.10472;
    console.log(`2400rpm pitch 22 V=${V}: T=${r.thrust.toFixed(0)} N  P=${(P / 745.7).toFixed(0)} hp eff=${((r.thrust * V) / P).toFixed(2)}`);
  }
});

test('start', () => {
  console.log('\n── cold start, 3 primes ──');
  const sim = new FlatFourSim();
  sim.setInput('warmup', 20);
  start(sim, 3, true, true);
  run(sim, 4);
  console.log(line(sim, 'after start'));
  sim.setInput('throttle', 0);
  sim.setInput('fuelPump', 0);
  run(sim, 30);
  console.log(line(sim, 'idle'));
  run(sim, 40);
  console.log(line(sim, 'idle warm'));
  balance(sim, 'idle');
  console.log('\n── shutdown with mixture ──');
  sim.setInput('mixture', 0);
  let t = 0;
  while (sim.outputs.rpm > 5 && t < 20) {
    sim.step(0.01);
    t += 0.01;
    for (const e of sim.drainEvents()) if (e.kind === 'message') console.log(`   [${t.toFixed(1)}s] ${(e as any).text}`);
  }
  console.log(`   stopped after ${t.toFixed(1)} s`);
});

test('sweep', () => {
  console.log('\n── throttle sweep (prop lever full forward) ──');
  const sim = warmEngine();
  const t0 = performance.now();
  const s0 = sim.time;
  for (const thr of [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0]) {
    sim.setInput('throttle', thr);
    run(sim, 16);
    console.log(line(sim, `thr ${thr.toFixed(2)}`));
    if (thr === 0 || thr === 1) balance(sim, thr === 0 ? 'idle' : 'full power');
  }
  const wall = (performance.now() - t0) / 1000;
  console.log(`   ${(sim.time - s0).toFixed(0)} s simulated in ${wall.toFixed(1)} s  (${((wall / (sim.time - s0)) * 100).toFixed(1)} % of real time)`);
  console.log(`   CHTs ${sim.cyl.map((x) => (x.Th - 273.15).toFixed(0)).join(' ')}  EGTs ${sim.cyl.map((x) => (x.Tegt - 273.15).toFixed(0)).join(' ')}`);
});

test('mixture', () => {
  console.log('\n── mixture sweep at full throttle ──');
  const sim = warmEngine();
  sim.setInput('throttle', 1);
  run(sim, 15);
  for (const mix of [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2]) {
    sim.setInput('mixture', mix);
    run(sim, 12);
    console.log(line(sim, `mix ${mix.toFixed(2)}`) + ` knock ${sim.cyl[2].knockMargin.toFixed(2)}`);
  }
  console.log('\n── altitude, full throttle, full rich then leaned ──');
  sim.setInput('mixture', 1);
  for (const alt of [0, 1500, 3000]) {
    sim.setInput('altitude', alt);
    run(sim, 12);
    console.log(line(sim, `alt ${alt}`));
  }
  sim.setInput('mixture', 0.6);
  run(sim, 12);
  console.log(line(sim, 'alt 3000 lean'));
});

test('checks', () => {
  const sim = warmEngine();
  console.log('\n── cruise: throttle 0.6, prop 2400, 55 m/s ──');
  sim.setInput('throttle', 0.6);
  sim.setInput('prop', (2400 - 1400) / 1300);
  sim.setInput('airspeed', 55);
  run(sim, 20);
  console.log(line(sim, 'cruise') + ` eff ${sim.outputs.propEff.toFixed(2)}`);
  sim.setInput('airspeed', 0);
  sim.setInput('prop', 1);

  console.log('\n── magneto check near 1800 rpm ──');
  sim.setInput('throttle', 0.27);
  run(sim, 20);
  console.log(line(sim, 'BOTH'));
  const both = sim.outputs.rpm;
  sim.setInput('ignition', 1);
  run(sim, 8);
  console.log(line(sim, 'R only') + `  drop ${(both - sim.outputs.rpm).toFixed(0)}`);
  sim.setInput('ignition', 3);
  run(sim, 5);
  sim.setInput('ignition', 2);
  run(sim, 8);
  console.log(line(sim, 'L only') + `  drop ${(both - sim.outputs.rpm).toFixed(0)}`);
  sim.setInput('ignition', 3);
  run(sim, 5);
  sim.setInput('carbHeat', 1);
  run(sim, 8);
  console.log(line(sim, 'carb heat') + `  drop ${(both - sim.outputs.rpm).toFixed(0)}`);
  sim.setInput('carbHeat', 0);
  run(sim, 5);
  sim.setInput('prop', 0);
  run(sim, 6);
  console.log(line(sim, 'prop pulled') + `  drop ${(both - sim.outputs.rpm).toFixed(0)}`);
  sim.setInput('prop', 1);
  run(sim, 6);

  console.log('\n── manual pitch at fixed throttle 0.5, static ──');
  sim.setInput('throttle', 0.5);
  sim.setInput('propManual', 1);
  for (const pitch of [2, 8, 14, 20, 26, 34, 42]) {
    sim.setInput('pitchManual', pitch);
    run(sim, 10, true);
    console.log(line(sim, `pitch ${pitch}`) + ` stall ${sim.outputs.bladeStall.toFixed(2)}`);
  }
  console.log('\n── manual pitch at idle throttle: can it stall? ──');
  sim.setInput('throttle', 0);
  for (const pitch of [14, 26, 36, 45]) {
    sim.setInput('pitchManual', pitch);
    run(sim, 10, true);
    console.log(line(sim, `pitch ${pitch}`));
  }
});

test('attempts', () => {
  console.log('\n── start attempts at 15 C ──');
  for (const n of [0, 1, 2, 3, 4, 5, 6, 8, 12]) {
    const s = new FlatFourSim();
    const t = start(s, n, false, n === 0);
    console.log(`   15 C, ${n} primes: ${t < 0 ? 'no start in 25 s' : 'started after ' + t.toFixed(1) + ' s'}  (volts while cranking ${s.busVolts.toFixed(1)})`);
  }
  for (const [oat, n] of [[-5, 3], [-5, 5], [30, 1], [30, 3]] as const) {
    const s = new FlatFourSim();
    s.setInput('oat', oat);
    s.reset();
    const t = start(s, n, false);
    console.log(`   ${oat} C, ${n} primes: ${t < 0 ? 'no start in 25 s' : 'started after ' + t.toFixed(1) + ' s'}`);
  }
});
