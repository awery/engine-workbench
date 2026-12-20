import { test } from 'vitest';
import { V8Sim } from '../src/engines/v8/sim';
import { FIRE_ANGLE, V_DISP_TOTAL, bankIntervals } from '../src/engines/v8/params';

/**
 * Prints operating points of the V8, for calibration.
 * `npm run sim:report -- -t v8`
 */
const f = (v: number, d = 0, w = 7) => v.toFixed(d).padStart(w);

function line(sim: V8Sim, label = ''): string {
  const o = sim.outputs;
  return (
    `${label.padEnd(14)} t ${f(sim.time, 1, 6)} rpm ${f(o.rpm, 0, 5)} map ${f(o.map / 1e3, 1, 5)} kPa thr ${f(o.plate * 100, 0, 3)}% tq ${f(o.torque, 0, 4)} dyno ${f(o.dynoTorque, 0, 4)} P ${f(o.power / 1e3, 1, 6)} kW` +
    ` air ${f(o.airFlow * 1e3, 1, 6)} g/s fuel ${f(o.fuelFlow * 1e3, 2, 6)} g/s lam ${f(o.lambda, 2, 5)} phi ${f(o.phi, 2, 5)} trim ${f(o.trimL * 100, 0, 3)}/${f(o.trimR * 100, 0, 3)} adv ${f(o.spark, 1, 5)} kr ${f(o.knockRetard, 1, 4)}` +
    ` fire ${f(o.fireRate, 2, 5)} Tc ${f(o.coolant, 0, 4)} To ${f(o.oilTemp, 0, 4)} op ${f(o.oilPressure / 1e5, 1, 4)} egt ${f(o.egtL, 0, 4)}/${f(o.egtR, 0, 4)} V ${f(o.volts, 1, 5)} imep ${f(o.imep / 1e5, 2, 6)}`
  );
}

function run(sim: V8Sim, seconds: number, every = 0, label = ''): void {
  const n = Math.round(seconds / 0.01);
  const each = every > 0 ? Math.round(every / 0.01) : 0;
  for (let k = 1; k <= n; k++) {
    sim.step(0.01);
    if (each && k % each === 0) console.log(line(sim, label));
  }
}

function start(sim: V8Sim, log = false): boolean {
  sim.setInput('ignition', 1);
  run(sim, 2.2);
  sim.setInput('ignition', 2);
  let t = 0;
  while (t < 10 && !sim.running) {
    run(sim, 0.1);
    t += 0.1;
    if (log) console.log(line(sim, 'crank'), 'phi', sim.cyl.map((c) => c.lastPhi.toFixed(2)).join(' '), 'res', sim.cyl.map((c) => c.residual.toFixed(2)).join(' '), 'fp', (sim.fuelPressure / 1e5).toFixed(1));
    if (sim.outputs.rpm > 450) break;
  }
  sim.setInput('ignition', 1);
  for (let k = 0; k < 15; k++) {
    run(sim, 0.1);
    if (log) console.log(line(sim, 'after start'), 'phi', sim.cyl.map((c) => c.lastPhi.toFixed(2)).join(' '));
  }
  return sim.running;
}

function warm(sim: V8Sim): void {
  sim.setInput('warmup', 30);
  for (let k = 0; k < 400 && sim.outputs.coolant < 88; k++) run(sim, 1);
  run(sim, 20);
  sim.setInput('warmup', 5);
}

test('v8 layout', () => {
  console.log('fire angle by cylinder', FIRE_ANGLE.join(' '));
  console.log('left bank exhaust intervals', bankIntervals(0).join(' '), ' right', bankIntervals(1).join(' '));
  console.log('displacement', (V_DISP_TOTAL * 1e3).toFixed(3), 'L');
});

test('v8 cold start and idle', () => {
  const sim = new V8Sim();
  const t0 = performance.now();
  console.log('started', start(sim, true));
  run(sim, 20, 2, 'cold idle');
  console.log('wall time for', sim.time.toFixed(1), 's:', ((performance.now() - t0) / 1e3).toFixed(2), 's');
  warm(sim);
  run(sim, 10, 2, 'warm idle');
  const c = sim.cyl;
  console.log('residual', c.map((x) => x.residual.toFixed(2)).join(' '), ' imep bar', c.map((x) => (x.imep / 1e5).toFixed(2)).join(' '));
  console.log('fuel L/h', ((sim.outputs.fuelFlow / 0.745) * 3600).toFixed(2), 'Th', c.map((x) => (x.Th - 273.15).toFixed(0)).join(' '));
});

