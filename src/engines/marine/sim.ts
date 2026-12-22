import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import { DEG, approach, clamp, clamp01, slew, smoothstep, wrap } from '../../core/mathx';
import { R_AIR } from '../../core/atmosphere';
import { AF_ST, CylinderStep, DieselCylinder, type DieselTune, LHV_DIESEL } from '../shared/diesel';
import { Turbocharger } from '../shared/turbo';
import { INPUT_DEFAULTS } from './inputs';
import {
  BARRED,
  BORE,
  CRANK_R,
  DEAD_CYL,
  EXHAUST,
  FIRE_ANGLE,
  FIRE_CYL,
  FIRING_RPM,
  FUEL_MAX,
  INJECTION_ADVANCE,
  JACKET_ALARM,
  KNOT,
  LEAK_CYL,
  LEVER_STOP,
  MIN_RPM,
  N_CYL,
  OVERSPEED_RPM,
  PISTON_AREA,
  PROP_D,
  PROP_PITCH,
  RATED_POWER,
  RATED_RPM,
  ROD,
  SERVICE_SPEED,
  SLOWDOWN_RPM,
  START_AIR,
  START_RPM,
  STROKE,
  THRUST_DEDUCTION,
  V_CLEAR,
  V_DISP,
  V_DISP_TOTAL,
  WAKE,
  cylinderVolume,
  exhaustLift,
  injectionDuration,
  pistonTravel,
  portArea,
} from './params';

/**
 * Simulation of a six-cylinder low-speed two-stroke marine diesel coupled
 * straight to a fixed-pitch propeller, and of the ship that propeller pushes.
 *
 * Each cylinder is followed through its cycle half a degree at a time (see
 * `shared/diesel.ts`). There are no suction and exhaust strokes: for a third
 * of every turn the exhaust valve in the cover is open, and while the piston
 * is near the bottom it uncovers a ring of ports through which the
 * turbocharger blows the burned gas out with fresh air. That only works while
 * the air is at a higher pressure than the exhaust, which at low power the
 * turbocharger cannot manage alone: electric blowers help it.
 *
 * With no gearbox and no clutch, the engine is started by letting compressed
 * air into the cylinders, stopped by taking the fuel away, and made to turn
 * the other way by shifting its cams and starting it again backwards. The
 * propeller's load depends on how fast the ship is already moving, so the
 * ship is part of the model.
 */

/** number of trace bins per turn (1 degree each) */
export const BINS = 360;

const TWO_PI = 2 * Math.PI;
const FIRE_RAD = FIRE_ANGLE.map((a) => a * DEG);
const K0 = 273.15;

// ── gas path ──
const V_SCAV = 9; // scavenge air receiver and the spaces under the pistons, m3
const V_EXH = 7; // exhaust gas receiver, m3
const CD_PORT = 0.72;
const CD_EXH = 0.72;
const AREA_EXH = 0.85 * (Math.PI / 4) * EXHAUST.dia * EXHAUST.dia;
const A_RING = 4e-6; // past the piston rings
const A_LEAK = 2.6e-4; // a burned exhaust valve seat
const A_START = 4.5e-4; // one starting air valve
const FILTER_K = 1.8; // Pa per (kg/s)2 through the air filter and silencer
const COOLER_K = 5.6; // through the scavenge air cooler
const STACK_K = 6.5; // through the exhaust boiler and funnel
const GAMMA_EX = 1.33;
/** two electric blowers together: the most air they can pass (kg/s) and the most pressure they can add (Pa) */
const BLOWER_FLOW = 10;
const BLOWER_HEAD = 0.1e5;

const TUNE: DieselTune = {
  premixAngle: 2 * DEG,
  premixTime: 0.004,
  diffusionAngle: 8 * DEG,
  diffusionTime: 0.03,
  premixShare: 0.6,
  delayK: 1,
  heatK: 0.6,
  scavExp: 3,
  eta: 0.985,
};

// ── shafting and propeller ──
const J_SHAFT = 55e3; // crankshaft, turning wheel, shafting, propeller and the water it drags round, kg m2
const FMEP_STATIC = 0.5e5;
const FMEP_SPEED = 0.75e5; // more at rated speed with warm oil
const RHO_SEA = 1025;
export const SHAFT_EFF = 0.985;

const propK = (() => {
  // the propeller is designed to absorb the engine's rated power at rated speed with the loaded ship at its service speed
  const n = RATED_RPM / 60;
  const u = 0.7 * Math.PI * n * PROP_D;
  const va = SERVICE_SPEED * (1 - WAKE);
  const v2 = u * u + va * va;
  const v = Math.sqrt(v2);
  const sinA = Math.sin(PROP_PITCH - Math.atan2(va, u));
  const q = (RATED_POWER * SHAFT_EFF) / (TWO_PI * n);
  const thrust = (0.56 * TWO_PI * n * q) / va;
  return {
    drag: (0.1 * q) / (RHO_SEA * PROP_D ** 3 * v2 * (u / v)),
    torque: (0.9 * q) / (RHO_SEA * PROP_D ** 3 * v2 * sinA),
    thrust: thrust / (RHO_SEA * PROP_D ** 2 * v2 * sinA),
    designThrust: thrust,
  };
})();
const SIN_PITCH = Math.sin(PROP_PITCH);
const COS_PITCH = Math.cos(PROP_PITCH);

export interface PropellerLoad {
  /** N, positive pushing the ship ahead */
  thrust: number;
  /** N m, positive resisting ahead rotation */
  torque: number;
}

/**
 * A fixed-pitch propeller in all four combinations of turning ahead or astern
 * in water that meets it from ahead or from astern. Its blades are treated as
 * one inclined plate at 0.7 of the radius: what matters is the angle at which
 * the water meets that plate.
 *
 * @param n revolutions per second, positive ahead
 * @param va speed of the water through the propeller disc, m/s, positive when the ship moves ahead
 */
export function propeller(n: number, va: number, out: PropellerLoad): void {
  const u = 0.7 * Math.PI * n * PROP_D;
  const v2 = u * u + va * va;
  if (v2 < 1e-8) {
    out.thrust = out.torque = 0;
    return;
  }
  const v = Math.sqrt(v2);
  const cosB = u / v;
  const sinB = va / v;
  const sinA = SIN_PITCH * cosB - COS_PITCH * sinB;
  // the backs of the blades make a poorer propeller than the faces
  out.thrust = RHO_SEA * PROP_D * PROP_D * v2 * propK.thrust * (sinA < 0 ? 0.8 * sinA : sinA);
  out.torque = RHO_SEA * PROP_D ** 3 * v2 * (propK.torque * sinA + propK.drag * cosB);
}

// ── the ship ──
/** displacement and the water that moves with the hull, kg */
const SHIP_MASS = 4.9e7;
/** hull resistance of the loaded, clean ship in calm water, N per (m/s)2 */
const HULL_K = (propK.designThrust * (1 - THRUST_DEDUCTION)) / (SERVICE_SPEED * SERVICE_SPEED);
const WAVE_PERIOD = 7.5;

