import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import { DEG, approach, clamp, clamp01, makeRng, smoothstep, wrap } from '../../core/mathx';
import { R_AIR, atmosphere } from '../../core/atmosphere';
import { gammaOf, orifice } from '../shared/gasdyn';
import { BANK, BORE, EXHAUST, FIRE_ANGLE, IDLE_RPM, INTAKE, N_CYL, PISTON_AREA, REDLINE_RPM, STROKE, V_DISP, V_DISP_TOTAL, cylinderVolume, pistonTravel, valveLift, volumeRate } from './params';
import { INPUT_DEFAULTS } from './inputs';

/**
 * Crank-angle-resolved simulation of a port-injected, liquid-cooled pushrod V8
 * with a cross-plane crankshaft, on a dynamometer.
 *
 * The eight cylinders are computed like those of the flat-four: each is one gas
 * zone that the piston compresses and expands, that breathes through valves
 * following the cam, burns along a Wiebe curve and loses heat to its walls.
 * What is new here is everything around them:
 *
 *  - an engine control unit that meters the fuel for each cylinder from the
 *    air it measures, corrects it from the oxygen sensor of each bank, sets
 *    the spark, holds the idle speed with the throttle and backs the spark off
 *    when it hears knock;
 *  - fuel injected into the ports, part of which wets the walls and arrives late;
 *  - one exhaust manifold per bank, with its own pressure: the uneven firing
 *    order of each bank is what a cross-plane V8 sounds like;
 *  - a cooling circuit with a thermostat, a radiator and a fan;
 *  - a dynamometer as the load: free, a set braking torque, or a held speed.
 */

/** Resolution of the per-cylinder traces: bins of 2 degrees over the 720 degree cycle. */
export const BINS = 360;

const FOUR_PI = 4 * Math.PI;
const FIRE_RAD = FIRE_ANGLE.map((a) => a * DEG);

// ── gas and fuel ──
const LHV = 43.0e6; // lower heating value of petrol, J/kg
export const FA_ST = 0.0685; // stoichiometric fuel/air ratio (14.6 : 1)
const ETA_COMB = 0.97;
const R_EX = 290; // gas constant of exhaust gas
const GAMMA_EX = 1.3;
/** fuel as a fraction of the mass of stoichiometric burned gas */
const BURNED_FUEL = FA_ST / (1 + FA_ST);
const FUEL_DENSITY = 0.745; // kg per litre

// ── engine constants (tuned against published figures for a 6.2 litre pushrod V8) ──
const J_ENGINE = 0.26; // crankshaft, flywheel and clutch, kg m2
const J_DYNO = 0.22; // rotor of the dynamometer and its shaft
const V_MAN = 0.0085; // intake manifold volume, m3
const V_EX = 0.0045; // one bank's exhaust manifold and front pipe, m3
const A_EX = 1.45e-3; // effective area of one bank's pipe, catalyst and silencer
const CD_VALVE = 0.62;
const PORT_AREA_I = 0.8 * (Math.PI / 4) * INTAKE.dia * INTAKE.dia;
const PORT_AREA_E = 0.8 * (Math.PI / 4) * EXHAUST.dia * EXHAUST.dia;
const A_THR_MAX = 5.0e-3; // effective area of the 90 mm throttle body wide open
const A_IDLE_MIN = 7e-6;
const A_IDLE_MAX = 1.4e-4;
const A_FILTER = 1.5e-2;
const A_RING = 1.2e-7; // ring blow-by per cylinder
const A_VACUUM_LEAK = 0.9e-5;
const C_HEAT = 1.3; // multiplier on the Hohenberg heat-transfer correlation
const BURN_BASE = 68; // total burn angle at rated speed, deg
const KNOCK_K = 1.9; // calibration of the autoignition delay
const IDLE_SPARK = 11; // ignition advance at idle, deg: well short of the best, to leave a reserve
const INJ_ANGLE = 270; // the injector fires onto the closed intake valve, late in the exhaust stroke
const INJ_RATE = 5.3e-3; // injector flow at the nominal pressure drop, kg/s
export const RAIL_P = 4.0e5; // fuel rail pressure above ambient
const FILM_CAP = 0.0006; // liquid a port can hold before it runs into the cylinder, kg
const TANK_CAPACITY = 60; // litres
export const OIL_CAPACITY = 5.7; // litres
const OIL_RELIEF = 4.6e5;
const BATTERY_AH = 70;
const STARTER_STALL_TORQUE = 520; // at the crank, full battery
const STARTER_FREE_SPEED = 31; // rad/s at the crank
const STARTER_R = 0.011;
export const DYNO_BRAKE_MAX = 700; // N m at full brake load
const DYNO_MAX = 950; // what the dynamometer can absorb
const DYNO_MOTOR = 260; // and the torque with which it can drive the engine
const HOLD_KP = 30;
const HOLD_KI = 220;

const MAX_DTHETA = 1.5 * DEG;
const SLOW_DT = 0.002;

/** The cylinder whose coil dies and the one whose injector clogs, for the two faults that single out a cylinder. */
export const DEAD_COIL_CYL = 6; // cylinder 7
export const CLOGGED_CYL = 3; // cylinder 4

/** Dynamic viscosity of 5W-30 engine oil, Pa s. */
function oilViscosity(Tc: number): number {
  return Math.min(3, 0.0095 * Math.exp((100 - Tc) / 31));
}

/** Share of the injected fuel that lands on the port walls as liquid, by wall temperature. */
function filmFraction(Tc: number): number {
  return clamp(0.72 - 0.0068 * Tc, 0.12, 0.8);
}

/** Time for the liquid on the port walls to evaporate, s. */
function filmTime(Tc: number): number {
  return Math.min(6, 0.22 + 9 * Math.exp(-(Tc + 20) / 22));
}

export class Cylinder {
  // gas in the cylinder
  mAir = 0;
  mFuel = 0; // unburned fuel vapour
  mBurned = 0;
  /** fuel contained in the burned gas, kg (what the oxygen sensor works out the mixture from) */
  mBf = 0;
  T = 288;
  p = 101325;
  V = 0;
  /** gas constant of the burned gas, which depends on how rich it burned */
  Rb = R_AIR;

  // gas pushed back into the intake port, drawn in again first
  bfAir = 0;
  bfFuel = 0;
  bfBurned = 0;
  bfBf = 0;

  // fuel waiting in the intake port
  /** vapour and fine spray that the next intake stroke takes with it, kg */
  portVap = 0;
  /** liquid on the port walls and the back of the valve, kg */
  film = 0;
  /** fuel delivered by the last injection, kg */
  injected = 0;
  /** the port already holds the priming shot for the coming intake stroke */
  primedPort = false;

  // combustion
  burning = false;
  burnAngle = 0;
  burnDur = 1;
  qTotal = 0;
  fuel0 = 0;
  airUse0 = 0;
  xb = 0;
  /** flame progress for display: 0 fresh charge, 0..1 burning, 1 burned */
  flame = 0;
  burnedThisCycle = false;
  /** the plug has had its spark for this cycle */
  sparked = false;
  knockInt = 0;
  /** knock integral at the end of the last burn: 1 means the end gas autoignites */
  knockMargin = 0;
  knocked = false;
  pSpark = 101325;
  Tspark = 288;
  /** decaying marker of recent knock, boosts wall heat transfer */
  knockHeat = 0;

  // per-cycle bookkeeping
  workAcc = 0;
  imep = 0;
  peakP = 0;
  peakPLast = 0;
  lastPhi = 0;
  lastFired = false;
  /** burned gas left over from the last cycle as a share of the charge at the spark */
  residual = 0;
  /** running average of firing success, 1 = every cycle fires */
  fireRate = 0;

  // exhaust measurement
  exhH = 0;
  exhM = 0;
  egtRaw = 288;

  // heat to the walls
  qWallAcc = 0;
  qWall = 0;

  // temperatures, K
  Th = 288; // metal of the combustion chamber
  Tport = 288; // exhaust port

  // condition
  damage = 0;
  failed = false;

  // traces over the last cycle, indexed by 2-degree bin of cycle angle
  readonly trP = new Float32Array(BINS);
  readonly trT = new Float32Array(BINS);
  readonly trFlame = new Float32Array(BINS);
  readonly trBurned = new Float32Array(BINS);
  readonly trPhi = new Float32Array(BINS);
  readonly trIn = new Float32Array(BINS);
  readonly trEx = new Float32Array(BINS);
  readonly trSpark = new Uint8Array(BINS);
  readonly trKnock = new Uint8Array(BINS);
  lastBin = -1;

  get mass(): number {
    return this.mAir + this.mFuel + this.mBurned;
  }
}

export { INPUT_DEFAULTS };

export const FAULT_IDS = ['deadCoil', 'cloggedInjector', 'vacuumLeak', 'weakPump', 'lowOctane', 'thermostat', 'belt', 'oilLoss', 'flatBattery'] as const;

/** Environment settings, which a reset of the bench leaves alone. */
const ENVIRONMENT = ['altitude', 'oat', 'warmup'];