test('v8 torque curve', () => {
  const sim = new V8Sim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 2);
  sim.setInput('holdRpm', 1500);
  sim.setInput('throttle', 1);
  const t0 = performance.now();
  const t1 = sim.time;
  for (const rpm of [1000, 1500, 2000, 2500, 3000, 3500, 4000, 4600, 5000, 5500, 5900, 6300, 6600]) {
    sim.setInput('holdRpm', rpm);
    run(sim, 5);
    const o = sim.outputs;
    const c = sim.cyl;
    const ve = (o.airFlow / ((V_DISP_TOTAL * rpm) / 120)) / sim.amb.rho;
    const bsfc = o.power > 1000 ? (o.fuelFlow * 3.6e9) / o.power : 0;
    console.log(
      line(sim, `WOT ${rpm}`) +
        ` VE ${f(ve, 3, 6)} bsfc ${f(bsfc, 0, 4)} pk ${f(Math.max(...c.map((x) => x.peakPLast)) / 1e5, 0, 4)} bar pEx ${f(sim.pEx[0] / 1e3, 0, 4)} km ${c.map((x) => x.knockMargin.toFixed(2)).join(' ')} res ${c.map((x) => x.residual.toFixed(3)).join(' ')}`,
    );
  }
  console.log('wall per sim second at speed', ((performance.now() - t0) / 1e3 / (sim.time - t1)).toFixed(3));
});

test('v8 part load', () => {
  const sim = new V8Sim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 2);
  for (const rpm of [1500, 2500, 4000]) {
    sim.setInput('holdRpm', rpm);
    for (const thr of [0.1, 0.2, 0.35, 0.5, 0.75]) {
      sim.setInput('throttle', thr);
      run(sim, 6);
      console.log(line(sim, `${rpm} thr ${thr}`));
    }
  }
  sim.setInput('throttle', 0);
  sim.setInput('dynoMode', 0);
  run(sim, 6, 1, 'back to idle');
  // free revving
  sim.setInput('throttle', 0.3);
  run(sim, 3, 0.5, 'free 30 %');
  sim.setInput('throttle', 1);
  run(sim, 3, 0.25, 'free WOT');
  sim.setInput('throttle', 0);
  run(sim, 6, 0.5, 'over-run');
});

test('v8 breathing map', () => {
  const sim = new V8Sim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 2);
  console.log('charge per cylinder as a fraction of pMan*Vd/(R*Tman), and the same fitted');
  for (const rpm of [500, 650, 800, 1000, 1500, 2500, 4000, 5500, 6500]) {
    sim.setInput('holdRpm', rpm);
    for (const thr of [0, 0.03, 0.07, 0.12, 0.2, 0.3, 0.45, 1]) {
      sim.setInput('throttle', thr);
      run(sim, 5);
      const o = sim.outputs;
      const charge = (o.airFlow * 15) / rpm;
      const ideal = (o.map * (V_DISP_TOTAL / 8)) / (287.05 * sim.Tman);
      console.log(`rpm ${f(rpm, 0, 5)} thr ${f(thr, 2, 5)} map ${f(o.map / 1e3, 1, 6)} air ${f(o.airFlow * 1e3, 1, 6)} charge mg ${f(charge * 1e6, 1, 6)} ve ${f(charge / ideal, 3, 6)} est ${f(sim.chargeEst * 1e6, 1, 6)} corr ${f(sim.mafCorr, 2, 5)} tq ${f(o.torque, 0, 5)} phi ${f(o.phi, 2, 5)} res ${f(sim.cyl[0].residual, 2, 5)} pex ${f(sim.pEx[0] / 1e3, 0, 4)}`);
    }
  }
});

