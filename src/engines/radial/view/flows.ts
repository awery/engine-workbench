import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { clamp01 } from '../../../core/mathx';
import { v3 } from '../../../core/geom';
import { FLOW } from '../../shared/rigkit';
import * as acc from '../model/accessories';
import * as ex from '../model/exhaust';
import * as lay from '../model/layout';
import * as prop from '../model/propeller';
import * as rear from '../model/rear';
import * as stand from '../model/stand';
import { CYL_ANGLE, EXHAUST, INTAKE, N_CYL } from '../params';
import type { RadialSim } from '../sim';

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** trace bin of each cylinder at the crank angle being shown */
  bins: number[];
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
  /** 0..1 progress of the last primer stroke; 1 when none is under way */
  primer: number;
  /** which plugs are being fired: [cylinder][plug] */
  live: boolean[][];
  /** which magnetos are sending sparks: left, right */
  magnetos: [boolean, boolean];
}

export const FLOW_COLORS = { ...FLOW, cooling: 0xa9d6ff, wash: 0xd6e9ff };

const K = 273.15;
const COOL_GAS = new THREE.Color(0x8fa6c2);
const HOT_GAS = new THREE.Color(0xff7a3d);
const WHITE_HOT = new THREE.Color(0xffd27a);
const WARM_AIR = new THREE.Color(0xff9a5c);
const COOLING = new THREE.Color(FLOW_COLORS.cooling);

/** Colour of exhaust gas at a temperature in deg C. */
function gasColor(tC: number, out: THREE.Color): THREE.Color {
  const t = clamp01((tC - 80) / 520);
  out.copy(COOL_GAS).lerp(HOT_GAS, t);
  if (tC > 600) out.lerp(WHITE_HOT, clamp01((tC - 600) / 350));
  return out;
}

/** Points round the collector ring from angle a0 to a1 (rad, polar), every few degrees. */
function alongRing(a0: number, a1: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / 0.26));
  for (let i = 1; i <= n; i++) pts.push(lay.polar(a0 + ((a1 - a0) * i) / n, ex.COLLECTOR.r, ex.COLLECTOR.z));
  return pts;
}

/** Path length, for sizing the particle count. */
function length(points: THREE.Vector3[]): number {
  let l = 0;
  for (let i = 1; i < points.length; i++) l += points[i].distanceTo(points[i - 1]);
  return l;
}

export class RadialFlows {
  private intakeCold: FlowPath;
  private intakeHot: FlowPath;
  private carb: FlowPath;
  private runnerAir: FlowPath[] = [];
  private runnerFuel: FlowPath[] = [];
  private fuelLines: FlowPath[] = [];
  private nozzle: FlowPath;
  private spray: FlowPath;
  private primerFeed: FlowPath;
  private primerSpray: FlowPath;
  private exhaust: FlowPath[] = [];
  private tail: FlowPath;
  private oilFeed: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private cooling: FlowPath[] = [];
  private wash: FlowPath[] = [];
  private leads: { path: FlowPath; cyl: number; plug: number }[] = [];
  private conduits: FlowPath[] = [];

