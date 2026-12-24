import * as THREE from 'three';
import { BORE, PISTON_ROD, VALVES } from '../params';
import { CRANK, GEAR, ROD } from '../linkgear';

/**
 * Where everything is. The model is drawn in metres, as on the engine itself:
 * x to starboard, which is the side it is worked from, y up from the middle
 * of the shaft, z aft, with the high pressure cylinder at z = 0. Most of it
 * is measured off the longitudinal section in the American Bureau of
 * Shipping's history. One scale at the root brings it down to the bench.
 */
export const SCALE = 0.2;
/** height of the shaft, and the place of the HP cylinder along the bench, in the world of the bench */
export const SHAFT_Y = -0.42;
export const FORE = -0.66;
/** underside of the ship's double bottom, just below the tips of the propeller, m */
export const KEEL = -2.92;
export const FLOOR_Y = SHAFT_Y + KEEL * SCALE;

export const toWorld = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x * SCALE, SHAFT_Y + y * SCALE, FORE + z * SCALE);

// ───────────────────────────── cylinders ─────────────────────────────

/** the height of each piston's middle above its crosshead pin */
export const PISTON_REACH = 2.235;
export const CYL = {
  z: [0, 1.905, 4.191],
  r: BORE.map((d) => d / 2),
  wall: [0.034, 0.036, 0.042],
  /** inside of the bottom, and the face the covers sit on */
  bottom: 3.93,
  top: 5.5,
  /** underside of the cylinder feet, on which the columns bear */
  foot: 3.83,
  /** height of the cover's inner face */
  cover: 5.417,
  piston: 0.24,
};
export const outerR = (k: number): number => CYL.r[k] + CYL.wall[k];
/** highest and lowest place of a piston's middle */
export const PISTON_TOP = ROD + CRANK + PISTON_REACH;
export const PISTON_LOW = ROD - CRANK + PISTON_REACH;

/**
 * Valves and their chests. The HP valve is a piston valve in a round chest;
 * the other two are flat boxes that slide on a face in front of their
 * cylinder.
 */
export const CHEST = {
  /** the valve rods, before each cylinder */
  z: [-0.874, 1.05, 2.891],
  /** middle of the valves */
  y: 4.7,
  /** from the middle to the near edge of the ports */
  port: [0.33, 0.15, 0.15],
  /** the face the flat valves slide on */
  face: [0, 1.175, 3.016],
  /** inner side of the wall opposite */
  front: [-1.175, 0.8, 2.63],
  /** half the width of the ports, and of the inside of the chest */
  half: [0.17, 0.41, 0.625],
  inside: [0.45, 0.47, 0.7],
  wall: 0.035,
  bottom: 3.94,
  valveR: 0.168,
  rod: 0.045,
};
/** half the height of the way out in the middle of the face */
export const EXHAUST_HALF = 0.1;
/** from the middle of a valve to its outer edge, and to the edge of the hollow in it */
export const valveOut = (k: number): number => CHEST.port[k] + VALVES[k].port + (VALVES[k].type === 'out' ? VALVES[k].lap : VALVES[k].exhaustLap);
export const valveIn = (k: number): number => CHEST.port[k] - (VALVES[k].type === 'out' ? VALVES[k].exhaustLap : VALVES[k].lap);

/** the opening through which the used steam goes to the condenser, on the port side */
export const OUTLET = { x: -1.03, y: 4.25, z: 3.45, r: 0.385 };

/** one casing round all three: an oval of sheet iron over magnesia */
export const LAGGING = { r: 1.03, t: 0.055, z0: -0.31, z1: 4.191, y0: 3.79, y1: 5.63 };

// ───────────────────────────── running gear ─────────────────────────────

