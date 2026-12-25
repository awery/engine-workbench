import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { v3 } from '../../../core/geom';
import { clamp01 } from '../../../core/mathx';
import { FLOW as C } from '../../shared/rigkit';
import { type ExhaustScale, exhaustColor } from '../../shared/exhaustColor';
import * as eng from '../model/engine';
import * as L from '../model/layout';
import * as plt from '../model/plant';
import { CYL_Z, FIRE_CYL, N_CYL, RATED_RPM, START_AIR } from '../params';
import { FUEL_PRESSURE, type MarineSim, OIL_PRESSURE, START_AIR_PRESSURE } from '../sim';
import { temps } from './rig';

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** trace bin of each cylinder at the crank angle being shown */
  bins: number[];
  /** cam angle of each cylinder, degrees past top dead centre in the direction the engine is set for */
  beta: number[];
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
}

export const START_AIR_COLOR = 0xe3ecf5;
export const WAKE_COLOR = 0x4f8fc0;

const K = 273.15;
const S = L.SCALE;
const COLD_WATER = new THREE.Color(C.coolant);
const HOT_WATER = new THREE.Color(0xff6a4a);
const COOL_AIR = new THREE.Color(C.air);
const HOT_AIR = new THREE.Color(0xff9a5c);
const HAZE = new THREE.Color(0xa7a29c);
const SOOT = new THREE.Color(0x141414);
const STEAM = new THREE.Color(0xf4f4f1);

/** The exhaust of so slow an engine is cooler still than a locomotive's: its colours change sooner. */
const EXHAUST_SCALE = { orange: [60, 380], white: [420, 720] } satisfies ExhaustScale;
/** Colour of exhaust gas at a temperature in deg C. */
const gasColor = (tC: number, out: THREE.Color): THREE.Color => exhaustColor(tC, out, EXHAUST_SCALE);

/** Colour of the scavenge air: blue when cool, toward orange when the compressor has heated it. */
function airColor(tC: number, out: THREE.Color): THREE.Color {
  return out.copy(COOL_AIR).lerp(HOT_AIR, clamp01((tC - 45) / 150));
}

/** Colour of the jacket water: blue when cold, toward red as it nears boiling. */
function waterColor(tC: number, out: THREE.Color): THREE.Color {
  return out.copy(COLD_WATER).lerp(HOT_WATER, clamp01((tC - 40) / 70));
}

interface PathSpec {
  radius: number;
  count: number;
  size?: number;
  colors?: number[];
  fadeIn?: number;
  fadeOut?: number;
  straight?: boolean;
  taper?: [number, number];
}

export class MarineFlows {
  private intake: FlowPath[] = [];
  private charge: FlowPath;
  private receiver: FlowPath;
  private ports: FlowPath[][] = [];
  private fuelSupply: FlowPath[] = [];
  private fuelPipes: FlowPath[][] = [];
  private valves: FlowPath[][] = [];
  private exhaustReceiver: FlowPath;
  private exhaust: FlowPath;
  private plume: FlowPath;
  private airSupply: FlowPath[] = [];
  private airMain: FlowPath[] = [];
  private airBranches: FlowPath[] = [];
  private airCharge: FlowPath;
  private oilSupply: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private waterHot: FlowPath[] = [];
  private waterCold: FlowPath[] = [];
  private waterHeated: FlowPath[] = [];
  private jackets: FlowPath[] = [];
  private wake: FlowPath[] = [];

