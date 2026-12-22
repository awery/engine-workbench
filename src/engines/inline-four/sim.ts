import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import { DEG, approach, clamp, clamp01, makeRng, smoothstep, wrap } from '../../core/mathx';
import { R_AIR, atmosphere } from '../../core/atmosphere';
import { gammaOf, orifice } from '../shared/gasdyn';
import { Turbocharger } from '../shared/turbo';
import { BOOST_PLATEAU, PR_LIMIT, boostMap, boostShare, camMap, plateFor, railMap, sparkMap } from './ecu';
import { INPUT_DEFAULTS } from './inputs';
import {
  BORE,
  EXHAUST,
  FIRE_ANGLE,
  GEARS,
  IDLE_RPM,
  INTAKE,
  N_CYL,
  PHASER_RANGE,
  PISTON_AREA,
  REDLINE_RPM,
  STROKE,
  V_DISP,
  V_DISP_TOTAL,
  cylinderVolume,
  pistonTravel,
  valveLift,
  volumeRate,
} from './params';

/**
 * Crank-angle-resolved simulation of a turbocharged, direct-injected
 * two-litre inline four, with a clutch between its flywheel and the load.
 *
 * The cylinders are computed like those of the V8: one gas zone each, which
 * the piston compresses and expands, which breathes through valves following
 * the cams, burns along a Wiebe curve and loses heat to its walls. Around them:
 *
 *  - a turbocharger: the exhaust manifold drives the turbine, whose wastegate
 *    the control unit opens and shuts to hold the boost it wants; the
 *    compressor fills a volume of charge pipes and intercooler ahead of the
 *    throttle, and a diverter valve lets that air go round again when the
 *    throttle shuts on it;
 *  - fuel sprayed straight into the cylinders by a cam-driven high-pressure
 *    pump, during the intake stroke: its evaporation cools the charge;
 *  - a phaser that turns the intake camshaft against its sprocket, so that
 *    the valve events move with speed and load;
 *  - a single-plate clutch, and behind it the dynamometer, which can also
 *    behave as a car in one of six gears.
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
/** heat taken from the charge to evaporate a kilogram of petrol, J */
const H_VAP = 3.5e5;

// ── engine constants ──
const J_ENGINE = 0.14; // crankshaft, flywheel and clutch cover, kg m2
const J_DYNO = 0.12; // rotor of the dynamometer, its shaft and the clutch disc
const J_INPUT = 0.012; // ROAD mode: clutch disc and gearbox input shaft on their own
const V_BOOST = 0.0045; // compressor outlet, charge pipes and intercooler, m3
const V_MAN = 0.0032; // intake manifold behind the throttle, m3
const V_EX = 0.0011; // exhaust manifold (cast into the head) and turbine housing, m3
const CD_VALVE = 0.62;
/** two valves of each kind per cylinder */
const PORT_AREA_I = 2 * 0.8 * (Math.PI / 4) * INTAKE.dia * INTAKE.dia;
const PORT_AREA_E = 2 * 0.8 * (Math.PI / 4) * EXHAUST.dia * EXHAUST.dia;
const A_THR_MAX = 1.95e-3; // 54 mm throttle body wide open
const A_IDLE_BASE = 1.4e-5;
const A_IDLE_MIN = 3e-6;
const A_IDLE_MAX = 6.5e-5;
const A_RING = 0.8e-7; // ring blow-by per cylinder
const A_WASTEGATE = 7e-4;
const A_DIVERTER = 3e-4;
const A_BOOST_LEAK = 2.5e-4;
const FILTER_K = 7.5e4; // pressure drop of the air filter, Pa per (kg/s)^2
const COOLER_K = 2.5e5; // of the intercooler and its pipes
const DOWN_K = 6.8e5; // of the catalyst and silencers behind the turbine
/** manifold pressure at which the control unit cuts the fuel whatever it asked for, Pa */
export const BOOST_HARD_LIMIT = 2.9e5;
const C_HEAT = 1.3; // multiplier on the Hohenberg heat-transfer correlation
/**
 * Pressure the moving column of air in an intake runner adds at the valve as it is brought
 * to rest after bottom centre, as a share of the manifold pressure at 6000 rpm. It grows with
 * the square of the speed: what makes a late-closing intake valve pay at high speed.
 */
const RAM_LATE = 0.4;
const BURN_BASE = 64; // total burn angle at rated speed, deg
const KNOCK_K = 1.9; // calibration of the autoignition delay
const IDLE_SPARK = 10; // ignition advance at idle, deg: well short of the best, to leave a reserve
/** the injector sprays during the intake stroke, while the air rushing in can carry the fuel */
export const INJ_ANGLE = 400;
const INJ_RATE = 0.017; // injector flow at 100 bar, kg/s
export const LP_PRESSURE = 5.0e5; // pump in the tank
const TANK_CAPACITY = 55; // litres
export const OIL_CAPACITY = 4.7; // litres
const OIL_RELIEF = 4.8e5;
const BATTERY_AH = 60;
const STARTER_STALL_TORQUE = 230; // at the crank, full battery
const STARTER_FREE_SPEED = 38; // rad/s at the crank
const STARTER_R = 0.013;
export const DYNO_BRAKE_MAX = 400; // N m at full brake load
const DYNO_MAX = 600; // what the dynamometer can absorb
const DYNO_MOTOR = 180; // and the torque with which it can drive the engine
const HOLD_KP = 16;
const HOLD_KI = 120;
/** what the clutch can carry fully engaged, N m */
export const CLUTCH_MAX = 520;
/** time constant of the torsional damper in the clutch disc, s */
const CLUTCH_DAMPER_T = 0.03;
// the car the dynamometer pretends to be in ROAD mode
const CAR_MASS = 1450;
export const WHEEL_R = 0.317;
const CAR_J = CAR_MASS * WHEEL_R * WHEEL_R + 4 * 1.1; // car and wheels, seen at the wheels
const C_RR = 0.011;
const CDA = 0.68;
const FOOT_BRAKE = 12000; // N at full pedal
const GEARBOX_DRAG = 0.8; // N m at the input shaft

const MAX_DTHETA = 1.5 * DEG;
const SLOW_DT = 0.002;

/** The cylinder whose coil dies. */
export const DEAD_COIL_CYL = 2; // cylinder 3

/** Dynamic viscosity of 0W-30 engine oil, Pa s. */
function oilViscosity(Tc: number): number {
  return Math.min(3, 0.0085 * Math.exp((100 - Tc) / 31));
}

/** Engine speed after a step with a friction torque `tf` that can hold the shaft still, but never drive it. */
function spin(w: number, net: number, tf: number, J: number, h: number): number {
  if (w !== 0) {
    const wNew = w + ((net - Math.sign(w) * tf) / J) * h;
    return wNew * w < 0 && Math.abs(net) <= tf * 1.15 ? 0 : wNew;
  }
  if (Math.abs(net) > tf * 1.15) return ((net - Math.sign(net) * tf) / J) * h;
  return 0;
}

/** Rolling resistance and air drag of the car, N. */
function roadLoad(v: number, rho: number): number {
  return C_RR * CAR_MASS * 9.81 * Math.tanh(v / 0.3) + 0.5 * rho * CDA * v * Math.abs(v);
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

  /** fuel delivered by the last injection, kg */
  injected = 0;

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
  /** air that went straight through to the exhaust while both valves were open, kg per cycle */
  scavAcc = 0;
  scavenged = 0;
  /** air trapped at intake closing, kg */
  trapped = 0;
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
  readonly trInject = new Uint8Array(BINS);
  lastBin = -1;

  get mass(): number {
    return this.mAir + this.mFuel + this.mBurned;
  }
}

export { INPUT_DEFAULTS };

export const FAULT_IDS = ['wastegate', 'boostLeak', 'diverter', 'camPhaser', 'deadCoil', 'lowOctane', 'clutch', 'thermostat', 'oilLoss', 'flatBattery'] as const;

/** Environment settings, which a reset of the bench leaves alone. */
const ENVIRONMENT = ['altitude', 'oat', 'warmup'];