// ── governor ──
const GOV_KP = 4;
const GOV_KI = 2.8;
const START_INDEX = 0.3;

// ── air, fuel, oil, water ──
export const START_AIR_PRESSURE = 30e5;
const V_BOTTLE = 3.2; // both starting air bottles, m3
const COMPRESSOR_RATE = 0.03e5; // Pa per second
export const FUEL_PRESSURE = 8e5;
const FUEL_DENSITY = 0.89; // kg per litre
export const OIL_PRESSURE = 2.5e5;
export const WATER_PRESSURE = 3.6e5;

const C_WATER = 1.4e7; // jacket water and the iron it sits in, J/K
const C_OIL = 2.0e7;
const C_HEAD = 4e5; // one unit's liner, cover and piston crown
const H_HEAD_WATER = 3200; // W/K
const H_HEAD_OIL = 1100; // the oil that cools the piston from inside
const PREHEATER = 320e3;
const UA_WATER_COOLER = 6e4;
const UA_OIL_COOLER = 9e4;

const MAX_DTHETA = 0.5 * DEG;
const SLOW_DT = 0.002;

function oilViscosity(Tc: number): number {
  // relative to oil at 48 C
  return clamp(Math.exp((48 - Tc) / 30), 0.7, 4);
}

/** How far the piston moves for a small turn of the crank, m per radian. */
function pistonLever(theta: number): number {
  const s = Math.sin(theta);
  return CRANK_R * s * (1 + (CRANK_R * Math.cos(theta)) / Math.sqrt(ROD * ROD - CRANK_R * CRANK_R * s * s));
}

const passed = (a: number, b: number, x: number): boolean => (a < x && b >= x) || (a < x + 360 && b >= x + 360);
const passedDown = (a: number, b: number, x: number): boolean => (a > x && b <= x) || (a > x - 360 && b <= x - 360);

export class MarineCylinder extends DieselCylinder {
  /** metal of the combustion space, K */
  Th = 288;
  qAcc = 0;
  /** heat from the gas into that metal, W, with the beat of the cycle smoothed out */
  qFlow = 0;
  /** exhaust gas temperature after the valve, K: as it leaves, and as the thermometer reads it */
  egtRaw = 288;
  egt = 288;
  /** fresh air caught when the exhaust valve closed, kg */
  airTrapped = 0;
  /** air excess ratio of the last injection */
  lambda = 0;
  fuelLast = 0;
  /** mean indicated pressure of the last turn, Pa */
  imep = 0;
  peakPLast = 0;
  /** compression pressure: what top dead centre would show without fuel, Pa */
  pCompression = 0;
  fireRate = 0;

  readonly trP = new Float32Array(BINS);
  readonly trT = new Float32Array(BINS);
  readonly trHeat = new Float32Array(BINS);
  readonly trBurned = new Float32Array(BINS);
  readonly trIn = new Float32Array(BINS);
  readonly trEx = new Float32Array(BINS);
  readonly trSpray = new Float32Array(BINS);
  readonly trAir = new Float32Array(BINS);
}

export { INPUT_DEFAULTS };

export const FAULT_IDS = ['exhaustValve', 'fuelPump', 'scavFire', 'airLeak', 'blowers', 'waterPump', 'turbo'] as const;
const ENVIRONMENT = ['oat', 'sea', 'hull', 'seaState', 'moored', 'shipRate', 'warmup'];

