import type { EngineSim, MessageLevel } from '../../core/types';
import { DEG, TAU, approach, clamp, clamp01, slew, smoothstep, wrap } from '../../core/mathx';
import { R_AIR, atmosphere } from '../../core/atmosphere';
import { AF_ST, CylinderStep, DieselCylinder, type DieselTune, LHV_DIESEL } from '../shared/diesel';
import { orifice } from '../shared/gasdyn';
import { SimBase } from '../shared/simBase';
import { INPUT_DEFAULTS } from './inputs';
import {
  BLOWER_RATIO,
  BORE,
  COACH_MASS,
  COOLANT_ALARM,
  CRACK_CYL,
  DEAD_CYL,
  DEAD_GAP,
  ENGINES_IN_LOCO,
  EXHAUST,
  FIRE_ANGLE,
  FUEL_MAX,
  IDLE_RPM,
  INJECTION_ADVANCE,
  INLET,
  LINE_SPEED,
  LOCO_MASS,
  N_CYL,
  OVERSPEED_RPM,
  PISTON_AREA,
  RATED_POWER,
  RATED_RPM,
  STROKE,
  V_DISP,
  V_DISP_TOTAL,
  cylName,
  cylinderVolume,
  exhaustTravel,
  handleLoad,
  handleRpm,
  injectionDuration,
  inletTravel,
  portArea,
  trainResistance,
} from './params';

/**
 * Simulation of a Napier Deltic with its main generator, which feeds either a
 * bank of resistors or the motors of a train.
 *
 * Each of the eighteen cylinders is followed through its two-stroke cycle a
 * degree or two at a time (see `shared/diesel.ts`). The volume follows from
 * where its two pistons stand, 20 degrees of crank apart, and so do the
 * openings: the exhaust piston uncovers its ports first and covers them first,
 * and between those two moments the blower drives air through the tube from one
 * end to the other. The blower is geared to the crankshafts, so the air is
 * there at once; but it is there only in proportion to the speed.
 *
 * The slow loop holds the governor, the load regulator, the generator and the
 * train, the protective trips, water, oil and batteries, and the oil that
 * gathers in the exhaust collector drum while the engine idles.
 */

/** number of trace bins per turn (2 degrees each) */
export const BINS = 180;

const FIRE_RAD = FIRE_ANGLE.map((a) => a * DEG);
const K0 = 273.15;
const RPM = 9.549297;

// ── gas path ──
const V_CHEST = 0.12; // blower outlet, the three trunks and the chambers round the inlet ports, m3
const V_EX = 0.25; // the three manifolds and the collector drum, m3
const CD_INLET = 0.68;
const CD_EXHAUST = 0.72;
const A_RING = 6e-7; // ring blow-by per cylinder, past both pistons
const A_STACK = 0.05; // drum outlet and stack, as one orifice, m2
const M_STACK = 0.12; // what the stack and its silencer hold, kg
const FILTER_K = 150; // Pa per (kg/s)2 through the air filters
const A_STILL = 0.02; // the way through a blower that stands still, m2
const GAMMA_EX = 1.33;
/** the blower: most pressure it can make at rated speed (Pa), the flow at which that is all used up (kg/s), and its efficiency */
const BLOWER_HEAD = 0.355e5;
const BLOWER_FLOW = 7.4;
const BLOWER_ETA = 0.68;

const TUNE: DieselTune = {
  premixAngle: 3 * DEG,
  premixTime: 0.0007,
  diffusionAngle: 11 * DEG,
  diffusionTime: 0.0024,
  premixShare: 0.65,
  delayK: 1.3,
  heatK: 0.9,
  scavExp: 2.4,
  eta: 0.985,
};

// ── rotating masses and losses ──
// There is no flywheel: with a power stroke every 20 degrees it does not need one.
const J_ENGINE = 34; // three crankshafts, gears and the generator's armature, kg m2
const FMEP_STATIC = 0.36e5;
const FMEP_SPEED = 0.7e5; // more at rated speed with warm oil
const ACCESSORY_POWER = 14e3; // oil and water pumps, camshafts, at rated speed
const FAN_POWER = 24e3; // the radiator fan, driven by a shaft

// ── main generator and what it feeds ──
export const GENERATOR_EFF = 0.93;
/** What one generator gives: published 660 V at the end of its field, 1650 A without a time limit. */
export const GEN_VOLTS = 660;
export const GEN_AMPS = 1650;
const GRID_OHMS = 0.4;
/** six motors in parallel across both generators in series */
const MOTOR_OHMS = 0.03;
/** volts for each m/s with the iron of the motors saturated, and the current that gets them most of the way there */
const MOTOR_FLUX = 104;
const MOTOR_KNEE = 900;
const MOTOR_EFF = 0.935;
/** most current the control lets through at full handle, A */
const START_AMPS = 2450;
const FULL_BRAKE = 0.9; // m/s2
const ROTATING = 1.05; // turning wheels and armatures count as this much more mass

// ── governor ──
const GOV_KP = 6;
const GOV_KI = 9;

// ── fuel, oil, water, batteries ──
const FUEL_DENSITY = 0.84; // kg per litre
export const TANK_CAPACITY = 750; // litres
export const FUEL_PRESSURE = 2.5e5;
const OIL_RELIEF = 5.2e5;
const PRELUBE_PRESSURE = 1.4e5;
/** Water in the header tank, litres. */
export const HEADER = 100;
const HEADER_LOW = 30;
const BATTERY_VOLTS = 96;
const BATTERY_AH = 420;
const STARTER_STALL_TORQUE = 6000;
const STARTER_FREE_SPEED = 25; // rad/s
const STARTER_STALL_AMPS = 1700;
const BATTERY_R = 0.016;

const C_COOLANT = 2.3e6; // water and the metal it sits in, J/K
const C_OIL = 1.1e6;
const C_LINER = 1.4e4; // one liner with its two piston crowns
const H_LINER_WATER = 620; // W/K
const H_LINER_OIL = 180; // the oil that cools the pistons from inside
const UA_OIL_COOLER = 9e3;
const UA_RADIATOR = 1.2e3; // with the fan stopped
const UA_FAN = 22e3;

// ── oil in the exhaust ──
/** what gets past the pistons into the exhaust at idle, litres per second */
const OIL_CARRY = 8 / 3600;
/** the drains of the drum empty it to 1/e in this time, s */
const DRAIN_TIME = 900;
/** with this much oil in the drum the exhaust can set it on fire, litres */
export const FIRE_OIL = 5;
const FIRE_TEMP = 300 + K0;

const MAX_DTHETA = 1.6 * DEG;
const SLOW_DT = 0.002;

function oilViscosity(Tc: number): number {
  // relative to oil at 80 C
  return clamp(Math.exp((80 - Tc) / 38), 0.6, 16);
}

/** Flux in the motors, as a share of the most the iron takes. */
const flux = (amps: number): number => 1 - Math.exp(-Math.max(0, amps) / MOTOR_KNEE);

