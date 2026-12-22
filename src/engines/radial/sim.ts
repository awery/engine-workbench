import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import { DEG, TAU, approach, clamp, clamp01, makeRng, slew, smoothstep, wrap } from '../../core/mathx';
import { R_AIR, atmosphere } from '../../core/atmosphere';
import {
  BLOWER_RATIO,
  BOOSTER_ADVANCE,
  BORE,
  DRAIN_SHARE,
  EXHAUST,
  FIRE_ANGLE,
  IMPELLER_R,
  INTAKE,
  LOWER_CYLINDERS,
  N_CYL,
  PISTON_AREA,
  PITCH_MANUAL_MAX,
  PITCH_MANUAL_MIN,
  PITCH_MAX,
  PITCH_MIN,
  PROP_BLADES,
  PROP_RADIUS,
  SPARK_ADVANCE,
  STROKE,
  TDC_OFFSET,
  V_CLEAR,
  V_DISP,
  V_MIN_OF,
  cylinderVolume,
  plugOfMagneto,
  valveLift,
  volumeRate,
} from './params';
import { INPUT_DEFAULTS } from './inputs';
import { gammaOf, orifice } from '../shared/gasdyn';
import { BladeElementPropeller, bladeTwist, type PropResult } from '../shared/propeller';

/**
 * Crank-angle-resolved simulation of a supercharged, carburetted nine-cylinder
 * radial driving a counterweight propeller.
 *
 * The cylinder model is the flat-four's: each cylinder is a single gas zone
 * integrated in steps of about a crank degree, filled and emptied through its
 * valves, burned along a Wiebe curve from its two plugs, cooled by its walls.
 * What is new is what makes a radial:
 *
 * - every piston follows its own path, worked out from the master rod and the
 *   link rods hinged on it, so no two cylinders have quite the same stroke,
 *   compression ratio or top dead centre;
 * - the carburettor feeds a gear-driven impeller that packs the mixture into
 *   the manifold above the pressure of the air outside, and costs power to turn;
 * - oil drains past the rings into the cylinders that hang below the
 *   crankcase while the engine stands. Oil does not compress: enough of it
 *   stops a piston short of the top, and if the crankshaft is driven hard
 *   enough against it, a rod bends. The gas trapped above the oil is part of
 *   the same calculation, so the propeller turned by hand feels the lock
 *   coming before it reaches it.
 *
 * Fuel, oil, electrical and thermal systems run on a slower clock.
 */

/** Resolution of the per-cylinder traces: bins of 2 degrees over the 720 degree cycle. */
export const BINS = 360;

const FOUR_PI = 4 * Math.PI;
const FIRE_RAD = FIRE_ANGLE.map((a) => a * DEG);

// ── gas and fuel ──
const LHV = 43.5e6; // lower heating value of gasoline, J/kg
const FA_ST = 0.0667; // stoichiometric fuel/air ratio
const R_FUEL = 83; // gas constant of fuel vapour
const ETA_COMB = 0.94;

// ── engine constants (tuned against published R-985 figures) ──
const INERTIA = 6.0; // crank, rods, impeller and propeller, kg m2
const V_MAN = 0.012; // blower case diffuser and nine intake pipes, m3
const CD_VALVE = 0.68;
const PORT_AREA_I = 0.82 * (Math.PI / 4) * INTAKE.dia * INTAKE.dia;
const PORT_AREA_E = 0.82 * (Math.PI / 4) * EXHAUST.dia * EXHAUST.dia;
const A_THR_MAX = 4.6e-3; // effective throttle area wide open
const A_THR_IDLE = 1.15e-4; // effective area at the idle stop
const A_FILTER = 1.2e-2;
const A_VENTURI = 4.4e-3;
const A_LEAK = 4.0e-7; // ring blow-by per cylinder
const C_HEAT = 1.5; // multiplier on the Hohenberg heat-transfer correlation
const BURN_BASE = 56; // total burn angle with two plugs at rated speed, deg
const SINGLE_PLUG = 1.55; // one flame front has further to travel
const KNOCK_K = 0.72; // calibration of the autoignition delay (80/87 fuel, lean rating)
/** how much longer a rich charge resists autoignition: the fuel's rich rating, and the cooling of the extra fuel */
const KNOCK_RICH = 1.4;
const K_IDLE_JET = 8.0e-6;
const FA_RICH = 0.0667 * 1.1;
const FA_LEAN = 0.0667 * 0.92;
const FA_POWER = 0.0105; // enrichment valve, AUTO RICH only, above about 30 inHg
const BOWL_CAPACITY = 0.15; // kg of fuel in the float chamber
const PRIMER_STROKE = 0.0016; // kg per stroke
const TANK_CAPACITY = 200; // litres, the bench's day tank
const OIL_CAPACITY = 22; // litres in the oil tank
const OIL_RELIEF = 6.2e5;
const BATTERY_AH = 34;
const STARTER_STALL_TORQUE = 1150; // at the crank, full battery
const STARTER_FREE_SPEED = 14; // rad/s at the crank
const STARTER_R = 0.03;
// ── supercharger ──
const IMP_SLIP = 0.9; // power input factor of the impeller
const IMP_EFF = 0.7; // its isentropic efficiency
const IMP_TIP = BLOWER_RATIO * IMPELLER_R; // tip speed per rad/s of crank
// ── hydraulic lock ──
/** the smallest the gas above a pool of oil can be squeezed: below that, the piston stands on the oil */
const V_GAS_MIN = 2.0e-6;
/** a link rod buckles above this load, about twice the worst a firing stroke puts on it */
const F_BUCKLE = 1.6e5;
/** hand on a propeller blade: torque a mechanic can put on the shaft, N m */
const T_HAND = 380;
const HAND_OMEGA = 1.1; // rad/s, about ten rpm
/** friction a mechanic feels turning a cold engine slowly, N m */
const HAND_FRICTION = 90;
/** oil that settles in a cylinder after the engine has stood a long time, as a share of the clearance volume */
const DRAIN_FULL = 1.3;
const DRAIN_TAU = 80; // hours

const MAX_DTHETA = 1.2 * DEG;
/** blade angles are set and quoted at the 42-inch station; the model takes them at three quarters of the radius */
const STATION_TWIST = bladeTwist(1.0668 / PROP_RADIUS);
const SLOW_DT = 0.002;

/**
 * True if a cylinder's cycle angle went past `at` in a step from `from` to `to`,
 * degrees. `from` lies in [0, 720) and `to` may run past 720; `at` may lie a
 * little outside the cycle (a timing set from a cylinder's own top centre).
 */
function passed(from: number, to: number, at: number): boolean {
  const a = wrap(at, 720);
  return (from < a && to >= a) || to >= a + 720;
}

/** Dynamic viscosity of grade 100 (SAE 50) aviation oil, Pa s. */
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
  /** volume of the gas, m3: what the piston leaves, less any oil lying in the chamber */
  V = 0;
  /** volume between piston and head, m3 */
  Vgeo = 0;
  /** gas constant of the burned gas, which depends on how rich it burned */
  Rb = R_AIR;

  // gas pushed back into the intake port, drawn in again first
  bfAir = 0;
  bfFuel = 0;
  bfBurned = 0;

  // liquid oil in the chamber, m3, and what has happened because of it
  oil = 0;
  /** the rod is bent this much shorter, m */
  bend = 0;
  bent = false;
  /** the piston is standing on oil and cannot rise further */
  locked = false;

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
  /** factor on the autoignition delay for this cycle's mixture strength */
  knockPhi = 1;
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
  'hydraulicLock',
  'magLeft',
  'magRight',
  'hotMag',
  'fouledPlug',
  'pushRod',
  'carbIce',
  'lowOctane',
  'oilLeak',
  'flatBattery',
] as const;

/** Cooling of each head relative to the average, from where it sits in the airflow behind the propeller and the baffles. */
const COOLING = [0.97, 1.0, 1.03, 1.01, 0.98, 0.99, 1.02, 1.04, 0.99];

