import { TROPOPAUSE, atmosphere } from '../../core/atmosphere';
import { approach, clamp, clamp01, lookup, makeRng, smoothstep } from '../../core/mathx';
import type { EngineSim } from '../../core/types';
import { CP_AIR, CP_GAS, FAR_STOICH, LHV, R_GAS, T_REF } from '../shared/gasTurbine';
import { SimBase } from '../shared/simBase';
import {
  A8_MAX,
  A8_MIN,
  BUCKET,
  DESIGN,
  ETA_REHEAT,
  type GasInput,
  type GasState,
  HEALTHY,
  OMEGA1,
  OMEGA2,
  OlympusGas,
  SIZING,
  a8Schedule,
  burnerEfficiency,
  corrected1,
  corrected2,
  margin,
  spoolPowers,
  staticInput,
  steadyAt,
} from './cycle';
import { ENVIRONMENT, INPUT_DEFAULTS } from './inputs';
import { type IntakeState, RAMP_TRAVEL, doorSchedule, rampSchedule, solveIntake } from './intake';
import { EGT_START_LIMIT, FACE_AREA, N1_MAX, N2_CUTOUT, N2_IDLE, N2_MAX, RATINGS, REHEAT_CUT, REHEAT_N1, TMO, VIB_LIMIT } from './spec';

/**
 * Simulation of the Olympus 593 with its intake and its nozzles, from standing
 * still at sea level to Mach 2 at 18 km.
 *
 * `cycle.ts` solves the gas path and `intake.ts` the shocks. What changes
 * slowly, or is moved by a control, is here: the two spools, the fuel, the
 * primary nozzle that keeps the spools in step, the reheat, the buckets of the
 * secondary nozzle, the ramps and the spill door of the intake.
 *
 * The engine is controlled as on the aircraft. The throttle asks for a speed
 * of the high-pressure spool; the fuel control meets it, within the limits of
 * the rating selected. The primary nozzle holds the ratio of the jet pipe
 * pressure to the compressor delivery pressure at what the running line asks
 * for at that speed: that fixes what the low-pressure turbine does, and so N1.
 * When the reheat lights, the hot gas needs more room, and the same control
 * opens the nozzle: the turbines never notice.
 */

export const FAULT_IDS = ['fodDamage', 'nozzleJam', 'rampJam', 'bucketJam', 'reheatIgniter', 'accelLimiter', 'hotSection', 'igniters', 'oilLeak'] as const;

/** spool inertias, kg m2 */
const INERTIA_LP = 165;
const INERTIA_HP = 118;
const STEP = 0.004;
const K = 273.15;

/** fuel feeding one engine, litres */
const TANK_LITRES = 30000;
const KEROSENE = 0.8; // kg per litre
const OIL_CAPACITY = 21; // litres
const BATTERY_AH = 40;
const MIN_FUEL = 0.12;
/** the air turbine starter: torque on the high-pressure spool at standstill with 3 bar in the hose, N m, and the speed at which it runs free */
const STARTER_TORQUE = 2250;
const STARTER_FREE = 0.42;
/** metal temperature above which the high-pressure turbine blades creep and burn, K */
const BLADE_LIMIT = 1215;
/** full travel of the buckets, of the primary nozzle, of the ramps and of the spill door, seconds */
const BUCKET_TIME = 2.6;
const NOZZLE_TIME = 1.3;
const RAMP_TIME = 5;
const DOOR_TIME = 1.6;
/** air for the cabin, kg/s */
const BLEED_FLOW = 1.6;
const LEAN_LIMIT = 0.0036;
/** fuel sprayed in for light-off, kg/s, and the rate the engine is run up from light-off to idle, per second */
const LIGHTOFF_FUEL = 0.13;
const START_RATE = 0.018;
/** N2 the start is held at with DEBOW selected, and how long the shafts take to straighten there, s */
const DEBOW_N2 = 0.31;
const DEBOW_TIME = 60;
/** the speed governor's gains: fuel per unit of delivery pressure for each unit of speed error, and that per second */
const GOV_P = 7e-6;
const GOV_I = 5e-6;
/** seconds of lead the governor takes on the spool's acceleration */
const N2_LEAD = 0.35;
const DECEL_RATE = 0.09;
/** reheat: seconds of light-up at the fixed ratio, and how long the control waits for a flame before it gives up */
const LIGHTUP_TIME = 3.5;
const LIGHTUP_RATIO = 0.45;
const NO_LIGHT_TIME = 4;
const GENERATOR_LOAD = 50e3;
/** highest dynamic pressure the airframe is allowed, Pa: it limits the Mach number low down */
const Q_LIMIT = 36e3;

// ───────────────────────────── schedules ─────────────────────────────

interface Schedules {
  /** corrected N2 (fraction of the design speed) the tables are given at */
  n2: number[];
  /** the steady running line with the nozzle on its schedule: corrected N1, and the ratio P5/P3 that keeps the engine on it */
  n1: number[];
  ratio: number[];
  steady: number[];
  /** most and least fuel per unit of delivery pressure the control allows, kg/s per Pa */
  acc: number[];
  dec: number[];
}

let schedules: Schedules | null = null;

/** The control's schedules, found on the test bed as on the turbofan (see its `sim.ts`). */
function buildSchedules(): Schedules {
  const s: Schedules = { n2: [], n1: [], ratio: [], steady: [], acc: [], dec: [] };
  const base = staticInput();
  const line: { x: number; n1: number; ratio: number; fuel: number; air: number }[] = [];
  let guess: { n1: number; fuel: number } | undefined;
  for (let x = 1.1; x > 0.44; x -= 0.02) {
    const p = steadyAt(x * DESIGN.n2, { ...base, a8: -1 }, guess);
    if (!p) continue;
    guess = { n1: p.n1, fuel: p.fuel };
    line.unshift({ x, n1: p.n1 / DESIGN.n1, ratio: p.state.P5 / p.state.P3, fuel: p.fuel, air: p.state.W3 / p.state.P3 });
  }
  type Key = 'n1' | 'ratio' | 'fuel' | 'air';
  const along = (x: number, key: Key): number => {
    const a = line[0];
    if (x <= a.x) return key === 'n1' ? a.n1 * Math.pow(x / a.x, 1.5) : key === 'fuel' ? 0 : key === 'ratio' ? a.ratio + (1 - a.ratio) * (1 - x / a.x) : a.air;
    for (let k = 1; k < line.length; k++) if (x <= line[k].x) return line[k - 1][key] + ((line[k][key] - line[k - 1][key]) * (x - line[k - 1].x)) / (line[k].x - line[k - 1].x);
    return line[line.length - 1][key];
  };
  const gas = new OlympusGas(base);
  for (let x = 0.15; x < 1.111; x += 0.03) {
    const n1 = along(x, 'n1');
    const input: GasInput = { ...base, n1: n1 * DESIGN.n1, n2: x * DESIGN.n2, lit: true, a8: a8Schedule(x), fuel: 0.1 };
    const hot = K + 540 + 235 * smoothstep(0.45, 0.8, x);
    const ok = (fuel: number): boolean => {
      input.fuel = fuel;
      gas.settle(input, 16, 0.02);
      const st = gas.s;
      return margin(st.PRhpc, st.surgeHpc) > 0.1 && margin(st.PRlpc, st.surgeLpc) > 0.06 && st.T5 < hot && st.T4 < 1560;
    };
    let lo = 0.02;
    let hi = 10;
    for (let k = 0; k < 20; k++) {
      const mid = 0.5 * (lo + hi);
      if (ok(mid)) lo = mid;
      else hi = mid;
    }
    ok(lo);
    s.n2.push(x);
    s.n1.push(n1);
    s.ratio.push(along(x, 'ratio'));
    s.steady.push(along(x, 'fuel'));
    s.acc.push(lo / gas.s.P3);
    s.dec.push(1.5 * LEAN_LIMIT * along(x, 'air'));
  }
  return s;
}

