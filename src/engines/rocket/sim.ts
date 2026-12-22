import { approach, clamp, clamp01, makeRng, slew, smoothstep } from '../../core/mathx';
import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import {
  CP_FUEL,
  DESIGN,
  G0,
  GG_CP,
  GG_GAS,
  type NozzleFlow,
  RHO_FUEL,
  SIZING,
  ambientPressure,
  cstar,
  cstarOf,
  flameTemp,
  kelvin,
  loxDensity,
  loxVapourPressure,
  nozzleFlow,
  pumpHead,
  pumpTorque,
  spoutingVelocity,
  turbineTorque,
  wallPressureRatio,
} from './cycle';
import { ENVIRONMENT, INPUT_DEFAULTS } from './inputs';

/**
 * Simulation of a kerosene and liquid oxygen rocket engine on a test stand,
 * gas-generator cycle.
 *
 * Helium holds the run tanks at a few bar, enough to keep the pumps from
 * boiling the propellants at their inlets. One shaft carries the oxygen
 * pump, the fuel pump and the turbine. A small gas generator burns a little
 * of the same propellants very fuel-rich, cool enough for the turbine, and
 * throws its gas away overboard. The pumps feed the main chamber through
 * the main valves: oxygen straight to the injector, fuel first through the
 * cooling channels in the chamber wall.
 *
 * Four flows are worked out every step, each pushed by the pressure behind
 * it and held back by the inertia of the liquid in its pipe: main oxygen,
 * main fuel, and the two gas generator lines. The chamber and gas generator
 * pressures follow at once from what flows into them; the speed of the
 * turbopump changes with the difference between the turbine's torque and the
 * pumps'. The start, the chill-down, the igniter fluid, hard starts,
 * cavitation, flow separation, burn-through and the redline cutoffs all
 * come out of those relations and a few rules on top.
 */

export const FAULT_IDS = ['igniterFluid', 'pressurisation', 'coolingClog', 'bearing', 'ggValve', 'injector', 'instability'] as const;

const STEP = 0.002;
/** turbopump rotor, kg m2 */
const INERTIA = 0.25;
const T_AMB = 288;
const R_HE = 2077;

/** run tanks, m3; filled to 90 % */
export const TANK_LOX = 23;
export const TANK_FUEL = 14;
const FILL = 0.9;
/** helium bank on the stand, m3 at 300 bar */
const BANK_VOLUME = 1.2;
const BANK_FULL = 300e5;
const BANK_MIN = 40e5;
/** helium the spin start blows through the turbine, kg/s, and the pressure it is regulated to */
const SPIN_FLOW = 0.55;
const SPIN_PRESSURE = 30e5;
/** liquid oxygen the chill-down bleed lets through the pump, kg/s */
const CHILL_FLOW = 5;
/** the LOX pump is cold enough to start when its metal is below this, K */
export const CHILLED = 112;

/** propellant needed to fill each manifold before it reaches the injector, kg */
const DOME_LOX = 34;
const JACKET_FUEL = 36;
const GG_MANIFOLD = 0.12;
/** the main oxygen valve opens first to a small step, for a gentle oxygen lead, and all the way once the chamber has lit */
export const MOV_FIRST_STAGE = 0.2;
/** inertance of each line, length over area, 1/m */
const INERTANCE = [60, 300, 800, 800];

/** unburned propellant in the chamber, kg of oxygen equivalent, that makes a hard start, and one that destroys the engine */
export const HARD_START = 1.8;
const DESTROYING_START = 9;

/** limits watched by the redline cutoffs */
export const REDLINE = {
  overspeed: 1.1,
  /** gas generator outlet, K */
  ggTemp: 1150,
  /** throat wall, K */
  wall: 950,
  /** g */
  vibration: 20,
};
/** the copper of the throat starts to melt through */
const BURN_TEMP = 1250;

/** What one evaluation of the plumbing gives. */
interface Network {
  /** pressure surplus pushing each of the four flows, Pa */
  F: number[];
  pc: number;
  pGG: number;
  pInO: number;
  pInF: number;
  pOutO: number;
  pOutF: number;
}

export class RocketSim implements EngineSim {
  readonly inputs: Record<string, number> = { ...INPUT_DEFAULTS };
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;

  // ── turbopump ──
  /** rad/s */
  omega = 0;
  /** shaft angle, rad */
  theta = 0;
  /** speed as a fraction of rated */
  n = 0;

  // ── valves, fraction open ──
  vMov = 0;
  vMfv = 0;
  vGGo = 0;
  vGGf = 0;
  /** gas generator control valve: the throttle */
  vGGc = DESIGN.ggOpen;
  /** oxygen trim valve: the mixture control */
  vTrim = DESIGN.trimOpen;
  vChill = 0;
  vSpin = 0;
  private ggInt = 0;
  private trimInt = 0;
  /** chamber pressure the controller is steering for: the throttle setting, reached at a limited rate, Pa */
  pcRef = DESIGN.pc;
  private ggStuckAt = -1;

  // ── flows, kg/s: main oxygen, main fuel, gas generator oxygen, gas generator fuel ──
  readonly m = [0, 0, 0, 0];
  wChill = 0;
  wSpin = 0;
  /** how full the oxygen dome, the cooling jacket and the two gas generator manifolds are */
  fillO = 0;
  fillF = 0;
  fillGGo = 0;
  fillGGf = 0;

  // ── pressures, Pa ──
  pa = 101325;
  pc = 101325;
  pGG = 101325;
  pTE = 101325;
  pInO = 0;
  pInF = 0;
  pOutO = 0;
  pOutF = 0;
  pTankO = 1.1e5;
  pTankF = 1.0e5;
  pHe = BANK_FULL;
  private heMass = 0;

  // ── tanks ──
  massO = 0;
  massF = 0;
  Tlox = 90;
  rhoO = 1141;

  // ── combustion ──
  lit = false;
  ggLit = false;
  /** the flame filling the chamber after ignition, 0..1 */
  private ignRamp = 0;
  /** how long the chamber and the gas generator have been short of propellant, s */
  private starve = 0;
  private starveGG = 0;
  private ggRamp = 0;
  mainstage = false;
  /** the igniter cartridges, loaded and not yet fired */
  cartridgeGG = true;
  cartridgeMain = true;
  /** seconds of igniter fluid still to come out of each injector */
  private slugGG = 0;
  private slugMain = 0;
  /** brightness of the green igniter flash: in the chamber, at the gas generator exhaust, and at the nozzle exit with no oxygen to light */
  green = 0;
  greenGG = 0;
  greenExit = 0;
  /** unburned propellant lying in the chamber, kg */
  pooledO = 0;
  pooledF = 0;
  /** extra chamber pressure of a hard start, Pa */
  spike = 0;
  mr = 0;
  mrGG = 0;
  cstarNow = 0;
  nozzle: NozzleFlow = { cf: 0, pe: 101325, me: 0, epsFlow: DESIGN.eps, separated: false };
  extension = false;

  // ── performance ──
  thrust = 0;
  thrustMain = 0;
  isp = 0;

  // ── temperatures, K ──
  /** metal of the oxygen pump */
  Tpump = T_AMB;
  /** gas leaving the gas generator, and what its thermocouple reads */
  Tgg = T_AMB;
  TggMeasured = T_AMB;
  /** turbine blades */
  Tblade = T_AMB;
  /** gas behind the turbine */
  Tte = T_AMB;
  /** hot face of the throat wall */
  Twall = T_AMB;
  /** fuel leaving the cooling jacket, and beside the throat */
  Tcool = T_AMB;
  TcoolThroat = T_AMB;
  /** the radiation-cooled vacuum extension */
  Text = T_AMB;
  /** the nozzle skirt, regeneratively cooled */
  Tskirt = T_AMB;
  /** the oxygen dome and injector, and the oxygen feed line from the tank */
  Tdome = T_AMB;
  Tfeed = T_AMB;

  // ── dynamics ──
  /** low-frequency instability at deep throttle, 0..1 */
  chug = 0;
  /** high-frequency instability, 0..1 */
  instability = 0;
  private instabTime = 0;
  /** how much each pump is cavitating, 0..1 */
  cavO = 0;
  cavF = 0;
  npspO = 0;
  /** side load from separated flow in the nozzle, N, and its direction */
  sideLoad = 0;
  sideAngle = 0;
  vibration = 0;

