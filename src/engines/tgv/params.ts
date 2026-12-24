import { clamp } from '../../core/mathx';

/**
 * The traction equipment of the TGV Sud-Est in figures, shared by the
 * simulation, the 3D model and the display. SI units throughout.
 *
 * Published: twelve motors of type TAB 676, 535 kW at 1100 V and 530 A, 1560 kg
 * each; gears of 1 : 1.934 and wheels of 920 mm; one thyristor bridge for the
 * two motors of a bogie, whose thyristors work as a chopper under 1500 V; 6450
 * kW under 25 kV and 3100 kW under 1500 V; a train of 418 t with passengers
 * and its resistance to motion; an electric brake on resistors, with the
 * fields fed from the battery. What is not in the sources (the resistance of
 * the windings, how the iron saturates, the voltage of the transformer) is
 * chosen so that these figures come out.
 */

export const G = 9.81;

// ───────────────────────────── train ─────────────────────────────

/** power car, eight coaches, power car, with its passengers, kg */
export const TRAIN_MASS = 418e3;
/** turning wheels and rotors count as this much more mass */
export const ROTATING = 1.04;
/** the power car on the bench */
export const CAR_MASS = 65e3;
export const WHEEL_R = 0.46;
/** load on one motor axle, kg */
export const AXLE_LOAD = 16.3e3;
/** bogies with motors: two under each power car and one under each coach next to it */
export const BLOCKS = 6;
export const MOTORS = 12;

/** Resistance to motion on the level, N, at a speed in m/s: bearings and flanges, and air. */
export function resistance(v: number, mass = TRAIN_MASS): number {
  const k = Math.abs(v) * 3.6;
  return (3900 + 40 * k) * (mass / TRAIN_MASS) + 0.63 * k * k;
}

// ───────────────────────────── gears ─────────────────────────────

/** teeth: on the motor shaft, on the body's side of the tripod shaft, on its axle side, on the axle */
export const TEETH = { motor: 34, body: 37, pinion: 36, axle: 64 };
export const RATIO = (TEETH.body / TEETH.motor) * (TEETH.axle / TEETH.pinion);
export const GEAR_EFF = 0.98;
/** after so many turns of the wheel every gear stands as it did at the start */
export const GEAR_PERIOD = 153;

// ───────────────────────────── motor ─────────────────────────────

export const RATED = { power: 535e3, volts: 1100, amps: 530 };
/** what the control lets one motor have when starting, A */
export const I_MAX = 840;
/** and the most power it lets it take, W */
export const P_MAX = RATED.volts * RATED.amps;
export const R_ARMATURE = 0.066;
export const R_FIELD = 0.019;
/** armature, field and smoothing coil, H */
export const L_CIRCUIT = 2.6e-3;
/** the weakest field: this share of the current goes through the field coils */
export const FIELD_MIN = 0.4;
/** volts for each radian per second (and newton metres for each ampere) with the iron saturated */
const FLUX = 4.97;
const FIELD_KNEE = 245;

/** Flux for a current in the field coils, as volts per rad/s: nearly in proportion at first, then the iron is full. */
export const flux = (field: number): number => FLUX * (1 - Math.exp(-Math.max(0, field) / FIELD_KNEE));
/** The field current that gives a flux, A. */
export const fieldFor = (phi: number): number => (phi >= 0.999 * FLUX ? 6.9 * FIELD_KNEE : -FIELD_KNEE * Math.log(1 - Math.max(0, phi) / FLUX));
/** What the current loses in passing from the brushes to the commutator and back, V. */
export const BRUSHES = 2;
/** Losses in the turning iron, in bearings and by the rubbing of the brushes, W. */
export const ironLoss = (omega: number, phi: number): number => {
  const w = Math.abs(omega) / 287;
  return 4000 * w + 16500 * Math.pow(w, 1.5) * (phi / 3.66) ** 2;
};
export const motorOmega = (v: number): number => (v / WHEEL_R) * RATIO;

// ───────────────────────────── supply ─────────────────────────────

export const WIRE_AC = 25e3;
export const WIRE_DC = 1500;
/** winding of the transformer for one bogie, V with 25 kV on the wire and no load */
export const V_SECONDARY = 1500;
export const TURNS = WIRE_AC / V_SECONDARY;
/** mean of a rectified sine wave over its effective value */
export const MEAN = (2 * Math.SQRT2) / Math.PI;
/** what the bridge loses by commutation for each ampere it delivers, V */
export const BRIDGE_DROP = 0.12;
/** below these the breaker opens */
export const LOW_AC = 17.5e3;
export const LOW_DC = 1000;
/** most that the train may draw from the old wire, A */
export const LINE_MAX_DC = 2700;
/** longest pulse of the chopper: it needs a moment to put its thyristor out */
export const DUTY_MAX = 0.95;
export const CHOPPER_HZ = 300;
/** auxiliaries of the train: fans, compressors, air conditioning, W */
export const AUX = 260e3;

