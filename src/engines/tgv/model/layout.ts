import * as THREE from 'three';
import { TEETH, WHEEL_R } from '../params';

/**
 * Where everything is. All of the model is drawn in metres, as on the train
 * itself: x to its right-hand side, y up from the top of the rail, z to the
 * rear, with the middle of the power car (halfway between its bogies) at
 * z = 0. The nose is at -z. One scale at the root brings the whole down to
 * the size of the bench.
 *
 * Wheelbase, distance of the bogies, width, height, wheels and gears are
 * those of the real power car. The order of the apparatus in the body follows
 * what the sources tell of it; its exact places are not published, and are
 * chosen here so that everything finds room.
 */
export const SCALE = 0.17;
/** height of the rail in the world of the bench */
export const RAIL_Y = -0.42;
/** the floor of the testing plant below the rail, m */
export const PIT = 1.62;
export const FLOOR_Y = RAIL_Y - PIT * SCALE;
/** A place on the train, in the world of the bench. */
export const toWorld = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x * SCALE, RAIL_Y + y * SCALE, z * SCALE);

// ───────────────────────────── running gear ─────────────────────────────

export const WHEEL = { r: WHEEL_R, flange: WHEEL_R + 0.028, x0: 0.68, x1: 0.815 };
export const BOGIES = [-7, 7];
export const HALF_BASE = 1.5;
/** axles from the front to the back; `turn` is -1 where the drive is the other way about, because the motor hangs on the other side */
export const AXLES = BOGIES.flatMap((z) => [
  { z: z - HALF_BASE, bogie: z, turn: 1 },
  { z: z + HALF_BASE, bogie: z, turn: -1 },
]);
/** the drive of one axle, in the frame of that axle: places as [z, y], y from the rail */
export const DRIVE = {
  axle: [0, WHEEL_R] as [number, number],
  shaft: [0.3, 0.754] as [number, number],
  motor: [0.669, 0.908] as [number, number],
  /** planes of the two pairs of gears */
  bodyX: 0.53,
  axleX: -0.36,
  width: 0.1,
};
const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const upper = dist(DRIVE.shaft, DRIVE.motor);
const lower = dist(DRIVE.axle, DRIVE.shaft);
/** pitch radii of the gears */
export const GEARS = {
  motor: (upper * TEETH.motor) / (TEETH.motor + TEETH.body),
  body: (upper * TEETH.body) / (TEETH.motor + TEETH.body),
  pinion: (lower * TEETH.pinion) / (TEETH.pinion + TEETH.axle),
  axle: (lower * TEETH.axle) / (TEETH.pinion + TEETH.axle),
};
export const MOTOR = { r: 0.33, x0: -0.2, x1: 0.46 };
/** rollers of the plant under the four axles */
export const ROLLER = { r: 0.7, x0: 0.722, x1: 0.85 };

// ───────────────────────────── body ─────────────────────────────

export const FRONT = -12;
export const BACK = 10.15;
export const FLOOR = { y0: 1.3, y1: 1.36 };
export const CAB = { back: -7.8, floor: 1.58 };
/** the raised part of the roof over the brake resistors */
export const FAIRING = { z0: -8.85, z1: -2.35, top: 4.02 };
export const WIRE_Y = 5.08;

// ───────────────────────────── apparatus, by its place along the body ─────────────────────────────

/** racks of thyristors and diodes, one for each bogie */
export const RACKS = [
  { z0: -7.5, z1: -5.95 },
  { z0: 5.45, z1: 7 },
];
export const RACK = { x0: -0.55, x1: 0.55, y0: 1.36, y1: 3.12, face: 0.42, rows: [2.9, 2.6, 2.3, 2.0] };
export const BLOWERS = [-5.0, 7.95];
export const COMMON = { z0: -4.1, z1: -2.45 };
/** smoothing coils under the floor, one for each bogie */
export const COILS = [-3.55, 3.55];
export const TRAFO = { z0: -1.9, z1: 1.7, y0: 0.62, y1: 2.5, x: 0.98, limbs: [-0.85, 0.65], core: 0.2, limbY: [0.98, 2.06] as [number, number] };
export const COOLER = { z0: 2.15, z1: 3.05 };
export const COMPRESSOR = { z: 4.2 };
export const BATTERY = { z0: 8.75, z1: 9.75 };
export const RESISTORS = [
  { z0: -7.75, z1: -5.55 },
  { z0: -5.2, z1: -3.0 },
];

/** pantographs: foot of the lower arm, which way the knee points, and the height of the pan when folded */
export const PANTOS = [
  { z: 6.7, knee: -1, ac: true },
  { z: -1.75, knee: 1, ac: false },
];
export const PANTO = { base: 3.86, lower: 1.22, upper: 1.42, head: -0.24, folded: 0.24 };
export const HV_BREAKER = { z: 3.1 };
export const BUSHING = { z: 0.9, x: 0 };
/** where the plant holds the train */
export const DRAWBAR = { y: 1.0, post: 11.6 };

export { block, eyeX, latheY, latheZ, pinX, plateX, plateY, plateZ, polygon, studs } from '../../shared/solids';
