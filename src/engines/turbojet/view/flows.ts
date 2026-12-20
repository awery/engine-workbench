import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { v3 } from '../../../core/geom';
import { clamp01 } from '../../../core/mathx';
import { FLOW } from '../../shared/rigkit';
import * as m from '../model';
import type { TurbojetSim } from '../sim';
import { gasColor as gasHue } from './gasPath';

/**
 * Colour of gas at a temperature, for particles. They are drawn without the film
 * tone curve that the gas display goes through, which would leave them pastel
 * beside it: deepen them to match.
 */
function gasColor(T: number, out: THREE.Color): THREE.Color {
  gasHue(T, out);
  out.r = Math.pow(out.r, 1.5);
  out.g = Math.pow(out.g, 1.5);
  out.b = Math.pow(out.b, 1.5);
  return out;
}

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
  /** 0..1: the compressor is surging, and the flow through it has turned round */
  surge: number;
}

const DEG = Math.PI / 180;
const AMBER = new THREE.Color(1.1, 0.62, 0.2);
const tmp = new THREE.Color();

/** Particles for everything that flows in the turbojet: air, gas, fuel, oil, bleed air and current. */
export class TurbojetFlows {
  private intake: FlowPath[] = [];
  private chamberAir: FlowPath[] = [];
  private gas: FlowPath[] = [];
  private fuelSupply: FlowPath[] = [];
  private fuelBurners: FlowPath[] = [];
  private sprays: FlowPath[] = [];
  private oilFeed: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private bleed: FlowPath[] = [];
  private cable: FlowPath;
  private leads: FlowPath[] = [];

