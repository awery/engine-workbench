import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { clamp01, smoothstep } from '../../../core/mathx';
import { particleGasColor as gasColor } from '../../shared/gasColor';
import { FLOW } from '../../shared/rigkit';
import { BLAST, DRY_PIPE, HEADER, REGULATOR, TUBES, grateAt } from '../model/boiler';
import { exhaustPath, steamPipePath } from '../model/cylinders';
import { feedPath, injectorSteamPath, suctionPath, TANK } from '../model/frame';
import * as l from '../model/layout';
import { sandEnd } from '../model/running';
import type { SteamSim } from '../sim';
import { satT } from '../../shared/steamTable';

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
  /** m forward of the middle, for each valve as it is shown: right, inside, left */
  valves: number[];
}

const K = 273.15;
const S = l.SCALE;
const F = l.FIREBOX;
const B = l.BOILER;
const W = (x: number, y: number, z: number): THREE.Vector3 => l.toWorld(x, y, z);
const all = (pts: THREE.Vector3[]): THREE.Vector3[] => pts.map((p) => W(p.x, p.y, p.z));

/** Steam that has given up its work: a cool violet, so that it is not taken for the live steam. */
export const USED = 0x9d8cf0;
const WET = new THREE.Color(0xdfeef8);
const HOT = new THREE.Color(1.0, 0.72, 0.3);
const SMOKE = new THREE.Color(0.1, 0.09, 0.085);

/** Particles for all that flows in the locomotive: air, fire gas, live and used steam, feed water and sand. */
export class SteamFlows {
  private underGrate: FlowPath[] = [];
  private throughDoor: FlowPath[] = [];
  private flame: FlowPath[] = [];
  private tubes: FlowPath[] = [];
  private uptake: FlowPath[] = [];
  private rising: FlowPath[] = [];
  private toHeader: FlowPath;
  private elements: FlowPath[] = [];
  private pipes: FlowPath[] = [];
  private used: { path: FlowPath; k: number; end: number }[] = [];
  private jets: FlowPath[] = [];
  private feed: { paths: FlowPath[]; steam: FlowPath; live: boolean }[] = [];
  private sand: FlowPath[] = [];