  constructor(
    flows: FlowSystem,
    private sim: MarineSim,
  ) {
    // every path is laid out in true metres and drawn at the model's scale
    const add = (group: string, points: THREE.Vector3[], o: PathSpec): FlowPath =>
      flows.addPath({
        group,
        points: points.map((p) => p.clone().multiplyScalar(S)),
        radius: o.radius * S,
        count: o.count,
        size: (o.size ?? 0.11) * S,
        colors: o.colors,
        fadeIn: o.fadeIn ?? 0.05,
        fadeOut: o.fadeOut ?? 0.05,
        straight: o.straight,
        taper: o.taper,
      });
    const T = L.TURBO;
    const Z = L.Z;

    // ── scavenge air: in through the filter, down through the cooler, along the receiver and into each cylinder ──
    const eye = plt.COMPRESSOR_Z - 0.2;
    for (const a of [0.3, Math.PI / 2, Math.PI - 0.3, -Math.PI / 2]) {
      const at = (r: number, z: number) => v3(T.x + r * Math.cos(a), T.y + r * Math.sin(a), z);
      this.intake.push(add('air', [at(1.25, plt.FILTER_Z + 0.2), at(0.56, plt.FILTER_Z + 0.22), at(0.2, plt.FILTER_Z + 0.3), v3(T.x, T.y, eye - 0.1), v3(T.x, T.y, eye)], { radius: 0.1, count: 60, colors: [C.air], fadeIn: 0.3, fadeOut: 0.04 }));
    }
    const K_ = L.COOLER;
    const sc = L.SCAV;
    const cz = plt.COMPRESSOR_Z;
    this.charge = add('air', [v3(T.x, T.y, eye), v3(T.x, T.y - 0.3, cz), v3(T.x, K_.y1, cz), v3(T.x, K_.core[1], cz), v3(T.x, K_.core[0], cz), v3(T.x, 5.1, cz + 0.05), v3(sc.x, sc.y, K_.z1 - 0.1), v3(sc.x, sc.y, L.BLOWER.z)], {
      radius: 0.14,
      count: 300,
      colors: [C.air, C.air, C.air, C.air, C.air, C.air],
      fadeIn: 0.03,
      fadeOut: 0.03,
    });
    this.receiver = add('air', [v3(sc.x, sc.y, L.BLOWER.z), v3(sc.x, sc.y, sc.z1 - 0.15)], { radius: 0.3, count: 420, colors: [C.air], straight: true, fadeIn: 0.03, fadeOut: 0.3 });
    for (let i = 0; i < N_CYL; i++) {
      const z = CYL_Z[i];
      const paths: FlowPath[] = [];
      // through the duct, then in through the ports from all round and up the cylinder in a spiral
      for (const [side, turn] of [
        [0, 0],
        [1, 2.1],
        [-1, 4.2],
      ]) {
        const pts = [v3(sc.x + 0.15, 4.75, z + side * 0.1), v3(-0.95, 4.75, z + side * 0.14)];
        if (side === 0) pts.push(v3(-0.5, 4.7, z), v3(-0.2, 4.68, z));
        else pts.push(v3(-0.5, 4.72, z + side * 0.26), v3(0, 4.7, z + side * 0.345), v3(0.42, 4.68, z + side * 0.2), v3(0.2, 4.67, z + side * 0.04));
        for (let k = 0; k <= 6; k++) {
          const phi = turn + Math.PI + k * 1.15;
          pts.push(v3(0.15 * Math.cos(phi), 4.85 + k * 0.27, z + 0.15 * Math.sin(phi)));
        }
        paths.push(add('air', pts, { radius: 0.04, count: 38, size: 0.1, colors: [C.air, C.air, C.air], fadeIn: 0.05, fadeOut: 0.12 }));
      }
      this.ports.push(paths);
    }

    // ── fuel: round past the pumps at low pressure, and from each pump to its two fuel valves at high pressure ──
    const fuel = { radius: 0.012, size: 0.085, colors: [C.fuel], fadeIn: 0.03, fadeOut: 0.03 };
    const fm = L.FUEL_MAIN;
    this.fuelSupply.push(add('fuel', plt.fuelSupplyPath(), { ...fuel, count: 110 }));
    this.fuelSupply.push(add('fuel', [v3(fm.x, fm.y, Z.aft + 0.2), v3(fm.x, fm.y, Z.fore - 0.15)], { ...fuel, count: 90, straight: true }));
    const pipes = eng.fuelPipePaths();
    for (let i = 0; i < N_CYL; i++) {
      this.fuelPipes.push(
        pipes.map((pipe) =>
          add(
            'fuel',
            pipe.map((p) => p.clone().setZ(p.z + CYL_Z[i])),
            { radius: 0.004, count: 26, size: 0.085, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 },
          ),
        ),
      );
    }

    // ── exhaust: past each valve into its branch, along the receiver, through the turbine and up to the funnel ──
    const ex = L.EXH;
    for (let i = 0; i < N_CYL; i++) {
      const z = CYL_Z[i];
      const branch = eng.exhaustBranchPath(i);
      const into = v3(ex.x, ex.y, z - 0.2);
      const spec = { radius: 0.035, count: 46, size: 0.11, colors: [C.exhaust, C.exhaust, C.exhaust], fadeIn: 0.04, fadeOut: 0.1 };
      this.valves.push([
        add('exhaust', [v3(-0.04, 6.45, z), v3(-0.11, 6.62, z), v3(-0.148, 6.77, z), v3(-0.13, 7.0, z), v3(-0.15, 7.35, z), ...branch, into], spec),
        add('exhaust', [v3(0.04, 6.45, z), v3(0.11, 6.62, z), v3(0.148, 6.77, z), v3(0.13, 7.0, z + 0.03), v3(0.08, 7.3, z + 0.11), v3(-0.08, 7.46, z + 0.1), ...branch, into], spec),
      ]);
    }
    this.exhaustReceiver = add('exhaust', [v3(ex.x, ex.y, ex.z1 - 0.3), v3(ex.x, ex.y, ex.z0 + 0.2)], { radius: 0.3, count: 380, size: 0.12, colors: [C.exhaust], straight: true, fadeIn: 0.25, fadeOut: 0.03 });
    const uz = plt.UPTAKE_Z;
    this.exhaust = add('exhaust', [v3(T.x, T.y, ex.z0 + 0.2), v3(T.x, T.y, T.inlet), v3(T.x, T.y + 0.15, L.turboZ(1.5)), v3(T.x, T.y + 0.24, L.turboZ(1.58)), v3(T.x, T.y + 0.3, L.turboZ(1.7)), v3(T.x, T.y + 0.5, uz), v3(T.x, T.y + 1.0, uz), v3(T.x, plt.UPTAKE_TOP, uz)], {
      radius: 0.09,
      count: 380,
      size: 0.12,
      colors: [C.exhaust, C.exhaust, C.exhaust, C.exhaust, C.exhaust],
      fadeIn: 0.03,
      fadeOut: 0.02,
    });
    const top = v3(T.x, plt.UPTAKE_TOP, uz);
    this.plume = add('exhaust', [top, top.clone().add(v3(-0.1, 1.3, -0.1)), top.clone().add(v3(-0.5, 2.8, -0.5)), top.clone().add(v3(-1.5, 4.4, -1.4))], {
      radius: 0.16,
      taper: [1, 5.5],
      count: 420,
      size: 0.28,
      colors: [0xa7a29c, 0xa7a29c, 0xa7a29c],
      fadeIn: 0.02,
      fadeOut: 0.55,
    });

    // ── starting air: bottles, main starting valve, the main along the covers, and a branch to each cylinder ──
    const air = { radius: 0.02, size: 0.1, colors: [START_AIR_COLOR], fadeIn: 0.02, fadeOut: 0.02 };
    const ap = plt.airPipePaths();
    for (const p of ap.supply) this.airSupply.push(add('start', p, { ...air, count: 60 }));
    this.airMain.push(add('start', ap.riser, { ...air, count: 80 }));
    const am = L.AIR_MAIN;
    this.airMain.push(add('start', [v3(am.x, am.y, Z.fore + 0.3), v3(am.x, am.y, Z.aft + 0.5)], { ...air, count: 100, straight: true }));
    for (let i = 0; i < N_CYL; i++) {
      const z = CYL_Z[i];
      const [tip] = eng.startValveLine();
      this.airBranches.push(add('start', [...eng.startAirBranch(i), v3(0, tip.y + 0.1, z + tip.z + 0.06), v3(0, tip.y - 0.02, z + tip.z), v3(0, 6.45, z + 0.08), v3(0, 6.1, z)], { ...air, radius: 0.012, count: 40, fadeOut: 0.15 }));
    }
    this.airCharge = add('start', ap.charge, { ...air, radius: 0.01, count: 40 });

    // ── oil: out of the bedplate, through pump, cooler and filter, and along the engine to the bearings ──
    const oil = (points: THREE.Vector3[], count: number, list: FlowPath[], radius = 0.03) => list.push(add('oil', points, { radius, count, size: 0.1, colors: [C.oil] }));
    const op = plt.oilPipePaths();
    const oc = L.OIL_COOLER;
    oil(op[0], 26, this.oilSupply);
    oil(op[1], 50, this.oilSupply);
    oil([v3(oc.x, oc.y, oc.z1 - 0.02), v3(oc.x, oc.y, oc.z0 + 0.02)], 60, this.oilSupply, 0.18);
    oil(op[2], 44, this.oilSupply);
    oil(op[3], 30, this.oilSupply);
    const om = L.OIL_MAIN;
    oil([v3(om.x, om.y, L.OIL_FILTER.z), v3(om.x, om.y, Z.fore + 0.05)], 90, this.oilSupply, 0.025);
    oil([v3(om.x, om.y, L.OIL_FILTER.z), v3(om.x, om.y, Z.aft + 0.1)], 30, this.oilSupply, 0.025);
    for (const z of L.MAIN_Z) oil([v3(om.x, om.y, z), v3(L.BED.half - 0.02, om.y + 0.08, z), v3(1.0, 0.5, z + 0.13), v3(0.38, 0.22, z + 0.13)], 16, this.oilSupply, 0.015);
    // thrown off the cranks and the crossheads, and raining back into the bedplate
    for (const z of CYL_Z) {
      for (const s of [1, -1]) oil([v3(s * 0.3, 0.9, z), v3(s * 0.75, -0.1, z), v3(s * 1.0, -0.9, z), v3(s * 0.9, -1.45, z)], 14, this.oilReturn, 0.14);
    }

    // ── jacket water: up the engine, round each liner, and back down through the cooler, the pump and the preheater ──
    const water = (points: THREE.Vector3[], count: number, radius = 0.03, extra: Partial<PathSpec> = {}) =>
      add('coolant', points, { radius, count, size: 0.1, colors: [C.coolant, C.coolant, C.coolant], fadeIn: 0.03, fadeOut: 0.03, ...extra });
    const wp = plt.waterPipePaths();
    const I = L.WATER_IN;
    const O = L.WATER_OUT;
    this.waterCold.push(water(wp.toPump, 30), water(wp.toHeater, 22));
    this.waterHeated.push(water(wp.cold, 90), water([v3(I.x, I.y, Z.fore + 0.25), v3(I.x, I.y, Z.aft + 0.3)], 90, 0.03, { straight: true }));
    const rj = (L.LINER.upperR + L.JACKET.rIn) / 2;
    for (let i = 0; i < N_CYL; i++) {
      const z = CYL_Z[i];
      const pts = eng.waterInletPath(i);
      for (let k = 1; k <= 6; k++) {
        const phi = Math.PI + (k * 320 * Math.PI) / (6 * 180);
        pts.push(v3(rj * Math.cos(phi), L.JACKET.y0 + 0.1 + k * 0.09, z + rj * Math.sin(phi)));
      }
      pts.push(...eng.waterOutletPath(i));
      this.jackets.push(water(pts, 50, 0.012, { size: 0.085 }));
    }
    this.waterHot.push(water([v3(O.x, O.y, Z.aft + 0.4), v3(O.x, O.y, Z.fore + 0.25)], 90, 0.03, { straight: true }), water(wp.hot, 130));

    // ── the water the propeller throws astern ──
    const zp = Z.prop;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.5;
      const at = (r: number, twist: number, z: number) => v3(r * Math.cos(a + twist), r * Math.sin(a + twist), z);
      this.wake.push(add('wake', [at(1.95, 0, zp + 0.75), at(1.85, 0.05, zp + 0.25), at(1.7, 0.3, zp - 0.7), at(1.6, 0.75, zp - 2.0), at(1.55, 1.25, zp - 3.6)], { radius: 0.5, count: 110, size: 0.13, colors: [WAKE_COLOR], fadeIn: 0.12, fadeOut: 0.35 }));
    }
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const pace = f.pace;
    const rpm = s.rpmShown;
    const rpmAbs = Math.abs(rpm);
    const turning = Math.abs(s.omega) > 0.25;
    const tAmb = s.amb.T - K;

