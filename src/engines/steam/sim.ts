import { P0 } from '../../core/atmosphere';
import { DEG, TAU, approach, clamp, clamp01, makeRng, slew, smoothstep } from '../../core/mathx';
import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import {
  ADHESIVE_MASS,
  AREA_BACK,
  AREA_FRONT,
  BLAST_AREA,
  BOILER_METAL,
  BOILER_P,
  BOILER_VOLUME,
  BORE,
  CLEARANCE,
  COAL_HEAT,
  COKE_HEAT,
  CROWN_DRY,
  ENGINE_MASS,
  G,
  GAS_HEAT,
  GAS_SHARE,
  GLASS_HIGH,
  GLASS_LOW,
  GOOD_FIRE,
  N_CYL,
  PHASE,
  SPEED_LIMIT,
  TENDER_MASS,
  WHEEL_MASS,
  WHEEL_R,
  volBack,
  volFront,
} from './params';
import { dryH, dryV, pressureOf, satP, satT, steamFlow, steamH, steamT, steamV, waterH } from './steamTable';
import { CRANK, EXHAUST_LAP, LAP, PORT_WIDTH, ROD, ROD_INSIDE, STROKE, crossheadAt, cutoffAt, dieFor, travelAt, valveAt } from './valvegear';

/**
 * Simulation of the A3 class locomotive on a testing plant, whose braked
 * rollers under the driving wheels stand in for the train.
 *
 * Three things feed one another. The fire heats the boiler; the boiler sends
 * steam to the cylinders; and the steam that has done its work, thrown up the
 * chimney, draws air through the fire. The harder the engine works, the
 * harder its fire burns.
 *
 * The six cylinder ends are followed degree by degree: steam flows in and out
 * through the ports as the valves uncover them, expands, gives heat to the
 * iron and takes some back. The valves are moved by the true geometry of the
 * gear (valvegear.ts). The boiler and the fire change slowly and are taken in
 * larger steps; they can live faster than life, or nobody would wait for them.
 */

export const FAULT_IDS = ['conjugated', 'bigEnd', 'valveRings', 'airLeak', 'tubes', 'clinker', 'injector', 'safetyValve', 'cocksStuck', 'foaming'] as const;

export const BINS = 120;
/** pressure of the outside air, Pa: every gauge on the footplate reads from here */
export const ATM = P0;
const K = 273.15;
const SIGMA = 5.67e-8;

/** steam pipes, superheater and the three steam chests, and the exhaust passages down to the blast pipe, m3 */
const V_CHEST = 0.52;
const V_EXHAUST = 0.3;
/** regulator wide open, as an opening without loss, m2 */
const REGULATOR_AREA = 0.0042;
/** length of a port round the valve, m, with what the steam loses in it */
const PORT_LENGTH = 0.48 * 0.72;
const COCK_AREA = 2.6e-4;
/** iron of one cylinder that warms and cools with the steam, J/K */
const CYL_IRON = 290e3;
/** air that a kilogram of coal needs to burn completely, kg */
const AIR_PER_COAL = 10.6;
/** and a kilogram of the gas that comes out of it */
const AIR_PER_GAS = 13;
/** openings the draught works on, kg/s per root of a pascal: the tubes; the grate with a good fire; an open fire hole */
const K_TUBES = 0.19;
const K_GRATE = 0.215;
const K_DOOR = 0.075;
/** draught made by the momentum of the exhaust in the double chimney, Pa per newton */
const BLAST_PULL = 3.1;
const BLOWER_PULL = 520;
/** lift and reseat of the safety valves, gauge */
const POP = BOILER_P + 0.02e5;
const RESEAT = BOILER_P - 0.35e5;
/** delivery of the injectors, kg/s, and the warmth of what they deliver, J/kg */
const INJECTOR = 2.6;
const EXHAUST_INJECTOR = 2.2;
/** most that one man can shovel for long, kg/min: two tonnes an hour */
export const SHOVEL = 34;
const FEED_HEAT = 270e3;
const FEED_HEAT_EXHAUST = 390e3;
/** litres of water in a cylinder end that the piston cannot get past */
const LOCK = 0.72 * CLEARANCE * STROKE * AREA_FRONT * 1000;

/** One end of one cylinder. */
export interface CylEnd {
  /** steam in it, kg, and its internal energy, J */
  m: number;
  U: number;
  /** pressure, absolute, Pa */
  p: number;
  /** water lying in it, kg */
  water: number;
}

export interface CylState {
  front: CylEnd;
  back: CylEnd;
  /** temperature of the iron, °C */
  wall: number;
  /** valve, m forward of its middle */
  valve: number;
  /** indicator record of the last turn: absolute pressure in front of and behind the piston, by angle of this crank */
  trFront: Float32Array;
  trBack: Float32Array;
  /** work done in the turn being recorded, J, and the power it amounts to, W */
  work: number;
  power: number;
}

const newEnd = (): CylEnd => ({ m: 0.02, U: 5e4, p: ATM, water: 0 });

export class SteamSim implements EngineSim {
  readonly inputs: Record<string, number> = {};
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;

  // ── motion ──
  /** angle of the right-hand crank, rad, 0 with the pin in front, growing as the engine runs forward */
  theta = 0.6;
  /** speed at the tread of the driving wheels, and of the rollers (the "train"), m/s */
  wheelV = 0;
  v = 0;
  slipping = false;
  /** distance run, m */
  distance = 0;
  /** pull at the rim, N: at this moment, and over a turn */
  effort = 0;
  effortMean = 0;
  /** pull on the train behind the tender, N */
  drawbar = 0;
  /** position of the die, 1 full forward .. -1 full reverse */
  die = 0;

  // ── steam ──
  readonly cyl: CylState[] = Array.from({ length: N_CYL }, () => ({
    front: newEnd(),
    back: newEnd(),
    wall: 15,
    valve: 0,
    trFront: new Float32Array(BINS).fill(ATM),
    trBack: new Float32Array(BINS).fill(ATM),
    work: 0,
    power: 0,
  }));
  chest: CylEnd = newEnd();
  exhaust: CylEnd = newEnd();
  /** kg/s: into the engine, out of the blast pipe */
  steamFlow = 0;
  blastFlow = 0;
  /** pull of the exhaust on the smokebox gas, N, smoothed over the beats */
  private jet = 0;
  steamTemp = 180;

  // ── boiler ──
  /** absolute, Pa; water, kg; stored heat, J */
  boilerP = 9.5e5;
  water = 7700;
  private heat = 0;
  /** height of the water in the glass, 0..1 (may lie outside) */
  level = 0.5;
  feed = 0;
  popped = 0;
  priming = 0;
  plugGone = false;

