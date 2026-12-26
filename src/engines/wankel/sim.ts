import { R_AIR, atmosphere } from '../../core/atmosphere';
import { DEG, approach, clamp, clamp01, makeRng, smoothstep, wrap } from '../../core/mathx';
import type { EngineSim, MessageLevel } from '../../core/types';
import { gammaOf, orifice } from '../shared/gasdyn';
import { SimBase } from '../shared/simBase';
import { Turbocharger } from '../shared/turbo';
import { ATM, boostMap, boostShare, sparkMap, splitMap } from './ecu';
import { INPUT_DEFAULTS } from './inputs';
import {
  BUZZER_RPM,
  CYCLE,
  CYCLE_RAD,
  ECC,
  EXHAUST,
  FIRE_ANGLE,
  FLANKS,
  IDLE_RPM,
  INTAKE,
  LIMIT_RPM,
  N_CH,
  N_ROTORS,
  R_GEN,
  V_DISP,
  V_DISP_TOTAL,
  WIDTH,
  chamberName,
  chamberVolume,
  exhaustArea,
  intakeArea,
  plateFor,
  volumeRate,
} from './params';

/**
 * Shaft-angle-resolved simulation of a turbocharged two-rotor Wankel engine
 * on a dynamometer.
 *
 * Each of the six chambers is one gas zone, computed like the cylinder of a
 * piston engine: it is squeezed and expands with the volume the rotor leaves
 * it, breathes through ports that the rotor itself opens and shuts, burns and
 * loses heat. What makes it a rotary:
 *
 *  - a cycle takes three turns of the shaft, not two, and every rotor has three
 *    chambers a turn apart: one power stroke for each rotor in every turn;
 *  - neighbouring chambers are kept apart by nothing but the apex seal at the
 *    corner between them, so a chamber under pressure leaks into the one ahead
 *    and the one behind. The seals run on a film of oil that a small pump
 *    meters in, and that raw petrol washes off again;
 *  - the chamber is long, flat and always moving on: the flame is slow to
 *    cross it, two plugs have to light it, some of the charge at its trailing
 *    end never burns, and its large walls take much of the heat;
 *  - each stroke always happens in the same place, so one side of the housing
 *    is always hot and the other always cool, and the rotor is cooled by the
 *    engine's oil, thrown about inside it.
 */

/** Resolution of the traces: bins of 2 degrees of shaft over the 1080 of a cycle. */
export const BINS = CYCLE / 2;
const FIRE_RAD = FIRE_ANGLE.map((a) => a * DEG);

// ── gas and fuel ──
const LHV = 43.0e6; // lower heating value of petrol, J/kg
export const FA_ST = 0.0685; // stoichiometric fuel/air ratio (14.6 : 1)
/** share of the fuel that burns in the chamber: the flame never quite reaches the narrow trailing end */
const ETA_COMB = 0.93;
/** share that burns only in the hot exhaust, where it does no work but heats the turbine */
const AFTERBURN = 0.03;
const R_EX = 290;
const GAMMA_EX = 1.3;
const BURNED_FUEL = FA_ST / (1 + FA_ST);
const FUEL_DENSITY = 0.745; // kg per litre

// ── engine constants ──
const J_ENGINE = 0.12; // eccentric shaft, rotors, counterweights and flywheel, kg m2
const J_DYNO = 0.12; // rotor of the dynamometer and its shaft
const J = J_ENGINE + J_DYNO;
const V_BOOST = 0.0052; // compressor outlet, charge pipes and intercooler, m3
const V_MAN = 0.0034; // intake manifold behind the throttle, m3
const V_EX = 0.0012; // exhaust manifold and turbine inlet, m3
const CD_IN = 0.37;
const CD_EX = 0.6;
const A_THR_MAX = 2.5e-3;
const A_IDLE_BASE = 2.3e-5;
const A_IDLE_MIN = 5e-6;
const A_IDLE_MAX = 1.6e-4;
/** gap past a sound apex seal, and past the side and corner seals of a chamber, m2 */
const A_APEX = 0.9e-6;
const A_SIDE = 0.9e-6;
/** past a worn one, and past one that has broken */
export const A_WORN = 2.5e-6;
const A_BROKEN = 22e-6;
const A_WASTEGATE = 7.5e-4;
const A_BOOST_LEAK = 2.6e-4;
const FILTER_K = 7e4;
const COOLER_K = 3.2e5;
const DOWN_K = 5.2e5;
export const BOOST_HARD_LIMIT = 2.25e5;
const C_HEAT = 0.92; // multiplier on the Woschni-like heat transfer
/** share of it that goes into the rotor, and so into the oil: the housings, cooled by water, are the colder of the two */
const TO_ROTOR = 0.35;
/** how long the flame takes to cross the chamber at rated speed, deg of shaft, lit by both plugs */
const BURN_BASE = 104;
const KNOCK_K = 1.95;
const IDLE_SPARK = 0; // leading plugs at idle: at top dead centre
/** where the injectors spray, into the port as it lets a chamber fill */
export const INJ_ANGLE = 610;
const INJ_RATE = 0.0205; // both injectors of a rotor together, at 2.5 bar, kg/s
export const FUEL_PRESSURE = 2.9e5;
const TANK_CAPACITY = 60; // litres
export const OIL_CAPACITY = 4.6; // litres
const OIL_RELIEF = 5.0e5;
const BATTERY_AH = 60;
const STARTER_STALL_TORQUE = 135;
const STARTER_FREE_SPEED = 42; // rad/s at the shaft
const STARTER_R = 0.013;
export const DYNO_BRAKE_MAX = 300; // N m at full brake load
const DYNO_MAX = 450;
const DYNO_MOTOR = 150;
const HOLD_KP = 16;
const HOLD_KI = 120;
/** liquid petrol in a rotor's housing with which the engine counts as flooded, kg */
export const FLOODED = 0.5e-3;
/** turns of the shaft in which a washed seal gets most of its oil film back */
const FILM_TURNS = 16;
/** coolant that has got into a chamber, per cycle, at which it hardly burns any more: share of the charge */
const WATER_FULL = 0.3;
/** the same for what gathers in a chamber through a leaking seal while the engine stands */
const SEEPED = 0.22;

const MAX_DTHETA = 2 * DEG;
const SLOW_DT = 0.002;
const K = 273.15;
const TWO_PI = 2 * Math.PI;
/** boiling point of the coolant under its pressure cap */
const T_BOIL = 398.15;

/** The rotor whose leading plug dies, whose seal is worn, and which the coolant gets into. */
export const DEAD_PLUG_ROTOR = 1;
export const WORN_ROTOR = 0;
/** the corner of the front rotor whose seal is worn: between its faces 1 and 2 */
export const WORN_CORNER = 0;
export const WET_ROTOR = 0;

/** Dynamic viscosity of 20W-50 engine oil, Pa s. */
const oilViscosity = (Tc: number): number => Math.min(4, 0.0125 * Math.exp((100 - Tc) / 27));

export class Chamber {
  mAir = 0;
  mFuel = 0; // unburned fuel vapour
  mBurned = 0;
  /** fuel contained in the burned gas, kg */
  mBf = 0;
  T = 288;
  p = 101325;
  V = 0;
  Rb = R_AIR;

  // combustion
  burning = false;
  burnAngle = 0;
  burnDur = 1;
  qTotal = 0;
  fuel0 = 0;
  airUse0 = 0;
  xb = 0;
  flame = 0;
  burnedThisCycle = false;
  /** what the chamber held when its intake port shut, kg */
  trapped = 0;
  /** a bit for each plug that has had its turn this cycle: 1 leading, 2 trailing */
  tried = 0;
  /** and for each that lit the charge */
  lit = 0;
  knockInt = 0;
  knocked = false;
  pSpark = 101325;
  Tspark = 288;
  knockHeat = 0;

  // per-cycle bookkeeping
  workAcc = 0;
  imep = 0;
  peakP = 0;
  peakPLast = 0;
  /** highest pressure of the last compression that nothing burned in, at cranking speed: what a compression tester shows */
  compression = 0;
  /** whether it has drawn its charge while the engine was turning over properly, so that its compression means something */
  drew = false;
  lastPhi = 0;
  residual = 0;
  fireRate = 0;
  water = 0;

  exhH = 0;
  exhM = 0;
  egtRaw = 288;
  qWallAcc = 0;
  qWall = 0;

  readonly trP = new Float32Array(BINS);
  readonly trT = new Float32Array(BINS);
  readonly trFlame = new Float32Array(BINS);
  readonly trBurned = new Float32Array(BINS);
  readonly trPhi = new Float32Array(BINS);
  readonly trIn = new Float32Array(BINS);
  readonly trEx = new Float32Array(BINS);
  /** a bit for each plug that fired: 1 leading, 2 trailing */
  readonly trSpark = new Uint8Array(BINS);
  readonly trKnock = new Uint8Array(BINS);
  lastBin = -1;

  get mass(): number {
    return this.mAir + this.mFuel + this.mBurned;
  }
}

/** What belongs to a rotor and its housing, and is shared by its three chambers. */
export class Rotor {
  // gas pushed back into the intake port, drawn in again first
  bfAir = 0;
  bfFuel = 0;
  bfBurned = 0;
  bfBf = 0;
  /** liquid petrol lying in the housing, kg */
  wet = 0;
  /** oil film the apex seals run on: 1 as it should be, 0 dry */
  film = 1;
  /** wear of the seal at each corner, 0 new .. 1 worn out, and whether it has broken */
  readonly wear = [0, 0, 0];
  readonly broken = [false, false, false];
  /** detonation the seals have suffered, 1 breaks one */
  damage = 0;
  /** metal: the rotor, the side of the housing that the fire always passes, and the side the fresh charge passes */
  Trot = 288;
  Thot = 288;
  Tcold = 288;
  Tport = 288;
  /** heat given to those three since the slow loop last looked, J */
  qRot = 0;
  qHot = 0;
  qCold = 0;
  /** coolant that leaks in, as a share of the charge */
  water = 0;
}

export const FAULT_IDS = ['apexSeal', 'flooded', 'oilMetering', 'coolantSeal', 'leadingPlug', 'wastegate', 'boostLeak', 'lowOctane', 'oilCooler', 'flatBattery'] as const;

/** Environment settings, which a reset of the bench leaves alone. */
const ENVIRONMENT = ['altitude', 'oat', 'warmup'];

