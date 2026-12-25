import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { v3 } from '../../../core/geom';
import { clamp01 } from '../../../core/mathx';
import { FLOW as C } from '../../shared/rigkit';
import { type ExhaustScale, exhaustColor } from '../../shared/exhaustColor';
import * as eng from '../model/engine';
import * as L from '../model/layout';
import * as plt from '../model/plant';
import { EXHAUST, INTAKE, N_CYL, PIN_Z, RATED_POWER, RATED_RPM } from '../params';
import { FUEL_PRESSURE, type LocomotiveSim } from '../sim';

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** trace bin of each cylinder at the crank angle being shown */
  bins: number[];
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
}

const K = 273.15;
const S = L.SCALE;
const COLD_WATER = new THREE.Color(C.coolant);
const HOT_WATER = new THREE.Color(0xff6a4a);
const COOL_AIR = new THREE.Color(C.air);
const HOT_AIR = new THREE.Color(0xff9a5c);
const BREEZE = new THREE.Color(0x9fd0ff);
const HAZE = new THREE.Color(0xa7a29c);
const SOOT = new THREE.Color(0x141414);
const STEAM = new THREE.Color(0xf4f4f1);

/** A diesel's exhaust is cooler than a petrol engine's: its colours change sooner. */
const EXHAUST_SCALE = { orange: [80, 500], white: [520, 820] } satisfies ExhaustScale;
/** Colour of exhaust gas at a temperature in deg C. */
const gasColor = (tC: number, out: THREE.Color): THREE.Color => exhaustColor(tC, out, EXHAUST_SCALE);

/** Colour of the charge air: blue as it comes in, toward orange when the compressor has heated it. */
function airColor(tC: number, out: THREE.Color): THREE.Color {
  return out.copy(COOL_AIR).lerp(HOT_AIR, clamp01((tC - 45) / 150));
}

/** Colour of the cooling water: blue when cold, toward red as it nears boiling. */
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

export class LocomotiveFlows {
  private intake: FlowPath[] = [];
  private charge: FlowPath;
  private manifold: FlowPath;
  private branches: FlowPath[] = [];
  private fuelSupply: FlowPath[] = [];
  private fuelPipes: FlowPath[] = [];
  private elbows: FlowPath[] = [];
  private exhaust: FlowPath;
  private plume: FlowPath;
  private oilSupply: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private waterEngine: FlowPath[] = [];
  private jackets: FlowPath[] = [];
  private waterOut: FlowPath[] = [];
  private toRadiator: FlowPath;
  private radiatorCore: FlowPath[] = [];
  private fromRadiator: FlowPath;
  private bypass: FlowPath;
  private fanAir: FlowPath[][] = [[], []];
  private gridAir: FlowPath[] = [];
  private starterCurrent: FlowPath[] = [];
  private bus: FlowPath[] = [];