export class InlineFourSim implements EngineSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;

  // ── crank and driveline ──
  /** crank angle, rad, 0..4pi (two revolutions = one cycle) */
  theta = 0;
  /** crank speed, rad/s */
  omega = 0;
  /** speed of the driven plate of the clutch: the dynamometer, or the gearbox input in ROAD mode, rad/s */
  omegaD = 0;
  /** the clutch is gripping: engine and load turn together */
  locked = true;
  /** torque the clutch can carry at this moment, N m */
  clutchCap = CLUTCH_MAX;
  /**
   * The torque the locked clutch has to pass, smoothed as the damper springs in
   * the disc smooth it: the peak of each firing pulse is several times the mean,
   * and the springs keep it from breaking the plates loose.
   */
  private clutchDemand = 0;
  /** turning angle of the driven side, for the view, rad */
  phiD = 0;
  /** ROAD mode: the car's speed, m/s, and the gear in mesh (0 neutral) */
  vCar = 0;
  gearEngaged = 0;
  readonly cyl: Cylinder[] = [];

  // ── induction ──
  /** air between the compressor and the throttle */
  boostM = 0;
  Tb = 288;
  pBoost = 101325;
  manAir = 0;
  pMan = 101325;
  Tman = 288;
  /** effective area of the throttle */
  aInd = 1.4e-5;
  /** throttle plate opening, 0..1 of its full area */
  plate = 0;
  /** pressure the tuned intake runners add at the valves, as a fraction of the manifold pressure */
  ram = 0;
  private mafAcc = 0;
  /** air through the air-flow meter ahead of the compressor, kg/s */
  airFlow = 0;
  private leakAcc = 0;
  leakFlow = 0;
  private recircAcc = 0;
  recircFlow = 0;
  filterDrop = 0;
  coolerDrop = 0;
  downDrop = 0;

  // ── turbocharger ──
  readonly turbo = new Turbocharger({
    inertia: 2.2e-5,
    speedDesign: 185000 / 9.549297,
    prDesign: 2.4,
    flowDesign: 0.15,
    etaC: 0.74,
    etaT: 0.68,
    turbineArea: 3.6e-4,
    turbinePr: 2.0,
    turbineT: 1150,
    loss: 250,
    nonReturn: false,
    surgeFlow: 0.32,
    stallBand: 0.04,
  });
  /** wastegate opening, 0 shut .. 1 wide open */
  wastegate = 1;
  private wgCmd = 1;
  private wgI = 0;
  /** diverter valve opening */
  diverter = 0;
  /** what the control unit wants in the charge pipes, absolute Pa */
  boostTarget = 101325;
  /** the most the control unit will ask for at this speed */
  boostMax = 101325;
  overboost = false;
  private overTime = 0;
  private cutHold = 0;
  surgeLevel = 0;
  private surgeHold = 0;
  private wgFlowAcc = 0;
  wgFlow = 0;

  // ── fuel ──
  tank = TANK_CAPACITY;
  /** pressure of the pump in the tank, above ambient, Pa */
  lpPressure = 0;
  /** pressure in the rail above the injectors, above ambient, Pa */
  railPressure = 0;
  railTarget = 45e5;
  pumpOn = false;
  private primeTimer = 0;
  private fuelAcc = 0;
  fuelFlow = 0; // kg/s, averaged

  // ── exhaust ──
  exM = 0;
  exT = 288;
  pEx = 101325;
  private exFlowAcc = 0;
  exFlow = 0;
  private sensF = 0;
  private sensA = 0;
  /** mixture strength the oxygen sensor reports (1 = stoichiometric) */
  phiSensed = 1;
  /** manifold metal and turbine housing */
  Tpipe = 288;
  Tturbine = 288;
  /** exhaust gas temperature probe ahead of the turbine */
  Tegt = 288;
  /** gas leaving the turbine and the wastegate */
  Tdown = 288;
  /** exhaust manifold pressure over the last cycle, by 2-degree bin of crank angle */
  readonly trPex = new Float32Array(BINS);

  // ── engine control unit ──
  ecuOn = false;
  /** commanded ignition advance, deg before TDC */
  sparkAdv = 6;
  knockRetard = 0;
  idleTarget = IDLE_RPM;
  private idleArea = 1.4e-5;
  private idleI = 0;
  private idleSpark = 0;
  /** CALIBRATION ONLY: fixed idle opening, spark advance and cam advance when finite */
  fixedIdleArea = NaN;
  fixedSpark = NaN;
  /** short-term fuel trim, as a fraction */
  stft = 0;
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
  private boostEcu = 101325;
  private boostRate = 0;
  /** air the control unit expects in each cylinder, kg */
  chargeEst = 0;
  /** mixture strength the control unit is aiming for */
  phiCmd = 1;
  /** extra fuel to cool the exhaust at full load */
  egtEnrich = 0;
  /** share of the injected fuel that lands on cold metal and does not evaporate in time */
  wallWet = 0;
  /** intake camshaft advance: commanded and actual, degrees of crank */
  camCmd = 0;
  camPhase = 0;
  fan = false;
  /** speed of the radiator fan, 0..1 */
  fanSpeed = 0;
  mil = false;
  milCode = '';
  private misfireTime: number[] = new Array<number>(N_CYL).fill(0);
  private trimTime = 0;
  private underTime = 0;
  private camTime = 0;
  private coolTime = 0;

  // ── cooling ──
  Tcool = 288;
  thermostat = 0;
  gasket = false;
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

  // ── dynamometer and clutch ──
  /** torque the dynamometer (or the road) is taking, N m at its shaft */
  dynoTorque = 0;
  private dynoAcc = 0;
  private holdI = 0;
  clutchT = 288;
  private slipAcc = 0;
  slipPower = 0;
  /** ROAD mode: time from standstill to 100 km/h */
  sprint = 0;
  private sprintT = -1;
  private lastMode = 0;

  // ── environment ──
  amb = atmosphere(0, 15);

  // ── derived / averaged ──
  rpm = 0; // filtered for display
  rpmD = 0;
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
  private warmTime = 0;

  private slowAcc = 0;
  private events: SimEvent[] = [];
  private msgTimes = new Map<string, number>();
  private rng = makeRng(20261222);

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
    this.omega = this.omegaD = 0;
    this.phiD = 0;
    this.locked = true;
    this.clutchCap = CLUTCH_MAX;
    this.clutchDemand = 0;
    this.vCar = 0;
    this.gearEngaged = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      const ca = wrap(this.theta - FIRE_RAD[i], FOUR_PI);
      c.V = cylinderVolume(ca);
      c.T = T;
      c.p = p;
      c.mAir = (p * c.V) / (R_AIR * T);
      c.mFuel = c.mBurned = c.mBf = 0;
      c.bfAir = c.bfFuel = c.bfBurned = c.bfBf = 0;
      c.injected = 0;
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
      c.scavAcc = c.scavenged = c.trapped = 0;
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
      c.trInject.fill(0);
      this.misfireTime[i] = 0;
    }
    this.Tb = this.Tman = T;
    this.boostM = (p * V_BOOST) / (R_AIR * T);
    this.manAir = (p * V_MAN) / (R_AIR * T);
    this.pBoost = this.boostF = this.boostEcu = p;
    this.pMan = this.mapF = this.mapEcu = p;
    this.mapRate = this.boostRate = 0;
    this.plate = 0;
    this.ram = 0;
    this.airFlow = this.leakFlow = this.recircFlow = this.fuelFlow = 0;
    this.mafAcc = this.leakAcc = this.recircAcc = this.fuelAcc = 0;
    this.filterDrop = this.coolerDrop = this.downDrop = 0;
    this.turbo.reset(T);
    this.wastegate = this.wgCmd = 1;
    this.wgI = 0;
    this.diverter = 0;
    this.boostTarget = p;
    this.overboost = false;
    this.overTime = this.cutHold = 0;
    this.surgeLevel = this.surgeHold = 0;
    this.wgFlow = this.wgFlowAcc = 0;
    this.tank = TANK_CAPACITY;
    this.lpPressure = this.railPressure = 0;
    this.railTarget = 45e5;
    this.pumpOn = false;
    this.primeTimer = 0;
    this.exM = (p * V_EX) / (R_EX * T);
    this.exT = T;
    this.pEx = p;
    this.exFlow = this.exFlowAcc = 0;
    this.sensF = this.sensA = 0;
    this.phiSensed = 1;
    this.Tpipe = this.Tturbine = this.Tegt = this.Tdown = T;
    this.trPex.fill(p);
    this.ecuOn = false;
    this.sparkAdv = 6;
    this.knockRetard = 0;
    this.idleI = 0;
    this.idleSpark = 0;
    this.stft = 0;
    this.closedLoop = this.dfco = this.revLimit = this.clearFlood = false;
    this.dfcoTimer = 0;
    this.rpmEcu = this.rpmRate = 0;
    this.dash = 1;
    this.fuelCut = true;
    this.mafCorr = 1;
    this.chargeEst = 0;
    this.wallWet = 0;
    this.egtEnrich = 0;
    this.camCmd = this.camPhase = 0;
    this.fan = false;
    this.fanSpeed = 0;
    this.mil = false;
    this.milCode = '';
    this.trimTime = this.underTime = this.camTime = this.coolTime = 0;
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
    this.clutchT = T;
    this.slipAcc = this.slipPower = 0;
    this.sprint = 0;
    this.sprintT = -1;
    this.lastMode = 0;
    this.rpm = this.rpmD = 0;
    this.brakeTorque = 0;
    this.running = this.wasRunning = false;
    this.runTime = 0;
    this.crankTime = 0;
    this.knockLevel = 0;
    this.phi = 0;
    this.warmTime = 0;
    this.events = [];
    this.msgTimes.clear();
    this.slowAcc = 0;
    this.slow(0);
  }

  step(dt: number): void {
    let remaining = dt;
    let guard = 0;
    while (remaining > 1e-9 && guard++ < 400000) {
      const w = Math.max(Math.abs(this.omega), Math.abs(this.omegaD) * 0.5);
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
    const tb = this.turbo;

    // ── charge air: compressor, intercooler, throttle, manifold ──
    let Tb = this.Tb;
    const pBoost = (this.boostM * R_AIR * Tb) / V_BOOST;
    this.pBoost = pBoost;
    const Tman = this.Tman;
    let buffered = 0;
    for (let i = 0; i < N_CYL; i++) buffered += cyl[i].bfAir + cyl[i].bfFuel + cyl[i].bfBurned;
    const pMan = ((this.manAir + buffered) * R_AIR * Tman) / V_MAN;
    this.pMan = pMan;
    const p1 = amb.p - this.filterDrop;
    const p4 = amb.p + this.downDrop;
    tb.step(h, p1, amb.T, pBoost + this.coolerDrop, this.pEx, this.exT, p4);
    {
      let mc = tb.flowC * h;
      if (mc >= 0) {
        // the intercooler takes most of the heat of compression out again
        const eff = 0.82 - 0.14 * clamp01(tb.flowC / 0.2);
        const Tin = tb.T2 - eff * (tb.T2 - amb.T - 3);
        Tb = (this.boostM * Tb + mc * Tin) / (this.boostM + mc);
        this.boostM += mc;
      } else {
        if (-mc > 0.2 * this.boostM) mc = -0.2 * this.boostM;
        this.boostM += mc;
      }
      // the air-flow meter sits ahead of the compressor
      this.mafAcc += mc;
      // the diverter valve lets the charge go round again, back to the compressor inlet
      if (this.diverter > 0.01 && pBoost > p1) {
        let md = orifice(pBoost, Tb, p1, A_DIVERTER * this.diverter) * h;
        if (md > 0.2 * this.boostM) md = 0.2 * this.boostM;
        this.boostM -= md;
        this.mafAcc -= md;
        this.recircAcc += md;
      }
      if (this.faults.boostLeak && pBoost > amb.p) {
        let ml = orifice(pBoost, Tb, amb.p, A_BOOST_LEAK) * h;
        if (ml > 0.2 * this.boostM) ml = 0.2 * this.boostM;
        this.boostM -= ml;
        this.leakAcc += ml;
      }
    }
    {
      // the throttle, between the charge pipes and the manifold (the flow can reverse for an instant)
      const vEq = (V_MAN * V_BOOST) / (V_MAN + V_BOOST);
      let mThr: number;
      if (pBoost >= pMan) {
        mThr = orifice(pBoost, Tb, pMan, this.aInd);
        const lim = (0.5 * (pBoost - pMan) * vEq) / (R_AIR * Tman * h);
        if (mThr > lim) mThr = lim;
      } else {
        mThr = -orifice(pMan, Tman, pBoost, this.aInd);
        const lim = Math.min((0.5 * (pMan - pBoost) * vEq) / (R_AIR * Tman * h), (0.5 * this.manAir) / h);
        if (-mThr > lim) mThr = -lim;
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

    const octane = this.faults.lowOctane ? 0.5 : 1;
    const mRef = (pMan * V_DISP) / (R_AIR * Tman);
    /** pressure at the intake valves */
    const pPortM = pMan * (1 + this.ram);
    const vpTerm = Math.pow((Math.abs(rpm) * STROKE) / 30 + 1.4, 0.8);
    const sparkAt = -this.sparkAdv;
    const sparkLive = this.ecuOn && this.busVolts > 7;
    const cam = this.camPhase;
    const lateK = RAM_LATE * (rpm / 6000) * (rpm / 6000) * (rpm > 0 ? 1 : 0);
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

      // ── intake valves ──
      let flowIn = 0;
      const li = valveLift(INTAKE, caDeg, cam);
      if (li > 0) {
        const Ai = CD_VALVE * Math.min(2 * Math.PI * INTAKE.dia * li, PORT_AREA_I);
        // the runner's air keeps coming after bottom centre
        const pPort = caDeg > 530 && caDeg < 710 ? pPortM * (1 + lateK * Math.sin((Math.PI * (caDeg - 530)) / 180)) : pPortM;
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
              c.mAir += a;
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

      // ── exhaust valves ──
      let flowEx = 0;
      const le = valveLift(EXHAUST, caDeg);
      if (le > 0) {
        const Ae = CD_VALVE * Math.min(2 * Math.PI * EXHAUST.dia * le, PORT_AREA_E);
        const mNow = c.mAir + c.mFuel + c.mBurned;
        if (p >= pEx) {
          let dm = orifice(p, T, pEx, Ae) * h;
          const lim = (0.5 * (p - pEx) * Vnew) / (gam * R * T);
          if (dm > lim) dm = lim;
          if (dm > 0.5 * mNow) dm = 0.5 * mNow;
          const f = dm / mNow;
          // what the oxygen sensor will make of it: unburned fuel hardly counts, its oxygen does
          this.sensF += f * (c.mBf + 0.3 * c.mFuel);
          this.sensA += f * (c.mAir + c.mBurned - c.mBf);
          // fresh air blowing straight through while the intake is still open
          if (li > 0) c.scavAcc += f * c.mAir;
          const k = 1 - f;
          c.mAir *= k;
          c.mFuel *= k;
          c.mBurned *= k;
          c.mBf *= k;
          dE -= dm * cp * T;
          c.exhH += dm * T;
          c.exhM += dm;
          exIn += dm;
          exH += dm * T;
          flowEx = dm / h;
        } else {
          // the manifold is at a higher pressure: a neighbour has just blown down into it, or the turbine is holding it up
          const Tex = exT > 330 ? exT : 330;
          let dm = orifice(pEx, Tex, p, Ae) * h;
          const lim = (0.5 * (pEx - p) * Vnew) / (GAMMA_EX * R_EX * Tex);
          if (dm > lim) dm = lim;
          if (dm > 0.2 * this.exM) dm = 0.2 * this.exM;
          c.mBurned += dm;
          c.mBf += dm * BURNED_FUEL;
          dE += dm * 1150 * Tex;
          exBack += dm;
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
        if (caOldDeg < INJ_ANGLE && caNewDeg >= INJ_ANGLE) {
          const vap = this.inject(c, i, rpm);
          // the spray takes its heat of evaporation from the air
          dE += vap * (cv * 330 - H_VAP);
        }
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
          if (c.knockInt >= 1 && c.xb < 0.97) {
            c.knocked = true;
            const intensity = 1 - c.xb;
            c.burnAngle = Math.max(c.burnAngle, 0.93 * c.burnDur);
            c.knockHeat = Math.min(3, c.knockHeat + 2 * intensity + 0.4);
            c.damage += 0.0006 * intensity * (1 + this.knockLevel);
            this.knockLevel = Math.min(4, this.knockLevel + 0.4 * intensity + 0.08);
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
        c.trInject[bin] = 0;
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
        const ivo = INTAKE.open - cam;
        if (caOldDeg < ivo && caNewDeg >= ivo) {
          c.flame = 0;
          c.burning = false;
          c.burnedThisCycle = false;
          c.sparked = false;
        }
        const ivc = INTAKE.close - cam;
        if (caOldDeg < ivc && caNewDeg >= ivc) {
          c.trapped = c.mAir;
          c.scavenged = c.scavAcc;
          c.scavAcc = 0;
        }
        if (caOldDeg < 540 && caNewDeg >= 540) {
          c.imep = c.workAcc / V_DISP;
          c.workAcc = 0;
          c.peakPLast = c.peakP;
          c.peakP = 0;
        }
      }
    }

    // ── exhaust manifold: what came in, what went back, what leaves through the turbine and the wastegate ──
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
        // the pulse has left a depression behind it: gas runs back from the downpipe
        let back = orifice(p4, T0, pEx, aWg + tb.spec.turbineArea) * h;
        const lim = (0.5 * (p4 - pEx) * V_EX) / (GAMMA_EX * R_EX * T0);
        if (back > lim) back = lim;
        out = -back;
      }
      if (out + wg > 0.3 * m0) {
        const k = (0.3 * m0) / (out + wg);
        out *= k;
        wg *= k;
      }
      this.wgFlowAcc += wg;
      const leave = out + wg;
      let m1 = m0 + exIn - exBack - leave;
      if (m1 < 1e-6) m1 = 1e-6;
      let T1 = (m0 * T0 + GAMMA_EX * (exH - exBack * T0 - leave * T0)) / m1;
      if (T1 < 250) T1 = 250;
      else if (T1 > 2400) T1 = 2400;
      this.exM = m1;
      this.exT = T1;
      this.pEx = (m1 * R_EX * T1) / V_EX;
      this.exFlowAcc += exIn;
      let a = (thetaOld / DEG) % 720;
      if (a < 0) a += 720;
      this.trPex[Math.min(BINS - 1, Math.floor(a / 2))] = this.pEx;
    }

    // ── crankshaft, clutch and what lies behind it ──
    this.theta = wrap(thetaOld + dTheta, FOUR_PI);
    const inp = this.inputs;
    const mode = inp.dynoMode;
    let w = this.omega;
    let wd = this.omegaD;
    const roadMode = mode === 3;
    this.brakeF += (clamp01(mode === 1 || roadMode ? inp.brake : 0) - this.brakeF) * (1 - Math.exp(-h / 0.3));

    // the driven side: its inertia and the torque on it (positive drives it forward)
    let Jd = J_DYNO;
    let Td = 0;
    let absorbed = 0;
    const G = roadMode && this.gearEngaged > 0 ? GEARS[this.gearEngaged - 1] : 0;
    if (roadMode) {
      if (G > 0) {
        Jd = J_INPUT + CAR_J / (G * G);
        const v = (wd * WHEEL_R) / G;
        const F = roadLoad(v, amb.rho) + this.brakeF * FOOT_BRAKE * Math.tanh(v / 0.15);
        absorbed = (F * WHEEL_R) / G;
        Td = -absorbed - GEARBOX_DRAG * Math.tanh(wd / 5);
      } else {
        Jd = J_INPUT;
        Td = -GEARBOX_DRAG * Math.tanh(wd / 5);
        // in neutral the car rolls on by itself
        const v = this.vCar;
        if (v > 0) this.vCar = Math.max(0, v - ((roadLoad(v, amb.rho) + this.brakeF * FOOT_BRAKE * Math.tanh(v / 0.15)) / (CAR_MASS + 4 * 1.1 / (WHEEL_R * WHEEL_R))) * h);
      }
    } else {
      // the dynamometer: a brake that takes a set torque, or an electric machine that holds a set
      // speed, absorbing what the engine gives or driving it round when it gives nothing
      if (mode === 1) {
        absorbed = this.brakeF * DYNO_BRAKE_MAX * Math.tanh(Math.max(0, wd) / 6);
      } else if (mode === 2) {
        const err = wd - inp.holdRpm / 9.549297;
        this.holdI = clamp(this.holdI + HOLD_KI * err * h, -DYNO_MOTOR, DYNO_MAX);
        absorbed = clamp(HOLD_KP * err + this.holdI, -DYNO_MOTOR, DYNO_MAX);
      }
      Td = -absorbed - 0.3 * Math.tanh(wd / 5);
    }
    if (mode !== 2) this.holdI = 0;
    this.dynoTorque = absorbed;
    this.dynoAcc += absorbed * h;

    // the engine side, without friction and without the clutch
    let tStarter = 0;
    if (this.starterOn && w < STARTER_FREE_SPEED * this.starterSpeedFactor) {
      tStarter = this.starterTorque * (1 - w / (STARTER_FREE_SPEED * this.starterSpeedFactor));
    }
    const accDrag = this.accTorque * Math.tanh(w / 5);
    const Te = torqueGas + tStarter - accDrag;
    const tf = this.frictionTorque;
    const cap = this.clutchCap;

    if (this.seized) {
      // the engine cannot turn: the clutch slips against it, or holds the load still
      w = 0;
      const tc = cap * Math.sign(wd);
      const wdNew = wd + ((Td - tc) / Jd) * h;
      wd = wdNew * wd < 0 ? 0 : wdNew;
      this.locked = false;
    } else if (this.locked && cap > 0) {
      const J = J_ENGINE + Jd;
      const wNew = spin(w, Te + Td, tf, J, h);
      // the torque the clutch has to pass to keep both sides together
      const tc = (Jd * (wNew - w)) / h - Td;
      this.clutchDemand += (tc - this.clutchDemand) * (1 - Math.exp(-h / CLUTCH_DAMPER_T));
      if (Math.abs(this.clutchDemand) > cap) {
        this.locked = false;
        const sgn = Math.sign(tc);
        w = spin(w, Te - sgn * cap, tf, J_ENGINE, h);
        wd += ((Td + sgn * cap) / Jd) * h;
        this.slipAcc += cap * Math.abs(w - wd) * h;
      } else {
        w = wd = wNew;
      }
    } else {
      const dw = w - wd;
      const tc = cap * (dw > 0 ? 1 : dw < 0 ? -1 : 0);
      this.clutchDemand = tc;
      const wNew = spin(w, Te - tc, tf, J_ENGINE, h);
      const wdNew = wd + ((Td + tc) / Jd) * h;
      this.slipAcc += Math.abs(tc * dw) * h;
      if (cap > 0 && (dw === 0 || (wNew - wdNew) * dw <= 0)) {
        // the speeds have met: the plates grip
        const wl = (J_ENGINE * wNew + Jd * wdNew) / (J_ENGINE + Jd);
        w = wd = wl;
        this.locked = true;
      } else {
        w = wNew;
        wd = wdNew;
        this.locked = false;
      }
    }
    if (roadMode && G > 0 && wd < 0) wd = 0;
    this.omega = w;
    this.omegaD = wd;
    this.phiD = wrap(this.phiD + wd * h, 2 * Math.PI);
    if (roadMode && G > 0) this.vCar = (wd * WHEEL_R) / G;
    this.torqueAcc += (torqueGas - (w !== 0 ? tf : 0) - accDrag) * h;
    this.torqueAccT += h;
  }

  /** The control unit opens an injector: once per cycle, straight into the cylinder. Returns the fuel that evaporates in the charge, kg. */
  private inject(c: Cylinder, i: number, rpm: number): number {
    c.injected = 0;
    if (this.fuelCut || rpm < 40 || this.tank <= 0) return 0;
    const rail = this.railPressure;
    if (rail < 3e5) return 0;
    // the fuel wanted, and what is lost on cold metal on the way
    const want = (this.chargeEst * FA_ST * this.phiCmd * (1 + this.stft)) / (1 - this.wallWet);
    // the pulse is sized for the pressure the rail sensor reads; at high speed it runs out of time
    const window = (300 / 6) / Math.max(rpm, 60);
    const most = INJ_RATE * Math.sqrt(rail / 100e5) * window;
    const d = Math.min(want, most);
    if (d <= 0) return 0;
    c.injected = d;
    const vap = d * (1 - this.wallWet);
    c.mFuel += vap;
    this.tank -= d / FUEL_DENSITY;
    this.fuelAcc += d;
    const bin = c.lastBin >= 0 ? c.lastBin : 0;
    c.trInject[bin] = 1;
    return vap;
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
    c.Rb = R_AIR * (1 + 0.3 * clamp(phi - 1, 0, 1));
    const fPhi = phi < 1.12 ? 1 + 3.2 * (1.12 - phi) * (1.12 - phi) : 1 + 1.6 * (phi - 1.12) * (phi - 1.12);
    // the tumble of a four-valve chamber keeps the flame fast even at low speed
    const fRpm = clamp(Math.pow(Math.max(rpm, 60) / 5500, 0.2), 0.58, 1.1);
    const scatter = 1 + (0.04 + 0.5 * xr) * (this.rng() * 2 - 1);
    c.burnDur = BURN_BASE * DEG * fPhi * (1 + 2.4 * xr) * fRpm * scatter;
    c.qTotal *= 1 - 2.2 * Math.pow(Math.max(0, xr - 0.1), 1.3);
    c.pSpark = c.p;
    c.Tspark = c.T;
  }

  private onExhaustOpens(c: Cylinder, i: number, p: number): void {
    const fired = c.burnedThisCycle;
    c.lastFired = fired;
    c.fireRate += ((fired ? 1 : 0) - c.fireRate) * 0.12;
    this.signal('exhaust', { cyl: i, bank: 0, p: p - this.pEx, fired: fired ? 1 : 0 });
    if (!fired && c.lastPhi > 0.7 && c.lastPhi < 2.2 && this.Tpipe > 620 && this.rng() < 0.3) {
      this.signal('afterfire', { cyl: i, bank: 0, strength: clamp(c.lastPhi, 0.5, 1.5) });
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
    const tb = this.turbo;

    // ── averaged flows ──
    if (dt > 0) {
      const a = 1 - Math.exp(-dt / 0.04);
      this.airFlow += (this.mafAcc / dt - this.airFlow) * a;
      this.leakFlow += (this.leakAcc / dt - this.leakFlow) * a;
      this.recircFlow += (this.recircAcc / dt - this.recircFlow) * a;
      this.fuelFlow += (this.fuelAcc / dt - this.fuelFlow) * (1 - Math.exp(-dt / 0.25));
      this.mafAcc = this.leakAcc = this.recircAcc = this.fuelAcc = 0;
      this.exFlow += (this.exFlowAcc / dt - this.exFlow) * a;
      this.exFlowAcc = 0;
      this.wgFlow += (this.wgFlowAcc / dt - this.wgFlow) * a;
      this.wgFlowAcc = 0;
      this.slipPower = approach(this.slipPower, this.slipAcc / dt, dt, 0.1);
      this.clutchT += (this.slipAcc - 8 * (1 + Math.abs(this.omegaD) / 100) * (this.clutchT - amb.T) * dt) / 3500;
      this.slipAcc = 0;
      this.rpm = approach(this.rpm, rpmNow, dt, 0.05);
      this.rpmD = approach(this.rpmD, this.omegaD * 9.549297, dt, 0.05);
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
    const rInt = 0.0052 / (0.15 + 0.85 * this.soc);
    const mode = inp.dynoMode;
    const roadMode = mode === 3;
    const clutchDown = inp.clutch > 0.85;
    // in a car the starter works only with the clutch pedal down
    const interlock = roadMode && !clutchDown;
    const wantStart = key === 2 && !this.starterLockout && !this.seized && !interlock;
    if (key === 2 && interlock) this.msg('info', 'The starter works only with the clutch pedal pressed: a switch under the pedal stops the car lurching off in gear.', 'interlock', 8);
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
    const load = keyOn ? 5 + (this.pumpOn ? 6 : 0) + (rpm > 100 ? 7 : 0) + 25 * this.fanSpeed : 0.05;
    const altOn = keyOn && rpm > 350;
    this.charging = altOn;
    let battAmps: number;
    let altPower = 0;
    if (altOn) {
      const capacity = 120 * (0.45 + 0.55 * smoothstep(700, 2600, rpm));
      const charge = clamp(2 + 140 * Math.pow(1 - this.soc, 1.2), 0, Math.max(0, capacity - load));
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
    if (live && !this.ecuOn) this.primeTimer = 2;
    this.ecuOn = live;
    if (!live && this.mil) {
      this.mil = false;
      this.milCode = '';
    }

    // ── fuel supply: the pump in the tank, then the cam-driven pump that feeds the rail ──
    if (this.primeTimer > 0) this.primeTimer -= dt;
    const pump = live && this.tank > 0 && (this.primeTimer > 0 || rpm > 30 || this.starterOn);
    if (pump !== this.pumpOn) {
      this.pumpOn = pump;
      this.signal(pump ? 'pumpOn' : 'pumpOff', {});
    }
    if (pump) this.lpPressure = approach(this.lpPressure, LP_PRESSURE, dt, 0.25);
    else this.lpPressure = approach(this.lpPressure, 0.5 * this.lpPressure, dt, 3);
    const loadFrac = clamp(this.mapEcu / 101325, 0, 3);
    this.railTarget = railMap(rpm, loadFrac);
    if (dt > 0) {
      // the high-pressure pump works on every lobe of its cam: it needs the engine turning, and fuel from the tank pump
      const strokes = Math.abs(this.omega) * 9.549297 / 60 * 3;
      const feed = smoothstep(1e5, 3.5e5, this.lpPressure);
      let rail = this.railPressure;
      if (feed > 0 && strokes > 0.5) {
        const target = live ? this.railTarget : 0;
        rail = approach(rail, Math.max(this.lpPressure, target * feed), dt, 0.15 + 4 / strokes);
      }
      // with nothing turning the pump the rail holds its pressure, slowly leaking down to the feed
      if (strokes <= 0.5 || feed <= 0) rail = approach(rail, this.lpPressure, dt, 25);
      if (!live && rail > this.lpPressure) rail = approach(rail, this.lpPressure, dt, 25);
      this.railPressure = Math.max(this.lpPressure, rail);
    }

    // ── engine control unit ──
    const pedal = clamp01(inp.throttle);
    const cold = 1 - smoothstep(5, 70, TcoolC);
    this.idleTarget = IDLE_RPM + 400 * cold;
    if (!live) {
      this.idleArea = 2.0e-5;
      this.idleI = 0;
      this.idleSpark = 0;
      this.dash = 1;
    } else if (rpm < 250 || this.starterOn) {
      this.idleArea = 2.6e-5 * (1 + 0.8 * cold);
      this.idleI = 0.2e-5;
      this.idleSpark = 0;
      this.dash = 1;
    } else if (pedal < 0.02 && dt > 0) {
      // Idle: the control unit finds the throttle opening that suits (slowly, with the integral) and
      // damps what is left with the spark, which is held back at idle so that there is torque in hand.
      const err = this.idleTarget - this.rpmEcu;
      const base = A_IDLE_BASE * (1 + 0.6 * cold);
      const follow = clamp(1 + 0.5 * (this.rpmEcu / this.idleTarget - 1.15), 1, 1.8);
      this.dash = Math.max(follow, this.dash - 0.4 * dt);
      const near = Math.abs(err) < 200 && this.dash < 1.02;
      const hanging = err < -150 && err > -900 && Math.abs(this.rpmRate) < 120 && !this.dfco && this.mapEcu > 0.2 * amb.p;
      if (near || hanging) {
        this.idleI = clamp(this.idleI + (err > 0 ? 1.6e-8 : 1.1e-8) * clamp(err, -250, 250) * dt, -0.6 * base, 4.2e-5);
      }
      const catching = 0.94e-8 * clamp(-this.rpmRate - 60, 0, 900) * smoothstep(this.idleTarget + 400, this.idleTarget + 100, this.rpmEcu);
      const antiStall = 2.8e-8 * Math.max(0, err - 90) + catching;
      this.idleArea = clamp((base + this.idleI) * this.dash + antiStall, A_IDLE_MIN, A_IDLE_MAX);
      const ahead = err - 0.25 * clamp(this.rpmRate, -1200, 1200);
      this.idleSpark = approach(this.idleSpark, clamp(0.28 * ahead, -9, 11), dt, 0.02);
    } else {
      this.idleSpark = approach(this.idleSpark, 0, dt, 0.2);
      this.dash = Math.max(this.dash, clamp(1 + 0.5 * (this.rpmEcu / this.idleTarget - 1.15), 1, 1.8));
    }
    {
      const tuned = 0.04 * Math.exp(-Math.pow((rpm - 4800) / 1800, 2)) - 0.03 * smoothstep(3000, 1200, rpm);
      this.ram = tuned * clamp01((this.mapF / amb.p - 0.3) / 0.6) * smoothstep(400, 900, rpm);
    }
    if (Number.isFinite(this.fixedIdleArea)) this.idleArea = this.fixedIdleArea;
    const plateTarget = live ? plateFor(pedal) : 0;
    this.plate = approach(this.plate, plateTarget, dt, 0.05);
    this.aInd = this.idleArea + (A_THR_MAX - this.idleArea) * this.plate;

    // ── boost: the control unit shuts the wastegate as far as it takes to hold its target ──
    {
      const p1 = amb.p - this.filterDrop;
      const share = live ? boostShare(pedal) : 0;
      const limit = Math.min(boostMap(rpm), PR_LIMIT * p1);
      this.boostMax = Math.max(amb.p, limit + clamp(inp.boostTrim, -0.6, 0.4) * 1e5);
      let target = amb.p + share * (this.boostMax - amb.p);
      // knock takes boost away as well as spark
      target -= 2500 * this.knockRetard * share;
      // a cold engine is spared full boost
      target -= share * 0.35 * cold * (target - amb.p);
      this.boostTarget = Math.max(amb.p, target);
      if (dt > 0) {
        if (share < 0.02 || !this.running) {
          // nothing asked of the turbocharger: the wastegate stands open and the exhaust goes round it
          this.wgCmd = 1;
          this.wgI = 0;
        } else {
          const err = this.boostTarget - this.boostEcu;
          // (aiming at where the pressure will be in a moment, so as to open before it overshoots)
          const ahead = err - 0.3 * this.boostRate;
          const ff = 0.12 + 0.5 * smoothstep(2500, 6500, rpm);
          // the integral only trims near the target: during the spool it would wind itself shut
          // (nor while the wastegate is already against its stop, the way the error would push it)
          const raw = ff - 1.6e-5 * ahead - this.wgI;
          const pinned = (raw <= 0 && err > 0) || (raw >= 1 && err < 0);
          if (Math.abs(err) < 25e3 && !pinned) this.wgI = clamp(this.wgI + 2.5e-5 * err * dt, -0.6, 0.6);
          this.wgCmd = clamp(ff - 1.6e-5 * ahead - this.wgI, 0, 1);
        }
        const wgWant = this.faults.wastegate ? 0 : this.wgCmd;
        this.wastegate = approach(this.wastegate, wgWant, dt, 0.08);
        // the diverter valve opens when the throttle shuts against boost
        const dvWant = !this.faults.diverter && live && this.boostEcu - this.mapEcu > 25e3 && plateTarget < 0.9 ? 1 : 0;
        this.diverter = approach(this.diverter, dvWant, dt, 0.02);
        // overboost: the control unit cuts the fuel until the pressure is back where it belongs
        const over = this.mapEcu > this.boostMax + 40e3 || this.mapEcu > BOOST_HARD_LIMIT;
        this.overTime = over ? this.overTime + dt : 0;
        this.cutHold = Math.max(0, this.cutHold - dt);
        if (this.overTime > 0.2 && !this.overboost) {
          this.overboost = true;
          this.cutHold = 0.4;
          this.signal('boostCut', {});
          this.msg('alert', 'Overboost: the charge pressure is far above what the control unit asked for. It cuts the fuel to protect the engine.', 'overboost', 10);
          this.setMil('P0234', 'turbocharger overboost. The charge pressure is beyond what the wastegate should allow.');
        }
        if (this.overboost && this.cutHold <= 0 && this.mapEcu < Math.min(this.boostMax, BOOST_HARD_LIMIT) + 5e3) this.overboost = false;
        // surge: the compressor is asked for more pressure than it can hold at this flow
        this.surgeHold = Math.max(0, this.surgeHold - dt);
        if (tb.surging) {
          this.surgeLevel = Math.min(1, this.surgeLevel + dt / 0.1);
          if (this.surgeHold <= 0) {
            this.signal('surge', { level: this.surgeLevel });
            this.surgeHold = 0.07;
          }
        } else {
          this.surgeLevel = Math.max(0, this.surgeLevel - dt / 0.4);
        }
      }
    }

    // ── intake camshaft phaser: oil pressure turns the camshaft against its sprocket ──
    {
      const mapCam = camMap(rpm, loadFrac);
      const camMode = inp.camMode;
      this.camCmd = !live || rpm < 400 ? 0 : camMode === 1 ? 0 : camMode === 2 ? 0.8 * PHASER_RANGE : mapCam;
      const able = this.oilPressure > 0.9e5 && !this.faults.camPhaser;
      if (dt > 0) {
        if (able) this.camPhase += clamp(this.camCmd - this.camPhase, -260 * dt, 260 * dt) * (1 - Math.exp(-dt / 0.06));
        else this.camPhase = Math.max(0, this.camPhase - 150 * dt); // back against its stop, where a pin locks it
      }
    }

    // spark advance: from the map, held back at idle, less while the knock sensor complains
    if (dt > 0) this.knockRetard = Math.max(0, this.knockRetard - 0.7 * dt);
    if (rpm < 250 || this.starterOn) {
      this.sparkAdv = 6;
    } else {
      const map = sparkMap(rpm, loadFrac);
      const idling = pedal < 0.02 ? smoothstep(this.idleTarget + 900, this.idleTarget + 300, rpm) : 0;
      const base = map + (IDLE_SPARK + this.idleSpark - map) * idling;
      this.sparkAdv = clamp(base - this.knockRetard - 4 * smoothstep(105, 125, TcoolC) + clamp(inp.sparkTrim, -25, 25), -10, 55);
    }
    if (Number.isFinite(this.fixedSpark)) this.sparkAdv = this.fixedSpark;

    // fuel: how much air each cylinder will get, and how rich to make it
    const veSlope = (0.86 + 0.06 * smoothstep(900, 2600, rpm) - 0.03 * smoothstep(5200, 6500, rpm)) * (1 + this.ram);
    const slow = rpm < 700 ? 3000 + 34 * (700 - Math.max(rpm, 250)) : 3000 * Math.pow(clamp01((1050 - rpm) / 350), 1.6);
    const veP0 = 4000 + 3000 * smoothstep(2600, 900, rpm) + slow;
    const mapAhead = clamp(this.mapEcu + this.mapRate * Math.min(0.2, 62 / Math.max(rpm, 100)), 0.6 * this.mapEcu, Math.max(this.boostEcu, amb.p) * 1.05);
    const chargeRaw = Math.max(0, (veSlope * (mapAhead - veP0) * V_DISP) / (R_AIR * this.Tman));
    if (dt > 0 && rpm > 350) {
      const predicted = (chargeRaw * rpm) / 30;
      // what the meter sees goes partly into filling the charge pipes and the manifold: only the rest reaches the cylinders
      const filling = (V_MAN * this.mapRate + V_BOOST * this.boostRate) / (R_AIR * this.Tman);
      const reaching = Math.max(0, this.airFlow - filling);
      this.mafCorr = approach(this.mafCorr, clamp(reaching / Math.max(predicted, 1e-5), 0.5, 1.6), dt, 0.7);
    } else if (rpm <= 350) {
      this.mafCorr = 1;
    }
    this.chargeEst = chargeRaw * this.mafCorr;
    // full load: extra fuel keeps the exhaust cool enough for the turbine, more of it the hotter the gas runs
    const egtC = this.Tegt - K;
    if (dt > 0) this.egtEnrich = approach(this.egtEnrich, clamp((egtC - 900) / 500, 0, 0.2) * smoothstep(1.2, 1.5, loadFrac), dt, 0.5);
    const enrich = 0.08 * smoothstep(1.4, 2.0, loadFrac) * smoothstep(3200, 5500, rpm) + this.egtEnrich;
    const power = enrich > 0.02;
    this.phiCmd = 1 + enrich;
    // fuel sprayed onto cold metal (and, while cranking, poorly atomised at low rail pressure) is lost
    this.wallWet = 0.25 * (1 - smoothstep(0, 75, TcoolC)) + 0.25 * (1 - smoothstep(5e5, 35e5, this.railPressure));

    // cuts: over-run, the rev limiter, a flooded engine being cleared, overboost
    if (dt > 0) {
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
    this.fuelCut = !live || this.dfco || this.revLimit || this.clearFlood || this.overboost;

    // ── oxygen sensor and fuel trim ──
    if (dt > 0) {
      const wantLoop = this.running && TcoolC > 35 && this.runTime > 6 && !power && !this.fuelCut;
      this.closedLoop = wantLoop;
      if (this.sensA > 1e-6) {
        const phi = this.sensF / this.sensA / FA_ST;
        this.phiSensed = approach(this.phiSensed, phi, dt, 0.05 + 0.0005 / (this.exFlow + 0.002));
        this.sensF = this.sensA = 0;
      }
      if (wantLoop) this.stft = clamp(this.stft + 0.9 * (1 - this.phiSensed) * dt, -0.25, 0.25);
      else if (!this.running) this.stft = approach(this.stft, 0, dt, 1);
    }

    // ── radiator fan ──
    {
      this.fanSpeed = approach(this.fanSpeed, live ? smoothstep(97, 106, TcoolC) : 0, dt * accel, 1.5);
      const want = this.fanSpeed > (this.fan ? 0.03 : 0.08);
      if (want !== this.fan) {
        this.fan = want;
        this.signal(want ? 'fanOn' : 'fanOff', {});
      }
    }

    // ── clutch: what the pedal leaves of its grip ──
    {
      const pedalC = clamp01(inp.clutch);
      const grip = Math.pow(smoothstep(0.78, 0.3, pedalC), 1.5);
      // a worn lining, and one that has overheated, cannot hold so much
      const worn = this.faults.clutch ? 0.52 : 1;
      const fade = 1 - 0.35 * smoothstep(300 + K, 420 + K, this.clutchT);
      this.clutchCap = CLUTCH_MAX * grip * worn * fade;
      if (this.clutchT > 250 + K) this.msg('warn', 'The clutch is overheating: the smell of a burning lining. Stop slipping it.', 'clutch-hot', 20);
      if (this.slipPower > 2500 && this.clutchCap > 0.6 * CLUTCH_MAX * worn && pedalC < 0.1 && this.running) {
        this.msg('warn', 'The clutch is slipping with the pedal released: it cannot carry the torque.', 'clutch-slip', 20);
      }
    }

    // ── ROAD mode: the gearbox ──
    if (dt > 0) {
      if (mode !== this.lastMode) {
        if (mode === 3) {
          // the car starts at a standstill, in neutral
          this.vCar = 0;
          this.gearEngaged = 0;
          inp.gear = 0;
        }
        this.lastMode = mode;
      }
      const want = clamp(Math.round(inp.gear), 0, GEARS.length);
      if (want !== this.gearEngaged) {
        if (!roadMode || this.clutchCap < 15 || want === 0) {
          if (roadMode && want > 0) {
            // the synchromesh brings the gearbox input to the speed of the gear it meets
            this.omegaD = (this.vCar * GEARS[want - 1]) / WHEEL_R;
            this.locked = false;
          }
          if (roadMode && want === 0) this.locked = false;
          this.gearEngaged = want;
        } else {
          inp.gear = this.gearEngaged;
          this.signal('crunch', {});
          this.msg('warn', 'Press the clutch pedal before changing gear: the gears grind and refuse to mesh.', 'crunch', 4);
        }
      }
      if (roadMode) {
        if (this.vCar < 0.05) {
          this.sprintT = 0;
        } else if (this.sprintT >= 0) {
          this.sprintT += dt;
          if (this.vCar >= 100 / 3.6) {
            this.sprint = this.sprintT;
            this.sprintT = -1;
            this.msg('good', `0 to 100 km/h in ${this.sprint.toFixed(1)} s.`, 'sprint', 2);
          }
        }
      }
    }

    // ── oil system ──
    if (dt > 0) {
      if (this.faults.oilLoss) this.oilQty = Math.max(0, this.oilQty - 0.12 * dt);
      const ToilC = this.Toil - K;
      const mu = oilViscosity(ToilC);
      const pickup = smoothstep(0.6, 1.7, this.oilQty);
      const pT = Math.min(OIL_RELIEF * (1 + 0.12 * smoothstep(0.03, 0.4, mu)), 1150 * Math.pow(rpm, 0.8) * Math.pow(mu / 0.0085, 0.45)) * pickup;
      const tauUp = 0.4 + 3 * smoothstep(0.03, 0.5, mu);
      this.oilPressure = approach(this.oilPressure, pT, dt, pT > this.oilPressure ? tauUp : 0.4);

      if (rpm > 450 && this.oilPressure < 0.5e5) {
        this.lowOilTime += dt;
        if (this.lowOilTime > 4) {
          this.bearingDamage += (dt / 20) * (rpm / 1500);
          this.msg('alert', 'No oil pressure: the bearings, and the turbocharger shaft, are running dry. Switch off now.', 'oil-dry', 8);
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
      const fmep = (60e3 + 5.5e3 * n + 1.4e3 * n * n) * clamp(visc, 0.85, 1.9) + 30e3 * Math.exp(-rpm / 110);
      this.frictionTorque = ((fmep * V_DISP_TOTAL) / FOUR_PI) * (1 + 8 * this.bearingDamage * this.bearingDamage);
      const w = Math.max(this.omega, 40);
      const altWant = altPower / 0.6 / w;
      this.altTorque = approach(this.altTorque, altWant, dt, altWant > this.altTorque ? 2.5 : 0.15);
      // water pump, high-pressure fuel pump and vacuum pump, and the alternator
      this.accTorque = 0.9 + 1.5 * (n / 6) * (n / 6) + (0.4 + this.railPressure / 200e5) * smoothstep(0, 300, rpm) + this.altTorque;

      // ── temperatures ──
      const dth = dt * accel;
      const circulation = clamp(rpm / 1400, 0.03, 1);
      let qToCoolant = 0;
      let qWallSum = 0;
      for (let i = 0; i < N_CYL; i++) {
        const c = cyl[i];
        const pw = c.qWallAcc / dt;
        c.qWallAcc = 0;
        c.qWall = approach(c.qWall, pw, dt, 0.25);
        qWallSum += c.qWall;
        const toCoolant = (140 + 110 * circulation) * (0.1 + 0.9 * this.coolantLevel) * (c.Th - this.Tcool);
        qToCoolant += toCoolant;
        c.Th += ((0.9 * c.qWall - toCoolant) / 1400) * dth;
        c.knockHeat *= Math.exp(-dt / 0.4);
        if (c.exhM > 1e-5) {
          c.egtRaw = approach(c.egtRaw, c.exhH / c.exhM, dt, 0.08);
          c.exhH = c.exhM = 0;
        } else if (rpm < 100) {
          c.egtRaw = approach(c.egtRaw, c.Th, dt, 6);
        }
        c.Tport = approach(c.Tport, this.Tcool + 0.42 * (c.egtRaw - this.Tcool), dth, 14);
      }
      {
        // the gas gives heat to the manifold as it passes, more of it when it lingers
        const flow = clamp01(this.exFlow / 0.08);
        this.exT += (this.Tpipe - this.exT) * (1 - Math.exp(-dt / (0.35 + 1.2 * flow)));
        let raw = 0;
        for (let i = 0; i < N_CYL; i++) raw += cyl[i].egtRaw;
        raw /= N_CYL;
        const gas = amb.T + (raw - amb.T) * (0.76 + 0.18 * flow);
        this.Tegt = approach(this.Tegt, rpm > 30 ? gas : this.Tpipe, dt, 1.2);
        this.Tpipe = approach(this.Tpipe, amb.T + (this.Tegt - amb.T) * (0.5 + 0.35 * flow), dth, 18);
        const tFlow = Math.max(0, tb.flowT);
        const mix = tFlow + this.wgFlow > 1e-4 ? (tFlow * tb.T4 + this.wgFlow * this.exT) / (tFlow + this.wgFlow) : this.Tturbine;
        this.Tdown = approach(this.Tdown, rpm > 30 ? mix : this.Tturbine, dt, 1.5);
        this.Tturbine = approach(this.Tturbine, rpm > 30 ? amb.T + 0.9 * (0.5 * (this.Tegt + this.Tdown) - amb.T) : amb.T, dth, rpm > 30 ? 40 - 25 * flow : 500);
      }
      // the charge pipes and the manifold pick up a little heat under the bonnet
      this.Tb += (amb.T + 0.12 * (this.Tcool - amb.T) - this.Tb) * (1 - Math.exp(-dt / 10));
      this.Tman = this.Tb + 0.06 * (this.Tcool - this.Tb);

      // thermostat, radiator and fan
      const stuck = this.faults.thermostat;
      const open = stuck ? 1 : smoothstep(88, 98, TcoolC);
      this.thermostat = approach(this.thermostat, open, dth, 3);
      const radiator = (240 + 1800 * this.fanSpeed) * this.thermostat * circulation;
      const pFric = this.frictionTorque * Math.abs(this.omega);
      const oilToCoolant = 420 * (this.Toil - this.Tcool);
      const lost = this.gasket ? 0.6 : 1;
      const capacity = 34000 * (0.25 + 0.75 * this.coolantLevel);
      // (the turbocharger's bearing housing is water-cooled too)
      const turboHeat = 0.012 * Math.max(0, this.Tturbine - this.Tcool) * 60;
      this.Tcool += ((qToCoolant + 0.6 * pFric + oilToCoolant + turboHeat - (radiator * lost + 22) * (this.Tcool - amb.T)) / capacity) * dth;
      const T_BOIL = 400.15;
      this.boiling = this.Tcool > T_BOIL;
      if (this.boiling) {
        this.coolantLevel = Math.max(0, this.coolantLevel - ((this.Tcool - T_BOIL) * capacity) / 1.2e7);
        this.Tcool = T_BOIL;
        this.msg('alert', 'The coolant is boiling: the pressure cap is venting steam and the cooling system is emptying.', 'boil', 30);
      }
      this.Toil += ((0.3 * pFric + 0.035 * qWallSum - oilToCoolant - 16 * (this.Toil - amb.T)) / 11000) * dth;

      const Tc = this.Tcool - K;
      if (Tc > 123 && !this.gasket) {
        this.hotTime += dth;
        if (this.hotTime > 40) {
          this.gasket = true;
          cyl[1].failed = cyl[2].failed = true;
          this.msg('alert', 'Head gasket blown: the overheated head has warped and the two middle cylinders have lost their compression. Reset the bench to repair.', 'gasket', 1e9);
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
    const heldBack = this.ecuOn && (this.dfco || this.revLimit || this.overboost);
    this.running = this.rpm > 380 && (fr > 0.3 || heldBack) && !this.starterOn;
    if (dt > 0) this.diagnose(dt, fr, accel);
    this.publish(fr);
  }

  private setMil(code: string, text: string): void {
    if (this.mil && this.milCode === code) return;
    this.mil = true;
    this.milCode = code;
    this.msg('warn', `Check engine (${code}): ${text}`, `mil-${code}`, 60);
  }

  private diagnose(dt: number, fireRate: number, accel: number): void {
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
        if (this.Tturbine - K > 520) {
          why += ' The turbocharger was still hot: without oil flowing, what is left in its bearing cooks. Let it idle for a minute first.';
          level = 'warn';
        }
      } else if (!this.ecuOn) why = 'The battery can no longer power the control unit.';
      else if (this.tank <= 0) why = 'The fuel tank is empty.';
      else if (inp.dynoMode === 3 && this.gearEngaged > 0 && this.clutchCap > 30) why = 'Stalled: the clutch came up with too little speed to carry the car.';
      else if (this.phi > 1.7) why = 'The mixture became too rich to burn.';
      else if (this.phi < 0.62 && this.phi > 0) why = 'The mixture became too lean to burn.';
      this.msg(level, `Engine stopped. ${why}`, 'stopped', 2);
      this.runTime = 0;
    }
    if (!this.running && this.rpm < 300) this.runTime = 0;
    this.wasRunning = this.running || (this.wasRunning && this.rpm >= 300);

    if (this.starterOn) {
      this.hintCooldown -= dt;
      if (this.crankTime > 3 && fireRate < 0.25 && this.hintCooldown <= 0) {
        this.hintCooldown = 6;
        if (this.clearFlood) {
          this.msg('info', 'Pedal on the floor while cranking: the control unit injects no fuel, to clear a flooded engine. Release the pedal to start.', 'hint', 5);
        } else if (this.tank <= 0) {
          this.msg('warn', 'Cranking with an empty tank.', 'hint', 5);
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
        if (this.cyl[i].fireRate < 0.55 && !this.fuelCut && this.mapEcu > 0.2 * this.amb.p) this.misfireTime[i] += dt;
        else this.misfireTime[i] = Math.max(0, this.misfireTime[i] - dt);
        if (this.misfireTime[i] > 2.5) this.setMil(`P030${i + 1}`, `cylinder ${i + 1} is misfiring. Its share of the torque is missing and its unburned mixture goes down the exhaust.`);
      }
      if (this.closedLoop && Math.abs(this.stft) > 0.24) this.trimTime += dt;
      else this.trimTime = Math.max(0, this.trimTime - dt);
      if (this.trimTime > 5) {
        const lean = this.stft > 0;
        this.setMil(lean ? 'P0171' : 'P0172', `mixture too ${lean ? 'lean' : 'rich'}. The fuel trim is at its limit and can no longer correct it.`);
      }
      // boost that never comes
      const rpm = this.rpm;
      if (this.boostTarget - this.boostEcu > 25e3 && rpm > 2300 && this.plate > 0.9) this.underTime += dt;
      else this.underTime = Math.max(0, this.underTime - dt);
      if (this.underTime > 4) this.setMil('P0299', 'turbocharger underboost. The charge pressure stays well below the target: look for a leak between the compressor and the throttle.');
      // a camshaft that does not go where it is sent
      if (Math.abs(this.camCmd - this.camPhase) > 10 && this.oilPressure > 1.2e5) this.camTime += dt;
      else this.camTime = Math.max(0, this.camTime - dt);
      if (this.camTime > 3) this.setMil('P0011', 'intake camshaft timing over-retarded. The phaser does not follow its command.');
      // an engine that never warms up
      this.warmTime += dt * accel;
      if (this.warmTime > 900 && this.Tcool - K < 72) this.coolTime += dt;
      if (this.coolTime > 5) this.setMil('P0128', 'coolant temperature below the thermostat\'s regulating temperature. The thermostat is stuck open.');
    } else if (!this.running) {
      for (let i = 0; i < N_CYL; i++) this.misfireTime[i] = 0;
      this.trimTime = this.underTime = this.camTime = 0;
      if (this.rpm < 50) this.warmTime = this.coolTime = 0;
    }

    if (this.knockLevel > 0.8) {
      this.msg('alert', 'Detonation: the charge is exploding instead of burning. The control unit is taking spark advance and boost away.', 'knock', 12);
    }
    if (this.running && this.runTime > 8 && this.oilPressure < 0.7e5 && !this.faults.oilLoss) this.msg('warn', 'Oil pressure is low.', 'oil-low', 20);
    if (this.running && inp.ignition >= 1 && !this.charging && this.runTime > 3) this.msg('warn', 'The alternator is not charging: the engine is running on the battery alone.', 'no-charge', 40);
    if (this.Tcool - K > 118) this.msg('alert', 'Coolant temperature above the limit. Reduce the load, or the head gasket will not survive.', 'hot', 20);
    if (this.Toil - K > 150) this.msg('alert', 'Oil temperature above the limit.', 'oil-hot', 20);
    if (this.surgeLevel > 0.8) this.msg('warn', 'Compressor surge: the throttle shut on a full charge and the air is beating back through the compressor wheel.', 'surge', 15);
    if (this.tank <= 0) this.msg('warn', 'The fuel tank is empty.', 'tank', 30);
  }

  private publish(fireRate: number): void {
    const o = this.outputs;
    const c = this.cyl;
    const K = 273.15;
    const keyOn = this.inputs.ignition >= 1;
    const tb = this.turbo;
    o.rpm = Math.max(0, this.rpm);
    o.map = this.mapF;
    o.boost = this.boostF;
    o.boostTarget = this.boostTarget;
    o.boostGauge = this.boostF - this.amb.p;
    o.plate = this.plate;
    o.torque = this.brakeTorque;
    o.power = this.brakeTorque * this.omega;
    o.dynoTorque = this.dynoTorqueF;
    o.dynoPower = this.dynoTorqueF * this.omegaD;
    o.dynoRpm = Math.max(0, this.rpmD);
    o.airFlow = this.airFlow;
    o.fuelFlow = this.fuelFlow;
    o.fuelFlowL = this.fuelFlow / FUEL_DENSITY;
    o.fuelPressure = this.lpPressure;
    o.railPressure = this.railPressure;
    o.railTarget = this.railTarget;
    o.fuelQty = Math.max(0, this.tank);
    o.pump = this.pumpOn ? 1 : 0;
    o.phi = this.phi;
    o.lambda = this.running && this.phiSensed > 0.05 ? 1 / this.phiSensed : 0;
    o.trim = this.stft;
    o.spark = this.ecuOn && this.rpm > 40 ? this.sparkAdv : 0;
    o.knockRetard = this.knockRetard;
    o.knock = this.knockLevel;
    o.turboRpm = tb.rpm;
    o.wastegate = this.wastegate;
    o.diverter = this.diverter;
    o.surge = this.surgeLevel;
    o.surgeMargin = tb.margin;
    o.compressorFlow = tb.flowC;
    o.compressorPr = this.pBoost / Math.max(1, this.amb.p - this.filterDrop);
    o.compressorTemp = tb.T2 - K;
    o.overboost = this.overboost ? 1 : 0;
    o.camPhase = this.camPhase;
    o.camCmd = this.camCmd;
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
    o.egt = this.Tegt - K;
    o.turbineOut = this.Tdown - K;
    o.turbineTemp = this.Tturbine - K;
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
    o.load = this.mapF / 101325;
    o.seized = this.seized ? 1 : 0;
    o.clutchCap = this.clutchCap;
    o.clutchSlip = this.locked ? 0 : (this.omega - this.omegaD) * 9.549297;
    o.slipping = !this.locked && Math.abs(this.omega - this.omegaD) > 3 && this.clutchCap > 5 ? 1 : 0;
    o.clutchTemp = this.clutchT - K;
    o.speed = this.vCar;
    o.gear = this.gearEngaged;
    o.road = this.inputs.dynoMode === 3 ? 1 : 0;
    o.sprint = this.sprint;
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
    o.ambient = this.amb.p;
  }
}

export { BOOST_PLATEAU };
