import { TAU, approach, clamp, clamp01, makeRng, slew, smoothstep } from '../../core/mathx';
import type { EngineSim, MessageLevel, SimEvent } from '../../core/types';
import { AC_HZ, firingAngle, powerFactor, windingAmps } from './circuit';
import { INPUT_DEFAULTS } from './inputs';
import {
  AUX,
  AXLE_LOAD,
  BLOCKS,
  BRAKE,
  BRUSHES,
  CAR_MASS,
  FIELD_MIN,
  G,
  GEAR_EFF,
  I_MAX,
  LINE_MAX_DC,
  LOW_AC,
  LOW_DC,
  L_CIRCUIT,
  MOTORS,
  P_MAX,
  RATED,
  RATIO,
  ROTATING,
  R_ARMATURE,
  R_FIELD,
  type Supply,
  TURNS,
  V_SECONDARY,
  WHEEL_R,
  WIRE_AC,
  WIRE_DC,
  fieldFor,
  flux,
  ironLoss,
  limitVolts,
  motorEffort,
  motorOmega,
  resistance,
} from './params';

/**
 * A TGV Sud-Est as its driver and its electricians meet it.
 *
 * The power car on the bench stands on rollers; what they brake it with is the
 * whole train: ten vehicles, 418 tonnes, twelve motors on six bogies. Each
 * bogie has a circuit of its own: a thyristor bridge (or chopper), a smoothing
 * coil and two series motors. The two bogies under the power car are followed
 * one by one, the other four as one that counts four times.
 *
 * The voltages and currents of the motors are integrated as mean values over
 * the wave of the supply, in steps of a few milliseconds; how the wave looks
 * in between is worked out from them when it is drawn (`circuit.ts`).
 *
 * To run up to 260 km/h takes a TGV some six minutes. `haste` lets the train
 * live faster than that: its speed, its distances, its temperatures and its
 * battery run on a clock of their own. Forces, currents and voltages are those
 * of life.
 */

export const FAULT_IDS = ['thyristor', 'cutout', 'blower', 'oilPump', 'brushes', 'grid', 'bounce', 'weakLine', 'leak', 'battery', 'drag'] as const;

const STEP = 0.004;
/** how quickly the control makes the current follow, s */
const TAU_CURRENT = 0.02;
/** wheels, gears and rotors of one bogie, as a mass at the rim, kg */
const BOGIE_INERTIA = 2300;
const BOGIE_LOAD = 2 * AXLE_LOAD * G;
/** retardation of a full brake application, m/s2, and what an emergency adds */
export const FULL_BRAKE = 0.75;
const EMERGENCY = 1.25;
/** heat that the brake discs of the coaches take for each degree, J/K */
const DISC_HEAT = 3.4e6;
/** seconds between the warning and a neutral section, and how long it is, s */
const NEUTRAL_WARNING = 8;
const NEUTRAL_LENGTH = 2.2;
/** rotor speed at which the overspeed relay opens the breaker, rad/s: 3700 rpm */
const RACE = 387;

/** One bogie: two motors with their bridge, coil and brake resistors. */
export interface Block {
  /** current in each of the two motors, A */
  amps: number;
  /** voltage across them, V (over the resistor when braking) */
  volts: number;
  /** share of the current in the field coils, and the current there, A */
  field: number;
  fieldAmps: number;
  /** most volts to be had at this moment */
  limit: number;
  /** current asked for, A */
  want: number;
  /** firing angle, rad; pulse length of the chopper, 0..1 */
  angle: number;
  duty: number;
  /** speed at the tread, m/s, and whether the wheels have let go */
  wheelV: number;
  slipping: boolean;
  /** 1, or less while the slip protection holds the current back */
  hold: number;
  /** force on the rail, N, positive forwards */
  force: number;
  motorT: number;
  gridT: number;
  gridOut: boolean;
}
const newBlock = (): Block => ({ amps: 0, volts: 0, field: 1, fieldAmps: 0, limit: 0, want: 0, angle: Math.PI, duty: 0, wheelV: 0, slipping: false, hold: 1, force: 0, motorT: 15, gridT: 15, gridOut: false });
/** how many bogies each block stands for */
export const WEIGHT = [1, 1, BLOCKS - 2];

export type Mode = 'off' | 'drive' | 'brake';

export class TgvSim implements EngineSim {
  readonly inputs: Record<string, number> = {};
  readonly outputs: Record<string, number> = {};
  readonly faults: Record<string, boolean> = {};
  time = 0;

  // ── motion ──
  /** angle of the wheels of each bogie of the car, rad, growing as the train runs forward */
  readonly theta = [0.3, 1.1];
  v = 0;
  /** in the time of the train, m */
  distance = 0;
  accel = 0;

  // ── from the wire to the motors ──
  readonly blocks: Block[] = [newBlock(), newBlock(), newBlock()];
  mode: Mode = 'off';
  /** height of the two pantographs, 0 folded .. 1 at the wire: for 25 kV, for 1500 V */
  readonly rise = [0, 0];
  contact = false;
  supply: Supply = 'ac';
  /** at the pantograph, V */
  lineV = 0;
  lineI = 0;
  linePower = 0;
  /** auxiliaries running */
  alive = false;
  auxOn = false;
  blower = 0;
  /** seconds to the neutral section (above zero), or how long it has been under the train (below) */
  neutral = Infinity;
  /** sparks: at the pantograph, at the brushes of the first motor, 0..1 */
  arc = 0;
  sparks = 0;

