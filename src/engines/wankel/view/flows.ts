import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { v3 } from '../../../core/geom';
import { DEG, clamp01 } from '../../../core/mathx';
import { exhaustColor } from '../../shared/exhaustColor';
import { FLOW as C } from '../../shared/rigkit';
import * as cell from '../../shared/testCell';
import * as tm from '../../shared/turboModel';
import * as anc from '../model/ancillaries';
import * as hsg from '../model/housings';
import * as mov from '../model/moving';
import * as std from '../model/stand';
import { FLANKS, N_ROTORS, bore } from '../params';
import { DEAD_PLUG_ROTOR, FLOODED, type WankelSim } from '../sim';

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** trace bin of each chamber at the shaft angle being shown */
  bins: number[];
  /** how much of its injection each rotor is showing, 0..1 */
  inject: number[];
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
}

const K = 273.15;
const COLD_WATER = new THREE.Color(C.coolant);
const HOT_WATER = new THREE.Color(0xff6a4a);
const COOL_AIR = new THREE.Color(0x9fd0ff);
const WARM_AIR = new THREE.Color(0xff9a5c);
const AIR = new THREE.Color(C.air);
const HOT_AIR = new THREE.Color(0xe07a4a);
const PLUME = [new THREE.Color(0x9a8f88), new THREE.Color(0x6f6a66)];
const OIL_SMOKE = new THREE.Color(0x7f95d8);
const STEAM = new THREE.Color(0xffffff);

/** Colour of coolant at a temperature in deg C: blue when cold, toward red as it nears boiling. */
function waterColor(tC: number, out: THREE.Color): THREE.Color {
  return out.copy(COLD_WATER).lerp(HOT_WATER, clamp01((tC - 40) / 80));
}
/** Colour of the charge air: blue when cool, warming toward orange as the compressor heats it. */
function airColor(rise: number, out: THREE.Color): THREE.Color {
  return out.copy(AIR).lerp(HOT_AIR, clamp01(rise / 120));
}

const PLUGS = ['leading', 'trailing'] as const;

export class WankelFlows {
  private intake: FlowPath;
  private compressor: FlowPath;
  private cooler: FlowPath;
  private coldPipe: FlowPath;
  private plenum: FlowPath;
  private runners: FlowPath[] = [];
  private leak: FlowPath;
  private fuelLine: FlowPath;
  private rail: FlowPath;
  private sprays: FlowPath[] = [];
  private puddles: FlowPath[] = [];
  private ports: FlowPath[] = [];
  private turbine: FlowPath;
  private bypass: FlowPath;
  private tail: FlowPath;
  private oilSupply: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private metering: FlowPath[] = [];
  private hotPassages: FlowPath[] = [];
  private coolPassages: FlowPath[] = [];
  private coolantRadiator: FlowPath[] = [];
  private steam: FlowPath;
  private coolingAir: FlowPath[] = [];
  private coolerAir: FlowPath[] = [];
  private leads: FlowPath[] = [];
  private starterCurrent: FlowPath;

