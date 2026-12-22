import { test } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import { checklists } from '../src/engines/rocket/checklists';
import { DESIGN, G0, SIZING, ambientPressure, cfVacuum, cstar, flameTemp, nozzleFlow, wallPressureRatio } from '../src/engines/rocket/cycle';
import { RocketSim } from '../src/engines/rocket/sim';

/**
 * Prints operating points of the rocket engine, for calibration.
 * `npm run sim:report -- -t rocket`
 */
const f = (v: number, d = 0, w = 7) => v.toFixed(d).padStart(w);

test('rocket sizing and ideal nozzle', () => {
  console.log('sizing', JSON.stringify(SIZING, (_, v) => (typeof v === 'number' ? Number(v.toPrecision(5)) : v)));
  console.log('   MR   Tflame K   c* m/s');
  for (const mr of [1.8, 2.0, 2.2, 2.4, 2.6, 2.8, 3.0]) console.log(`${f(mr, 1, 5)} ${f(flameTemp(mr), 0, 10)} ${f(cstar(mr), 0, 9)}`);
  console.log('  eps   pw/pc     Cf,vac   Isp,vac (MR 2.4)');
  for (const eps of [1, 2, 4, 8, 16, 30, 45]) {
    const cf = cfVacuum(eps) * 0.985;
    console.log(`${f(eps, 0, 5)} ${f(wallPressureRatio(eps), 5, 9)} ${f(cf, 3, 9)} ${f((cf * cstar(DESIGN.mr)) / G0, 1, 9)}`);
  }
  console.log('-- the nozzle with altitude, chamber at 97 bar: area ratio 16, then 45');
  console.log(' alt km    pa bar   Isp16   sep16   Isp45   sep45');
  for (const h of [0, 2, 4, 8, 15, 30, 60, 100]) {
    const pa = ambientPressure(h * 1000);
    const a = nozzleFlow(DESIGN.pc, pa, 16);
    const b = nozzleFlow(DESIGN.pc, pa, 45);
    const isp = (cf: number) => (cf * cstar(DESIGN.mr)) / G0;
    console.log(`${f(h, 0, 7)} ${f(pa / 1e5, 4, 9)} ${f(isp(a.cf), 1)} ${f(a.separated ? a.epsFlow : 0, 1)} ${f(isp(b.cf), 1)} ${f(b.separated ? b.epsFlow : 0, 1)}`);
  }
});

test('rocket operating points', async () => {
  const sim = new RocketSim();
  const r = await runChecklistHeadless(sim, checklists.find((c) => c.id === 'start')!);
  console.log('start checklist', r, 'at', sim.time.toFixed(1), 's');
  const run = (s: number) => {
    for (let k = 0; k < s / 0.01; k++) sim.step(0.01);
    sim.drainEvents();
  };
  const head = ' throttle  alt km  pc bar  F kN   Isp s   MR     n %   Tgg C  pGG bar  oxP bar  fuP bar  wall C  vib g   W kg/s  wGG kg/s  P MW  sep';
  const line = (thr: number, alt: number) => {
    const o = sim.outputs;
    const w = sim.m[0] + sim.m[1] + sim.m[2] + sim.m[3];
    console.log(
      `${f(thr * 100, 0, 9)} ${f(alt / 1000, 0, 7)} ${f(o.pc / 1e5, 1)} ${f(o.thrust / 1e3, 0, 5)} ${f(o.isp, 1)} ${f(o.mr, 2, 6)} ${f(o.n * 100, 1)} ${f(o.ggTemp, 0)} ${f(o.pGG / 1e5, 1, 8)} ${f(o.pOutO / 1e5, 1, 8)} ${f(o.pOutF / 1e5, 1, 8)} ${f(o.wallTemp, 0)} ${f(o.vibration, 1, 6)} ${f(w, 1, 8)} ${f(sim.m[2] + sim.m[3], 2, 9)} ${f(sim.turbinePower / 1e6, 2, 5)} ${o.separated ? f(o.epsFlow, 1, 5) : '    -'}`,
    );
  };
  console.log(head);
  for (const thr of [1, 0.85, 0.7, 0.55, 0.4]) {
    sim.setInput('throttle', thr);
    run(8);
    line(thr, 0);
  }
  sim.setInput('throttle', 1);
  run(6);
  for (const alt of [4000, 15000, 30000, 100000]) {
    sim.setInput('altitude', alt);
    run(3);
    line(1, alt);
  }
  console.log('-- mixture ratio, in vacuum');
  for (const mr of [2.0, 2.2, 2.4, 2.5]) {
    sim.setInput('mixture', mr);
    run(8);
    line(1, 100000);
  }

  // the extension: fitted to a cold engine, started up high
  const ext = new RocketSim();
  ext.setInput('altitude', 100000);
  ext.setInput('nozzle', 1);
  await runChecklistHeadless(ext, checklists.find((c) => c.id === 'start')!);
  for (let k = 0; k < 400; k++) ext.step(0.01);
  const o = ext.outputs;
  console.log(`-- with the vacuum extension, in vacuum: pc ${f(o.pc / 1e5, 1, 0)} bar, F ${f(o.thrust / 1e3, 0, 0)} kN, Isp ${f(o.isp, 1, 0)} s, skirt ${f(ext.Text - 273.15, 0, 0)} °C`);
});
