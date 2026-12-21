import { DEG } from '../../core/mathx';

/**
 * Geometry and timing of the locomotive diesel, shared by the simulation and
 * the 3D model. Dimensions follow the medium-speed four-stroke V engines that
 * power North American diesel-electric locomotives: a fabricated frame, twelve
 * separate cylinders in a narrow V, one turbocharger at the free end and the
 * traction alternator bolted to the other. Lengths in metres, true size (the
 * model draws them smaller, see `model/layout.ts`).
 *
 * Axes: +Z is the crankshaft axis pointing to the free end (turbocharger),
 * +Y is up, +X is the A bank. Seen from the free end the crankshaft turns
 * clockwise: a part on the crank is drawn at `rotation.z = -theta`.
 *
 * Cylinders A1 to A6 and B1 to B6 count from the free end. Cylinder `i` in the
 * code is A(i + 1) for i < 6 and B(i - 5) otherwise.
 */

export const N_CYL = 12;
export const PER_BANK = 6;

export const BORE = 0.229;
export const STROKE = 0.267;
export const CRANK_R = STROKE / 2;
export const ROD = 0.59;
export const COMPRESSION_RATIO = 13.5;

export const PISTON_AREA = (Math.PI / 4) * BORE * BORE;
export const V_DISP = PISTON_AREA * STROKE;
export const V_CLEAR = V_DISP / (COMPRESSION_RATIO - 1);
export const V_DISP_TOTAL = V_DISP * N_CYL;

/** Bank of each cylinder: 0 = A (+X), 1 = B (-X). */
export const BANK: number[] = Array.from({ length: N_CYL }, (_, i) => (i < PER_BANK ? 0 : 1));
/** Place of each cylinder along its bank, 0 at the free end. */
export const ROW: number[] = Array.from({ length: N_CYL }, (_, i) => i % PER_BANK);
export const cylName = (i: number): string => `${BANK[i] === 0 ? 'A' : 'B'}${ROW[i] + 1}`;

/** Each bank leans this far from the vertical: a 45-degree V. */
export const BANK_ANGLE = 22.5 * DEG;
/** Direction of each bank's cylinder axes, as an angle from +X about +Z. */
export const BANK_AXIS = [90 * DEG - BANK_ANGLE, 90 * DEG + BANK_ANGLE];

/**
 * Each bank fires like a six-cylinder in-line engine, 1-5-3-6-2-4, one
 * cylinder every 120 degrees. The crank pin passes the B bank 45 degrees
 * before the A bank, so the twelve fire at 45 and 75 degrees by turns.
 */
const BANK_ORDER = [1, 5, 3, 6, 2, 4];
/** Crank angle (deg, 0..720) at which each cylinder is at firing TDC. */
export const FIRE_ANGLE: number[] = (() => {
  const a = new Array<number>(N_CYL).fill(0);
  BANK_ORDER.forEach((n, k) => {
    a[n - 1] = k * 120;
    a[PER_BANK + n - 1] = (k * 120 - 45 + 720) % 720;
  });
  return a;
})();
/** All twelve in the order they fire, as indices. */
export const FIRING_SEQUENCE: number[] = Array.from({ length: N_CYL }, (_, i) => i).sort((a, b) => FIRE_ANGLE[a] - FIRE_ANGLE[b]);

/** Direction of each of the six crank pins at crank angle zero (rad, from +X about +Z): facing cylinders share a pin. */
export const PIN_PHASE: number[] = Array.from({ length: PER_BANK }, (_, j) => BANK_AXIS[0] + (FIRE_ANGLE[j] % 360) * DEG);

/** Distance between neighbouring cylinders of a bank. */
export const CYL_SPACING = 0.42;
/** The A bank sits this far toward the free end, so that two rods fit side by side on each pin. */
export const BANK_OFFSET = 0.075;
export const PIN_Z: number[] = Array.from({ length: PER_BANK }, (_, j) => (2.5 - j) * CYL_SPACING);
export const CYL_Z: number[] = Array.from({ length: N_CYL }, (_, i) => PIN_Z[ROW[i]] + (BANK[i] === 0 ? 0.5 : -0.5) * BANK_OFFSET);

