import { R_AIR, atmosphere } from '../../core/atmosphere';
import { DEG, approach, clamp, clamp01, makeRng, slew, smoothstep } from '../../core/mathx';
import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import { FAR_STOICH } from '../shared/gasTurbine';
import { BladeElementPropeller, type PropResult } from '../shared/propeller';
import { BLEED_CLOSES, type CycleInput, type CycleState, DESIGN, HEALTHY, type MapCondition, OMEGA_NG, OMEGA_PT, netPower, solveCycle, staticInlet, steadyFuel, surgeMargin } from './cycle';
import { INPUT_DEFAULTS } from './inputs';
import {
  FEATHER_DETENT,
  ITT_LIMIT,
  ITT_START_LIMIT,
  NG_LIGHT_UP,
  NG_LIMIT,
  NG_STARTER_OFF,
  NP_MAX,
  NP_OVERSPEED,
  PITCH,
  TORQUE_LIMIT,
  governorRpm,
  idleNg,
  leverSchedule,
} from './spec';

/**
 * Simulation of a free-turbine turboprop.
 *
 * Two rotating systems joined only by the gas. The gas generator's speed, Ng,
 * is held by the fuel control; the propeller's speed, Np, is held by the
 * propeller governor, which changes the blade angle until the propeller
 * absorbs exactly what the power turbine gives. The gas path is solved as a
 * steady flow at every instant (see `cycle.ts`); the two shafts, the blade
 * angle, the fuel flow and the temperatures of the metal are what carry the
 * history. Starting, light-off, hot starts, the beta range and reverse,
 * feathering, windmilling and the limits all come out of those relations.
 */

export const FAULT_IDS = ['igniters', 'weakBattery', 'pyLeak', 'govFine', 'chips', 'hotSection', 'icing', 'oilLeak'] as const;

const STEP = 0.004;
const K = 273.15;
const RPM = 30 / Math.PI;

/** gas generator rotor, kg m2 */
const GG_INERTIA = 0.045;
/** propeller, hub, gearbox and power turbine together, referred to the propeller shaft, kg m2 */
const PROP_INERTIA = 36;
const GEAR = DESIGN.gear;

export const PROPELLER = { radius: 1.25, blades: 4, chordScale: 1.35 };

const TANK_LITRES = 380;
const KEROSENE = 0.8; // kg per litre
const OIL_CAPACITY = 8.7; // litres
const OIL_RELIEF = 6.9e5;
const BATTERY_AH = 42;
const WEAK_BATTERY_AH = 2.5;
/** internal resistance of a healthy battery, and of one whose plates have sulphated, ohm */
const R_BATTERY = 0.011;
const R_BATTERY_WEAK = 0.05;
/** the starter-generator, as seen from the gas generator shaft */
const STARTER_KT = 0.0265; // N m per ampere
const STARTER_R = 0.06;
const STARTER_FREE = 0.6 * OMEGA_NG; // rad/s at 24 V
/** most the starter may be run in one go, s */
const STARTER_LIMIT = 40;
/** the fuel control never meters less than this once the condition lever is open, kg/s */
export const MIN_FLOW = 0.0075;
/** where the fuel control settles when it loses its compressor pressure signal, kg/s */
const ROLLBACK_FLOW = 0.0128;
/** metal temperature above which the compressor turbine blades creep and burn, K */
const BLADE_LIMIT = 1330;
/** feathering spring and counterweights, deg/s; the feather dump valve, deg/s */
const SPRING_RATE = 6;
const DUMP_RATE = 14;

// ───────────────────────────── fuel schedules ─────────────────────────────

interface Schedules {
  /** gas generator speeds the tables are given at */
  n: number[];
  /** most fuel per unit of compressor delivery pressure the acceleration schedule allows, kg/s per Pa */
  acc: number[];
  /** least fuel per unit of delivery pressure that keeps the flame alight */
  dec: number[];
  /** fuel for steady running at sea level, kg/s (0 where the gas generator cannot sustain itself) */
  steady: number[];
}

let schedules: Schedules | null = null;

/**
 * The fuel control meters fuel in proportion to compressor delivery pressure
 * along a schedule set on the test bed: as much as the gas generator will take
 * at each speed without surging or overheating. Below that it has a fixed
 * minimum flow, which is what lights the engine and what a hot start is made of.
 */