  // ── damage ──
  wallBurn = 0;
  burnThrough = false;
  private burnTime = 0;
  turbineDamage = 0;
  bearingWear = 0;
  erosion = 0;
  wrecked = false;
  wreckReason = '';
  /** a fire burning round the wreck or a burn-through, 0..1 */
  fire = 0;
  /** the last hard start, as a multiple of what makes one */
  hardStart = 0;

  // ── cutoff ──
  cutoff = false;
  cutoffReason = '';
  private sequence: { t: number; id: string; v: number }[] = [];
  private redlineTimers: Record<string, number> = {};
  private noLightTime = 0;
  private noGGTime = 0;
  private shutdownTime = -1;
  private wasLit = false;
  private wasGGLit = false;
  /** the chamber and the gas generator have lit since the valves were last all shut */
  private litOnce = false;
  private ggLitOnce = false;
  private prevInputs: Record<string, number> = {};

  private events: SimEvent[] = [];
  private msgTimes = new Map<string, number>();
  private rng = makeRng(19570515);
  private acc = 0;
  private noise = 0;

  constructor() {
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.reset();
  }

  // ───────────────────────────── public API ─────────────────────────────

  setInput(id: string, value: number): void {
    if (!(id in this.inputs)) return;
    this.inputs[id] = value;
  }

  trigger(id: string): void {
    if (id === 'cutoff') {
      if (this.anyValveOpen() || this.lit || this.ggLit) this.commandCutoff('');
      else this.msg('info', 'Nothing to cut off: every propellant valve is already shut.', 'cutoff-idle', 3);
    } else if (id === 'service') this.service();
  }