test('v8 idle trace', () => {
  const sim = new V8Sim();
  const any = sim as unknown as { idleArea: number; idleI: number; idleSpark: number };
  start(sim);
  const row = (label: string) =>
    console.log(`${label.padEnd(8)} t ${f(sim.time, 2, 7)} rpm ${f(sim.outputs.rpm, 0, 5)} map ${f(sim.pMan / 1e3, 1, 5)} area ${f(any.idleArea * 1e6, 1, 6)} I ${f(any.idleI * 1e6, 1, 6)} adv ${f(sim.sparkAdv, 1, 5)} air ${f(sim.airFlow * 1e3, 1, 5)} corr ${f(sim.mafCorr, 2, 5)} tq ${f(sim.outputs.torque, 0, 4)} phi ${f(Math.min(...sim.cyl.map((c) => c.lastPhi)), 2, 5)}-${f(Math.max(...sim.cyl.map((c) => c.lastPhi)), 2, 4)} fire ${f(sim.outputs.fireRate, 2, 5)} Tc ${f(sim.outputs.coolant, 0, 3)}`);
  const span = (label: string, seconds: number, every: number) => {
    let lo = 1e9;
    let hi = 0;
    for (let t = 0; t < seconds; t += 0.05) {
      run(sim, 0.05);
      lo = Math.min(lo, sim.outputs.rpm);
      hi = Math.max(hi, sim.outputs.rpm);
      if (Math.abs((t / every) % 1) < 1e-6 || Math.abs((t / every) % 1 - 1) < 1e-6) row(label);
    }
    console.log(`   ${label}: rpm between ${lo.toFixed(0)} and ${hi.toFixed(0)}`);
  };
  span('cold', 15, 3);
  sim.setInput('warmup', 30);
  for (let k = 0; k < 160 && sim.running; k++) {
    run(sim, 0.5);
    if ((globalThis as unknown as { process: { env: Record<string, string> } }).process.env.V8_WARM) row('warming');
  }
  if (!sim.running) {
    console.log('ENGINE DIED', line(sim));
    return;
  }
  sim.setInput('warmup', 5);
  span('warm', 10, 2);
  console.log(line(sim, 'warm idle'), 'fuel L/h', ((sim.outputs.fuelFlow / 0.745) * 3600).toFixed(2));
  sim.setInput('throttle', 0.4);
  span('blip', 1, 0.5);
  sim.setInput('throttle', 0);
  const flags = () => console.log(`      dfco ${sim.dfco ? 1 : 0} limit ${sim.revLimit ? 1 : 0} cl ${sim.closedLoop ? 1 : 0} film mg ${(sim.cyl[0].film * 1e6).toFixed(1)} vap ${(sim.cyl[0].portVap * 1e6).toFixed(1)} res ${sim.cyl[0].residual.toFixed(2)} stft ${(sim.stft[0] * 100).toFixed(0)}`);
  for (let k = 0; k < 24; k++) {
    span('rel', 0.25, 0.25);
    flags();
  }
});

test('v8 idle onset', () => {
  const sim = new V8Sim();
  const any = sim as unknown as { idleArea: number; idleI: number; idleSpark: number; mapRate: number };
  start(sim);
  run(sim, 15);
  sim.setInput('warmup', 30);
  let t = 0;
  while (t < 80 && Math.abs(sim.outputs.rpm - sim.idleTarget) < 110) {
    run(sim, 0.05);
    t += 0.05;
  }
  console.log('deviation at', sim.time.toFixed(2), 'Tc', sim.outputs.coolant.toFixed(0), 'target', sim.idleTarget.toFixed(0));
  for (let k = 0; k < 70; k++) {
    run(sim, 0.05);
    console.log(
      `t ${f(sim.time, 2, 6)} rpm ${f(sim.omega * 9.5493, 0, 5)} map ${f(sim.pMan / 1e3, 1, 5)} area ${f(any.idleArea * 1e6, 1, 5)} I ${f(any.idleI * 1e6, 1, 5)} adv ${f(sim.sparkAdv, 1, 5)} air ${f(sim.airFlow * 1e3, 1, 5)} est ${f(sim.chargeEst * 1e6, 0, 4)} tq ${f(sim.outputs.torque, 0, 4)} phi ${f(Math.min(...sim.cyl.map((c) => c.lastPhi)), 2, 5)}-${f(Math.max(...sim.cyl.map((c) => c.lastPhi)), 2, 4)} res ${f(Math.max(...sim.cyl.map((c) => c.residual)), 2, 4)} imep ${f(sim.outputs.imep / 1e5, 2, 5)} cl ${sim.closedLoop ? 1 : 0} dfco ${sim.dfco ? 1 : 0} stft ${f(sim.stft[0] * 100, 0, 3)} V ${f(sim.busVolts, 1, 4)} fire ${f(sim.outputs.weakest, 2, 4)}`,
    );
  }
});

test('v8 spark scan', () => {
  const sim = new V8Sim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 2);
  for (const [rpm, thr] of [[1500, 1], [2500, 1], [4000, 1], [5900, 1], [2000, 0.15], [3000, 0.2], [700, 0.03]] as const) {
    sim.setInput('holdRpm', rpm);
    sim.setInput('throttle', thr);
    const out: string[] = [];
    for (const trim of [-12, -8, -4, 0, 4, 8, 12]) {
      sim.setInput('sparkTrim', trim);
      run(sim, 4);
      out.push(`${trim >= 0 ? '+' : ''}${trim}: adv ${sim.sparkAdv.toFixed(0)} tq ${sim.outputs.torque.toFixed(0)} km ${Math.max(...sim.cyl.map((c) => c.knockMargin)).toFixed(2)} kr ${sim.knockRetard.toFixed(0)}`);
    }
    sim.setInput('sparkTrim', 0);
    console.log(`rpm ${rpm} thr ${thr} map ${(sim.outputs.map / 1e3).toFixed(0)} | ${out.join(' | ')}`);
  }
});

