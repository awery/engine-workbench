import { DEG } from '../../core/mathx';

/**
 * Geometry and timing shared by the simulation and the 3D model, so that what
 * is drawn is exactly what is computed. Dimensions follow a 6.2 litre
 * small-block pushrod V8 of the current pattern (aluminium block, one camshaft
 * in the valley, two valves per cylinder, port fuel injection). Lengths in metres.
 *
 * Axes: +Z is the crankshaft axis pointing to the front of the engine (the
 * belt drive), +Y is up, +X is the left bank as seen from the driver's seat.
 * Seen from the front the crankshaft turns clockwise, which is a negative
 * rotation about +Z: a part on the crank is drawn at `rotation.z = -theta`.
 *
 * Cylinders are numbered the usual way for this family: odd numbers on the
 * left bank, even on the right, counting from the front. Cylinder `i` in the
 * code is cylinder number `i + 1`.
 */

export const N_CYL = 8;

export const BORE = 0.10325;
export const STROKE = 0.092;
export const CRANK_R = STROKE / 2;
export const ROD = 0.1549;
export const COMPRESSION_RATIO = 10.7;

export const PISTON_AREA = (Math.PI / 4) * BORE * BORE;
export const V_DISP = PISTON_AREA * STROKE; // per cylinder
export const V_CLEAR = V_DISP / (COMPRESSION_RATIO - 1);
export const V_DISP_TOTAL = V_DISP * N_CYL;

/** The order in which the cylinders fire, by cylinder number. */
export const FIRING_ORDER = [1, 8, 7, 2, 6, 5, 4, 3];
/** Crank angle (deg, 0..720) at which each cylinder is at firing TDC: one every 90 degrees, in the firing order. */
export const FIRE_ANGLE: number[] = (() => {
  const a = new Array<number>(N_CYL).fill(0);
  FIRING_ORDER.forEach((n, k) => (a[n - 1] = k * 90));
  return a;
})();

/** Bank of each cylinder: 0 left (+X), 1 right (-X). */
export const BANK = [0, 1, 0, 1, 0, 1, 0, 1];
/** Each bank leans this far from the vertical: a ninety-degree V. */
export const BANK_ANGLE = 45 * DEG;
/** Direction of each bank's cylinder axes, as an angle from +X about +Z. */
export const BANK_AXIS = [90 * DEG - BANK_ANGLE, 90 * DEG + BANK_ANGLE];
/** Which of the four crank pins each cylinder's rod runs on: facing cylinders share a pin. */
export const PIN_OF = [0, 0, 1, 1, 2, 2, 3, 3];
/**
 * Direction of each crank pin at crank angle zero (rad, from +X about +Z).
 * The four pins lie in two planes at right angles: the "cross" of a cross-plane
 * crankshaft. Pin 1 points up the left bank when cylinder 1 is at the top.
 */
export const PIN_PHASE = [45 * DEG, 315 * DEG, 135 * DEG, 225 * DEG];

/** Distance between neighbouring cylinders of a bank. */
export const BORE_SPACING = 0.1118;
/** The left bank sits this far ahead of the right, so that two rods fit side by side on each pin. */
export const BANK_OFFSET = 0.0241;
/** Position of each cylinder axis along the crankshaft. */
export const CYL_Z: number[] = Array.from({ length: N_CYL }, (_, i) => (1.5 - Math.floor(i / 2)) * BORE_SPACING + (BANK[i] === 0 ? 0.5 : -0.5) * BANK_OFFSET);
/** Position of each crank pin along the crankshaft. */
export const PIN_Z: number[] = [0, 1, 2, 3].map((k) => (1.5 - k) * BORE_SPACING);

/** Distance from piston pin to piston crown. */
export const COMPRESSION_HEIGHT = 0.0339;
/** Distance from crank axis to piston crown at TDC, which is also the block deck. */
export const DECK = CRANK_R + ROD + COMPRESSION_HEIGHT;

export interface ValveSpec {
  /** opening and closing, degrees of cycle angle (0 = firing TDC) */
  open: number;
  close: number;
  /** maximum lift, m */
  lift: number;
  /** head diameter, m */
  dia: number;
  /** offset from the cylinder centre along the crank axis, in the cylinder's own frame */
  z: number;
}

/** Intake leaves its seat 18 deg before TDC and is back on it 88 deg after BDC. */
export const INTAKE: ValveSpec = { open: 342, close: 628, lift: 0.014, dia: 0.055, z: 0.022 };
/** Exhaust leaves its seat 77 deg before BDC and is back on it 23 deg after TDC. */
export const EXHAUST: ValveSpec = { open: 103, close: 383, lift: 0.0133, dia: 0.0404, z: -0.029 };
/** Both valves lean this far from the cylinder axis, toward the valley. */
export const VALVE_TILT = 15 * DEG;

/** Camshaft axis height above the crankshaft: it lies in the valley of the V. */
export const CAM_Y = 0.124;
/** Rocker ratio: valve lift / lifter lift. */
export const ROCKER_RATIO = 1.7;

export const IDLE_RPM = 650;
export const REDLINE_RPM = 6600;
export const RATED_RPM = 5900;

/** Piston travel down from TDC for a crank angle measured from that cylinder's TDC (rad). */
export function pistonTravel(theta: number): number {
  const s = Math.sin(theta);
  return CRANK_R * (1 - Math.cos(theta)) + ROD - Math.sqrt(ROD * ROD - CRANK_R * CRANK_R * s * s);
}

export function cylinderVolume(theta: number): number {
  return V_CLEAR + PISTON_AREA * pistonTravel(theta);
}

/** dV/dtheta, m3 per rad. */
export function volumeRate(theta: number): number {
  const s = Math.sin(theta);
  const c = Math.cos(theta);
  return PISTON_AREA * CRANK_R * s * (1 + (CRANK_R * c) / Math.sqrt(ROD * ROD - CRANK_R * CRANK_R * s * s));
}

/**
 * Valve lift (m) at a cycle angle in degrees (0..720). The opening and closing
 * given for a valve are where it leaves and meets its seat; the gentle ramps of
 * a hydraulic roller cam keep it nearly shut for the first and last twenty
 * degrees, so that little passes while both valves are open around TDC.
 */
export function valveLift(v: ValveSpec, cycleDeg: number): number {
  let a = cycleDeg;
  // the intake event runs through the end of the cycle: carry it over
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

export type Stroke = 'power' | 'exhaust' | 'intake' | 'compression';
export function strokeOf(cycleDeg: number): Stroke {
  if (cycleDeg < 180) return 'power';
  if (cycleDeg < 360) return 'exhaust';
  if (cycleDeg < 540) return 'intake';
  return 'compression';
}

/** Crank degrees between successive exhaust pulses into one bank's manifold, in firing order: the uneven beat of a cross-plane V8. */
export function bankIntervals(bank: number): number[] {
  const angles = FIRE_ANGLE.filter((_, i) => BANK[i] === bank).sort((a, b) => a - b);
  return angles.map((a, k) => (angles[(k + 1) % angles.length] - a + 720) % 720);
}
