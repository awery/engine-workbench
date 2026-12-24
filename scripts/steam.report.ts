import { expect, test } from 'vitest';
import { DEG } from '../src/core/mathx';
import * as S from '../src/engines/shared/steamTable';
import { SteamSim } from '../src/engines/steam/sim';
import * as G from '../src/engines/steam/valvegear';

const out = (...a: unknown[]) => console.log(a.join(' '));

test('steam properties', () => {
  for (const [p, T, v, h] of [[1e5, 200, 2.172, 2875], [5e5, 300, 0.5226, 3064], [10e5, 350, 0.2825, 3158], [15e5, 350, 0.1866, 3148], [15e5, 250, 0.1520, 2923], [20e5, 400, 0.1512, 3248]] as const) {
    const hh = S.steamH(p, T);
    const vv = S.steamV(p, hh);
    out(`${p / 1e5} bar ${T} C: h ${(hh / 1e3).toFixed(0)} (${h})  v ${vv.toFixed(4)} (${v})  back ${(S.pressureOf(vv, hh - p * vv, p * 1.3) / 1e5).toFixed(3)}`);
  }
  // expansion without loss from 14 bar 320 C
  let p = 14e5;
  let u = S.steamH(p, 320) - p * S.steamV(p, S.steamH(p, 320));
  let v = S.steamV(p, S.steamH(p, 320));
  for (let i = 0; i < 900; i++) {
    const dv = v * 0.0025;
    u -= p * dv;
    v += dv;
    p = S.pressureOf(v, u, p);
    if (i % 150 === 149) out(`v ${v.toFixed(3)} p ${(p / 1e5).toFixed(2)} x or T ${v < S.dryV(p) ? `wet ${(v / S.dryV(p)).toFixed(3)}` : S.steamT(p, u + p * v).toFixed(0)}`);
  }
});

