import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { clamp01, smoothstep } from '../../../core/mathx';
import { particleGasColor as gasColor } from '../../shared/gasColor';
import { FLOW } from '../../shared/rigkit';
import { DESIGN } from '../cycle';
import * as m from '../model';
import type { OlympusSim } from '../sim';

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
  /** 0..1: the compressors are surging, and the flow through them has turned round */
  surge: number;
  /** 0..1 of the way from the take-off angle of the buckets to reverse */
  reverse: number;
}

const DEG = Math.PI / 180;
const S = m.SCALE;
const AMBER = new THREE.Color(1.1, 0.62, 0.2);
const FIRE = new THREE.Color(1.25, 0.85, 0.35);
const tmp = new THREE.Color();

/** Points in the engine's metres, as the flows want them: in the world, where the engine is drawn at its scale. */
const P = (r: number, a: number, z: number): THREE.Vector3 => m.polar(r, a, z).multiplyScalar(S);
const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).multiplyScalar(S);
const W = (pts: THREE.Vector3[]): THREE.Vector3[] => pts.map((p) => p.clone().multiplyScalar(S));

/** Particles for everything that flows in the Olympus: air, gas, reheat, fuel, oil, start air and current. */
export class OlympusFlows {
  /** air drawn in while standing still, and rammed in at speed */
  private drawn: FlowPath[] = [];
  private rammed: FlowPath[] = [];
  private viaVane: FlowPath[] = [];
  private spill: FlowPath[] = [];
  private core: FlowPath[] = [];
  private chamberAir: FlowPath[] = [];
  private cooling: FlowPath[] = [];
  private tertiary: FlowPath[] = [];
  private gas: FlowPath[] = [];
  private jet: FlowPath[] = [];
  private reversed: FlowPath[] = [];
  private fuelSupply: FlowPath[] = [];
  private fuelBurners: FlowPath[] = [];
  private vapour: FlowPath[] = [];
  private reheatFuel: FlowPath[] = [];
  private reheatSpray: FlowPath[] = [];
  private oilFeed: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private bleed: FlowPath;
  private hose: FlowPath;
  private harness: FlowPath;
  private leads: FlowPath[] = [];