export function fuelSchedules(): Schedules {
  return (schedules ??= buildSchedules());
}

/** Corrected N1 (fraction of its design speed) on the running line at corrected N2. */
export const runningN1 = (n2c: number): number => lookup(fuelSchedules().n2, fuelSchedules().n1, n2c);

/** Reheat fuel as a share of the main fuel, by the temperature of the air at the intake in deg C: less and less as the aircraft goes faster. */
export function reheatRatio(rating: number, T2: number): number {
  if (rating >= 3) return 0.57;
  if (rating === 2) return 0.52;
  return 0.6 - 0.3 * clamp01((T2 - K - 54) / (107 - 54));
}

/** Angle of the secondary nozzle's buckets by Mach number, degrees. */
export const bucketSchedule = (mach: number): number => BUCKET.takeoff * (1 - clamp01((mach - 0.55) / 0.55));

// ───────────────────────────── the simulation ─────────────────────────────

export class OlympusSim extends SimBase implements EngineSim {
  protected override maxEvents = 2000;
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};

  // ── spools ──
  omega1 = 0;
  omega2 = 0;
  theta1 = 0;
  theta2 = 0;
  /** speeds as the gauges show them, fractions of 100 % */
  n1 = 0;
  n2 = 0;
  seized = false;

  // ── gas path ──
  readonly gas: OlympusGas;
  readonly gasIn: GasInput;
  lit = false;
  fuelFlow = 0;
  pooled = 0;
  torch = 0;
  /** seconds left of the present surge cycle of each compressor */
  lpcStallTimer = 0;
  hpcStallTimer = 0;
  surging = 0;
  surgeCount = 0;
  private surgeRun = 0;
  private cleanTime = 0;
  private fuelOnTime = 0;

  // ── intake ──
  intake: IntakeState = solveIntake({ mach: 0, p: 101325, T: 288, ramp: 0, door: 0, W2: 0, P2: 101325 });
  mach = 0;
  v0 = 0;
  /** ramp angle, degrees, and spill door, 0 shut .. 1 open */
  ramp = 0;
  door = 0;
  /** 0..1: the shocks are being thrown in and out of the mouth */
  buzz = 0;
  buzzCount = 0;
  private buzzPhase = 0;
  T2 = 288;
  P2 = 101325;

  // ── nozzles and reheat ──
  /** throat area of the primary nozzle, m2 */
  a8 = SIZING.a8;
  private a8Trim = 1;
  /** bucket angle, degrees */
  buckets = BUCKET.takeoff;
  private reverseWas = 0;
  reheatFuel = 0;
  reheatLit = false;
  /** seconds since the reheat was called for, and whether the control has given up on it */
  private reheatTimer = 0;
  reheatCancelled = false;
  /** 0..1 heat of the reheat flame, for the display */
  reheatGlow = 0;

  // ── fuel and control ──
  tank = TANK_LITRES;
  fuelPressure = 0;
  private governorRatio = 0;
  private startFuel = 0;
  startMode = true;
  private n2Rate = 0;
  private n2Prev = 0;
  private stallCut = 1;
  n2Target = 0;
  /** why the fuel flow is what it is: 'n2', 'idle', 'n1', 'egt', 'acc', 'dec', 'start', 'debow', 'off', 'starved' */
  fuelLimit = 'off';
  /** Mach number the airframe allows at this height; the bench will not go beyond it */
  machAllowed = 9;

  // ── starting ──
  airPressure = 0;
  startValveOpen = false;
  starterEngaged = false;
  igniting = false;
  private startAttempt = false;
  private startTime = 0;
  private hungTime = 0;
  /** 0 straight .. 1: how far the shafts have bent while the hot engine stood still */
  bow = 1;
  bleedFlow = 0;

  // ── temperatures, K ──
  Tegt = 288;
  TlpcCase = 288;
  ThpcCase = 288;
  Tliner = 288;
  Tblade = 288;
  Tdisc = 288;
  Tpipe = 288;
  Tnozzle = 288;
  Tsecondary = 288;
  Tintake = 288;
  Toil = 288;
  turbineDamage = 0;
  rubDamage = 0;
  private overTempTime = 0;
  private egtHighTime = 0;

  // ── oil and vibration ──
  oilQty = OIL_CAPACITY;
  oilPressure = 0;
  bearingDamage = 0;
  private lowOilTime = 0;
  vibration = 0;

  // ── electrical ──
  soc = 0.9;
  busVolts = 0;
  battAmps = 0;

  amb = atmosphere(0, 15);
  running = false;
  private wasRunning = false;
  private rng = makeRng(19690302);
  private acc = 0;

  constructor() {
    super();
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.gasIn = staticInput();
    this.gas = new OlympusGas(this.gasIn);
    this.reset();
  }

  get cycle(): GasState {
    return this.gas.s;
  }

  // ───────────────────────────── public API ─────────────────────────────

  trigger(_id: string): void {}

  setFault(id: string, active: boolean): void {
    if (!(id in this.faults)) return;
    const was = this.faults[id];
    this.faults[id] = active;
    if (active === was) return;
    if (id === 'oilLeak' && !active) this.oilQty = OIL_CAPACITY;
  }

  reset(): void {
    for (const k of Object.keys(INPUT_DEFAULTS)) {
      if ((ENVIRONMENT as readonly string[]).includes(k)) continue;
      this.inputs[k] = INPUT_DEFAULTS[k];
    }
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.amb = atmosphere(this.inputs.altitude, this.inputs.oat);
    const T = this.amb.T;
    this.time = 0;
    this.omega1 = this.omega2 = this.theta1 = this.theta2 = this.n1 = this.n2 = 0;
    this.seized = false;
    this.lit = false;
    this.fuelFlow = this.pooled = this.torch = 0;
    this.lpcStallTimer = this.hpcStallTimer = this.surging = 0;
    this.surgeCount = this.surgeRun = this.cleanTime = this.fuelOnTime = 0;
    this.ramp = this.door = this.buzz = this.buzzPhase = this.buzzCount = 0;
    this.a8 = A8_MAX;
    this.a8Trim = 1;
    this.buckets = BUCKET.takeoff;
    this.reverseWas = 0;
    this.reheatFuel = this.reheatTimer = this.reheatGlow = 0;
    this.reheatLit = this.reheatCancelled = false;
    this.tank = TANK_LITRES;
    this.fuelPressure = 0;
    this.governorRatio = this.startFuel = 0;
    this.startMode = true;
    this.n2Rate = this.n2Prev = 0;
    this.stallCut = 1;
    this.n2Target = 0;
    this.fuelLimit = 'off';
    this.airPressure = 0;
    this.startValveOpen = this.starterEngaged = this.igniting = this.startAttempt = false;
    this.startTime = this.hungTime = 0;
    this.bow = 1;
    this.bleedFlow = 0;
    this.Tegt = this.TlpcCase = this.ThpcCase = this.Tliner = this.Tblade = this.Tdisc = this.Tpipe = this.Tnozzle = this.Tsecondary = this.Tintake = this.Toil = T;
    this.turbineDamage = this.rubDamage = this.overTempTime = this.egtHighTime = 0;
    this.oilQty = OIL_CAPACITY;
    this.oilPressure = 0;
    this.bearingDamage = this.lowOilTime = this.vibration = 0;
    this.soc = 0.9;
    this.busVolts = this.battAmps = 0;
    this.running = this.wasRunning = false;
    this.clearEvents();
    this.acc = 0;
    const gi = this.gasIn;
    Object.assign(gi, staticInput());
    this.T2 = gi.T2 = T;
    this.P2 = gi.P2 = this.amb.p;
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

  /** On the ground: reverse power may be used. */
  get onGround(): boolean {
    return this.inputs.altitude < 5;
  }

  /** Speeds corrected to the air at the engine face, as fractions of the design speeds. */
  get n1Corrected(): number {
    return corrected1(this.n1, this.T2);
  }
  get n2Corrected(): number {
    return corrected2(this.n2, this.T2);
  }

  get rating() {
    return RATINGS[clamp(Math.round(this.inputs.rating), 0, RATINGS.length - 1)];
  }

  /** N2 at full throttle: the design speed for the temperature of the air, but no more than the rating's own limit. */
  fullN2(): number {
    const r = this.rating;
    return Math.min(r.n2, r.n2c * DESIGN.n2 * Math.sqrt(this.T2 / T_REF));
  }

  /** N2 with the throttle closed. High up the engine idles faster: the thin air would not keep it alight otherwise. */
  idleN2(): number {
    const hot = Math.sqrt(this.T2 / T_REF);
    const high = 0.17 * smoothstep(6000, 14000, this.inputs.altitude);
    return Math.min(0.9, (N2_IDLE + high) * Math.max(1, hot));
  }

  // ───────────────────────────── one step ─────────────────────────────

  private advance(dt: number): void {
    const inp = this.inputs;
    const amb = (this.amb = atmosphere(inp.altitude, inp.oat));
    const n1 = (this.n1 = this.omega1 / OMEGA1);
    const n2 = (this.n2 = this.omega2 / OMEGA2);
    const g = this.gas.s;
    const sch = fuelSchedules();
    const thermal = clamp(inp.warmup, 1, 30);

    this.air(dt, g);
    const n2c = this.n2Corrected;

    // ── electrical ──
    const master = inp.battery > 0.5;
    const vOc = 23.2 + 2.5 * this.soc - 16 * (1 - smoothstep(0, 0.12, this.soc));
    const rInt = 0.012 / (0.15 + 0.85 * this.soc);
    const generating = master && inp.generator > 0.5 && n2 > 0.5;
    const load = master ? 18 + (inp.fuelPumps > 0.5 ? 16 : 0) + (this.igniting ? 4 : 0) : 0;
    if (generating) {
      this.battAmps = clamp((28 - vOc) / 0.05, 0, 80);
      this.busVolts = 28;
    } else {
      this.battAmps = -load;
      this.busVolts = master ? vOc + this.battAmps * rInt : 0;
    }
    this.soc = clamp01(this.soc + (this.battAmps * dt) / (BATTERY_AH * 3600));
    const busLive = master && this.busVolts > 18;
    /** the engine's electronic controls: from the aircraft, or from the engine's own small alternator once it turns */
    const powered = busLive || n2 > 0.25;

    // ── starter: air from a ground cart, through a turbine on the gearbox, into the high-pressure spool ──
    const starting = inp.startSwitch > 0.5 && inp.startSwitch < 1.5 && powered;
    const cart = inp.startAir > 0.5 ? 3e5 : 0;
    this.airPressure = approach(this.airPressure, cart - (this.startValveOpen ? 0.35e5 : 0) * (cart > 0 ? 1 : 0), dt, 0.3);
    if (starting !== this.startValveOpen) {
      this.startValveOpen = starting;
      this.signal(starting ? 'starterOn' : 'starterOff');
      if (starting) {
        this.startTime = 0;
        this.startAttempt = true;
        this.hungTime = 0;
      }
    }
    let starterTorque = 0;
    this.starterEngaged = starting && this.airPressure > 0.3e5 && n2 < STARTER_FREE - 0.01;
    if (this.starterEngaged) starterTorque = STARTER_TORQUE * (this.airPressure / 3e5) * Math.max(0, 1 - n2 / STARTER_FREE);
    if (starting) {
      this.startTime += dt;
      if (n2 >= N2_CUTOUT) {
        inp.startSwitch = 0;
        this.msg('info', `The start switch has returned to OFF at ${Math.round(n2 * 100)} % N2: the engine sustains itself.`, 'cutout', 5);
      }
    }

    // ── ignition ──
    const fuelOn = inp.hpValve > 0.5;
    this.igniting = powered && (inp.startSwitch > 1.5 || (starting && fuelOn && n2 > 0.08));
    const sparkGood = this.igniting && !this.faults.igniters;

    // ── fuel supply ──
    const pumpsOn = busLive && inp.fuelPumps > 0.5;
    const tankHas = this.tank > 0;
    this.fuelPressure = approach(this.fuelPressure, tankHas && pumpsOn ? 2.2e5 : 0, dt, 0.4);
    const supplyMax = !tankHas ? 0 : pumpsOn ? 15 : 3.2 * Math.pow(amb.p / 101325, 2);

    this.moveBuckets(dt, n2);
    this.control(dt, n2, n2c, g, sch, fuelOn && powered, supplyMax);
    this.reheat(dt, n1, supplyMax);
    this.fuelFlow = this.fuelFlow < 1e-4 ? 0 : this.fuelFlow;
    this.tank = Math.max(0, this.tank - ((this.fuelFlow + this.reheatFuel) * dt) / KEROSENE);
    this.primaryNozzle(dt, n2, n2c, g, sch, powered);

    // ── the gas path ──
    const gi = this.gasIn;
    this.bleedFlow = inp.bleed > 0.5 && this.lit && n2 > 0.5 ? BLEED_FLOW : 0;
    gi.n1 = n1;
    gi.n2 = n2;
    gi.T2 = this.T2;
    gi.P2 = this.P2;
    gi.pAmb = amb.p;
    gi.v0 = this.v0;
    gi.mach = this.mach;
    gi.fuel = this.fuelFlow;
    gi.lit = this.lit;
    gi.reheatFuel = this.reheatFuel;
    gi.reheatLit = this.reheatLit;
    gi.bleed = this.bleedFlow;
    gi.a8 = this.a8;
    gi.buckets = this.buckets;
    const rub = clamp01(this.rubDamage);
    gi.lpc = this.faults.fodDamage ? { wear: 1, weak: 0.4 } : HEALTHY;
    gi.hpc = rub > 0.01 ? { wear: rub, weak: 0.3 * rub } : HEALTHY;
    gi.hptHealth = (this.faults.hotSection ? 0.965 : 1) * (1 - 0.4 * clamp01(this.turbineDamage));
    gi.distortion = this.buzz;
    gi.lpcStall = this.lpcStallTimer > 0 ? Math.sin(Math.PI * clamp01(1 - this.lpcStallTimer / 0.14)) : 0;
    gi.hpcStall = this.hpcStallTimer > 0 ? Math.sin(Math.PI * clamp01(1 - this.hpcStallTimer / 0.12)) : 0;
    if (dt > 0) this.gas.step(gi, dt);
    else this.gas.evaluate(gi);

    // ── surge ──
    const lpcOver = g.PRlpc > g.surgeLpc && n1 > 0.2;
    const hpcOver = g.PRhpc > g.surgeHpc && n2 > 0.2;
    if (this.lpcStallTimer > 0) this.lpcStallTimer -= dt;
    if (this.hpcStallTimer > 0) this.hpcStallTimer -= dt;
    if (dt > 0 && !this.seized && this.lpcStallTimer <= 0 && this.hpcStallTimer <= 0 && (lpcOver || hpcOver)) this.surge(lpcOver);
    this.surging *= Math.exp(-dt / 0.6);
    if (lpcOver || hpcOver) this.cleanTime = 0;
    else if ((this.cleanTime += dt) > 1.2) this.surgeRun = 0;

    if (dt > 0) this.combustion(dt, sparkGood);

    // ── the spools ──
    if (this.seized) {
      this.omega1 = Math.max(0, this.omega1 - 60 * dt);
      this.omega2 = 0;
    } else if (dt > 0) {
      const p = spoolPowers(g, n2, generating ? GENERATOR_LOAD : 0);
      const w1 = Math.max(this.omega1, 25);
      const w2 = Math.max(this.omega2, 35);
      const drag1 = 10 + 0.12 * this.omega1;
      const drag2 = (12 + 0.05 * this.omega2) * (1 + 6 * this.bearingDamage * this.bearingDamage) + 140 * this.bow * smoothstep(0.35, 0.6, n2);
      this.omega1 = Math.max(0, this.omega1 + ((p.lp / w1 - drag1) / INERTIA_LP) * dt);
      this.omega2 = Math.max(0, this.omega2 + ((p.hp / w2 - drag2 + starterTorque) / INERTIA_HP) * dt);
      this.theta1 = (this.theta1 + this.omega1 * dt) % (Math.PI * 2);
      this.theta2 = (this.theta2 + this.omega2 * dt) % (Math.PI * 2);
    }

    if (dt > 0) {
      this.lubrication(dt, thermal, n2);
      this.shafts(dt, thermal, n1, n2);
      this.metal(dt, thermal, g);
    }
    this.running = this.lit && !this.startMode && n2 > N2_IDLE - 0.04;
    if (dt > 0) this.diagnose(dt);
    this.publish();
    this.time += dt;
  }

  /** The air ahead of the engine: flight speed, shocks, ramps, spill door, and what reaches the engine face. */
  private air(dt: number, g: GasState): void {
    const inp = this.inputs;
    const amb = this.amb;
    // low down the air is too dense for the airframe to go fast in: there the bench holds the Mach number back
    this.machAllowed = Math.min(2.2, Math.sqrt(Q_LIMIT / (0.7 * amb.p)));
    this.mach = Math.min(inp.mach, this.machAllowed);
    if (inp.mach > this.machAllowed + 0.02) this.msg('info', `At this height the airframe may go no faster than Mach ${this.machAllowed.toFixed(2)}: the air is too dense. Climb to go faster.`, 'envelope', 20);
    this.v0 = this.mach * Math.sqrt(1.4 * R_GAS * amb.T);
    const ram = 1 + 0.2 * this.mach * this.mach;
    this.T2 = amb.T * ram;

    // the intake computer sets the ramps by the Mach number and opens the door by what is left over
    const auto = inp.intakeAuto > 0.5;
    const rampAsk = auto ? rampSchedule(this.mach) : clamp01(inp.ramp) * RAMP_TRAVEL;
    const doorAsk = auto ? doorSchedule(this.mach, this.intake.surplus) : clamp01(inp.spill);
    if (!this.faults.rampJam) this.ramp += clamp(rampAsk - this.ramp, (-RAMP_TRAVEL * dt) / RAMP_TIME, (RAMP_TRAVEL * dt) / RAMP_TIME);
    this.door += clamp(doorAsk - this.door, -dt / DOOR_TIME, dt / DOOR_TIME);

    const state = solveIntake({ mach: this.mach, p: amb.p, T: amb.T, ramp: this.ramp, door: this.door, W2: Math.max(0, g.W2), P2: this.P2 });
    this.intake = state;
    // too much air with nowhere to go: the shocks jump out of the mouth and back, some ten times a second
    if (state.excess > 0) {
      if (this.buzz < 0.05) {
        this.buzzCount++;
        this.signal('buzz');
        this.msg('alert', 'INTAKE SURGE: the intake catches more air than the engine takes and the shocks are being thrown out of its mouth. Open the spill door, or put the intake back to AUTO.', 'buzz', 8);
      }
      this.buzz = approach(this.buzz, clamp01(0.35 + 5 * state.excess), dt, 0.15);
    } else this.buzz = approach(this.buzz, 0, dt, 0.25);
    this.buzzPhase = (this.buzzPhase + 10.5 * dt) % 1;
    const swing = 1 - 0.34 * this.buzz * (0.5 + 0.5 * Math.sin(2 * Math.PI * this.buzzPhase));
    const P2 = amb.p * Math.pow(ram, 3.5) * state.total * swing;
    this.P2 = dt > 0 ? approach(this.P2, P2, dt, 0.03) : this.P2;
  }

  /** The buckets of the secondary nozzle: set by the Mach number, or swung across the jet for reverse. */
  private moveBuckets(dt: number, n2: number): void {
    const inp = this.inputs;
    const want = inp.reverse > 0.05;
    let target = bucketSchedule(this.mach);
    // they are driven by an air motor on compressor air
    const driven = n2 > 0.4;
    if (want) {
      if (inp.throttle > 0.06 && this.buckets < 30) {
        this.msg('warn', 'The reverse lever cannot be lifted until the throttle is closed.', 'rev-interlock', 8);
        inp.reverse = 0;
      } else if (this.mach > 1) {
        this.msg('warn', 'Reverse is locked out above the speed of sound.', 'rev-fast', 8);
        inp.reverse = 0;
      } else if (!driven) this.msg('warn', 'No air to move the buckets: the engine is not turning fast enough.', 'rev-air', 8);
      else target = BUCKET.reverse;
    }
    if (this.faults.bucketJam) target = this.buckets;
    if (driven && dt > 0) {
      const rate = (BUCKET.reverse / BUCKET_TIME) * dt * (want || this.buckets > BUCKET.takeoff + 1 ? 1 : 0.25);
      this.buckets += clamp(target - this.buckets, -rate, rate);
    }
    const r = clamp01((this.buckets - BUCKET.takeoff) / (BUCKET.reverse - BUCKET.takeoff));
    if (this.reverseWas < 0.98 && r >= 0.98) {
      this.signal('reverserIn');
      this.msg('info', 'The buckets have closed across the jet and are turning it forward, above and below the nacelle.', 'rev-out', 10);
    }
    if (this.reverseWas > 0.02 && r <= 0.02) this.signal('reverserStowed');
    this.reverseWas = r;
  }

  /** Main fuel: start schedule, speed governor, limits. */
  private control(dt: number, n2: number, n2c: number, g: GasState, sch: Schedules, on: boolean, supplyMax: number): void {
    const inp = this.inputs;
    const idle = this.idleN2();
    if (!this.lit || !on) this.startMode = true;
    if (this.lit && n2 >= idle - 0.006) this.startMode = false;
    this.n2Rate = dt > 0 ? approach(this.n2Rate, (n2 - this.n2Prev) / dt, dt, 0.35) : this.n2Rate;
    this.n2Prev = n2;
    this.stallCut = approach(this.stallCut, 1, dt, 3);
    let want = 0;
    let limit = 'off';
    if (on && n2 > 0.05) {
      const accTrim = this.faults.accelLimiter ? 2.4 : this.stallCut;
      const accMax = Math.max(MIN_FUEL * (this.P2 / 101325), lookup(sch.n2, sch.acc, n2c) * g.P3 * accTrim);
      const decMin = Math.max(0.45 * LIGHTOFF_FUEL * Math.min(1, this.P2 / 101325), lookup(sch.n2, sch.dec, n2c) * g.P3);
      if (this.startMode) {
        this.n2Target = 0;
        this.governorRatio = 0;
        if (!this.lit) {
          this.startFuel = want = LIGHTOFF_FUEL;
          limit = 'start';
        } else {
          // run up at a steady rate; with DEBOW selected, wait below idle until the shafts are straight
          const hold = inp.debow > 0.5 && n2 > DEBOW_N2 - 0.03;
          const rate = hold ? clamp(0.4 * (DEBOW_N2 - n2), -0.02, START_RATE) : START_RATE;
          const err = rate - this.n2Rate;
          this.startFuel = clamp(this.startFuel + 3.2 * err * dt, decMin, accMax);
          want = clamp(this.startFuel + 2.2 * err, decMin, accMax);
          limit = hold ? 'debow' : 'start';
        }
      } else {
        // the lever closes the throttle for reverse, and the reverse lever then asks for power itself
        const swung = this.buckets > BUCKET.reverse - 3;
        const reversing = inp.reverse > 0.05 || this.buckets > BUCKET.takeoff + 2;
        let lever = clamp01(inp.throttle);
        if (reversing) lever = swung && this.onGround ? 0.92 * clamp01((inp.reverse - 0.15) / 0.85) : 0;
        const r = this.rating;
        const full = this.fullN2();
        const ask = idle + (full - idle) * lever;
        this.n2Target = ask;
        let err = ask - n2 - N2_LEAD * this.n2Rate;
        let why = lever < 0.02 ? 'idle' : 'n2';
        const eN1 = 1.2 * (Math.min(N1_MAX, r.n1) - 0.004 - this.n1);
        if (eN1 < err) {
          err = eN1;
          why = 'n1';
        }
        // the hotter the exhaust, the less fuel: the limit is approached gently
        const eT = (r.egt - 12 - (this.Tegt - K)) / 900;
        // with the acceleration control out of action nothing stops the fuel while the spool is speeding up
        if (eT < err && !(this.faults.accelLimiter && this.n2Rate > 0.02)) {
          err = eT;
          why = 'egt';
        }
        const eDec = 1.5 * (-DECEL_RATE - this.n2Rate);
        if (eDec > err) {
          err = eDec;
          why = 'dec';
        }
        const P3 = Math.max(g.P3, 3e4);
        if (this.governorRatio <= 0) this.governorRatio = this.fuelFlow / P3;
        this.governorRatio = clamp(this.governorRatio + GOV_I * err * dt, decMin / P3, accMax / P3);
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
      this.startFuel = LIGHTOFF_FUEL;
      this.governorRatio = 0;
      this.n2Target = 0;
    }
    this.fuelLimit = limit;
    this.fuelFlow = approach(this.fuelFlow, want, dt, 0.08);
  }

  /** Reheat: a second fuel system that burns kerosene in the jet pipe. */
  private reheat(dt: number, n1: number, supplyMax: number): void {
    const inp = this.inputs;
    const asked = inp.reheat > 0.5;
    const forward = this.buckets < BUCKET.takeoff + 3 && inp.reverse < 0.05;
    const allowed = asked && this.lit && forward && this.fuelFlow > 0 && !this.reheatCancelled;
    if (!asked) this.reheatCancelled = false;
    // it lights only once there is enough gas moving, and goes out if the engine slows
    const ready = allowed && (this.reheatTimer > 0 ? n1 > REHEAT_CUT : n1 > REHEAT_N1);
    if (!ready) {
      if (this.reheatLit) {
        this.reheatLit = false;
        this.signal('reheatOut');
        if (asked && forward && this.lit && !this.reheatCancelled) this.msg('info', `Reheat out: N1 has fallen below ${Math.round(REHEAT_CUT * 100)} %.`, 'reheat-out', 6);
      }
      this.reheatTimer = 0;
      this.reheatFuel = approach(this.reheatFuel, 0, dt, 0.1);
      if (this.reheatFuel < 0.005) this.reheatFuel = 0;
      this.reheatGlow = approach(this.reheatGlow, 0, dt, 0.15);
      return;
    }
    if (this.reheatTimer === 0) this.msg('info', 'Reheat selected: fuel to the spray ring, igniter on.', 'reheat-on', 6);
    this.reheatTimer += dt;
    const ratio = this.reheatTimer < LIGHTUP_TIME ? LIGHTUP_RATIO : reheatRatio(Math.round(inp.rating), this.T2);
    const want = Math.min(ratio * this.fuelFlow, Math.max(0, supplyMax - this.fuelFlow));
    this.reheatFuel = approach(this.reheatFuel, want, dt, 0.25);
    if (!this.reheatLit && this.reheatTimer > 0.5 && !this.faults.reheatIgniter && this.reheatFuel > 0.1 && this.rng() < 4 * dt) {
      this.reheatLit = true;
      this.signal('reheatLight');
      this.msg('good', 'Reheat alight: the nozzle opens to make room for the hotter gas, and the turbines notice nothing.', 'reheat-lit', 6);
    }
    if (!this.reheatLit && this.reheatTimer > NO_LIGHT_TIME) {
      this.reheatCancelled = true;
      this.msg('alert', 'The reheat has not lit: the control has shut its fuel off again. Switch it off, then on, for another try.', 'reheat-fail', 6);
    }
    this.reheatGlow = approach(this.reheatGlow, this.reheatLit ? 1 : 0, dt, 0.2);
  }

  /** The primary nozzle: holds P5/P3 on the running line, and so N1 in step with N2. */
  private primaryNozzle(dt: number, n2: number, n2c: number, g: GasState, sch: Schedules, powered: boolean): void {
    if (dt <= 0) return;
    if (this.faults.nozzleJam) return;
    let ask: number;
    if (!this.lit || !powered || this.startMode) {
      ask = A8_MAX;
      this.a8Trim = 1;
    } else {
      // first guess from the schedule and the heat of the jet, trimmed until the pressure ratio is right
      const target = lookup(sch.n2, sch.ratio, n2c);
      const have = g.P5 / Math.max(1, g.P3);
      const guess = a8Schedule(n2c) * Math.sqrt(g.T7 / Math.max(1, g.T5));
      // at low power the jet pipe is hardly above the outside pressure and its ratio says little: there the schedule alone decides
      const trust = smoothstep(0.76, 0.88, n2c);
      const error = trust * clamp(have / target - 1, -0.2, 0.4);
      this.a8Trim = clamp(this.a8Trim + (2.2 * error - 0.6 * (1 - trust) * (this.a8Trim - 1)) * dt, 0.75, 1.3);
      ask = guess * this.a8Trim * (1 + 0.9 * error);
    }
    ask = clamp(ask, A8_MIN, A8_MAX);
    const travel = ((A8_MAX - A8_MIN) / NOZZLE_TIME) * dt;
    this.a8 += clamp(ask - this.a8, -travel, travel);
    void n2;
  }

  private lubrication(dt: number, thermal: number, n2: number): void {
    if (this.faults.oilLeak) this.oilQty = Math.max(0, this.oilQty - 0.2 * dt);
    const visc = clamp(Math.exp((60 - (this.Toil - K)) / 45), 0.6, 3);
    const pickup = smoothstep(2, 6, this.oilQty);
    const target = Math.min(4.2e5, 5e5 * Math.pow(n2, 1.4) * Math.sqrt(visc)) * pickup;
    this.oilPressure = approach(this.oilPressure, target, dt, target > this.oilPressure ? 0.8 : 0.4);
    if (n2 > 0.3 && this.oilPressure < 0.35e5) {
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
        this.msg('alert', 'A main bearing has failed and the high-pressure spool has seized. Reset the bench to repair.', 'seized', 1e9);
      }
    } else this.lowOilTime = 0;
    const heat = 75e3 * n2 * n2 * (1 + 4 * this.bearingDamage) + 30 * (this.Tdisc - this.Toil);
    // the oil gives its heat to the fuel on its way to the burners
    const cool = (450 + 1500 * clamp01((this.fuelFlow + this.reheatFuel) / 2)) * Math.max(0, this.Toil - Math.max(this.amb.T, 290) - 6);
    this.Toil += ((heat - cool) / 60000) * dt * thermal;
  }

  /**
   * Bowed shafts. When a hot engine is stopped the heat rises in it and its top
   * stays hotter than its bottom: the long rotors bend upward. Run up in that
   * state they shake and rub. Half a minute or more of gentle turning evens the
   * heat out and straightens them.
   */
  private shafts(dt: number, thermal: number, n1: number, n2: number): void {
    const quick = Math.max(1, thermal / 5);
    if (this.lit && n2 > 0.24) this.bow = Math.max(0, this.bow - (quick * dt) / (n2 < 0.42 ? DEBOW_TIME * 0.95 : DEBOW_TIME * 0.55));
    const shake = 7.5 * this.bow * smoothstep(0.34, 0.55, n2) + (this.faults.fodDamage ? 3.4 : 0.35) * n1 * n1 + 1.4 * this.surging + 1.6 * this.buzz + 2.5 * this.bearingDamage;
    this.vibration = approach(this.vibration, Math.min(5, shake), dt, 0.4);
    if (this.bow > 0.25 && n2 > 0.46) {
      this.rubDamage = Math.min(1, this.rubDamage + 0.02 * this.bow * dt);
      this.msg('warn', 'The shafts are still bowed from the last shutdown: the engine shakes, and its blades are rubbing on their seals. Next time hold it at DEBOW for a minute before letting it run up to idle.', 'bow', 12);
    }
  }

  private metal(dt: number, thermal: number, g: GasState): void {
    const amb = this.amb;
    const flowing = 1 - Math.exp(-g.W4 / 12);
    const dth = dt * thermal;
    // where the engine stands still the metal cools toward the air round it; in flight that air is hot
    const room = this.T2;
    const soak = (T: number, gas: number, tauGas: number, tauRoom: number, dtGas = dth): number => T + ((gas - T) * flowing * dtGas) / tauGas + ((room - T) * dth) / tauRoom;
    this.Tegt = approach(this.Tegt, flowing > 0.08 ? g.T5 + 150 * this.torch : this.Tpipe, dt, 0.6 + 6 * (1 - flowing));
    this.TlpcCase = soak(this.TlpcCase, 0.5 * (this.T2 + g.T25), 25, 900);
    this.ThpcCase = soak(this.ThpcCase, 0.8 * g.T3 + 0.2 * g.T25, 25, 900);
    this.Tliner = soak(this.Tliner, 0.45 * g.T4 + 0.55 * g.T3, 8, 900);
    // the blades are cooled by air from the compressor, which works only once there is pressure behind it
    const cooling = 0.4 * smoothstep(1.6e5, 5e5, g.P3);
    this.Tblade = soak(this.Tblade, g.T4 - cooling * (g.T4 - g.T3), 3, 700, dt);
    this.Tdisc = soak(this.Tdisc, 0.35 * g.T4 + 0.65 * g.T3, 60, 1500);
    this.Tpipe = soak(this.Tpipe, 0.8 * g.T5 + 0.2 * amb.T, 15, 800);
    // behind the flame the walls are kept alive by a film of cooler gas from behind the turbine
    this.Tnozzle = soak(this.Tnozzle, 0.45 * g.T7 + 0.4 * g.T5 + 0.15 * room, 6, 600);
    this.Tsecondary = soak(this.Tsecondary, 0.28 * g.T7 + 0.72 * room, 20, 300);
    this.Tintake = soak(this.Tintake, this.T2, 40, 400);
    if (this.Tblade > BLADE_LIMIT) {
      const x = (this.Tblade - BLADE_LIMIT) / 100;
      this.turbineDamage = Math.min(1, this.turbineDamage + (0.01 + (x * x) / 6) * dt);
      this.overTempTime += dt;
      if (this.overTempTime > 0.5) this.msg('alert', 'Turbine over-temperature: the high-pressure turbine blades are hotter than their metal can stand. Reduce power.', 'overtemp', 6);
      if (this.turbineDamage >= 1) this.msg('alert', 'The high-pressure turbine blades have burned. Reset the bench to repair.', 'burned', 1e9);
    } else this.overTempTime = 0;
  }

  private surge(front: boolean): void {
    const g = this.gas.s;
    this.stallCut = Math.min(this.stallCut, 0.7);
    if (front) this.lpcStallTimer = 0.14;
    else this.hpcStallTimer = 0.12;
    this.surging = 1;
    this.surgeCount++;
    this.signal('surge', { intensity: clamp01((g.P3 / this.P2 - 1) / 12), where: front ? 0 : 1 });
    const why = this.buzz > 0.1 ? ' The intake surged first, and the engine with it.' : this.reheatLit && this.a8 < 1.05 * a8Schedule(this.n2Corrected) ? ' The nozzle has not opened for the reheat: the jet pipe is choked and N1 is being held back.' : '';
    this.msg('alert', `Engine surge: the flow through the ${front ? 'low' : 'high'}-pressure compressor has broken down and blown back out of the intake with a bang.${why}`, 'surge', 6);
    this.surgeRun++;
    if (this.lit && this.surgeRun >= 26) {
      this.lit = false;
      this.reheatLit = false;
      this.signal('flameout');
      this.msg('alert', 'Flame-out: the surging went on until it blew the flame out.', 'flameout', 4);
    }
  }

  private combustion(dt: number, sparkGood: boolean): void {
    const g = this.gas.s;
    const air = Math.max(0, g.W3 - g.Wbleed);
    const far = air > 0.05 ? this.fuelFlow / air : this.fuelFlow > 0 ? 1 : 0;
    const phiPrimary = far / 0.27 / FAR_STOICH;
    if (this.fuelFlow > 0) this.fuelOnTime += dt;
    else this.fuelOnTime = 0;
    const cut = this.inputs.hpValve < 0.5;

    if (this.lit) {
      const leanLimit = LEAN_LIMIT * (1 + 0.6 * (1 - smoothstep(0.5e5, 2e5, g.P3)));
      let why = '';
      if (cut && (this.fuelFlow < 0.02 || far < leanLimit)) why = 'The HP valve is shut: this is the normal way to stop.';
      else if (this.fuelFlow < 0.01) why = this.tank <= 0 ? 'The tanks are empty.' : 'No fuel is reaching the burners.';
      else if (far < leanLimit) why = 'Too little fuel for the air passing through: the flame went out lean.';
      if (why) {
        this.lit = false;
        this.signal('flameout');
        this.msg(cut ? 'info' : 'alert', `${cut ? 'Flame out.' : 'Flame-out.'} ${why}`, 'flameout', 3);
      }
      this.torch = approach(this.torch, clamp01(Math.max(0, this.fuelFlow - g.burned) / 0.4 + this.pooled / 1.5), dt, 0.15);
      this.pooled = Math.max(0, this.pooled - 1.5 * dt);
      return;
    }
    this.torch = approach(this.torch, 0, dt, 0.3);
    this.pooled = Math.max(0, this.pooled + this.fuelFlow * 0.7 * dt - this.pooled * (0.003 + 0.12 * smoothstep(5, 14, g.W3)) * dt);
    if (sparkGood && this.fuelFlow > 0.05 && air > 1.5) {
      const mixture = smoothstep(0.3, 0.65, phiPrimary) * (1 - smoothstep(3.6, 5, phiPrimary));
      // a flame kernel has to survive the draught: easy at cranking speed, hard at high flow and low pressure
      const draught = 1 - smoothstep(0.4, 0.75, g.nHpc * (101325 / Math.max(g.P3, 3e4)));
      if (this.rng() < 1.2 * mixture * draught * dt) {
        this.lit = true;
        const wet = this.pooled;
        this.signal('lightoff', { torch: clamp01(wet / 2) });
        if (wet > 0.9) this.msg('warn', 'Light-off with fuel lying in the engine: it burns off in the jet pipe as a long flame.', 'torching', 10);
        else this.msg('good', 'Light-off: the exhaust gas temperature is rising.', 'lightup', 5);
      }
    }
  }

  private diagnose(dt: number): void {
    const inp = this.inputs;
    const n2 = this.n2;
    const egtC = this.Tegt - K;
    if (this.running && !this.wasRunning) this.msg('good', `Engine running. It settles at idle: N2 about ${Math.round(this.idleN2() * 100)} %.`, 'running', 5);
    this.wasRunning = this.running;

    if (this.startValveOpen) {
      if (this.startAttempt && !this.lit && this.fuelOnTime > 10) {
        this.msg('warn', this.faults.igniters ? 'No light-off: fuel is flowing but the igniters give no spark. Shut the HP valve, and leave the starter turning to blow the fuel out.' : 'No light-off after 10 s of fuel. Shut the HP valve and leave the starter turning to blow the fuel out before trying again.', 'wet-start', 12);
      }
      if (!this.lit && inp.hpValve < 0.5 && n2 > 0.13 && this.startTime > 6) this.msg('info', 'N2 is above 13 %: open the HP valve to admit fuel.', 'need-fuel', 15);
      if (this.airPressure < 0.5e5 && this.startTime > 2) this.msg('info', 'The start valve is open but there is no air behind it: connect the ground air cart. Concorde carries no auxiliary power unit.', 'no-air', 12);
      if (this.lit && n2 < N2_CUTOUT - 0.05 && inp.debow < 0.5) {
        const accel = this.outputs.n2 !== undefined ? (n2 - this.outputs.n2) / dt : 0;
        this.hungTime = accel < 0.0015 ? this.hungTime + dt : Math.max(0, this.hungTime - dt);
        if (this.hungTime > 8) this.msg('alert', 'Hung start: alight, but the engine has stopped accelerating below idle. Shut the HP valve.', 'hung', 10);
      }
    } else this.hungTime = 0;
    if (inp.debow > 0.5 && this.lit && this.bow <= 0.12 && n2 < 0.45) this.msg('good', 'The shafts have straightened: debow switch to NORM, and the engine runs up to idle.', 'debowed', 12);
    if (this.lit && this.startMode && egtC > EGT_START_LIMIT) this.msg('alert', `Hot start: exhaust gas temperature above the ${EGT_START_LIMIT} °C starting limit. Shut the HP valve at once.`, 'hot-start', 6);

    if (this.n1 > N1_MAX + 0.005) this.msg('alert', `N1 overspeed: above ${Math.round(N1_MAX * 100)} %.`, 'n1-over', 8);
    if (n2 > N2_MAX + 0.002) this.msg('alert', `N2 overspeed: above ${(N2_MAX * 100).toFixed(1)} %.`, 'n2-over', 8);
    // a rating just changed is given a few seconds to take hold
    this.egtHighTime = this.running && egtC > this.rating.egt + 4 ? this.egtHighTime + dt : 0;
    if (this.egtHighTime > 3 || (this.running && egtC > this.rating.egt + 60)) this.msg('alert', `Exhaust gas temperature above the ${this.rating.egt} °C limit of the ${this.rating.name} rating. Reduce power.`, 'egt-high', 10);
    if (this.vibration > VIB_LIMIT && this.bow < 0.2 && this.buzz < 0.1 && this.surging < 0.1) this.msg('warn', 'Vibration high: the low-pressure compressor is out of balance.', 'vib', 20);
    if (this.fuelLimit === 'starved' && n2 > 0.3) this.msg('warn', 'Fuel starvation: without the tank pumps the engine cannot draw the fuel it is asking for.', 'starved', 15);
    if (this.tank <= 0) this.msg('warn', 'The tanks are empty.', 'tank', 30);
    if (this.T2 - K > TMO) this.msg('warn', `Total air temperature above ${TMO} °C: the airframe and the compressor blades may go no hotter. Slow down.`, 'tmo', 12);
    if (this.faults.nozzleJam && this.reheatLit && this.n1 < REHEAT_N1 + 0.05) this.msg('warn', 'The primary nozzle is not opening: the reheat has filled the jet pipe with pressure and is holding N1 down. Switch the reheat off.', 'nozzle', 10);
    if (this.faults.bucketJam && this.mach > 1.05 && this.buckets > 8) this.msg('warn', `The buckets have stopped at ${this.buckets.toFixed(0)}°: the jet cannot expand against the secondary nozzle, and its share of the thrust is lost.`, 'bucket', 15);
    if (this.faults.rampJam && Math.abs(this.ramp - rampSchedule(this.mach)) > 2) this.msg('warn', 'The intake ramps have stopped moving: the shocks no longer suit the speed, and the pressure at the engine face is falling.', 'ramp', 15);
  }

  /** Where the push acts: on the intake, on the engine between its face and the throat of the nozzle, and on the secondary nozzle, N. */
  thrustParts(): { intake: number; engine: number; nozzle: number } {
    const g = this.gas.s;
    if (g.W2 < 2) return { intake: 0, engine: 0, nozzle: 0 };
    // Mach number, pressure and momentum of the air as it enters the compressor
    const q = Math.min(0.999, (g.W2 * Math.sqrt(this.T2)) / this.P2 / FACE_AREA / 0.0404);
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 24; k++) {
      const m = 0.5 * (lo + hi);
      if (m * Math.pow(1.2 / (1 + 0.2 * m * m), 3) < q) lo = m;
      else hi = m;
    }
    const r = 1 + 0.2 * lo * lo;
    const face = (this.P2 / Math.pow(r, 3.5) - this.amb.p) * FACE_AREA + g.W2 * lo * Math.sqrt((1.4 * R_GAS * this.T2) / r);
    return { intake: face - g.ramDrag - this.intake.spillDrag, engine: g.grossPrimary - face, nozzle: g.gross - g.grossPrimary };
  }

  /**
   * Heat in the fuel, and where it goes, W. Each flow is worked out for itself.
   * The jet leaves with more speed than the air came in with: part of that is
   * work done on the aircraft, thrust times speed, and the rest stays behind
   * as air in motion. Nothing is left over for the aircraft while it stands.
   */
  heatFlows(): { fuel: number; thrust: number; wake: number; exhaust: number; unburned: number } {
    const g = this.gas.s;
    const v0 = this.v0;
    const fuel = (this.fuelFlow + this.reheatFuel) * LHV;
    const freed = (g.burned * burnerEfficiency(g.P3) + g.reheatBurned * ETA_REHEAT) * LHV;
    const push = this.thrust * v0;
    const speeding = 0.5 * (g.W8 * g.V9 * g.V9 - g.W2 * v0 * v0);
    // both gases count their heat from the reference temperature, as the cycle does
    const cold = CP_AIR * (this.amb.T - T_REF);
    const jet = g.W8 * CP_GAS * (g.T9 - T_REF) - g.W2 * cold;
    const bled = g.Wbleed * CP_AIR * (g.T3 - T_REF);
    return { fuel, thrust: push, wake: speeding - push, exhaust: jet + bled, unburned: fuel - freed };
  }

  get thrust(): number {
    return this.gas.s.thrust - this.intake.spillDrag;
  }

  private publish(): void {
    const o = this.outputs;
    const g = this.gas.s;
    const master = this.inputs.battery > 0.5;
    const thrust = this.thrust;
    const fuel = this.fuelFlow + this.reheatFuel;
    o.n1 = this.n1;
    o.n2 = this.n2;
    o.rpm1 = this.omega1 * 9.549297;
    o.rpm2 = this.omega2 * 9.549297;
    o.n2Target = this.n2Target;
    o.idleN2 = this.idleN2();
    o.fullN2 = this.fullN2();
    o.egt = this.Tegt - K;
    o.egtLimit = this.rating.egt;
    o.tet = g.T4 - K;
    o.t3 = g.T3 - K;
    o.t7 = g.T7 - K;
    o.thrust = thrust;
    o.fuelFlow = fuel;
    o.mainFuel = this.fuelFlow;
    o.reheatFuel = this.reheatFuel;
    o.airFlow = g.W2;
    o.p3 = g.P3;
    o.p5 = g.P5;
    o.opr = g.P3 / this.P2;
    o.totalPR = g.P3 / this.amb.p;
    o.intakePR = this.P2 / this.amb.p;
    o.recovery = this.intake.total;
    o.lpcMargin = this.lpcStallTimer > 0 ? 0 : clamp01(margin(g.PRlpc, g.surgeLpc));
    o.hpcMargin = this.hpcStallTimer > 0 ? 0 : clamp01(margin(g.PRhpc, g.surgeHpc));
    o.jet = g.V9;
    o.jetMach = g.M9;
    o.tsfc = thrust > 1500 && fuel > 0 ? (fuel / thrust) * 1e6 : 0;
    // work done on the aircraft for the heat in the fuel
    o.efficiency = thrust > 1500 && fuel > 0 ? clamp01((thrust * this.v0) / (fuel * 43.1e6)) : 0;
    o.area = this.a8 / SIZING.a8;
    o.buckets = this.buckets;
    o.reverse = clamp01((this.buckets - BUCKET.takeoff) / (BUCKET.reverse - BUCKET.takeoff));
    o.reheat = this.reheatLit ? 1 : 0;
    o.reheatOn = this.reheatFuel > 0.05 ? 1 : 0;
    o.reheatFailed = this.reheatCancelled ? 1 : 0;
    o.ramp = this.ramp;
    o.door = this.door;
    o.buzz = this.buzz;
    o.buzzes = this.buzzCount;
    o.surplus = this.intake.surplus;
    o.mach = this.mach;
    o.speed = this.v0;
    o.tat = this.T2 - K;
    o.machAllowed = this.machAllowed;
    o.fuelPressure = this.fuelPressure;
    o.fuelQty = this.tank;
    o.oilPressure = this.oilPressure;
    o.oilTemp = this.Toil - K;
    o.oilQty = this.oilQty;
    o.vibration = this.vibration;
    o.bow = this.bow;
    o.airPressure = this.airPressure;
    o.bleedFlow = g.Wbleed;
    o.volts = master ? Math.max(0, this.busVolts) : 0;
    o.amps = master ? this.battAmps : 0;
    o.battery = this.soc;
    o.lit = this.lit ? 1 : 0;
    o.running = this.running ? 1 : 0;
    o.startValve = this.startValveOpen ? 1 : 0;
    o.starter = this.starterEngaged ? 1 : 0;
    o.igniting = this.igniting ? 1 : 0;
    o.surging = this.surging;
    o.surges = this.surgeCount;
    o.torch = this.torch;
    o.pooled = this.pooled;
    o.seized = this.seized ? 1 : 0;
    o.turbineDamage = this.turbineDamage;
    o.rubDamage = this.rubDamage;
    o.limited = this.fuelLimit === 'acc' ? 1 : this.fuelLimit === 'dec' ? -1 : 0;
    o.stratosphere = this.inputs.altitude > TROPOPAUSE ? 1 : 0;
  }
}
