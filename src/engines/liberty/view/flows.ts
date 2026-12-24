import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { clamp01, smoothstep } from '../../../core/mathx';
import { FLOW } from '../../shared/rigkit';
import { bypassPath, exhaustPath, mainPath } from '../model/cylinders';
import * as l from '../model/layout';
import { condensatePath, feedPath, seaPath, TUBES } from '../model/plant';
import { VALVES } from '../params';
import type { LibertySim } from '../sim';
import { steamColor } from './steamColor';

const S = l.SCALE;
const W = (x: number, y: number, z: number): THREE.Vector3 => l.toWorld(x, y, z);
const all = (pts: THREE.Vector3[]): THREE.Vector3[] => pts.map((p) => W(p.x, p.y, p.z));
const same = (c: number, n: number): number[] => Array.from({ length: n }, () => c);
const C = l.CONDENSER;
const V = l.CHEST.y;

/** What goes through the ports of one end of one cylinder. */
interface Port {
  k: number;
  /** 1 the upper end, -1 the lower one */
  end: number;
  admit: FlowPath[];
  leave: FlowPath[];
}

/** Particles for the steam on its way from the main to the condenser, for the water it becomes, and for the sea that cools it. */
export class LibertyFlows {
  private main: FlowPath;
  private bypass: FlowPath[] = [];
  private ports: Port[] = [];
  private toCondenser: FlowPath[] = [];
  private rain: FlowPath[] = [];
  private condensate: FlowPath;
  private feed: FlowPath;
  private sea: FlowPath[] = [];
  private tubes: { path: FlowPath; back: boolean }[] = [];
  private wake: FlowPath[] = [];
  private c = new THREE.Color();