    // ── scavenge air ──
    const air = clamp01(Math.sqrt(Math.max(0, s.airFlow) / 20));
    const airSpeed = pace * (0.08 + 0.55 * air);
    const airDensity = air > 0.02 ? 0.18 + 0.82 * air : 0;
    for (const p of this.intake) {
      p.speed = airSpeed;
      p.density = airDensity;
    }
    const tComp = s.turbo.T2 - K;
    const tMan = s.Tman - K;
    this.charge.speed = airSpeed;
    this.charge.density = airDensity;
    airColor(tAmb, this.charge.colors[0]);
    airColor(tComp, this.charge.colors[1]);
    airColor(tComp, this.charge.colors[2]);
    airColor(tComp, this.charge.colors[3]);
    airColor(tMan, this.charge.colors[4]);
    airColor(tMan, this.charge.colors[5]);
    this.receiver.speed = airSpeed * 0.7;
    this.receiver.density = airDensity;
    airColor(tMan, this.receiver.colors[0]);
    for (let i = 0; i < N_CYL; i++) {
      const c = s.cyl[i];
      const flow = turning ? c.trIn[f.bins[i]] : 0;
      // the scavenge box that is on fire breathes hot air
      const tBox = temps.scavAir(s) + (i === FIRE_CYL ? 330 * s.fire : 0);
      for (const p of this.ports[i]) {
        p.speed = pace * 0.8 * Math.sign(flow) * Math.min(1.3, Math.sqrt(Math.abs(flow) / 20));
        p.density = Math.abs(flow) > 0.05 ? airDensity : 0;
        airColor(tBox, p.colors[0]);
        airColor(tBox, p.colors[1]);
        airColor(tBox + 25, p.colors[2]);
      }
    }

