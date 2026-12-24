import { expect, test } from 'vitest';
import { AC_HZ, POINTS, newRecord, recordBridge, recordChopper } from '../src/engines/tgv/circuit';
import * as P from '../src/engines/tgv/params';
import { TgvSim } from '../src/engines/tgv/sim';

const out = (...a: unknown[]) => console.log(a.join(' '));
const kn = (x: number) => (x / 1e3).toFixed(0).padStart(4);

test('one motor', () => {
  out(`gear 1:${P.RATIO.toFixed(4)}; at 246 km/h the motor turns ${((P.motorOmega(246 / 3.6) * 60) / (2 * Math.PI)).toFixed(0)} rpm`);
  for (const k of [1, 50, 95, 110, 150, 200, 220, 246, 260, 270, 300]) {
    const m = P.bestPoint(k / 3.6);
    const w = P.motorOmega(k / 3.6);
    const shaft = P.flux(m.field * m.amps) * m.amps * w - P.ironLoss(w, P.flux(m.field * m.amps));
    out(`${String(k).padStart(3)} km/h  ${m.amps.toFixed(0)} A ${m.volts.toFixed(0)} V field ${m.field.toFixed(2)}  shaft ${(shaft / 1e3).toFixed(0)} kW (${((100 * shaft) / (m.amps * m.volts)).toFixed(1)} %)  train ${kn(12 * m.effort)} kN  ${((12 * m.effort * k) / 3.6e6).toFixed(2)} MW   1500 V: ${kn(P.trainEffort(k / 3.6, 'dc'))} kN ${((P.trainEffort(k / 3.6, 'dc') * k) / 3.6e6).toFixed(2)} MW   no weakening ${kn(P.trainEffort(k / 3.6, 'ac', undefined, false))}   resistance ${kn(P.resistance(k / 3.6))}`);
  }
  for (const g of [0, 5, 15, 25, 35]) out(`gradient ${g}: balance ${(3.6 * P.balance(g)).toFixed(0)} km/h, 1500 V ${(3.6 * P.balance(g, 'dc')).toFixed(0)}, full field only ${(3.6 * P.balance(g, 'ac', undefined, false)).toFixed(0)}`);
  expect(P.RATIO).toBeCloseTo(1.934, 2);
});

test('waves', () => {
  const r = newRecord();
  for (const deg of [150, 120, 90, 60, 30, 0]) {
    recordBridge(r, 1500, (deg * Math.PI) / 180, 1060);
    let m = 0;
    let lo = 1e9;
    let hi = 0;
    for (let i = 0; i < POINTS; i++) {
      m += r.volts[i] / POINTS;
      lo = Math.min(lo, r.amps[i]);
      hi = Math.max(hi, r.amps[i]);
    }
    out(`angle ${deg}: mean ${m.toFixed(0)} V, current ${lo.toFixed(0)} to ${hi.toFixed(0)} A at ${AC_HZ} Hz`);
  }
  recordChopper(r, 1500, 0.5, 1060);
  out(`chopper: ${Math.min(...r.amps).toFixed(0)} to ${Math.max(...r.amps).toFixed(0)} A`);
});

const set = (s: TgvSim, o: Record<string, number>) => {
  for (const k in o) s.setInput(k, o[k]);
};
const run = (s: TgvSim, t: number, print = true) => {
  for (let i = 0; i < t * 50; i++) {
    s.step(0.02);
    for (const e of s.drainEvents()) if (e.kind === 'message' && print) out(`      [${s.time.toFixed(0)} s] ${(e as { text: string }).text}`);
  }
};
const line = (s: TgvSim, label: string) => {
  const o = s.outputs;
  out(`${label.padEnd(12)} ${(o.speed * 3.6).toFixed(0).padStart(3)} km/h  wire ${(o.lineV / 1e3).toFixed(2)} kV ${o.lineI.toFixed(0)} A ${(o.linePower / 1e6).toFixed(2)} MW  motor ${o.motorV.toFixed(0)} V ${o.motorI.toFixed(0)} A field ${o.field.toFixed(2)} (${o.fieldAmps.toFixed(0)} A) angle ${o.angle.toFixed(0)} duty ${o.duty.toFixed(2)} pf ${o.powerFactor.toFixed(2)}  effort ${kn(o.effort)} kN eb ${kn(o.electricBrake)} fr ${kn(o.friction)}  ${(o.power / 1e6).toFixed(2)} MW eff ${(o.efficiency * 100).toFixed(0)} %  T motor ${o.motorT1.toFixed(0)}/${o.motorT2.toFixed(0)} grid ${o.gridT.toFixed(0)} trafo ${o.trafoT.toFixed(0)} disc ${o.discT.toFixed(0)}  air ${(o.air / 1e5).toFixed(1)} km ${o.km.toFixed(1)} kWh ${o.energy.toFixed(0)}`);
};
const wake = (o: Record<string, number> = {}) => {
  const s = new TgvSim();
  set(s, { battery: 1, panto: 1, ...o });
  run(s, 12, false);
  set(s, { breaker: 1 });
  run(s, 8, false);
  set(s, { reverser: 1, brake: 0 });
  run(s, 2, false);
  return s;
};

test('a run', () => {
  const s = wake({ haste: 1 });
  line(s, 'ready');
  set(s, { traction: 1 });
  let last = 0;
  const t0 = s.time;
  for (let k = 0; k < 900; k++) {
    run(s, 1);
    const kmh = s.outputs.speed * 3.6;
    if (kmh > last + 20) {
      last = Math.floor(kmh / 20) * 20;
      line(s, `${(s.time - t0).toFixed(0)} s`);
    }
    if (kmh > 260) break;
  }
  set(s, { traction: 0, brake: 0.3 });
  for (let k = 0; k < 6; k++) {
    run(s, 15);
    line(s, 'braking .3');
  }
  set(s, { brake: 1 });
  while (s.outputs.speed > 0) run(s, 1);
  line(s, 'stopped');
  for (const [label, eb, brake] of [['full, both', 1, 1], ['full, discs', 0, 1], ['emergency', 1, 2]] as const) {
    const q = wake();
    q.v = 260 / 3.6;
    set(q, { ebrake: eb, traction: 0 });
    if (brake === 2) q.trigger('emergency');
    else set(q, { brake });
    run(q, 0.02, false);
    const from = q.time;
    for (let k = 0; k < 200 && q.outputs.speed > 0; k++) run(q, 1, false);
    line(q, label);
    out(`      ${q.outputs.stopKm.toFixed(2)} km, ${(q.time - from).toFixed(0)} s on the bench`);
  }
}, 120_000);
