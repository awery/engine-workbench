import { R_AIR, atmosphere } from '../../core/atmosphere';
import { approach, clamp, clamp01, makeRng, smoothstep } from '../../core/mathx';
import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import { FAR_STOICH, T_REF } from '../shared/gasTurbine';
import {
  DESIGN,
  type GasInput,
  type GasState,
  HEALTHY,
  OMEGA1,
  OMEGA2,
  SIZING,
  TurbofanGas,
  margin,
  spoolPowers,
  staticInput,
  steadyAt,
  vbvSchedule,
} from './cycle';
import { INPUT_DEFAULTS } from './inputs';
import { EGT_LIMIT, EGT_START_LIMIT, N1_MAX, N2_IDLE, N2_MAX, N2_CUTOUT, N1_REVERSE_MAX, VIB_LIMIT } from './spec';

/**
 * Simulation of a two-spool, high-bypass turbofan in a test cell.
 *
 * The gas path is solved by `cycle.ts`: five ducts whose pressures settle
 * within milliseconds to whatever the fan, booster, compressor, turbines and
 * nozzles agree on. What changes slowly is the speed of the two spools, each
 * driven by the difference between what its turbine gives and its compressors
 * take, and the fuel flow, metered by a full-authority digital control that
 * holds the fan speed the thrust lever asks for. The fan spool is heavy and
 * follows the core with a lag of seconds: that is spool-up.
 *
 * Starting uses an air turbine on the accessory gearbox, fed with compressed
 * air from the auxiliary power unit through the bleed duct. The aircraft's
 * air conditioning and anti-icing draw on the same duct, and once the engine
 * runs its own bleed valve can supply it.
 */

export const FAULT_IDS = ['fanDamage', 'hotSection', 'vbvStuck', 'vsvRigging', 'startValve', 'igniters', 'oilLeak', 'reverserJam'] as const;

/** spool inertias: the fan dominates the low-pressure one, kg m2 */
const INERTIA_LP = 70;
const INERTIA_HP = 9;
const STEP = 0.004;
const K = 273.15;

const TANK_LITRES = 6000;
const KEROSENE = 0.8; // kg per litre
const OIL_CAPACITY = 20; // litres
const BATTERY_AH = 40;
const MIN_FUEL = 0.035;
/** the air turbine starter: torque on the high-pressure spool at standstill with the duct at 2 bar gauge, N m, and the speed at which it runs free */
const STARTER_TORQUE = 560;
const STARTER_FREE = 0.66;
/** metal temperature above which the high-pressure turbine blades creep and burn, K */
const BLADE_LIMIT = 1270;
/** reverser sleeve: seconds to travel from stowed to deployed */
const REVERSER_TRAVEL = 1.8;
/** air the aircraft draws from the duct, kg/s */
const PACKS_FLOW = 0.9;
const ANTI_ICE_FLOW = 0.8;
/** the leanest mixture of fuel and the chamber's air that will burn steadily once the pressure is up */
const LEAN_LIMIT = 0.0032;
/** fuel sprayed in for light-off, kg/s, and the rate the core is accelerated at from light-off to idle, per second */
const LIGHTOFF_FUEL = 0.034;
const START_RATE = 0.0125;
/** the speed governor's gains: fuel per unit of delivery pressure for each unit of speed error, and that per second */
const GOV_P = 1.1e-6;
const GOV_I = 1.6e-6;
/** fastest the control lets the core slow down, per second */
const DECEL_RATE = 0.1;
/** seconds of lead the speed governor takes on the fan's acceleration */
const N1_LEAD = 0.6;
/** electrical load the generator carries when switched on, W */
const GENERATOR_LOAD = 45e3;

// ───────────────────────────── fuel schedules ─────────────────────────────

interface Schedules {
  /** corrected N2 the tables are given at */
  n2: number[];
  /** steady running: corrected N1, fuel at sea level (kg/s), and the ratio of fuel to delivery pressure */
  n1: number[];
  steady: number[];
  /** most and least fuel per unit of delivery pressure the control allows, kg/s per Pa */
  acc: number[];
  dec: number[];
}

let schedules: Schedules | null = null;

/**
 * The control's schedules, found on the test bed: the steady running line,
 * and at each core speed the most fuel the engine will take without its
 * compressor surging or its turbine overheating, as a ratio to the delivery
 * pressure, which is how the control meters it.
 */
function buildSchedules(): Schedules {
  const s: Schedules = { n2: [], n1: [], steady: [], acc: [], dec: [] };
  const base = staticInput();
  const line: { n2: number; n1: number; fuel: number; air: number }[] = [];
  let guess: { n1: number; fuel: number } | undefined;
  for (let n2 = 1.1; n2 > 0.47; n2 -= 0.02) {
    const p = steadyAt(n2, { ...base, vbv: -1 }, guess);
    if (!p) continue;
    guess = { n1: p.n1, fuel: p.fuel };
    // air through the chamber per unit of its pressure: what the lean limit has to be scaled by
    line.unshift({ n2, n1: p.n1, fuel: p.fuel, air: p.state.W3 / p.state.P3 });
  }
  const along = (n2: number, key: 'n1' | 'fuel' | 'air'): number => {
    if (n2 <= line[0].n2) return key === 'n1' ? line[0].n1 * Math.pow(n2 / line[0].n2, 1.6) : key === 'fuel' ? 0 : line[0].air;
    for (let k = 1; k < line.length; k++) if (n2 <= line[k].n2) return line[k - 1][key] + ((line[k][key] - line[k - 1][key]) * (n2 - line[k - 1].n2)) / (line[k].n2 - line[k - 1].n2);
    return line[line.length - 1][key];
  };
  const gas = new TurbofanGas(base);
  for (let n2 = 0.2; n2 < 1.111; n2 += 0.025) {
    const n1 = along(n2, 'n1');
    const input: GasInput = { ...base, n1, n2, lit: true, vbv: vbvSchedule(n2), fuel: 0.02 };
    // the turbine may run hotter for the seconds of an acceleration than at a start
    const egtLimit = K + 700 + 240 * smoothstep(0.4, 0.7, n2);
    const ok = (fuel: number): boolean => {
      input.fuel = fuel;
      gas.settle(input, 16, 0.02);
      const st = gas.s;
      return margin(st.PRhpc, st.surgeHpc) > 0.12 && st.T45 < egtLimit && st.T4 < 1720;
    };
    let lo = 0.004;
    let hi = 3;
    for (let k = 0; k < 22; k++) {
      const mid = 0.5 * (lo + hi);
      if (ok(mid)) lo = mid;
      else hi = mid;
    }
    ok(lo);
    s.n2.push(n2);
    s.n1.push(n1);
    s.acc.push(lo / gas.s.P3);
    // the leanest the flame will stand, with half as much again in hand
    s.dec.push(1.5 * LEAN_LIMIT * along(n2, 'air'));
    s.steady.push(along(n2, 'fuel'));
  }
  return s;
}

