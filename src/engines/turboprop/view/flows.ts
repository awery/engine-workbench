import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { v3 } from '../../../core/geom';
import { clamp01 } from '../../../core/mathx';
import { polar } from '../../shared/blading';
import { particleGasColor as gasColor } from '../../shared/gasColor';
import { FLOW } from '../../shared/rigkit';
import * as core from '../model/core';
import * as lay from '../model/layout';
import * as rear from '../model/rear';
import { DESIGN } from '../cycle';
import type { TurbopropSim } from '../sim';

/** Flow colours of the turboprop: the common ones, and the propeller slipstream. */
export const FLOW_COLORS = { ...FLOW, wash: 0xd6e9ff };

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
  /** 0..1: the compressor is surging */
  surge: number;
}

const DEG = Math.PI / 180;
const AMBER = new THREE.Color(1.1, 0.62, 0.2);
const tmp = new THREE.Color();

/** A point at radius r, angle a, station z, given as a [z, r] pair. */
const at = (zr: lay.ZR, a: number) => polar(zr[1], a, zr[0]);
const mid = (m: number): lay.ZR => {
  const h = lay.impHub(m);
  const s = lay.impShroud(m);
  return [(h[0] + s[0]) / 2, (h[1] + s[1]) / 2];
};

/** Particles for everything that flows in the turboprop: air, gas, fuel, oil, bleed air, current and the slipstream. */
export class TurbopropFlows {
  private intake: FlowPath[] = [];
  private caseAir: FlowPath[] = [];
  private gas: FlowPath[] = [];
  private fuelSupply: FlowPath[] = [];
  private fuelBurners: FlowPath[] = [];
  private sprays: FlowPath[] = [];
  private oilFeed: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private bleed: FlowPath[] = [];
  private cable: FlowPath;
  private leads: FlowPath[] = [];
  private wash: FlowPath[] = [];