    // ── fuel ──
    const pumping = s.inputs.fuelPump > 0.5;
    const pressure = clamp01(s.fuelPressure / FUEL_PRESSURE);
    for (const p of this.fuelSupply) {
      // far more goes round than is burned
      p.speed = pumping ? pace * 0.3 : 0;
      p.density = pressure > 0.03 || pumping ? 0.3 + 0.7 * pressure : 0;
    }
    for (let i = 0; i < N_CYL; i++) {
      const on = turning && s.cyl[i].trSpray[f.bins[i]] > 0;
      for (const p of this.fuelPipes[i]) {
        p.density = on ? 1 : 0;
        p.speed = pace * 0.9;
      }
    }

    // ── exhaust ──
    const tIn = s.Tegt - K;
    const tOut = (s.running ? s.turbo.T4 : s.Tturbine) - K;
    for (let i = 0; i < N_CYL; i++) {
      const c = s.cyl[i];
      const flow = turning ? c.trEx[f.bins[i]] : 0;
      const own = c.egt - K;
      for (const p of this.valves[i]) {
        p.speed = pace * 0.9 * Math.sign(flow) * Math.min(1.4, Math.sqrt(Math.abs(flow) / 25));
        p.density = Math.abs(flow) > 0.05 ? 0.3 + 0.7 * clamp01(c.fireRate * 0.5 + air * 0.6) : 0;
        // a unit that is not firing sends air, not fire
        gasColor(c.fireRate > 0.2 ? own + 150 : own, p.colors[0]);
        gasColor(own, p.colors[1]);
        gasColor(0.5 * (own + tIn), p.colors[2]);
      }
    }
    const gasSpeed = pace * (0.08 + 0.6 * air);
    const gasDensity = turning && air > 0.02 ? 0.25 + 0.75 * air : 0;
    this.exhaustReceiver.speed = gasSpeed * 0.7;
    this.exhaustReceiver.density = gasDensity;
    gasColor(tIn, this.exhaustReceiver.colors[0]);
    this.exhaust.speed = gasSpeed;
    this.exhaust.density = gasDensity;
    gasColor(tIn, this.exhaust.colors[0]);
    gasColor(tIn, this.exhaust.colors[1]);
    gasColor(tIn, this.exhaust.colors[2]);
    gasColor(tOut, this.exhaust.colors[3]);
    gasColor(tOut * 0.92, this.exhaust.colors[4]);
    // what the funnel shows: a shimmer of clean gas, black when fuel outruns air, white when it fails to light
    const black = clamp01(s.smoke * 1.5);
    const white = clamp01(s.white * 1.3);
    const thick = Math.max(black, white);
    const plume = this.plume;
    for (let k = 0; k < 3; k++) {
      const c = plume.colors[k];
      c.copy(HAZE).lerp(SOOT, black).lerp(STEAM, white * (1 - 0.5 * black));
      if (k === 0 && thick < 0.3) gasColor(tOut, c).lerp(HAZE, 0.6);
    }
    plume.speed = pace * (0.14 + 0.45 * air);
    plume.density = gasDensity > 0 ? clamp01(0.1 + 0.15 * air + 0.9 * thick) : 0;
    plume.alpha = 0.3 + 0.65 * thick;