export class V8Sim implements EngineSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;

  // ── crank ──
  /** crank angle, rad, 0..4pi (two revolutions = one cycle) */
  theta = 0;
  /** crank speed, rad/s */
  omega = 0;
  readonly cyl: Cylinder[] = [];

  // ── induction ──
  manAir = 0;
  pMan = 101325;
  Tman = 288;
  /** effective area of the whole induction path */
  aInd = 3e-5;
  /** throttle plate opening, 0..1 of its full area */
  plate = 0;
  /**
   * Pressure the tuned intake runners add at the valves, as a fraction of the manifold pressure.
   * The column of air in each runner keeps coming after the piston has slowed, most strongly near
   * the speed the runner length is chosen for; well below it the timing works against the filling.
   */
  ram = 0;
  private mafAcc = 0;
  /** air through the throttle body, kg/s: what the air-flow meter reads */
  airFlow = 0;
  /** air the engine actually takes, kg/s, including what leaks in past the meter */
  private leakAcc = 0;
  leakFlow = 0;

  // ── fuel ──
  tank = TANK_CAPACITY;
  /** fuel rail pressure above ambient, Pa */
  fuelPressure = 0;
  pumpOn = false;
  private primeTimer = 0;
  private fuelAcc = 0;
  fuelFlow = 0; // kg/s, averaged

  // ── exhaust: one manifold per bank ──
  readonly exM = [0, 0];
  readonly exT = [288, 288];
  readonly pEx = [101325, 101325];
  private exFlowAcc = [0, 0];
  readonly exFlow = [0, 0];
  private sensF = [0, 0];
  private sensA = [0, 0];
  /** mixture strength each bank's oxygen sensor reports (1 = stoichiometric) */
  readonly phiSensed = [1, 1];
  /** manifold metal */
  readonly Tpipe = [288, 288];
  /** exhaust gas temperature probe in each front pipe */
  readonly Tegt = [288, 288];
  /** exhaust manifold pressure over the last cycle, by 2-degree bin of crank angle */
  readonly trPex = [new Float32Array(BINS), new Float32Array(BINS)];

  // ── engine control unit ──
  ecuOn = false;
  /** commanded ignition advance, deg before TDC */
  sparkAdv = 6;
  knockRetard = 0;
  idleTarget = IDLE_RPM;
  private idleArea = 3e-5;
  private idleI = 0;
  private idleSpark = 0;
  /** CALIBRATION ONLY: fixed idle opening and spark advance when finite */
  fixedIdleArea = NaN;
  fixedSpark = NaN;
  /** short-term fuel trim of each bank, as a fraction */
  readonly stft = [0, 0];
  closedLoop = false;
  dfco = false;
  private dfcoTimer = 0;
  private rpmEcu = 0;
  private rpmRate = 0;
  private dash = 1;
  revLimit = false;
  clearFlood = false;
  private fuelCut = true;
  /** ratio of measured air flow to what manifold pressure and speed predict */
  mafCorr = 1;
  private mapEcu = 101325;
  private mapRate = 0;
  /** air the control unit expects in each cylinder, kg */
  chargeEst = 0;
  /** mixture strength the control unit is aiming for */
  phiCmd = 1;
  private filmEst: number[] = new Array<number>(N_CYL).fill(0);
  private xEst = 0.3;
  private tauEst = 1;
  private primed = false;
  fan = false;
  /** speed of the radiator fan, 0..1 (the control unit drives it harder the hotter the coolant) */
  fanSpeed = 0;
  mil = false;
  milCode = '';
  private misfireTime: number[] = new Array<number>(N_CYL).fill(0);
  private trimTime = [0, 0];

  // ── cooling ──
  /** coolant, K */
  Tcool = 288;
  /** how far the thermostat is open, 0..1 */
  thermostat = 0;
  gasket = false;
  /** how much of the coolant is left (it boils away through the pressure cap when overheated) */
  coolantLevel = 1;
  boiling = false;
  private hotTime = 0;

  // ── oil ──
  oilQty = OIL_CAPACITY;
  Toil = 288;
  oilPressure = 0;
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
  private brakeF = 0;
  private altTorque = 0;
  charging = false;

  // ── dynamometer ──
  /** torque the dynamometer is absorbing, N m */
  dynoTorque = 0;
  private dynoAcc = 0;
  private holdI = 0;
  private coupled = false;

  // ── environment ──
  amb = atmosphere(0, 15);

  // ── derived / averaged ──
  rpm = 0; // filtered for display
  mapF = 101325;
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
  /** how much of the film on the port walls evaporates each slow step, and how the injected fuel splits */
  private xFilm = 0.3;

  private slowAcc = 0;
  private events: SimEvent[] = [];
  private msgTimes = new Map<string, number>();
  private rng = makeRng(20260817);

  constructor() {
    for (let i = 0; i < N_CYL; i++) this.cyl.push(new Cylinder());
    for (const f of FAULT_IDS) this.faults[f] = false;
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
    if (id === 'flatBattery') this.soc = active ? 0.03 : 0.9;
    if (id === 'oilLoss' && !active) this.oilQty = Math.max(this.oilQty, OIL_CAPACITY);
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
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
    this.theta = 100 * DEG;
    this.omega = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      const ca = wrap(this.theta - FIRE_RAD[i], FOUR_PI);
      c.V = cylinderVolume(ca);
      c.T = T;
      c.p = p;
      c.mAir = (p * c.V) / (R_AIR * T);
      c.mFuel = c.mBurned = c.mBf = 0;
      c.bfAir = c.bfFuel = c.bfBurned = c.bfBf = 0;
      c.portVap = c.film = c.injected = 0;
      c.primedPort = false;
      c.burning = false;
      c.burnedThisCycle = false;
      c.sparked = false;
      c.flame = 0;
      c.xb = 0;
      c.workAcc = c.imep = 0;
      c.exhH = c.exhM = 0;
      c.egtRaw = T;
      c.qWall = c.qWallAcc = 0;
      c.Th = c.Tport = T;
      c.damage = 0;
      c.failed = false;
      c.fireRate = 0;
      c.lastPhi = 0;
      c.lastFired = false;
      c.residual = 0;
      c.knockHeat = 0;
      c.peakP = c.peakPLast = 0;
      c.trP.fill(p);
      c.trT.fill(T);
      c.trFlame.fill(0);
      c.trBurned.fill(0);
      c.trPhi.fill(0);
      c.trIn.fill(0);
      c.trEx.fill(0);
      c.trSpark.fill(0);
      c.trKnock.fill(0);
      this.filmEst[i] = 0;
      this.misfireTime[i] = 0;
    }
    this.Tman = T;
    this.manAir = (p * V_MAN) / (R_AIR * T);
    this.pMan = this.mapF = this.mapEcu = p;
    this.mapRate = 0;
    this.plate = 0;
    this.ram = 0;
    this.airFlow = this.leakFlow = this.fuelFlow = 0;
    this.mafAcc = this.leakAcc = this.fuelAcc = 0;
    this.tank = TANK_CAPACITY;
    this.fuelPressure = 0;
    this.pumpOn = false;
    this.primeTimer = 0;
    for (let b = 0; b < 2; b++) {
      this.exM[b] = (p * V_EX) / (R_EX * T);
      this.exT[b] = T;
      this.pEx[b] = p;
      this.exFlow[b] = this.exFlowAcc[b] = 0;
      this.sensF[b] = this.sensA[b] = 0;
      this.phiSensed[b] = 1;
      this.Tpipe[b] = this.Tegt[b] = T;
      this.stft[b] = 0;
      this.trimTime[b] = 0;
      this.trPex[b].fill(p);
    }
    this.ecuOn = false;
    this.sparkAdv = 6;
    this.knockRetard = 0;
    this.idleI = 0;
    this.idleSpark = 0;
    this.closedLoop = this.dfco = this.revLimit = this.clearFlood = false;
    this.dfcoTimer = 0;
    this.rpmEcu = 0;
    this.rpmRate = 0;
    this.dash = 1;
    this.fuelCut = true;
    this.mafCorr = 1;
    this.primed = false;
    this.fan = false;
    this.fanSpeed = 0;
    this.mil = false;
    this.milCode = '';
    this.Tcool = T;
    this.thermostat = 0;
    this.gasket = false;
    this.coolantLevel = 1;
    this.boiling = false;
    this.hotTime = 0;
    this.oilQty = OIL_CAPACITY;
    this.Toil = T;
    this.oilPressure = 0;
    this.bearingDamage = 0;
    this.seized = false;
    this.soc = 0.9;
    this.busVolts = 12.6;
    this.starterOn = false;
    this.starterHeat = 0;
    this.starterLockout = false;
    this.charging = false;
    this.dynoTorque = this.dynoTorqueF = this.holdI = 0;
    this.rpm = 0;
    this.brakeTorque = 0;
    this.running = this.wasRunning = false;
    this.runTime = 0;
    this.crankTime = 0;
    this.knockLevel = 0;
    this.phi = 0;
    this.events = [];
    this.msgTimes.clear();
    this.slowAcc = 0;
    this.slow(0);
  }

  step(dt: number): void {
    let remaining = dt;
    let guard = 0;
    while (remaining > 1e-9 && guard++ < 400000) {
      const w = Math.abs(this.omega);
      let h = w > 1e-3 ? MAX_DTHETA / w : 1e-3;
      if (h > 2.5e-4 && (w > 1e-3 || this.starterOn)) h = 2.5e-4;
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

  advanceFine(): void {
    const start = this.theta;
    let t = 0;
    while (t < 0.02) {
      this.step(2.5e-4);
      t += 2.5e-4;
      let d = this.theta - start;
      if (d < 0) d += FOUR_PI;
      if (d >= 6 * DEG && d < Math.PI) break;
    }
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private ambient() {
    const a = atmosphere(this.inputs.altitude, 15);
    const T = this.inputs.oat + 273.15;
    return { p: a.p, T, rho: a.p / (R_AIR * T) };
  }

  private msg(level: MessageLevel, text: string, key?: string, minGap = 10): void {
    const k = key ?? text;
    const last = this.msgTimes.get(k);
    if (last !== undefined && this.time - last < minGap) return;
    this.msgTimes.set(k, this.time);
    this.events.push({ kind: 'message', level, text, key: k });
  }

  private signal(kind: string, extra: Record<string, number>): void {
    if (this.events.length > 4000) return;
    this.events.push({ kind, t: this.time, ...extra });
  }

  // ─────────────────────────────── fast loop ───────────────────────────────

  private fast(h: number): void {
    const amb = this.amb;
    const thetaOld = this.theta;
    const dTheta = this.seized ? 0 : this.omega * h;
    const rpm = this.omega * 9.549297;
    const cyl = this.cyl;

    // intake manifold pressure (gas pushed back into the ports counts as manifold gas)
    const Tman = this.Tman;
    let buffered = 0;
    for (let i = 0; i < N_CYL; i++) buffered += cyl[i].bfAir + cyl[i].bfFuel + cyl[i].bfBurned;
    const pMan = ((this.manAir + buffered) * R_AIR * Tman) / V_MAN;
    this.pMan = pMan;

    // flow past the throttle (it can reverse for an instant)
    let mThr: number;
    if (amb.p >= pMan) {
      mThr = orifice(amb.p, amb.T, pMan, this.aInd);
      const lim = (0.5 * (amb.p - pMan) * V_MAN) / (R_AIR * Tman * h);
      if (mThr > lim) mThr = lim;
      if (this.faults.vacuumLeak) {
        // air that gets in behind the air-flow meter
        let leak = orifice(amb.p, amb.T, pMan, A_VACUUM_LEAK);
        if (leak > lim) leak = lim;
        this.manAir += leak * h;
        this.leakAcc += leak * h;
      }
    } else {
      mThr = -orifice(pMan, Tman, amb.p, this.aInd);
      const lim = Math.min((0.5 * (pMan - amb.p) * V_MAN) / (R_AIR * Tman * h), (0.5 * this.manAir) / h);
      if (-mThr > lim) mThr = -lim;
    }
    this.manAir = Math.max(1e-7, this.manAir + mThr * h);
    this.mafAcc += mThr * h;

    // exhaust manifolds
    const pEx = this.pEx;
    const exT = this.exT;
    let exIn0 = 0;
    let exIn1 = 0;
    let exH0 = 0;
    let exH1 = 0;
    let exBack0 = 0;
    let exBack1 = 0;

    const octane = this.faults.lowOctane ? 0.42 : 1;
    const mRef = (pMan * V_DISP) / (R_AIR * Tman);
    /** pressure at the intake valves */
    const pPort = pMan * (1 + this.ram);
    const vpTerm = Math.pow((Math.abs(rpm) * STROKE) / 30 + 1.4, 0.8);
    const sparkAt = -this.sparkAdv;
    const sparkLive = this.ecuOn && this.busVolts > 7;
    let torqueGas = 0;

    for (let i = 0; i < N_CYL; i++) {
      const c = cyl[i];
      const bank = BANK[i];
      const caOld = wrap(thetaOld - FIRE_RAD[i], FOUR_PI);
      const caNew = caOld + dTheta;
      const caOldDeg = caOld / DEG;
      const caNewDeg = caNew / DEG;
      let caDeg = caNewDeg % 720;
      if (caDeg < 0) caDeg += 720;

      // ── piston work: isentropic volume change ──
      const Vold = c.V;
      const Vnew = cylinderVolume(caNew);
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
      /** energy added to the gas during this step, J */
      let dE = 0;
      const mcvT = m * cv * T;

      // ── intake valve ──
      let flowIn = 0;
      const li = valveLift(INTAKE, caDeg);
      if (li > 0) {
        const Ai = CD_VALVE * Math.min(Math.PI * INTAKE.dia * li, PORT_AREA_I);
        if (pPort >= p) {
          let dm = orifice(pPort, Tman, p, Ai) * h;
          const lim = (0.5 * (pPort - p) * Vnew) / (1.36 * R_AIR * Tman);
          if (dm > lim) dm = lim;
          if (dm > 0) {
            const buf = c.bfAir + c.bfFuel + c.bfBurned;
            const fromBuf = dm < buf ? dm : buf;
            if (fromBuf > 0) {
              const f = fromBuf / buf;
              c.mAir += c.bfAir * f;
              c.mFuel += c.bfFuel * f;
              c.mBurned += c.bfBurned * f;
              c.mBf += c.bfBf * f;
              const k = 1 - f;
              c.bfAir *= k;
              c.bfFuel *= k;
              c.bfBurned *= k;
              c.bfBf *= k;
            }
            let a = dm - fromBuf;
            if (a > 0) {
              if (a > this.manAir * 0.5) a = this.manAir * 0.5;
              // the air takes the fuel waiting in the port with it, most of it early in the stroke
              const share = a / (0.3 * mRef);
              const fuel = c.portVap * (share < 1 ? share : 1);
              c.mAir += a;
              c.mFuel += fuel;
              c.portVap -= fuel;
              this.manAir -= a;
            }
            dm = fromBuf + a;
            dE += dm * 1005 * Tman;
            flowIn = dm / h;
          }
        } else {
          let dm = orifice(p, T, pPort, Ai) * h;
          const lim = (0.5 * (p - pPort) * Vnew) / (gam * R * T);
          if (dm > lim) dm = lim;
          if (dm > 0.5 * m) dm = 0.5 * m;
          const f = dm / m;
          c.bfAir += c.mAir * f;
          c.bfFuel += c.mFuel * f;
          c.bfBurned += c.mBurned * f;
          c.bfBf += c.mBf * f;
          const k = 1 - f;
          c.mAir *= k;
          c.mFuel *= k;
          c.mBurned *= k;
          c.mBf *= k;
          dE -= dm * cp * T;
          flowIn = -dm / h;
        }
      }

      // ── exhaust valve ──
      let flowEx = 0;
      const le = valveLift(EXHAUST, caDeg);
      if (le > 0) {
        const Ae = CD_VALVE * Math.min(Math.PI * EXHAUST.dia * le, PORT_AREA_E);
        const mNow = c.mAir + c.mFuel + c.mBurned;
        const pb = pEx[bank];
        if (p >= pb) {
          let dm = orifice(p, T, pb, Ae) * h;
          const lim = (0.5 * (p - pb) * Vnew) / (gam * R * T);
          if (dm > lim) dm = lim;
          if (dm > 0.5 * mNow) dm = 0.5 * mNow;
          const f = dm / mNow;
          // what the oxygen sensor will make of it: unburned fuel hardly counts, its oxygen does
          this.sensF[bank] += f * (c.mBf + 0.3 * c.mFuel);
          this.sensA[bank] += f * (c.mAir + c.mBurned - c.mBf);
          const k = 1 - f;
          c.mAir *= k;
          c.mFuel *= k;
          c.mBurned *= k;
          c.mBf *= k;
          dE -= dm * cp * T;
          c.exhH += dm * T;
          c.exhM += dm;
          if (bank === 0) {
            exIn0 += dm;
            exH0 += dm * T;
          } else {
            exIn1 += dm;
            exH1 += dm * T;
          }
          flowEx = dm / h;
        } else {
          // the manifold is at a higher pressure, because a neighbour has just blown down into it
          const Tex = exT[bank] > 330 ? exT[bank] : 330;
          let dm = orifice(pb, Tex, p, Ae) * h;
          const lim = (0.5 * (pb - p) * Vnew) / (GAMMA_EX * R_EX * Tex);
          if (dm > lim) dm = lim;
          if (dm > 0.2 * this.exM[bank]) dm = 0.2 * this.exM[bank];
          c.mBurned += dm;
          c.mBf += dm * BURNED_FUEL;
          dE += dm * 1150 * Tex;
          if (bank === 0) exBack0 += dm;
          else exBack1 += dm;
          flowEx = -dm / h;
        }
      }

      // ── blow-by past the rings ──
      {
        const aLeak = c.failed ? 5e-5 : A_RING * (1 + 30 * c.damage);
        if (p > amb.p) {
          const mNow = c.mAir + c.mFuel + c.mBurned;
          let dm = orifice(p, T, amb.p, aLeak) * h;
          if (dm > 0.3 * mNow) dm = 0.3 * mNow;
          const k = 1 - dm / mNow;
          c.mAir *= k;
          c.mFuel *= k;
          c.mBurned *= k;
          c.mBf *= k;
          dE -= dm * cp * T;
        } else {
          const dm = orifice(amb.p, this.Toil, p, aLeak) * h;
          c.mAir += dm;
          dE += dm * 1005 * this.Toil;
        }
      }

      // ── injection and ignition, on the control unit's command ──
      if (dTheta > 0) {
        if (caOldDeg < INJ_ANGLE && caNewDeg >= INJ_ANGLE) this.inject(c, i, rpm);
        // one spark a cycle, at the commanded angle before top dead centre (or after it, when held
        // back that far); a command that moves past the crank's position fires at once
        const rel = caNewDeg > 360 ? caNewDeg - 720 : caNewDeg;
        if (sparkLive && !c.sparked && rel >= sparkAt && rel > -75 && rel < 45 && rpm > 40) {
          c.sparked = true;
          this.spark(c, i, rpm);
        }
      }

      // ── combustion ──
      if (c.burning) {
        c.burnAngle += Math.abs(dTheta);
        const x = c.burnAngle / c.burnDur;
        const xbNew = x >= 1 ? 1 : 1 - Math.exp(-6.9 * x * x * x);
        const dxb = xbNew - c.xb;
        if (dxb > 0) {
          dE += c.qTotal * dxb;
          let df = c.fuel0 * dxb;
          if (df > c.mFuel) df = c.mFuel;
          let da = c.airUse0 * dxb;
          if (da > c.mAir) da = c.mAir;
          c.mFuel -= df;
          c.mAir -= da;
          c.mBurned += df + da;
          c.mBf += df;
          c.xb = xbNew;
          c.flame = xbNew;
        }
        if (!c.knocked) {
          // autoignition of the unburned end gas (Livengood-Wu integral)
          const Tu = c.Tspark * Math.pow(p / c.pSpark, 0.26);
          const tau = KNOCK_K * 0.01768 * octane * Math.pow(p / 101325, -1.7) * Math.exp(3800 / Tu);
          c.knockInt += h / tau;
          // (with only a sliver of mixture left to go off, nothing is heard)
          if (c.knockInt >= 1 && c.xb < 0.97) {
            c.knocked = true;
            const intensity = 1 - c.xb;
            // the rest of the charge goes off at once
            c.burnAngle = Math.max(c.burnAngle, 0.93 * c.burnDur);
            c.knockHeat = Math.min(3, c.knockHeat + 2 * intensity + 0.4);
            c.damage += 0.0006 * intensity * (1 + this.knockLevel);
            this.knockLevel = Math.min(4, this.knockLevel + 0.4 * intensity + 0.08);
            // the knock sensor on the block hears it, and the control unit takes spark advance away
            if (this.ecuOn) this.knockRetard = Math.min(12, this.knockRetard + 0.6 + 2.2 * intensity);
            c.trKnock[Math.min(BINS - 1, Math.floor(caDeg / 2))] = 1;
            this.signal('knock', { cyl: i, intensity });
          }
        }
        if (xbNew >= 0.9995) {
          c.burning = false;
          c.flame = 1;
          c.knockMargin = c.knockInt;
        }
      }

      // ── heat to the walls (Hohenberg) ──
      m = c.mAir + c.mFuel + c.mBurned;
      T = (mcvT + dE) / (m * cv);
      if (T < 200) T = 200;
      else if (T > 3400) T = 3400;
      p = (m * R * T) / Vnew;
      {
        const hc = C_HEAT * 130 * Math.pow(Vnew, -0.06) * Math.pow(p * 1e-5, 0.8) * Math.pow(T, -0.4) * vpTerm * (1 + 1.5 * c.knockHeat);
        const x = pistonTravel(caNew);
        const area = 2.1 * PISTON_AREA + Math.PI * BORE * (x + 0.008);
        const Tw = c.Th;
        let q = hc * area * (T - Tw) * h;
        // never take more than the gas can give in one step
        const qMax = 0.2 * m * cv * Math.abs(T - Tw);
        if (q > qMax) q = qMax;
        else if (q < -qMax) q = -qMax;
        T -= q / (m * cv);
        c.qWallAcc += q;
      }
      c.T = T;
      c.p = p = (m * R * T) / Vnew;
      if (p > c.peakP) c.peakP = p;

      // ── traces for the view ──
      const bin = Math.min(BINS - 1, Math.floor(caDeg / 2));
      if (bin !== c.lastBin) {
        c.trSpark[bin] = 0;
        c.trKnock[bin] = 0;
        c.lastBin = bin;
      }
      c.trP[bin] = p;
      c.trT[bin] = T;
      c.trFlame[bin] = c.flame;
      c.trBurned[bin] = c.mBurned / m;
      c.trPhi[bin] = c.mFuel / (c.mAir + 1e-9) / FA_ST;
      c.trIn[bin] = flowIn;
      c.trEx[bin] = flowEx;

      // ── once-per-cycle events ──
      if (dTheta > 0) {
        if (caOldDeg < EXHAUST.open && caNewDeg >= EXHAUST.open) this.onExhaustOpens(c, i, p);
        if (caOldDeg < INTAKE.open && caNewDeg >= INTAKE.open) {
          c.flame = 0;
          c.burning = false;
          c.burnedThisCycle = false;
          c.sparked = false;
          // a port holding more liquid than it can carry lets the rest run into the cylinder
          if (c.film > FILM_CAP) {
            c.portVap += c.film - FILM_CAP;
            c.film = FILM_CAP;
          }
        }
        if (caOldDeg < 540 && caNewDeg >= 540) {
          c.imep = c.workAcc / V_DISP;
          c.workAcc = 0;
          c.peakPLast = c.peakP;
          c.peakP = 0;
        }
      }
    }

    // ── exhaust manifolds: what came in, what went back, what leaves down the pipe ──
    for (let b = 0; b < 2; b++) {
      const inM = b === 0 ? exIn0 : exIn1;
      const inH = b === 0 ? exH0 : exH1;
      const back = b === 0 ? exBack0 : exBack1;
      const m0 = this.exM[b];
      const T0 = exT[b];
      const p0 = pEx[b];
      let out: number;
      if (p0 >= amb.p) {
        out = orifice(p0, T0, amb.p, A_EX) * h;
        const lim = (0.5 * (p0 - amb.p) * V_EX) / (GAMMA_EX * R_EX * T0);
        if (out > lim) out = lim;
      } else {
        // the pulse has left a depression behind it: gas runs back up the pipe
        out = -orifice(amb.p, T0, p0, A_EX) * h;
        const lim = (0.5 * (amb.p - p0) * V_EX) / (GAMMA_EX * R_EX * T0);
        if (-out > lim) out = -lim;
      }
      let m1 = m0 + inM - back - out;
      if (m1 < 1e-6) m1 = 1e-6;
      let T1 = (m0 * T0 + GAMMA_EX * (inH - back * T0 - out * T0)) / m1;
      if (T1 < 250) T1 = 250;
      else if (T1 > 2400) T1 = 2400;
      this.exM[b] = m1;
      exT[b] = T1;
      pEx[b] = (m1 * R_EX * T1) / V_EX;
      this.exFlowAcc[b] += inM;
    }
    {
      let a = (thetaOld / DEG) % 720;
      if (a < 0) a += 720;
      const bin = Math.min(BINS - 1, Math.floor(a / 2));
      this.trPex[0][bin] = pEx[0];
      this.trPex[1][bin] = pEx[1];
    }

    // ── crankshaft ──
    this.theta = wrap(thetaOld + dTheta, FOUR_PI);
    if (this.seized) {
      this.omega = 0;
      return;
    }
    let w = this.omega;
    // the dynamometer: a brake that takes a set torque, or an electric machine that holds a set
    // speed, absorbing what the engine gives or driving it round when it gives nothing
    let tDyno = 0;
    const mode = this.inputs.dynoMode;
    // the brake's field builds up over a few tenths of a second
    this.brakeF += (clamp01(mode === 1 ? this.inputs.brake : 0) - this.brakeF) * (1 - Math.exp(-h / 0.3));
    if (mode === 1) {
      // a brake holds its torque right down to a crawl: ask more than the engine has, and it stops
      tDyno = this.brakeF * DYNO_BRAKE_MAX * Math.tanh(Math.max(0, w) / 6);
    } else if (mode === 2) {
      const err = w - this.inputs.holdRpm / 9.549297;
      this.holdI = clamp(this.holdI + HOLD_KI * err * h, -DYNO_MOTOR, DYNO_MAX);
      tDyno = clamp(HOLD_KP * err + this.holdI, -DYNO_MOTOR, DYNO_MAX);
    } else {
      this.holdI = 0;
    }
    this.dynoTorque = tDyno;
    this.dynoAcc += tDyno * h;
    // the dynamometer's rotor stays bolted to the flywheel whether it is loaded or not
    const inertia = J_ENGINE + J_DYNO;

    let tStarter = 0;
    if (this.starterOn && w < STARTER_FREE_SPEED * this.starterSpeedFactor) {
      tStarter = this.starterTorque * (1 - w / (STARTER_FREE_SPEED * this.starterSpeedFactor));
    }
    const drag = this.accTorque * Math.tanh(w / 5) + tDyno;
    const net = torqueGas + tStarter - drag;
    const tf = this.frictionTorque;
    if (w !== 0) {
      const wNew = w + ((net - Math.sign(w) * tf) / inertia) * h;
      // friction cannot reverse the motion by itself
      w = wNew * w < 0 && Math.abs(net) <= tf * 1.15 ? 0 : wNew;
    } else if (Math.abs(net) > tf * 1.15) {
      w = ((net - Math.sign(net) * tf) / inertia) * h;
    }
    this.omega = w;
    this.torqueAcc += (torqueGas - (w !== 0 ? tf : 0) - this.accTorque * Math.tanh(w / 5)) * h;
    this.torqueAccT += h;
  }

  /** The control unit opens an injector: once per cycle, onto the closed intake valve. */
  private inject(c: Cylinder, i: number, rpm: number): void {
    c.injected = 0;
    if (c.primedPort) {
      c.primedPort = false;
      return;
    }
    if (this.fuelCut || rpm < 40) return;
    const window = 120 / Math.max(rpm, 60);
    // the fuel wanted in the cylinder, less what the wet port walls will give off anyway
    const want = this.chargeEst * FA_ST * this.phiCmd * (1 + this.stft[BANK[i]]);
    const evap = this.filmEst[i] * Math.min(1, window / this.tauEst);
    const m = Math.max(0, (want - evap) / (1 - this.xEst));
    this.filmEst[i] += this.xEst * m;
    this.deliver(c, i, m, window);
  }

  /** Fuel through an injector that is asked for `m` kg, given what the rail can supply. */
  private deliver(c: Cylinder, i: number, m: number, window: number): void {
    if (m <= 0 || this.tank <= 0) return;
    // the control unit sizes the pulse for the nominal rail pressure
    const dp = this.amb.p + this.fuelPressure - this.pMan;
    const dpNom = this.amb.p + RAIL_P - this.pMan;
    if (dp <= 0) return;
    const flow = Math.sqrt(dp / dpNom) * (this.faults.cloggedInjector && i === CLOGGED_CYL ? 0.45 : 1);
    let d = m * flow;
    const most = INJ_RATE * Math.sqrt(dp / RAIL_P) * 0.92 * window * (this.faults.cloggedInjector && i === CLOGGED_CYL ? 0.45 : 1);
    if (d > most) d = most;
    c.injected = d;
    c.film += this.xFilm * d;
    c.portVap += (1 - this.xFilm) * d;
    this.tank -= d / FUEL_DENSITY;
    this.fuelAcc += d;
  }

  /** A coil fires its plug. */
  private spark(c: Cylinder, i: number, rpm: number): void {
    if (this.faults.deadCoil && i === DEAD_COIL_CYL) return;
    const bin = c.lastBin >= 0 ? c.lastBin : 0;
    c.trSpark[(bin + 1) % BINS] = 1;
    c.trSpark[bin] = 1;
    if (c.burning || c.burnedThisCycle) return;

    const m = c.mAir + c.mFuel + c.mBurned;
    const phi = c.mFuel / Math.max(c.mAir, 1e-9) / FA_ST;
    const xr = c.mBurned / m;
    c.lastPhi = phi;
    c.residual = xr;
    const pIgn = smoothstep(0.56, 0.72, phi) * (1 - smoothstep(1.7, 2.05, phi)) * (1 - smoothstep(0.42, 0.6, xr));
    if (pIgn <= 0 || this.rng() >= pIgn) return;

    c.burning = true;
    c.burnedThisCycle = true;
    c.burnAngle = 0;
    c.xb = 0;
    c.knockInt = 0;
    c.knocked = false;
    c.fuel0 = c.mFuel;
    c.airUse0 = Math.min(c.mAir, c.mFuel / FA_ST);
    if (phi <= 1) c.qTotal = c.mFuel * LHV * ETA_COMB * Math.sqrt(smoothstep(0.5, 0.85, phi));
    else c.qTotal = c.mAir * FA_ST * LHV * ETA_COMB * Math.max(0.6, 1 - 0.11 * (phi - 1));
    // rich products contain more moles per kilogram (CO, H2): higher gas constant, lower temperature
    c.Rb = R_AIR * (1 + 0.3 * clamp(phi - 1, 0, 1));
    const fPhi = phi < 1.12 ? 1 + 3.2 * (1.12 - phi) * (1.12 - phi) : 1 + 1.6 * (phi - 1.12) * (phi - 1.12);
    const fRpm = clamp(Math.pow(Math.max(rpm, 60) / 5900, 0.22), 0.55, 1.1);
    // no two cycles burn alike, least of all a throttled, diluted charge at idle
    const scatter = 1 + (0.04 + 0.5 * xr) * (this.rng() * 2 - 1);
    c.burnDur = BURN_BASE * DEG * fPhi * (1 + 2.4 * xr) * fRpm * scatter;
    // a charge heavily diluted with exhaust leaves part of its fuel unburned
    c.qTotal *= 1 - 2.2 * Math.pow(Math.max(0, xr - 0.1), 1.3);
    c.pSpark = c.p;
    c.Tspark = c.T;
  }

  private onExhaustOpens(c: Cylinder, i: number, p: number): void {
    const fired = c.burnedThisCycle;
    c.lastFired = fired;
    c.fireRate += ((fired ? 1 : 0) - c.fireRate) * 0.12;
    this.signal('exhaust', { cyl: i, bank: BANK[i], p: p - this.pEx[BANK[i]], fired: fired ? 1 : 0 });
    // unburned mixture reaching a hot exhaust can light there
    if (!fired && c.lastPhi > 0.7 && c.lastPhi < 2.2 && this.Tpipe[BANK[i]] > 620 && this.rng() < 0.3) {
      this.signal('afterfire', { cyl: i, bank: BANK[i], strength: clamp(c.lastPhi, 0.5, 1.5) });
      this.msg('info', 'Afterfire: unburned mixture ignited in the hot exhaust.', 'afterfire', 12);
    }
  }

  // ─────────────────────────────── slow loop ───────────────────────────────

  private slow(dt: number): void {
    const inp = this.inputs;
    const amb = (this.amb = this.ambient());
    const rpmNow = this.omega * 9.549297;
    const accel = clamp(inp.warmup, 1, 30);
    const K = 273.15;
    const cyl = this.cyl;

    // ── averaged flows ──
    if (dt > 0) {
      const a = 1 - Math.exp(-dt / 0.04);
      this.airFlow += (this.mafAcc / dt - this.airFlow) * a;
      this.leakFlow += (this.leakAcc / dt - this.leakFlow) * a;
      this.fuelFlow += (this.fuelAcc / dt - this.fuelFlow) * (1 - Math.exp(-dt / 0.25));
      this.mafAcc = this.leakAcc = this.fuelAcc = 0;
      for (let b = 0; b < 2; b++) {
        this.exFlow[b] += (this.exFlowAcc[b] / dt - this.exFlow[b]) * a;
        this.exFlowAcc[b] = 0;
      }
      this.rpm = approach(this.rpm, rpmNow, dt, 0.05);
      // the control unit times the crank teeth: a fresher figure than the one on the gauge
      const was = this.rpmEcu;
      this.rpmEcu = approach(this.rpmEcu, rpmNow, dt, 0.02);
      this.rpmRate = approach(this.rpmRate, (this.rpmEcu - was) / dt, dt, 0.1);
      this.mapF = approach(this.mapF, this.pMan, dt, 0.04);
      const before = this.mapEcu;
      this.mapEcu = approach(this.mapEcu, this.pMan, dt, 0.012);
      this.mapRate = approach(this.mapRate, (this.mapEcu - before) / dt, dt, 0.015);
      if (this.torqueAccT > 0) {
        this.brakeTorque = approach(this.brakeTorque, this.torqueAcc / this.torqueAccT, dt, 0.2);
        this.dynoTorqueF = approach(this.dynoTorqueF, this.dynoAcc / this.torqueAccT, dt, 0.2);
        this.torqueAcc = this.torqueAccT = this.dynoAcc = 0;
      }
    }
    const rpm = Math.max(0, this.rpm);
    const TcoolC = this.Tcool - K;
    const belt = !this.faults.belt;

    // ── electrical ──
    const key = inp.ignition;
    const keyOn = key >= 1;
    const vOc = 11.7 + 1.1 * this.soc;
    const rInt = 0.0045 / (0.15 + 0.85 * this.soc);
    const wantStart = key === 2 && !this.starterLockout && !this.seized;
    let starter = wantStart && this.rpm < 480;
    let iStart = 0;
    if (starter) {
      const backEmf = clamp(this.omega / STARTER_FREE_SPEED, -0.5, 1) * 12.6;
      iStart = Math.max(0, (vOc - backEmf) / (rInt + STARTER_R));
      // the solenoid drops out if the battery sags too far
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
    this.starterTorque = STARTER_STALL_TORQUE * (iStart > 0 ? vOc / (rInt + STARTER_R) / 760 : 0);
    this.starterSpeedFactor = vOc / 12.6;
    if (starter) {
      this.starterHeat += dt / 30;
      this.crankTime += dt;
      if (this.starterHeat > 1) {
        this.starterLockout = true;
        this.msg('alert', 'Starter overheated after 30 s of cranking. Let it cool before trying again.', 'starter-hot', 5);
      }
    } else {
      this.starterHeat = Math.max(0, this.starterHeat - dt / 60);
      if (this.starterLockout && this.starterHeat < 0.5) this.starterLockout = false;
      if (key !== 2) this.crankTime = 0;
    }
    const load = keyOn ? 5 + (this.pumpOn ? 8 : 0) + (rpm > 100 ? 7 : 0) + 30 * this.fanSpeed : 0.05;
    const altOn = keyOn && belt && rpm > 350;
    this.charging = altOn;
    let battAmps: number; // positive = charging
    let altPower = 0;
    if (altOn) {
      const capacity = 150 * (0.45 + 0.55 * smoothstep(600, 2400, rpm));
      // a battery takes less and less current as it fills
      const charge = clamp(2 + 160 * Math.pow(1 - this.soc, 1.2), 0, Math.max(0, capacity - load));
      battAmps = charge - iStart - Math.max(0, load - capacity);
      this.busVolts = iStart > 0 ? vOc - iStart * rInt : battAmps >= 0 ? 14.3 : vOc + battAmps * rInt;
      altPower = (Math.min(load, capacity) + charge) * 14.3;
    } else {
      battAmps = -(load + iStart);
      this.busVolts = vOc + battAmps * rInt;
    }
    this.battAmps = battAmps;
    if (!this.faults.flatBattery || battAmps < 0) {
      this.soc = clamp01(this.soc + (battAmps * dt) / (BATTERY_AH * 3600));
    }
    const live = keyOn && this.busVolts > 7.5;
    if (live && !this.ecuOn) {
      // key on: the control unit wakes up and runs the fuel pump for two seconds to fill the rail
      this.primeTimer = 2;
      this.primed = false;
    }
    this.ecuOn = live;
    if (!live && this.mil) {
      // stored codes are cleared with the ignition off (a simplification: a real unit keeps them)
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
    let pTarget = 0;
    if (pump) {
      pTarget = RAIL_P;
      // a worn pump holds the pressure only while little fuel is asked of it
      if (this.faults.weakPump) pTarget = RAIL_P * clamp(1.02 - Math.pow(this.fuelFlow / 0.0125, 2), 0.12, 1) * 0.92;
    }
    if (pump) this.fuelPressure = approach(this.fuelPressure, pTarget, dt, pTarget > this.fuelPressure ? 0.3 : 0.12);
    else this.fuelPressure = approach(this.fuelPressure, this.tank > 0 ? 0.6 * this.fuelPressure : 0, dt, this.tank > 0 ? 400 : 0.5);

    // ── engine control unit ──
    const pedal = clamp01(inp.throttle);
    const loadFrac = clamp(this.mapEcu / 101325, 0, 1.1);
    const cold = 1 - smoothstep(5, 70, TcoolC);
    this.idleTarget = IDLE_RPM + 450 * cold;
    if (!live) {
      // without power the throttle plate rests on its spring, slightly open
      this.idleArea = 4.2e-5;
      this.idleI = 0;
      this.idleSpark = 0;
      this.dash = 1;
    } else if (rpm < 250 || this.starterOn) {
      this.idleArea = 5.5e-5 * (1 + 0.8 * cold);
      this.idleI = 0.4e-5;
      this.idleSpark = 0;
      this.dash = 1;
    } else if (pedal < 0.02 && dt > 0) {
      // Idle. A nearly shut throttle passes the same air whatever the engine does, so a slowing
      // engine gets more air per stroke and steadies itself; the control unit only has to find the
      // opening that suits (slowly, with the integral) and to damp what is left with the spark,
      // which is held well back at idle so that there is torque in hand either way.
      const err = this.idleTarget - this.rpmEcu;
      const base = 3.0e-5 * (1 + 0.6 * cold);
      // coming down from higher revs the air is let in in step with the speed and then taken away
      // slowly, like a dashpot on the throttle, so that the falling engine is caught gently
      // (always less air than it would take to keep the engine at that speed, or it would hang there)
      const follow = clamp(1 + 0.5 * (this.rpmEcu / this.idleTarget - 1.15), 1, 1.8);
      this.dash = Math.max(follow, this.dash - 0.4 * dt);
      // the integral works only near the idle speed: on the way down from a rev it would wind itself shut
      // (but an engine that sits steadily above its idle speed, on air it should not be getting, is reined in)
      const near = Math.abs(err) < 200 && this.dash < 1.02;
      const hanging = err < -150 && err > -900 && Math.abs(this.rpmRate) < 120 && !this.dfco && this.mapEcu > 0.2 * amb.p;
      if (near || hanging) {
        // (quicker to add air under a load than to take it away)
        this.idleI = clamp(this.idleI + (err > 0 ? 3.5e-8 : 2.4e-8) * clamp(err, -250, 250) * dt, -0.6 * base, 9e-5);
      }
      // a speed that is dropping away gets air at once, ahead of the dip
      const catching = 2e-8 * clamp(-this.rpmRate - 60, 0, 900) * smoothstep(this.idleTarget + 400, this.idleTarget + 100, this.rpmEcu);
      const antiStall = 6e-8 * Math.max(0, err - 90) + catching;
      this.idleArea = clamp((base + this.idleI) * this.dash + antiStall, A_IDLE_MIN, A_IDLE_MAX);
      // advance adds torque only up to about 22 degrees here, and below 2 the mixture stops lighting
      // (it aims at where the speed will be in a moment, so as not to hold a falling engine back)
      const ahead = err - 0.25 * clamp(this.rpmRate, -1200, 1200);
      this.idleSpark = approach(this.idleSpark, clamp(0.28 * ahead, -9, 11), dt, 0.02);
    } else {
      this.idleSpark = approach(this.idleSpark, 0, dt, 0.2);
      this.dash = Math.max(this.dash, clamp(1 + 0.5 * (this.rpmEcu / this.idleTarget - 1.15), 1, 1.8));
    }
    {
      const tuned = 0.068 * Math.exp(-Math.pow((rpm - 5000) / 1700, 2)) - 0.045 * smoothstep(3200, 1200, rpm);
      this.ram = tuned * clamp01((this.mapF / amb.p - 0.3) / 0.6) * smoothstep(400, 900, rpm);
    }
    if (Number.isFinite(this.fixedIdleArea)) this.idleArea = this.fixedIdleArea;
    const plateTarget = live ? 1 - Math.cos((pedal * Math.PI) / 2) : 0;
    this.plate = approach(this.plate, plateTarget, dt, 0.05);
    const aThr = this.idleArea + (A_THR_MAX - this.idleArea) * this.plate;
    this.aInd = 1 / Math.sqrt(1 / (aThr * aThr) + 1 / (A_FILTER * A_FILTER));

    // spark advance: more at speed, more at light load, less while the knock sensor complains
    if (dt > 0) this.knockRetard = Math.max(0, this.knockRetard - 0.7 * dt);
    if (rpm < 250 || this.starterOn) {
      this.sparkAdv = 6;
    } else {
      // (at low speed and full load the knock limit comes before the best torque)
      const map = 11 + 15 * smoothstep(600, 4500, rpm) + 13 * smoothstep(0.95, 0.3, loadFrac) - 5 * smoothstep(1400, 700, rpm) * smoothstep(0.95, 0.3, loadFrac);
      const idling = pedal < 0.02 ? smoothstep(this.idleTarget + 900, this.idleTarget + 300, rpm) : 0;
      const base = map + (IDLE_SPARK + this.idleSpark - map) * idling;
      this.sparkAdv = clamp(base - this.knockRetard - 4 * smoothstep(105, 125, TcoolC) + clamp(inp.sparkTrim, -25, 25), -10, 55);
    }

    if (Number.isFinite(this.fixedSpark)) this.sparkAdv = this.fixedSpark;

    // fuel: how much air each cylinder will get, and how rich to make it
    // the charge follows the manifold pressure in a straight line, less the pressure it takes to
    // push the leftover exhaust back; the air-flow meter then corrects what this model gets wrong
    const veSlope = (0.85 + 0.05 * smoothstep(900, 2600, rpm) - 0.03 * smoothstep(5200, 6600, rpm)) * (1 + this.ram);
    // (at very low speed the leftover gas has longer to push back: more so the slower the engine turns)
    const slow = rpm < 650 ? 3000 + 34 * (650 - Math.max(rpm, 250)) : 3000 * Math.pow(clamp01((1000 - rpm) / 350), 1.6);
    const veP0 = 4000 + 3000 * smoothstep(2600, 900, rpm) + slow;
    // the fuel is injected half a turn before the cylinder fills: aim at the pressure there will be by then
    const mapAhead = clamp(this.mapEcu + this.mapRate * Math.min(0.2, 62 / Math.max(rpm, 100)), 0.6 * this.mapEcu, amb.p);
    const chargeRaw = Math.max(0, (veSlope * (mapAhead - veP0) * V_DISP) / (R_AIR * this.Tman));
    if (dt > 0 && rpm > 350) {
      const predicted = (chargeRaw * rpm) / 15;
      // what the meter sees goes partly into filling the manifold: only the rest reaches the cylinders
      const filling = (V_MAN / (R_AIR * this.Tman)) * this.mapRate;
      const reaching = Math.max(0, this.airFlow - filling);
      this.mafCorr = approach(this.mafCorr, clamp(reaching / Math.max(predicted, 1e-5), 0.6, 1.25), dt, 1);
    } else if (rpm <= 350) {
      this.mafCorr = 1;
    }
    this.chargeEst = chargeRaw * this.mafCorr;
    const power = pedal > 0.8 || loadFrac > 0.88;
    const phiBase = power ? 1.15 : 1;
    const fuelTrim = clamp(inp.fuelTrim, -0.4, 0.4);
    this.phiCmd = Math.max(phiBase, 1 + 0.12 * cold) * (1 + fuelTrim);
    this.xEst = 0.92 * filmFraction(TcoolC);
    this.tauEst = 1.15 * filmTime(TcoolC);
    this.xFilm = filmFraction(TcoolC);

    // cuts: over-run, the rev limiter, a flooded engine being cleared
    if (dt > 0) {
      // over-run cut: only while something holds the speed up; a free engine falls too fast for the
      // fuel to be cut and brought back in time
      // over-run cut: the faster the speed is falling, the earlier the fuel has to come back for the
      // engine to be burning again by the time it reaches idle
      const fall = Math.max(0, -this.rpmRate);
      const wantCut = pedal < 0.02 && rpm > 1700 + 0.9 * fall && TcoolC > 45;
      if (wantCut) this.dfcoTimer += dt;
      else this.dfcoTimer = 0;
      if (this.dfcoTimer > 0.7) this.dfco = true;
      if (this.dfco && (pedal >= 0.02 || rpm < 1250 + 0.5 * fall)) this.dfco = false;
      if (rpm > REDLINE_RPM) {
        if (!this.revLimit) this.msg('warn', `Rev limiter: the control unit cuts the fuel above ${REDLINE_RPM} rpm.`, 'limiter', 15);
        this.revLimit = true;
      } else if (rpm < REDLINE_RPM - 120) this.revLimit = false;
    }
    this.clearFlood = this.starterOn && pedal > 0.9;
    this.fuelCut = !live || this.dfco || this.revLimit || this.clearFlood;

    // a shot from every injector at once when the starter first turns, so that no cylinder has to wait two turns for its fuel
    if (live && this.starterOn && !this.primed && rpmNow > 30 && !this.fuelCut) {
      this.primed = true;
      const shot = (0.8 * this.chargeEst * FA_ST * this.phiCmd) / (1 - this.xEst);
      for (let i = 0; i < N_CYL; i++) {
        this.filmEst[i] += this.xEst * shot;
        this.deliver(cyl[i], i, shot, 0.3);
        // a cylinder that comes to its injection before it has drawn this shot in does not need another
        const ca = wrap(this.theta - FIRE_RAD[i], FOUR_PI) / DEG;
        cyl[i].primedPort = ca < INJ_ANGLE || ca > 560;
      }
    }
    if (!live) this.primed = false;

    // ── fuel on the port walls ──
    if (dt > 0) {
      const tau = filmTime(TcoolC);
      const k = 1 - Math.exp(-dt / tau);
      const ke = Math.exp(-dt / this.tauEst);
      for (let i = 0; i < N_CYL; i++) {
        const c = cyl[i];
        const ev = c.film * k;
        c.film -= ev;
        c.portVap += ev;
        // vapour drifts out of a port that nothing flows through
        if (rpm < 20) c.portVap *= Math.exp(-dt / 40);
        this.filmEst[i] *= ke;
      }
    }

    // ── oxygen sensors and fuel trim ──
    if (dt > 0) {
      // the oxygen sensors are left out of it while the operator is trimming the fuel by hand
      const wantLoop = this.running && TcoolC > 35 && this.runTime > 6 && !power && !this.fuelCut && Math.abs(fuelTrim) < 0.005;
      this.closedLoop = wantLoop;
      for (let b = 0; b < 2; b++) {
        if (this.sensA[b] > 1e-6) {
          const phi = this.sensF[b] / this.sensA[b] / FA_ST;
          // the gas takes a moment to reach the sensor, longer at idle
          this.phiSensed[b] = approach(this.phiSensed[b], phi, dt, 0.06 + 0.0009 / (this.exFlow[b] + 0.002));
          this.sensF[b] = this.sensA[b] = 0;
        }
        if (wantLoop) {
          this.stft[b] = clamp(this.stft[b] + 0.9 * (1 - this.phiSensed[b]) * dt, -0.25, 0.25);
        } else if (!this.running || Math.abs(fuelTrim) >= 0.005) {
          this.stft[b] = approach(this.stft[b], 0, dt, 1);
        }
      }
    }

    // ── radiator fan ──
    {
      // (its lag is stretched with the thermal speed, or the two would fall out of step)
      this.fanSpeed = approach(this.fanSpeed, live ? smoothstep(95, 104, TcoolC) : 0, dt * accel, 1.5);
      const want = this.fanSpeed > (this.fan ? 0.03 : 0.08);
      if (want !== this.fan) {
        this.fan = want;
        this.signal(want ? 'fanOn' : 'fanOff', {});
      }
    }

    // ── oil system ──
    if (dt > 0) {
      if (this.faults.oilLoss) this.oilQty = Math.max(0, this.oilQty - 0.14 * dt);
      const ToilC = this.Toil - K;
      const mu = oilViscosity(ToilC);
      const pickup = smoothstep(0.7, 2.0, this.oilQty);
      const pT = Math.min(OIL_RELIEF * (1 + 0.12 * smoothstep(0.03, 0.4, mu)), 1070 * Math.pow(rpm, 0.8) * Math.pow(mu / 0.0095, 0.45)) * pickup;
      const tauUp = 0.4 + 3 * smoothstep(0.03, 0.5, mu);
      this.oilPressure = approach(this.oilPressure, pT, dt, pT > this.oilPressure ? tauUp : 0.4);

      // bearings need an oil film: without pressure they wear quickly
      if (rpm > 450 && this.oilPressure < 0.5e5) {
        this.lowOilTime += dt;
        if (this.lowOilTime > 4) {
          this.bearingDamage += (dt / 22) * (rpm / 1500);
          this.msg('alert', 'No oil pressure: the bearings are running dry. Switch off now.', 'oil-dry', 8);
        }
        if (this.bearingDamage >= 1 && !this.seized) {
          this.seized = true;
          this.omega = 0;
          this.msg('alert', 'Engine seized: a bearing welded itself to the crankshaft. Reset the bench to repair.', 'seized', 1e9);
        }
      } else {
        this.lowOilTime = 0;
      }

      // ── friction and belt-driven accessories ──
      const n = rpm / 1000;
      const visc = Math.pow(mu / oilViscosity(95), 0.33);
      const fmep = (58e3 + 5e3 * n + 1.35e3 * n * n) * clamp(visc, 0.85, 1.9) + 30e3 * Math.exp(-rpm / 110);
      this.frictionTorque = ((fmep * V_DISP_TOTAL) / FOUR_PI) * (1 + 8 * this.bearingDamage * this.bearingDamage);
      const w = Math.max(this.omega, 40);
      // the alternator's regulator takes up load slowly, so that a dip in speed does not turn into
      // a heavier and heavier drag on the engine (the battery covers the difference meanwhile)
      const altWant = belt ? altPower / 0.6 / w : 0;
      this.altTorque = approach(this.altTorque, altWant, dt, altWant > this.altTorque ? 2.5 : 0.15);
      this.accTorque = belt ? 1.2 + 2.6 * (n / 6) * (n / 6) + this.altTorque : 0;

      // ── temperatures ──
      const dth = dt * accel;
      const circulation = belt ? clamp(rpm / 1400, 0.03, 1) : 0.02;
      let qToCoolant = 0;
      let qWallSum = 0;
      for (let i = 0; i < N_CYL; i++) {
        const c = cyl[i];
        const pw = c.qWallAcc / dt;
        c.qWallAcc = 0;
        c.qWall = approach(c.qWall, pw, dt, 0.25);
        qWallSum += c.qWall;
        // metal that the coolant no longer wets has only steam to cool it
        const toCoolant = (190 + 150 * circulation) * (0.1 + 0.9 * this.coolantLevel) * (c.Th - this.Tcool);
        qToCoolant += toCoolant;
        c.Th += ((0.9 * c.qWall - toCoolant) / 2000) * dth;
        c.knockHeat *= Math.exp(-dt / 0.4);
        // exhaust gas temperature: mass-weighted over the exhaust event
        if (c.exhM > 2e-5) {
          c.egtRaw = approach(c.egtRaw, c.exhH / c.exhM, dt, 0.08);
          c.exhH = c.exhM = 0;
        } else if (rpm < 100) {
          c.egtRaw = approach(c.egtRaw, c.Th, dt, 6);
        }
        c.Tport = approach(c.Tport, this.Tcool + 0.42 * (c.egtRaw - this.Tcool), dth, 14);
      }
      for (let b = 0; b < 2; b++) {
        // the gas gives heat to the manifold as it passes, more of it when it lingers
        this.exT[b] += (this.Tpipe[b] - this.exT[b]) * (1 - Math.exp(-dt / 0.5));
        let raw = 0;
        for (let i = b; i < N_CYL; i += 2) raw += cyl[i].egtRaw;
        raw /= 4;
        const flow = clamp01(this.exFlow[b] / 0.12);
        const gas = amb.T + (raw - amb.T) * (0.72 + 0.2 * flow);
        this.Tegt[b] = approach(this.Tegt[b], gas, dt, 1.2);
        const pipeTarget = amb.T + (this.Tegt[b] - amb.T) * (0.45 + 0.35 * flow);
        this.Tpipe[b] = approach(this.Tpipe[b], pipeTarget, dth, 20);
      }
      this.Tman = amb.T + 0.16 * (this.Tcool - amb.T) + 4;

      // thermostat, radiator and fan
      const stuck = this.faults.thermostat;
      const open = stuck ? 0 : smoothstep(86, 96, TcoolC);
      this.thermostat = approach(this.thermostat, open, dth, 3);
      const radiator = (380 + 2920 * this.fanSpeed) * this.thermostat * circulation;
      const pFric = this.frictionTorque * Math.abs(this.omega);
      const oilToCoolant = 600 * (this.Toil - this.Tcool);
      const lost = this.gasket ? 0.6 : 1;
      const capacity = 62000 * (0.25 + 0.75 * this.coolantLevel);
      this.Tcool += ((qToCoolant + 0.6 * pFric + oilToCoolant - (radiator * lost + 34) * (this.Tcool - amb.T)) / capacity) * dth;
      // the pressure cap keeps the coolant liquid up to about 127 C; past that the heat makes steam,
      // which the cap lets out, and the system empties
      const T_BOIL = 400.15;
      this.boiling = this.Tcool > T_BOIL;
      if (this.boiling) {
        this.coolantLevel = Math.max(0, this.coolantLevel - ((this.Tcool - T_BOIL) * capacity) / 2.2e7);
        this.Tcool = T_BOIL;
        this.msg('alert', 'The coolant is boiling: the pressure cap is venting steam and the cooling system is emptying.', 'boil', 30);
      }
      this.Toil += ((0.3 * pFric + 0.035 * qWallSum - oilToCoolant - 22 * (this.Toil - amb.T)) / 15000) * dth;

      // overheating: first the head gasket, then, with the coolant gone, the pistons
      const Tc = this.Tcool - K;
      if (Tc > 123 && !this.gasket) {
        this.hotTime += dth;
        if (this.hotTime > 40) {
          this.gasket = true;
          cyl[2].failed = cyl[4].failed = true;
          this.msg('alert', 'Head gasket blown: the overheated head has warped and two neighbouring cylinders have lost their compression. Reset the bench to repair.', 'gasket', 1e9);
        }
      } else if (Tc < 118) this.hotTime = 0;
      if (!this.seized && this.coolantLevel < 0.5) {
        let hottest = 0;
        for (let i = 0; i < N_CYL; i++) hottest = Math.max(hottest, cyl[i].Th);
        if (hottest > 575) {
          this.seized = true;
          this.omega = 0;
          this.msg('alert', 'Engine seized: with no coolant left the pistons grew until they jammed in their bores. Reset the bench to repair.', 'seized', 1e9);
        }
      }

      // ── detonation ──
      this.knockLevel *= Math.exp(-dt / 1.5);
      for (let i = 0; i < N_CYL; i++) {
        const c = cyl[i];
        if (!c.failed && c.damage >= 1) {
          c.failed = true;
          this.msg('alert', `Cylinder ${i + 1}: detonation has broken the piston's ring lands. Compression lost.`, `fail${i}`, 1e9);
        }
      }
    }

    // ── mixture the cylinders are getting ──
    let phiSum = 0;
    let fr = 0;
    for (let i = 0; i < N_CYL; i++) {
      phiSum += cyl[i].lastPhi;
      fr += cyl[i].fireRate;
    }
    this.phi = phiSum / N_CYL;
    fr /= N_CYL;

    // ── running state and diagnosis ──
    // on the over-run cut or on the limiter the control unit is holding the fuel back and will bring
    // it back by itself: the engine is still running, although nothing is firing
    const heldBack = this.ecuOn && (this.dfco || this.revLimit);
    this.running = this.rpm > 380 && (fr > 0.3 || heldBack) && !this.starterOn;
    this.coupled = inp.dynoMode !== 0;
    if (dt > 0) this.diagnose(dt, fr);
    this.publish(fr);
  }

  private setMil(code: string, text: string): void {
    if (this.mil && this.milCode === code) return;
    this.mil = true;
    this.milCode = code;
    this.msg('warn', `Check engine (${code}): ${text}`, `mil-${code}`, 60);
  }

  private diagnose(dt: number, fireRate: number): void {
    const inp = this.inputs;
    const K = 273.15;
    if (this.running) this.runTime += dt;
    if (this.running && !this.wasRunning && this.runTime < 0.5) {
      this.msg('good', 'Engine running.', 'running', 3);
    }
    if (!this.running && this.wasRunning && this.rpm < 300 && !this.starterOn) {
      let why = 'The load was more than the engine could carry at that speed.';
      let level: MessageLevel = 'warn';
      if (this.seized) why = 'The engine has seized.';
      else if (inp.ignition === 0) {
        why = 'Ignition off: the injectors and the coils have lost their power.';
        level = 'info';
      } else if (!this.ecuOn) why = 'The battery can no longer power the control unit.';
      else if (this.tank <= 0) why = 'The fuel tank is empty.';
      else if (this.fuelPressure < 1.2e5) why = 'Fuel pressure collapsed: the injectors had nothing to spray.';
      else if (this.phi > 1.7) why = 'The mixture became too rich to burn.';
      else if (this.phi < 0.62 && this.phi > 0) why = 'The mixture became too lean to burn.';
      this.msg(level, `Engine stopped. ${why}`, 'stopped', 2);
      this.runTime = 0;
    }
    if (!this.running && this.rpm < 300) this.runTime = 0;
    this.wasRunning = this.running || (this.wasRunning && this.rpm >= 300);

    // hints while cranking without a start
    if (this.starterOn) {
      this.hintCooldown -= dt;
      if (this.crankTime > 3 && fireRate < 0.25 && this.hintCooldown <= 0) {
        this.hintCooldown = 6;
        if (this.clearFlood) {
          this.msg('info', 'Pedal on the floor while cranking: the control unit injects no fuel, to clear a flooded engine. Release the pedal to start.', 'hint', 5);
        } else if (this.tank <= 0) {
          this.msg('warn', 'Cranking with an empty tank.', 'hint', 5);
        } else if (this.fuelPressure < 1.5e5) {
          this.msg('warn', 'Cranking with no fuel pressure: the injectors have nothing to spray.', 'hint', 5);
        } else if (this.phi > 1.65) {
          this.msg('warn', 'Flooded: the mixture is too rich to ignite. Hold the pedal on the floor and crank to clear it.', 'hint', 5);
        }
      }
    } else {
      this.hintCooldown = 0;
    }

    // ── what the control unit's own diagnosis notices ──
    if (this.running && this.runTime > 4) {
      for (let i = 0; i < N_CYL; i++) {
        // (not on the over-run, where so little charge is left that it hardly burns anyway)
        if (this.cyl[i].fireRate < 0.55 && !this.fuelCut && this.mapEcu > 0.2 * this.amb.p) this.misfireTime[i] += dt;
        else this.misfireTime[i] = Math.max(0, this.misfireTime[i] - dt);
        if (this.misfireTime[i] > 2.5) this.setMil(`P030${i + 1}`, `cylinder ${i + 1} is misfiring. Its share of the torque is missing and its unburned mixture goes down the exhaust.`);
      }
      for (let b = 0; b < 2; b++) {
        if (this.closedLoop && Math.abs(this.stft[b]) > 0.24) this.trimTime[b] += dt;
        else this.trimTime[b] = Math.max(0, this.trimTime[b] - dt);
        if (this.trimTime[b] > 5) {
          const lean = this.stft[b] > 0;
          const code = lean ? (b === 0 ? 'P0171' : 'P0174') : b === 0 ? 'P0172' : 'P0175';
          this.setMil(code, `${b === 0 ? 'left' : 'right'} bank too ${lean ? 'lean' : 'rich'}. The fuel trim is at its limit and can no longer correct the mixture.`);
        }
      }
    } else if (!this.running) {
      for (let i = 0; i < N_CYL; i++) this.misfireTime[i] = 0;
      this.trimTime[0] = this.trimTime[1] = 0;
    }

    if (this.knockLevel > 0.8) {
      this.msg('alert', 'Detonation: the charge is exploding instead of burning. The control unit is taking spark advance away.', 'knock', 12);
    }
    if (this.running && this.runTime > 8 && this.oilPressure < 0.7e5 && !this.faults.oilLoss) this.msg('warn', 'Oil pressure is low.', 'oil-low', 20);
    if (this.rpm > 500 && this.ecuOn && this.pumpOn && this.fuelPressure < 0.75 * RAIL_P && !this.starterOn) {
      this.msg('warn', 'Fuel pressure is low: the injectors deliver less than the control unit asks for, and the mixture goes lean.', 'fuel-low', 30);
    }
    if (this.running && inp.ignition >= 1 && !this.charging && this.runTime > 3) this.msg('warn', 'The alternator is not charging: the engine is running on the battery alone.', 'no-charge', 40);
    if (this.Tcool - K > 118) this.msg('alert', 'Coolant temperature above the limit. Reduce the load, or the head gasket will not survive.', 'hot', 20);
    if (this.Toil - K > 150) this.msg('alert', 'Oil temperature above the limit.', 'oil-hot', 20);
    if (this.tank <= 0) this.msg('warn', 'The fuel tank is empty.', 'tank', 30);
  }

  private publish(fireRate: number): void {
    const o = this.outputs;
    const c = this.cyl;
    const K = 273.15;
    const keyOn = this.inputs.ignition >= 1;
    o.rpm = Math.max(0, this.rpm);
    o.map = this.mapF;
    o.plate = this.plate;
    o.torque = this.brakeTorque;
    o.power = this.brakeTorque * this.omega;
    o.dynoTorque = this.dynoTorqueF;
    o.dynoPower = this.dynoTorqueF * this.omega;
    o.airFlow = this.airFlow;
    o.fuelFlow = this.fuelFlow;
    o.fuelPressure = this.fuelPressure;
    o.fuelQty = Math.max(0, this.tank);
    o.pump = this.pumpOn ? 1 : 0;
    o.phi = this.phi;
    const sensed = 0.5 * (this.phiSensed[0] + this.phiSensed[1]);
    o.lambda = this.running && sensed > 0.05 ? 1 / sensed : 0;
    o.lambdaL = this.running ? 1 / Math.max(0.05, this.phiSensed[0]) : 0;
    o.lambdaR = this.running ? 1 / Math.max(0.05, this.phiSensed[1]) : 0;
    o.trimL = this.stft[0];
    o.trimR = this.stft[1];
    o.spark = this.ecuOn && this.rpm > 40 ? this.sparkAdv : 0;
    o.knockRetard = this.knockRetard;
    o.knock = this.knockLevel;
    o.coolant = this.Tcool - K;
    o.fuelFlowL = this.fuelFlow / FUEL_DENSITY;
    o.thermostat = this.thermostat;
    o.coolantLevel = this.coolantLevel;
    o.boiling = this.boiling ? 1 : 0;
    o.fan = this.fanSpeed;
    o.oilPressure = this.oilPressure;
    o.oilTemp = this.Toil - K;
    o.oilQty = this.oilQty;
    o.egtL = this.Tegt[0] - K;
    o.egtR = this.Tegt[1] - K;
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
    o.clearFlood = this.clearFlood ? 1 : 0;
    o.mil = this.mil ? 1 : 0;
    o.idleTarget = this.idleTarget;
    o.load = clamp01(this.mapF / this.amb.p);
    o.seized = this.seized ? 1 : 0;
    o.coupled = this.coupled ? 1 : 0;
    let imep = 0;
    let weakest = 1;
    for (let i = 0; i < N_CYL; i++) {
      imep += c[i].imep;
      o[`fire${i + 1}`] = c[i].fireRate;
      if (c[i].fireRate < weakest) weakest = c[i].fireRate;
    }
    o.imep = imep / N_CYL;
    o.weakest = weakest;
    o.bmep = (this.brakeTorque * FOUR_PI) / V_DISP_TOTAL;
    o.airDensity = this.amb.rho;
  }
}
