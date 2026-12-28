import type { EngineSim } from '../../core/types';
import { DEG, approach, clamp, clamp01, makeRng, slew, smoothstep, wrap } from '../../core/mathx';
import { R_AIR, atmosphere } from '../../core/atmosphere';
import { gammaOf, heatContent, orifice } from '../shared/gasdyn';
import { HeatTally } from '../shared/heatTally';
import { SimBase } from '../shared/simBase';
import {
  EXHAUST,
  FIRE_ANGLE,
  IMPULSE_ADVANCE,
  IMPULSE_RPM,
  INTAKE,
  N_CYL,
  PISTON_AREA,
  PITCH_MANUAL_MAX,
  PITCH_MANUAL_MIN,
  PITCH_MAX,
  PITCH_MIN,
  SPARK_ADVANCE,
  STROKE,
  V_DISP,
  V_DISP_TOTAL,
  BORE,
  cylinderVolume,
  pistonTravel,
  plugOfMagneto,
  valveLift,
  volumeRate,
} from './params';
import { type PropResult, propellerAero } from './propeller';
import { INPUT_DEFAULTS } from './inputs';

/**
 * Crank-angle-resolved simulation of a carburetted, air-cooled flat-four with
 * a constant-speed propeller.
 *
 * Each cylinder is a single gas zone whose mass, composition and temperature
 * are integrated in steps of about one crank degree: the gas is compressed and
 * expanded by the piston, exchanges mass with the intake manifold and the
 * exhaust through valves that follow the cam profile, burns along a Wiebe curve
 * once a magneto fires a plug, and loses heat to the walls. Cylinder pressure on
 * the piston gives the torque on the crank; friction, the propeller and the
 * starter act on the same shaft. Fuel, oil, electrical and thermal systems run
 * on a slower clock.
 *
 * Nothing here is scripted: idle, the magneto drop, a flooded start or a stall
 * are consequences of the same equations.
 */

/** Resolution of the per-cylinder traces: bins of 2 degrees over the 720 degree cycle. */
export const BINS = 360;

const FOUR_PI = 4 * Math.PI;
const FIRE_RAD = FIRE_ANGLE.map((a) => a * DEG);

// ── gas and fuel ──
const LHV = 43.5e6; // lower heating value of gasoline, J/kg
const FA_ST = 0.0667; // stoichiometric fuel/air ratio
const R_FUEL = 83; // gas constant of fuel vapour
const ETA_COMB = 0.97;

// ── engine constants (tuned against published O-360 figures) ──
const INERTIA = 0.85; // crank + propeller, kg m2
const V_MAN = 0.0032; // induction volume, m3
const CD_VALVE = 0.72;
const PORT_AREA_I = 0.82 * (Math.PI / 4) * INTAKE.dia * INTAKE.dia;
const PORT_AREA_E = 0.82 * (Math.PI / 4) * EXHAUST.dia * EXHAUST.dia;
const A_THR_MAX = 1.5e-3; // effective throttle area wide open
const A_THR_IDLE = 4.0e-5; // effective area at the idle stop
const A_FILTER = 4.0e-3;
const A_VENTURI = 1.45e-3;
const A_LEAK = 2.5e-7; // ring blow-by per cylinder
const C_HEAT = 1.5; // multiplier on the Hohenberg heat-transfer correlation
const BURN_BASE = 62; // total burn angle with two plugs at rated speed, deg
const SINGLE_PLUG = 1.42; // one flame front has further to travel
const KNOCK_K = 3.1; // calibration of the autoignition delay
const K_IDLE_JET = 3.0e-6;
const FA_MAIN = 0.0775;
const FA_POWER = 0.0095;
const BOWL_CAPACITY = 0.065; // kg of fuel in the float bowl
const PRIMER_STROKE = 0.0009; // kg per stroke
const TANK_CAPACITY = 40; // litres
const OIL_CAPACITY = 7.5; // litres
const OIL_RELIEF = 6.2e5;
const BATTERY_AH = 30;
const STARTER_STALL_TORQUE = 350; // at the crank, full battery
const STARTER_FREE_SPEED = 26; // rad/s at the crank
const STARTER_R = 0.024;

const MAX_DTHETA = 1.2 * DEG;
const SLOW_DT = 0.002;

/** Dynamic viscosity of SAE 50 aviation oil, Pa s. */
function oilViscosity(Tc: number): number {
  return Math.min(2.0, 0.018 * Math.exp((100 - Tc) / 26));
}

export class Cylinder {
  // gas in the cylinder
  mAir = 0;
  mFuel = 0; // unburned fuel vapour
  mBurned = 0;
  T = 288;
  p = 101325;
  V = 0;
  /** gas constant of the burned gas, which depends on how rich it burned */
  Rb = R_AIR;

  // gas pushed back into the intake port, drawn in again first
  bfAir = 0;
  bfFuel = 0;
  bfBurned = 0;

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
  hadFuelAtSpark = false;
  plugsLit = 0;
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
  Th = 288; // cylinder head (CHT)
  Tegt = 288; // EGT probe
  Tpipe = 288; // exhaust stack wall

