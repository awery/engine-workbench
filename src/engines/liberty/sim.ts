import { DEG, TAU, approach, clamp, clamp01, slew, smoothstep, wrap } from '../../core/mathx';
import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import { Screw, type ScrewLoad } from '../shared/screw';
import { ATM, type SteamSpace, fillSpace, passSteam, settle } from '../shared/steamSpace';
import { dryH, dryV, pressureOf, satT, steamFlow, steamH, steamT, waterH } from '../shared/steamTable';
import { INPUT_DEFAULTS } from './inputs';
import { CRANK, ROD, STROKE, liftAt, travelAt } from './linkgear';
import {
  AREA_BOTTOM,
  AREA_TOP,
  BOILER_P,
  BORE,
  BURNERS,
  BURNER_OIL,
  KNOT,
  N_CYL,
  OIL_HEAT,
  PHASE,
  PROP_D,
  PROP_PITCH_M,
  PSI,
  RATED_POWER,
  RATED_RPM,
  SERVICE_SPEED,
  SHIP_MASS,
  STEAM_T,
  TELEGRAPH,
  THRUST_DEDUCTION,
  VALVES,
  V_CHEST,
  V_CONDENSER,
  WAKE,
  volBottom,
  volTop,
} from './params';

/**
 * Simulation of the Liberty ship's engine, of what gives it steam and vacuum,
 * and of the ship it drives.
 *
 * One charge of steam does its work three times over. It enters the small
 * high pressure cylinder, is let out of it into the chest of the next, which
 * is wider, and again into the last, wider still; what leaves that goes to
 * the condenser and is water again. Nothing sets the pressures in between:
 * they settle where each cylinder takes away as much steam as the one before
 * it delivers, and that is what the cut-offs change.
 *
 * The six cylinder ends and the spaces between them are followed degree by
 * degree. The valves are moved by the true geometry of the link gear
 * (linkgear.ts). Boilers, condenser, bearings and ship change slowly and are
 * taken in larger steps; heat and ship can live faster than life.
 */

export const FAULT_IDS = ['airLeak', 'airPump', 'weed', 'condLeak', 'hpRings', 'mpValve', 'eccentric', 'dryPin', 'burners'] as const;

export const BINS = 120;
export { ATM };
const K = 273.15;
const R_AIR = 287;

// ── steam ──
/** throttle wide open, and the two small bypass valves, as openings without loss, m2 */
const THROTTLE_AREA = 0.0105;
const BYPASS_AREA = [0, 0.0011, 0.0016];
const DRAIN_AREA = 5e-4;
/** relief valves on the chests of the medium and the low pressure cylinder, absolute, Pa */
const CHEST_RELIEF = [99e5, 8.2e5, 3.0e5];
/** iron of a cylinder that warms and cools with the steam, J/K */
const IRON = [1.3e6, 2.1e6, 4.6e6];
/** water that fits between piston and cover at the end of the stroke, kg */
const LOCK = AREA_TOP.map((a) => a * 0.008 * 1000);

// ── boilers ──
const BOILER_EFF = 0.78;
/** heat that raises the pressure of both boilers by a pascal, J */
const BOILER_HEAT = 5200;
const FEED_H = 440e3;
/** steam for the pumps, the fan and the dynamos, kg/s */
const AUX_STEAM = 0.32;
const POP = BOILER_P + 5 * PSI;
const RESEAT = BOILER_P - 2 * PSI;

// ── condenser ──
const UA_TUBES = 4.8e5;
/** sea water through the tubes with the circulating pump running, kg/s, and what lies in them, J/K */
const CIRC = 235;
const TUBE_WATER = 1.2e7;
/** air that finds its way in through glands and joints, kg/s at full vacuum */
const AIR_LEAK = 0.0042;
/** air pump, driven from the LP crosshead: what one stroke sweeps, m3 */
const AIR_PUMP = 0.2;

// ── shaft, propeller, ship ──
const J_SHAFT = 62e3;
const FRICTION = { still: 13e3, run: 7e3, fast: 6e3 };
const SHAFT_EFF = 0.98;
/** worm on the turning wheel: a turn takes some ten minutes in life; and what it can hold, N m */
const TURN_RATE = 0.0105;
const WORM_LIMIT = 110e3;
const screw = new Screw({
  diameter: PROP_D,
  pitch: Math.atan((1.08 * PROP_PITCH_M) / (0.7 * Math.PI * PROP_D)),
  rpm: RATED_RPM,
  power: RATED_POWER * 0.915 * SHAFT_EFF,
  advance: SERVICE_SPEED * (1 - WAKE),
  efficiency: 0.6,
});
const HULL_K = (screw.designThrust * (1 - THRUST_DEDUCTION)) / (SERVICE_SPEED * SERVICE_SPEED);
const WAVE_PERIOD = 8;

const MAX_STEP = 0.0025;
const MAX_TURN = 1.1 * DEG;

/** One end of a cylinder. */
export interface CylEnd extends SteamSpace {
  /** water lying in it, kg */
  water: number;
}
export interface CylState {
  top: CylEnd;
  bottom: CylEnd;
  /** temperature of the iron, °C */
  wall: number;
  /** 0 full of air, 1 blown through with steam */
  purged: number;
  /** how far the valve has opened the top end to live steam, m (negative: to the exhaust); the bottom end is the opposite */
  valve: number;
  /** indicator record of the last turn: absolute pressure above and below the piston, by angle of this crank */
  trTop: Float32Array;
  trBottom: Float32Array;
  work: number;
  power: number;
}
const newEnd = (): CylEnd => ({ m: 0.1, U: 2.5e5, p: ATM, water: 0 });