test('v8 idle point', () => {
  const sim = new V8Sim();
  start(sim);
  sim.setInput('dynoMode', 2);
  sim.setInput('holdRpm', 2000);
  sim.setInput('throttle', 0.15);
  sim.setInput('warmup', 30);
  for (let k = 0; k < 400 && (sim.outputs.coolant < 88 || sim.outputs.oilTemp < 85); k++) run(sim, 1);
  sim.setInput('warmup', 1);
  sim.setInput('throttle', 0);
  const hold = (rpm: number, area: number, spark: number, label: string) => {
    sim.setInput('holdRpm', rpm);
    sim.fixedIdleArea = area;
    sim.fixedSpark = spark;
    let tq = 0;
    let n = 0;
    for (let t = 0; t < 5; t += 0.05) {
      run(sim, 0.05);
      if (t > 3) {
        tq += sim.dynoTorque;
        n++;
      }
    }
    const c = sim.cyl[0];
    console.log(`${label} rpm ${f(sim.outputs.rpm, 0, 5)} adv ${f(sim.sparkAdv, 1, 5)} area ${f(area * 1e6, 1, 5)} dyno ${f(tq / n, 1, 6)} N·m  map ${f(sim.pMan / 1e3, 1, 5)} air ${f(sim.airFlow * 1e3, 2, 5)} phi ${f(c.lastPhi, 2, 4)} res ${f(c.residual, 2, 4)} burn ${f(c.burnDur / (Math.PI / 180), 0, 3)} imep ${f(sim.outputs.imep / 1e5, 2, 5)} fire ${f(sim.outputs.fireRate, 2, 4)} acc ${f((sim as unknown as { accTorque: number }).accTorque, 1, 5)} fric ${f(sim.frictionTorque, 1, 5)} Tc ${f(sim.outputs.coolant, 0, 3)} To ${f(sim.outputs.oilTemp, 0, 3)}`);
  };
  hold(650, 3.0e-5, 11, 'settle');
  for (const rpm of [350, 450, 550, 600, 650, 700, 750, 850, 1000, 1300]) hold(rpm, 3.0e-5, 11, 'speed');
  for (const spark of [-5, 0, 5, 11, 16, 22, 28, 35]) hold(650, 3.0e-5, spark, 'spark');
  for (const area of [1.5e-5, 2.2e-5, 3.0e-5, 4e-5, 5.5e-5, 8e-5]) hold(650, area, 11, 'area ');
});

test('v8 warm idle fine', () => {
  const sim = new V8Sim();
  const any = sim as unknown as { idleArea: number; idleI: number; idleSpark: number; accTorque: number };
  const env = (globalThis as unknown as { process: { env: Record<string, string> } }).process.env;
  start(sim);
  const row = (label: string) => {
    const c = sim.cyl;
    console.log(`${label} t ${f(sim.time, 2, 7)} rpm ${f(sim.outputs.rpm, 0, 5)} tgt ${f(sim.idleTarget, 0, 4)} map ${f(sim.pMan / 1e3, 1, 5)} area ${f(any.idleArea * 1e6, 1, 5)} I ${f(any.idleI * 1e6, 1, 5)} adv ${f(sim.sparkAdv, 1, 5)} corr ${f(sim.mafCorr, 2, 4)} acc ${f(any.accTorque, 1, 5)} phi ${f(Math.min(...c.map((x) => x.lastPhi)), 2, 4)}-${f(Math.max(...c.map((x) => x.lastPhi)), 2, 4)} imep ${f(Math.min(...c.map((x) => x.imep / 1e5)), 1, 4)}-${f(Math.max(...c.map((x) => x.imep / 1e5)), 1, 4)} res ${f(Math.max(...c.map((x) => x.residual)), 2, 4)} fired ${c.map((x) => (x.lastFired ? 1 : 0)).join('')} Tc ${f(sim.outputs.coolant, 0, 3)}`);
  };
  sim.setInput('warmup', 30);
  const every = Number(env.V8_EVERY ?? 0.5);
  for (let k = 0; k < 400 && sim.running && sim.outputs.coolant < 88; k++) {
    run(sim, every);
    if (env.V8_WARM) row('warming');
  }
  if (!sim.running) {
    row('DIED');
    return;
  }
  run(sim, 20);
  sim.setInput('warmup', 5);
  run(sim, 5);
  let lo = 1e9;
  let hi = 0;
  for (let k = 0; k < 100; k++) {
    run(sim, 0.06);
    lo = Math.min(lo, sim.outputs.rpm);
    hi = Math.max(hi, sim.outputs.rpm);
    if (k < Number(env.V8_ROWS ?? 0)) row('fine');
  }
  console.log(`warm idle range ${lo.toFixed(0)}-${hi.toFixed(0)}`);
});

