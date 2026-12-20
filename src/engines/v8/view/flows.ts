import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { v3 } from '../../../core/geom';
import { clamp01 } from '../../../core/mathx';
import { FLOW as C } from '../../shared/rigkit';
import * as anc from '../model/ancillaries';
import * as blk from '../model/block';
import * as exh from '../model/exhaust';
import * as ind from '../model/induction';
import * as lay from '../model/layout';
import { MAIN_Z } from '../model/moving';
import * as std from '../model/stand';
import { BANK, CAM_Y, DECK, EXHAUST, INTAKE, N_CYL, PIN_Z } from '../params';
import { DEAD_COIL_CYL, type V8Sim } from '../sim';
import type { Rig } from './rig';

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** trace bin of each cylinder at the crank angle being shown */
  bins: number[];
  /** trace bin of the crank angle itself, for what the two exhaust collectors are doing */
  crankBin: number;
  /** cycle angle of each cylinder at the crank angle being shown, degrees */
  cycle: number[];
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

/** Where the injector fires, and for how long at least it is shown, in degrees of cycle angle. */
const INJECTION = { start: 270, shown: 50 };

export class V8Flows {
  private intake: FlowPath;
  private plenum: FlowPath;
  private runnerAir: FlowPath[] = [];
  private runnerFuel: FlowPath[] = [];
  private sprays: FlowPath[] = [];
  private fuelLine: FlowPath;
  private rails: FlowPath[] = [];
  private primaries: FlowPath[] = [];
  private collectors: FlowPath[] = [];
  private oilSupply: FlowPath[] = [];
  private oilReturn: FlowPath[] = [];
  private coolantEngine: FlowPath[] = [];
  private coolantRadiator: FlowPath[] = [];
  private steam: FlowPath;
  private coolingAir: FlowPath[] = [];
  private leads: FlowPath[] = [];
  private starterCurrent: FlowPath;

