import { test } from 'vitest';
import { RadialSim } from '../src/engines/radial/sim';
import { CR_OF, STROKE_OF, TDC_OFFSET, V_CLEAR } from '../src/engines/radial/params';

/**
 * Prints operating points of the radial model, for calibration against
 * published R-985 figures: take-off 450 hp at 2300 rpm and 36.5 inHg, maximum
 * continuous 2200 rpm and 33.5 inHg, 2100 rpm static on the fine pitch stop
 * with the manifold at field pressure, a magneto drop of 50 to 75 rpm at 1750.
 * Run everything with `npm run sim:report`, or one section with
 * `npm run sim:report -- -t radial`.
 */

const f = (v: number, d = 0, w = 7) => v.toFixed(d).padStart(w);
const INHG = 3386.39;

function run(sim: RadialSim, seconds: number, log = false): void {
  const n = Math.ceil(seconds / 0.01);
  for (let i = 0; i < n; i++) {
    sim.step(0.01);
    for (const e of sim.drainEvents()) if (log && e.kind === 'message') console.log(`   [${sim.time.toFixed(1)}s] ${(e as { text: string }).text}`);
  }
}

function line(sim: RadialSim, tag = ''): string {
  const o = sim.outputs;
  return (
    `${tag.padEnd(16)} rpm${f(o.rpm, 0, 5)} MAP${f(o.map / INHG, 1, 5)}inHg P${f(o.power / 745.7, 0, 5)}hp Tq${f(o.torque, 0, 5)}Nm ` +
    `thrust${f(o.thrust, 0, 6)}N pitch${f(o.pitch, 1, 5)} FF${f((o.fuelFlow / 0.72) * 3600, 0, 4)}L/h phi${f(o.phi, 2, 5)} blower${f(o.blowerPower / 745.7, 0, 4)}hp chg${f(o.chargeTemp, 0, 4)}C ` +
    `EGT${f(o.egtMax, 0, 4)}C CHT${f(o.chtMax, 0, 4)}C oilT${f(o.oilTemp, 0, 4)}C oilP${f(o.oilPressure / 6894.76, 0, 4)}psi fire${f(o.fireRate, 2, 5)} knock${f(o.knock, 2, 5)} imep${f(o.imep / 1e5, 1, 5)}bar`
  );
}

function balance(sim: RadialSim, tag: string): void {
  const o = sim.outputs;
  const fuelP = o.fuelFlow * 43.5e6;
  const qw = sim.cyl.reduce((a, c) => a + c.qWall, 0);
  const c = sim.cyl[0];
  console.log(
    `   ${tag}: fuel ${(fuelP / 1e3).toFixed(0)} kW, walls ${(qw / 1e3).toFixed(0)} kW, brake ${(o.power / 1e3).toFixed(0)} kW (${((o.power / fuelP) * 100).toFixed(0)}%), ` +
      `air ${(o.airFlow * 1e3).toFixed(0)} g/s, peakP ${(c.peakPLast / 1e5).toFixed(1)} bar, burn ${((c.burnDur * 180) / Math.PI).toFixed(0)}deg, ` +
      `knock margin ${sim.cyl.map((x) => x.knockMargin.toFixed(2)).join('/')}, fric ${sim.frictionTorque.toFixed(0)}Nm blowerPR ${o.blowerRatio.toFixed(2)}`,
  );
}

/** Set up for a start the way the manual says, then crank with the booster coil. */
function start(sim: RadialSim, primes = 4, log = true): number {
  sim.setInput('master', 1);
  sim.setInput('fuelValve', 1);
  sim.setInput('mixture', 2);
  sim.setInput('throttle', 0.08);
  sim.setInput('prop', 0);
  sim.setInput('generator', 1);
  for (let i = 0; i < 10; i++) {
    sim.trigger('wobble');
    run(sim, 0.4);
  }
  for (let i = 0; i < primes; i++) {
    sim.trigger('prime');
    run(sim, 0.5);
  }
  sim.setInput('ignition', 3);
  sim.setInput('starter', 2);
  let t = 0;
  let started = -1;
  let maxCrank = 0;
  while (t < 20) {
    sim.step(0.01);
    t += 0.01;
    for (const e of sim.drainEvents()) if (e.kind === 'message' && log) console.log(`   [${t.toFixed(1)}s] ${(e as { text: string }).text}`);
    if (sim.outputs.starter) maxCrank = Math.max(maxCrank, sim.outputs.rpm);
    // release the starter and the booster as soon as it fires and runs on its own
    if (sim.outputs.rpm > 220 && sim.outputs.fireRate > 0.3) {
      started = t;
      break;
    }
  }
  sim.setInput('starter', 0);
  if (log) console.log(`   primes=${primes} cranking rpm≈${maxCrank.toFixed(0)}  started after ${started.toFixed(2)} s  bowl ${sim.bowl.toFixed(2)} fuelP ${(sim.fuelPressure / 6894.76).toFixed(1)} psi`);
  return started;
}