  // ── stores and heat ──
  air = 3.2;
  soc = 0.9;
  batteryV = 0;
  trafoT = 15;
  discT = 15;
  dragT = 15;
  /** force of the disc and tread brakes, N */
  friction = 0;
  electric = 0;
  emergency = false;
  energy = 0;
  gridEnergy = 0;

  /** what the driver's handle asks for, after the control has smoothed it */
  demand = 0;
  brakeAsk = 0;
  running = false;
  stopFrom = 0;
  stopDistance = 0;
  horn = 0;

  private switchTimer = 0;
  /** what the motors are to be used for next; while it differs from `mode` their current is taken down */
  private wanted: Mode = 'off';
  private locked = false;
  private lowTimer = 0;
  private gap = 0;
  private flash = 0;
  private compressing = false;
  private wasRunning = false;
  private stopping = false;
  private stopStart = 0;
  private notReady = 0;
  private events: SimEvent[] = [];
  private msgTimes = new Map<string, number>();
  private rng = makeRng(23031);

  constructor() {
    for (const f of FAULT_IDS) this.faults[f] = false;
    this.reset();
  }

  // ───────────────────────────── public API ─────────────────────────────

  setInput(id: string, value: number): void {
    if (!(id in this.inputs)) return;
    if (id === 'breaker' && value > 0.5 && this.inputs.breaker < 0.5) {
      this.closeBreaker();
      return;
    }
    if (id === 'breaker' && value < 0.5 && this.inputs.breaker > 0.5) this.openBreaker();
    if (id === 'reverser' && Math.abs(this.v) > 0.5 && value !== this.inputs.reverser && value !== 0) {
      this.msg('warn', 'The reverser is locked while the train moves.', 'reverser');
      return;
    }
    this.inputs[id] = value;
  }