  constructor(
    flows: FlowSystem,
    private sim: LocomotiveSim,
  ) {
    // every path is laid out in true metres and drawn at the model's scale
    const add = (group: string, points: THREE.Vector3[], o: PathSpec): FlowPath =>
      flows.addPath({
        group,
        points: points.map((p) => p.clone().multiplyScalar(S)),
        radius: o.radius * S,
        count: o.count,
        size: (o.size ?? 0.034) * S,
        colors: o.colors,
        fadeIn: o.fadeIn ?? 0.05,
        fadeOut: o.fadeOut ?? 0.05,
        straight: o.straight,
        taper: o.taper,
      });
    const E = (cyl: number, x: number, y: number, z: number) => L.cylToEngine(cyl, v3(x, y, z));
    const T = L.TURBO;
    const x0 = L.HEAD_FACE;

    // ── charge air ──
    for (const a of [-0.4, Math.PI / 2, Math.PI + 0.4]) {
      const at = (r: number, z: number) => v3(r * Math.cos(a), T.y + r * Math.sin(a), z);
      this.intake.push(add('air', [at(0.8, 2.47), at(0.36, 2.46), at(0.12, 2.42), v3(0, T.y, 2.33), v3(0, T.y, 2.2)], { radius: 0.07, count: 70, colors: [C.air], fadeIn: 0.3, fadeOut: 0.04 }));
    }
    const am = L.AIR_MANIFOLD;
    this.charge = add('air', [v3(0, T.y, 2.2), v3(0, T.y - 0.2, 2.15), v3(0, 1.0, 2.145), v3(0, 0.8, 2.1), v3(0, 0.77, 1.9), v3(0, 0.77, 1.55), v3(0, 0.85, 1.42), v3(0, am.y, 1.3)], {
      radius: 0.07,
      count: 220,
      colors: [C.air, C.air, C.air, C.air, C.air],
      fadeIn: 0.03,
      fadeOut: 0.03,
    });
    this.manifold = add('air', [v3(0, am.y, 1.3), v3(0, am.y, am.z0 + 0.06)], { radius: 0.05, count: 170, colors: [C.air], straight: true, fadeIn: 0.03, fadeOut: 0.25 });
    for (let i = 0; i < N_CYL; i++) {
      const port = L.portLines(INTAKE)[1]
        .slice(0, -1)
        .reverse()
        .map((p) => L.cylToEngine(i, p));
      const z = L.valveZ(INTAKE);
      this.branches.push(add('air', [...L.intakeBranch(i), ...port, E(i, x0 - 0.05, 0.03, z * 0.5)], { radius: 0.017, count: 44, size: 0.03, colors: [C.air], fadeOut: 0.1 }));
    }

    // ── fuel: from the tank to the rails, and at high pressure from each pump to its injector ──
    const fuel = { radius: 0.005, size: 0.03, colors: [C.fuel], fadeIn: 0.03, fadeOut: 0.03 };
    const lines = plt.fuelLinePaths();
    this.fuelSupply.push(add('fuel', lines[0], { ...fuel, count: 90 }));
    this.fuelSupply.push(add('fuel', lines[1], { ...fuel, count: 16 }));
    this.fuelSupply.push(add('fuel', lines[2], { ...fuel, count: 30 }));
    const H = L.FUEL_HEADER;
    for (const b of [0, 1]) this.fuelSupply.push(add('fuel', [L.bankPoint(b, H.x, H.y, 1.34), L.bankPoint(b, H.x, H.y, -1.24)], { ...fuel, count: 70, straight: true }));
    const pipe = eng.fuelPipePath();
    for (let i = 0; i < N_CYL; i++) {
      this.fuelPipes.push(
        add(
          'fuel',
          pipe.map((p) => L.cylToEngine(i, p)),
          { radius: 0.002, count: 18, size: 0.03, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 },
        ),
      );
    }

    // ── exhaust: from each cylinder to the manifold, through the turbine and up the stack ──
    const em = L.EXH_MANIFOLD;
    for (let i = 0; i < N_CYL; i++) {
      const z = L.valveZ(EXHAUST);
      const port = L.portLines(EXHAUST)[1]
        .slice(0, -1)
        .map((p) => L.cylToEngine(i, p));
      const branch = L.exhaustBranch(i);
      const end = branch[branch.length - 1];
      this.elbows.push(add('exhaust', [E(i, x0 - 0.05, 0.03, z * 0.5), ...port, ...branch, v3(0, em.y, end.z + 0.06)], { radius: 0.016, count: 54, size: 0.032, colors: [C.exhaust, C.exhaust, C.exhaust], fadeIn: 0.04, fadeOut: 0.08 }));
    }
    this.exhaust = add(
      'exhaust',
      [v3(0, em.y, em.z0 + 0.08), v3(0, em.y, T.inlet), v3(0, em.y + 0.1, 1.5), v3(0, em.y + 0.16, T.turbine), v3(0, em.y + 0.2, 1.7), v3(0, em.y + 0.33, T.stackZ), v3(0, L.STACK.pipeTop, T.stackZ), v3(0, L.STACK.top, T.stackZ)],
      { radius: 0.06, count: 460, size: 0.04, colors: [C.exhaust, C.exhaust, C.exhaust, C.exhaust, C.exhaust], fadeIn: 0.1, fadeOut: 0.02 },
    );
    const top = v3(0, L.STACK.top, T.stackZ);
    this.plume = add('exhaust', [top, top.clone().add(v3(0.04, 0.5, -0.03)), top.clone().add(v3(0.22, 1.1, -0.14)), top.clone().add(v3(0.65, 1.75, -0.4))], {
      radius: 0.1,
      taper: [1, 5.5],
      count: 420,
      size: 0.085,
      colors: [0xa7a29c, 0xa7a29c, 0xa7a29c],
      fadeIn: 0.02,
      fadeOut: 0.55,
    });

    // ── oil ──
    const oil = (points: THREE.Vector3[], count: number, list: FlowPath[], radius = 0.012) => list.push(add('oil', points, { radius, count, size: 0.03, colors: [C.oil] }));
    oil(eng.oilSuctionPath(), 44, this.oilSupply, 0.014);
    const oc = L.OIL_COOLER;
    const pipes = plt.oilPipePaths();
    oil(pipes[0], 40, this.oilSupply);
    oil([v3(oc.x, oc.y, oc.z1 - 0.02), v3(oc.x, oc.y, oc.z0 + 0.02)], 70, this.oilSupply, 0.06);
    oil(pipes[1], 36, this.oilSupply);
    oil(pipes[2], 30, this.oilSupply);
    const G = L.OIL_GALLERY;
    const entry = L.OIL_FILTER.z - 0.27;
    oil([v3(G.x, G.y, entry), v3(G.x, G.y, 1.27)], 80, this.oilSupply, 0.008);
    oil([v3(G.x, G.y, entry), v3(G.x, G.y, -1.25)], 36, this.oilSupply, 0.008);
    for (const z of L.MAIN_Z) oil([v3(G.x, G.y, z + 0.03), v3(0.105, -0.085, z + 0.03), v3(0.04, -0.03, z + 0.03)], 10, this.oilSupply, 0.004);
    // thrown off the crankshaft and raining back into the sump
    for (const z of PIN_Z) {
      for (const s of [1, -1]) oil([v3(s * 0.08, -0.05, z), v3(s * 0.21, -0.2, z), v3(s * 0.28, -0.38, z), v3(s * 0.25, -0.55, z - 0.05)], 10, this.oilReturn, 0.04);
    }

    // ── cooling water ──
    const water = (points: THREE.Vector3[], count: number, radius = 0.018, extra: Partial<PathSpec> = {}) =>
      add('coolant', points, { radius, count, size: 0.034, colors: [C.coolant, C.coolant, C.coolant], fadeIn: 0.03, fadeOut: 0.03, ...extra });
    const cold = plt.coldWaterPaths();
    const hot = plt.hotWaterPaths();
    const I = L.WATER_IN;
    const O = L.WATER_OUT;
    this.waterEngine.push(water(cold[1], 44), water(cold[2], 50));
    for (const b of [0, 1]) this.waterEngine.push(water([L.bankPoint(b, I.x, I.y, 1.3), L.bankPoint(b, I.x, I.y, -1.22)], 80, 0.014, { straight: true }));
    // into each jacket low down, once round the liner on the way up, and out through the head
    const rj = (L.LINER.r + L.JACKET.rIn) / 2;
    for (let i = 0; i < N_CYL; i++) {
      const pts = eng.jacketInletPath(i);
      for (let k = 0; k <= 5; k++) {
        const phi = (52 + k * 50) * (Math.PI / 180);
        pts.push(E(i, 0.79 + k * 0.038, -rj * Math.cos(phi), rj * Math.sin(phi)));
      }
      pts.push(E(i, O.x, -0.13, -0.12), E(i, O.x, O.y, -0.12));
      this.jackets.push(water(pts, 40, 0.003, { size: 0.028 }));
    }
    for (const b of [0, 1]) this.waterOut.push(water([L.bankPoint(b, O.x, O.y, -1.22), L.bankPoint(b, O.x, O.y, 1.3)], 80, 0.014, { straight: true }));
    this.waterOut.push(water(hot[0], 50), water(hot[1], 22));
    this.toRadiator = water(hot[2], 60);
    const R = L.RADIATOR;
    const ry = R.core + R.coreH / 2;
    for (let k = 0; k < 5; k++) {
      const x = R.x0 + 0.16 + (k * (R.x1 - R.x0 - 0.32)) / 4;
      this.radiatorCore.push(water([v3(x, ry, R.z0 + 0.1), v3(x, ry, R.z1 - 0.1)], 56, 0.045, { straight: true }));
    }
    this.fromRadiator = water(cold[0], 90);
    this.bypass = water(plt.bypassPath(), 44, 0.012);

    // ── air through the radiators and through the resistors ──
    const air = { radius: 0.11, count: 60, size: 0.036, colors: [0x9fd0ff, 0x9fd0ff, 0x9fd0ff, 0x9fd0ff], fadeIn: 0.2, fadeOut: 0.3 };
    const rx = (R.x0 + R.x1) / 2;
    L.FAN_Z.forEach((z, k) => {
      for (const [dx, dz] of [
        [-0.3, -0.2],
        [0.3, -0.2],
        [-0.3, 0.2],
        [0.3, 0.2],
      ]) {
        this.fanAir[k].push(add('cooling', [v3(rx + dx * 1.8, R.core - 0.6, z + dz * 1.8), v3(rx + dx, R.core - 0.08, z + dz), v3(rx + dx * 0.7, R.fanY, z + dz * 0.7), v3(rx + dx * 1.2, R.top + 0.55, z + dz * 1.2)], air));
      }
    });
    const B = L.LOAD_BANK;
    const kx = (B.x0 + B.x1) / 2;
    const kz = (B.z0 + B.z1) / 2;
    for (const [dx, dz] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      this.gridAir.push(
        add('cooling', [v3(kx + dx * 0.95, L.FLOOR + 0.45, kz + dz * 1.15), v3(kx + dx * 0.3, L.FLOOR + 0.5, kz + dz * 0.4), v3(kx + dx * 0.18, 0.2, kz + dz * 0.25), v3(kx + dx * 0.1, B.y1 + 0.1, kz + dz * 0.1), v3(kx + dx * 0.25, B.y1 + 0.85, kz + dz * 0.25)], {
          ...air,
          radius: 0.13,
          count: 70,
        }),
      );
    }

    // ── electrical: the cranking current, and the alternator's output on its way to the resistors ──
    for (const p of plt.starterCablePaths()) this.starterCurrent.push(add('spark', p, { radius: 0.004, count: 60, size: 0.036, colors: [C.spark], fadeIn: 0.02, fadeOut: 0.02 }));
    for (const p of plt.busPaths()) this.bus.push(add('spark', p, { radius: 0.005, count: 34, size: 0.036, colors: [C.spark], fadeIn: 0.02, fadeOut: 0.02 }));
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const pace = f.pace;
    const rpm = Math.abs(s.omega) * 9.5493;
    const turning = rpm > 20;
    const tAmb = s.amb.T - K;

    // ── charge air ──
    const air = turning ? clamp01(Math.sqrt(Math.max(0, s.airFlow) / 4.2)) : 0;
    const airSpeed = pace * (0.1 + 0.7 * air);
    const airDensity = air > 0.01 ? 0.18 + 0.82 * air : 0;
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
    airColor(tMan, this.charge.colors[3]);
    airColor(tMan, this.charge.colors[4]);
    this.manifold.speed = airSpeed * 0.8;
    this.manifold.density = airDensity;
    airColor(tMan, this.manifold.colors[0]);
    for (let i = 0; i < N_CYL; i++) {
      const flow = s.cyl[i].trIn[f.bins[i]];
      const p = this.branches[i];
      p.speed = pace * 0.85 * Math.sign(flow) * Math.min(1.3, Math.sqrt(Math.abs(flow) / 1.1));
      p.density = airDensity;
      airColor(tMan, p.colors[0]);
    }

    // ── fuel ──
    const pressure = clamp01(s.fuelPressure / FUEL_PRESSURE);
    for (const p of this.fuelSupply) {
      // far more is pumped round than is burned
      p.speed = s.pumpOn ? pace * 0.35 : 0;
      p.density = pressure > 0.03 || s.pumpOn ? 0.3 + 0.7 * pressure : 0;
    }
    for (let i = 0; i < N_CYL; i++) {
      const p = this.fuelPipes[i];
      p.density = turning && s.cyl[i].trSpray[f.bins[i]] > 0 ? 1 : 0;
      p.speed = pace * 0.9;
    }

    // ── exhaust ──
    const tIn = s.Tegt - K;
    const tOut = (s.running ? s.turbo.T4 : s.Tturbine) - K;
    for (let i = 0; i < N_CYL; i++) {
      const c = s.cyl[i];
      const flow = c.trEx[f.bins[i]];
      const p = this.elbows[i];
      p.speed = pace * 0.95 * Math.sign(flow) * Math.min(1.4, Math.sqrt(Math.abs(flow) / 1.3));
      p.density = turning ? 0.3 + 0.7 * clamp01(c.fireRate * 0.5 + air * 0.6) : 0;
      // a cylinder that is not firing sends air, not fire
      const own = c.egt - K;
      gasColor(c.fireRate > 0.2 ? own + 120 : own, p.colors[0]);
      gasColor(own, p.colors[1]);
      gasColor(0.5 * (own + tIn), p.colors[2]);
    }
    this.exhaust.speed = pace * (0.12 + 0.8 * air);
    this.exhaust.density = turning ? 0.25 + 0.75 * air : 0;
    gasColor(tIn * 0.95, this.exhaust.colors[0]);
    gasColor(tIn, this.exhaust.colors[1]);
    gasColor(tIn, this.exhaust.colors[2]);
    gasColor(tOut, this.exhaust.colors[3]);
    gasColor(tOut * 0.92, this.exhaust.colors[4]);
    // what the stack shows: a shimmer of clean gas, black when fuel outruns air, white when it fails to light
    const black = clamp01(s.smoke * 1.5);
    const white = clamp01(s.white * 1.3);
    const thick = Math.max(black, white);
    const plume = this.plume;
    for (let k = 0; k < 3; k++) {
      const c = plume.colors[k];
      c.copy(HAZE).lerp(SOOT, black).lerp(STEAM, white * (1 - 0.5 * black));
      if (k === 0 && thick < 0.3) gasColor(tOut, c).lerp(HAZE, 0.6);
    }
    plume.speed = pace * (0.16 + 0.5 * air);
    plume.density = turning ? clamp01(0.1 + 0.15 * air + 0.9 * thick) : 0;
    plume.alpha = 0.3 + 0.65 * thick;

    // ── oil ──
    const oilP = clamp01(s.oilPressure / 5e5);
    const oilSpeed = pace * (0.08 + 0.3 * clamp01(rpm / RATED_RPM));
    for (const p of this.oilSupply) {
      p.density = oilP > 0.02 ? Math.sqrt(oilP) : 0;
      p.speed = oilP > 0.02 ? oilSpeed : 0;
    }
    for (const p of this.oilReturn) {
      p.density = oilP > 0.02 && turning ? 0.4 + 0.6 * Math.sqrt(oilP) : 0;
      p.speed = oilSpeed * 0.9;
    }

    // ── cooling water ──
    const pumping = clamp01(rpm / RATED_RPM);
    const flowing = turning ? pace * (0.08 + 0.42 * Math.sqrt(pumping)) : 0;
    const tC = s.Tcool - K;
    const open = clamp01(s.thermostat);
    const cooled = tAmb + (tC - tAmb) * (0.7 - 0.3 * s.fanSpeed);
    const back = open * cooled + (1 - open) * tC;
    for (const p of this.waterEngine) {
      p.speed = flowing;
      p.density = flowing > 0 ? 1 : 0;
      for (const c of p.colors) waterColor(back - 2, c);
    }
    for (const p of this.jackets) {
      p.speed = flowing * 0.8;
      p.density = flowing > 0 ? 1 : 0;
      waterColor(back - 2, p.colors[0]);
      waterColor(tC - 3, p.colors[1]);
      waterColor(tC + 4, p.colors[2]);
    }
    for (const p of this.waterOut) {
      p.speed = flowing;
      p.density = flowing > 0 ? 1 : 0;
      for (const c of p.colors) waterColor(tC + 4, c);
    }
    const through = flowing * (0.25 + 0.75 * open);
    const shown = flowing > 0 && open > 0.03 ? 0.2 + 0.8 * open : 0;
    this.toRadiator.speed = through;
    this.toRadiator.density = shown;
    for (const c of this.toRadiator.colors) waterColor(tC + 4, c);
    for (const p of this.radiatorCore) {
      p.speed = through * 0.6;
      p.density = shown;
      waterColor(tC + 4, p.colors[0]);
      waterColor((tC + cooled) / 2, p.colors[1]);
      waterColor(cooled, p.colors[2]);
    }
    this.fromRadiator.speed = through;
    this.fromRadiator.density = shown;
    for (const c of this.fromRadiator.colors) waterColor(cooled, c);
    this.bypass.speed = flowing;
    this.bypass.density = flowing > 0 && open < 0.97 ? 0.15 + 0.85 * (1 - open) : 0;
    for (const c of this.bypass.colors) waterColor(tC + 4, c);

    // ── air through the radiators and the resistors ──
    const heat = open * clamp01((tC - tAmb) / 80);
    for (let k = 0; k < 2; k++) {
      const fan = clamp01(s.fanSpeed * 2 - k);
      for (const p of this.fanAir[k]) {
        p.speed = pace * (0.12 + 0.7 * fan);
        p.density = fan > 0.03 ? 0.2 + 0.8 * fan : 0;
        p.colors[2].copy(BREEZE).lerp(HOT_AIR, heat * 0.6);
        p.colors[3].copy(BREEZE).lerp(HOT_AIR, heat * 0.85);
      }
    }
    const load = clamp01(s.loadPower / RATED_POWER);
    const blowing = clamp01(load / 0.08);
    const glow = clamp01((s.Tgrid - s.amb.T) / 450);
    for (const p of this.gridAir) {
      p.speed = pace * (0.15 + 0.75 * blowing);
      p.density = blowing > 0.03 ? 0.2 + 0.8 * blowing : 0;
      p.colors[2].copy(BREEZE).lerp(HOT_AIR, glow * 0.8);
      p.colors[3].copy(BREEZE).lerp(HOT_AIR, glow);
    }

    // ── electrical ──
    for (const p of this.starterCurrent) {
      p.density = s.starterOn ? 1 : 0;
      p.speed = pace * 1.1;
    }
    for (const p of this.bus) {
      p.density = load > 0.01 ? 0.25 + 0.75 * load : 0;
      p.speed = pace * (0.3 + 0.9 * load);
    }
  }
}
