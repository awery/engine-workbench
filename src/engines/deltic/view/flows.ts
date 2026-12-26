import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { v3 } from '../../../core/geom';
import { DEG, clamp01 } from '../../../core/mathx';
import { type ExhaustScale, exhaustColor } from '../../shared/exhaustColor';
import { FLOW as C } from '../../shared/rigkit';
import * as eng from '../model/engine';
import * as L from '../model/layout';
import * as plt from '../model/plant';
import { N_CYL, RATED_POWER, RATED_RPM, ROW_Z } from '../params';
import { type DelticSim, FUEL_PRESSURE } from '../sim';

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
const OIL_SMOKE = new THREE.Color(0x7f97c4);

/** Half of this exhaust is fresh air, so it is cool: its colours change sooner than a four-stroke diesel's. */
const EXHAUST_SCALE = { orange: [60, 380], white: [420, 720] } satisfies ExhaustScale;
const gasColor = (tC: number, out: THREE.Color): THREE.Color => exhaustColor(tC, out, EXHAUST_SCALE);

const airColor = (tC: number, out: THREE.Color): THREE.Color => out.copy(COOL_AIR).lerp(HOT_AIR, clamp01((tC - 45) / 150));
/** Colour of the cooling water: blue when cold, toward red as it nears boiling. */
const waterColor = (tC: number, out: THREE.Color): THREE.Color => out.copy(COLD_WATER).lerp(HOT_WATER, clamp01((tC - 40) / 70));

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

export class DelticFlows {
  private intake: FlowPath[] = [];
  private delivery: FlowPath[] = [];
  private branches: FlowPath[] = [];
  private through: FlowPath[] = [];
  private fuelSupply: FlowPath[] = [];
  private fuelPipes: FlowPath[] = [];
  private elbows: FlowPath[] = [];
  private exhaust: FlowPath[] = [];
  private plume: FlowPath;
  private flames: FlowPath;
  private oilSupply: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private drains: FlowPath[] = [];
  private waterIn: FlowPath[] = [];
  private jackets: FlowPath[] = [];
  private waterOut: FlowPath[] = [];
  private toRadiator: FlowPath;
  private radiatorCore: FlowPath[] = [];
  private fromRadiator: FlowPath;
  private bypass: FlowPath;
  private fanAir: FlowPath[] = [];
  private gridAir: FlowPath[] = [];
  private starterCurrent: FlowPath[] = [];
  private bus: FlowPath[] = [];
  private motorCurrent: FlowPath[] = [];

