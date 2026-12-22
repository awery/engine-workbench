import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import { DEG, approach, clamp, clamp01, slew, smoothstep, wrap } from '../../core/mathx';
import { R_AIR, atmosphere } from '../../core/atmosphere';
import { AF_ST, CylinderStep, DieselCylinder, type DieselTune, LHV_DIESEL } from '../shared/diesel';
import { Turbocharger } from '../shared/turbo';
import { INPUT_DEFAULTS } from './inputs';
import {
  BORE,
  COOLANT_ALARM,
  DEAD_CYL,
  EXHAUST,
  FIRE_ANGLE,
  FUEL_MAX,
  IDLE_RPM,
  INJECTION_ADVANCE,
  INTAKE,
  NOTCH_LOAD,
  NOTCH_RPM,
  N_CYL,
  OVERSPEED_RPM,
  PISTON_AREA,
  RATED_POWER,
  RATED_RPM,
  STROKE,
  V_DISP,
  V_DISP_TOTAL,
  cylinderVolume,
  cylName,
  injectionDuration,
  pistonTravel,
  valveLift,
} from './params';

/**
 * Simulation of a 132 litre V12 locomotive diesel with its traction
 * alternator, on a test bed where the alternator feeds a bank of resistors.
 *
 * Each cylinder is followed through its cycle a degree or so at a time (see
 * `shared/diesel.ts`): air blown in by the turbocharger, compression hot
 * enough to light the fuel, and exhaust that drives the turbine. Nothing ties
 * the turbocharger to the crankshaft, so the air always arrives a little after
 * the fuel asks for it; the governor's fuel limiter and the alternator's load
 * regulator exist to deal with exactly that.
 *
 * The slow loop holds the governor, the load regulator, the protective trips,
 * the cooling and lubricating systems and the batteries.
 */

/** number of trace bins per cycle (2 degrees each) */
export const BINS = 360;

const FOUR_PI = 4 * Math.PI;
const FIRE_RAD = FIRE_ANGLE.map((a) => a * DEG);
const K0 = 273.15;

// ── gas path ──
const V_MAN = 0.3; // charge air manifolds and intercooler, m3
const V_EX = 0.16; // exhaust manifold, m3
const CD_VALVE = 0.62;
const AREA_I = INTAKE.count * 0.85 * (Math.PI / 4) * INTAKE.dia * INTAKE.dia;
const AREA_E = EXHAUST.count * 0.85 * (Math.PI / 4) * EXHAUST.dia * EXHAUST.dia;
const A_RING = 9e-7; // ring blow-by per cylinder
const FILTER_K = 110; // Pa per (kg/s)2 through the air filters
const COOLER_K = 420; // through the intercooler
const STACK_K = 190; // through the silencer and stack
const GAMMA_EX = 1.33;

const TUNE: DieselTune = {
  premixAngle: 3 * DEG,
  premixTime: 0.0012,
  diffusionAngle: 13 * DEG,
  diffusionTime: 0.006,
  premixShare: 0.75,
  delayK: 1,
  heatK: 1.5,
  scavExp: 1.6,
  eta: 0.985,
};

// ── rotating masses and losses ──
const J_ENGINE = 260; // crankshaft, flywheel and alternator rotor, kg m2
const FMEP_STATIC = 0.5e5;
const FMEP_SPEED = 0.8e5; // more at rated speed with warm oil
const ACCESSORY_POWER = 26e3; // water and oil pumps at rated speed
const FAN_POWER = 62e3; // both radiator fans

// ── alternator and load ──
export const ALTERNATOR_EFF = 0.95;
const ALTERNATOR_K = 232; // what it can give at full field, W per (rad/s)2
const GRID_OHMS = 0.42;

// ── governor ──
const GOV_KP = 9;
const GOV_KI = 14;
/** the least excess of air over fuel the limiter allows */
const LIMIT_PER_BAR = 0.42;

// ── fuel, oil, water, batteries ──
const FUEL_DENSITY = 0.84; // kg per litre
export const TANK_CAPACITY = 2000; // litres
export const FUEL_PRESSURE = 2.8e5;
export const OIL_CAPACITY = 1000; // litres
const OIL_RELIEF = 6.2e5;
const PRELUBE_PRESSURE = 1.3e5;
const BATTERY_VOLTS = 64;
const BATTERY_AH = 420;
const STARTER_STALL_TORQUE = 9500;
const STARTER_FREE_SPEED = 17; // rad/s at the crank
const STARTER_STALL_AMPS = 1900;
const BATTERY_R = 0.011;

const C_COOLANT = 3.6e6; // water and the iron it sits in, J/K
const C_OIL = 2.2e6;
const C_HEAD = 3.0e4; // one cylinder's liner, head and crown
const H_HEAD_WATER = 1050; // W/K
const H_HEAD_OIL = 70;
const UA_OIL_COOLER = 16e3;
const UA_RADIATOR = 2.4e3; // with the fans stopped
const UA_FANS = 23e3;

const MAX_DTHETA = 1.5 * DEG;
const SLOW_DT = 0.002;

function oilViscosity(Tc: number): number {
  // relative to oil at 85 C
  return clamp(Math.exp((85 - Tc) / 38), 0.6, 9);
}