export const SHAFT_R = 0.1745;
export const PIN = { r: 0.1745, half: 0.196 };
export const WEB = { from: 0.195, to: 0.42, rMain: 0.33, rPin: 0.345 };
export const CROSSHEAD = { half: 0.1325, x: 0.17, up: 0.19, down: 0.21, pinR: 0.1, pin: 0.345, lpPin: 0.475 };
export const GUIDE = { x: -0.4, y0: 1.5, y1: 3.37, half: 0.2675 };
export const BIG_END = { half: 0.19, x: 0.3, up: 0.27, down: 0.295 };
/** the eccentrics of each valve: the ahead one forward of the valve rod, the astern one aft of it */
export const ECC = { off: 0.066, half: 0.059, r: 0.3, strap: 0.352 };
/** planes of the link gear, from the middle of the valve rod: bars of the link, forks of the eccentric rods, drag links */
export const LINK = { bar0: 0.052, bar1: 0.09, h: 0.055, reach: 0.365, fork0: 0.112, fork1: 0.15, drag0: 0.172, drag1: 0.206, pinR: 0.034 };
export const REVERSE = { ...GEAR.shaft, r: 0.062, z0: -1.12, z1: 3.16, lever: { z: 0.66, length: 0.36, angle: Math.atan2(-0.795, -0.607) }, wheel: { x: 1.42, y: 1.35, r: 0.3, crank: 0.192 } };

/** beams that work the pumps from the LP crosshead */
export const BEAM = { x: -1.42, y: 1.97, arm: 1.44, tail: 0.86, link: 0.42, z0: 0.372, z1: 0.408, linkZ0: 0.42, linkZ1: 0.462 };
export const PUMP = { x: -2.26, z: CYL.z[2], r: 0.3, link: 0.4, bottom: -0.82, top: 0.7, /** from the pump's crosshead to the middle of its bucket */ reach: 1.797, bilge: 0.47, bilgeR: 0.075 };

// ───────────────────────────── frame ─────────────────────────────

export const BED = { bottom: -0.98, top: 0.12, in: 1.0, out: 1.67, z0: -1.16, z1: 5.07 };
/** main bearings, from forward to aft */
export const BEARINGS: [number, number][] = [
  [-0.735, -0.45],
  [0.48, 0.86],
  [1.19, 1.465],
  [2.38, 2.74],
  [3.43, 3.75],
  [4.64, 5.04],
];
export const COUPLING = { z0: 3.17, z1: 3.396, r: 0.34 };
/** the columns at each cylinder: outline of the back one as (x, y), the front one is its mirror image */
export const COLUMN = { foot: 0.33, head: 0.27, top: 3.83 };
/** where the outer face of a back column is at a height */
export const columnFace = (y: number): number => (y > 0.5 ? -1.55 + (0.53 * (y - 0.5)) / 3.3 : -1.62 + (0.07 * (y - 0.12)) / 0.38);
export const TURNING = { z: 5.19, r: 0.84, teeth: 96, width: 0.16, worm: 0.072 };
export const FLANGE = { z0: 5.3, z1: 5.385, r: 0.34 };
export const THRUST = { z0: 5.72, z1: 6.78, collarR: 0.47, collar: 0.13, z: 6.25 };
export const STERN = { z0: 7.3, z1: 7.95, r: 0.36 };
export const PROP = { z: 8.62, r: 2.82, hubR: 0.46, hubHalf: 0.42, blades: 4 };
export const TANK_TOP = { y: -0.98, x: 3.3, z0: -2.5, z1: 7.25 };

// ───────────────────────────── plant ─────────────────────────────

export const CONDENSER = { x: -2.28, y: 1.35, r: 0.74, t: 0.024, z0: -0.7, z1: 2.95, head: 0.34 };
/** where the exhaust pipe comes down on it */
export const INLET = { z: 2.36, r: 0.4 };
/** water that has gathered in its bottom, height above the shell's lowest place */
export const HOTWELL = 0.16;
export const THROTTLE = { x: 0, y: CHEST.y, z: -1.53 };
export const STATION = { x: 1.95, y: -0.28 };

/** Bore of the glands. */
export const ROD_R = PISTON_ROD / 2;