export class DelticCylinder extends DieselCylinder {
  /** metal of the liner and the two crowns, K */
  Th = 288;
  qAcc = 0;
  /** exhaust gas temperature at the ports, K: as it leaves, and as the thermocouple reads it */
  egtRaw = 288;
  egt = 288;
  /** fresh air caught when the inlet ports closed, kg */
  airTrapped = 0;
  /** air excess ratio of the last injection */
  lambda = 0;
  fuelLast = 0;
  imep = 0;
  peakPLast = 0;
  fireRate = 0;
  /** how much fuel went off at once on the last ignition, share of a full injection */
  knock = 0;
  /** pressure when the inlet ports closed, Pa */
  pTrapped = 101325;

  readonly trP = new Float32Array(BINS);
  readonly trT = new Float32Array(BINS);
  readonly trHeat = new Float32Array(BINS);
  readonly trBurned = new Float32Array(BINS);
  readonly trIn = new Float32Array(BINS);
  readonly trEx = new Float32Array(BINS);
  readonly trSpray = new Float32Array(BINS);
}

export { INPUT_DEFAULTS };

export const FAULT_IDS = ['injector', 'liner', 'blower', 'drains', 'fan', 'pumps', 'governor', 'battery'] as const;
const ENVIRONMENT = ['altitude', 'oat', 'warmup', 'coaches', 'gradient', 'haste'];

