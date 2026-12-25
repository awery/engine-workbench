import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { clamp01 } from '../../../core/mathx';
import { v3 } from '../../../core/geom';
import { FLOW } from '../../shared/rigkit';
import { CAM_Y, CYL_Z, EXHAUST, INTAKE, ROOF, SIDE } from '../params';
import type { FlatFourSim } from '../sim';
import * as acc from '../model/accessories';
import * as cc from '../model/crankcase';
import * as cyl from '../model/cylinder';
import * as ex from '../model/exhaust';
import * as ind from '../model/induction';
import * as prop from '../model/propeller';
import * as stand from '../model/stand';
import type { Rig } from './rig';

export const FLOW_COLORS = { ...FLOW, cooling: 0xa9d6ff, wash: 0xd6e9ff };
const C = FLOW_COLORS;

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
}

const K = 273.15;
const COOL_GAS = new THREE.Color(0x8fa6c2);
const HOT_GAS = new THREE.Color(0xff7a3d);
const WHITE_HOT = new THREE.Color(0xffd27a);
const WARM_AIR = new THREE.Color(0xff9a5c);
const COOLING = new THREE.Color(C.cooling);

/** Colour of exhaust gas at a temperature in deg C. */
function gasColor(tC: number, out: THREE.Color): THREE.Color {
  const t = clamp01((tC - 80) / 520);
  out.copy(COOL_GAS).lerp(HOT_GAS, t);
  if (tC > 600) out.lerp(WHITE_HOT, clamp01((tC - 600) / 350));
  return out;
}

export class FlatFourFlows {
  private intakeCold: FlowPath;
  private intakeHot: FlowPath;
  private carb: FlowPath;
  private runnerAir: FlowPath[] = [];
  private runnerFuel: FlowPath[] = [];
  private fuelLines: FlowPath[] = [];
  private nozzle: FlowPath;
  private spray: FlowPath;
  private primerFeed: FlowPath;
  private primerLines: FlowPath[] = [];
  private exhaust: FlowPath[] = [];
  private tail: FlowPath;
  private oilPressure: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private cooling: FlowPath[] = [];
  private wash: FlowPath[] = [];
  private leads: { path: FlowPath; cyl: number; plug: number }[] = [];

