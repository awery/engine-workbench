import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { v3 } from '../../../core/geom';
import { clamp01 } from '../../../core/mathx';
import { FLOW as C } from '../../shared/rigkit';
import * as anc from '../model/ancillaries';
import * as blk from '../model/block';
import * as ind from '../model/induction';
import * as lay from '../model/layout';
import { CHAIN, MAIN_Z, PHASER } from '../model/moving';
import * as std from '../model/stand';
import * as tur from '../model/turbo';
import { CYL_Z, EXHAUST, INTAKE, N_CYL } from '../params';
import { DEAD_COIL_CYL, type InlineFourSim } from '../sim';

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** trace bin of each cylinder at the crank angle being shown */
  bins: number[];
  /** trace bin of the crank angle itself, for the pulses arriving at the turbine */
  crankBin: number;
  /** how much of its injection each cylinder is showing, 0..1 */
  inject: number[];
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
}

const K = 273.15;
const COOL_GAS = new THREE.Color(0x8fa6c2);
const HOT_GAS = new THREE.Color(0xff7a3d);
const WHITE_HOT = new THREE.Color(0xffd27a);
const COLD_WATER = new THREE.Color(C.coolant);
const HOT_WATER = new THREE.Color(0xff6a4a);
const COOL_AIR = new THREE.Color(0x9fd0ff);
const WARM_AIR = new THREE.Color(0xff9a5c);
const AIR = new THREE.Color(C.air);
const HOT_AIR = new THREE.Color(0xe07a4a);

/** Colour of exhaust gas at a temperature in deg C. */
function gasColor(tC: number, out: THREE.Color): THREE.Color {
  const t = clamp01((tC - 80) / 520);
  out.copy(COOL_GAS).lerp(HOT_GAS, t);
  if (tC > 600) out.lerp(WHITE_HOT, clamp01((tC - 600) / 350));
  return out;
}

/** Colour of coolant at a temperature in deg C: blue when cold, toward red as it nears boiling. */
function waterColor(tC: number, out: THREE.Color): THREE.Color {
  return out.copy(COLD_WATER).lerp(HOT_WATER, clamp01((tC - 40) / 80));
}

/** Colour of the charge air: blue when cool, warming toward orange as the compressor heats it. */
function airColor(rise: number, out: THREE.Color): THREE.Color {
  return out.copy(AIR).lerp(HOT_AIR, clamp01(rise / 120));
}

/** A point given in a cylinder's frame, in engine coordinates. */
const E = (cyl: number, p: THREE.Vector3): THREE.Vector3 => p.clone().setZ(p.z + CYL_Z[cyl]);
/** A point given about the turbocharger's axis, in engine coordinates. */
const TB = (p: THREE.Vector3): THREE.Vector3 => p.clone().add(v3(ind.TURBO.x, ind.TURBO.y, 0));

export class InlineFourFlows {
  private intake: FlowPath;
  private compressor: FlowPath;
  private cooler: FlowPath;
  private coldPipe: FlowPath;
  private plenum: FlowPath;
  private runners: FlowPath[] = [];
  private recirc: FlowPath;
  private leak: FlowPath;
  private lpLine: FlowPath;
  private hpLine: FlowPath;
  private rail: FlowPath;
  private sprays: FlowPath[] = [];
  private primaries: FlowPath[] = [];
  private turbine: FlowPath;
  private bypass: FlowPath;
  private tail: FlowPath;
  private oilSupply: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private coolantEngine: FlowPath[] = [];
  private coolantRadiator: FlowPath[] = [];
  private steam: FlowPath;
  private coolingAir: FlowPath[] = [];
  private coolerAir: FlowPath[] = [];
  private coils: FlowPath[] = [];
  private starterCurrent: FlowPath;

