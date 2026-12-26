import * as THREE from 'three';
import { meshAngle, v3 } from '../../../core/geom';
import { DEG } from '../../../core/mathx';
import {
  BANK,
  BANK_AXIS,
  BORE,
  CRANK_POS,
  CYL_SPACING,
  DEAD_GAP,
  EXHAUST,
  EXHAUST_CRANK,
  INLET,
  INLET_CRANK,
  PER_BANK,
  ROW,
  ROW_Z,
  STROKE,
  TRIANGLE,
} from '../params';

/**
 * Where everything is. All lengths here and in the rest of the model are true
 * metres; the whole model is then drawn at `SCALE`.
 *
 * Each bank has a frame of its own, with its origin in the middle of the
 * bank: +X along the cylinders from the exhaust end to the inlet end, +Y
 * outward from the triangle, Z along the engine. The three banks are the same
 * in their frames, so that every part of a bank is built once and set three
 * times. Each cylinder has the bank's frame, moved to its place in the row.
 */

export const SCALE = 0.42;

export const RB = BORE / 2;
/** distance from the middle of the triangle to the axis of a bank */
export const OUT = TRIANGLE / (2 * Math.sqrt(3));

export function bankMatrix(bank: number, z = 0): THREE.Matrix4 {
  const m = new THREE.Matrix4().makeRotationZ(BANK_AXIS[bank]);
  const a = BANK_AXIS[bank] + Math.PI / 2;
  m.setPosition(OUT * Math.cos(a), OUT * Math.sin(a), z);
  return m;
}

/** A point given in a bank's frame, in the engine's. */
export function bankPoint(bank: number, x: number, y: number, z = 0): THREE.Vector3 {
  return v3(x, y, 0).applyMatrix4(bankMatrix(bank, z));
}

/** A direction given in a bank's frame, in the engine's. */
export function bankDir(bank: number, x: number, y: number): THREE.Vector3 {
  return v3(x, y, 0).applyAxisAngle(v3(0, 0, 1), BANK_AXIS[bank]);
}

/** A point in a cylinder's own frame, in the engine's. */
export const cylToEngine = (cyl: number, p: THREE.Vector3): THREE.Vector3 => bankPoint(BANK[cyl], p.x, p.y, ROW_Z[ROW[cyl]] + p.z);

/** A part of one cylinder, set in all eighteen places. */
export function everyCylinder(g: THREE.BufferGeometry): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (let bank = 0; bank < 3; bank++) for (const z of ROW_Z) out.push(g.clone().applyMatrix4(bankMatrix(bank, z)));
  return out;
}

/** A part of one bank, set three times. */
export const everyBank = (g: THREE.BufferGeometry): THREE.BufferGeometry[] => [0, 1, 2].map((bank) => g.clone().applyMatrix4(bankMatrix(bank)));

/** A part that stands at a crankshaft, drawn round the origin with the bisector of its corner toward +X, set at all three. */
export const everyCrank = (g: THREE.BufferGeometry): THREE.BufferGeometry[] =>
  CRANK_POS.map(([x, y], k) =>
    g
      .clone()
      .rotateZ(inward(k))
      .translate(x, y, 0),
  );

/** Where a crankshaft stands. */
export const crankPoint = (k: number, z = 0): THREE.Vector3 => v3(CRANK_POS[k][0], CRANK_POS[k][1], z);

/** Direction from a crankshaft to the middle of the triangle, rad. */
export const inward = (crank: number): number => Math.atan2(-CRANK_POS[crank][1], -CRANK_POS[crank][0]);

// ───────────────────────────── the cylinder, in its own frame ─────────────────────────────

/** where the ports lie along the liner: from the edge that the crown uncovers first to its outer dead centre */
export const PORTS = {
  exhaust: [-(DEAD_GAP / 2 + STROKE), -(DEAD_GAP / 2 + EXHAUST.edge)] as [number, number],
  inlet: [DEAD_GAP / 2 + INLET.edge, DEAD_GAP / 2 + STROKE] as [number, number],
};
export const LINER = { half: 0.4065, r: 0.074, collar: 0.079, hole: 0.008 };
/**
 * The rods swing out further than the bore is wide, so both ends of a liner
 * are notched over and under them, and the block behind it a little: from the
 * end so far in, and so far to either side along the engine.
 */