export class WankelSim extends SimBase implements EngineSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};

  /** angle of the eccentric shaft, rad, 0..6pi: three turns, one of the rotor */
  theta = 0;
  omega = 0;
  readonly ch: Chamber[] = [];
  readonly rot: Rotor[] = [];

  // ── induction ──
  boostM = 0;
  Tb = 288;
  pBoost = 101325;
  manAir = 0;
  pMan = 101325;
  Tman = 288;
  aInd = 2e-5;
  plate = 0;
  private mafAcc = 0;
  airFlow = 0;
  private leakAcc = 0;
  leakFlow = 0;
  filterDrop = 0;
  coolerDrop = 0;
  downDrop = 0;

  // ── turbocharger ──
  readonly turbo = new Turbocharger({
    inertia: 5.2e-5,
    speedDesign: 118000 / 9.549297,
    prDesign: 1.85,
    flowDesign: 0.17,
    etaC: 0.73,
    etaT: 0.67,
    turbineArea: 6.6e-4,
    turbinePr: 1.7,
    turbineT: 1200,
    loss: 260,
    nonReturn: false,
    surgeFlow: 0.3,
    stallBand: 0.06,
  });
  wastegate = 1;
  private wgCmd = 1;
  private wgI = 0;
  boostTarget = 101325;
  boostMax = 101325;
  overboost = false;
  private overTime = 0;
  private cutHold = 0;
  private wgFlowAcc = 0;
  wgFlow = 0;

  // ── fuel ──
  tank = TANK_CAPACITY;
  fuelPressure = 0;
  pumpOn = false;
  private primeTimer = 0;
  private fuelAcc = 0;
  fuelFlow = 0;

  // ── exhaust ──
  exM = 0;
  exT = 288;
  pEx = 101325;
  private exFlowAcc = 0;
  exFlow = 0;
  private sensF = 0;
  private sensA = 0;
  phiSensed = 1;
  Tpipe = 288;
  Tturbine = 288;
  Tegt = 288;
  Tdown = 288;
  /** how blue the exhaust is with burned oil, and how white with coolant, 0..1 */
  smokeOil = 0;
  smokeWater = 0;

  // ── engine control unit ──
  ecuOn = false;
  sparkAdv = 0;
  split = 15;
  knockRetard = 0;
  idleTarget = IDLE_RPM;
  private idleArea = 2e-5;
  private idleI = 0;
  private idleSpark = 0;
  /** CALIBRATION ONLY: fixed idle opening and spark advance when finite */
  fixedIdleArea = NaN;
  fixedSpark = NaN;
  stft = 0;
  closedLoop = false;
  dfco = false;
  private dfcoTimer = 0;
  private rpmEcu = 0;
  private rpmRate = 0;
  private dash = 1;
  revLimit = false;
  buzzer = false;
  clearFlood = false;
  fuelCut = true;
  mafCorr = 1;
  private mapEcu = 101325;
  private mapRate = 0;
  private boostEcu = 101325;
  private boostRate = 0;
  chargeEst = 0;
  phiCmd = 1;
  wallWet = 0;
  fan = false;
  fanSpeed = 0;
  mil = false;
  milCode = '';
  private misfireTime = [0, 0];
  private underTime = 0;

  // ── cooling ──
  Tcool = 288;
  thermostat = 0;
  /** a coolant seal between two housings has failed */
  sealGone = false;
  /** coolant that has gathered in the leaking chambers while the engine stood, as a share of the charge */
  private seeped = 0;
  /** the FLOODED lamp: on when a housing is wet enough to foul the plugs, off again only when it is all but dry */
  floodLamp = false;
  private testing = false;
  coolantLevel = 1;
  boiling = false;
  private hotTime = 0;

  // ── oil ──
  oilQty = OIL_CAPACITY;
  Toil = 288;
  oilPressure = 0;
  /** oil metered to the seals, kg/s */
  metered = 0;
  coolerOpen = 0;
  bearingDamage = 0;
  seized = false;

  // ── electrical ──
  soc = 0.9;
  busVolts = 12.6;
  battAmps = 0;
  starterOn = false;
  starterHeat = 0;
  starterLockout = false;
  starterTorque = 0;
  private starterSpeedFactor = 1;
  private accTorque = 0;
  private altTorque = 0;
  private brakeF = 0;
  charging = false;

  // ── dynamometer ──
  dynoTorque = 0;
  private dynoAcc = 0;
  private holdI = 0;

  amb = atmosphere(0, 15);

  // ── derived / averaged ──
  rpm = 0;
  mapF = 101325;
  boostF = 101325;
  brakeTorque = 0;
  dynoTorqueF = 0;
  frictionTorque = 0;
  private torqueAcc = 0;
  private torqueAccT = 0;
  running = false;
  private wasRunning = false;
  runTime = 0;
  crankTime = 0;
  knockLevel = 0;
  phi = 0;
  private lowOilTime = 0;
  private hintCooldown = 0;
  private slowAcc = 0;
  private rng = makeRng(20261225);

  constructor() {
    super();
    for (let i = 0; i < N_CH; i++) this.ch.push(new Chamber());
    for (let r = 0; r < N_ROTORS; r++) this.rot.push(new Rotor());
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.reset();
  }

  // ───────────────────────────── public API ─────────────────────────────

  /** The one action: a little oil through the plug holes, which seals the chambers for the next few turns. */
  trigger(id: string): void {
    if (id !== 'oilShot') return;
    if (this.rpm > 30) {
      this.msg('info', 'The plugs can only come out while the engine stands still.', 'oil-shot', 3);
      return;
    }
    for (const r of this.rot) r.film = Math.min(2, Math.max(1, r.film) + 0.7);
    this.msg('info', 'A spoonful of oil into each housing through the plug holes: it creeps round the seals and closes their gaps for a while.', 'oil-shot', 1);
  }

  setFault(id: string, active: boolean): void {
    if (!(id in this.faults)) return;
    const was = this.faults[id];
    this.faults[id] = active;
    if (active === was) return;
    if (id === 'flatBattery') this.soc = active ? 0.03 : 0.9;
    if (id === 'flooded') {
      if (active) this.flood(1.6e-3);
      else
        for (const r of this.rot) {
          r.wet = 0;
          r.film = 1;
        }
    }
    if (id === 'apexSeal') this.rot[WORN_ROTOR].wear[WORN_CORNER] = active ? 1 : 0;
    if (id === 'oilMetering' && !active) for (const r of this.rot) r.wear.fill(0);
    if (id === 'apexSeal' || (id === 'oilMetering' && !active)) if (this.faults.apexSeal) this.rot[WORN_ROTOR].wear[WORN_CORNER] = 1;
    if (id === 'coolantSeal' && !active && !this.sealGone) this.coolantLevel = 1;
    // an engine that stands has stood for a while
    if (id === 'coolantSeal' && active && this.rpm < 30) this.seeped = SEEPED;
  }

  /** Petrol lies in both housings, and has washed the oil off the seals. */
  private flood(wet: number): void {
    for (const r of this.rot) {
      r.wet = Math.max(r.wet, wet);
      r.film = Math.min(r.film, 0.12);
    }
  }

  reset(): void {
    for (const k of Object.keys(INPUT_DEFAULTS)) {
      if (ENVIRONMENT.includes(k)) continue;
      this.inputs[k] = INPUT_DEFAULTS[k];
    }
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.amb = this.ambient();
    const T = this.amb.T;
    const p = this.amb.p;
    this.time = 0;
    this.theta = 30 * DEG;
    this.omega = 0;
    for (let i = 0; i < N_CH; i++) {
      const c = this.ch[i];
      c.V = chamberVolume(wrap(this.theta - FIRE_RAD[i], CYCLE_RAD));
      c.T = T;
      c.p = p;
      c.mAir = (p * c.V) / (R_AIR * T);
      c.mFuel = c.mBurned = c.mBf = 0;
      c.burning = c.burnedThisCycle = c.knocked = false;
      c.tried = c.lit = 0;
      c.flame = c.xb = 0;
      c.workAcc = c.imep = c.peakP = c.peakPLast = c.compression = 0;
      c.exhH = c.exhM = 0;
      c.egtRaw = T;
      c.qWall = c.qWallAcc = c.knockHeat = 0;
      c.fireRate = c.lastPhi = c.residual = c.water = c.trapped = 0;
      c.drew = false;
      c.trP.fill(p);
      c.trT.fill(T);
      for (const tr of [c.trFlame, c.trBurned, c.trPhi, c.trIn, c.trEx, c.trSpark, c.trKnock]) tr.fill(0);
      c.lastBin = -1;
    }
    for (const r of this.rot) {
      r.bfAir = r.bfFuel = r.bfBurned = r.bfBf = 0;
      r.wet = 0;
      r.film = 1;
      r.wear.fill(0);
      r.broken.fill(false);
      r.damage = 0;
      r.Trot = r.Thot = r.Tcold = r.Tport = T;
      r.qRot = r.qHot = r.qCold = r.water = 0;
    }
    this.Tb = this.Tman = T;
    this.boostM = (p * V_BOOST) / (R_AIR * T);
    this.manAir = (p * V_MAN) / (R_AIR * T);
    this.pBoost = this.boostF = this.boostEcu = this.boostTarget = p;
    this.pMan = this.mapF = this.mapEcu = p;
    this.mapRate = this.boostRate = 0;
    this.plate = 0;
    this.airFlow = this.leakFlow = this.fuelFlow = 0;
    this.mafAcc = this.leakAcc = this.fuelAcc = 0;
    this.filterDrop = this.coolerDrop = this.downDrop = 0;
    this.turbo.reset(T);
    this.wastegate = this.wgCmd = 1;
    this.wgI = 0;
    this.overboost = false;
    this.overTime = this.cutHold = 0;
    this.wgFlow = this.wgFlowAcc = 0;
    this.tank = TANK_CAPACITY;
    this.fuelPressure = 0;
    this.pumpOn = false;
    this.primeTimer = 0;
    this.exM = (p * V_EX) / (R_EX * T);
    this.exT = T;
    this.pEx = p;
    this.exFlow = this.exFlowAcc = 0;
    this.sensF = this.sensA = 0;
    this.phiSensed = 1;
    this.Tpipe = this.Tturbine = this.Tegt = this.Tdown = T;
    this.smokeOil = this.smokeWater = 0;
    this.ecuOn = false;
    this.sparkAdv = 0;
    this.split = 15;
    this.knockRetard = 0;
    this.idleI = this.idleSpark = 0;
    this.stft = 0;
    this.closedLoop = this.dfco = this.revLimit = this.clearFlood = this.buzzer = false;
    this.dfcoTimer = 0;
    this.rpmEcu = this.rpmRate = 0;
    this.dash = 1;
    this.fuelCut = true;
    this.mafCorr = 1;
    this.chargeEst = this.wallWet = 0;
    this.fan = false;
    this.fanSpeed = 0;
    this.mil = false;
    this.milCode = '';
    this.misfireTime.fill(0);
    this.underTime = 0;
    this.Tcool = T;
    this.thermostat = 0;
    this.sealGone = false;
    this.seeped = 0;
    this.floodLamp = this.testing = false;
    this.coolantLevel = 1;
    this.boiling = false;
    this.hotTime = 0;
    this.oilQty = OIL_CAPACITY;
    this.Toil = T;
    this.oilPressure = 0;
    this.metered = 0;
    this.coolerOpen = 0;
    this.bearingDamage = 0;
    this.seized = false;
    this.soc = 0.9;
    this.busVolts = 12.6;
    this.starterOn = this.starterLockout = this.charging = false;
    this.starterHeat = 0;
    this.brakeF = 0;
    this.altTorque = 0;
    this.dynoTorque = this.dynoTorqueF = this.holdI = this.dynoAcc = 0;
    this.rpm = this.brakeTorque = 0;
    this.torqueAcc = this.torqueAccT = 0;
    this.running = this.wasRunning = false;
    this.runTime = this.crankTime = 0;
    this.knockLevel = this.phi = this.lowOilTime = 0;
    this.clearEvents();
    this.slowAcc = 0;
    this.slow(0);
  }

  step(dt: number): void {
    let remaining = dt;
    let guard = 0;
    while (remaining > 1e-9 && guard++ < 400000) {
      const w = Math.abs(this.omega);
      let h = w > 1e-3 ? MAX_DTHETA / w : 1e-3;
      if (h > 2.5e-4 && (w > 1e-3 || this.starterOn || this.turbo.omega > 100)) h = 2.5e-4;
      if (h > 1e-3) h = 1e-3;
      if (h > remaining) h = remaining;
      this.fast(h);
      this.time += h;
      this.slowAcc += h;
      if (this.slowAcc >= SLOW_DT) {
        this.slow(this.slowAcc);
        this.slowAcc = 0;
      }
      remaining -= h;
    }
  }

  /** Nine degrees of the shaft: three of the rotor. */
  advanceFine(): void {
    const start = this.theta;
    let t = 0;
    while (t < 0.02) {
      this.step(2.5e-4);
      t += 2.5e-4;
      let d = this.theta - start;
      if (d < 0) d += CYCLE_RAD;
      if (d >= 9 * DEG && d < Math.PI) break;
    }
  }

  /** Gap past the seal at corner `k` of a rotor, m2. A film of oil closes it, a dry seal lets more through, a worn or broken one most of all. */
  sealGap(r: number, k: number): number {
    const s = this.rot[r];
    if (s.broken[k]) return A_BROKEN;
    const dry = 1 + 4.5 * (1 - Math.min(1, s.film)) ** 2;
    const oiled = s.film > 1 ? 1 - 0.75 * (s.film - 1) : 1;
    return (A_APEX * dry + (A_WORN - A_APEX) * s.wear[k]) * oiled;
  }

  private ambient() {
    const a = atmosphere(this.inputs.altitude, 15);
    const T = this.inputs.oat + K;
    return { p: a.p, T, rho: a.p / (R_AIR * T) };
  }

  // ─────────────────────────────── fast loop ───────────────────────────────

  private fast(h: number): void {
    const amb = this.amb;
    const thetaOld = this.theta;
    const dTheta = this.seized ? 0 : this.omega * h;
    const rpm = this.omega * 9.549297;
    const tb = this.turbo;

    // ── charge air: compressor, intercooler, throttle, manifold ──
    let Tb = this.Tb;
    const pBoost = (this.boostM * R_AIR * Tb) / V_BOOST;
    this.pBoost = pBoost;
    const Tman = this.Tman;
    let buffered = 0;
    for (const r of this.rot) buffered += r.bfAir + r.bfFuel + r.bfBurned;
    const pMan = ((this.manAir + buffered) * R_AIR * Tman) / V_MAN;
    this.pMan = pMan;
    const p1 = amb.p - this.filterDrop;
    const p4 = amb.p + this.downDrop;
    tb.step(h, p1, amb.T, pBoost + this.coolerDrop, this.pEx, this.exT, p4);
    {
      let mc = tb.flowC * h;
      if (mc >= 0) {
        const eff = 0.78 - 0.14 * clamp01(tb.flowC / 0.2);
        const Tin = tb.T2 - eff * (tb.T2 - amb.T - 3);
        Tb = (this.boostM * Tb + mc * Tin) / (this.boostM + mc);
      } else if (-mc > 0.2 * this.boostM) mc = -0.2 * this.boostM;
      this.boostM += mc;
      this.mafAcc += mc;
      if (this.faults.boostLeak && pBoost > amb.p) {
        const ml = Math.min(orifice(pBoost, Tb, amb.p, A_BOOST_LEAK) * h, 0.2 * this.boostM);
        this.boostM -= ml;
        this.leakAcc += ml;
      }
    }
    {
      const vEq = (V_MAN * V_BOOST) / (V_MAN + V_BOOST);
      let mThr: number;
      if (pBoost >= pMan) {
        mThr = Math.min(orifice(pBoost, Tb, pMan, this.aInd), (0.5 * (pBoost - pMan) * vEq) / (R_AIR * Tman * h));
      } else {
        mThr = -Math.min(orifice(pMan, Tman, pBoost, this.aInd), (0.5 * (pMan - pBoost) * vEq) / (R_AIR * Tman * h), (0.5 * this.manAir) / h);
      }
      const dm = mThr * h;
      this.manAir = Math.max(1e-7, this.manAir + dm);
      this.boostM = Math.max(1e-6, this.boostM - dm);
    }
    this.Tb = Tb;

    const pEx = this.pEx;
    const exT = this.exT;
    let exIn = 0;
    let exH = 0;
    let exBack = 0;

    const octane = this.faults.lowOctane ? 0.45 : 1;
    const speedTerm = Math.pow((Math.abs(this.omega) * (R_GEN / 3 + ECC)) * 1.2 + 2, 0.8);
    const sparkLive = this.ecuOn && this.busVolts > 7 && !this.inputs.crankTest;
    let torqueGas = 0;

    for (let i = 0; i < N_CH; i++) {
      const c = this.ch[i];
      const rotor = i < FLANKS ? 0 : 1;
      const r = this.rot[rotor];
      const caOld = wrap(thetaOld - FIRE_RAD[i], CYCLE_RAD);
      const caNew = caOld + dTheta;
      const caOldDeg = caOld / DEG;
      const caNewDeg = caNew / DEG;
      let caDeg = caNewDeg % CYCLE;
      let knocks = 0;
      if (caDeg < 0) caDeg += CYCLE;

      // ── work on the rotor: isentropic volume change ──
      const Vold = c.V;
      const Vnew = chamberVolume(caNew);
      let m = c.mAir + c.mFuel + c.mBurned;
      const xbm = c.mBurned / m;
      const R = R_AIR + xbm * (c.Rb - R_AIR);
      const gam = gammaOf(c.T, xbm);
      const pOld = (m * R * c.T) / Vold;
      let T = Vnew === Vold ? c.T : c.T * Math.pow(Vold / Vnew, gam - 1);
      let p = (m * R * T) / Vnew;
      const dV = Vnew - Vold;
      const W = 0.5 * (pOld + p) * dV;
      c.workAcc += W;
      if (Math.abs(dTheta) > 1e-9) torqueGas += (W - amb.p * dV) / dTheta;
      else torqueGas += (p - amb.p) * volumeRate(caNew);
      c.V = Vnew;

      const cv = R / (gam - 1);
      const cp = cv + R;
      let dE = 0;
      const mcvT = m * cv * T;

      // ── side ports: the intake ──
      let flowIn = 0;
      const ai = intakeArea(caDeg);
      if (ai > 0) {
        const Ai = CD_IN * ai;
        // the air in the runners keeps coming after the chamber has begun to shrink
        const pPort = pMan * (1 + (caDeg > 800 ? 0.09 * clamp01(rpm / 6500) ** 2 : 0));
        if (pPort >= p) {
          let dm = Math.min(orifice(pPort, Tman, p, Ai) * h, (0.5 * (pPort - p) * Vnew) / (1.36 * R_AIR * Tman));
          if (dm > 0) {
            const buf = r.bfAir + r.bfFuel + r.bfBurned;
            const fromBuf = dm < buf ? dm : buf;
            if (fromBuf > 0) {
              const f = fromBuf / buf;
              c.mAir += r.bfAir * f;
              c.mFuel += r.bfFuel * f;
              c.mBurned += r.bfBurned * f;
              c.mBf += r.bfBf * f;
              const k = 1 - f;
              r.bfAir *= k;
              r.bfFuel *= k;
              r.bfBurned *= k;
              r.bfBf *= k;
            }
            const a = Math.min(dm - fromBuf, this.manAir * 0.5);
            c.mAir += a;
            this.manAir -= a;
            dm = fromBuf + a;
            dE += dm * 1005 * Tman;
            flowIn = dm / h;
          }
        } else {
          const dm = Math.min(orifice(p, T, pPort, Ai) * h, (0.5 * (p - pPort) * Vnew) / (gam * R * T), 0.5 * m);
          const f = dm / m;
          r.bfAir += c.mAir * f;
          r.bfFuel += c.mFuel * f;
          r.bfBurned += c.mBurned * f;
          r.bfBf += c.mBf * f;
          const k = 1 - f;
          c.mAir *= k;
          c.mFuel *= k;
          c.mBurned *= k;
          c.mBf *= k;
          dE -= dm * cp * T;
          flowIn = -dm / h;
        }
      }

      // ── the window in the housing: the exhaust ──
      let flowEx = 0;
      const ae = exhaustArea(caDeg);
      if (ae > 0) {
        const Ae = CD_EX * ae;
        const mNow = c.mAir + c.mFuel + c.mBurned;
        if (p >= pEx) {
          const dm = Math.min(orifice(p, T, pEx, Ae) * h, (0.5 * (p - pEx) * Vnew) / (gam * R * T), 0.5 * mNow);
          const f = dm / mNow;
          this.sensF += f * (c.mBf + 0.3 * c.mFuel);
          this.sensA += f * (c.mAir + c.mBurned - c.mBf);
          const k = 1 - f;
          c.mAir *= k;
          c.mFuel *= k;
          c.mBurned *= k;
          c.mBf *= k;
          dE -= dm * cp * T;
          // what the flame left behind goes on burning in the hot port
          const Tp = T + (c.burnedThisCycle ? (AFTERBURN * c.qTotal) / (ETA_COMB * Math.max(1e-5, c.trapped) * 1200) : 0);
          c.exhH += dm * Tp;
          c.exhM += dm;
          exIn += dm;
          exH += dm * Tp;
          flowEx = dm / h;
        } else {
          const Tex = exT > 330 ? exT : 330;
          const dm = Math.min(orifice(pEx, Tex, p, Ae) * h, (0.5 * (pEx - p) * Vnew) / (GAMMA_EX * R_EX * Tex), 0.2 * this.exM);
          c.mBurned += dm;
          c.mBf += dm * BURNED_FUEL;
          dE += dm * 1150 * Tex;
          exBack += dm;
          flowEx = -dm / h;
        }
      }

      // ── past the side seals, into the space inside the rotor ──
      if (p > amb.p) {
        const mNow = c.mAir + c.mFuel + c.mBurned;
        const dm = Math.min(orifice(p, T, amb.p, A_SIDE) * h, 0.3 * mNow);
        const k = 1 - dm / mNow;
        c.mAir *= k;
        c.mFuel *= k;
        c.mBurned *= k;
        c.mBf *= k;
        dE -= dm * cp * T;
      }

      // ── injection and ignition, on the control unit's command ──
      if (dTheta > 0) {
        if (caOldDeg < INJ_ANGLE && caNewDeg >= INJ_ANGLE) this.inject(c, r, rpm);
        const rel = caNewDeg > CYCLE / 2 ? caNewDeg - CYCLE : caNewDeg;
        if (sparkLive && rel > -110 && rel < 80 && rpm > 40) {
          if (!(c.tried & 1) && rel >= -this.sparkAdv) this.fire(c, i, rotor, 1);
          if (!(c.tried & 2) && rel >= this.split - this.sparkAdv) this.fire(c, i, rotor, 2);
        }
      }

      // ── combustion ──
      if (c.burning) {
        // one flame alone has the whole length of the chamber to go
        c.burnAngle += Math.abs(dTheta) * (c.lit === 3 ? 1 : c.lit === 1 ? 0.8 : 0.66);
        const x = c.burnAngle / c.burnDur;
        const xbNew = x >= 1 ? 1 : 1 - Math.exp(-6.9 * Math.pow(x, 2.4));
        const dxb = xbNew - c.xb;
        if (dxb > 0) {
          dE += c.qTotal * dxb;
          const df = Math.min(c.fuel0 * dxb, c.mFuel);
          const da = Math.min(c.airUse0 * dxb, c.mAir);
          c.mFuel -= df;
          c.mAir -= da;
          c.mBurned += df + da;
          c.mBf += df;
          c.xb = c.flame = xbNew;
        }
        if (!c.knocked) {
          // autoignition of the unburned end gas (Livengood-Wu integral)
          const Tu = c.Tspark * Math.pow(p / c.pSpark, 0.26);
          const tau = KNOCK_K * 0.01768 * octane * Math.pow(p / 101325, -1.7) * Math.exp(3800 / Tu);
          c.knockInt += h / tau;
          if (c.knockInt >= 1 && c.xb < 0.95) {
            c.knocked = true;
            const intensity = 1 - c.xb;
            c.burnAngle = Math.max(c.burnAngle, 0.9 * c.burnDur);
            c.knockHeat = Math.min(3, c.knockHeat + 2 * intensity + 0.4);
            // the blow lands on the thin seals: a rotary stands much less of this than pistons do
            r.damage += 0.012 * intensity * (1 + this.knockLevel);
            this.knockLevel = Math.min(4, this.knockLevel + 0.4 * intensity + 0.08);
            if (this.ecuOn) this.knockRetard = Math.min(15, this.knockRetard + 0.8 + 3 * intensity);
            knocks = 1;
            this.signal('knock', { rotor, intensity });
          }
        }
        if (xbNew >= 0.9995) {
          c.burning = false;
          c.flame = 1;
        }
      }

      // ── heat to the walls: long, thin and swept along, the chamber has a great deal of wall ──
      m = c.mAir + c.mFuel + c.mBurned;
      T = clamp((mcvT + dE) / (m * cv), 200, 3400);
      p = (m * R * T) / Vnew;
      {
        const hc = C_HEAT * 120 * Math.pow(p * 1e-5, 0.8) * Math.pow(T, -0.4) * speedTerm * (1 + 1.5 * c.knockHeat);
        const area = 0.031 + (2 * Vnew) / WIDTH;
        const hot = caDeg < 330 || caDeg > 960;
        const Tw = 0.5 * (r.Trot + (hot ? r.Thot : r.Tcold));
        let q = hc * area * (T - Tw) * h;
        const qMax = 0.2 * m * cv * Math.abs(T - Tw);
        q = clamp(q, -qMax, qMax);
        T -= q / (m * cv);
        c.qWallAcc += q;
        r.qRot += TO_ROTOR * q;
        if (hot) r.qHot += (1 - TO_ROTOR) * q;
        else r.qCold += (1 - TO_ROTOR) * q;
      }
      c.T = T;
      c.p = p = (m * R * T) / Vnew;
      if (p > c.peakP) c.peakP = p;

      // ── traces for the view ──
      const bin = Math.min(BINS - 1, Math.floor(caDeg / 2));
      if (bin !== c.lastBin) {
        c.trSpark[bin] = c.trKnock[bin] = 0;
        c.lastBin = bin;
      }
      if (knocks) c.trKnock[bin] = 1;
      c.trP[bin] = p;
      c.trT[bin] = T;
      c.trFlame[bin] = c.flame;
      c.trBurned[bin] = c.mBurned / m;
      c.trPhi[bin] = c.mFuel / (c.mAir + 1e-9) / FA_ST;
      c.trIn[bin] = flowIn;
      c.trEx[bin] = flowEx;

      // ── once-per-cycle events ──
      if (dTheta > 0) {
        if (caOldDeg < EXHAUST.open && caNewDeg >= EXHAUST.open) this.onExhaustOpens(c, i, rotor, p);
        if (caOldDeg < INTAKE.open && caNewDeg >= INTAKE.open) {
          c.flame = 0;
          c.burning = c.burnedThisCycle = false;
          c.tried = c.lit = 0;
          c.imep = c.workAcc / V_DISP;
          c.workAcc = 0;
        }
        if (caOldDeg < EXHAUST.close && caNewDeg >= EXHAUST.close) {
          if (c.exhM > 1e-6) c.egtRaw += 0.6 * (c.exhH / c.exhM - c.egtRaw);
          c.exhH = c.exhM = 0;
        }
        if (caOldDeg < INTAKE.close && caNewDeg >= INTAKE.close) {
          c.trapped = m;
          c.water = r.water;
          c.drew = c.drew && rpm > 120;
        }
        if (caOldDeg < 90 && caNewDeg >= 90) {
          if (!c.burnedThisCycle && c.drew && this.starterOn && this.plate > 0.8) c.compression = Math.max(0, c.peakP - amb.p);
          c.peakPLast = c.peakP;
        }
        if (caOldDeg < 540 && caNewDeg >= 540) {
          c.peakP = 0;
          c.drew = rpm > 60;
        }
      }
    }

    // ── past the apex seals, from each chamber to its neighbours: always from the fuller to the emptier ──
    for (let rotor = 0; rotor < N_ROTORS; rotor++) {
      for (let k = 0; k < FLANKS; k++) {
        // the corner between a face and the one that follows it round
        const a = this.ch[rotor * FLANKS + k];
        const b = this.ch[rotor * FLANKS + ((k + 2) % FLANKS)];
        const from = a.p >= b.p ? a : b;
        const to = from === a ? b : a;
        if (from.p - to.p < 500) continue;
        const mf = from.mAir + from.mFuel + from.mBurned;
        const mt = to.mAir + to.mFuel + to.mBurned;
        const dm = Math.min(orifice(from.p, from.T, to.p, this.sealGap(rotor, k)) * h, 0.2 * mf);
        const f = dm / mf;
        // the gas arrives with its enthalpy, and leaves what stays behind a little colder
        to.T = clamp((mt * to.T + dm * 1.35 * from.T) / (mt + dm), 200, 3400);
        from.T = Math.max(200, from.T * (1 - 0.35 * f));
        to.mAir += from.mAir * f;
        to.mFuel += from.mFuel * f;
        to.mBurned += from.mBurned * f;
        to.mBf += from.mBf * f;
        const keep = 1 - f;
        from.mAir *= keep;
        from.mFuel *= keep;
        from.mBurned *= keep;
        from.mBf *= keep;
      }
    }

    // ── exhaust manifold, turbine and wastegate ──
    {
      const m0 = this.exM;
      const T0 = exT;
      let out = tb.flowT * h;
      let wg = 0;
      const aWg = A_WASTEGATE * this.wastegate;
      if (pEx >= p4) {
        wg = orifice(pEx, T0, p4, aWg) * h;
        const lim = (0.5 * (pEx - p4) * V_EX) / (GAMMA_EX * R_EX * T0);
        if (out + wg > lim) {
          const k = lim / (out + wg);
          out *= k;
          wg *= k;
        }
      } else {
        out = -Math.min(orifice(p4, T0, pEx, aWg + tb.spec.turbineArea) * h, (0.5 * (p4 - pEx) * V_EX) / (GAMMA_EX * R_EX * T0));
      }
      if (out + wg > 0.3 * m0) {
        const k = (0.3 * m0) / (out + wg);
        out *= k;
        wg *= k;
      }
      this.wgFlowAcc += wg;
      const leave = out + wg;
      const m1 = Math.max(1e-6, m0 + exIn - exBack - leave);
      const T1 = clamp((m0 * T0 + GAMMA_EX * (exH - exBack * T0 - leave * T0)) / m1, 250, 2400);
      this.exM = m1;
      this.exT = T1;
      this.pEx = (m1 * R_EX * T1) / V_EX;
      this.exFlowAcc += exIn;
    }

    // ── the shaft ──
    this.theta = wrap(thetaOld + dTheta, CYCLE_RAD);
    const inp = this.inputs;
    let w = this.omega;
    this.brakeF += (clamp01(inp.dynoMode === 1 ? inp.brake : 0) - this.brakeF) * (1 - Math.exp(-h / 0.3));
    let absorbed = 0;
    if (inp.dynoMode === 1) absorbed = this.brakeF * DYNO_BRAKE_MAX * Math.tanh(Math.max(0, w) / 6);
    else if (inp.dynoMode === 2) {
      const err = w - inp.holdRpm / 9.549297;
      this.holdI = clamp(this.holdI + HOLD_KI * err * h, -DYNO_MOTOR, DYNO_MAX);
      absorbed = clamp(HOLD_KP * err + this.holdI, -DYNO_MOTOR, DYNO_MAX);
    }
    if (inp.dynoMode !== 2) this.holdI = 0;
    this.dynoTorque = absorbed;
    this.dynoAcc += absorbed * h;

    let tStarter = 0;
    if (this.starterOn && w < STARTER_FREE_SPEED * this.starterSpeedFactor) tStarter = this.starterTorque * (1 - w / (STARTER_FREE_SPEED * this.starterSpeedFactor));
    const accDrag = (this.accTorque + 0.3) * Math.tanh(w / 5);
    const tf = this.frictionTorque;
    if (this.seized) w = 0;
    else {
      const net = torqueGas + tStarter - accDrag - absorbed;
      if (w !== 0) {
        const wNew = w + ((net - Math.sign(w) * tf) / J) * h;
        w = wNew * w < 0 && Math.abs(net) <= tf * 1.15 ? 0 : wNew;
      } else if (Math.abs(net) > tf * 1.15) w = ((net - Math.sign(net) * tf) / J) * h;
    }
    this.omega = w;
    this.torqueAcc += (torqueGas - (w !== 0 ? tf : 0) - accDrag) * h;
    this.torqueAccT += h;
  }

  /** The injectors of a rotor spray into its port as a chamber fills. */
  private inject(c: Chamber, r: Rotor, rpm: number): void {
    // petrol lying in the housing evaporates into whatever comes by, the more the warmer the metal
    const warm = smoothstep(273, 360, r.Tcold);
    const dry = this.fuelCut || rpm < 40 || this.tank <= 0 || this.fuelPressure < 0.8e5;
    // (as long as nothing fires, the little air that passes a shut throttle has enough to carry with what is sprayed into it)
    const burns = this.running && c.fireRate > 0.4;
    const takes = dry || burns ? 1 : 0.05;
    const lift = takes * Math.min(r.wet, (0.8e-5 + 6e-5 * warm) * (0.35 + 0.65 * clamp01(r.wet / FLOODED)) + 0.03 * r.wet);
    r.wet -= lift;
    c.mFuel += lift;
    // and some of it is swept out of the exhaust port as liquid
    r.wet *= 1 - 0.015 * takes;
    if (dry) return;
    const want = (this.chargeEst * FA_ST * this.phiCmd * (1 + this.stft)) / (1 - this.wallWet);
    // the injectors run out of time at high speed: they can be open for 0.85 of each turn
    const most = INJ_RATE * Math.sqrt(this.fuelPressure / FUEL_PRESSURE) * (51 / Math.max(rpm, 60));
    const d = Math.min(want, most);
    if (d <= 0) return;
    const lost = d * this.wallWet;
    c.mFuel += d - lost;
    // most of what lands on cold metal creeps out with the exhaust sooner or later, but an engine that does not fire collects it
    r.wet = Math.min(3e-3, r.wet + (burns ? 0.04 : 0.55) * lost);
    this.tank -= d / FUEL_DENSITY;
    this.fuelAcc += d;
  }

  /** A plug has its turn: bit 1 the leading plug, bit 2 the trailing one. */
  private fire(c: Chamber, i: number, rotor: number, bit: number): void {
    c.tried |= bit;
    const only = this.inputs.plugs;
    if ((only === 1 && bit === 2) || (only === 2 && bit === 1)) return;
    if (this.faults.leadingPlug && rotor === DEAD_PLUG_ROTOR && bit === 1) return;
    const bin = c.lastBin >= 0 ? c.lastBin : 0;
    c.trSpark[bin] |= bit;
    c.trSpark[(bin + 1) % BINS] |= bit;
    if (c.burning) {
      c.lit |= bit;
      return;
    }
    if (c.burnedThisCycle) return;

    const rpm = this.omega * 9.549297;
    const m = c.mAir + c.mFuel + c.mBurned;
    const phi = c.mFuel / Math.max(c.mAir, 1e-9) / FA_ST;
    const xr = c.mBurned / m;
    c.lastPhi = phi;
    c.residual = xr;
    // a plug in a chamber that has lost too much of its pressure, too much petrol or water in it, or full of old gas, does nothing
    const squeezed = smoothstep(2.6e5, 4.6e5, (c.p * ATM) / this.amb.p);
    const wetPlug = 1 - smoothstep(0.35, 1.0, this.rot[rotor].wet / FLOODED);
    const pIgn = smoothstep(0.58, 0.74, phi) * (1 - smoothstep(1.75, 2.1, phi)) * (1 - smoothstep(0.4, 0.62, xr)) * squeezed * wetPlug * (1 - smoothstep(0.5 * WATER_FULL, WATER_FULL, c.water));
    if (pIgn <= 0 || this.rng() >= pIgn) return;

    c.burning = c.burnedThisCycle = true;
    c.lit = bit;
    c.burnAngle = c.xb = 0;
    c.knockInt = 0;
    c.knocked = false;
    c.fuel0 = c.mFuel;
    c.airUse0 = Math.min(c.mAir, c.mFuel / FA_ST);
    if (phi <= 1) c.qTotal = c.mFuel * LHV * ETA_COMB * Math.sqrt(smoothstep(0.5, 0.85, phi));
    else c.qTotal = c.mAir * FA_ST * LHV * ETA_COMB * Math.max(0.6, 1 - 0.11 * (phi - 1));
    c.Rb = R_AIR * (1 + 0.3 * clamp(phi - 1, 0, 1));
    const fPhi = phi < 1.12 ? 1 + 3 * (1.12 - phi) ** 2 : 1 + 1.5 * (phi - 1.12) ** 2;
    const fRpm = clamp(Math.pow(Math.max(rpm, 60) / 5500, 0.22), 0.55, 1.1);
    // so much old gas stays in the chamber at idle that no two power strokes are alike: the lumpy idle of a rotary
    const scatter = 1 + (0.04 + 0.9 * xr) * (this.rng() * 2 - 1);
    c.burnDur = BURN_BASE * DEG * fPhi * (1 + 2.2 * xr) * fRpm * scatter;
    c.qTotal *= (1 - 1.6 * Math.pow(Math.max(0, xr - 0.1), 1.3)) * (1 - 0.8 * clamp01(c.water / WATER_FULL));
    // with only one plug at work, more of the charge is still unburned when the chamber moves out of reach
    if (only !== 0 || (this.faults.leadingPlug && rotor === DEAD_PLUG_ROTOR)) c.qTotal *= bit === 1 ? 0.97 : 0.93;
    c.pSpark = c.p;
    c.Tspark = c.T;
  }

  private onExhaustOpens(c: Chamber, i: number, rotor: number, p: number): void {
    const fired = c.burnedThisCycle;
    c.fireRate += ((fired ? 1 : 0) - c.fireRate) * 0.12;
    this.signal('exhaust', { rotor, ch: i, p: p - this.pEx, fired: fired ? 1 : 0 });
    // petrol that has not burned meets a hot manifold
    if (!fired && c.mFuel > 0.25 * c.mAir * FA_ST && this.Tpipe > 640 && this.rng() < 0.4) {
      this.signal('afterfire', { rotor, strength: clamp(c.lastPhi, 0.5, 1.5) });
      this.msg('info', 'Afterfire: unburned mixture has gone off in the hot exhaust, with a flame at the tailpipe.', 'afterfire', 12);
    }
  }

  // ─────────────────────────────── slow loop ───────────────────────────────

  private slow(dt: number): void {
    const inp = this.inputs;
    const amb = (this.amb = this.ambient());
    const rpmNow = this.omega * 9.549297;
    const accel = clamp(inp.warmup, 1, 30);
    const tb = this.turbo;

    // ── averaged flows ──
    if (dt > 0) {
      const a = 1 - Math.exp(-dt / 0.04);
      this.airFlow += (this.mafAcc / dt - this.airFlow) * a;
      this.leakFlow += (this.leakAcc / dt - this.leakFlow) * a;
      this.exFlow += (this.exFlowAcc / dt - this.exFlow) * a;
      this.wgFlow += (this.wgFlowAcc / dt - this.wgFlow) * a;
      this.fuelFlow += (this.fuelAcc / dt - this.fuelFlow) * (1 - Math.exp(-dt / 0.25));
      this.mafAcc = this.leakAcc = this.exFlowAcc = this.wgFlowAcc = this.fuelAcc = 0;
      this.rpm = approach(this.rpm, rpmNow, dt, 0.05);
      const was = this.rpmEcu;
      this.rpmEcu = approach(this.rpmEcu, rpmNow, dt, 0.02);
      this.rpmRate = approach(this.rpmRate, (this.rpmEcu - was) / dt, dt, 0.1);
      this.mapF = approach(this.mapF, this.pMan, dt, 0.04);
      this.boostF = approach(this.boostF, this.pBoost, dt, 0.04);
      const before = this.mapEcu;
      this.mapEcu = approach(this.mapEcu, this.pMan, dt, 0.012);
      this.mapRate = approach(this.mapRate, (this.mapEcu - before) / dt, dt, 0.015);
      const bBefore = this.boostEcu;
      this.boostEcu = approach(this.boostEcu, this.pBoost, dt, 0.012);
      this.boostRate = approach(this.boostRate, (this.boostEcu - bBefore) / dt, dt, 0.015);
      if (this.torqueAccT > 0) {
        this.brakeTorque = approach(this.brakeTorque, this.torqueAcc / this.torqueAccT, dt, 0.2);
        this.dynoTorqueF = approach(this.dynoTorqueF, this.dynoAcc / this.torqueAccT, dt, 0.2);
        this.torqueAcc = this.torqueAccT = this.dynoAcc = 0;
      }
    }
    const rpm = Math.max(0, this.rpm);
    const TcoolC = this.Tcool - K;

    // ── pressure losses in the ducts ──
    {
      const fc = Math.max(0, tb.flowC);
      this.filterDrop = FILTER_K * fc * fc;
      this.coolerDrop = COOLER_K * fc * fc;
      const fd = Math.max(0, tb.flowT + this.wgFlow);
      this.downDrop = DOWN_K * fd * fd;
    }

    // ── electrical ──
    const key = inp.ignition;
    const keyOn = key >= 1;
    const vOc = 11.7 + 1.1 * this.soc;
    const rInt = 0.0055 / (0.15 + 0.85 * this.soc);
    const wantStart = key === 2 && !this.starterLockout && !this.seized;
    let starter = wantStart && this.rpm < 450;
    let iStart = 0;
    if (starter) {
      const backEmf = clamp(this.omega / STARTER_FREE_SPEED, -0.5, 1) * 12.6;
      iStart = Math.max(0, (vOc - backEmf) / (rInt + STARTER_R));
      if (vOc - iStart * rInt < 6.8) {
        starter = false;
        iStart = 0;
        this.msg('alert', 'Battery too weak: the starter solenoid clicks but cannot turn the engine.', 'weak-batt', 6);
      }
    }
    if (starter !== this.starterOn) {
      this.starterOn = starter;
      this.signal(starter ? 'starterOn' : 'starterOff', {});
    }
    this.starterTorque = STARTER_STALL_TORQUE * (iStart > 0 ? vOc / (rInt + STARTER_R) / 640 : 0);
    this.starterSpeedFactor = vOc / 12.6;
    if (starter) {
      this.starterHeat += dt / 40;
      this.crankTime += dt;
      if (this.starterHeat > 1) {
        this.starterLockout = true;
        this.msg('alert', 'Starter overheated after 40 s of cranking. Let it cool before trying again.', 'starter-hot', 5);
      }
    } else {
      this.starterHeat = Math.max(0, this.starterHeat - dt / 60);
      if (this.starterLockout && this.starterHeat < 0.5) this.starterLockout = false;
      if (key !== 2) this.crankTime = 0;
    }
    const load = keyOn ? 5 + (this.pumpOn ? 6 : 0) + (rpm > 100 ? 8 : 0) + 22 * this.fanSpeed : 0.05;
    // it gives nothing at the speed at which the engine struggles to life, and takes no torque then either
    const altOn = keyOn && this.running && rpm > 500;
    this.charging = altOn;
    let battAmps: number;
    let altPower = 0;
    if (altOn) {
      const capacity = 80 * (0.45 + 0.55 * smoothstep(700, 2600, rpm));
      const charge = clamp(2 + 120 * Math.pow(1 - this.soc, 1.2), 0, Math.max(0, capacity - load));
      battAmps = charge - iStart - Math.max(0, load - capacity);
      this.busVolts = iStart > 0 ? vOc - iStart * rInt : battAmps >= 0 ? 14.3 : vOc + battAmps * rInt;
      altPower = (Math.min(load, capacity) + charge) * 14.3;
    } else {
      battAmps = -(load + iStart);
      this.busVolts = vOc + battAmps * rInt;
    }
    this.battAmps = battAmps;
    if (!this.faults.flatBattery || battAmps < 0) this.soc = clamp01(this.soc + (battAmps * dt) / (BATTERY_AH * 3600));
    const live = keyOn && this.busVolts > 7.5;
    if (live && !this.ecuOn) this.primeTimer = 2;
    this.ecuOn = live;
    if (!live && this.mil) {
      this.mil = false;
      this.milCode = '';
    }

    // ── fuel supply ──
    if (this.primeTimer > 0) this.primeTimer -= dt;
    const pump = live && this.tank > 0 && (this.primeTimer > 0 || rpm > 30 || this.starterOn);
    if (pump !== this.pumpOn) {
      this.pumpOn = pump;
      this.signal(pump ? 'pumpOn' : 'pumpOff', {});
    }
    // the regulator holds the fuel a fixed pressure above that in the manifold
    this.fuelPressure = pump ? approach(this.fuelPressure, FUEL_PRESSURE, dt, 0.2) : approach(this.fuelPressure, 0, dt, 60);

    // ── engine control unit ──
    const pedal = clamp01(inp.throttle);
    const loadFrac = clamp(this.mapEcu / ATM, 0, 3);
    const cold = 1 - smoothstep(5, 70, TcoolC);
    this.idleTarget = IDLE_RPM + 700 * cold;
    // thin air has to be let in through a wider opening, and so has more of it if the engine is slow to catch
    const thin = clamp(1.225 / amb.rho, 1, 2);
    if (!live) {
      this.idleArea = 2.6e-5;
      this.idleI = this.idleSpark = 0;
      this.dash = 1;
    } else if (rpm < 250 || this.starterOn) {
      this.idleArea = 3.4e-5 * (1 + 0.8 * cold) * thin * (1 + 0.06 * clamp(this.crankTime - 3, 0, 8));
      this.idleI = 0.2e-5;
      this.idleSpark = 0;
      this.dash = 1;
    } else if (pedal < 0.02 && dt > 0) {
      // Idle: the control unit finds the opening that suits (slowly, with the integral) and damps
      // what is left with the spark, which is held back at idle so that there is torque in hand.
      const err = this.idleTarget - this.rpmEcu;
      const base = A_IDLE_BASE * (1 + 1.1 * cold) * thin;
      // (only while the engine is slowing down: otherwise it would hold up the very speed it follows)
      const follow = this.rpmRate < -200 ? clamp(1 + 0.5 * (this.rpmEcu / this.idleTarget - 1.15), 1, 1.8) : 1;
      this.dash = Math.max(follow, this.dash - 0.4 * dt);
      const near = Math.abs(err) < 200 && this.dash < 1.02;
      const hanging = err < -150 && err > -900 && Math.abs(this.rpmRate) < 60 && !this.dfco && this.mapEcu > 0.2 * amb.p;
      const sagging = err >= 200 && this.rpmRate < 100;
      if (near || hanging || sagging) this.idleI = clamp(this.idleI + (err > 0 ? 1.8e-8 : 1.2e-8) * clamp(err, -250, 250) * dt, -0.6 * base, 9e-5);
      const catching = 6e-8 * clamp(-this.rpmRate - 150, 0, 900) * smoothstep(this.idleTarget + 400, this.idleTarget + 100, this.rpmEcu);
      const antiStall = 1.5e-7 * Math.max(0, err - 90) + catching;
      // well above the idle speed there is no need for much air: let the speed come down
      const shut = 1 - 0.45 * smoothstep(300, 1000, -err);
      this.idleArea = clamp((base + this.idleI) * this.dash * shut + antiStall, A_IDLE_MIN, A_IDLE_MAX);
      const ahead = err - 0.25 * clamp(this.rpmRate, -1200, 1200);
      this.idleSpark = approach(this.idleSpark, clamp(0.3 * ahead, -12, 16), dt, 0.02);
    } else {
      this.idleSpark = approach(this.idleSpark, 0, dt, 0.2);
      this.dash = Math.max(this.dash, clamp(1 + 0.5 * (this.rpmEcu / this.idleTarget - 1.15), 1, 1.8));
    }
    if (Number.isFinite(this.fixedIdleArea)) this.idleArea = this.fixedIdleArea;
    const plateTarget = live || inp.crankTest ? plateFor(pedal) : 0;
    this.plate = approach(this.plate, plateTarget, dt, 0.05);
    this.aInd = this.idleArea + (A_THR_MAX - this.idleArea) * this.plate;

    // ── boost: the control unit shuts the wastegate as far as it takes to hold its target ──
    {
      const share = live ? boostShare(pedal) : 0;
      // a little less in thin air, where the turbocharger would have to spin too fast
      const limit = Math.min(boostMap(rpm), 2.05 * (amb.p - this.filterDrop));
      this.boostMax = Math.max(amb.p, limit + clamp(inp.boostTrim, -0.6, 0.4) * 1e5);
      let target = amb.p + share * (this.boostMax - amb.p);
      target -= 2500 * this.knockRetard * share;
      target -= share * 0.4 * cold * (target - amb.p);
      this.boostTarget = Math.max(amb.p, target);
      if (dt > 0) {
        if (share < 0.02 || !this.running) {
          this.wgCmd = 1;
          this.wgI = 0;
        } else {
          const err = this.boostTarget - this.boostEcu;
          // (aiming at where the pressure will be in a moment, so as to open before it overshoots)
          const ahead = err - 0.3 * this.boostRate;
          const ff = 0.12 + 0.5 * smoothstep(2500, 6500, rpm);
          const raw = ff - 1.6e-5 * ahead - this.wgI;
          const pinned = (raw <= 0 && err > 0) || (raw >= 1 && err < 0);
          if (Math.abs(err) < 25e3 && !pinned) this.wgI = clamp(this.wgI + 2.5e-5 * err * dt, -0.6, 0.6);
          this.wgCmd = clamp(ff - 1.6e-5 * ahead - this.wgI, 0, 1);
        }
        this.wastegate = approach(this.wastegate, this.faults.wastegate ? 0 : this.wgCmd, dt, 0.08);
        const over = this.mapEcu > this.boostMax + 40e3 || this.mapEcu > BOOST_HARD_LIMIT;
        this.overTime = over ? this.overTime + dt : 0;
        this.cutHold = Math.max(0, this.cutHold - dt);
        if (this.overTime > 0.2 && !this.overboost) {
          this.overboost = true;
          this.cutHold = 0.4;
          this.signal('boostCut', {});
          this.msg('alert', 'Overboost: the charge pressure is far above what the control unit asked for. It cuts the fuel to protect the engine.', 'overboost', 10);
          this.setMil('OVERBOOST', 'the charge pressure is beyond what the wastegate should allow.');
        }
        if (this.overboost && this.cutHold <= 0 && this.mapEcu < Math.min(this.boostMax, BOOST_HARD_LIMIT) + 5e3) this.overboost = false;
      }
    }

    // ── spark: from the map, held back at idle, less while the knock sensor complains ──
    if (dt > 0) this.knockRetard = Math.max(0, this.knockRetard - 0.7 * dt);
    if (rpm < 250 || this.starterOn) {
      this.sparkAdv = 5;
      this.split = 15;
    } else {
      const map = sparkMap(rpm, loadFrac);
      const idling = pedal < 0.02 ? smoothstep(this.idleTarget + 900, this.idleTarget + 300, rpm) : 0;
      const base = map + (IDLE_SPARK + this.idleSpark - map) * idling;
      this.sparkAdv = clamp(base - this.knockRetard + clamp(inp.sparkTrim, -25, 25), -25, 55);
      this.split = splitMap(loadFrac);
    }
    if (Number.isFinite(this.fixedSpark)) this.sparkAdv = this.fixedSpark;

    // ── fuel: how much air each chamber will get, and how rich to make it ──
    const veSlope = 0.93 + 0.07 * smoothstep(1000, 3500, rpm) - 0.1 * smoothstep(5500, 7500, rpm);
    const veP0 = 7000 + 9000 * smoothstep(3500, 900, rpm);
    const mapAhead = clamp(this.mapEcu + this.mapRate * Math.min(0.2, 40 / Math.max(rpm, 100)), 0.6 * this.mapEcu, Math.max(this.boostEcu, amb.p) * 1.05);
    const chargeRaw = Math.max(0, (veSlope * (mapAhead - veP0) * V_DISP) / (R_AIR * this.Tman));
    if (dt > 0 && rpm > 350) {
      const predicted = (chargeRaw * N_ROTORS * rpm) / 60;
      const filling = (V_MAN * this.mapRate + V_BOOST * this.boostRate) / (R_AIR * this.Tman);
      const reaching = Math.max(0, this.airFlow - filling);
      this.mafCorr = approach(this.mafCorr, clamp(reaching / Math.max(predicted, 1e-5), 0.6, 1.25), dt, 0.7);
    } else if (rpm <= 350) this.mafCorr = 0.65;
    this.chargeEst = chargeRaw * this.mafCorr;
    // under boost a rotary is run rich, to keep the seals, the turbine and the end gas cool
    const enrich = 0.2 * smoothstep(1.05, 1.5, loadFrac) + clamp((this.Tegt - K - 960) / 500, 0, 0.12) * smoothstep(1, 1.3, loadFrac);
    const choke = 0.35 * (1 - smoothstep(-5, 60, TcoolC));
    this.phiCmd = 1 + enrich + choke * 0.35;
    // fuel sprayed onto cold metal is lost for this cycle
    this.wallWet = 0.32 * (1 - smoothstep(0, 75, TcoolC));

    if (dt > 0) {
      const fall = Math.max(0, -this.rpmRate);
      const wantCut = pedal < 0.02 && rpm > 1900 + 0.9 * fall && TcoolC > 45;
      this.dfcoTimer = wantCut ? this.dfcoTimer + dt : 0;
      if (this.dfcoTimer > 0.7) this.dfco = true;
      if (this.dfco && (pedal >= 0.02 || rpm < 1350 + 0.5 * fall)) this.dfco = false;
      if (rpm > LIMIT_RPM) {
        if (!this.revLimit) this.msg('warn', `Rev limiter: the control unit cuts the fuel above ${LIMIT_RPM} rpm.`, 'limiter', 15);
        this.revLimit = true;
      } else if (rpm < LIMIT_RPM - 120) this.revLimit = false;
      const buzz = live && rpm > (this.buzzer ? BUZZER_RPM - 80 : BUZZER_RPM);
      if (buzz !== this.buzzer) {
        this.buzzer = buzz;
        this.signal(buzz ? 'buzzerOn' : 'buzzerOff', {});
        if (buzz) this.msg('info', 'The buzzer: 7000 rpm is close. A rotary runs so smoothly there that the driver gets no other warning.', 'buzzer', 60);
      }
    }
    this.clearFlood = this.starterOn && pedal > 0.9;
    this.fuelCut = !live || this.dfco || this.revLimit || this.clearFlood || this.overboost || inp.crankTest > 0;

    // ── oxygen sensor and fuel trim ──
    if (dt > 0) {
      this.closedLoop = this.running && TcoolC > 40 && this.runTime > 6 && enrich < 0.02 && !this.fuelCut;
      if (this.sensA > 1e-6) {
        this.phiSensed = approach(this.phiSensed, this.sensF / this.sensA / FA_ST, dt, 0.05 + 0.0005 / (this.exFlow + 0.002));
        this.sensF = this.sensA = 0;
      }
      if (this.closedLoop) this.stft = clamp(this.stft + 0.7 * (1 - this.phiSensed) * dt, -0.25, 0.25);
      else if (!this.running) this.stft = approach(this.stft, 0, dt, 1);
    }

    // ── radiator fan ──
    this.fanSpeed = approach(this.fanSpeed, live ? smoothstep(95, 104, TcoolC) : 0, dt * accel, 1.5);
    {
      const want = this.fanSpeed > (this.fan ? 0.03 : 0.08);
      if (want !== this.fan) {
        this.fan = want;
        this.signal(want ? 'fanOn' : 'fanOff', {});
      }
    }

    if (dt > 0) this.slowBody(dt, rpm, accel, altPower);

    // ── what the chambers are getting ──
    let phi = 0;
    let fr = 0;
    for (const c of this.ch) {
      phi += c.lastPhi;
      fr += c.fireRate;
    }
    this.phi = phi / N_CH;
    fr /= N_CH;
    const heldBack = this.ecuOn && (this.dfco || this.revLimit || this.overboost);
    // (just after a cut the chambers have yet to burn again, but nobody would call the engine stopped)
    const coasting = this.ecuOn && this.wasRunning && this.rpm > 1500 && this.tank > 0 && !inp.crankTest;
    this.running = this.rpm > 380 && (fr > 0.3 || heldBack || coasting) && !this.starterOn;
    if (dt > 0) this.diagnose(dt, fr);
    this.publish(fr);
  }

  /** Oil, seals, friction and heat. */
  private slowBody(dt: number, rpm: number, accel: number, altPower: number): void {
    const amb = this.amb;
    const tb = this.turbo;
    const dth = dt * accel;
    const load = clamp(this.mapF / ATM, 0, 2.5);

    // ── oil: pump, relief valve, cooler ──
    const ToilC = this.Toil - K;
    const mu = oilViscosity(ToilC);
    const pickup = smoothstep(0.6, 1.8, this.oilQty);
    const pT = Math.min(OIL_RELIEF * (1 + 0.12 * smoothstep(0.03, 0.4, mu)), 1250 * Math.pow(rpm, 0.8) * Math.pow(mu / 0.0125, 0.5)) * pickup;
    this.oilPressure = approach(this.oilPressure, pT, dt, pT > this.oilPressure ? 0.4 + 3 * smoothstep(0.05, 0.8, mu) : 0.4);
    if (rpm > 450 && this.oilPressure < 0.6e5) {
      this.lowOilTime += dt;
      if (this.lowOilTime > 4) {
        this.bearingDamage += (dt / 20) * (rpm / 1500);
        this.msg('alert', 'No oil pressure: the bearings are running dry, and nothing cools the rotors. Switch off now.', 'oil-dry', 8);
      }
    } else this.lowOilTime = 0;
    if (ToilC > 150) this.bearingDamage += ((ToilC - 150) / 15) * (dth / 200) * smoothstep(1000, 5000, rpm);
    if (this.bearingDamage >= 1 && !this.seized) {
      this.seized = true;
      this.omega = 0;
      this.msg('alert', 'Engine seized: a bearing has welded itself to the eccentric shaft. Reset the bench to repair.', 'seized', 1e9);
    }

    // ── the metering pump, driven by the shaft and opened by the throttle, and the film it feeds ──
    const turning = Math.abs(this.omega) / TWO_PI; // turns a second
    this.metered = this.faults.oilMetering || pickup < 0.2 ? 0 : 1.15e-5 * (rpm / 1000) * (0.35 + 0.65 * clamp01(load / 1.5));
    this.oilQty = Math.max(0, this.oilQty - (this.metered / 0.87) * dth);
    const slide = clamp01(rpm / 6000);
    for (let i = 0; i < N_ROTORS; i++) {
      const r = this.rot[i];
      const washed = 1 - 0.9 * smoothstep(0.2, 1, r.wet / FLOODED);
      const want = this.faults.oilMetering ? 0 : 1;
      if (r.film > 1) r.film = Math.max(1, r.film - 0.012 * turning * dt);
      else {
        // washed off in a few turns, wiped off in minutes, put back within a few seconds of cranking
        if (r.film > washed) r.film = approach(r.film, washed, turning * dt, 6);
        else if (want > r.film) r.film = approach(r.film, Math.min(want, washed), turning * dt, FILM_TURNS);
        if (want === 0) r.film = Math.max(0, r.film - dth * (0.0008 + 0.008 * slide));
      }
      const dry = Math.pow(1 - Math.min(1, r.film), 2);
      for (let k = 0; k < FLANKS; k++) r.wear[k] = Math.min(1, r.wear[k] + dth * dry * slide * slide * (0.6 + 0.4 * load) * 0.0035);
      if (r.film < 0.35 && this.running && r.wet < 0.3 * FLOODED) this.msg('warn', 'The apex seals are running dry: no oil reaches the housings. They wear, and the chambers begin to leak into one another.', 'dry-seals', 30);
      if (r.damage >= 1) {
        const k = r.broken.indexOf(false);
        if (k >= 0) {
          r.broken[k] = true;
          r.damage = 0;
          this.signal('sealBreaks', { rotor: i });
          this.msg('alert', `Detonation has broken an apex seal of the ${i ? 'rear' : 'front'} rotor: two of its three chambers have lost their compression. Reset the bench to repair.`, `broken${i}${k}`, 1e9);
        }
      }

      // ── coolant that finds its way into a housing: most of it while the engine stood ──
      const leaks = (this.faults.coolantSeal || this.sealGone) && i === WET_ROTOR && this.coolantLevel > 0.02;
      if (i === WET_ROTOR) this.seeped = !leaks || rpm > 60 ? approach(this.seeped, 0, dt, 4) : approach(this.seeped, SEEPED, dt, 15);
      r.water = approach(r.water, leaks ? 0.055 + this.seeped : 0, dt, 0.8);
      if (leaks) this.coolantLevel = Math.max(0, this.coolantLevel - (dth / 1500) * (0.2 + 0.8 * clamp01(rpm / 3000)));
    }

    // ── friction and belt-driven accessories ──
    const n = rpm / 1000;
    const visc = Math.pow(mu / oilViscosity(90), 0.3);
    const fmep = (44e3 + 9e3 * n + 1.2e3 * n * n) * clamp(visc, 0.85, 1.9) + 30e3 * Math.exp(-rpm / 110);
    let dryDrag = 0;
    for (const r of this.rot) dryDrag += 0.25 * (1 - Math.min(1, r.film));
    this.frictionTorque = ((fmep * V_DISP_TOTAL) / TWO_PI) * (1 + dryDrag) * (1 + 8 * this.bearingDamage * this.bearingDamage);
    const w = Math.max(this.omega, 40);
    const altWant = altPower / 0.6 / w;
    this.altTorque = approach(this.altTorque, altWant, dt, altWant > this.altTorque ? 2.5 : 0.15);
    this.accTorque = 0.8 + 1.7 * (n / 6) * (n / 6) + this.altTorque;

    // ── heat: from the gas into rotors and housings, from those into oil and coolant ──
    const circulation = clamp(rpm / 1400, 0.03, 1);
    const wetted = 0.1 + 0.9 * this.coolantLevel;
    let toCoolant = 0;
    let toOil = 0;
    for (let i = 0; i < N_ROTORS; i++) {
      const r = this.rot[i];
      const spray = clamp(this.oilPressure / 3e5, 0.02, 1.2);
      const a = 95 * spray * (r.Trot - this.Toil);
      const b = (240 + 330 * circulation) * wetted * (r.Thot - this.Tcool);
      const c = (150 + 170 * circulation) * wetted * (r.Tcold - this.Tcool);
      const across = 9 * (r.Thot - r.Tcold);
      r.Trot += ((r.qRot * accel - a * dth) / 2900);
      r.Thot += ((r.qHot * accel - (b + across) * dth) / 2600);
      r.Tcold += ((r.qCold * accel - (c - across) * dth) / 2600);
      r.qRot = r.qHot = r.qCold = 0;
      toOil += a;
      toCoolant += b + c;
      let egt = 0;
      for (let k = 0; k < FLANKS; k++) {
        const ch = this.ch[i * FLANKS + k];
        ch.qWall = approach(ch.qWall, ch.qWallAcc / dt, dt, 0.4);
        ch.qWallAcc = 0;
        ch.knockHeat *= Math.exp(-dt / 0.4);
        if (rpm < 100) ch.egtRaw = approach(ch.egtRaw, r.Thot, dt, 6);
        egt += ch.egtRaw / FLANKS;
      }
      r.Tport = approach(r.Tport, this.Tcool + 0.45 * (egt - this.Tcool), dth, 14);
    }

    // ── exhaust ──
    {
      const flow = clamp01(this.exFlow / 0.08);
      this.exT += (this.Tpipe - this.exT) * (1 - Math.exp(-dt / (0.35 + 1.2 * flow)));
      let raw = 0;
      for (const c of this.ch) raw += c.egtRaw / N_CH;
      const gas = amb.T + (raw - amb.T) * (0.78 + 0.17 * flow);
      this.Tegt = approach(this.Tegt, rpm > 30 ? gas : this.Tpipe, dt, 1.2);
      this.Tpipe = approach(this.Tpipe, amb.T + (this.Tegt - amb.T) * (0.5 + 0.35 * flow), dth, 18);
      const tFlow = Math.max(0, tb.flowT);
      const mix = tFlow + this.wgFlow > 1e-4 ? (tFlow * tb.T4 + this.wgFlow * this.exT) / (tFlow + this.wgFlow) : this.Tturbine;
      // (weighed by the flow: the gas comes in bursts, the hottest of it first)
      this.Tdown = approach(this.Tdown, rpm > 30 ? mix : this.Tturbine, rpm > 30 ? (dt * (tFlow + this.wgFlow)) / (this.exFlow + 1e-3) : dt, 1.5);
      this.Tturbine = approach(this.Tturbine, rpm > 30 ? amb.T + 0.9 * (0.5 * (this.Tegt + this.Tdown) - amb.T) : amb.T, dth, rpm > 30 ? 40 - 25 * flow : 500);
      // what the exhaust shows: burned oil makes it blue, coolant white
      const oiled = Math.max(this.rot[0].film, this.rot[1].film) - 1;
      const burns = this.running ? 1 : 0;
      this.smokeOil = approach(this.smokeOil, burns * clamp01((this.metered > 0 ? 0.05 : 0) + 1.1 * Math.max(0, oiled)), dt, 0.6);
      const steam = 0.22 * (1 - smoothstep(20, 60, this.Tdown - K));
      this.smokeWater = approach(this.smokeWater, burns * clamp01(steam + 9 * this.rot[WET_ROTOR].water), dt, 0.8);
    }
    this.Tb += (amb.T + 0.12 * (this.Tcool - amb.T) - this.Tb) * (1 - Math.exp(-dt / 10));
    this.Tman = this.Tb + 0.06 * (this.Tcool - this.Tb);

    // ── coolers ──
    this.thermostat = approach(this.thermostat, smoothstep(82, 93, this.Tcool - K), dth, 3);
    this.coolerOpen = approach(this.coolerOpen, smoothstep(62, 72, ToilC), dth, 3);
    const pFric = this.frictionTorque * Math.abs(this.omega);
    const radiator = (260 + 1700 * this.fanSpeed) * this.thermostat * circulation;
    const oilCooler = this.faults.oilCooler ? 12 : 640 * this.coolerOpen * clamp(this.oilPressure / 3e5, 0, 1) * (0.55 + 0.45 * clamp01(this.fanSpeed + rpm / 5000));
    const exchange = 120 * circulation * (this.Toil - this.Tcool);
    const capacity = 33000 * (0.25 + 0.75 * this.coolantLevel);
    const turboHeat = 0.7 * Math.max(0, this.Tturbine - this.Tcool);
    this.Tcool += ((toCoolant + 0.35 * pFric + exchange + turboHeat - (radiator + 22) * (this.Tcool - amb.T)) / capacity) * dth;
    this.Toil += ((toOil + 0.55 * pFric - exchange - (oilCooler + 14) * (this.Toil - amb.T)) / 10500) * dth;
    this.boiling = this.Tcool > T_BOIL;
    if (this.boiling) {
      this.coolantLevel = Math.max(0, this.coolantLevel - ((this.Tcool - T_BOIL) * capacity) / 1.2e7);
      this.Tcool = T_BOIL;
      this.msg('alert', 'The coolant is boiling: the pressure cap is venting steam and the cooling system is emptying.', 'boil', 30);
    }
    if (this.Tcool - K > 118 && !this.sealGone) {
      this.hotTime += dth;
      if (this.hotTime > 40) {
        this.sealGone = true;
        this.msg('alert', 'The overheated housings have warped and their coolant seals have let go: coolant leaks into the front rotor housing. Reset the bench to repair.', 'seal-gone', 1e9);
      }
    } else if (this.Tcool - K < 114) this.hotTime = 0;
    if (!this.seized && this.coolantLevel < 0.4 && Math.max(this.rot[0].Thot, this.rot[1].Thot) > 590) {
      this.seized = true;
      this.omega = 0;
      this.msg('alert', 'Engine seized: with no coolant left the housings distorted until the rotors jammed. Reset the bench to repair.', 'seized', 1e9);
    }
    this.knockLevel *= Math.exp(-dt / 1.5);
  }

  private setMil(code: string, text: string): void {
    if (this.mil && this.milCode === code) return;
    this.mil = true;
    this.milCode = code;
    this.msg('warn', `Check engine: ${text}`, `mil-${code}`, 60);
  }

  private diagnose(dt: number, fireRate: number): void {
    const inp = this.inputs;
    if (this.running) this.runTime += dt;
    if (this.running && !this.wasRunning && this.runTime < 0.5) this.msg('good', 'Engine running.', 'running', 3);
    if (!this.running && this.wasRunning && this.rpm < 300 && !this.starterOn) {
      let why = 'The load was more than the engine could carry at that speed.';
      let level: MessageLevel = 'warn';
      if (this.seized) why = 'The engine has seized.';
      else if (inp.ignition === 0) {
        why = 'Ignition off: the injectors and the coils have lost their power.';
        level = 'info';
        if (this.Tturbine - K > 520) {
          why += ' The turbocharger was still hot: without oil flowing, what is left in its bearing cooks. Let it idle for a minute first.';
          level = 'warn';
        } else if (this.Tcool - K < 50) {
          why += ' Stopped this cold, a rotary has raw petrol lying in its housings. Let it warm up before stopping it, or it may be flooded at the next start.';
          level = 'warn';
        }
      } else if (!this.ecuOn) why = 'The battery can no longer power the control unit.';
      else if (this.tank <= 0) why = 'The fuel tank is empty.';
      else if (inp.crankTest) why = 'The coils and the injectors are unplugged.';
      else if (this.phi > 1.7) why = 'The mixture became too rich to burn.';
      this.msg(level, `Engine stopped. ${why}`, 'stopped', 2);
      // petrol still on the cold walls runs down and collects
      if (this.Tcool - K < 50) for (const r of this.rot) r.wet = Math.min(3e-3, r.wet + 1.15 * FLOODED * (1 - smoothstep(20, 50, this.Tcool - K)));
    }
    if (!this.running && this.rpm < 300) this.runTime = 0;
    this.wasRunning = this.running || (this.wasRunning && this.rpm >= 300);

    const wet = Math.max(this.rot[0].wet, this.rot[1].wet) / FLOODED;
    this.floodLamp = wet > (this.floodLamp ? 0.2 : 0.6);
    // the tester starts afresh each time it is plugged in
    if (inp.crankTest > 0 && !this.testing) for (const c of this.ch) c.compression = 0;
    this.testing = inp.crankTest > 0;

    if (this.starterOn) {
      this.hintCooldown -= dt;
      if (this.crankTime > 3 && fireRate < 0.25 && this.hintCooldown <= 0) {
        this.hintCooldown = 6;
        if (inp.crankTest) this.msg('info', 'The coils and the injectors are unplugged: the engine turns, but cannot start.', 'hint', 5);
        else if (this.clearFlood) this.msg('info', this.floodLamp ? 'Pedal on the floor while cranking: no fuel is injected, and the rotors sweep the raw petrol out of the exhaust ports.' : 'The housings are clear again. Release the pedal to let the engine start.', 'hint', 5);
        else if (this.tank <= 0) this.msg('warn', 'Cranking with an empty tank.', 'hint', 5);
        else if (this.floodLamp) this.msg('warn', 'Flooded: raw petrol has wetted the plugs and washed the oil off the apex seals. Hold the pedal on the floor and crank to clear it.', 'hint', 5);
        else if (this.phi > 1.65) this.msg('warn', 'The mixture is too rich to ignite.', 'hint', 5);
      }
    } else this.hintCooldown = 0;

    // ── what the control unit notices ──
    if (this.running && this.runTime > 4) {
      for (let r = 0; r < N_ROTORS; r++) {
        let rate = 0;
        for (let k = 0; k < FLANKS; k++) rate += this.ch[r * FLANKS + k].fireRate / FLANKS;
        const weak = rate < 0.6 && !this.fuelCut && this.mapEcu > 0.25 * this.amb.p;
        this.misfireTime[r] = weak ? this.misfireTime[r] + dt : Math.max(0, this.misfireTime[r] - dt);
        if (this.misfireTime[r] > 3) this.setMil(`MISFIRE${r}`, `the ${r ? 'rear' : 'front'} rotor is misfiring. Its share of the torque is missing, and its unburned mixture goes down the exhaust.`);
      }
      const under = this.boostTarget - this.boostEcu > 17e3 && this.rpm > 3200 && this.plate > 0.9;
      this.underTime = under ? this.underTime + dt : Math.max(0, this.underTime - dt);
      if (this.underTime > 4) this.setMil('UNDERBOOST', 'the charge pressure stays well below the target. Look for a leak between the compressor and the throttle.');
    } else if (!this.running) {
      this.misfireTime.fill(0);
      this.underTime = 0;
    }

    if (this.knockLevel > 0.8) this.msg('alert', 'Detonation: the charge is exploding instead of burning. The apex seals are brittle and stand very little of it. Take the load off.', 'knock', 12);
    if (this.running && this.runTime > 8 && this.oilPressure < 1e5) this.msg('warn', 'Oil pressure is low.', 'oil-low', 20);
    if (this.oilQty < 2.6) this.msg('warn', 'The oil level is low. A rotary burns oil by design: it has to be topped up between changes.', 'oil-level', 60);
    if (this.running && inp.ignition >= 1 && !this.charging && this.runTime > 3) this.msg('warn', 'The alternator is not charging: the engine is running on the battery alone.', 'no-charge', 40);
    if (this.Tcool - K > 112) this.msg('alert', 'Coolant temperature above the limit. Reduce the load: the housings will warp and their coolant seals will let go.', 'hot', 20);
    if (this.Toil - K > 130) this.msg('alert', 'Oil temperature above the limit. The oil carries off the heat of the rotors, and it is no longer getting rid of it.', 'oil-hot', 20);
    if (this.coolantLevel < 0.6) this.msg('warn', 'The coolant level is low.', 'coolant-low', 40);
    if (this.tank <= 0) this.msg('warn', 'The fuel tank is empty.', 'tank', 30);
  }

  private publish(fireRate: number): void {
    const o = this.outputs;
    const tb = this.turbo;
    const keyOn = this.inputs.ignition >= 1;
    o.rpm = Math.max(0, this.rpm);
    o.rotorRpm = o.rpm / 3;
    o.map = this.mapF;
    o.boost = this.boostF;
    o.boostTarget = this.boostTarget;
    o.boostGauge = this.boostF - this.amb.p;
    o.plate = this.plate;
    o.torque = this.brakeTorque;
    o.power = this.brakeTorque * this.omega;
    o.dynoTorque = this.dynoTorqueF;
    o.dynoPower = this.dynoTorqueF * this.omega;
    o.airFlow = this.airFlow;
    o.leakFlow = this.leakFlow;
    o.fuelFlow = this.fuelFlow;
    o.fuelFlowL = this.fuelFlow / FUEL_DENSITY;
    o.fuelPressure = this.fuelPressure;
    o.fuelQty = Math.max(0, this.tank);
    o.pump = this.pumpOn ? 1 : 0;
    o.phi = this.phi;
    o.lambda = this.running && this.phiSensed > 0.05 ? 1 / this.phiSensed : 0;
    o.trim = this.stft;
    o.spark = this.ecuOn && this.rpm > 40 ? this.sparkAdv : 0;
    o.sparkTrailing = this.ecuOn && this.rpm > 40 ? this.sparkAdv - this.split : 0;
    o.knockRetard = this.knockRetard;
    o.knock = this.knockLevel;
    o.turboRpm = tb.rpm;
    o.wastegate = this.wastegate;
    o.compressorTemp = tb.T2 - K;
    o.overboost = this.overboost ? 1 : 0;
    o.chargeTemp = this.Tman - K;
    o.exhaustPressure = this.pEx;
    o.coolant = this.Tcool - K;
    o.thermostat = this.thermostat;
    o.coolantLevel = this.coolantLevel;
    o.boiling = this.boiling ? 1 : 0;
    o.fan = this.fanSpeed;
    o.oilPressure = this.oilPressure;
    o.oilTemp = this.Toil - K;
    o.oilQty = this.oilQty;
    o.metered = this.metered;
    o.egt = this.Tegt - K;
    o.turbineOut = this.Tdown - K;
    o.turbineTemp = this.Tturbine - K;
    o.rotorTemp = Math.max(this.rot[0].Trot, this.rot[1].Trot) - K;
    o.housingHot = Math.max(this.rot[0].Thot, this.rot[1].Thot) - K;
    o.housingCold = Math.min(this.rot[0].Tcold, this.rot[1].Tcold) - K;
    o.volts = keyOn ? Math.max(0, this.busVolts) : 0;
    o.amps = this.battAmps;
    o.battery = this.soc;
    o.charging = this.charging ? 1 : 0;
    o.running = this.running ? 1 : 0;
    o.starter = this.starterOn ? 1 : 0;
    o.ecu = this.ecuOn ? 1 : 0;
    o.fireRate = fireRate;
    o.closedLoop = this.closedLoop ? 1 : 0;
    o.dfco = this.dfco ? 1 : 0;
    o.revLimit = this.revLimit ? 1 : 0;
    o.buzzer = this.buzzer ? 1 : 0;
    o.clearFlood = this.clearFlood ? 1 : 0;
    o.mil = this.mil ? 1 : 0;
    o.idleTarget = this.idleTarget;
    o.load = this.mapF / ATM;
    o.seized = this.seized ? 1 : 0;
    o.wet = Math.max(this.rot[0].wet, this.rot[1].wet) / FLOODED;
    o.flooded = this.floodLamp ? 1 : 0;
    o.film = Math.min(this.rot[0].film, this.rot[1].film);
    o.wear = Math.max(...this.rot[0].wear, ...this.rot[1].wear);
    o.smokeOil = this.smokeOil;
    o.smokeWater = this.smokeWater;
    let imep = 0;
    let weakest = Infinity;
    let best = 0;
    for (let i = 0; i < N_CH; i++) {
      const c = this.ch[i];
      imep += c.imep / N_CH;
      o[`comp${i + 1}`] = c.compression;
      if (c.compression > 0) weakest = Math.min(weakest, c.compression);
      best = Math.max(best, c.compression);
    }
    o.compWeakest = best > 0 ? weakest : 0;
    o.compBest = best;
    o.imep = imep;
    o.bmep = (this.brakeTorque * TWO_PI) / V_DISP_TOTAL;
    o.airDensity = this.amb.rho;
    o.ambient = this.amb.p;
  }
}

/** The sim keeps its chambers in the order of the rotors' faces; this is what the gauges call them. */
export const CHAMBER_NAMES: string[] = Array.from({ length: N_CH }, (_, i) => chamberName(i));
