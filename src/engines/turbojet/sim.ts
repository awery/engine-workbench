import { R_AIR, atmosphere } from '../../core/atmosphere';
import { approach, clamp, clamp01, makeRng, smoothstep } from '../../core/mathx';
import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import {
  BLEED_CLOSES,
  type CycleInput,
  type CycleState,
  DESIGN,
  FAR_STOICH,
  HEALTHY,
  type MapCondition,
  OMEGA_DESIGN,
  SIZING,
  netPower,
  solveCycle,
  staticInlet,
  steadyFuel,
  surgeMargin,
} from './cycle';
import { INPUT_DEFAULTS } from './inputs';
import { EGT_LIMIT, EGT_START_LIMIT, N_IDLE, N_STARTER_CUTOUT } from './spec';

/**
 * Simulation of a single-spool turbojet.
 *
 * At every instant the gas path is taken to be in equilibrium: the compressor,
 * combustion chamber, turbine and nozzle settle on the one mass flow they can
 * all pass (see `cycle.ts`). What changes with time is the speed of the shaft,
 * driven by the difference between turbine and compressor power, and the fuel
 * flow, set by the fuel control unit or, in direct mode, by the lever alone.
 * Starting, light-up, hot and hung starts, surge, flame-out and windmilling
 * all come out of those same relations.
 */

export const FAULT_IDS = ['igniters', 'bleedClosed', 'bleedOpen', 'fod', 'inletIce', 'lpPump', 'oilLeak', 'weakBattery'] as const;

const INERTIA = 2.0; // rotor, kg m2
const STEP = 0.004;
const K = 273.15;

/** speed the lever asks for at its forward stop with the fuel control in DIRECT, on a standard day at sea level */
const N_DIRECT_MAX = 1.04;

const TANK_LITRES = 600;
const KEROSENE = 0.8; // kg per litre
const OIL_CAPACITY = 9; // litres
const OIL_RELIEF = 3.1e5;
const BATTERY_AH = 40;
const WEAK_BATTERY_AH = 3;
const STARTER_KT = 0.12; // N m per ampere
const STARTER_R = 0.022;
const STARTER_FREE = 700; // rad/s at 24 V
const MIN_FUEL = 0.012;
/** metal temperature above which the turbine blades creep and burn, K */
const BLADE_LIMIT = 1185;

// ───────────────────────────── fuel schedules ─────────────────────────────

interface Schedules {
  /** speeds the tables are given at */
  n: number[];
  /** most fuel per unit of delivery pressure the acceleration control allows, kg/s per Pa */
  acc: number[];
  /** least fuel per unit of delivery pressure that keeps the flame alight */
  dec: number[];
  /** fuel for steady running at sea level, kg/s (0 where the engine cannot sustain itself) */
  steady: number[];
}

let schedules: Schedules | null = null;

/**
 * The acceleration control unit meters fuel in proportion to compressor
 * delivery pressure, along a schedule found on the test bed: as much as the
 * engine will take at each speed without surging or overheating.
 */