test('v8 faults', () => {
  const fresh = (): V8Sim => {
    const sim = new V8Sim();
    start(sim);
    warm(sim);
    return sim;
  };
  const msgs = (sim: V8Sim) =>
    sim
      .drainEvents()
      .filter((e) => e.kind === 'message')
      .map((e) => `${String(e.level)}: ${String(e.text)}`);
  const show = (sim: V8Sim, label: string) => {
    const o = sim.outputs;
    console.log(`${label.padEnd(26)} rpm ${f(o.rpm, 0, 5)} tq ${f(o.torque, 0, 4)} map ${f(o.map / 1e3, 0, 3)} lam ${f(o.lambdaL, 2, 4)}/${f(o.lambdaR, 2, 4)} trim ${f(o.trimL * 100, 0, 3)}/${f(o.trimR * 100, 0, 3)} adv ${f(o.spark, 0, 3)} kr ${f(o.knockRetard, 1, 4)} fire ${sim.cyl.map((c) => c.fireRate.toFixed(1)).join(' ')} mil ${o.mil} ${sim.milCode} Tc ${f(o.coolant, 0, 3)} To ${f(o.oilTemp, 0, 3)} op ${f(o.oilPressure / 1e5, 1, 3)} V ${f(o.volts, 1, 4)} A ${f(o.amps, 0, 4)} fp ${f(o.fuelPressure / 1e5, 1, 3)} egt ${f(o.egtL, 0, 4)}/${f(o.egtR, 0, 4)}`);
  };
  const env = (globalThis as unknown as { process: { env: Record<string, string> } }).process.env;
  const only = env.V8_FAULT;
  const cases: Array<[string, (sim: V8Sim) => void]> = [
    ['deadCoil', (sim) => {
      sim.setFault('deadCoil', true);
      run(sim, 15);
      show(sim, 'dead coil idle');
      sim.setInput('dynoMode', 2); sim.setInput('holdRpm', 3000); sim.setInput('throttle', 0.3);
      run(sim, 10);
      show(sim, 'dead coil 3000 30%');
    }],
    ['cloggedInjector', (sim) => {
      sim.setFault('cloggedInjector', true);
      run(sim, 15);
      show(sim, 'clogged idle');
      sim.setInput('dynoMode', 2); sim.setInput('holdRpm', 3000); sim.setInput('throttle', 0.3);
      run(sim, 15);
      show(sim, 'clogged 3000 30%');
      sim.setInput('throttle', 1);
      run(sim, 8);
      show(sim, 'clogged 3000 WOT');
    }],
    ['vacuumLeak', (sim) => {
      sim.setFault('vacuumLeak', true);
      run(sim, 20);
      show(sim, 'leak idle');
      sim.setInput('dynoMode', 2); sim.setInput('holdRpm', 3000); sim.setInput('throttle', 0.3);
      run(sim, 10);
      show(sim, 'leak 3000 30%');
    }],
    ['weakPump', (sim) => {
      sim.setFault('weakPump', true);
      run(sim, 8);
      show(sim, 'weak pump idle');
      sim.setInput('dynoMode', 2); sim.setInput('holdRpm', 3000); sim.setInput('throttle', 0.3);
      run(sim, 8);
      show(sim, 'weak pump 3000 30%');
      sim.setInput('holdRpm', 5500); sim.setInput('throttle', 1);
      run(sim, 8);
      show(sim, 'weak pump 5500 WOT');
    }],
    ['lowOctane', (sim) => {
      sim.setInput('dynoMode', 2); sim.setInput('holdRpm', 2500); sim.setInput('throttle', 1);
      run(sim, 8);
      show(sim, 'good fuel 2500 WOT');
      sim.setFault('lowOctane', true);
      for (let k = 0; k < 4; k++) {
        run(sim, 3);
        show(sim, 'low octane 2500 WOT');
      }
      sim.setInput('holdRpm', 5000);
      run(sim, 8);
      show(sim, 'low octane 5000 WOT');
      console.log('knock margins', sim.cyl.map((c) => c.knockMargin.toFixed(2)).join(' '), 'damage', sim.cyl.map((c) => c.damage.toFixed(3)).join(' '));
    }],
    ['thermostat', (sim) => {
      sim.setFault('thermostat', true);
      sim.setInput('dynoMode', 2); sim.setInput('holdRpm', 3000); sim.setInput('throttle', 0.4);
      for (let k = 0; k < 12 && sim.running; k++) {
        run(sim, 10);
        show(sim, 'thermostat stuck 3000 40%');
      }
    }],
    ['belt', (sim) => {
      sim.setFault('belt', true);
      sim.setInput('dynoMode', 2); sim.setInput('holdRpm', 2500); sim.setInput('throttle', 0.3);
      for (let k = 0; k < 8 && sim.running; k++) {
        run(sim, 10);
        show(sim, 'belt off 2500 30%');
      }
    }],
    ['oilLoss', (sim) => {
      sim.setFault('oilLoss', true);
      sim.setInput('dynoMode', 2); sim.setInput('holdRpm', 3000); sim.setInput('throttle', 0.3);
      for (let k = 0; k < 14 && !sim.seized; k++) {
        run(sim, 10);
        show(sim, `oil loss qty ${sim.oilQty.toFixed(1)}`);
      }
    }],
    ['flatBattery', (sim) => {
      sim.setInput('ignition', 0);
      run(sim, 3);
      sim.setFault('flatBattery', true);
      sim.setInput('ignition', 1);
      run(sim, 2.5);
      sim.setInput('ignition', 2);
      run(sim, 4);
      show(sim, 'flat battery cranking');
      sim.setInput('ignition', 1);
    }],
  ];
  for (const [name, fn] of cases) {
    if (only && only !== name) continue;
    const sim = fresh();
    sim.drainEvents();
    console.log('──', name);
    fn(sim);
    console.log([...new Set(msgs(sim))].map((m) => '    ' + m).join('\n'));
  }
});

