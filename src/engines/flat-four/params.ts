import { DEG } from '../../core/mathx';

/**
 * Geometry and timing shared by the simulation and the 3D model, so that what
 * is drawn is exactly what is computed. Dimensions follow a Lycoming O-360
 * class engine (5.9 litre, direct drive, 180 hp at 2700 rpm). Lengths in metres.
 *
 * Axes: +Z is the crankshaft axis pointing forward to the propeller, +Y is up,
 * +X is the left bank (cylinders 2 and 4). Seen from the pilot's seat the
 * crankshaft turns clockwise, which is a positive rotation about +Z.
 */

export const N_CYL = 4;

export const BORE = 0.13018;
export const STROKE = 0.11113;
export const CRANK_R = STROKE / 2;
export const ROD = 0.1715;
export const COMPRESSION_RATIO = 8.5;

export const PISTON_AREA = (Math.PI / 4) * BORE * BORE;
export const V_DISP = PISTON_AREA * STROKE; // per cylinder
export const V_CLEAR = V_DISP / (COMPRESSION_RATIO - 1);
export const V_DISP_TOTAL = V_DISP * N_CYL;

/** Crank angle (deg, 0..720) at which each cylinder is at firing TDC. Firing order 1-3-2-4. */
export const FIRE_ANGLE = [0, 360, 180, 540];
/** +1: left bank (+X), -1: right bank (-X). Odd-numbered cylinders are on the right. */
export const SIDE = [-1, 1, -1, 1];
/** Position of each cylinder axis along the crankshaft. The banks are staggered. */
export const CYL_Z = [0.12, 0.075, -0.075, -0.12];
/** Direction of each crank pin at crank angle zero (rad, measured from +X about +Z). */
export const PIN_PHASE = [Math.PI, 0, 0, Math.PI];

/** Distance from piston pin to piston crown. */
export const COMPRESSION_HEIGHT = 0.04;
/** Distance from crank axis to piston crown at TDC, which is also the cylinder deck. */
export const DECK = CRANK_R + ROD + COMPRESSION_HEIGHT;
/** Height of the combustion chamber above the deck (flat roof with chamfered edge). */
export const CHAMBER_HEIGHT = 0.0155;
export const ROOF = DECK + CHAMBER_HEIGHT;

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

/** Intake opens 20 deg before TDC and closes 60 deg after BDC. */
export const INTAKE: ValveSpec = { open: 340, close: 600, lift: 0.0115, dia: 0.049, z: -0.033 };
/** Exhaust opens 65 deg before BDC and closes 20 deg after TDC. */
export const EXHAUST: ValveSpec = { open: 115, close: 380, lift: 0.011, dia: 0.043, z: 0.033 };

/** Fixed magneto timing, degrees before TDC. */
export const SPARK_ADVANCE = 25;
/** The impulse coupling delays the spark to just before TDC while cranking. */
export const IMPULSE_ADVANCE = 2;
export const IMPULSE_RPM = 420;

/** Camshaft axis position (it lies above the crankshaft). */
export const CAM_Y = 0.118;
/** Rocker ratio: valve lift / cam lift. */
export const ROCKER_RATIO = 1.25;

export const PROP_DIAMETER = 1.93;
export const PROP_RADIUS = PROP_DIAMETER / 2;
export const PROP_BLADES = 2;
export const PITCH_MIN = 13.5; // governor low-pitch stop, deg at 75% radius
export const PITCH_MAX = 33; // governor high-pitch stop
export const PITCH_MANUAL_MIN = 0;
export const PITCH_MANUAL_MAX = 45;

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

/** Valve lift (m) at a cycle angle in degrees (0..720). */
export function valveLift(v: ValveSpec, cycleDeg: number): number {
  let a = cycleDeg;
  // the exhaust event straddles nothing, but keep the wrap general
  if (a < v.open && a + 720 < v.close) a += 720;
  if (a <= v.open || a >= v.close) return 0;
  const s = (a - v.open) / (v.close - v.open);
  return v.lift * Math.pow(Math.sin(Math.PI * s), 1.5);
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

/**
 * Which magneto fires which plug. Each magneto fires one plug in every
 * cylinder, top plugs on one bank and bottom plugs on the other, so that a
 * failed magneto still leaves one working plug per cylinder.
 * Plug index 0 = top, 1 = bottom.
 */
export function plugOfMagneto(mag: 'L' | 'R', cyl: number): 0 | 1 {
  const rightBank = SIDE[cyl] < 0;
  if (mag === 'L') return rightBank ? 1 : 0;
  return rightBank ? 0 : 1;
}
