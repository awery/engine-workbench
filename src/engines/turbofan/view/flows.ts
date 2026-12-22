import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { clamp01 } from '../../../core/mathx';
import { particleGasColor as gasColor } from '../../shared/gasColor';
import { FLOW } from '../../shared/rigkit';
import { DESIGN } from '../cycle';
import * as m from '../model';
import type { TurbofanSim } from '../sim';

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
  /** 0..1: the compressors are surging, and the flow through them has turned round */
  surge: number;
}

const DEG = Math.PI / 180;
const S = m.SCALE;
const AMBER = new THREE.Color(1.1, 0.62, 0.2);
const tmp = new THREE.Color();

/** A point in the engine's metres, as the flows want it: in the world, where the engine is drawn at its scale. */
const P = (r: number, a: number, z: number): THREE.Vector3 => m.polar(r, a, z).multiplyScalar(S);
const W = (pts: THREE.Vector3[]): THREE.Vector3[] => pts.map((p) => p.clone().multiplyScalar(S));

/** Particles for everything that flows in the turbofan: the two streams, the gas, fuel, oil, bleed and start air, and current. */
export class TurbofanFlows {
  private bypass: FlowPath[] = [];
  private reversed: FlowPath[] = [];
  private core: FlowPath[] = [];
  private chamberAir: FlowPath[] = [];
  private gas: FlowPath[] = [];
  private vbv: FlowPath[] = [];
  private fuelSupply: FlowPath[] = [];
  private fuelNozzles: FlowPath[] = [];
  private sprays: FlowPath[] = [];
  private oilFeed: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private bleed: FlowPath[] = [];
  private hose: FlowPath;
  private startAir: FlowPath;
  private harness: FlowPath;
  private leads: FlowPath[] = [];