  constructor(
    flows: FlowSystem,
    private sim: TurbopropSim,
  ) {
    const L = lay.LINER;

    // ── air: drawn in through the screen from all round, forward through the compressor, out through the diffuser ──
    for (let k = 0; k < 8; k++) {
      const a = (22.5 + 45 * k) * DEG;
      this.intake.push(
        flows.addPath({
          group: 'air',
          points: [
            polar(0.62, a, -0.64),
            polar(0.4, a, -0.632),
            polar(0.25, a, -0.628),
            polar(0.15, a, -0.605),
            polar(0.095, a, -0.55),
            polar(0.081, a, -0.5),
            polar(0.083, a, -0.44),
            polar(0.086, a, -0.38),
            at(mid(0.3), a + 0.05),
            at(mid(0.65), a + 0.12),
            at(mid(0.95), a + 0.2),
            polar(0.165, a + 0.3, -0.303),
            polar(0.2, a + 0.38, -0.302),
          ],
          radius: 0.012,
          taper: [3.5, 0.4],
          count: 120,
          size: 0.011,
          colors: [FLOW.air, FLOW.air, FLOW.air, FLOW.air, FLOW.air, FLOW.air, FLOW.air, FLOW.air],
          fadeIn: 0.2,
          fadeOut: 0.02,
        }),
      );
    }

    // ── compressed air in the case: forward round the flame tube, in through its holes ──
    const caseAir = (points: THREE.Vector3[], count: number) =>
      this.caseAir.push(flows.addPath({ group: 'air', points, radius: 0.006, count, size: 0.01, colors: [FLOW.air, FLOW.air, FLOW.air], fadeIn: 0.05, fadeOut: 0.12 }));
    for (let k = 0; k < 6; k++) {
      const a = (k * 60 + 8) * DEG;
      const b = a + 18 * DEG;
      const c = a + 36 * DEG;
      const start = (x: number) => [polar(0.2, x, -0.302), polar(0.228, x, -0.29), polar(0.237, x, -0.25)];
      // outer primary and dilution holes
      caseAir([...start(a), polar(0.236, a, -0.12), polar(0.234, a, -0.03), polar(0.222, a, -0.014), polar(0.2, a, -0.01)], 40);
      caseAir([...start(b), polar(0.237, b, -0.16), polar(0.224, b, -0.106), polar(0.196, b, -0.102)], 30);
      // round the dome and back along the inside of the flame tube to the inner holes
      caseAir([...start(c), polar(0.236, c, -0.1), polar(0.236, c, 0.03), polar(0.22, c, 0.062), polar(0.188, c, 0.07), polar(0.158, c, 0.058), polar(0.154, c, 0.02), polar(0.155, c, -0.012), polar(0.172, c, -0.014)], 54);
    }

    // ── gas: back along the flame tube, round the exit duct, forward through both turbines, out of the stacks ──
    for (let k = 0; k < 10; k++) {
      const a = (18 + 36 * k) * DEG;
      const side: 1 | -1 = Math.cos(a) >= 0 ? 1 : -1;
      const stack = lay.stackPath(side);
      const end = stack[stack.length - 1];
      const dir = end.clone().sub(stack[stack.length - 2]).normalize();
      const toward = side > 0 ? 0 : Math.PI;
      const swing = (f: number) => a + (toward - a + (Math.abs(toward - a) > Math.PI ? Math.sign(a - toward) * 2 * Math.PI : 0)) * f;
      this.gas.push(
        flows.addPath({
          group: 'gas',
          points: [
            polar(L.rMid, a, 0.02),
            polar(L.rMid, a, -0.06),
            polar(L.rMid, a, -0.15),
            polar(0.2, a, -0.205),
            polar(0.156, a, -0.235),
            polar(0.112, a, -0.205),
            polar(0.114, a, lay.CT.ngvZ),
            polar(0.114, a, lay.CT.rotorZ),
            polar(0.12, a, lay.ITD.probeZ),
            polar(0.124, a, lay.PT.rotorZ),
            polar(0.126, a, 0.03),
            polar(0.15, swing(0.2), 0.085),
            polar(0.2, swing(0.6), 0.15),
            stack[1].clone().setY(0.02 * Math.sin(a)),
            stack[3],
            end,
            end.clone().addScaledVector(dir, 0.3),
            end.clone().addScaledVector(dir, 0.7),
          ],
          radius: 0.016,
          taper: [0.7, 2.6],
          count: 170,
          size: 0.012,
          colors: [FLOW.exhaust, FLOW.exhaust, FLOW.exhaust, FLOW.exhaust, FLOW.exhaust, FLOW.exhaust, FLOW.exhaust, FLOW.exhaust],
          fadeIn: 0.03,
          fadeOut: 0.18,
        }),
      );
    }

    // ── fuel ──
    const fuel = (points: THREE.Vector3[], count: number, list: FlowPath[], radius = 0.0025) =>
      list.push(flows.addPath({ group: 'fuel', points, radius, count, size: 0.009, colors: [FLOW.fuel], fadeIn: 0.02, fadeOut: 0.02 }));
    const fp = rear.fuelPaths();
    const pump = rear.FUEL_PUMP;
    const fcu = rear.FCU;
    fuel(fp.tankToPump, 80, this.fuelSupply, 0.004);
    fuel([rear.fuelPumpInlet(), v3(pump.x, pump.y, pump.z0 - 0.03), v3(fcu.x, fcu.y, fcu.z1 - 0.03), v3(fcu.x + 0.03, fcu.y - 0.02, fcu.z0 + 0.07), rear.fcuOutlet()], 18, this.fuelSupply);
    fuel(fp.fcuToManifold, 60, this.fuelBurners);
    // round the manifold both ways from where the feed joins it
    const ring = (dir: number): THREE.Vector3[] => {
      const pts: THREE.Vector3[] = [];
      for (let d = 0; d <= 180; d += 15) pts.push(polar(core.MANIFOLD.r, (-28 + dir * d) * DEG, core.MANIFOLD.z));
      return pts;
    };
    fuel(ring(1), 60, this.fuelBurners);
    fuel(ring(-1), 60, this.fuelBurners);
    for (let i = 0; i < L.nozzles; i++) {
      const p = core.nozzlePath(i);
      fuel(p, 10, this.fuelBurners, 0.0015);
      const a = core.nozzleAngle(i);
      this.sprays.push(
        flows.addPath({ group: 'fuel', points: [polar(0.204, a, L.zNozzle - 0.004), polar(0.19, a + 0.05, L.zNozzle - 0.02), polar(0.18, a + 0.1, -0.04)], radius: 0.004, taper: [0.5, 5], count: 16, size: 0.008, colors: [FLOW.fuel, FLOW.fuel], fadeIn: 0.02, fadeOut: 0.5, straight: true }),
      );
    }

    // ── oil ──
    const oil = (points: THREE.Vector3[], count: number, list: FlowPath[]) => list.push(flows.addPath({ group: 'oil', points, radius: 0.002, count, size: 0.009, colors: [FLOW.oil], fadeIn: 0.03, fadeOut: 0.04 }));
    const op = rear.oilPaths();
    const c = rear.OIL_COOLER;
    oil(op.feedForward, 90, this.oilFeed);
    oil(op.feedNo2, 24, this.oilFeed);
    oil([...op.toCooler, v3(c.x + 0.1, c.y, c.z1 - 0.02), v3(c.x, c.y, c.z1 - 0.01), v3(c.x - 0.1, c.y, c.z1 - 0.02), v3(c.x - c.w / 2 + 0.01, c.y, c.z0 + 0.03)], 90, this.oilFeed);
    oil(op.fromCooler, 70, this.oilReturn);
    oil(op.scavenge, 80, this.oilReturn);

    // ── bleed air blowing off from the compressor case ──
    const ba = rear.BLEED.angle;
    for (const da of [-0.18, 0.18]) {
      this.bleed.push(
        flows.addPath({
          group: 'bleed',
          points: [polar(0.24, ba, rear.BLEED.z), polar(0.28, ba, rear.BLEED.z), polar(rear.BLEED.r1 + 0.012, ba + da * 0.2, rear.BLEED.z), polar(0.34, ba + da, rear.BLEED.z + 0.01), polar(0.44, ba + 1.6 * da, rear.BLEED.z - 0.02)],
          radius: 0.01,
          taper: [1, 4],
          count: 40,
          size: 0.01,
          colors: [FLOW.bleed],
          fadeIn: 0.05,
          fadeOut: 0.4,
        }),
      );
    }

    // ── current: battery to starter (or back, when it generates), and the pulses to the igniter plugs ──
    this.cable = flows.addPath({ group: 'spark', points: rear.starterCablePath(), radius: 0.003, count: 44, size: 0.01, colors: [FLOW.spark], fadeIn: 0.03, fadeOut: 0.03 });
    for (const path of rear.igniterLeadPaths()) this.leads.push(flows.addPath({ group: 'spark', points: path, radius: 0.001, count: 12, size: 0.01, colors: [FLOW.spark], fadeIn: 0.05, fadeOut: 0.05 }));

    // ── the slipstream: air through the propeller disc, twisted by the blades ──
    const zp = lay.PROP.bladeZ;
    let row = 0;
    for (const r0 of [0.55, 0.85, 1.12]) {
      for (let j = 0; j < 7; j++) {
        const a0 = (j / 7) * Math.PI * 2 + (row % 2) * (Math.PI / 7) + 0.3;
        const pts: THREE.Vector3[] = [];
        for (const [z, f] of [
          [zp + 1.0, 1.1],
          [zp + 0.4, 1.05],
          [zp, 0.99],
          [zp - 0.5, 0.93],
          [zp - 1.1, 0.9],
          [zp - 1.8, 0.89],
          [zp - 2.5, 0.89],
        ]) {
          const a = a0 + 0.3 * Math.max(0, zp - z);
          pts.push(v3(r0 * f * Math.cos(a), r0 * f * Math.sin(a), z));
        }
        this.wash.push(flows.addPath({ group: 'wash', points: pts, radius: 0.04, count: 40, size: 0.011, colors: [FLOW_COLORS.wash], fadeIn: 0.2, fadeOut: 0.25 }));
      }
      row++;
    }
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const c = s.cycle;
    const pace = f.pace;
    const air = clamp01(Math.sqrt(Math.max(0, c.W2) / DESIGN.flow));
    const moving = c.W2 > 0.02;
    const surge = f.surge;

    // ── air ──
    const airSpeed = pace * (0.25 + 1.2 * air) * (1 - 2.2 * surge);
    const airDensity = moving ? 0.2 + 0.8 * air : 0;
    const T25 = s.T2 + 0.45 * (c.T3 - s.T2);
    for (const p of this.intake) {
      p.speed = airSpeed;
      p.density = airDensity;
      // the air warms as it is squeezed, through the axial stages and then the impeller
      for (let k = 0; k < 4; k++) gasColor(s.T2, p.colors[k]);
      gasColor(s.T2 + 0.5 * (T25 - s.T2), p.colors[4]);
      gasColor(T25, p.colors[5]).lerp(AMBER, surge * 0.5);
      gasColor(0.5 * (T25 + c.T3), p.colors[6]).lerp(AMBER, surge * 0.7);
      gasColor(c.T3, p.colors[7]).lerp(AMBER, surge);
    }
    const lit = s.lit ? 1 : 0;
    for (const p of this.caseAir) {
      p.speed = pace * (0.2 + 0.8 * air);
      p.density = airDensity;
      gasColor(c.T3, p.colors[0]);
      p.colors[1].copy(p.colors[0]);
      // it meets the flame once it is through the wall of the flame tube
      gasColor(c.T3 + lit * 0.6 * (c.T4 - c.T3), p.colors[2]);
    }

    // ── gas ──
    const amb = s.amb.T;
    for (const p of this.gas) {
      p.speed = pace * (0.35 + 1.8 * air);
      p.density = airDensity;
      gasColor(lit ? Math.max(c.T4, 1700) : c.T3, p.colors[0]);
      gasColor(c.T4, p.colors[1]);
      gasColor(c.T4, p.colors[2]);
      gasColor(c.T45, p.colors[3]);
      gasColor(c.T5, p.colors[4]);
      gasColor(c.T8, p.colors[5]);
      // outside, it mixes with the air round it and cools, fading from sight before it is cold
      for (let k = 6; k < 8; k++) gasColor(amb + (c.T8 - amb) * (1 - 0.2 * (k - 5)), p.colors[k]);
      if (s.torch > 0.02) for (let k = 3; k < 7; k++) p.colors[k].lerp(tmp.setRGB(1.25, 0.95, 0.4), clamp01(s.torch));
    }

    // ── fuel ──
    const wet = s.tank > 0;
    const flow = clamp01(Math.sqrt(s.fuelFlow / 0.08));
    const lineSpeed = pace * (flow > 0 ? 0.12 + 0.9 * flow : 0);
    for (const p of this.fuelSupply) {
      p.density = wet ? 0.95 : 0;
      p.speed = lineSpeed;
    }
    const open = s.fuelFlow > 1e-4;
    for (const p of this.fuelBurners) {
      p.density = open ? 0.95 : 0;
      p.speed = lineSpeed * 1.2;
    }
    for (const p of this.sprays) {
      p.density = open ? 0.3 + 0.7 * flow : 0;
      p.speed = pace * (0.3 + 0.4 * flow);
      // burning spray is gone within a hand's breadth; unlit, it drifts on as mist
      p.alpha = lit ? 0.85 : 1;
      p.colors[1].set(FLOW.fuel).lerp(tmp.setRGB(1.2, 0.8, 0.3), lit);
    }

    // ── oil ──
    const pressure = clamp01(s.oilPressure / 5.5e5);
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
    const bleeding = s.bleedOpen && c.Wbleed > 0.01;
    const bleedFlow = clamp01(Math.sqrt(Math.max(0, c.Wbleed) / 0.25));
    for (const p of this.bleed) {
      p.density = bleeding ? 0.3 + 0.7 * bleedFlow : 0;
      p.speed = pace * (0.4 + 1.4 * bleedFlow);
    }

    // ── current ──
    // the battery's current is negative while it is being drained
    const amps = s.battAmps;
    const drawing = s.starterOn && amps < -20;
    const charging = amps > 3;
    this.cable.density = drawing ? 1 : charging ? 0.45 : 0;
    this.cable.speed = pace * (drawing ? 1.2 + 1.2 * clamp01(-amps / 800) : -0.5);
    for (const p of this.leads) {
      p.density = s.igniting ? 1 : 0;
      p.speed = pace * 2.4;
    }

    // ── slipstream: backward through the disc in forward thrust, forward in reverse ──
    const vWash = s.inputs.airspeed + 2 * s.prop.induced;
    const wash = clamp01(Math.sqrt(Math.abs(vWash) / 70));
    for (const p of this.wash) {
      p.speed = pace * (0.15 + 2.2 * wash) * (vWash < 0 ? -1 : 1);
      p.density = Math.abs(vWash) > 1 ? 0.2 + 0.8 * wash : 0;
      p.alpha = 0.5;
    }
  }
}