export class RadialSim implements EngineSim {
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
  manFuel = 0;
  /** pressure in the blower case and intake pipes: the manifold pressure */
  pMan = 101325;
  /** pressure between the throttle and the impeller */
  pPre = 101325;
  Tman = 288;
  /** pressure ratio across the impeller */
  blowerRatio = 1;
  /** temperature rise across the impeller, K */
  blowerRise = 0;
  /** torque the impeller takes from the crankshaft, N m */
  blowerTorque = 0;
  /** liquid fuel on the induction walls, kg */
  film = 0;
  /** effective area of the whole induction path */
  aInd = A_THR_IDLE;
  TcarbIn = 288;
  /** temperature in the venturi, K */
  Tventuri = 288;
  /** temperature of the mixture leaving the carburettor, K */
  Tmix = 288;
  carbIce = 0;
  iceMelting = false;
  private mThrAcc = 0;
  airFlow = 0; // kg/s, averaged
  fuelFlow = 0; // kg/s from the carburettor, averaged
  private fuelFlowRaw = 0;
  /** fuel/air equivalence ratio the cylinders are actually getting (1 = stoichiometric) */
  phi = 0;

  // ── fuel system ──
  bowl = 0.3;
  tank = TANK_CAPACITY;
  fuelPressure = 0;
  /** pressure the hand-operated wobble pump has put in the line, Pa */
  wobblePressure = 0;
  /** primer strokes that sprayed fuel since the engine last ran */
  primerCount = 0;
  /** every push of the primer knob, wet or dry, for the view */
  primerPushes = 0;
  /** the last push of the primer sprayed fuel */
  primerSprayed = false;
  wobbleCount = 0;

  // ── exhaust ──
  pExh = 101325;
  private exhFlowAcc = 0;
  exhFlow = 0;
  /** oil blown out of the exhaust, kg/s equivalent, for the smoke */
  smoke = 0;
  private smokeAcc = 0;

  // ── oil ──
  oilQty = OIL_CAPACITY;
  Toil = 288;
  oilPressure = 0;
  bearingDamage = 0;
  seized = false;
  /** the hours of standing that the oil in the lower cylinders was last set for */
  private standApplied = -1;

  // ── hand turning ──
  /** angle still to be turned by hand, rad */
  handTurn = 0;
  /** revolutions turned by hand since the engine last turned any other way, or its oil was drained */
  handRevs = 0;
  /** the propeller has stopped against something the hand cannot push */
  handBlocked = false;

  // ── electrical ──
  soc = 0.92;
  busVolts = 0;
  battAmps = 0;
  starterOn = false;
  starterHeat = 0;
  starterLockout = false;
  starterTorque = 0;
  boosterOn = false;
  boosterHeat = 0;
  boosterBurnt = false;
  generatorOn = false;

  // ── propeller ──
  pitch = PITCH_MAX;
  readonly prop: PropResult = { thrust: 0, torque: 0, induced: 0, alpha: 0, stalled: 0 };
  private propOmegaRef = 0;
  private propeller = new BladeElementPropeller({ radius: PROP_RADIUS, blades: PROP_BLADES, chordScale: 1.24 });

  // ── environment ──
  amb = atmosphere(0, 15);

  // ── derived / averaged ──
  rpm = 0; // filtered for display
  mapF = 101325;
  brakeTorque = 0;
  frictionTorque = 0;
  private torqueAcc = 0;
  private torqueAccT = 0;
  running = false;
  private wasRunning = false;
  private runTime = 0;
  crankTime = 0;
  knockLevel = 0;
  overspeedTime = 0;
  overboostTime = 0;
  private lowOilTime = 0;
  private stallHintCooldown = 0;
  /** a link rod has been bent by a hydraulic lock since the last reset */
  rodBent = false;
  /** the starter is held against the gas trapped above oil in a cylinder */
  stalledOnOil = false;
  private stallTime = 0;

  private slowAcc = 0;
  private events: SimEvent[] = [];
  private msgTimes = new Map<string, number>();
  private rng = makeRng(19280401);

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

  trigger(id: string): void {
    if (id === 'prime') this.primeStroke();
    else if (id === 'wobble') this.wobbleStroke();
    else if (id === 'pullThrough') this.pullThrough();
    else if (id === 'drainOil') this.drainOil();
  }