  // condition
  foul: [number, number] = [0, 0];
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

export const FAULT_IDS = [
  'magLeft',
  'magRight',
  'fouledPlug',
  'carbIce',
  'oilLeak',
  'airFilter',
  'stuckValve',
  'fuelLine',
  'lowOctane',
  'flatBattery',
] as const;

export class FlatFourSim extends SimBase implements EngineSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};

  // ── crank ──
  /** crank angle, rad, 0..4pi (two revolutions = one cycle) */
  theta = 0;
  /** crank speed, rad/s */
  omega = 0;
  readonly cyl: Cylinder[] = [];

  // ── induction ──
  manAir = 0;
  manFuel = 0;
  pMan = 101325;
  Tman = 288;
  /** liquid fuel on the induction walls, kg */
  film = 0;
  /** effective area of the whole induction path */
  aInd = A_THR_IDLE;
  TcarbIn = 288;
  /** temperature in the venturi, K */
  Tventuri = 288;
  carbIce = 0;
  iceMelting = false;
  private mThrAcc = 0;
  airFlow = 0; // kg/s, averaged
  fuelFlow = 0; // kg/s from the carburettor, averaged
  private fuelFlowRaw = 0;
  private lastThrottle = 0;
  /** fuel/air equivalence ratio the cylinders are actually getting (1 = stoichiometric) */
  phi = 0;

  // ── fuel system ──
  bowl = 0.4;
  tank = TANK_CAPACITY;
  fuelPressure = 0;
  /** primer strokes that sprayed fuel since the engine last ran */
  primerCount = 0;
  /** every push of the primer knob, wet or dry, for the view */
  primerPushes = 0;
  /** the last push of the primer sprayed fuel */
  primerSprayed = false;

  // ── exhaust ──
  pExh = 101325;
  private exhFlowAcc = 0;
  exhFlow = 0;

  // ── oil ──
  oilQty = OIL_CAPACITY;
  Toil = 288;
  oilPressure = 0;
  bearingDamage = 0;
  seized = false;

  // ── electrical ──
  soc = 0.92;
  busVolts = 0;
  battAmps = 0;
  starterOn = false;
  starterHeat = 0;
  starterLockout = false;
  starterTorque = 0;
  private starterCurrent = 0;

  // ── propeller ──
  pitch = PITCH_MIN;
  readonly prop: PropResult = { thrust: 0, torque: 0, induced: 0, alpha: 0, stalled: 0 };
  private propOmegaRef = 0;

  // ── environment ──
  amb = atmosphere(0, 15);

  // ── derived / averaged ──
  rpm = 0; // filtered for display
  mapF = 101325;
  brakeTorque = 0;
  frictionTorque = 0;
  /** heat in the fuel that the cylinders take in, and where it goes */
  readonly heat = new HeatTally(['fuel', 'shaft', 'friction', 'walls', 'exhaust', 'unburned']);
  private torqueAcc = 0;
  private torqueAccT = 0;
  running = false;
  private wasRunning = false;
  private runTime = 0;
  crankTime = 0;
  knockLevel = 0;
  overspeedTime = 0;
  private lowOilTime = 0;
  private stallHintCooldown = 0;

  private slowAcc = 0;
  private rng = makeRng(20240611);

  constructor() {
    super();
    for (let i = 0; i < N_CYL; i++) this.cyl.push(new Cylinder());
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.reset();
  }

  // ───────────────────────────── public API ─────────────────────────────

  trigger(id: string): void {
    if (id === 'prime') this.primeStroke();
  }

  setFault(id: string, active: boolean): void {
    if (!(id in this.faults)) return;
    const was = this.faults[id];
    this.faults[id] = active;
    if (active === was) return;
    if (id === 'fouledPlug') this.cyl[2].foul[1] = active ? 1.5 : 0;
    if (id === 'flatBattery') this.soc = active ? 0.04 : 0.92;
    if (id === 'carbIce' && !active) this.carbIce = Math.min(this.carbIce, 0.05);
    if (id === 'oilLeak' && !active) this.oilQty = Math.max(this.oilQty, OIL_CAPACITY);
  }

  reset(): void {
    for (const k of Object.keys(INPUT_DEFAULTS)) {
      // keep the environment the operator has chosen
      if (k === 'airspeed' || k === 'altitude' || k === 'oat' || k === 'humidity' || k === 'warmup') continue;
      this.inputs[k] = INPUT_DEFAULTS[k];
    }
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.amb = this.ambient();
    const T = this.amb.T;
    this.time = 0;
    this.theta = 100 * DEG;
    this.omega = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      const ca = wrap(this.theta - FIRE_RAD[i], FOUR_PI);
      c.V = cylinderVolume(ca);
      c.T = T;
      c.p = this.amb.p;
      c.mAir = (this.amb.p * c.V) / (R_AIR * T);
      c.mFuel = 0;
      c.mBurned = 0;
      c.bfAir = c.bfFuel = c.bfBurned = 0;
      c.burning = false;
      c.burnedThisCycle = false;
      c.flame = 0;
      c.xb = 0;
      c.workAcc = c.imep = 0;
      c.exhH = c.exhM = 0;
      c.egtRaw = T;
      c.qWall = c.qWallAcc = 0;
      c.Th = c.Tegt = c.Tpipe = T;
      c.foul = [0, 0];
      c.damage = 0;
      c.failed = false;
      c.fireRate = 0;
      c.knockHeat = 0;
      c.peakP = c.peakPLast = 0;
      c.trP.fill(this.amb.p);
      c.trT.fill(T);
      c.trFlame.fill(0);
      c.trBurned.fill(0);
      c.trPhi.fill(0);
      c.trIn.fill(0);
      c.trEx.fill(0);
      c.trSpark.fill(0);
      c.trKnock.fill(0);
    }
    this.Tman = T;
    this.manAir = (this.amb.p * V_MAN) / (R_AIR * T);
    this.manFuel = 0;
    this.pMan = this.amb.p;
    this.film = 0;
    this.carbIce = 0;
    this.bowl = 0.4;
    this.tank = TANK_CAPACITY;
    this.fuelPressure = 0;
    this.primerCount = 0;
    this.primerPushes = 0;
    this.primerSprayed = false;
    this.oilQty = OIL_CAPACITY;
    this.Toil = T;
    this.oilPressure = 0;
    this.bearingDamage = 0;
    this.seized = false;
    this.soc = 0.92;
    this.starterOn = false;
    this.starterHeat = 0;
    this.starterLockout = false;
    this.pitch = PITCH_MIN;
    this.prop.thrust = this.prop.torque = this.prop.induced = 0;
    this.rpm = 0;
    this.mapF = this.amb.p;
    this.brakeTorque = 0;
    this.heat.reset();
    this.running = this.wasRunning = false;
    this.runTime = 0;
    this.crankTime = 0;
    this.knockLevel = 0;
    this.airFlow = this.fuelFlow = 0;
    this.phi = 0;
    this.clearEvents();
    this.slowAcc = 0;
    this.slow(0);
  }

  step(dt: number): void {
    let remaining = dt;
    let guard = 0;
    while (remaining > 1e-9 && guard++ < 200000) {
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

  private primeStroke(): void {
    this.primerPushes++;
    this.primerSprayed = false;
    if (this.tank <= 0 || !this.inputs.fuelValve || this.faults.fuelLine) {
      this.msg('warn', 'Primer draws no fuel: check the fuel valve and supply.', 'primer-dry');
      return;
    }
    this.primerCount++;
    this.primerSprayed = true;
    // a little flashes to vapour straight away, the rest wets the intake ports
    const flash = clamp(0.012 + 0.0015 * (this.Tman - 273.15), 0.005, 0.15);
    this.manFuel += PRIMER_STROKE * flash;
    this.film += PRIMER_STROKE * (1 - flash);
    this.tank -= PRIMER_STROKE / 0.72;
    if (this.primerCount === 6 && !this.running) {
      this.msg('warn', 'That is a lot of priming. Too much fuel floods the engine.', 'overprime', 30);
    }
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
    const pMan = (((this.manAir + buffered) * R_AIR + this.manFuel * R_FUEL) * Tman) / V_MAN;
    this.pMan = pMan;

    // flow past the throttle (it can reverse for an instant when the engine kicks back)
    let mThr: number;
    if (amb.p >= pMan) {
      mThr = orifice(amb.p, this.TcarbIn, pMan, this.aInd);
      const lim = (0.5 * (amb.p - pMan) * V_MAN) / (R_AIR * Tman * h);
      if (mThr > lim) mThr = lim;
    } else {
      mThr = -orifice(pMan, Tman, amb.p, this.aInd);
      const lim = (0.5 * (pMan - amb.p) * V_MAN) / (R_AIR * Tman * h);
      if (-mThr > lim) mThr = -lim;
      const frac = clamp((-mThr * h) / Math.max(this.manAir, 1e-9), 0, 0.5);
      this.manFuel *= 1 - frac;
    }
    this.manAir = Math.max(1e-7, this.manAir + mThr * h);
    this.mThrAcc += mThr * h;

    const fuelPerAir = this.manFuel / this.manAir;
    const pExh = this.pExh;
    const octane = this.faults.lowOctane ? 0.33 : 1;
    let torqueGas = 0;
    /** heat for the account of this step, J: in the fuel taken in, set free by the flame, carried off by the gas */
    let qFuel = 0;
    let qFreed = 0;
    let qGas = 0;

    for (let i = 0; i < N_CYL; i++) {
      const c = cyl[i];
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
        if (pMan >= p) {
          let dm = orifice(pMan, Tman, p, Ai) * h;
          const lim = (0.5 * (pMan - p) * Vnew) / (1.36 * R_AIR * Tman);
          if (dm > lim) dm = lim;
          if (dm > 0) {
            const buf = c.bfAir + c.bfFuel + c.bfBurned;
            const fromBuf = dm < buf ? dm : buf;
            if (fromBuf > 0) {
              const f = fromBuf / buf;
              c.mAir += c.bfAir * f;
              c.mFuel += c.bfFuel * f;
              c.mBurned += c.bfBurned * f;
              const k = 1 - f;
              c.bfAir *= k;
              c.bfFuel *= k;
              c.bfBurned *= k;
            }
            let fromMan = dm - fromBuf;
            if (fromMan > 0) {
              let a = fromMan / (1 + fuelPerAir);
              if (a > this.manAir * 0.5) a = this.manAir * 0.5;
              let f = a * fuelPerAir;
              if (f > this.manFuel) f = this.manFuel;
              c.mAir += a;
              c.mFuel += f;
              this.manAir -= a;
              this.manFuel -= f;
              qFuel += f * LHV;
              fromMan = a + f;
            }
            dm = fromBuf + fromMan;
            dE += dm * 1005 * Tman;
            flowIn = dm / h;
          }
        } else {
          let dm = orifice(p, T, pMan, Ai) * h;
          const lim = (0.5 * (p - pMan) * Vnew) / (gam * R * T);
          if (dm > lim) dm = lim;
          if (dm > 0.5 * m) dm = 0.5 * m;
          const f = dm / m;
          c.bfAir += c.mAir * f;
          c.bfFuel += c.mFuel * f;
          c.bfBurned += c.mBurned * f;
          const k = 1 - f;
          c.mAir *= k;
          c.mFuel *= k;
          c.mBurned *= k;
          dE -= dm * cp * T;
          flowIn = -dm / h;
        }
      }

      // ── exhaust valve ──
      let flowEx = 0;
      let le = valveLift(EXHAUST, caDeg);
      if (i === 1 && this.faults.stuckValve && le < 0.004) le = 0.004;
      if (le > 0) {
        const Ae = CD_VALVE * Math.min(Math.PI * EXHAUST.dia * le, PORT_AREA_E);
        const mNow = c.mAir + c.mFuel + c.mBurned;
        if (p >= pExh) {
          let dm = orifice(p, T, pExh, Ae) * h;
          const lim = (0.5 * (p - pExh) * Vnew) / (gam * R * T);
          if (dm > lim) dm = lim;
          if (dm > 0.5 * mNow) dm = 0.5 * mNow;
          const k = 1 - dm / mNow;
          c.mAir *= k;
          c.mFuel *= k;
          c.mBurned *= k;
          dE -= dm * cp * T;
          c.exhH += dm * T;
          c.exhM += dm;
          qGas += dm * heatContent(T, amb.T, xbm);
          this.exhFlowAcc += dm;
          flowEx = dm / h;
        } else {
          const Tex = c.egtRaw > 330 ? c.egtRaw : 330;
          let dm = orifice(pExh, Tex, p, Ae) * h;
          const lim = (0.5 * (pExh - p) * Vnew) / (1.3 * R_AIR * Tex);
          if (dm > lim) dm = lim;
          c.mBurned += dm;
          qGas -= dm * heatContent(Tex, amb.T, 1);
          dE += dm * 1150 * Tex;
          flowEx = -dm / h;
        }
      }

      // ── blow-by past the rings ──
      {
        const aLeak = c.failed ? 6e-5 : A_LEAK * (1 + 30 * c.damage);
        if (p > amb.p) {
          const mNow = c.mAir + c.mFuel + c.mBurned;
          let dm = orifice(p, T, amb.p, aLeak) * h;
          if (dm > 0.3 * mNow) dm = 0.3 * mNow;
          const k = 1 - dm / mNow;
          c.mAir *= k;
          c.mFuel *= k;
          c.mBurned *= k;
          qGas += dm * heatContent(T, amb.T, xbm);
          dE -= dm * cp * T;
        } else {
          const dm = orifice(amb.p, this.Toil, p, aLeak) * h;
          c.mAir += dm;
          dE += dm * 1005 * this.Toil;
        }
      }

      // ── ignition ──
      if (dTheta > 0) {
        const sw = this.inputs.ignition;
        if (sw !== 0) {
          // left magneto: has the impulse coupling, and is the only one live in START
          if ((sw === 2 || sw === 3 || sw === 4) && !this.faults.magLeft) {
            const a = 720 - (rpm < IMPULSE_RPM ? IMPULSE_ADVANCE : SPARK_ADVANCE);
            if (caOldDeg < a && caNewDeg >= a && rpm > 20) this.spark(c, i, 'L', rpm, 1);
          }
          if ((sw === 1 || sw === 3) && !this.faults.magRight) {
            const a = 720 - SPARK_ADVANCE;
            if (caOldDeg < a && caNewDeg >= a) this.spark(c, i, 'R', rpm, smoothstep(110, 300, rpm));
          }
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
          qFreed += c.qTotal * dxb;
          let df = c.fuel0 * dxb;
          if (df > c.mFuel) df = c.mFuel;
          let da = c.airUse0 * dxb;
          if (da > c.mAir) da = c.mAir;
          c.mFuel -= df;
          c.mAir -= da;
          c.mBurned += df + da;
          c.xb = xbNew;
          c.flame = xbNew;
        }
        if (!c.knocked) {
          // autoignition of the unburned end gas (Livengood-Wu integral)
          const Tu = c.Tspark * Math.pow(p / c.pSpark, 0.26);
          const tau = KNOCK_K * 0.01768 * octane * Math.pow(p / 101325, -1.7) * Math.exp(3800 / Tu);
          c.knockInt += h / tau;
          if (c.knockInt >= 1 && c.xb < 0.9) {
            c.knocked = true;
            const intensity = 1 - c.xb;
            // the rest of the charge goes off at once
            c.burnAngle = Math.max(c.burnAngle, 0.93 * c.burnDur);
            c.knockHeat = Math.min(3, c.knockHeat + 2 * intensity + 0.4);
            c.damage += 0.0012 * intensity * (1 + this.knockLevel);
            this.knockLevel = Math.min(4, this.knockLevel + 0.5 * intensity + 0.1);
            // in the bin before this one, as for a spark: a new bin is wiped at the end of this step
            c.trKnock[Math.max(0, c.lastBin)] = 1;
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
        const vp = (Math.abs(rpm) * STROKE) / 30;
        const hc =
          C_HEAT *
          130 *
          Math.pow(Vnew, -0.06) *
          Math.pow(p * 1e-5, 0.8) *
          Math.pow(T, -0.4) *
          Math.pow(vp + 1.4, 0.8) *
          (1 + 1.5 * c.knockHeat);
        const x = pistonTravel(caNew);
        const area = 2 * PISTON_AREA + Math.PI * BORE * (x + 0.012);
        const Tw = c.Th - 30;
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
          c.hadFuelAtSpark = false;
        }
        if (caOldDeg < 540 && caNewDeg >= 540) {
          c.imep = c.workAcc / V_DISP;
          c.workAcc = 0;
          c.peakPLast = c.peakP;
          c.peakP = 0;
        }
      }
    }

    this.heat.add('fuel', qFuel);
    this.heat.add('unburned', qFuel - qFreed);
    this.heat.add('exhaust', qGas);

    // ── crankshaft ──
    this.theta = wrap(thetaOld + dTheta, FOUR_PI);
    if (this.seized) {
      this.omega = 0;
      return;
    }
    let tProp = this.prop.torque;
    if (Math.abs(this.propOmegaRef) > 5) {
      const s = this.omega / this.propOmegaRef;
      tProp *= s * s;
    }
    let tStarter = 0;
    if (this.starterOn && this.omega < STARTER_FREE_SPEED * this.starterSpeedFactor) {
      tStarter = this.starterTorque * (1 - this.omega / (STARTER_FREE_SPEED * this.starterSpeedFactor));
    }
    const net = torqueGas + tStarter - tProp - this.altTorque;
    const tf = this.frictionTorque;
    let w = this.omega;
    if (w !== 0) {
      const wNew = w + ((net - Math.sign(w) * tf) / INERTIA) * h;
      // friction cannot reverse the motion by itself
      w = wNew * w < 0 && Math.abs(net) <= tf * 1.15 ? 0 : wNew;
    } else if (Math.abs(net) > tf * 1.15) {
      w = ((net - Math.sign(net) * tf) / INERTIA) * h;
    }
    this.omega = w;
    this.torqueAcc += (torqueGas - (w !== 0 ? tf : 0)) * h;
    this.torqueAccT += h;
  }

  private starterSpeedFactor = 1;
  private altTorque = 0;

  /** A magneto delivers a spark to one plug of a cylinder. */
  private spark(c: Cylinder, i: number, mag: 'L' | 'R', rpm: number, energy: number): void {
    const plug = plugOfMagneto(mag, i);
    if (c.foul[plug] >= 1) return;
    if (energy < 1 && this.rng() > energy) return;
    const bin = c.lastBin >= 0 ? c.lastBin : 0;
    c.trSpark[(bin + 1) % BINS] |= 1 << plug;
    c.trSpark[bin] |= 1 << plug;

    if (c.burning) {
      // second plug joins a flame that has only just started: two fronts, shorter burn
      if (c.plugsLit === 1 && c.burnAngle < 10 * DEG) {
        c.burnDur /= SINGLE_PLUG;
        c.plugsLit = 2;
      }
      return;
    }
    if (c.burnedThisCycle) return;

    const m = c.mAir + c.mFuel + c.mBurned;
    const phi = c.mFuel / Math.max(c.mAir, 1e-9) / FA_ST;
    const xr = c.mBurned / m;
    c.lastPhi = phi;
    if (phi > 0.3) c.hadFuelAtSpark = true;
    let pIgn = smoothstep(0.56, 0.72, phi) * (1 - smoothstep(1.7, 2.05, phi)) * (1 - smoothstep(0.42, 0.6, xr));
    if (this.iceMelting) pIgn *= 0.8;
    if (pIgn <= 0 || this.rng() >= pIgn) return;

    c.burning = true;
    c.burnedThisCycle = true;
    c.plugsLit = 1;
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
    const fRpm = clamp(Math.pow(Math.max(rpm, 60) / 2700, 0.3), 0.42, 1.12);
    // no two cycles burn alike, least of all a throttled, diluted charge at idle
    const scatter = 1 + (0.05 + 0.55 * xr) * (this.rng() * 2 - 1);
    c.burnDur = BURN_BASE * DEG * fPhi * (1 + 2.6 * xr) * fRpm * SINGLE_PLUG * scatter;
    // a charge heavily diluted with exhaust leaves part of its fuel unburned
    c.qTotal *= 1 - 2.2 * Math.pow(Math.max(0, xr - 0.07), 1.3);
    c.pSpark = c.p;
    c.Tspark = c.T;
  }

  private onExhaustOpens(c: Cylinder, i: number, p: number): void {
    const fired = c.burnedThisCycle;
    c.lastFired = fired;
    c.fireRate += ((fired ? 1 : 0) - c.fireRate) * 0.15;
    this.signal('exhaust', { cyl: i, p: p - this.amb.p, fired: fired ? 1 : 0 });
    if (!fired && c.hadFuelAtSpark === false && c.lastPhi > 0.3) c.hadFuelAtSpark = true;
    // unburned mixture reaching a hot exhaust can light there
    if (!fired && c.lastPhi > 0.7 && c.lastPhi < 2.2 && c.Tpipe > 520 && this.rng() < 0.35) {
      this.signal('afterfire', { cyl: i, strength: clamp(c.lastPhi, 0.5, 1.5) });
      this.msg('info', 'Afterfire: unburned mixture ignited in the hot exhaust.', 'afterfire', 12);
    }
  }

  // ─────────────────────────────── slow loop ───────────────────────────────

  private slow(dt: number): void {
    const inp = this.inputs;
    const amb = (this.amb = this.ambient());
    const TambC = amb.T - 273.15;
    const rpmNow = this.omega * 9.549297;
    const accel = clamp(inp.warmup, 1, 30);

    // ── averaged flows ──
    if (dt > 0) {
      const a = 1 - Math.exp(-dt / 0.04);
      this.airFlow += (this.mThrAcc / dt - this.airFlow) * a;
      this.exhFlow += (this.exhFlowAcc / dt - this.exhFlow) * a;
      this.mThrAcc = 0;
      this.exhFlowAcc = 0;
      this.rpm = approach(this.rpm, rpmNow, dt, 0.06);
      this.mapF = approach(this.mapF, this.pMan, dt, 0.04);
      if (this.torqueAccT > 0) {
        this.brakeTorque = approach(this.brakeTorque, this.torqueAcc / this.torqueAccT, dt, 0.25);
        this.torqueAcc = this.torqueAccT = 0;
      }
    }
    const air = Math.max(0, this.airFlow);

    // ── electrical ──
    const master = inp.master > 0.5;
    const vOc = 11.6 + 1.25 * this.soc;
    const rInt = 0.0075 / (0.2 + 0.8 * this.soc);
    let load = master ? 2 + (inp.fuelPump > 0.5 ? 4 : 0) : 0;
    const wantStart = master && inp.ignition === 4 && !this.starterLockout && !this.seized;
    let starter = wantStart && this.rpm < 550;
    let iStart = 0;
    if (starter) {
      const backEmf = clamp(this.omega / STARTER_FREE_SPEED, -0.5, 1) * 12.8;
      iStart = Math.max(0, (vOc - backEmf) / (rInt + STARTER_R));
      // the solenoid drops out if the battery sags too far
      if (vOc - iStart * rInt < 6.5) {
        starter = false;
        iStart = 0;
        this.msg('alert', 'Battery too weak: the starter solenoid clicks but cannot turn the engine.', 'weak-batt', 6);
      }
    }
    if (starter !== this.starterOn) {
      this.starterOn = starter;
      this.signal(starter ? 'starterOn' : 'starterOff', {});
    }
    this.starterCurrent = iStart;
    this.starterTorque = STARTER_STALL_TORQUE * (iStart > 0 ? vOc / (rInt + STARTER_R) / 405 : 0);
    this.starterSpeedFactor = vOc / 12.8;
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
      if (inp.ignition !== 4) this.crankTime = 0;
    }
    const altOn = master && inp.alternator > 0.5 && this.rpm > 900;
    let battAmps: number; // positive = charging
    if (altOn) {
      const charge = clamp((14.1 - vOc) / 0.045, 0, 55 - load);
      battAmps = charge - iStart;
      this.busVolts = iStart > 0 ? vOc - iStart * rInt : 14.1;
      this.altTorque = ((load + charge) * 14.1) / 0.55 / Math.max(this.omega, 60);
    } else {
      battAmps = -(load + iStart);
      this.busVolts = vOc + battAmps * rInt;
      this.altTorque = 0;
    }
    this.battAmps = battAmps;
    if (!this.faults.flatBattery || battAmps < 0) {
      this.soc = clamp01(this.soc + (battAmps * dt) / (BATTERY_AH * 3600));
    }
    const busLive = master && this.busVolts > 8;

    // ── fuel supply ──
    const supply = this.tank > 0 && inp.fuelValve > 0.5 && !this.faults.fuelLine;
    const pEnginePump = this.rpm > 60 ? Math.min(31e3, (31e3 * this.rpm) / 350) : 0;
    const pBoost = busLive && inp.fuelPump > 0.5 ? 38e3 : 0;
    const pFuelTarget = supply ? Math.max(pEnginePump, pBoost) + (pEnginePump > 0 && pBoost > 0 ? 4e3 : 0) : 0;
    this.fuelPressure = approach(this.fuelPressure, pFuelTarget, dt, pFuelTarget > this.fuelPressure ? 0.35 : 1.2);
    if (this.fuelPressure > 4e3 && this.bowl < 1) {
      const fill = Math.min((1 - this.bowl) * BOWL_CAPACITY, 0.02 * dt);
      this.bowl += fill / BOWL_CAPACITY;
      this.tank -= fill / 0.72;
    }

    // ── carburettor ──
    const thr = clamp01(inp.throttle);
    const Tpipes = (this.cyl[0].Tpipe + this.cyl[1].Tpipe + this.cyl[2].Tpipe + this.cyl[3].Tpipe) / 4;
    const heat = inp.carbHeat > 0.5 ? Math.min(55, 0.14 * Math.max(0, Tpipes - amb.T)) : 0;
    this.TcarbIn = amb.T + heat;
    const rhoIn = amb.p / (R_AIR * this.TcarbIn);
    const aThr = (A_THR_IDLE + (A_THR_MAX - A_THR_IDLE) * (1 - Math.cos((thr * Math.PI) / 2))) * (1 - 0.7 * this.carbIce);
    // carburettor heat takes unfiltered air from around the exhaust, so it also bypasses a blocked filter
    const aFilter = inp.carbHeat > 0.5 ? 2.6e-3 : this.faults.airFilter ? 2.2e-4 : A_FILTER;
    const aIce = A_VENTURI * (1 - 0.93 * this.carbIce) * 3;
    this.aInd = 1 / Math.sqrt(1 / (aThr * aThr) + 1 / (aFilter * aFilter) + 1 / (aIce * aIce));

    // fuel metering
    const mixLever = clamp01(inp.mixture);
    const mixFactor = mixLever < 0.03 ? 0 : 0.36 + 0.64 * Math.pow((mixLever - 0.03) / 0.97, 0.8);
    const bowlFactor = smoothstep(0.02, 0.25, this.bowl);
    const dpThr = Math.max(0, amb.p - this.pMan);
    // main jet: fuel is drawn by the venturi depression, so it follows the airflow; thinner air makes it richer
    const mainOn = smoothstep(0.009, 0.024, air);
    const faMain = (FA_MAIN + FA_POWER * smoothstep(0.7, 0.95, thr)) * Math.sqrt(1.225 / rhoIn);
    const fMain = faMain * air * mainOn;
    // idle jet: drawn by manifold vacuum past the nearly closed throttle plate
    const idleFade = 1 - smoothstep(0.06, 0.26, thr);
    const fIdle = K_IDLE_JET * Math.sqrt(dpThr) * smoothstep(4e3, 3e4, dpThr) * idleFade;
    let fuelRate = (fMain + fIdle) * mixFactor * bowlFactor * (1 + 0.5 * this.carbIce);
    // accelerator pump: a squirt when the throttle is opened
    let squirt = 0;
    const dThr = thr - this.lastThrottle;
    this.lastThrottle = thr;
    if (dThr > 0 && this.bowl > 0.05 && dt > 0) squirt = 0.0009 * dThr * (mixFactor > 0 ? 1 : 0.4);
    let fuelIn = fuelRate * dt + squirt;
    if (fuelIn > this.bowl * BOWL_CAPACITY) fuelIn = this.bowl * BOWL_CAPACITY;
    this.bowl -= fuelIn / BOWL_CAPACITY;
    this.fuelFlowRaw = dt > 0 ? fuelIn / dt : 0;
    this.fuelFlow = approach(this.fuelFlow, this.fuelFlowRaw, dt, 0.25);

    // how much of it evaporates before the cylinders
    const TwallC = TambC + 0.6 * (this.Toil - amb.T);
    const chi = clamp(0.05 + 0.011 * TwallC + 0.35 * smoothstep(0.003, 0.03, air), 0.06, 1);
    this.manFuel += fuelIn * chi;
    this.film += fuelIn * (1 - chi);
    // liquid film evaporates into the passing air
    if (this.film > 0 && dt > 0) {
      const tauT = 14 * Math.exp(-(TwallC - 15) / 35);
      const tau = Math.max(0.15, tauT / (1 + air / 0.004));
      // only the wetted surface evaporates: a deep puddle is no faster than a film
      const wet = Math.min(this.film, 0.006);
      const ev = wet * (1 - Math.exp(-dt / tau));
      this.film -= ev;
      this.manFuel += ev;
    }
    // vapour cannot exceed saturation, and slowly drifts out of a still manifold
    const fuelCap = 0.6 * this.manAir;
    if (this.manFuel > fuelCap) this.manFuel = fuelCap;
    if (air < 1e-4 && dt > 0) this.manFuel *= Math.exp(-dt / 45);
    this.Tman = this.TcarbIn + 0.22 * (this.Toil - this.TcarbIn) - 12 * clamp01(this.fuelFlowRaw / (air * 0.08 + 1e-6)) * (air > 1e-3 ? 1 : 0);

    // ── carburettor icing ──
    this.Tventuri = this.TcarbIn - (air > 1e-3 ? 6 + 17 * (1 - 0.55 * thr) * clamp01(mixFactor * 1.5) : 0);
    const tvC = this.Tventuri - 273.15;
    this.iceMelting = false;
    if (dt > 0) {
      const humid = smoothstep(0.45, 0.85, inp.humidity);
      let rate = 0;
      if (air > 2e-3 && tvC < 0.5 && tvC > -20) rate = (humid / 90) * (1 - 0.5 * thr);
      if (this.faults.carbIce && air > 2e-3 && tvC < 3) rate = Math.max(rate, 1 / 28);
      if (tvC > 3 || air < 5e-4) {
        if (this.carbIce > 0.02 && tvC > 3) this.iceMelting = true;
        rate = tvC > 3 ? -1 / 10 : -1 / 120;
      }
      const before = this.carbIce;
      this.carbIce = clamp(this.carbIce + rate * dt, 0, 0.97);
      if (before < 0.25 && this.carbIce >= 0.25) {
        this.msg('warn', 'Ice is building in the carburettor throat: manifold pressure and power are dropping.', 'ice', 30);
      }
      if (before > 0.03 && this.carbIce <= 0.03 && this.iceMelting) {
        this.msg('good', 'Carburettor ice cleared.', 'ice-clear', 20);
      }
    }

    // ── oil system ──
    if (dt > 0) {
      if (this.faults.oilLeak) this.oilQty = Math.max(0, this.oilQty - 0.16 * dt);
      const ToilC = this.Toil - 273.15;
      const mu = oilViscosity(ToilC);
      const pickup = smoothstep(0.8, 2.4, this.oilQty);
      const rp = Math.max(0, this.rpm);
      const pT = Math.min(OIL_RELIEF * (1 + 0.12 * smoothstep(0.05, 0.5, mu)), 865 * Math.pow(rp, 0.8) * Math.pow(mu / 0.018, 0.45)) * pickup;
      const tauUp = 0.5 + 4 * smoothstep(0.05, 0.6, mu);
      this.oilPressure = approach(this.oilPressure, pT, dt, pT > this.oilPressure ? tauUp : 0.5);

      // bearings need an oil film: without pressure they wear quickly
      if (this.rpm > 500 && this.oilPressure < 0.6e5) {
        this.lowOilTime += dt;
        if (this.lowOilTime > 4) {
          this.bearingDamage += (dt / 25) * (this.rpm / 1500);
          this.msg('alert', 'No oil pressure: the bearings are running dry. Shut down now.', 'oil-dry', 8);
        }
        if (this.bearingDamage >= 1 && !this.seized) {
          this.seized = true;
          this.omega = 0;
          this.msg('alert', 'Engine seized: a bearing welded itself to the crankshaft. Reset the bench to repair.', 'seized', 1e9);
        }
      } else {
        this.lowOilTime = 0;
      }

      // ── friction ──
      const n = Math.abs(this.rpm) / 1000;
      const visc = Math.pow(mu / oilViscosity(90), 0.33);
      const fmep = (80e3 + 7e3 * n + 2.8e3 * n * n) * clamp(visc, 0.8, 1.8) + 40e3 * Math.exp(-Math.abs(this.rpm) / 110);
      this.frictionTorque = ((fmep * V_DISP_TOTAL) / FOUR_PI) * (1 + 8 * this.bearingDamage * this.bearingDamage);

      // ── temperatures ──
      const dth = dt * accel;
      const vCool = 0.42 * inp.airspeed + 1.3 * Math.max(0, this.prop.induced) + 0.6;
      const flowN = Math.pow((amb.rho / 1.225) * (vCool / 30), 0.7);
      let qToOil = 0;
      let qWallSum = 0;
      for (let i = 0; i < N_CYL; i++) {
        const c = this.cyl[i];
        const pw = c.qWallAcc / dt;
        c.qWallAcc = 0;
        c.qWall = approach(c.qWall, pw, dt, 0.25);
        qWallSum += c.qWall;
        // rear cylinders sit in slower air and run hotter
        const hA = (5 + 62 * flowN) * (i >= 2 ? 0.9 : 1);
        const toOil = 9 * (c.Th - this.Toil);
        qToOil += toOil;
        c.Th += ((0.8 * c.qWall - hA * (c.Th - amb.T) - toOil) / 6500) * dth;
        c.knockHeat *= Math.exp(-dt / 0.4);
        // exhaust gas temperature: mass-weighted over the exhaust event, then the probe's lag
        if (c.exhM > 2e-5) {
          c.egtRaw = approach(c.egtRaw, c.exhH / c.exhM, dt, 0.08);
          c.exhH = c.exhM = 0;
        } else if (this.rpm < 100) {
          c.egtRaw = approach(c.egtRaw, c.Th, dt, 6);
        }
        const probe = amb.T + 0.8 * (c.egtRaw - amb.T);
        c.Tegt = approach(c.Tegt, probe, dt, 1.3);
        const pipeTarget = amb.T + (c.Tegt - amb.T) * (0.35 + 0.3 * clamp01(this.exhFlow / 0.12));
        c.Tpipe = approach(c.Tpipe, pipeTarget, dth, 18);
      }
      const pFric = this.frictionTorque * Math.abs(this.omega);
      this.heat.add('shaft', this.brakeTorque * this.omega * dt);
      this.heat.add('friction', pFric * dt);
      this.heat.add('walls', qWallSum * dt);
      this.heat.settle(dt);
      const thermostat = Math.max(0.06, smoothstep(68, 86, ToilC));
      const hACooler = (40 + 270 * flowN) * thermostat + 22;
      this.Toil += ((0.72 * pFric + qToOil + 0.1 * qWallSum - hACooler * (this.Toil - amb.T)) / 28000) * dth;

      // ── spark plug fouling: lead and carbon build up when idling rich and cold ──
      for (let i = 0; i < N_CYL; i++) {
        const c = this.cyl[i];
        for (let k = 0; k < 2; k++) {
          if (this.faults.fouledPlug && i === 2 && k === 1) {
            c.foul[k] = Math.max(c.foul[k], 1.5);
            continue;
          }
          let r = 0;
          if (this.running && this.phi > 1.38 && c.Th < 420) r = (this.phi - 1.38) / 0.3 / 700;
          else if (this.running && c.Th > 430 && this.phi < 1.25) r = -1 / 45;
          const before = c.foul[k];
          c.foul[k] = clamp(before + r * dt, 0, 1.2);
          if (before < 1 && c.foul[k] >= 1) {
            this.msg('warn', `Spark plug fouled in cylinder ${i + 1}. Lean the mixture and run at higher power to burn it clean.`, 'foul', 30);
          }
        }
      }

      // ── detonation ──
      this.knockLevel *= Math.exp(-dt / 1.5);
      if (this.knockLevel > 0.8) {
        this.msg('alert', 'Detonation: the charge is exploding instead of burning. Reduce power, enrich the mixture.', 'knock', 8);
      }
      for (let i = 0; i < N_CYL; i++) {
        const c = this.cyl[i];
        if (!c.failed && c.damage >= 1) {
          c.failed = true;
          this.msg('alert', `Cylinder ${i + 1}: detonation has burned through the piston. Compression lost.`, `fail${i}`, 1e9);
        }
      }
    }

    // ── propeller and governor ──
    if (dt > 0) {
      if (inp.propManual > 0.5) {
        const target = clamp(inp.pitchManual, PITCH_MANUAL_MIN, PITCH_MANUAL_MAX);
        this.pitch = slew(this.pitch, target, 12 * dt);
      } else {
        const target = 1400 + 1300 * clamp01(inp.prop);
        let rate = clamp(0.02 * (this.rpm - target), -5, 6);
        // the governor needs engine oil pressure to push the blades toward coarse pitch
        if (this.oilPressure < 1.2e5) rate = -4;
        let pch = this.pitch + rate * dt;
        if (pch < PITCH_MIN) pch = slew(this.pitch, PITCH_MIN, 12 * dt);
        if (pch > PITCH_MAX) pch = slew(this.pitch, PITCH_MAX, 12 * dt);
        this.pitch = pch;
      }
    }
    propellerAero(this.omega, inp.airspeed, this.pitch * DEG, amb.rho, this.prop.induced, dt, this.prop);
    this.propOmegaRef = this.omega;

    // ── exhaust back pressure ──
    this.pExh = amb.p + 3.6e5 * this.exhFlow * this.exhFlow;

    // ── mixture the cylinders are getting ──
    let phiSum = 0;
    let fr = 0;
    for (let i = 0; i < N_CYL; i++) {
      phiSum += this.cyl[i].lastPhi;
      fr += this.cyl[i].fireRate;
    }
    this.phi = phiSum / N_CYL;
    fr /= N_CYL;

    // ── running state and diagnosis ──
    this.running = this.rpm > 320 && fr > 0.3 && !this.starterOn;
    // primer strokes count toward the next start
    if (this.running) this.primerCount = 0;
    if (dt > 0) this.diagnose(dt, fr);
    this.publish(fr);
  }

  private diagnose(dt: number, fireRate: number): void {
    const inp = this.inputs;
    if (this.running) this.runTime += dt;
    if (this.running && !this.wasRunning && this.runTime < 0.5) {
      this.msg('good', 'Engine running.', 'running', 3);
    }
    if (!this.running && this.wasRunning && this.rpm < 250 && !this.starterOn) {
      let why = 'The load was more than the engine could carry at that speed.';
      if (this.seized) why = 'The engine has seized.';
      else if (inp.ignition === 0) why = 'Both magnetos are switched off, so there is no spark.';
      else if (inp.mixture < 0.05) why = 'Mixture at idle cut-off: the carburettor delivers no fuel. This is the normal way to stop.';
      else if (this.bowl < 0.08) why = 'Fuel starvation: the carburettor float bowl ran dry.';
      else if (this.carbIce > 0.6) why = 'Carburettor ice has choked the induction.';
      else if (this.phi > 1.7) why = 'The mixture became too rich to burn.';
      else if (this.phi < 0.62) why = 'The mixture became too lean to burn.';
      else if (this.faults.magLeft && inp.ignition === 2) why = 'The left magneto is dead and it was the only one selected.';
      else if (this.faults.magRight && inp.ignition === 1) why = 'The right magneto is dead and it was the only one selected.';
      this.msg(inp.mixture < 0.05 ? 'info' : 'warn', `Engine stopped. ${why}`, 'stopped', 2);
      this.runTime = 0;
    }
    if (!this.running && this.rpm < 250) this.runTime = 0;
    this.wasRunning = this.running || (this.wasRunning && this.rpm >= 250);

    // hints while cranking without a start
    if (this.starterOn) {
      this.stallHintCooldown -= dt;
      if (this.crankTime > 3.5 && fireRate < 0.25 && this.stallHintCooldown <= 0) {
        this.stallHintCooldown = 6;
        const c = this.cyl;
        const phi = (c[0].lastPhi + c[1].lastPhi + c[2].lastPhi + c[3].lastPhi) / 4;
        if (this.faults.magLeft) {
          this.msg('warn', 'Cranking with no spark: only the left magneto fires during a start, and it is dead.', 'hint', 5);
        } else if (phi > 1.65) {
          this.msg('warn', 'Flooded: the mixture is too rich to ignite. Mixture to cut-off, throttle wide open, and crank to clear it.', 'hint', 5);
        } else if (phi < 0.6) {
          if (inp.mixture < 0.05) this.msg('warn', 'No fuel: the mixture control is at idle cut-off.', 'hint', 5);
          else if (this.bowl < 0.05) this.msg('warn', 'No fuel: the float bowl is empty. Open the fuel valve and run the boost pump.', 'hint', 5);
          else this.msg('warn', 'Mixture too lean to ignite. A cold engine needs priming: fuel will not evaporate on its own at cranking speed.', 'hint', 5);
        }
      }
    } else {
      this.stallHintCooldown = 0;
    }

    if (this.rpm > 2850) {
      this.overspeedTime += dt;
      if (this.overspeedTime > 1) this.msg('alert', 'Overspeed: above the 2700 rpm limit. Reduce throttle or increase blade pitch.', 'overspeed', 10);
    } else this.overspeedTime = 0;

    if (this.running && this.runTime > 25 && this.oilPressure < 1.2e5 && !this.faults.oilLeak) {
      this.msg('warn', 'Oil pressure is low.', 'oil-low', 20);
    }
    const chtMax = Math.max(this.cyl[0].Th, this.cyl[1].Th, this.cyl[2].Th, this.cyl[3].Th) - 273.15;
    if (chtMax > 250) this.msg('alert', 'Cylinder head temperature above the limit. Enrich the mixture, reduce power or add cooling airflow.', 'cht', 20);
    if (this.Toil - 273.15 > 118) this.msg('alert', 'Oil temperature above the limit.', 'oil-hot', 20);
    if (this.tank <= 0) this.msg('warn', 'The fuel tank is empty.', 'tank', 30);
  }

  private publish(fireRate: number): void {
    const o = this.outputs;
    const c = this.cyl;
    const K = 273.15;
    o.rpm = Math.max(0, this.rpm);
    o.map = this.mapF;
    o.fuelFlow = this.fuelFlow;
    o.fuelPressure = this.fuelPressure;
    o.fuelQty = Math.max(0, this.tank);
    o.bowl = this.bowl;
    o.oilPressure = this.oilPressure;
    o.oilTemp = this.Toil - K;
    o.oilQty = this.oilQty;
    for (let i = 0; i < N_CYL; i++) {
      o[`cht${i + 1}`] = c[i].Th - K;
      o[`egt${i + 1}`] = c[i].Tegt - K;
    }
    o.chtMax = Math.max(o.cht1, o.cht2, o.cht3, o.cht4);
    o.egtMax = Math.max(o.egt1, o.egt2, o.egt3, o.egt4);
    const master = this.inputs.master > 0.5;
    o.volts = master ? Math.max(0, this.busVolts) : 0;
    o.amps = master ? this.battAmps : 0;
    o.battery = this.soc;
    o.thrust = this.prop.thrust;
    o.torque = this.brakeTorque;
    o.power = this.brakeTorque * this.omega;
    o.pitch = this.pitch;
    o.bladeAlpha = this.prop.alpha;
    o.bladeStall = this.prop.stalled;
    const pw = o.power;
    o.propEff = pw > 500 && this.inputs.airspeed > 0.5 ? clamp01((this.prop.thrust * this.inputs.airspeed) / pw) : 0;
    o.slipstream = this.inputs.airspeed + 2 * this.prop.induced;
    o.phi = this.phi;
    // air/fuel ratio of what is burning; 0 when nothing is
    o.afr = this.phi > 0.05 ? 1 / (this.phi * FA_ST) : 0;
    o.carbTemp = this.Tventuri - K;
    o.carbIce = this.carbIce;
    o.airFlow = this.airFlow;
    o.film = this.film;
    o.running = this.running ? 1 : 0;
    o.starter = this.starterOn ? 1 : 0;
    o.starterHeat = this.starterHeat;
    o.fireRate = fireRate;
    o.knock = this.knockLevel;
    o.primerCount = this.primerCount;
    o.airDensity = this.amb.rho;
    o.seized = this.seized ? 1 : 0;
    o.imep = (c[0].imep + c[1].imep + c[2].imep + c[3].imep) / 4;
  }
}