  constructor(
    flows: FlowSystem,
    private sim: RadialSim,
  ) {
    const C = FLOW_COLORS;
    const E = (k: number, p: THREE.Vector3) => lay.cylToEngine(k, p);
    const box = rear.AIRBOX;
    const carb = rear.CARB;
    const midY = (box.y0 + box.y1) / 2;
    const top = v3(0, box.y0 - 0.006, carb.z);

    // ── induction: air box, carburettor, blower ──
    this.intakeCold = flows.addPath({
      group: 'air',
      points: [v3(0, midY, box.z1 + 0.2), v3(0, midY, box.z1 + 0.04), v3(0, midY, box.z1 - 0.03), v3(0, midY + 0.006, carb.z + 0.03), top],
      radius: 0.022,
      taper: [1.8, 0.8],
      count: 110,
      size: 0.012,
      colors: [C.air],
      fadeIn: 0.25,
      fadeOut: 0.02,
    });
    const m = ex.MUFF;
    const duct = ex.hotDuctPath();
    this.intakeHot = flows.addPath({
      group: 'air',
      points: [v3(0, m.y - 0.045, m.z0 + 0.12), v3(0, m.y + 0.05, m.z0 + 0.01), v3(0, m.y + 0.052, box.hotZ + 0.03), ...duct, v3(0, midY + 0.004, box.hotZ + 0.004), top],
      radius: 0.012,
      count: 110,
      size: 0.011,
      colors: [C.air, 0xff9a5c, 0xff9a5c, 0xff9a5c],
      fadeIn: 0.12,
      fadeOut: 0.02,
    });
    const b = rear.BLOWER;
    const eye = v3(0, -0.036, b.plenumZ[0] + 0.004);
    this.carb = flows.addPath({
      group: 'air',
      points: [top, v3(0, carb.venturiY, carb.z), v3(0, carb.throttleY, carb.z), v3(0, carb.top, carb.z), v3(0, -0.2, b.riserZ), v3(0, -0.13, b.riserZ), v3(0, -0.08, -0.206), eye],
      radius: 0.015,
      count: 80,
      size: 0.011,
      colors: [C.air],
      fadeIn: 0.02,
      fadeOut: 0.05,
    });
    for (let k = 0; k < N_CYL; k++) {
      const a = CYL_ANGLE[k];
      // flung round with the impeller's swirl, out through the diffuser to this cylinder's outlet
      const blower = [lay.polar(a - 1.1, 0.03, b.plenumZ[0] + 0.004), lay.polar(a - 0.85, 0.05, -0.165), lay.polar(a - 0.5, rear.BLOWER.diffuserR[0] - 0.004, -0.146), lay.polar(a - 0.22, 0.12, -0.145), lay.polar(a, 0.19, b.outletZ), lay.polar(a, b.neckEnd - 0.01, b.outletZ)];
      const pipe = rear.intakePipePath(k);
      const port = lay
        .portPath(INTAKE)
        .slice(0, -1)
        .reverse()
        .map((p) => E(k, p));
      const points = [...blower, ...pipe, ...port, E(k, v3(lay.DOME.cx + 0.01, 0, -0.012))];
      const n = Math.round(length(points) * 120);
      this.runnerAir.push(flows.addPath({ group: 'air', points, radius: 0.012, count: n, size: 0.011, colors: [C.air], fadeIn: 0.04, fadeOut: 0.03 }));
      this.runnerFuel.push(flows.addPath({ group: 'fuel', points, radius: 0.011, count: Math.round(n * 0.55), size: 0.009, colors: [C.fuel], fadeIn: 0.04, fadeOut: 0.03 }));
    }

    // ── fuel ──
    const fp = stand.fuelPaths();
    for (const pts of [[...fp.tankToValve, ...fp.valveToStrainer], fp.strainerToWobble, fp.wobbleToPump, fp.pumpToCarb]) {
      this.fuelLines.push(flows.addPath({ group: 'fuel', points: pts, radius: 0.002, count: Math.round(30 + length(pts) * 60), size: 0.009, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 }));
    }
    const bowlX = carb.w / 2 + carb.bowl.w / 2 - 0.001;
    this.nozzle = flows.addPath({ group: 'fuel', points: [v3(bowlX, carb.bowl.y0 + 0.01, carb.z), v3(bowlX - 0.02, carb.venturiY - 0.006, carb.z), v3(0.004, carb.venturiY, carb.z)], radius: 0.001, count: 18, size: 0.007, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.05, straight: true });
    this.spray = flows.addPath({
      group: 'fuel',
      points: [v3(0, carb.venturiY + 0.004, carb.z), v3(0, carb.throttleY, carb.z), v3(0, carb.top, carb.z), v3(0, -0.2, b.riserZ), v3(0, -0.13, b.riserZ), v3(0, -0.08, -0.206), eye],
      radius: 0.013,
      taper: [0.25, 1],
      count: 50,
      size: 0.008,
      colors: [C.fuel],
      fadeIn: 0.02,
      fadeOut: 0.08,
    });
    this.primerFeed = flows.addPath({ group: 'fuel', points: [...fp.strainerToPrimer, ...fp.primerToNozzle], radius: 0.0012, count: 50, size: 0.009, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 });
    const pa = stand.PRIMER_ANGLE;
    this.primerSpray = flows.addPath({ group: 'fuel', points: [lay.polar(pa, b.r - 0.06, -0.212), lay.polar(pa, 0.11, -0.212), lay.polar(pa - 0.4, 0.06, -0.205), eye], radius: 0.004, taper: [0.4, 3], count: 30, size: 0.008, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.2 });

    // ── exhaust: port, stack, round the ring to the bottom, out the tail pipe ──
    const bottom = Math.PI;
    for (let k = 0; k < N_CYL; k++) {
      const a = CYL_ANGLE[k];
      const port = lay.portPath(EXHAUST).map((p) => E(k, p));
      const stack = ex.stackPath(k);
      // the shorter way round to the bottom; the top cylinder's gas goes either way, drawn going one way
      const ring = alongRing(a, bottom);
      const points = [E(k, v3(lay.DOME.cx + 0.012, 0, 0.012)), ...port.slice(0, -1), ...stack, ...ring, v3(0, -ex.COLLECTOR.r - 0.04, ex.COLLECTOR.z)];
      const n = Math.round(length(points) * 110);
      this.exhaust.push(flows.addPath({ group: 'exhaust', points, radius: 0.012, count: n, size: 0.013, colors: [C.exhaust, C.exhaust, C.exhaust], fadeIn: 0.03, fadeOut: 0.04 }));
    }
    const tp = ex.tailpipePath();
    const last = tp[tp.length - 1];
    const dir = last.clone().sub(tp[tp.length - 2]).normalize();
    this.tail = flows.addPath({
      group: 'exhaust',
      points: [v3(0, -ex.COLLECTOR.r - 0.03, ex.COLLECTOR.z), ...tp, last.clone().addScaledVector(dir, 0.2), last.clone().addScaledVector(dir, 0.4).add(v3(0, 0.03, -0.12)), last.clone().addScaledVector(dir, 0.5).add(v3(0, 0.1, -0.5))],
      radius: 0.02,
      taper: [1, 6],
      count: 230,
      size: 0.017,
      colors: [C.exhaust, C.exhaust, 0x9a8f88, 0x6f6a66],
      fadeIn: 0.04,
      fadeOut: 0.4,
    });

    // ── oil: tank, pressure pump, through the hollow crankshaft; scavenge back to the tank ──
    const oil = (points: THREE.Vector3[], list: FlowPath[], radius = 0.004) =>
      list.push(flows.addPath({ group: 'oil', points, radius, count: Math.round(12 + length(points) * 70), size: 0.009, colors: [C.oil], fadeIn: 0.04, fadeOut: 0.06 }));
    const op = stand.oilPaths();
    const pump = acc.OIL_PUMP;
    const face = rear.ACCESSORY.z1;
    oil(op.feed, this.oilFeed);
    oil([v3(pump.x + 0.018, pump.y, face - 0.03), v3(0.01, pump.y + 0.04, face + 0.006), v3(0.006, -0.03, face + 0.012), v3(0, 0, -0.29), v3(0, 0, -0.2), v3(0, 0, -0.08), v3(0, 0, 0.05), v3(0, 0, 0.2), v3(0, 0, prop.HUB.z1 + 0.05)], this.oilFeed, 0.003);
    // the drilling out to the crank pin and the master rod's bearing
    oil([v3(0, 0, -0.03), v3(0, 0.02, -0.02), v3(0, 0.04, 0)], this.oilFeed, 0.002);
    oil([v3(0, 0.04, 0.03), v3(0, 0.02, 0.02), v3(0, 0, 0.06), v3(0, 0, 0.12), v3(0.02, 0.1, 0.14)], this.oilFeed, 0.002);
    // thrown off the crank, running down to the bottom, and drawn back to the scavenge pump
    for (const [x, z] of [
      [0.05, 0.03],
      [-0.05, -0.03],
      [0.08, 0.0],
      [-0.08, 0.01],
    ]) {
      oil([v3(x * 0.4, -0.04, z), v3(x * 0.9, -0.1, z), v3(x * 1.1, -0.16, z), v3(x * 0.6, -0.19, z)], this.oilReturn, 0.01);
    }
    oil([v3(0, -0.19, 0.02), v3(0, -0.2, -0.07), v3(0, -0.2, -0.13), v3(0, -0.195, -0.19), v3(0.0, -0.205, -0.26), v3(-0.012, pump.y - 0.01, face - 0.02)], this.oilReturn, 0.006);
    oil(op.back, this.oilReturn);

    // ── cooling air between the fins of each cylinder ──
    for (let k = 0; k < N_CYL; k++) {
      const pts = [v3(0.44, 0.03, 0.55), v3(0.44, 0.03, 0.3), v3(0.43, 0.02, 0.12), v3(0.42, 0, 0), v3(0.42, -0.01, -0.13), v3(0.44, -0.02, -0.3), v3(0.5, -0.03, -0.52)].map((p) => E(k, p));
      this.cooling.push(flows.addPath({ group: 'cooling', points: pts, radius: 0.06, count: 120, size: 0.012, colors: [C.cooling, C.cooling, C.cooling, C.cooling], fadeIn: 0.15, fadeOut: 0.2 }));
    }

    // ── propeller slipstream: a contracting, slowly twisting stream tube ──
    const zp = prop.BLADE_Z;
    let ring = 0;
    for (const r0 of [0.72, 1.08]) {
      for (let j = 0; j < 7; j++) {
        const a0 = (j / 7) * Math.PI * 2 + (ring % 2) * (Math.PI / 7) + 0.3;
        const pts: THREE.Vector3[] = [];
        for (const [z, f] of [
          [zp + 0.9, 1.09],
          [zp + 0.35, 1.05],
          [zp, 0.99],
          [zp - 0.45, 0.94],
          [zp - 1.0, 0.91],
          [zp - 1.6, 0.9],
          [zp - 2.2, 0.9],
        ]) {
          const a = a0 + 0.36 * Math.max(0, zp - z);
          pts.push(v3(r0 * f * Math.cos(a), r0 * f * Math.sin(a), z));
        }
        this.wash.push(flows.addPath({ group: 'wash', points: pts, radius: 0.035, count: 44, size: 0.01, colors: [C.wash], fadeIn: 0.2, fadeOut: 0.25 }));
      }
      ring++;
    }

    // ── ignition: pulses from the magnetos to the ring, and along the leads ──
    for (const side of ['L', 'R'] as const) {
      this.conduits.push(flows.addPath({ group: 'spark', points: acc.magnetoLeadPath(side), radius: 0.001, count: 16, size: 0.01, colors: [C.spark], fadeIn: 0.03, fadeOut: 0.03 }));
    }
    for (let k = 0; k < N_CYL; k++) {
      for (let plug = 0; plug < 2; plug++) {
        const path = flows.addPath({ group: 'spark', points: acc.leadPath(k, plug), radius: 0.0008, count: 12, size: 0.01, colors: [C.spark], fadeIn: 0.03, fadeOut: 0.03 });
        this.leads.push({ path, cyl: k, plug });
      }
    }
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const pace = f.pace;
    const rpm = Math.abs(s.omega) * 9.5493;
    const turning = rpm > 25;

    // ── induction ──
    const air = turning ? clamp01(Math.sqrt(s.airFlow / 0.32)) : 0;
    const heat = clamp01(s.inputs.carbHeat);
    const airSpeed = pace * (0.22 + 1.1 * air);
    const airDensity = air > 0.01 ? 0.18 + 0.82 * air : 0;
    this.intakeCold.speed = airSpeed;
    this.intakeCold.density = airDensity * (1 - heat);
    this.intakeHot.speed = airSpeed;
    this.intakeHot.density = airDensity * heat;
    this.carb.speed = airSpeed * 1.2;
    this.carb.density = airDensity;
    this.carb.colors[0].set(FLOW_COLORS.air).lerp(WARM_AIR, heat * 0.8);

    const phiCarb = s.airFlow > 1e-5 ? s.fuelFlow / s.airFlow / 0.0667 : 0;
    const film = clamp01(s.film / 0.004);
    // the impeller heats the charge
    const warm = clamp01((s.Tman - s.TcarbIn) / 60);
    for (let i = 0; i < N_CYL; i++) {
      const c = s.cyl[i];
      const flow = c.trIn[f.bins[i]];
      const pulse = Math.sign(flow) * Math.min(1.3, Math.sqrt(Math.abs(flow) / 0.06));
      const a = this.runnerAir[i];
      // the blower keeps the mixture moving between the pulses
      a.speed = pace * (0.5 * air + 1.6 * pulse);
      a.density = airDensity;
      a.colors[0].set(FLOW_COLORS.air).lerp(WARM_AIR, Math.max(heat * 0.5, warm * 0.4));
      const fu = this.runnerFuel[i];
      fu.speed = a.speed;
      fu.density = clamp01((turning ? 0.62 * phiCarb : 0) + 0.75 * film);
    }

    // ── fuel ──
    const wet = s.inputs.fuelValve > 0.5 && s.tank > 0;
    const filling = s.fuelPressure > 4e3 && s.bowl < 0.985;
    const fuelNorm = clamp01(Math.sqrt(s.fuelFlow / 0.03));
    const lineSpeed = pace * ((filling ? 0.35 : 0) + 0.7 * fuelNorm);
    for (const p of this.fuelLines) {
      p.density = wet ? 0.95 : 0;
      p.speed = wet ? lineSpeed : 0;
    }
    const jet = s.fuelFlow > 2e-5 && turning;
    this.nozzle.density = jet ? 0.3 + 0.7 * fuelNorm : 0;
    this.nozzle.speed = pace * (0.12 + 0.4 * fuelNorm);
    this.spray.density = jet ? 0.25 + 0.75 * fuelNorm : 0;
    this.spray.speed = airSpeed * 1.2;
    const priming = f.primer < 1;
    this.primerFeed.density = priming ? 1 : 0;
    this.primerFeed.speed = pace * 1.3;
    this.primerSpray.density = priming && f.primer > 0.3 ? 1 : 0;
    this.primerSpray.speed = pace * 0.8;

    // ── exhaust ──
    let egtMean = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = s.cyl[i];
      const flow = c.trEx[f.bins[i]];
      const pulse = Math.sign(flow) * Math.min(1.4, Math.sqrt(Math.abs(flow) / 0.12));
      const p = this.exhaust[i];
      p.speed = pace * (0.4 * air + 2.3 * pulse);
      p.density = turning ? 0.3 + 0.7 * clamp01(c.fireRate * 0.6 + air * 0.6) : 0;
      const tC = c.Tegt - K;
      egtMean += tC / N_CYL;
      gasColor(c.fireRate > 0.2 ? tC + 180 : tC, p.colors[0]);
      gasColor(tC, p.colors[1]);
      gasColor(tC * 0.8, p.colors[2]);
    }
    this.tail.density = turning ? 0.25 + 0.75 * air : 0;
    this.tail.speed = pace * (0.3 + 1.5 * air);
    gasColor(egtMean * 0.75, this.tail.colors[0]);
    gasColor(egtMean * 0.55, this.tail.colors[1]);