test('valve gear', () => {
  out(`mid ${G.VALVE_MID.toFixed(4)} full gear ${(G.FULL_GEAR * 100).toFixed(1)} mid gear ${(G.MID_GEAR * 100).toFixed(1)} ecc rod ${G.ECC_ROD.toFixed(3)} radius rod ${G.RADIUS_ROD.toFixed(3)} union ${G.UNION.toFixed(3)}`);
  for (const s of [-1, -0.5, 0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.75, 1]) {
    let lo = 9;
    let hi = -9;
    for (let a = 0; a < 360; a++) {
      const v = G.valveAt(a * DEG, s);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    const [f, b] = s >= 0 ? G.cutoffs(s) : [NaN, NaN];
    out(`s ${s}: travel ${(1e3 * (hi - lo)).toFixed(0)} mm (${(1e3 * hi).toFixed(1)} / ${(1e3 * lo).toFixed(1)})  lead front ${(1e3 * (G.valveAt(0, s) - G.LAP)).toFixed(1)} back ${(1e3 * (-G.valveAt(Math.PI, s) - G.LAP)).toFixed(1)}  cut-off ${(100 * f).toFixed(1)} / ${(100 * b).toFixed(1)}`);
  }
  for (const c of [0.05, 0.1, 0.15, 0.2, 0.25, 0.35, 0.5, 0.65]) out(`scale ${c}: die ${G.dieFor(c).toFixed(3)}`);
  expect(G.FULL_GEAR).toBeGreaterThan(0.5);
});

const set = (s: SteamSim, o: Record<string, number>) => {
  for (const k in o) s.setInput(k, o[k]);
};
const run = (s: SteamSim, t: number, hold?: number) => {
  for (let i = 0; i < t * 50; i++) {
    if (hold !== undefined) s.v = s.wheelV = hold;
    s.step(0.02);
  }
};
const notes = (s: SteamSim) => {
  for (const e of s.drainEvents()) if (e.kind === 'message') out(`      [${s.time.toFixed(0)} s] ${(e as { text: string }).text}`);
};
const line = (s: SteamSim, label: string) => {
  const o = s.outputs;
  out(
    `${label.padEnd(16)} ${(o.speed * 3.6).toFixed(0).padStart(4)} km/h  p ${(o.boilerP / 1e5).toFixed(1)} chest ${(o.chestP / 1e5).toFixed(1)} ex ${(o.exhaustP / 1e5).toFixed(2)} T ${o.steamTemp.toFixed(0)}  steam ${o.steam.toFixed(2)} feed ${o.feed.toFixed(1)} lvl ${o.level.toFixed(2)}  coal ${o.coal.toFixed(0)} fire ${o.firing.toFixed(0)}/min burn ${o.burn.toFixed(3)} draught ${o.draught.toFixed(0)} flame ${o.fireTemp.toFixed(0)} box ${o.smokeboxTemp.toFixed(0)}  P ${(o.power / 1e3).toFixed(0)} (${(o.powerR / 1e3).toFixed(0)} ${(o.powerM / 1e3).toFixed(0)} ${(o.powerL / 1e3).toFixed(0)}) kW TE ${(o.effort / 1e3).toFixed(0)} db ${(o.drawbar / 1e3).toFixed(0)} kN  eff ${(o.efficiency * 100).toFixed(1)}% ${o.steamPerKwh.toFixed(1)} kg/kWh pop ${o.popped.toFixed(1)}`,
  );
};

test('steam: raising steam and starting', () => {
  const s = new SteamSim();
  line(s, 'shed');
  set(s, { damper: 1, blower: 1 });
  for (let i = 0; i < 8; i++) {
    run(s, 10);
    line(s, `blower ${10 * (i + 1)} s`);
  }
  notes(s);
  set(s, { cutoff: 0.65, brake: 0 });
  run(s, 2);
  set(s, { regulator: 0.3 });
  for (const t of [1, 2, 3, 5, 5]) {
    run(s, t);
    line(s, 'start');
    out(`      water in cylinders ${s.outputs.cylWater.toFixed(1)} kg, iron ${s.outputs.cylTemp.toFixed(0)} C theta ${s.theta.toFixed(1)}`);
  }
  set(s, { cocks: 0, regulator: 0.6, cutoff: 0.4 });
  run(s, 15);
  line(s, '40 %');
  set(s, { cutoff: 0.25, regulator: 1 });
  for (let i = 0; i < 6; i++) {
    run(s, 20);
    line(s, '25 %');
  }
  notes(s);
});

test('steam: steady running', () => {
  for (const [kmh, cut, reg] of [[40, 0.4, 1], [60, 0.25, 1], [100, 0.15, 1], [100, 0.2, 1], [100, 0.25, 1], [100, 0.35, 1], [100, 0.45, 0.4], [130, 0.15, 1], [130, 0.25, 1], [160, 0.2, 1]] as const) {
    const s = new SteamSim();
    set(s, { damper: 1, blower: 1, train: 300, brake: 0 });
    run(s, 60);
    set(s, { cutoff: cut, cocks: 0, regulator: reg, blower: 0 });
    const t0 = Date.now();
    run(s, 60, kmh / 3.6);
    s.drainEvents();
    run(s, 30, kmh / 3.6);
    line(s, `${cut * 100} % reg ${reg}`);
    notes(s);
    if (kmh === 160) out(`cost ${((Date.now() - t0) / 90).toFixed(1)} ms per second`);
  }
});

test('hand: handling', () => {
  const ready = (o: Record<string, number> = {}) => {
    const s = new SteamSim();
    set(s, { damper: 1, blower: 0.6, ...o });
    run(s, 45);
    set(s, { cutoff: 0.65, brake: 0 });
    run(s, 2);
    return s;
  };
  for (const [name, reg, rail, sand, cocks] of [['gentle', 0.3, 1, 0, 1], ['wide open, dry', 1, 1, 0, 1], ['wide open, wet', 1, 0.5, 0, 1], ['wide open, wet, sand', 1, 0.5, 1, 1], ['cocks shut', 0.4, 1, 0, 0]] as const) {
    const s = ready();
    line(s, `${name} ready`);
    set(s, { regulator: reg, rail, sand, cocks });
    let peak = 0;
    let slip = 0;
    for (let i = 0; i < 600; i++) {
      s.step(0.02);
      peak = Math.max(peak, s.outputs.effort);
      slip = Math.max(slip, s.outputs.slip);
    }
    line(s, name);
    out(`      peak TE ${(peak / 1e3).toFixed(0)} kN  slip ${slip.toFixed(1)} m/s damage ${s.damage.toFixed(2)} water ${s.outputs.cylWater.toFixed(1)}`);
    notes(s);
  }
  const s = ready();
  set(s, { regulator: 0.4 });
  run(s, 12);
  set(s, { cocks: 0, regulator: 1, cutoff: 0.35, blower: 0 });
  run(s, 60);
  line(s, 'away');
  set(s, { grade: 10 });
  for (let i = 0; i < 3; i++) {
    run(s, 40);
    line(s, 'up 1 in 100');
  }
  set(s, { cutoff: 0.55 });
  for (let i = 0; i < 4; i++) {
    run(s, 40);
    line(s, 'long cut-off');
  }
  set(s, { regulator: 0, grade: 0 });
  run(s, 4);
  line(s, 'shut');
  notes(s);
  set(s, { brake: 0.6, blower: 0.3 });
  run(s, 30);
  line(s, 'brake');
  set(s, { brake: 0, cutoff: -0.5, regulator: 0.3 });
  run(s, 15);
  line(s, 'reverse');
  notes(s);
});