  constructor(
    flows: FlowSystem,
    rig: Rig,
    private sim: FlatFourSim,
  ) {
    const E = rig.toEngine;
    const carbZ = ind.CARB.z;
    const box = ind.AIRBOX;
    const midY = (box.y0 + box.y1) / 2;

    // ── induction air ──
    this.intakeCold = flows.addPath({
      group: 'air',
      points: [v3(0, midY, box.z1 + 0.24), v3(0, midY, box.z1 + 0.06), v3(0, midY, box.z1 - 0.03), v3(0, midY, carbZ + 0.06), v3(0, midY + 0.006, carbZ + 0.012), v3(0, box.y1 - 0.004, carbZ)],
      radius: 0.02,
      taper: [1.7, 0.8],
      count: 150,
      size: 0.012,
      colors: [C.air],
      fadeIn: 0.25,
      fadeOut: 0.02,
    });
    const hot = ex.hotAirPath();
    this.intakeHot = flows.addPath({
      group: 'air',
      points: [v3(ex.SHROUD.x1 + 0.05, ex.MUFFLER.y + 0.02, ex.MUFFLER.z), v3(ex.SHROUD.x1 - 0.01, ex.MUFFLER.y + 0.062, ex.MUFFLER.z + 0.01), v3(0.12, ex.MUFFLER.y + 0.062, ex.MUFFLER.z + 0.03), ...hot, v3(0, box.hotY + 0.004, box.z0 + 0.04), v3(0, midY + 0.006, carbZ - 0.012), v3(0, box.y1 - 0.004, carbZ)],
      radius: 0.011,
      count: 120,
      size: 0.011,
      colors: [C.air, 0xff9a5c, 0xff9a5c, 0xff9a5c],
      fadeIn: 0.1,
      fadeOut: 0.02,
    });
    this.carb = flows.addPath({
      group: 'air',
      points: [v3(0, box.y1 - 0.004, carbZ), v3(0, ind.CARB.venturiY - 0.012, carbZ), v3(0, ind.CARB.venturiY, carbZ), v3(0, ind.CARB.throttleY, carbZ), v3(0, -0.2, carbZ), v3(0, -0.181, carbZ)],
      radius: 0.016,
      count: 70,
      size: 0.011,
      colors: [C.air],
      fadeIn: 0.02,
      fadeOut: 0.1,
      straight: true,
    });
    for (let i = 0; i < 4; i++) {
      const pipe = ind.intakePipePath(i);
      const port = cyl
        .portCentreLine(INTAKE)
        .slice(0, -1)
        .reverse()
        .map((p) => E(i, p));
      const points = [v3(0, pipe[0].y, pipe[0].z), ...pipe.slice(1), ...port, E(i, v3(ROOF - 0.014, 0, INTAKE.z))];
      this.runnerAir.push(flows.addPath({ group: 'air', points, radius: 0.013, count: 90, size: 0.011, colors: [C.air], fadeIn: 0.05, fadeOut: 0.04 }));
      this.runnerFuel.push(flows.addPath({ group: 'fuel', points, radius: 0.012, count: 48, size: 0.009, colors: [C.fuel], fadeIn: 0.05, fadeOut: 0.04 }));
    }

    // ── fuel ──
    const fp = stand.fuelPaths();
    for (const pts of [[...fp.tankToValve, ...fp.valveToStrainer], fp.strainerToBoost, fp.boostToPump, fp.pumpToCarb]) {
      this.fuelLines.push(flows.addPath({ group: 'fuel', points: pts, radius: 0.002, count: Math.round(30 + pts.length * 4), size: 0.009, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 }));
    }
    this.nozzle = flows.addPath({ group: 'fuel', points: ind.NOZZLE_PATH, radius: 0.001, count: 22, size: 0.007, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.05 });
    this.spray = flows.addPath({
      group: 'fuel',
      points: [v3(0, ind.CARB.venturiY + 0.01, carbZ), v3(0, ind.CARB.throttleY, carbZ), v3(0, -0.2, carbZ), v3(0, -0.181, carbZ)],
      radius: 0.014,
      taper: [0.25, 1],
      count: 46,
      size: 0.008,
      colors: [C.fuel],
      fadeIn: 0.02,
      fadeOut: 0.12,
      straight: true,
    });
    this.primerFeed = flows.addPath({ group: 'fuel', points: [...fp.strainerToPrimer, ...fp.primerToTee], radius: 0.0012, count: 44, size: 0.009, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 });
    for (const c of stand.PRIMED_CYLINDERS) {
      this.primerLines.push(flows.addPath({ group: 'fuel', points: stand.primerLinePath(c), radius: 0.0012, count: 30, size: 0.009, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 }));
    }

    // ── exhaust ──
    for (let i = 0; i < 4; i++) {
      const port = cyl.portCentreLine(EXHAUST).map((p) => E(i, p));
      const stack = ex.stackPath(i);
      const end = stack[stack.length - 1];
      const points = [E(i, v3(ROOF - 0.014, 0, EXHAUST.z)), ...port.slice(0, -1), ...stack, v3(end.x * 0.8, ex.MUFFLER.y, ex.MUFFLER.z)];
      this.exhaust.push(flows.addPath({ group: 'exhaust', points, radius: 0.012, count: 120, size: 0.013, colors: [C.exhaust, C.exhaust, C.exhaust], fadeIn: 0.03, fadeOut: 0.06 }));
    }
    const tp = ex.tailpipePath();
    const last = tp[tp.length - 1];
    const dir = last.clone().sub(tp[tp.length - 2]).normalize();
    this.tail = flows.addPath({
      group: 'exhaust',
      points: [v3(0.14, ex.MUFFLER.y, ex.MUFFLER.z), v3(0.03, ex.MUFFLER.y - 0.004, ex.MUFFLER.z - 0.004), ...tp, last.clone().addScaledVector(dir, 0.2).add(v3(0, 0.01, -0.03)), last.clone().addScaledVector(dir, 0.42).add(v3(0, 0.08, -0.22)), last.clone().addScaledVector(dir, 0.5).add(v3(0, 0.2, -0.6))],
      radius: 0.018,
      taper: [1, 6],
      count: 240,
      size: 0.017,
      colors: [C.exhaust, C.exhaust, 0x9a8f88, 0x6f6a66],
      fadeIn: 0.04,
      fadeOut: 0.4,
    });

    // ── oil ──
    const oil = (points: THREE.Vector3[], count: number, list: FlowPath[], radius = 0.004) =>
      list.push(flows.addPath({ group: 'oil', points, radius, count, size: 0.009, colors: [C.oil], fadeIn: 0.04, fadeOut: 0.06 }));
    const gz = cc.CASE.gearZ;
    const [hoseOut, hoseBack] = acc.coolerHosePaths();
    const co = acc.COOLER;
    oil([v3(0.07, -0.2, -0.06), v3(0.07, -0.2, -0.14), v3(0.05, -0.17, -0.185), v3(0.022, -0.1, -0.205), v3(0.018, -0.05, gz), v3(0, -0.02, gz - 0.014), v3(-0.03, 0.06, gz - 0.026), v3(-0.02, 0.13, gz - 0.034), v3(0, 0.15, -0.29), v3(0, 0.15, -0.36)], 70, this.oilPressure);
    oil([v3(0, 0.165, -0.36), v3(-0.02, 0.18, -0.29), ...hoseOut, v3(co.x, co.y + 0.01, co.z), ...hoseBack, v3(-0.1, 0.03, -0.22), v3(-0.1, 0.1, -0.18)], 110, this.oilPressure);
    // the two main galleries, level with the tappets
    oil([v3(-0.1, 0.1, -0.18), v3(-0.1, 0.105, -0.05), v3(-0.1, 0.105, 0.15)], 44, this.oilPressure);
    oil([v3(-0.1, 0.1, -0.18), v3(0, 0.158, -0.184), v3(0.1, 0.1, -0.18), v3(0.1, 0.105, -0.05), v3(0.1, 0.105, 0.15)], 60, this.oilPressure);
    // drillings down to the three main bearings
    for (const z of [-0.172, 0, 0.19]) oil([v3(-0.1, 0.1, z), v3(-0.06, 0.05, z), v3(-0.03, 0.012, z)], 10, this.oilPressure);
    // through the tappets and up the hollow push rods to the rockers
    for (let i = 0; i < 4; i++) {
      const zr = Math.sign(EXHAUST.z) * cyl.CYL.pushrodZ;
      oil([E(i, v3(0.1, 0.105, zr)), E(i, v3(0.05, CAM_Y, zr)), E(i, v3(0.2, 0.104, zr)), E(i, v3(cyl.CYL.rockerSocketX, cyl.CYL.rockerSocketY, zr)), E(i, v3(cyl.CYL.rockerPivotX + 0.004, cyl.CYL.rockerPivotY, zr * 0.8)), E(i, v3(0.386, 0.004, zr * 0.6))], 30, this.oilPressure, 0.002);
      // and back from the rocker box through the drain tube
      oil([E(i, v3(0.37, -0.03, 0.03)), E(i, v3(0.35, -0.047, 0.05)), E(i, v3(0.345, -0.09, 0.07)), E(i, v3(0.3, -0.118, 0.075)), E(i, v3(0.2, -0.112, 0.07)), E(i, v3(0.14, -0.09, 0.055)), E(i, v3(0.115, -0.075, 0.045)), E(i, v3(0.085, -0.13, 0.03))], 26, this.oilReturn, 0.002);
    }
    // to the governor and through the hollow crankshaft to the propeller hub
    const g = acc.GOVERNOR;
    oil([v3(0.1, 0.105, 0.15), v3(0.094, 0.07, 0.19), v3(g.x, g.y, g.z), v3(0.045, 0.012, 0.214), v3(0, 0, 0.222), v3(0, 0, 0.3), v3(0, 0, prop.HUB.z1 + 0.03)], 34, this.oilPressure, 0.002);
    // oil thrown off the crank and falling back into the sump
    for (const [x, z] of [
      [0.05, CYL_Z[1]],
      [-0.05, CYL_Z[0]],
      [0.05, CYL_Z[3]],
      [-0.05, CYL_Z[2]],
      [0.02, 0],
    ]) {
      oil([v3(x * 0.5, -0.03, z), v3(x, -0.09, z), v3(x * 1.4, -0.15, z), v3(x * 1.5, -0.19, z)], 9, this.oilReturn, 0.012);
    }

    // ── cooling air through the fins ──
    for (const s of [1, -1]) {
      for (const y of [0.05, -0.05]) {
        this.cooling.push(
          flows.addPath({
            group: 'cooling',
            points: [v3(s * 0.24, y * 1.6, 0.56), v3(s * 0.24, y * 1.2, 0.3), v3(s * 0.235, y, 0.12), v3(s * 0.235, y, -0.12), v3(s * 0.25, y * 1.5, -0.3), v3(s * 0.3, y * 3 - 0.03, -0.46)],
            radius: 0.05,
            count: 150,
            size: 0.012,
            colors: [C.cooling, C.cooling, C.cooling, C.cooling],
            fadeIn: 0.15,
            fadeOut: 0.2,
          }),
        );
      }
    }

    // ── propeller slipstream: a contracting, slowly twisting stream tube ──
    const zp = prop.BLADE_Z;
    let k = 0;
    for (const r0 of [0.58, 0.86]) {
      for (let j = 0; j < 6; j++) {
        const a0 = (j / 6) * Math.PI * 2 + (k % 2) * (Math.PI / 6) + 0.3;
        const pts: THREE.Vector3[] = [];
        for (const [z, f] of [
          [zp + 0.75, 1.09],
          [zp + 0.3, 1.05],
          [zp, 0.99],
          [zp - 0.35, 0.94],
          [zp - 0.8, 0.91],
          [zp - 1.35, 0.9],
          [zp - 1.9, 0.9],
        ]) {
          const a = a0 + 0.42 * Math.max(0, zp - z);
          pts.push(v3(r0 * f * Math.cos(a), r0 * f * Math.sin(a), z));
        }
        this.wash.push(flows.addPath({ group: 'wash', points: pts, radius: 0.03, count: 40, size: 0.009, colors: [C.wash], fadeIn: 0.2, fadeOut: 0.25 }));
      }
      k++;
    }

    // ── ignition: pulses along the leads ──
    for (let i = 0; i < 4; i++) {
      for (let plug = 0; plug < 2; plug++) {
        const path = flows.addPath({ group: 'spark', points: rig.leadPaths[i][plug], radius: 0.0008, count: 14, size: 0.01, colors: [C.spark], fadeIn: 0.03, fadeOut: 0.03 });
        this.leads.push({ path, cyl: i, plug });
      }
    }
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const pace = f.pace;
    const rpm = Math.abs(s.omega) * 9.5493;
    const turning = rpm > 25;

    // ── induction ──
    const air = turning ? clamp01(Math.sqrt(s.airFlow / 0.14)) : 0;
    const heat = clamp01(s.inputs.carbHeat);
    const airSpeed = pace * (0.22 + 1.1 * air);
    const airDensity = air > 0.01 ? 0.18 + 0.82 * air : 0;
    this.intakeCold.speed = airSpeed;
    this.intakeCold.density = airDensity * (1 - heat);
    this.intakeHot.speed = airSpeed;
    this.intakeHot.density = airDensity * heat;
    this.carb.speed = airSpeed * 1.2;
    this.carb.density = airDensity;
    this.carb.colors[0].set(C.air).lerp(WARM_AIR, heat * 0.8);

    const phiCarb = s.airFlow > 1e-5 ? s.fuelFlow / s.airFlow / 0.0667 : 0;
    const film = clamp01(s.film / 0.003);
    for (let i = 0; i < 4; i++) {
      const c = s.cyl[i];
      const flow = c.trIn[f.bins[i]];
      const pulse = Math.sign(flow) * Math.min(1.3, Math.sqrt(Math.abs(flow) / 0.16));
      const a = this.runnerAir[i];
      a.speed = pace * 1.7 * pulse;
      a.density = airDensity;
      a.colors[0].set(C.air).lerp(WARM_AIR, heat * 0.5);
      const fu = this.runnerFuel[i];
      fu.speed = a.speed;
      fu.density = clamp01((turning ? 0.62 * phiCarb : 0) + 0.75 * film);
    }

    // ── fuel ──
    const wet = s.inputs.fuelValve > 0.5 && s.tank > 0;
    const filling = s.fuelPressure > 4e3 && s.bowl < 0.985;
    const fuelNorm = clamp01(Math.sqrt(s.fuelFlow / 0.0116));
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
    for (const p of this.primerLines) {
      p.density = priming ? 1 : 0;
      p.speed = pace * 1.1;
    }

    // ── exhaust ──
    let egtMean = 0;
    for (let i = 0; i < 4; i++) {
      const c = s.cyl[i];
      const flow = c.trEx[f.bins[i]];
      const pulse = Math.sign(flow) * Math.min(1.4, Math.sqrt(Math.abs(flow) / 0.3));
      const p = this.exhaust[i];
      p.speed = pace * 2.3 * pulse;
      p.density = turning ? 0.3 + 0.7 * clamp01(c.fireRate * 0.6 + air * 0.6) : 0;
      const tC = c.Tegt - K;
      egtMean += tC / 4;
      // hottest at the port, cooling along the stack
      gasColor(c.fireRate > 0.2 ? tC + 180 : tC, p.colors[0]);
      gasColor(tC, p.colors[1]);
      gasColor(tC * 0.8, p.colors[2]);
    }
    this.tail.density = turning ? 0.25 + 0.75 * air : 0;
    this.tail.speed = pace * (0.3 + 1.5 * air);
    gasColor(egtMean * 0.75, this.tail.colors[0]);
    gasColor(egtMean * 0.55, this.tail.colors[1]);

    // ── oil ──
    const pressure = clamp01(s.oilPressure / 4.2e5);
    const oilSpeed = pace * (0.12 + 0.45 * clamp01(rpm / 2700));
    for (const p of this.oilPressure) {
      p.density = pressure > 0.02 ? Math.sqrt(pressure) : 0;
      p.speed = pressure > 0.02 ? oilSpeed : 0;
    }
    for (const p of this.oilReturn) {
      p.density = pressure > 0.02 && turning ? 0.4 + 0.6 * Math.sqrt(pressure) : 0;
      p.speed = oilSpeed * 0.8;
    }

    // ── cooling air and slipstream ──
    const vCool = 0.42 * s.inputs.airspeed + 1.3 * s.prop.induced;
    const cool = clamp01(Math.sqrt(Math.max(0, vCool) / 45));
    for (let j = 0; j < this.cooling.length; j++) {
      const p = this.cooling[j];
      p.speed = pace * (0.12 + 1.7 * cool);
      p.density = vCool > 0.8 ? 0.25 + 0.75 * cool : 0;
      // left bank: cylinders 2 (front) and 4; right bank: 1 (front) and 3
      const front = j < 2 ? 1 : 0;
      const rear = j < 2 ? 3 : 2;
      const hf = clamp01((s.cyl[front].Th - s.amb.T) / 200);
      const hr = clamp01((s.cyl[rear].Th - s.amb.T) / 200);
      p.colors[2].copy(COOLING).lerp(WARM_AIR, hf * 0.7);
      p.colors[3].copy(COOLING).lerp(WARM_AIR, clamp01(hf * 0.5 + hr * 0.6));
    }
    const vWash = s.inputs.airspeed + 2 * Math.max(0, s.prop.induced);
    const wash = clamp01(Math.sqrt(vWash / 70));
    for (const p of this.wash) {
      p.speed = pace * (0.15 + 2.4 * wash);
      p.density = vWash > 1 ? 0.2 + 0.8 * wash : 0;
      p.alpha = 0.55;
    }

    // ── ignition ──
    for (const l of this.leads) {
      const on = turning && f.live[l.cyl][l.plug];
      l.path.density = on ? 1 : 0;
      l.path.speed = pace * 2.2;
    }
  }
}