export class DelticSim extends SimBase implements EngineSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};

  // crankshafts: one angle and one speed for all three, geared together
  theta = 0;
  omega = 0;
  readonly cyl: DelticCylinder[] = [];

  amb = { p: 101325, T: 288.15, rho: 1.225 };

  // gas path
  chestM = 0;
  chestBurned = 0;
  Tchest = 288;
  pChest = 101325;
  /** speed of the blower wheel, rad/s, and the air going through it, kg/s */
  blowerW = 0;
  blowerFlow = 0;
  /** air temperature behind the blower, K */
  Tblower = 288;
  exM = 0;
  exT = 288;
  exX = 0;
  pEx = 101325;
  /** exhaust temperature in the drum as the thermocouple reads it, K */
  Tegt = 288;
  /** metal of the manifolds and of the drum, K */
  Tpipe = 288;
  Tdrum = 288;
  /** exhaust standing in the stack, kg */
  private stackM = 0;
  /** exhaust going up the stack, kg/s */
  stackFlow = 0;
  /** air flow into the engine, kg/s, averaged */
  airFlow = 0;
  /** opacity of the exhaust at the stack, 0..1: black (soot), white (unburned fuel or steam), blue (lubricating oil) */
  smoke = 0;
  white = 0;
  blue = 0;
  /** lubricating oil lying in the collector drum, litres */
  drumOil = 0;
  /** how fiercely it burns, 0..1 */
  fire = 0;

  // governor
  handle = 0;
  speedRef = 0;
  rack = 0;
  rackCmd = 0;
  private govI = 0;
  /** pressure of the governor's own oil, 0..1: without it nothing moves the racks */
  govOil = 0;
  stopping = false;
  tripOverspeed = false;
  tripOil = false;
  tripWater = false;
  hot = false;

  // main generator
  loadRef = 0;
  /** electrical output, W */
  loadPower = 0;
  /** position of the load regulator, 1 = full field */
  regulator = 1;
  genVolts = 0;
  genAmps = 0;
  /** temperature of the resistor grid, K */
  Tgrid = 288;
  excited = false;

  // train
  /** m/s, m, and how fast it gains speed, m/s2 */
  v = 0;
  distance = 0;
  accel = 0;
  /** pull at the rims of all driven wheels, N */
  pull = 0;
  /** it pulls, and stands still all the same */
  private held = false;
  /** traction motor windings, K */
  Tmotor = 288;

  // fluids and metal
  Tcool = 288;
  Toil = 288;
  oilPressure = 0;
  prelube = false;
  /** water in the header tank, litres */
  water = HEADER;
  tank = TANK_CAPACITY;
  fuelPressure = 0;
  pumpOn = false;
  thermostat = 0;
  /** speed of the radiator fan, 1 = as at 1500 rpm */
  fanSpeed = 0;

  // batteries and starting
  soc = 0.92;
  volts = BATTERY_VOLTS;
  amps = 0;
  starterOn = false;
  starterHeat = 0;
  charging = false;
  crankTime = 0;

  running = false;
  runTime = 0;
  /** how long it has been running with hardly any load, s of the slow processes */
  idleTime = 0;
  /** shaft torque and power delivered to the generator, averaged */
  torque = 0;
  power = 0;
  fuelRate = 0;
  /** power the gas gives to the eighteen exhaust pistons and to the eighteen inlet pistons, W, averaged */
  exhaustPower = 0;
  inletPower = 0;

  private wasRunning = false;
  private starterTorque = 0;
  private starterFree = STARTER_FREE_SPEED;
  private frictionTorque = 0;
  private accTorque = 0;
  private genTorque = 0;
  private filterDrop = 0;
  private torqueAcc = 0;
  private torqueAccT = 0;
  private workEx = 0;
  private workIn = 0;
  private fuelAcc = 0;
  private airAcc = 0;
  private stackAcc = 0;
  private sootAcc = 0;
  private rawAcc = 0;
  private smokeN = 0;
  private hintCooldown = 0;
  private hotExhaust = 0;
  private slowAcc = 0;
  private io = new CylinderStep();

  constructor() {
    super();
    for (let i = 0; i < N_CYL; i++) this.cyl.push(new DelticCylinder());
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.reset();
  }

  // ───────────────────────────── public API ─────────────────────────────

  trigger(id: string): void {
    if (id === 'stop') {
      if (Math.abs(this.omega) > 2) {
        this.stopping = true;
        this.msg('info', 'Stop button: the governor pulls the fuel racks to no fuel.', 'stop', 3);
      }
    } else if (id === 'resetTrips') {
      if (this.tripOverspeed && this.omega * RPM > 300) {
        this.msg('warn', 'The overspeed trip cannot be reset while the engine is still turning fast.', 'reset-no', 3);
        return;
      }
      if (this.tripWater && this.water < HEADER_LOW) {
        this.msg('warn', 'The low-water trip will not reset: the header tank is still nearly empty.', 'reset-no', 3);
        return;
      }
      if (this.tripOverspeed || this.tripOil || this.tripWater) this.msg('good', 'Trips reset: the engine can be started again.', 'reset', 2);
      this.tripOverspeed = this.tripOil = this.tripWater = false;
    }
  }

  setFault(id: string, active: boolean): void {
    if (!(id in this.faults)) return;
    const was = this.faults[id];
    this.faults[id] = active;
    if (active === was) return;
    if (id === 'battery') this.soc = active ? 0.2 : 0.92;
    // a new liner, and the water made up
    if (id === 'liner' && !active) this.water = HEADER;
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
    this.theta = 8 * DEG;
    this.omega = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      c.fill(p, T, cylinderVolume(wrap(this.theta - FIRE_RAD[i], TAU)));
      c.Th = T;
      c.qAcc = 0;
      c.egtRaw = c.egt = T;
      c.airTrapped = 0;
      c.lambda = 0;
      c.fuelLast = 0;
      c.imep = 0;
      c.peakPLast = 0;
      c.fireRate = 0;
      c.knock = 0;
      c.pTrapped = p;
      c.trP.fill(p);
      c.trT.fill(T);
      c.trHeat.fill(0);
      c.trBurned.fill(0);
      c.trIn.fill(0);
      c.trEx.fill(0);
      c.trSpray.fill(0);
    }
    this.chestM = (p * V_CHEST) / (R_AIR * T);
    this.chestBurned = 0;
    this.Tchest = this.Tblower = T;
    this.pChest = p;
    this.blowerW = this.blowerFlow = 0;
    this.exM = (p * V_EX) / (R_AIR * T);
    this.exT = T;
    this.exX = 0;
    this.pEx = p;
    this.Tegt = this.Tpipe = this.Tdrum = T;
    this.stackM = 0;
    this.stackFlow = this.airFlow = 0;
    this.smoke = this.white = this.blue = 0;
    // a little is always left from the last time
    this.drumOil = 0.3;
    this.fire = 0;
    this.handle = 0;
    this.speedRef = 0;
    this.rack = this.rackCmd = 0;
    this.govI = 0;
    this.govOil = 0;
    this.stopping = false;
    this.tripOverspeed = this.tripOil = this.tripWater = this.hot = false;
    this.loadRef = this.loadPower = 0;
    this.regulator = 1;
    this.genVolts = this.genAmps = 0;
    this.Tgrid = T;
    this.excited = false;
    this.held = false;
    this.v = this.distance = this.accel = this.pull = 0;
    this.Tmotor = T;
    this.Tcool = this.Toil = T;
    this.oilPressure = 0;
    this.prelube = false;
    this.water = HEADER;
    this.tank = TANK_CAPACITY;
    this.fuelPressure = 0;
    this.pumpOn = false;
    this.thermostat = 0;
    this.fanSpeed = 0;
    this.soc = 0.92;
    this.volts = BATTERY_VOLTS;
    this.amps = 0;
    this.starterOn = false;
    this.starterHeat = 0;
    this.charging = false;
    this.crankTime = 0;
    this.running = this.wasRunning = false;
    this.runTime = this.idleTime = 0;
    this.torque = this.power = this.fuelRate = 0;
    this.exhaustPower = this.inletPower = 0;
    this.starterTorque = 0;
    this.frictionTorque = this.accTorque = this.genTorque = 0;
    this.filterDrop = 0;
    this.torqueAcc = this.torqueAccT = 0;
    this.workEx = this.workIn = 0;
    this.fuelAcc = this.airAcc = this.stackAcc = 0;
    this.sootAcc = this.rawAcc = 0;
    this.smokeN = 0;
    this.hintCooldown = 0;
    this.hotExhaust = 0;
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
      if (h > 5e-4 && (w > 1e-3 || this.starterOn)) h = 5e-4;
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
    while (t < 0.05) {
      this.step(2.5e-4);
      t += 2.5e-4;
      const d = wrap(this.theta - start, TAU);
      if (d >= 4 * DEG && d < Math.PI) break;
    }
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private ambient() {
    const a = atmosphere(this.inputs.altitude, 15);
    const T = this.inputs.oat + K0;
    return { p: a.p, T, rho: a.p / (R_AIR * T) };
  }

  /** What the blower would pass against the pressure in front of and behind it, kg/s. */
  private blowerMap(pIn: number, pOut: number, T: number): number {
    const n = (this.blowerW * RPM) / (RATED_RPM * BLOWER_RATIO);
    const dense = (pIn / 101325) * (288 / T);
    // the head falls with the square of the flow; a few pascals more keep the slope finite at a crawl
    const head = BLOWER_HEAD * dense * n * n + 60;
    const x = 1 - (pOut - pIn) / head;
    const full = BLOWER_FLOW * dense * (n + 0.02);
    return x >= 0 ? full * Math.sqrt(Math.min(1, x)) : -0.25 * full * Math.sqrt(Math.min(1, -x));
  }

  // ─────────────────────────────── fast loop ───────────────────────────────

  private fast(h: number): void {
    const amb = this.amb;
    const thetaOld = this.theta;
    const dTheta = this.omega * h;
    const rpm = this.omega * RPM;
    const cyl = this.cyl;

    // ── scavenge air: blower and chest ──
    let Tchest = this.Tchest;
    const pChest = (this.chestM * R_AIR * Tchest) / V_CHEST;
    this.pChest = pChest;
    const pEx = (this.exM * R_AIR * this.exT) / V_EX;
    this.pEx = pEx;
    {
      const pIn = amb.p - this.filterDrop;
      let want: number;
      if (this.blowerW > 6) want = this.blowerMap(pIn, pChest, amb.T);
      // a wheel that stands still is only a narrow place in the duct
      else want = pIn > pChest ? orifice(pIn, amb.T, pChest, A_STILL) : -orifice(pChest, Tchest, pIn, A_STILL);
      // the air in the trunks takes a moment to gather way
      this.blowerFlow += (want - this.blowerFlow) * (1 - Math.exp(-h / 0.004));
      let mc = this.blowerFlow * h;
      if (mc >= 0) {
        const pr = Math.max(1, pChest / pIn);
        this.Tblower = amb.T * (1 + (Math.pow(pr, 0.2857) - 1) / BLOWER_ETA);
        Tchest = (this.chestM * Tchest + mc * this.Tblower) / (this.chestM + mc);
        this.chestM += mc;
      } else {
        if (-mc > 0.2 * this.chestM) mc = -0.2 * this.chestM;
        this.chestBurned *= 1 + mc / this.chestM;
        this.chestM += mc;
      }
      this.airAcc += mc;
    }
    const xChest = this.chestBurned / this.chestM;

    const io = this.io;
    io.h = h;
    io.dAngle = Math.abs(dTheta);
    io.pIn = pChest;
    io.TIn = Tchest;
    io.xIn = xChest;
    io.pEx = pEx;
    io.TEx = this.exT;
    io.xEx = this.exX;
    io.aAir = 0;
    io.pLeak = amb.p;
    io.TLeak = this.Toil;
    io.speedTerm = Math.pow((Math.abs(rpm) * STROKE) / 30 + 1.4, 0.8);

    const soi = 360 - INJECTION_ADVANCE;
    let torqueGas = 0;
    let exIn = 0;
    let exH = 0;
    let exBurned = 0;
    let exBack = 0;

    for (let i = 0; i < N_CYL; i++) {
      const c = cyl[i];
      const aOld = wrap(thetaOld - FIRE_RAD[i], TAU);
      const aNew = aOld + dTheta;
      const dOld = aOld / DEG;
      const dNew = aNew / DEG;
      const deg = wrap(dNew, 360);

      const Vold = c.V;
      const pOld = c.p;
      const xe = exhaustTravel(aNew);
      const xi = inletTravel(aNew);
      io.Vnew = PISTON_AREA * (DEAD_GAP + xe + xi);
      io.aIn = CD_INLET * portArea(INLET, xi);
      io.aEx = CD_EXHAUST * portArea(EXHAUST, xe);
      io.Tw = c.Th;
      // two crowns and what they have uncovered of the liner
      io.wallArea = 2.1 * PISTON_AREA + Math.PI * BORE * (xe + xi + DEAD_GAP);
      // a crack lets gas out into the water
      io.aLeak = i === CRACK_CYL && this.faults.liner ? 9e-6 : A_RING;
      c.step(io, TUNE);

      const dV = io.Vnew - Vold;
      if (Math.abs(dTheta) > 1e-9) {
        torqueGas += (io.W - amb.p * dV) / dTheta;
        const pm = 0.5 * (pOld + c.p) - amb.p;
        this.workEx += pm * PISTON_AREA * (xe - exhaustTravel(aOld));
        this.workIn += pm * PISTON_AREA * (xi - inletTravel(aOld));
      }
      c.qAcc += io.qWall;

      // what passed the ports
      if (io.mIn > 0) {
        this.chestM -= io.mIn;
        this.chestBurned -= io.mIn * xChest;
      } else if (io.mIn < 0) {
        const back = -io.mIn;
        Tchest = (this.chestM * Tchest + back * c.T) / (this.chestM + back);
        this.chestM += back;
        this.chestBurned += io.mInBurned;
      }
      if (io.mEx > 0) {
        exIn += io.mEx;
        exH += io.mEx * io.TExOut;
        exBurned += io.mExBurned;
      } else if (io.mEx < 0) {
        exBack -= io.mEx;
      }

      // traces for the view
      const bin = Math.min(BINS - 1, Math.floor(deg / 2));
      c.trP[bin] = c.p;
      c.trT[bin] = c.T;
      c.trHeat[bin] = c.heatRate;
      c.trBurned[bin] = c.mBurned / (c.mAir + c.mBurned);
      c.trIn[bin] = io.mIn / h;
      c.trEx[bin] = io.mEx / h;
      c.trSpray[bin] = c.injLeft > 0 ? 1 : 0;

      // once-per-turn events
      if (dTheta > 0) {
        if (io.premixNow > 0) c.knock = io.premixNow / FUEL_MAX;
        if (dOld < soi && dNew >= soi) this.inject(c, i);
        if (dOld < EXHAUST.open && dNew >= EXHAUST.open) this.onExhaustOpens(c, i);
        if (dOld < INLET.close && dNew >= INLET.close) {
          c.airTrapped = c.mAir;
          c.pTrapped = c.p;
        }
        if (dOld < 180 && dNew >= 180) {
          c.imep = c.workAcc / V_DISP;
          c.workAcc = 0;
          c.peakPLast = c.peakP;
          c.peakP = 0;
        }
      }
    }
    if (this.chestM < 1e-4) this.chestM = 1e-4;
    if (this.chestBurned < 0) this.chestBurned = 0;
    this.Tchest = Tchest;

    // ── exhaust manifolds and drum: what came in, what went back, what leaves up the stack ──
    {
      const m0 = this.exM;
      const T0 = this.exT;
      let out = pEx > amb.p ? orifice(pEx, T0, amb.p, A_STACK) * h : 0;
      if (out > 0.3 * m0) out = 0.3 * m0;
      // a stopped engine draws the outside air in again
      const inn = pEx < amb.p ? orifice(amb.p, amb.T, pEx, A_STACK) * h : 0;
      // what comes back down the stack is first of all the exhaust that has just gone up it
      this.stackM = Math.min(M_STACK, this.stackM + out);
      const same = Math.min(inn, this.stackM);
      this.stackM -= same;
      let m1 = m0 + exIn - exBack - out + inn;
      if (m1 < 1e-5) m1 = 1e-5;
      let T1 = (m0 * T0 + GAMMA_EX * (exH - exBack * T0 - out * T0 + same * T0 + (inn - same) * amb.T)) / m1;
      if (T1 < 230) T1 = 230;
      else if (T1 > 1700) T1 = 1700;
      this.exX = clamp01((m0 * this.exX + exBurned - (exBack + out - same) * this.exX) / m1);
      this.exM = m1;
      this.exT = T1;
      this.stackAcc += out - inn;
    }

    // ── the three crankshafts, geared together ──
    this.theta = wrap(thetaOld + dTheta, TAU);
    let w = this.omega;
    let tStarter = 0;
    if (this.starterOn && w < this.starterFree) tStarter = this.starterTorque * (1 - w / this.starterFree);
    const drag = this.accTorque * Math.tanh(w / 4) + this.genTorque;
    const net = torqueGas + tStarter - drag;
    const tf = this.frictionTorque;
    if (w !== 0) {
      const wNew = w + ((net - Math.sign(w) * tf) / J_ENGINE) * h;
      // friction cannot reverse the motion by itself
      w = wNew * w < 0 && Math.abs(net) <= tf * 1.15 ? 0 : wNew;
    } else if (Math.abs(net) > tf * 1.15) {
      w = ((net - Math.sign(net) * tf) / J_ENGINE) * h;
    }
    this.omega = w;
    this.torqueAcc += (torqueGas - (w !== 0 ? Math.sign(w) * tf : 0) - this.accTorque * Math.tanh(w / 4)) * h;
    this.torqueAccT += h;
  }

  /** The cam lifts the pump plunger: one injection, of whatever quantity the rack is set for. */
  private inject(c: DelticCylinder, i: number): void {
    let q = this.rack * FUEL_MAX * clamp01(this.fuelPressure / (0.6 * FUEL_PRESSURE));
    if (this.faults.injector && i === DEAD_CYL) q = 0;
    if (this.tripOverspeed) q = 0;
    c.fuelLast = q;
    if (q < 1.5e-6) {
      c.lambda = 0;
      return;
    }
    c.lambda = c.airTrapped / (AF_ST * q);
    c.inject(q, injectionDuration(q) * DEG);
    this.fuelAcc += q;
  }

  private onExhaustOpens(c: DelticCylinder, i: number): void {
    const pOpen = c.p;
    c.closeCycle();
    if (c.exhM > 0) c.egtRaw = c.exhH / c.exhM;
    c.exhH = c.exhM = 0;
    if (c.lastInjected > 0) {
      c.fireRate += ((c.lastFired ? 1 : 0) - c.fireRate) * 0.1;
      // soot: fuel that found no air in time, and the haze of any charge that was short of air
      const short = c.lambda > 0 ? smoothstep(1.45, 1.0, c.lambda) : 0;
      this.sootAcc += clamp01(c.lastSoot * 5 + 0.55 * short * short);
      this.rawAcc += clamp01(c.lastRaw * 1.2);
    } else {
      c.fireRate *= 0.97;
    }
    this.smokeN++;
    this.signal('exhaust', { cyl: i, p: pOpen, fired: c.lastFired ? 1 : 0, knock: c.lastFired ? c.knock : 0 });
    c.knock = 0;
  }

  // ─────────────────────────────── slow loop ───────────────────────────────

  private slow(dt: number): void {
    const inp = this.inputs;
    const amb = (this.amb = this.ambient());
    const rpm = this.omega * RPM;
    const w = this.omega;
    const cyl = this.cyl;
    const thermal = dt * clamp(inp.warmup, 1, 30);
    // the contactors hold in down to a quarter of the battery voltage, which is what cranking on weak batteries leaves
    const powered = inp.battery >= 0.5 && this.volts > 24;
    const n = Math.max(0, rpm) / RATED_RPM;

    // ── fuel supply ──
    this.pumpOn = powered && inp.fuelPump >= 0.5 && this.tank > 0;
    this.fuelPressure = approach(this.fuelPressure, this.pumpOn ? FUEL_PRESSURE : 0, dt, this.pumpOn ? 0.5 : 1.6);

    // ── lubricating oil: two pumps on a shaft from the lower crankshaft ──
    this.prelube = powered && inp.start === 1;
    const visc = oilViscosity(this.Toil - K0);
    let pOil = this.faults.pumps ? 0 : Math.min(OIL_RELIEF, 4.9e5 * Math.pow(n, 0.75) * Math.pow(visc, 0.4));
    if (this.prelube) pOil = Math.max(pOil, PRELUBE_PRESSURE);
    this.oilPressure = approach(this.oilPressure, pOil, dt, pOil > this.oilPressure ? 0.8 : 0.6);

    // ── starting: the batteries drive the main generator as a motor ──
    const wantStart = powered && inp.start === 2;
    const lubricated = this.oilPressure > 0.6e5 || rpm > 60;
    const tripped = this.tripOverspeed || this.tripWater;
    const startOk = wantStart && !tripped && rpm < 420 && (this.starterOn || lubricated);
    if (wantStart && !startOk && !this.starterOn && rpm < 300) {
      if (this.tripOverspeed) this.msg('warn', 'Start blocked: the overspeed trip is out. Reset it first.', 'start-trip', 5);
      else if (this.tripWater) this.msg('warn', 'Start blocked: the low-water trip is out.', 'start-trip', 5);
      else if (!lubricated) this.msg('warn', 'Start blocked: no oil pressure. Hold the switch at PRIME until the priming pump has built some.', 'start-oil', 5);
    }
    if (startOk && !this.starterOn) this.signal('starter', { on: 1 });
    this.starterOn = startOk;
    const ocv = BATTERY_VOLTS * (0.84 + 0.2 * clamp01(this.soc)) * (this.soc < 0.05 ? this.soc / 0.05 : 1);
    let amps = 0;
    if (this.starterOn) {
      const slip = clamp01(1 - w / this.starterFree);
      amps = STARTER_STALL_AMPS * slip * (this.volts / BATTERY_VOLTS) + 60;
      this.crankTime += dt;
      this.starterHeat = Math.min(1.5, this.starterHeat + dt / 45);
    } else {
      this.crankTime = 0;
      this.starterHeat = Math.max(0, this.starterHeat - dt / 240);
    }
    if (inp.battery >= 0.5) amps += (this.pumpOn ? 14 : 0) + (this.prelube ? 50 : 0) + 6;
    this.charging = this.running && rpm > 450 && inp.battery >= 0.5;
    const r = BATTERY_R * (1 + 2.5 * (1 - clamp01(this.soc)));
    if (this.charging) {
      this.volts = approach(this.volts, 110, dt, 0.4);
      this.soc = Math.min(1, this.soc + (dt * 60) / (BATTERY_AH * 3600));
      this.amps = 60 * (1 - this.soc) + 4;
    } else {
      this.volts = approach(this.volts, Math.max(0, ocv - amps * r), dt, 0.05);
      this.soc = Math.max(0, this.soc - (amps * dt) / (BATTERY_AH * 3600));
      this.amps = -amps;
    }
    this.starterTorque = STARTER_STALL_TORQUE * Math.pow(this.volts / BATTERY_VOLTS, 1.5);
    this.starterFree = STARTER_FREE_SPEED * clamp(this.volts / BATTERY_VOLTS, 0.2, 1.1);

    // ── governor ──
    const handle = (this.handle = clamp01(inp.handle / 100));
    const fuelOk = !this.stopping && !tripped && !this.tripOil;
    const turning = rpm > 30;
    this.govOil = approach(this.govOil, turning ? 1 : 0, dt, turning ? 1.8 : 0.3);
    if (!turning) {
      // a stopped engine: the governor has no oil pressure of its own and the racks rest at no fuel
      this.speedRef = 0;
      this.govI = 0;
      this.rackCmd = 0;
    } else {
      const target = handleRpm(handle);
      if (this.speedRef < IDLE_RPM) this.speedRef = Math.min(IDLE_RPM, this.speedRef + 520 * dt);
      else this.speedRef = slew(this.speedRef, target, (target > this.speedRef ? 130 : 170) * dt);
      const err = (this.speedRef - rpm) / RATED_RPM;
      this.govI = clamp(this.govI + GOV_KI * err * dt, 0, 1);
      this.rackCmd = fuelOk ? clamp01(GOV_KP * err + this.govI) * smoothstep(0.3, 0.9, this.govOil) : 0;
      if (!fuelOk) this.govI = 0;
    }
    // the racks follow the servo piston
    if (this.faults.governor) {
      // a sticking servo: it moves late and in jerks
      if (Math.abs(this.rackCmd - this.rack) > 0.05 || this.rackCmd === 0) this.rack = approach(this.rack, this.rackCmd, dt, 1.2);
    } else {
      this.rack = approach(this.rack, this.rackCmd, dt, 0.07);
    }
    if (!fuelOk && !this.faults.governor) this.rack = approach(this.rack, 0, dt, 0.03);
    if (this.stopping && rpm < 15) this.stopping = false;

    // ── the blower: geared up from the two upper crankshafts through a shaft each ──
    if (this.faults.blower) this.blowerW = approach(this.blowerW, 0, dt, 1.6);
    else this.blowerW = slew(this.blowerW, Math.max(0, w) * BLOWER_RATIO, 2500 * dt);

    // ── per-cylinder measurements ──
    let fr = 0;
    let peak = 0;
    let linerHeat = 0;
    let oilHeat = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = cyl[i];
      fr += c.fireRate;
      if (c.peakPLast > peak) peak = c.peakPLast;
      if (dt > 0) {
        const wet = this.water > 5 && !this.faults.pumps ? 1 : 0.35;
        const toWater = H_LINER_WATER * wet * (c.Th - this.Tcool);
        const toOil = H_LINER_OIL * (c.Th - this.Toil);
        c.Th += (c.qAcc - (toWater + toOil) * dt) / C_LINER;
        c.qAcc = 0;
        linerHeat += toWater;
        oilHeat += toOil;
        const still = rpm < 30;
        c.egt = approach(c.egt, still ? c.Th : c.egtRaw, dt, still ? 30 : 1.4);
      }
    }
    fr /= N_CYL;

    // ── running state ──
    this.running = rpm > 300 && fr > 0.3 && !this.starterOn;

    this.generator(dt, powered, handle, rpm);
    this.train(dt);

    // ── friction and accessories ──
    const viscF = Math.pow(visc, 0.6);
    const fmep = FMEP_STATIC * (0.75 + 0.25 * viscF) + FMEP_SPEED * n * viscF;
    this.frictionTorque = (fmep * V_DISP_TOTAL) / TAU;
    this.fanSpeed = approach(this.fanSpeed, this.faults.fan ? 0 : n, dt, this.faults.fan ? 3 : 0.3);
    const flow = Math.max(0, this.blowerFlow);
    const blowing = this.faults.blower ? 0 : (flow * 1005 * Math.max(0, this.Tblower - amb.T)) / 0.97 + 4e3 * n * n * n;
    this.accTorque = (ACCESSORY_POWER * n * n * (this.faults.pumps ? 0.3 : 1) + (this.faults.fan ? 0 : FAN_POWER * n * n * n) + blowing) / Math.max(20, Math.abs(w));
    this.filterDrop = FILTER_K * flow * flow;

    if (dt <= 0) {
      this.publish(fr, peak);
      return;
    }

    // ── averages over the slow step ──
    const tq = this.torqueAccT > 0 ? this.torqueAcc / this.torqueAccT : 0;
    this.torqueAcc = this.torqueAccT = 0;
    this.torque = approach(this.torque, tq, dt, 0.2);
    this.power = this.torque * w;
    this.fuelRate = approach(this.fuelRate, this.fuelAcc / dt, dt, 0.4);
    this.tank = Math.max(0, this.tank - this.fuelAcc / FUEL_DENSITY);
    this.fuelAcc = 0;
    this.airFlow = approach(this.airFlow, this.airAcc / dt, dt, 0.25);
    this.airAcc = 0;
    this.stackFlow = approach(this.stackFlow, this.stackAcc / dt, dt, 0.25);
    this.stackAcc = 0;
    this.exhaustPower = approach(this.exhaustPower, this.workEx / dt, dt, 0.5);
    this.inletPower = approach(this.inletPower, this.workIn / dt, dt, 0.5);
    this.workEx = this.workIn = 0;
    if (this.smokeN > 0) {
      const soot = this.sootAcc / this.smokeN;
      const raw = this.rawAcc / this.smokeN;
      const k = 1 - Math.exp(-this.smokeN / 25);
      this.smoke += (soot - this.smoke) * k;
      this.white += (raw - this.white) * k;
      this.sootAcc = this.rawAcc = 0;
      this.smokeN = 0;
    } else if (rpm < 30) {
      this.smoke = approach(this.smoke, 0, dt, 1.5);
      this.white = approach(this.white, 0, dt, 1.5);
    }

    // ── exhaust: gas, thermocouple and metal ──
    {
      const gas = this.exT;
      this.Tegt = approach(this.Tegt, rpm > 30 ? gas : this.Tpipe, dt, 1.8);
      const flowing = clamp01(this.stackFlow / 2);
      // the manifolds have a water jacket; the drum has none
      this.Tpipe = approach(this.Tpipe, rpm > 30 ? this.Tcool + 0.3 * (gas - this.Tcool) : this.Tcool, thermal, rpm > 30 ? 90 - 50 * flowing : 700);
      this.Tdrum = approach(this.Tdrum, (rpm > 30 ? amb.T + 0.72 * (gas - amb.T) : amb.T) + 260 * this.fire, thermal, rpm > 30 ? 130 - 80 * flowing : 1000);
      this.exT -= (this.exT - this.Tpipe) * (1 - Math.exp(-dt / (0.35 + 2.4 * flowing)));
      this.Tchest += (0.5 * (this.Tcool + amb.T) - this.Tchest) * (1 - Math.exp(-dt / 6));
    }
    this.oilInDrum(dt, thermal, n);

    // ── cooling water ──
    {
      const Tc = this.Tcool - K0;
      this.thermostat = approach(this.thermostat, smoothstep(68, 78, Tc), dt, 4);
      const pumping = this.faults.pumps || this.water < 5 ? 0 : clamp01(rpm / 400);
      const rad = (UA_RADIATOR + UA_FAN * Math.pow(this.fanSpeed, 0.8)) * this.thermostat * pumping * (this.Tcool - amb.T);
      const fromOil = UA_OIL_COOLER * pumping * (this.Toil - this.Tcool);
      const shell = 180 * (this.Tcool - amb.T);
      // the jackets of the exhaust manifolds
      const jackets = this.running ? 32 * clamp01(this.stackFlow / 3) * Math.max(0, this.exT - this.Tcool) * 6 : 0;
      let cracked = 0;
      if (this.faults.liner && rpm > 200) {
        // gas into the water, and the water into the cylinder between one power stroke and the next
        cracked = 45e3 * (0.3 + 0.7 * this.rack);
        this.water = Math.max(0, this.water - 0.07 * (0.35 + this.rack) * thermal);
      }
      this.Tcool += ((linerHeat + fromOil + jackets + cracked - rad - shell) * thermal) / C_COOLANT;
      const frictionHeat = 0.75 * this.frictionTorque * Math.abs(w);
      this.Toil += ((frictionHeat + oilHeat - fromOil - 90 * (this.Toil - amb.T)) * thermal) / C_OIL;
      if (this.Tcool > 395) this.Tcool = 395;
      if (this.Toil > 420) this.Toil = 420;
      if (this.faults.liner && this.running && this.water > 0) this.white = Math.max(this.white, 0.45);
    }

    this.diagnose(dt, fr, rpm);
    this.publish(fr, peak);
  }

  /** The main generator, its field, and the load regulator that keeps it to what the engine can carry. */
  private generator(dt: number, powered: boolean, handle: number, rpm: number): void {
    const inp = this.inputs;
    const onTrain = inp.load >= 0.5;
    this.excited = powered && inp.genField >= 0.5 && this.running && !(onTrain && inp.brake > 0.05);
    const wanted = this.excited ? handleLoad(handle) * RATED_POWER * GENERATOR_EFF * this.regulator * (this.hot ? 0.3 : 1) : 0;
    this.loadRef = slew(this.loadRef, wanted, (wanted > this.loadRef ? 190e3 : 900e3) * dt);
    if (this.excited) {
      // asked for more than the engine can give at this speed, the regulator weakens the field
      // and it gives the load back only once the governor has fuel in hand again
      const under = this.speedRef - rpm;
      if (this.rack >= 0.97 && under > 8) this.regulator = Math.max(0, this.regulator - (0.2 + under / 90) * dt);
      else if (under < 4 && this.rack < 0.93) this.regulator = Math.min(1, this.regulator + 0.07 * dt);
    } else {
      this.regulator = Math.min(1, this.regulator + 0.3 * dt);
    }
    // the most voltage the machine makes at this speed
    const most = GEN_VOLTS * 1.1 * (Math.max(0, rpm) / RATED_RPM);
    if (!onTrain) {
      this.loadPower = approach(this.loadPower, Math.min(this.loadRef, (most * most) / GRID_OHMS), dt, 0.25);
      if (this.loadPower < 1) this.loadPower = 0;
      this.genVolts = Math.sqrt(this.loadPower * GRID_OHMS);
      this.genAmps = this.genVolts / GRID_OHMS;
    } else {
      // both generators in series, the six motors in parallel across them
      const ends = 2 * most;
      const back = MOTOR_FLUX * flux(this.genAmps) * this.v;
      const volts = Math.min(ends, back + this.genAmps * MOTOR_OHMS);
      const limit = this.excited && handle > 0.005 ? START_AMPS * (0.2 + 0.8 * handle) : 0;
      const want = Math.min(limit, (ENGINES_IN_LOCO * this.loadRef) / Math.max(20, volts));
      this.genAmps = approach(this.genAmps, want, dt, want > this.genAmps ? 0.9 : 0.25);
      if (this.genAmps < 0.5) this.genAmps = 0;
      this.genVolts = this.genAmps > 0 ? volts / ENGINES_IN_LOCO : 0;
      this.loadPower = this.genVolts * this.genAmps;
    }
    this.genTorque = this.omega > 5 ? this.loadPower / (GENERATOR_EFF * this.omega) : 0;
    this.Tgrid = approach(this.Tgrid, this.amb.T + 520 * Math.pow((onTrain ? 0 : this.loadPower) / (RATED_POWER * GENERATOR_EFF), 0.8), dt, 12);
  }

  /** The train behind the locomotive. It lives `haste` times as fast as the engine does. */
  private train(dt: number): void {
    const inp = this.inputs;
    if (inp.load < 0.5) {
      // uncoupled: the locomotive stands
      this.v = this.accel = this.pull = 0;
      this.Tmotor = approach(this.Tmotor, this.amb.T, dt, 60);
      return;
    }
    const haste = clamp(inp.haste, 1, 20);
    const mass = LOCO_MASS + Math.round(inp.coaches) * COACH_MASS;
    const amps = this.genAmps;
    const wind = Math.max(0, ENGINES_IN_LOCO * this.genVolts - amps * MOTOR_OHMS);
    // at a stand the pull follows from the current; on the move it is what the power amounts to
    this.pull = amps <= 0 ? 0 : this.v > 0.3 ? (MOTOR_EFF * wind * amps) / this.v : MOTOR_EFF * MOTOR_FLUX * flux(amps) * amps;
    const full = MOTOR_EFF * MOTOR_FLUX * flux(amps) * amps;
    if (this.pull > full) this.pull = full;
    const hill = (mass * 9.81 * inp.gradient) / 1000;
    const brake = mass * FULL_BRAKE * clamp01(inp.brake);
    let net = this.pull - hill;
    const against = trainResistance(this.v, Math.round(inp.coaches)) + brake;
    if (this.v > 0.001 || Math.abs(net) > against) net -= Math.sign(this.v > 0.001 ? this.v : net) * against;
    else net = 0;
    this.held = this.v <= 0.001 && net === 0 && inp.brake < 0.05;
    const a = net / (mass * ROTATING);
    const v0 = this.v;
    this.v = Math.max(0, this.v + a * dt * haste);
    if (this.v === 0 && a < -0.01 && brake < 1 && v0 >= 0 && inp.gradient > 0 && dt > 0) {
      this.msg('info', 'Without the brake the train would roll back: it is held until the motors pull hard enough.', 'rollback', 30);
    }
    this.accel = dt > 0 ? approach(this.accel, (this.v - v0) / (dt * haste), dt, 0.3) : 0;
    this.distance += this.v * dt * haste;
    // the windings: what 1650 A brings them to is what they are built to stand
    const hot = this.amb.T + 105 * Math.pow(amps / GEN_AMPS, 2);
    this.Tmotor = approach(this.Tmotor, hot, dt * haste, 1100);
  }

  /** Lubricating oil that gets past the pistons gathers in the collector drum, and leaves when the exhaust is hot. */
  private oilInDrum(dt: number, thermal: number, n: number): void {
    const T = this.exT;
    const Tc = T - K0;
    const load = clamp01(this.power / RATED_POWER);
    if (n > 0.1) {
      // with little pressure behind them the rings seal badly, and the oil on the liner is not burned
      this.drumOil += OIL_CARRY * (n / 0.4) * (1 - 0.9 * load) * thermal;
    }
    if (!this.faults.drains) this.drumOil *= Math.exp(-thermal / DRAIN_TIME);
    const boil = n > 0.1 ? (this.drumOil * smoothstep(170, 400, Tc)) / 16 : 0;
    this.hotExhaust = T > FIRE_TEMP && this.running ? this.hotExhaust + dt : 0;
    if (this.fire <= 0.01 && this.drumOil > FIRE_OIL && this.hotExhaust > 2.5) {
      this.fire = 0.05;
      this.msg('alert', 'Fire in the exhaust: the oil in the collector drum has caught light, and the flames stand out of the stack.', 'stack-fire', 10);
      this.signal('stackFire', {});
    }
    if (this.fire > 0) {
      const fed = this.drumOil > 0.8 && n > 0.1 ? clamp01(this.drumOil / 4) : 0;
      this.fire = approach(this.fire, fed, dt, fed > this.fire ? 1.2 : 1.6);
      if (fed === 0 && this.fire < 0.02) {
        this.fire = 0;
        this.msg('good', 'The oil in the drum is burned out and the flames have gone.', 'stack-out', 10);
      }
    }
    const burned = 0.28 * this.fire;
    this.drumOil = Math.max(0, this.drumOil - (boil + burned) * dt);
    // what shows is the oil in each cubic metre of exhaust, and a cold engine passes a little all the time
    const vapour = boil * (1 - 0.5 * this.fire);
    const haze = this.running ? 0.1 * clamp01(1 - load * 3) : 0;
    const seen = clamp01(1 - Math.exp(-(vapour / 0.045) / Math.max(0.35, this.stackFlow)) + haze);
    this.blue = approach(this.blue, n > 0.05 ? seen : 0, dt, 0.6);
  }

  private diagnose(dt: number, fireRate: number, rpm: number): void {
    const inp = this.inputs;
    if (this.running) this.runTime += dt;
    this.idleTime = this.running && this.power < 0.12 * RATED_POWER ? this.idleTime + dt * clamp(inp.warmup, 1, 30) : 0;
    if (this.running && !this.wasRunning && this.runTime < 0.5) this.msg('good', 'Engine running. The governor brings it to idle.', 'running', 3);
    if (!this.running && this.wasRunning && rpm < 250 && !this.starterOn) {
      let why = 'The load was more than the engine could carry.';
      let level: MessageLevel = 'warn';
      if (this.tripOverspeed) why = 'The overspeed trip has shut the fuel off.';
      else if (this.tripWater) why = 'The low-water trip has shut it down.';
      else if (this.tripOil) why = 'It has been shut down for low oil pressure.';
      else if (this.stopping || this.rackCmd === 0) {
        why = 'Fuel racks at no fuel.';
        level = 'info';
      } else if (this.fuelPressure < 0.5 * FUEL_PRESSURE) {
        why = this.tank <= 0 ? 'The fuel tank is empty.' : 'The fuel pump is off: the injection pumps ran dry.';
        level = this.tank <= 0 ? 'warn' : 'info';
      } else if (this.faults.blower) why = 'With the blower stopped nothing clears the burned gas out of the cylinders, and the fuel finds no air.';
      this.msg(level, `Engine stopped. ${why}`, 'stopped', 2);
      this.runTime = 0;
    }
    if (!this.running && rpm < 250) this.runTime = 0;
    this.wasRunning = this.running || (this.wasRunning && rpm >= 250);

    // hints while cranking without a start
    this.hintCooldown -= dt;
    if (this.starterOn && this.crankTime > 4 && fireRate < 0.25 && this.hintCooldown <= 0) {
      this.hintCooldown = 8;
      if (this.fuelPressure < 0.5 * FUEL_PRESSURE) this.msg('warn', 'Cranking without fuel: switch on the fuel pump.', 'hint-fuel', 6);
      else if (this.tripOil) this.msg('warn', 'The low-oil shutdown is still tripped: reset it.', 'hint-trip', 6);
      else if (rpm < 75) this.msg('warn', 'The engine turns too slowly to light the fuel: the batteries are weak or the oil is very cold.', 'hint-slow', 6);
      else this.msg('info', 'The air in the cylinders is not hot enough yet. Keep cranking: each compression warms the metal a little.', 'hint-cold', 6);
    }
    if (this.starterOn && this.starterHeat > 0.75) this.msg('warn', 'The generator is getting hot as a starting motor. After half a minute of cranking let it cool for a few minutes.', 'starter-hot', 30);
    if (inp.start === 2 && inp.battery < 0.5) this.msg('warn', 'Nothing happens: the battery switch is open.', 'hint-battery', 5);

    // protective devices
    if (rpm > OVERSPEED_RPM && !this.tripOverspeed) {
      this.tripOverspeed = true;
      this.msg('alert', `Overspeed trip at ${Math.round(rpm)} rpm: the fuel is shut off. It stays out until it is reset by hand.`, 'trip-os', 5);
    }
    if (this.running && this.runTime > 8 && !this.tripOil) {
      const need = rpm > 1100 ? 1.7e5 : 0.8e5;
      if (this.oilPressure < need) {
        this.tripOil = true;
        this.msg('alert', 'Low oil pressure: the engine is shut down before the bearings suffer.', 'trip-oil', 5);
      }
    }
    if (this.water < HEADER_LOW && !this.tripWater && this.running) {
      this.tripWater = true;
      this.msg('alert', 'Low water in the header tank: the engine is shut down before the liners run dry.', 'trip-water', 5);
    }
    const Tc = this.Tcool - K0;
    if (!this.hot && Tc > COOLANT_ALARM) {
      this.hot = true;
      this.msg('alert', 'Hot engine: the load is cut back until the water has cooled.', 'hot', 20);
    } else if (this.hot && Tc < COOLANT_ALARM - 7) {
      this.hot = false;
    }

    if (this.running) {
      if (this.smoke > 0.45) this.msg('warn', 'Black smoke: more fuel is going in than the air in the cylinders can burn.', 'smoke', 25);
      if (this.white > 0.35 && this.runTime < 60 && !this.faults.liner) this.msg('info', 'White smoke: some of the fuel is leaving unburned while the cylinders are still cold.', 'white', 40);
      if (this.blue > 0.5) this.msg('warn', 'A cloud of blue smoke: the exhaust has become hot enough to boil off the oil that gathered in the collector drum.', 'blue', 40);
      if (this.drumOil > FIRE_OIL && this.fire <= 0) this.msg('warn', `${this.drumOil.toFixed(0)} litres of oil lie in the exhaust collector drum. Opened up now, the engine will smoke heavily and the oil may catch fire.`, 'drum', 60);
      if (this.faults.injector && this.runTime > 6) this.msg('info', `One exhaust temperature is far below the others: cylinder ${cylName(DEAD_CYL)} is not firing.`, 'dead-cyl', 60);
      if (this.faults.liner && this.runTime > 4) this.msg('warn', `White steam from the stack and the water level falls: water is getting into cylinder ${cylName(CRACK_CYL)}.`, 'crack', 45);
      if (this.regulator < 0.85 && this.loadPower > 40e3) this.msg('info', 'The load regulator has weakened the field: the engine could not carry the load asked of it.', 'regulator', 40);
      if (this.excited && this.held && this.genAmps > 900) this.msg('info', 'The motors pull but the train does not move yet.', 'stall', 30);
    }
    if (this.Tmotor - K0 > 165) this.msg('warn', 'The traction motors are getting too hot: this current is only allowed for a short time.', 'motors', 40);
    if (this.v > LINE_SPEED * 1.03) this.msg('warn', 'Faster than the 100 mph the locomotive is allowed.', 'overspeed-train', 30);
    if (this.tank <= 0) this.msg('alert', 'The fuel tank is empty.', 'tank', 60);
  }

  private publish(fireRate: number, peak: number): void {
    const o = this.outputs;
    const amb = this.amb;
    const rpm = this.omega * RPM;
    o.rpm = rpm;
    o.running = this.running ? 1 : 0;
    o.fireRate = fireRate;
    o.handle = this.handle;
    o.speedRef = this.speedRef;
    o.rack = this.rack;
    o.boost = this.pChest - amb.p;
    o.exhaustPressure = this.pEx - amb.p;
    o.blowerRpm = this.blowerW * RPM;
    o.airFlow = Math.max(0, this.airFlow);
    o.chestTemp = this.Tchest - K0;
    o.exhaustTemp = this.Tegt - K0;
    o.drumTemp = this.Tdrum - K0;
    let lam = 0;
    let k = 0;
    let lo = 1e9;
    let hi = -1e9;
    let trapped = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      const e = c.egt - K0;
      o[`egt${i + 1}`] = e;
      if (e < lo) lo = e;
      if (e > hi) hi = e;
      trapped += c.pTrapped;
      if (c.lambda > 0) {
        lam += c.lambda;
        k++;
      }
    }
    o.egtSpread = hi - lo;
    o.lambda = k > 0 && this.running ? Math.min(9.9, lam / k) : 0;
    o.trapped = this.running ? trapped / N_CYL - amb.p : 0;
    o.exhaustPower = this.exhaustPower;
    o.inletPower = this.inletPower;
    o.smoke = this.smoke;
    o.whiteSmoke = this.white;
    o.blueSmoke = this.blue;
    o.drumOil = this.drumOil;
    o.stackFire = this.fire;
    o.peakPressure = this.running ? peak : 0;
    o.torque = this.torque;
    o.power = Math.max(0, this.power);
    o.firing = this.running ? (rpm / 60) * N_CYL * fireRate : 0;
    o.fuelFlow = this.fuelRate / FUEL_DENSITY; // litres per second
    o.fuelMass = this.fuelRate;
    o.sfc = this.power > 60e3 ? (this.fuelRate / this.power) * 3.6e9 : 0;
    o.efficiency = this.power > 60e3 && this.fuelRate > 0 ? this.power / (this.fuelRate * LHV_DIESEL) : 0;
    o.fuelQty = this.tank;
    o.fuelPressure = this.fuelPressure;
    o.genPower = this.loadPower;
    o.genVolts = this.genVolts;
    o.genAmps = this.genAmps;
    o.regulator = this.regulator;
    o.gridTemp = this.Tgrid - K0;
    o.onTrain = this.inputs.load >= 0.5 ? 1 : 0;
    o.trainSpeed = this.v;
    o.distance = this.distance;
    o.distanceKm = this.distance / 1000;
    o.accel = this.accel;
    o.pull = this.pull;
    o.motorTemp = this.Tmotor - K0;
    o.coolant = this.Tcool - K0;
    o.oilTemp = this.Toil - K0;
    o.oilPressure = this.oilPressure;
    o.water = this.water;
    o.thermostat = this.thermostat;
    o.fan = this.fanSpeed;
    o.volts = this.inputs.battery >= 0.5 ? this.volts : 0;
    o.amps = this.amps;
    o.soc = this.soc;
    o.starter = this.starterOn ? 1 : 0;
    o.prelube = this.prelube ? 1 : 0;
    o.pump = this.pumpOn ? 1 : 0;
    o.charging = this.charging ? 1 : 0;
    o.tripOverspeed = this.tripOverspeed ? 1 : 0;
    o.tripOil = this.tripOil ? 1 : 0;
    o.tripWater = this.tripWater ? 1 : 0;
    o.hot = this.hot ? 1 : 0;
    o.stopping = this.stopping ? 1 : 0;
  }
}