  constructor(
    flows: FlowSystem,
    private sim: TurbofanSim,
  ) {
    const L = m.LINER;
    const air = (n: number) => Array.from({ length: n }, () => FLOW.air);

    // ── the bypass stream: drawn in from all round, through the outer part of the fan, out of the fan nozzle ──
    for (let k = 0; k < 12; k++) {
      const a = (15 + 30 * k) * DEG;
      this.bypass.push(
        flows.addPath({
          group: 'air',
          points: [P(1.25, a, 2.7), P(0.98, a, 2.05), P(0.78, a, 1.62), P(0.66, a, 1.3), P(0.62, a, m.FAN.z), P(0.64, a, 0.75), P(0.65, a, 0.4), P(0.66, a, 0.0), P(0.655, a, -0.3), P(0.62, a, m.BYPASS_EXIT.z), P(0.63, a, -1.1), P(0.66, a, -2.0), P(0.7, a, -2.6)],
          radius: 0.05 * S,
          taper: [3, 1.6],
          count: 230,
          size: 0.014,
          colors: air(8),
          fadeIn: 0.15,
          fadeOut: 0.18,
        }),
      );
      // with the reverser deployed: blocked by the doors, out through the cascades and forward
      this.reversed.push(
        flows.addPath({
          group: 'air',
          points: [P(1.0, a, 2.15), P(0.8, a, 1.65), P(0.68, a, 1.3), P(0.62, a, m.FAN.z), P(0.64, a, 0.75), P(0.65, a, 0.4), P(0.67, a, 0.0), P(0.72, a, -0.14), P(0.8, a, -0.1), P(0.86, a, -0.02), P(0.96, a, 0.08), P(1.12, a, 0.3), P(1.3, a, 0.62), P(1.48, a, 1.0)],
          radius: 0.05 * S,
          taper: [2.4, 3],
          count: 200,
          size: 0.014,
          colors: air(8),
          fadeIn: 0.1,
          fadeOut: 0.1,
        }),
      );
    }

    // ── the core stream: through the fan root, the booster, the gooseneck duct and the compressor ──
    for (let k = 0; k < 8; k++) {
      const a = (22.5 + 45 * k) * DEG;
      this.core.push(
        flows.addPath({
          group: 'air',
          points: [P(0.5, a, 2.3), P(0.42, a, 1.62), P(0.36, a, 1.25), P(0.375, a, m.FAN.z), P(0.375, a, 0.86), P(0.367, a, 0.67), P(0.355, a, 0.5), P(0.31, a, 0.4), P(0.24, a, 0.3), P(0.212, a, 0.2), P(0.215, a, 0.0), P(0.22, a, -0.2), P(0.225, a, -0.27)],
          radius: 0.02 * S,
          taper: [3, 0.6],
          count: 120,
          size: 0.011,
          colors: air(8),
          fadeIn: 0.15,
          fadeOut: 0.02,
        }),
      );
    }

    // ── air round the liner: in through the swirlers, the primary holes and the dilution holes ──
    const chamber = (points: THREE.Vector3[], count: number, radius = 0.006) =>
      this.chamberAir.push(flows.addPath({ group: 'air', points, radius: radius * S, count, size: 0.01, colors: air(3), fadeIn: 0.04, fadeOut: 0.12 }));
    for (let k = 0; k < 8; k++) {
      const a = k * 45 * DEG;
      const b = a + 9 * DEG;
      chamber([P(0.225, a, -0.27), P(0.25, a, -0.3), P(L.rMid, a, -0.33), P(L.rMid, a, -0.38)], 12, 0.008);
      chamber([P(0.23, a, -0.27), P(0.3, a, -0.3), P(0.34, a, -0.35), P(0.34, a, -0.4), P(0.334, a, L.zPrimary + 0.006), P(0.305, a, L.zPrimary - 0.004), P(0.285, a, -0.46)], 24);
      chamber([P(0.23, b, -0.27), P(0.3, b, -0.3), P(0.34, b, -0.36), P(0.34, b, -0.49), P(0.334, b, L.zDilution + 0.01), P(0.305, b, L.zDilution - 0.004), P(0.285, b, -0.57)], 30);
      chamber([P(0.22, a, -0.27), P(0.2, a, -0.3), P(0.19, a, -0.35), P(0.19, a, -0.4), P(0.196, a, L.zPrimary + 0.006), P(0.225, a, L.zPrimary - 0.004), P(0.245, a, -0.46)], 22);
      chamber([P(0.22, b, -0.27), P(0.2, b, -0.3), P(0.19, b, -0.36), P(0.19, b, -0.49), P(0.196, b, L.zDilution + 0.01), P(0.225, b, L.zDilution - 0.004), P(0.245, b, -0.57)], 28);
    }

    // ── gas: from the flame through both turbines and out as the hot jet inside the cold one ──
    for (let k = 0; k < 10; k++) {
      const a = (18 + 36 * k) * DEG;
      this.gas.push(
        flows.addPath({
          group: 'gas',
          points: [P(L.rMid, a, -0.36), P(L.rMid, a, -0.5), P(0.284, a, m.LINER.zExit), P(0.288, a, m.HPT.ngvZ), P(0.288, a, m.HPT.rotorZ), P(0.31, a, -0.78), P(0.34, a, -0.86), P(0.36, a, -0.96), P(0.378, a, -1.07), P(0.385, a, m.REAR_FRAME.z), P(0.36, a, -1.25), P(0.34, a, m.CORE_EXIT.z), P(0.3, a, -1.8), P(0.29, a, -2.6), P(0.33, a, -3.5)],
          radius: 0.02 * S,
          taper: [0.8, 2.6],
          count: 220,
          size: 0.014,
          colors: Array.from({ length: 9 }, () => FLOW.exhaust),
          fadeIn: 0.03,
          fadeOut: 0.3,
        }),
      );
    }

    // ── the variable bleed valves: booster air dumped into the bypass stream ──
    for (let k = 0; k < 6; k++) {
      const a = m.vbvAngle(2 * k);
      this.vbv.push(
        flows.addPath({
          group: 'air',
          points: [P(0.37, a, 0.49), P(0.4, a, 0.465), P(0.44, a, 0.44), P(0.5, a, 0.38), P(0.56, a, 0.3), P(0.62, a, 0.15), P(0.64, a, -0.05)],
          radius: 0.012 * S,
          taper: [1, 3],
          count: 50,
          size: 0.011,
          colors: air(3),
          fadeIn: 0.05,
          fadeOut: 0.3,
        }),
      );
    }

    // ── fuel ──
    const fuel = (points: THREE.Vector3[], count: number, list: FlowPath[], radius = 0.004) =>
      list.push(flows.addPath({ group: 'fuel', points: W(points), radius: radius * S, count, size: 0.008, colors: [FLOW.fuel], fadeIn: 0.02, fadeOut: 0.02 }));
    const fp = m.fuelPaths();
    fuel(fp.supply, 110, this.fuelSupply, 0.006);
    fuel(fp.pumpToFmu, 10, this.fuelSupply);
    fuel(fp.toManifold, 70, this.fuelNozzles);
    // round the manifold both ways from where the feed joins it
    const ring = (dir: number): THREE.Vector3[] => {
      const pts: THREE.Vector3[] = [];
      for (let d = 0; d <= 180; d += 15) pts.push(m.polar(m.MANIFOLD.r, (-91 + dir * d) * DEG, m.MANIFOLD.z));
      return pts;
    };
    fuel(ring(1), 60, this.fuelNozzles);
    fuel(ring(-1), 60, this.fuelNozzles);
    for (let i = 0; i < L.nozzles; i++) {
      fuel(m.nozzlePath(i), 10, this.fuelNozzles, 0.002);
      const a = m.nozzleAngle(i);
      this.sprays.push(
        flows.addPath({
          group: 'fuel',
          points: [P(L.rMid, a, L.zDome), P(L.rMid, a, L.zDome - 0.025), P(L.rMid, a, L.zDome - 0.07)],
          radius: 0.004 * S,
          taper: [0.5, 5.5],
          count: 14,
          size: 0.007,
          colors: [FLOW.fuel, FLOW.fuel],
          fadeIn: 0.02,
          fadeOut: 0.5,
          straight: true,
        }),
      );
    }

    // ── oil ──
    const oil = (points: THREE.Vector3[], count: number, list: FlowPath[]) =>
      list.push(flows.addPath({ group: 'oil', points: W(points), radius: 0.003 * S, count, size: 0.008, colors: [FLOW.oil], fadeIn: 0.03, fadeOut: 0.04 }));
    const op = m.oilPaths();
    oil(op.tankToPump, 40, this.oilFeed);
    oil(op.toForward, 50, this.oilFeed);
    oil(op.toAft, 90, this.oilFeed);
    oil(op.scavenge, 44, this.oilReturn);
    oil(op.toTank, 40, this.oilReturn);

    // ── air for the aircraft, and the start air from the cell's main to the starter ──
    const pipeAir = (points: THREE.Vector3[], count: number, radius: number) =>
      flows.addPath({ group: 'bleed', points: W(points), radius: radius * S, count, size: 0.011, colors: [FLOW.bleed], fadeIn: 0.04, fadeOut: 0.06 });
    this.bleed.push(pipeAir(m.bleedDuctPath(), 70, 0.02));
    this.hose = pipeAir(m.airSupplyPath(), 120, 0.03);
    this.startAir = pipeAir(m.startDuctPath(), 90, 0.014);

    // ── current: the control room's supply to the control, and the pulses to the igniter plugs ──
    this.harness = flows.addPath({ group: 'spark', points: W(m.harnessPath()), radius: 0.003 * S, count: 40, size: 0.009, colors: [FLOW.spark], fadeIn: 0.03, fadeOut: 0.03 });
    for (const path of m.igniterLeadPaths()) this.leads.push(flows.addPath({ group: 'spark', points: W(path), radius: 0.001, count: 16, size: 0.009, colors: [FLOW.spark], fadeIn: 0.05, fadeOut: 0.05 }));
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const c = s.cycle;
    const pace = f.pace;
    const surge = f.surge;
    const rev = s.reverser;

    // ── the bypass stream ──
    const by = clamp01(Math.sqrt(Math.max(0, c.W13) / DESIGN.bypassFlow));
    const byMoving = c.W13 > 0.3;
    const bySpeed = pace * (0.35 + 2.4 * by);
    const byDensity = byMoving ? 0.15 + 0.6 * by : 0;
    const colourBypass = (p: FlowPath, cascade: boolean) => {
      gasColor(s.T2, p.colors[0]);
      p.colors[1].copy(p.colors[0]);
      p.colors[2].copy(p.colors[0]);
      gasColor(c.T13, p.colors[3]);
      for (let k = 4; k < 8; k++) p.colors[k].copy(p.colors[3]);
      if (!cascade) for (let k = 5; k < 8; k++) gasColor(s.T2 + (c.T13 - s.T2) * (1 - 0.25 * (k - 4)), p.colors[k]);
    };
    for (const p of this.bypass) {
      p.speed = bySpeed;
      p.density = byDensity * (1 - rev);
      colourBypass(p, false);
    }
    for (const p of this.reversed) {
      p.speed = bySpeed * 0.8;
      p.density = byDensity * rev;
      colourBypass(p, true);
    }

    // ── the core stream ──
    const core = clamp01(Math.sqrt(Math.max(0, c.W25) / DESIGN.coreFlow));
    const coreMoving = c.W25 > 0.05;
    const coreDensity = coreMoving ? 0.2 + 0.8 * core : 0;
    for (const p of this.core) {
      p.speed = pace * (0.3 + 1.6 * core) * (1 - 2.2 * surge);
      p.density = coreDensity;
      gasColor(s.T2, p.colors[0]);
      p.colors[1].copy(p.colors[0]);
      p.colors[2].copy(p.colors[0]);
      gasColor(c.T13, p.colors[3]);
      gasColor(0.5 * (c.T13 + c.T25), p.colors[4]);
      gasColor(c.T25, p.colors[5]).lerp(AMBER, surge * 0.5);
      gasColor(0.5 * (c.T25 + c.T3), p.colors[6]).lerp(AMBER, surge * 0.7);
      gasColor(c.T3, p.colors[7]).lerp(AMBER, surge);
    }
    const lit = s.lit ? 1 : 0;
    for (const p of this.chamberAir) {
      p.speed = pace * (0.2 + 0.8 * core);
      p.density = coreDensity;
      gasColor(c.T3, p.colors[0]);
      p.colors[1].copy(p.colors[0]);
      // it meets the flame once it is through the wall of the liner
      gasColor(c.T3 + lit * 0.6 * (c.T4 - c.T3), p.colors[2]);
    }

    // ── gas ──
    const amb = s.amb.T;
    for (const p of this.gas) {
      p.speed = pace * (0.35 + 2.0 * core);
      p.density = coreDensity;
      gasColor(lit ? Math.max(c.T4, 1700) : c.T3, p.colors[0]);
      gasColor(c.T4, p.colors[1]);
      gasColor(c.T45, p.colors[2]);
      gasColor(0.5 * (c.T45 + c.T5), p.colors[3]);
      gasColor(c.T5, p.colors[4]);
      // the jet mixes with the cold stream round it and fades from sight before it is cold
      for (let k = 5; k < 9; k++) gasColor(amb + (c.T8 - amb) * (1 - 0.15 * (k - 4)), p.colors[k]);
      if (s.torch > 0.02) for (let k = 3; k < 7; k++) p.colors[k].lerp(tmp.setRGB(1.25, 0.95, 0.4), clamp01(s.torch));
    }

    // ── variable bleed valves ──
    const dump = clamp01(Math.sqrt(Math.max(0, c.Wvbv) / 8));
    for (const p of this.vbv) {
      p.density = s.vbv > 0.02 && c.Wvbv > 0.05 ? 0.3 + 0.7 * dump : 0;
      p.speed = pace * (0.3 + 1.2 * dump);
      gasColor(c.T25, p.colors[0]);
      gasColor(c.T25, p.colors[1]);
      gasColor(0.5 * (c.T25 + c.T13), p.colors[2]);
    }

    // ── fuel ──
    const wet = s.tank > 0 && s.fuelPressure > 2e4;
    const flow = clamp01(Math.sqrt(s.fuelFlow / 1.2));
    const lineSpeed = pace * (flow > 0 ? 0.12 + 0.7 * flow : 0);
    for (const p of this.fuelSupply) {
      p.density = wet ? 0.95 : 0;
      p.speed = lineSpeed;
    }
    const open = s.inputs.startLever > 0.5 && s.fuelFlow > 1e-4;
    for (const p of this.fuelNozzles) {
      p.density = open ? 0.95 : 0;
      p.speed = lineSpeed * 1.2;
    }
    for (const p of this.sprays) {
      p.density = open ? 0.3 + 0.7 * flow : 0;
      p.speed = pace * (0.25 + 0.4 * flow);
      // burning spray is gone within a finger's breadth; unlit, it drifts on as mist
      p.alpha = lit ? 0.85 : 1;
      p.colors[1].set(FLOW.fuel).lerp(tmp.setRGB(1.2, 0.8, 0.3), lit);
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

    // ── air for the aircraft, and the start air ──
    const bleedFlow = clamp01(Math.sqrt(Math.max(0, c.Wbleed) / 2));
    for (const p of this.bleed) {
      p.density = c.Wbleed > 0.02 ? 0.3 + 0.7 * bleedFlow : 0;
      p.speed = pace * (0.3 + 1.2 * bleedFlow);
    }
    const starting = s.startValveOpen && s.ductPressure > 3e4;
    const supply = s.inputs.apuBleed > 0.5;
    const supplyDraw = supply && (starting || s.inputs.bleedDemand > 0);
    this.hose.density = supplyDraw ? 0.9 : supply ? 0.25 : 0;
    this.hose.speed = pace * (supplyDraw ? 1.0 : 0.25);
    this.startAir.density = starting ? 0.95 : 0;
    this.startAir.speed = pace * (0.6 + 0.8 * clamp01(s.ductPressure / 2.5e5));

    // ── current ──
    this.harness.density = s.busVolts > 10 ? 0.6 : 0;
    this.harness.speed = pace * 0.8;
    for (const p of this.leads) {
      p.density = s.igniting ? 1 : 0;
      p.speed = pace * 2.4;
    }
  }
}