test('v8 scenarios', () => {
  const env = (globalThis as unknown as { process: { env: Record<string, string> } }).process.env;
  const only = env.V8_CASE;
  const msgs = (sim: V8Sim) => [...new Set(sim.drainEvents().filter((e) => e.kind === 'message').map((e) => `    ${String(e.level)}: ${String(e.text)}`))].join('\n');
  const range = (sim: V8Sim, seconds: number): string => {
    let lo = 1e9;
    let hi = 0;
    for (let t = 0; t < seconds; t += 0.05) {
      run(sim, 0.05);
      lo = Math.min(lo, sim.outputs.rpm);
      hi = Math.max(hi, sim.outputs.rpm);
    }
    return `rpm ${lo.toFixed(0)}-${hi.toFixed(0)}`;
  };
  const cases: Array<[string, () => void]> = [
    ['holdRelease', () => {
      const sim = new V8Sim(); start(sim); warm(sim); sim.drainEvents();
      for (const rpm of [1500, 3000, 5000]) {
        sim.setInput('dynoMode', 2); sim.setInput('holdRpm', rpm); sim.setInput('throttle', 0);
        run(sim, 8);
        console.log(line(sim, `over-run ${rpm}`), 'dfco', sim.dfco ? 1 : 0);
        sim.setInput('dynoMode', 0);
        console.log(`  released from ${rpm}:`, range(sim, 3), '| then', range(sim, 4), sim.running ? 'running' : 'STALLED');
        if (!sim.running) { start(sim); run(sim, 5); }
      }
      console.log(msgs(sim));
    }],
    ['brakeStall', () => {
      const sim = new V8Sim(); start(sim); warm(sim); sim.drainEvents();
      sim.setInput('dynoMode', 1);
      for (const b of [0.02, 0.04, 0.06, 0.08, 0.1, 0.14, 0.2, 0.3]) {
        sim.setInput('brake', b);
        const r = range(sim, 4);
        console.log(`brake ${b.toFixed(2)} (${(b * 700).toFixed(0)} N·m) at idle: ${r} map ${f(sim.outputs.map / 1e3, 0, 3)} adv ${f(sim.outputs.spark, 0, 3)} ${sim.running ? 'running' : 'STALLED'}`);
        if (!sim.running) break;
      }
      console.log(msgs(sim));
      // driving a load: pedal against a fixed brake torque
      sim.setInput('brake', 0); start(sim); run(sim, 4);
      sim.setInput('brake', 0.4);
      sim.setInput('throttle', 0.35);
      console.log('pedal 35% against 280 N·m:', range(sim, 6), line(sim));
      sim.setInput('throttle', 0.6);
      console.log('pedal 60% against 280 N·m:', range(sim, 5), line(sim));
      sim.setInput('throttle', 0.12);
      console.log('pedal 12% against 280 N·m:', range(sim, 8), sim.running ? 'running' : 'STALLED');
      console.log(msgs(sim));
    }],
    ['cold', () => {
      for (const oat of [-25, 0, 40]) {
        const sim = new V8Sim();
        sim.setInput('oat', oat);
        sim.reset();
        sim.setInput('oat', oat);
        const t = start(sim);
        console.log(`start at ${oat} C: ${t ? 'started' : 'NO START'} after ${sim.time.toFixed(1)} s,`, range(sim, 6), '| then', range(sim, 6), line(sim));
        console.log(msgs(sim));
      }
    }],
    ['hotRestart', () => {
      const sim = new V8Sim(); start(sim); warm(sim); sim.drainEvents();
      sim.setInput('ignition', 0);
      run(sim, 6);
      console.log(line(sim, 'stopped'));
      const t = start(sim);
      console.log('hot restart:', t, range(sim, 5), '| then', range(sim, 4));
      console.log(msgs(sim));
    }],
    ['altitude', () => {
      const sim = new V8Sim();
      sim.setInput('altitude', 3000);
      start(sim); warm(sim); sim.drainEvents();
      console.log('idle at 3000 m:', range(sim, 5), line(sim));
      sim.setInput('dynoMode', 2); sim.setInput('holdRpm', 4600); sim.setInput('throttle', 1);
      run(sim, 6);
      console.log(line(sim, 'WOT 4600 at 3000 m'));
      console.log(msgs(sim));
    }],
    ['flood', () => {
      const sim = new V8Sim();
      sim.setInput('ignition', 1); run(sim, 2.2);
      sim.setInput('throttle', 1);
      sim.setInput('ignition', 2);
      run(sim, 4);
      console.log(line(sim, 'cranking, pedal down'), 'clearFlood', sim.clearFlood ? 1 : 0);
      sim.setInput('throttle', 0);
      run(sim, 3);
      console.log(line(sim, 'pedal released'));
      sim.setInput('ignition', 1);
      console.log(msgs(sim));
    }],
    ['fan', () => {
      const sim = new V8Sim(); start(sim); warm(sim); sim.drainEvents();
      sim.setInput('dynoMode', 2); sim.setInput('holdRpm', 5900); sim.setInput('throttle', 1);
      let fanOn = 0;
      for (let k = 0; k < 4; k++) {
        run(sim, 10);
        fanOn += sim.fan ? 1 : 0;
        console.log(line(sim, 'full power'), 'fan', sim.fan ? 1 : 0, 'thermostat', sim.thermostat.toFixed(2), 'fuel L', sim.tank.toFixed(1), 'qWall kW', sim.cyl.reduce((a, c) => a + c.qWall, 0) / 1e3, 'Th', sim.cyl[0].Th - 273.15, 'fric kW', (sim.frictionTorque * sim.omega) / 1e3);
      }
      sim.setInput('throttle', 0); sim.setInput('dynoMode', 0);
      for (let k = 0; k < 6; k++) {
        run(sim, 10);
        console.log(line(sim, 'idle after'), 'fan', sim.fan ? 1 : 0);
      }
      console.log(msgs(sim));
    }],
    ['shutdown', () => {
      const sim = new V8Sim(); start(sim); warm(sim); sim.drainEvents();
      sim.setInput('ignition', 0);
      for (let k = 0; k < 6; k++) {
        run(sim, 0.4);
        console.log(line(sim, 'key off'));
      }
      console.log(msgs(sim));
    }],
  ];
  for (const [name, fn] of cases) {
    if (only && only !== name) continue;
    console.log('──', name);
    fn();
  }
});