/** Distance from the piston pin to the crown. */
export const COMPRESSION_HEIGHT = 0.19;
/** Distance from the crank axis to the piston crown at TDC. */
export const DECK = CRANK_R + ROD + COMPRESSION_HEIGHT;

export interface ValveSpec {
  /** opening and closing, degrees of cycle angle (0 = firing TDC) */
  open: number;
  close: number;
  /** maximum lift, m */
  lift: number;
  /** head diameter, m */
  dia: number;
  /** how many of them each cylinder has */
  count: number;
}

/**
 * Both pairs of valves are open together for more than a hundred degrees
 * around TDC. With the charge air at a higher pressure than the exhaust, air
 * blows straight through the cylinder, sweeping it clean and cooling the
 * exhaust valves and the turbine.
 */
export const INTAKE: ValveSpec = { open: 305, close: 575, lift: 0.02, dia: 0.076, count: 2 };
export const EXHAUST: ValveSpec = { open: 130, close: 412, lift: 0.02, dia: 0.07, count: 2 };

/** Start of injection with the timing as built, degrees before TDC. */
export const INJECTION_ADVANCE = 10;
/** Fuel per injection with the rack against its stop, kg. */
export const FUEL_MAX = 1.5e-3;
/** Crank angle one injection lasts, degrees, for a given fuel quantity. */
export const injectionDuration = (fuel: number): number => 5 + 23 * (fuel / FUEL_MAX);

export const IDLE_RPM = 450;
export const RATED_RPM = 1050;
export const OVERSPEED_RPM = 1155;
export const RATED_POWER = 2.4e6;

/** Water temperature at which the hot-engine alarm cuts the load, deg C. */
export const COOLANT_ALARM = 96;
/** The cylinder whose injector the "stuck shut" fault is on: A5. */
export const DEAD_CYL = 4;

/** Engine speed the governor holds in each throttle notch (0 = idle). */
export const NOTCH_RPM = [450, 450, 535, 620, 705, 790, 880, 965, 1050];
/** Share of the rated output the alternator is asked for in each notch. */
export const NOTCH_LOAD = [0, 0.05, 0.12, 0.23, 0.35, 0.5, 0.66, 0.83, 1];

/** Piston travel down from TDC for a crank angle measured from that cylinder's TDC (rad). */
export function pistonTravel(theta: number): number {
  const s = Math.sin(theta);
  return CRANK_R * (1 - Math.cos(theta)) + ROD - Math.sqrt(ROD * ROD - CRANK_R * CRANK_R * s * s);
}

export function cylinderVolume(theta: number): number {
  return V_CLEAR + PISTON_AREA * pistonTravel(theta);
}

/** Valve lift (m) at a cycle angle in degrees (0..720). */
export function valveLift(v: ValveSpec, cycleDeg: number): number {
  let a = cycleDeg;
  if (a < v.open && a + 720 < v.close) a += 720;
  if (a <= v.open || a >= v.close) return 0;
  const s = Math.sin((Math.PI * (a - v.open)) / (v.close - v.open));
  return v.lift * s * s;
}

/** Cycle angle (deg, 0..720) of a cylinder for a crank angle in radians. */
export function cycleAngleDeg(crankRad: number, cyl: number): number {
  let a = crankRad / DEG - FIRE_ANGLE[cyl];
  a %= 720;
  if (a < 0) a += 720;
  return a;
}

/** Direction of a crank pin for a crank angle, rad from +X about +Z. */
export function pinAngle(pin: number, crankRad: number): number {
  return PIN_PHASE[pin] - crankRad;
}

export type Stroke = 'power' | 'exhaust' | 'intake' | 'compression';
export function strokeOf(cycleDeg: number): Stroke {
  if (cycleDeg < 180) return 'power';
  if (cycleDeg < 360) return 'exhaust';
  if (cycleDeg < 540) return 'intake';
  return 'compression';
}