// ───────────────────────────── electric brake ─────────────────────────────

export const BRAKE = {
  /** resistor of one motor, ohms */
  ohms: 1.8,
  /** current it is built for, A: 650 kW, or 1300 kW for a bogie */
  amps: 600,
  /** most current through the fields, from the battery, A */
  field: 450,
};

export type Supply = 'ac' | 'dc';

export interface MotorPoint {
  amps: number;
  volts: number;
  /** share of the current in the field coils */
  field: number;
  /** at the rim of its wheels, N */
  effort: number;
}

/** Pull at the rim of one motor, N, for its current, field and speed. */
export function motorEffort(amps: number, field: number, omega: number): number {
  const phi = flux(field * amps);
  const w = Math.max(1, Math.abs(omega));
  return Math.max(0, ((phi * amps - ironLoss(omega, phi) / w) * RATIO * GEAR_EFF) / WHEEL_R);
}

/**
 * The most that one motor can do at a speed, with `limit` volts to be had and
 * `most` amperes allowed: full field and falling current at first, and from
 * the speed at which the voltage is used up, a weakened field.
 */
export function bestPoint(v: number, limit = RATED.volts, most = I_MAX, power = P_MAX, weaken = true): MotorPoint {
  const w = Math.max(0.01, motorOmega(Math.abs(v)));
  const volts = (i: number, f: number) => flux(f * i) * w + (R_ARMATURE + R_FIELD * f) * i + BRUSHES;
  const solve = (f: number): number => {
    // largest current for which neither the voltage nor the power is passed: both rise with it
    let lo = 0;
    let hi = most;
    if (volts(hi, f) <= limit && volts(hi, f) * hi <= power) return hi;
    for (let k = 0; k < 40; k++) {
      const m = (lo + hi) / 2;
      if (volts(m, f) <= limit && volts(m, f) * m <= power) lo = m;
      else hi = m;
    }
    return lo;
  };
  let field = 1;
  let amps = solve(1);
  const want = Math.min(most, power / limit);
  if (weaken && amps < want) {
    // more current goes in if the field, and with it the voltage the motor makes against it, is less
    field = clamp(fieldFor((limit - (R_ARMATURE + 0.6 * R_FIELD) * want) / w) / want, FIELD_MIN, 1);
    amps = solve(field);
  }
  return { amps, volts: volts(amps, field), field, effort: motorEffort(amps, field, w) };
}

/** Volts to be had for the motors: `wire` at the pantograph, `amps` taken from one bridge or chopper. */
export function limitVolts(supply: Supply, wire: number, amps: number): number {
  const top = supply === 'ac' ? (MEAN * wire) / TURNS - BRIDGE_DROP * amps : DUTY_MAX * wire;
  return clamp(top, 0, RATED.volts);
}

/** The most the whole train can pull at a speed, N. */
export function trainEffort(v: number, supply: Supply = 'ac', wire?: number, weaken = true, blocks = BLOCKS): number {
  const u = wire ?? (supply === 'ac' ? 23.5e3 : 1380);
  const power = supply === 'ac' ? P_MAX : Math.min(P_MAX, (u * LINE_MAX_DC - AUX) / (2 * blocks));
  return 2 * blocks * bestPoint(v, limitVolts(supply, u, 2 * RATED.amps), I_MAX, power, weaken).effort;
}

/** The most that the electric brake of the whole train can hold back at a speed, N. */
export function brakeEffort(v: number, blocks = BLOCKS): number {
  const w = motorOmega(Math.abs(v));
  const ohms = BRAKE.ohms + R_ARMATURE;
  const amps = Math.min(BRAKE.amps, (flux(BRAKE.field) * w) / ohms);
  return Math.abs(v) < 0.5 ? 0 : (2 * blocks * amps * amps * ohms) / Math.abs(v) / GEAR_EFF;
}

/** The speed at which pull and resistance balance, m/s. */
export function balance(grade = 0, supply: Supply = 'ac', wire?: number, weaken = true, mass = TRAIN_MASS): number {
  let lo = 1;
  let hi = 120;
  for (let k = 0; k < 40; k++) {
    const m = (lo + hi) / 2;
    if (trainEffort(m, supply, wire, weaken) > resistance(m, mass) + (mass * G * grade) / 1000) lo = m;
    else hi = m;
  }
  return lo;
}