  constructor(
    flows: FlowSystem,
    private sim: DelticSim,
  ) {
    // every path is laid out in true metres and drawn at the model's scale
    const add = (group: string, points: THREE.Vector3[], o: PathSpec): FlowPath =>
      flows.addPath({
        group,
        points: points.map((p) => p.clone().multiplyScalar(S)),
        radius: o.radius * S,
        count: o.count,
        size: (o.size ?? 0.032) * S,
        colors: o.colors,
        fadeIn: o.fadeIn ?? 0.05,
        fadeOut: o.fadeOut ?? 0.05,
        straight: o.straight,
        taper: o.taper,
      });
    const E = (cyl: number, x: number, y: number, z: number) => L.cylToEngine(cyl, v3(x, y, z));

    // ── air: from both sides into the blower, through the three trunks, and through the cylinders from end to end ──
    const B = L.BLOWER;
    const zc = (B.z0 + B.z1) / 2;
    for (const a of [30, 150, 270].map((d) => d * DEG)) {
      const at = (r: number, z: number) => v3(r * Math.cos(a), r * Math.sin(a), z);
      this.intake.push(add('air', [at(0.7, 1.46), at(0.3, 1.41), at(0.09, 1.38), at(0.05, 1.28), at(0.1, zc + 0.025), at(B.r, zc), at(B.scrollR, zc)], { radius: 0.05, count: 70, colors: [C.air, C.air, C.air], fadeIn: 0.3 }));
      const b = a + 60 * DEG;
      const from = (r: number, z: number) => v3(r * Math.cos(b), r * Math.sin(b), z);
      this.intake.push(add('air', [from(0.5, 0.99), from(0.2, 1.0), from(0.09, 1.03), from(0.06, 1.1), from(0.11, zc - 0.025), from(B.r, zc), from(B.scrollR, zc)], { radius: 0.02, count: 50, colors: [C.air, C.air, C.air], fadeIn: 0.3 }));
    }
    const T = L.TRUNK;
    const tx = (T.x0 + T.x1) / 2;
    const ty = (T.y0 + T.y1) / 2;
    for (let bank = 0; bank < 3; bank++) {
      this.delivery.push(add('air', [...L.deliveryPath(bank), L.bankPoint(bank, tx, ty, 0.5), L.bankPoint(bank, tx, ty, -0.7)], { radius: 0.024, count: 150, colors: [C.air, C.air], fadeIn: 0.03, fadeOut: 0.2 }));
    }
    const px = (L.PORTS.inlet[0] + L.PORTS.inlet[1]) / 2;
    const ex = (L.PORTS.exhaust[0] + L.PORTS.exhaust[1]) / 2;
    for (let i = 0; i < N_CYL; i++) {
      this.branches.push(add('air', [E(i, tx + 0.01, ty, 0.05), E(i, px, -L.BLOCK.y, 0.02), E(i, px, -0.088, 0)], { radius: 0.02, count: 16, size: 0.028, colors: [C.air], fadeOut: 0.1 }));
      // swirling, because the inlet ports are cut aslant
      const swirl: THREE.Vector3[] = [];
      const n = 9;
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const phi = -Math.PI / 2 + t * 2 * Math.PI;
        const r = k === 0 || k === n ? 0.07 : 0.034;
        swirl.push(E(i, px + (ex - px) * t, r * Math.sin(phi) * (k === n ? -1 : 1), r * Math.cos(phi)));
      }
      this.through.push(add('air', swirl, { radius: 0.02, count: 50, size: 0.026, colors: [C.air, C.air, C.exhaust], fadeIn: 0.04, fadeOut: 0.06 }));
    }

    // ── fuel: from the tank to the three banks, and at high pressure from each pump to its injector ──
    const fuel = { radius: 0.004, size: 0.028, colors: [C.fuel], fadeIn: 0.03, fadeOut: 0.03 };
    const lines = plt.fuelLinePaths();
    [8, 26, 24, 50, 66].forEach((count, k) => this.fuelSupply.push(add('fuel', lines[k], { ...fuel, count })));
    const H = L.HEADER;
    for (let bank = 0; bank < 3; bank++) this.fuelSupply.push(add('fuel', [L.bankPoint(bank, H.x, H.y, H.z - 0.02), L.bankPoint(bank, H.x, H.y, -H.z + 0.02)], { ...fuel, count: 46, straight: true }));
    for (let i = 0; i < N_CYL; i++) {
      this.fuelPipes.push(
        add(
          'fuel',
          eng.FUEL_PIPE.map((p) => L.cylToEngine(i, p)),
          { radius: 0.002, count: 14, size: 0.028, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 },
        ),
      );
    }