export const NOTCH = {
  fork: { half: 0.0465, liner: 0.059, block: 0.036, r: 0.0865 },
  blade: { half: 0.0205, liner: 0.0495, block: 0.004, r: 0.078 },
};
/** the hollows round the liner in the block: exhaust belt, water jacket, air belt, with a land that seals between them */
export const BELT = { exhaust: [-0.205, -0.137] as [number, number], water: [-0.125, 0.143] as [number, number], air: [0.155, 0.203] as [number, number], r: 0.1, waterR: 0.097 };
export const BLOCK = { half: 0.4, y: 0.115, z: 0.79 };
export const INJECTOR = { tip: RB - 0.003, y1: 0.172, r: 0.011 };

// ───────────────────────────── along the outside and the inside of a bank, in its frame ─────────────────────────────

export const MANIFOLD = { x0: -0.24, x1: -0.1, y0: BLOCK.y + 0.0005, y1: 0.215, wall: 0.011, z: 0.76 };
export const TRUNK = { x0: 0.08, x1: 0.22, y0: -0.2, y1: -BLOCK.y - 0.0005, wall: 0.006, z0: -0.77, z1: 0.785 };
/** the housing of a bank's camshaft, its shaft, and the six pumps that stand on it */
export const CAMBOX = { x0: 0.035, x1: 0.145, y0: BLOCK.y + 0.0005, y1: 0.205, wall: 0.009, z: 0.75 };
export const CAM = { x: 0.09, y: 0.156, shaftR: 0.013, baseR: 0.02, lift: 0.009, width: 0.024 };
export const PUMP = { r: 0.024, y1: 0.305, tappet: 0.05 };
export const RACK = { x: 0.122, y: 0.262, r: 0.0055, z: 0.72, travel: 0.018 };
export const HEADER = { x: 0.158, y: 0.235, r: 0.009, z: 0.76 };

// ───────────────────────────── crankcases ─────────────────────────────

/** the face of a crankcase that a bank is bolted to stands this far from its crankshaft */
export const CASE = { face: TRIANGLE / 2 - BLOCK.half, half: 0.137, wall: 0.016, z: 3 * CYL_SPACING + 0.02 };
export const CASE_R = Math.hypot(CASE.face, CASE.half);
export const MAIN_Z: number[] = Array.from({ length: PER_BANK + 1 }, (_, k) => (3 - k) * CYL_SPACING);
export const BULKHEAD = 0.04;
export const MAIN = { r: 0.055, shell: 0.0625, length: 0.078 };
export const PIN = { r: 0.046, length: 0.09 };
export const WEB = { thick: 0.032, counterR: 0.15, tip: 0.062 };
export const SUMP = { y0: -1.075, half: 0.17, wall: 0.014 };
export const OIL_POOL = { floor: SUMP.y0 + SUMP.wall + 0.0005, height: 0.13, half: SUMP.half - 0.016 };

// ───────────────────────────── phasing gears ─────────────────────────────