function buildSchedules(): Schedules {
  const s: Schedules = { n: [], acc: [], dec: [], steady: [] };
  for (let n = 0.05; n < 1.101; n += 0.025) {
    const map: MapCondition = { ...HEALTHY, bleed: n < BLEED_CLOSES };
    const base = staticInlet(map, 0.6);
    // Rich at light-off speeds, where the starter is meant to carry the gas generator through in a few seconds;
    // gentle through the rest of the start; and an acceleration in flight may run hotter for a few seconds than steady running.
    const ittLimit = K + 770 + 440 * (1 - smoothstep(0.2, 0.34, n)) + 60 * smoothstep(0.45, 0.75, n);
    const ok = (fuel: number): boolean => {
      const c = solveCycle({ ...base, n, fuel, lit: true });
      return !c.surge && surgeMargin(c) > 0.04 + 0.04 * smoothstep(0.25, 0.4, n) && c.T45 < ittLimit && c.T4 < 1440;
    };
    let lo = 0.0005;
    let hi = 0.25;
    for (let k = 0; k < 26; k++) {
      const mid = 0.5 * (lo + hi);
      if (ok(mid)) lo = mid;
      else hi = mid;
    }
    const c = solveCycle({ ...base, n, fuel: lo, lit: true });
    s.n.push(n);
    s.acc.push(lo / c.P3);
    const lean = solveCycle({ ...base, n, fuel: 0.0062 * c.W2, lit: true });
    s.dec.push((0.0062 * lean.W2) / lean.P3);
    s.steady.push(steadyFuel(n, base)?.fuel ?? 0);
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

// ───────────────────────────── the simulation ─────────────────────────────

export class TurbopropSim implements EngineSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;

  // ── gas generator ──
  /** rad/s and rotor angle, rad */
  omegaG = 0;
  thetaG = 0;
  /** speed as a fraction of 100 % */
  n = 0;
  seized = false;

  // ── power section and propeller ──
  /** propeller shaft speed, rad/s, and angle, rad; the power turbine turns GEAR times as fast */
  omegaP = 0;
  thetaP = 0;
  thetaPT = 0;
  /** blade angle at 75 % radius, deg */
  pitch = PITCH.feather;
  readonly propeller = new BladeElementPropeller(PROPELLER);
  readonly prop: PropResult = { thrust: 0, torque: 0, induced: 0, alpha: 0, stalled: 0 };
  /** torque in the reduction gearbox, N m at the propeller shaft */
  torque = 0;
  /** pressure of the oil that holds the blades fine, 0..1 */
  hubOil = 0;
  private npRate = 0;
  private npPrev = 0;
  /** what is holding the blades: 'governor', 'stop', 'beta', 'feather', 'spring', 'overspeed' */
  pitchMode = 'spring';

  // ── gas path ──
  readonly cycle: CycleState;
  private cycleIn: CycleInput;
  lit = false;
  /** fuel reaching the nozzles, kg/s */
  fuelFlow = 0;
  /** unburned fuel lying in the combustion chamber, kg */
  pooled = 0;
  /** fuel burning in the exhaust duct and out of the stacks, 0..1 */
  torch = 0;
  surgeTimer = 0;
  surging = 0;
  surgeCount = 0;
  private surgeRun = 0;
  private cleanTime = 0;
  bleedOpen = true;
  private fuelOnTime = 0;

  // ── fuel system ──
  tank = TANK_LITRES;
  fuelPressure = 0;
  private governor = MIN_FLOW;
  /** what sets the fuel flow: 'ng', 'np' (the power turbine's topping governor), 'acc', 'dec', 'min', 'starved', 'off' */
  fuelLimit = 'off';

  // ── starting ──
  starterOn = false;
  igniting = false;
  private starterTime = 0;
  private starterTorque = 0;
  private startAttempt = false;
  peakStartItt = 0;
  private hungTime = 0;
  private lightUpN = 0;

  // ── temperatures, K ──
  /** what the interturbine thermocouples read */
  Titt = 288;
  Tliner = 288;
  Tblade = 288;
  Tdisc = 288;
  Tpt = 288;
  Texhaust = 288;
  Tcase = 288;
  Tcompressor = 288;
  Toil = 288;
  turbineDamage = 0;
  private overTempTime = 0;
  private ittOverTime = 0;
  private npOverTime = 0;
  private bladeStallTime = 0;

  // ── oil and gearbox ──
  oilQty = OIL_CAPACITY;
  oilPressure = 0;
  bearingDamage = 0;
  private lowOilTime = 0;
  gearDamage = 0;
  private torqueNoise = 0;

  // ── intake ──
  /** ice on the inlet screen, 0..1 */
  ice = 0;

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
  private rng = makeRng(19631205);
  private acc = 0;

  constructor() {
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.cycleIn = { ...staticInlet(), n: 0, fuel: 0, lit: false };
    this.cycle = solveCycle(this.cycleIn);
    this.reset();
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
    if (id === 'weakBattery') this.soc = active ? 0.5 : 0.9;
    if (id === 'oilLeak' && !active) this.oilQty = OIL_CAPACITY;
    if (id === 'chips' && !active) this.gearDamage = 0;
    if (id === 'icing' && !active) this.ice = 0;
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
    this.omegaG = this.thetaG = this.n = 0;
    this.seized = false;
    this.omegaP = this.thetaP = this.thetaPT = 0;
    this.pitch = PITCH.feather;
    this.prop.thrust = this.prop.torque = this.prop.induced = this.prop.alpha = this.prop.stalled = 0;
    this.torque = 0;
    this.hubOil = 0;
    this.npRate = this.npPrev = 0;
    this.pitchMode = 'spring';
    this.lit = false;
    this.fuelFlow = this.pooled = this.torch = 0;
    this.surgeTimer = this.surging = this.surgeCount = this.surgeRun = this.cleanTime = 0;
    this.bleedOpen = true;
    this.fuelOnTime = 0;
    this.tank = TANK_LITRES;
    this.fuelPressure = 0;
    this.governor = MIN_FLOW;
    this.fuelLimit = 'off';
    this.starterOn = this.igniting = false;
    this.starterTime = this.starterTorque = 0;
    this.startAttempt = false;
    this.peakStartItt = this.hungTime = this.lightUpN = 0;
    this.Titt = this.Tliner = this.Tblade = this.Tdisc = this.Tpt = this.Texhaust = this.Tcase = this.Tcompressor = this.Toil = T;
    this.turbineDamage = this.overTempTime = this.ittOverTime = this.npOverTime = this.bladeStallTime = 0;
    this.oilQty = OIL_CAPACITY;
    this.oilPressure = 0;
    this.bearingDamage = this.lowOilTime = 0;
    this.gearDamage = this.torqueNoise = 0;
    this.ice = 0;
    this.soc = 0.9;
    this.busVolts = this.battAmps = 0;
    this.running = this.wasRunning = false;
    this.events = [];
    this.msgTimes.clear();
    this.acc = 0;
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

  /** propeller speed, rev/min */
  get np(): number {
    return this.omegaP * RPM;
  }

  /** power turbine speed as a fraction of 100 % */
  get npt(): number {
    return (this.omegaP * GEAR) / OMEGA_PT;
  }

  get mapCondition(): MapCondition {
    return this.cycleIn.map;
  }

  // ───────────────────────────── one step ─────────────────────────────

  private advance(dt: number): void {
    const inp = this.inputs;
    const amb = (this.amb = this.ambient());
    const n = (this.n = this.omegaG / OMEGA_NG);
    const np = this.np;
    const c = this.cycle;
    const sch = fuelSchedules();
    const thermal = clamp(inp.warmup, 1, 30);
    const lever = leverSchedule(inp.power, inp.condition);

    // ── intake: ram, the inlet screen, the inertial separator ──
    const bypass = inp.separator > 0.5;
    const mach = inp.airspeed / Math.sqrt(1.4 * R_AIR * amb.T);
    const ram = 1 + 0.2 * mach * mach;
    this.T2 = amb.T * ram;
    if (dt > 0) {
      if (this.faults.icing && this.T2 < 278 && !bypass) this.ice = Math.min(1, this.ice + (dt * clamp01(c.W2 / 2.5)) / 70);
      else this.ice = Math.max(0, this.ice - (dt * this.ice) / (bypass ? 40 : 240));
    }
    const loss = 1 - DESIGN.intakeRecovery + (bypass ? 0.025 : 0) + 0.09 * this.ice;
    // the separator in BYPASS throws part of the ram air out of the back with the ice
    const ramKept = bypass ? 0.75 : 1;
    this.P2 = amb.p * Math.pow(1 + (ram - 1) * ramKept, 3.5) * (1 - loss * clamp01(c.wCorr * c.wCorr));
    const nCorr = n / Math.sqrt(this.T2 / 288.15);

    // ── electrical ──
    const master = inp.master > 0.5;
    // a worn-out battery has a dead cell or two and sulphated plates: less voltage, more resistance
    const vOc = 23.2 + 2.5 * this.soc - 16 * (1 - smoothstep(0, 0.12, this.soc)) - (this.faults.weakBattery ? 4 : 0);
    // and every battery gives less in the cold
    const rInt = ((this.faults.weakBattery ? R_BATTERY_WEAK : R_BATTERY) / (0.15 + 0.85 * this.soc)) * (1 + 0.02 * Math.max(0, 15 - inp.oat));
    const generating = master && inp.generator > 0.5 && n > 0.45 && !this.starterOn;
    const load = master ? 10 + (inp.boostPump > 0.5 ? 7 : 0) + (this.igniting ? 5 : 0) : 0;
    let wantStarter = master && inp.starter > 0.5 && !this.seized;
    if (wantStarter && !this.starterOn && n > 0.55) {
      wantStarter = false;
      inp.starter = 0;
      this.msg('info', 'The starter will not engage: the gas generator is already turning faster than it can.', 'starter-fast', 5);
    }
    let iStart = 0;
    if (wantStarter) {
      const backEmf = (24 * this.omegaG) / STARTER_FREE;
      iStart = Math.max(0, (vOc - backEmf) / (rInt + STARTER_R));
      if (vOc - iStart * rInt < 6) {
        wantStarter = false;
        iStart = 0;
        inp.starter = 0;
        this.msg('alert', 'Battery too weak: the starter relay has dropped out.', 'weak-batt', 6);
      }
    }
    if (wantStarter !== this.starterOn) {
      this.starterOn = wantStarter;
      this.signal(wantStarter ? 'starterOn' : 'starterOff');
      if (wantStarter) {
        this.starterTime = 0;
        this.startAttempt = inp.starter > 1.5;
        this.peakStartItt = 0;
        this.hungTime = 0;
      }
    }
    this.starterTorque = STARTER_KT * iStart;
    if (this.starterOn) {
      this.starterTime += dt;
      if (this.starterTime > STARTER_LIMIT) {
        inp.starter = 0;
        this.msg('alert', `Starter time limit reached (${STARTER_LIMIT} s). Let it cool for a minute before another attempt.`, 'starter-limit', 5);
      }
    }
    if (generating) {
      this.battAmps = clamp((28 - vOc) / 0.05, 0, 120);
      this.busVolts = 28;
    } else {
      this.battAmps = -(load + iStart);
      this.busVolts = vOc + this.battAmps * rInt;
    }
    const capacity = this.faults.weakBattery ? WEAK_BATTERY_AH : BATTERY_AH;
    if (!this.faults.weakBattery || this.battAmps < 0) this.soc = clamp01(this.soc + (this.battAmps * dt) / (capacity * 3600));
    const busLive = master && this.busVolts > 10;

    // ── ignition ──
    // the exciters charge a capacitor and fire it across the plugs: on a sagging bus they charge more slowly and spark less often
    const sparking = master && this.busVolts > 4 && ((this.starterOn && inp.starter > 1.5) || inp.ignition > 0.5);
    this.igniting = sparking;
    const sparkRate = sparking && !this.faults.igniters ? smoothstep(4, 14, this.busVolts) : 0;

    // ── fuel supply ──
    const boost = busLive && inp.boostPump > 0.5;
    const tankHas = this.tank > 0;
    this.fuelPressure = approach(this.fuelPressure, tankHas && boost ? 1.4e5 : 0, dt, 0.4);
    // without the boost pump the engine-driven pump has to draw the fuel up itself, and cavitates in thin air
    const pr0 = amb.p / 101325;
    const supplyMax = !tankHas ? 0 : boost ? 1 : 0.12 * pr0 * pr0;

    // ── fuel control: gas generator governor, power turbine topping governor, acceleration and minimum flow ──
    const fuelOpen = inp.condition > 0.5 && n > 0.02;
    const npRef = governorRpm(inp.propLever);
    const inBeta = lever.beta !== null;
    let want = 0;
    let limit = 'off';
    if (fuelOpen) {
      const accMax = Math.max(MIN_FLOW, lookup(sch.n, sch.acc, nCorr) * c.P3);
      const decMin = Math.max(MIN_FLOW, lookup(sch.n, sch.dec, nCorr) * c.P3);
      if (this.faults.pyLeak) {
        // with its reference pressure bled away the fuel control believes there is no air at all, and winds down to its stop
        this.governor = approach(Math.min(this.governor, accMax), ROLLBACK_FLOW, dt, 2.5);
        want = this.governor;
        limit = 'min';
      } else {
        // the topping governor takes fuel away if the propeller runs too fast for the blades to hold it
        const topRpm = inBeta ? 0.95 * Math.max(npRef, NP_MAX * 0.8) : NP_OVERSPEED * NP_MAX;
        const eNg = lever.ng - n;
        const eNp = (4 * (topRpm - np)) / NP_MAX;
        const err = Math.min(eNg, eNp);
        limit = eNp < eNg ? 'np' : 'ng';
        this.governor = clamp(this.governor + 0.3 * err * dt, decMin, accMax);
        want = this.governor + 0.2 * err;
        if (want >= accMax) {
          want = accMax;
          limit = accMax > MIN_FLOW * 1.001 ? 'acc' : 'min';
        } else if (want <= decMin) {
          want = decMin;
          limit = decMin > MIN_FLOW * 1.001 ? 'dec' : 'min';
        }
      }
      if (want > supplyMax) {
        want = supplyMax;
        limit = 'starved';
      }
    } else {
      this.governor = MIN_FLOW;
    }
    this.fuelLimit = limit;
    this.fuelFlow = approach(this.fuelFlow, want, dt, 0.06);
    if (this.fuelFlow < 1e-4) this.fuelFlow = 0;
    this.tank = Math.max(0, this.tank - (this.fuelFlow * dt) / KEROSENE);

    // ── compressor bleed valve ──
    const bleedWas = this.bleedOpen;
    if (nCorr > BLEED_CLOSES) this.bleedOpen = false;
    else if (nCorr < BLEED_CLOSES - 0.035) this.bleedOpen = true;
    if (bleedWas !== this.bleedOpen && n > 0.3) this.signal(this.bleedOpen ? 'bleedOpen' : 'bleedClose');

    // ── the gas path ──
    const ci = this.cycleIn;
    ci.n = n;
    ci.npt = this.npt;
    ci.T2 = this.T2;
    ci.P2 = this.P2;
    ci.pAmb = amb.p;
    ci.v0 = inp.airspeed;
    ci.fuel = this.fuelFlow;
    ci.lit = this.lit;
    ci.map = { bleed: this.bleedOpen, wear: 0, distortion: this.ice };
    ci.ctHealth = (this.faults.hotSection ? 0.94 : 1) * (1 - 0.3 * clamp01(this.turbineDamage));
    ci.stalled = this.surgeTimer > 0 ? 0.3 + 0.25 * (1 - this.surgeTimer / 0.08) : undefined;
    solveCycle(ci, c);
    if (this.surgeTimer > 0) {
      this.surgeTimer -= dt;
    } else if (c.surge && n > 0.2) {
      this.surge();
      ci.stalled = 0.3;
      solveCycle(ci, c);
    }
    this.surging *= Math.exp(-dt / 0.6);
    if (c.surge) this.cleanTime = 0;
    else if ((this.cleanTime += dt) > 1.2) this.surgeRun = 0;

    if (dt > 0) this.combustion(dt, sparkRate);

    // ── the blades: oil from the governor drives them fine, springs and counterweights drive them coarse ──
    if (dt > 0) this.blades(dt, np, npRef, lever.beta);
    this.propeller.aero(this.omegaP, inp.airspeed, this.pitch * DEG, amb.rho, this.prop.induced, dt, this.prop);

    // ── the power section: power turbine, reduction gearbox and propeller on one train ──
    this.torque = Math.max(0, c.torquePT) * GEAR * DESIGN.gearEfficiency;
    if (dt > 0) {
      // with no gas to drive it, the power turbine still churns the air in its casing
      const npt = this.npt;
      const windage = this.omegaP > 1 ? (14e3 * (amb.rho / 1.225) * npt * npt * npt * (1 - smoothstep(0.3, 1.2, c.W4))) / this.omegaP : 0;
      const friction = (5 + 0.03 * this.omegaP) * (1 + 3 * this.gearDamage) + windage;
      const drive = c.torquePT * GEAR * DESIGN.gearEfficiency - this.prop.torque;
      let w = this.omegaP + ((drive - (this.omegaP > 0.05 ? friction : Math.min(friction, Math.abs(drive)) * Math.sign(drive))) / PROP_INERTIA) * dt;
      if (w < 0) w = 0;
      this.omegaP = w;
      this.thetaP = (this.thetaP + this.omegaP * dt) % (Math.PI * 2);
      this.thetaPT = (this.thetaPT + this.omegaP * GEAR * dt) % (Math.PI * 2);
      const npNow = this.np;
      this.npRate = approach(this.npRate, (npNow - this.npPrev) / dt, dt, 0.15);
      this.npPrev = npNow;
    }

    // ── the gas generator shaft ──
    if (this.seized) {
      this.omegaG = 0;
    } else if (dt > 0) {
      const w = Math.max(this.omegaG, 30);
      let tq = netPower(c, n) / w;
      tq -= (0.25 + 0.00025 * this.omegaG) * (1 + 6 * this.bearingDamage * this.bearingDamage);
      if (this.starterOn) tq += this.starterTorque;
      let wNew = this.omegaG + (tq / GG_INERTIA) * dt;
      if (wNew < 0) wNew = 0;
      this.omegaG = wNew;
      this.thetaG = (this.thetaG + this.omegaG * dt) % (Math.PI * 2);
    }

    if (dt > 0) this.lubrication(dt, thermal);
    if (dt > 0) this.temperatures(dt, thermal);

    this.running = this.lit && n > 0.45 && !this.starterOn;
    if (dt > 0) this.diagnose(dt, npRef, inBeta);
    this.publish(npRef);
    this.time += dt;
  }

  /**
   * The propeller's blade angle. In the forward range the governor's
   * flyweights meter oil to or from the hub to hold the speed set by the lever,
   * down to the flight idle stop. Behind idle the beta valve takes over and the
   * blade angle follows the power lever. With no oil, or with the lever in the
   * feather detent, springs and counterweights drive the blades edge-on.
   */
  private blades(dt: number, np: number, npRef: number, beta: number | null): void {
    // the governor's own pump, driven from the propeller shaft, boosts the engine's oil pressure: either is enough to work the blades
    const oilSupply = smoothstep(1.2, 2.4, this.oilQty);
    this.hubOil = approach(this.hubOil, Math.max(smoothstep(1.5e5, 3.5e5, this.oilPressure), smoothstep(120, 380, np)) * oilSupply, dt, 0.4);
    const h = this.hubOil;
    const overspeed = np > NP_OVERSPEED * NP_MAX;
    let rate: number;
    let mode: string;
    if (this.inputs.propLever < FEATHER_DETENT) {
      rate = DUMP_RATE;
      mode = 'feather';
    } else if (beta !== null && !overspeed) {
      rate = clamp(5 * (beta - this.pitch), -12, 12) * h + SPRING_RATE * (1 - h);
      mode = 'beta';
    } else {
      let gov = this.faults.govFine ? -15 : clamp(0.08 * (np - npRef + 0.45 * this.npRate), -15, 15);
      mode = 'governor';
      if (overspeed) {
        // the hydraulic overspeed governor lets oil out of the hub whatever the main governor wants
        gov = Math.max(gov, clamp(0.25 * (np - NP_OVERSPEED * NP_MAX), 2, 15));
        mode = 'overspeed';
      }
      rate = gov * h + SPRING_RATE * (1 - h);
    }
    if (h < 0.3 && mode !== 'feather') mode = 'spring';
    let p = this.pitch + rate * dt;
    const stop = beta ?? PITCH.flightIdle;
    if (p < stop) {
      // the low-pitch stop: the beta feedback ring stops the oil once the blades reach it, and pushes them back if they are below it
      p = this.pitch < stop ? slew(this.pitch, stop, 10 * dt) : stop;
      if (mode === 'governor') mode = 'stop';
    }
    this.pitch = clamp(p, PITCH.reverse - 1, PITCH.feather);
    this.pitchMode = mode;
  }

  private surge(): void {
    const c = this.cycle;
    this.surgeTimer = 0.08;
    this.surging = 1;
    this.surgeCount++;
    this.signal('surge', { intensity: clamp01((c.PRsurge - 1) / 6) });
    this.msg('alert', 'Compressor stall: the airflow through the compressor has broken down and reversed with a bang.', 'surge', 6);
    this.surgeRun++;
    if (this.lit && this.surgeRun >= 30) {
      this.lit = false;
      this.signal('flameout');
      this.msg('alert', 'Flame-out: the stalling went on until it blew the flame out.', 'flameout', 4);
    }
  }

  private combustion(dt: number, sparkRate: number): void {
    const c = this.cycle;
    const air = c.W2 - c.Wbleed;
    const farAll = air > 0.01 ? this.fuelFlow / air : this.fuelFlow > 0 ? 1 : 0;
    // only about a quarter of the air enters the primary zone, where the flame sits
    const phiPrimary = farAll / 0.27 / FAR_STOICH;
    if (this.fuelFlow > 0) this.fuelOnTime += dt;
    else this.fuelOnTime = 0;

    if (this.lit) {
      const leanLimit = 0.0042 * (1 + 0.5 * (1 - smoothstep(0.9e5, 2e5, c.P3)));
      let why = '';
      if (this.fuelFlow < 0.0015 || farAll < leanLimit) {
        if (this.inputs.condition < 0.5) why = 'The condition lever is at cut-off: this is the normal way to stop.';
        else if (this.tank <= 0) why = 'The tank is empty.';
        else if (this.fuelFlow < 0.0015) why = 'No fuel is reaching the nozzles.';
        else why = 'Too little fuel for the air passing through: the flame went out lean.';
      }
      if (why) {
        this.lit = false;
        this.signal('flameout');
        const normal = this.inputs.condition < 0.5;
        this.msg(normal ? 'info' : 'alert', `${normal ? 'Flame out.' : 'Flame-out.'} ${why}`, 'flameout', 3);
      }
      const excess = Math.max(0, this.fuelFlow - c.burned);
      this.torch = approach(this.torch, clamp01(excess / 0.01 + this.pooled / 0.05), dt, 0.15);
      this.pooled = Math.max(0, this.pooled - 0.08 * dt);
    } else {
      this.torch = approach(this.torch, 0, dt, 0.3);
      // unburned fuel: some is blown through as mist, some lies in the bottom of the chamber
      this.pooled = Math.max(0, this.pooled + this.fuelFlow * 0.7 * dt - this.pooled * (0.002 + 0.12 * smoothstep(0.15, 0.4, c.W2)) * dt);
      if (sparkRate > 0 && this.fuelFlow > 0.003 && air > 0.05) {
        const mixture = smoothstep(0.35, 0.7, phiPrimary) * (1 - smoothstep(3.2, 4.5, phiPrimary));
        const draught = 1 - smoothstep(0.35, 0.6, c.nCorr * (101325 / Math.max(c.P3, 5e4)));
        if (this.rng() < 0.8 * sparkRate * mixture * draught * dt) {
          this.lit = true;
          this.lightUpN = this.n;
          const wet = this.pooled;
          this.signal('lightoff', { torch: clamp01(wet / 0.06) });
          if (wet > 0.03) this.msg('warn', 'Light-off with fuel lying in the engine: it burns off in the exhaust duct and out of the stacks as a long flame.', 'torching', 10);
          else this.msg('good', 'Light-off: the flame is established and the ITT is rising.', 'lightup', 5);
        }
      }
    }
  }

  private lubrication(dt: number, thermal: number): void {
    const amb = this.amb;
    const n = this.n;
    if (this.faults.oilLeak) this.oilQty = Math.max(0, this.oilQty - 0.09 * dt);
    const ToilC = this.Toil - K;
    const visc = clamp(Math.exp((60 - ToilC) / 45), 0.6, 3);
    const pickup = smoothstep(0.8, 2.2, this.oilQty);
    const pT = Math.min(OIL_RELIEF * (1 + 0.08 * (visc - 1)), 1.0e6 * n * Math.sqrt(visc)) * pickup;
    this.oilPressure = approach(this.oilPressure, pT, dt, pT > this.oilPressure ? 0.8 : 0.4);
    if (n > 0.3 && this.oilPressure < 0.7e5) {
      this.lowOilTime += dt;
      if (this.lowOilTime > 3) {
        this.bearingDamage += (dt / 25) * (0.5 + n);
        this.msg('alert', 'No oil pressure: the gas generator bearings are running dry. Shut down now.', 'oil-dry', 8);
      }
      if (this.bearingDamage >= 1 && !this.seized) {
        this.seized = true;
        this.omegaG = 0;
        this.lit = false;
        this.msg('alert', 'A gas generator bearing has failed and the rotor has seized. Reset the bench to repair.', 'seized', 1e9);
      }
    } else this.lowOilTime = 0;

    // metal in the reduction gearbox: the worse it gets, the faster it goes, and most of all under torque
    if (this.faults.chips) {
      const q = this.torque / TORQUE_LIMIT;
      this.gearDamage = Math.min(1, this.gearDamage + dt * (0.0004 + 0.012 * q * q * q * q) * (1 + this.gearDamage));
    }
    // the gearbox loses two per cent of the power to the oil, and a damaged one more
    const shaftPower = this.torque * this.omegaP;
    const heat = 2.2e3 * n * n * (1 + 4 * this.bearingDamage) + shaftPower * (0.012 + 0.03 * this.gearDamage) + 14 * (this.Tdisc - this.Toil);
    // the thermostatic valve sends oil through the cooler once it is warm; the cooler sits in the propeller's slipstream
    const draught = clamp01((this.inputs.airspeed + 1.2 * Math.max(0, this.prop.induced)) / 60);
    const cooler = 400 * smoothstep(K + 55, K + 72, this.Toil) * (0.35 + 0.65 * draught);
    const cool = (35 + cooler) * Math.max(0, this.Toil - amb.T);
    this.Toil += ((heat - cool) / 30000) * dt * thermal;
  }

  private temperatures(dt: number, thermal: number): void {
    const c = this.cycle;
    const amb = this.amb;
    const flowing = 1 - Math.exp(-c.W4 / 0.25);
    const dth = dt * thermal;
    const soak = (T: number, gas: number, tauGas: number, tauRoom: number, dtGas = dth): number => T + ((gas - T) * flowing * dtGas) / tauGas + ((amb.T - T) * dth) / tauRoom;
    this.Titt = approach(this.Titt, flowing > 0.08 ? c.T45 + 120 * this.torch : this.Tpt, dt, 0.6 + 4 * (1 - flowing));
    this.Tliner = soak(this.Tliner, 0.55 * c.T4 + 0.45 * c.T3, 8, 900);
    // the thin blades follow the gas within seconds, whatever the thermal speed setting
    this.Tblade = soak(this.Tblade, 0.9 * c.T4 + 0.1 * c.T3, 3, 700, dt);
    this.Tdisc = soak(this.Tdisc, 0.45 * c.T4 + 0.55 * c.T3, 50, 1500);
    this.Tpt = soak(this.Tpt, 0.92 * c.T45 + 0.08 * c.T3, 10, 900);
    this.Texhaust = soak(this.Texhaust, 0.85 * c.T5 + 0.15 * amb.T + 80 * this.torch, 14, 800);
    this.Tcase = soak(this.Tcase, 0.85 * c.T3 + 0.15 * amb.T, 25, 1000);
    this.Tcompressor = soak(this.Tcompressor, 0.6 * c.T3 + 0.4 * this.T2, 30, 1500);

    if (this.Tblade > BLADE_LIMIT) {
      const x = (this.Tblade - BLADE_LIMIT) / 100;
      this.turbineDamage = Math.min(1, this.turbineDamage + (0.012 + (x * x) / 6) * dt);
      this.overTempTime += dt;
      if (this.overTempTime > 0.5) this.msg('alert', 'Over-temperature: the compressor turbine blades are hotter than their metal can stand and are being damaged.', 'overtemp', 6);
      if (this.turbineDamage >= 1) this.msg('alert', 'The compressor turbine blades have burned and stretched. The engine has lost much of its power. Reset the bench to repair.', 'burned', 1e9);
    } else this.overTempTime = 0;
  }

  private diagnose(dt: number, npRef: number, inBeta: boolean): void {
    const inp = this.inputs;
    const n = this.n;
    const np = this.np;
    const ittC = this.Titt - K;

    if (this.running && !this.wasRunning) this.msg('good', `Engine running. The gas generator settles at ${Math.round(idleNg(inp.condition) * 100)} %; switch the starter off.`, 'running', 5);
    this.wasRunning = this.running;

    // ── the start ──
    if (this.starterOn) {
      if (this.lit) this.peakStartItt = Math.max(this.peakStartItt, ittC);
      if (this.startAttempt && !this.lit && this.fuelOnTime > 10) {
        this.msg(
          'warn',
          this.faults.igniters
            ? 'No light-off: fuel is flowing but the igniters give no spark. Unburned fuel is collecting. Condition lever to CUT-OFF, and motor the engine to blow it out.'
            : 'No light-off after 10 s of fuel. Condition lever to CUT-OFF, and motor the engine for 15 s before trying again.',
          'wet-start',
          12,
        );
      }
      if (this.startAttempt && !this.lit && inp.condition < 0.5 && n > NG_LIGHT_UP && this.starterTime > 5) {
        this.msg('info', `The gas generator is above ${Math.round(NG_LIGHT_UP * 100)} %. Condition lever to LOW IDLE to admit fuel.`, 'need-fuel', 12);
      }
      if (this.lit && n < 0.35) {
        this.hungTime += dt;
        if (this.hungTime > 15 && ittC > 700) this.msg('alert', 'Hung start: alight but not accelerating, with the turbine soaking in hot gas. Condition lever to CUT-OFF.', 'hung', 8);
      }
      if (n > 0.6) this.msg('warn', `Starter still engaged above 60 %. Switch it off at ${Math.round(NG_STARTER_OFF * 100)} %.`, 'starter-on', 10);
    } else {
      this.hungTime = 0;
      if (this.lit && n < 0.35 && n > 0.03 && this.time > 1) this.msg('alert', 'Alight below the speed at which the gas generator can drive itself, with no starter to help. Condition lever to CUT-OFF.', 'hung', 8);
    }
    if (this.lit && n < 0.5 && ittC > ITT_START_LIMIT) {
      this.msg('alert', `Hot start: ITT above the ${ITT_START_LIMIT} °C starting limit. Condition lever to CUT-OFF at once, and keep motoring to cool the engine.`, 'hot-start', 6);
    }
    if (inp.condition > 0.5 && this.starterOn && n > 0.02 && n < NG_LIGHT_UP - 0.03 && this.fuelFlow > 0.002) {
      this.msg('warn', `Fuel admitted below ${Math.round((NG_LIGHT_UP - 0.03) * 100)} %: there is too little air moving through the engine to carry the heat away.`, 'early-fuel', 15);
    }

    // ── running ──
    if (n > NG_LIMIT) this.msg('alert', `Gas generator overspeed: above ${Math.round(NG_LIMIT * 100)} %.`, 'ng-high', 8);
    this.ittOverTime = this.running && ittC > ITT_LIMIT + 5 ? this.ittOverTime + dt : 0;
    if (this.ittOverTime > 2) this.msg('alert', `ITT above the ${ITT_LIMIT} °C limit. Bring the power lever back.`, 'itt-high', 10);
    if (this.torque > TORQUE_LIMIT * 1.02) this.msg('alert', `Over-torque: more than the ${TORQUE_LIMIT} N·m the reduction gearbox is rated for. Bring the power lever back.`, 'torque-high', 10);
    // standing still, too much power drives the blades to an angle the air cannot follow: more power, less thrust
    this.bladeStallTime = this.running && this.pitchMode === 'governor' && this.torque > 0.9 * TORQUE_LIMIT && this.prop.stalled > 0.8 && inp.airspeed < 30 ? this.bladeStallTime + dt : 0;
    if (this.bladeStallTime > 1) this.msg('warn', 'The propeller blades have stalled: with no forward speed the governor has turned them so steeply that the air breaks away, and more power now gives less thrust. Bring the power lever back.', 'blade-stall', 15);
    this.npOverTime = np > NP_MAX * 1.04 ? this.npOverTime + dt : 0;
    if (this.npOverTime > 1) {
      const why = this.faults.govFine ? ' The governor has failed fine: the overspeed governor is holding the propeller at 106 %.' : '';
      this.msg('alert', `Propeller overspeed: ${Math.round(np)} rpm.${why}`, 'np-high', 10);
    }
    if (this.fuelLimit === 'starved' && inp.condition > 0.5 && n > 0.3) this.msg('warn', 'Fuel starvation: without the boost pump the engine-driven pump cannot draw the fuel it is asking for in this thin air.', 'starved', 15);
    if (inBeta && inp.airspeed > 40) this.msg('alert', 'Beta range in flight: the blades are below the flight idle stop. The drag is enormous and control may be lost. Never in flight.', 'beta-air', 10);
    if (this.faults.pyLeak && this.running) this.msg('warn', 'The gas generator has rolled back and does not answer the power lever: the fuel control has lost its air pressure signal.', 'py', 25);
    if (this.ice > 0.15 && inp.separator < 0.5) this.msg('warn', 'Ice is building up on the inlet screen. Inertial separator to BYPASS.', 'ice', 25);
    if (this.faults.chips && this.n > 0.1) this.msg('warn', 'CHIP light: metal has been found in the reduction gearbox oil. Reduce torque and land, or shut down.', 'chip', 60);
    if (this.gearDamage > 0.6) this.msg('alert', 'The reduction gearbox is breaking up: the oil is overheating and the torque reading is unsteady.', 'gear', 30);
    if (this.running && this.pitch > 80 && inp.power > 0.25) this.msg('warn', 'Power on a feathered propeller: the blades are edge-on and give no thrust, and the torque only fights their drag. Power lever to idle, or propeller lever out of feather.', 'feather-power', 15);
    if (this.tank <= 0) this.msg('warn', 'The fuel tank is empty.', 'tank', 30);
    if (this.running && n > 0.6 && this.oilPressure < 2.8e5 && !this.faults.oilLeak) this.msg('warn', 'Oil pressure is low.', 'oil-low', 20);
    if (this.faults.oilLeak && this.oilQty < 2.5 && this.pitch > 30 && this.omegaP > 5) this.msg('warn', 'Low on oil: the propeller has lost the oil that holds its blades fine and is drifting to feather.', 'prop-oil', 20);
    void npRef;
  }

  private publish(npRef: number): void {
    const o = this.outputs;
    const c = this.cycle;
    const master = this.inputs.master > 0.5;
    const np = this.np;
    o.n = this.n;
    o.ngRpm = this.omegaG * RPM;
    o.ptPct = this.npt;
    o.propRpm = np;
    o.npRef = npRef;
    // a breaking gearbox shakes the torquemeter
    this.torqueNoise = this.torqueNoise * 0.85 + (this.rng() - 0.5) * 0.15;
    o.torque = this.torque * (1 + 0.6 * this.gearDamage * this.torqueNoise);
    o.shp = this.torque * this.omegaP;
    o.propThrust = this.prop.thrust;
    o.jetThrust = c.jetThrust;
    o.thrust = this.prop.thrust + c.jetThrust;
    o.itt = this.Titt - K;
    o.tet = c.T4 - K;
    o.t3 = c.T3 - K;
    o.pr = c.PR;
    o.p3 = c.P3;
    o.airFlow = c.W2;
    o.fuelFlow = this.fuelFlow;
    o.pitch = this.pitch;
    o.betaMode = this.pitch < PITCH.flightIdle - 0.5 ? 1 : 0;
    o.reverse = this.pitch < PITCH.groundFine - 0.5 ? 1 : 0;
    o.feathered = this.pitch > 80 ? 1 : 0;
    o.hubOil = this.hubOil;
    o.bladeAlpha = this.prop.alpha;
    o.bladeStall = this.prop.stalled;
    o.slipstream = this.inputs.airspeed + 2 * this.prop.induced;
    o.induced = this.prop.induced;
    o.jetVelocity = c.V8;
    o.surgeMargin = this.surgeTimer > 0 ? 0 : clamp01(surgeMargin(c));
    o.surging = this.surging;
    o.surges = this.surgeCount;
    o.bleed = this.bleedOpen ? 1 : 0;
    o.fuelPressure = this.fuelPressure;
    o.fuelQty = this.tank;
    o.oilPressure = this.oilPressure;
    o.oilTemp = this.Toil - K;
    o.oilQty = this.oilQty;
    o.volts = master ? Math.max(0, this.busVolts) : 0;
    o.amps = master ? this.battAmps : 0;
    o.battery = this.soc;
    o.lit = this.lit ? 1 : 0;
    o.running = this.running ? 1 : 0;
    o.starter = this.starterOn ? 1 : 0;
    o.igniting = this.igniting ? 1 : 0;
    o.torch = this.torch;
    o.pooled = this.pooled;
    o.ice = this.ice;
    o.chip = this.faults.chips || this.gearDamage > 0.02 ? 1 : 0;
    o.gearDamage = this.gearDamage;
    o.seized = this.seized ? 1 : 0;
    o.turbineDamage = this.turbineDamage;
    o.peakStartItt = this.peakStartItt;
    o.fuelLimited = this.fuelLimit === 'acc' ? 1 : this.fuelLimit === 'dec' ? -1 : 0;
    o.toppingGovernor = this.fuelLimit === 'np' ? 1 : 0;
    o.mach = this.inputs.airspeed / Math.sqrt(1.4 * R_AIR * this.amb.T);
    o.wPT = this.omegaP * GEAR;
    o.wNg = this.omegaG;
    o.wProp = this.omegaP;
  }
}