test('v8 brake trace', () => {
  const sim = new V8Sim();
  const any = sim as unknown as { idleArea: number; idleI: number; dash: number; rpmRate: number; accTorque: number };
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 1);
  sim.setInput('brake', 0.02);
  for (let k = 0; k < 45; k++) {
    run(sim, 0.1);
    const c = sim.cyl;
    console.log(`t ${f(sim.time, 2, 7)} rpm ${f(sim.outputs.rpm, 0, 5)} map ${f(sim.pMan / 1e3, 1, 5)} area ${f(any.idleArea * 1e6, 1, 5)} I ${f(any.idleI * 1e6, 1, 5)} dash ${f(any.dash, 2, 4)} rate ${f(any.rpmRate, 0, 6)} adv ${f(sim.sparkAdv, 1, 5)} dyno ${f(sim.dynoTorque, 1, 5)} acc ${f(any.accTorque, 1, 5)} corr ${f(sim.mafCorr, 2, 4)} phi ${f(Math.min(...c.map((x) => x.lastPhi)), 2, 4)}-${f(Math.max(...c.map((x) => x.lastPhi)), 2, 4)} imep ${f(Math.min(...c.map((x) => x.imep / 1e5)), 1, 4)}-${f(Math.max(...c.map((x) => x.imep / 1e5)), 1, 4)} fire ${f(sim.outputs.fireRate, 2, 4)} qW ${f(c[0].qWall / 1e3, 1, 5)} Th ${f(c[0].Th - 273.15, 0, 4)}`);
  }
});

test('v8 low speed map', () => {
  const sim = new V8Sim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 2);
  for (const rpm of [300, 340, 380, 420, 460, 500, 560]) {
    sim.setInput('holdRpm', rpm);
    for (const area of [2.8e-5, 4e-5, 6e-5]) {
      sim.fixedIdleArea = area;
      run(sim, 4);
      const o = sim.outputs;
      const charge = (o.airFlow * 15) / rpm;
      console.log(`rpm ${f(rpm, 0, 4)} area ${f(area * 1e6, 0, 3)} map ${f(o.map / 1e3, 1, 5)} air ${f(o.airFlow * 1e3, 2, 5)} charge mg ${f(charge * 1e6, 1, 6)} est ${f(sim.chargeEst * 1e6, 1, 6)} corr ${f(sim.mafCorr, 2, 5)} phi ${f(Math.min(...sim.cyl.map((c) => c.lastPhi)), 2, 4)}-${f(Math.max(...sim.cyl.map((c) => c.lastPhi)), 2, 4)} lam ${f(o.lambdaL, 2, 4)} trim ${f(o.trimL * 100, 0, 3)} tq ${f(o.torque, 0, 4)} res ${f(sim.cyl[0].residual, 2, 4)} adv ${f(sim.sparkAdv, 0, 3)}`);
    }
  }
});