  trigger(id: string): void {
    if (id === 'horn') {
      if (this.air > 2.5) {
        this.horn = 1.3;
        this.events.push({ kind: 'horn', t: this.time });
      } else this.msg('info', 'No air for the horn yet.', 'horn');
    } else if (id === 'emergency') {
      this.emergency = true;
      this.inputs.brake = 1;
      this.inputs.traction = 0;
      this.inputs.cruise = 0;
      this.msg('alert', 'Emergency brake: every brake on the train goes on at once.', 'emergency');
    } else if (id === 'neutral') {
      if (Math.abs(this.v) < 5) this.msg('info', 'The train has to be moving to run through a neutral section.', 'neutral');
      else if (this.neutral === Infinity) {
        this.neutral = NEUTRAL_WARNING;
        this.msg('warn', `Neutral section ahead: ${NEUTRAL_WARNING} seconds. Traction to zero, then open the main breaker.`, 'neutral');
      }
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
    this.time = 0;
    this.theta[0] = 0.3;
    this.theta[1] = 1.1;
    this.v = this.distance = this.accel = 0;
    for (const b of this.blocks) Object.assign(b, newBlock());
    this.mode = 'off';
    this.rise[0] = this.rise[1] = 0;
    this.contact = this.alive = this.auxOn = false;
    this.supply = 'ac';
    this.lineV = this.lineI = this.linePower = 0;
    this.blower = this.arc = this.sparks = 0;
    this.neutral = Infinity;
    this.air = 3.2;
    this.soc = 0.9;
    this.batteryV = 0;
    this.trafoT = this.discT = this.dragT = 15;
    this.friction = FULL_BRAKE * INPUT_DEFAULTS.mass * 1000;
    this.electric = this.energy = this.gridEnergy = 0;
    this.emergency = this.locked = this.compressing = false;
    this.demand = this.brakeAsk = 0;
    this.effort = this.pMotors = this.pConverters = 0;
    this.wanted = 'off';
    this.running = this.wasRunning = this.stopping = false;
    this.stopFrom = this.stopDistance = this.stopStart = 0;
    this.horn = this.switchTimer = this.lowTimer = this.gap = this.flash = this.notReady = 0;
    this.events = [];
    this.msgTimes.clear();
    this.publish();
  }

  /** A thirtieth of a wave of the 50 Hz supply, for watching the thyristors take turns. */
  advanceFine(): void {
    this.step(1 / AC_HZ / 30);
  }

  step(dt: number): void {
    if (!(dt > 0)) return;
    const n = Math.max(1, Math.ceil(dt / STEP));
    const h = dt / n;
    this.stores(dt);
    this.wire(dt);
    this.handles(dt);
    for (let k = 0; k < n; k++) {
      this.circuits(h);
      this.move(h);
      this.time += h;
    }
    this.draw();
    this.heat(dt);
    this.watch(dt);
    this.publish();
  }

  // ───────────────────────────── battery and air ─────────────────────────────

  private stores(dt: number): void {
    const inp = this.inputs;
    const clock = dt * Math.max(1, inp.haste);
    if (this.faults.battery) this.soc = approach(this.soc, 0.05, dt, 3);
    const charging = this.auxOn && !this.faults.battery;
    const excite = this.mode === 'brake' ? this.blocks.reduce((s, b, i) => s + WEIGHT[i] * 2 * b.fieldAmps * b.fieldAmps * R_FIELD, 0) : 0;
    const load = inp.battery > 0.5 ? 3000 + excite : 0;
    if (charging) this.soc = Math.min(1, this.soc + (clock * 9000) / 2.1e8);
    else this.soc = Math.max(0, this.soc - (clock * load) / 2.1e8);
    const rest = 49 + 25 * Math.sqrt(this.soc);
    this.batteryV = inp.battery > 0.5 ? (charging ? 79 : rest - load / 9000) : 0;
    const was = this.alive;
    this.alive = this.batteryV > 58;
    if (was && !this.alive && inp.breaker > 0.5) this.trip('Without the battery the main breaker cannot hold itself closed: it opens.', 'battery');
    if (inp.battery > 0.5 && !this.alive) this.msg('warn', 'The battery is flat: too little voltage to work the relays and valves.', 'flat', 30);

    // ── air: a small compressor on the battery is enough for a pantograph; the big one needs the wire ──
    const raising = inp.panto > 0 && this.alive;
    let flow = 0;
    if (raising && this.air < 5 && !this.auxOn) flow += 0.4;
    if (this.auxOn && this.air < 7.6) this.compressing = true;
    if (!this.auxOn || this.air >= 9) this.compressing = false;
    if (this.compressing) flow += 0.45;
    if (this.faults.leak) flow -= 0.72 * clamp01(this.air / 4);
    this.air = clamp(this.air + flow * dt, 0, 9.05);
    this.horn = Math.max(0, this.horn - dt);
  }

  // ───────────────────────────── pantograph and breaker ─────────────────────────────

  private wire(dt: number): void {
    const inp = this.inputs;
    const want = this.alive ? inp.panto : 0;
    for (const k of [0, 1]) {
      const up = want === k + 1 && this.air > (this.rise[k] > 0.02 ? 3.6 : 4.8);
      const was = this.rise[k];
      this.rise[k] = slew(was, up ? 1 : 0, dt / (up ? 3.6 : 2.4));
      if (up && was < 1 && this.rise[k] === 1) this.events.push({ kind: 'touch', t: this.time });
    }
    const k = this.rise[0] === 1 ? 0 : this.rise[1] === 1 ? 1 : -1;
    if (inp.wire > 0.5) this.supply = inp.wire > 1.5 ? 'dc' : 'ac';

    // ── a neutral section: a stretch of dead wire between two that hang on different phases ──
    if (this.neutral !== Infinity) {
      const before = this.neutral;
      this.neutral -= dt;
      if (before > 0 && this.neutral <= 0) {
        if (inp.breaker > 0.5) {
          this.arc = 1;
          this.events.push({ kind: 'arc', t: this.time, strength: 1 });
          this.trip('Into the neutral section with the breaker closed: the pantograph draws an arc off the end of the live wire, and the breaker trips.', 'neutral');
        }
      }
      if (this.neutral < -NEUTRAL_LENGTH) {
        this.neutral = Infinity;
        this.msg('good', 'Past the neutral section: the breaker may be closed again.', 'neutralEnd');
      }
    }
    const dead = this.neutral <= 0;

    // ── a worn pantograph bounces off the wire at speed ──
    this.gap = Math.max(0, this.gap - dt);
    if (this.faults.bounce && k >= 0 && this.gap === 0 && Math.abs(this.v) > 35 && this.rng() < dt * 1.6 * smoothstep(35, 65, Math.abs(this.v))) {
      this.gap = 0.05 + 0.14 * this.rng();
      this.arc = 1;
      this.events.push({ kind: 'arc', t: this.time, strength: 0.6 });
      this.msg('warn', 'The pantograph leaves the wire again and again: flashes at the roof, and the motors lose their current for a moment.', 'bounce', 25);
    }
    this.arc = this.gap > 0 ? 1 : Math.max(0, this.arc - dt * 4);
    this.contact = k >= 0 && inp.wire > 0.5 && !dead && this.gap === 0;

    // ── the wrong pantograph ──
    if (this.contact && k === 1 && inp.wire < 1.5) {
      inp.panto = 0;
      this.arc = 1;
      this.events.push({ kind: 'arc', t: this.time, strength: 1 });
      this.trip('The pantograph for 1500 V has touched a wire at 25 kV: the surge arrester on the roof blows and it is pulled down again.', 'wrong');
      this.contact = false;
    }
    if (this.contact && k === 0 && this.supply === 'dc' && inp.breaker > 0.5) this.trip('The wire now carries 1500 V, and the pantograph up is the one for 25 kV: the main breaker opens. Lower it and raise the other one.', 'wrong');

    // ── undervoltage ──
    const low = this.supply === 'ac' ? LOW_AC : LOW_DC;
    this.lowTimer = inp.breaker > 0.5 && this.lineV < low ? this.lowTimer + dt : 0;
    if (this.lowTimer > 0.35) this.trip(this.contact ? 'The wire has sagged too low: the undervoltage relay opens the main breaker.' : 'No voltage from the wire: the main breaker opens by itself.', 'low');
    this.auxOn = this.alive && inp.breaker > 0.5;
  }

  private closeBreaker(): void {
    const inp = this.inputs;
    const no = (text: string) => this.msg('warn', `The main breaker will not close: ${text}`, 'close', 2);
    if (!this.alive) return no(inp.battery > 0.5 ? 'the battery is too weak.' : 'the battery switch is open.');
    if (this.rise[0] < 1 && this.rise[1] < 1) return no(inp.panto > 0 ? 'the pantograph has not reached the wire yet.' : 'no pantograph is up.');
    if (!this.contact) return no(this.neutral <= 0 ? 'the wire is dead in a neutral section.' : 'there is no voltage in the wire.');
    if (this.supply === 'dc' && this.rise[0] === 1) return no('the pantograph for 25 kV is up under a wire at 1500 V.');
    inp.breaker = 1;
    this.lowTimer = 0;
    this.locked = inp.traction > 0.02;
    this.lineV = (this.supply === 'ac' ? WIRE_AC : WIRE_DC) * inp.wireLevel;
    this.events.push({ kind: 'breaker', t: this.time, on: 1 });
    this.msg('good', this.supply === 'ac' ? '25 kV on the transformer. Fans and compressors start.' : '1500 V on the choppers. Fans and compressors start.', 'closed', 2);
  }

  private openBreaker(): void {
    this.inputs.breaker = 0;
    this.auxOn = false;
    this.events.push({ kind: 'breaker', t: this.time, on: 0 });
    if (this.lineI > 60 && this.supply === 'ac') this.msg('info', 'Breaker opened under load. Better to take the traction off first.', 'load', 20);
  }

  /** A protective device opens the breaker. */
  private trip(text: string, key: string): void {
    if (this.inputs.breaker > 0.5) {
      this.inputs.breaker = 0;
      this.auxOn = false;
      this.events.push({ kind: 'breaker', t: this.time, on: 0 });
    }
    this.lowTimer = 0;
    this.msg('alert', text, key, 3);
  }

  // ───────────────────────────── handles ─────────────────────────────

  private handles(dt: number): void {
    const inp = this.inputs;
    const v = Math.abs(this.v);
    if (inp.traction < 0.02) this.locked = false;
    if (this.emergency && v < 0.05 && inp.brake > 0.9) this.emergency = false;
    // with no air in the pipe the brakes go on by themselves
    const noAir = smoothstep(4.4, 3.4, this.air);
    if (noAir > 0.5 && inp.brake < 0.5) this.msg('alert', 'The pressure in the brake pipe is gone, and the brakes go on by themselves: that is how they are made.', 'noair', 25);
    let brake = Math.max(clamp01(inp.brake), noAir);
    if (this.emergency) brake = 1;

    // ── speed control: eases off as the speed is reached, and holds back downhill ──
    let pull = clamp01(inp.traction);
    let hold = 0;
    if (inp.cruise > 0.5) {
      const over = v - inp.setSpeed / 3.6;
      pull *= clamp01(-over / 2.2 + 0.08);
      hold = inp.ebrake > 0.5 ? clamp01((over - 0.4) / 3) * 0.8 : 0;
    }
    // on a hill the motors take hold while the brake still does, or while it rolls back a little
    const wrongWay = this.v * inp.reverser < -3;
    const loose = brake < 0.02 || (v < 3 && brake < 0.6 && !this.emergency);
    const ready = this.auxOn && inp.reverser !== 0 && !this.locked && loose && !wrongWay && this.lineV > 100;
    this.notReady = !ready && inp.traction > 0.05 ? this.notReady + dt : 0;
    if (this.notReady > 1.2) {
      const why = !loose && v < 1 ? 'the brake is on.' : !loose ? '' : !this.auxOn ? 'the main breaker is open.' : inp.reverser === 0 ? 'the reverser stands in the middle.' : wrongWay ? 'the train is rolling the other way. Stop it first.' : 'after the breaker has opened, the handle has to go back to zero once.';
      if (why) this.msg('info', `No traction: ${why}`, 'ready', 20);
    }
    this.demand = ready ? slew(this.demand, pull, dt * (pull > this.demand ? 0.45 : 1.6)) : slew(this.demand, 0, dt * 4);
    const ask = Math.max(brake, hold);
    this.brakeAsk = slew(this.brakeAsk, ask, dt * (this.emergency ? 1.5 : 0.7));

    // ── the motors are switched over between pulling and braking with no current in them ──
    const wantBrake = inp.ebrake > 0.5 && this.alive && this.brakeAsk > 0.02 && v > 2.2;
    const want: Mode = wantBrake ? 'brake' : this.demand > 0.001 && (this.brakeAsk < 0.03 || v < 3) ? 'drive' : 'off';
    this.wanted = want;
    if (want !== this.mode) {
      const idle = this.blocks.every((b) => b.amps < 25);
      if (idle || this.mode === 'off') {
        this.switchTimer += dt;
        if (this.switchTimer > (this.mode === 'off' ? 0.12 : 0.35)) {
          this.mode = want;
          this.switchTimer = 0;
          if (want !== 'off') this.events.push({ kind: 'contactor', t: this.time });
        }
      }
    } else this.switchTimer = 0;
  }

  // ───────────────────────────── bridges, motors, resistors ─────────────────────────────

  private circuits(h: number): void {
    const inp = this.inputs;
    const fed = this.auxOn && this.contact;
    const dc = this.supply === 'dc';
    const dir = inp.reverser || 1;
    // under the old wire the whole train may only draw so much
    const power = dc ? Math.min(P_MAX, Math.max(0, this.lineV * LINE_MAX_DC - AUX) / MOTORS) : P_MAX;
    this.blocks.forEach((b, i) => {
      const dead = i === 0 && this.faults.thyristor;
      const out = i === 1 && this.faults.cutout;
      const omega = motorOmega(b.wheelV) * dir;
      if (this.mode === 'brake') {
        // ── braking: the fields hang on the battery, each armature on its resistor. No wire needed ──
        const w = Math.abs(motorOmega(b.wheelV));
        const total = BRAKE.ohms + R_ARMATURE;
        const share = this.electricShare();
        const amps = out || b.gridOut ? 0 : share * b.hold * BRAKE.amps;
        const excite = amps > 0 && w > 5 ? Math.min(BRAKE.field, fieldFor((amps * total) / w)) : 0;
        b.want = amps;
        b.fieldAmps = approach(b.fieldAmps, excite, h, 0.35);
        b.amps = approach(b.amps, (flux(b.fieldAmps) * w) / total, h, 0.03);
        b.volts = b.amps * BRAKE.ohms;
        b.field = 1;
        b.limit = 0;
        b.angle = Math.PI;
        b.duty = 0;
        return;
      }
      // ── pulling, or nothing: the control sets the voltage that makes the current follow ──
      const live = fed && this.mode === 'drive' && !out;
      b.limit = live ? limitVolts(this.supply, this.lineV, 2 * b.amps) * (dead ? 0.5 : 1) : 0;
      const top = Math.min(I_MAX, power / Math.max(60, b.volts));
      b.want = live ? this.demand * b.hold * top : 0;
      const w = Math.abs(omega);
      let field = 1;
      if (inp.shunt > 0.5 && b.want > 20 && w > 1) field = clamp(fieldFor((0.985 * b.limit - (R_ARMATURE + 0.7 * R_FIELD) * b.want) / w) / b.want, FIELD_MIN, 1);
      b.field = approach(b.field, live ? field : 1, h, 0.35);
      const R = R_ARMATURE + R_FIELD * b.field;
      const back = flux(b.field * b.amps) * omega + BRUSHES * Math.min(1, b.amps / 20);
      const ask = back + R * b.amps + (L_CIRCUIT / TAU_CURRENT) * (b.want - b.amps);
      b.volts = clamp(ask, 0, b.limit);
      b.amps = Math.max(0, b.amps + ((b.volts - back - R * b.amps) / L_CIRCUIT) * h);
      if (b.amps < 0.5 && b.want === 0) b.amps = 0;
      if (b.amps === 0) b.volts = Math.min(b.volts, b.limit);
      b.fieldAmps = b.field * b.amps;
      b.duty = dc && b.amps > 1 && this.lineV > 100 ? clamp01(b.volts / this.lineV) : 0;
      b.angle = !dc && b.amps > 1 ? firingAngle(this.secondary, b.volts * (dead ? 2 : 1), 2 * b.amps) : Math.PI;
    });
  }

  /** Voltage of the transformer winding that feeds one bogie, V. */
  get secondary(): number {
    return this.auxOn && this.supply === 'ac' ? this.lineV / TURNS : 0;
  }

  /** How much of the electric brake's full current is wanted: it comes first, and the discs do the rest. */
  private electricShare(): number {
    return this.wanted === 'brake' ? clamp01(this.brakeAsk * 2.6) : 0;
  }

  /** What the train draws, and what that does to the voltage of the wire. */
  private draw(): void {
    const inp = this.inputs;
    const nominal = this.supply === 'ac' ? WIRE_AC : WIRE_DC;
    const open = nominal * inp.wireLevel;
    let motors = 0;
    let winding = 0;
    if (this.mode !== 'brake')
      this.blocks.forEach((b, i) => {
        motors += WEIGHT[i] * 2 * b.amps * b.volts;
        winding += WEIGHT[i] * windingAmps(b.angle, 2 * b.amps);
      });
    const closed = inp.breaker > 0.5;
    const aux = this.auxOn && this.contact ? AUX : 0;
    const converters = 3 * this.current;
    this.pMotors = motors;
    this.pConverters = converters + (this.supply === 'ac' && closed && this.contact ? this.trafoLoss : 0);
    this.linePower = closed && this.contact ? motors + this.pConverters + aux : 0;
    if (!this.contact) {
      this.lineV = 0;
      this.lineI = 0;
      return;
    }
    // substation and wire give way under the current
    const weak = this.faults.weakLine;
    if (this.supply === 'ac') {
      this.lineI = closed ? winding / TURNS + aux / (0.85 * Math.max(9e3, this.lineV)) + 4 : 0;
      this.lineV = approach(this.lineV, open - (weak ? 26 : 4.5) * this.lineI, 0.02, this.lineV < 100 ? 0 : 0.05);
    } else {
      this.lineI = closed ? this.linePower / Math.max(400, this.lineV) : 0;
      this.lineV = approach(this.lineV, open - (weak ? 0.27 : 0.055) * this.lineI, 0.02, this.lineV < 100 ? 0 : 0.05);
    }
    this.lineV = Math.max(0, this.lineV);
  }

  pMotors = 0;
  pConverters = 0;
  /** direct current of all six bogies together, A */
  get current(): number {
    return this.mode === 'brake' ? 0 : this.blocks.reduce((s, b, i) => s + WEIGHT[i] * 2 * b.amps, 0);
  }
  /** W in both transformers together: iron, and copper */
  private get trafoLoss(): number {
    const load = this.current / (MOTORS * RATED.amps);
    return 2 * (9e3 * (this.lineV / WIRE_AC) ** 2 + 88e3 * load * load);
  }

  // ───────────────────────────── wheels and train ─────────────────────────────

  private move(h: number): void {
    const inp = this.inputs;
    const V = this.v;
    const a = Math.abs(V);
    const haste = Math.max(1, inp.haste);
    const mass = inp.mass * 1000;
    const dir = inp.reverser || 1;

    // ── each bogie: what its motors give, and what its wheels can pass on ──
    let sum = 0;
    let electric = 0;
    this.blocks.forEach((b, i) => {
      const w = motorOmega(b.wheelV);
      let F: number;
      if (this.mode === 'brake') {
        // work done on the resistors and in the windings, taken out of the wheels
        const speed = Math.max(1.5, Math.abs(b.wheelV));
        F = (-Math.sign(b.wheelV) * 2 * b.amps * b.amps * (BRAKE.ohms + R_ARMATURE)) / speed / GEAR_EFF;
      } else F = dir * 2 * motorEffort(b.amps, b.field, w);
      // the first wheels clean the rail for those behind them
      const grip = this.grip([0.9, 0.95, 1][i]);
      if (!b.slipping) {
        b.wheelV = V;
        if (Math.abs(F) > grip.stick) b.slipping = true;
        b.force = clamp(F, -grip.stick, grip.stick);
      }
      if (b.slipping) {
        const s = b.wheelV - V;
        const way = Math.abs(s) > 1e-4 ? Math.sign(s) : Math.sign(F);
        const rub = grip.slide(Math.abs(s));
        b.force = way * rub;
        b.wheelV += ((F - way * rub) / BOGIE_INERTIA) * h;
        const now = b.wheelV - V;
        if ((Math.sign(now) !== way || Math.abs(now) < 0.03) && Math.abs(F) < grip.stick) {
          b.slipping = false;
          b.wheelV = V;
        }
      }
      const slip = Math.abs(b.wheelV - V);
      if (inp.antislip > 0.5) b.hold = slip > 0.35 ? Math.max(0.12, b.hold - h * 6) : Math.min(1, b.hold + h * 0.16);
      else b.hold = Math.min(1, b.hold + h);
      if (Math.abs(motorOmega(b.wheelV)) > RACE && inp.breaker > 0.5) this.trip('The motors of a bogie race: the overspeed relay opens the main breaker before they fly apart.', 'race');
      sum += WEIGHT[i] * b.force;
      if (this.mode === 'brake') electric += WEIGHT[i] * Math.abs(b.force);
    });
    this.electric = electric;

    // ── disc brakes on the coaches make up what the motors do not give ──
    const full = mass * FULL_BRAKE * this.brakeAsk * (this.emergency ? EMERGENCY : 1);
    // held by the speed control, only the motors brake
    const holding = inp.brake < 0.02 && !this.emergency && this.air > 4.4;
    // nor can they pass more to the rail than it takes: their own protection sees to that
    const most = Math.max(0, (0.9 * this.grip(1).stick * mass * G) / BOGIE_LOAD - electric);
    const share = holding ? 0 : Math.min(most, this.emergency ? full : Math.max(0, full - electric));
    this.friction = approach(this.friction, share, h, share > this.friction ? 0.9 : 0.6);
    const drag = this.friction + (this.faults.drag ? 14e3 : 0);

    const roll = resistance(V, mass);
    const slope = (-mass * G * inp.grade) / 1000;
    const drive = sum + slope;
    const hold = roll + drag;
    const M = (mass * ROTATING) / haste;
    if (a < 0.003 && Math.abs(drive) <= hold) this.v = 0;
    else {
      const way = a > 0.003 ? Math.sign(V) : Math.sign(drive);
      let nv = V + ((drive - way * hold) / M) * h;
      if (V !== 0 && Math.sign(nv) !== Math.sign(V)) nv = 0;
      this.v = nv;
    }
    this.accel = approach(this.accel, (this.v - V) / h / haste, h, 0.25);
    for (const b of this.blocks) if (!b.slipping) b.wheelV = this.v;
    for (const i of [0, 1]) this.theta[i] += (this.blocks[i].wheelV / WHEEL_R) * h;
    this.distance += this.v * h * haste;
    this.effort = sum;
    this.energy += (this.linePower * h * haste) / 3.6e6;
    if (this.mode === 'brake') this.gridEnergy += (electric * a * h * haste) / 3.6e6;
  }

  /** at the rails, of the whole train, N */
  effort = 0;

  /** What a bogie can pass to the rail before its wheels let go, and what it still passes when they slide, N. */
  private grip(share: number): { stick: number; slide: (s: number) => number } {
    // Curtius and Kniffler's rule for a dry rail
    const mu = (0.161 + 7.5 / (Math.abs(this.v) * 3.6 + 44)) * this.inputs.rail * share;
    return { stick: mu * BOGIE_LOAD, slide: (s) => mu * BOGIE_LOAD * (0.42 + 0.45 / (1 + s / 1.4)) };
  }

  // ───────────────────────────── heat ─────────────────────────────

  private heat(dt: number): void {
    const inp = this.inputs;
    const oat = inp.oat;
    const clock = dt * Math.max(1, inp.haste);
    const braking = this.mode === 'brake' && this.blocks.some((b) => b.amps > 40);
    const busy = this.mode === 'drive' || this.blocks.some((b) => b.motorT > 70);
    this.blower = approach(this.blower, braking ? 1 : this.auxOn ? (busy ? 1 : 0.4) : 0, dt, 1.6);
    this.blocks.forEach((b, i) => {
      const w = motorOmega(b.wheelV);
      const loss = b.amps * b.amps * (R_ARMATURE + R_FIELD * b.field) + (b.amps > 1 ? ironLoss(w, flux(b.fieldAmps)) + BRUSHES * b.amps : 0);
      const blow = i === 0 && this.faults.blower ? 0 : this.blower;
      b.motorT += ((loss - (b.motorT - oat) * (75 + 345 * blow)) / 0.24e6) * clock;
      if (b.motorT > 165) this.msg('alert', `The motors of ${i === 2 ? 'a bogie further back' : `bogie ${i + 1}`} are over 165 °C: the insulation of their windings is cooking. Take the traction off.`, `motor${i}`, 40);
      // ── brake resistors: strips of metal in a stream of air ──
      const grid = this.mode === 'brake' ? 2 * b.amps * b.amps * BRAKE.ohms : 0;
      const wind = i === 0 && this.faults.grid ? 0.16 : 0.12 + 0.88 * this.blower;
      b.gridT += ((grid - (b.gridT - oat) * 2100 * wind) / 78e3) * Math.min(clock, 12 * dt);
      if (b.gridT > 760 && !b.gridOut) {
        b.gridOut = true;
        this.msg('alert', `The brake resistors of ${i === 2 ? 'a bogie further back' : `bogie ${i + 1}`} glow at 760 °C and are cut out. The discs take over their share.`, `grid${i}`, 10);
      } else if (b.gridOut && b.gridT < 200) b.gridOut = false;
    });
    // ── transformer: the windings, washed by oil that a pump drives through a cooler ──
    const load = this.supply === 'ac' && this.auxOn ? this.trafoLoss / 2 : 0;
    this.trafoT += ((load - (this.trafoT - oat) * (this.faults.oilPump || !this.auxOn ? 420 : 1650)) / 0.45e6) * clock;
    if (this.trafoT > 105) this.msg('warn', 'The transformer is over 105 °C.', 'trafo', 30);
    if (this.trafoT > 125 && inp.breaker > 0.5) this.trip('The transformer has reached 125 °C: its thermostat opens the main breaker. The oil is not moving.', 'trafoHot');
    // ── brake discs ──
    const v = Math.abs(this.v);
    this.discT += ((this.friction * v) / DISC_HEAT - (this.discT - oat) * (0.0012 + 0.00007 * v)) * clock;
    this.dragT += ((this.faults.drag ? (14e3 * v) / 0.42e6 : 0) - (this.dragT - oat) * (0.0012 + 0.00007 * v)) * clock;
    if (this.discT > 420) this.msg('alert', 'The brake discs are over 420 °C.', 'discs', 40);
    if (this.dragT > 220) this.msg('alert', 'A detector beside the track reports a hot axle in the fourth coach: a brake there has not let go.', 'drag', 40);

    // ── brushes: worn ones spark, and at high voltage the sparks join up round the commutator ──
    const first = this.blocks[0];
    const strain = this.faults.brushes && this.mode === 'drive' ? clamp01(first.volts / 1050) * clamp01(first.amps / 480) : 0;
    this.sparks = approach(this.sparks, clamp01(1.5 * strain - 0.25), dt, 0.3);
    this.flash = strain > 0.9 ? this.flash + dt : Math.max(0, this.flash - dt);
    if (strain > 0.4) this.msg('warn', 'Sparks at the brushes of motor 1, growing with voltage and current.', 'sparks', 30);
    if (this.flash > 5) {
      this.flash = 0;
      first.amps = 0;
      this.events.push({ kind: 'arc', t: this.time, strength: 1 });
      this.sparks = 1;
      this.trip('Flashover in motor 1: an arc runs right round the commutator and short-circuits it. The main breaker opens in a few hundredths of a second.', 'flash');
    }
  }

  // ───────────────────────────── messages and figures ─────────────────────────────

  private watch(dt: number): void {
    const inp = this.inputs;
    const v = Math.abs(this.v);
    const slip = this.slip;
    if (slip > 1) this.msg('warn', inp.antislip > 0.5 ? 'Wheels slipping: the control takes current off that bogie until they grip.' : 'Wheels slipping, and nobody takes the current off: the control even tries to keep it up while they race.', 'slip', 15);
    if (v > 301 / 3.6) this.msg('warn', 'Beyond 300 km/h. In 1981 this train ran at 270 in service; one like it, shortened and with bigger wheels, reached 380.', 'fast', 90);
    if (this.mode === 'brake' && !this.auxOn && v > 20) this.msg('info', 'No voltage from the wire, and still the motors brake: their fields are fed by the battery.', 'dead', 60);

    // ── how long a stop takes ──
    const braking = this.brakeAsk > 0.1 && inp.brake > 0.05;
    if (braking && !this.stopping && v > 8) {
      this.stopping = true;
      this.stopFrom = v;
      this.stopStart = this.distance;
    }
    if (this.stopping) {
      this.stopDistance = Math.abs(this.distance - this.stopStart);
      if (v < 0.05) {
        this.stopping = false;
        this.msg('good', `Stopped from ${Math.round(this.stopFrom * 3.6)} km/h in ${(this.stopDistance / 1000).toFixed(2)} km.`, 'stopped', 2);
      } else if (!braking) this.stopping = false;
    }
    this.running = v > 0.5;
    if (this.running && !this.wasRunning && this.mode === 'drive') this.msg('good', 'Under way.', 'start', 5);
    this.wasRunning = this.running;
  }

  get slip(): number {
    return Math.max(...this.blocks.map((b) => Math.abs(b.wheelV - this.v)));
  }
  /** place in the wave of the supply, 0..1 */
  get phase(): number {
    return (this.time * AC_HZ) % 1;
  }
  /** rad/s of the wheels of the first bogie */
  get omega(): number {
    return this.blocks[0].wheelV / WHEEL_R;
  }

  private msg(level: MessageLevel, text: string, key: string, every = 8): void {
    const last = this.msgTimes.get(key);
    if (last !== undefined && this.time - last < every) return;
    this.msgTimes.set(key, this.time);
    this.events.push({ kind: 'message', level, text, key });
  }

  private publish(): void {
    const o = this.outputs;
    const inp = this.inputs;
    const [a, b, c] = this.blocks;
    const v = Math.abs(this.v);
    const mass = inp.mass * 1000;
    const brake = this.mode === 'brake';
    o.running = this.running ? 1 : 0;
    o.speed = v;
    o.velocity = this.v;
    o.wheelRpm = (Math.abs(this.omega) * 60) / TAU;
    o.motorRpm = o.wheelRpm * RATIO;
    o.lineV = this.lineV;
    o.lineI = this.lineI;
    o.linePower = this.linePower;
    o.supply = this.lineV > 100 ? (this.supply === 'ac' ? 1 : 2) : 0;
    o.secondary = this.secondary;
    o.breaker = inp.breaker > 0.5 ? 1 : 0;
    o.panto = Math.max(this.rise[0], this.rise[1]);
    o.contact = this.contact ? 1 : 0;
    o.neutral = this.neutral === Infinity ? 99 : this.neutral;
    // the second bogie is the one that no fault touches unless it is cut out
    const ref = this.faults.cutout ? a : b;
    o.motorV = ref.volts;
    o.motorI = ref.amps;
    o.field = ref.field;
    o.fieldAmps = ref.fieldAmps;
    o.angle = brake || ref.amps < 2 || this.supply === 'dc' ? 0 : (ref.angle * 360) / TAU;
    o.duty = ref.duty;
    o.powerFactor = this.supply === 'ac' && ref.amps > 2 && !brake ? powerFactor(ref.angle) : 0;
    o.amps1 = a.amps;
    o.amps2 = b.amps;
    o.amps3 = c.amps;
    o.effort = brake ? 0 : Math.abs(this.effort);
    o.electricBrake = this.electric;
    o.friction = this.friction;
    o.brakeForce = this.electric + (v > 0.05 ? this.friction : 0);
    o.power = brake ? 0 : Math.abs(this.effort) * v;
    o.brakePower = this.electric * v;
    o.frictionPower = this.friction * v;
    o.resistance = resistance(this.v, mass);
    o.rollPower = o.resistance * v;
    o.motorLoss = Math.max(0, this.pMotors - o.power);
    o.convLoss = this.pConverters;
    o.aux = this.auxOn && this.contact ? AUX : 0;
    o.efficiency = this.linePower > 5e5 ? clamp01(o.power / this.linePower) : 0;
    const pull = (a.force + b.force) * (inp.reverser || 1) - resistance(this.v, mass) * 0.17;
    o.drawbar = this.v === 0 && Math.abs(a.force) < 500 ? 0 : pull - (CAR_MASS * G * inp.grade * (inp.reverser || 1)) / 1000;
    o.slip = this.slip;
    o.slipping = this.slip > 0.4 ? 1 : 0;
    o.motorT1 = a.motorT;
    o.motorT2 = b.motorT;
    o.gridT = Math.max(a.gridT, b.gridT, c.gridT);
    o.trafoT = this.trafoT;
    o.discT = this.discT;
    o.dragT = this.dragT;
    o.air = this.air * 1e5;
    o.battery = this.batteryV;
    o.soc = this.soc;
    o.accel = this.accel;
    o.distance = this.distance;
    o.km = this.distance / 1000;
    o.energy = this.energy;
    o.gridEnergy = this.gridEnergy;
    o.stopKm = this.stopDistance / 1000;
    o.modeDrive = this.mode === 'drive' ? 1 : 0;
    o.modeBrake = brake ? 1 : 0;
    o.arc = this.arc;
    o.sparks = this.sparks;
    o.blower = this.blower;
    o.emergency = this.emergency ? 1 : 0;
    o.gridOut = this.blocks.some((x) => x.gridOut) ? 1 : 0;
    o.weak = ref.amps > 20 && !brake && ref.field < 0.97 ? 1 : 0;
    o.compressor = this.compressing ? 1 : 0;
    o.ratedV = V_SECONDARY;
  }
}