  constructor(
    flows: FlowSystem,
    private sim: SteamSim,
  ) {
    const same = (c: number, n: number) => Array.from({ length: n }, () => c);

    // ── air: in at the damper, along the ashpan, up through the bars ──
    for (const x of [-0.6, 0, 0.6])
      for (const f of [0.2, 0.5, 0.8]) {
        const z = F.box[0] + (F.box[1] - F.box[0]) * f;
        const low = F.ringY - 0.42 - 0.1 * (1 - f);
        this.underGrate.push(
          flows.addPath({
            group: 'air',
            points: [W(x * 1.2, 0.85, F.box[0] - 1.1), W(x * 1.1, 1.05, F.box[0] - 0.45), W(x, F.ringY - 0.3, F.box[0] + 0.05), W(x, low, z - 0.2), W(x, F.ringY - 0.18, z), W(x, grateAt(z) + 0.02, z + 0.02), W(x, grateAt(z) + 0.32, z)],
            radius: 0.09 * S,
            taper: [1.6, 1],
            count: 46,
            size: 0.012,
            colors: same(FLOW.air, 5),
            fadeIn: 0.15,
            fadeOut: 0.12,
          }),
        );
      }
    for (const x of [-0.12, 0.12])
      this.throughDoor.push(
        flows.addPath({ group: 'air', points: [W(x * 3, F.door.y + 0.3, 7.0), W(x * 1.4, F.door.y + 0.06, 6.3), W(x, F.door.y, 5.9), W(x * 1.8, F.door.y + 0.02, 5.4), W(x * 2.6, 2.72, 4.95)], radius: 0.05 * S, taper: [2, 1.4], count: 40, size: 0.011, colors: same(FLOW.air, 4), fadeIn: 0.15, fadeOut: 0.25 }),
      );

    // ── gas: off the fire, back round the edge of the arch, forward over it and into the tubes ──
    for (const x of [-0.62, -0.31, 0, 0.31, 0.62])
      for (const z of [4.35, 5.0, 5.55]) {
        const over = 2.8 + 0.1 * Math.abs(x);
        const turn = Math.max(z + 0.12, F.arch.z1 + 0.14);
        this.flame.push(
          flows.addPath({
            group: 'gas',
            points: [W(x, grateAt(z) + 0.34, z), W(x, 1.98 + 0.06 * (z - 4), z + 0.08 + 0.4 * clamp01(5 - z)), W(x, 2.42, turn - 0.02), W(x * 0.94, over, turn - 0.05), W(x * 0.86, over + 0.08, 4.5), W(x * 0.8, over + 0.06, 3.7), W(x * 0.76, over, B.tubePlateBack + 0.05)],
            radius: 0.11 * S,
            count: 60,
            size: 0.014,
            colors: same(FLOW.exhaust, 5),
            fadeIn: 0.08,
            fadeOut: 0.06,
          }),
        );
      }
    // one tube in several, the big ones and the small ones
    const picked = [...TUBES.flues.filter((_, i) => i % 5 === 1), ...TUBES.small.filter((_, i) => i % 13 === 3)];
    const mids = B.chimney.z;
    picked.forEach((t, i) => {
      this.tubes.push(
        flows.addPath({ group: 'gas', points: [W(t.x, t.y, B.tubePlateBack + 0.04), W(t.x, t.y, 0), W(t.x, t.y, B.tubePlateFront - 0.02)], straight: true, radius: t.r * 0.55 * S, count: 90, size: t.r > 0.04 ? 0.009 : 0.007, colors: same(FLOW.exhaust, 7), fadeIn: 0.02, fadeOut: 0.03 }),
      );
      // out of the tubes, down in front of them, in under the petticoats and up with the jet
      const z = mids[i % 2];
      const side = Math.sign(t.x || 1) * (0.2 + 0.02 * (i % 5));
      this.uptake.push(
        flows.addPath({
          group: 'gas',
          points: [W(t.x, t.y, B.tubePlateFront - 0.02), W(t.x * 1.04, t.y * 0.5 + 1.28, B.tubePlateFront - 0.42), W(side * 1.7, 2.5, z + 0.42), W(side * 0.75, 2.6, z + 0.12), W(side * 0.36, 2.95, z), W(side * 0.3, 3.4, z), W(side * 0.45, 4.05, z)],
          radius: 0.05 * S,
          count: 46,
          size: 0.011,
          colors: same(FLOW.exhaust, 4),
          fadeIn: 0.03,
          fadeOut: 0.1,
        }),
      );
    });

    // ── live steam: off the water, up into the dome, through the regulator, along the dry pipe ──
    for (const [x, z] of [
      [0.35, 4.6],
      [-0.35, 3.4],
      [0.3, 2.2],
      [-0.3, -0.9],
      [0.25, -2.0],
    ])
      this.rising.push(
        flows.addPath({ group: 'steam', points: [W(x, 3.56, z), W(x, 3.66, z), W(x * 0.8, 3.69, (z + B.dome.z) / 2 + 0.2), W(x * 0.5, 3.74, B.dome.z + 0.16 * Math.sign(z - B.dome.z)), W(x * 0.4, 3.88, B.dome.z), W(0, REGULATOR.y + 0.06, B.dome.z)], radius: 0.03 * S, count: 36, size: 0.01, colors: same(0xdfeef8, 2), fadeIn: 0.2, fadeOut: 0.05 }),
      );
    this.toHeader = flows.addPath({ group: 'steam', points: [W(0, REGULATOR.y, B.dome.z), W(0, DRY_PIPE.y + 0.05, B.dome.z - 0.02), W(0, DRY_PIPE.y, B.dome.z - 0.14), W(0, DRY_PIPE.y, -1.2), W(0, DRY_PIPE.y, B.tubePlateFront), W(0, HEADER.y, HEADER.z + 0.06)], radius: 0.05 * S, count: 130, size: 0.01, colors: same(0xdfeef8, 2), fadeIn: 0.02, fadeOut: 0.03 });
    // through a flue to the firebox end and back, getting hotter all the way
    TUBES.flues
      .filter((_, i) => i % 5 === 1)
      .forEach((t) => {
        const e = 0.03;
        const end = B.tubePlateBack - 0.55;
        this.elements.push(
          flows.addPath({
            group: 'steam',
            points: [W(t.x * 0.95, HEADER.y - 0.06, HEADER.z + 0.06), W(t.x, t.y + e, B.tubePlateFront - 0.06), W(t.x, t.y + e, 0), W(t.x, t.y + e, end), W(t.x, t.y, end + 0.03), W(t.x, t.y - e, end), W(t.x, t.y - e, 0), W(t.x, t.y - e, B.tubePlateFront - 0.12), W(t.x * 0.95, HEADER.y - 0.06, HEADER.z - 0.06)],
            radius: 0.012 * S,
            count: 120,
            size: 0.0075,
            colors: same(0xdfeef8, 5),
            fadeIn: 0.02,
            fadeOut: 0.02,
          }),
        );
      });
    for (const k of [0, 1, 2]) {
      const way = all(steamPipePath(k));
      const last = steamPipePath(k)[5];
      way.push(W(last.x, l.VALVE_Y + 0.02, last.z));
      this.pipes.push(flows.addPath({ group: 'steam', points: way, radius: 0.045 * S, count: 80, size: 0.012, colors: same(0xffc070, 2), fadeIn: 0.04, fadeOut: 0.04 }));
    }

    // ── used steam: from each end of each chest to the foot of the blast pipe, and out by its two nozzles ──
    for (const k of [0, 1, 2])
      for (const end of [-1, 1]) this.used.push({ k, end, path: flows.addPath({ group: 'exhaust', points: all(exhaustPath(k, end)), radius: 0.036 * S, count: 60, size: 0.012, colors: same(USED, 2), fadeIn: 0.05, fadeOut: 0.05 }) });
    const mid = (mids[0] + mids[1]) / 2;
    for (const z of mids)
      for (const a of [0, 1.57, 3.14, 4.71]) {
        const c = Math.cos(a);
        const s = Math.sin(a);
        this.jets.push(
          flows.addPath({ group: 'exhaust', points: [W(0.06 * c, BLAST.base, mid + 0.06 * s), W(0.05 * c, 2.12, (mid + z) / 2 + 0.05 * s), W(0.045 * c, BLAST.nozzle, z + 0.045 * s), W(0.08 * c, 2.75, z + 0.08 * s), W(0.09 * c, BLAST.choke, z + 0.09 * s), W(0.11 * c, 4.05, z + 0.11 * s)], radius: 0.03 * S, count: 60, size: 0.012, colors: same(USED, 3), fadeIn: 0.04, fadeOut: 0.12 }),
        );
      }

    // ── feed water: tank, injector, clack box ──
    for (const s of [1, -1]) {
      const y0 = -l.PIT;
      const lead = s > 0 ? [W(TANK.x, y0 + 0.32, TANK.z - TANK.r), W(-1.45, y0 + 0.12, 8.22), W(0, y0 + 0.08, 8.3)] : [W(TANK.x, y0 + 0.32, TANK.z - TANK.r)];
      const suction = flows.addPath({ group: 'water', points: [...lead, ...all(suctionPath(s))], radius: 0.02 * S, count: 60, size: 0.009, colors: same(FLOW.coolant, 2), fadeIn: 0.03, fadeOut: 0.03 });
      const f = feedPath(s);
      const clack = f[f.length - 1];
      const deliver = flows.addPath({ group: 'water', points: [...all(f), W(clack.x, clack.y, clack.z), W(clack.x - s * 0.2, clack.y - 0.05, clack.z), W(clack.x - s * 0.28, clack.y - 0.45, clack.z + 0.3)], radius: 0.016 * S, count: 170, size: 0.009, colors: same(FLOW.coolant, 3), fadeIn: 0.02, fadeOut: 0.06 });
      const steam = flows.addPath({ group: s > 0 ? 'steam' : 'exhaust', points: all(injectorSteamPath(s)), radius: 0.018 * S, count: s > 0 ? 40 : 110, size: 0.0085, colors: [s > 0 ? 0xdfeef8 : USED], fadeIn: 0.04, fadeOut: 0.04 });
      this.feed.push({ paths: [suction, deliver], steam, live: s > 0 });
      for (const k of [0, 1]) {
        const e = sandEnd(s, k);
        this.sand.push(flows.addPath({ group: 'sand', points: [W(s * 0.8, 0.5, e.z - 0.05), W(e.x, e.y + 0.05, e.z), W(s * 0.75, 0.01, l.AXLES[k] - 0.12)], radius: 0.012 * S, count: 24, size: 0.006, colors: [0xd8b478], fadeIn: 0.05, fadeOut: 0.1 }));
      }
    }
  }