export class LibertySim implements EngineSim {
  readonly inputs: Record<string, number> = {};
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;

  /** angle of the HP crank from the top, rad, growing as the engine runs ahead; and its speed */
  theta = 0;
  omega = 0;
  shipV = 0;
  /** where the reversing gear stands: 1 ahead, -1 astern */
  gear = 0;
  readonly cyl: CylState[] = Array.from({ length: N_CYL }, () => ({ top: newEnd(), bottom: newEnd(), wall: 30, purged: 0, valve: 0, trTop: new Float32Array(BINS).fill(ATM), trBottom: new Float32Array(BINS).fill(ATM), work: 0, power: 0 }));
  /** the HP chest, and the receivers before the MP and the LP cylinder */
  readonly chest: SteamSpace[] = [newEnd(), newEnd(), newEnd()];

  // ── condenser ──
  /** steam and air in it, kg, and their pressures, Pa */
  condSteam = 0;
  condAir = 0;
  condP = ATM;
  condPs = 5e3;
  condT = 30;
  tubeT = 18;
  /** 0..1: how much sea water the circulating pump sends */
  circFlow = 0;
  condensing = 0;

  // ── boilers ──
  boilerP = BOILER_P + ATM;
  /** burners as if they could be lit by halves */
  lit = 1;
  popped = 0;
  /** level in the drums' gauge glasses, 0..1 */
  level = 0.55;
  feed = 0;
  /** salt in the boiler water, 1 is as much as it can stand */
  salt = 0;
  priming = 0;
  oilBurned = 0;
  steamTemp = 200;
  steamMade = 0;

  /** steam drawn by the engine, kg/s, smoothed over the strokes */
  steamFlow = 0;
  passed = 0;

  // ── bearings: the three crank pins, the shaft's main bearings, the guides ──
  bearing = [32, 32, 32, 32, 32];
  /** oil on each, 1 fresh .. 0 dry */
  oil = [1, 1, 1, 1, 1];
  oilAt = 0;

  // ── propeller ──
  immersion = 1;
  thrust = 0;
  propTorque = 0;
  shaftPower = 0;

  damage = 0;
  fuelUsed = 0;
  distance = 0;
  /** seconds for which the engine has not done what the telegraph asks */
  unanswered = 0;
  /** 0..1: how hard each relief valve blows, for picture and sound */
  relief = [0, 0, 0];

  private events: SimEvent[] = [];
  private msgTimes = new Map<string, number>();
  private exhaustOpen: boolean[] = [];
  private hammerTime = -99;
  private turnTime = 0;
  private load: ScrewLoad = { thrust: 0, torque: 0 };
  private drawn = 0;
  private airIn = 0;
  private torqueSum = 0;
  private thrustSum = 0;
  private sumT = 0;
  private lastOrder = 3;
  private sea = 1;
  /** for how long steam has been on without a turn, s */
  private stuck = 0;
  /** the needles of the gauges: chests and vacuum, absolute, Pa */
  private needle = [ATM, ATM, ATM, ATM];

  constructor() {
    this.reset();
  }

  // ───────────────────────────── public API ─────────────────────────────

  setInput(id: string, value: number): void {
    if (id in this.inputs) this.inputs[id] = value;
  }

  trigger(id: string): void {
    if (id === 'oilRound') {
      this.oil.fill(1);
      if (this.faults.dryPin) this.oil[1] = 0.25;
      this.oilAt = this.time;
      this.msg('info', 'Oil round done: a squirt for every bearing that can be reached, and a hand on each to feel its warmth.', 'oil', 3);
    }
  }