export class MarineSim implements EngineSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;

  // crankshaft: angle and speed, positive ahead
  theta = 0;
  omega = 0;
  /** shaft speed as the tachometer and the governor see it, rpm: the swing within each turn smoothed out */
  rpmShown = 0;
  readonly cyl: MarineCylinder[] = [];
  readonly turbo = new Turbocharger({
    inertia: 4.5,
    speedDesign: 1450,
    prDesign: 3.9,
    flowDesign: 21.5,
    etaC: 0.83,
    etaT: 0.84,
    turbineArea: 0.0385,
    turbinePr: 3.3,
    turbineT: 690,
    loss: 40e3,
    nonReturn: true,
  });

  amb = { p: 101325, T: 298.15, rho: 1.184 };

  // gas path
  manM = 0;
  manBurned = 0;
  Tman = 288;
  pMan = 101325;
  exM = 0;
  exT = 288;
  exX = 0;
  pEx = 101325;
  /** turbine inlet temperature as the thermometer reads it, K */
  Tegt = 288;
  /** metal of the exhaust receiver and of the turbine casing, K */
  Tpipe = 288;
  Tturbine = 288;
  /** air into the scavenge receiver, kg/s, averaged */
  airFlow = 0;
  /** scavenge pressure over exhaust pressure, Pa, with the pulses of the six cylinders smoothed out */
  scavDrop = 0;
  /** opacity of the exhaust at the funnel, 0..1: black (soot) and white (unburned fuel) */
  smoke = 0;
  white = 0;
  /** auxiliary blowers: wanted, and how fast they are turning (0..1) */
  blowerOn = false;
  blowerSpeed = 0;
  /** how fiercely the scavenge box of one unit is burning, 0..1 */
  fire = 0;

  // manoeuvring gear
  /** where the reversing gear stands: +1 ahead, -1 astern, in between while it shifts */
  camPos = 1;
  /** the direction the cams are set for */
  dirCam = 1;
  /** starting air is being let into the cylinders */
  airOn = false;
  /** pressure in the starting air bottles, Pa */
  pStart = START_AIR_PRESSURE;
  compressorOn = false;
  startBlocked = '';

  // governor
  /** speed asked for and the speed the governor is working to, rpm in the direction of the cams */
  speedSet = 0;
  speedRef = 0;
  /** fuel index: 1 = the most the pumps can give */
  index = 0;
  indexCmd = 0;
  indexLimit = 1;
  /** which limiter holds the index: 0 none, 1 torque, 2 scavenge air */
  limitedBy = 0;
  private govI = 0;
  fuelOn = false;
  /** injection timing in force, degrees before TDC */
  soiDeg = INJECTION_ADVANCE;
  tripOverspeed = false;
  tripOil = false;
  slowdown = false;
  barred = false;

  // propeller and ship
  /** ship speed through the water, m/s, positive ahead */
  shipV = 0;
  thrust = 0;
  propTorque = 0;
  /** how much of the propeller is in the water, 0..1 */
  immersion = 1;

  // fluids and metal
  Tcool = 288;
  Toil = 288;
  oilPressure = 0;
  waterPressure = 0;
  fuelPressure = 0;
  heaterOn = false;
  /** how far the jacket water and oil thermostats have opened to their coolers */
  waterValve = 0;
  oilValve = 0;
  fuelUsed = 0;

  running = false;
  runTime = 0;
  /** shaft torque and power delivered to the propeller shaft, averaged */
  torque = 0;
  power = 0;
  fuelRate = 0;

  private wasRunning = false;
  private locked = true;
  private frictionTorque = 0;
  private filterDrop = 0;
  /** air through the compressor and the blowers, kg/s, lightly smoothed */
  private chargeFlow = 0;
  private coolerDrop = 0;
  private stackDrop = 0;
  private torqueAcc = 0;
  private thrustAcc = 0;
  private accT = 0;
  private fuelAcc = 0;
  private airAcc = 0;
  private sootAcc = 0;
  private rawAcc = 0;
  private smokeN = 0;
  private noOilTime = 0;
  private airTime = 0;
  private wrongWayTime = 0;
  private slowAcc = 0;
  private events: SimEvent[] = [];
  private msgTimes = new Map<string, number>();
  private io = new CylinderStep();
  private load: PropellerLoad = { thrust: 0, torque: 0 };

  constructor() {
    for (let i = 0; i < N_CYL; i++) this.cyl.push(new MarineCylinder());
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.reset();
  }

  // ───────────────────────────── public API ─────────────────────────────

  setInput(id: string, value: number): void {
    if (!(id in this.inputs)) return;
    this.inputs[id] = value;
  }

  trigger(id: string): void {
    if (id !== 'resetTrips') return;
    if (!this.tripOverspeed && !this.tripOil) return;
    if (this.inputs.lever >= LEVER_STOP) {
      this.msg('warn', 'A shut-down can only be reset with the speed lever at STOP.', 'reset-no', 3);
      return;
    }
    this.tripOverspeed = this.tripOil = false;
    this.noOilTime = 0;
    this.msg('good', 'Shut-down reset: the engine can be started again.', 'reset', 2);
  }

  setFault(id: string, active: boolean): void {
    if (!(id in this.faults)) return;
    this.faults[id] = active;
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
    this.theta = 25 * DEG;
    this.omega = 0;
    this.rpmShown = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      c.fill(p, T, cylinderVolume(wrap(this.theta - FIRE_RAD[i], TWO_PI)));
      c.Th = T;
      c.qAcc = 0;
      c.qFlow = 0;
      c.egtRaw = c.egt = T;
      c.airTrapped = 0;
      c.lambda = 0;
      c.fuelLast = 0;
      c.imep = 0;
      c.peakPLast = c.pCompression = 0;
      c.fireRate = 0;
      c.trP.fill(p);
      c.trT.fill(T);
      c.trHeat.fill(0);
      c.trBurned.fill(0);
      c.trIn.fill(0);
      c.trEx.fill(0);
      c.trSpray.fill(0);
      c.trAir.fill(0);
    }
    this.turbo.reset(T);
    this.manM = (p * V_SCAV) / (R_AIR * T);
    this.manBurned = 0;
    this.Tman = T;
    this.pMan = p;
    this.exM = (p * V_EXH) / (R_AIR * T);
    this.exT = T;
    this.exX = 0;
    this.pEx = p;
    this.Tegt = this.Tpipe = this.Tturbine = T;
    this.airFlow = 0;
    this.scavDrop = 0;
    this.smoke = this.white = 0;
    this.blowerOn = false;
    this.blowerSpeed = 0;
    this.fire = 0;
    this.camPos = this.dirCam = 1;
    this.airOn = false;
    this.pStart = START_AIR_PRESSURE;
    this.compressorOn = false;
    this.startBlocked = '';
    this.speedSet = this.speedRef = 0;
    this.index = this.indexCmd = 0;
    this.indexLimit = 1;
    this.limitedBy = 0;
    this.govI = 0;
    this.fuelOn = false;
    this.soiDeg = INJECTION_ADVANCE;
    this.tripOverspeed = this.tripOil = this.slowdown = this.barred = false;
    this.shipV = 0;
    this.thrust = this.propTorque = 0;
    this.immersion = 1;
    this.Tcool = this.Toil = T;
    this.oilPressure = this.waterPressure = this.fuelPressure = 0;
    this.heaterOn = false;
    this.waterValve = this.oilValve = 0;
    this.fuelUsed = 0;
    this.running = this.wasRunning = false;
    this.runTime = 0;
    this.torque = this.power = this.fuelRate = 0;
    this.locked = true;
    this.frictionTorque = 0;
    this.filterDrop = this.coolerDrop = this.stackDrop = this.chargeFlow = 0;
    this.torqueAcc = this.thrustAcc = this.accT = 0;
    this.fuelAcc = this.airAcc = 0;
    this.sootAcc = this.rawAcc = 0;
    this.smokeN = 0;
    this.noOilTime = this.airTime = this.wrongWayTime = 0;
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
    while (t < 0.08) {
      this.step(1e-3);
      t += 1e-3;
      if (Math.abs(wrap(this.theta - start + Math.PI, TWO_PI) - Math.PI) >= 3 * DEG) break;
    }
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private ambient() {
    const T = this.inputs.oat + K0;
    return { p: 101325, T, rho: 101325 / (R_AIR * T) };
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

  /** Speed of the water through the propeller disc for the ship's speed. */
  private advanceSpeed(): number {
    return this.shipV * (1 - (this.shipV >= 0 ? WAKE : 0.1));
  }

  // ─────────────────────────────── fast loop ───────────────────────────────

  private fast(h: number): void {
    const amb = this.amb;
    const thetaOld = this.theta;
    if (this.locked) this.omega = 0;
    const dTheta = this.omega * h;
    const dir = this.dirCam;
    const dBeta = (dir * dTheta) / DEG;
    const rpmAbs = Math.abs(this.omega) * 9.549297;
    const cyl = this.cyl;
    const tb = this.turbo;

    // ── scavenge air: compressor, cooler, auxiliary blowers, receiver ──
    let Tman = this.Tman;
    const pMan = (this.manM * R_AIR * Tman) / V_SCAV;
    this.pMan = pMan;
    const pEx = (this.exM * R_AIR * this.exT) / V_EXH;
    this.pEx = pEx;
    const fouled = this.faults.turbo;
    // the auxiliary blowers stand behind the cooler, in line with the compressor: whatever
    // pressure they add, the compressor does not have to; a stopped one is passed by through flaps
    let lift = 0;
    if (this.blowerSpeed > 0.02) {
      const s = this.blowerSpeed;
      const q = this.chargeFlow / (BLOWER_FLOW * s);
      if (q < 1) lift = BLOWER_HEAD * s * s * (1 - q * q);
    }
    tb.step(h, amb.p - this.filterDrop, amb.T, pMan + this.coolerDrop - lift, pEx, this.exT, amb.p + this.stackDrop, fouled ? 0.88 : 1, fouled ? 1.06 : 1);
    this.chargeFlow += (tb.flowC - this.chargeFlow) * (1 - Math.exp(-h / 0.05));
    {
      const mc = tb.flowC * h;
      if (mc > 0) {
        // the cooler brings the air back to a little above the temperature of its water
        const water = this.inputs.sea + K0 + 14;
        const Tin = (tb.T2 > water ? tb.T2 - 0.9 * (tb.T2 - water) : tb.T2) + lift / 1100;
        Tman = (this.manM * Tman + mc * Tin) / (this.manM + mc);
        this.manM += mc;
        this.airAcc += mc;
      }
    }
    const xMan = this.manBurned / this.manM;

    const io = this.io;
    io.h = h;
    io.dAngle = Math.abs(dTheta);
    io.pIn = pMan;
    io.xIn = xMan;
    io.pEx = pEx;
    io.TEx = this.exT;
    io.xEx = this.exX;
    io.pAir = this.pStart * 0.93;
    io.TAir = amb.T;
    io.aLeak = A_RING;
    io.pLeak = pMan;
    io.TLeak = Tman;
    io.speedTerm = Math.pow((rpmAbs * STROKE) / 30 + 1.4, 0.8);

    const soi = (720 - this.soiDeg) % 360;
    const airOn = this.airOn;
    let torqueGas = 0;
    let exIn = 0;
    let exH = 0;
    let exBurned = 0;
    let exBack = 0;
    let airUsed = 0;

    for (let i = 0; i < N_CYL; i++) {
      const c = cyl[i];
      const aOld = wrap(thetaOld - FIRE_RAD[i], TWO_PI);
      const aNew = aOld + dTheta;
      // the same angle as the cams see it: it runs forward when the engine turns the way they are set
      const bOld = (dir > 0 ? aOld : aOld === 0 ? 0 : TWO_PI - aOld) / DEG;
      const bNew = bOld + dBeta;
      let bDeg = bNew % 360;
      if (bDeg < 0) bDeg += 360;

      const Vold = c.V;
      const travel = pistonTravel(aNew);
      io.Vnew = V_CLEAR + PISTON_AREA * travel;
      io.aIn = CD_PORT * portArea(travel);
      io.TIn = i === FIRE_CYL && this.fire > 0 ? Tman + 330 * this.fire : Tman;
      // the exhaust cams are fixed on the camshaft: astern the roller meets them from the other side, which gives nearly the same timing
      let aDeg = (aNew / DEG) % 360;
      if (aDeg < 0) aDeg += 360;
      const lift = exhaustLift(aDeg);
      let aEx = lift > 0 ? CD_EXH * Math.min(Math.PI * EXHAUST.dia * lift, AREA_EXH) : 0;
      if (i === LEAK_CYL && this.faults.exhaustValve && aEx < A_LEAK) aEx = A_LEAK;
      io.aEx = aEx;
      io.aAir = airOn && bDeg > START_AIR.open && bDeg < START_AIR.close ? A_START : 0;
      io.Tw = c.Th;
      // the lower liner is swept by the incoming air on every turn and takes little part
      io.wallArea = 2.3 * PISTON_AREA + Math.PI * BORE * (0.6 * travel + 0.03);
      c.step(io, TUNE);

      // the under side of the piston stands in the scavenge air
      const dV = io.Vnew - Vold;
      if (Math.abs(dTheta) > 1e-8) torqueGas += (io.W - pMan * dV) / dTheta;
      else torqueGas += (c.p - pMan) * PISTON_AREA * pistonLever(aNew);
      c.qAcc += io.qWall;
      airUsed += io.mAirIn;

      // what passed the ports and the valve
      if (io.mIn > 0) {
        this.manM -= io.mIn;
        this.manBurned -= io.mIn * xMan;
      } else if (io.mIn < 0) {
        // the cylinder had not blown down when the ports opened: hot gas into the scavenge box
        const back = -io.mIn;
        Tman = (this.manM * Tman + back * c.T) / (this.manM + back);
        this.manM += back;
        this.manBurned += io.mInBurned;
      }
      if (io.mEx > 0) {
        exIn += io.mEx;
        exH += io.mEx * io.TExOut;
        exBurned += io.mExBurned;
      } else if (io.mEx < 0) {
        exBack -= io.mEx;
      }

      // traces for the view
      const bin = Math.min(BINS - 1, Math.floor(bDeg));
      c.trP[bin] = c.p;
      c.trT[bin] = c.T;
      c.trHeat[bin] = c.heatRate;
      c.trBurned[bin] = c.mBurned / (c.mAir + c.mBurned);
      c.trIn[bin] = io.mIn / h;
      c.trEx[bin] = io.mEx / h;
      c.trSpray[bin] = c.injLeft > 0 ? 1 : 0;
      c.trAir[bin] = io.mAirIn / h;

      // once-per-turn events
      if (dBeta > 0) {
        if (io.premixNow > 0) this.signal('knock', { cyl: i, strength: io.premixNow / FUEL_MAX });
        if (passed(bOld, bNew, soi)) this.inject(c, i);
        if (passed(bOld, bNew, EXHAUST.open)) this.onExhaustOpens(c, i);
        if (passed(bOld, bNew, EXHAUST.close)) c.airTrapped = c.mAir;
        if (airOn && passed(bOld, bNew, START_AIR.open)) this.signal('air', { cyl: i });
      } else if (dBeta < 0 && passedDown(bOld, bNew, EXHAUST.open)) {
        // turning against its cams: nothing is injected, the accounts are just kept from running on
        c.closeCycle();
        c.workAcc = c.peakP = 0;
        c.exhH = c.exhM = 0;
        c.fireRate *= 0.8;
        if (airOn) this.signal('air', { cyl: i });
      }
    }
    if (this.manM < 1e-3) this.manM = 1e-3;
    if (this.manBurned < 0) this.manBurned = 0;
    this.Tman = Tman;
    if (airUsed > 0) {
      this.pStart = Math.max(amb.p, this.pStart - (airUsed * R_AIR * amb.T) / V_BOTTLE);
    }

    // ── exhaust receiver: what came in, what went back, what leaves through the turbine ──
    {
      const m0 = this.exM;
      const T0 = this.exT;
      let out = tb.flowT * h;
      if (out > 0.3 * m0) out = 0.3 * m0;
      let m1 = m0 + exIn - exBack - out;
      if (m1 < 1e-3) m1 = 1e-3;
      let T1 = (m0 * T0 + GAMMA_EX * (exH - exBack * T0 - out * T0)) / m1;
      if (T1 < 250) T1 = 250;
      else if (T1 > 1500) T1 = 1500;
      this.exX = clamp01((m0 * this.exX + exBurned - (exBack + out) * this.exX) / m1);
      this.exM = m1;
      this.exT = T1;
    }

    // ── shaft and propeller ──
    this.theta = wrap(thetaOld + dTheta, TWO_PI);
    let w = this.omega;
    const load = this.load;
    propeller(w / TWO_PI, this.advanceSpeed(), load);
    const imm = this.immersion;
    const qProp = load.torque * imm;
    const net = torqueGas - qProp;
    const tf = this.frictionTorque;
    if (this.locked) {
      w = 0;
    } else if (w !== 0) {
      const wNew = w + ((net - Math.sign(w) * tf) / J_SHAFT) * h;
      // friction cannot reverse the motion by itself
      w = wNew * w < 0 && Math.abs(net) <= tf * 1.15 ? 0 : wNew;
    } else if (Math.abs(net) > tf * 1.15) {
      w = ((net - Math.sign(net) * tf) / J_SHAFT) * h;
    }
    this.omega = w;
    this.torqueAcc += (torqueGas - (w !== 0 ? Math.sign(w) * tf : 0)) * h;
    this.thrustAcc += load.thrust * imm * h;
    this.accT += h;
  }

  /** The cam lifts the pump plunger: one injection, of whatever quantity the fuel index is set for. */
  private inject(c: MarineCylinder, i: number): void {
    let q = this.fuelOn ? this.index * FUEL_MAX * clamp01(this.fuelPressure / (0.6 * FUEL_PRESSURE)) : 0;
    if (this.faults.fuelPump && i === DEAD_CYL) q = 0;
    c.fuelLast = q;
    // what the compression alone will reach at top dead centre
    c.pCompression = c.p * Math.pow(c.V / V_CLEAR, 1.35);
    if (q < 2e-4) {
      c.lambda = 0;
      return;
    }
    c.lambda = c.airTrapped / (AF_ST * q);
    c.inject(q, injectionDuration(q) * DEG);
    this.fuelAcc += q;
  }

  private onExhaustOpens(c: MarineCylinder, i: number): void {
    const pOpen = c.p;
    c.closeCycle();
    if (c.exhM > 0) c.egtRaw = c.exhH / c.exhM;
    c.exhH = c.exhM = 0;
    c.imep = c.workAcc / V_DISP;
    c.workAcc = 0;
    c.peakPLast = c.peakP;
    c.peakP = 0;
    if (c.lastInjected > 0) {
      c.fireRate += ((c.lastFired ? 1 : 0) - c.fireRate) * 0.3;
      // soot: fuel that found no air in time, and the haze of any charge that was short of air
      const short = c.lambda > 0 ? smoothstep(1.5, 1.0, c.lambda) : 0;
      this.sootAcc += clamp01(c.lastSoot * 7 + 0.55 * short * short);
      this.rawAcc += clamp01(c.lastRaw * 1.2);
    } else {
      c.fireRate *= 0.8;
    }
    this.smokeN++;
    this.signal('exhaust', { cyl: i, p: pOpen, fired: c.lastFired ? 1 : 0 });
  }

  // ─────────────────────────────── slow loop ───────────────────────────────

  private slow(dt: number): void {
    const inp = this.inputs;
    const amb = (this.amb = this.ambient());
    const rpm = this.omega * 9.549297;
    const rpmAbs = Math.abs(rpm);
    this.rpmShown = Math.abs(rpm) < 0.05 ? 0 : approach(this.rpmShown, rpm, dt, 0.22);
    const w = this.omega;
    const cyl = this.cyl;
    const thermal = dt * clamp(inp.warmup, 1, 30);

    // ── pumps ──
    const visc = oilViscosity(this.Toil - K0);
    const oilTarget = inp.oilPump >= 0.5 ? OIL_PRESSURE * (0.9 + 0.1 * Math.min(2, visc)) : 0;
    this.oilPressure = approach(this.oilPressure, oilTarget, dt, oilTarget > this.oilPressure ? 1.6 : 2.5);
    const waterRuns = inp.waterPump >= 0.5 && !this.faults.waterPump;
    this.waterPressure = approach(this.waterPressure, waterRuns ? WATER_PRESSURE : 0, dt, waterRuns ? 1.2 : 2.5);
    const waterFlow = clamp01(this.waterPressure / (0.8 * WATER_PRESSURE));
    this.fuelPressure = approach(this.fuelPressure, inp.fuelPump >= 0.5 ? FUEL_PRESSURE : 0, dt, inp.fuelPump >= 0.5 ? 1.0 : 3);

    // ── turning gear: its pinion can only mesh with a flywheel that stands still ──
    if (inp.turningGear < 0.5) this.locked = false;
    else if (!this.locked) {
      if (rpmAbs < 1) this.locked = true;
      else this.msg('warn', 'The turning gear cannot mesh with a turning flywheel: stop the engine and wait for the shaft to stand.', 'gear-turning', 10);
    }

    // ── reversing gear ──
    const orderDir = inp.direction >= 0.5 ? -1 : 1;
    if (this.camPos !== orderDir && dt > 0) {
      this.camPos = slew(this.camPos, orderDir, 0.55 * dt);
      if (this.camPos === orderDir) {
        this.signal('clunk', {});
        this.msg('info', `Reversing gear over: the fuel pumps and the air distributor are set for ${orderDir > 0 ? 'AHEAD' : 'ASTERN'}.`, 'reversed', 1);
      }
    }
    const settled = Math.abs(this.camPos) === 1;
    if (settled) this.dirCam = this.camPos;
    const dirCam = this.dirCam;
    const rpmDir = rpm * dirCam;

    // ── starting air ──
    const wantStart = inp.start >= 0.5;
    const tripped = this.tripOverspeed || this.tripOil;
    let blocked = '';
    if (wantStart) {
      if (this.locked) blocked = 'the turning gear is engaged';
      else if (inp.airValve < 0.5) blocked = 'the main starting air valve is shut';
      else if (!settled) blocked = 'the reversing gear is still moving';
      else if (tripped) blocked = 'a shut-down is waiting to be reset';
      else if (this.pStart < 2.5e5) blocked = 'the starting air bottles are empty';
    }
    this.startBlocked = blocked;
    if (blocked) this.msg('warn', `Start blocked: ${blocked}.`, `blocked-${blocked}`, 5);
    const airWanted = wantStart && !blocked && rpmDir < START_RPM;
    if (airWanted && !this.airOn) this.signal('airOn', {});
    this.airOn = airWanted;
    this.airTime = wantStart && !blocked ? this.airTime + dt : 0;
    // the compressors refill the bottles
    if (this.pStart < 25e5) this.compressorOn = true;
    else if (this.pStart >= START_AIR_PRESSURE) this.compressorOn = false;
    if (this.compressorOn) this.pStart = Math.min(START_AIR_PRESSURE, this.pStart + COMPRESSOR_RATE * dt);
    if (this.faults.airLeak) this.pStart = Math.max(amb.p, this.pStart - 0.18e5 * dt * (this.pStart / START_AIR_PRESSURE));

    // ── auxiliary blowers ──
    {
      const mode = Math.round(inp.blowers);
      const gauge = this.pMan - amb.p;
      const needed = inp.lever >= LEVER_STOP || wantStart || rpmAbs > 3;
      let on = this.blowerOn;
      if (mode === 2) on = true;
      else if (mode === 1) {
        if (!needed) on = false;
        else if (gauge < 0.45e5) on = true;
        else if (gauge > 0.65e5) on = false;
      } else on = false;
      if (this.faults.blowers) on = false;
      this.blowerOn = on;
      this.blowerSpeed = approach(this.blowerSpeed, on ? 1 : 0, dt, on ? 2.2 : 4);
    }

    // ── governor ──
    const stop = inp.lever < LEVER_STOP;
    let target = stop ? 0 : clamp(inp.lever, MIN_RPM, 132);
    this.barred = target > BARRED.from && target < BARRED.to;
    if (this.barred) target = BARRED.from;
    if (this.slowdown && target > SLOWDOWN_RPM) target = SLOWDOWN_RPM;
    this.speedSet = target;
    this.soiDeg = INJECTION_ADVANCE + clamp(inp.timing, -6, 6);
    const fuelOk = !stop && !tripped && settled && this.fuelPressure > 0.3 * FUEL_PRESSURE && rpmDir > (this.fuelOn ? 4 : FIRING_RPM);
    if (!fuelOk) {
      this.govI = 0;
      this.indexCmd = 0;
      this.speedRef = Math.max(0, rpmDir);
      this.indexLimit = 1;
      this.limitedBy = 0;
    } else {
      if (!this.fuelOn) {
        this.govI = START_INDEX;
        this.speedRef = Math.max(rpmDir, 0.6 * MIN_RPM);
      }
      // above full manoeuvring speed the load is put on slowly
      const up = this.speedRef < 100 ? 4.5 : 1.2;
      this.speedRef = slew(this.speedRef, target, (target > this.speedRef ? up : 9) * dt);
      // no more fuel than the shaft may carry at this speed, nor than the air in the cylinders can burn
      const byTorque = clamp(0.3 + 0.8 * (rpmDir / RATED_RPM), 0.3, 1);
      const gauge = (this.pMan - amb.p) / 1e5;
      const byAir = clamp(Math.min(0.34 + 0.4 * gauge, 0.52 + 0.2 * gauge), 0.34, 1);
      if (inp.limiters >= 0.5) {
        this.indexLimit = Math.min(byTorque, byAir);
        this.limitedBy = byTorque <= byAir ? 1 : 2;
      } else {
        this.indexLimit = 1;
        this.limitedBy = 0;
      }
      const err = (this.speedRef - this.rpmShown * dirCam) / RATED_RPM;
      // a slow engine answers late, one firing at a time: the governor is gentler with it
      const gain = clamp(rpmDir / RATED_RPM, 0.3, 1);
      this.govI = clamp(this.govI + GOV_KI * gain * err * dt, 0, this.indexLimit);
      this.indexCmd = clamp(GOV_KP * gain * err + this.govI, 0, this.indexLimit);
    }
    this.fuelOn = fuelOk;
    this.index = approach(this.index, this.indexCmd, dt, fuelOk ? 0.15 : 0.05);

    // ── per-cylinder measurements ──
    let fr = 0;
    let peak = 0;
    let headHeat = 0;
    let oilHeat = 0;
    const oilFlow = clamp01(this.oilPressure / (0.7 * OIL_PRESSURE));
    for (let i = 0; i < N_CYL; i++) {
      const c = cyl[i];
      fr += c.fireRate;
      if (c.peakPLast > peak) peak = c.peakPLast;
      if (dt > 0) {
        // metal of the combustion space, between the gas, the jacket water and the oil inside the piston
        const toWater = H_HEAD_WATER * (0.12 + 0.88 * waterFlow) * (c.Th - this.Tcool);
        const toOil = H_HEAD_OIL * (0.1 + 0.9 * oilFlow) * (c.Th - this.Toil);
        // the thermal speed hurries the metal exactly as much as the water and oil it trades heat with
        c.qFlow += (c.qAcc / dt - c.qFlow) * (1 - Math.exp(-dt / 0.8));
        c.Th += ((c.qFlow - toWater - toOil) * thermal) / C_HEAD;
        c.qAcc = 0;
        headHeat += toWater;
        oilHeat += toOil;
        const still = rpmAbs < 5;
        c.egt = approach(c.egt, still ? c.Th : c.egtRaw, dt, still ? 40 : 2.5);
      }
    }
    fr /= N_CYL;
    this.running = rpmAbs > 10 && fr > 0.3 && this.fuelOn;

    // ── friction ──
    const viscF = Math.pow(visc, 0.5);
    const fmep = FMEP_STATIC * (0.8 + 0.2 * viscF) + FMEP_SPEED * (rpmAbs / RATED_RPM) * viscF;
    this.frictionTorque = (fmep * V_DISP_TOTAL) / TWO_PI;

    // ── pressure losses in the ducts ──
    const flow = Math.max(0, this.turbo.flowC);
    this.filterDrop = FILTER_K * flow * flow;
    this.coolerDrop = COOLER_K * flow * flow;
    this.stackDrop = STACK_K * this.turbo.flowT * this.turbo.flowT;

    if (dt <= 0) {
      this.publish(fr, peak);
      return;
    }

    // ── the sea: in a seaway the stern lifts and the propeller comes part of the way out ──
    {
      const sea = clamp01(inp.seaState);
      const s = Math.max(0, Math.sin((TWO_PI * this.time) / WAVE_PERIOD));
      this.immersion = 1 - 0.6 * sea * s * s * s;
    }

    // ── averages over the slow step ──
    const tq = this.accT > 0 ? this.torqueAcc / this.accT : 0;
    const th = this.accT > 0 ? this.thrustAcc / this.accT : 0;
    this.torqueAcc = this.thrustAcc = this.accT = 0;
    this.torque = approach(this.torque, tq * SHAFT_EFF, dt, 1.2);
    this.power = (this.torque * this.rpmShown) / 9.549297;
    this.thrust = approach(this.thrust, th, dt, 1.2);
    this.propTorque = this.load.torque * this.immersion;
    this.fuelRate = approach(this.fuelRate, this.fuelAcc / dt, dt, 1.5);
    this.fuelUsed += this.fuelAcc;
    this.fuelAcc = 0;
    this.airFlow = approach(this.airFlow, this.airAcc / dt, dt, 0.5);
    this.scavDrop = approach(this.scavDrop, this.pMan - this.pEx, dt, 1);
    this.airAcc = 0;
    if (this.smokeN > 0) {
      const soot = this.sootAcc / this.smokeN;
      const raw = this.rawAcc / this.smokeN;
      const k = 1 - Math.exp(-this.smokeN / 4);
      this.smoke += (soot - this.smoke) * k;
      this.white += (raw - this.white) * k;
      this.sootAcc = this.rawAcc = 0;
      this.smokeN = 0;
    } else if (rpmAbs < 5) {
      this.smoke = approach(this.smoke, 0, dt, 2);
      this.white = approach(this.white, 0, dt, 2);
    }

    // ── the ship ──
    {
      const k = HULL_K * clamp(inp.hull, 0.5, 2) * (1 + 0.5 * clamp01(inp.seaState));
      const v = this.shipV;
      if (inp.moored >= 0.5) {
        this.shipV = approach(v, 0, dt, 1.5);
      } else {
        const push = th * (1 - THRUST_DEDUCTION) - k * v * Math.abs(v);
        this.shipV = v + (push / SHIP_MASS) * dt * clamp(inp.shipRate, 1, 30);
      }
    }

    // ── exhaust: gas, thermometer and metal ──
    {
      const gas = this.exT;
      const turning = rpmAbs > 5;
      this.Tegt = approach(this.Tegt, turning ? gas : this.Tpipe, dt, 3);
      const flowing = clamp01(this.turbo.flowT / 12);
      this.Tpipe = approach(this.Tpipe, turning ? amb.T + 0.8 * (gas - amb.T) : amb.T, thermal, turning ? 260 - 160 * flowing : 3000);
      this.Tturbine = approach(this.Tturbine, turning ? amb.T + 0.6 * (0.5 * (gas + this.turbo.T4) - amb.T) : amb.T, thermal, turning ? 320 - 190 * flowing : 3500);
      // the receiver takes heat out of slow-moving gas
      this.exT -= (this.exT - this.Tpipe) * (1 - Math.exp(-dt / (1.5 + 10 * flowing)));
      // and the scavenge receiver sits between the engine room and the engine
      this.Tman += (0.5 * (amb.T + this.Tman) - this.Tman) * (1 - Math.exp(-dt / 30));
    }

    // ── a fire in the scavenge box ──
    {
      const burning = this.faults.scavFire && rpmAbs > 20;
      this.fire = approach(this.fire, burning ? 1 : 0, dt, burning ? 5 : 9);
      if (!burning && this.fire < 0.01) this.fire = 0;
    }

    // ── jacket water and oil ──
    {
      const Tc = this.Tcool - K0;
      this.heaterOn = inp.preheat >= 0.5 && waterFlow > 0.5 && Tc < (this.heaterOn ? 64 : 60);
      this.waterValve = approach(this.waterValve, smoothstep(76, 84, Tc), dt, 5);
      const sink = inp.sea + K0 + 14;
      const cooled = UA_WATER_COOLER * this.waterValve * waterFlow * Math.max(0, this.Tcool - sink);
      const shell = 900 * (this.Tcool - amb.T);
      // with the pump stopped only the water round the liners takes the heat
      const mass = C_WATER * (0.1 + 0.9 * waterFlow);
      this.Tcool += ((headHeat + (this.heaterOn ? PREHEATER : 0) - cooled - shell) * thermal) / mass;
      if (this.Tcool > 403) this.Tcool = 403;

      const To = this.Toil - K0;
      this.oilValve = approach(this.oilValve, smoothstep(42, 50, To), dt, 5);
      const frictionHeat = 0.6 * this.frictionTorque * Math.abs(w);
      const oilCooled = UA_OIL_COOLER * this.oilValve * oilFlow * Math.max(0, this.Toil - sink);
      // warm jacket water warms the oil in the sump a little through the iron between them
      const fromFrame = 500 * (this.Tcool - this.Toil);
      this.Toil += ((frictionHeat + oilHeat + fromFrame - oilCooled - 500 * (this.Toil - amb.T)) * thermal) / C_OIL;
    }

    this.diagnose(dt, rpm, rpmDir);
    this.publish(fr, peak);
  }

  private diagnose(dt: number, rpm: number, rpmDir: number): void {
    const inp = this.inputs;
    const rpmAbs = Math.abs(rpm);
    const way = this.dirCam > 0 ? 'ahead' : 'astern';
    if (this.running) this.runTime += dt;
    if (this.running && !this.wasRunning) this.msg('good', `The engine is firing and running ${way}. Release the start button.`, 'running', 3);
    if (!this.running && this.wasRunning) {
      let why = '';
      let level: MessageLevel = 'info';
      if (this.tripOverspeed) why = 'The overspeed trip has shut the fuel off.';
      else if (this.tripOil) why = 'Shut down for want of lubricating oil pressure.';
      else if (inp.lever < LEVER_STOP) why = rpmAbs > 12 && Math.abs(this.shipV) > 3 * KNOT ? 'Fuel off. The ship is still moving: the water turns the propeller, and the propeller the engine.' : 'Fuel off.';
      else if (Math.abs(this.camPos) !== 1) why = 'Fuel off while the reversing gear shifts.';
      else if (this.fuelPressure < 0.3 * FUEL_PRESSURE) why = 'The fuel pumps are off: the injection pumps ran dry.';
      else {
        why = 'It stalled.';
        level = 'warn';
      }
      this.msg(level, `Engine no longer firing. ${why}`, 'stopped', 2);
      this.runTime = 0;
    }
    this.wasRunning = this.running;

    // hints while starting
    // not for the little swing back off the last compression as the engine comes to rest
    if (this.airOn && rpmDir < -10) this.msg('info', `Starting air against the rotation: the engine is still turning ${this.dirCam > 0 ? 'astern' : 'ahead'}, and the air now brakes it.`, 'braking', 12);
    if (this.airOn && this.airTime > 3 && !this.running) {
      if (Math.abs(this.rpmShown) < 12) this.msg('warn', 'Too little air pressure left to turn the engine over fast enough to fire.', 'hint-air', 10);
      else if (inp.lever < LEVER_STOP) this.msg('info', 'Turning on air only: the speed lever is at STOP, so no fuel is injected. The air comes out of the cylinders far below freezing, having given up its heat as work.', 'hint-lever', 20);
      else if (this.fuelPressure < 0.3 * FUEL_PRESSURE) this.msg('warn', 'Turning on air without fuel: switch on the fuel pumps.', 'hint-fuel', 10);
      else if (this.airTime > 6 && rpmDir > FIRING_RPM) this.msg('info', 'The fuel is not lighting yet: the cylinders are cold. Each compression warms them a little.', 'hint-cold', 10);
    }
    // a stopping engine rocks back on its last compression: only a steady turn the wrong way counts
    this.wrongWayTime = rpmDir < -3 && Math.abs(this.camPos) === 1 ? this.wrongWayTime + dt : 0;
    if (!this.airOn && inp.lever >= LEVER_STOP && !this.fuelOn && this.wrongWayTime > 1.5) {
      this.msg('info', `The engine is set ${way} but still turns the other way, driven by the propeller. No fuel is given until it turns ${way}: brake it with starting air.`, 'wrong-way', 20);
    }
    if (this.pStart < 12e5) this.msg('warn', 'Starting air below 12 bar: not many starts left.', 'air-low', 40);

    // protective devices
    if (rpmAbs > OVERSPEED_RPM && !this.tripOverspeed) {
      this.tripOverspeed = true;
      this.msg('alert', `Overspeed at ${Math.round(rpmAbs)} rpm: the fuel is shut off. Bring the lever to STOP and reset.`, 'trip-os', 5);
    }
    if (rpmAbs > 10 && this.oilPressure < 1.2e5) this.noOilTime += dt;
    else this.noOilTime = 0;
    if (this.noOilTime > 3 && !this.tripOil) {
      this.tripOil = true;
      this.msg('alert', 'No lubricating oil pressure with the engine turning: shut down before the bearings and crossheads run dry.', 'trip-oil', 5);
    }
    const Tc = this.Tcool - K0;
    const hot = Tc > JACKET_ALARM;
    const fire = this.fire > 0.5;
    if (!this.slowdown && (hot || fire)) {
      this.slowdown = true;
      this.msg('alert', fire ? `Fire in the scavenge box of unit ${FIRE_CYL + 1}: automatic slow-down.` : 'Jacket water too hot: automatic slow-down.', 'slowdown', 5);
    } else if (this.slowdown && Tc < JACKET_ALARM - 7 && this.fire < 0.15) {
      this.slowdown = false;
      this.msg('good', 'Slow-down cleared: the speed lever has the engine again.', 'slowdown-off', 5);
    }

    if (this.running) {
      if (this.smoke > 0.45) this.msg('warn', 'Black smoke: more fuel is going in than the air in the cylinders can burn.', 'smoke', 25);
      if (this.runTime > 8 && Tc < 45) this.msg('warn', 'Running on cold jackets. A cold liner wears fast and cracks easily: the jacket water should be preheated to about 60 °C before starting.', 'cold', 120);
      if (this.faults.fuelPump && this.runTime > 6) this.msg('info', `The exhaust of unit ${DEAD_CYL + 1} is far cooler than the others: it is not firing.`, 'dead-cyl', 60);
      if (this.immersion < 0.75) this.msg('warn', 'The propeller is coming out of the water on every wave: with nothing to push against, the engine races before the governor can take the fuel off.', 'racing', 60);
      if (this.barred) this.msg('info', `${BARRED.from} to ${BARRED.to} rpm is a barred range: the shafting twists in resonance there. The governor holds the engine just below it.`, 'barred', 60);
      if (this.scavDrop < 600 && this.blowerSpeed < 0.3 && this.pMan - this.amb.p < 0.3e5 && this.runTime > 5) this.msg('warn', 'The scavenge air is at no higher pressure than the exhaust: hardly any fresh air gets into the cylinders. The auxiliary blowers should be running.', 'no-scav', 30);
    }
    if (this.inputs.start >= 0.5 && this.running && this.runTime > 4) this.msg('info', 'The engine is running on fuel: release the start button.', 'release', 15);
  }

  private publish(fireRate: number, peak: number): void {
    const o = this.outputs;
    const amb = this.amb;
    const rpm = this.rpmShown;
    const dir = this.dirCam;
    o.rpm = rpm;
    o.rpmAbs = Math.abs(rpm);
    o.running = this.running ? 1 : 0;
    o.fireRate = fireRate;
    o.camPos = this.camPos;
    o.astern = dir < 0 ? 1 : 0;
    o.reversing = Math.abs(this.camPos) !== 1 ? 1 : 0;
    o.wrongWay = this.wrongWayTime > 1.5 ? 1 : 0;
    o.speedSet = this.speedSet * dir;
    o.speedRef = this.speedRef * dir;
    o.index = this.index;
    o.indexLimit = this.indexLimit;
    const limited = this.fuelOn && this.indexLimit < 0.995 && this.index >= this.indexLimit - 0.012;
    o.limited = limited ? this.limitedBy : 0;
    o.timing = this.soiDeg;
    o.scavPressure = this.pMan - amb.p;
    o.scavTemp = this.Tman - K0;
    o.scavBoxTemp = this.Tman - K0 + 330 * this.fire;
    o.exhaustPressure = this.pEx - amb.p;
    o.scavDrop = this.scavDrop;
    o.turboRpm = this.turbo.rpm;
    o.airFlow = Math.max(0, this.airFlow);
    o.compressorTemp = this.turbo.T2 - K0;
    o.turbineInlet = this.Tegt - K0;
    o.funnelTemp = (this.running ? this.turbo.T4 : this.Tturbine) - K0;
    o.blowers = this.blowerSpeed;
    let lam = 0;
    let n = 0;
    let lo = 1e9;
    let hi = 0;
    let mip = 0;
    let comp = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      const e = c.egt - K0;
      o[`egt${i + 1}`] = e;
      o[`pmax${i + 1}`] = c.peakPLast;
      if (e < lo) lo = e;
      if (e > hi) hi = e;
      if (c.lambda > 0) {
        lam += c.lambda;
        n++;
      }
      mip += c.imep;
      if (c.pCompression > comp) comp = c.pCompression;
    }
    o.egtSpread = hi - lo;
    o.lambda = n > 0 && this.running ? Math.min(9.9, lam / n) : 0;
    o.smoke = this.smoke;
    o.whiteSmoke = this.white;
    o.peakPressure = Math.abs(rpm) > 5 ? peak : 0;
    o.compressionPressure = Math.abs(rpm) > 5 ? comp : 0;
    o.mip = this.running ? mip / N_CYL : 0;
    o.torque = this.torque * dir;
    o.power = Math.max(0, this.power);
    o.fuelMass = this.fuelRate;
    o.fuelFlow = this.fuelRate / FUEL_DENSITY;
    o.sfc = this.power > 100e3 ? (this.fuelRate / this.power) * 3.6e9 : 0;
    o.efficiency = this.power > 300e3 && this.fuelRate > 0 ? this.power / (this.fuelRate * LHV_DIESEL) : 0;
    o.fuelPressure = this.fuelPressure;
    o.thrust = this.thrust;
    o.thrustKN = this.thrust / 1e3;
    o.shipSpeed = this.shipV;
    o.knots = this.shipV / KNOT;
    o.slip = Math.abs(rpm) > 8 ? 1 - this.shipV / ((rpm / 60) * 0.85 * PROP_D) : 0;
    o.immersion = this.immersion;
    o.startAir = this.pStart - amb.p;
    o.airOn = this.airOn ? 1 : 0;
    o.compressor = this.compressorOn ? 1 : 0;
    o.turningGear = this.locked ? 1 : 0;
    o.oilPressure = this.oilPressure;
    o.oilTemp = this.Toil - K0;
    o.waterPressure = this.waterPressure;
    o.coolant = this.Tcool - K0;
    o.heater = this.heaterOn ? 1 : 0;
    o.tripOverspeed = this.tripOverspeed ? 1 : 0;
    o.tripOil = this.tripOil ? 1 : 0;
    o.slowdown = this.slowdown ? 1 : 0;
    o.barred = this.barred && this.running ? 1 : 0;
    o.fire = this.fire;
  }
}