  constructor(
    flows: FlowSystem,
    rig: Rig,
    private sim: V8Sim,
  ) {
    const E = lay.cylToEngine;

    // ── induction air ──
    const mouth = ind.snorkelMouth();
    const box = ind.AIRBOX;
    const by = (box.y0 + box.y1) / 2;
    const bz = (box.z0 + box.z1) / 2;
    this.intake = flows.addPath({
      group: 'air',
      points: [mouth.clone().add(v3(0.02, 0, 0.26)), mouth.clone().add(v3(0, 0, 0.05)), mouth.clone().add(v3(0, 0, -0.1)), v3(box.x1 - 0.07, by, bz), ...ind.ductPath().slice(1), v3(0, ind.THROTTLE.y, ind.PLENUM.z1 - 0.03)],
      radius: 0.028,
      taper: [1.8, 1],
      count: 190,
      size: 0.012,
      colors: [C.air],
      fadeIn: 0.2,
      fadeOut: 0.04,
    });
    this.plenum = flows.addPath({
      group: 'air',
      points: [v3(0, ind.THROTTLE.y, ind.PLENUM.z1 - 0.03), v3(0, ind.THROTTLE.y, 0), v3(0, ind.THROTTLE.y, ind.PLENUM.z0 + 0.03)],
      radius: 0.03,
      count: 110,
      size: 0.012,
      colors: [C.air],
      fadeIn: 0.05,
      fadeOut: 0.3,
      straight: true,
    });
    for (let i = 0; i < N_CYL; i++) {
      const port = lay
        .portLine(INTAKE)
        .slice(1, -1)
        .reverse()
        .map((p) => E(i, p));
      const inside = E(i, lay.valveHead(INTAKE).add(v3(-0.016, -0.004, 0)));
      const runner = ind.runnerPath(i);
      const points = [...runner, ...port, inside];
      this.runnerAir.push(flows.addPath({ group: 'air', points, radius: 0.011, count: 70, size: 0.01, colors: [C.air], fadeIn: 0.05, fadeOut: 0.04 }));
      // the fuel: sprayed by the injector onto the back of the valve, then carried in with the air
      const nozzle = ind.injectorLine(i).nozzle;
      const fuelPoints = [nozzle, runner[runner.length - 1], ...port, inside];
      this.sprays.push(flows.addPath({ group: 'fuel', points: fuelPoints.slice(0, -1), radius: 0.009, taper: [0.2, 1], count: 36, size: 0.007, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.2 }));
      this.runnerFuel.push(flows.addPath({ group: 'fuel', points: fuelPoints.slice(1), radius: 0.011, count: 30, size: 0.008, colors: [C.fuel], fadeIn: 0.05, fadeOut: 0.05 }));
    }

    // ── fuel under pressure ──
    this.fuelLine = flows.addPath({ group: 'fuel', points: std.fuelLinePath(), radius: 0.002, count: 70, size: 0.009, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 });
    const r = ind.RAIL;
    this.rails.push(flows.addPath({ group: 'fuel', points: [v3(r.x, r.y, r.z0), v3(r.x, r.y, r.z1)], radius: 0.003, count: 44, size: 0.009, colors: [C.fuel], fadeIn: 0.02, fadeOut: 0.02 }));
    this.rails.push(
      flows.addPath({
        group: 'fuel',
        points: [v3(r.x, r.y, r.z1 - 0.004), v3(r.x - 0.012, r.y, r.z1 + 0.01), v3(-r.x + 0.012, r.y, r.z1 + 0.01), v3(-r.x, r.y, r.z1 - 0.004), v3(-r.x, r.y, 0), v3(-r.x, r.y, r.z0)],
        radius: 0.003,
        count: 60,
        size: 0.009,
        colors: [C.fuel],
        fadeIn: 0.02,
        fadeOut: 0.02,
      }),
    );

    // ── exhaust ──
    for (let i = 0; i < N_CYL; i++) {
      const port = lay
        .portLine(EXHAUST)
        .slice(1)
        .map((p) => E(i, p));
      const inside = E(i, lay.valveHead(EXHAUST).add(v3(-0.016, -0.004, 0)));
      const points = [inside, ...port, ...exh.primaryPath(i).slice(1)];
      this.primaries.push(flows.addPath({ group: 'exhaust', points, radius: 0.011, count: 90, size: 0.012, colors: [C.exhaust, C.exhaust, C.exhaust], fadeIn: 0.03, fadeOut: 0.08 }));
    }
    for (const bank of [0, 1]) {
      const pipe = exh.pipePath(bank);
      const end = pipe[pipe.length - 1];
      const s = bank === 0 ? 1 : -1;
      const points = [...exh.collectorPath(bank), ...pipe.slice(1), end.clone().add(v3(s * 0.02, 0.02, -0.25)), end.clone().add(v3(s * 0.08, 0.12, -0.55)), end.clone().add(v3(s * 0.16, 0.3, -0.85))];
      this.collectors.push(flows.addPath({ group: 'exhaust', points, radius: 0.019, taper: [1, 5], count: 420, size: 0.015, colors: [C.exhaust, C.exhaust, C.exhaust, 0x9a8f88, 0x6f6a66], fadeIn: 0.02, fadeOut: 0.25 }));
    }

    // ── oil ──
    const oil = (points: THREE.Vector3[], count: number, list: FlowPath[], radius = 0.003) =>
      list.push(flows.addPath({ group: 'oil', points, radius, count, size: 0.009, colors: [C.oil], fadeIn: 0.04, fadeOut: 0.06 }));
    const f = anc.OIL_FILTER;
    const zf = blk.BLOCK.half + 0.006;
    // from the sump up the pick-up to the pump, on through the filter and up to the gallery over the camshaft
    oil(blk.pickupPath(), 60, this.oilSupply, 0.004);
    const gallery = v3(0.039, CAM_Y + 0.035, 0);
    oil([v3(0.075, -0.05, zf), v3(0.105, -0.085, 0.2), v3(f.x, blk.PAN.shallow - 0.03, f.z), v3(0.115, -0.07, 0.124), v3(0.115, 0.03, 0.124), v3(0.078, 0.1, 0.124), v3(gallery.x, gallery.y, 0.124)], 80, this.oilSupply);
    // the two lifter galleries, one along each bank, joined across the rear
    oil([v3(gallery.x, gallery.y, 0.225), v3(gallery.x, gallery.y, -0.225), v3(0, gallery.y + 0.004, -0.232), v3(-gallery.x, gallery.y, -0.225), v3(-gallery.x, gallery.y, 0.225)], 120, this.oilSupply);
    // drillings down through the bulkheads to the five main bearings
    for (const z of MAIN_Z) oil([v3(gallery.x, gallery.y, z), v3(0.04, 0.085, z), v3(0.028, 0.02, z)], 12, this.oilSupply, 0.002);
    for (let i = 0; i < N_CYL; i++) {
      // through the lifter and up the hollow exhaust push rod to the rockers
      const ze = lay.rodZ(EXHAUST);
      const zi = lay.rodZ(INTAKE);
      const seat = lay.LIFTER_SEAT;
      const cup = lay.ROCKER_CUP;
      const pivot = lay.ROCKER_PIVOT;
      oil([E(i, v3(seat.x - 0.03, seat.y, ze)), E(i, v3(seat.x, seat.y, ze)), E(i, v3(cup.x, cup.y, ze)), E(i, v3(pivot.x, pivot.y, ze)), E(i, lay.onValveAxes(lay.VALVE.seat + 0.03, 0.004, ze + 0.02))], 26, this.oilSupply, 0.0015);
      // and back down past the intake push rod to the camshaft
      oil([E(i, lay.onValveAxes(lay.VALVE.seat + 0.004, 0.02, zi)), E(i, blk.pushRodLine(lay.D0 + 0.05, zi)), E(i, blk.pushRodLine(DECK - 0.05, zi)), E(i, v3(seat.x - 0.02, seat.y, zi)), E(i, v3(lay.CAM_B.x - 0.03, lay.CAM_B.y - 0.026, zi))], 22, this.oilReturn, 0.002);
    }
    // oil thrown off the crankshaft and raining back into the pan
    for (const z of PIN_Z) {
      for (const s of [1, -1]) oil([v3(s * 0.03, -0.02, z), v3(s * 0.065, -0.06, z), v3(s * 0.08, -0.095, z), v3(s * 0.07, blk.PAN.shallow + 0.012, z - 0.03)], 9, this.oilReturn, 0.012);
    }

    // ── coolant ──
    const wp = anc.WATER_PUMP;
    const zp = (wp.z0 + wp.z1) / 2;
    const housing = v3(0.03, wp.y + 0.052, zp + 0.004);
    for (const bank of [0, 1]) {
      const at = (x: number, y: number, z: number) => lay.toEngine(bank, v3(x, y, 0)).setZ(z);
      const inlet = anc.blockInlet(bank);
      const s = Math.sign(inlet.x);
      const front = blk.BLOCK.half - 0.03;
      // into the front of the bank, back round the cylinders, up into the head and forward again
      const points = [v3(0, wp.y, zp), v3(s * 0.095, inlet.y + 0.004, zp), v3(inlet.x, inlet.y, inlet.z + 0.01), at(0.19, -0.06, front), at(0.19, -0.06, -front), at(lay.D0 - 0.01, -0.06, -front - 0.005), at(lay.D0 + 0.05, -0.05, -front), at(lay.D0 + 0.05, -0.05, front - 0.02), v3(s * 0.11, wp.y + 0.075, blk.BLOCK.half + 0.02), housing];
      this.coolantEngine.push(flows.addPath({ group: 'coolant', points, radius: 0.007, count: 240, size: 0.011, colors: [C.coolant, C.coolant, C.coolant], fadeIn: 0.03, fadeOut: 0.03 }));
    }
    const rd = anc.RADIATOR;
    this.coolantRadiator.push(flows.addPath({ group: 'coolant', points: [housing, ...anc.upperHosePath()], radius: 0.01, count: 90, size: 0.011, colors: [C.coolant], fadeIn: 0.03, fadeOut: 0.03 }));
    this.coolantRadiator.push(
      flows.addPath({
        group: 'coolant',
        points: [anc.RAD_INLET, v3(rd.x, 0.24, rd.z), v3(0.1, 0.14, rd.z), v3(-0.1, 0.04, rd.z), v3(-rd.x, -0.06, rd.z), anc.RAD_OUTLET],
        radius: 0.07,
        count: 260,
        size: 0.011,
        colors: [C.coolant, C.coolant, C.coolant],
        fadeIn: 0.05,
        fadeOut: 0.05,
      }),
    );
    this.coolantRadiator.push(flows.addPath({ group: 'coolant', points: [...anc.lowerHosePath(), v3(-0.036, wp.y - 0.026, zp + 0.004), v3(0, wp.y, zp)], radius: 0.01, count: 100, size: 0.011, colors: [C.coolant], fadeIn: 0.03, fadeOut: 0.03 }));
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

    // ── air drawn through the radiator by the fan ──
    for (const [x, y] of [
      [-0.2, 0.2],
      [0, 0.22],
      [0.2, 0.2],
      [-0.21, -0.02],
      [0, -0.04],
      [0.21, -0.02],
    ]) {
      const fy = anc.FAN.y;
      this.coolingAir.push(
        flows.addPath({
          group: 'cooling',
          points: [v3(x * 1.3, y * 1.2, rd.z + 0.45), v3(x, y, rd.z + 0.12), v3(x * 0.85, fy + (y - fy) * 0.85, rd.z - 0.06), v3(x * 0.8, fy + (y - fy) * 0.8, anc.FAN.z - 0.06), v3(x * 1.5, fy + (y - fy) * 1.5 + 0.05, anc.FAN.z - 0.32)],
          radius: 0.05,
          count: 80,
          size: 0.011,
          colors: [0x9fd0ff, 0x9fd0ff, 0x9fd0ff, 0x9fd0ff],
          fadeIn: 0.2,
          fadeOut: 0.3,
        }),
      );
    }

    // ── electrical: a pulse down each plug lead, and the cranking current ──
    for (let i = 0; i < N_CYL; i++) this.leads.push(flows.addPath({ group: 'spark', points: rig.leadPaths[i], radius: 0.0008, count: 10, size: 0.01, colors: [C.spark], fadeIn: 0.03, fadeOut: 0.03 }));
    this.starterCurrent = flows.addPath({ group: 'spark', points: std.cablePaths().positive, radius: 0.003, count: 70, size: 0.011, colors: [C.spark], fadeIn: 0.02, fadeOut: 0.02 });
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const pace = f.pace;
    const rpm = Math.abs(s.omega) * 9.5493;
    const turning = rpm > 25;

    // ── induction ──
    const air = turning ? clamp01(Math.sqrt(Math.max(0, s.airFlow) / 0.42)) : 0;
    const airSpeed = pace * (0.2 + 1.2 * air);
    const airDensity = air > 0.01 ? 0.15 + 0.85 * air : 0;
    this.intake.speed = airSpeed;
    this.intake.density = airDensity;
    this.plenum.speed = airSpeed * 0.6;
    this.plenum.density = airDensity;
    for (let i = 0; i < N_CYL; i++) {
      const c = s.cyl[i];
      const flow = c.trIn[f.bins[i]];
      const pulse = Math.sign(flow) * Math.min(1.3, Math.sqrt(Math.abs(flow) / 0.2));
      const a = this.runnerAir[i];
      a.speed = pace * 1.7 * pulse;
      a.density = airDensity;
      // fuel waiting in the port (vapour and the film on the walls) goes in with the air
      const waiting = clamp01(c.portVap / 4e-5 + c.film / 2.5e-4);
      const fu = this.runnerFuel[i];
      fu.speed = a.speed;
      fu.density = turning ? clamp01(0.25 + 0.75 * waiting) * (c.injected > 0 ? 1 : 0.35 * waiting) : waiting * 0.5;
      // the injector's shot, once a cycle
      const width = Math.max(INJECTION.shown, (c.injected / 5.3e-3) * rpm * 6);
      const since = (f.cycle[i] - INJECTION.start + 720) % 720;
      const spraying = turning && c.injected > 0 && since < width;
      const sp = this.sprays[i];
      sp.density = spraying ? 1 : 0;
      sp.speed = pace * 1.8;
    }

    // ── fuel under pressure ──
    const pressure = clamp01(s.fuelPressure / 3.5e5);
    const fuelNorm = clamp01(Math.sqrt(s.fuelFlow / 0.03));
    const filling = s.pumpOn && s.fuelPressure < 3.6e5;
    const lineSpeed = pace * ((filling ? 0.5 : 0) + 0.8 * fuelNorm);
    this.fuelLine.density = pressure > 0.03 || s.pumpOn ? 0.3 + 0.7 * pressure : 0;
    this.fuelLine.speed = s.pumpOn ? lineSpeed : 0;
    for (const p of this.rails) {
      p.density = pressure > 0.03 ? 0.3 + 0.7 * pressure : 0;
      p.speed = s.pumpOn ? lineSpeed * 0.7 : 0;
    }

    // ── exhaust ──
    for (let i = 0; i < N_CYL; i++) {
      const c = s.cyl[i];
      const flow = c.trEx[f.bins[i]];
      const pulse = Math.sign(flow) * Math.min(1.4, Math.sqrt(Math.abs(flow) / 0.35));
      const p = this.primaries[i];
      p.speed = pace * 2.3 * pulse;
      p.density = turning ? 0.3 + 0.7 * clamp01(c.fireRate * 0.6 + air * 0.6) : 0;
      const tC = s.Tegt[BANK[i]] - K;
      // hottest at the port; a cylinder that is not firing sends cool gas
      const own = c.fireRate > 0.2 ? tC + 150 : 0.35 * tC;
      gasColor(own, p.colors[0]);
      gasColor(c.fireRate > 0.2 ? tC : 0.45 * tC, p.colors[1]);
      gasColor(tC * 0.9, p.colors[2]);
    }
    for (const bank of [0, 1]) {
      const p = this.collectors[bank];
      // the gas in a collector surges with each cylinder that empties into it: unevenly, on a cross-plane engine
      const over = (s.trPex[bank][f.crankBin] - s.amb.p) / s.amb.p;
      const surge = Math.sign(over) * Math.min(1.5, Math.sqrt(Math.abs(over) / 0.12));
      p.speed = pace * (0.35 + 1.1 * air + 1.5 * Math.max(-0.3, surge) * (turning ? 1 : 0));
      p.density = turning ? 0.25 + 0.75 * air : 0;
      const tC = s.Tegt[bank] - K;
      gasColor(tC, p.colors[0]);
      gasColor(tC * 0.85, p.colors[1]);
      gasColor(tC * 0.6, p.colors[2]);
    }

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
    const pumping = s.faults.belt ? 0 : clamp01(rpm / 6000);
    const level = clamp01(s.coolantLevel);
    const water = turning && pumping > 0 ? pace * (0.12 + 0.75 * Math.sqrt(pumping)) : 0;
    const tC = s.Tcool - K;
    const tAmb = s.amb.T - K;
    for (const p of this.coolantEngine) {
      p.speed = water;
      p.density = water > 0 && level > 0.03 ? 0.25 + 0.75 * level : 0;
      waterColor(tC - 6, p.colors[0]);
      waterColor(tC, p.colors[1]);
      waterColor(tC + 4, p.colors[2]);
    }
    const open = clamp01(s.thermostat);
    const cooled = tAmb + (tC - tAmb) * (0.72 - 0.3 * s.fanSpeed);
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
    const heat = open * clamp01((tC - tAmb) / 90);
    for (const p of this.coolingAir) {
      p.speed = pace * (0.2 + 1.6 * fan);
      p.density = fan > 0.03 ? 0.2 + 0.8 * fan : 0;
      p.colors[2].copy(COOL_AIR).lerp(WARM_AIR, heat * 0.6);
      p.colors[3].copy(COOL_AIR).lerp(WARM_AIR, heat * 0.85);
    }

    // ── electrical ──
    const sparking = s.ecuOn && turning;
    for (let i = 0; i < N_CYL; i++) {
      const p = this.leads[i];
      p.density = sparking && !(i === DEAD_COIL_CYL && s.faults.deadCoil) ? 1 : 0;
      p.speed = pace * 2;
    }
    this.starterCurrent.density = s.starterOn ? 1 : 0;
    this.starterCurrent.speed = pace * 1.6;
  }
}