const MODULE = 0.00866;
const gearOf = (teeth: number) => ({ teeth, r: (MODULE * teeth) / 2 });
export const GEARS = {
  z: -0.925,
  width: 0.06,
  crank: gearOf(44),
  output: gearOf(44),
  /** between an upper crankshaft and the output: one gear, so that these two turn the same way */
  upper: gearOf(36),
  /** between the lower crankshaft and the output: two, so that it turns the other way */
  lower: gearOf(20),
};
/** half-way from each upper crankshaft to the middle */
export const UPPER_IDLER = [0, 1].map((k) => v3(CRANK_POS[k][0] / 2, CRANK_POS[k][1] / 2, GEARS.z));
/** The two idlers above the lower crankshaft stand a little to the side, so that the chain of centres is as long as it has to be. */
export const LOWER_IDLER = ((): THREE.Vector3[] => {
  const y0 = CRANK_POS[2][1];
  const reach = GEARS.crank.r + GEARS.lower.r;
  const rise = (-y0 - 2 * GEARS.lower.r) / 2;
  const side = Math.sqrt(reach * reach - rise * rise);
  return [v3(side, y0 + rise, GEARS.z), v3(side, -rise, GEARS.z)];
})();
/** Rotation of every gear about its own axis for a crank angle, so that the teeth run into each other: the whole train follows from the output gear in the middle. */
export function gearAngles(theta: number): { output: number; upper: number[]; lower: number[]; crank: number[] } {
  const dir = (a: THREE.Vector3, b: THREE.Vector3) => Math.atan2(b.y - a.y, b.x - a.x);
  const mid = v3(0, 0, 0);
  const output = -theta;
  const upper = UPPER_IDLER.map((p) => meshAngle(output, GEARS.output.teeth, GEARS.upper.teeth, dir(mid, p)));
  const near = meshAngle(output, GEARS.output.teeth, GEARS.lower.teeth, dir(mid, LOWER_IDLER[1]));
  const far = meshAngle(near, GEARS.lower.teeth, GEARS.lower.teeth, dir(LOWER_IDLER[1], LOWER_IDLER[0]));
  const crank = [
    ...UPPER_IDLER.map((p, k) => meshAngle(upper[k], GEARS.upper.teeth, GEARS.crank.teeth, dir(p, crankPoint(k)))),
    meshAngle(far, GEARS.lower.teeth, GEARS.crank.teeth, dir(LOWER_IDLER[0], crankPoint(2))),
  ];
  return { output, upper, lower: [far, near], crank };
}
export const GEARCASE = { z0: -1.03, z1: -(CASE.z + 0.0005), wall: 0.016, r: 0.235 };
export const COUPLING = { z0: -1.15, z1: GEARCASE.z0 - 0.012, r: 0.14, shaftR: 0.042 };

// ───────────────────────────── blower, at the free end ─────────────────────────────

export const BLOWER = {
  r: 0.197,
  /** the wheel, and the casing round it */
  z0: 1.1,
  z1: 1.24,
  scrollR: 0.27,
  scroll: 0.075,
  eye: 0.115,
  /** the ring of screens that the back of the wheel draws from */
  back: [0.965, 1.055] as [number, number],
  backR: 0.17,
  filter: [1.33, 1.5] as [number, number],
  filterR: 0.25,
  gearbox: [0.862, 0.945] as [number, number],
};
/** The two thin shafts to the blower come out of the middle of the upper idler gears and run the whole length of the engine, inside the triangle. */
export const BLOWER_SHAFT = { r: 0.011, tube: 0.021, at: [0, 1].map((k) => v3(CRANK_POS[k][0] / 2, CRANK_POS[k][1] / 2, 0)), z0: GEARCASE.z1 + 0.001, z1: BLOWER.gearbox[0] + 0.02, breaks: 0.1 };
/** the middle of the front end of each air trunk */
export const trunkEnd = (bank: number): THREE.Vector3 => bankPoint(bank, (TRUNK.x0 + TRUNK.x1) / 2, (TRUNK.y0 + TRUNK.y1) / 2, TRUNK.z1);
export const trunkAngle = (bank: number): number => {
  const p = trunkEnd(bank);
  return Math.atan2(p.y, p.x);
};
/** From the scroll of the blower back into an air trunk. */
export function deliveryPath(bank: number): THREE.Vector3[] {
  const a = trunkAngle(bank);
  const at = (r: number, z: number) => v3(r * Math.cos(a), r * Math.sin(a), z);
  const e = trunkEnd(bank);
  const r = Math.hypot(e.x, e.y);
  return [at(BLOWER.scrollR + 0.005, 1.1), at(BLOWER.scrollR + 0.005, 1.02), at(r + 0.014, 0.91), at(r, 0.85), at(r, TRUNK.z1 - 0.004)];
}

// ───────────────────────────── exhaust ─────────────────────────────

export const DRUM = { y: 0.87, r: 0.155, wall: 0.008, z: 0.56 };
export const STACK = { r: 0.105, wall: 0.006, top: 1.62, z: 0.02 };
export const PIPE = { r: 0.062, wall: 0.007 };
/** the three risers from the manifold of the upper bank */
export const RISER_Z = [0.35, 0.02, -0.31];
/** Along z, where the long pipes from the two other banks climb to the drum. */
export const LONG_PIPE_Z = [-0.12, 0, -0.44];
export function exhaustPipePath(bank: number): THREE.Vector3[] {
  const z = LONG_PIPE_Z[bank];
  const x = (MANIFOLD.x0 + MANIFOLD.x1) / 2;
  const from = bankPoint(bank, x, MANIFOLD.y1 - 0.004, z);
  const out = bankPoint(bank, x, MANIFOLD.y1 + 0.05, z);
  if (bank === 0) return [from, out, v3(-0.74, -0.47, z), v3(-0.93, -0.12, z), v3(-0.945, 0.36, z), v3(-0.7, 0.74, z), v3(-DRUM.r + 0.004, DRUM.y, z)];
  return [from, out, v3(0.84, -0.13, z), v3(0.945, 0.2, z), v3(0.92, 0.5, z), v3(0.6, 0.8, z), v3(DRUM.r - 0.004, DRUM.y, z)];
}