function buildSchedules(): Schedules {
  const s: Schedules = { n: [], acc: [], dec: [], steady: [] };
  for (let n = 0.05; n < 1.126; n += 0.025) {
    const map: MapCondition = { ...HEALTHY, bleed: n < BLEED_CLOSES };
    const base = staticInlet(map);
    // the jet pipe may run hotter for the few seconds of an acceleration than it may at a start
    const t5Limit = 925 + 75 * smoothstep(0.3, 0.5, n);
    const ok = (fuel: number): CycleState | null => {
      const c = solveCycle({ ...base, n, fuel, lit: true });
      return !c.surge && surgeMargin(c) > 0.08 && c.T5 < t5Limit && c.T4 < 1260 ? c : null;
    };
    let lo = 0.004;
    let hi = 1.0;
    for (let k = 0; k < 26; k++) {
      const mid = 0.5 * (lo + hi);
      if (ok(mid)) lo = mid;
      else hi = mid;
    }
    const c = solveCycle({ ...base, n, fuel: lo, lit: true });
    s.n.push(n);
    s.acc.push(lo / c.P3);
    const lean = solveCycle({ ...base, n, fuel: 0.0065 * c.W2, lit: true });
    s.dec.push((0.0065 * lean.W2) / lean.P3);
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

export class TurbojetSim implements EngineSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;

  // ── shaft ──
  /** shaft speed, rad/s */
  omega = 0;
  /** rotor angle, rad */
  theta = 0;
  /** shaft speed as a fraction of 100 % */
  n = 0;
  seized = false;

  // ── gas path ──
  readonly cycle: CycleState;
  private cycleIn: CycleInput;
  lit = false;
  /** fuel reaching the burners, kg/s */
  fuelFlow = 0;
  /** unburned fuel lying in the chamber and the jet pipe, kg */
  pooled = 0;
  /** flames in the jet pipe and beyond, 0..1 */
  torch = 0;
  /** seconds left of the present surge cycle */
  surgeTimer = 0;
  /** decaying marker of recent surging, for the display */
  surging = 0;
  bleedOpen = true;
  /** surges so far, and surges in the present unbroken run */
  surgeCount = 0;
  private surgeRun = 0;
  private cleanTime = 0;
  private fuelOnTime = 0;
  private litTime = 0;

  // ── fuel system ──
  /** litres of kerosene */
  tank = TANK_LITRES;
  fuelPressure = 0;
  private governor = 0;
  private egtTrim = 0;
  /** why the fuel flow is what it is: 'gov', 'acc', 'dec', 'direct', 'off', 'starved' */
  fuelLimit = 'off';

  // ── starting ──
  starterOn = false;
  igniting = false;
  private starterTime = 0;
  private starterTorque = 0;
  private starterAmps = 0;
  private startAttempt = false;
  private peakStartEgt = 0;
  private hungTime = 0;

  // ── temperatures, K ──
  /** what the jet pipe thermocouples read */
  Tegt = 288;
  Tliner = 288;
  Tblade = 288;
  Tdisc = 288;
  Tpipe = 288;
  Tcasing = 288;
  Tdrum = 288;
  Toil = 288;
  turbineDamage = 0;
  private overTempTime = 0;

  // ── oil ──
  oilQty = OIL_CAPACITY;
  oilPressure = 0;
  bearingDamage = 0;
  private lowOilTime = 0;

  // ── electrical ──
  soc = 0.9;
  busVolts = 0;
  battAmps = 0;

  amb = atmosphere(0, 15);
  /** total conditions at the compressor face */
  T2 = 288;
  P2 = 101325;
  running = false;
  private wasRunning = false;
  private events: SimEvent[] = [];
  private msgTimes = new Map<string, number>();
  private rng = makeRng(19590214);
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
    if (id === 'weakBattery') this.soc = active ? 0.55 : 0.9;
    if (id === 'oilLeak' && !active) this.oilQty = OIL_CAPACITY;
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
    this.omega = this.theta = this.n = 0;
    this.seized = false;
    this.lit = false;
    this.fuelFlow = 0;
    this.pooled = 0;
    this.torch = 0;
    this.surgeTimer = this.surging = 0;
    this.surgeCount = this.surgeRun = 0;
    this.cleanTime = 0;
    this.bleedOpen = true;
    this.fuelOnTime = this.litTime = 0;
    this.tank = TANK_LITRES;
    this.fuelPressure = 0;
    this.governor = this.egtTrim = 0;
    this.fuelLimit = 'off';
    this.starterOn = this.igniting = false;
    this.starterTime = this.starterTorque = this.starterAmps = 0;
    this.startAttempt = false;
    this.peakStartEgt = this.hungTime = 0;
    this.Tegt = this.Tliner = this.Tblade = this.Tdisc = this.Tpipe = this.Tcasing = this.Tdrum = this.Toil = T;
    this.turbineDamage = this.overTempTime = 0;
    this.oilQty = OIL_CAPACITY;
    this.oilPressure = 0;
    this.bearingDamage = this.lowOilTime = 0;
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

  get mapCondition(): MapCondition {
    return this.cycleIn.map;
  }

  // ───────────────────────────── one step ─────────────────────────────

  private advance(dt: number): void {
    const inp = this.inputs;
    const amb = (this.amb = this.ambient());
    const n = (this.n = this.omega / OMEGA_DESIGN);
    const c = this.cycle;
    const sch = fuelSchedules();
    const thermal = clamp(inp.warmup, 1, 30);

    // ── intake: ram pressure and what the duct loses ──
    const mach = inp.airspeed / Math.sqrt(1.4 * R_AIR * amb.T);
    const ram = 1 + 0.2 * mach * mach;
    const ice = this.faults.inletIce ? 1 : 0;
    const recovery = 1 - (1 - DESIGN.intakeRecovery + 0.07 * ice) * clamp01(c.wCorr * c.wCorr);
    this.T2 = amb.T * ram;
    this.P2 = amb.p * Math.pow(ram, 3.5) * recovery;
    const nCorr = n / Math.sqrt(this.T2 / 288.15);

    // ── electrical ──
    const master = inp.master > 0.5;
    // a battery holds its voltage until it is nearly empty, then lets go all at once
    const vOc = 23.2 + 2.5 * this.soc - 16 * (1 - smoothstep(0, 0.12, this.soc));
    const rInt = 0.012 / (0.15 + 0.85 * this.soc);
    const generating = master && inp.generator > 0.5 && n > 0.3 && !this.starterOn;
    const load = master ? 12 + (inp.lpPump > 0.5 ? 9 : 0) + (this.igniting ? 6 : 0) : 0;
    let wantStarter = master && inp.starter > 0.5 && !this.seized;
    if (wantStarter && !this.starterOn && n > 0.3) {
      wantStarter = false;
      inp.starter = 0;
      this.msg('info', 'The starter will not engage: the engine is already turning too fast.', 'starter-fast', 5);
    }
    let iStart = 0;
    if (wantStarter) {
      const backEmf = (24 * this.omega) / STARTER_FREE;
      iStart = Math.max(0, (vOc - backEmf) / (rInt + STARTER_R));
      if (vOc - iStart * rInt < 8) {
        // the contactor drops out when the battery sags this far
        wantStarter = false;
        iStart = 0;
        inp.starter = 0;
        this.msg('alert', 'Battery too weak: the starter contactor has dropped out.', 'weak-batt', 6);
      }
    }
    if (wantStarter !== this.starterOn) {
      this.starterOn = wantStarter;
      this.signal(wantStarter ? 'starterOn' : 'starterOff');
      if (wantStarter) {
        this.starterTime = 0;
        this.startAttempt = inp.starter > 1.5;
        this.peakStartEgt = 0;
        this.hungTime = 0;
      }
    }
    this.starterAmps = iStart;
    this.starterTorque = STARTER_KT * iStart;
    if (this.starterOn) {
      this.starterTime += dt;
      if (n >= N_STARTER_CUTOUT) {
        inp.starter = 0;
        this.msg('info', `Starter cut out at ${Math.round(n * 100)} %: the engine is accelerating on its own.`, 'cutout', 5);
      } else if (this.starterTime > 45) {
        inp.starter = 0;
        this.msg('alert', 'Starter time limit reached (45 s). Let it cool before another attempt.', 'starter-limit', 5);
      }
    }
    if (generating) {
      const charge = clamp((28 - vOc) / 0.05, 0, 120);
      this.battAmps = charge;
      this.busVolts = 28;
    } else {
      this.battAmps = -(load + iStart);
      this.busVolts = vOc + this.battAmps * rInt;
    }
    // a worn-out battery shows a healthy voltage but holds a fraction of the charge, and will not take more
    const capacity = this.faults.weakBattery ? WEAK_BATTERY_AH : BATTERY_AH;
    if (!this.faults.weakBattery || this.battAmps < 0) this.soc = clamp01(this.soc + (this.battAmps * dt) / (capacity * 3600));
    const busLive = master && this.busVolts > 10;

    // ── ignition ──
    const sparking = busLive && ((this.starterOn && inp.starter > 1.5) || inp.igniters > 0.5);
    this.igniting = sparking;
    const sparkGood = sparking && !this.faults.igniters;

    // ── fuel supply ──
    const lpOn = busLive && inp.lpPump > 0.5 && !this.faults.lpPump;
    const tankHas = this.tank > 0;
    this.fuelPressure = approach(this.fuelPressure, tankHas && lpOn ? 1.6e5 : 0, dt, 0.4);
    // without the tank pump the engine pump has to suck its fuel up, and cavitates at any real flow
    const supplyMax = !tankHas ? 0 : lpOn ? 1 : 0.075 * (amb.p / 101325);

    // ── fuel control ──
    const hp = inp.hpCock > 0.5 && n > 0.02;
    const thr = clamp01(inp.throttle);
    let want = 0;
    let limit = 'off';
    if (hp) {
      const accMax = Math.max(MIN_FUEL, lookup(sch.n, sch.acc, nCorr) * c.P3);
      if (inp.fuelControl > 0.5) {
        // direct: the lever is a tap, set against nothing but the air pressure, and nothing protects the engine
        want = lookup(sch.n, sch.steady, N_IDLE + (N_DIRECT_MAX - N_IDLE) * thr) * (this.P2 / (101325 * DESIGN.intakeRecovery));
        limit = 'direct';
      } else {
        const nDemand = N_IDLE + (1 - N_IDLE) * thr;
        const err = nDemand - n;
        const decMin = Math.max(MIN_FUEL, lookup(sch.n, sch.dec, nCorr) * c.P3);
        this.governor = clamp(this.governor + 1.6 * err * dt, decMin, accMax);
        want = this.governor + 1.1 * err;
        // top temperature control: back off if the jet pipe runs too hot
        const over = this.Tegt - K - (EGT_LIMIT - 12);
        this.egtTrim = clamp(this.egtTrim + (over > 0 ? 0.004 * over : -0.02) * dt, 0, 0.25);
        want *= 1 - this.egtTrim;
        limit = 'gov';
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
      this.governor = MIN_FUEL;
      this.egtTrim = 0;
    }
    this.fuelLimit = limit;
    this.fuelFlow = approach(this.fuelFlow, want, dt, 0.07);
    if (this.fuelFlow < 1e-4) this.fuelFlow = 0;
    this.tank = Math.max(0, this.tank - (this.fuelFlow * dt) / KEROSENE);

    // ── bleed valve ──
    const bleedWas = this.bleedOpen;
    if (this.faults.bleedClosed) this.bleedOpen = false;
    else if (this.faults.bleedOpen) this.bleedOpen = true;
    else if (nCorr > BLEED_CLOSES) this.bleedOpen = false;
    else if (nCorr < BLEED_CLOSES - 0.035) this.bleedOpen = true;
    if (bleedWas !== this.bleedOpen && n > 0.3) this.signal(this.bleedOpen ? 'bleedOpen' : 'bleedClose');

    // ── the gas path ──
    const ci = this.cycleIn;
    ci.n = n;
    ci.T2 = this.T2;
    ci.P2 = this.P2;
    ci.pAmb = amb.p;
    ci.v0 = inp.airspeed;
    ci.fuel = this.fuelFlow;
    ci.lit = this.lit;
    ci.map = { bleed: this.bleedOpen, wear: this.faults.fod ? 1 : 0, distortion: ice };
    ci.turbineHealth = 1 - 0.45 * clamp01(this.turbineDamage);
    ci.stalled = this.surgeTimer > 0 ? 0.3 + 0.25 * (1 - this.surgeTimer / 0.1) : undefined;
    solveCycle(ci, c);
    if (this.surgeTimer > 0) {
      this.surgeTimer -= dt;
    } else if (c.surge && n > 0.15) {
      this.surge();
      ci.stalled = 0.3;
      solveCycle(ci, c);
    }
    this.surging *= Math.exp(-dt / 0.6);
    if (c.surge) this.cleanTime = 0;
    else if ((this.cleanTime += dt) > 1.2) this.surgeRun = 0;

    // ── combustion: light-up, flame-out, fuel that does not burn ──
    if (dt > 0) this.combustion(dt, sparkGood);

    // ── the shaft ──
    if (this.seized) {
      this.omega = 0;
    } else if (dt > 0) {
      const w = Math.max(this.omega, 25);
      let torque = netPower(c, n) / w;
      // bearings and seals
      torque -= (3 + 0.004 * this.omega) * (1 + 6 * this.bearingDamage * this.bearingDamage);
      if (this.starterOn) torque += this.starterTorque;
      // the air stream turns the blades of a dead engine in flight
      const q = 0.5 * amb.rho * inp.airspeed * inp.airspeed;
      const nWind = 0.00105 * inp.airspeed;
      if (n < nWind) torque += 0.0032 * q * (1 - n / Math.max(nWind, 1e-3));
      let wNew = this.omega + (torque / INERTIA) * dt;
      if (wNew < 0) wNew = 0;
      this.omega = wNew;
      this.theta = (this.theta + this.omega * dt) % (Math.PI * 2);
    }

    // ── oil ──
    if (dt > 0) {
      if (this.faults.oilLeak) this.oilQty = Math.max(0, this.oilQty - 0.12 * dt);
      const ToilC = this.Toil - K;
      const visc = clamp(Math.exp((60 - ToilC) / 45), 0.6, 3);
      const pickup = smoothstep(0.8, 2.5, this.oilQty);
      const pT = Math.min(OIL_RELIEF * (1 + 0.1 * (visc - 1)), 9.5e5 * n * Math.sqrt(visc)) * pickup;
      this.oilPressure = approach(this.oilPressure, pT, dt, pT > this.oilPressure ? 0.8 : 0.4);
      if (n > 0.25 && this.oilPressure < 0.5e5) {
        this.lowOilTime += dt;
        if (this.lowOilTime > 3) {
          this.bearingDamage += (dt / 22) * (0.5 + n);
          this.msg('alert', 'No oil pressure: the shaft bearings are running dry. Shut down now.', 'oil-dry', 8);
        }
        if (this.bearingDamage >= 1 && !this.seized) {
          this.seized = true;
          this.omega = 0;
          this.lit = false;
          this.msg('alert', 'A main bearing has failed and the rotor has seized. Reset the bench to repair.', 'seized', 1e9);
        }
      } else this.lowOilTime = 0;
      const heat = 22e3 * n * n * (1 + 4 * this.bearingDamage) + 30 * (this.Tdisc - this.Toil);
      // the oil is cooled by the fuel on its way to the burners, and by the casing
      const cool = (110 + 470 * clamp01(this.fuelFlow / 0.45)) * Math.max(0, this.Toil - amb.T - 8);
      this.Toil += ((heat - cool) / 16000) * dt * thermal;
    }

    // ── metal and probe temperatures ──
    if (dt > 0) {
      // metal exchanges heat with the gas stream in proportion to the flow, and slowly with the room
      const flowing = 1 - Math.exp(-c.W4 / 1.5);
      const dth = dt * thermal;
      const soak = (T: number, gas: number, tauGas: number, tauRoom: number, dtGas = dth): number => T + ((gas - T) * flowing * dtGas) / tauGas + ((amb.T - T) * dth) / tauRoom;
      // fuel burning in the jet pipe passes straight over the thermocouples
      this.Tegt = approach(this.Tegt, flowing > 0.1 ? c.T5 + 260 * this.torch : this.Tpipe, dt, 0.5 + 6 * (1 - flowing));
      this.Tliner = soak(this.Tliner, 0.55 * c.T4 + 0.45 * c.T3, 9, 900);
      // the thin blades follow the gas within seconds, whatever the thermal speed setting
      this.Tblade = soak(this.Tblade, 0.9 * c.T4 + 0.1 * c.T3, 4, 700, dt);
      this.Tdisc = soak(this.Tdisc, 0.45 * c.T4 + 0.55 * c.T3, 60, 1500);
      this.Tpipe = soak(this.Tpipe, 0.85 * c.T5 + 0.15 * amb.T, 14, 800);
      this.Tcasing = soak(this.Tcasing, 0.8 * c.T3 + 0.2 * amb.T, 25, 1000);
      this.Tdrum = soak(this.Tdrum, 0.9 * c.T3 + 0.1 * amb.T, 40, 1500);

      // the blades creep and burn when the gas is too hot
      if (this.Tblade > BLADE_LIMIT) {
        const x = (this.Tblade - BLADE_LIMIT) / 100;
        this.turbineDamage = Math.min(1, this.turbineDamage + (0.02 + (x * x) / 5) * dt);
        this.overTempTime += dt;
        if (this.overTempTime > 0.5) this.msg('alert', 'Turbine over-temperature: the blades are hotter than their metal can stand and are being damaged. Reduce the fuel flow.', 'overtemp', 6);
        if (this.turbineDamage >= 1) this.msg('alert', 'The turbine blades have burned and stretched. The engine has lost much of its power. Reset the bench to repair.', 'burned', 1e9);
      } else this.overTempTime = 0;
    }

    this.running = this.lit && n > 0.3 && !this.starterOn;
    if (dt > 0) this.diagnose(dt);
    this.publish();
    this.time += dt;
  }

  private surge(): void {
    const c = this.cycle;
    this.surgeTimer = 0.1;
    this.surging = 1;
    this.surgeCount++;
    const intensity = clamp01((c.PRsurge - 1) / 5);
    this.signal('surge', { intensity });
    this.msg('alert', 'Compressor surge: the airflow has broken down and reversed with a bang. Reduce the fuel flow.', 'surge', 6);
    // surging that is left to go on blows the flame out
    this.surgeRun++;
    if (this.lit && this.surgeRun >= 32) {
      this.lit = false;
      this.signal('flameout');
      this.msg('alert', 'Flame-out: the surging went on until it blew the flame out.', 'flameout', 4);
    }
  }

  private combustion(dt: number, sparkGood: boolean): void {
    const c = this.cycle;
    const air = c.W2 - c.Wbleed;
    const farAll = air > 0.05 ? this.fuelFlow / air : this.fuelFlow > 0 ? 1 : 0;
    // only about a quarter of the air enters the primary zone, where the flame sits
    const phiPrimary = farAll / 0.27 / FAR_STOICH;
    if (this.fuelFlow > 0) this.fuelOnTime += dt;
    else this.fuelOnTime = 0;

    if (this.lit) {
      this.litTime += dt;
      const leanLimit = 0.0042 * (1 + 0.5 * (1 - smoothstep(0.9e5, 2e5, c.P3)));
      let why = '';
      if (this.fuelFlow < 0.004) why = this.inputs.hpCock < 0.5 ? 'The HP cock is shut: this is the normal way to stop.' : this.tank <= 0 ? 'The tank is empty.' : 'No fuel is reaching the burners.';
      else if (farAll < leanLimit) why = 'Too little fuel for the air passing through: the flame went out lean.';
      if (why) {
        this.lit = false;
        this.signal('flameout');
        const normal = this.inputs.hpCock < 0.5;
        this.msg(normal ? 'info' : 'alert', `${normal ? 'Flame out.' : 'Flame-out.'} ${why}`, 'flameout', 3);
      }
      // fuel beyond what the chamber air can burn carries on burning in the jet pipe
      const excess = Math.max(0, this.fuelFlow - c.burned);
      this.torch = approach(this.torch, clamp01(excess / 0.05 + this.pooled / 0.25), dt, 0.15);
      this.pooled = Math.max(0, this.pooled - 0.35 * dt);
    } else {
      this.litTime = 0;
      this.torch = approach(this.torch, 0, dt, 0.3);
      // unburned fuel: some is blown through as mist, some lies in the casing
      this.pooled = Math.max(0, this.pooled + this.fuelFlow * 0.7 * dt - this.pooled * (0.002 + 0.14 * smoothstep(1.2, 2.4, c.W2)) * dt);
      if (sparkGood && this.fuelFlow > 0.006 && air > 0.15) {
        const mixture = smoothstep(0.35, 0.7, phiPrimary) * (1 - smoothstep(3.2, 4.5, phiPrimary));
        // a flame kernel has to survive the draught: easy at cranking speed, hard at high flow and low pressure
        const draught = 1 - smoothstep(0.35, 0.6, c.nCorr * (101325 / Math.max(c.P3, 5e4)));
        if (this.rng() < 1.4 * mixture * draught * dt) {
          this.lit = true;
          const wet = this.pooled;
          this.signal('lightoff', { torch: clamp01(wet / 0.3) });
          if (wet > 0.12) {
            this.msg('warn', 'Light-up with fuel lying in the engine: it burns off in the jet pipe as a long flame.', 'torching', 10);
          } else {
            this.msg('good', 'Light-up: the flame is established and the jet pipe temperature is rising.', 'lightup', 5);
          }
        }
      }
    }
  }

  private diagnose(dt: number): void {
    const inp = this.inputs;
    const c = this.cycle;
    const n = this.n;
    const egtC = this.Tegt - K;

    if (this.running && !this.wasRunning) this.msg('good', `Engine running. It will settle at idle, ${Math.round(N_IDLE * 100)} %.`, 'running', 5);
    this.wasRunning = this.running;

    // ── the start ──
    if (this.starterOn) {
      if (this.lit) this.peakStartEgt = Math.max(this.peakStartEgt, egtC);
      if (this.startAttempt && !this.lit && this.fuelOnTime > 8) {
        this.msg(
          'warn',
          this.faults.igniters
            ? 'No light-up: fuel is flowing but the igniters give no spark. Unburned fuel is collecting. Shut the HP cock and motor the engine to blow it out.'
            : 'No light-up after 8 s of fuel. Shut the HP cock and motor the engine to blow the fuel out before trying again.',
          'wet-start',
          12,
        );
      }
      if (this.startAttempt && !this.lit && inp.hpCock < 0.5 && n > 0.1 && this.starterTime > 6) {
        this.msg('info', 'The engine is turning at light-up speed. Open the HP cock to admit fuel.', 'need-fuel', 12);
      }
      if (this.lit && n < 0.3) {
        // not accelerating with the flame alight: a hung start, and the temperature climbs
        this.hungTime += dt;
        if (this.hungTime > 12 && egtC > 540) {
          this.msg('alert', 'Hung start: the engine is alight but stuck below the speed at which it can drive itself, with its turbine soaking in hot gas. Shut the HP cock.', 'hung', 8);
        }
      }
    } else {
      this.hungTime = 0;
      if (this.lit && n < 0.3 && n > 0.03) {
        this.hungTime += dt;
        if (this.hungTime > 4) this.msg('alert', 'Alight below self-sustaining speed with no starter to help: the engine cannot accelerate and will only slow down and overheat. Shut the HP cock.', 'hung', 8);
      }
    }
    if (this.lit && n < 0.45 && egtC > EGT_START_LIMIT) {
      this.msg('alert', `Hot start: jet pipe temperature above the ${EGT_START_LIMIT} °C starting limit. Shut the HP cock at once.`, 'hot-start', 6);
    }
    if (inp.hpCock > 0.5 && n > 0.02 && n < 0.07 && this.starterOn && this.fuelFlow > 0.004) {
      this.msg('warn', 'Fuel admitted too early: there is hardly any airflow yet to carry the heat away. Wait for 10 % before opening the HP cock.', 'early-fuel', 15);
    }

    // ── running ──
    if (n > 1.03) this.msg('alert', 'Overspeed: above 103 %. The centrifugal loads on the discs rise with the square of speed. Reduce the fuel flow.', 'overspeed', 8);
    if (this.running && egtC > EGT_LIMIT + 15 && n >= 0.45) {
      this.msg('alert', `Jet pipe temperature above the ${EGT_LIMIT} °C limit.`, 'egt-high', 10);
    }
    if (this.fuelLimit === 'starved' && inp.hpCock > 0.5 && n > 0.2) {
      this.msg('warn', 'Fuel starvation: without the tank pump the engine cannot draw the fuel it is asking for.', 'starved', 15);
    }
    if (this.running && this.faults.bleedOpen && n > 0.9) {
      this.msg('warn', 'The bleed valve is still open at high speed: air the compressor has worked on is being thrown away.', 'bleed-open', 30);
    }
    if (this.tank <= 0) this.msg('warn', 'The fuel tank is empty.', 'tank', 30);
    if (this.running && n > 0.5 && this.oilPressure < 1.2e5 && !this.faults.oilLeak) this.msg('warn', 'Oil pressure is low.', 'oil-low', 20);
    void c;
  }

  private publish(): void {
    const o = this.outputs;
    const c = this.cycle;
    const master = this.inputs.master > 0.5;
    o.n = this.n;
    o.rpm = this.omega * 9.549297;
    o.egt = this.Tegt - K;
    o.tet = c.T4 - K;
    o.t3 = c.T3 - K;
    o.thrust = c.thrust;
    o.fuelFlow = this.fuelFlow;
    o.airFlow = c.W2;
    o.p3 = c.P3;
    o.pr = c.PR;
    o.epr = c.P5 / this.P2;
    o.surgeMargin = this.surgeTimer > 0 ? 0 : clamp01(surgeMargin(c));
    o.surging = this.surging;
    o.surges = this.surgeCount;
    o.jetVelocity = c.V8;
    // grams of fuel a second for each kilonewton
    o.tsfc = c.thrust > 200 && this.fuelFlow > 0 ? (this.fuelFlow / c.thrust) * 1e6 : 0;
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
    o.bleed = this.bleedOpen ? 1 : 0;
    o.torch = this.torch;
    o.pooled = this.pooled;
    o.mach = this.inputs.airspeed / Math.sqrt(1.4 * R_AIR * this.amb.T);
    o.seized = this.seized ? 1 : 0;
    o.turbineDamage = this.turbineDamage;
    o.limited = this.fuelLimit === 'acc' ? 1 : this.fuelLimit === 'dec' ? -1 : 0;
    o.ratedThrust = SIZING.thrust;
  }
}