  setFault(id: string, active: boolean): void {
    if (!(id in this.faults)) return;
    const was = this.faults[id];
    this.faults[id] = active;
    if (active === was) return;
    if (id === 'ggValve') this.ggStuckAt = active ? this.vGGc : -1;
    if (id === 'bearing' && !active) this.bearingWear = 0;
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
    this.time = 0;
    this.omega = this.theta = this.n = 0;
    this.vMov = this.vMfv = this.vGGo = this.vGGf = this.vChill = this.vSpin = 0;
    this.vGGc = DESIGN.ggOpen;
    this.vTrim = DESIGN.trimOpen;
    this.ggInt = this.trimInt = 0;
    this.pcRef = this.pcTarget;
    this.ggStuckAt = -1;
    this.m.fill(0);
    this.wChill = this.wSpin = 0;
    this.fillO = this.fillF = this.fillGGo = this.fillGGf = 0;
    this.pa = ambientPressure(this.inputs.altitude);
    this.pc = this.pGG = this.pTE = this.pa;
    this.Tlox = kelvin(this.inputs.loxTemp);
    this.rhoO = loxDensity(this.Tlox);
    this.massO = TANK_LOX * FILL * this.rhoO;
    this.massF = TANK_FUEL * FILL * RHO_FUEL;
    this.pTankO = Math.max(1.1e5, loxVapourPressure(this.Tlox) + 0.05e5);
    this.pTankF = 1.0e5;
    this.heMass = (BANK_FULL * BANK_VOLUME) / (R_HE * T_AMB);
    this.pHe = BANK_FULL;
    this.lit = this.ggLit = false;
    this.ignRamp = this.ggRamp = 0;
    this.starve = this.starveGG = 0;
    this.mainstage = false;
    this.cartridgeGG = this.cartridgeMain = true;
    this.slugGG = this.slugMain = 0;
    this.green = this.greenGG = this.greenExit = 0;
    this.pooledO = this.pooledF = 0;
    this.spike = 0;
    this.mr = this.mrGG = this.cstarNow = 0;
    this.extension = this.inputs.nozzle > 0.5;
    this.nozzle = { cf: 0, pe: this.pa, me: 0, epsFlow: this.eps, separated: false };
    this.thrust = this.thrustMain = this.isp = 0;
    this.Tpump = this.Tgg = this.TggMeasured = this.Tblade = this.Tte = this.Twall = this.Tcool = this.TcoolThroat = this.Text = this.Tskirt = this.Tdome = this.Tfeed = T_AMB;
    this.chug = this.instability = this.instabTime = 0;
    this.cavO = this.cavF = 0;
    this.npspO = 0;
    this.sideLoad = this.sideAngle = this.vibration = 0;
    this.wallBurn = 0;
    this.burnThrough = false;
    this.burnTime = 0;
    this.turbineDamage = this.bearingWear = this.erosion = 0;
    this.wrecked = false;
    this.wreckReason = '';
    this.fire = 0;
    this.hardStart = 0;
    this.cutoff = false;
    this.cutoffReason = '';
    this.sequence = [];
    this.redlineTimers = {};
    this.noLightTime = this.noGGTime = 0;
    this.shutdownTime = -1;
    this.wasLit = this.wasGGLit = false;
    this.litOnce = this.ggLitOnce = false;
    this.prevInputs = { ...this.inputs };
    this.events = [];
    this.msgTimes.clear();
    this.acc = 0;
    this.noise = 0;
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

  /** area ratio of the nozzle as it is fitted */
  get eps(): number {
    return this.extension ? DESIGN.epsExtension : DESIGN.eps;
  }

  /** chamber pressure the controller is asked for, Pa */
  get pcTarget(): number {
    return clamp(this.inputs.throttle, 0.4, 1) * DESIGN.pc;
  }

  // ───────────────────────────── helpers ─────────────────────────────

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

  private anyValveOpen(): boolean {
    const i = this.inputs;
    return i.mov > 0.5 || i.mfv > 0.5 || i.gglox > 0.5 || i.ggfuel > 0.5 || i.spin > 0.5;
  }

  /** The engine is stopped and safe to work on. */
  get safe(): boolean {
    return !this.lit && !this.ggLit && !this.anyValveOpen();
  }

  /**
   * Shut the engine down in the right order: gas generator oxygen first, so
   * that it never runs oxygen-rich, then its fuel; main oxygen before main
   * fuel, so that the chamber ends fuel-rich and the hot copper never sees
   * oxygen on its own; then purge the manifolds.
   */
  private commandCutoff(reason: string): void {
    if (this.sequence.length) return;
    const t = this.time;
    this.sequence = [
      { t, id: 'spin', v: 0 },
      { t, id: 'gglox', v: 0 },
      { t: t + 0.05, id: 'ggfuel', v: 0 },
      { t: t + 0.1, id: 'mov', v: 0 },
      { t: t + 0.45, id: 'mfv', v: 0 },
      { t: t + 0.9, id: 'purge', v: 1 },
    ];
    if (reason) {
      this.cutoff = true;
      this.cutoffReason = reason;
      this.signal('cutoff', { redline: 1 });
      this.msg('alert', `Redline cutoff: ${reason} The controller has shut the engine down and is purging it.`, 'redline', 2);
    } else {
      this.signal('cutoff', { redline: 0 });
      this.msg('info', 'Cutoff: the controller is shutting the valves in order, gas generator first, oxygen before fuel, then purging.', 'cutoff', 2);
    }
  }

  /** Fill the run tanks and the helium bank and fit new igniter cartridges. */
  private service(): void {
    if (this.wrecked) {
      this.msg('alert', 'The engine is destroyed. Reset the bench to put a new one on the stand.', 'service', 2);
      return;
    }
    if (!this.safe) {
      this.msg('warn', 'The stand can only be serviced with nothing burning and every propellant valve shut.', 'service', 2);
      return;
    }
    this.massO = TANK_LOX * FILL * this.rhoO;
    this.massF = TANK_FUEL * FILL * RHO_FUEL;
    this.heMass = (BANK_FULL * BANK_VOLUME) / (R_HE * T_AMB);
    this.cartridgeGG = this.cartridgeMain = true;
    this.cutoff = false;
    this.cutoffReason = '';
    this.mainstage = false;
    this.msg('good', 'Stand serviced: run tanks topped up, helium bank at 300 bar, new igniter cartridges in both fuel lines.', 'service', 2);
  }

  // ───────────────────────────── the plumbing ─────────────────────────────

  /**
   * Pressure surplus driving each of the four flows, for given flows. Each is
   * what the pump delivers less what the valves, the cooling channels and the
   * injector take, less the pressure it is pushing into.
   */
  private network(m: number[], out?: Network): number[] {
    const S = SIZING;
    const D = DESIGN;
    const mo = Math.max(0, m[0]);
    const mf = Math.max(0, m[1]);
    const mog = Math.max(0, m[2]);
    const mfg = Math.max(0, m[3]);
    const n = this.n;

    // pump inlets: the tank pressure and the head of liquid, less what the feed line takes
    const wO = mo + mog + this.wChill;
    const wF = mf + mfg;
    const headO = this.massO > 300 ? this.rhoO * G0 * DESIGN.head * (0.4 + 0.6 * this.massO / (TANK_LOX * FILL * this.rhoO)) : 0;
    const headF = this.massF > 150 ? RHO_FUEL * G0 * DESIGN.head * (0.4 + 0.6 * this.massF / (TANK_FUEL * FILL * RHO_FUEL)) : 0;
    const pInO = Math.max(0, this.pTankO + headO - S.kLineO * wO * wO);
    const pInF = Math.max(0, this.pTankF + headF - S.kLineF * wF * wF);
    const pOutO = pInO + (1 - 0.92 * this.cavO) * S.dpPumpO * (this.rhoO / S.rhoO) * pumpHead(n, wO / this.rhoO / S.qO);
    const pOutF = pInF + (1 - 0.92 * this.cavF) * S.dpPumpF * pumpHead(n, wF / RHO_FUEL / S.qF);

    // the chamber: liquid reaching the injector burns, if there is a flame
    const moIn = this.fillO >= 1 ? mo : 0;
    const mfIn = this.fillF >= 1 ? mf : 0;
    let pc = this.pa;
    if (this.lit && moIn + mfIn > 0.5) {
      const mr = moIn / Math.max(0.05, mfIn);
      pc = Math.max(this.pa, ((moIn + mfIn) * cstar(mr) * this.cstarFactor()) / S.At);
    }
    pc += this.spike;

    // the gas generator
    const mogIn = this.fillGGo >= 1 ? mog : 0;
    const mfgIn = this.fillGGf >= 1 ? mfg : 0;
    let pGG = this.pTE;
    if (this.ggLit && mogIn + mfgIn > 0.05) {
      const mrg = mogIn / Math.max(0.01, mfgIn);
      const T = flameTemp(mrg);
      pGG = Math.max(this.pTE, ((mogIn + mfgIn) * cstarOf(T, GG_GAS.gamma, GG_GAS.R) * (0.3 + 0.7 * this.ggRamp)) / S.turbineArea);
    }

    // injector resistances, raised where elements are blocked
    const kInjF = S.kInjF * (this.faults.injector ? 1.3 : 1);
    const kJacket = S.kJacket * (this.faults.coolingClog ? 1.45 : 1);
    const F = [0, 0, 0, 0];
    const trim = (D.trimOpen / Math.max(0.05, this.vTrim)) ** 2;
    F[0] = pOutO - (S.kMov / Math.max(1e-4, this.vMov * this.vMov) + S.kTrim * trim) * mo * mo - (this.fillO >= 1 ? pc + S.kInjO * mo * mo : this.pa);
    F[1] = pOutF - (S.kMfv / Math.max(1e-4, this.vMfv * this.vMfv) + kJacket) * mf * mf - (this.fillF >= 1 ? pc + kInjF * mf * mf : this.pa);
    const ctl = (D.ggOpen / Math.max(0.03, this.vGGc)) ** 2;
    F[2] = pOutO - S.kGGo * (0.7 * ctl + 0.25 + 0.05 / Math.max(1e-4, this.vGGo * this.vGGo)) * mog * mog - (this.fillGGo >= 1 ? pGG : this.pTE);
    F[3] = pOutF - S.kGGf * (0.7 * ctl + 0.25 + 0.05 / Math.max(1e-4, this.vGGf * this.vGGf)) * mfg * mfg - (this.fillGGf >= 1 ? pGG : this.pTE);
    if (out) {
      out.F = F;
      out.pc = pc;
      out.pGG = pGG;
      out.pInO = pInO;
      out.pInF = pInF;
      out.pOutO = pOutO;
      out.pOutF = pOutF;
    }
    return F;
  }

  /** how much of its characteristic velocity the flame is giving: building up after ignition, less with blocked elements */
  private cstarFactor(): number {
    return (0.15 + 0.85 * this.ignRamp) * (this.faults.injector ? 0.985 : 1) * (1 - 0.03 * this.instability);
  }

  /**
   * Move the four flows on by one step. Each liquid column is accelerated by
   * its pressure surplus and held back by its inertia; the step is taken
   * implicitly, with the surpluses linearised about the present flows, so
   * that the stiff coupling through the chamber pressure stays steady.
   */
  private solveFlows(dt: number): Network {
    const m = this.m;
    const open = [this.vMov > 0.005, this.vMfv > 0.005, this.vGGo > 0.005 && this.vGGc > 0.005, this.vGGf > 0.005 && this.vGGc > 0.005];
    const net: Network = { F: [], pc: 0, pGG: 0, pInO: 0, pInF: 0, pOutO: 0, pOutF: 0 };
    const F0 = this.network(m, net);
    if (dt <= 0) return net;
    const A: number[][] = [];
    for (let i = 0; i < 4; i++) A.push([0, 0, 0, 0, 0]);
    const trial = m.slice();
    for (let j = 0; j < 4; j++) {
      const h = Math.max(0.02, 1e-3 * Math.abs(m[j]));
      trial[j] = m[j] + h;
      const Fj = this.network(trial);
      trial[j] = m[j];
      for (let i = 0; i < 4; i++) A[i][j] = -(Fj[i] - F0[i]) / h;
    }
    for (let i = 0; i < 4; i++) {
      A[i][i] += INERTANCE[i] / dt;
      A[i][4] = F0[i];
      if (!open[i]) {
        // a shut valve: the flow stops within the step
        for (let j = 0; j < 4; j++) A[i][j] = i === j ? 1 : 0;
        A[i][4] = -m[i];
      }
    }
    const dm = solve4(A);
    for (let i = 0; i < 4; i++) {
      const v = m[i] + dm[i];
      m[i] = Number.isFinite(v) ? Math.max(0, v) : 0;
    }
    this.network(m, net);
    return net;
  }

  // ───────────────────────────── one step ─────────────────────────────

  private advance(dt: number): void {
    const inp = this.inputs;
    const S = SIZING;
    const D = DESIGN;
    this.pa = ambientPressure(inp.altitude);
    this.Tlox = clamp(kelvin(inp.loxTemp), 60, 105);
    this.rhoO = loxDensity(this.Tlox);
    this.n = this.omega / S.omega;

    this.noticeInputs();

    // ── the nozzle extension can only be changed with the engine cold and still ──
    const wantExt = inp.nozzle > 0.5;
    if (wantExt !== this.extension) {
      if (!this.lit && this.Text < 400) this.extension = wantExt;
      else this.msg('warn', 'The nozzle extension can only be fitted or taken off with the engine stopped and cool.', 'extension', 6);
    }

    // ── sequencer: the valves the controller is shutting in order ──
    if (this.sequence.length) {
      for (const s of this.sequence) if (s.t <= this.time) this.inputs[s.id] = s.v;
      this.sequence = this.sequence.filter((s) => s.t > this.time);
    }

    if (this.wrecked) {
      for (const id of ['spin', 'gglox', 'ggfuel', 'mov', 'mfv']) inp[id] = 0;
    }
    if (this.lit) this.litOnce = true;
    if (this.ggLit) this.ggLitOnce = true;
    if (!this.anyValveOpen() && !this.lit && !this.ggLit) this.litOnce = this.ggLitOnce = false;

    // ── valves follow their switches at the speed of their actuators ──
    const toward = (v: number, cmd: number, stroke: number) => slew(v, cmd, dt / stroke);
    this.vMov = toward(this.vMov, inp.mov > 0.5 ? (this.lit ? 1 : MOV_FIRST_STAGE) : 0, 0.25);
    this.vMfv = toward(this.vMfv, inp.mfv > 0.5 ? 1 : 0, 0.25);
    this.vGGo = toward(this.vGGo, inp.gglox > 0.5 ? 1 : 0, 0.08);
    this.vGGf = toward(this.vGGf, inp.ggfuel > 0.5 ? 1 : 0, 0.08);
    this.vChill = toward(this.vChill, inp.chill > 0.5 ? 1 : 0, 0.5);
    this.vSpin = toward(this.vSpin, inp.spin > 0.5 && this.pHe > BANK_MIN ? 1 : 0, 0.1);
    this.controllers(dt);

    // ── helium: tank pressurisation and the spin start ──
    this.helium(dt);

    // ── the oxygen pump: is it cold enough, and is there enough pressure at its inlet ──
    this.suction();

    // ── chill-down flow, which needs only the tank pressure ──
    this.wChill = this.vChill * CHILL_FLOW * (this.massO > 300 ? clamp01((this.pTankO - 0.9e5) / 2e5) : 0);

    // ── the four flows ──
    const net = this.solveFlows(dt);
    this.pc = net.pc;
    this.pGG = net.pGG;
    this.pInO = net.pInO;
    this.pInF = net.pInF;
    this.pOutO = net.pOutO;
    this.pOutF = net.pOutF;
    const [mo, mf, mog, mfg] = this.m;

    // ── manifolds filling and draining ──
    this.manifolds(dt);
    const moIn = this.fillO >= 1 ? mo : 0;
    const mfIn = this.fillF >= 1 ? mf : 0;
    const mogIn = this.fillGGo >= 1 ? mog : 0;
    const mfgIn = this.fillGGf >= 1 ? mfg : 0;

    // ── tanks ──
    this.massO = Math.max(0, this.massO - (mo + mog + this.wChill) * dt);
    this.massF = Math.max(0, this.massF - (mf + mfg) * dt);

    // ── combustion ──
    this.gasGenerator(dt, mogIn, mfgIn);
    this.chamber(dt, moIn, mfIn);

    // ── turbopump ──
    this.shaft(dt);

    // ── heat ──
    this.thermal(dt, mf);

    // ── unsteadiness: chugging, instability, separation, vibration ──
    this.dynamics(dt, moIn, mfIn);

    // ── performance ──
    this.performance(mo + mog + this.wChill, mf + mfg);

    // ── damage and the redlines ──
    this.damage(dt);
    if (inp.redlines > 0.5 && !this.wrecked) this.redlines(dt);
    this.diagnose(dt);

    this.green *= Math.exp(-dt / 0.22);
    this.greenGG *= Math.exp(-dt / 0.22);
    this.greenExit *= Math.exp(-dt / 0.18);
    this.spike *= Math.exp(-dt / 0.03);
    if (this.spike < 100) this.spike = 0;
    this.publish();
    this.time += dt;
  }

  /** The throttle and mixture controllers, which move the gas generator control valve and the oxygen trim valve. */
  private controllers(dt: number): void {
    const inp = this.inputs;
    const D = DESIGN;
    // the throttle is moved at a limited rate, so that the turbopump can follow it
    this.pcRef = this.mainstage ? slew(this.pcRef, this.pcTarget, dt * 0.5 * D.pc) : this.pcTarget;
    const lever = this.pcRef / D.pc;
    // without feedback, the valve is set where experience says this chamber pressure needs it
    const openLoop = D.ggOpen * Math.pow(lever, 1.5);
    let err = 0;
    if (this.mainstage && this.lit) {
      err = (this.pcRef - this.pc) / D.pc;
      this.ggInt = clamp(this.ggInt + dt * 1.2 * err, -0.4, 0.5);
      const target = clamp(inp.mixture, 2.0, 2.5);
      this.trimInt = clamp(this.trimInt + dt * 3 * ((target - this.mr) / target), -0.3, 0.4);
    } else if (!this.lit) {
      this.ggInt *= Math.exp(-dt / 0.5);
      this.trimInt *= Math.exp(-dt / 0.5);
    }
    let cmd = clamp(openLoop + 0.5 * err + this.ggInt, 0.06, 1);
    if (this.faults.ggValve) {
      if (this.ggStuckAt < 0) this.ggStuckAt = this.vGGc;
      cmd = this.ggStuckAt;
    }
    this.vGGc = dt > 0 ? approach(this.vGGc, cmd, dt, 0.08) : cmd;
    const trimCmd = clamp(D.trimOpen + this.trimInt, 0.3, 1);
    this.vTrim = dt > 0 ? approach(this.vTrim, trimCmd, dt, 0.06) : trimCmd;
  }

  private helium(dt: number): void {
    const inp = this.inputs;
    const D = DESIGN;
    const vO = Math.max(0.3, TANK_LOX - this.massO / this.rhoO);
    const vF = Math.max(0.3, TANK_FUEL - this.massF / RHO_FUEL);
    const banked = this.pHe > BANK_MIN;
    const floorO = loxVapourPressure(this.Tlox) + 0.03e5;
    const vent = (p: number, base: number) => approach(p, base, dt, 4);
    // the ullage grows as the liquid is drawn off: unless helium follows it in, its pressure falls
    const growO = Math.max(0, this.prevUllageO > 0 ? vO - this.prevUllageO : 0);
    const growF = Math.max(0, this.prevUllageF > 0 ? vF - this.prevUllageF : 0);
    this.prevUllageO = vO;
    this.prevUllageF = vF;
    let used = 0;
    if (inp.press > 0.5 && banked) {
      if (this.faults.pressurisation && this.m[0] + this.m[2] > 5) {
        // the run regulator is stuck shut: the pressing before the start comes from another supply, but nothing follows the pumps as they draw the oxygen off
        this.pTankO = Math.max(floorO, (this.pTankO * (vO - growO)) / vO);
      } else {
        const p0 = this.pTankO;
        this.pTankO = approach(this.pTankO, D.tankLox, dt, 1.8);
        used += (Math.max(0, this.pTankO - p0) * vO + this.pTankO * growO) / (R_HE * 160);
      }
      const p0 = this.pTankF;
      this.pTankF = approach(this.pTankF, D.tankFuel, dt, 1.8);
      used += (Math.max(0, this.pTankF - p0) * vF + this.pTankF * growF) / (R_HE * T_AMB);
    } else {
      // vented, or held only by what is already in it
      if (inp.press > 0.5) {
        this.pTankO = Math.max(floorO, (this.pTankO * (vO - growO)) / vO);
        this.pTankF = Math.max(1.0e5, (this.pTankF * (vF - growF)) / vF);
      } else {
        this.pTankO = vent(this.pTankO, Math.max(1.1e5, floorO));
        this.pTankF = vent(this.pTankF, 1.0e5);
      }
    }
    this.wSpin = this.vSpin * SPIN_FLOW * clamp01((this.pHe - BANK_MIN) / 30e5);
    used += this.wSpin * dt;
    this.heMass = Math.max(0, this.heMass - used);
    this.pHe = (this.heMass * R_HE * T_AMB) / BANK_VOLUME;
  }
  private prevUllageO = 0;
  private prevUllageF = 0;

  /** Suction of both pumps: the pressure at the inlet over what the liquid would boil at. */
  private suction(): void {
    const S = SIZING;
    const n = Math.max(this.n, 0.03);
    // liquid oxygen arriving in a warm pump boils off the metal
    const Teff = this.Tlox + 0.35 * Math.max(0, this.Tpump - this.Tlox);
    const pvO = loxVapourPressure(Teff);
    const wO = this.m[0] + this.m[2] + this.wChill;
    const xO = clamp(wO / this.rhoO / S.qO / n, 0, 1.8);
    const needO = Math.max(2000, DESIGN.npspLox * n * n * (0.6 + 0.4 * xO * xO));
    const availO = this.pInO - pvO;
    this.npspO = availO / needO;
    const empty = this.massO < 300 ? 1 - this.massO / 300 : 0;
    this.cavO = Math.max(empty, 1 - smoothstep(0.5, 1.0, this.npspO));
    if (this.n < 0.02) this.cavO = empty;
    const wF = this.m[1] + this.m[3];
    const xF = clamp(wF / RHO_FUEL / S.qF / n, 0, 1.8);
    const needF = Math.max(2000, DESIGN.npspFuel * n * n * (0.6 + 0.4 * xF * xF));
    const emptyF = this.massF < 150 ? 1 - this.massF / 150 : 0;
    this.cavF = Math.max(emptyF, 1 - smoothstep(0.5, 1.0, (this.pInF - 2000) / needF));
    if (this.n < 0.02) this.cavF = Math.min(this.cavF, emptyF);
  }

  private manifolds(dt: number): void {
    const [mo, mf, mog, mfg] = this.m;
    const purge = this.inputs.purge > 0.5;
    const fill = (f: number, w: number, cap: number, open: boolean, drain: number) => {
      if (w > 1e-3 && open) return Math.min(1, f + (w * dt) / cap);
      // with the valve shut, what is left drains into the chamber or boils off; the purge blows it out
      return Math.max(0, f - (dt / (purge ? 0.4 : drain)) * (f > 0 ? 1 : 0));
    };
    const wasF = this.fillF;
    const wasGGf = this.fillGGf;
    const wasO = this.fillO;
    this.fillO = fill(this.fillO, mo, DOME_LOX, this.vMov > 0.01, 3);
    this.fillF = fill(this.fillF, mf, JACKET_FUEL, this.vMfv > 0.01, 12);
    this.fillGGo = fill(this.fillGGo, mog, GG_MANIFOLD, this.vGGo > 0.01, 1.5);
    this.fillGGf = fill(this.fillGGf, mfg, GG_MANIFOLD, this.vGGf > 0.01, 3);
    // what drains from a shut manifold ends up in the chamber
    if (!this.lit) {
      this.pooledO += Math.max(0, wasO - this.fillO) * DOME_LOX * 0.05;
      this.pooledF += Math.max(0, wasF - this.fillF) * JACKET_FUEL * (purge ? 0.02 : 0.12);
    }
    // the moment fuel reaches an injector, the igniter fluid in front of it goes in first
    const armed = this.inputs.igniters > 0.5;
    if (wasF < 1 && this.fillF >= 1) this.fuelArrives('main', armed);
    if (wasGGf < 1 && this.fillGGf >= 1) this.fuelArrives('gg', armed);
    // arming the igniters with fuel already flowing pushes the fluid in late
    if (armed && this.cartridgeMain && this.fillF >= 1 && mf > 1 && !this.lit && this.slugMain <= 0) this.fuelArrives('main', true);
    if (armed && this.cartridgeGG && this.fillGGf >= 1 && mfg > 0.05 && !this.ggLit && this.slugGG <= 0) this.fuelArrives('gg', true);
  }

  private fuelArrives(where: 'main' | 'gg', armed: boolean): void {
    const loaded = where === 'main' ? this.cartridgeMain : this.cartridgeGG;
    if (!loaded) return;
    if (!armed) {
      this.msg(
          'warn',
          where === 'main'
            ? 'Fuel has reached the main injector with the igniters SAFE: there is nothing to light it.'
            : 'Fuel has reached the gas generator with the igniters SAFE: there is nothing to light it.',
        `safe-${where}`,
        8,
      );
      return;
    }
    if (where === 'main') {
      this.cartridgeMain = false;
      if (!this.faults.igniterFluid) this.slugMain = 0.25;
    } else {
      this.cartridgeGG = false;
      if (!this.faults.igniterFluid) this.slugGG = 0.2;
    }
  }

  private gasGenerator(dt: number, mog: number, mfg: number): void {
    const w = mog + mfg;
    this.mrGG = mfg > 0.01 ? mog / mfg : mog > 0.01 ? 20 : 0;
    const oxygenThere = this.fillGGo >= 1 && mog > 0.15;
    if (this.slugGG > 0) {
      this.slugGG -= dt;
      if (oxygenThere) {
        this.greenGG = 1;
        if (!this.ggLit) {
          this.ggLit = true;
          this.ggRamp = 0;
          this.slugGG = Math.min(this.slugGG, 0.03);
          this.signal('ggLight');
          this.msg('good', 'Gas generator lit: a green flash of igniter fluid at the turbine exhaust, then the dark fuel-rich gas. The turbine takes over from the spin start.', 'gg-lit', 4);
        }
      } else {
        this.greenGG = Math.max(this.greenGG, this.pa > 2e4 ? 0.6 : 0.15);
        if (this.slugGG <= 0 && !this.ggLit) {
          this.msg('alert', 'The igniter fluid went through the gas generator with no oxygen there to meet it: fuel lead. The cartridge is spent and the gas generator will not light. Shut its valves.', 'gg-fuel-lead', 8);
        }
      }
    }
    if (this.ggLit) {
      this.ggRamp = Math.min(1, this.ggRamp + dt / 0.08);
      const starving = w < 0.15 || this.mrGG < 0.08 || this.mrGG > 15;
      this.starveGG = starving ? this.starveGG + dt : 0;
      if (this.starveGG > 0.08) {
        this.starveGG = 0;
        this.ggLit = false;
        this.signal('ggOut');
      }
    }
    // the gas leaving the gas generator: hot only if it burns
    if (this.ggLit) this.Tgg = flameTemp(this.mrGG);
    else this.Tgg = approach(this.Tgg, w > 0.05 ? (this.Tlox * mog + DESIGN.fuelTemp * mfg) / w : T_AMB, dt, 0.5);
    this.TggMeasured = approach(this.TggMeasured, this.Tgg, dt, 0.25);
    this.Tblade = approach(this.Tblade, Math.max(T_AMB, this.Tgg - 30), dt, 0.35);
  }

  private chamber(dt: number, mo: number, mf: number): void {
    const w = mo + mf;
    this.mr = mf > 0.05 ? mo / mf : mo > 0.5 ? 20 : 0;
    const oxygenThere = (this.fillO >= 1 && mo > 2) || this.pooledO > 0.2;
    if (this.slugMain > 0) {
      this.slugMain -= dt;
      if (oxygenThere) {
        this.green = 1;
        if (!this.lit) this.ignite();
      } else {
        this.greenExit = Math.max(this.greenExit, this.pa > 2e4 ? 1 : 0.2);
        if (this.slugMain <= 0 && !this.lit) {
          this.msg('alert', 'The igniter fluid reached the chamber with no oxygen there and flashed green in the air at the nozzle exit: fuel lead. The cartridge is spent and the chamber will not light.', 'fuel-lead', 8);
        }
      }
    }
    if (this.lit) {
      this.ignRamp = Math.min(1, this.ignRamp + dt / 0.06);
      // the flame burns up anything lying in the chamber at once
      this.pooledO *= Math.exp(-dt / 0.03);
      this.pooledF *= Math.exp(-dt / 0.03);
      // just after ignition the mixture swings about as the flows settle, and the chamber pressure rising
      // under the slow pumps can stall a flow for a moment: the flame holds through a brief upset
      const starving = w < 3 || (this.ignRamp >= 1 && (this.mr < 0.3 || this.mr > 12));
      this.starve = starving ? this.starve + dt : 0;
      if (this.starve > 0.12) {
        this.starve = 0;
        this.lit = false;
        this.mainstage = false;
        this.signal('flameout');
      }
    } else {
      this.ignRamp = 0;
      // propellant pouring in with no flame: much runs out of the nozzle, some lies in the chamber
      const purge = this.inputs.purge > 0.5 ? 3 : 1;
      this.pooledO += (mo * 0.03 - (this.pooledO * purge) / 0.9) * dt;
      this.pooledF += (mf * 0.05 - (this.pooledF * purge) / 4) * dt;
      this.pooledO = Math.max(0, this.pooledO);
      this.pooledF = Math.max(0, this.pooledF);
    }
    if (this.lit && !this.mainstage && this.pc > 0.85 * this.pcTarget) {
      this.mainstage = true;
      this.signal('mainstage');
      this.msg('good', `Mainstage: ${(this.pc / 1e5).toFixed(0)} bar in the chamber. The controller now holds the chamber pressure and the mixture ratio.`, 'mainstage', 5);
    }
    if (this.mainstage && this.pc < 0.3 * DESIGN.pc) this.mainstage = false;
  }

  /** The flame catches. Whatever was lying in the chamber goes up with it. */
  private ignite(): void {
    this.lit = true;
    this.slugMain = Math.min(this.slugMain, 0.03);
    this.ignRamp = 0;
    const load = (this.pooledO + 2.4 * this.pooledF) / HARD_START;
    this.hardStart = load;
    this.spike = Math.max(0, load - 0.25) * 45e5;
    this.signal('ignition', { hard: clamp01(load / 3) });
    if (load >= DESTROYING_START / HARD_START) {
      this.wreck('A violent hard start: the propellant that had collected in the chamber went off at once and burst it.');
    } else if (load >= 1) {
      this.erosion = Math.min(1, this.erosion + 0.15 * load);
      this.msg('alert', `Hard start: ${(this.pooledO + this.pooledF).toFixed(1)} kg of unburned propellant had collected in the chamber and went off at once. The pressure spike has damaged the injector face.`, 'hard-start', 4);
    } else {
      this.msg('good', 'Ignition: the igniter fluid met the oxygen and burned green, and the kerosene behind it caught.', 'ignition', 4);
    }
    this.pooledO = this.pooledF = 0;
  }

  private wreck(reason: string): void {
    if (this.wrecked) return;
    this.wrecked = true;
    this.wreckReason = reason;
    this.lit = this.ggLit = false;
    this.mainstage = false;
    this.fire = 1;
    this.sequence = [];
    this.signal('wreck');
    this.msg('alert', `${reason} The engine is destroyed; reset the bench for a new one.`, 'wreck', 2);
  }

  private shaft(dt: number): void {
    const S = SIZING;
    const n = this.n;
    const wO = this.m[0] + this.m[2] + this.wChill;
    const wF = this.m[1] + this.m[3];
    const tO = S.torqueO * (this.rhoO / S.rhoO) * pumpTorque(n, wO / this.rhoO / S.qO) * (1 - 0.85 * this.cavO);
    const tF = S.torqueF * pumpTorque(n, wF / RHO_FUEL / S.qF) * (1 - 0.85 * this.cavF);
    const wear = this.bearingWear;
    const drag = (0.012 * (S.torqueO + S.torqueF) * n * n + 2) * (1 + 30 * wear * wear) + (wear > 0.5 ? 60 * (wear - 0.5) : 0);
    const u = this.omega * S.rTurbine;
    // turbine: hot gas when the gas generator burns, helium during the spin start
    this.pTE = Math.max(this.pa + 0.05e5, (DESIGN.pTurbineExit * (this.ggLit ? this.m[2] + this.m[3] : 0)) / S.wgg);
    let tT = 0;
    let power = 0;
    if (this.ggLit) {
      const wg = (this.fillGGo >= 1 ? this.m[2] : 0) + (this.fillGGf >= 1 ? this.m[3] : 0);
      const c0 = spoutingVelocity(GG_CP, this.Tgg, GG_GAS.gamma, this.pGG / this.pTE);
      tT = turbineTorque(wg, c0, u, S.rTurbine) * (1 - 0.7 * this.turbineDamage);
      power = tT * this.omega;
      this.Tte = Math.max(T_AMB, this.Tgg - power / Math.max(0.1, wg * GG_CP));
    } else {
      this.Tte = approach(this.Tte, T_AMB, dt, 3);
    }
    let tSpin = 0;
    if (this.wSpin > 1e-3) {
      const c0 = spoutingVelocity(5193, T_AMB, 1.66, SPIN_PRESSURE / this.pTE);
      tSpin = Math.max(0, turbineTorque(this.wSpin, c0, u, S.rTurbine));
    }
    if (this.wrecked) this.omega *= Math.exp(-dt / 0.3);
    else this.omega = Math.max(0, this.omega + (dt * (tT + tSpin - tO - tF - drag)) / INERTIA);
    if (this.omega < 0.5 && tT + tSpin < 1) this.omega = 0;
    this.theta = (this.theta + this.omega * dt) % (Math.PI * 2 * 1000);
    this.turbinePower = power;
  }
  turbinePower = 0;

  private thermal(dt: number, mfJacket: number): void {
    const D = DESIGN;
    const S = SIZING;
    const lit = this.lit;
    const tFlame = flameTemp(this.mr);
    const heat = lit ? Math.pow(Math.max(0, this.pc - this.spike) / D.pc, 0.8) * Math.max(0, (tFlame - 800) / (flameTemp(D.mr) - 800)) * (0.2 + 0.8 * this.ignRamp) : 0;
    const flux = D.qThroat * heat * (1 + 2.5 * this.instability + 0.15 * this.chug) * (this.faults.injector ? 1.22 : 1) * (1 + 0.6 * this.erosion);
    const jacketFull = this.fillF > 0.6;
    const wJ = jacketFull ? mfJacket : 0;
    // the fuel warms on its way up the channels from the exit to the injector
    const rise = wJ > 1 ? (D.jacketHeat * heat) / (wJ * CP_FUEL) : heat > 0 ? 700 : 0;
    const coolTarget = jacketFull ? D.fuelTemp + Math.min(700, rise) : T_AMB + (lit ? 400 * heat : 0);
    this.Tcool = approach(this.Tcool, coolTarget, dt, 0.4);
    this.TcoolThroat = D.fuelTemp + 0.62 * (this.Tcool - D.fuelTemp);
    const clog = this.faults.coolingClog ? 0.25 : 1;
    const h = Math.max(400, S.hCoolant * Math.pow(Math.max(0, wJ) / S.mf, 0.8) * clog);
    let wallTarget: number;
    if (lit) wallTarget = Math.min(tFlame, this.TcoolThroat + flux * (D.wallResistance + 1 / h));
    else wallTarget = jacketFull ? this.Tcool : T_AMB;
    this.Twall = approach(this.Twall, wallTarget, dt, lit ? 0.12 : 1.5);
    // the bell is cooled by the same fuel; the bolted-on extension only by glowing
    this.Tskirt = approach(this.Tskirt, lit ? this.Tcool + 0.5 * (this.Twall - this.Tcool) * 0.6 : jacketFull ? this.Tcool : T_AMB, dt, lit ? 0.5 : 4);
    const extTarget = lit ? 300 + 1300 * Math.pow(heat, 0.25) : T_AMB;
    this.Text = approach(this.Text, extTarget, dt, extTarget > this.Text ? 2.5 : 9);

    // the oxygen pump: cooled by whatever oxygen runs through it, warmed slowly by the air
    const wO = this.m[0] + this.m[2] + this.wChill;
    const k = 1 / 400 + wO / 50;
    this.Tpump += dt * (-(this.Tpump - this.Tlox) * k + (T_AMB - this.Tpump) / 600);
    // the dome is chilled by the oxygen standing in it, the feed line by any oxygen moving through it
    this.Tdome = approach(this.Tdome, this.fillO > 0.2 ? this.Tlox + 15 : T_AMB, dt, this.fillO > 0.2 ? 2.5 : 240);
    this.Tfeed = approach(this.Tfeed, wO > 0.5 ? this.Tlox + 4 : T_AMB, dt, wO > 0.5 ? 6 : 400);
  }

  private dynamics(dt: number, mo: number, mf: number): void {
    const S = SIZING;
    const lit = this.lit && this.pc > 10e5;
    // chugging: when the injector drop is too small a part of the chamber pressure, the feed and the flame start to push each other about
    const stiff = lit ? Math.min(S.kInjO * mo * mo, S.kInjF * (this.faults.injector ? 1.3 : 1) * mf * mf) / this.pc : 1;
    this.chug = approach(this.chug, lit && this.mainstage && this.ggLit ? smoothstep(0.105, 0.055, stiff) : 0, dt, 0.25);
    // high-frequency instability: a damaged baffle lets an acoustic mode of the chamber run away
    if (this.faults.instability && lit && this.pc > 0.8 * DESIGN.pc && this.instability < 0.05 && this.rng() < 0.6 * dt) {
      this.instability = 0.06;
      this.signal('instability');
    }
    if (this.instability > 0) {
      if (lit && this.pc > 0.5 * DESIGN.pc) {
        this.instability = Math.min(1, this.instability + dt / 0.04);
        this.instabTime += dt;
        this.msg('alert', 'Combustion instability: a pressure wave is running round the chamber thousands of times a second, scrubbing the cool layer off the injector face and the wall.', 'instability', 3);
        if (this.instabTime > 0.7) this.wreck('The combustion instability burned through the injector face.');
      } else {
        this.instability = Math.max(0, this.instability - dt / 0.05);
      }
    } else this.instabTime = 0;

    // side loads: where the flow has let go of the wall it does so unevenly, and the line wanders
    this.noise += (this.rng() - 0.5) * dt * 60;
    this.noise *= Math.exp(-dt / 0.15);
    const nz = this.nozzle;
    const sepFrac = nz.separated && this.lit ? 1 - nz.epsFlow / this.eps : 0;
    const exitArea = SIZING.At * this.eps;
    const target = this.pa * exitArea * sepFrac * 0.35 * (0.6 + 0.8 * Math.abs(this.noise));
    this.sideLoad = approach(this.sideLoad, target, dt, 0.05);
    this.sideAngle += (this.rng() - 0.5) * dt * 30;

    const n = this.n;
    this.vibration =
      0.6 + 4 * n * n + 11 * this.chug + 160 * this.instability + 14 * this.cavO * n + 40 * this.bearingWear * this.bearingWear * n + this.sideLoad / 4000 + 30 * Math.min(1, this.spike / 40e5) + 8 * this.erosion * (this.lit ? 1 : 0);
  }

  private performance(wO: number, wF: number): void {
    const S = SIZING;
    const lit = this.lit;
    this.cstarNow = lit ? cstar(this.mr) * this.cstarFactor() : 0;
    this.nozzle = lit ? nozzleFlow(this.pc - this.spike, this.pa, this.eps) : { cf: 0, pe: this.pa, me: 0, epsFlow: this.eps, separated: false };
    this.thrustMain = lit ? this.nozzle.cf * (this.pc - this.spike) * S.At * (this.burnThrough ? 0.9 : 1) : 0;
    // the turbine exhaust duct adds a little thrust of its own
    const wg = this.m[2] + this.m[3];
    const ggThrust = this.ggLit ? Math.max(0, wg * 1050 * Math.sqrt(Math.max(0.2, this.Tte / 700)) + ((0.6e5 * wg) / S.wgg - this.pa) * 0.028) : 0;
    this.thrust = this.thrustMain + ggThrust;
    const w = wO + wF - this.wChill;
    this.isp = this.thrust > 2e4 && w > 5 ? this.thrust / (w * G0) : 0;
  }

  private damage(dt: number): void {
    // the throat wall: copper softens, then melts through
    if (this.Twall > BURN_TEMP && this.lit) {
      this.wallBurn += (dt * (this.Twall - BURN_TEMP)) / 120;
      if (this.wallBurn >= 1 && !this.burnThrough) {
        this.burnThrough = true;
        this.signal('burnThrough');
        this.msg('alert', 'Burn-through: the throat wall has melted open. Fuel from the cooling channels is pouring into the gas and a jet of flame is cutting sideways out of the chamber.', 'burn', 2);
      }
    }
    if (this.burnThrough && this.lit) {
      this.burnTime += dt;
      this.fire = Math.max(this.fire, 0.6);
      if (this.burnTime > 1.5) this.wreck('The burn-through spread round the throat and the chamber split open.');
    }
    // turbine blades in gas hotter than they can stand
    if (this.Tblade > 1250) {
      this.turbineDamage = Math.min(1, this.turbineDamage + (dt * (this.Tblade - 1250)) / 900);
      this.msg('alert', 'The turbine is being fed gas far hotter than its blades can stand: the gas generator is running short of fuel.', 'turbine-hot', 4);
      if (this.turbineDamage >= 1) this.wreck('The turbine blades melted and were thrown out through the casing.');
    }
    // a failing bearing wears faster the faster it turns
    if (this.faults.bearing && this.n > 0.2) {
      this.bearingWear = Math.min(1, this.bearingWear + (dt * this.n * this.n) / 38);
      if (this.bearingWear >= 1) this.wreck('The turbopump bearing seized; the rotor stopped dead and the pumps tore themselves apart.');
    }
    if (this.n > 1.25) this.wreck('The turbopump overspeeded until its turbine disc burst.');
    if (this.fire > 0 && !this.burnThrough) this.fire = Math.max(0, this.fire - dt / (this.wrecked ? 12 : 2));
    if (this.fire > 0 && this.burnThrough && !this.lit) this.fire = Math.max(0, this.fire - dt / 3);
  }

  /** The automatic cutoffs. Each limit must be passed for a moment, so that one noisy reading does not stop a firing. */
  private redlines(dt: number): void {
    const firing = this.lit || this.ggLit || this.m[0] + this.m[1] > 5;
    const i = this.inputs;
    // the checks on a running engine stand down once someone starts shutting it
    const allOpen = i.mov > 0.5 && i.mfv > 0.5 && i.gglox > 0.5 && i.ggfuel > 0.5;
    const check = (key: string, bad: boolean, hold: number, reason: string) => {
      const t = bad ? (this.redlineTimers[key] ?? 0) + dt : 0;
      this.redlineTimers[key] = t;
      if (bad && t >= hold && !this.sequence.length && this.anyValveOpen()) this.commandCutoff(reason);
    };
    check('overspeed', this.n > REDLINE.overspeed, 0.02, `turbopump overspeed, ${(this.n * 100).toFixed(0)} %.`);
    check('ggTemp', this.TggMeasured > REDLINE.ggTemp, 0.1, `gas generator temperature ${(this.TggMeasured - 273).toFixed(0)} °C, above the turbine’s limit.`);
    check('wall', this.Twall > REDLINE.wall && this.lit, 0.05, `throat wall at ${(this.Twall - 273).toFixed(0)} °C: the cooling is not keeping up.`);
    check('vibration', this.vibration > REDLINE.vibration, 0.04, `vibration ${this.vibration.toFixed(0)} g.`);
    check('cavitation', this.cavO > 0.45 && this.n > 0.15 && firing, 0.3, 'the oxygen pump is cavitating: too little pressure at its inlet.');
    check('noIgnition', !this.litOnce && this.fillF >= 1 && this.m[1] > 5, 1.0, 'no ignition in the chamber with fuel at the injector.');
    check('noGG', !this.ggLitOnce && this.fillGGf >= 1 && this.m[3] > 0.2, 1.0, 'the gas generator has not lit.');
    check('pcLow', allOpen && this.mainstage && this.pc < 0.55 * this.pcRef, 0.2, 'chamber pressure has collapsed.');
    check('mr', allOpen && this.mainstage && (this.mr < 1.8 || this.mr > 3.1), 0.3, `mixture ratio ${this.mr.toFixed(2)}, outside 1.8 to 3.1.`);
    check('depletion', firing && (this.massO < 600 || this.massF < 250), 0.01, 'a run tank is almost empty.');
  }

  /** Notice switches being moved, for the messages that depend on the order of things. */
  private noticeInputs(): void {
    const inp = this.inputs;
    const was = this.prevInputs;
    const moved = (id: string) => (inp[id] > 0.5) !== (was[id] > 0.5);
    for (const id of ['gglox', 'ggfuel', 'mov', 'mfv', 'spin', 'chill', 'purge', 'press', 'igniters']) {
      if (moved(id)) this.signal('valve', { open: inp[id] > 0.5 ? 1 : 0, which: ['gglox', 'ggfuel', 'mov', 'mfv', 'spin', 'chill', 'purge', 'press', 'igniters'].indexOf(id) });
    }
    if (moved('spin') && inp.spin > 0.5) {
      this.cutoff = false;
      this.cutoffReason = '';
      if (this.pTankO < 2.5e5 || this.pTankF < 2.2e5) this.msg('warn', 'Spin start with the run tanks unpressurised: there is not enough pressure at the pump inlets, and the pumps will cavitate as they speed up.', 'no-press', 10);
      if (this.Tpump > CHILLED + 15) this.msg('warn', `The oxygen pump is still warm (${(this.Tpump - 273).toFixed(0)} °C): liquid oxygen arriving in it will boil and it will not pump. Chill it down first.`, 'warm-pump', 10);
      if (this.pooledO + this.pooledF > 0.6) this.msg('warn', 'There is unburned propellant lying in the chamber from the last attempt. Purge it out before lighting anything.', 'wet', 10);
    }
    if (moved('mfv') && inp.mfv > 0.5 && !this.lit) {
      if (inp.mov < 0.5) this.msg('warn', 'Main fuel valve opened before the main oxygen valve: a fuel lead. The igniter fluid will reach the chamber with no oxygen to meet.', 'fuel-first', 10);
      else if (!this.ggLit && this.wSpin < 0.01) this.msg('warn', 'Main fuel valve opened with the turbopump not driven: the pumps cannot bring the chamber up to pressure.', 'mfv-early', 10);
    }
    if (moved('ggfuel') && inp.ggfuel > 0.5 && inp.gglox < 0.5 && !this.ggLit) {
      this.msg('warn', 'Gas generator fuel opened before its oxygen: the igniter fluid will arrive with nothing to burn with.', 'gg-fuel-first', 10);
    }
    if (moved('mfv') && inp.mfv < 0.5 && this.lit && inp.mov > 0.5 && this.vMov > 0.5) {
      this.erosion = Math.min(1, this.erosion + 0.12);
      this.msg('alert', 'Main fuel shut before main oxygen: for a moment the chamber burns oxygen-rich, and hot copper burns in oxygen. The throat has been eroded.', 'lox-rich-cut', 6);
    }
    if (moved('ggfuel') && inp.ggfuel < 0.5 && this.ggLit && inp.gglox > 0.5) {
      this.msg('alert', 'Gas generator fuel shut while its oxygen still flows: it is running oxygen-rich, and the gas reaching the turbine is thousands of degrees.', 'gg-lox-rich', 6);
    }
    if (moved('chill') && inp.chill > 0.5 && this.pTankO < 1.8e5) this.msg('info', 'Chill-down bleed open, but the oxygen tank is not pressurised: only a trickle runs through the pump.', 'chill-nopress', 10);
    this.prevInputs = { ...inp };
  }

  private diagnose(dt: number): void {
    const lit = this.lit;
    if (this.wasLit && !lit && !this.wrecked) {
      this.shutdownTime = this.time;
      if (this.cutoff) {
        /* already reported */
      } else if (this.inputs.mov < 0.5 || this.inputs.mfv < 0.5) this.msg('info', 'Flame out: the chamber pressure is falling away.', 'flameout', 4);
      else this.msg('alert', 'Flame-out with both main valves open: propellant is pouring through the chamber unburned.', 'flameout', 4);
    }
    this.wasLit = lit;
    if (this.wasGGLit && !this.ggLit && !this.wrecked && this.inputs.gglox > 0.5 && this.inputs.ggfuel > 0.5) {
      this.msg('alert', 'The gas generator has gone out: the turbopump is running down.', 'gg-out', 5);
    }
    this.wasGGLit = this.ggLit;
    if (this.shutdownTime >= 0 && this.time - this.shutdownTime > 6 && this.fillF > 0.3 && this.inputs.purge < 0.5 && this.inputs.mfv < 0.5 && !lit) {
      this.msg('warn', 'Fuel is still draining from the cooling jacket into the hot chamber after cutoff. Purge the manifolds.', 'no-purge', 20);
      this.shutdownTime = -1;
    }
    // oxygen alone lying in the chamber is the normal lead; with fuel among it, it is a charge waiting for a spark
    if (!lit && this.pooledF > 0.1 && this.pooledO + 2.4 * this.pooledF > HARD_START && this.m[0] + this.m[1] > 3) {
      this.msg('alert', `Propellant is pouring into the chamber with no flame: ${(this.pooledO + this.pooledF).toFixed(1)} kg is lying there. If it lights now it will go off all at once.`, 'pooling', 8);
    }
    if (!lit && this.pooledO > 0.8 * HARD_START && this.inputs.mfv < 0.5 && this.inputs.mov > 0.5) {
      this.msg('warn', 'The oxygen lead is going on too long: liquid oxygen is collecting in the chamber. Open the main fuel valve or cut off.', 'lox-lead', 8);
    }
    if (this.cavO > 0.3 && this.n > 0.1) {
      this.msg(
        'alert',
        this.Tpump > CHILLED + 10
          ? 'The oxygen pump is cavitating: it was not chilled down, and the oxygen is boiling as it meets the warm metal.'
          : 'The oxygen pump is cavitating: the pressure at its inlet is too close to the boiling pressure of the oxygen.',
        'cavitation',
        6,
      );
    }
    if (this.chug > 0.3) this.msg('warn', 'Chugging: throttled this deep, the injector drop is too small a part of the chamber pressure, and the flame and the feed lines are pushing each other about a hundred times a second.', 'chug', 15);
    // reported once the flow has come well clear of the wall, not as it just begins to at the lip
    if (this.nozzle.separated && this.nozzle.epsFlow < this.eps - 0.5 && this.lit && this.mainstage && this.pc > 0.8 * this.pcRef) {
      const full = (this.pc * wallPressureRatio(this.eps)) / this.pa;
      this.msg('warn', `The flow is separating inside the nozzle: flowing full, the exhaust would leave at ${(full * 100).toFixed(0)} % of the outside pressure, so it lets go of the wall at area ratio ${this.nozzle.epsFlow.toFixed(1)} of ${this.eps.toFixed(0)}. Side loads shake the bell.`, 'separation', 20);
    }
    if (this.Twall > REDLINE.wall && this.lit) this.msg('alert', `Throat wall at ${(this.Twall - 273).toFixed(0)} °C: the copper is losing its strength.`, 'wall-hot', 6);
    if (this.faults.ggValve && this.mainstage && Math.abs(this.pc - this.pcTarget) > 0.06 * DESIGN.pc) {
      this.msg('warn', 'The chamber pressure does not follow the throttle: the gas generator control valve is not moving.', 'gg-stuck', 15);
    }
    if (this.n > REDLINE.overspeed) this.msg('alert', `Turbopump overspeed: ${(this.n * 100).toFixed(0)} % of rated.`, 'overspeed', 4);
    if (this.inputs.redlines < 0.5 && this.lit) this.msg('info', 'The redline cutoffs are safed: nothing will stop the engine but you.', 'safed', 120);
    void dt;
  }

  private publish(): void {
    const o = this.outputs;
    const S = SIZING;
    const [mo, mf, mog, mfg] = this.m;
    o.pc = this.pc;
    o.pcTarget = this.pcTarget;
    o.pcPercent = this.pc / DESIGN.pc;
    o.thrust = this.thrust;
    o.thrustRated = 850e3;
    o.isp = this.isp;
    o.cf = this.nozzle.cf;
    o.cstar = this.cstarNow;
    o.mr = this.lit ? this.mr : 0;
    o.mrEngine = mf + mfg > 1 ? (mo + mog) / (mf + mfg) : 0;
    o.mrGG = this.ggLit ? this.mrGG : 0;
    o.loxFlow = mo + mog + this.wChill;
    o.fuelFlow = mf + mfg;
    o.ggFlow = mog + mfg;
    o.n = this.n;
    o.rpm = (this.omega * 60) / (2 * Math.PI);
    o.ggTemp = this.TggMeasured - 273.15;
    o.turbineExit = this.Tte - 273.15;
    o.turbinePower = this.turbinePower;
    o.pGG = this.pGG;
    o.wallTemp = this.Twall - 273.15;
    o.coolantTemp = this.Tcool - 273.15;
    o.extTemp = this.Text - 273.15;
    o.pInO = this.pInO;
    o.pInF = this.pInF;
    o.pOutO = this.pOutO;
    o.pOutF = this.pOutF;
    o.pInjO = this.fillO >= 1 ? this.pc + S.kInjO * mo * mo : this.vMov > 0.01 ? this.pa : 0;
    o.pInjF = this.fillF >= 1 ? this.pc + S.kInjF * (this.faults.injector ? 1.3 : 1) * mf * mf : this.vMfv > 0.01 ? this.pa : 0;
    // a warm, still pump has no margin at all; far above what it needs, the figure means nothing more
    o.npsp = clamp(this.npspO, 0, 5);
    o.cavitation = Math.max(this.cavO, this.cavF);
    o.tankPO = this.pTankO;
    o.tankPF = this.pTankF;
    o.loxQty = this.massO / this.rhoO * 1000;
    o.fuelQty = (this.massF / RHO_FUEL) * 1000;
    o.helium = this.pHe;
    o.pumpTemp = this.Tpump - 273.15;
    o.loxTemp = this.Tlox - 273.15;
    o.chilled = this.Tpump < CHILLED ? 1 : 0;
    o.lit = this.lit ? 1 : 0;
    o.ggLit = this.ggLit ? 1 : 0;
    o.mainstage = this.mainstage ? 1 : 0;
    o.running = this.mainstage ? 1 : 0;
    o.pa = this.pa;
    o.pe = this.lit ? this.nozzle.pe : this.pa;
    o.separated = this.lit && this.nozzle.separated ? 1 : 0;
    o.epsFlow = this.nozzle.epsFlow;
    o.eps = this.eps;
    o.sideLoad = this.sideLoad;
    o.chug = this.chug;
    o.instability = this.instability;
    o.vibration = this.vibration;
    o.pooled = this.pooledO + this.pooledF;
    o.cartridges = (this.cartridgeGG ? 1 : 0) + (this.cartridgeMain ? 1 : 0);
    o.cutoff = this.cutoff ? 1 : 0;
    o.wrecked = this.wrecked ? 1 : 0;
    o.burnThrough = this.burnThrough ? 1 : 0;
    o.turbineDamage = this.turbineDamage;
    o.bearingWear = this.bearingWear;
    o.erosion = this.erosion;
    o.mov = this.vMov;
    o.mfv = this.vMfv;
    o.gglox = this.vGGo;
    o.ggfuel = this.vGGf;
    o.ggControl = this.vGGc;
    o.trim = this.vTrim;
    o.spin = this.wSpin > 0.01 ? 1 : 0;
    o.purge = this.inputs.purge > 0.5 ? 1 : 0;
    o.chill = this.wChill > 0.2 ? 1 : 0;
    o.armed = this.inputs.igniters > 0.5 ? 1 : 0;
    o.green = Math.max(this.green, this.greenGG, this.greenExit);
    o.fillO = this.fillO;
    o.fillF = this.fillF;
  }
}

/** Solve a 4 by 4 linear system given as an augmented matrix, by elimination with partial pivoting. */
function solve4(A: number[][]): number[] {
  const n = 4;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (p !== c) [A[p], A[c]] = [A[c], A[p]];
    const d = A[c][c];
    if (Math.abs(d) < 1e-12) continue;
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / d;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  const x = [0, 0, 0, 0];
  for (let r = n - 1; r >= 0; r--) {
    let s = A[r][n];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = Math.abs(A[r][r]) < 1e-12 ? 0 : s / A[r][r];
  }
  return x;
}