test('v8 transient fuel', () => {
  const sim = new V8Sim();
  const any = sim as unknown as { mapEcu: number; mapRate: number; filmEst: Float64Array | number[] };
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 1);
  sim.setInput('brake', 0.02);
  const c = sim.cyl[0];
  let last = c.lastPhi;
  let lastInj = c.injected;
  let estAtInj = 0;
  let mapAtInj = 0;
  let rateAtInj = 0;
  let rpmAtInj = 0;
  for (let k = 0; k < 1500; k++) {
    sim.step(0.002);
    if (c.injected !== lastInj) {
      lastInj = c.injected;
      estAtInj = sim.chargeEst;
      mapAtInj = any.mapEcu;
      rateAtInj = any.mapRate;
      rpmAtInj = sim.outputs.rpm;
    }
    if (c.lastPhi !== last) {
      last = c.lastPhi;
      console.log(`t ${f(sim.time, 2, 6)} rpm ${f(sim.outputs.rpm, 0, 4)} (inj at ${f(rpmAtInj, 0, 4)}) map now ${f(sim.pMan / 1e3, 1, 5)} at inj ${f(mapAtInj / 1e3, 1, 5)} rate ${f(rateAtInj / 1e3, 0, 4)} kPa/s est ${f(estAtInj * 1e6, 0, 4)} mg air ${f(c.mAir * 1e6, 0, 4)} fuel ${f(c.mFuel * 1e6, 1, 5)} want ${f(estAtInj * 0.0685 * 1e6, 1, 5)} inj ${f(c.injected * 1e6, 1, 5)} film ${f(c.film * 1e6, 1, 5)} vap ${f(c.portVap * 1e6, 1, 5)} bfFuel ${f(c.bfFuel * 1e6, 1, 5)} bfAir ${f(c.bfAir * 1e6, 0, 4)} phi ${f(c.lastPhi, 2, 4)} res ${f(c.residual, 2, 4)}`);
    }
  }
});

test('v8 knock scan', () => {
  const sim = new V8Sim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 2);
  sim.setInput('throttle', 1);
  for (const rpm of [1000, 1500, 2500, 4000, 5900]) {
    sim.setInput('holdRpm', rpm);
    const out: string[] = [];
    for (const trim of [0, 4, 8, 12, 15]) {
      sim.setInput('sparkTrim', trim);
      let knocks = 0;
      for (let k = 0; k < 500; k++) {
        sim.step(0.01);
        for (const e of sim.drainEvents()) if (e.kind === 'knock') knocks++;
      }
      out.push(`+${trim}: adv ${sim.sparkAdv.toFixed(0)} tq ${sim.outputs.torque.toFixed(0)} knocks ${knocks} kr ${sim.knockRetard.toFixed(1)} km ${Math.max(...sim.cyl.map((c) => c.knockMargin)).toFixed(2)}`);
    }
    sim.setInput('sparkTrim', 0);
    run(sim, 3);
    console.log(`rpm ${rpm} | ${out.join(' | ')}`);
  }
  sim.setFault('lowOctane', true);
  for (const rpm of [1500, 2500, 4000, 5900]) {
    sim.setInput('holdRpm', rpm);
    let knocks = 0;
    for (let k = 0; k < 800; k++) {
      sim.step(0.01);
      for (const e of sim.drainEvents()) if (e.kind === 'knock') knocks++;
    }
    console.log(`low octane rpm ${rpm}: adv ${sim.sparkAdv.toFixed(0)} tq ${sim.outputs.torque.toFixed(0)} knocks ${knocks} kr ${sim.knockRetard.toFixed(1)} damage ${Math.max(...sim.cyl.map((c) => c.damage)).toFixed(3)}`);
  }
});

test('v8 lug trace', () => {
  const sim = new V8Sim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 1);
  sim.setInput('throttle', 0.3);
  run(sim, 0.5);
  sim.setInput('brake', 0.4);
  run(sim, 6, 2, 'pedal 30 brake 40');
  sim.setInput('brake', 0.6);
  run(sim, 8, 1, 'brake 60');
  sim.setInput('brake', 0.8);
  run(sim, 5, 0.5, 'brake 80');
});