  constructor(
    flows: FlowSystem,
    private sim: WankelSim,
  ) {
    const T = anc.TURBO;
    const air = (points: THREE.Vector3[], radius: number, count: number, extra: { taper?: [number, number]; fadeIn?: number; fadeOut?: number; straight?: boolean; size?: number } = {}) =>
      flows.addPath({ group: 'air', points, radius, count, size: extra.size ?? 0.011, colors: [C.air, C.air], fadeIn: extra.fadeIn ?? 0.04, fadeOut: extra.fadeOut ?? 0.04, taper: extra.taper, straight: extra.straight });

    // ── induction air: air box, compressor, intercooler, throttle, manifold, side ports ──
    const box = anc.AIRBOX;
    const mouth = cell.snorkelMouth(box);
    const hosePath = anc.inletHosePath();
    const eye = v3(T.x, T.y, T.zC + 0.012);
    this.intake = air([mouth.clone().add(v3(0.02, 0, 0.26)), mouth.clone().add(v3(0, 0, 0.05)), mouth.clone().add(v3(0, 0, -0.1)), v3((box.x0 + box.x1) / 2, box.y0 + 0.03, 0.23), ...hosePath, eye], 0.026, 220, { taper: [1.8, 1], fadeIn: 0.2 });
    const scroll = tm.compressorVolutePath(T).map(anc.onTurbo);
    this.compressor = air([eye, v3(T.x + 0.02, T.y - 0.02, T.zC), ...scroll.slice(2), ...anc.hotPipePath().slice(1)], 0.022, 230);
    const ic = anc.INTERCOOLER;
    const yc = (ic.y0 + ic.y1) / 2;
    this.cooler = air([v3(-ic.x - ic.tank / 2, yc, ic.z), v3(-ic.x + 0.04, yc + 0.02, ic.z), v3(0, yc, ic.z), v3(ic.x - 0.04, yc - 0.02, ic.z), v3(ic.x + ic.tank / 2, yc, ic.z)], 0.045, 160);
    const plenum = anc.PLENUM;
    const px = (plenum.x0 + plenum.x1) / 2;
    const py = (plenum.y0 + plenum.y1) / 2;
    this.coldPipe = air([...anc.coldPipePath(), v3(px, py, plenum.z1 - 0.03)], 0.022, 200);
    this.plenum = air([v3(px, py, plenum.z1 - 0.03), v3(px, py, 0), v3(px, py, plenum.z0 + 0.03)], 0.026, 90, { fadeIn: 0.05, fadeOut: 0.3, straight: true });
    hsg.INTAKES.forEach((i, k) => {
      const path = anc.runnerPath(k);
      // down through the side housing, and out of the window in its face into the chamber
      const into = i.face - i.z;
      this.runners.push(air([...path, hsg.intakePoint(0.045, i.z), hsg.intakePoint(0.012, i.z), hsg.intakePoint(-0.002, i.z + 0.6 * into), hsg.intakePoint(-0.012, i.face + Math.sign(into) * 0.02)], i.primary ? 0.007 : 0.012, i.primary ? 44 : 64, { size: 0.0095, fadeIn: 0.05 }));
    });
    // air escaping through the split in the hose
    const split = anc.coldPipePath()[3];
    this.leak = flows.addPath({ group: 'air', points: [split, split.clone().add(v3(0.05, 0.03, 0.02)), split.clone().add(v3(0.15, 0.1, 0.05)), split.clone().add(v3(0.26, 0.2, 0.08))], radius: 0.01, taper: [1, 6], count: 80, size: 0.012, colors: [C.air, 0xbcdcff], fadeIn: 0.02, fadeOut: 0.5 });

    // ── fuel: tank pump, rail, injectors, and what lies about in a flooded engine ──
    const fuel = (points: THREE.Vector3[], radius: number, count: number) => flows.addPath({ group: 'fuel', points, radius, count, size: 0.009, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 });
    const r = anc.RAIL;
    this.fuelLine = fuel(std.fuelLinePath(), 0.002, 90);
    this.rail = fuel([v3(r.x, r.y, r.z0), v3(r.x, r.y, r.z1)], 0.004, 44);
    hsg.INTAKES.forEach((_, k) => {
      const path = anc.runnerPath(k);
      const tip = anc.injectorTip(k);
      this.sprays.push(flows.addPath({ group: 'fuel', points: [tip, tip.clone().lerp(path[3], 0.7), path[3].clone().lerp(path[4], 0.8), hsg.intakePoint(0.05, hsg.INTAKES[k].z)], radius: 0.008, taper: [0.15, 1.1], count: 36, size: 0.007, colors: [C.fuel, C.fuel], fadeIn: 0.02, fadeOut: 0.35 }));
    });
    for (let q = 0; q < N_ROTORS; q++) {
      const round = Array.from({ length: 25 }, (_, i) => {
        const [x, y] = bore((90 + i * 14) * DEG, -0.004);
        return v3(x, y, hsg.ROTOR_Z[q]);
      });
      this.puddles.push(flows.addPath({ group: 'fuel', points: round, radius: 0.004, count: 120, size: 0.009, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 }));
    }

    // ── exhaust: ports and manifold, turbine and wastegate, then everything behind ──
    for (let q = 0; q < N_ROTORS; q++)
      this.ports.push(flows.addPath({ group: 'exhaust', points: [hsg.exhaustPoint(-0.025, q), hsg.exhaustPoint(0, q), hsg.exhaustPoint(0.025, q), ...anc.exhaustPath(q)], radius: 0.013, count: 110, size: 0.012, colors: [C.exhaust, C.exhaust, C.exhaust], fadeIn: 0.04, fadeOut: 0.05 }));
    const down = anc.downPipePath();
    const wheelOut = v3(T.x, T.y, T.zT - 0.03);
    this.turbine = flows.addPath({ group: 'exhaust', points: [anc.TURBINE_INLET, ...tm.turbineVolutePath(T).slice(1).map(anc.onTurbo), v3(T.x + 0.004, T.y - 0.012, T.zT), wheelOut, down[0]], radius: 0.01, count: 120, size: 0.012, colors: [C.exhaust, C.exhaust], fadeIn: 0.02, fadeOut: 0.02 });
    const wg = tm.wastegatePlace(T);
    this.bypass = flows.addPath({
      group: 'exhaust',
      points: [anc.TURBINE_INLET, ...[v3(-0.012, 0.06, T.zT), v3(wg.x, wg.y - wg.armR, wg.z + 0.01), v3(wg.x, wg.y - wg.armR, wg.z - 0.012), v3(0, 0.012, T.zT - 0.046)].map(anc.onTurbo), down[1]],
      radius: 0.008,
      count: 60,
      size: 0.012,
      colors: [C.exhaust, C.exhaust],
      fadeIn: 0.02,
      fadeOut: 0.04,
    });
    const cat = anc.CAT;
    const sil = anc.SILENCER;
    const end = cell.tailEnd(anc.EXHAUST);
    this.tail = flows.addPath({
      group: 'exhaust',
      points: [...down, v3(cat.x, cat.y, cat.z0 - 0.03), v3(cat.x, cat.y, cat.z1 + 0.03), ...cell.tailPipePath(anc.EXHAUST), v3(sil.x, sil.y, sil.z1 + 0.04), end, end.clone().add(v3(0.01, 0.02, -0.25)), end.clone().add(v3(0.05, 0.12, -0.55)), end.clone().add(v3(0.12, 0.3, -0.85))],
      radius: 0.016,
      taper: [1, 5],
      count: 460,
      size: 0.014,
      colors: [C.exhaust, C.exhaust, C.exhaust, 0x9a8f88, 0x6f6a66],
      fadeIn: 0.02,
      fadeOut: 0.22,
    });

    // ── oil ──
    const oil = (points: THREE.Vector3[], count: number, list: FlowPath[], radius = 0.004) => list.push(flows.addPath({ group: 'oil', points, radius, count, size: 0.009, colors: [C.oil], fadeIn: 0.04, fadeOut: 0.06 }));
    const pump = v3(mov.OIL_PUMP.x, mov.OIL_PUMP.y, (mov.OIL_PUMP.z0 + mov.OIL_PUMP.z1) / 2);
    const hoses = anc.oilHosePaths();
    const oc = anc.OIL_COOLER;
    const f = anc.OIL_FILTER;
    // pan, pump, out to the cooler, across it, back to the filter, down into the shaft and along it
    oil(hsg.pickupPath(pump), 50, this.oilSupply);
    oil([pump, v3(pump.x - 0.03, pump.y - 0.012, pump.z - 0.008), ...hoses.out], 90, this.oilSupply);
    oil([v3(-oc.x - oc.tank / 2, -0.2, oc.z), v3(-oc.x + 0.03, -0.205, oc.z), v3(0, -0.215, oc.z), v3(oc.x - 0.03, -0.205, oc.z), v3(oc.x + oc.tank / 2, -0.2, oc.z)], 90, this.oilSupply, 0.028);
    oil(hoses.back, 130, this.oilSupply);
    const rearBearing = v3(0, 0, -hsg.END + 0.03);
    oil([v3(f.x + 0.02, f.y, f.z), v3(f.x, f.y + f.length * 0.8, f.z), v3(f.x - 0.012, f.y, f.z), v3(f.x - 0.02, f.y - 0.05, f.z), rearBearing], 40, this.oilSupply);
    oil([rearBearing, v3(0, 0, 0), v3(0, 0, hsg.END - 0.03)], 60, this.oilSupply);
    // a little of it to the turbocharger's bearings, and back down into the pan
    oil([v3(0, 0, hsg.END - 0.03), v3(-0.05, 0.02, 0.127), ...anc.turboFeedPath()], 60, this.oilSupply, 0.002);
    oil(anc.turboDrainPath(), 30, this.oilReturn, 0.005);
    // flung out into the hollows of the rotors, and down through the side housings into the pan
    for (let q = 0; q < N_ROTORS; q++) {
      const z = hsg.ROTOR_Z[q];
      const s = Math.sign(z);
      for (const x of [-1, 1]) oil([v3(0, 0, z), v3(x * 0.045, 0.02, z), v3(x * 0.058, -0.02, z - s * 0.02), v3(x * 0.045, -0.055, z - s * 0.045), v3(x * 0.05, -0.12, s * 0.012), v3(x * 0.05, hsg.PAN.y + 0.06, s * 0.02)], 26, this.oilReturn, 0.008);
      this.metering.push(flows.addPath({ group: 'oil', points: [...anc.meteringLinePath(q), hsg.oilNozzle(q, 0.004), hsg.oilNozzle(q, -0.012)], radius: 0.0008, count: 46, size: 0.007, colors: [C.oil], fadeIn: 0.02, fadeOut: 0.04 }));
    }

    // ── coolant: along the hot side to the rear, back to the front along the cool one ──
    const wp = anc.WATER_PUMP;
    const water = v3(wp.x, wp.y, (wp.z0 + wp.z1) / 2);
    const th = anc.THERMOSTAT;
    const thermostat = v3(th.x, th.y, th.z);
    const coolant = (points: THREE.Vector3[], radius: number, count: number, list: FlowPath[], colors = [C.coolant, C.coolant, C.coolant]) =>
      list.push(flows.addPath({ group: 'coolant', points, radius, count, size: 0.011, colors, fadeIn: 0.05, fadeOut: 0.05 }));
    const front = hsg.END - 0.02;
    const at = (k: number, z: number): THREE.Vector3 => hsg.passagePoint(k, z);
    const hot = hsg.PASSAGES.flatMap((p, k) => (p.hot ? [k] : []));
    const cool = hsg.PASSAGES.flatMap((p, k) => (p.hot ? [] : [k]));
    coolant([water, at(1, front), ...hot.map((k) => at(k, front))], 0.005, 110, this.hotPassages, [C.coolant, C.coolant, C.coolant]);
    for (const k of hot) coolant([at(k, front), at(k, 0), at(k, -front)], 0.006, 40, this.hotPassages);
    // round the rear housing, below and above
    coolant([at(5, -front), at(6, -front), at(7, -front), at(8, -front), at(9, -front)], 0.005, 70, this.coolPassages);
    coolant([at(3, -front), at(2, -front), at(1, -front), at(0, -front), at(10, -front)], 0.005, 70, this.coolPassages);
    for (const k of cool) coolant([at(k, -front), at(k, 0), at(k, front)], 0.006, 40, this.coolPassages);
    coolant([at(8, front), at(9, front), at(10, front), thermostat], 0.005, 70, this.coolPassages);
    coolant([at(0, front), v3(th.x + 0.02, th.y + 0.004, front), thermostat], 0.005, 26, this.coolPassages);
    const rd = anc.RADIATOR;
    coolant([thermostat, ...anc.upperHosePath()], 0.01, 90, this.coolantRadiator, [C.coolant]);
    coolant([anc.RAD_INLET, v3(-rd.x + 0.02, 0.26, rd.z), v3(-0.1, 0.2, rd.z), v3(0.1, 0.12, rd.z), v3(rd.x - 0.02, 0.04, rd.z), anc.RAD_OUTLET], 0.07, 260, this.coolantRadiator);
    coolant([...anc.lowerHosePath(), water], 0.01, 100, this.coolantRadiator, [C.coolant]);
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

    // ── air drawn through the coolers and the radiator by the fan ──
    const fy = anc.FAN.y;
    const wind = (points: THREE.Vector3[], count: number, list: FlowPath[]) => list.push(flows.addPath({ group: 'cooling', points, radius: 0.05, count, size: 0.011, colors: [0x9fd0ff, 0x9fd0ff, 0x9fd0ff, 0x9fd0ff], fadeIn: 0.2, fadeOut: 0.3 }));
    for (const [x, y] of [
      [-0.2, 0.25],
      [0, 0.27],
      [0.2, 0.25],
      [-0.21, 0.05],
      [0, 0.04],
      [0.21, 0.05],
    ])
      wind([v3(x * 1.3, y * 1.1, rd.z + 0.5), v3(x, y, rd.z + 0.08), v3(x * 0.85, fy + (y - fy) * 0.85, rd.z - 0.06), v3(x * 0.8, fy + (y - fy) * 0.8, anc.FAN.z - 0.06), v3(x * 1.5, fy + (y - fy) * 1.5 + 0.05, anc.FAN.z - 0.32)], 80, this.coolingAir);
    for (const x of [-0.14, 0.05, 0.17]) wind([v3(x * 1.2, yc, ic.z + 0.42), v3(x, yc, ic.z + 0.06), v3(x, yc, ic.z - 0.06), v3(x * 0.95, yc + 0.06, rd.z - 0.04), v3(x * 1.2, yc + 0.02, anc.FAN.z - 0.3)], 50, this.coolerAir);
    for (const x of [-0.1, 0.1]) wind([v3(x * 1.2, -0.21, oc.z + 0.42), v3(x, -0.215, oc.z + 0.06), v3(x, -0.215, oc.z - 0.06), v3(x * 1.2, -0.2, oc.z - 0.26)], 40, this.coolerAir);

    // ── electrical: a pulse down each lead to its plug, and the cranking current ──
    for (let q = 0; q < N_ROTORS; q++) for (const kind of PLUGS) this.leads.push(flows.addPath({ group: 'spark', points: anc.leadPath(kind, q), radius: 0.001, count: 14, size: 0.01, colors: [C.spark], fadeIn: 0.03, fadeOut: 0.03 }));
    this.starterCurrent = flows.addPath({ group: 'spark', points: std.cablePaths().positive, radius: 0.003, count: 80, size: 0.011, colors: [C.spark], fadeIn: 0.02, fadeOut: 0.02 });
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const pace = f.pace;
    const rpm = Math.abs(s.omega) * 9.5493;
    const turning = rpm > 25;
    const tb = s.turbo;
    const ambC = s.amb.T - K;
    /** the flow in or out of a rotor's three chambers at the angle being shown */
    const through = (q: number, which: 'trIn' | 'trEx'): number => {
      let sum = 0;
      for (let k = 0; k < FLANKS; k++) sum += s.ch[FLANKS * q + k][which][f.bins[FLANKS * q + k]];
      return sum;
    };

    // ── induction ──
    const air = clamp01(Math.sqrt(Math.max(0, s.airFlow) / 0.17));
    const moving = turning || tb.rpm > 3000;
    const back = tb.surging;
    this.intake.speed = pace * (0.2 + 1.2 * air) * (back ? -0.7 : 1);
    this.intake.density = moving && air > 0.01 ? 0.15 + 0.85 * air : 0;
    const boost = clamp01((s.pBoost - s.amb.p) / 0.8e5);
    this.compressor.speed = this.intake.speed * 1.05;
    this.compressor.density = this.intake.density;
    airColor(tb.T2 - s.amb.T, this.compressor.colors[0]);
    airColor(0.85 * (tb.T2 - s.amb.T), this.compressor.colors[1]);
    this.cooler.speed = this.intake.speed * 0.5;
    this.cooler.density = this.intake.density;
    airColor(0.8 * (tb.T2 - s.amb.T), this.cooler.colors[0]);
    airColor(s.Tb - s.amb.T, this.cooler.colors[1]);
    const thr = clamp01(Math.sqrt(Math.max(0, s.airFlow - s.leakFlow) / 0.17));
    this.coldPipe.speed = pace * (0.2 + 1.3 * thr);
    this.coldPipe.density = moving && thr > 0.01 ? (0.15 + 0.85 * thr) * (0.6 + 0.4 * boost) + 0.2 * (1 - boost) : 0;
    for (const c of this.coldPipe.colors) airColor(s.Tb - s.amb.T, c);
    this.plenum.speed = pace * (0.12 + 0.6 * air);
    this.plenum.density = turning ? this.intake.density : 0;
    hsg.INTAKES.forEach((i, k) => {
      const flow = through(i.rotor, 'trIn') / 2;
      const p = this.runners[k];
      p.speed = pace * (i.primary ? 2.0 : 1.5) * Math.sign(flow) * Math.min(1.3, Math.sqrt(Math.abs(flow) / 0.06));
      p.density = turning ? Math.max(0.15, this.intake.density) : 0;
      for (const c of p.colors) airColor(s.Tman - s.amb.T, c);
    });
    const leak = clamp01(Math.sqrt(Math.max(0, s.leakFlow) / 0.02));
    this.leak.density = s.faults.boostLeak && leak > 0.03 ? 0.3 + 0.7 * leak : 0;
    this.leak.speed = pace * (0.6 + 1.4 * leak);

    // ── fuel ──
    const pressure = clamp01(s.fuelPressure / 3e5);
    const fuelNorm = clamp01(Math.sqrt(s.fuelFlow / 0.014));
    this.fuelLine.density = pressure > 0.03 ? 0.3 + 0.7 * pressure : 0;
    this.fuelLine.speed = s.pumpOn ? pace * (0.25 + 0.8 * fuelNorm) : 0;
    this.rail.density = this.fuelLine.density;
    this.rail.speed = s.pumpOn ? pace * (0.2 + 0.7 * fuelNorm) : 0;
    this.sprays.forEach((p, k) => {
      p.density = f.inject[hsg.INTAKES[k].rotor];
      p.speed = pace * 2;
    });
    this.puddles.forEach((p, q) => {
      const wet = clamp01(s.rot[q].wet / (1.5 * FLOODED));
      p.density = wet > 0.12 ? wet : 0;
      p.speed = turning ? pace * Math.min(0.9, 0.1 + rpm / 1500) : 0;
    });

    // ── exhaust ──
    const egt = s.Tegt - K;
    const rate = (q: number): number => (s.ch[FLANKS * q].fireRate + s.ch[FLANKS * q + 1].fireRate + s.ch[FLANKS * q + 2].fireRate) / FLANKS;
    this.ports.forEach((p, q) => {
      const flow = through(q, 'trEx');
      p.speed = pace * 2.1 * Math.sign(flow) * Math.min(1.5, Math.sqrt(Math.abs(flow) / 0.16));
      const lit = rate(q);
      p.density = turning ? 0.3 + 0.7 * clamp01(lit * 0.6 + air * 0.6) : 0;
      exhaustColor(lit > 0.2 ? egt + 120 : 0.35 * egt, p.colors[0]);
      exhaustColor(lit > 0.2 ? egt + 50 : 0.45 * egt, p.colors[1]);
      exhaustColor(egt, p.colors[2]);
    });
    const exTotal = Math.max(1e-6, s.exFlow);
    const wheel = clamp01(Math.sqrt(Math.max(0, tb.flowT) / 0.17));
    const wgShare = clamp01(s.wgFlow / exTotal);
    this.turbine.speed = pace * (0.3 + 1.6 * wheel);
    this.turbine.density = turning ? (0.25 + 0.75 * wheel) * (1 - 0.6 * wgShare) : 0;
    exhaustColor(egt, this.turbine.colors[0]);
    exhaustColor(s.Tdown - K, this.turbine.colors[1]);
    this.bypass.density = turning && s.wgFlow > 1e-3 ? clamp01(0.25 + 1.4 * wgShare) : 0;
    this.bypass.speed = pace * (0.6 + 1.6 * clamp01(Math.sqrt(s.wgFlow / 0.08)));
    exhaustColor(egt, this.bypass.colors[0]);
    exhaustColor(egt - 30, this.bypass.colors[1]);
    const exNorm = clamp01(Math.sqrt(exTotal / 0.18));
    const smoke = clamp01(s.smokeOil + s.smokeWater);
    this.tail.speed = pace * (0.3 + 1.2 * exNorm);
    this.tail.density = turning ? clamp01(0.2 + 0.8 * exNorm + 0.6 * smoke) : 0;
    const tDown = s.Tdown - K;
    exhaustColor(tDown, this.tail.colors[0]);
    exhaustColor(ambC + 0.85 * (tDown - ambC), this.tail.colors[1]);
    exhaustColor(ambC + 0.55 * (tDown - ambC), this.tail.colors[2]);
    // oil burns blue, coolant comes out as white steam
    for (const k of [0, 1])
      this.tail.colors[3 + k]
        .copy(PLUME[k])
        .lerp(OIL_SMOKE, clamp01(1.3 * s.smokeOil))
        .lerp(STEAM, clamp01(1.3 * s.smokeWater));

    // ── oil ──
    const oilP = clamp01(s.oilPressure / 4e5);
    const oilSpeed = pace * (0.12 + 0.5 * clamp01(rpm / 6000));
    for (const p of this.oilSupply) {
      p.density = oilP > 0.02 ? Math.sqrt(oilP) : 0;
      p.speed = oilP > 0.02 ? oilSpeed : 0;
    }
    if (s.faults.oilCooler) this.oilSupply[2].density *= 0.15;
    for (const p of this.oilReturn) {
      p.density = oilP > 0.02 && turning ? 0.4 + 0.6 * Math.sqrt(oilP) : 0;
      p.speed = oilSpeed * 0.8;
    }
    const drops = s.faults.oilMetering || !turning ? 0 : 0.2 + 0.8 * clamp01(Math.sqrt(s.metered / 6e-5));
    for (const p of this.metering) {
      p.density = drops;
      p.speed = pace * (0.04 + 0.16 * drops);
    }

    // ── coolant ──
    const level = clamp01(s.coolantLevel);
    const water = turning ? pace * (0.12 + 0.75 * Math.sqrt(clamp01(rpm / 6000))) : 0;
    const there = water > 0 && level > 0.03 ? 0.25 + 0.75 * level : 0;
    const tC = s.Tcool - K;
    const load = clamp01(air);
    for (const p of this.hotPassages) {
      p.speed = water;
      p.density = there;
      waterColor(tC - 5, p.colors[0]);
      waterColor(tC + 4 * load, p.colors[1]);
      waterColor(tC + 10 * load, p.colors[2]);
    }
    for (const p of this.coolPassages) {
      p.speed = water;
      p.density = there;
      waterColor(tC + 10 * load, p.colors[0]);
      waterColor(tC + 8 * load, p.colors[1]);
      waterColor(tC + 6 * load, p.colors[2]);
    }
    const open = clamp01(s.thermostat);
    const cooled = ambC + (tC - ambC) * (0.72 - 0.3 * s.fanSpeed);
    this.coolantRadiator.forEach((p, k) => {
      p.speed = water * (0.3 + 0.7 * open);
      p.density = water > 0 && open > 0.03 && level > 0.03 ? (0.2 + 0.8 * open) * level : 0;
      if (k === 0) waterColor(tC + 4, p.colors[0]);
      else if (k === 2) waterColor(cooled, p.colors[0]);
      else {
        waterColor(tC + 4, p.colors[0]);
        waterColor((tC + cooled) / 2, p.colors[1]);
        waterColor(cooled, p.colors[2]);
      }
    });
    this.steam.density = s.boiling ? 1 : 0;
    this.steam.speed = pace * 0.9;

    const fan = clamp01(s.fanSpeed);
    const wind = (list: FlowPath[], warm: number): void => {
      for (const p of list) {
        p.speed = pace * (0.2 + 1.6 * fan);
        p.density = fan > 0.03 ? 0.2 + 0.8 * fan : 0;
        p.colors[2].copy(COOL_AIR).lerp(WARM_AIR, warm * 0.65);
        p.colors[3].copy(COOL_AIR).lerp(WARM_AIR, warm * 0.8);
      }
    };
    wind(this.coolingAir, open * clamp01((tC - ambC) / 90));
    wind(this.coolerAir, clamp01((tb.T2 - s.amb.T) / 120) * air);

    // ── electrical ──
    const sparking = s.ecuOn && turning && !s.inputs.crankTest;
    this.leads.forEach((p, k) => {
      const leading = k % 2 === 0;
      const off = (leading && s.inputs.plugs === 2) || (!leading && s.inputs.plugs === 1) || (leading && s.faults.leadingPlug && Math.floor(k / 2) === DEAD_PLUG_ROTOR);
      p.density = sparking && !off ? 1 : 0;
      p.speed = pace * 2;
    });
    this.starterCurrent.density = s.starterOn ? 1 : 0;
    this.starterCurrent.speed = pace * 1.6;
  }
}