    // ── starting air ──
    const bottles = clamp01(s.pStart / START_AIR_PRESSURE);
    const open = s.inputs.airValve > 0.5;
    const blowing = s.airOn ? pace * 1.1 : 0;
    for (const p of this.airSupply) {
      p.density = 0.25 + 0.75 * bottles;
      p.speed = blowing;
    }
    for (const p of this.airMain) {
      p.density = open ? 0.25 + 0.75 * bottles : 0;
      p.speed = blowing;
    }
    for (let i = 0; i < N_CYL; i++) {
      const b = f.beta[i];
      const p = this.airBranches[i];
      p.density = s.airOn && b > START_AIR.open && b < START_AIR.close ? 1 : 0;
      p.speed = pace * 1.2;
    }
    this.airCharge.density = s.compressorOn ? 0.9 : 0;
    this.airCharge.speed = pace * 0.35;

    // ── oil ──
    const oilP = clamp01(s.oilPressure / OIL_PRESSURE);
    for (const p of this.oilSupply) {
      p.density = oilP > 0.02 ? Math.sqrt(oilP) : 0;
      p.speed = oilP > 0.02 ? pace * 0.3 : 0;
    }
    for (const p of this.oilReturn) {
      p.density = oilP > 0.02 ? 0.35 + 0.65 * Math.sqrt(oilP) : 0;
      p.speed = pace * (0.22 + 0.2 * clamp01(rpmAbs / RATED_RPM));
    }