    // ── oil ──
    const pressure = clamp01(s.oilPressure / 5.5e5);
    const oilSpeed = pace * (0.12 + 0.45 * clamp01(rpm / 2300));
    for (const p of this.oilFeed) {
      p.density = pressure > 0.02 ? Math.sqrt(pressure) : 0;
      p.speed = pressure > 0.02 ? oilSpeed : 0;
    }
    for (const p of this.oilReturn) {
      p.density = pressure > 0.02 && turning ? 0.4 + 0.6 * Math.sqrt(pressure) : 0;
      p.speed = oilSpeed * 0.8;
    }

    // ── cooling air and slipstream ──
    const vCool = (0.42 * s.inputs.airspeed + 1.3 * s.prop.induced) * (0.6 + 0.4 * clamp01(s.inputs.cowlFlaps));
    const cool = clamp01(Math.sqrt(Math.max(0, vCool) / 45));
    for (let i = 0; i < this.cooling.length; i++) {
      const p = this.cooling[i];
      p.speed = pace * (0.12 + 1.7 * cool);
      p.density = vCool > 0.8 ? 0.25 + 0.75 * cool : 0;
      const h = clamp01((s.cyl[i].Th - s.amb.T) / 200);
      p.colors[2].copy(COOLING).lerp(WARM_AIR, h * 0.5);
      p.colors[3].copy(COOLING).lerp(WARM_AIR, h * 0.8);
    }
    const vWash = s.inputs.airspeed + 2 * Math.max(0, s.prop.induced);
    const wash = clamp01(Math.sqrt(vWash / 75));
    for (const p of this.wash) {
      p.speed = pace * (0.15 + 2.4 * wash);
      p.density = vWash > 1 ? 0.2 + 0.8 * wash : 0;
      p.alpha = 0.55;
    }

    // ── ignition ──
    for (let m = 0; m < 2; m++) {
      const p = this.conduits[m];
      p.density = turning && f.magnetos[m] ? 1 : 0;
      p.speed = pace * 2.2;
    }
    for (const l of this.leads) {
      const on = turning && f.live[l.cyl][l.plug];
      l.path.density = on ? 1 : 0;
      l.path.speed = pace * 2.2;
    }
  }
}