    // ── exhaust: out of each cylinder into the manifold of its bank, up to the drum, and out of the stack ──
    const mx = (L.MANIFOLD.x0 + L.MANIFOLD.x1) / 2;
    const my = (L.MANIFOLD.y0 + L.MANIFOLD.y1) / 2;
    for (let i = 0; i < N_CYL; i++) {
      this.elbows.push(add('exhaust', [E(i, ex, 0.055, 0), E(i, ex, 0.09, 0), E(i, mx, L.BLOCK.y + 0.02, 0), E(i, mx, my + 0.02, 0.05)], { radius: 0.022, count: 26, size: 0.03, colors: [C.exhaust, C.exhaust], fadeIn: 0.04, fadeOut: 0.1 }));
    }
    const gas = { radius: 0.036, size: 0.036, colors: [C.exhaust, C.exhaust, C.exhaust], fadeIn: 0.12, fadeOut: 0.05 };
    const D = L.DRUM;
    for (const z of L.RISER_Z) {
      for (const s of [-1, 1]) this.exhaust.push(add('exhaust', [L.bankPoint(1, mx, my, z + s * 0.17), L.bankPoint(1, mx, my + 0.01, z + s * 0.04), v3(mx, 0.6, z), v3(-0.06, D.y - 0.1, z), v3(0, D.y, z)], { ...gas, count: 40 }));
    }
    for (const bank of [0, 2]) {
      const z = L.LONG_PIPE_Z[bank];
      for (const from of [0.7, -0.7]) this.exhaust.push(add('exhaust', [L.bankPoint(bank, mx, my, from), L.bankPoint(bank, mx, my, z + Math.sign(from - z) * 0.06), ...L.exhaustPipePath(bank).slice(1), v3(0, D.y, z)], { ...gas, count: 130, fadeIn: 0.06 }));
    }
    const top = v3(0, L.STACK.top + 0.02, L.STACK.z);
    for (const z of [0.46, -0.5]) this.exhaust.push(add('exhaust', [v3(0, D.y, z), v3(0, D.y + 0.01, L.STACK.z + Math.sign(z) * 0.08), v3(0, D.y + 0.2, L.STACK.z), top], { ...gas, radius: 0.055, count: 130, fadeIn: 0.1, fadeOut: 0.02 }));
    this.plume = add('exhaust', [top, top.clone().add(v3(0.03, 0.45, -0.04)), top.clone().add(v3(0.14, 1.05, -0.2)), top.clone().add(v3(0.42, 1.8, -0.6))], {
      radius: 0.09,
      taper: [1, 6],
      count: 460,
      size: 0.09,
      colors: [0xa7a29c, 0xa7a29c, 0xa7a29c],
      fadeIn: 0.02,
      fadeOut: 0.55,
    });
    this.flames = add('exhaust', [top.clone().add(v3(0, -0.12, 0)), top.clone().add(v3(0, 0.25, -0.01)), top.clone().add(v3(0.03, 0.75, -0.07))], {
      radius: 0.075,
      taper: [1, 0.55],
      count: 240,
      size: 0.1,
      colors: [0xfff0b0, 0xffa030, 0xd83a10],
      fadeIn: 0.03,
      fadeOut: 0.5,
    });

    // ── oil ──
    const oil = (points: THREE.Vector3[], count: number, list: FlowPath[], radius = 0.01) => list.push(add('oil', points, { radius, count, size: 0.028, colors: [C.oil] }));
    const pipes = plt.oilPipePaths();
    [34, 14, 22, 60, 56].forEach((count, k) => oil(pipes[k], count, this.oilSupply));
    const oc = L.OIL_COOLER;
    oil([v3(oc.x, oc.y, oc.z1 - 0.02), v3(oc.x, oc.y, oc.z0 + 0.02)], 60, this.oilSupply, 0.05);
    for (let k = 0; k < 3; k++) {
      const p = L.crankPoint(k);
      // along the inside of the hollow crankshaft to its bearings and pins
      for (const s of [1, -1]) oil([v3(p.x, p.y, s * 0.02), v3(p.x, p.y, s * 0.79)], 34, this.oilSupply, 0.014);
      // thrown off the pins against the wall of the crankcase
      const a = L.inward(k) + Math.PI;
      for (const row of [0, 2, 4]) {
        for (const s of [1, -1]) {
          const at = (r: number, d: number) => v3(p.x + r * Math.cos(a + s * d), p.y + r * Math.sin(a + s * d), ROW_Z[row]);
          oil([at(0.1, 0.2), at(0.19, 0.5), at(0.205, 1.0)], 8, this.oilReturn, 0.02);
        }
      }
    }
    // back from the upper corners through the gear case into the sump
    const gz = (L.GEARCASE.z0 + L.GEARCASE.z1) / 2 + 0.05;
    for (const s of [-1, 1]) oil([v3(s * 0.7, 0.2, -0.76), v3(s * 0.7, 0.12, gz), v3(s * 0.42, -0.38, gz), v3(s * 0.15, -0.8, gz), v3(s * 0.06, -0.95, -0.7), v3(0, -1.0, 0.1)], 60, this.oilReturn, 0.02);
    for (const p of eng.DRAIN_PATHS) this.drains.push(add('oil', p, { radius: 0.003, count: 26, size: 0.026, colors: [0x9a6a12] }));