  constructor(
    flows: FlowSystem,
    private sim: LibertySim,
  ) {
    const T = l.THROTTLE;
    const z0 = l.CHEST.z[0];
    this.main = flows.addPath({ group: 'steam', points: [...all(mainPath()), W(0, V + 0.12, T.z), W(0, V, T.z + 0.14), W(0, V, z0 - 0.33)], radius: 0.055 * S, count: 110, size: 0.012, colors: same(0xffc070, 2), fadeIn: 0.04, fadeOut: 0.04 });
    for (const k of [1, 2]) this.bypass.push(flows.addPath({ group: 'steam', points: all(bypassPath(k)), radius: 0.012 * S, count: 90, size: 0.008, colors: same(0xffc070, 2), fadeIn: 0.03, fadeOut: 0.03 }));

    // ── HP: the live steam goes in from the middle of the piston valve, the used steam leaves at the ends of the chest and passes along both flanks ──
    const topY = l.CYL.cover - V - 0.045;
    const lowY = V - l.CYL.bottom - 0.045;
    for (const end of [1, -1]) {
      const e = end > 0 ? topY : lowY;
      const p = l.CHEST.port[0] + VALVES[0].port / 2;
      const admit = [0.05, -0.05].map((x) =>
        flows.addPath({ group: 'steam', points: [W(x, V + end * 0.05, z0 - 0.23), W(x * 1.4, V + end * 0.16, z0 - 0.02), W(x * 1.6, V + end * 0.27, z0 + 0.1), W(x, V + end * p, z0 + 0.21), W(x, V + end * (p + 0.1), z0 + 0.36), W(x, V + end * e, -0.36), W(x * 2, V + end * e, -0.18), W(x * 3, V + end * (e - 0.16), 0.04)], radius: 0.03 * S, count: 44, size: 0.011, colors: same(0xffc070, 2), fadeIn: 0.06, fadeOut: 0.2 }),
      );
      const leave = [1, -1].map((s) =>
        flows.addPath({
          group: 'work',
          points: [W(s * 0.1, V + end * (e - 0.12), 0.05), W(s * 0.05, V + end * e, -0.2), W(s * 0.05, V + end * e, -0.36), W(s * 0.05, V + end * (p + 0.1), z0 + 0.36), W(s * 0.06, V + end * p, z0 + 0.2), W(s * 0.09, V + end * (p + 0.13), z0 + 0.06), W(s * 0.24, V + end * 0.6, z0 + 0.02), W(s * 0.385, V + end * 0.45, z0 + 0.12), W(s * 0.395, V + end * 0.14, -0.5), W(s * 0.4, V, -0.1), W(s * 0.4, V, 0.4), W(s * 0.36, V, 0.72), W(s * 0.32, V + end * 0.1, 0.92)],
          radius: 0.035 * S,
          count: 90,
          size: 0.011,
          colors: same(0xf06090, 4),
          fadeIn: 0.06,
          fadeOut: 0.06,
        }),
      );
      this.ports.push({ k: 0, end, admit, leave });
    }

    // ── MP and LP: in past the outer edge of the flat valve, out through the hollow in it ──
    for (const k of [1, 2])
      for (const end of [1, -1]) {
        const e = end > 0 ? topY : lowY;
        const zf = l.CHEST.face[k];
        const zc = l.CYL.z[k];
        const wall = zc - l.outerR(k);
        const p = l.CHEST.port[k] + VALVES[k].port / 2;
        const lanes = k === 1 ? [-0.24, 0, 0.24] : [-0.42, -0.14, 0.14, 0.42];
        const admit = lanes.map((x) =>
          flows.addPath({ group: 'work', points: [W(x * 1.1, V + end * 0.5, zf - 0.27), W(x, V + end * 0.42, zf - 0.1), W(x, V + end * (p + 0.05), zf - 0.03), W(x, V + end * (p + 0.01), zf + 0.05), W(x, V + end * (p + e) * 0.5, (zf + wall) / 2 + 0.03), W(x, V + end * e, wall - 0.01), W(x, V + end * e, wall + 0.12), W(x * 0.9, V + end * (e - 0.2), zc - 0.05)], radius: 0.04 * S, count: 40, size: 0.012, colors: same(0xf06090, 2), fadeIn: 0.1, fadeOut: 0.2 }),
        );
        const leave = lanes.map((x) => {
          const start = [W(x * 0.9, V + end * (e - 0.16), zc - 0.05), W(x, V + end * e, wall + 0.12), W(x, V + end * e, wall - 0.01), W(x, V + end * (p + e) * 0.5, (zf + wall) / 2 + 0.03), W(x, V + end * p, zf + 0.04), W(x, V + end * 0.14, zf - 0.035), W(x, V + end * 0.03, zf + 0.02)];
          const s = Math.sign(x || end);
          const on =
            k === 1
              ? [W(x + s * 0.12, V, zf + 0.12), W(s * 0.54, V, zf + 0.22), W(s * 0.565, V, 1.7), W(s * 0.565, V, 2.2), W(s * 0.5, V, 2.56), W(s * 0.46, V + end * 0.12, 2.74)]
              : [W(x - 0.1, V, zf + 0.1), W(-0.66, V - 0.04, zf + 0.13), W(-0.84, V - 0.25, zf + 0.26), W(-0.95, l.OUTLET.y, l.OUTLET.z), W(-1.2, l.OUTLET.y, l.OUTLET.z)];
          return flows.addPath({ group: k === 1 ? 'work' : 'exhaust', points: [...start, ...on], radius: 0.035 * S, count: 64, size: 0.012, colors: same(0x8f7cf0, 4), fadeIn: 0.08, fadeOut: 0.05 });
        });
        this.ports.push({ k, end, admit, leave });
      }

    // ── down the exhaust pipe, over the tubes, and off them as water ──
    const down = exhaustPath();
    const spread: [number, number][] = [
      [-0.45, -0.5],
      [0.4, 0.1],
      [-0.2, 0.7],
      [0.35, 1.2],
      [-0.4, 1.6],
      [0.15, 2.1],
      [-0.1, 2.7],
    ];
    for (const [x, z] of spread) {
      const u = x * 0.45;
      const path = down.map((p, i) => (i < 2 ? W(p.x, p.y + u * 0.6, p.z + u * 0.6) : W(p.x + u * 0.5, p.y, p.z + u * 0.4)));
      this.toCondenser.push(flows.addPath({ group: 'exhaust', points: [...path, W(C.x + x * 0.4, C.y + 0.56, l.INLET.z + (z - l.INLET.z) * 0.3), W(C.x + x * 0.8, C.y + 0.5, z), W(C.x + x, C.y + 0.3, z), W(C.x + x, C.y + 0.02, z)], radius: 0.09 * S, count: 90, size: 0.013, colors: same(0x7f6cf0, 3), fadeIn: 0.03, fadeOut: 0.18 }));
      this.rain.push(flows.addPath({ group: 'water', points: [W(C.x + x, C.y + 0.05, z), W(C.x + x * 0.95, C.y - 0.3, z), W(C.x + x * 0.8, C.y - C.r + l.HOTWELL, z)], radius: 0.13 * S, count: 40, size: 0.007, colors: same(0x4fc3f0, 2), fadeIn: 0.1, fadeOut: 0.05 }));
    }
    const P = l.PUMP;
    this.condensate = flows.addPath({ group: 'water', points: [W(C.x, C.y - C.r + 0.08, 1.6), W(C.x, C.y - C.r + 0.05, 2.4), ...all(condensatePath()), W(P.x, -0.55, P.z - 0.12), W(P.x + 0.2, -0.1, P.z), W(P.x + 0.2, P.top - 0.4, P.z), W(P.x - 0.1, P.top - 0.1, P.z + 0.05)], radius: 0.03 * S, count: 110, size: 0.01, colors: same(0x4fc3f0, 2), fadeIn: 0.04, fadeOut: 0.03 });
    this.feed = flows.addPath({ group: 'water', points: all(feedPath()), radius: 0.018 * S, count: 90, size: 0.009, colors: same(0x4fc3f0, 2), fadeIn: 0.02, fadeOut: 0.04 });

    // ── the sea: in, along the lower tubes, round, back along the upper ones, out ──
    const s = seaPath();
    const box = C.z0 - 0.2;
    for (const p of [s.suction, s.delivery, s.out]) this.sea.push(flows.addPath({ group: 'sea', points: all(p), radius: 0.085 * S, count: 70, size: 0.012, colors: same(FLOW.coolant, 2), fadeIn: 0.04, fadeOut: 0.04 }));
    TUBES.filter((_, i) => i % 17 === 5).forEach((t, i) => {
      const back = t.y > 0;
      const [a, b] = back ? [C.z1 + 0.05, box] : [box, C.z1 + 0.05];
      this.tubes.push({ back, path: flows.addPath({ group: 'sea', points: [W(C.x + t.x, C.y + t.y, a), W(C.x + t.x, C.y + t.y, 1), W(C.x + t.x, C.y + t.y, b)], straight: true, radius: 0.009 * S, count: 60, size: 0.0085, colors: same(FLOW.coolant, 3), fadeIn: 0.02, fadeOut: 0.02 }) });
      if (i % 2) return;
      this.sea.push(flows.addPath({ group: 'sea', points: back ? [W(C.x + t.x, C.y - t.y, C.z1 + 0.05), W(C.x + t.x, C.y - t.y * 0.6, C.z1 + 0.19), W(C.x + t.x, C.y + t.y * 0.6, C.z1 + 0.19), W(C.x + t.x, C.y + t.y, C.z1 + 0.05)] : [W(C.x - C.r + 0.05, C.y - 0.3, box), W(C.x + t.x * 0.4, C.y + t.y * 0.9, box), W(C.x + t.x, C.y + t.y, C.z0 - 0.02)], radius: 0.05 * S, count: 26, size: 0.01, colors: same(FLOW.coolant, 2), fadeIn: 0.1, fadeOut: 0.1 }));
    });

    // ── the water the propeller throws aft ──
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const r = 1.3 + 0.9 * ((i * 7) % 3) / 2;
      const pts: THREE.Vector3[] = [];
      for (let n = 0; n <= 5; n++) {
        const b = a - (n > 1 ? (n - 1) * 0.24 : 0);
        const q = r * (n > 1 ? 0.93 : 1.08);
        pts.push(W(q * Math.sin(b), q * Math.cos(b), l.PROP.z - 0.9 + n * 0.72));
      }
      this.wake.push(flows.addPath({ group: 'sea', points: pts, radius: 0.12 * S, count: 26, size: 0.013, colors: same(0x5fd0e8, 2), fadeIn: 0.2, fadeOut: 0.35 }));
    }
  }

  /** @param pace how much slower than life the particles should move; `valves` height of each valve above its middle as shown, m */
  update(f: { pace: number; valves: number[] }): void {
    const { sim, c } = this;
    const set = (p: FlowPath, speed: number, amount: number) => {
      p.speed = speed * f.pace;
      p.density = clamp01(amount);
      p.alpha = 0.35 + 0.65 * clamp01(amount * 3);
    };
    const paint = (p: FlowPath, a: number, b = a) => p.colors.forEach((q, i) => q.copy(steamColor(a + ((b - a) * i) / Math.max(1, p.colors.length - 1), c)));

    const steam = clamp01(sim.steamFlow / 3.6);
    const amount = steam > 0.006 ? 0.22 + 0.78 * steam : 0;
    const open = clamp01(sim.inputs.throttle * 8);
    set(this.main, 0.12 + 0.9 * steam, amount * open);
    paint(this.main, sim.boilerP, sim.chest[0].p);
    const by = sim.inputs.stopValve > 0.5 ? clamp01(sim.inputs.bypass) : 0;
    this.bypass.forEach((p, i) => {
      set(p, 0.2 + 0.7 * by, by > 0.02 ? 0.3 + 0.7 * by : 0);
      paint(p, sim.boilerP, sim.chest[i + 1].p);
    });

    // ── through the ports: only while the valve uncovers them ──
    const turning = Math.abs(sim.omega) > 0.02 ? 1 : 0;
    for (const { k, end, admit, leave } of this.ports) {
      const spec = VALVES[k];
      const x = (spec.type === 'in' ? 1 : -1) * end * (f.valves[k] ?? 0);
      const live = smoothstep(0, 0.018, x - spec.lap);
      const out = smoothstep(0, 0.03, -x - spec.exhaustLap);
      const here = end > 0 ? sim.cyl[k].top.p : sim.cyl[k].bottom.p;
      const before = sim.chest[k].p;
      const after = k < 2 ? sim.chest[k + 1].p : sim.condP;
      const flows = turning && sim.chest[k].p > 0.12e5 ? amount : 0;
      for (const p of admit) {
        set(p, 0.35 + 1.3 * steam, flows * live);
        p.alpha = live;
        paint(p, before, here);
      }
      for (const p of leave) {
        set(p, 0.2 + 1.1 * steam * (0.3 + 0.7 * out), flows * (0.15 + 0.85 * out));
        p.alpha = 0.25 + 0.75 * out;
        paint(p, Math.max(after, here * 0.6 + after * 0.4), after);
      }
    }

    // ── condenser ──
    const done = clamp01(sim.condensing / 3.6);
    const falls = done > 0.006 ? 0.25 + 0.75 * done : 0;
    for (const p of this.toCondenser) {
      set(p, 0.12 + 0.75 * done, falls);
      paint(p, sim.condP);
    }
    for (const p of this.rain) set(p, 0.6, falls);
    const pumped = clamp01(Math.abs(sim.outputs.rpm) / 76) * falls;
    set(this.condensate, 0.1 + 0.5 * pumped, pumped > 0.02 ? 0.3 + 0.7 * pumped : 0);
    const feed = clamp01(sim.feed / 4);
    set(this.feed, 0.1 + 0.6 * feed, pumped > 0.02 && feed > 0.02 ? 0.3 + 0.7 * feed : 0);

    // ── sea ──
    const sea = clamp01(sim.circFlow);
    for (const p of this.sea) set(p, 0.1 + 0.6 * sea, sea > 0.02 ? 0.25 + 0.75 * sea : 0);
    for (const { path } of this.tubes) set(path, 0.15 + 0.7 * sea, sea > 0.02 ? 0.3 + 0.7 * sea : 0);
    const revs = sim.outputs.rpm / 76;
    for (const p of this.wake) set(p, 0.9 * revs, Math.abs(revs) > 0.04 ? 0.2 + 0.6 * clamp01(Math.abs(revs)) : 0);
  }
}