  // ── fire ──
  /** burning coal on the grate, kg; gas still to come out of coal just thrown on, kg; ash, kg */
  coal = 210;
  green = 0;
  ash = 60;
  bedT = 640;
  /** temperature of the gas in the firebox, entering the tubes, in the smokebox, °C */
  flameT = 500;
  tubeT = 400;
  smokeboxT = 180;
  draught = 0;
  /** kg/s: air through the grate, through the door; coal burned; coal thrown on */
  airGrate = 0;
  airDoor = 0;
  /** air that the glowing coal leaves over for the gas, kg/s */
  private spareAir = 0;
  burn = 0;
  firing = 0;
  gasFlow = 0;
  smoke = 0;
  /** W: heat in the coal burned, taken up by the boiler, by the superheater */
  heatFire = 0;
  heatBoiler = 0;
  heatSuper = 0;
  /** W lost: unburned (sparks and smoke), up the chimney */
  heatUnburnt = 0;
  heatChimney = 0;
  blowback = 0;
  private blowTimer = 0;

  // ── the fireman ──
  autoFiring = 0;
  autoInjector = 0;
  autoExhaust = 0;
  autoDoor = 0;
  /** share of the damper opening asked for that he leaves open */
  autoDamper = 1;

  // ── wear and warnings ──
  bigEndT = 25;
  damage = 0;
  private hammerTime = -99;
  whistle = 0;
  coalUsed = 0;
  waterUsed = 0;
  running = false;
  private wasRunning = false;
  private turnTime = 0;
  private steamAvg = 0;
  private burnAvg = 0;
  private powerAvg = 0;

  private events: SimEvent[] = [];
  private msgTimes = new Map<string, number>();
  private rng = makeRng(4472);
  private exhaustOpen = new Array<boolean>(N_CYL * 2).fill(false);

  constructor() {
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.reset();
  }

  // ───────────────────────────── public API ─────────────────────────────

  setInput(id: string, value: number): void {
    if (id in this.inputs) this.inputs[id] = value;
  }

  trigger(id: string): void {
    if (id === 'whistle') {
      if (this.boilerP > 1.6 * ATM) {
        if (this.whistle <= 0) this.events.push({ kind: 'whistle', t: this.time });
        this.whistle = 1.6;
      } else this.msg('info', 'Not enough steam to sound the whistle.', 'whistle');
    } else if (id === 'clean') {
      if (Math.abs(this.v) > 1) this.msg('warn', 'The fire can only be cleaned standing still.', 'clean');
      else {
        this.ash = 15;
        this.coal *= 0.8;
        this.msg('good', 'Clinker broken up and ash raked out: air comes through the grate again.', 'clean');
      }
    }
  }