  constructor(
    flows: FlowSystem,
    private sim: TurbojetSim,
  ) {
    const P = m.polar;
    const L = m.LINER;

    // ── air: drawn in from all round, squeezed through the compressor ──
    for (let k = 0; k < 8; k++) {
      const a = (22.5 + 45 * k) * DEG;
      this.intake.push(
        flows.addPath({
          group: 'air',
          points: [P(0.5, a, 1.5), P(0.36, a, 1.1), P(0.215, a, 0.88), P(0.175, a, 0.74), P(0.172, a, 0.6), P(0.186, a, 0.42), P(0.194, a, 0.26), P(0.198, a, 0.13), P(0.197, a, 0.06)],
          radius: 0.03,
          taper: [3, 0.6],
          count: 110,
          size: 0.012,
          colors: [FLOW.air, FLOW.air, FLOW.air, FLOW.air, FLOW.air, FLOW.air],
          fadeIn: 0.2,
          fadeOut: 0.03,
        }),
      );
    }

    // ── air round the flame tube: in through the swirlers, the primary holes and the dilution holes ──
    const chamber = (points: THREE.Vector3[], count: number, radius = 0.006) =>
      this.chamberAir.push(flows.addPath({ group: 'air', points, radius, count, size: 0.011, colors: [FLOW.air, FLOW.air, FLOW.air], fadeIn: 0.04, fadeOut: 0.12 }));
    for (let k = 0; k < 6; k++) {
      const a = k * 60 * DEG;
      const b = a + 15 * DEG;
      chamber([P(0.197, a, 0.07), P(0.194, a, 0.036), P(L.rMid, a, 0.015), P(L.rMid, a, -0.02)], 14, 0.01);
      chamber([P(0.2, a, 0.07), P(0.245, a, 0.035), P(0.264, a, 0), P(0.264, a, -0.06), P(0.26, a, L.zPrimary + 0.004), P(0.24, a, L.zPrimary - 0.004), P(0.215, a, -0.12)], 28);
      chamber([P(0.2, b, 0.07), P(0.246, b, 0.035), P(0.265, b, -0.02), P(0.265, b, -0.17), P(0.262, b, L.zDilution + 0.008), P(0.24, b, L.zDilution - 0.004), P(0.212, b, -0.26)], 36);
      chamber([P(0.194, a, 0.07), P(0.145, a, 0.035), P(0.123, a, 0), P(0.123, a, -0.06), P(0.127, a, L.zPrimary + 0.004), P(0.146, a, L.zPrimary - 0.004), P(0.172, a, -0.12)], 24);
      chamber([P(0.194, b, 0.07), P(0.146, b, 0.035), P(0.122, b, -0.02), P(0.122, b, -0.17), P(0.126, b, L.zDilution + 0.008), P(0.148, b, L.zDilution - 0.004), P(0.176, b, -0.26)], 30);
    }

    // ── gas: from the flame through the turbine and out as the jet ──
    for (let k = 0; k < 10; k++) {
      const a = (18 + 36 * k) * DEG;
      this.gas.push(
        flows.addPath({
          group: 'gas',
          points: [P(L.rMid, a, -0.03), P(L.rMid, a, -0.2), P(0.194, a, -0.35), P(0.198, a, m.TURBINE.ngvZ), P(0.198, a, m.TURBINE.rotorZ), P(0.196, a, -0.56), P(0.168, a, -0.7), P(0.122, a, -0.84), P(0.1, a, -0.95), P(0.085, a, -1.1), P(0.095, a, -1.6), P(0.12, a, -2.3), P(0.14, a, -2.7)],
          radius: 0.022,
          taper: [0.8, 2.2],
          count: 170,
          size: 0.014,
          colors: [FLOW.exhaust, FLOW.exhaust, FLOW.exhaust, FLOW.exhaust, FLOW.exhaust, FLOW.exhaust, FLOW.exhaust, FLOW.exhaust],
          fadeIn: 0.03,
          fadeOut: 0.3,
        }),
      );
    }

    // ── fuel ──
    const fuel = (points: THREE.Vector3[], count: number, list: FlowPath[], radius = 0.0025) =>
      list.push(flows.addPath({ group: 'fuel', points, radius, count, size: 0.009, colors: [FLOW.fuel], fadeIn: 0.02, fadeOut: 0.02 }));
    const fp = m.fuelPaths();
    const pump = m.FUEL_PUMP;
    const fcu = m.FCU;
    fuel(fp.tankToPump, 80, this.fuelSupply, 0.004);
    fuel([m.fuelPumpInlet(), v3(pump.x, pump.y, pump.z0 + 0.04), v3(fcu.x, fcu.y, fcu.z1 - 0.03), v3(fcu.x + 0.02, fcu.y - 0.01, fcu.z0 + 0.02), m.fcuOutlet()], 18, this.fuelSupply);
    fuel([...fp.fcuToCooler, ...fp.coolerToCock], 40, this.fuelSupply);
    fuel(fp.cockToManifold, 28, this.fuelBurners);
    // round the manifold both ways from where the feed joins it
    const ring = (dir: number): THREE.Vector3[] => {
      const pts: THREE.Vector3[] = [];
      for (let d = 0; d <= 180; d += 15) pts.push(P(m.MANIFOLD.r, (-72 + dir * d) * DEG, m.MANIFOLD.z));
      return pts;
    };
    fuel(ring(1), 60, this.fuelBurners);
    fuel(ring(-1), 60, this.fuelBurners);
    for (let i = 0; i < L.burners; i++) {
      fuel(m.burnerPath(i), 12, this.fuelBurners, 0.0015);
      const a = m.burnerAngle(i);
      this.sprays.push(
        flows.addPath({ group: 'fuel', points: [P(L.rMid, a, 0), P(L.rMid, a, -0.03), P(L.rMid, a, -0.08)], radius: 0.004, taper: [0.5, 5.5], count: 18, size: 0.008, colors: [FLOW.fuel, FLOW.fuel], fadeIn: 0.02, fadeOut: 0.5, straight: true }),
      );
    }

    // ── oil ──
    const oil = (points: THREE.Vector3[], count: number, list: FlowPath[]) => list.push(flows.addPath({ group: 'oil', points, radius: 0.002, count, size: 0.009, colors: [FLOW.oil], fadeIn: 0.03, fadeOut: 0.04 }));
    const op = m.oilPaths();
    const c = m.OIL_COOLER;
    oil(op.tankToPump, 44, this.oilFeed);
    oil(op.toFront, 44, this.oilFeed);
    oil([...op.pumpToCooler, v3(c.x, c.y, c.z1 - 0.03), v3(c.x, c.y, c.z0 + 0.03), ...op.toCentre], 80, this.oilFeed);
    oil(op.toRear, 26, this.oilFeed);
    oil(op.scavengeFront, 26, this.oilReturn);
    oil(op.scavengeRear, 70, this.oilReturn);
    oil(op.toTank, 36, this.oilReturn);

    // ── bleed air, escaping all round under the lifted valve ──
    const bz = m.BLEED.z;
    for (const s of [1, -1]) {
      this.bleed.push(
        flows.addPath({
          group: 'bleed',
          points: [v3(0, 0.2, bz), v3(0, 0.27, bz), v3(s * 0.02, m.BLEED.y1 + 0.006, bz), v3(s * 0.1, 0.33, bz), v3(s * 0.24, 0.39, bz - 0.03)],
          radius: 0.012,
          taper: [1, 4],
          count: 46,
          size: 0.011,
          colors: [FLOW.bleed],
          fadeIn: 0.05,
          fadeOut: 0.4,
        }),
      );
    }

    // ── current: battery to starter, and the pulses to the igniter plugs ──
    this.cable = flows.addPath({ group: 'spark', points: m.starterCablePath(), radius: 0.003, count: 44, size: 0.01, colors: [FLOW.spark], fadeIn: 0.03, fadeOut: 0.03 });
    for (const path of m.igniterLeadPaths()) this.leads.push(flows.addPath({ group: 'spark', points: path, radius: 0.001, count: 10, size: 0.01, colors: [FLOW.spark], fadeIn: 0.05, fadeOut: 0.05 }));
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const c = s.cycle;
    const pace = f.pace;
    const air = clamp01(Math.sqrt(Math.max(0, c.W2) / 24));
    const moving = c.W2 > 0.05;
    const surge = f.surge;

    // ── air ──
    const airSpeed = pace * (0.3 + 1.7 * air) * (1 - 2.2 * surge);
    const airDensity = moving ? 0.2 + 0.8 * air : 0;
    for (const p of this.intake) {
      p.speed = airSpeed;
      p.density = airDensity;
      // the last third of the path is the compressor: the air warms as it is squeezed
      gasColor(s.T2, p.colors[0]);
      p.colors[1].copy(p.colors[0]);
      p.colors[2].copy(p.colors[0]);
      p.colors[3].copy(p.colors[0]);
      gasColor(s.T2 + 0.5 * (c.T3 - s.T2), p.colors[4]).lerp(AMBER, surge * 0.7);
      gasColor(c.T3, p.colors[5]).lerp(AMBER, surge);
    }
    const lit = s.lit ? 1 : 0;
    for (const p of this.chamberAir) {
      p.speed = pace * (0.25 + 1.1 * air);
      p.density = airDensity;
      gasColor(c.T3, p.colors[0]);
      p.colors[1].copy(p.colors[0]);
      // it meets the flame once it is through the wall of the flame tube
      gasColor(c.T3 + lit * 0.6 * (c.T4 - c.T3), p.colors[2]);
    }

    // ── gas ──
    const amb = s.amb.T;
    for (const p of this.gas) {
      p.speed = pace * (0.45 + 2.6 * air);
      p.density = airDensity;
      gasColor(lit ? Math.max(c.T4, 1650) : c.T3, p.colors[0]);
      gasColor(c.T4, p.colors[1]);
      gasColor(c.T5, p.colors[2]);
      gasColor(c.T8 + 60, p.colors[3]);
      // the jet mixes with the air round it and cools, fading from sight before it is cold
      for (let k = 4; k < 8; k++) gasColor(amb + (c.T8 - amb) * (1 - 0.09 * (k - 3)), p.colors[k]);
      if (s.torch > 0.02) for (let k = 2; k < 6; k++) p.colors[k].lerp(tmp.setRGB(1.25, 0.95, 0.4), clamp01(s.torch));
    }

    // ── fuel ──
    const wet = s.tank > 0;
    const flow = clamp01(Math.sqrt(s.fuelFlow / 0.44));
    const lineSpeed = pace * (flow > 0 ? 0.12 + 0.9 * flow : 0);
    for (const p of this.fuelSupply) {
      p.density = wet ? 0.95 : 0;
      p.speed = lineSpeed;
    }
    const open = s.inputs.hpCock > 0.5 && s.fuelFlow > 1e-4;
    for (const p of this.fuelBurners) {
      p.density = open ? 0.95 : 0;
      p.speed = lineSpeed * 1.2;
    }
    for (const p of this.sprays) {
      p.density = open ? 0.3 + 0.7 * flow : 0;
      p.speed = pace * (0.35 + 0.5 * flow);
      // burning spray is gone within a hand's breadth; unlit, it drifts on as mist
      p.alpha = lit ? 0.85 : 1;
      p.colors[1].set(FLOW.fuel).lerp(tmp.setRGB(1.2, 0.8, 0.3), lit);
    }

    // ── oil ──
    const pressure = clamp01(s.oilPressure / 3.1e5);
    const oilSpeed = pace * (0.1 + 0.5 * clamp01(s.n));
    const oiled = pressure > 0.03;
    for (const p of this.oilFeed) {
      p.density = oiled ? Math.sqrt(pressure) : 0;
      p.speed = oiled ? oilSpeed : 0;
    }
    for (const p of this.oilReturn) {
      p.density = oiled && s.n > 0.02 ? 0.4 + 0.6 * Math.sqrt(pressure) : 0;
      p.speed = oilSpeed * 0.8;
    }

    // ── bleed air ──
    const bleeding = s.bleedOpen && c.Wbleed > 0.02;
    const bleedFlow = clamp01(Math.sqrt(Math.max(0, c.Wbleed) / 1.2));
    for (const p of this.bleed) {
      p.density = bleeding ? 0.3 + 0.7 * bleedFlow : 0;
      p.speed = pace * (0.5 + 1.6 * bleedFlow);
    }

    // ── current ──
    // the battery's current is negative while it is being drained
    const amps = s.battAmps;
    const drawing = s.starterOn && amps < -20;
    const charging = amps > 3;
    this.cable.density = drawing ? 1 : charging ? 0.45 : 0;
    this.cable.speed = pace * (drawing ? 1.2 + 1.2 * clamp01(-amps / 900) : -0.5);
    for (const p of this.leads) {
      p.density = s.igniting ? 1 : 0;
      p.speed = pace * 2.4;
    }
  }
}