export class LocoCylinder extends DieselCylinder {
  /** metal of the combustion space, K */
  Th = 288;
  qAcc = 0;
  /** exhaust gas temperature at the port, K: as it leaves, and as the thermocouple reads it */
  egtRaw = 288;
  egt = 288;
  /** fresh air caught when the intake valves closed, kg */
  airTrapped = 0;
  /** air excess ratio of the last injection */
  lambda = 0;
  fuelLast = 0;
  imep = 0;
  peakPLast = 0;
  /** pressure at top dead centre before the fuel lit, Pa */
  pCompression = 0;
  fireRate = 0;

  readonly trP = new Float32Array(BINS);
  readonly trT = new Float32Array(BINS);
  readonly trHeat = new Float32Array(BINS);
  readonly trBurned = new Float32Array(BINS);
  readonly trIn = new Float32Array(BINS);
  readonly trEx = new Float32Array(BINS);
  readonly trSpray = new Float32Array(BINS);
}

export { INPUT_DEFAULTS };

export const FAULT_IDS = ['injector', 'turbo', 'intercooler', 'fan', 'oilLoss', 'rack', 'battery'] as const;
const ENVIRONMENT = ['altitude', 'oat', 'warmup'];

export class LocomotiveSim implements EngineSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;

  // crankshaft
  theta = 0;
  omega = 0;
  readonly cyl: LocoCylinder[] = [];
  readonly turbo = new Turbocharger({
    inertia: 0.16,
    speedDesign: 2300,
    prDesign: 3.0,
    flowDesign: 3.9,
    etaC: 0.8,
    etaT: 0.82,
    turbineArea: 0.0108,
    turbinePr: 2.3,
    turbineT: 850,
    loss: 9e3,
    nonReturn: false,
  });

  amb = { p: 101325, T: 288.15, rho: 1.225 };

  // gas path
  manM = 0;
  manBurned = 0;
  Tman = 288;
  pMan = 101325;
  exM = 0;
  exT = 288;
  exX = 0;
  pEx = 101325;
  /** pre-turbine temperature as the thermocouple reads it, K */
  Tegt = 288;
  /** metal of the exhaust manifold and of the turbine casing, K */
  Tpipe = 288;
  Tturbine = 288;
  /** air flow through the compressor, kg/s, averaged */
  airFlow = 0;
  /** opacity of the exhaust at the stack, 0..1: black (soot) and white (unburned fuel) */
  smoke = 0;
  white = 0;
  surgeLevel = 0;
  /** seconds before the compressor can cough again */
  private surgeHold = 0;

  // governor
  notch = 0;
  speedRef = 0;
  rack = 0;
  rackCmd = 0;
  rackLimit = 1;
  private govI = 0;
  /** pressure of the governor's own oil pump, 0..1: without it nothing moves the racks */
  govOil = 0;
  /** injection timing in force, degrees before TDC */
  soiDeg = INJECTION_ADVANCE;
  stopping = false;
  tripOverspeed = false;
  tripOil = false;
  hot = false;

  // alternator
  loadRef = 0;
  /** electrical output, W */
  loadPower = 0;
  /** position of the load regulator, 1 = full field */
  regulator = 1;
  altVolts = 0;
  altAmps = 0;
  /** temperature of the resistor grid, K */
  Tgrid = 288;

  // fluids and metal
  Tcool = 288;
  Toil = 288;
  oilQty = OIL_CAPACITY;
  oilPressure = 0;
  prelube = false;
  tank = TANK_CAPACITY;
  fuelPressure = 0;
  pumpOn = false;
  thermostat = 0;
  fan = 0;
  fanSpeed = 0;

  // batteries and starter
  soc = 0.92;
  volts = BATTERY_VOLTS;
  amps = 0;
  starterOn = false;
  starterHeat = 0;
  charging = false;
  crankTime = 0;

  running = false;
  runTime = 0;
  /** shaft torque and power delivered to the alternator, averaged */
  torque = 0;
  power = 0;
  fuelRate = 0;

  private wasRunning = false;
  private starterTorque = 0;
  private starterFree = STARTER_FREE_SPEED;
  private frictionTorque = 0;
  private accTorque = 0;
  private altTorque = 0;
  private filterDrop = 0;
  private coolerDrop = 0;
  private stackDrop = 0;
  private torqueAcc = 0;
  private torqueAccT = 0;
  private fuelAcc = 0;
  private airAcc = 0;
  private sootAcc = 0;
  private rawAcc = 0;
  private smokeN = 0;
  private hintCooldown = 0;
  private fanStage = 0;
  private slowAcc = 0;
  private events: SimEvent[] = [];
  private msgTimes = new Map<string, number>();
  private io = new CylinderStep();

  constructor() {
    for (let i = 0; i < N_CYL; i++) this.cyl.push(new LocoCylinder());
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.reset();
  }

  // ───────────────────────────── public API ─────────────────────────────

  setInput(id: string, value: number): void {
    if (!(id in this.inputs)) return;
    this.inputs[id] = value;
  }

  trigger(id: string): void {
    if (id === 'stop') {
      if (Math.abs(this.omega) > 2) {
        this.stopping = true;
        this.msg('info', 'Stop button: the governor pulls the fuel racks to no fuel.', 'stop', 3);
      }
    } else if (id === 'resetTrips') {
      if (this.tripOverspeed && this.omega * 9.549297 > 300) {
        this.msg('warn', 'The overspeed trip cannot be reset while the engine is still turning fast.', 'reset-no', 3);
        return;
      }
      if (this.tripOverspeed || this.tripOil) this.msg('good', 'Trips reset: the engine can be started again.', 'reset', 2);
      this.tripOverspeed = this.tripOil = false;
    }
  }

  setFault(id: string, active: boolean): void {
    if (!(id in this.faults)) return;
    const was = this.faults[id];
    this.faults[id] = active;
    if (active === was) return;
    if (id === 'battery') this.soc = active ? 0.12 : 0.92;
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
    this.theta = 40 * DEG;
    this.omega = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      c.fill(p, T, cylinderVolume(wrap(this.theta - FIRE_RAD[i], FOUR_PI)));
      c.Th = T;
      c.qAcc = 0;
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
    }
    this.turbo.reset(T);
    this.manM = (p * V_MAN) / (R_AIR * T);
    this.manBurned = 0;
    this.Tman = T;
    this.pMan = p;
    this.exM = (p * V_EX) / (R_AIR * T);
    this.exT = T;
    this.exX = 0;
    this.pEx = p;
    this.Tegt = this.Tpipe = this.Tturbine = T;
    this.airFlow = 0;
    this.smoke = this.white = 0;
    this.surgeLevel = 0;
    this.surgeHold = 0;
    this.notch = 0;
    this.speedRef = 0;
    this.rack = this.rackCmd = 0;
    this.rackLimit = 1;
    this.govI = 0;
    this.govOil = 0;
    this.soiDeg = INJECTION_ADVANCE;
    this.stopping = false;
    this.tripOverspeed = this.tripOil = this.hot = false;
    this.loadRef = this.loadPower = 0;
    this.regulator = 1;
    this.altVolts = this.altAmps = 0;
    this.Tgrid = T;
    this.Tcool = this.Toil = T;
    this.oilQty = OIL_CAPACITY;
    this.oilPressure = 0;
    this.prelube = false;
    this.tank = TANK_CAPACITY;
    this.fuelPressure = 0;
    this.pumpOn = false;
    this.thermostat = 0;
    this.fan = this.fanSpeed = 0;
    this.fanStage = 0;
    this.soc = 0.92;
    this.volts = BATTERY_VOLTS;
    this.amps = 0;
    this.starterOn = false;
    this.starterHeat = 0;
    this.charging = false;
    this.crankTime = 0;
    this.running = this.wasRunning = false;
    this.runTime = 0;
    this.torque = this.power = this.fuelRate = 0;
    this.starterTorque = 0;
    this.frictionTorque = this.accTorque = this.altTorque = 0;
    this.filterDrop = this.coolerDrop = this.stackDrop = 0;
    this.torqueAcc = this.torqueAccT = 0;
    this.fuelAcc = this.airAcc = 0;
    this.sootAcc = this.rawAcc = 0;
    this.smokeN = 0;
    this.hintCooldown = 0;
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
      this.step(5e-4);
      t += 5e-4;
      let d = this.theta - start;
      if (d < 0) d += FOUR_PI;
      if (d >= 6 * DEG && d < Math.PI) break;
    }
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private ambient() {
    const a = atmosphere(this.inputs.altitude, 15);
    const T = this.inputs.oat + K0;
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
    const dTheta = this.omega * h;
    const rpm = this.omega * 9.549297;
    const cyl = this.cyl;
    const tb = this.turbo;

    // ── charge air: compressor, intercooler, manifold ──
    let Tman = this.Tman;
    const pMan = (this.manM * R_AIR * Tman) / V_MAN;
    this.pMan = pMan;
    const pEx = (this.exM * R_AIR * this.exT) / V_EX;
    this.pEx = pEx;
    const fouled = this.faults.turbo;
    tb.step(h, amb.p - this.filterDrop, amb.T, pMan + this.coolerDrop, pEx, this.exT, amb.p + this.stackDrop, fouled ? 0.72 : 1, fouled ? 1.12 : 1);
    {
      let mc = tb.flowC * h;
      if (mc >= 0) {
        // the intercooler takes most of the heat of compression out again
        const eff = this.faults.intercooler ? 0.3 : 0.84;
        const water = amb.T + 24;
        const Tin = tb.T2 > water ? tb.T2 - eff * (tb.T2 - water) : tb.T2;
        Tman = (this.manM * Tman + mc * Tin) / (this.manM + mc);
        this.manM += mc;
      } else {
        if (-mc > 0.2 * this.manM) mc = -0.2 * this.manM;
        this.manBurned *= 1 + mc / this.manM;
        this.manM += mc;
      }
      this.airAcc += mc;
    }
    const xMan = this.manBurned / this.manM;

    const io = this.io;
    io.h = h;
    io.dAngle = Math.abs(dTheta);
    io.pIn = pMan;
    io.TIn = Tman;
    io.xIn = xMan;
    io.pEx = pEx;
    io.TEx = this.exT;
    io.xEx = this.exX;
    io.aAir = 0;
    io.aLeak = A_RING;
    io.pLeak = amb.p;
    io.TLeak = this.Toil;
    io.speedTerm = Math.pow((Math.abs(rpm) * STROKE) / 30 + 1.4, 0.8);

    const soi = 720 - this.soiDeg;
    let torqueGas = 0;
    let exIn = 0;
    let exH = 0;
    let exBurned = 0;
    let exBack = 0;

    for (let i = 0; i < N_CYL; i++) {
      const c = cyl[i];
      const caOld = wrap(thetaOld - FIRE_RAD[i], FOUR_PI);
      const caNew = caOld + dTheta;
      const caOldDeg = caOld / DEG;
      const caNewDeg = caNew / DEG;
      let caDeg = caNewDeg % 720;
      if (caDeg < 0) caDeg += 720;

      const Vold = c.V;
      const travel = pistonTravel(caNew);
      io.Vnew = cylinderVolume(caNew);
      const li = valveLift(INTAKE, caDeg);
      io.aIn = li > 0 ? CD_VALVE * Math.min(INTAKE.count * Math.PI * INTAKE.dia * li, AREA_I) : 0;
      const le = valveLift(EXHAUST, caDeg);
      io.aEx = le > 0 ? CD_VALVE * Math.min(EXHAUST.count * Math.PI * EXHAUST.dia * le, AREA_E) : 0;
      io.Tw = c.Th;
      io.wallArea = 2.1 * PISTON_AREA + Math.PI * BORE * (travel + 0.012);
      c.step(io, TUNE);

      const dV = io.Vnew - Vold;
      if (Math.abs(dTheta) > 1e-9) torqueGas += (io.W - amb.p * dV) / dTheta;
      c.qAcc += io.qWall;

      // what passed the valves
      if (io.mIn > 0) {
        this.manM -= io.mIn;
        this.manBurned -= io.mIn * xMan;
      } else if (io.mIn < 0) {
        // blown back into the manifold: hot gas that the next cylinder will breathe in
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
      const bin = Math.min(BINS - 1, Math.floor(caDeg / 2));
      c.trP[bin] = c.p;
      c.trT[bin] = c.T;
      c.trHeat[bin] = c.heatRate;
      c.trBurned[bin] = c.mBurned / (c.mAir + c.mBurned);
      c.trIn[bin] = io.mIn / h;
      c.trEx[bin] = io.mEx / h;
      c.trSpray[bin] = c.injLeft > 0 ? 1 : 0;

      // once-per-cycle events
      if (dTheta > 0) {
        if (io.premixNow > 0) this.signal('knock', { cyl: i, strength: io.premixNow / FUEL_MAX });
        if (caOldDeg < soi && caNewDeg >= soi) this.inject(c, i);
        if (caOldDeg < 720 && caNewDeg >= 720) c.pCompression = c.ignited ? c.pCompression : c.p;
        if (caOldDeg < EXHAUST.open && caNewDeg >= EXHAUST.open) this.onExhaustOpens(c, i);
        if (caOldDeg < INTAKE.close && caNewDeg >= INTAKE.close) c.airTrapped = c.mAir;
        if (caOldDeg < 540 && caNewDeg >= 540) {
          c.imep = c.workAcc / V_DISP;
          c.workAcc = 0;
          c.peakPLast = c.peakP;
          c.peakP = 0;
        }
      }
    }
    if (this.manM < 1e-4) this.manM = 1e-4;
    if (this.manBurned < 0) this.manBurned = 0;
    this.Tman = Tman;

    // ── exhaust manifold: what came in, what went back, what leaves through the turbine ──
    {
      const m0 = this.exM;
      const T0 = this.exT;
      let out = tb.flowT * h;
      if (out > 0.3 * m0) out = 0.3 * m0;
      let m1 = m0 + exIn - exBack - out;
      if (m1 < 1e-5) m1 = 1e-5;
      let T1 = (m0 * T0 + GAMMA_EX * (exH - exBack * T0 - out * T0)) / m1;
      if (T1 < 250) T1 = 250;
      else if (T1 > 1700) T1 = 1700;
      this.exX = clamp01((m0 * this.exX + exBurned - (exBack + out) * this.exX) / m1);
      this.exM = m1;
      this.exT = T1;
    }

    // ── crankshaft ──
    this.theta = wrap(thetaOld + dTheta, FOUR_PI);
    let w = this.omega;
    let tStarter = 0;
    if (this.starterOn && w < this.starterFree) tStarter = this.starterTorque * (1 - w / this.starterFree);
    const drag = this.accTorque * Math.tanh(w / 4) + this.altTorque;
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
  private inject(c: LocoCylinder, i: number): void {
    let q = this.rack * FUEL_MAX * clamp01(this.fuelPressure / (0.6 * FUEL_PRESSURE));
    if (this.faults.injector && i === DEAD_CYL) q = 0;
    // the overspeed trip lifts the pump followers off their cams: no injection, wherever the racks are
    if (this.tripOverspeed) q = 0;
    c.fuelLast = q;
    if (q < 3e-6) {
      c.lambda = 0;
      return;
    }
    c.lambda = c.airTrapped / (AF_ST * q);
    c.inject(q, injectionDuration(q) * DEG);
    this.fuelAcc += q;
  }

  private onExhaustOpens(c: LocoCylinder, i: number): void {
    const pOpen = c.p;
    c.closeCycle();
    if (c.exhM > 0) c.egtRaw = c.exhH / c.exhM;
    c.exhH = c.exhM = 0;
    if (c.lastInjected > 0) {
      c.fireRate += ((c.lastFired ? 1 : 0) - c.fireRate) * 0.15;
      // soot: fuel that found no air in time, and the haze of any charge that was short of air
      const short = c.lambda > 0 ? smoothstep(1.5, 1.0, c.lambda) : 0;
      this.sootAcc += clamp01(c.lastSoot * 7 + 0.55 * short * short);
      this.rawAcc += clamp01(c.lastRaw * 1.2);
      this.smokeN++;
    } else {
      c.fireRate *= 0.97;
      this.smokeN++;
    }
    this.signal('exhaust', { cyl: i, p: pOpen, fired: c.lastFired ? 1 : 0 });
  }

  // ─────────────────────────────── slow loop ───────────────────────────────

  private slow(dt: number): void {
    const inp = this.inputs;
    const amb = (this.amb = this.ambient());
    const rpm = this.omega * 9.549297;
    const w = this.omega;
    const cyl = this.cyl;
    const thermal = dt * clamp(inp.warmup, 1, 30);
    // the contactors hold in down to a quarter of the battery voltage, which is what cranking on weak batteries leaves
    const powered = inp.battery >= 0.5 && this.volts > 15;

    // ── fuel supply ──
    this.pumpOn = powered && inp.fuelPump >= 0.5 && this.tank > 0;
    this.fuelPressure = approach(this.fuelPressure, this.pumpOn ? FUEL_PRESSURE : 0, dt, this.pumpOn ? 0.5 : 2.2);

    // ── lubricating oil ──
    this.prelube = powered && inp.start === 1;
    const visc = oilViscosity(this.Toil - K0);
    const supply = clamp01(this.oilQty / (0.25 * OIL_CAPACITY));
    let pOil = Math.min(OIL_RELIEF, 5.4e5 * Math.pow(Math.max(0, rpm) / RATED_RPM, 1.1) * Math.pow(visc, 0.45)) * supply;
    if (this.prelube) pOil = Math.max(pOil, PRELUBE_PRESSURE * supply);
    this.oilPressure = approach(this.oilPressure, pOil, dt, pOil > this.oilPressure ? 0.9 : 0.5);
    if (this.faults.oilLoss) this.oilQty = Math.max(0, this.oilQty - 14 * dt);

    // ── starter ──
    const wantStart = powered && inp.start === 2;
    const lubricated = this.oilPressure > 0.6e5 || rpm > 60;
    const startOk = wantStart && !this.tripOverspeed && rpm < 300 && (this.starterOn || lubricated);
    if (wantStart && !startOk && !this.starterOn && rpm < 300) {
      if (this.tripOverspeed) this.msg('warn', 'Start blocked: the overspeed trip is out. Reset it first.', 'start-trip', 5);
      else if (!lubricated) this.msg('warn', 'Start blocked: no oil pressure. Hold the switch at PRIME until the pre-lubrication pump has built some.', 'start-oil', 5);
    }
    if (startOk && !this.starterOn) this.signal('starter', { on: 1 });
    this.starterOn = startOk;
    const ocv = BATTERY_VOLTS * (0.84 + 0.2 * clamp01(this.soc)) * (this.soc < 0.05 ? this.soc / 0.05 : 1);
    let amps = 0;
    if (this.starterOn) {
      const slip = clamp01(1 - w / this.starterFree);
      amps = STARTER_STALL_AMPS * slip * (this.volts / BATTERY_VOLTS) + 80;
      this.crankTime += dt;
      this.starterHeat = Math.min(1.5, this.starterHeat + dt / 40);
    } else {
      this.crankTime = 0;
      this.starterHeat = Math.max(0, this.starterHeat - dt / 240);
    }
    if (inp.battery >= 0.5) amps += (this.pumpOn ? 18 : 0) + (this.prelube ? 60 : 0) + 6;
    this.charging = this.running && rpm > 380 && inp.battery >= 0.5;
    const r = BATTERY_R * (1 + 2.5 * (1 - clamp01(this.soc)));
    if (this.charging) {
      this.volts = approach(this.volts, 74, dt, 0.4);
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
    const notch = inp.engineRun >= 0.5 ? clamp(Math.round(inp.throttle), 0, 8) : 0;
    this.notch = notch;
    this.soiDeg = INJECTION_ADVANCE + clamp(inp.timing, -10, 10);
    const fuelOk = !this.stopping && !this.tripOverspeed && !this.tripOil;
    const turning = rpm > 30;
    // the governor moves the racks with oil from a pump of its own, driven by the engine: it needs a turn or two
    this.govOil = approach(this.govOil, turning ? 1 : 0, dt, turning ? 0.7 : 0.3);
    if (!turning) {
      // a stopped engine: the governor has no oil pressure of its own and the racks rest at no fuel
      this.speedRef = 0;
      this.govI = 0;
      this.rackCmd = 0;
    } else {
      const target = NOTCH_RPM[notch];
      if (this.speedRef < IDLE_RPM) this.speedRef = Math.min(IDLE_RPM, this.speedRef + 320 * dt);
      else this.speedRef = slew(this.speedRef, target, (target > this.speedRef ? 55 : 85) * dt);
      // the fuel limiter: no more fuel than the air in the manifold can burn cleanly
      const byBoost = clamp(LIMIT_PER_BAR * (this.pMan / 1e5), 0.3, 1);
      this.rackLimit = inp.limiter >= 0.5 ? byBoost : 1;
      const err = (this.speedRef - rpm) / RATED_RPM;
      const p = GOV_KP * err;
      this.govI = clamp(this.govI + GOV_KI * err * dt, 0, this.rackLimit);
      this.rackCmd = fuelOk ? clamp(p + this.govI, 0, this.rackLimit) * smoothstep(0.3, 0.9, this.govOil) : 0;
      if (!fuelOk) this.govI = 0;
    }
    // the rack follows the governor's power piston
    if (this.faults.rack) {
      // a sticking linkage: it moves late and in jerks
      if (Math.abs(this.rackCmd - this.rack) > 0.05 || this.rackCmd === 0) this.rack = approach(this.rack, this.rackCmd, dt, 1.1);
    } else {
      this.rack = approach(this.rack, this.rackCmd, dt, 0.09);
    }
    if (!fuelOk && !this.faults.rack) this.rack = approach(this.rack, 0, dt, 0.04);
    if (this.stopping && rpm < 15) this.stopping = false;

    // ── per-cylinder measurements ──
    let fr = 0;
    let peak = 0;
    let headHeat = 0;
    let oilHeat = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = cyl[i];
      fr += c.fireRate;
      if (c.peakPLast > peak) peak = c.peakPLast;
      // metal of the combustion space, between the gas and the water
      if (dt > 0) {
        const toWater = H_HEAD_WATER * (c.Th - this.Tcool);
        const toOil = H_HEAD_OIL * (c.Th - this.Toil);
        c.Th += (c.qAcc - (toWater + toOil) * dt) / C_HEAD;
        c.qAcc = 0;
        headHeat += toWater;
        oilHeat += toOil;
        // the thermocouple in the exhaust port
        const still = rpm < 30;
        c.egt = approach(c.egt, still ? c.Th : c.egtRaw, dt, still ? 30 : 1.6);
      }
    }
    fr /= N_CYL;

    // ── running state ──
    this.running = rpm > 250 && fr > 0.3 && !this.starterOn;

    // ── alternator, load regulator and the resistor grid ──
    const excited = powered && inp.genField >= 0.5 && this.running;
    const derate = this.hot ? 0.25 : 1;
    const wanted = excited ? NOTCH_LOAD[notch] * RATED_POWER * ALTERNATOR_EFF * this.regulator * derate : 0;
    this.loadRef = slew(this.loadRef, wanted, (wanted > this.loadRef ? 210e3 : 700e3) * dt);
    if (excited) {
      // asked for more than the engine can give at this speed, the regulator weakens the field
      // and it gives the load back only once the governor has fuel in hand again
      const under = this.speedRef - rpm;
      if (this.rack >= this.rackLimit - 0.015 && under > 6) this.regulator = Math.max(0, this.regulator - (0.2 + under / 90) * dt);
      else if (under < 3 && this.rack < this.rackLimit - 0.035) this.regulator = Math.min(1, this.regulator + 0.07 * dt);
    } else {
      this.regulator = Math.min(1, this.regulator + 0.3 * dt);
    }
    const capacity = ALTERNATOR_K * w * w;
    this.loadPower = approach(this.loadPower, Math.min(this.loadRef, capacity), dt, 0.3);
    if (this.loadPower < 1) this.loadPower = 0;
    this.altTorque = w > 5 ? this.loadPower / (ALTERNATOR_EFF * w) : 0;
    this.altVolts = Math.sqrt(this.loadPower * GRID_OHMS);
    this.altAmps = this.altVolts / GRID_OHMS;
    this.Tgrid = approach(this.Tgrid, amb.T + 560 * Math.pow(this.loadPower / (RATED_POWER * ALTERNATOR_EFF), 0.8), dt, 14);

    // ── friction and accessories ──
    const viscF = Math.pow(visc, 0.55);
    const fmep = FMEP_STATIC * (0.8 + 0.2 * viscF) + FMEP_SPEED * (Math.abs(rpm) / RATED_RPM) * viscF;
    this.frictionTorque = (fmep * V_DISP_TOTAL) / FOUR_PI;
    const wn = Math.abs(w) / (RATED_RPM / 9.549297);
    this.accTorque = (ACCESSORY_POWER * wn * wn + FAN_POWER * this.fanSpeed * (this.charging ? 1 : 0)) / Math.max(20, Math.abs(w));

    // ── pressure losses in the ducts ──
    const flow = Math.max(0, this.turbo.flowC);
    this.filterDrop = FILTER_K * flow * flow;
    this.coolerDrop = COOLER_K * flow * flow;
    this.stackDrop = STACK_K * this.turbo.flowT * this.turbo.flowT;

    if (dt <= 0) {
      this.publish(fr, 0, peak);
      return;
    }

    // ── averages over the slow step ──
    const tq = this.torqueAccT > 0 ? this.torqueAcc / this.torqueAccT : 0;
    this.torqueAcc = this.torqueAccT = 0;
    this.torque = approach(this.torque, tq, dt, 0.25);
    this.power = this.torque * w;
    this.fuelRate = approach(this.fuelRate, this.fuelAcc / dt, dt, 0.4);
    this.tank = Math.max(0, this.tank - this.fuelAcc / FUEL_DENSITY);
    this.fuelAcc = 0;
    this.airFlow = approach(this.airFlow, this.airAcc / dt, dt, 0.25);
    this.airAcc = 0;
    if (this.smokeN > 0) {
      const soot = this.sootAcc / this.smokeN;
      const raw = this.rawAcc / this.smokeN;
      const k = 1 - Math.exp(-this.smokeN / 10);
      this.smoke += (soot - this.smoke) * k;
      this.white += (raw - this.white) * k;
      this.sootAcc = this.rawAcc = 0;
      this.smokeN = 0;
    } else if (rpm < 30) {
      this.smoke = approach(this.smoke, 0, dt, 1.5);
      this.white = approach(this.white, 0, dt, 1.5);
    }
    this.surgeHold = Math.max(0, this.surgeHold - dt);
    if (this.turbo.surging) {
      this.surgeLevel = Math.min(1, this.surgeLevel + dt / 0.15);
      // the air runs back through the wheel in coughs, a few a second, not on every step of the model
      if (this.surgeHold <= 0) {
        this.signal('surge', {});
        this.surgeHold = 0.3;
      }
    } else {
      this.surgeLevel = Math.max(0, this.surgeLevel - dt / 0.6);
    }

    // ── exhaust: gas, thermocouple and metal ──
    {
      const gas = this.exT;
      this.Tegt = approach(this.Tegt, rpm > 30 ? gas : this.Tpipe, dt, 2.2);
      const flowing = clamp01(this.turbo.flowT / 2);
      this.Tpipe = approach(this.Tpipe, rpm > 30 ? amb.T + 0.78 * (gas - amb.T) : amb.T, thermal, rpm > 30 ? 90 - 55 * flowing : 900);
      this.Tturbine = approach(this.Tturbine, rpm > 30 ? amb.T + 0.6 * (0.5 * (gas + this.turbo.T4) - amb.T) : amb.T, thermal, rpm > 30 ? 120 - 70 * flowing : 1100);
      // the manifold takes heat out of slow-moving gas
      this.exT -= (this.exT - this.Tpipe) * (1 - Math.exp(-dt / (0.5 + 4 * flowing)));
      // and the charge air manifold warms cold air a little on a hot engine
      this.Tman += (0.5 * (this.Tcool + amb.T) - this.Tman) * (1 - Math.exp(-dt / 6));
    }

    // ── cooling water ──
    {
      const Tc = this.Tcool - K0;
      this.thermostat = approach(this.thermostat, smoothstep(71, 80, Tc), dt, 4);
      // two fans, switched in one after the other
      if (this.fanStage < 1 && Tc > 81) this.fanStage = 1;
      if (this.fanStage < 2 && Tc > 87) this.fanStage = 2;
      if (this.fanStage > 1 && Tc < 83) this.fanStage = 1;
      if (this.fanStage > 0 && Tc < 77) this.fanStage = 0;
      this.fan = this.faults.fan || !this.charging ? 0 : this.fanStage / 2;
      this.fanSpeed = approach(this.fanSpeed, this.fan, dt, 2.5);
      const pumping = clamp01(rpm / 300);
      const rad = (UA_RADIATOR + UA_FANS * this.fanSpeed) * this.thermostat * pumping * (this.Tcool - amb.T);
      const fromOil = UA_OIL_COOLER * pumping * (this.Toil - this.Tcool);
      const shell = 260 * (this.Tcool - amb.T);
      this.Tcool += ((headHeat + fromOil - rad - shell) * thermal) / C_COOLANT;
      const frictionHeat = 0.75 * this.frictionTorque * Math.abs(w);
      this.Toil += ((frictionHeat + oilHeat - fromOil - 140 * (this.Toil - amb.T)) * thermal) / C_OIL;
      if (this.Tcool > 395) this.Tcool = 395;
    }

    this.diagnose(dt, fr, rpm);
    this.publish(fr, dt, peak);
  }

  private diagnose(dt: number, fireRate: number, rpm: number): void {
    const inp = this.inputs;
    if (this.running) this.runTime += dt;
    if (this.running && !this.wasRunning && this.runTime < 0.5) this.msg('good', 'Engine running. The governor brings it to idle.', 'running', 3);
    if (!this.running && this.wasRunning && rpm < 200 && !this.starterOn) {
      let why = 'The load was more than the engine could carry.';
      let level: MessageLevel = 'warn';
      if (this.tripOverspeed) why = 'The overspeed trip has shut the fuel off.';
      else if (this.tripOil) why = 'The governor has shut it down for low oil pressure.';
      else if (this.stopping || this.rackCmd === 0) {
        why = 'Fuel racks at no fuel.';
        level = 'info';
      } else if (this.fuelPressure < 0.5 * FUEL_PRESSURE) {
        why = this.tank <= 0 ? 'The fuel tank is empty.' : 'The fuel pump is off: the injection pumps ran dry.';
        level = this.tank <= 0 ? 'warn' : 'info';
      }
      this.msg(level, `Engine stopped. ${why}`, 'stopped', 2);
      this.runTime = 0;
    }
    if (!this.running && rpm < 200) this.runTime = 0;
    this.wasRunning = this.running || (this.wasRunning && rpm >= 200);

    // hints while cranking without a start
    this.hintCooldown -= dt;
    if (this.starterOn && this.crankTime > 4 && fireRate < 0.25 && this.hintCooldown <= 0) {
      this.hintCooldown = 8;
      if (this.fuelPressure < 0.5 * FUEL_PRESSURE) this.msg('warn', 'Cranking without fuel: switch on the fuel pump.', 'hint-fuel', 6);
      else if (this.tripOil) this.msg('warn', 'The low-oil shutdown is still tripped: reset it.', 'hint-trip', 6);
      else if (rpm < 55) this.msg('warn', 'The engine turns too slowly to light the fuel: the batteries are weak or the oil is very cold.', 'hint-slow', 6);
      else this.msg('info', 'The air in the cylinders is not hot enough yet. Keep cranking: each compression warms the metal a little.', 'hint-cold', 6);
    }
    if (this.starterOn && this.starterHeat > 0.75) this.msg('warn', 'The starting motors are getting hot. After half a minute of cranking they need a few minutes to cool.', 'starter-hot', 30);
    if (inp.start === 2 && inp.battery < 0.5) this.msg('warn', 'Nothing happens: the battery switch is open.', 'hint-battery', 5);

    // protective devices
    if (rpm > OVERSPEED_RPM && !this.tripOverspeed) {
      this.tripOverspeed = true;
      this.msg('alert', `Overspeed trip at ${Math.round(rpm)} rpm: the fuel is shut off. It stays out until it is reset by hand.`, 'trip-os', 5);
    }
    if (this.running && this.runTime > 10 && !this.tripOil) {
      const need = rpm > 800 ? 1.9e5 : 0.75e5;
      if (this.oilPressure < need) {
        this.tripOil = true;
        this.msg('alert', 'Low oil pressure: the governor has shut the engine down before the bearings suffer.', 'trip-oil', 5);
      }
    }
    const Tc = this.Tcool - K0;
    if (!this.hot && Tc > COOLANT_ALARM) {
      this.hot = true;
      this.msg('alert', 'Hot engine: the load is cut back until the water has cooled.', 'hot', 20);
    } else if (this.hot && Tc < COOLANT_ALARM - 8) {
      this.hot = false;
    }

    if (this.running) {
      if (this.smoke > 0.45) this.msg('warn', 'Black smoke: more fuel is going in than the air in the cylinders can burn.', 'smoke', 25);
      if (this.white > 0.35 && this.runTime < 60) this.msg('info', 'White smoke: some of the fuel is leaving unburned while the cylinders are still cold.', 'white', 40);
      if (this.surgeLevel > 0.8) this.msg('warn', 'The turbocharger is surging: it is asked for more pressure than it can hold at this flow.', 'surge', 20);
      if (this.faults.injector && this.runTime > 6) this.msg('info', `One exhaust temperature is far below the others: cylinder ${cylName(DEAD_CYL)} is not firing.`, 'dead-cyl', 60);
      if (this.regulator < 0.85 && this.loadPower > 50e3) this.msg('info', 'The load regulator has weakened the field: the engine could not carry the load asked of it.', 'regulator', 40);
    }
    if (this.tank <= 0) this.msg('alert', 'The fuel tank is empty.', 'tank', 60);
    if (this.oilQty < 0.3 * OIL_CAPACITY && this.faults.oilLoss) this.msg('warn', 'The oil level is falling fast.', 'oil-level', 30);
  }

  private publish(fireRate: number, _dt: number, peak: number): void {
    const o = this.outputs;
    const amb = this.amb;
    const rpm = this.omega * 9.549297;
    o.rpm = rpm;
    o.running = this.running ? 1 : 0;
    o.fireRate = fireRate;
    o.notch = this.notch;
    o.speedRef = this.speedRef;
    o.rack = this.rack;
    o.rackLimit = this.rackLimit;
    o.limited = this.rack >= this.rackLimit - 0.012 && this.rackLimit < 0.995 && this.running ? 1 : 0;
    o.timing = this.soiDeg;
    o.map = this.pMan;
    o.boost = this.pMan - amb.p;
    o.exhaustPressure = this.pEx - amb.p;
    o.turboRpm = this.turbo.rpm;
    o.airFlow = Math.max(0, this.airFlow);
    o.surge = this.surgeLevel;
    o.surgeMargin = this.turbo.margin;
    o.compressorTemp = this.turbo.T2 - K0;
    o.manifoldTemp = this.Tman - K0;
    o.turbineInlet = this.Tegt - K0;
    o.stackTemp = (this.running ? this.turbo.T4 : this.Tturbine) - K0;
    let lam = 0;
    let n = 0;
    let lo = 1e9;
    let hi = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      const e = c.egt - K0;
      o[`egt${i + 1}`] = e;
      if (e < lo) lo = e;
      if (e > hi) hi = e;
      if (c.lambda > 0) {
        lam += c.lambda;
        n++;
      }
    }
    o.egtSpread = hi - lo;
    o.lambda = n > 0 && this.running ? Math.min(9.9, lam / n) : 0;
    o.smoke = this.smoke;
    o.whiteSmoke = this.white;
    o.peakPressure = this.running ? peak : 0;
    o.torque = this.torque;
    o.power = Math.max(0, this.power);
    o.fuelFlow = this.fuelRate / FUEL_DENSITY; // litres per second
    o.fuelMass = this.fuelRate;
    o.sfc = this.power > 80e3 ? (this.fuelRate / this.power) * 3.6e9 : 0;
    o.efficiency = this.power > 80e3 && this.fuelRate > 0 ? this.power / (this.fuelRate * LHV_DIESEL) : 0;
    o.fuelQty = this.tank;
    o.fuelPressure = this.fuelPressure;
    o.altPower = this.loadPower;
    o.altVolts = this.altVolts;
    o.altAmps = this.altAmps;
    o.regulator = this.regulator;
    o.gridTemp = this.Tgrid - K0;
    o.coolant = this.Tcool - K0;
    o.oilTemp = this.Toil - K0;
    o.oilPressure = this.oilPressure;
    o.oilQty = this.oilQty;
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
    o.hot = this.hot ? 1 : 0;
    o.stopping = this.stopping ? 1 : 0;
  }
}