    // ── cooling water ──
    const water = (points: THREE.Vector3[], count: number, radius = 0.014, extra: Partial<PathSpec> = {}) =>
      add('coolant', points, { radius, count, size: 0.032, colors: [C.coolant, C.coolant, C.coolant], fadeIn: 0.03, fadeOut: 0.03, ...extra });
    const cold = plt.coldWaterPaths();
    const hot = plt.hotWaterPaths();
    for (const k of [1, 2, 3]) this.waterIn.push(water(cold[k], k === 3 ? 24 : 40));
    const rj = (L.LINER.r + L.BELT.waterR) / 2;
    for (let i = 0; i < N_CYL; i++) {
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 10; k++) {
        const phi = -Math.PI / 2 + k * 40 * DEG;
        pts.push(E(i, L.BELT.water[1] - 0.02 - k * 0.0225, rj * Math.sin(phi), rj * Math.cos(phi)));
      }
      this.jackets.push(water(pts, 34, 0.004, { size: 0.026 }));
    }
    [56, 34, 74].forEach((count, k) => this.waterOut.push(water(hot[k], count)));
    this.toRadiator = water(hot[3], 90, 0.018);
    const R = L.RADIATOR;
    const rz = (R.z0 + R.z1) / 2;
    for (let k = 0; k < 5; k++) {
      const x = R.x0 + 0.15 + (k * (R.x1 - R.x0 - 0.3)) / 4;
      this.radiatorCore.push(water([v3(x, R.y1 - 0.03, rz), v3(x, R.y0 + 0.03, rz)], 40, 0.03, { straight: true }));
    }
    this.fromRadiator = water(cold[0], 110, 0.018);
    this.bypass = water(plt.bypassPath(), 60, 0.01);

    // ── air through the radiator and through the resistors ──
    const air = { radius: 0.1, count: 50, size: 0.036, colors: [0x9fd0ff, 0x9fd0ff, 0x9fd0ff, 0x9fd0ff], fadeIn: 0.2, fadeOut: 0.3 };
    for (const [dx, dy] of [
      [-0.28, -0.25],
      [0.28, -0.25],
      [-0.28, 0.25],
      [0.28, 0.25],
    ]) {
      const { x, y, z } = R.hub;
      this.fanAir.push(add('cooling', [v3(x + dx * 1.5, y + dy * 1.4, -3.1), v3(x + dx * 1.2, y + dy * 1.2, R.z0 - 0.06), v3(x + dx * 0.95, y + dy * 0.95, z), v3(x + dx * 1.3, y + dy * 1.2 + 0.1, -1.75)], air));
    }
    const G = L.LOAD_BANK;
    const kx = (G.x0 + G.x1) / 2;
    const kz = (G.z0 + G.z1) / 2;
    for (const [dx, dz] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      this.gridAir.push(
        add('cooling', [v3(kx + dx * 0.8, L.FLOOR + 0.4, kz + dz * 0.95), v3(kx + dx * 0.28, L.FLOOR + 0.48, kz + dz * 0.32), v3(kx + dx * 0.16, 0.0, kz + dz * 0.2), v3(kx + dx * 0.1, G.y1 + 0.1, kz + dz * 0.1), v3(kx + dx * 0.22, G.y1 + 0.75, kz + dz * 0.22)], { ...air, count: 60 }),
      );
    }

    // ── electrical: the cranking current, and the generator's output on its way to the resistors or to the motor ──
    const current = { radius: 0.004, size: 0.034, colors: [C.spark], fadeIn: 0.02, fadeOut: 0.02 };
    for (const p of plt.starterCablePaths()) this.starterCurrent.push(add('spark', p, { ...current, count: 60 }));
    for (const p of plt.busPaths()) this.bus.push(add('spark', p, { ...current, count: 34 }));
    for (const p of plt.motorCablePaths()) this.motorCurrent.push(add('spark', p, { ...current, count: 44 }));
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const pace = f.pace;
    const rpm = Math.abs(s.omega) * 9.5493;
    const turning = rpm > 20;
    const tAmb = s.amb.T - K;

    // ── air ──
    const air = turning ? clamp01(Math.sqrt(Math.max(0, s.airFlow) / 3.4)) : 0;
    const airSpeed = pace * (0.1 + 0.7 * air);
    const airDensity = air > 0.01 ? 0.18 + 0.82 * air : 0;
    const tBlower = s.Tblower - K;
    const tChest = s.Tchest - K;
    for (const p of this.intake) {
      p.speed = airSpeed;
      p.density = airDensity;
      airColor(tAmb, p.colors[0]);
      airColor(tAmb, p.colors[1]);
      airColor(tBlower, p.colors[2]);
    }
    for (const p of this.delivery) {
      p.speed = airSpeed;
      p.density = airDensity;
      airColor(tBlower, p.colors[0]);
      airColor(tChest, p.colors[1]);
    }
    for (let i = 0; i < N_CYL; i++) {
      const c = s.cyl[i];
      const flow = c.trIn[f.bins[i]];
      const branch = this.branches[i];
      branch.speed = pace * 1.1 * Math.sign(flow) * Math.min(1.3, Math.sqrt(Math.abs(flow) / 1.2));
      branch.density = airDensity;
      airColor(tChest, branch.colors[0]);
      // through the cylinder only while the ports are open at both ends
      const thr = this.through[i];
      const open = turning && flow > 0.02;
      thr.density = open ? 0.35 + 0.65 * clamp01(flow / 0.8) : 0;
      thr.speed = pace * 1.0 * Math.min(1.3, Math.sqrt(Math.max(0, flow) / 1.2));
      airColor(tChest, thr.colors[0]);
      airColor(tChest + 40, thr.colors[1]);
      gasColor(c.egt - K, thr.colors[2]);
    }

    // ── fuel ──
    const pressure = clamp01(s.fuelPressure / FUEL_PRESSURE);
    for (const p of this.fuelSupply) {
      // more is pumped round than is burned
      p.speed = s.pumpOn ? pace * 0.32 : 0;
      p.density = pressure > 0.03 || s.pumpOn ? 0.3 + 0.7 * pressure : 0;
    }
    for (let i = 0; i < N_CYL; i++) {
      const p = this.fuelPipes[i];
      p.density = turning && s.cyl[i].trSpray[f.bins[i]] > 0 ? 1 : 0;
      p.speed = pace * 0.9;
    }

    // ── exhaust ──
    const tGas = s.Tegt - K;
    const tOut = 0.75 * tGas + 0.25 * (s.Tdrum - K);
    for (let i = 0; i < N_CYL; i++) {
      const c = s.cyl[i];
      const flow = c.trEx[f.bins[i]];
      const p = this.elbows[i];
      p.speed = pace * 1.1 * Math.sign(flow) * Math.min(1.5, Math.sqrt(Math.abs(flow) / 1.4));
      p.density = turning ? 0.25 + 0.75 * clamp01(c.fireRate * 0.5 + air * 0.6) : 0;
      const own = c.egt - K;
      // the first puff is far hotter than the air that follows it
      gasColor(c.fireRate > 0.2 && flow > 0 ? Math.max(own, 0.6 * (c.trT[f.bins[i]] - K)) : own, p.colors[0]);
      gasColor(own, p.colors[1]);
    }
    for (const p of this.exhaust) {
      p.speed = pace * (0.12 + 0.7 * air);
      p.density = turning ? 0.22 + 0.78 * air : 0;
      gasColor(tGas, p.colors[0]);
      gasColor(tGas, p.colors[1]);
      gasColor(tOut, p.colors[2]);
    }
    // what the stack shows: a shimmer of clean gas, blue with lubricating oil, black for want of air, white with steam
    const black = clamp01(s.smoke * 1.4);
    const white = clamp01(s.white * 1.3);
    const blue = clamp01(s.blue * 1.5);
    const thick = Math.max(black, white, blue);
    const plume = this.plume;
    for (let k = 0; k < 3; k++) {
      const c = plume.colors[k];
      c.copy(HAZE)
        .lerp(OIL_SMOKE, blue)
        .lerp(STEAM, white * (1 - 0.5 * black))
        .lerp(SOOT, black);
      if (k === 0 && thick < 0.3) gasColor(tOut, c).lerp(HAZE, 0.6);
    }
    plume.speed = pace * (0.16 + 0.5 * air);
    plume.density = turning ? clamp01(0.1 + 0.15 * air + 0.9 * thick) : 0;
    plume.alpha = 0.3 + 0.65 * thick;
    this.flames.density = s.fire > 0.02 ? 0.3 + 0.7 * clamp01(s.fire) : 0;
    this.flames.speed = pace * (0.8 + 0.6 * air);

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
    for (const p of this.drains) {
      p.density = s.drumOil > 0.02 && !s.faults.drains ? 0.15 + 0.85 * clamp01(s.drumOil / 2) : 0;
      p.speed = pace * 0.12;
    }

    // ── cooling water ──
    const pumping = clamp01(rpm / RATED_RPM);
    const flowing = turning && !s.faults.pumps ? pace * (0.08 + 0.42 * Math.sqrt(pumping)) : 0;
    const tC = s.Tcool - K;
    const open = clamp01(s.thermostat);
    const cooled = tAmb + (tC - tAmb) * (0.72 - 0.3 * s.fanSpeed);
    const back = open * cooled + (1 - open) * tC;
    for (const p of this.waterIn) {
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

    // ── air through the radiator and the resistors ──
    const heat = open * clamp01((tC - tAmb) / 80);
    const fan = clamp01(s.fanSpeed);
    for (const p of this.fanAir) {
      p.speed = pace * (0.12 + 0.7 * fan);
      p.density = fan > 0.03 ? 0.2 + 0.8 * fan : 0;
      p.colors[2].copy(BREEZE).lerp(HOT_AIR, heat * 0.6);
      p.colors[3].copy(BREEZE).lerp(HOT_AIR, heat * 0.85);
    }
    const onTrain = (s.outputs.onTrain ?? 0) > 0.5;
    const load = clamp01(s.loadPower / RATED_POWER);
    const blowing = onTrain ? 0 : clamp01(load / 0.08);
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
    const amps = clamp01(s.genAmps / 2400);
    for (const p of this.bus) {
      p.density = !onTrain && load > 0.01 ? 0.25 + 0.75 * load : 0;
      p.speed = pace * (0.3 + 0.9 * load);
    }
    for (const p of this.motorCurrent) {
      p.density = onTrain && amps > 0.01 ? 0.25 + 0.75 * amps : 0;
      p.speed = pace * (0.3 + 0.9 * amps);
    }
  }
}