    // ── jacket water ──
    const flowing = s.waterPressure > 2e4 ? pace * 0.32 : 0;
    const shown = flowing > 0 ? 1 : 0;
    const tC = s.Tcool - K;
    const back = temps.coldWater(s);
    const heated = back + (s.heaterOn ? 8 : 0);
    for (const p of this.waterHot) {
      p.speed = flowing;
      p.density = shown;
      for (const c of p.colors) waterColor(tC + 3, c);
    }
    for (const p of this.waterCold) {
      p.speed = flowing;
      p.density = shown;
      for (const c of p.colors) waterColor(back, c);
    }
    for (const p of this.waterHeated) {
      p.speed = flowing;
      p.density = shown;
      for (const c of p.colors) waterColor(heated, c);
    }
    for (const p of this.jackets) {
      p.speed = flowing * 0.8;
      p.density = shown;
      waterColor(heated, p.colors[0]);
      waterColor(tC, p.colors[1]);
      waterColor(tC + 3, p.colors[2]);
    }

    // ── the propeller's race ──
    const n = clamp01(rpmAbs / RATED_RPM);
    for (const p of this.wake) {
      p.speed = pace * Math.sign(rpm) * (0.12 + 0.75 * n);
      p.density = rpmAbs > 3 ? 0.2 + 0.8 * n : 0;
    }
  }
}
