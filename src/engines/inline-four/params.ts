import { DEG } from '../../core/mathx';

/**
 * Geometry and timing shared by the simulation and the 3D model, so that what
 * is drawn is exactly what is computed. Dimensions follow a current two-litre
 * turbocharged four of the common pattern: aluminium block and head, two
 * overhead camshafts driven by a chain, four valves per cylinder, a phaser on
 * the intake camshaft, direct injection. Lengths in metres.
 *
 * Axes: +Z is the crankshaft axis pointing to the front of the engine (the
 * timing chain and the belt drive), +Y is up along the cylinders, +X is the
 * intake side; the exhaust and the turbocharger are on -X. Seen from the front
 * the crankshaft turns clockwise, which is a negative rotation about +Z: a
 * part on the crank is drawn at `rotation.z = -theta`.
 *
 * Cylinder `i` in the code is cylinder number `i + 1`, counting from the front.
 */

export const N_CYL = 4;

export const BORE = 0.084;
export const STROKE = 0.09;
export const CRANK_R = STROKE / 2;
export const ROD = 0.144;
export const COMPRESSION_RATIO = 9.6;

export const PISTON_AREA = (Math.PI / 4) * BORE * BORE;
export const V_DISP = PISTON_AREA * STROKE; // per cylinder
export const V_CLEAR = V_DISP / (COMPRESSION_RATIO - 1);
export const V_DISP_TOTAL = V_DISP * N_CYL;

/** The order in which the cylinders fire, by cylinder number. */
export const FIRING_ORDER = [1, 3, 4, 2];
/** Crank angle (deg, 0..720) at which each cylinder is at firing TDC: one every 180 degrees, in the firing order. */
export const FIRE_ANGLE: number[] = (() => {
  const a = new Array<number>(N_CYL).fill(0);
  FIRING_ORDER.forEach((n, k) => (a[n - 1] = k * 180));
  return a;
})();

/**
 * Direction of each cylinder's crank pin at crank angle zero (rad, from +X about +Z):
 * a flat crankshaft, the outer pair up when the inner pair is down.
 */
export const PIN_PHASE = [90 * DEG, 270 * DEG, 270 * DEG, 90 * DEG];

/** Distance between neighbouring bores. */
export const BORE_SPACING = 0.091;
/** Position of each cylinder axis along the crankshaft. */
export const CYL_Z: number[] = Array.from({ length: N_CYL }, (_, i) => (1.5 - i) * BORE_SPACING);

/** Distance from piston pin to piston crown. */
export const COMPRESSION_HEIGHT = 0.031;
/** Distance from crank axis to piston crown at TDC, which is also the block deck. */
export const DECK = CRANK_R + ROD + COMPRESSION_HEIGHT;

export interface ValveSpec {
  /** opening and closing, degrees of cycle angle (0 = firing TDC) */
  open: number;
  close: number;
  /** maximum lift, m */
  lift: number;
  /** head diameter, m (each of the two valves) */
  dia: number;
  /** distance of the pair from the cylinder axis across the engine, m (intake +X, exhaust -X) */
  x: number;
  /** half the spacing of the two valves of a pair along the crankshaft, m */
  z: number;
}

/**
 * Intake valves with the phaser fully retarded, its resting position: they leave their
 * seats 10 deg before TDC and are back on them 90 deg after BDC (lifted a millimetre, 18 deg
 * after TDC and 62 deg after BDC). The phaser moves the whole event up to `PHASER_RANGE` earlier.
 */
export const INTAKE: ValveSpec = { open: 350, close: 630, lift: 0.0105, dia: 0.033, x: 0.0175, z: 0.0185 };
/** Exhaust valves leave their seats 68 deg before BDC and are back on them 24 deg after TDC. */
export const EXHAUST: ValveSpec = { open: 112, close: 384, lift: 0.0095, dia: 0.028, x: -0.0165, z: 0.0175 };
/** How far the phaser can advance the intake camshaft, degrees of crank. */
export const PHASER_RANGE = 50;
/** Each valve leans this far from the cylinder axis: the two sides of the pent roof. */
export const VALVE_TILT = 13 * DEG;

/** Camshaft axes, across the engine and above the crankshaft: each on the line of its valve stems (see model/layout.ts). */
export const CAM_X = { intake: 0.0454, exhaust: -0.0444 };
export const CAM_Y = DECK + 0.1317;

export const IDLE_RPM = 760;
export const REDLINE_RPM = 6500;
export const RATED_RPM = 5500;

/** Overall ratios of the gearbox (with the final drive) in ROAD mode, first to sixth. */
export const GEARS = [13.1, 7.6, 5.0, 3.85, 3.12, 2.6];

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
 * Valve lift (m) at a cycle angle in degrees (0..720), with the camshaft advanced by
 * `advance` degrees of crank. The opening and closing given for a valve are where it
 * leaves and meets its seat; the ramps of the cam keep it nearly shut for the first and
 * last twenty degrees.
 */
export function valveLift(v: ValveSpec, cycleDeg: number, advance = 0): number {
  let a = cycleDeg + advance;
  if (a >= 720) a -= 720;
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
