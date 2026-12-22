import { test } from 'vitest';
import { InlineFourSim } from '../src/engines/inline-four/sim';
import { FIRE_ANGLE, V_DISP_TOTAL } from '../src/engines/inline-four/params';

/**
 * Prints operating points of the turbocharged inline four, for calibration.
 * `npm run sim:report -- -t inline-four`
 */
const f = (v: number, d = 0, w = 7) => v.toFixed(d).padStart(w);

function line(sim: InlineFourSim, label = ''): string {
  const o = sim.outputs;
  return (
    `${label.padEnd(14)} t ${f(sim.time, 1, 6)} rpm ${f(o.rpm, 0, 5)} map ${f(o.map / 1e3, 0, 4)} bst ${f(o.boost / 1e3, 0, 4)}/${f(o.boostTarget / 1e3, 0, 4)} kPa thr ${f(o.plate * 100, 0, 3)}% wg ${f(o.wastegate * 100, 0, 3)}% tq ${f(o.torque, 0, 4)} dyno ${f(o.dynoTorque, 0, 4)} P ${f(o.power / 1e3, 1, 6)} kW` +
    ` turbo ${f(o.turboRpm / 1e3, 0, 4)}k air ${f(o.airFlow * 1e3, 1, 6)} g/s lam ${f(o.lambda, 2, 5)} phi ${f(o.phi, 2, 5)} trim ${f(o.trim * 100, 0, 3)} adv ${f(o.spark, 1, 5)} kr ${f(o.knockRetard, 1, 4)} cam ${f(o.camPhase, 0, 3)}` +
    ` fire ${f(o.fireRate, 2, 5)} Tc ${f(o.coolant, 0, 4)} op ${f(o.oilPressure / 1e5, 1, 4)} egt ${f(o.egt, 0, 4)} rail ${f(o.railPressure / 1e5, 0, 4)} surge ${f(o.surge, 1, 3)} dv ${f(o.diverter, 1, 3)} imep ${f(o.imep / 1e5, 2, 6)}`
  );
}

function run(sim: InlineFourSim, seconds: number, every = 0, label = ''): void {
  const n = Math.round(seconds / 0.01);
  const each = every > 0 ? Math.round(every / 0.01) : 0;
  for (let k = 1; k <= n; k++) {
    sim.step(0.01);
    if (each && k % each === 0) console.log(line(sim, label));
  }
}

function start(sim: InlineFourSim, log = false): boolean {
  sim.setInput('ignition', 1);
  run(sim, 2.2);
  sim.setInput('ignition', 2);
  let t = 0;
  while (t < 10 && !sim.running) {
    run(sim, 0.1);
    t += 0.1;
    if (log) console.log(line(sim, 'crank'), 'phi', sim.cyl.map((c) => c.lastPhi.toFixed(2)).join(' '), 'res', sim.cyl.map((c) => c.residual.toFixed(2)).join(' '));
    if (sim.outputs.rpm > 450) break;
  }
  sim.setInput('ignition', 1);
  for (let k = 0; k < 15; k++) {
    run(sim, 0.1);
    if (log) console.log(line(sim, 'after start'), 'phi', sim.cyl.map((c) => c.lastPhi.toFixed(2)).join(' '));
  }
  return sim.running;
}

function warm(sim: InlineFourSim): void {
  sim.setInput('warmup', 30);
  for (let k = 0; k < 400 && sim.outputs.coolant < 90; k++) run(sim, 1);
  run(sim, 20);
  sim.setInput('warmup', 5);
}

test('inline-four layout', () => {
  console.log('fire angle by cylinder', FIRE_ANGLE.join(' '));
  console.log('displacement', (V_DISP_TOTAL * 1e3).toFixed(3), 'L');
});

test('inline-four cold start and idle', () => {
  const sim = new InlineFourSim();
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

test('inline-four torque curve', () => {
  const sim = new InlineFourSim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 2);
  sim.setInput('holdRpm', 1500);
  sim.setInput('throttle', 1);
  const t0 = performance.now();
  const t1 = sim.time;
  for (const rpm of [1000, 1250, 1500, 1750, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 6400]) {
    sim.setInput('holdRpm', rpm);
    run(sim, 6);
    const o = sim.outputs;
    const c = sim.cyl;
    const ve = o.airFlow / ((V_DISP_TOTAL * rpm) / 120) / sim.amb.rho;
    const bsfc = o.power > 1000 ? (o.fuelFlow * 3.6e9) / o.power : 0;
    console.log(
      line(sim, `WOT ${rpm}`) +
        ` VE ${f(ve, 2, 5)} bsfc ${f(bsfc, 0, 4)} pk ${f(Math.max(...c.map((x) => x.peakPLast)) / 1e5, 0, 4)} bar pEx ${f(sim.pEx / 1e3, 0, 4)} margin ${f(sim.turbo.margin, 2, 5)} km ${c.map((x) => x.knockMargin.toFixed(2)).join(' ')} res ${c.map((x) => x.residual.toFixed(3)).join(' ')} scav ${f((c[0].scavenged / Math.max(1e-9, c[0].trapped)) * 100, 1, 5)}% T2 ${f(o.compressorTemp, 0, 4)} Tch ${f(o.chargeTemp, 0, 4)}`,
    );
  }
  console.log('wall per sim second at speed', ((performance.now() - t0) / 1e3 / (sim.time - t1)).toFixed(3));
});

test('inline-four spool', () => {
  const sim = new InlineFourSim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 2);
  for (const rpm of [1800, 2500, 3500]) {
    sim.setInput('holdRpm', rpm);
    sim.setInput('throttle', 0.25);
    run(sim, 6);
    console.log(line(sim, `cruise ${rpm}`));
    sim.setInput('throttle', 1);
    run(sim, 3, 0.2, `tip-in ${rpm}`);
    sim.setInput('throttle', 0);
    run(sim, 1.5, 0.1, `lift ${rpm}`);
  }
});