  setFault(id: string, active: boolean): void {
    if (!(id in this.faults)) return;
    const was = this.faults[id];
    this.faults[id] = active;
    if (active === was) return;
    if (id === 'fouledPlug') this.cyl[4].foul[plugOfMagneto('L')] = active ? 1.5 : 0;
    if (id === 'flatBattery') this.soc = active ? 0.04 : 0.92;
    if (id === 'carbIce' && !active) this.carbIce = Math.min(this.carbIce, 0.05);
    if (id === 'oilLeak' && !active) this.oilQty = Math.max(this.oilQty, OIL_CAPACITY);
    if (id === 'hydraulicLock') {
      const c = this.cyl[4];
      if (active) c.oil = Math.max(c.oil, 1.45 * V_CLEAR);
      else {
        c.oil = Math.min(c.oil, this.drainProfile(this.inputs.standHours) * DRAIN_SHARE[4]);
        // what stopped the propeller has gone; any oil left that still stops it is found again on the next turn
        for (const k of this.cyl) k.locked = false;
        this.handBlocked = false;
      }
      this.updateGasVolume(c, 4);
    }
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  reset(): void {
    for (const k of Object.keys(INPUT_DEFAULTS)) {
      // keep the environment the operator has chosen
      if (k === 'airspeed' || k === 'altitude' || k === 'oat' || k === 'humidity' || k === 'warmup' || k === 'standHours') continue;
      this.inputs[k] = INPUT_DEFAULTS[k];
    }
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.amb = this.ambient();
    const T = this.amb.T;
    this.time = 0;
    this.running = this.wasRunning = false;
    this.theta = 100 * DEG;
    this.omega = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      c.oil = 0;
      c.bend = 0;
      c.bent = false;
      c.locked = false;
      c.Vgeo = cylinderVolume(i, this.theta);
      c.V = c.Vgeo;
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
    this.standApplied = -1;
    this.applyStanding();
    this.Tman = T;
    this.Tmix = T;
    this.manAir = (this.amb.p * V_MAN) / (R_AIR * T);
    this.manFuel = 0;
    this.pMan = this.pPre = this.amb.p;
    this.blowerRatio = 1;
    this.blowerRise = 0;
    this.blowerTorque = 0;
    this.film = 0;
    this.carbIce = 0;
    this.bowl = 0.3;
    this.tank = TANK_CAPACITY;
    this.fuelPressure = 0;
    this.wobblePressure = 0;
    this.primerCount = 0;
    this.primerPushes = 0;
    this.primerSprayed = false;
    this.wobbleCount = 0;
    this.smoke = this.smokeAcc = 0;
    this.oilQty = OIL_CAPACITY;
    this.Toil = T;
    this.oilPressure = 0;
    this.bearingDamage = 0;
    this.seized = false;
    this.handTurn = 0;
    this.handRevs = 0;
    this.handBlocked = false;
    this.soc = 0.92;
    this.starterOn = false;
    this.starterHeat = 0;
    this.starterLockout = false;
    this.boosterOn = false;
    this.boosterHeat = 0;
    this.boosterBurnt = false;
    this.generatorOn = false;
    this.pitch = PITCH_MAX;
    this.prop.thrust = this.prop.torque = this.prop.induced = 0;
    this.rpm = 0;
    this.mapF = this.amb.p;
    this.brakeTorque = 0;
    this.running = this.wasRunning = false;
    this.runTime = 0;
    this.crankTime = 0;
    this.knockLevel = 0;
    this.overspeedTime = this.overboostTime = 0;
    this.rodBent = false;
    this.stalledOnOil = false;
    this.stallTime = 0;
    this.airFlow = this.fuelFlow = 0;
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
      if (this.handTurn > 0) this.omega = HAND_OMEGA;
      const w = Math.abs(this.omega);
      let h = w > 1e-3 ? MAX_DTHETA / w : 1e-3;
      if (h > 2.5e-4 && (w > 1e-3 || this.starterOn) && this.handTurn <= 0) h = 2.5e-4;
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
      if (d >= 4 * DEG && d < Math.PI) break;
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

  /** Oil that has seeped into a cylinder hanging straight down, after standing this many hours, m3. */
  private drainProfile(hours: number): number {
    return DRAIN_FULL * V_CLEAR * (1 - Math.exp(-Math.max(0, hours) / DRAIN_TAU));
  }

  /** Let the oil settle in the lower cylinders as it would have while the engine stood. */
  private applyStanding(): void {
    const h = this.inputs.standHours;
    if (h === this.standApplied) return;
    // oil only settles in an engine that stands still: a time set while it turns applies once it stops
    if (this.running || Math.abs(this.omega) > 0.5) return;
    this.standApplied = h;
    const full = this.drainProfile(h);
    for (const i of LOWER_CYLINDERS.concat([2, 7])) {
      const c = this.cyl[i];
      c.oil = full * DRAIN_SHARE[i];
      if (i === 4 && this.faults.hydraulicLock) c.oil = Math.max(c.oil, 1.45 * V_CLEAR);
      c.locked = false;
      this.updateGasVolume(c, i);
    }
    this.handRevs = 0;
    this.handBlocked = false;
  }

  /** After the oil or the rod of a cylinder has changed: the gas takes the room that is left. */
  private updateGasVolume(c: Cylinder, i: number): void {
    c.Vgeo = cylinderVolume(i, this.theta) + PISTON_AREA * c.bend;
    const V = Math.max(V_GAS_MIN, c.Vgeo - c.oil);
    if (c.V > 0 && c.mass > 0) {
      // squeezed or let out slowly enough to stay at the wall temperature
      c.p = (c.p * c.V) / V;
    }
    c.V = V;
  }

  private primeStroke(): void {
    this.primerPushes++;
    this.primerSprayed = false;
    if (this.tank <= 0 || !this.inputs.fuelValve || this.fuelPressure < 7e3) {
      this.msg('warn', 'The primer draws no fuel: open the fuel valve and raise the fuel pressure with the wobble pump first.', 'primer-dry');
      return;
    }
    this.primerCount++;
    this.primerSprayed = true;
    // the primer sprays into the blower case through fine jets: some flashes to vapour, the rest wets the walls
    const flash = clamp(0.03 + 0.002 * (this.Tman - 273.15), 0.01, 0.2);
    this.manFuel += PRIMER_STROKE * flash;
    this.film += PRIMER_STROKE * (1 - flash);
    this.tank -= PRIMER_STROKE / 0.72;
    this.fuelPressure *= 0.9;
    this.wobblePressure *= 0.9;
    // a cold engine takes more: fuel hardly evaporates below freezing
    const plenty = Math.round(7 + clamp((5 - (this.Tman - 273.15)) / 6, 0, 6));
    if (this.primerCount === plenty && !this.running) {
      this.msg('warn', 'That is a lot of priming. Too much fuel floods the engine, and liquid fuel can run down into the lower cylinders.', 'overprime', 30);
    }
  }

  private wobbleStroke(): void {
    this.wobbleCount++;
    if (this.tank <= 0 || !this.inputs.fuelValve) {
      this.msg('warn', 'The wobble pump moves no fuel: the fuel valve is shut.', 'wobble-dry');
      return;
    }
    this.wobblePressure = Math.min(4.4e4, this.wobblePressure + 7e3);
  }

  /** A mechanic pulls one blade through, in the direction of rotation: half a turn. */
  private pullThrough(): void {
    if (this.running || Math.abs(this.omega) > 0.5 && this.handTurn <= 0) {
      this.msg('alert', 'Keep clear of the propeller: the engine is turning.', 'hand-running', 4);
      return;
    }
    if (this.inputs.ignition !== 0 || this.faults.hotMag) {
      const why = this.inputs.ignition !== 0 ? 'The magnetos are switched on' : 'A magneto earth lead is broken, so the switch cannot ground it';
      this.msg('alert', `${why}: turning the propeller by hand could fire a cylinder. Treat every propeller as live.`, 'hand-live', 6);
      if (this.inputs.ignition !== 0) return;
    }
    if (this.handBlocked) {
      this.msg('alert', 'The propeller will not go further by hand. Do not force it.', 'hand-blocked', 4);
      return;
    }
    this.handTurn += Math.PI;
  }

  /** Take a spark plug out of each lower cylinder and let the oil run out. */
  private drainOil(): void {
    if (this.running || Math.abs(this.omega) > 0.5) {
      this.msg('warn', 'Stop the engine before taking the plugs out.', 'drain-running', 4);
      return;
    }
    let total = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      if (c.oil <= 0) continue;
      total += c.oil;
      c.oil = 0;
      c.locked = false;
      this.updateGasVolume(c, i);
      // the charge escapes too
      c.mAir = (this.amb.p * c.V) / (R_AIR * c.T);
      c.mFuel = c.mBurned = 0;
      c.p = this.amb.p;
    }
    // the turns before were turns of a wet engine: the check starts again
    this.handRevs = 0;
    this.handBlocked = false;
    if (this.faults.hydraulicLock) this.faults.hydraulicLock = false;
    const ml = total * 1e6;
    this.msg(
      'good',
      ml > 5
        ? `Lower plugs out: ${ml.toFixed(0)} ml of oil ran out of the cylinders. The plugs are cleaned and refitted.`
        : 'Lower plugs out: they were dry. Refitted.',
      'drained',
      2,
    );
  }

  // ─────────────────────────────── fast loop ───────────────────────────────

  private fast(h: number): void {
    const amb = this.amb;
    const thetaOld = this.theta;
    const hand = this.handTurn > 0;
    let dTheta = this.seized ? 0 : this.omega * h;
    const rpm = this.omega * 9.549297;
    const cyl = this.cyl;

    // ── a piston standing on oil stops the crankshaft ──
    if (dTheta > 0) {
      const thetaTry = thetaOld + dTheta;
      for (let i = 0; i < N_CYL; i++) {
        const c = cyl[i];
        if (c.oil <= 0) continue;
        const Vg = cylinderVolume(i, thetaTry) + PISTON_AREA * c.bend;
        if (Vg - c.oil >= V_GAS_MIN) continue;
        // with a valve open, the oil is pushed out through it
        let caDeg = (wrap(thetaTry - FIRE_RAD[i], FOUR_PI) / DEG) % 720;
        if (caDeg < 0) caDeg += 720;
        const le = valveLift(EXHAUST, caDeg);
        const li = this.faults.pushRod && i === 2 ? 0 : valveLift(INTAKE, caDeg);
        if (le > 3e-4 || li > 3e-4) {
          const out = c.oil - (Vg - V_GAS_MIN);
          c.oil -= out;
          if (le > 3e-4) this.smokeAcc += out * 880;
          continue;
        }
        if (this.hitOil(c, i, Vg)) continue; // the rod gave way
        dTheta = 0;
        break;
      }
    }

    // intake manifold pressure (gas pushed back into the ports counts as manifold gas)
    const Tman = this.Tman;
    let buffered = 0;
    for (let i = 0; i < N_CYL; i++) buffered += cyl[i].bfAir + cyl[i].bfFuel + cyl[i].bfBurned;
    const pMan = (((this.manAir + buffered) * R_AIR + this.manFuel * R_FUEL) * Tman) / V_MAN;
    this.pMan = pMan;

    // ── the impeller: a pressure ratio that grows with the square of its speed ──
    const U = Math.abs(this.omega) * IMP_TIP;
    const rise = (IMP_SLIP * U * U) / 1005;
    const PR = Math.pow(1 + (IMP_EFF * rise) / this.Tmix, 3.5);
    this.blowerRatio = PR;
    this.blowerRise = rise;
    const pPre = pMan / PR;
    this.pPre = pPre;

    // flow past the throttle (it can reverse for an instant when the engine kicks back)
    let mThr: number;
    if (amb.p >= pPre) {
      mThr = orifice(amb.p, this.TcarbIn, pPre, this.aInd);
      const lim = (0.5 * (amb.p * PR - pMan) * V_MAN) / (R_AIR * Tman * h);
      if (mThr > lim) mThr = lim;
    } else {
      mThr = -orifice(pPre, this.Tmix, amb.p, this.aInd);
      const lim = (0.5 * (pMan - amb.p * PR) * V_MAN) / (R_AIR * Tman * h);
      if (-mThr > lim) mThr = -lim;
      const frac = clamp((-mThr * h) / Math.max(this.manAir, 1e-9), 0, 0.5);
      this.manFuel *= 1 - frac;
    }
    this.manAir = Math.max(1e-7, this.manAir + mThr * h);
    this.mThrAcc += mThr * h;

    const fuelPerAir = this.manFuel / this.manAir;
    const pExh = this.pExh;
    const octane = this.faults.lowOctane ? 0.38 : 1;
    let torqueGas = 0;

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
      const Vgeo = cylinderVolume(i, thetaOld + dTheta) + PISTON_AREA * c.bend;
      const Vnew = Math.max(V_GAS_MIN, Vgeo - c.oil);
      c.Vgeo = Vgeo;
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
      else torqueGas += (p - amb.p) * volumeRate(i, thetaOld);
      c.V = Vnew;

      const cv = R / (gam - 1);
      const cp = cv + R;
      /** energy added to the gas during this step, J */
      let dE = 0;
      const mcvT = m * cv * T;

      // ── intake valve ──
      let flowIn = 0;
      const li = this.faults.pushRod && i === 2 ? 0 : valveLift(INTAKE, caDeg);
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
      const le = valveLift(EXHAUST, caDeg);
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
          this.exhFlowAcc += dm;
          flowEx = dm / h;
        } else {
          const Tex = c.egtRaw > 330 ? c.egtRaw : 330;
          let dm = orifice(pExh, Tex, p, Ae) * h;
          const lim = (0.5 * (pExh - p) * Vnew) / (1.3 * R_AIR * Tex);
          if (dm > lim) dm = lim;
          c.mBurned += dm;
          dE += dm * 1150 * Tex;
          flowEx = -dm / h;
        }
      }