  update(f: FlowFrame): void {
    const sim = this.sim;
    const pace = f.pace;
    const run = (paths: FlowPath[], speed: number, amount: number) => {
      for (const p of paths) {
        p.speed = speed * pace;
        p.density = clamp01(amount);
        p.alpha = 0.35 + 0.65 * clamp01(amount * 3);
      }
    };
    const paint = (p: FlowPath, at: (t: number, out: THREE.Color) => void) => p.colors.forEach((c, i) => at(p.colors.length > 1 ? i / (p.colors.length - 1) : 0, c));

    // ── air and gas ──
    const under = clamp01(sim.airGrate / 5);
    const door = clamp01(sim.airDoor / 1.6);
    const gas = clamp01(sim.gasFlow / 6);
    run(this.underGrate, 0.12 + 0.75 * under, under > 0.004 ? 0.2 + 0.8 * under : 0);
    run(this.throughDoor, 0.12 + 0.7 * door, door > 0.02 ? 0.25 + 0.75 * door : 0);
    const amount = gas > 0.004 ? 0.22 + 0.78 * gas : 0;
    run(this.flame, 0.12 + 0.9 * gas, amount);
    run(this.tubes, 0.15 + 1.5 * gas, amount);
    run(this.uptake, 0.14 + 1.1 * gas, amount);
    const smoky = clamp01(sim.smoke) * 0.85;
    const dirty = (T: number, c: THREE.Color) => gasColor(T, c).lerp(SMOKE, smoky);
    for (const p of this.flame) paint(p, (t, c) => dirty(sim.flameT + K + (1 - t) * 60 * sim.burn, c));
    // most of the heat is given up in the first metre or two
    for (const p of this.tubes) paint(p, (t, c) => dirty(sim.smokeboxT + (sim.tubeT - sim.smokeboxT) * Math.exp(-3.1 * t) + K, c));
    for (const p of this.uptake) paint(p, (_, c) => dirty(sim.smokeboxT + K, c));

    // ── live steam ──
    const steam = clamp01(sim.steamFlow / 3.6);
    const flows = steam > 0.004 ? 0.25 + 0.75 * steam : 0;
    run(this.rising, 0.1 + 0.4 * steam, flows * 0.8);
    run([this.toHeader], 0.2 + 1.3 * steam, flows);
    run(this.elements, 0.25 + 1.5 * steam, flows);
    run(this.pipes, 0.18 + 1.0 * steam, flows);
    const wet = satT(sim.boilerP);
    const warmth = (T: number) => smoothstep(0, 1, (T - wet) / 190);
    const super_ = warmth(sim.steamTemp);
    for (const p of this.elements) paint(p, (t, c) => c.copy(WET).lerp(HOT, super_ * t));
    for (const p of this.pipes) paint(p, (_, c) => c.copy(WET).lerp(HOT, super_));

    // ── used steam: each end of each cylinder in its turn ──
    const out = steam;
    for (const { path, k, end } of this.used) {
      const s = f.valves[k] ?? 0;
      const open = smoothstep(0.002, 0.03, end < 0 ? -s : s);
      path.speed = (0.1 + (0.2 + 1.2 * out) * open) * pace;
      path.density = out > 0.004 ? (0.12 + 0.88 * open) * (0.3 + 0.7 * out) : 0;
      path.alpha = 0.25 + 0.75 * open;
    }
    run(this.jets, 0.25 + 2.2 * out, out > 0.004 ? 0.25 + 0.75 * out : 0);

    // ── feed ──
    for (const side of this.feed) {
      const on = side.live ? sim.outputs.injector > 0.5 : sim.outputs.exhaustInjector > 0.5;
      run(side.paths, on ? 0.5 : 0, on ? 0.9 : 0);
      run([side.steam], on ? 0.6 : 0, on ? 0.8 : 0);
    }
    const sand = sim.inputs.sand > 0.5 ? 1 : 0;
    run(this.sand, 0.35, sand);
  }
}