test('inline-four part load', () => {
  const sim = new InlineFourSim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 2);
  for (const rpm of [1500, 2500, 4000]) {
    sim.setInput('holdRpm', rpm);
    for (const thr of [0.1, 0.2, 0.35, 0.5, 0.65, 0.8]) {
      sim.setInput('throttle', thr);
      run(sim, 6);
      const o = sim.outputs;
      const bsfc = o.power > 1000 ? (o.fuelFlow * 3.6e9) / o.power : 0;
      console.log(line(sim, `${rpm} thr ${thr}`) + ` bsfc ${f(bsfc, 0, 4)} res ${sim.cyl[0].residual.toFixed(3)}`);
    }
  }
  sim.setInput('throttle', 0);
  sim.setInput('dynoMode', 0);
  run(sim, 6, 1, 'back to idle');
  sim.setInput('throttle', 0.3);
  run(sim, 3, 0.5, 'free 30 %');
  sim.setInput('throttle', 1);
  run(sim, 3, 0.25, 'free WOT');
  sim.setInput('throttle', 0);
  run(sim, 6, 0.5, 'over-run');
});

test('inline-four road', () => {
  const sim = new InlineFourSim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 3);
  run(sim, 1);
  sim.setInput('clutch', 1);
  run(sim, 0.5);
  sim.setInput('gear', 1);
  run(sim, 0.3);
  sim.setInput('throttle', 0.25);
  for (let k = 0; k < 20; k++) {
    sim.setInput('clutch', 1 - (k + 1) / 20);
    run(sim, 0.1);
    if (k % 3 === 0) console.log(line(sim, 'pull away'), 'v', (sim.vCar * 3.6).toFixed(1), 'slip', sim.outputs.clutchSlip.toFixed(0), 'cap', sim.clutchCap.toFixed(0));
  }
  sim.setInput('throttle', 1);
  for (let g = 1; g <= 4; g++) {
    for (let k = 0; k < 120 && sim.outputs.rpm < 6200; k++) {
      run(sim, 0.05);
      if (k % 10 === 0) console.log(line(sim, `gear ${g}`), 'v', (sim.vCar * 3.6).toFixed(1), 'slip', sim.outputs.clutchSlip.toFixed(0));
    }
    if (g === 4) break;
    sim.setInput('throttle', 0);
    sim.setInput('clutch', 1);
    run(sim, 0.25);
    sim.setInput('gear', g + 1);
    run(sim, 0.1);
    sim.setInput('throttle', 1);
    sim.setInput('clutch', 0);
    run(sim, 0.3);
  }
  console.log('sprint', sim.sprint.toFixed(2));
});

test('inline-four spark sweep', () => {
  const sim = new InlineFourSim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 2);
  for (const [rpm, thr] of [
    [1500, 0.15],
    [2500, 0.2],
    [2500, 0.4],
    [4000, 0.3],
    [2000, 1],
    [4000, 1],
    [6000, 1],
  ]) {
    sim.setInput('holdRpm', rpm);
    sim.setInput('throttle', thr);
    sim.fixedSpark = NaN;
    run(sim, 5);
    const ecu = sim.sparkAdv;
    const row: string[] = [];
    for (let adv = -4; adv <= 48; adv += 4) {
      sim.fixedSpark = adv;
      run(sim, 2.5);
      row.push(`${adv}:${sim.outputs.torque.toFixed(0)}${sim.knockLevel > 0.3 ? 'K' : ''}`);
    }
    sim.fixedSpark = NaN;
    console.log(`${rpm} thr ${thr} ecu ${ecu.toFixed(1)} map ${(sim.outputs.map / 1e3).toFixed(0)} cam ${sim.camPhase.toFixed(0)} | ${row.join(' ')}`);
  }
});

test('inline-four cam timing', () => {
  const sim = new InlineFourSim();
  start(sim);
  warm(sim);
  sim.setInput('dynoMode', 2);
  for (const [rpm, thr] of [
    [1500, 1],
    [2000, 1],
    [5500, 1],
    [2000, 0.3],
    [800, 0],
  ]) {
    sim.setInput('holdRpm', rpm);
    sim.setInput('throttle', thr);
    const row: string[] = [];
    for (const mode of [0, 1, 2]) {
      sim.setInput('camMode', mode);
      run(sim, 6);
      const o = sim.outputs;
      const bsfc = o.power > 1000 ? (o.fuelFlow * 3.6e9) / o.power : 0;
      row.push(`[${['map', 'ret', 'adv'][mode]} cam ${o.camPhase.toFixed(0)} tq ${o.torque.toFixed(0)} map ${(o.map / 1e3).toFixed(0)} bst ${(o.boost / 1e3).toFixed(0)} air ${(o.airFlow * 1e3).toFixed(1)} res ${sim.cyl[0].residual.toFixed(3)} bsfc ${bsfc.toFixed(0)} trap ${(sim.cyl[0].trapped * 1e6).toFixed(0)}mg turbo ${(o.turboRpm / 1e3).toFixed(0)}k fire ${o.fireRate.toFixed(2)}]`);
    }
    sim.setInput('camMode', 0);
    console.log(`${rpm} thr ${thr} ${row.join(' ')}`);
  }
});