function warmEngine(oat = 15): RadialSim {
  const sim = new RadialSim();
  sim.setInput('oat', oat);
  sim.setInput('warmup', 30);
  sim.setInput('standHours', 0);
  start(sim, oat < -5 ? 8 : 4, false);
  sim.setInput('throttle', 0.12);
  run(sim, 6);
  sim.setInput('prop', 1);
  run(sim, 60);
  return sim;
}

test('radial: geometry', () => {
  console.log('\n── articulated rods ──');
  console.log('   TDC offset deg ', TDC_OFFSET.map((x) => x.toFixed(2)).join(' '));
  console.log('   stroke mm      ', STROKE_OF.map((x) => (x * 1000).toFixed(2)).join(' '));
  console.log('   compression    ', CR_OF.map((x) => x.toFixed(2)).join(' '));
  console.log('   clearance volume', (V_CLEAR * 1e6).toFixed(0), 'cm3');
});

test('radial: start and idle', () => {
  console.log('\n── cold start, 15 °C ──');
  const sim = new RadialSim();
  sim.setInput('warmup', 5);
  start(sim, 4);
  for (const thr of [0, 0.05, 0.1]) {
    sim.setInput('throttle', thr);
    run(sim, 8, true);
    console.log(line(sim, `thr ${thr}`));
  }
  sim.setInput('prop', 1);
  run(sim, 5);
  console.log(line(sim, 'prop increase'));
});

test('radial: power points', () => {
  console.log('\n── warm engine, sea level, static ──');
  const sim = warmEngine();
  console.log(line(sim, 'warm 1000?'));
  for (const thr of [0.15, 0.3, 0.45, 0.6, 0.8, 1]) {
    sim.setInput('throttle', thr);
    run(sim, 8);
    console.log(line(sim, `thr ${thr}`));
  }
  balance(sim, 'full throttle');
  // field-pressure check: manifold at the outside pressure, on the fine pitch stop
  for (let k = 0; k < 40; k++) {
    const err = sim.amb.p - sim.outputs.map;
    if (Math.abs(err) < 200) break;
    sim.setInput('throttle', Math.max(0, Math.min(1, sim.inputs.throttle + err / 2e5)));
    run(sim, 1.5);
  }
  run(sim, 4);
  console.log(line(sim, 'MAP = field'));
  sim.setInput('throttle', 1);
  run(sim, 30);
  console.log(line(sim, 'full, 30 s more'));
  balance(sim, 'full rich 30 s');
  sim.setInput('mixture', 1);
  for (let k = 0; k < 4; k++) {
    run(sim, 5);
    console.log(line(sim, `AUTO LEAN +${5 * k + 5}s`));
  }
  balance(sim, 'auto lean');
  sim.setInput('mixture', 2);
  sim.setInput('throttle', 0.4);
  run(sim, 6);
  sim.setInput('throttle', 0.12);
  run(sim, 8);
  console.log(line(sim, 'back to idle'));
});

/** Throttle to a manifold pressure, letting the governor hold the speed. */
function toMap(sim: RadialSim, inHg: number): void {
  for (let k = 0; k < 40; k++) {
    const err = inHg * INHG - sim.outputs.map;
    if (Math.abs(err) < 150) break;
    sim.setInput('throttle', Math.max(0, Math.min(1, sim.inputs.throttle + err / 2e5)));
    run(sim, 1.5);
  }
  run(sim, 4);
}