// ───────────────────────────── the rest of the plant ─────────────────────────────

export const FLOOR = -1.25;
/** Whatever stands on the floor begins this far above it, m: seen from inside through a cut, an underside level with the floor flickers. */
export const FLOOR_GAP = 0.003;
export const SKID = { x: 0.42, w: 0.13, top: -1.11, z0: -2.2, z1: 1.25, legs: [0.53, -0.53] };
export const GENERATOR = { z0: -2.12, z1: -1.18, r: 0.48, wall: 0.05, armatureR: 0.29, commutatorR: 0.2, box: { y: 0.545, w: 0.42, h: 0.13, d: 0.34, z: -1.5 } };
export const PUMPS = { z0: CASE.z + 0.012, z1: 1.0, r: 0.1, water: { z0: 1.0003, z1: 1.11, r: 0.125 } };
export const OIL_COOLER = { x: 0.68, y: -0.93, r: 0.085, z0: 0.05, z1: 0.95 };
export const OIL_FILTER = { x: 0.68, z: -0.28, r: 0.09, y0: -1.06, y1: -0.66 };
export const GOVERNOR = { x: 0.29, y0: OUT + BLOCK.y + 0.0005, h: 0.25, w: 0.13, d: 0.15, z: 0.68 };
/** at the upper left corner of the frame of hot pipes, in front of the crankcases */
export const THERMOSTAT = v3(-0.8, 0.98, 0.87);
export const RADIATOR = { x0: -1.7, x1: -0.6, y0: -0.5, y1: 0.6, z0: -2.44, z1: -2.35, fanR: 0.47, hub: v3(-1.15, 0.05, -2.2) };
export const HEADER_TANK = { y0: 0.63, y1: 0.83, z0: -2.62, z1: -2.17, wall: 0.008 };
export const CARDAN = { from: v3(CRANK_POS[0][0], CRANK_POS[0][1], -1.12), to: v3(-1.15, 0.05, -2.06), r: 0.03 };
export const LOAD_BANK = { x0: 1.2, x1: 2.05, z0: -2.5, z1: -1.45, y1: 0.42, fanR: 0.34 };
export const BATTERY = { x0: -2.0, x1: -1.4, z0: -1.75, z1: -0.95, y1: -0.72 };
export const TANK = { x0: -2.05, x1: -1.3, z0: -0.75, z1: 0.8, y1: -0.47, wall: 0.01 };
const FUEL_FLOOR = FLOOR + FLOOR_GAP + 0.06 + TANK.wall + 0.002;
export const TANK_FUEL = { floor: FUEL_FLOOR, fullHeight: TANK.y1 - TANK.wall - 0.03 - FUEL_FLOOR };
export const TRANSFER_PUMP = v3(-1.08, -1.0, 0.1);
/** one of the six driven axles of the locomotive, with its motor hung on it; the axle lies along z on two trestles, which hold the wheels just clear of the rails */
export const WHEELS = { x: 2.0, y: FLOOR + FLOOR_GAP + 0.17 + 0.545 + 0.012, r: 0.545, z: [0.62, -0.88] as [number, number], railTop: FLOOR + FLOOR_GAP + 0.17 };
export const MOTOR_GEAR = { pinion: { teeth: 21, r: (0.62 * 21) / 80 }, wheel: { teeth: 59, r: (0.62 * 59) / 80 }, z: 0.42, width: 0.09 };
export const MOTOR = { x: WHEELS.x - 0.62, r: 0.27, z0: -0.72, z1: 0.32 };
export const FIGURE = v3(-1.2, FLOOR, 1.75);

export { EXHAUST_CRANK, INLET_CRANK };
/** Rotation of a piston and of a rod's frame for the inlet end: the same parts, turned round. */
export const HALF_TURN = 180 * DEG;