  setFault(id: string, active: boolean): void {
    if (!(id in this.faults)) return;
    this.faults[id] = active;
    if (id === 'clinker' && active) this.ash = Math.max(this.ash, 330);
    if (id === 'clinker' && !active) this.ash = Math.min(this.ash, 60);
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  reset(): void {
    Object.assign(this.inputs, INPUT_DEFAULTS);
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.time = 0;
    this.theta = 0.6;
    this.wheelV = this.v = this.distance = this.effort = this.effortMean = this.drawbar = this.die = 0;
    this.slipping = false;
    for (const [i, c] of this.cyl.entries()) {
      // every piston stands somewhere else: each end is filled as far as its piston leaves it open
      const t = travelAt(this.theta + PHASE[i], i === 1 ? ROD_INSIDE : ROD);
      this.fill(c.front, volFront(t), ATM, 2.6e6);
      this.fill(c.back, volBack(t), ATM, 2.6e6);
      c.front.water = c.back.water = 0;
      c.wall = 55;
      c.valve = c.work = c.power = 0;
      c.trFront.fill(ATM);
      c.trBack.fill(ATM);
    }
    this.fill(this.chest, V_CHEST, ATM, 2.7e6);
    this.fill(this.exhaust, V_EXHAUST, ATM, 2.7e6);
    this.steamFlow = this.blastFlow = this.jet = 0;
    this.steamTemp = 178;
    this.boilerP = 8.5e5 + ATM;
    this.water = 7750;
    this.heat = this.heatAt(this.boilerP);
    this.feed = this.popped = this.priming = 0;
    this.plugGone = false;
    this.coal = 210;
    this.green = 0;
    this.ash = 45;
    this.bedT = 640;
    this.flameT = 420;
    this.tubeT = 330;
    this.smokeboxT = 185;
    this.draught = this.airGrate = this.airDoor = this.spareAir = this.burn = this.firing = this.gasFlow = this.smoke = 0;
    this.heatFire = this.heatBoiler = this.heatSuper = this.heatUnburnt = this.heatChimney = 0;
    this.blowback = this.blowTimer = 0;
    this.autoFiring = this.autoInjector = this.autoExhaust = this.autoDoor = 0;
    this.autoDamper = 1;
    this.bigEndT = 25;
    this.damage = 0;
    this.hammerTime = -99;
    this.whistle = this.coalUsed = this.waterUsed = 0;
    this.running = this.wasRunning = false;
    this.turnTime = this.steamAvg = this.burnAvg = this.powerAvg = 0;
    this.events = [];
    this.msgTimes.clear();
    this.exhaustOpen.fill(false);
    this.updateLevel();
    this.publish();
  }

  /** One twelfth of a turn, for looking at the valves. */
  advanceFine(): void {
    const w = Math.max(0.2, Math.abs(this.wheelV) / WHEEL_R);
    this.step(Math.min(0.05, (5 * DEG) / w));
  }

  step(dt: number): void {
    if (!(dt > 0)) return;
    this.controls(dt);
    this.fire(dt);
    // the engine in small steps: never more than a degree and a bit of crank
    let left = dt;
    let drawn = 0;
    let blast = 0;
    let push = 0;
    let force = 0;
    while (left > 1e-9) {
      const w = Math.abs(this.wheelV) / WHEEL_R;
      const h = Math.min(left, 0.004, w > 0 ? (1.3 * DEG) / w : 1);
      left -= h;
      this.time += h;
      drawn += this.steamStep(h) * h;
      blast += this.blastFlow * h;
      push += this.jet * h;
      force += this.effort * h;
      this.move(h);
    }
    this.steamFlow = approach(this.steamFlow, drawn / dt, dt, 0.25);
    this.jetMean = approach(this.jetMean, push / dt, dt, 0.35);
    this.effortMean = approach(this.effortMean, force / dt, dt, Math.min(2, Math.max(0.1, 3 / (0.3 + Math.abs(this.wheelV)))));
    this.boil(dt, drawn / dt);
    this.wear(dt);
    this.watch(dt);
    this.publish();
  }

  private jetMean = 0;

  // ───────────────────────────── driver and fireman ─────────────────────────────

  private controls(dt: number): void {
    const inp = this.inputs;
    // the reversing screw takes a few seconds from one end to the other
    this.die = slew(this.die, dieFor(clamp(inp.cutoff, -0.66, 0.66)), dt * 0.45);
    this.whistle = Math.max(0, this.whistle - dt);

    const warm = Math.max(1, inp.warmup);
    if (inp.fireman > 0.5) {
      // little and often: keep the bed at its thickness, a little more when the pressure sags, less when it is about to blow off
      const p = this.boilerP - ATM;
      const short = clamp((BOILER_P - 0.4e5 - p) / 1.2e5, -1, 1);
      const want = GOOD_FIRE + 110 * short + 90 * clamp01(this.burn / 0.45);
      const need = this.draught < 25 ? 0 : (this.burn + (want - this.coal - this.green) / 200) * 60;
      // but never more than there is air to burn the gas of
      const rate = Math.min(need, (60 * 1.1 * this.spareAir) / (GAS_SHARE * AIR_PER_GAS));
      // and he watches the chimney: a grey haze is right, black means that he is throwing gas away
      const black = clamp01((this.smoke - 0.12) / 0.45);
      this.autoFiring = approach(this.autoFiring, clamp(rate, 0, SHOVEL) * (1 - 0.5 * black), dt * warm, 25);
      // he lets less air in under the fire when the boiler has all it can hold
      const full = this.popped > 0 || (p > BOILER_P - 0.1e5 && this.steamFlow < 1);
      this.autoDamper = approach(this.autoDamper, full ? 0.12 : 1, dt * warm, full ? 20 : 40);
      // the door a hand's breadth open while fresh coal gives off its gas
      this.autoDoor = approach(this.autoDoor, (0.34 * clamp01(this.green / 9) + 0.6 * black) * clamp01(this.draught / 80), dt * warm, 12);
      // water: the exhaust injector whenever there is exhaust to work it, the other when that is not enough or the safety valves are about to lift
      const target = this.steamFlow > 0.5 ? 0.62 : 0.72;
      if (this.level < target - 0.06 && this.steamAvg > 0.6) this.autoExhaust = 1;
      if (this.level > target + 0.05 || this.steamAvg < 0.4) this.autoExhaust = 0;
      const low = p > 0.75 * BOILER_P ? 0.42 : 0.25;
      if (this.level < low || (p > BOILER_P - 0.12e5 && this.level < 0.8)) this.autoInjector = 1;
      if (this.level > 0.86 || (this.level > low + 0.12 && p < BOILER_P - 0.6e5)) this.autoInjector = 0;
    } else {
      this.autoFiring = this.autoInjector = this.autoExhaust = this.autoDoor = 0;
      this.autoDamper = 1;
    }
  }

  /** How far the ashpan dampers stand open. */
  get damper(): number {
    return clamp01(this.inputs.damper) * this.autoDamper;
  }

  /** How far the fire hole door stands open, by the operator's hand or the fireman's. */
  get door(): number {
    return Math.max(clamp01(this.inputs.door), this.autoDoor);
  }

  /** Coal going on the fire, kg/s of the boiler's own time. */
  private get coalRate(): number {
    const auto = this.inputs.fireman > 0.5;
    return (auto ? this.autoFiring : this.inputs.firing) / 60;
  }
  get injectorOn(): boolean {
    return (this.inputs.fireman > 0.5 ? this.autoInjector : this.inputs.injector) > 0.5;
  }
  get exhaustInjectorOn(): boolean {
    return (this.inputs.fireman > 0.5 ? this.autoExhaust : this.inputs.exhaustInjector) > 0.5;
  }

  // ───────────────────────────── fire ─────────────────────────────

  private fire(dt: number): void {
    const inp = this.inputs;
    const clock = dt * Math.max(1, inp.warmup);
    const tAir = inp.oat;
    const p = this.boilerP - ATM;

    // ── draught: the exhaust, the blower, and a little from the height of the hot chimney ──
    const leak = this.faults.airLeak ? 0.42 : 1;
    const blower = clamp01(inp.blower) * clamp01(p / 9e5);
    const natural = 14 * clamp01((this.smokeboxT - tAir) / 250);
    const pull = (this.jetMean * BLAST_PULL + BLOWER_PULL * blower) * leak + natural;
    this.draught = approach(this.draught, pull, dt, 0.12);

    // ── air: up through the grate and the fire, and over it through the fire hole ──
    const bed = this.coal + 0.6 * this.green;
    const thick = bed / GOOD_FIRE;
    const ashed = 1 / (1 + Math.pow(this.ash / 260, 2));
    const kGrate = (K_GRATE * (0.04 + 0.96 * this.damper) * ashed) / Math.sqrt(0.45 + 0.55 * thick);
    const kDoor = 0.004 + K_DOOR * this.door;
    const kIn = kGrate + kDoor;
    const kTubes = K_TUBES * (this.faults.tubes ? 0.6 : 1);
    const gas = Math.sqrt(Math.max(0, this.draught)) / Math.sqrt(1 / (kTubes * kTubes) + 1 / (kIn * kIn));
    this.airGrate = (gas * kGrate) / kIn;
    this.airDoor = (gas * kDoor) / kIn;

    // ── burning: how much of the air finds coal depends on the thickness of the bed ──
    const alight = smoothstep(330, 720, this.bedT) * (this.plugGone ? 0.05 : 1);
    const excess = 1.22 + 1.6 * Math.max(0, 1 - thick) ** 1.5 - 0.3 * clamp01(thick - 1.35);
    const coke = Math.min((this.airGrate * alight) / (AIR_PER_COAL * excess), (this.coal * alight) / 240);
    const gassing = (this.green / 55) * alight;
    const spare = (this.spareAir = this.airDoor + Math.max(0, this.airGrate - coke * AIR_PER_COAL));
    const burnt = gassing > 1e-5 ? clamp01(spare / (gassing * AIR_PER_GAS)) * smoothstep(250, 650, this.flameT) : 1;
    // hard draught lifts small coal off the grate and out of the chimney
    const sparks = 0.24 * smoothstep(1.6, 8.5, this.airGrate);
    const heat = coke * COKE_HEAT * (1 - sparks) + gassing * burnt * GAS_HEAT;
    this.burn = coke + gassing;
    this.heatFire = this.burn * COAL_HEAT;
    this.heatUnburnt = coke * COKE_HEAT * sparks + gassing * (1 - burnt) * GAS_HEAT;
    this.gasFlow = this.airGrate + this.airDoor + this.burn;
    this.smoke = approach(this.smoke, clamp01((gassing * (1 - burnt)) / 0.045 + 0.06 * clamp01(gassing / 0.1)), dt, 0.6);

    // ── heat: glow of the fire on the firebox, then the tubes ──
    const water = satT(this.boilerP);
    const mg = Math.max(0.03, this.gasFlow);
    const cp = 1190;
    const tFlame = Math.min(1900, tAir + heat / (mg * cp));
    let te = clamp(this.tubeT, tAir, 1700);
    const A = 0.68 * SIGMA * 20;
    const wallK4 = Math.pow(water + K, 4);
    for (let i = 0; i < 4; i++) {
      const y = mg * cp * (tFlame - te) - A * (Math.pow(te + K, 4) - wallK4);
      te = clamp(te + y / (mg * cp + 4 * A * Math.pow(te + K, 3)), tAir, 1800);
    }
    const settle = 6;
    this.flameT = approach(this.flameT, 0.45 * tFlame + 0.55 * te, clock, settle);
    this.tubeT = approach(this.tubeT, te, clock, settle);
    const ntu = 1.95 * Math.pow(5.5 / mg, 0.2) * (this.faults.tubes ? 0.62 : 1);
    const pass = 1 - Math.exp(-Math.min(6, ntu));
    const out = this.tubeT - (this.tubeT - water) * pass;
    this.smokeboxT = approach(this.smokeboxT, out, clock, 12);
    const radiant = mg * cp * (tFlame - te);
    const tubes = mg * cp * (this.tubeT - out);
    // the elements stand in the biggest tubes and take their share before the water does
    const share = 0.146;
    const sat = satT(Math.max(this.chest.p, 1.2 * ATM));
    const target = sat + Math.max(0, this.tubeT - sat) * share * smoothstep(0.02, 0.5, this.steamAvg + 0.05);
    this.steamTemp = approach(this.steamTemp, target, clock, 45);
    this.heatSuper = this.steamFlow * Math.max(0, steamH(this.chest.p, this.steamTemp) - dryH(this.boilerP));
    this.heatBoiler = radiant + tubes - this.heatSuper - 9e3 * (water - tAir) * 0.12;
    this.heatChimney = Math.max(0, mg * cp * (out - tAir));

    // ── the bed ──
    const thrown = this.coalRate;
    this.firing = thrown;
    this.green = Math.max(0, this.green + (thrown * GAS_SHARE - gassing) * clock);
    this.coal = Math.max(0, this.coal + (thrown * (1 - GAS_SHARE) - coke) * clock);
    this.ash += this.burn * 0.055 * clock * (this.faults.clinker ? 3 : 1);
    this.coalUsed += thrown * clock;
    // fresh coal chills the bed, air makes it glow
    const glow = 560 + 900 * clamp01(Math.pow(this.airGrate / 4.5, 0.42)) * clamp01(this.coal / 120);
    const chill = clamp01(this.green / Math.max(60, this.coal)) * 480;
    const bedTarget = this.coal < 8 ? tAir + 100 : Math.max(tAir, glow - chill);
    this.bedT = approach(this.bedT, this.plugGone ? 90 : bedTarget, clock, bedTarget > this.bedT ? 50 : 260);

    // ── blow-back: a fire that is burning hard and has lost its draught comes out of the door ──
    const danger = this.draught < 48 && this.flameT > 900 && this.door > 0.08 && Math.abs(this.v) > 3;
    this.blowTimer = danger ? this.blowTimer + dt : 0;
    if (this.blowTimer > 1.2 && this.blowback <= 0) {
      this.blowback = 1;
      this.events.push({ kind: 'blowback', t: this.time });
      this.msg('alert', 'Blow-back: no exhaust and no blower to draw the fire, and flames burst out of the fire hole into the cab. Open the blower before shutting the regulator.', 'blowback');
    }
    this.blowback = danger && this.blowback > 0 ? 1 : Math.max(0, this.blowback - dt * 0.8);
  }

  // ───────────────────────────── boiler ─────────────────────────────

  /** Heat stored in boiler, water and steam at a pressure, J, with the water it now holds. */
  private heatAt(p: number): number {
    const T = satT(p);
    const vw = this.water * this.waterV(T);
    const ms = Math.max(0, BOILER_VOLUME - vw) / dryV(p);
    return this.water * waterH(p) + ms * (dryH(p) - p * dryV(p)) + BOILER_METAL * T;
  }
  /** Volume of a kilogram of hot water, m3. */
  private waterV(T: number): number {
    return 0.001 * (1 + 2.1e-4 * (T - 15) + 3.0e-6 * (T - 15) ** 2);
  }

  private updateLevel(): void {
    const swell = 1 + 0.011 * Math.min(4, this.steamAvg) + 0.006 * this.popped;
    const vol = this.water * this.waterV(satT(this.boilerP)) * swell;
    this.level = (vol - GLASS_LOW) / (GLASS_HIGH - GLASS_LOW);
  }

  private boil(dt: number, drawn: number): void {
    const clock = dt * Math.max(1, this.inputs.warmup);
    const p = this.boilerP - ATM;

    // ── injectors: steam from the boiler, or from the exhaust, throws the feed water in against its own pressure ──
    let feed = 0;
    let feedHeat = 0;
    let used = 0;
    if (this.injectorOn) {
      if (this.faults.injector) this.msg('warn', 'The live steam injector will not pick up: it blows steam from its overflow and delivers nothing.', 'injector', 40);
      else if (p > 2.5e5) {
        const q = INJECTOR * clamp01(0.45 + p / (2 * BOILER_P));
        feed += q;
        feedHeat += q * FEED_HEAT;
        used += q * 0.085;
      }
    }
    if (this.exhaustInjectorOn) {
      if (this.steamAvg > 0.35) {
        const q = EXHAUST_INJECTOR * clamp01(0.55 + this.steamAvg / 5);
        feed += q;
        feedHeat += q * FEED_HEAT_EXHAUST;
      } else if (this.inputs.fireman < 0.5) this.msg('info', 'The exhaust steam injector has no exhaust to work on: use the live steam injector.', 'exinj', 30);
    }
    this.feed = feed;

    // ── safety valves ──
    const pop = this.faults.safetyValve ? BOILER_P - 3.2e5 : POP;
    const seat = this.faults.safetyValve ? BOILER_P - 4.0e5 : RESEAT;
    if (p > pop && this.popped === 0) {
      this.popped = 0.35;
      this.events.push({ kind: 'pop', t: this.time });
      this.msg('info', this.faults.safetyValve ? 'A safety valve lifts well below the working pressure.' : 'Blowing off: the safety valves have lifted at 220 psi. The boiler makes more steam than the engine takes.', 'pop', 90);
    }
    if (this.popped > 0) this.popped = p < seat ? 0 : clamp01(0.35 + (p - pop) / 0.35e5);
    const blown = 3.2 * this.popped + 0.11 * clamp01(this.inputs.blower) * clamp01(p / 9e5) + (this.whistle > 0 ? 0.25 : 0) + (this.plugGone ? 1.6 * clamp01(p / 8e5) : 0);

    // ── heat and water balance ──
    const hg = dryH(this.boilerP);
    const wetOut = drawn * this.priming * 0.5;
    const out = drawn + blown + used;
    this.heat += (this.heatBoiler + feedHeat - out * hg - wetOut * waterH(this.boilerP)) * clock;
    this.water = Math.max(500, this.water + (feed - out - wetOut) * clock);
    this.waterUsed += feed * clock;
    // the pressure that goes with the heat: a few steps from where it was
    let q = this.boilerP;
    for (let i = 0; i < 4; i++) {
      const dp = q * 0.01;
      const y = this.heatAt(q) - this.heat;
      const s = (this.heatAt(q + dp) - this.heatAt(q)) / dp;
      q = clamp(q - y / s, 0.4 * ATM, 24e5);
    }
    this.boilerP = Math.max(ATM, q);
    this.updateLevel();

    // ── too high: water goes over with the steam; too low: the top of the firebox comes dry ──
    const over = smoothstep(this.faults.foaming ? 0.55 : 0.98, this.faults.foaming ? 0.85 : 1.2, this.level) * clamp01(this.steamAvg / 1.2);
    this.priming = approach(this.priming, over, dt, 0.8);
    if (this.priming > 0.25) this.msg('alert', 'Priming: water is carried over with the steam. Shut the regulator a little and open the cylinder cocks before it knocks a cylinder cover off.', 'prime', 25);
    const dry = this.level * (GLASS_HIGH - GLASS_LOW) + GLASS_LOW < CROWN_DRY;
    if (!this.plugGone && dry && this.flameT > 500) {
      this.plugGone = true;
      this.events.push({ kind: 'plug', t: this.time });
      this.msg('alert', 'The top of the firebox has come dry and its fusible plugs have melted: steam and water put out the fire, before the copper softens and the boiler fails. The locomotive is finished for today (Reset).', 'plug');
    }
  }

  // ───────────────────────────── steam in the engine ─────────────────────────────

  private fill(e: CylEnd, V: number, p: number, h: number): void {
    const v = steamV(p, h);
    e.p = p;
    e.m = V / v;
    e.U = e.m * (h - p * v);
  }

  /** Let steam from `a` (volume Va) through an opening into `b`, or into the open air when `b` is null; kg/s. */
  private pass(a: CylEnd, Va: number, b: CylEnd | null, area: number, h: number, back = ATM): number {
    const pb = b ? b.p : back;
    if (area <= 0 || a.p <= pb || a.m < 1e-6) return 0;
    const v = Va / a.m;
    let dm = steamFlow(area, a.p, v, pb) * h;
    // in one small step no more than brings the two level
    const ca = a.m / a.p / 1.3;
    const cb = b ? b.m / b.p / 1.3 : 1e9;
    dm = Math.min(dm, (0.7 * (a.p - pb)) / (1 / ca + 1 / cb), 0.5 * a.m);
    const enthalpy = a.U / a.m + a.p * v;
    a.m -= dm;
    a.U -= dm * enthalpy;
    if (b) {
      b.m += dm;
      b.U += dm * enthalpy;
    }
    return dm / h;
  }

  /** One small step of the steam's way from the regulator to the blast pipe. Returns the steam taken from the boiler, kg/s. */
  private steamStep(h: number): number {
    const inp = this.inputs;
    const chest = this.chest;
    const ex = this.exhaust;

    // ── regulator and superheater ──
    const open = clamp01(inp.regulator);
    const area = REGULATOR_AREA * (open < 0.02 ? 0 : Math.pow(open, 1.7));
    let drawn = 0;
    if (area > 0 && this.boilerP > chest.p) {
      const vb = dryV(this.boilerP);
      const cc = chest.m / chest.p / 1.3;
      const dm = Math.min(steamFlow(area, this.boilerP, vb, chest.p) * h, 0.7 * (this.boilerP - chest.p) * cc);
      const hot = steamH(chest.p, this.steamTemp);
      const hIn = hot + (waterH(this.boilerP) - hot) * 0.42 * this.priming;
      chest.m += dm;
      chest.U += dm * hIn;
      drawn = dm / h;
    }
    // coasting: snifting valves let air into the pipes rather than have the pistons pull a vacuum
    if (chest.p < ATM) {
      const hAir = dryH(ATM);
      const dm = ((ATM - chest.p) * V_CHEST) / (ATM * dryV(ATM)) * 0.6;
      chest.m += dm;
      chest.U += dm * hAir;
    }
    chest.p = pressureOf(V_CHEST / chest.m, chest.U / chest.m, chest.p);

    // ── cylinders ──
    const die = this.die;
    const th = this.theta;
    const vR = valveAt(th + PHASE[0], die);
    const vL = valveAt(th + PHASE[2], die);
    const cocks = inp.cocks > 0.5 && !this.faults.cocksStuck ? COCK_AREA : 0;
    const dTheta = (this.wheelV / WHEEL_R) * h;
    let torque = 0;
    for (let i = 0; i < N_CYL; i++) {
      const c = this.cyl[i];
      const a = th + PHASE[i];
      const rod = i === 1 ? ROD_INSIDE : ROD;
      let x = i === 0 ? vR : i === 2 ? vL : -(vR + vL);
      if (i === 1) {
        // the levers bend and their pins have play: thrown to and fro, the inside valve overshoots, more so the faster it goes and the more they are worn
        const beat = Math.abs(this.wheelV) / WHEEL_R / 40;
        x *= 1 + (this.faults.conjugated ? 0.42 : 0.07) * beat * beat;
      }
      c.valve = x;
      const xc = crossheadAt(a, rod);
      const t = (CRANK + rod - xc) / STROKE;
      const sn = CRANK * Math.sin(a);
      const dx = -sn - (sn * CRANK * Math.cos(a)) / Math.sqrt(rod * rod - sn * sn);
      const vf = volFront(t) - c.front.water * 1e-3;
      const vb = volBack(t) - c.back.water * 1e-3;
      this.end(c, c.front, Math.max(1e-3, vf), x, cocks, h, i * 2, AREA_FRONT, AREA_FRONT * dx * -dTheta, i);
      this.end(c, c.back, Math.max(1e-3, vb), -x, cocks, h, i * 2 + 1, AREA_BACK, AREA_BACK * dx * dTheta, i);
      // steam in front pushes the piston back, which turns the wheel forward while dx is negative
      const force = c.front.p * AREA_FRONT - c.back.p * AREA_BACK - ATM * (AREA_FRONT - AREA_BACK);
      const tq = -force * dx;
      torque += tq;
      c.work += tq * dTheta;
      const bin = Math.floor(((((a / TAU) % 1) + 1) % 1) * BINS) % BINS;
      c.trFront[bin] = c.front.p;
      c.trBack[bin] = c.back.p;
      if (this.faults.valveRings && i === 0) this.pass(chest, V_CHEST, ex, 5.5e-4, h);
    }
    ex.p = pressureOf(V_EXHAUST / ex.m, ex.U / ex.m, ex.p);

    // ── blast pipe ──
    const before = V_EXHAUST / ex.m;
    const flow = this.pass(ex, V_EXHAUST, null, BLAST_AREA, h);
    if (ex.p < ATM) {
      const dm = ((ATM - ex.p) * V_EXHAUST) / (ATM * dryV(ATM)) * 0.5;
      ex.m += dm;
      ex.U += dm * dryH(ATM);
    }
    this.blastFlow = flow;
    this.jet = Math.min(4000, (flow * flow * before) / BLAST_AREA);
    this.effort = torque / WHEEL_R;
    return drawn;
  }

  /** One end of a cylinder over one small step. `x` is how far the valve has opened its port to live steam (beyond the lap) or, negative, to the exhaust. */
  private end(c: CylState, e: CylEnd, V: number, x: number, cocks: number, h: number, id: number, area: number, dV: number, cyl: number): void {
    const chest = this.chest;
    const ex = this.exhaust;
    // work done on or by the piston in this step, and the pressure of the new volume
    e.U -= e.p * dV;
    // never quite empty: rings, glands and valves let in a little air long before there is a vacuum
    const least = V / dryV(0.25e5);
    if (e.m < least) {
      e.U += (least - e.m) * 2.46e6;
      e.m = least;
    }
    e.U = clamp(e.U, 0.9e6 * e.m, 3.3e6 * e.m);
    e.p = pressureOf(V / e.m, e.U / e.m, e.p);
    const live = clamp(x - LAP, 0, PORT_WIDTH) * PORT_LENGTH;
    const out = clamp(-x - EXHAUST_LAP, 0, PORT_WIDTH) * PORT_LENGTH;
    if (live > 0) {
      this.pass(chest, V_CHEST, e, live, h);
      this.pass(e, V, chest, live, h);
    }
    if (out > 0) {
      if (!this.exhaustOpen[id]) {
        this.exhaustOpen[id] = true;
        const over = e.p - ex.p;
        if (over > 0.12e5) this.events.push({ kind: 'beat', t: this.time, cyl, p: over / 1e5 });
      }
      this.pass(e, V, ex, out, h);
      this.pass(ex, V_EXHAUST, e, out, h);
      // the rush of the exhaust takes some of the water with it, and the faster it runs the more of it goes as mist
      e.water = Math.max(0, e.water - e.water * h * (0.25 * clamp01((e.p - ATM) / 1e5) + 1.4 * clamp01((Math.abs(this.wheelV) - 7) / 7)));
    } else this.exhaustOpen[id] = false;
    if (cocks > 0) {
      this.pass(e, V, null, cocks * (e.water > 0.05 ? 0.35 : 1), h);
      if (e.p < ATM) {
        const dm = Math.min(cocks * 90 * h, (0.6 * (ATM - e.p) * V) / (ATM * dryV(ATM)));
        e.m += dm;
        e.U += dm * dryH(ATM);
      }
      if (e.p > ATM) e.water = Math.max(0, e.water - 1.5 * Math.sqrt((e.p - ATM) / 1e5) * h);
    }

    // ── steam and iron ──
    const Ts = satT(e.p);
    const wetted = 2 * area + (Math.PI * BORE * V) / AREA_FRONT;
    const dry = e.m > 0 ? V / e.m - dryV(e.p) : 0;
    let q: number; // W into the iron
    if (c.wall < Ts) {
      // steam condenses on cold iron, and leaves water behind
      // (at the pressure of the open air it is mostly air, which does not)
      q = 9000 * wetted * (Ts - c.wall) * clamp01((e.p - 1.02e5) / 0.3e5);
      const latent = dryH(e.p) - waterH(e.p);
      let dm = Math.min((q * h) / latent, 0.2 * e.m);
      q = (dm * latent) / h;
      if (dry > 0) {
        // superheated steam gives up its extra heat first, and leaves water only on iron that is really cold
        q *= 0.2;
        dm *= 0.8 * smoothstep(8, 95, Ts - c.wall);
      }
      const hs = e.U / e.m + e.p * (V / e.m);
      e.m -= dm;
      e.U -= Math.min(0.3 * e.U, dm * hs);
      e.water += dm;
      if (dry > 0) e.U -= Math.min(0.1 * e.U, Math.max(0, q * h - dm * latent));
    } else {
      const T = dry > 0 ? steamT(e.p, e.U / e.m + (e.p * V) / e.m) : Ts;
      q = 160 * wetted * (T - c.wall);
      e.U -= q * h;
      // water on hot iron boils away again as the pressure falls
      if (e.water > 0 && c.wall > Ts + 1) {
        const latent = dryH(e.p) - waterH(e.p);
        const dm = Math.min(e.water, (2600 * wetted * (c.wall - Ts) * h) / latent);
        e.water -= dm;
        e.m += dm;
        e.U += dm * (dryH(e.p) - e.p * dryV(e.p));
        q -= (dm * latent) / h;
      }
    }
    // (the iron warms on the clock of the boiler, though not all of it: the first turns should still be wet ones)
    c.wall += (q * h * (1 + 0.35 * Math.max(0, this.inputs.warmup - 1))) / CYL_IRON;

    // ── water cannot be compressed ──
    if (this.priming > 0.05 && live > 0) e.water += this.priming * 0.9 * h;
    if (e.water > LOCK * 0.16 && Math.abs(this.wheelV) > 0.25 && V < 0.03 && this.time - this.hammerTime > 0.6) {
      this.hammerTime = this.time;
      const hard = clamp01(Math.abs(this.wheelV) / 6) * clamp01((3 * e.water) / LOCK);
      this.damage += 0.18 * hard;
      e.water *= 0.55;
      this.events.push({ kind: 'hammer', t: this.time, intensity: 0.4 + 0.6 * hard });
      this.msg('alert', 'Water in the cylinders: it cannot be squeezed out of the way, and lifts the relief valves with a bang. Open the cylinder cocks.', 'hammer', 15);
    }
  }

  // ───────────────────────────── wheels and train ─────────────────────────────

  private move(h: number): void {
    const inp = this.inputs;
    const V = this.v;
    const haste = Math.max(1, inp.haste);
    const train = Math.max(0, inp.train) * 1000;
    const loco = ENGINE_MASS + TENDER_MASS;
    // running resistance: bearings, flanges and air, of the engine with its tender and of the carriages behind
    const a = Math.abs(V);
    const resLoco = 3200 + 40 * a + 5.4 * a * a;
    const resTrain = (train / 1000) * (11 + 7 * Math.exp(-a / 0.8) + 0.22 * a + 0.021 * a * a);
    const slope = -((loco + train) * G * inp.grade) / 1000;
    const brake = clamp01(inp.brake) * (loco + train) * 0.75;
    const drag = resLoco + resTrain + brake;
    // friction of pistons, valves and rods, at the rim
    const own = 2600 + 0.022 * Math.abs(this.effortMean) + 60 * a + (this.faults.bigEnd ? 2500 : 0) + this.damage * 9000;
    const M = ((loco + train) * 1.05) / haste;
    const grip = this.grip();
    const F = this.effort;

    if (!this.slipping) {
      // wheels and rollers turn together
      const drive = F + slope;
      const hold = drag + own;
      if (a < 0.004 && Math.abs(drive) <= hold) {
        this.v = this.wheelV = 0;
        this.contact = F;
        // even standing still, the wheels can be spun under a train that will not move
        if (Math.abs(F) - own > grip.stick) this.slipping = true;
      } else {
        const dir = a > 0.004 ? Math.sign(V) : Math.sign(drive);
        const acc = (drive - dir * hold) / (M + WHEEL_MASS);
        const passed = F - dir * own - WHEEL_MASS * acc;
        this.contact = passed;
        if (Math.abs(passed) > grip.stick) {
          this.slipping = true;
        } else {
          let nv = V + acc * h;
          if (V !== 0 && Math.sign(nv) !== Math.sign(V) && Math.abs(drive) <= hold) nv = 0;
          this.v = this.wheelV = nv;
        }
      }
    } else {
      const s = this.wheelV - V;
      const dir = s !== 0 ? Math.sign(s) : Math.sign(F);
      const rub = grip.slide(Math.abs(s));
      this.contact = dir * rub;
      const spin = Math.sign(this.wheelV) || dir;
      const nw = this.wheelV + ((F - spin * own - dir * rub) / WHEEL_MASS) * h;
      const tdir = a > 0.004 ? Math.sign(V) : Math.sign(dir * rub + slope);
      let acc = (dir * rub + slope - tdir * drag) / M;
      if (a <= 0.004 && Math.abs(dir * rub + slope) <= drag) acc = 0;
      this.v = V + acc * h;
      if (a > 0.004 && Math.sign(this.v) !== Math.sign(V) && Math.abs(dir * rub + slope) <= drag) this.v = 0;
      this.wheelV = nw;
      const now = nw - this.v;
      if (Math.sign(now) !== dir || Math.abs(now) < 0.02) {
        this.slipping = false;
        this.wheelV = this.v;
      }
    }
    this.theta += (this.wheelV / WHEEL_R) * h;
    this.distance += this.v * h;
    let pull = this.contact - Math.sign(V) * resLoco + (slope * loco) / (loco + train) - ((loco / haste) * (this.v - V)) / h;
    if (this.v === 0 && V === 0) {
      // standing, the engine's own brakes and bearings take the first of it, and only what is left reaches the train
      const kept = own + resLoco + (brake * loco) / (loco + train);
      pull = Math.sign(pull) * Math.max(0, Math.abs(pull) - kept);
    }
    this.drawbar = approach(this.drawbar, pull, h, 0.5);
    // work of each turn, cylinder by cylinder
    this.turnTime += h;
    const turned = Math.abs(this.theta - this.turnStart);
    if (turned >= TAU || this.turnTime > 3) {
      for (const c of this.cyl) {
        c.power = c.work / this.turnTime;
        c.work = 0;
      }
      this.turnStart = this.theta;
      this.turnTime = 0;
    }
  }

  private contact = 0;
  private turnStart = 0.6;

  /** What the wheels can pass to the rail before they let go, and what they still pass when sliding, N. */
  private grip(): { stick: number; slide: (s: number) => number } {
    const inp = this.inputs;
    const sand = inp.sand > 0.5 ? 1 : 0;
    const mu = 0.255 * inp.rail + sand * (0.05 + 0.15 * (1 - inp.rail));
    const N = ADHESIVE_MASS * G;
    const fast = 1 / (1 + Math.abs(this.v) / 90);
    return { stick: mu * N * fast, slide: (s) => mu * N * fast * (0.45 + 0.4 / (1 + s / 1.2)) };
  }

  // ───────────────────────────── bearings, messages, figures ─────────────────────────────

  private wear(dt: number): void {
    const clock = dt * Math.max(1, this.inputs.warmup);
    const a = Math.abs(this.wheelV);
    // the inside big end is hidden between the frames and carries the most
    const load = clamp01(Math.abs(this.cyl[1].power) / 700e3);
    let hot = this.inputs.oat + 1.05 * a + 16 * load;
    if (this.faults.conjugated) hot += 1.1 * a * load;
    if (this.faults.bigEnd) hot += 7.5 * a;
    this.bigEndT = approach(this.bigEndT, hot, clock, 420);
    if (this.bigEndT > 105) this.msg('alert', 'The inside big end is running hot: the smell of burning oil comes back along the boiler. Shut off steam before the metal runs out of it.', 'bigend', 40);
    if (this.bigEndT > 185) this.damage += dt * 0.02;
    if (a > SPEED_LIMIT * 1.25) {
      this.damage += dt * 0.05 * (a / SPEED_LIMIT - 1.1);
      this.msg('alert', 'The wheels are racing far beyond their limit: the rods are flogging themselves to pieces. Shut the regulator!', 'race', 10);
    }
    if (this.damage > 0.3) this.msg('alert', 'Something is bent: the engine clanks at every turn and drags on the wheels.', 'bent', 60);
    if (a > SPEED_LIMIT * 1.04) this.msg('warn', 'Over a hundred miles an hour. The A3s reached 108, but only downhill, once.', 'fast', 60);
  }

  private watch(dt: number): void {
    const inp = this.inputs;
    const warm = Math.max(1, inp.warmup);
    this.steamAvg = approach(this.steamAvg, this.steamFlow, dt, 0.8);
    this.burnAvg = approach(this.burnAvg, this.burn, dt * warm, 40);
    let ihp = 0;
    for (const c of this.cyl) ihp += c.power;
    this.powerAvg = approach(this.powerAvg, ihp, dt, 1.2);
    const p = this.boilerP - ATM;

    if (this.slipping && Math.abs(this.wheelV - this.v) > 0.6) this.msg('warn', 'Slipping: the wheels have let go of the rail. Ease the regulator until they grip, then open it again, with sand.', 'slip', 12);
    if (inp.regulator > 0.05 && inp.brake > 0.3 && Math.abs(this.v) < 0.1 && this.chest.p > 3e5) this.msg('info', 'The brake is still on.', 'brake', 20);
    if (inp.regulator > 0.05 && Math.abs(inp.cutoff) < 0.03 && Math.abs(this.v) < 0.05) this.msg('info', 'The reverser stands in the middle: the valves hardly open. Wind it to full forward to start.', 'mid', 20);
    if (this.level < 0.12 && !this.plugGone) this.msg('alert', 'The water is almost out of the glass. Get an injector on, or the top of the firebox will come dry.', 'lowwater', 20);
    if (p < 0.55 * BOILER_P && inp.regulator > 0.3 && Math.abs(this.v) > 3) this.msg('warn', 'Short of steam: the engine takes more than the boiler makes. Shorten the cut-off and look at the fire.', 'lowsteam', 40);
    if (this.smoke > 0.75) this.msg('info', 'Black smoke: gas from the fresh coal is not finding enough air. Open the fire hole door a little, or fire less at a time.', 'smoke', 60);
    if (this.ash > 420) this.msg('warn', 'The grate is choking with ash and clinker. The fire needs cleaning.', 'ash', 90);

    this.running = Math.abs(this.v) > 0.5 && !this.plugGone;
    if (this.running && !this.wasRunning) this.msg('good', 'Under way.', 'start', 5);
    this.wasRunning = this.running;
    // a little unevenness of the fire, so that it does not look like a lamp
    this.flicker = approach(this.flicker, 0.85 + 0.3 * this.rng(), dt, 0.08);
  }

  /** 0.85..1.15, for the look of the fire */
  flicker = 1;

  private msg(level: MessageLevel, text: string, key: string, every = 8): void {
    const last = this.msgTimes.get(key);
    if (last !== undefined && this.time - last < every) return;
    this.msgTimes.set(key, this.time);
    this.events.push({ kind: 'message', level, text, key });
  }

  get speed(): number {
    return this.v;
  }
  /** rad/s of the driving wheels */
  get omega(): number {
    return this.wheelV / WHEEL_R;
  }
  /** power on the pistons, W */
  get indicated(): number {
    return this.powerAvg;
  }
  /** Share of a turn's crank angle for bin `b`, for the display. */
  static binAngle(b: number): number {
    return ((b + 0.5) * TAU) / BINS;
  }

  private publish(): void {
    const o = this.outputs;
    const inp = this.inputs;
    o.running = this.running ? 1 : 0;
    o.speed = Math.abs(this.v);
    o.velocity = this.v;
    o.wheelRpm = (Math.abs(this.omega) * 60) / TAU;
    o.slip = Math.abs(this.wheelV - this.v);
    o.slipping = this.slipping && o.slip > 0.4 ? 1 : 0;
    o.boilerP = this.boilerP - ATM;
    o.chestP = Math.max(0, this.chest.p - ATM);
    o.exhaustP = Math.max(0, this.exhaust.p - ATM);
    o.level = this.level;
    o.steamTemp = this.steamTemp;
    o.boilerTemp = satT(this.boilerP);
    o.fireTemp = this.flameT;
    o.bedTemp = this.bedT;
    o.smokeboxTemp = this.smokeboxT;
    o.draught = this.draught;
    o.door = this.door;
    o.damper = this.damper;
    o.coal = this.coal + this.green;
    o.firing = this.firing * 60;
    o.burn = this.burn;
    o.smoke = this.smoke;
    o.steam = this.steamFlow;
    o.feed = this.feed;
    o.popped = this.popped;
    o.priming = this.priming;
    o.plug = this.plugGone ? 1 : 0;
    o.die = this.die;
    o.cutoff = Math.sign(this.die) * cutoffAt(this.die);
    // a few hundred newtons do not overcome the glands: standing still, that is no pull
    o.effort = this.v === 0 && Math.abs(this.effortMean) < 1000 ? 0 : this.effortMean;
    o.drawbar = this.drawbar;
    o.power = this.powerAvg;
    o.powerR = this.cyl[0].power;
    o.powerM = this.cyl[1].power;
    o.powerL = this.cyl[2].power;
    o.drawbarPower = this.drawbar * this.v;
    // of the heat in the coal burned, what reaches the pistons
    const heat = this.burnAvg * COAL_HEAT;
    o.efficiency = heat > 5e5 && this.running ? clamp(this.powerAvg / heat, 0, 0.3) : 0;
    o.steamPerKwh = this.powerAvg > 5e4 ? (this.steamAvg * 3600) / (this.powerAvg / 1000) : 0;
    o.bigEnd = this.bigEndT;
    o.cocksOpen = inp.cocks > 0.5 && !this.faults.cocksStuck ? 1 : 0;
    let water = 0;
    for (const c of this.cyl) water += c.front.water + c.back.water;
    o.cylWater = water;
    o.cylTemp = (this.cyl[0].wall + this.cyl[1].wall + this.cyl[2].wall) / 3;
    o.injector = this.injectorOn && !this.faults.injector ? 1 : 0;
    o.exhaustInjector = this.exhaustInjectorOn && this.steamAvg > 0.35 ? 1 : 0;
    o.coalUsed = this.coalUsed;
    o.waterUsed = this.waterUsed;
    o.ash = this.ash;
    o.blowback = this.blowback;
    o.damage = this.damage;
    o.distance = this.distance;
    o.satP = satP(o.boilerTemp);
  }
}