  constructor(
    flows: FlowSystem,
    private sim: InlineFourSim,
  ) {
    const T = ind.TURBO;
    const air = (points: THREE.Vector3[], radius: number, count: number, extra: { taper?: [number, number]; fadeIn?: number; fadeOut?: number; straight?: boolean; size?: number } = {}) =>
      flows.addPath({ group: 'air', points, radius, count, size: extra.size ?? 0.011, colors: [C.air, C.air], fadeIn: extra.fadeIn ?? 0.04, fadeOut: extra.fadeOut ?? 0.04, taper: extra.taper, straight: extra.straight });

    // ── induction air: air box, compressor, intercooler, throttle, manifold ──
    const mouth = ind.snorkelMouth();
    const box = ind.AIRBOX;
    const hosePath = ind.inletHosePath();
    const eye = v3(T.x, T.y, T.zC + 0.012);
    this.intake = air([mouth.clone().add(v3(0.02, 0, 0.26)), mouth.clone().add(v3(0, 0, 0.05)), mouth.clone().add(v3(0, 0, -0.1)), v3((box.x0 + box.x1) / 2, box.y0 + 0.03, 0.22), ...hosePath, eye], 0.026, 220, { taper: [1.8, 1], fadeIn: 0.2 });
    const scroll = tur.compressorVolutePath().map(TB);
    this.compressor = air([eye, v3(T.x + 0.02, T.y + 0.02, T.zC), ...scroll.slice(2), ...ind.hotPipePath().slice(1)], 0.022, 230);
    const ic = ind.INTERCOOLER;
    const yc = (ic.y0 + ic.y1) / 2;
    this.cooler = air([v3(-ic.x - ic.tank / 2, yc, ic.z), v3(-ic.x + 0.04, yc + 0.03, ic.z), v3(0, yc, ic.z), v3(ic.x - 0.04, yc - 0.03, ic.z), v3(ic.x + ic.tank / 2, yc, ic.z)], 0.06, 160);
    this.coldPipe = air([...ind.coldPipePath(), v3(ind.THROTTLE.x, ind.THROTTLE.y, ind.PLENUM.z1 - 0.03)], 0.022, 170);
    const py = (ind.PLENUM.y0 + ind.PLENUM.y1) / 2;
    const px = (ind.PLENUM.x0 + ind.PLENUM.x1) / 2;
    this.plenum = air([v3(px, py, ind.PLENUM.z1 - 0.03), v3(px, py, 0), v3(px, py, ind.PLENUM.z0 + 0.03)], 0.026, 110, { fadeIn: 0.05, fadeOut: 0.3, straight: true });
    for (let i = 0; i < N_CYL; i++) {
      for (const k of lay.PAIR) {
        const z = k * INTAKE.z;
        const port = lay
          .portLine(INTAKE, z)
          .slice(1, -1)
          .reverse()
          .map((p) => E(i, p));
        const inside = E(i, lay.valveHead(INTAKE, z).add(v3(-0.014, -0.006, 0)));
        this.runners.push(air([...ind.runnerPath(i, k), ...port, inside], 0.009, 40, { size: 0.009, fadeIn: 0.05 }));
      }
    }
    // the charge let round again by the diverter valve, back to the compressor's inlet
    const dv = TB(v3(tur.DIVERTER.x, tur.DIVERTER.y, tur.DIVERTER.z));
    this.recirc = air([dv, dv.clone().add(v3(0.02, 0.02, 0.02)), v3(T.x + 0.03, T.y + 0.02, T.zC + 0.07), hosePath[hosePath.length - 2], eye], 0.01, 50, { size: 0.01 });
    // air escaping through the split in the hose
    const split = ind.coldPipePath()[3];
    this.leak = flows.addPath({ group: 'air', points: [split, split.clone().add(v3(0.05, 0.02, 0)), split.clone().add(v3(0.16, 0.06, 0.02)), split.clone().add(v3(0.3, 0.1, 0.05))], radius: 0.01, taper: [1, 6], count: 80, size: 0.012, colors: [C.air, 0xbcdcff], fadeIn: 0.02, fadeOut: 0.5 });

    // ── fuel: lift pump, high-pressure pump, rail, injectors ──
    const fuel = (points: THREE.Vector3[], radius: number, count: number) => flows.addPath({ group: 'fuel', points, radius, count, size: 0.009, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 });
    this.lpLine = fuel(std.fuelLinePath(), 0.002, 80);
    this.hpLine = fuel(ind.hpLinePath(), 0.0015, 40);
    const r = lay.RAIL;
    this.rail = fuel([v3(r.x, r.y, r.z0), v3(r.x, r.y, r.z1)], 0.004, 44);
    const spray = v3(-0.82, -0.57, 0).normalize();
    for (let i = 0; i < N_CYL; i++) {
      const tip = lay.INJECTOR.tip;
      const pts = [0, 0.015, 0.032, 0.05].map((d) => E(i, tip.clone().addScaledVector(spray, d)));
      this.sprays.push(flows.addPath({ group: 'fuel', points: pts, radius: 0.008, taper: [0.15, 1.6], count: 40, size: 0.007, colors: [C.fuel, C.fuel], fadeIn: 0.02, fadeOut: 0.35 }));
    }

    // ── exhaust: ports, primaries, turbine and wastegate, then everything behind ──
    for (let i = 0; i < N_CYL; i++) {
      for (const k of lay.PAIR) {
        const z = k * EXHAUST.z;
        const inside = E(i, lay.valveHead(EXHAUST, z).add(v3(0.014, -0.006, 0)));
        const port = lay
          .portLine(EXHAUST, z)
          .slice(1)
          .map((p) => E(i, p));
        this.primaries.push(flows.addPath({ group: 'exhaust', points: [inside, ...port, ...tur.primaryPath(i).slice(1)], radius: 0.01, count: 60, size: 0.011, colors: [C.exhaust, C.exhaust, C.exhaust], fadeIn: 0.03, fadeOut: 0.05 }));
      }
    }
    const down = tur.downPipePath();
    const wheelOut = v3(T.x, T.y, T.zT - 0.03);
    this.turbine = flows.addPath({ group: 'exhaust', points: [tur.TURBINE_INLET, ...tur.turbineVolutePath().slice(1).map(TB), v3(T.x + 0.012, T.y, T.zT), wheelOut, down[0]], radius: 0.01, count: 120, size: 0.012, colors: [C.exhaust, C.exhaust], fadeIn: 0.02, fadeOut: 0.02 });
    const wg = tur.WASTEGATE;
    this.bypass = flows.addPath({
      group: 'exhaust',
      points: [tur.TURBINE_INLET, TB(v3(-0.012, 0.06, T.zT)), TB(v3(wg.x, wg.y - wg.armR, wg.z + 0.01)), TB(v3(wg.x, wg.y - wg.armR, wg.z - 0.012)), TB(v3(0, 0.012, T.zT - 0.046)), down[1]],
      radius: 0.008,
      count: 60,
      size: 0.012,
      colors: [C.exhaust, C.exhaust],
      fadeIn: 0.02,
      fadeOut: 0.04,
    });
    const cat = tur.CAT;
    const sil = tur.SILENCER;
    const end = tur.tailEnd();
    this.tail = flows.addPath({
      group: 'exhaust',
      points: [...down, v3(cat.x, cat.y, cat.z0 - 0.03), v3(cat.x, cat.y, cat.z1 + 0.03), ...tur.tailPipePath(), v3(sil.x, sil.y, sil.z1 + 0.04), end, end.clone().add(v3(0.01, 0.02, -0.25)), end.clone().add(v3(0.05, 0.12, -0.55)), end.clone().add(v3(0.12, 0.3, -0.85))],
      radius: 0.016,
      taper: [1, 5],
      count: 460,
      size: 0.014,
      colors: [C.exhaust, C.exhaust, C.exhaust, 0x9a8f88, 0x6f6a66],
      fadeIn: 0.02,
      fadeOut: 0.22,
    });

    // ── oil ──
    const oil = (points: THREE.Vector3[], count: number, list: FlowPath[], radius = 0.003) =>
      list.push(flows.addPath({ group: 'oil', points, radius, count, size: 0.009, colors: [C.oil], fadeIn: 0.04, fadeOut: 0.06 }));
    const f = anc.OIL_FILTER;
    const pick = blk.pickupPath();
    const pumpOut = pick[pick.length - 1];
    const gx = 0.06;
    const gy = 0.045;
    const half = blk.BLOCK.half;
    // from the sump up the pick-up to the pump, on out through the filter and into the main gallery
    oil(pick, 60, this.oilSupply, 0.004);
    oil([pumpOut, v3(0.085, -0.025, half - 0.01), v3(f.x + 0.006, f.y - 0.012, f.z + 0.02), v3(f.x + f.length * 0.7, f.y, f.z), v3(f.x + 0.006, f.y + 0.014, f.z - 0.01), v3(gx + 0.01, gy, f.z - 0.02), v3(gx, gy, half - 0.02)], 70, this.oilSupply);
    oil([v3(gx, gy, half - 0.02), v3(gx, gy, -half + 0.02)], 80, this.oilSupply);
    for (const z of MAIN_Z) oil([v3(gx, gy, z), v3(0.04, 0.025, z), v3(0.026, 0.01, z)], 12, this.oilSupply, 0.002);
    // up the back of the block to the camshafts, along both of them, and on to the phaser
    const ci = lay.CAM_AXIS.intake;
    const ce = lay.CAM_AXIS.exhaust;
    const rear = -half + 0.008;
    oil([v3(gx, gy, -half + 0.02), v3(0.07, 0.12, rear), v3(0.066, 0.22, rear), v3(0.055, 0.3, rear), v3(ci.x, ci.y - 0.018, rear + 0.01), v3(ci.x, ci.y - 0.018, CHAIN.z - 0.03), v3(ci.x + 0.006, ci.y - 0.006, PHASER.z0 + 0.008)], 120, this.oilSupply);
    oil([v3(ci.x, ci.y - 0.018, rear + 0.01), v3(0, ci.y - 0.022, rear + 0.004), v3(ce.x, ce.y - 0.018, rear + 0.01), v3(ce.x, ce.y - 0.018, CHAIN.z - 0.03)], 100, this.oilSupply);
    // to the turbocharger's bearings, and back down to the crankcase
    oil([v3(-0.06, gy, 0.04), ...tur.oilFeedPath()], 50, this.oilSupply, 0.002);
    oil(tur.oilDrainPath(), 24, this.oilReturn, 0.005);
    // down the timing case, and thrown off the crankshaft back into the pan
    oil([v3(0.03, lay.HEAD.top + 0.01, CHAIN.z), v3(0.06, 0.2, CHAIN.z), v3(0.065, 0.05, CHAIN.z), v3(0.05, -0.08, CHAIN.z - 0.01)], 30, this.oilReturn, 0.008);
    for (const z of CYL_Z) {
      for (const s of [1, -1]) oil([v3(s * 0.03, -0.02, z), v3(s * 0.065, -0.06, z), v3(s * 0.08, -0.095, z), v3(s * 0.07, blk.PAN.shallow + 0.012, z - 0.03)], 9, this.oilReturn, 0.012);
    }

    // ── coolant ──
    const wp = anc.WATER_PUMP;
    const pump = v3(wp.x, wp.y, (wp.z0 + wp.z1) / 2);
    const th = anc.THERMOSTAT;
    const thermostat = v3(th.x, th.y, th.z);
    const water = (points: THREE.Vector3[], radius: number, count: number, list: FlowPath[], colors = [C.coolant, C.coolant, C.coolant]) =>
      list.push(flows.addPath({ group: 'coolant', points, radius, count, size: 0.011, colors, fadeIn: 0.03, fadeOut: 0.03 }));
    const jx = lay.RB + 0.01;
    // into the front of the block, back along the exhaust side, round the rear and forward again along the intake side
    water([pump, v3(-0.075, 0.13, half + 0.004), v3(-jx, 0.14, half - 0.02), v3(-jx, 0.14, -half + 0.02), v3(0, 0.15, -half + 0.012), v3(jx, 0.16, -half + 0.02), v3(jx, 0.17, half - 0.03)], 0.007, 180, this.coolantEngine);
    // up through the gasket into the head, back between the ports and forward again to the thermostat
    water([v3(jx, 0.17, half - 0.03), v3(jx - 0.004, 0.235, half - 0.035), v3(0.03, 0.25, -half + 0.03), v3(-0.03, 0.255, -half + 0.03), v3(-0.045, 0.262, half - 0.05), v3(-0.07, 0.29, th.z - 0.005), thermostat], 0.007, 170, this.coolantEngine);
    const rd = anc.RADIATOR;
    water([thermostat, ...anc.upperHosePath()], 0.01, 90, this.coolantRadiator, [C.coolant]);
    water([anc.RAD_INLET, v3(-rd.x + 0.02, 0.26, rd.z), v3(-0.1, 0.2, rd.z), v3(0.1, 0.12, rd.z), v3(rd.x - 0.02, 0.04, rd.z), anc.RAD_OUTLET], 0.07, 260, this.coolantRadiator);
    water([...anc.lowerHosePath(), pump], 0.01, 100, this.coolantRadiator, [C.coolant]);
    const b = anc.BOTTLE;
    const cap = v3(b.x, b.y0 + b.h + 0.02, b.z);
    this.steam = flows.addPath({
      group: 'coolant',
      points: [cap, cap.clone().add(v3(0.01, 0.12, 0)), cap.clone().add(v3(0.05, 0.3, -0.02)), cap.clone().add(v3(0.12, 0.55, -0.06))],
      radius: 0.015,
      taper: [1, 7],
      count: 160,
      size: 0.02,
      colors: [0xffffff, 0xe8f0f4, 0xcfd8dd],
      fadeIn: 0.02,
      fadeOut: 0.5,
    });

    // ── air drawn through the radiator and the intercooler by the fan ──
    const fy = anc.FAN.y;
    for (const [x, y] of [
      [-0.2, 0.25],
      [0, 0.27],
      [0.2, 0.25],
      [-0.21, 0.05],
      [0, 0.04],
      [0.21, 0.05],
    ]) {
      this.coolingAir.push(
        flows.addPath({
          group: 'cooling',
          points: [v3(x * 1.3, y * 1.1, rd.z + 0.5), v3(x, y, rd.z + 0.08), v3(x * 0.85, fy + (y - fy) * 0.85, rd.z - 0.06), v3(x * 0.8, fy + (y - fy) * 0.8, anc.FAN.z - 0.06), v3(x * 1.5, fy + (y - fy) * 1.5 + 0.05, anc.FAN.z - 0.32)],
          radius: 0.05,
          count: 80,
          size: 0.011,
          colors: [0x9fd0ff, 0x9fd0ff, 0x9fd0ff, 0x9fd0ff],
          fadeIn: 0.2,
          fadeOut: 0.3,
        }),
      );
    }
    for (const x of [-0.17, 0, 0.17]) {
      this.coolerAir.push(
        flows.addPath({
          group: 'cooling',
          points: [v3(x * 1.2, yc, ic.z + 0.42), v3(x, yc, ic.z + 0.06), v3(x, yc, ic.z - 0.06), v3(x * 0.95, yc + 0.02, rd.z - 0.04), v3(x * 1.2, yc - 0.06, anc.FAN.z - 0.3)],
          radius: 0.05,
          count: 60,
          size: 0.011,
          colors: [0x9fd0ff, 0x9fd0ff, 0x9fd0ff, 0x9fd0ff],
          fadeIn: 0.2,
          fadeOut: 0.3,
        }),
      );
    }

    // ── electrical: a pulse down each coil to its plug, and the cranking current ──
    for (let i = 0; i < N_CYL; i++) this.coils.push(flows.addPath({ group: 'spark', points: blk.coilPath(i), radius: 0.001, count: 10, size: 0.01, colors: [C.spark], fadeIn: 0.03, fadeOut: 0.03 }));
    this.starterCurrent = flows.addPath({ group: 'spark', points: std.cablePaths().positive, radius: 0.003, count: 70, size: 0.011, colors: [C.spark], fadeIn: 0.02, fadeOut: 0.02 });
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const pace = f.pace;
    const rpm = Math.abs(s.omega) * 9.5493;
    const turning = rpm > 25;
    const tb = s.turbo;
    const ambC = s.amb.T - K;

    // ── induction ──
    const air = clamp01(Math.sqrt(Math.max(0, s.airFlow) / 0.17));
    const moving = turning || tb.rpm > 3000;
    const airDensity = moving && air > 0.01 ? 0.15 + 0.85 * air : 0;
    // in surge the air beats back out of the compressor's eye
    const back = tb.surging || s.surgeLevel > 0.5;
    const airSpeed = pace * (0.2 + 1.2 * air) * (back ? -0.7 : 1);
    this.intake.speed = airSpeed;
    this.intake.density = airDensity;
    const charge = clamp01(Math.sqrt(Math.max(0, tb.flowC) / 0.17));
    const chargeDensity = moving ? (charge > 0.01 ? 0.15 + 0.85 * charge : back ? 0.4 : 0) : 0;
    const boost = clamp01((s.pBoost - s.amb.p) / 1.2e5);
    const chargeSpeed = pace * (0.2 + 1.3 * charge) * (back ? -0.7 : 1);
    this.compressor.speed = chargeSpeed;
    this.compressor.density = chargeDensity;
    airColor(tb.T2 - s.amb.T, this.compressor.colors[0]);
    airColor(0.85 * (tb.T2 - s.amb.T), this.compressor.colors[1]);
    this.cooler.speed = chargeSpeed * 0.5;
    this.cooler.density = chargeDensity;
    airColor(0.8 * (tb.T2 - s.amb.T), this.cooler.colors[0]);
    airColor(s.Tb - s.amb.T, this.cooler.colors[1]);
    const thr = clamp01(Math.sqrt(Math.max(0, s.airFlow - s.leakFlow) / 0.17));
    this.coldPipe.speed = pace * (0.2 + 1.3 * thr);
    this.coldPipe.density = moving && thr > 0.01 ? (0.15 + 0.85 * thr) * (0.6 + 0.4 * boost) + 0.2 * (1 - boost) : 0;
    airColor(s.Tb - s.amb.T, this.coldPipe.colors[0]);
    airColor(s.Tb - s.amb.T, this.coldPipe.colors[1]);
    this.plenum.speed = pace * (0.12 + 0.6 * air);
    this.plenum.density = turning ? airDensity : 0;
    for (let i = 0; i < N_CYL; i++) {
      const flow = s.cyl[i].trIn[f.bins[i]];
      const pulse = Math.sign(flow) * Math.min(1.3, Math.sqrt(Math.abs(flow) / 0.1));
      for (const k of [0, 1]) {
        const a = this.runners[2 * i + k];
        a.speed = pace * 1.7 * pulse;
        a.density = turning ? Math.max(0.12, airDensity) : 0;
        airColor(s.Tman - s.amb.T, a.colors[0]);
        airColor(s.Tman - s.amb.T, a.colors[1]);
      }
    }
    const recirc = clamp01(Math.sqrt(Math.max(0, s.recircFlow) / 0.03));
    this.recirc.density = recirc > 0.03 ? 0.3 + 0.7 * recirc : 0;
    this.recirc.speed = pace * (0.5 + 1.2 * recirc);
    const leak = clamp01(Math.sqrt(Math.max(0, s.leakFlow) / 0.02));
    this.leak.density = s.faults.boostLeak && leak > 0.03 ? 0.3 + 0.7 * leak : 0;
    this.leak.speed = pace * (0.6 + 1.4 * leak);

    // ── fuel ──
    const lp = clamp01(s.lpPressure / 5e5);
    const fuelNorm = clamp01(Math.sqrt(s.fuelFlow / 0.012));
    this.lpLine.density = lp > 0.03 ? 0.3 + 0.7 * lp : 0;
    this.lpLine.speed = s.pumpOn ? pace * (0.25 + 0.8 * fuelNorm) : 0;
    const rail = clamp01(s.railPressure / 100e5);
    const pumping = turning && rail > 0.02;
    this.hpLine.density = rail > 0.02 ? 0.3 + 0.7 * rail : 0;
    this.hpLine.speed = pumping ? pace * (0.3 + 1.0 * fuelNorm) : 0;
    this.rail.density = this.hpLine.density;
    this.rail.speed = pumping ? pace * (0.2 + 0.7 * fuelNorm) : 0;
    for (let i = 0; i < N_CYL; i++) {
      const sp = this.sprays[i];
      sp.density = f.inject[i];
      sp.speed = pace * 2.2;
    }

    // ── exhaust ──
    const egt = s.Tegt - K;
    for (let i = 0; i < N_CYL; i++) {
      const c = s.cyl[i];
      const flow = c.trEx[f.bins[i]];
      const pulse = Math.sign(flow) * Math.min(1.4, Math.sqrt(Math.abs(flow) / 0.18));
      const own = c.fireRate > 0.2 ? egt + 150 : 0.35 * egt;
      for (const k of [0, 1]) {
        const p = this.primaries[2 * i + k];
        p.speed = pace * 2.3 * pulse;
        p.density = turning ? 0.3 + 0.7 * clamp01(c.fireRate * 0.6 + air * 0.6) : 0;
        gasColor(own, p.colors[0]);
        gasColor(c.fireRate > 0.2 ? egt + 60 : 0.45 * egt, p.colors[1]);
        gasColor(egt, p.colors[2]);
      }
    }
    // the pulses arrive at the turbine one after another, a half turn apart
    const over = (s.trPex[f.crankBin] - s.amb.p) / s.amb.p;
    const surge = turning ? Math.sign(over) * Math.min(1.5, Math.sqrt(Math.abs(over) / 0.25)) : 0;
    const exTotal = Math.max(1e-6, s.exFlow);
    const throughWheel = clamp01(Math.sqrt(Math.max(0, tb.flowT) / 0.17));
    const wgShare = clamp01(s.wgFlow / exTotal);
    this.turbine.speed = pace * (0.3 + 1.4 * throughWheel + 0.8 * Math.max(-0.3, surge) * (1 - wgShare));
    this.turbine.density = turning ? (0.25 + 0.75 * throughWheel) * (1 - 0.6 * wgShare) : 0;
    gasColor(egt, this.turbine.colors[0]);
    gasColor(s.Tdown - K, this.turbine.colors[1]);
    this.bypass.density = turning && s.wgFlow > 1e-3 ? clamp01(0.25 + 1.4 * wgShare) : 0;
    this.bypass.speed = pace * (0.6 + 1.6 * clamp01(Math.sqrt(s.wgFlow / 0.08)));
    gasColor(egt, this.bypass.colors[0]);
    gasColor(egt - 30, this.bypass.colors[1]);
    const exNorm = clamp01(Math.sqrt(exTotal / 0.18));
    this.tail.speed = pace * (0.3 + 1.2 * exNorm + 0.4 * Math.max(-0.3, surge) * 0.3);
    this.tail.density = turning ? 0.2 + 0.8 * exNorm : 0;
    const tDown = s.Tdown - K;
    gasColor(tDown, this.tail.colors[0]);
    gasColor(ambC + 0.85 * (tDown - ambC), this.tail.colors[1]);
    gasColor(ambC + 0.55 * (tDown - ambC), this.tail.colors[2]);

    // ── oil ──
    const oilP = clamp01(s.oilPressure / 4e5);
    const oilSpeed = pace * (0.12 + 0.5 * clamp01(rpm / 6000));
    for (const p of this.oilSupply) {
      p.density = oilP > 0.02 ? Math.sqrt(oilP) : 0;
      p.speed = oilP > 0.02 ? oilSpeed : 0;
    }
    for (const p of this.oilReturn) {
      p.density = oilP > 0.02 && turning ? 0.4 + 0.6 * Math.sqrt(oilP) : 0;
      p.speed = oilSpeed * 0.8;
    }

    // ── coolant ──
    const pumpingWater = clamp01(rpm / 6000);
    const level = clamp01(s.coolantLevel);
    const water = turning ? pace * (0.12 + 0.75 * Math.sqrt(pumpingWater)) : 0;
    const tC = s.Tcool - K;
    for (const p of this.coolantEngine) {
      p.speed = water;
      p.density = water > 0 && level > 0.03 ? 0.25 + 0.75 * level : 0;
      waterColor(tC - 6, p.colors[0]);
      waterColor(tC, p.colors[1]);
      waterColor(tC + 4, p.colors[2]);
    }
    const open = clamp01(s.thermostat);
    const cooled = ambC + (tC - ambC) * (0.72 - 0.3 * s.fanSpeed);
    for (let k = 0; k < this.coolantRadiator.length; k++) {
      const p = this.coolantRadiator[k];
      p.speed = water * (0.3 + 0.7 * open);
      p.density = water > 0 && open > 0.03 && level > 0.03 ? (0.2 + 0.8 * open) * level : 0;
      if (k === 0) waterColor(tC + 4, p.colors[0]);
      else if (k === 2) waterColor(cooled, p.colors[0]);
      else {
        waterColor(tC + 4, p.colors[0]);
        waterColor((tC + cooled) / 2, p.colors[1]);
        waterColor(cooled, p.colors[2]);
      }
    }
    this.steam.density = s.boiling ? 1 : 0;
    this.steam.speed = pace * 0.9;

    const fan = clamp01(s.fanSpeed);
    const heat = open * clamp01((tC - ambC) / 90);
    for (const p of this.coolingAir) {
      p.speed = pace * (0.2 + 1.6 * fan);
      p.density = fan > 0.03 ? 0.2 + 0.8 * fan : 0;
      p.colors[2].copy(COOL_AIR).lerp(WARM_AIR, heat * 0.6);
      p.colors[3].copy(COOL_AIR).lerp(WARM_AIR, heat * 0.85);
    }
    const chargeHeat = clamp01((tb.T2 - s.amb.T) / 120) * charge;
    for (const p of this.coolerAir) {
      p.speed = pace * (0.2 + 1.6 * fan);
      p.density = fan > 0.03 ? 0.2 + 0.8 * fan : 0;
      p.colors[2].copy(COOL_AIR).lerp(WARM_AIR, chargeHeat * 0.7);
      p.colors[3].copy(COOL_AIR).lerp(WARM_AIR, chargeHeat * 0.5);
    }

    // ── electrical ──
    const sparking = s.ecuOn && turning;
    for (let i = 0; i < N_CYL; i++) {
      const p = this.coils[i];
      p.density = sparking && !(i === DEAD_COIL_CYL && s.faults.deadCoil) ? 1 : 0;
      p.speed = pace * 2;
    }
    this.starterCurrent.density = s.starterOn ? 1 : 0;
    this.starterCurrent.speed = pace * 1.6;
  }
}