  setFault(id: string, active: boolean): void {
    if (id in this.faults) this.faults[id] = active;
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  reset(): void {
    Object.assign(this.inputs, INPUT_DEFAULTS);
    for (const f of FAULT_IDS) this.faults[f] = false;
    const oat = this.inputs.oat;
    this.time = 0;
    this.theta = 0.7;
    this.omega = this.shipV = this.gear = 0;
    this.cyl.forEach((c, k) => {
      const t = travelAt(this.theta + PHASE[k]);
      fillSpace(c.top, volTop(k, t), ATM, dryH(ATM));
      fillSpace(c.bottom, volBottom(k, t), ATM, dryH(ATM));
      c.top.water = c.bottom.water = 0;
      c.wall = oat;
      c.purged = c.work = c.power = c.valve = 0;
      c.trTop.fill(ATM);
      c.trBottom.fill(ATM);
    });
    this.chest.forEach((s, k) => fillSpace(s, V_CHEST[k], ATM, dryH(ATM)));
    this.condT = 30;
    this.condPs = 4200;
    this.condSteam = V_CONDENSER / dryV(this.condPs);
    this.condAir = ((ATM - this.condPs) * V_CONDENSER) / (R_AIR * (this.condT + K));
    this.condP = ATM;
    this.tubeT = this.inputs.sea;
    this.circFlow = this.condensing = 0;
    this.boilerP = BOILER_P - 0.6e5 + ATM;
    this.lit = 1;
    this.popped = this.salt = this.priming = this.oilBurned = this.steamMade = 0;
    this.level = 0.55;
    this.feed = 0;
    this.steamTemp = satT(this.boilerP);
    this.steamFlow = this.passed = 0;
    this.bearing.fill(oat);
    this.oil.fill(0.5);
    this.oilAt = 0;
    this.immersion = 1;
    this.thrust = this.propTorque = this.shaftPower = 0;
    this.damage = this.fuelUsed = this.distance = this.unanswered = 0;
    this.relief.fill(0);
    this.events = [];
    this.msgTimes.clear();
    this.exhaustOpen = new Array(6).fill(false);
    this.hammerTime = -99;
    this.turnTime = this.drawn = this.airIn = this.torqueSum = this.thrustSum = this.sumT = 0;
    this.lastOrder = this.inputs.telegraph;
    this.stuck = 0;
    this.needle.fill(ATM);
    this.publish();
  }

  /** One twelfth of a turn, for looking at the valves. */
  advanceFine(): void {
    this.step(Math.min(0.06, (6 * DEG) / Math.max(0.2, Math.abs(this.omega))));
  }

  step(dt: number): void {
    let left = dt;
    while (left > 1e-9) {
      const part = Math.min(left, 0.02);
      left -= part;
      this.drawn = this.airIn = this.torqueSum = this.thrustSum = this.sumT = 0;
      this.slow(part);
      let t = part;
      while (t > 1e-9) {
        const h = Math.min(t, MAX_STEP, MAX_TURN / Math.max(0.01, Math.abs(this.omega)));
        this.fast(h);
        t -= h;
        this.time += h;
      }
      this.average(part);
    }
    this.publish();
  }

  /** How far each cylinder's link is pulled over: the linking-up screws shorten its reach ahead, and hardly touch it astern. */
  gearOf(k: number): number {
    const screwIn = clamp01([this.inputs.linkHP, this.inputs.linkMP, this.inputs.linkLP][k]);
    return this.gear * (1 - (this.gear > 0 ? 0.55 : 0.08) * screwIn);
  }

  /** By how much the eccentrics of a cylinder have slipped back on the shaft, rad. */
  slip(k: number): number {
    return this.faults.eccentric && k === 1 ? 0.34 : 0;
  }

  /** Height of a valve above its middle for an angle of the HP crank, m. */
  valveLift(k: number, theta: number): number {
    return liftAt(theta + PHASE[k] - this.slip(k), this.gearOf(k), VALVES[k].type);
  }

  // ───────────────────────────── steam in the engine ─────────────────────────────

  /** Steam from the boilers through an opening into one of the chests. */
  private admit(k: number, area: number, h: number): void {
    const c = this.chest[k];
    if (area <= 0 || this.boilerP <= c.p) return;
    const hs = steamH(this.boilerP, this.steamTemp);
    const v = dryV(this.boilerP) * (1 + (this.steamTemp - satT(this.boilerP)) / 420);
    const room = V_CHEST[k] * 0.6 * ((this.boilerP - c.p) / (1.3 * this.boilerP * v));
    const dm = Math.min(steamFlow(area, this.boilerP, v, c.p) * h, room);
    // what is carried over from the boiler is water
    c.m += dm;
    c.U += dm * (hs + (waterH(this.boilerP) - hs) * 0.4 * this.priming);
    this.drawn += dm;
  }

  private fast(h: number): void {
    const inp = this.inputs;
    const open = inp.stopValve > 0.5 ? 1 : 0;
    const th = clamp01(inp.throttle);
    this.admit(0, open * THROTTLE_AREA * (th < 0.015 ? 0 : Math.pow(th, 1.6)), h);
    const by = open * clamp01(inp.bypass) ** 2;
    this.admit(1, by * BYPASS_AREA[1], h);
    this.admit(2, by * BYPASS_AREA[2], h);
    for (let k = 0; k < 3; k++) {
      const c = this.chest[k];
      // empty chests are full of air
      if (c.p < 0.045e5) c.m = Math.max(c.m, V_CHEST[k] / dryV(0.045e5));
      c.U = clamp(c.U, 1e6 * c.m, 3.2e6 * c.m);
      settle(c, V_CHEST[k]);
      const over = c.p - CHEST_RELIEF[k];
      if (over > 0) {
        passSteam(c, V_CHEST[k], null, 0.0045 * clamp01(over / 0.4e5), h);
        this.blow(k, clamp01(over / 0.5e5 + 0.2));
      }
    }
    if (this.faults.mpValve) passSteam(this.chest[1], V_CHEST[1], this.chest[2], 0.0021, h);

    // ── cylinders ──
    const drains = inp.drains > 0.5 ? DRAIN_AREA : 0;
    const dTheta = this.omega * h;
    let torque = 0;
    for (let k = 0; k < N_CYL; k++) {
      const c = this.cyl[k];
      const a = this.theta + PHASE[k];
      const lift = this.valveLift(k, this.theta);
      const x = VALVES[k].type === 'in' ? lift : -lift;
      c.valve = x;
      const sn = CRANK * Math.sin(a);
      const rise = Math.sqrt(ROD * ROD - sn * sn);
      const t = (CRANK + ROD - CRANK * Math.cos(a) - rise) / STROKE;
      // how fast the piston falls as the crank turns, m per radian
      const fall = sn + (sn * CRANK * Math.cos(a)) / rise;
      const vt = Math.max(0.3 * volTop(k, 0), volTop(k, t) - c.top.water * 1e-3);
      const vb = Math.max(0.3 * volBottom(k, 1), volBottom(k, t) - c.bottom.water * 1e-3);
      this.end(k, c, c.top, vt, x, drains, h, k * 2, AREA_TOP[k] * fall * dTheta, t);
      this.end(k, c, c.bottom, vb, -x, drains, h, k * 2 + 1, -AREA_BOTTOM[k] * fall * dTheta, 1 - t);
      if (k === 0 && this.faults.hpRings) {
        passSteam(c.top, vt, c.bottom, 0.0009, h);
        passSteam(c.bottom, vb, c.top, 0.0009, h);
      }
      const tq = (c.top.p * AREA_TOP[k] - c.bottom.p * AREA_BOTTOM[k] - ATM * (AREA_TOP[k] - AREA_BOTTOM[k])) * fall;
      torque += tq;
      c.work += tq * dTheta;
      const bin = Math.floor(wrap(a / TAU, 1) * BINS) % BINS;
      c.trTop[bin] = c.top.p;
      c.trBottom[bin] = c.bottom.p;
    }
    this.condense(h);
    this.turn(h, torque);
  }

  private blow(k: number, hard: number): void {
    if (this.relief[k] < 0.05) this.events.push({ kind: 'relief', t: this.time, cyl: k, hard });
    this.relief[k] = Math.max(this.relief[k], hard);
  }

  /** One end of a cylinder over one small step; `x` as in CylState.valve, `t` the share of the stroke between piston and cover. */
  private end(k: number, c: CylState, e: CylEnd, V: number, x: number, drains: number, h: number, id: number, dV: number, t: number): void {
    const spec = VALVES[k];
    const chest = this.chest[k];
    e.U -= e.p * dV;
    const least = V / dryV(0.05e5);
    if (e.m < least) {
      e.U += (least - e.m) * 2.42e6;
      e.m = least;
    }
    e.U = clamp(e.U, 0.8e6 * e.m, 3.3e6 * e.m);
    e.p = pressureOf(V / e.m, e.U / e.m, e.p);
    const live = clamp(x - spec.lap, 0, spec.port) * spec.width;
    const out = clamp(-x - spec.exhaustLap, 0, spec.port) * spec.width;
    if (live > 0) {
      const got = passSteam(chest, V_CHEST[k], e, live, h);
      if (k === 0) this.passed += got * h;
      passSteam(e, V, chest, live, h);
      if (this.priming > 0.05 && k === 0) e.water += this.priming * 1.6 * h;
    }
    if (out > 0) {
      const back = k < 2 ? this.chest[k + 1].p : this.condP;
      if (!this.exhaustOpen[id]) {
        this.exhaustOpen[id] = true;
        const over = e.p - back;
        if (Math.abs(this.omega) > 0.15 && over > 0.02e5) this.events.push({ kind: 'beat', t: this.time, cyl: k, end: id % 2, p: over / 1e5 });
      }
      if (k < 2) {
        passSteam(e, V, this.chest[k + 1], out, h);
        passSteam(this.chest[k + 1], V_CHEST[k + 1], e, out, h);
      } else if (e.p > back) {
        const dm = passSteam(e, V, null, out, h, back) * h;
        this.condSteam += dm * c.purged;
        this.condAir += dm * (1 - c.purged) * 0.5;
      } else if (e.p < back) {
        // too little steam to fill the cylinder: it sucks some back out of the condenser
        const dm = Math.min(steamFlow(out, back, V_CONDENSER / Math.max(0.05, this.condSteam + this.condAir), e.p) * h, (0.5 * (back - e.p) * V) / (back * dryV(back)));
        const share = this.condSteam / Math.max(1e-6, this.condSteam + this.condAir);
        this.condSteam = Math.max(1e-3, this.condSteam - dm * share);
        this.condAir = Math.max(0, this.condAir - dm * (1 - share));
        e.m += dm;
        e.U += dm * dryH(back);
      }
      // the rush of the exhaust takes some of the water with it
      e.water = Math.max(0, e.water - e.water * h * (0.15 + 0.5 * clamp01(Math.abs(this.omega) / 5)));
    } else this.exhaustOpen[id] = false;
    if (drains > 0) {
      if (e.p > ATM) {
        passSteam(e, V, null, drains * (e.water > 0.05 ? 0.35 : 1), h);
        e.water = Math.max(0, e.water - 3.2 * Math.sqrt((e.p - ATM) / 1e5) * h);
      } else {
        const dm = Math.min(drains * 170 * h, (0.6 * (ATM - e.p) * V) / (ATM * dryV(ATM)));
        e.m += dm;
        e.U += dm * dryH(ATM);
        // what comes in is air, and the condenser has to deal with it
        if (k > 0) this.airIn += dm * (k === 2 ? 1 : 0.4);
        e.water = Math.max(0, e.water - 0.35 * h);
      }
    }
    // steam drives the air out before it, and air comes back into an engine that stands
    const blown = clamp01((chest.p - 1.02 * ATM) / 0.2e5) || (this.condP < 0.8 * ATM && Math.abs(this.omega) > 0.3 ? 1 : 0);
    c.purged = approach(c.purged, blown, h, blown > c.purged ? 1.6 : 90);

    // ── steam and iron ──
    const Ts = satT(e.p);
    const wetted = 2 * AREA_TOP[k] + (4 * V) / BORE[k];
    const v = V / e.m;
    const dry = v - dryV(e.p);
    const latent = dryH(e.p) - waterH(e.p);
    let q: number; // W into the iron
    if (c.wall < Ts) {
      q = 2600 * wetted * (Ts - c.wall) * c.purged;
      let dm = Math.min((q * h) / latent, 0.12 * e.m);
      q = (dm * latent) / h;
      if (dry > 0) {
        // superheated steam gives up its extra heat first, and leaves water only on iron that is really cold
        q *= 0.3;
        dm *= 0.8 * smoothstep(4, 70, Ts - c.wall);
      }
      const hs = e.U / e.m + e.p * v;
      e.m -= dm;
      e.U -= Math.min(0.3 * e.U, dm * hs);
      // most of it runs together as water where it cannot flow away; on cold
      // iron there is more of it, for it warms faster here than in life
      e.water += dm * 0.55 * (1 + 3 * smoothstep(30, 90, Ts - c.wall));
      if (dry > 0) e.U -= Math.min(0.1 * e.U, Math.max(0, q * h - dm * latent));
    } else {
      const T = dry > 0 ? steamT(e.p, e.U / e.m + e.p * v) : Ts;
      q = 90 * wetted * (T - c.wall);
      e.U -= q * h;
      if (e.water > 0 && c.wall > Ts + 1) {
        const dm = Math.min(e.water, (900 * wetted * (c.wall - Ts) * h) / latent);
        e.water -= dm;
        e.m += dm;
        e.U += dm * (dryH(e.p) - e.p * dryV(e.p));
        q -= (dm * latent) / h;
      }
    }
    c.wall += (q * h * this.clock()) / IRON[k];

    // ── water cannot be compressed ──
    if (e.water > 0.45 * LOCK[k] && t < 0.03 && Math.abs(this.omega) > 0.35 && this.time - this.hammerTime > 0.5) {
      this.hammerTime = this.time;
      const hard = clamp01(Math.abs(this.omega) / 5) * clamp01((1.2 * e.water) / LOCK[k]);
      this.damage += 0.16 * hard;
      e.water *= 0.5;
      this.blow(k, 0.5 + 0.5 * hard);
      this.events.push({ kind: 'hammer', t: this.time, cyl: k, intensity: 0.4 + 0.6 * hard });
      this.msg('alert', 'Water in the cylinders: it cannot be squeezed, and lifts the relief valves with a bang before it breaks a cover. Open the drains and slow down.', 'hammer', 12);
    }
  }

  /** Iron and oil live faster than life on the bench... */
  private clock(): number {
    return Math.max(1, this.inputs.warmup);
  }
  /** ... and so do pressure and vacuum, but not by as much: they have to be steered by hand. */
  private quick(): number {
    return 1 + 0.3 * (this.clock() - 1);
  }

  // ───────────────────────────── condenser ─────────────────────────────

  private condense(h: number): void {
    const V = V_CONDENSER;
    this.condPs = clamp((dryV(this.condPs) * this.condPs * this.condSteam) / V, 700, 1.6e5);
    // below the bottom of the steam tables a straight line will do: about 700 Pa at 2 °C
    const Ts = this.condPs > 4000 ? satT(this.condPs) : 28.96 - (4000 - this.condPs) * 0.00817;
    this.condT = approach(this.condT, Ts, h, 1.5);
    const pa = (this.condAir * R_AIR * (this.condT + K)) / V;
    // air lies round the tubes like a blanket
    const ua = UA_TUBES / (1 + (5 * pa) / (pa + this.condPs));
    const latent = 2.38e6;
    const rate = clamp((ua * (Ts - this.tubeT)) / latent, -0.4, 9);
    const dm = Math.min(rate * h, 0.3 * this.condSteam);
    this.condSteam = Math.max(1e-3, this.condSteam - dm);
    this.condensing = approach(this.condensing, dm / h, h, 0.8);
    const C = CIRC * this.circFlow * 4000;
    this.tubeT += ((dm / h) * latent - 2 * C * (this.tubeT - this.inputs.sea)) * (h / TUBE_WATER);
    // ── air ──
    const suck = clamp01((ATM - this.condP) / (0.6 * ATM));
    const leak = AIR_LEAK * (this.faults.airLeak ? 9 : 1) * suck;
    const pump = AIR_PUMP * (Math.abs(this.omega) / TAU) * (this.faults.airPump ? 0.1 : 1);
    this.condAir = Math.max(0, this.condAir + (leak - (this.condAir / V) * pump) * h * this.quick());
    this.condP = this.condPs + pa;
    if (this.condP > 1.04 * ATM) {
      // steam that finds no vacuum blows the air out before it through the valves of the air pump
      const f = Math.min(0.3, ((this.condP - 1.04 * ATM) / this.condP) * 3 * h * 10);
      this.condAir *= 1 - f;
      this.condSteam *= 1 - f;
    }
  }

  // ───────────────────────────── shaft ─────────────────────────────

  private turn(h: number, steam: number): void {
    const w = this.omega;
    screw.load(w / TAU, this.shipV * (1 - (this.shipV >= 0 ? WAKE : 0.1)), this.load);
    const water = this.load.torque * this.immersion;
    this.thrustSum += this.load.thrust * this.immersion * h;
    this.torqueSum += water * h;
    this.sumT += h;
    let grip = FRICTION.run + FRICTION.fast * Math.pow(Math.abs(w) / 7.96, 1.5);
    for (const T of this.bearing) grip += 160 * Math.max(0, T - 75);
    const before = this.theta;

    if (this.inputs.turning > 0.5) {
      // the worm holds the shaft, whatever steam and water want
      this.omega = approach(w, TURN_RATE * this.clock(), h, 0.4);
      this.theta += this.omega * h;
      if (Math.abs(steam - water) > WORM_LIMIT) {
        this.inputs.turning = 0;
        this.damage += 0.12;
        this.events.push({ kind: 'hammer', t: this.time, cyl: 2, intensity: 1 });
        this.msg('alert', 'Steam on the pistons with the turning gear in: the worm is stripped of a few teeth and thrown out. Take the turning gear out before you touch the throttle.', 'worm', 5);
      }
    } else {
      const push = steam - water;
      if (Math.abs(w) < 0.004 && Math.abs(push) < FRICTION.still) this.omega = 0;
      else {
        const dir = Math.abs(w) < 0.004 ? Math.sign(push) : Math.sign(w);
        const next = w + ((push - dir * grip) / J_SHAFT) * h;
        this.omega = w !== 0 && Math.sign(next) !== Math.sign(w) && Math.abs(push) < FRICTION.still ? 0 : next;
      }
      this.theta += 0.5 * (w + this.omega) * h;
    }

    // ── a whole turn: add up what each cylinder has done ──
    this.turnTime += h;
    if (Math.floor(this.theta / TAU) !== Math.floor(before / TAU)) {
      if (this.turnTime > 0.2) {
        for (const c of this.cyl) {
          c.power = c.work / this.turnTime;
          c.work = 0;
        }
      }
      this.turnTime = 0;
    } else if (this.turnTime > 9) {
      for (const c of this.cyl) c.power = c.work = 0;
      this.turnTime = 0;
    }
  }

  // ───────────────────────────── what changes slowly ─────────────────────────────

  private slow(dt: number): void {
    const inp = this.inputs;
    const clock = dt * this.clock();
    const rpm = Math.abs(this.omega) * 9.5493;

    // ── reversing engine: a small steam engine on a worm; without steam, a great many turns of a hand wheel ──
    const wanted = clamp(inp.gear, -1, 1);
    this.gear = slew(this.gear, wanted, (this.boilerP > 4e5 ? 0.34 : 0.03) * dt);

    // ── pumps ──
    const weed = this.faults.weed ? 0.16 : 1;
    this.circFlow = approach(this.circFlow, inp.circ > 0.5 ? weed : 0, dt, 2.5);

    // ── boilers ──
    const demand = this.steamMade + AUX_STEAM;
    const full = (BURNERS * BURNER_OIL * OIL_HEAT * BOILER_EFF) / (steamH(this.boilerP, STEAM_T) - FEED_H);
    let want = inp.burners;
    if (inp.fireman > 0.5) {
      const err = (BOILER_P + ATM - 0.05e5 - this.boilerP) / 1e5;
      want = BURNERS * (demand / full) + 7 * err;
    }
    const sputter = this.faults.burners ? 0.42 + 0.2 * Math.sin(this.time * 2.7) * Math.sin(this.time * 0.9) : 1;
    this.lit = approach(this.lit, clamp(want, 0, BURNERS), dt, 1.5);
    const oil = this.lit * BURNER_OIL * sputter;
    this.oilBurned = approach(this.oilBurned, oil, dt, 0.8);
    this.fuelUsed += oil * dt;
    const pop = this.popped;
    if (this.boilerP - ATM > POP && pop === 0) {
      this.popped = 0.4;
      this.events.push({ kind: 'pop', t: this.time });
      this.msg('info', 'Blowing off: the boilers make more steam than is taken, and their safety valves have lifted.', 'pop', 40);
    } else if (pop > 0) this.popped = this.boilerP - ATM < RESEAT ? 0 : clamp01(0.4 + (this.boilerP - ATM - POP) / 0.3e5);
    const used = demand + 2.4 * this.popped;
    const heat = oil * OIL_HEAT * BOILER_EFF - used * (steamH(this.boilerP, this.steamTemp) - FEED_H);
    this.boilerP = clamp(this.boilerP + (heat * dt * this.quick()) / BOILER_HEAT, 1.05 * ATM, 19e5);
    this.steamTemp = approach(this.steamTemp, Math.min(STEAM_T + 6, satT(this.boilerP) + 6 + 26 * clamp01(demand / 2.6)), clock, 60);
    // feed: what is condensed comes back
    const need = clamp(used + (0.55 - this.level) * 12, 0, 6);
    this.feed = approach(this.feed, need, dt, 1.5);
    this.level = clamp(this.level + ((this.feed - used) * clock) / 3800, 0, 1.2);
    // a leaking tube lets the sea into it
    this.salt = clamp(this.salt + (this.faults.condLeak ? clock * 0.0016 * clamp01((ATM - this.condP) / 0.7e5) : -clock * 0.0006), 0, 1.6);
    const foam = smoothstep(0.55, 1.1, this.salt) * clamp01(this.steamMade / 2) + smoothstep(0.95, 1.15, this.level);
    this.priming = approach(this.priming, clamp01(foam), dt, 1.5);

    // ── bearings ──
    this.lubricate(dt, clock, rpm);

    // ── sea ──
    const s = Math.max(0, Math.sin((TAU * this.time) / WAVE_PERIOD));
    this.sea = clamp01(inp.seaState);
    this.immersion = 1 - 0.92 * this.sea * s * s * s;

    // ── relief valves close again ──
    for (let k = 0; k < 3; k++) this.relief[k] = this.relief[k] < 0.02 ? 0 : approach(this.relief[k], 0, dt, 0.35);

    // ── standing iron cools ──
    for (const [k, c] of this.cyl.entries()) c.wall += ((inp.oat - c.wall) * clock) / [9000, 11000, 14000][k];
  }

  private lubricate(dt: number, clock: number, rpm: number): void {
    const inp = this.inputs;
    if (inp.oilers > 0.5 && this.time - this.oilAt > 40) {
      this.oilAt = this.time;
      this.oil.fill(1);
    }
    const water = inp.service > 0.5 ? 1 : 0;
    const v = rpm / RATED_RPM;
    const total = Math.max(0, this.outputs.power ?? 0) / RATED_POWER;
    for (let i = 0; i < 5; i++) {
      const dry = this.faults.dryPin && i === 1;
      if (dry) this.oil[1] = Math.min(this.oil[1], 0.12);
      this.oil[i] = Math.max(0, this.oil[i] - (clock * v) / 1900);
      const load = i < 3 ? Math.max(0.12 * v, Math.max(0, this.cyl[i].power) / (RATED_POWER / 3)) : Math.max(0.15 * v, total);
      const thin = 1 - this.oil[i];
      const friction = 1 + 9 * thin * thin * thin;
      const cooled = i < 3 ? 0.25 : 1;
      const rise = (i < 3 ? 21 : 26) * load * Math.sqrt(v) * friction * (1 + 1.5 * cooled * (1 - water));
      this.bearing[i] = approach(this.bearing[i], inp.oat + rise, clock, rise > 60 ? 500 : 420);
      const names = ['HP crank pin', 'MP crank pin', 'LP crank pin', 'main bearings', 'crosshead guides'];
      const T = this.bearing[i];
      if (T > 78 && rpm > 4) this.msg('warn', `Hot bearing: ${names[i]}. Give it oil and water, and ease the engine before the white metal runs.`, `hot${i}`, 25);
      if (T > 150 && rpm > 4) {
        this.damage += 0.02 * dt;
        this.msg('alert', `The white metal of the ${names[i]} is running. Stop the engine.`, `wiped${i}`, 25);
      }
    }
  }

  private average(dt: number): void {
    const inp = this.inputs;
    const flow = this.drawn / dt;
    this.steamMade = approach(this.steamMade, flow, dt, 2.5);
    // two strokes in every turn take steam and the pauses between them take none: a second smoothing for the gauges
    this.steamFlow = approach(this.steamFlow, this.steamMade, dt, 0.9);
    // the gauges are throttled, or their needles would beat with every stroke
    for (let i = 0; i < 4; i++) this.needle[i] = approach(this.needle[i], i < 3 ? this.chest[i].p : this.condP, dt, 0.7);
    this.condAir += this.airIn;
    const torque = this.torqueSum / this.sumT;
    const thrust = this.thrustSum / this.sumT;
    this.propTorque = approach(this.propTorque, torque, dt, 0.8);
    this.thrust = approach(this.thrust, thrust, dt, 0.8);
    this.shaftPower = approach(this.shaftPower, torque * this.omega, dt, 1);

    // ── the ship ──
    const k = HULL_K * clamp(inp.hull, 0.5, 2) * (1 + 0.6 * this.sea) * (this.shipV < 0 ? 1.4 : 1);
    if (inp.moored > 0.5) this.shipV = approach(this.shipV, 0, dt, 1.5);
    else this.shipV += ((thrust * (1 - THRUST_DEDUCTION) - k * this.shipV * Math.abs(this.shipV)) / SHIP_MASS) * dt * clamp(inp.shipRate, 1, 30);
    this.distance += this.shipV * dt;

    // ── the telegraph ──
    const at = clamp(Math.round(inp.telegraph), 0, TELEGRAPH.length - 1);
    if (at !== this.lastOrder) {
      this.lastOrder = at;
      this.unanswered = 0;
      this.events.push({ kind: 'bell', t: this.time });
    }
    const order = TELEGRAPH[at].rpm;
    const rpm = this.omega * 9.5493;
    const obeyed = order === 0 ? Math.abs(rpm) < 6 : Math.sign(rpm) === Math.sign(order) && Math.abs(rpm - order) < 9;
    this.unanswered = obeyed ? 0 : this.unanswered + dt;
    this.advise(rpm, dt);
  }

  private advise(rpm: number, dt: number): void {
    const inp = this.inputs;
    const o = this.outputs;
    const fast = Math.abs(rpm);
    if (fast > 98) {
      this.msg('alert', 'The engine is racing: there is no governor on it. Shut the throttle until the propeller is back in the water.', 'race', 6);
      if (fast > 112) this.damage += 0.2 * dt;
    }
    const steamOn = inp.throttle > 0.03 && inp.stopValve > 0.5;
    this.stuck = steamOn && fast < 1 && inp.turning < 0.5 ? this.stuck + dt : 0;
    if (this.stuck > 2) {
      if (Math.abs(this.gear) < 0.12) this.msg('info', 'The links stand in the middle: the valves hardly open and the engine cannot start. Put the gear ahead or astern.', 'mid', 15);
      else if (this.chest[0].p > 6e5 && Math.abs(this.gear) > 0.6) this.msg('info', 'The HP piston stands where its valve is shut or its crank is on the dead point. Give the MP and LP cylinders some steam through the bypass.', 'dead', 12);
    }
    if (inp.throttle > 0.03 && inp.stopValve < 0.5) this.msg('info', 'No steam reaches the throttle: the main stop valve is shut.', 'stop', 15);
    if (steamOn && this.cyl[0].wall < 90 && inp.throttle > 0.15) this.msg('warn', 'Steam on cold cylinders: it turns to water on the iron, and the iron itself does not like the shock. Warm the engine through first.', 'cold', 20);
    if (inp.circ < 0.5 && this.steamFlow > 0.6) this.msg('warn', 'No sea water through the condenser: the steam finds nothing to cool it, and the vacuum is lost. Start the circulating pump.', 'circ', 40);
    if (inp.drains > 0.5 && fast > 35 && this.cyl[2].wall > 60) this.msg('info', 'The drains are still open: they waste steam and let air into the low pressure cylinder, which spoils the vacuum.', 'drains', 30);
    if (inp.bypass > 0.05 && fast > 45) this.msg('info', 'The bypass is still open: live steam goes to the big cylinders without having worked in the small one.', 'bypass', 30);
    if (this.boilerP - ATM < 10e5 && this.steamFlow > 0.5) this.msg('warn', 'Steam pressure is falling: the boilers cannot keep up.', 'low', 25);
    if (this.priming > 0.3) this.msg('alert', 'The boilers are priming: salt or too high a level makes the water foam, and it comes over with the steam. Ease the throttle and open the drains.', 'prime', 20);
    if (this.salt > 0.3) this.msg('warn', 'Salt in the feed water: a condenser tube leaks, and the sea is drawn in by the vacuum.', 'salt', 45);
    if (this.damage >= 1 && (o.damage ?? 0) < 1) this.msg('alert', 'Something has broken: a cylinder cover, a bearing or a rod. In life this engine would now be stopped for good (Reset).', 'broken', 1);
  }

  private msg(level: MessageLevel, text: string, key: string, every = 20): void {
    const last = this.msgTimes.get(key);
    if (last !== undefined && this.time - last < every) return;
    this.msgTimes.set(key, this.time);
    this.events.push({ kind: 'message', level, text, key });
  }

  private publish(): void {
    const o = this.outputs;
    const P = this.cyl.map((c) => c.power);
    o.rpm = this.omega * 9.5493;
    o.rpmAbs = Math.abs(o.rpm);
    o.order = TELEGRAPH[clamp(Math.round(this.inputs.telegraph), 0, TELEGRAPH.length - 1)].rpm;
    o.unanswered = this.unanswered;
    o.powerHP = P[0];
    o.powerMP = P[1];
    o.powerLP = P[2];
    o.power = P[0] + P[1] + P[2];
    o.shaftPower = this.shaftPower;
    o.torque = this.propTorque;
    o.thrust = this.thrust;
    o.thrustKN = this.thrust / 1e3;
    o.shipSpeed = this.shipV;
    o.knots = this.shipV / KNOT;
    o.boilerP = this.boilerP - ATM;
    o.chestP = this.needle[0] - ATM;
    o.receiver1 = this.needle[1] - ATM;
    // this gauge has a scale for vacuum as well as for pressure
    o.receiver2 = this.needle[2] - ATM;
    o.vacuum = Math.max(0, ATM - this.needle[3]);
    o.condP = this.needle[3];
    o.condTemp = this.condT;
    o.hotwell = Math.max(this.inputs.sea, this.condT - 4);
    o.seaOut = this.inputs.sea + 2 * (this.tubeT - this.inputs.sea);
    o.steam = this.steamFlow;
    o.steamTemp = this.steamTemp;
    o.feed = this.feed;
    o.level = this.level;
    o.lit = this.lit;
    o.oil = this.oilBurned;
    o.fuelUsed = this.fuelUsed;
    o.popped = this.popped;
    o.salt = this.salt;
    o.priming = this.priming;
    o.gear = this.gear;
    o.water = this.cyl.reduce((a, c) => a + c.top.water + c.bottom.water, 0);
    o.wallHP = this.cyl[0].wall;
    o.wallMP = this.cyl[1].wall;
    o.wallLP = this.cyl[2].wall;
    o.pinHP = this.bearing[0];
    o.pinMP = this.bearing[1];
    o.pinLP = this.bearing[2];
    o.mains = this.bearing[3];
    o.guides = this.bearing[4];
    o.oilLeft = Math.min(...this.oil);
    o.damage = this.damage;
    o.immersion = this.immersion;
    const heat = (this.steamFlow + AUX_STEAM) * (steamH(this.boilerP, this.steamTemp) - FEED_H);
    o.steamPerKwh = o.power > 60e3 && this.steamFlow > 0.2 ? (this.steamFlow * 3.6e6) / o.power : 0;
    o.efficiency = heat > 5e5 ? clamp01((Math.max(0, o.power) * BOILER_EFF) / heat) : 0;
    o.running = Math.abs(o.rpm) > 8 && this.inputs.turning < 0.5 ? 1 : 0;
  }
}