function lookup(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]) return ys[0];
  const last = xs.length - 1;
  if (x >= xs[last]) return ys[last];
  const k = Math.min(last - 1, Math.floor((x - xs[0]) / (xs[1] - xs[0])));
  const f = (x - xs[k]) / (xs[k + 1] - xs[k]);
  return ys[k] + (ys[k + 1] - ys[k]) * f;
}

export function fuelSchedules(): Schedules {
  return (schedules ??= buildSchedules());
}

/** Corrected N1 of the steady running line at corrected N2. */
export function runningN1(n2c: number): number {
  const s = fuelSchedules();
  return lookup(s.n2, s.n1, n2c);
}

// ───────────────────────────── the simulation ─────────────────────────────

export class TurbofanSim implements EngineSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;

  // ── spools ──
  omega1 = 0;
  omega2 = 0;
  /** spool angles, rad */
  theta1 = 0;
  theta2 = 0;
  /** spool speeds as fractions of 100 % */
  n1 = 0;
  n2 = 0;
  seized = false;

  // ── gas path ──
  readonly gas: TurbofanGas;
  readonly gasIn: GasInput;
  lit = false;
  /** fuel reaching the burners, kg/s */
  fuelFlow = 0;
  /** unburned fuel lying in the chamber and the jet pipe, kg */
  pooled = 0;
  /** flames behind the turbine, 0..1 */
  torch = 0;
  /** seconds left of the present surge cycle of the compressor and of the booster */
  hpcStallTimer = 0;
  boosterStallTimer = 0;
  /** decaying marker of recent surging and stalling, for the display */
  surging = 0;
  surgeCount = 0;
  stallCount = 0;
  private surgeRun = 0;
  private cleanTime = 0;
  private fuelOnTime = 0;
  /** variable bleed valves, 0 shut .. 1 open */
  vbv = 1;

  // ── fuel and control ──
  tank = TANK_LITRES;
  fuelPressure = 0;
  private governor = 0;
  private governorRatio = 0;
  /** from light-off to idle the control schedules the core's acceleration, not a speed */
  startMode = true;
  private n2Rate = 0;
  private n2Prev = 0;
  private n1Rate = 0;
  private n1Prev = 0;
  private stallCut = 1;
  /** fan speed the control is holding, as a fraction of 100 % */
  n1Target = 0;
  /** why the fuel flow is what it is: 'n1', 'idle', 'acc', 'dec', 'max', 'start', 'off', 'starved' */
  fuelLimit = 'off';
  /** the electronic control has power: from the aircraft's battery, or its own alternator once the core turns */
  eecPowered = false;

  // ── starting and air ──
  /** pressure in the bleed duct, Pa absolute */
  ductPressure = 0;
  /** the start valve is open and air drives the starter */
  startValveOpen = false;
  /** the starter is driving the core through its clutch */
  starterEngaged = false;
  starterFailed = false;
  private starterOverspeed = 0;
  igniting = false;
  /** armed while the engine runs: a flame-out with fuel on fires the igniters */
  private autoRelight = false;
  private startAttempt = false;
  private startTime = 0;
  private hungTime = 0;
  /** air the aircraft is taking from the duct, kg/s */
  bleedFlow = 0;

  // ── reverser ──
  /** sleeve position, 0 stowed .. 1 deployed */
  reverser = 0;
  private reverserWas = 0;

  // ── temperatures, K ──
  Tegt = 288;
  TfanCase = 288;
  ThpcCase = 288;
  Tliner = 288;
  Tblade = 288;
  Tdisc = 288;
  Tlpt = 288;
  Tnozzle = 288;
  Toil = 288;
  turbineDamage = 0;
  private overTempTime = 0;

  // ── oil and vibration ──
  oilQty = OIL_CAPACITY;
  oilPressure = 0;
  bearingDamage = 0;
  private lowOilTime = 0;
  vibN1 = 0;
  vibN2 = 0;

  // ── electrical ──
  soc = 0.9;
  busVolts = 0;
  battAmps = 0;

  amb = atmosphere(0, 15);
  T2 = 288;
  P2 = 101325;
  running = false;
  private wasRunning = false;
  private events: SimEvent[] = [];
  private msgTimes = new Map<string, number>();
  private rng = makeRng(19830411);
  private acc = 0;

  constructor() {
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.gasIn = staticInput();
    this.gas = new TurbofanGas(this.gasIn);
    this.reset();
  }

  get cycle(): GasState {
    return this.gas.s;
  }

  // ───────────────────────────── public API ─────────────────────────────

  setInput(id: string, value: number): void {
    if (!(id in this.inputs)) return;
    this.inputs[id] = value;
  }

  trigger(_id: string): void {}

  setFault(id: string, active: boolean): void {
    if (!(id in this.faults)) return;
    const was = this.faults[id];
    this.faults[id] = active;
    if (active === was) return;
    if (id === 'oilLeak' && !active) this.oilQty = OIL_CAPACITY;
    if (id === 'startValve' && !active) this.starterFailed = false;
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  reset(): void {
    for (const k of Object.keys(INPUT_DEFAULTS)) {
      if (k === 'airspeed' || k === 'altitude' || k === 'oat' || k === 'warmup') continue;
      this.inputs[k] = INPUT_DEFAULTS[k];
    }
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.amb = this.ambient();
    const T = this.amb.T;
    this.time = 0;
    this.omega1 = this.omega2 = this.theta1 = this.theta2 = this.n1 = this.n2 = 0;
    this.seized = false;
    this.lit = false;
    this.fuelFlow = this.pooled = this.torch = 0;
    this.hpcStallTimer = this.boosterStallTimer = this.surging = 0;
    this.surgeCount = this.stallCount = this.surgeRun = this.cleanTime = this.fuelOnTime = 0;
    this.vbv = 1;
    this.tank = TANK_LITRES;
    this.fuelPressure = 0;
    this.governor = 0;
    this.governorRatio = 0;
    this.startMode = true;
    this.n2Rate = this.n2Prev = this.n1Rate = this.n1Prev = 0;
    this.stallCut = 1;
    this.n1Target = 0;
    this.fuelLimit = 'off';
    this.eecPowered = false;
    this.ductPressure = this.amb.p;
    this.startValveOpen = this.starterEngaged = this.starterFailed = false;
    this.starterOverspeed = 0;
    this.igniting = false;
    this.autoRelight = false;
    this.startAttempt = false;
    this.startTime = this.hungTime = 0;
    this.bleedFlow = 0;
    this.reverser = this.reverserWas = 0;
    this.Tegt = this.TfanCase = this.ThpcCase = this.Tliner = this.Tblade = this.Tdisc = this.Tlpt = this.Tnozzle = this.Toil = T;
    this.turbineDamage = this.overTempTime = 0;
    this.oilQty = OIL_CAPACITY;
    this.oilPressure = 0;
    this.bearingDamage = this.lowOilTime = 0;
    this.vibN1 = this.vibN2 = 0;
    this.soc = 0.9;
    this.busVolts = this.battAmps = 0;
    this.running = this.wasRunning = false;
    this.events = [];
    this.msgTimes.clear();
    this.acc = 0;
    const gi = this.gasIn;
    Object.assign(gi, staticInput());
    gi.T2 = T;
    gi.P2 = this.amb.p;
    gi.pAmb = this.amb.p;
    this.gas.reset(gi);
    this.advance(0);
  }

  step(dt: number): void {
    this.acc += dt;
    let guard = 0;
    while (this.acc >= STEP - 1e-9 && guard++ < 100000) {
      this.advance(STEP);
      this.acc -= STEP;
    }
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private ambient() {
    const a = atmosphere(this.inputs.altitude, this.inputs.oat);
    return { p: a.p, T: a.T, rho: a.p / (R_AIR * a.T) };
  }

  /** The engine is on the ground (the reverser may only deploy there). */
  get onGround(): boolean {
    return this.inputs.altitude < 5;
  }

  private msg(level: MessageLevel, text: string, key?: string, minGap = 10): void {
    const k = key ?? text;
    const last = this.msgTimes.get(k);
    if (last !== undefined && this.time - last < minGap) return;
    this.msgTimes.set(k, this.time);
    this.events.push({ kind: 'message', level, text, key: k });
  }

  private signal(kind: string, extra: Record<string, number> = {}): void {
    if (this.events.length > 2000) return;
    this.events.push({ kind, t: this.time, ...extra });
  }

  /** Corrected speeds: N1 to the air at the fan face, N2 to the air at the compressor face. */
  get n1Corrected(): number {
    return this.n1 / Math.sqrt(this.T2 / T_REF);
  }
  get n2Corrected(): number {
    return this.n2 / Math.sqrt(this.T2 / T_REF);
  }

  /** Take-off N1, as the control computes it: constant thrust up to 30 °C at sea level (the engine is flat-rated), then a falling fan speed that holds the turbine temperature. */
  takeoffN1(): number {
    const corner = T_REF + 15 - 0.0065 * clamp(this.inputs.altitude, 0, 11000);
    const hot = Math.max(0, this.amb.T - corner);
    const n1c = 1.0 - 0.0028 * hot;
    return Math.min(N1_MAX - 0.005, n1c * Math.sqrt(this.T2 / T_REF));
  }

  // ───────────────────────────── one step ─────────────────────────────

  private advance(dt: number): void {
    const inp = this.inputs;
    const amb = (this.amb = this.ambient());
    const n1 = (this.n1 = this.omega1 / OMEGA1);
    const n2 = (this.n2 = this.omega2 / OMEGA2);
    const g = this.gas.s;
    const sch = fuelSchedules();
    const thermal = clamp(inp.warmup, 1, 30);

    // ── intake ──
    const mach = inp.airspeed / Math.sqrt(1.4 * R_AIR * amb.T);
    const ram = 1 + 0.2 * mach * mach;
    this.T2 = amb.T * ram;
    this.P2 = amb.p * Math.pow(ram, 3.5) * (1 - (1 - DESIGN.intakeRecovery) * clamp01(g.wFan * g.wFan));
    const theta2 = this.T2 / T_REF;
    const n2c = n2 / Math.sqrt(theta2);

    // ── electrical ──
    const master = inp.battery > 0.5;
    const vOc = 23.2 + 2.5 * this.soc - 16 * (1 - smoothstep(0, 0.12, this.soc));
    const rInt = 0.012 / (0.15 + 0.85 * this.soc);
    const generating = master && inp.generator > 0.5 && n2 > 0.5;
    const load = master ? 14 + (inp.fuelPumps > 0.5 ? 16 : 0) + (this.igniting ? 4 : 0) : 0;
    if (generating) {
      this.battAmps = clamp((28 - vOc) / 0.05, 0, 80);
      this.busVolts = 28;
    } else {
      this.battAmps = -load;
      this.busVolts = master ? vOc + this.battAmps * rInt : 0;
    }
    this.soc = clamp01(this.soc + (this.battAmps * dt) / (BATTERY_AH * 3600));
    const busLive = master && this.busVolts > 18;
    // the control has its own alternator on the gearbox, which takes over once the core turns at 15 %
    const eecWas = this.eecPowered;
    this.eecPowered = busLive || n2 > 0.15;
    if (eecWas && !this.eecPowered && this.lit) this.msg('alert', 'The electronic engine control has lost its power: no control, no fuel.', 'eec-off', 5);

    // ── bleed duct: air from the auxiliary power unit and from the engine, drawn on by the aircraft and the starter ──
    const demand = inp.bleedDemand >= 1.5 ? PACKS_FLOW + ANTI_ICE_FLOW : inp.bleedDemand >= 0.5 ? PACKS_FLOW : 0;
    const startValveCommanded = inp.startSwitch > 0.5 && inp.startSwitch < 1.5 && this.eecPowered;
    const valveOpen = (startValveCommanded && !this.starterFailed) || (this.faults.startValve && (this.startValveOpen || startValveCommanded));
    // the starter turbine draws air in proportion to the duct pressure while it is working
    const starterDraw = valveOpen && !this.starterFailed ? 0.75 * clamp01(1 - n2 / 1.1) : 0;
    const apuP = inp.apuBleed > 0.5 ? 2.95e5 - 0.42e5 * (demand + starterDraw) : 0;
    // the engine regulates what it gives the duct to about 3 bar; it can only give what its compressor delivers
    const engineCan = inp.engineBleed > 0.5 && this.lit && n2 > 0.45;
    const engP = engineCan ? Math.min(3.1e5, 0.8 * g.P3) - 0.25e5 * (demand + starterDraw) : 0;
    this.ductPressure = approach(this.ductPressure, Math.max(amb.p, apuP, engP), dt, 0.25);
    // the aircraft takes its air from the engine when the engine supplies the duct
    const fromEngine = engineCan && engP >= apuP;
    this.bleedFlow = demand > 0 && this.ductPressure > amb.p + 0.5e5 ? demand : 0;
    const engineBleedFlow = fromEngine ? this.bleedFlow + starterDraw : 0;

    // ── starter ──
    if (valveOpen !== this.startValveOpen) {
      this.startValveOpen = valveOpen;
      this.signal(valveOpen ? 'starterOn' : 'starterOff');
      if (valveOpen) {
        this.startTime = 0;
        this.startAttempt = true;
        this.hungTime = 0;
      }
    }
    const ductGauge = Math.max(0, this.ductPressure - amb.p);
    let starterTorque = 0;
    // the starter's clutch only drives the core while the starter is not overrun
    this.starterEngaged = valveOpen && !this.starterFailed && n2 < STARTER_FREE - 0.02;
    if (this.starterEngaged) starterTorque = STARTER_TORQUE * (ductGauge / 2e5) * Math.max(0, 1 - n2 / STARTER_FREE);
    if (valveOpen) {
      this.startTime += dt;
      if (startValveCommanded && n2 >= N2_CUTOUT) {
        inp.startSwitch = 0;
        this.msg('info', `Starter cut-out at ${Math.round(n2 * 100)} % N2: the start switch has returned to OFF.`, 'cutout', 5);
      }
      // stuck open with the engine running and air in the duct: the starter turbine is driven far past the speeds it
      // is built for, by the air and by the engine through its clutch
      if (!startValveCommanded && this.running && ductGauge > 0.3e5 && !this.starterFailed) {
        this.starterOverspeed += dt;
        this.msg('alert', 'START VALVE OPEN: air is still driving the starter turbine with the engine running. Close the duct: APU bleed and engine bleed OFF.', 'valve-open', 8);
        if (this.starterOverspeed > 45) {
          this.starterFailed = true;
          this.signal('starterBurst');
          this.msg('alert', 'The starter turbine has overspeeded and failed. The engine cannot be started again until it is replaced (reset the bench).', 'starter-failed', 1e9);
        }
      }
    } else this.starterOverspeed = Math.max(0, this.starterOverspeed - dt);

    // ── ignition ──
    const leverIdle = inp.startLever > 0.5;
    // the control relights by itself if the flame goes out with the start lever still at IDLE
    if (!leverIdle || this.lit) this.autoRelight = this.lit && leverIdle && n2 > 0.4;
    const ignCalled = this.eecPowered && leverIdle && (inp.startSwitch > 0.5 || (this.autoRelight && !this.lit && n2 > 0.3));
    this.igniting = ignCalled;
    const sparkGood = ignCalled && !this.faults.igniters;

    // ── fuel supply ──
    const pumpsOn = busLive && inp.fuelPumps > 0.5;
    const tankHas = this.tank > 0;
    this.fuelPressure = approach(this.fuelPressure, tankHas && pumpsOn ? 2.4e5 : 0, dt, 0.4);
    // without the tank pumps the engine pump has to suck its fuel up: enough at sea level, not high up
    const supplyMax = !tankHas ? 0 : pumpsOn ? 3 : 1.8 * Math.pow(amb.p / 101325, 2);

    // ── reverser: on the ground, with the thrust lever at idle and the core turning, the sleeves run aft ──
    const wantReverse = inp.reverse > 0.05;
    const hydraulics = n2 > 0.45;
    let revTarget = this.reverser;
    if (wantReverse) {
      if (!this.onGround) {
        this.msg('warn', 'The reverser is locked out in the air.', 'rev-air', 8);
        revTarget = 0;
      } else if (inp.throttle > 0.06 && this.reverser < 0.05) {
        this.msg('warn', 'The reverse lever cannot be lifted until the thrust lever is at idle.', 'rev-interlock', 8);
        inp.reverse = 0;
        revTarget = 0;
      } else if (!hydraulics) {
        this.msg('warn', 'No hydraulic pressure to move the reverser: the core is not turning fast enough.', 'rev-hyd', 8);
        revTarget = this.reverser;
      } else revTarget = this.faults.reverserJam ? Math.min(1, 0.16) : 1;
    } else if (hydraulics || this.reverser > 0) revTarget = hydraulics ? 0 : this.reverser;
    const travel = dt / REVERSER_TRAVEL;
    this.reverser = this.reverser + clamp(revTarget - this.reverser, -travel, travel);
    if (this.reverserWas < 0.98 && this.reverser >= 0.98) {
      this.signal('reverserIn');
      this.msg('info', 'Reverser deployed: the blocker doors have closed the bypass duct and the cascades are turning the fan air forward.', 'rev-out', 10);
    }
    if (this.reverserWas > 0.02 && this.reverser <= 0.02) this.signal('reverserStowed');
    if (this.faults.reverserJam && wantReverse && this.reverser >= 0.155 && this.reverser < 0.2) this.msg('alert', 'REVERSER: one sleeve has jammed part way. The control holds the engine at reverse idle.', 'rev-jam', 10);
    this.reverserWas = this.reverser;

    // ── the control: fuel ──
    const shutoff = leverIdle && this.eecPowered;
    const idleN2 = N2_IDLE * Math.sqrt(theta2) + (demand > 0.85 && this.bleedFlow > 0 ? 0.03 : 0);
    if (!this.lit || !shutoff) this.startMode = true;
    if (this.lit && n2 >= idleN2 - 0.004) this.startMode = false;
    this.n2Rate = dt > 0 ? approach(this.n2Rate, (n2 - this.n2Prev) / dt, dt, 0.4) : this.n2Rate;
    this.n2Prev = n2;
    this.n1Rate = dt > 0 ? approach(this.n1Rate, (n1 - this.n1Prev) / dt, dt, 0.3) : this.n1Rate;
    this.n1Prev = n1;
    // after a stall the control takes a quarter of the acceleration fuel away for a few seconds, to let the compressor recover
    this.stallCut = approach(this.stallCut, 1, dt, 3);
    let want = 0;
    let limit = 'off';
    if (shutoff && n2 > 0.08) {
      const accMax = Math.max(MIN_FUEL, lookup(sch.n2, sch.acc, n2c) * g.P3 * this.stallCut);
      const decMin = Math.max(0.5 * LIGHTOFF_FUEL, lookup(sch.n2, sch.dec, n2c) * g.P3);
      if (this.startMode) {
        // the start schedule: a fixed spray for light-off, then whatever fuel accelerates the core at a steady rate to idle
        this.n1Target = 0;
        this.governorRatio = 0;
        if (!this.lit) {
          this.governor = LIGHTOFF_FUEL;
          want = LIGHTOFF_FUEL;
        } else {
          const err = START_RATE - this.n2Rate;
          this.governor = clamp(this.governor + 0.9 * err * dt, decMin, accMax);
          want = this.governor + 0.6 * err;
        }
        limit = 'start';
        want = clamp(want, decMin, accMax);
      } else {
        // the fan speed the levers ask for
        const n1Idle = runningN1(N2_IDLE) * Math.sqrt(theta2);
        let n1Ask = n1Idle + (this.takeoffN1() - n1Idle) * clamp01(inp.throttle);
        if (this.reverser > 0.02 || wantReverse) {
          // reverse thrust only once the sleeves are fully out; until then the control holds reverse idle
          const revLever = this.reverser > 0.95 ? clamp01((inp.reverse - 0.15) / 0.85) : 0;
          n1Ask = n1Idle + (N1_REVERSE_MAX - n1Idle) * revLever;
        }
        this.n1Target = n1Ask;
        // with a lead on the fan's acceleration: the heavy fan would otherwise sail past the speed asked for
        const eN1 = n1Ask - n1 - N1_LEAD * this.n1Rate;
        const eN2 = 2 * (idleN2 - n2);
        // and the core is not let down faster than DECEL_RATE: a flame starved too quickly goes out
        const eDec = 1.5 * (-DECEL_RATE - this.n2Rate);
        let err = Math.max(eN1, eN2, eDec);
        let why = err === eN1 ? 'n1' : err === eN2 ? 'idle' : 'dec';
        const top = Math.min(N1_MAX - 0.005 - n1, N2_MAX - 0.005 - n2);
        if (top < err) {
          err = top;
          why = 'max';
        }
        // the governor works in fuel per unit of delivery pressure, as the control meters it: the same loop gain then
        // suits idle, where a little fuel moves the speed a lot, and take-off, where it takes a great deal
        const P3 = Math.max(g.P3, 1.5e5);
        if (this.governorRatio <= 0) this.governorRatio = this.fuelFlow / P3;
        const accR = accMax / P3;
        const decR = decMin / P3;
        this.governorRatio = clamp(this.governorRatio + GOV_I * err * dt, decR, accR);
        want = (this.governorRatio + GOV_P * err) * P3;
        limit = why;
        if (want >= accMax) {
          want = accMax;
          limit = 'acc';
        } else if (want <= decMin) {
          want = decMin;
          limit = 'dec';
        }
      }
      if (want > supplyMax) {
        want = supplyMax;
        limit = 'starved';
      }
    } else {
      this.governor = LIGHTOFF_FUEL;
      this.governorRatio = 0;
      this.n1Target = 0;
    }
    this.fuelLimit = limit;
    this.fuelFlow = approach(this.fuelFlow, want, dt, 0.08);
    if (this.fuelFlow < 1e-4) this.fuelFlow = 0;
    this.tank = Math.max(0, this.tank - (this.fuelFlow * dt) / KEROSENE);

    // ── variable bleed valves: open at low core speed and while the core slows faster than the fan ──
    const vbvWas = this.vbv;
    if (this.faults.vbvStuck) this.vbv = approach(this.vbv, 0, dt, 0.3);
    else {
      // on a deceleration the control opens them further, ahead of the booster's trouble, and in reverse it holds them
      // half open: the fan then runs faster for the same core speed, and the booster pushes more than the core will take
      const decel = 0.8 * smoothstep(-0.008, -0.04, this.n2Rate) * (1 - smoothstep(0.95, 1.02, n2c));
      this.vbv = approach(this.vbv, Math.max(vbvSchedule(n2c), decel, 0.5 * this.reverser), dt, 0.25);
    }
    if (vbvWas > 0.5 !== this.vbv > 0.5 && n2 > 0.3) this.signal(this.vbv > 0.5 ? 'vbvOpen' : 'vbvClose');

    // ── the gas path ──
    const gi = this.gasIn;
    gi.n1 = n1;
    gi.n2 = n2;
    gi.T2 = this.T2;
    gi.P2 = this.P2;
    gi.pAmb = amb.p;
    gi.v0 = inp.airspeed;
    gi.fuel = this.fuelFlow;
    gi.lit = this.lit;
    gi.bleed = engineBleedFlow;
    gi.vbv = this.vbv;
    gi.reverser = this.reverser;
    gi.fan = this.faults.fanDamage ? { wear: 1, weak: 0.3 } : HEALTHY;
    gi.booster = HEALTHY;
    gi.hpc = this.faults.vsvRigging ? { wear: 0, weak: 1.3 } : HEALTHY;
    gi.hptHealth = (this.faults.hotSection ? 0.97 : 1) * (1 - 0.4 * clamp01(this.turbineDamage));
    gi.hpcStall = this.hpcStallTimer > 0 ? Math.sin(Math.PI * clamp01(1 - this.hpcStallTimer / 0.12)) : 0;
    gi.boosterStall = this.boosterStallTimer > 0 ? Math.sin(Math.PI * clamp01(1 - this.boosterStallTimer / 0.1)) : 0;
    gi.fanStall = 0;
    if (dt > 0) this.gas.step(gi, dt);
    else this.gas.evaluate(gi);

    // ── surge and stall ──
    if (this.hpcStallTimer > 0) this.hpcStallTimer -= dt;
    else if (g.PRhpc > g.surgeHpc && n2 > 0.2 && dt > 0) this.surge();
    if (this.boosterStallTimer > 0) this.boosterStallTimer -= dt;
    else if (g.PRbooster > g.surgeBooster && n1 > 0.2 && dt > 0 && !this.seized) this.boosterStall();
    this.surging *= Math.exp(-dt / 0.6);
    if (g.PRhpc > g.surgeHpc) this.cleanTime = 0;
    else if ((this.cleanTime += dt) > 1.2) this.surgeRun = 0;

    // ── combustion ──
    if (dt > 0) this.combustion(dt, sparkGood);

    // ── the spools ──
    if (this.seized) {
      this.omega1 = Math.max(0, this.omega1 - 60 * dt);
      this.omega2 = 0;
    } else if (dt > 0) {
      const p = spoolPowers(g, n2, generating ? GENERATOR_LOAD : 0);
      const w1 = Math.max(this.omega1, 20);
      const w2 = Math.max(this.omega2, 30);
      // the air stream turns the fan of a dead engine in flight
      const q = 0.5 * amb.rho * inp.airspeed * inp.airspeed;
      const nWind = 0.0011 * inp.airspeed;
      const wind = n1 < nWind ? 0.9 * q * (1 - n1 / Math.max(nWind, 1e-3)) : 0;
      let t1 = p.lp / w1 - (8 + 0.06 * this.omega1) + wind;
      let t2 = p.hp / w2 - (4 + 0.01 * this.omega2) * (1 + 6 * this.bearingDamage * this.bearingDamage) + starterTorque;
      // the fan blades out of balance rub and shake a little energy away
      if (this.faults.fanDamage) t1 -= 30 * n1 * n1;
      let a1 = this.omega1 + (t1 / INERTIA_LP) * dt;
      let a2 = this.omega2 + (t2 / INERTIA_HP) * dt;
      if (a1 < 0) a1 = 0;
      if (a2 < 0) a2 = 0;
      this.omega1 = a1;
      this.omega2 = a2;
      this.theta1 = (this.theta1 + this.omega1 * dt) % (Math.PI * 2);
      this.theta2 = (this.theta2 + this.omega2 * dt) % (Math.PI * 2);
    }

    // ── oil ──
    if (dt > 0) {
      if (this.faults.oilLeak) this.oilQty = Math.max(0, this.oilQty - 0.2 * dt);
      const visc = clamp(Math.exp((60 - (this.Toil - K)) / 45), 0.6, 3);
      const pickup = smoothstep(2, 6, this.oilQty);
      // no relief valve: the pressure goes with the square of the core speed
      const pT = Math.min(6.5e5, 6.2e5 * n2 * n2 * Math.sqrt(visc)) * pickup;
      this.oilPressure = approach(this.oilPressure, pT, dt, pT > this.oilPressure ? 0.8 : 0.4);
      if (n2 > 0.3 && this.oilPressure < 0.5e5) {
        this.lowOilTime += dt;
        if (this.lowOilTime > 3) {
          this.bearingDamage += (dt / 25) * (0.5 + n2);
          this.msg('alert', 'No oil pressure: the main shaft bearings are running dry. Shut the engine down now.', 'oil-dry', 8);
        }
        if (this.bearingDamage >= 1 && !this.seized) {
          this.seized = true;
          this.omega2 = 0;
          this.lit = false;
          this.signal('seize');
          this.msg('alert', 'A main bearing has failed and the core has seized. Reset the bench to repair.', 'seized', 1e9);
        }
      } else this.lowOilTime = 0;
      const heat = 60e3 * n2 * n2 * (1 + 4 * this.bearingDamage) + 25 * (this.Tdisc - this.Toil);
      // the oil gives its heat to the fuel in a cooler, and to the air
      const cool = (350 + 1800 * clamp01(this.fuelFlow / 1.2)) * Math.max(0, this.Toil - amb.T - 6);
      this.Toil += ((heat - cool) / 50000) * dt * thermal;
    }

    // ── vibration, in the units of the cockpit gauge (0 to 5) ──
    {
      const imbalance = (this.faults.fanDamage ? 4.3 : 0.35) * n1 * n1 + 1.2 * this.surging;
      this.vibN1 = approach(this.vibN1, imbalance, dt, 0.5);
      this.vibN2 = approach(this.vibN2, 0.3 * n2 * n2 + 0.8 * this.surging + 2.5 * this.bearingDamage, dt, 0.5);
    }

    // ── metal and probe temperatures ──
    if (dt > 0) {
      const flowing = 1 - Math.exp(-g.W4 / 4);
      const dth = dt * thermal;
      const soak = (T: number, gas: number, tauGas: number, tauRoom: number, dtGas = dth): number => T + ((gas - T) * flowing * dtGas) / tauGas + ((amb.T - T) * dth) / tauRoom;
      this.Tegt = approach(this.Tegt, flowing > 0.08 ? g.T45 + 200 * this.torch : this.Tlpt, dt, 0.6 + 6 * (1 - flowing));
      this.TfanCase = soak(this.TfanCase, 0.6 * g.T13 + 0.4 * amb.T, 30, 600);
      this.ThpcCase = soak(this.ThpcCase, 0.85 * g.T3 + 0.15 * g.T25, 25, 900);
      this.Tliner = soak(this.Tliner, 0.5 * g.T4 + 0.5 * g.T3, 8, 900);
      // the blades are cooled by air from the compressor, which works only once there is pressure behind it
      const cooling = 0.55 * smoothstep(1.6e5, 8e5, g.P3);
      this.Tblade = soak(this.Tblade, g.T4 - cooling * (g.T4 - g.T3), 3, 700, dt);
      this.Tdisc = soak(this.Tdisc, 0.35 * g.T4 + 0.65 * g.T3, 60, 1500);
      this.Tlpt = soak(this.Tlpt, 0.5 * (g.T45 + g.T5), 15, 900);
      this.Tnozzle = soak(this.Tnozzle, 0.9 * g.T5 + 0.1 * amb.T, 15, 800);
      if (this.Tblade > BLADE_LIMIT) {
        const x = (this.Tblade - BLADE_LIMIT) / 100;
        this.turbineDamage = Math.min(1, this.turbineDamage + (0.012 + (x * x) / 6) * dt);
        this.overTempTime += dt;
        if (this.overTempTime > 0.5) this.msg('alert', 'Turbine over-temperature: the high-pressure turbine blades are hotter than their metal can stand. Reduce thrust, or shut the start lever if starting.', 'overtemp', 6);
        if (this.turbineDamage >= 1) this.msg('alert', 'The high-pressure turbine blades have burned. The engine has lost much of its power. Reset the bench to repair.', 'burned', 1e9);
      } else this.overTempTime = 0;
    }

    this.running = this.lit && n2 > N2_CUTOUT - 0.04 && !this.startMode;
    if (dt > 0) this.diagnose(dt);
    this.publish();
    this.time += dt;
  }

  private surge(): void {
    const g = this.gas.s;
    this.stallCut = Math.min(this.stallCut, 0.72);
    this.hpcStallTimer = 0.12;
    this.surging = 1;
    this.surgeCount++;
    this.signal('surge', { intensity: clamp01((g.PRhpc - 1) / 10), where: 1 });
    this.msg('alert', 'Compressor stall: the flow through the core compressor has broken down and blown back with a bang.', 'surge', 6);
    this.surgeRun++;
    if (this.lit && this.surgeRun >= 30) {
      this.lit = false;
      this.signal('flameout');
      this.msg('alert', 'Flame-out: the stalling went on until it blew the flame out.', 'flameout', 4);
    }
  }

  private boosterStall(): void {
    const g = this.gas.s;
    this.stallCut = Math.min(this.stallCut, 0.85);
    this.boosterStallTimer = 0.1;
    this.surging = Math.max(this.surging, 0.6);
    this.stallCount++;
    this.signal('surge', { intensity: clamp01((g.PRbooster - 1) / 3), where: 0 });
    this.msg(
      'alert',
      this.faults.vbvStuck
        ? 'Booster stall: the core has slowed faster than the fan, and with the bleed valves shut the booster has nowhere to put its air.'
        : 'Booster stall: the booster is pushing more air than the core compressor will take.',
      'booster-stall',
      6,
    );
  }

  private combustion(dt: number, sparkGood: boolean): void {
    const g = this.gas.s;
    const air = Math.max(0, g.W3 - g.Wbleed);
    const farAll = air > 0.05 ? this.fuelFlow / air : this.fuelFlow > 0 ? 1 : 0;
    const phiPrimary = farAll / 0.27 / FAR_STOICH;
    if (this.fuelFlow > 0) this.fuelOnTime += dt;
    else this.fuelOnTime = 0;

    if (this.lit) {
      const leanLimit = LEAN_LIMIT * (1 + 0.5 * (1 - smoothstep(1.2e5, 2.6e5, g.P3)));
      let why = '';
      if (this.inputs.startLever < 0.5 && (this.fuelFlow < 0.008 || farAll < leanLimit)) why = 'The start lever is at CUTOFF: this is the normal way to stop.';
      else if (this.fuelFlow < 0.008) why = this.tank <= 0 ? 'The tank is empty.' : 'No fuel is reaching the burners.';
      else if (farAll < leanLimit) why = 'Too little fuel for the air passing through: the flame went out lean.';
      if (why) {
        this.lit = false;
        this.signal('flameout');
        const normal = this.inputs.startLever < 0.5;
        this.msg(normal ? 'info' : 'alert', `${normal ? 'Flame out.' : 'Flame-out.'} ${why}`, 'flameout', 3);
      }
      const excess = Math.max(0, this.fuelFlow - g.burned);
      this.torch = approach(this.torch, clamp01(excess / 0.12 + this.pooled / 0.5), dt, 0.15);
      this.pooled = Math.max(0, this.pooled - 0.5 * dt);
    } else {
      this.torch = approach(this.torch, 0, dt, 0.3);
      this.pooled = Math.max(0, this.pooled + this.fuelFlow * 0.7 * dt - this.pooled * (0.002 + 0.12 * smoothstep(2, 5, g.W3)) * dt);
      if (sparkGood && this.fuelFlow > 0.02 && air > 0.6) {
        const mixture = smoothstep(0.3, 0.65, phiPrimary) * (1 - smoothstep(3.2, 4.5, phiPrimary));
        // a flame kernel has to survive the draught: easy at cranking speed, hard at high flow and low pressure
        const draught = 1 - smoothstep(0.32, 0.6, g.nHpc * (101325 / Math.max(g.P3, 4e4)));
        if (this.rng() < 1.2 * mixture * draught * dt) {
          this.lit = true;
          const wet = this.pooled;
          this.signal('lightoff', { torch: clamp01(wet / 0.6) });
          if (wet > 0.25) this.msg('warn', 'Light-off with fuel lying in the engine: it burns off behind the turbine as a long flame.', 'torching', 10);
          else this.msg('good', 'Light-off: the exhaust gas temperature is rising.', 'lightup', 5);
        }
      }
    }
  }

  private diagnose(dt: number): void {
    const inp = this.inputs;
    const n2 = this.n2;
    const egtC = this.Tegt - K;

    if (this.running && !this.wasRunning) this.msg('good', `Engine running. It settles at ground idle: N2 about ${Math.round(N2_IDLE * 100)} %, N1 about ${Math.round(runningN1(N2_IDLE) * 100)} %.`, 'running', 5);
    this.wasRunning = this.running;

    if (this.startValveOpen) {
      if (this.startAttempt && !this.lit && this.fuelOnTime > 10) {
        this.msg(
          'warn',
          this.faults.igniters
            ? 'No light-off: fuel is flowing but the igniters give no spark. Fuel is collecting in the engine. Start lever to CUTOFF and motor the engine for a minute to blow it out.'
            : 'No light-off after 10 s of fuel. Start lever to CUTOFF and motor the engine to blow the fuel out before trying again.',
          'wet-start',
          12,
        );
      }
      if (!this.lit && inp.startLever < 0.5 && n2 > 0.2 && this.startTime > 8) {
        this.msg('info', 'N2 is above 20 % and the oil pressure is up: start lever to IDLE to admit fuel.', 'need-fuel', 15);
      }
      if (this.lit && n2 < N2_CUTOUT - 0.05) {
        // alight but not accelerating: a hung start
        const accel = this.outputs.n2 !== undefined ? (n2 - this.outputs.n2) / dt : 0;
        if (accel < 0.0015) this.hungTime += dt;
        else this.hungTime = Math.max(0, this.hungTime - dt);
        if (this.hungTime > 8) this.msg('alert', 'Hung start: alight, but the core has stopped accelerating below starter cut-out, and the exhaust gas temperature is climbing. Start lever to CUTOFF.', 'hung', 10);
      }
      if (n2 < 0.12 && this.startTime > 20 && !this.lit) {
        const why = this.ductPressure - this.amb.p < 1e5 ? ' There is too little pressure in the bleed duct: is the APU bleed on, and are the air-conditioning packs off?' : '';
        this.msg('warn', `The starter is hardly turning the engine.${why}`, 'slow-crank', 15);
      }
    } else this.hungTime = 0;
    if (this.lit && n2 < 0.5 && egtC > EGT_START_LIMIT) {
      this.msg('alert', `Hot start: exhaust gas temperature above the ${EGT_START_LIMIT} °C starting limit. Start lever to CUTOFF at once.`, 'hot-start', 6);
    }
    if (this.startValveOpen && inp.startLever > 0.5 && n2 < 0.15 && this.fuelFlow > 0.01) {
      this.msg('warn', 'Fuel admitted with the core still too slow: there is hardly any air to carry the heat away. Wait for 20 % N2.', 'early-fuel', 15);
    }
    if (inp.startSwitch > 0.5 && inp.startSwitch < 1.5 && this.ductPressure - this.amb.p < 0.3e5 && n2 < 0.1) {
      this.msg('info', 'The start valve is open but the bleed duct is empty: switch on the APU bleed.', 'no-duct', 12);
    }

    if (this.n1 > N1_MAX) this.msg('alert', `N1 overspeed: above ${Math.round(N1_MAX * 100)} %. The fan blades' roots carry tonnes each at this speed.`, 'n1-over', 8);
    if (n2 > N2_MAX) this.msg('alert', `N2 overspeed: above ${Math.round(N2_MAX * 100)} %.`, 'n2-over', 8);
    if (this.running && egtC > EGT_LIMIT) {
      this.msg('alert', `Exhaust gas temperature above the ${EGT_LIMIT} °C limit. ${this.faults.hotSection ? 'The engine has lost its margin: its turbine is worn.' : 'Reduce thrust.'}`, 'egt-high', 10);
    }
    if (this.vibN1 > VIB_LIMIT) this.msg('warn', 'Fan vibration high: the fan is out of balance.', 'vib', 20);
    if (this.fuelLimit === 'starved' && n2 > 0.3) this.msg('warn', 'Fuel starvation: without the tank pumps the engine cannot draw the fuel it is asking for at this height.', 'starved', 15);
    if (this.tank <= 0) this.msg('warn', 'The fuel tank is empty.', 'tank', 30);
    if (this.running && this.oilPressure < 0.9e5 && !this.faults.oilLeak) this.msg('warn', 'Oil pressure is low.', 'oil-low', 20);
  }

  private publish(): void {
    const o = this.outputs;
    const g = this.gas.s;
    const master = this.inputs.battery > 0.5;
    o.n1 = this.n1;
    o.n2 = this.n2;
    o.rpm1 = this.omega1 * 9.549297;
    o.rpm2 = this.omega2 * 9.549297;
    o.n1Target = this.n1Target;
    o.egt = this.Tegt - K;
    o.tet = g.T4 - K;
    o.t3 = g.T3 - K;
    o.t25 = g.T25 - K;
    o.thrust = g.thrust;
    o.thrustBypass = g.thrustBypass;
    o.thrustCore = g.thrustCore;
    o.bypassShare = g.thrust > 500 && g.thrustBypass > 0 ? clamp01(g.thrustBypass / (g.thrustBypass + Math.max(0, g.thrustCore))) : 0;
    o.bpr = g.W25 > 0.5 ? (g.W13 + g.Wvbv) / Math.max(0.5, g.W3) : 0;
    o.fuelFlow = this.fuelFlow;
    o.airFlow = g.W2;
    o.coreFlow = g.W3;
    o.p3 = g.P3;
    o.fanPR = g.PRfan;
    o.opr = g.P3 / this.P2;
    o.hpcMargin = this.hpcStallTimer > 0 ? 0 : clamp01(margin(g.PRhpc, g.surgeHpc));
    o.boosterMargin = this.boosterStallTimer > 0 ? 0 : clamp01(margin(g.PRbooster, g.surgeBooster));
    o.jetBypass = g.V18;
    o.jetCore = g.V8;
    o.tsfc = g.thrust > 2000 && this.fuelFlow > 0 ? (this.fuelFlow / g.thrust) * 1e6 : 0;
    o.fuelPressure = this.fuelPressure;
    o.fuelQty = this.tank;
    o.oilPressure = this.oilPressure;
    o.oilTemp = this.Toil - K;
    o.oilQty = this.oilQty;
    o.vibN1 = this.vibN1;
    o.vibN2 = this.vibN2;
    o.ductPressure = this.ductPressure - this.amb.p;
    o.bleedFlow = g.Wbleed;
    o.volts = master ? Math.max(0, this.busVolts) : 0;
    o.amps = master ? this.battAmps : 0;
    o.battery = this.soc;
    o.lit = this.lit ? 1 : 0;
    o.running = this.running ? 1 : 0;
    o.startValve = this.startValveOpen ? 1 : 0;
    o.starter = this.starterEngaged ? 1 : 0;
    o.igniting = this.igniting ? 1 : 0;
    o.vbv = this.vbv;
    o.reverser = this.reverser;
    o.surging = this.surging;
    o.surges = this.surgeCount;
    o.stalls = this.stallCount;
    o.torch = this.torch;
    o.pooled = this.pooled;
    o.seized = this.seized ? 1 : 0;
    o.turbineDamage = this.turbineDamage;
    o.starterFailed = this.starterFailed ? 1 : 0;
    o.eec = this.eecPowered ? 1 : 0;
    o.limited = this.fuelLimit === 'acc' ? 1 : this.fuelLimit === 'dec' ? -1 : 0;
    o.mach = this.inputs.airspeed / Math.sqrt(1.4 * R_AIR * this.amb.T);
    o.ratedThrust = SIZING.thrust;
    o.takeoffN1 = this.takeoffN1();
    o.idleN1 = runningN1(N2_IDLE) * Math.sqrt(this.T2 / T_REF);
  }
}