  constructor(
    flows: FlowSystem,
    private sim: OlympusSim,
  ) {
    const L = m.LINER;
    const air = (n: number) => Array.from({ length: n }, () => FLOW.air);

    // ── the intake: a lane for each part of the mouth, gathered to a ring at the engine's face ──
    for (const x of [-0.42, -0.14, 0.14, 0.42])
      for (const row of [0, 1, 2]) {
        const yLip = -0.3 + 0.24 * row;
        const yMouth = -0.22 + 0.32 * row;
        const a = Math.atan2(-0.4 + 0.4 * row, x);
        const r = Math.min(0.5, Math.max(0.3, Math.hypot(x, -0.4 + 0.4 * row)));
        const inside = [V(x, yLip, 3.6), V(x, -0.36 + 0.33 * row, 3.0), V(r * Math.cos(a), r * Math.sin(a), 2.3), P(r, a, 1.95)];
        const add = (list: FlowPath[], ahead: THREE.Vector3[]) =>
          list.push(flows.addPath({ group: 'air', points: [...ahead, ...inside], radius: 0.05 * S, taper: [2.2, 1], count: 90, size: 0.013, colors: air(5), fadeIn: 0.18, fadeOut: 0.03 }));
        add(this.drawn, [V(x * 2.4, -0.9 + 1.1 * row, 5.7), V(x * 1.5, -0.45 + 0.6 * row, 4.8), V(x, yMouth, 4.2)]);
        add(this.rammed, [V(x, -0.25 + 0.34 * row, 6.6), V(x, -0.24 + 0.33 * row, 5.2), V(x, -0.24 + 0.27 * row, 4.3)]);
      }
    for (const x of [-0.34, 0, 0.34]) {
      this.viaVane.push(
        flows.addPath({ group: 'air', points: [V(x, -1.0, 3.75), V(x, -0.78, 3.35), V(x, -0.6, 3.08), V(x, -0.38, 2.78), V(x * 0.9, -0.36, 2.35), V(x * 0.9, -0.38, 1.95)], radius: 0.04 * S, taper: [2.4, 1], count: 60, size: 0.012, colors: air(3), fadeIn: 0.15, fadeOut: 0.05 }),
      );
      this.spill.push(
        flows.addPath({ group: 'air', points: [V(x, -0.2, 3.62), V(x, -0.36, 3.3), V(x, -0.52, 3.0), V(x, -0.74, 2.66), V(x, -0.92, 2.1), V(x, -1.02, 1.2)], radius: 0.05 * S, taper: [0.8, 2.6], count: 90, size: 0.013, colors: air(3), fadeIn: 0.05, fadeOut: 0.35 }),
      );
    }

    // ── through both compressors ──
    for (let k = 0; k < 10; k++) {
      const a = (18 + 36 * k) * DEG;
      const mid = (z: number, f = 0.5) => P(m.innerR(z) + (m.outerR(z) - m.innerR(z)) * f, a, z);
      this.core.push(
        flows.addPath({
          group: 'air',
          points: [P(0.4, a, 2.05), mid(1.7), mid(1.4), mid(1.1), mid(0.8), mid(0.6), mid(0.46), mid(0.3), mid(0.1), mid(-0.1), mid(-0.2)],
          radius: 0.03 * S,
          taper: [2.6, 0.8],
          count: 110,
          size: 0.011,
          colors: air(6),
          fadeIn: 0.05,
          fadeOut: 0.02,
        }),
      );
    }

    // ── air round the liner: in through the burners, the primary holes and the dilution holes ──
    const chamber = (points: THREE.Vector3[], count: number, radius = 0.008) =>
      this.chamberAir.push(flows.addPath({ group: 'air', points, radius: radius * S, count, size: 0.01, colors: air(3), fadeIn: 0.04, fadeOut: 0.12 }));
    for (let k = 0; k < 8; k++) {
      const a = k * 45 * DEG;
      const b = a + 11.25 * DEG;
      chamber([P(0.435, a, -0.2), P(0.5, a, -0.31), P(0.558, a, -0.4), P(0.56, a, -0.5), P(0.552, a, L.zPrimary + 0.006), P(0.51, a, L.zPrimary - 0.004), P(0.46, a, -0.62)], 26);
      chamber([P(0.435, b, -0.2), P(0.5, b, -0.31), P(0.558, b, -0.42), P(0.56, b, -0.7), P(0.552, b, L.zDilution + 0.01), P(0.51, b, L.zDilution - 0.004), P(0.46, b, -0.84)], 32);
      chamber([P(0.43, a, -0.2), P(0.34, a, -0.32), P(0.286, a, -0.4), P(0.286, a, -0.5), P(0.296, a, L.zPrimary + 0.006), P(0.335, a, L.zPrimary - 0.004), P(0.385, a, -0.62)], 24);
      chamber([P(0.43, b, -0.2), P(0.34, b, -0.32), P(0.286, b, -0.42), P(0.286, b, -0.7), P(0.296, b, L.zDilution + 0.01), P(0.335, b, L.zDilution - 0.004), P(0.385, b, -0.84)], 30);
    }

    // ── gas: from the flame through both turbines and along the jet pipe to the throat ──
    for (let k = 0; k < 12; k++) {
      const a = (15 + 30 * k) * DEG;
      const f = k % 2 ? 0.66 : 0.36;
      const mid = (z: number, q = 0.5) => P(m.innerR(z) + (m.outerR(z) - m.innerR(z)) * q, a, z);
      const throat = m.primaryRadius(0.4);
      this.gas.push(
        flows.addPath({
          group: 'gas',
          points: [P(L.rMid, a, -0.56), P(L.rMid, a, -0.75), P(0.45, a, L.zExit), P(0.452, a, -1.06), P(0.458, a, -1.16), P(0.46, a, -1.25), mid(-1.5), mid(-1.9, f), mid(-2.3, f), P(0.6 * f + 0.1, a, -2.8), P(0.56 * f + 0.1, a, -3.4), P(throat * (f + 0.2), a, -4.0)],
          radius: 0.03 * S,
          taper: [0.8, 1.2],
          count: 150,
          size: 0.013,
          colors: Array.from({ length: 7 }, () => FLOW.exhaust),
          fadeIn: 0.03,
          fadeOut: 0.02,
        }),
      );
      // the jet, on through the secondary nozzle
      this.jet.push(
        flows.addPath({
          group: 'gas',
          points: [P(throat * (f + 0.2), a, -4.0), P(0.38 * (f + 0.45), a, -4.5), P(0.44 * (f + 0.45), a, -5.4), P(0.46 * (f + 0.45), a, -7.0), P(0.52 * (f + 0.45), a, -9.4)],
          radius: 0.04 * S,
          taper: [0.8, 2.2],
          count: 150,
          size: 0.015,
          colors: Array.from({ length: 4 }, () => FLOW.exhaust),
          fadeIn: 0.02,
          fadeOut: 0.4,
        }),
      );
    }
    // with the buckets across it: turned forward, above and below
    for (const side of [1, -1])
      for (const x of [-0.36, -0.12, 0.12, 0.36])
        this.reversed.push(
          flows.addPath({
            group: 'gas',
            points: [V(x * 0.7, side * 0.12, -4.0), V(x * 0.8, side * 0.2, -4.6), V(x, side * 0.5, -4.88), V(x * 1.15, side * 0.95, -4.72), V(x * 1.4, side * 1.5, -4.3), V(x * 1.9, side * 2.2, -3.6)],
            radius: 0.05 * S,
            taper: [0.8, 3],
            count: 110,
            size: 0.015,
            colors: Array.from({ length: 4 }, () => FLOW.exhaust),
            fadeIn: 0.02,
            fadeOut: 0.4,
          }),
        );

    // ── cool air from round the engine, between the jet and the wall; and outside air let in ahead of the tilted buckets ──
    for (let k = 0; k < 8; k++) {
      const a = (22.5 + 45 * k) * DEG;
      this.cooling.push(
        flows.addPath({ group: 'air', points: [P(0.72, a, -2.9), P(0.735, a, -3.5), P(0.68, a, -3.95), P(0.605, a, -4.25), P(0.6, a, -4.8), P(0.61, a, -5.4), P(0.66, a, -6.4)], radius: 0.02 * S, taper: [1, 2], count: 60, size: 0.011, colors: air(3), fadeIn: 0.15, fadeOut: 0.3 }),
      );
    }
    for (const side of [1, -1])
      for (const x of [-0.3, 0, 0.3])
        this.tertiary.push(
          flows.addPath({ group: 'air', points: [V(x, side * 0.98, -3.5), V(x, side * 0.86, -4.0), V(x, side * 0.7, -4.4), V(x, side * 0.57, -4.8), V(x, side * 0.5, -5.4), V(x, side * 0.52, -6.6)], radius: 0.035 * S, taper: [1.6, 1.6], count: 60, size: 0.012, colors: air(3), fadeIn: 0.2, fadeOut: 0.3 }),
        );

    // ── fuel ──
    const fuel = (points: THREE.Vector3[], count: number, list: FlowPath[], radius = 0.005) => list.push(flows.addPath({ group: 'fuel', points: W(points), radius: radius * S, count, size: 0.008, colors: [FLOW.fuel], fadeIn: 0.02, fadeOut: 0.02 }));
    const fp = m.fuelPaths();
    fuel(fp.supply, 60, this.fuelSupply, 0.009);
    fuel(fp.pumpToCooler, 60, this.fuelSupply);
    fuel(fp.coolerToFcu, 50, this.fuelSupply);
    fuel(fp.toManifold, 40, this.fuelBurners);
    const ring = (r: number, z: number, a0: number, dir: number): THREE.Vector3[] => {
      const pts: THREE.Vector3[] = [];
      for (let d = 0; d <= 180; d += 15) pts.push(m.polar(r, (a0 + dir * d) * DEG, z));
      return pts;
    };
    for (const dir of [1, -1]) fuel(ring(m.MANIFOLD.r, m.MANIFOLD.z, -80, dir), 70, this.fuelBurners);
    const v = m.VAPORISER;
    for (let i = 0; i < L.burners; i++) {
      const a = m.burnerAngle(i);
      fuel(m.burnerPath(i), 12, this.fuelBurners, 0.003);
      // down the stem and out of the two arms, back toward the dome
      for (const s of [-1, 1]) {
        const b = a + (s * v.half) / L.rMid;
        this.vapour.push(
          flows.addPath({
            group: 'fuel',
            points: [P(L.rMid, a, L.zDome), P(L.rMid, a, v.zTee + 0.01), P(L.rMid, a + (0.6 * s * v.half) / L.rMid, v.zTee - 0.004), P(L.rMid, b, v.zTee + 0.018), P(L.rMid, b, v.zMouth), P(L.rMid, b, v.zMouth + 0.045)],
            radius: 0.004 * S,
            taper: [1, 4],
            count: 18,
            size: 0.007,
            colors: [FLOW.fuel, FLOW.fuel, FLOW.fuel],
            fadeIn: 0.02,
            fadeOut: 0.3,
          }),
        );
      }
    }
    const R = m.REHEAT;
    fuel(fp.toReheat, 70, this.reheatFuel);
    fuel([...fp.reheatRing, m.polar(R.rSpray, -Math.PI / 2, R.zSpray)], 60, this.reheatFuel);
    for (const dir of [1, -1]) fuel(ring(R.rSpray, R.zSpray, -90, dir), 60, this.reheatFuel, 0.004);
    for (let i = 0; i < 24; i++) {
      const a = ((i + 0.5) / 24) * 360 * DEG;
      this.reheatSpray.push(
        flows.addPath({ group: 'fuel', points: [P(R.rSpray, a, R.zSpray), P(R.rSpray, a, R.zSpray - 0.1), P(R.rSpray, a, R.zGutter - 0.03), P(R.rSpray, a, R.zGutter - 0.3)], radius: 0.006 * S, taper: [0.6, 7], count: 22, size: 0.009, colors: [FLOW.fuel, FLOW.fuel, FLOW.fuel], fadeIn: 0.02, fadeOut: 0.4, straight: true }),
      );
    }

    // ── oil ──
    const oil = (points: THREE.Vector3[], count: number, list: FlowPath[]) => list.push(flows.addPath({ group: 'oil', points: W(points), radius: 0.004 * S, count, size: 0.008, colors: [FLOW.oil], fadeIn: 0.03, fadeOut: 0.04 }));
    const op = m.oilPaths();
    oil(op.tankToPump, 50, this.oilFeed);
    oil(op.toFront, 110, this.oilFeed);
    oil(op.toMiddle, 50, this.oilFeed);
    oil(op.toRear, 110, this.oilFeed);
    oil(op.scavenge, 60, this.oilReturn);
    oil(op.toTank, 24, this.oilReturn);

    // ── cabin air, start air, current ──
    const pipeAir = (points: THREE.Vector3[], count: number, radius: number) => flows.addPath({ group: 'bleed', points: W(points), radius: radius * S, count, size: 0.012, colors: [FLOW.bleed], fadeIn: 0.04, fadeOut: 0.06 });
    this.bleed = pipeAir(m.bleedDuctPath(), 80, 0.022);
    this.hose = pipeAir([...m.airHosePath(), m.accessoryEnd('starter')], 130, 0.03);
    this.harness = flows.addPath({ group: 'spark', points: W(m.harnessPath()), radius: 0.004 * S, count: 40, size: 0.009, colors: [FLOW.spark], fadeIn: 0.03, fadeOut: 0.03 });
    for (const path of m.igniterLeadPaths()) this.leads.push(flows.addPath({ group: 'spark', points: W(path), radius: 0.001, count: 16, size: 0.009, colors: [FLOW.spark], fadeIn: 0.05, fadeOut: 0.05 }));
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const c = s.cycle;
    const pace = f.pace;
    const surge = f.surge;
    const amb = s.amb.T;
    const lit = s.lit ? 1 : 0;

    // ── the intake ──
    const flow = clamp01(Math.sqrt(Math.max(0, c.W2) / DESIGN.flow));
    const moving = c.W2 > 0.5;
    const speed = pace * (0.3 + 2.0 * flow);
    const ram = smoothstep(0.25, 0.6, s.mach);
    const backing = 1 - 1.8 * surge;
    const intakeColours = (p: FlowPath) => {
      gasColor(amb, p.colors[0]);
      p.colors[1].copy(p.colors[0]);
      gasColor(0.5 * (amb + s.T2), p.colors[2]);
      gasColor(0.1 * amb + 0.9 * s.T2, p.colors[3]).lerp(AMBER, surge * 0.4);
      gasColor(s.T2, p.colors[4]).lerp(AMBER, surge * 0.6);
    };
    for (const p of this.drawn) {
      p.speed = speed * backing;
      p.density = moving ? (0.25 + 0.75 * flow) * (1 - ram) : 0;
      if (p.density > 0) intakeColours(p);
    }
    for (const p of this.rammed) {
      // in flight the air comes at the speed of the aircraft, however little the engine takes of it
      p.speed = pace * (0.5 + 1.6 * clamp01(s.mach / 2)) * backing;
      p.density = (0.3 + 0.7 * flow) * ram;
      if (p.density > 0) intakeColours(p);
    }
    const vane = s.intake.vane;
    for (const p of this.viaVane) {
      p.speed = speed * 0.8 * backing;
      p.density = moving && vane > 0.05 ? vane * (0.2 + 0.7 * flow) : 0;
      gasColor(amb, p.colors[0]);
      gasColor(0.5 * (amb + s.T2), p.colors[1]);
      gasColor(s.T2, p.colors[2]);
    }
    const spilled = clamp01(s.intake.spilled / 90);
    for (const p of this.spill) {
      p.density = spilled > 0.01 ? 0.25 + 0.75 * Math.sqrt(spilled) : 0;
      p.speed = pace * (0.6 + 1.2 * Math.sqrt(spilled));
      gasColor(0.1 * amb + 0.9 * s.T2, p.colors[0]);
      gasColor(0.4 * amb + 0.6 * s.T2, p.colors[1]);
      gasColor(0.7 * amb + 0.3 * s.T2, p.colors[2]);
    }

    // ── the compressors and the combustion chamber ──
    const density = moving ? 0.2 + 0.8 * flow : 0;
    for (const p of this.core) {
      p.speed = pace * (0.3 + 1.6 * flow) * (1 - 2.2 * surge);
      p.density = density;
      gasColor(s.T2, p.colors[0]);
      gasColor(s.T2 + 0.35 * (c.T25 - s.T2), p.colors[1]).lerp(AMBER, surge * 0.5);
      gasColor(c.T25, p.colors[2]).lerp(AMBER, surge * 0.6);
      gasColor(c.T25, p.colors[3]).lerp(AMBER, surge * 0.7);
      gasColor(0.5 * (c.T25 + c.T3), p.colors[4]).lerp(AMBER, surge * 0.8);
      gasColor(c.T3, p.colors[5]).lerp(AMBER, surge);
    }
    for (const p of this.chamberAir) {
      p.speed = pace * (0.2 + 0.8 * flow);
      p.density = density;
      gasColor(c.T3, p.colors[0]);
      p.colors[1].copy(p.colors[0]);
      // it meets the flame once it is through the wall of the liner
      gasColor(c.T3 + lit * 0.6 * (c.T4 - c.T3), p.colors[2]);
    }

    // ── gas ──
    const burning = clamp01(s.reheatGlow);
    for (const p of this.gas) {
      p.speed = pace * (0.35 + 1.9 * flow);
      p.density = density;
      gasColor(lit ? Math.max(c.T4, 1700) : c.T3, p.colors[0]);
      gasColor(c.T4, p.colors[1]);
      gasColor(c.T45, p.colors[2]);
      gasColor(c.T5, p.colors[3]);
      p.colors[4].copy(p.colors[3]);
      gasColor(c.T5 + (c.T7 - c.T5) * 0.6, p.colors[5]).lerp(FIRE, 0.6 * burning);
      gasColor(c.T8, p.colors[6]).lerp(FIRE, 0.45 * burning);
      if (s.torch > 0.02) for (let k = 3; k < 7; k++) p.colors[k].lerp(FIRE, clamp01(s.torch));
    }
    const jetSpeed = pace * (0.5 + 2.2 * clamp01(c.V9 / 1100));
    const mixT = (k: number) => amb + (c.T9 - amb) * k;
    for (const p of this.jet) {
      p.speed = jetSpeed;
      p.density = density * (1 - f.reverse);
      gasColor(c.T8, p.colors[0]).lerp(FIRE, 0.45 * burning);
      gasColor(mixT(1), p.colors[1]).lerp(FIRE, 0.35 * burning);
      gasColor(mixT(0.85), p.colors[2]).lerp(FIRE, 0.2 * burning);
      gasColor(mixT(0.65), p.colors[3]);
      if (s.torch > 0.02) for (let k = 0; k < 3; k++) p.colors[k].lerp(FIRE, clamp01(s.torch));
    }
    for (const p of this.reversed) {
      p.speed = jetSpeed * 0.8;
      p.density = density * f.reverse;
      gasColor(c.T8, p.colors[0]);
      gasColor(mixT(0.95), p.colors[1]);
      gasColor(mixT(0.8), p.colors[2]);
      gasColor(mixT(0.6), p.colors[3]);
    }
    for (const p of this.cooling) {
      p.speed = pace * (0.2 + 1.0 * flow);
      p.density = moving ? (0.2 + 0.5 * flow) * (1 - f.reverse) : 0;
      gasColor(s.T2, p.colors[0]);
      gasColor(s.T2 + 0.15 * (c.T9 - s.T2), p.colors[1]);
      gasColor(s.T2 + 0.35 * (c.T9 - s.T2), p.colors[2]);
    }
    const tilt = clamp01(s.buckets / 15) * (1 - f.reverse);
    for (const p of this.tertiary) {
      p.speed = pace * (0.2 + 1.1 * flow);
      p.density = moving && tilt > 0.05 ? tilt * (0.15 + 0.6 * flow) : 0;
      gasColor(amb, p.colors[0]);
      p.colors[1].copy(p.colors[0]);
      gasColor(amb + 0.2 * (c.T9 - amb), p.colors[2]);
    }

    // ── fuel ──
    const wet = s.tank > 0 && s.fuelPressure > 2e4;
    const total = s.fuelFlow + s.reheatFuel;
    const line = (q: number, full: number) => pace * (q > 1e-4 ? 0.12 + 0.75 * clamp01(Math.sqrt(q / full)) : 0);
    for (const p of this.fuelSupply) {
      p.density = wet ? 0.95 : 0;
      p.speed = line(total, 6);
    }
    const open = s.inputs.hpValve > 0.5 && s.fuelFlow > 1e-4;
    for (const p of this.fuelBurners) {
      p.density = open ? 0.95 : 0;
      p.speed = line(s.fuelFlow, 3.6) * 1.1;
    }
    for (const p of this.vapour) {
      p.density = open ? 0.35 + 0.65 * clamp01(Math.sqrt(s.fuelFlow / 3.6)) : 0;
      p.speed = pace * (0.3 + 0.6 * clamp01(Math.sqrt(s.fuelFlow / 3.6)));
      p.colors[1].set(FLOW.fuel).lerp(FIRE, 0.25 * lit);
      p.colors[2].set(FLOW.fuel).lerp(FIRE, 0.95 * lit);
    }
    const spray = s.reheatFuel > 0.02;
    for (const p of this.reheatFuel) {
      p.density = spray ? 0.95 : 0;
      p.speed = line(s.reheatFuel, 2.5) * 1.1;
    }
    for (const p of this.reheatSpray) {
      p.density = spray ? 0.9 : 0;
      p.speed = pace * 1.5;
      p.colors[2].set(FLOW.fuel).lerp(FIRE, burning);
    }

    // ── oil ──
    const pressure = clamp01(s.oilPressure / 4e5);
    const oilSpeed = pace * (0.08 + 0.4 * clamp01(s.n2));
    const oiled = pressure > 0.03;
    for (const p of this.oilFeed) {
      p.density = oiled ? Math.sqrt(pressure) : 0;
      p.speed = oiled ? oilSpeed : 0;
    }
    for (const p of this.oilReturn) {
      p.density = oiled && s.n2 > 0.02 ? 0.4 + 0.6 * Math.sqrt(pressure) : 0;
      p.speed = oilSpeed * 0.8;
    }

    // ── cabin air, start air, current ──
    const cabin = clamp01(Math.sqrt(Math.max(0, s.bleedFlow) / 1.6));
    this.bleed.density = s.bleedFlow > 0.02 ? 0.3 + 0.7 * cabin : 0;
    this.bleed.speed = pace * (0.3 + 1.0 * cabin);
    gasColor(c.T3, tmp);
    this.bleed.colors[0].copy(tmp);
    const cart = s.inputs.startAir > 0.5;
    const starting = s.startValveOpen && s.airPressure > 3e4;
    this.hose.density = starting ? 0.95 : cart ? 0.25 : 0;
    this.hose.speed = pace * (starting ? 1.1 : 0.12);
    this.harness.density = s.busVolts > 10 ? 0.6 : 0;
    this.harness.speed = pace * 0.8;
    for (const p of this.leads) {
      p.density = s.igniting ? 1 : 0;
      p.speed = pace * 2.4;
    }
  }
}