      // ── blow-by past the rings ──
      {
        const aLeak = c.failed ? 9e-5 : A_LEAK * (1 + 30 * c.damage) * (c.bent ? 4 : 1);
        if (p > amb.p) {
          const mNow = c.mAir + c.mFuel + c.mBurned;
          let dm = orifice(p, T, amb.p, aLeak) * h;
          if (dm > 0.3 * mNow) dm = 0.3 * mNow;
          const k = 1 - dm / mNow;
          c.mAir *= k;
          c.mFuel *= k;
          c.mBurned *= k;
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
        // a broken earth lead leaves the right magneto live whatever the switch says
        const rLive = ((sw === 1 || sw === 3) || this.faults.hotMag) && !this.faults.magRight;
        const lLive = (sw === 2 || sw === 3) && !this.faults.magLeft;
        // both magnetos fire 20 deg before this cylinder's own top centre; they give a usable spark only once they turn briskly
        const energy = smoothstep(90, 330, rpm);
        if (passed(caOldDeg, caNewDeg, 720 - SPARK_ADVANCE + TDC_OFFSET[i])) {
          if (lLive) this.spark(c, i, 'L', rpm, energy);
          if (rLive) this.spark(c, i, 'R', rpm, energy);
        }
        // the booster coil sends a shower of sparks through the left magneto's trailing electrode, late, while starting;
        // in a cylinder whose top centre the link rods put late, that is just after the cycle's nominal end
        if (this.boosterOn && lLive && passed(caOldDeg, caNewDeg, 720 - BOOSTER_ADVANCE + TDC_OFFSET[i])) {
          this.spark(c, i, 'L', rpm, 1);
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
          c.xb = xbNew;
          c.flame = xbNew;
        }
        if (!c.knocked) {
          // autoignition of the unburned end gas (Livengood-Wu integral)
          // the end gas lies against the head and the exhaust valve: a hot head heats it
          const Tu = c.Tspark * Math.pow(p / c.pSpark, 0.26) + 0.2 * Math.max(0, c.Th - 400);
          const tau = KNOCK_K * 0.01768 * octane * c.knockPhi * Math.pow(p / 101325, -1.7) * Math.exp(3800 / Tu);
          c.knockInt += h / tau;
          if (c.knockInt >= 1 && c.xb < 0.97) {
            c.knocked = true;
            const intensity = 1 - c.xb;
            // the rest of the charge goes off at once
            c.burnAngle = Math.max(c.burnAngle, 0.93 * c.burnDur);
            c.knockHeat = Math.min(3, c.knockHeat + 2 * intensity + 0.4);
            c.damage += 0.0012 * intensity * (1 + this.knockLevel);
            this.knockLevel = Math.min(4, this.knockLevel + 0.5 * intensity + 0.1);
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
        const vp = (Math.abs(rpm) * STROKE) / 30;
        const hc =
          C_HEAT *
          130 *
          Math.pow(Vnew, -0.06) *
          Math.pow(p * 1e-5, 0.8) *
          Math.pow(T, -0.4) *
          Math.pow(vp + 1.4, 0.8) *
          (1 + 1.5 * c.knockHeat);
        const x = Math.max(0, (Vgeo - V_CLEAR) / PISTON_AREA);
        const area = PISTON_AREA + 0.02 + Math.PI * BORE * (x + 0.004);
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

      // a link rod buckles under a load far beyond what a firing stroke gives
      if (!hand && c.oil > 0 && (p - amb.p) * PISTON_AREA > F_BUCKLE) this.bendRod(c, i, 'gas');

      // ── traces for the view ──
      const bin = Math.min(BINS - 1, Math.floor(caDeg / 2));
      if (bin !== c.lastBin) {
        c.trSpark[bin] = 0;
        c.trKnock[bin] = 0;
        c.lastBin = bin;
      }
      c.trP[bin] = c.p;
      c.trT[bin] = T;
      c.trFlame[bin] = c.flame;
      c.trBurned[bin] = c.mBurned / m;
      c.trPhi[bin] = c.mFuel / (c.mAir + 1e-9) / FA_ST;
      c.trIn[bin] = flowIn;
      c.trEx[bin] = flowEx;

      // ── once-per-cycle events ──
      if (dTheta > 0) {
        if (caOldDeg < EXHAUST.open && caNewDeg >= EXHAUST.open) this.onExhaustOpens(c, i, p, rpm);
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

    // ── crankshaft ──
    this.theta = wrap(thetaOld + dTheta, FOUR_PI);
    if (this.seized) {
      this.omega = 0;
      this.handTurn = 0;
      return;
    }
    if (hand) {
      // turned by hand: the mechanic feels the compression, and stops at anything harder
      const effort = -torqueGas + HAND_FRICTION;
      this.handTurn -= dTheta;
      this.handRevs += dTheta / TAU;
      if (dTheta === 0 || effort > T_HAND) this.stopHand(effort);
      if (this.handTurn <= 0) {
        this.handTurn = 0;
        this.omega = 0;
      }
      this.torqueAccT += h;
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
    const net = torqueGas + tStarter - tProp - this.genTorque - this.blowerTorque;
    const tf = this.frictionTorque;
    let w = this.omega;
    if (dTheta === 0 && w > 0) {
      // stopped dead against oil
      w = 0;
      this.pushAgainstOil(net);
    } else if (w !== 0) {
      const wNew = w + ((net - Math.sign(w) * tf) / INERTIA) * h;
      // friction cannot reverse the motion by itself
      w = wNew * w < 0 && Math.abs(net) <= tf * 1.15 ? 0 : wNew;
    } else if (Math.abs(net) > tf * 1.15) {
      w = ((net - Math.sign(net) * tf) / INERTIA) * h;
      // a piston on its pool of oil cannot be driven further up
      if (w > 0 && this.anyLocked()) {
        w = 0;
        this.pushAgainstOil(net);
      }
    }
    if (w < 0) for (const c of cyl) c.locked = false;
    this.omega = w;
    this.torqueAcc += (torqueGas - (w !== 0 ? tf : 0)) * h;
    this.torqueAccT += h;
  }

  private starterSpeedFactor = 1;
  private genTorque = 0;

  private anyLocked(): boolean {
    for (const c of this.cyl) if (c.locked) return true;
    return false;
  }

  /**
   * The crankshaft has brought a piston up against oil. If the shaft carries
   * enough energy, or is driven hard enough, the link rod gives way; otherwise
   * everything stops. Returns true if the rod bent.
   */
  private hitOil(c: Cylinder, i: number, Vg: number): boolean {
    void Vg;
    if (this.handTurn > 0) {
      c.locked = true;
      return false;
    }
    const energy = 0.5 * INERTIA * this.omega * this.omega;
    // what the rod, the crank pin and the oil can take elastically before the rod buckles, J
    const elastic = 35;
    if (energy > elastic) {
      this.bendRod(c, i, 'impact');
      // bending the rod takes most of the energy out of the shaft
      const left = Math.max(0, energy - 900);
      this.omega = Math.sqrt((2 * left) / INERTIA);
      return true;
    }
    if (!c.locked) {
      c.locked = true;
      this.signal('lock', { cyl: i });
      this.msg(
        'alert',
        `Hydraulic lock: the piston in cylinder ${i + 1} has come up against oil that has drained into it, and the engine stops dead. Do not force it: take out the lower spark plugs to drain it.`,
        'lock',
        5,
      );
    }
    return false;
  }

  /** Torque driving the crankshaft against a locked piston: if it is great enough, the rod buckles. */
  private pushAgainstOil(net: number): void {
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      if (!c.locked) continue;
      const arm = Math.max(1e-3, Math.abs(volumeRate(i, this.theta)) / PISTON_AREA);
      if (net / arm > F_BUCKLE) this.bendRod(c, i, 'static');
    }
  }

  /** The link rod of cylinder i buckles: shorter now, it lets the piston stop below the oil. */
  private bendRod(c: Cylinder, i: number, how: 'impact' | 'static' | 'gas'): void {
    const Vg = cylinderVolume(i, this.theta) + PISTON_AREA * c.bend;
    const needed = (c.oil + 0.3 * V_CLEAR - Vg) / PISTON_AREA;
    const extra = Math.max(0.004, needed + 0.003);
    c.bend += extra;
    c.bent = true;
    c.locked = false;
    this.rodBent = true;
    this.updateGasVolume(c, i);
    this.signal('rodBent', { cyl: i });
    const rod = i === 0 ? 'master rod' : 'link rod';
    const cause =
      how === 'static'
        ? 'The crankshaft was driven against a cylinder full of oil'
        : 'The crankshaft was turning when the piston met the oil in it';
    this.msg(
      'alert',
      `${cause}: the ${rod} of cylinder ${i + 1} has bent. That cylinder has lost most of its compression; the engine must come off for overhaul. Reset the bench to repair it.`,
      `bent${i}`,
      1e9,
    );
  }

  private stopHand(effort: number): void {
    this.handTurn = 0;
    this.omega = 0;
    this.handBlocked = true;
    let wet = -1;
    let most = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      if (c.oil > most && (c.locked || c.oil > 0.5 * V_MIN_OF[i])) {
        most = c.oil;
        wet = i;
      }
    }
    if (wet >= 0) {
      this.msg(
        'alert',
        `The propeller stops hard after a few degrees: liquid in cylinder ${wet + 1}. That is a hydraulic lock. Do not force it, and never turn it backwards: take out the lower spark plugs and drain the oil.`,
        'hand-lock',
        5,
      );
    } else {
      this.msg('warn', `The propeller will not go any further by hand (it would take ${effort.toFixed(0)} N m).`, 'hand-stiff', 5);
    }
  }

  /** A magneto delivers a spark to one plug of a cylinder. */
  private spark(c: Cylinder, i: number, mag: 'L' | 'R', rpm: number, energy: number): void {
    const plug = plugOfMagneto(mag);
    if (c.foul[plug] >= 1) return;
    if (energy < 1 && this.rng() > energy) return;
    // oil lying in the chamber wets the plugs
    if (c.oil > 0.1 * V_CLEAR && this.rng() < smoothstep(0.1, 0.6, c.oil / V_CLEAR)) return;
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
    c.knockPhi = 1 + KNOCK_RICH * smoothstep(0.95, 1.35, phi);
    c.fuel0 = c.mFuel;
    c.airUse0 = Math.min(c.mAir, c.mFuel / FA_ST);
    if (phi <= 1) c.qTotal = c.mFuel * LHV * ETA_COMB * Math.sqrt(smoothstep(0.5, 0.85, phi));
    else c.qTotal = c.mAir * FA_ST * LHV * ETA_COMB * Math.max(0.6, 1 - 0.11 * (phi - 1));
    // rich products contain more moles per kilogram (CO, H2): higher gas constant, lower temperature
    c.Rb = R_AIR * (1 + 0.3 * clamp(phi - 1, 0, 1));
    const fPhi = phi < 1.12 ? 1 + 3.2 * (1.12 - phi) * (1.12 - phi) : 1 + 1.6 * (phi - 1.12) * (phi - 1.12);
    const fRpm = clamp(Math.pow(Math.max(rpm, 60) / 2300, 0.3), 0.42, 1.12);
    // no two cycles burn alike, least of all a throttled, diluted charge at idle
    const scatter = 1 + (0.05 + 0.55 * xr) * (this.rng() * 2 - 1);
    c.burnDur = BURN_BASE * DEG * fPhi * (1 + 2.6 * xr) * fRpm * SINGLE_PLUG * scatter;
    // a charge heavily diluted with exhaust leaves part of its fuel unburned
    c.qTotal *= 1 - 2.2 * Math.pow(Math.max(0, xr - 0.07), 1.3);
    c.pSpark = c.p;
    c.Tspark = c.T;
  }

  private onExhaustOpens(c: Cylinder, i: number, p: number, rpm: number): void {
    const fired = c.burnedThisCycle;
    c.lastFired = fired;
    c.fireRate += ((fired ? 1 : 0) - c.fireRate) * 0.15;
    this.signal('exhaust', { cyl: i, p: p - this.amb.p, fired: fired ? 1 : 0 });
    if (!fired && c.hadFuelAtSpark === false && c.lastPhi > 0.3) c.hadFuelAtSpark = true;
    // the rush of gas carries some of the oil lying in the chamber out with it, as blue smoke
    if (c.oil > 0 && rpm > 60) {
      const out = c.oil * clamp(0.12 + rpm / 1500, 0, 0.6);
      c.oil -= out;
      this.smokeAcc += out * 880;
      this.updateGasVolume(c, i);
    }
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
    this.applyStanding();

    // ── averaged flows ──
    if (dt > 0) {
      const a = 1 - Math.exp(-dt / 0.04);
      this.airFlow += (this.mThrAcc / dt - this.airFlow) * a;
      this.exhFlow += (this.exhFlowAcc / dt - this.exhFlow) * a;
      this.smoke += (this.smokeAcc / dt - this.smoke) * (1 - Math.exp(-dt / 0.6));
      this.mThrAcc = 0;
      this.exhFlowAcc = 0;
      this.smokeAcc = 0;
      this.rpm = approach(this.rpm, rpmNow, dt, 0.06);
      this.mapF = approach(this.mapF, this.pMan, dt, 0.04);
      if (this.torqueAccT > 0) {
        this.brakeTorque = approach(this.brakeTorque, this.torqueAcc / this.torqueAccT - this.blowerTorque, dt, 0.25);
        this.torqueAcc = this.torqueAccT = 0;
      }
    }
    const air = Math.max(0, this.airFlow);

    // ── electrical: 24 V ──
    const master = inp.master > 0.5;
    const vOc = 23.2 + 2.5 * this.soc;
    const rInt = 0.015 / (0.2 + 0.8 * this.soc);
    // the starter switch: 1 START, 2 START with the booster coil (both spring back to OFF)
    const wantBooster = master && inp.starter > 1.5 && !this.boosterBurnt;
    let load = master ? 3 + (wantBooster ? 2.5 : 0) : 0;
    const wantStart = master && inp.starter > 0.5 && !this.starterLockout && !this.seized;
    let starter = wantStart && this.rpm < 450;
    let iStart = 0;
    if (starter) {
      const backEmf = clamp(this.omega / STARTER_FREE_SPEED, -0.5, 1) * 25.6;
      iStart = Math.max(0, (vOc - backEmf) / (rInt + STARTER_R));
      // the solenoid drops out if the battery sags too far
      if (vOc - iStart * rInt < 13) {
        starter = false;
        iStart = 0;
        this.msg('alert', 'Battery too weak: the starter solenoid clicks but cannot turn the engine.', 'weak-batt', 6);
      }
    }
    if (starter && this.handTurn > 0) this.handTurn = 0;
    if (starter !== this.starterOn) {
      this.starterOn = starter;
      this.signal(starter ? 'starterOn' : 'starterOff', {});
    }
    this.starterTorque = STARTER_STALL_TORQUE * (iStart > 0 ? vOc / (rInt + STARTER_R) / 522 : 0);
    this.starterSpeedFactor = vOc / 25.6;
    if (starter) {
      this.starterHeat += dt / 40;
      this.crankTime += dt;
      if (this.starterHeat > 1) {
        this.starterLockout = true;
        this.msg('alert', 'Starter overheated after 40 s of cranking. Let it cool before trying again.', 'starter-hot', 5);
      }
    } else {
      this.starterHeat = Math.max(0, this.starterHeat - dt / 90);
      if (this.starterLockout && this.starterHeat < 0.5) this.starterLockout = false;
      if (inp.starter < 0.5) this.crankTime = 0;
    }
    // the booster coil is for starting only: left on, it overheats
    // a vibrator coil: it buzzes only while the bus, dragged down by the starter, still holds 16 V
    const booster = wantBooster && vOc - iStart * rInt > 16;
    this.boosterOn = booster;
    if (booster) {
      this.boosterHeat += dt / 60;
      if (this.boosterHeat > 0.5 && this.running) this.msg('warn', 'Release the booster coil: it is only for starting and is not made to run continuously.', 'booster-on', 15);
      if (this.boosterHeat > 1 && !this.boosterBurnt) {
        this.boosterBurnt = true;
        this.boosterOn = false;
        this.msg('alert', 'The booster coil has burned out after a minute switched on. Without it the engine is very hard to start.', 'booster-burnt', 1e9);
      }
    } else this.boosterHeat = Math.max(0, this.boosterHeat - dt / 120);
    const genOn = master && inp.generator > 0.5 && this.rpm > 1400 - (this.generatorOn ? 200 : 0);
    if (genOn !== this.generatorOn && this.running) this.signal(genOn ? 'genIn' : 'genOut', {});
    this.generatorOn = genOn;
    let battAmps: number; // positive = charging
    if (genOn) {
      const charge = clamp((28.3 - vOc) / 0.09, 0, 50 - load);
      battAmps = charge - iStart;
      this.busVolts = iStart > 0 ? vOc - iStart * rInt : 28.3;
      this.genTorque = ((load + charge) * 28.3) / 0.6 / Math.max(this.omega, 100);
    } else {
      battAmps = -(load + iStart);
      this.busVolts = vOc + battAmps * rInt;
      this.genTorque = 0;
    }
    this.battAmps = battAmps;
    if (!this.faults.flatBattery || battAmps < 0) {
      this.soc = clamp01(this.soc + (battAmps * dt) / (BATTERY_AH * 3600));
    }

    // ── fuel supply ──
    const supply = this.tank > 0 && inp.fuelValve > 0.5;
    const pEnginePump = this.rpm > 60 ? Math.min(3.5e4, (3.5e4 * this.rpm) / 500) : 0;
    if (dt > 0) this.wobblePressure *= Math.exp(-dt / 30);
    if (!supply) this.wobblePressure = 0;
    const pFuelTarget = supply ? Math.max(pEnginePump, this.wobblePressure) : 0;
    this.fuelPressure = approach(this.fuelPressure, pFuelTarget, dt, pFuelTarget > this.fuelPressure ? 0.3 : 1.2);
    if (this.fuelPressure > 4e3 && this.bowl < 1) {
      const fill = Math.min((1 - this.bowl) * BOWL_CAPACITY, 0.04 * dt * clamp01(this.fuelPressure / 2e4));
      this.bowl += fill / BOWL_CAPACITY;
      this.tank -= fill / 0.72;
      // filling the float chamber takes the pressure the wobble pump built
      if (this.wobblePressure > pEnginePump) this.wobblePressure = Math.max(0, this.wobblePressure - fill * 3e5);
    }

    // ── carburettor ──
    const thr = clamp01(inp.throttle);
    let TpipeSum = 0;
    for (const c of this.cyl) TpipeSum += c.Tpipe;
    const heat = inp.carbHeat > 0.5 ? Math.min(45, 0.11 * Math.max(0, TpipeSum / N_CYL - amb.T)) : 0;
    this.TcarbIn = amb.T + heat;
    const aThr = (A_THR_IDLE + (A_THR_MAX - A_THR_IDLE) * (1 - Math.cos((thr * Math.PI) / 2))) * (1 - 0.7 * this.carbIce);
    const aFilter = inp.carbHeat > 0.5 ? 8e-3 : A_FILTER;
    const aIce = A_VENTURI * (1 - 0.93 * this.carbIce) * 3;
    this.aInd = 1 / Math.sqrt(1 / (aThr * aThr) + 1 / (aFilter * aFilter) + 1 / (aIce * aIce));

    // fuel metering: an aneroid in the automatic mixture control keeps the ratio as the air thins
    const mix = Math.round(inp.mixture);
    const bowlFactor = smoothstep(0.02, 0.25, this.bowl);
    const dpThr = Math.max(0, amb.p - this.pPre);
    const mainOn = smoothstep(0.02, 0.06, air);
    const mapInHg = this.pMan / 3386.39;
    let faMain = 0;
    if (mix === 2) faMain = FA_RICH + FA_POWER * smoothstep(29, 34, mapInHg);
    else if (mix === 1) faMain = FA_LEAN;
    const fMain = faMain * air * mainOn;
    // idle jet: drawn by the depression past the nearly closed throttle plate
    const idleFade = 1 - smoothstep(0.08, 0.3, thr);
    const fIdle = mix > 0 ? K_IDLE_JET * Math.sqrt(dpThr) * smoothstep(2e3, 2.5e4, dpThr) * idleFade : 0;
    const fuelRate = (fMain + fIdle) * bowlFactor * (1 + 0.5 * this.carbIce);
    let fuelIn = fuelRate * dt;
    if (fuelIn > this.bowl * BOWL_CAPACITY) fuelIn = this.bowl * BOWL_CAPACITY;
    this.bowl -= fuelIn / BOWL_CAPACITY;
    this.fuelFlowRaw = dt > 0 ? fuelIn / dt : 0;
    this.fuelFlow = approach(this.fuelFlow, this.fuelFlowRaw, dt, 0.25);

    // how much of it evaporates before the cylinders: the impeller flings it into a fine mist
    const TwallC = TambC + 0.5 * (this.Toil - amb.T);
    const spin = smoothstep(500, 1600, this.rpm);
    const chi = clamp(0.06 + 0.011 * TwallC + 0.3 * smoothstep(0.01, 0.08, air) + 0.35 * spin, 0.06, 1);
    this.manFuel += fuelIn * chi;
    this.film += fuelIn * (1 - chi);
    // liquid film evaporates into the passing air
    if (this.film > 0 && dt > 0) {
      const tauT = 14 * Math.exp(-(TwallC - 15) / 35);
      const tau = Math.max(0.15, tauT / (1 + air / 0.006) / (1 + 2 * spin));
      const wet = Math.min(this.film, 0.015);
      const ev = wet * (1 - Math.exp(-dt / tau));
      this.film -= ev;
      this.manFuel += ev;
    }
    // vapour cannot exceed saturation, and slowly drifts out of a still manifold
    const fuelCap = 0.6 * this.manAir;
    if (this.manFuel > fuelCap) this.manFuel = fuelCap;
    if (air < 3e-4 && dt > 0) this.manFuel *= Math.exp(-dt / 45);
    // evaporating fuel cools the mixture; the impeller heats it again as it compresses it
    const evapCool = 18 * clamp01(this.fuelFlowRaw / (air * 0.08 + 1e-6)) * (air > 3e-3 ? 1 : 0);
    this.Tmix = this.TcarbIn - evapCool;
    this.Tman = this.Tmix + this.blowerRise + 0.12 * (this.Toil - this.Tmix);

    // ── the impeller's appetite ──
    // Euler work: each kilogram leaves the tip with σU² of energy, so torque = ṁ σ U r
    this.blowerTorque = air * IMP_SLIP * IMP_TIP * IMP_TIP * Math.abs(this.omega) + 1.5e-4 * this.omega * Math.abs(this.omega);

    // ── carburettor icing ──
    this.Tventuri = this.TcarbIn - (air > 3e-3 ? 6 + 17 * (1 - 0.55 * thr) * (mix > 0 ? 1 : 0.3) : 0);
    const tvC = this.Tventuri - 273.15;
    this.iceMelting = false;
    if (dt > 0) {
      const humid = smoothstep(0.45, 0.85, inp.humidity);
      let rate = 0;
      if (air > 6e-3 && tvC < 0.5 && tvC > -20) rate = (humid / 90) * (1 - 0.5 * thr);
      if (this.faults.carbIce && air > 6e-3 && tvC < 3) rate = Math.max(rate, 1 / 28);
      if (tvC > 3 || air < 1.5e-3) {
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

    // ── oil system: dry sump, a tank and a pressure pump ──
    if (dt > 0) {
      if (this.faults.oilLeak) this.oilQty = Math.max(0, this.oilQty - 0.3 * dt);
      const ToilC = this.Toil - 273.15;
      const mu = oilViscosity(ToilC);
      const pickup = smoothstep(1.5, 5, this.oilQty);
      const rp = Math.max(0, this.rpm);
      const pT = Math.min(OIL_RELIEF * (1 + 0.12 * smoothstep(0.05, 0.5, mu)), 2060 * Math.pow(rp, 0.8) * Math.pow(mu / 0.018, 0.4)) * pickup;
      const tauUp = 0.6 + 5 * smoothstep(0.05, 0.6, mu);
      this.oilPressure = approach(this.oilPressure, pT, dt, pT > this.oilPressure ? tauUp : 0.5);

      // bearings need an oil film: without pressure they wear quickly
      if (this.rpm > 400 && this.oilPressure < 1.7e5) {
        this.lowOilTime += dt;
        if (this.lowOilTime > 4) {
          this.bearingDamage += (dt / 25) * (this.rpm / 1300) * (1 - this.oilPressure / 1.7e5);
          this.msg('alert', 'Oil pressure is too low for the bearings: the master rod bearing is running dry. Shut down now.', 'oil-dry', 8);
        }
        if (this.bearingDamage >= 1 && !this.seized) {
          this.seized = true;
          this.omega = 0;
          this.msg('alert', 'Engine seized: the master rod bearing has welded itself to the crank pin. Reset the bench to repair.', 'seized', 1e9);
        }
      } else {
        this.lowOilTime = 0;
      }

      // ── friction ──
      const n = Math.abs(this.rpm) / 1000;
      const visc = Math.pow(mu / oilViscosity(80), 0.33);
      const fmep = (78e3 + 7e3 * n + 3.2e3 * n * n) * clamp(visc, 0.8, 1.9) + 40e3 * Math.exp(-Math.abs(this.rpm) / 90);
      const V_TOTAL = V_DISP * N_CYL;
      this.frictionTorque = ((fmep * V_TOTAL) / FOUR_PI) * (1 + 8 * this.bearingDamage * this.bearingDamage);

      // ── temperatures ──
      const dth = dt * accel;
      // ram air in flight drives the cooling air through the baffles far better than the propeller's wash on the ground
      const vCool = 0.42 * inp.airspeed + 0.55 * Math.max(0, this.prop.induced) + 0.6;
      const cowl = 0.58 + 0.42 * clamp01(inp.cowlFlaps);
      const flowN = Math.pow((amb.rho / 1.225) * (vCool / 30), 0.7) * cowl;
      let qToOil = 0;
      let qWallSum = 0;
      for (let i = 0; i < N_CYL; i++) {
        const c = this.cyl[i];
        const pw = c.qWallAcc / dt;
        c.qWallAcc = 0;
        c.qWall = approach(c.qWall, pw, dt, 0.25);
        qWallSum += c.qWall;
        const hA = (10 + 120 * flowN) * COOLING[i];
        const toOil = 14 * (c.Th - this.Toil);
        qToOil += toOil;
        c.Th += ((0.8 * c.qWall - hA * (c.Th - amb.T) - toOil) / 11000) * dth;
        c.knockHeat *= Math.exp(-dt / 0.4);
        // exhaust gas temperature: mass-weighted over the exhaust event, then the probe's lag
        if (c.exhM > 2e-5) {
          c.egtRaw = approach(c.egtRaw, c.exhH / c.exhM, dt, 0.08);
          c.exhH = c.exhM = 0;
        } else if (this.rpm < 80) {
          c.egtRaw = approach(c.egtRaw, c.Th, dt, 6);
        }
        const probe = amb.T + 0.8 * (c.egtRaw - amb.T);
        c.Tegt = approach(c.Tegt, probe, dt, 1.3);
        const pipeTarget = amb.T + (c.Tegt - amb.T) * (0.35 + 0.3 * clamp01(this.exhFlow / 0.35));
        c.Tpipe = approach(c.Tpipe, pipeTarget, dth, 18);
      }
      const pFric = this.frictionTorque * Math.abs(this.omega);
      const thermostat = Math.max(0.08, smoothstep(50, 75, ToilC));
      const hACooler = (60 + 600 * Math.pow((amb.rho / 1.225) * (vCool / 30), 0.7)) * thermostat + 30;
      this.Toil += ((0.6 * pFric + qToOil + 0.06 * qWallSum - hACooler * (this.Toil - amb.T)) / 60000) * dth;

      // ── spark plug fouling: lead and carbon build up when idling rich and cold ──
      for (let i = 0; i < N_CYL; i++) {
        const c = this.cyl[i];
        for (let k = 0; k < 2; k++) {
          if (this.faults.fouledPlug && i === 4 && k === plugOfMagneto('L')) {
            c.foul[k] = Math.max(c.foul[k], 1.5);
            continue;
          }
          let r = 0;
          if (this.running && this.phi > 1.42 && c.Th < 400) r = (this.phi - 1.42) / 0.3 / 700;
          else if (this.running && c.Th > 420 && this.phi < 1.3) r = -1 / 45;
          const before = c.foul[k];
          c.foul[k] = clamp(before + r * dt, 0, 1.2);
          if (before < 1 && c.foul[k] >= 1) {
            this.msg('warn', `Spark plug fouled in cylinder ${i + 1}. Run up to a higher power to burn it clean.`, 'foul', 30);
          }
        }
      }

      // ── detonation ──
      this.knockLevel *= Math.exp(-dt / 1.5);
      if (this.knockLevel > 0.8) {
        this.msg('alert', 'Detonation: the charge is exploding instead of burning. Reduce manifold pressure and use AUTO RICH.', 'knock', 8);
      }
      for (let i = 0; i < N_CYL; i++) {
        const c = this.cyl[i];
        if (!c.failed && c.damage >= 1) {
          c.failed = true;
          this.msg('alert', `Cylinder ${i + 1}: detonation has burned through the piston. Compression lost.`, `fail${i}`, 1e9);
        }
      }
    }

    // ── propeller: counterweights pull the blades coarse, oil from the governor pushes them fine ──
    if (dt > 0) {
      const cw = 9 * Math.pow(this.rpm / 1000, 2);
      if (inp.propManual > 0.5) {
        const target = clamp(inp.pitchManual, PITCH_MANUAL_MIN, PITCH_MANUAL_MAX);
        this.pitch = slew(this.pitch, target, 12 * dt);
      } else {
        const lever = clamp01(inp.prop);
        const target = 1600 + 700 * clamp01((lever - 0.04) / 0.96);
        let rate: number;
        if (lever < 0.04 || this.oilPressure < 1.4e5) rate = cw;
        else rate = Math.min(cw, clamp(0.02 * (this.rpm - target), -6, 6));
        let pch = this.pitch + rate * dt;
        if (pch < PITCH_MIN) pch = slew(this.pitch, PITCH_MIN, 12 * dt);
        if (pch > PITCH_MAX) pch = slew(this.pitch, PITCH_MAX, 12 * dt);
        this.pitch = pch;
      }
    }
    this.propeller.aero(this.omega, inp.airspeed, this.pitch * DEG - STATION_TWIST, amb.rho, this.prop.induced, dt, this.prop);
    this.propOmegaRef = this.omega;

    // ── exhaust back pressure ──
    this.pExh = amb.p + 5.5e4 * this.exhFlow * this.exhFlow;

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
    this.running = this.rpm > 250 && fr > 0.3 && !this.starterOn;
    // turns by hand count from the last time the engine turned any other way, and so do primer strokes from its last run
    if (this.running || (this.starterOn && Math.abs(this.omega) > 0.5)) {
      this.handRevs = 0;
      this.handBlocked = false;
    }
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
    if (!this.running && this.wasRunning && this.rpm < 200 && !this.starterOn) {
      let why = 'The load was more than the engine could carry at that speed.';
      if (this.seized) why = 'The engine has seized.';
      else if (inp.ignition === 0 && !this.faults.hotMag) why = 'Both magnetos are switched off, so there is no spark.';
      else if (Math.round(inp.mixture) === 0) why = 'Mixture at idle cut-off: the carburettor delivers no fuel. This is the normal way to stop.';
      else if (this.bowl < 0.08) why = 'Fuel starvation: the carburettor float chamber ran dry.';
      else if (this.carbIce > 0.6) why = 'Carburettor ice has choked the induction.';
      else if (this.phi > 1.7) why = 'The mixture became too rich to burn.';
      else if (this.phi < 0.62) why = 'The mixture became too lean to burn.';
      else if (this.faults.magLeft && inp.ignition === 2) why = 'The left magneto is dead and it was the only one selected.';
      else if (this.faults.magRight && inp.ignition === 1) why = 'The right magneto is dead and it was the only one selected.';
      this.msg(Math.round(inp.mixture) === 0 ? 'info' : 'warn', `Engine stopped. ${why}`, 'stopped', 2);
      this.runTime = 0;
    }
    if (!this.running && this.rpm < 200) this.runTime = 0;
    this.wasRunning = this.running || (this.wasRunning && this.rpm >= 200);

    // a starter that cannot turn the engine at all
    if (this.starterOn && this.rpm < 12) this.stallTime += dt;
    else this.stallTime = 0;
    this.stalledOnOil = false;
    if (this.stallTime > 1.2) {
      let wet = -1;
      for (let i = 0; i < N_CYL; i++) if (this.cyl[i].oil > 0.5 * V_MIN_OF[i] && (wet < 0 || this.cyl[i].oil > this.cyl[wet].oil)) wet = i;
      if (wet >= 0) {
        this.stalledOnOil = true;
        this.msg(
          'alert',
          `The starter has stalled: cylinder ${wet + 1} is full of oil and the piston cannot rise. Hydraulic lock. Release the starter before something bends, and drain the lower cylinders.`,
          'lock',
          8,
        );
      } else {
        this.msg('warn', 'The starter is stalled and cannot turn the engine.', 'stall', 8);
      }
    }

    // hints while cranking without a start
    if (this.starterOn) {
      this.stallHintCooldown -= dt;
      if (this.crankTime > 3.5 && fireRate < 0.25 && this.stallHintCooldown <= 0) {
        this.stallHintCooldown = 6;
        let phi = 0;
        for (const c of this.cyl) phi += c.lastPhi;
        phi /= N_CYL;
        if (this.rpm < 25 && (this.anyLocked() || this.stalledOnOil)) {
          // the lock message has said it
        } else if (inp.ignition === 0) {
          this.msg('warn', 'Cranking with the magnetos switched off: there is no spark.', 'hint', 5);
        } else if (!this.boosterOn && (inp.ignition === 2 || inp.ignition === 3)) {
          this.msg('warn', 'Cranking without the booster coil: at this speed the magnetos give too feeble a spark. Crank with the starter at START + BOOST.', 'hint', 5);
        } else if (this.faults.magLeft || inp.ignition === 1) {
          this.msg('warn', 'No starting spark: the booster coil works through the left magneto, which is dead or switched off.', 'hint', 5);
        } else if (phi > 1.65) {
          this.msg('warn', 'Flooded: the mixture is too rich to ignite. Mixture to cut-off, throttle wide open, and turn the engine to clear it.', 'hint', 5);
        } else if (phi < 0.6) {
          if (Math.round(inp.mixture) === 0) this.msg('warn', 'No fuel: the mixture control is at idle cut-off.', 'hint', 5);
          else if (this.bowl < 0.05) this.msg('warn', 'No fuel: the float chamber is empty. Open the fuel valve and work the wobble pump.', 'hint', 5);
          else this.msg('warn', 'Mixture too lean to ignite. A cold engine needs priming: fuel will not evaporate on its own at cranking speed.', 'hint', 5);
        }
      }
    } else {
      this.stallHintCooldown = 0;
    }

    if (this.rpm > 2400) {
      this.overspeedTime += dt;
      if (this.overspeedTime > 1) this.msg('alert', 'Overspeed: above the 2300 rpm limit. Coarsen the pitch or close the throttle.', 'overspeed', 10);
    } else this.overspeedTime = 0;
    const mapInHg = this.mapF / 3386.39;
    if (mapInHg > 37.5) {
      this.overboostTime += dt;
      if (this.overboostTime > 1.5) this.msg('alert', 'Overboost: manifold pressure above the 36.5 inHg take-off limit. On a cold day the supercharger packs in more air than the engine can take: throttle back.', 'overboost', 12);
    } else this.overboostTime = 0;

    if (this.running && this.runTime > 30 && this.oilPressure < 3.4e5 && this.rpm > 1000 && !this.faults.oilLeak) {
      this.msg('warn', 'Oil pressure is low.', 'oil-low', 20);
    }
    let chtMax = 0;
    for (const c of this.cyl) chtMax = Math.max(chtMax, c.Th - 273.15);
    if (chtMax > 260) this.msg('alert', 'Cylinder head temperature above the 260 °C limit. Open the cowl flaps, reduce power, use AUTO RICH.', 'cht', 20);
    else if (chtMax > 232 && this.inputs.airspeed < 10) this.msg('warn', 'Heads above 232 °C on the ground: the engine only gets the propeller wash to cool it. Avoid long running above 1400 rpm on the ground.', 'cht-ground', 30);
    if (this.Toil - 273.15 > 85) this.msg('alert', 'Oil inlet temperature above the 85 °C limit.', 'oil-hot', 20);
    if (this.tank <= 0) this.msg('warn', 'The fuel tank is empty.', 'tank', 30);
  }

  private publish(fireRate: number): void {
    const o = this.outputs;
    const c = this.cyl;
    const K = 273.15;
    o.rpm = Math.max(0, this.rpm);
    o.map = this.mapF;
    o.boost = this.pMan - this.pPre;
    o.blowerRatio = this.blowerRatio;
    o.fuelFlow = this.fuelFlow;
    o.fuelPressure = this.fuelPressure;
    o.fuelQty = Math.max(0, this.tank);
    o.bowl = this.bowl;
    o.oilPressure = this.oilPressure;
    o.oilTemp = this.Toil - K;
    o.oilQty = this.oilQty;
    let chtMax = -K;
    let egtMax = -K;
    let oilMax = 0;
    let imep = 0;
    let locked = 0;
    for (let i = 0; i < N_CYL; i++) {
      o[`cht${i + 1}`] = c[i].Th - K;
      o[`egt${i + 1}`] = c[i].Tegt - K;
      o[`oil${i + 1}`] = c[i].oil * 1000;
      chtMax = Math.max(chtMax, c[i].Th - K);
      egtMax = Math.max(egtMax, c[i].Tegt - K);
      oilMax = Math.max(oilMax, c[i].oil / V_MIN_OF[i]);
      imep += c[i].imep / N_CYL;
      if (c[i].locked) locked = 1;
    }
    o.chtMax = chtMax;
    o.egtMax = egtMax;
    o.imep = imep;
    /** the fullest cylinder's oil, as a share of the room above its piston at top centre: 1 is a lock */
    o.oilInCylinders = oilMax;
    o.locked = locked || this.stalledOnOil || (this.handBlocked && oilMax > 0.5) ? 1 : 0;
    o.rodBent = this.rodBent ? 1 : 0;
    o.handRevs = this.handRevs;
    o.handBlocked = this.handBlocked ? 1 : 0;
    o.turning = this.handTurn > 0 ? 1 : 0;
    o.smoke = this.smoke;
    const master = this.inputs.master > 0.5;
    o.volts = master ? Math.max(0, this.busVolts) : 0;
    o.amps = master ? this.battAmps : 0;
    o.battery = this.soc;
    o.generator = this.generatorOn ? 1 : 0;
    o.booster = this.boosterOn ? 1 : 0;
    o.thrust = this.prop.thrust;
    o.torque = this.brakeTorque;
    o.power = this.brakeTorque * this.omega;
    o.blowerPower = this.blowerTorque * this.omega;
    o.pitch = this.pitch;
    o.bladeAlpha = this.prop.alpha;
    o.bladeStall = this.prop.stalled;
    const pw = o.power;
    o.propEff = pw > 2000 && this.inputs.airspeed > 0.5 ? clamp01((this.prop.thrust * this.inputs.airspeed) / pw) : 0;
    o.slipstream = this.inputs.airspeed + 2 * this.prop.induced;
    o.phi = this.phi;
    // air/fuel ratio of what is burning; 0 when nothing is
    o.afr = this.phi > 0.05 ? 1 / (this.phi * FA_ST) : 0;
    o.carbTemp = this.Tventuri - K;
    o.mixtureTemp = this.Tmix - K;
    o.chargeTemp = this.Tman - K;
    o.carbIce = this.carbIce;
    o.airFlow = this.airFlow;
    o.film = this.film;
    o.running = this.running ? 1 : 0;
    o.starter = this.starterOn ? 1 : 0;
    o.starterHeat = this.starterHeat;
    o.fireRate = fireRate;
    o.knock = this.knockLevel;
    o.primerCount = this.primerCount;
    o.wobbleCount = this.wobbleCount;
    o.airDensity = this.amb.rho;
    /** the outside air pressure, which the manifold gauge reads with the engine stopped */
    o.fieldPressure = this.amb.p;
    o.seized = this.seized ? 1 : 0;
  }
}