test('radial: cruise, weather and mixture', () => {
  console.log('\n── cruise and weather ──');
  let sim = warmEngine();
  sim.setInput('throttle', 0.6);
  run(sim, 4);
  // cruise is flown, not run on the ground: give it a slipstream
  sim.setInput('airspeed', 52);
  sim.setInput('cowlFlaps', 0);
  sim.setInput('prop', (2000 - 1600) / 700);
  toMap(sim, 29.7);
  run(sim, 30);
  console.log(line(sim, '2000/29.7 RICH'));
  sim.setInput('mixture', 1);
  run(sim, 30);
  console.log(line(sim, '2000/29.7 LEAN'));
  balance(sim, 'cruise lean');
  sim.setInput('prop', (2200 - 1600) / 700);
  sim.setInput('mixture', 2);
  toMap(sim, 33.5);
  run(sim, 30);
  console.log(line(sim, '2200/33.5 RICH'));
  balance(sim, 'max continuous');
  for (const oat of [-25, -5, 35]) {
    sim = warmEngine(oat);
    sim.setInput('throttle', 1);
    run(sim, 10);
    console.log(line(sim, `full, ${oat} °C`));
    balance(sim, `${oat} °C`);
  }
  console.log('\n── idle checks ──');
  sim = warmEngine();
  sim.setInput('throttle', 0);
  run(sim, 10);
  console.log(line(sim, 'idle stop'));
  const idle = sim.outputs.rpm;
  sim.setInput('mixture', 0);
  let peak = idle;
  for (let i = 0; i < 300 && sim.outputs.rpm > 100; i++) {
    run(sim, 0.02);
    peak = Math.max(peak, sim.outputs.rpm);
  }
  console.log(`   mixture to cut-off at idle: rise ${(peak - idle).toFixed(0)} rpm before it dies`);
  sim = warmEngine();
  for (let k = 0; k < 20; k++) {
    const err = 600 - sim.outputs.rpm;
    if (Math.abs(err) < 15) break;
    sim.setInput('throttle', Math.max(0, Math.min(1, sim.inputs.throttle + err / 12000)));
    run(sim, 1.5);
  }
  sim.setInput('ignition', 0);
  run(sim, 0.6);
  console.log(`   dead-cut at 600 rpm: fire rate ${sim.outputs.fireRate.toFixed(2)} rpm ${sim.outputs.rpm.toFixed(0)}`);
  sim.setInput('ignition', 3);
  run(sim, 3);
  console.log(`   back on BOTH: rpm ${sim.outputs.rpm.toFixed(0)} fire ${sim.outputs.fireRate.toFixed(2)}`);
});

test('radial: magneto drop', () => {
  console.log('\n── magneto check at 1750 rpm ──');
  const sim = warmEngine();
  for (let k = 0; k < 30; k++) {
    const err = 1750 - sim.outputs.rpm;
    if (Math.abs(err) < 15) break;
    sim.setInput('throttle', Math.max(0, Math.min(1, sim.inputs.throttle + err / 12000)));
    run(sim, 1.5);
  }
  run(sim, 3);
  const both = sim.outputs.rpm;
  for (const [pos, name] of [
    [1, 'R'],
    [2, 'L'],
  ] as const) {
    sim.setInput('ignition', pos);
    run(sim, 5);
    console.log(`   on ${name}: ${sim.outputs.rpm.toFixed(0)} rpm, drop ${(both - sim.outputs.rpm).toFixed(0)}`);
    sim.setInput('ignition', 3);
    run(sim, 4);
  }
});

test('radial: hydraulic lock', () => {
  console.log('\n── oil in the lower cylinders ──');
  for (const hours of [12, 24, 36, 48, 72]) {
    const sim = new RadialSim();
    sim.setInput('standHours', hours);
    run(sim, 0.1);
    let turns = 0;
    for (let k = 0; k < 6 && !sim.handBlocked; k++) {
      sim.trigger('pullThrough');
      run(sim, 4);
      turns = sim.handRevs;
    }
    const msgs = sim.drainEvents().filter((e) => e.kind === 'message').map((e) => (e as { text: string }).text);
    console.log(`   stood ${hours} h: oil in 5 ${(sim.cyl[4].oil * 1e6).toFixed(0)} ml (${((sim.cyl[4].oil / V_CLEAR) * 100).toFixed(0)} % of clearance), turned ${turns.toFixed(2)} rev, blocked ${sim.handBlocked}`);
    for (const m of msgs) console.log('      ', m);
  }
  const sim = new RadialSim();
  sim.setFault('hydraulicLock', true);
  run(sim, 0.1);
  start(sim, 4, true);
  run(sim, 3, true);
  console.log(`   started on a locked engine: rpm ${sim.outputs.rpm.toFixed(0)} bent ${sim.cyl.map((c) => (c.bent ? 1 : 0)).join('')} locked ${sim.outputs.locked}`);
});
