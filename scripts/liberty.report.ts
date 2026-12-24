import { test } from 'vitest';
import { LibertySim } from '../src/engines/liberty/sim';

const out = (...a: unknown[]) => console.log(a.join(' '));
const set = (s: LibertySim, o: Record<string, number>) => {
  for (const k in o) s.setInput(k, o[k]);
};
const run = (s: LibertySim, t: number) => {
  for (let i = 0; i < t * 50; i++) s.step(0.02);
};
const notes = (s: LibertySim) => {
  for (const e of s.drainEvents()) if (e.kind === 'message') out(`      [${s.time.toFixed(0)} s] ${(e as { text: string }).text}`);
};
const line = (s: LibertySim, label: string) => {
  const o = s.outputs;
  const bar = (p: number) => (p / 1e5).toFixed(2);
  out(
    `${label.padEnd(14)} ${o.rpm.toFixed(1).padStart(6)} rpm ${o.knots.toFixed(1)} kn  p ${bar(o.boilerP)} ${bar(o.chestP)} ${bar(o.receiver1)} ${bar(o.receiver2)} vac ${(o.vacuum / 3386.39).toFixed(1)}" T ${o.condTemp.toFixed(0)}  ihp ${(o.power / 745.7).toFixed(0)} (${[o.powerHP, o.powerMP, o.powerLP].map((p) => (p / 745.7).toFixed(0)).join(' ')}) shaft ${(o.shaftPower / 1e3).toFixed(0)} kW thrust ${(o.thrust / 1e3).toFixed(0)}  steam ${o.steam.toFixed(2)} ${o.steamPerKwh.toFixed(1)} kg/kWh oil ${(o.oil * 3600).toFixed(0)} kg/h lit ${o.lit.toFixed(1)} eff ${(100 * o.efficiency).toFixed(1)}  walls ${o.wallHP.toFixed(0)} ${o.wallMP.toFixed(0)} ${o.wallLP.toFixed(0)} water ${o.water.toFixed(1)}  pins ${[o.pinHP, o.pinMP, o.pinLP, o.mains, o.guides].map((x) => x.toFixed(0)).join(' ')} dmg ${o.damage.toFixed(2)}`,
  );
};

/** Warm, vacuum up, at sea: as after the start procedure. */
const atSea = (o: Record<string, number> = {}): LibertySim => {
  const s = new LibertySim();
  s.cyl.forEach((c, k) => (c.wall = [190, 140, 90][k]));
  set(s, { circ: 1, service: 1, stopValve: 1, gear: 1, drains: 1 });
  run(s, 4);
  set(s, { throttle: 0.4, bypass: 0.2 });
  run(s, 15);
  set(s, { drains: 0, bypass: 0, throttle: 0.7 });
  run(s, 40);
  set(s, { throttle: 1, ...o });
  run(s, 150);
  s.drainEvents();
  return s;
};

test('start: warming through and getting under way', () => {
  const s = new LibertySim();
  line(s, 'alongside');
  set(s, { circ: 1, service: 1, turning: 1, stopValve: 1, bypass: 0.25, throttle: 0.05 });
  for (let i = 0; i < 6; i++) {
    run(s, 15);
    line(s, 'warming');
  }
  set(s, { turning: 0, gear: 1 });
  run(s, 4);
  set(s, { throttle: 0.2 });
  for (let i = 0; i < 6; i++) {
    run(s, 5);
    line(s, 'slow');
  }
  set(s, { drains: 0, bypass: 0, throttle: 0.5 });
  for (let i = 0; i < 6; i++) {
    run(s, 15);
    line(s, 'half');
  }
  set(s, { throttle: 1 });
  for (let i = 0; i < 8; i++) {
    run(s, 20);
    line(s, 'full');
  }
  notes(s);
});

test('sea: steady running', () => {
  for (const o of [{}, { linkHP: 0, linkMP: 0, linkLP: 0 }, { linkHP: 0.6, linkMP: 0.4, linkLP: 0.2 }, { linkHP: 1, linkMP: 1, linkLP: 1 }, { linkLP: 0.8 }, { linkMP: 0.8 }, { linkHP: 0.8 }, { throttle: 0.4 }, { sea: 30 }]) {
    const t0 = Date.now();
    const s = atSea(o as Record<string, number>);
    line(s, JSON.stringify(o).slice(1, 15));
    if (Object.keys(o).length === 0) out(`cost ${((Date.now() - t0) / 209).toFixed(1)} ms per second`);
    notes(s);
  }
});

test('astern: stopping and going back', () => {
  const s = atSea();
  line(s, 'full ahead');
  set(s, { throttle: 0, telegraph: 3 });
  for (let i = 0; i < 4; i++) {
    run(s, 3);
    line(s, 'shut');
  }
  set(s, { gear: -1 });
  run(s, 6);
  line(s, 'gear astern');
  set(s, { throttle: 0.4 });
  for (let i = 0; i < 6; i++) {
    run(s, 3);
    line(s, 'steam');
  }
  set(s, { throttle: 0.6 });
  for (let i = 0; i < 8; i++) {
    run(s, 15);
    line(s, 'astern');
  }
  notes(s);
});

test('start: from every crank angle', () => {
  for (const g of [1, -1])
    for (let d = 0; d < 360; d += 30) {
      const s = atSea();
      set(s, { throttle: 0, gear: g, moored: 1 });
      run(s, 30);
      s.theta = (d * Math.PI) / 180;
      s.omega = 0;
      run(s, 1);
      set(s, { throttle: 0.35 });
      let t = 0;
      while (Math.abs(s.outputs.rpm) < 8 && t < 10) {
        run(s, 0.1);
        t += 0.1;
      }
      let help = 0;
      if (t >= 10) {
        set(s, { bypass: 0.7 });
        while (Math.abs(s.outputs.rpm) < 8 && help < 10) {
          run(s, 0.1);
          help += 0.1;
        }
      }
      run(s, 5);
      out(`gear ${g} from ${d}: ${t.toFixed(1)} s${help ? `, with bypass ${help.toFixed(1)}` : ''} -> ${s.outputs.rpm.toFixed(0)} rpm dmg ${s.outputs.damage.toFixed(2)}`);
    }
});

test('faults: what each does', () => {
  for (const f of ['', 'airLeak', 'airPump', 'weed', 'condLeak', 'hpRings', 'mpValve', 'eccentric', 'dryPin', 'burners']) {
    const s = atSea();
    if (f) s.setFault(f, true);
    run(s, 150);
    line(s, f || 'none');
    notes(s);
  }
});

test('odd: heavy sea, cold start, circulating pump off, water', () => {
  let s = atSea({ seaState: 1 });
  let lo = 999, hi = 0;
  for (let i = 0; i < 40; i++) {
    run(s, 0.5);
    lo = Math.min(lo, s.outputs.rpm);
    hi = Math.max(hi, s.outputs.rpm);
  }
  line(s, `storm`);
  out(`   rpm ${lo.toFixed(0)}..${hi.toFixed(0)}`);
  notes(s);
  s = atSea();
  set(s, { circ: 0 });
  for (let i = 0; i < 5; i++) {
    run(s, 20);
    line(s, 'no circ');
  }
  notes(s);
  s = new LibertySim();
  set(s, { circ: 1, stopValve: 1, gear: 1, drains: 0, throttle: 0.4 });
  for (let i = 0; i < 6; i++) {
    run(s, 5);
    line(s, 'cold');
  }
  notes(s);
});
