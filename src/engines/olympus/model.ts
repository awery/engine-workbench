import * as THREE from 'three';
import { box, cylinder, extrude, inverted, merge, placed, rodBetween, roundedRect, signedVolume, subtract, sweepPipe, sweepRod, v3 } from '../../core/geom';
import { type BearingSpec, type RowSpec, bladeRow, latheZ, polar, strut, wallRadius } from '../shared/blading';
import { A8_MAX, A8_MIN, SIZING } from './cycle';
import { WEDGE } from './intake';

export { type BearingSpec, type RowSpec, bearingGeometry, bladeGeometry, bladeRow, latheZ, polar } from '../shared/blading';

/**
 * Geometry of the Olympus 593 with its intake and its nozzles, in metres at
 * full size: 10.5 m from the front edge of the intake to the end of the
 * secondary nozzle, of which the engine itself is 4 m. It lies along Z: air
 * enters at +Z and leaves toward -Z; Y is up and both shafts turn about the Z
 * axis. The view draws it at SCALE, so that it stands on the bench with the
 * other engines.
 *
 * The engine's length and diameter, the numbers of stages, burners, petals and
 * jacks, and the angles of the buckets are the real ones. The intake's height
 * comes out of its own physics: at Mach 2 the shock from the wedge must fall
 * on the lower lip. The insides are drawn after published cutaways, and the
 * blade counts are plausible, not taken from drawings.
 */

export const SCALE = 0.33;

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** A ring between two radii and two stations along the axis. */
const ring = (z0: number, z1: number, r0: number, r1: number, segments = 72): THREE.BufferGeometry =>
  latheZ(
    [
      [z0, r0],
      [z1, r0],
      [z1, r1],
      [z0, r1],
    ],
    segments,
  );

/** A wall of revolution of even thickness from a profile running front to back; it grows outward. */
function shell(profile: [number, number][], t: number, segments = 96): THREE.BufferGeometry {
  const back = profile.map(([z, r]) => [z, r + t] as [number, number]).reverse();
  return latheZ([...profile, ...back], segments);
}

/** A closed solid the right way out, whichever way its triangles were wound. */
const outward = (g: THREE.BufferGeometry): THREE.BufferGeometry => (signedVolume(g) < 0 ? inverted(g) : g);

/** A shape drawn from the side as (z, y) and carried across x from x0 to x1. */
function sideSolid(outline: [number, number][], x0: number, x1: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  // the shape's x becomes the engine's z; its extrusion runs toward -x
  return extrude(shape, x1 - x0, 0, 2).rotateY(-Math.PI / 2).translate(x1, 0, 0);
}

/** A curved panel of a given thickness, closed on all six sides, from its two faces given over u and v in 0..1. */
function panel(inner: (u: number, v: number) => THREE.Vector3, outer: (u: number, v: number) => THREE.Vector3, nu: number, nv: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    for (const p of [a, b, c, a, c, d]) pos.push(p.x, p.y, p.z);
  };
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const [u0, u1, w0, w1] = [i / nu, (i + 1) / nu, j / nv, (j + 1) / nv];
      quad(outer(u0, w0), outer(u1, w0), outer(u1, w1), outer(u0, w1));
      quad(inner(u0, w1), inner(u1, w1), inner(u1, w0), inner(u0, w0));
    }
  }
  for (let i = 0; i < nu; i++) {
    const [u0, u1] = [i / nu, (i + 1) / nu];
    quad(inner(u0, 0), inner(u1, 0), outer(u1, 0), outer(u0, 0));
    quad(outer(u0, 1), outer(u1, 1), inner(u1, 1), inner(u0, 1));
  }
  for (let j = 0; j < nv; j++) {
    const [w0, w1] = [j / nv, (j + 1) / nv];
    quad(outer(0, w0), outer(0, w1), inner(0, w1), inner(0, w0));
    quad(inner(1, w0), inner(1, w1), outer(1, w1), outer(1, w0));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return smooth(outward(g));
}

/** Normals averaged across neighbouring facets that lie nearly in line, kept sharp at the edges. */
function smooth(g: THREE.BufferGeometry, angle = 0.5): THREE.BufferGeometry {
  const pos = g.attributes.position;
  const n = pos.count;
  const face: THREE.Vector3[] = [];
  const at = new Map<string, number[]>();
  const key = (i: number) => `${Math.round(pos.getX(i) * 1e5)},${Math.round(pos.getY(i) * 1e5)},${Math.round(pos.getZ(i) * 1e5)}`;
  const p = (i: number) => v3(pos.getX(i), pos.getY(i), pos.getZ(i));
  for (let t = 0; t < n / 3; t++) {
    const a = p(3 * t);
    face.push(p(3 * t + 1).sub(a).cross(p(3 * t + 2).sub(a)).normalize());
    for (let k = 0; k < 3; k++) {
      const id = key(3 * t + k);
      const list = at.get(id);
      if (list) list.push(t);
      else at.set(id, [t]);
    }
  }
  const nor = new Float32Array(n * 3);
  const limit = Math.cos(angle);
  const sum = v3();
  for (let i = 0; i < n; i++) {
    const own = face[Math.floor(i / 3)];
    sum.set(0, 0, 0);
    for (const t of at.get(key(i)) ?? []) if (face[t].dot(own) > limit) sum.add(face[t]);
    if (sum.lengthSq() < 1e-12) sum.copy(own);
    sum.normalize();
    nor.set([sum.x, sum.y, sum.z], 3 * i);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

// ───────────────────────────── the intake ─────────────────────────────

/** Where the engine begins: everything ahead of this is intake. */
export const FACE = { z: 2.02, r: 0.605 };
/** half the width of the intake's mouth and duct */
export const DUCT_HALF = 0.6;

/** The roof: a fixed wedge from the front edge, then two movable ramps with a gap between them. */
export const ROOF = {
  /** the front edge */
  z0: 5.1,
  y0: 0.58,
  /** hinge of the front ramp, at the end of the wedge */
  zHinge: 4.55,
  yHinge: 0.58 - 0.55 * Math.tan(WEDGE * DEG),
  rampLength: 0.8,
  /** hinge of the rear ramp, at the end of the duct's straight part */
  zRear: 2.74,
  yRear: 0.585,
  rearLength: 0.9,
  /** how far the front end of the rear ramp stands above the end of the front one: the gap draws off the slow air along the roof */
  step: 0.022,
};
/** The floor: a sharp lip well behind the front edge of the roof, then the spill door. */
export const FLOOR = { zLip: 3.73, yLip: -0.41, zDoor: 3.26, yDoor: -0.525, doorLength: 0.5, doorRest: 9 * DEG, doorSwing: 28 * DEG, zEnd: ROOF.zRear, yEnd: -0.6 };

/** End of the front ramp with the ramp turned `deg` degrees below the wedge. */
export function rampEnd(deg: number): { z: number; y: number } {
  const a = (WEDGE + deg) * DEG;
  return { z: ROOF.zHinge - ROOF.rampLength * Math.cos(a), y: ROOF.yHinge - ROOF.rampLength * Math.sin(a) };
}
/** Angle of the rear ramp, radians: its front end follows the end of the front ramp. */
export const rearRampAngle = (deg: number): number => Math.asin((ROOF.yRear - rampEnd(deg).y - ROOF.step) / ROOF.rearLength);
/** Height of the roof the air sees at a station, with the ramps at `deg` degrees. */
export function roofY(z: number, deg: number): number {
  const e = rampEnd(deg);
  if (z >= ROOF.zHinge) return ROOF.y0 - (ROOF.z0 - z) * Math.tan(WEDGE * DEG);
  if (z >= e.z) return ROOF.yHinge + ((e.y - ROOF.yHinge) * (ROOF.zHinge - z)) / (ROOF.zHinge - e.z);
  return e.y + ((ROOF.yRear - e.y) * (e.z - z)) / (e.z - ROOF.zRear);
}
/** Height of the floor the air sees at a station behind the lip, the door shut. */
export function floorY(z: number): number {
  if (z >= FLOOR.zDoor) return FLOOR.yLip + ((FLOOR.yDoor - FLOOR.yLip) * (FLOOR.zLip - z)) / (FLOOR.zLip - FLOOR.zDoor);
  return Math.max(FLOOR.yEnd, FLOOR.yDoor + ((FLOOR.yEnd - FLOOR.yDoor) * (FLOOR.zDoor - z)) / (FLOOR.zDoor - FLOOR.zEnd));
}

const WALL = 0.04;
/** The two side walls: their front edges sweep back from the edge of the roof to the lip, along the shock at Mach 2. */
export function intakeWallsGeometry(): THREE.BufferGeometry {
  const outline: [number, number][] = [
    [ROOF.z0, ROOF.y0 + 0.004],
    [FLOOR.zLip, FLOOR.yLip - 0.012],
    [3.3, -0.62],
    [ROOF.zRear - 0.01, -0.68],
    [ROOF.zRear - 0.01, 0.72],
    [4.35, 0.72],
    [4.8, 0.66],
  ];
  return merge([sideSolid(outline, DUCT_HALF, DUCT_HALF + WALL), sideSolid(outline, -DUCT_HALF - WALL, -DUCT_HALF)]);
}
/** The fixed wedge at the front of the roof and, behind it, the skin over the space the ramps' machinery works in. */
export function wedgeGeometry(): THREE.BufferGeometry {
  const h = DUCT_HALF - 0.0005;
  return merge([
    sideSolid(
      [
        [ROOF.z0, ROOF.y0],
        [ROOF.zHinge + 0.02, ROOF.yHinge + 0.0025],
        [ROOF.zHinge + 0.02, ROOF.yHinge + 0.04],
        [4.72, 0.655],
        [ROOF.z0, ROOF.y0 + 0.004],
      ],
      -h,
      h,
    ),
    sideSolid(
      [
        [4.76, 0.647],
        [4.62, 0.58],
        [4.55, 0.655],
        [4.38, 0.694],
        [ROOF.zRear - 0.01, 0.694],
        [ROOF.zRear - 0.01, 0.72],
        [4.35, 0.72],
      ],
      -h,
      h,
    ),
    // the bulkhead the rear ramp is hinged on
    sideSolid(
      [
        [ROOF.zRear + 0.03, 0.695],
        [ROOF.zRear + 0.03, ROOF.yRear + 0.045],
        [ROOF.zRear - 0.01, ROOF.yRear + 0.045],
        [ROOF.zRear - 0.01, 0.695],
      ],
      -h,
      h,
    ),
  ]);
}
/** The front ramp, lying aft from its hinge at the origin along -Z; the ribs on its back carry the load to the actuators. */
export function frontRampGeometry(): THREE.BufferGeometry {
  const h = DUCT_HALF - 0.006;
  const L = ROOF.rampLength;
  const parts = [
    sideSolid(
      [
        [0, 0],
        [-L, 0],
        [-L, 0.012],
        [-L + 0.05, 0.024],
        [0.008, 0.024],
      ],
      -h,
      h,
    ),
  ];
  for (const x of [-0.5, -RAMP_JACK.x, 0, RAMP_JACK.x, 0.5]) {
    parts.push(
      sideSolid(
        [
          [-0.05, 0.023],
          [-L + 0.06, 0.023],
          [-L + 0.09, 0.05],
          [RAMP_JACK.along, 0.075],
          [-0.12, 0.05],
        ],
        x - 0.008,
        x + 0.008,
      ),
    );
  }
  return merge(parts);
}
/** The rear ramp, reaching forward from its hinge at the origin along +Z. */
export function rearRampGeometry(): THREE.BufferGeometry {
  const h = DUCT_HALF - 0.006;
  const L = ROOF.rearLength;
  const parts = [
    sideSolid(
      [
        [0, 0],
        [L, 0],
        [L - 0.02, 0.012],
        [L - 0.08, 0.024],
        [0, 0.024],
      ],
      -h,
      h,
    ),
  ];
  for (const x of [-0.5, -0.17, 0.17, 0.5]) {
    parts.push(
      sideSolid(
        [
          [0.05, 0.023],
          [L - 0.1, 0.023],
          [L - 0.14, 0.045],
          [0.12, 0.045],
        ],
        x - 0.008,
        x + 0.008,
      ),
    );
  }
  return merge(parts);
}
/** The screw jacks that lower the front ramp: their fixed ends high in the roof, and where they grip the ramp (in the ramp's own frame). */
export const RAMP_JACK = { x: 0.32, zTop: 4.12, yTop: 0.672, along: -0.55, up: 0.062 };
/** A torque shaft across the roof with a gearbox over each jack. */
export function rampDriveGeometry(): THREE.BufferGeometry {
  const j = RAMP_JACK;
  const parts: THREE.BufferGeometry[] = [placed(cylinder(0.012, 1.1, 'x', 12), [0, j.yTop, j.zTop]), placed(cylinder(0.02, 0.16, 'x', 20), [0, j.yTop, j.zTop])];
  for (const s of [-1, 1]) parts.push(placed(box(0.09, 0.036, 0.08), [s * j.x, j.yTop, j.zTop]));
  return merge(parts);
}

/** The lower lip and the fixed floor ahead of the door, and the sill behind it. */
export function lipGeometry(): THREE.BufferGeometry {
  const h = DUCT_HALF - 0.0005;
  const f = FLOOR;
  return merge([
    sideSolid(
      [
        [f.zLip, f.yLip],
        [f.zDoor + 0.006, f.yDoor],
        [f.zDoor + 0.006, -0.62],
        [3.33, -0.612],
        [f.zLip, f.yLip - 0.008],
      ],
      -h,
      h,
    ),
    sideSolid(
      [
        [f.zEnd + 0.018, f.yEnd - 0.002],
        [f.zEnd - 0.01, f.yEnd],
        [f.zEnd - 0.01, -0.68],
        [f.zEnd + 0.018, -0.672],
      ],
      -h,
      h,
    ),
  ]);
}
/** The opening in the spill door that the vane closes, in the door's own frame. */
const VANE = { z0: -0.09, z1: -0.42, half: 0.46 };
/** The spill door, hinged at its front edge at the origin and lying aft along -Z: it swings down and lets the surplus air out backward. */
export function spillDoorGeometry(): THREE.BufferGeometry {
  const h = DUCT_HALF - 0.008;
  const L = FLOOR.doorLength - 0.008;
  const t = 0.034;
  const strip = (x0: number, x1: number, z0: number, z1: number) => placed(box(x1 - x0, t, z0 - z1), [(x0 + x1) / 2, -t / 2, (z0 + z1) / 2]);
  const parts = [strip(-h, h, 0, VANE.z0), strip(-h, h, VANE.z1, -L), strip(-h, -VANE.half, VANE.z0, VANE.z1), strip(VANE.half, h, VANE.z0, VANE.z1)];
  for (const x of [-0.53, 0.53]) parts.push(placed(box(0.02, 0.05, 0.4), [x, -t - 0.024, -0.24]));
  return merge(parts);
}
/** The vane in the door: hinged at its front edge at the origin, sucked open into the duct while the aircraft is slow. */
export const VANE_HINGE = v3(0, -0.012, VANE.z0 - 0.004);
export function vaneGeometry(): THREE.BufferGeometry {
  const L = VANE.z0 - VANE.z1 - 0.01;
  return placed(box(2 * VANE.half - 0.012, 0.016, L), [0, -0.004, -L / 2]);
}

/** A loop of points round a square with rounded corners, half-width h and corner radius rc, in the plane z. */
function roundedLoop(h: number, rc: number, z: number, n = 10): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  const c = h - rc;
  for (let q = 0; q < 4; q++) {
    const cx = q === 0 || q === 3 ? c : -c;
    const cy = q < 2 ? c : -c;
    for (let i = 0; i <= n; i++) {
      const a = (q + i / n) * (Math.PI / 2);
      out.push(v3(cx + rc * Math.cos(a), cy + rc * Math.sin(a), z));
    }
  }
  return out;
}
/** Corner radius of the duct's section at a station: square at the end of the ramps, round at the engine. */
export function ductCorner(z: number): number {
  const k = Math.min(1, Math.max(0, (ROOF.zRear - z) / (ROOF.zRear - FACE.z)));
  return 0.012 + (FACE.r - 0.012) * k * k * (3 - 2 * k);
}
/** The duct behind the ramps: it changes from square to round on its way to the engine. */
export function transitionGeometry(): THREE.BufferGeometry {
  const N = 12;
  const inner: THREE.Vector3[][] = [];
  const outer: THREE.Vector3[][] = [];
  for (let i = 0; i <= N; i++) {
    const k = i / N;
    const z = ROOF.zRear - 0.012 - (ROOF.zRear - 0.012 - FACE.z - 0.002) * k;
    const rc = ductCorner(z);
    const h = DUCT_HALF + (FACE.r - DUCT_HALF) * k;
    inner.push(roundedLoop(h, rc, z));
    const t = 0.034 - 0.016 * k;
    outer.push(roundedLoop(h + t, rc + t, z));
  }
  const P = inner[0].length;
  const at = (rows: THREE.Vector3[][]) => (u: number, v: number) => rows[Math.round(u * N)][Math.round(v * P) % P];
  // the loop closes on itself: the two end strips of the panel would meet, so it is put together here
  const pos: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    for (const p of [a, b, c, a, c, d]) pos.push(p.x, p.y, p.z);
  };
  const I = at(inner);
  const O = at(outer);
  for (let i = 0; i < N; i++)
    for (let j = 0; j < P; j++) {
      const [u0, u1, w0, w1] = [i / N, (i + 1) / N, j / P, (j + 1) / P];
      quad(O(u0, w0), O(u1, w0), O(u1, w1), O(u0, w1));
      quad(I(u0, w1), I(u1, w1), I(u1, w0), I(u0, w0));
    }
  for (let j = 0; j < P; j++) {
    const [w0, w1] = [j / P, (j + 1) / P];
    quad(O(0, w0), O(0, w1), I(0, w1), I(0, w0));
    quad(I(1, w0), I(1, w1), O(1, w1), O(1, w0));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // the flange ends a hair short of the duct it sits on: faces level with one another flicker
  return merge([smooth(outward(g)), ring(FACE.z + 0.034, FACE.z + 0.0028, FACE.r + 0.012, FACE.r + 0.05, 72)]);
}

// ───────────────────────────── the gas path ─────────────────────────────

const N = 7;
/** The two compressors, seven stages each. Tip and hub radii at their two ends. */
export const LPC = { stages: N, z0: 1.66, z1: 0.76, rTip0: 0.602, rTip1: 0.575, rHub0: 0.25, rHub1: 0.465 };
export const HPC = { stages: N, z0: 0.43, z1: -0.17, rTip0: 0.5, rTip1: 0.462, rHub0: 0.355, rHub1: 0.405 };
type Comp = typeof LPC;
const pitch = (c: Comp) => (c.z0 - c.z1) / c.stages;
const along = (c: Comp, z: number) => Math.min(1, Math.max(0, (c.z0 - z) / (c.z0 - c.z1)));
export const rotorZ = (c: Comp, k: number): number => c.z0 - pitch(c) * (k + 0.3);
export const statorZ = (c: Comp, k: number): number => c.z0 - pitch(c) * (k + 0.79);
export const tipR = (c: Comp, z: number): number => c.rTip0 + (c.rTip1 - c.rTip0) * along(c, z);
export const hubR = (c: Comp, z: number): number => c.rHub0 + (c.rHub1 - c.rHub0) * Math.pow(along(c, z), 0.75);

/** The annular combustion chamber, inside its casing, with its sixteen vaporising burners. */
export const LINER = { zDome: -0.4, zExit: -0.955, rOuter: 0.54, rInner: 0.31, rMid: 0.425, wall: 0.004, zPrimary: -0.56, zDilution: -0.76, burners: 16 };
export const COMBUSTOR_CASE = { z0: -0.32, z1: -0.94, rOuter: 0.578, rInner: 0.262 };
export const HPT = { ngvZ: -0.995, rotorZ: -1.065, rHub: 0.398, rTip: 0.505, discZ0: -1.045, discZ1: -1.085 };
export const LPT = { nozzleZ: -1.155, rotorZ: -1.24, rHub: 0.39, rTip: 0.53, discZ0: -1.22, discZ1: -1.26 };
/** Struts behind the turbines that carry the rear bearing, and the thermocouples behind them. */
export const REAR_FRAME = { z: -1.46 };
export const EGT_PLANE = { z: -1.6 };
/** End of the engine as delivered: the flange the jet pipe is bolted to. */
export const REAR_FLANGE = { z: -2.02 };

/** The petals of the primary nozzle: their hinges on the end of the jet pipe, and their length. */
export const PRIMARY = { petals: 36, zHinge: -3.62, rHinge: 0.602, length: 0.5 };
const throatR = (a8: number): number => Math.sqrt(a8 / Math.PI);
/** Radius of the throat at a nozzle area in m2. */
export const primaryRadius = throatR;
/** Angle of the petals from straight aft, radians, at a nozzle area in m2. */
export const petalAngle = (a8: number): number => Math.asin((PRIMARY.rHinge - throatR(a8)) / PRIMARY.length);
/** Station of the petals' ends. */
export const primaryExitZ = (a8: number): number => PRIMARY.zHinge - PRIMARY.length * Math.cos(petalAngle(a8));

/** The outer wall of the stream from the engine's face to the hinges of the primary nozzle, as [z, r] front to back. */
export const OUTER_WALL: [number, number][] = [
  [FACE.z, FACE.r],
  [1.9, 0.604],
  [LPC.z0, LPC.rTip0],
  [LPC.z1, LPC.rTip1],
  [0.66, 0.57],
  [0.5, 0.507],
  [HPC.z0, HPC.rTip0],
  [HPC.z1, HPC.rTip1],
  [-0.21, 0.468],
  [COMBUSTOR_CASE.z0, 0.562],
  [-0.36, COMBUSTOR_CASE.rOuter],
  [-0.9, COMBUSTOR_CASE.rOuter],
  [LINER.zExit - 0.005, HPT.rTip + 0.006],
  [-1.02, HPT.rTip],
  [HPT.discZ1 - 0.015, HPT.rTip],
  [LPT.nozzleZ, 0.514],
  [LPT.discZ0 + 0.01, LPT.rTip],
  [LPT.discZ1 - 0.01, LPT.rTip + 0.004],
  [REAR_FRAME.z, 0.565],
  [REAR_FLANGE.z, 0.6],
  [PRIMARY.zHinge, PRIMARY.rHinge],
];
/** The inner wall: nose bullet, compressor drums, the ducts between them, turbine discs and the exhaust cone. */
export const INNER_WALL: [number, number][] = [
  [1.985, 0.002],
  [1.97, 0.05],
  [1.92, 0.115],
  [1.85, 0.172],
  [1.76, 0.222],
  [LPC.z0, LPC.rHub0],
  [1.5, hubR(LPC, 1.5)],
  [1.3, hubR(LPC, 1.3)],
  [1.0, hubR(LPC, 1.0)],
  [LPC.z1, LPC.rHub1],
  [0.66, 0.462],
  [0.5, 0.365],
  [HPC.z0, HPC.rHub0],
  [0.2, hubR(HPC, 0.2)],
  [HPC.z1, HPC.rHub1],
  [-0.21, 0.402],
  [COMBUSTOR_CASE.z0, 0.275],
  [-0.36, COMBUSTOR_CASE.rInner],
  [-0.9, COMBUSTOR_CASE.rInner],
  [LINER.zExit - 0.005, 0.391],
  [-1.02, HPT.rHub],
  [HPT.discZ1 - 0.015, HPT.rHub],
  [LPT.nozzleZ, 0.394],
  [LPT.discZ0 + 0.01, LPT.rHub],
  [LPT.discZ1 - 0.01, 0.386],
  [REAR_FRAME.z, 0.365],
  [-1.8, 0.322],
  [-2.2, 0.225],
  [-2.45, 0.125],
  [-2.58, 0.05],
  [-2.62, 0.002],
];
export const outerR = (z: number): number => wallRadius(OUTER_WALL, z);
export const innerR = (z: number): number => (z > INNER_WALL[0][0] || z < INNER_WALL[INNER_WALL.length - 1][0] ? 0 : wallRadius(INNER_WALL, z));

// ───────────────────────────── blading ─────────────────────────────

/** Five struts carry the front bearing across the mouth of the engine. There are no guide vanes ahead of the first stage. */
export const INLET_STRUTS = strut(1.79, 0.19, 0.608, 0.15, 0.14, 5, Math.PI / 2);
export const MID_STRUTS = strut(0.58, 0.405, 0.545, 0.13, 0.2, 8, -Math.PI / 2);
export const REAR_STRUTS = strut(REAR_FRAME.z, 0.355, 0.572, 0.14, 0.2, 8, Math.PI / 2);

/** The narrowest a wall comes under a blade of the given chord: where a rotor's tip must clear it. */
const narrowest = (wall: (z: number) => number, z: number, chord: number): number => Math.min(wall(z - chord / 2), wall(z), wall(z + chord / 2));

const LPC_ROTOR = [31, 43, 55, 63, 71, 77, 83];
const LPC_STATOR = [46, 58, 66, 74, 80, 88, 98];
const HPC_ROTOR = [58, 66, 72, 78, 84, 88, 92];
const HPC_STATOR = [64, 72, 80, 86, 92, 98, 108];

export function lpcRotor(k: number): RowSpec {
  const z = rotorZ(LPC, k);
  const f = k / (N - 1);
  const c = 0.08 - 0.027 * f;
  return { count: LPC_ROTOR[k], z, rInner: hubR(LPC, z) - 0.006, rOuter: narrowest((x) => tipR(LPC, x), z, c) - 0.002, chord: [c, c * (1.05 - 0.05 * f)], thickness: 0.085, camber: -0.06, stagger: [(24 + 12 * f) * DEG, (58 - 8 * f) * DEG], sections: k < 3 ? 7 : 4 };
}
export function lpcStator(k: number): RowSpec {
  const z = statorZ(LPC, k);
  const f = k / (N - 1);
  const c = 0.05 - 0.012 * f;
  return { count: LPC_STATOR[k], z, rInner: hubR(LPC, z) + 0.002, rOuter: tipR(LPC, z) + 0.005, chord: [c * 0.9, c], thickness: 0.09, camber: 0.08, stagger: [-24 * DEG, -18 * DEG], phase: 0.02 };
}
export function hpcRotor(k: number): RowSpec {
  const z = rotorZ(HPC, k);
  const f = k / (N - 1);
  const c = 0.046 - 0.012 * f;
  return { count: HPC_ROTOR[k], z, rInner: hubR(HPC, z) - 0.004, rOuter: narrowest((x) => tipR(HPC, x), z, c) - 0.0015, chord: [c, c * 0.92], thickness: 0.09, camber: -0.07, stagger: [(34 + 6 * f) * DEG, (50 - 4 * f) * DEG] };
}
export function hpcStator(k: number): RowSpec {
  const z = statorZ(HPC, k);
  const f = k / (N - 1);
  const c = 0.034 - 0.008 * f;
  return { count: HPC_STATOR[k], z, rInner: hubR(HPC, z) + 0.0015, rOuter: tipR(HPC, z) + 0.004, chord: [c * 0.9, c], thickness: 0.09, camber: 0.08, stagger: [-24 * DEG, -18 * DEG], phase: 0.03 };
}
export const HPT_NGV: RowSpec = { count: 45, z: HPT.ngvZ, rInner: 0.392, rOuter: 0.51, chord: [0.05, 0.055], thickness: 0.2, camber: -0.2, stagger: [-36 * DEG, -42 * DEG] };
export const HPT_BLADES: RowSpec = { count: 87, z: HPT.rotorZ, rInner: HPT.rHub - 0.004, rOuter: HPT.rTip - 0.002, chord: [0.04, 0.036], thickness: 0.2, camber: 0.22, stagger: [18 * DEG, 38 * DEG] };
export const LPT_NGV: RowSpec = { count: 56, z: LPT.nozzleZ, rInner: 0.39, rOuter: 0.519, chord: [0.048, 0.052], thickness: 0.17, camber: -0.17, stagger: [-34 * DEG, -40 * DEG] };
export const LPT_BLADES: RowSpec = { count: 82, z: LPT.rotorZ, rInner: LPT.rHub - 0.004, rOuter: LPT.rTip - 0.003, chord: [0.044, 0.04], thickness: 0.16, camber: 0.2, stagger: [20 * DEG, 44 * DEG], sections: 5 };

// ───────────────────────────── the two rotors ─────────────────────────────

export const LP_SHAFT = { r: 0.082, bore: 0.062, z0: 1.84, z1: -1.42 };
export const HP_SHAFT = { r: 0.132, bore: 0.118, z0: 0.62, z1: -1.12 };

/** A compressor drum: a tapering shell with a disc under every row of blades, open in the middle for the shaft. */
function drum(c: Comp, wall: number, bore: number, web: number): THREE.BufferGeometry[] {
  const n = 18;
  const outer: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const z = c.z0 + ((c.z1 - c.z0) * i) / n;
    outer.push([z, hubR(c, z) - 0.001]);
  }
  const back = outer.map(([z, r]) => [z, r - wall] as [number, number]).reverse();
  const parts = [latheZ([...outer, ...back], 84)];
  for (let k = 0; k < c.stages; k++) {
    const z = rotorZ(c, k);
    const ro = hubR(c, z) - wall + 0.002;
    parts.push(
      latheZ([
        [z - web, ro],
        [z + web, ro],
        [z + web * 0.8, bore + 0.06],
        [z + web * 2, bore + 0.035],
        [z + web * 2, bore],
        [z - web * 2, bore],
        [z - web * 2, bore + 0.035],
        [z - web * 0.8, bore + 0.06],
      ]),
    );
  }
  return parts;
}

/** The drum of the low-pressure compressor, joined to its shaft at both ends. */
export function lpDrumGeometry(): THREE.BufferGeometry {
  const s = LP_SHAFT;
  const cone = (z0: number, r0: number, z1: number): THREE.BufferGeometry => {
    const d = Math.sign(z1 - z0) * 0.014;
    return latheZ([
      [z0, r0],
      [z0 + d, r0],
      [z1 + d, s.r + 0.012],
      [z1 + 3 * d, s.r + 0.012],
      [z1 + 3 * d, s.r + 0.0005],
      [z1, s.r + 0.0005],
    ]);
  };
  const lathe = (g: THREE.BufferGeometry) => outward(g);
  return merge([...drum(LPC, 0.014, 0.115, 0.006), lathe(cone(LPC.z0 - 0.03, LPC.rHub0 - 0.013, LPC.z0 + 0.02)), lathe(cone(LPC.z1 + 0.02, LPC.rHub1 - 0.013, LPC.z1 - 0.06))]);
}
export function lpShaftGeometry(): THREE.BufferGeometry {
  const s = LP_SHAFT;
  return latheZ([
    [s.z0, s.r],
    [s.z1 + 0.03, s.r],
    [s.z1 + 0.03, s.r + 0.01],
    [s.z1, s.r + 0.01],
    [s.z1, s.bore],
    [s.z0, s.bore],
  ]);
}
/** One turbine disc: broad at the bore, where it carries itself, thin in the web, wide at the rim that holds the blades. */
function turbineDisc(z0: number, z1: number, rRim: number, rBore: number, rHole: number): THREE.BufferGeometry {
  const zm = (z0 + z1) / 2;
  return latheZ([
    [z0, rRim],
    [z1, rRim],
    [z1, rRim - 0.03],
    [zm - 0.01, rRim - 0.06],
    [zm - 0.013, rBore + 0.06],
    [zm - 0.03, rBore + 0.03],
    [zm - 0.03, rHole],
    [zm + 0.03, rHole],
    [zm + 0.03, rBore + 0.03],
    [zm + 0.013, rBore + 0.06],
    [zm + 0.01, rRim - 0.06],
    [z0, rRim - 0.03],
  ]);
}
export const lptDiscGeometry = (): THREE.BufferGeometry => turbineDisc(LPT.discZ0, LPT.discZ1, LPT.rHub - 0.001, LP_SHAFT.r + 0.02, LP_SHAFT.r + 0.0005);
/** The high-pressure rotor: drum, shaft and turbine disc in one, turning round the low-pressure shaft. */
export function hpRotorGeometry(): THREE.BufferGeometry {
  const s = HP_SHAFT;
  const parts = drum(HPC, 0.011, s.r + 0.03, 0.005);
  parts.push(ring(s.z0, s.z1, s.bore, s.r));
  parts.push(
    outward(
      latheZ([
        [HPC.z0 - 0.012, HPC.rHub0 - 0.01],
        [HPC.z0, HPC.rHub0 - 0.01],
        [HPC.z0 + 0.06, s.r + 0.012],
        [HPC.z0 + 0.06, s.r + 0.0005],
        [HPC.z0 + 0.03, s.r + 0.0005],
      ]),
    ),
  );
  parts.push(
    outward(
      latheZ([
        [HPC.z1 + 0.012, HPC.rHub1 - 0.01],
        [HPC.z1, HPC.rHub1 - 0.01],
        [HPC.z1 - 0.13, s.r + 0.014],
        [HPC.z1 - 0.13, s.r + 0.0005],
        [HPC.z1 - 0.1, s.r + 0.0005],
      ]),
    ),
  );
  parts.push(turbineDisc(HPT.discZ0, HPT.discZ1, HPT.rHub - 0.001, s.r + 0.02, s.r + 0.0005));
  return merge(parts);
}

/** The bevel gear on the front of the high-pressure shaft, and the shaft that carries the drive down through a strut to the gearbox. */
export const RADIAL_DRIVE = { z: MID_STRUTS.z, rBevel: 0.17, yTop: -0.185, yBottom: -0.68, r: 0.017 };
export function bevelGearGeometry(): THREE.BufferGeometry {
  const z = RADIAL_DRIVE.z + 0.04;
  return latheZ(
    [
      [z - 0.012, HP_SHAFT.r + 0.0005],
      [z - 0.012, RADIAL_DRIVE.rBevel + 0.012],
      [z + 0.012, RADIAL_DRIVE.rBevel - 0.012],
      [z + 0.012, HP_SHAFT.r + 0.0005],
    ].map(([a, b]) => [a, b] as [number, number]),
    48,
  );
}
export function radialShaftGeometry(): THREE.BufferGeometry {
  const d = RADIAL_DRIVE;
  return merge([placed(cylinder(d.r, d.yTop - d.yBottom, 'y', 14), [0, (d.yTop + d.yBottom) / 2, 0]), placed(cylinder(0.036, 0.022, 'y', 24, 0.022), [0, d.yTop, 0])]);
}

export const BEARINGS: Record<'front' | 'mid' | 'hpFront' | 'hpRear' | 'rear', BearingSpec> = {
  front: { z: 1.78, rShaft: LP_SHAFT.r, rHousing: 0.135, width: 0.034, elements: 16, balls: true },
  mid: { z: 0.66, rShaft: LP_SHAFT.r, rHousing: 0.128, width: 0.03, elements: 18, balls: false },
  hpFront: { z: 0.54, rShaft: HP_SHAFT.r, rHousing: 0.185, width: 0.034, elements: 22, balls: true },
  hpRear: { z: -0.98, rShaft: HP_SHAFT.r, rHousing: 0.178, width: 0.03, elements: 24, balls: false },
  rear: { z: -1.36, rShaft: LP_SHAFT.r, rHousing: 0.132, width: 0.032, elements: 18, balls: false },
};

// ───────────────────────────── casings ─────────────────────────────

const CASE = 0.011;
/** Part of the outer wall between two stations, front to back. */
function wallBetween(wall: [number, number][], z0: number, z1: number): [number, number][] {
  return [[z0, wallRadius(wall, z0)] as [number, number], ...wall.filter(([z]) => z < z0 - 1e-6 && z > z1 + 1e-6), [z1, wallRadius(wall, z1)] as [number, number]];
}
/** A bolted flange pair on the outside of a casing. */
const flange = (z: number, h = 0.022): THREE.BufferGeometry => ring(z + 0.007, z - 0.007, outerR(z) + CASE * 0.5, outerR(z) + CASE + h, 84);

/** The bearing housing in the mouth of the engine, with its round nose: it does not turn. */
export function noseBulletGeometry(): THREE.BufferGeometry {
  const front = INNER_WALL.slice(0, 5);
  return latheZ([[1.988, 0], ...front.map(([z, r]) => [z, r] as [number, number]), [LPC.z0 + 0.012, 0.247], [LPC.z0 + 0.012, 0.235], [1.76, 0.208], [1.79, 0.15], [1.79, 0.136], [1.76, 0.136], [1.76, 0.1355], [1.82, 0.1355], [1.84, 0.16], [1.9, 0.12], [1.95, 0.05], [1.968, 0]], 72);
}
/** Casings from the face of the engine to the last stage of the low-pressure compressor. */
export function lpCaseGeometry(): THREE.BufferGeometry {
  const parts = [shell(wallBetween(OUTER_WALL, FACE.z, 0.72), CASE, 108), flange(FACE.z - 0.012, 0.03), flange(1.69), flange(0.73)];
  for (let k = 0; k < N; k++) {
    const z = statorZ(LPC, k);
    parts.push(ring(z + 0.009, z - 0.009, outerR(z) + CASE * 0.6, outerR(z) + CASE + 0.012, 84));
  }
  return merge(parts);
}
/** The casing between the two compressors: it carries the bearings, the drive to the gearbox and the front mountings. */
export function midCaseGeometry(): THREE.BufferGeometry {
  const inner = wallBetween(INNER_WALL, 0.72, 0.445);
  return merge([shell(wallBetween(OUTER_WALL, 0.719, 0.46), CASE + 0.006, 108), flange(0.47, 0.026), latheZ([...inner, ...inner.map(([z, r]) => [z, r - 0.012] as [number, number]).reverse()], 84), ...bearingHousings()]);
}
/** Thin cones that carry the outer races of the bearings between the compressors from the inner wall of the duct. */
function bearingHousings(): THREE.BufferGeometry[] {
  const cone = (b: BearingSpec, z: number, r: number): THREE.BufferGeometry =>
    outward(
      latheZ([
        [b.z + b.width / 2 + 0.004, b.rHousing],
        [b.z + b.width / 2 + 0.004, b.rHousing + 0.012],
        [z + 0.006, r],
        [z - 0.006, r],
        [b.z - b.width / 2 - 0.004, b.rHousing + 0.012],
        [b.z - b.width / 2 - 0.004, b.rHousing],
      ]),
    );
  return [cone(BEARINGS.mid, 0.69, 0.452), cone(BEARINGS.hpFront, 0.5, 0.354)];
}
export function hpCaseGeometry(): THREE.BufferGeometry {
  const parts = [shell(wallBetween(OUTER_WALL, 0.459, -0.24), CASE, 108), flange(-0.225, 0.03)];
  for (let k = 0; k < N; k++) {
    const z = statorZ(HPC, k);
    parts.push(ring(z + 0.007, z - 0.007, outerR(z) + CASE * 0.6, outerR(z) + CASE + 0.01, 84));
  }
  return merge(parts);
}
/** The pressure vessel round the combustion chamber, and its inner wall round the shaft. */
export function combustorCaseGeometry(): THREE.BufferGeometry {
  const inner = wallBetween(INNER_WALL, -0.2, -0.95).map(([z, r]) => [z, r] as [number, number]);
  return merge([shell(wallBetween(OUTER_WALL, -0.241, -0.96), CASE + 0.002, 108), flange(-0.95, 0.03), latheZ([...inner, ...inner.map(([z, r]) => [z, r - 0.008] as [number, number]).reverse()], 84), hpRearHousing()]);
}
function hpRearHousing(): THREE.BufferGeometry {
  const b = BEARINGS.hpRear;
  return outward(
    latheZ([
      [b.z + b.width / 2 + 0.003, b.rHousing],
      [b.z + b.width / 2 + 0.003, b.rHousing + 0.01],
      [-0.9, 0.258],
      [-0.912, 0.258],
      [b.z - b.width / 2 - 0.003, b.rHousing + 0.01],
      [b.z - b.width / 2 - 0.003, b.rHousing],
    ]),
  );
}
export function turbineCaseGeometry(): THREE.BufferGeometry {
  return merge([shell(wallBetween(OUTER_WALL, -0.961, REAR_FLANGE.z), CASE + 0.002, 108), flange(-1.125), flange(-1.32), flange(REAR_FLANGE.z + 0.012, 0.03)]);
}
/** The exhaust cone: it fills the space behind the turbine disc, holds the rear bearing in front, and the reheat's flame holder on its tail. */
export function exhaustConeGeometry(): THREE.BufferGeometry {
  const w = wallBetween(INNER_WALL, LPT.discZ1 - 0.02, -2.6);
  const inner = w.map(([z, r]) => [z + 0.004, Math.max(0, r - 0.008)] as [number, number]).reverse();
  const b = BEARINGS.rear;
  return merge([
    latheZ([...w, [-2.62, 0], [-2.605, 0], ...inner.slice(1)], 84),
    outward(
      latheZ([
        [b.z + b.width / 2 + 0.004, b.rHousing],
        [b.z + b.width / 2 + 0.004, b.rHousing + 0.012],
        [REAR_FRAME.z + 0.05, 0.362],
        [REAR_FRAME.z + 0.035, 0.362],
        [b.z - b.width / 2 - 0.004, b.rHousing + 0.012],
        [b.z - b.width / 2 - 0.004, b.rHousing],
      ]),
    ),
  ]);
}
/** The jet pipe: a plain tube, cooled by a film of gas behind a corrugated lining, that the reheat burns in. */
export function jetPipeGeometry(): { pipe: THREE.BufferGeometry; lining: THREE.BufferGeometry } {
  const z0 = REAR_FLANGE.z - 0.001;
  const z1 = PRIMARY.zHinge + 0.03;
  // the tube begins a hair inside its flange, and lines it: faces level with one another flicker
  const zTube = z0 - 0.0008;
  const parts = [
    latheZ(
      [
        [zTube, 0.612],
        [z1, 0.612],
        [z1, 0.624],
        [zTube, 0.624],
      ],
      108,
    ),
    ring(z0, z0 - 0.014, 0.613, 0.655, 96),
  ];
  for (const z of [-2.45, -2.85, -3.2]) parts.push(ring(z + 0.012, z - 0.012, 0.62, 0.634, 96));
  // the corrugated lining, held a finger's breadth inside the pipe
  const n = 44;
  const zs = -2.7;
  const w: [number, number][] = [];
  for (let i = 0; i <= n; i++) w.push([zs + ((z1 + 0.02 - zs) * i) / n, 0.598 + 0.004 * Math.cos((i / n) * TAU * 11)]);
  const lining = latheZ([...w, ...w.map(([z, r]) => [z, r + 0.003] as [number, number]).reverse()], 96);
  return { pipe: merge(parts), lining };
}

// ───────────────────────────── combustion chamber ─────────────────────────────

const LINER_COLD: [number, number][] = [
  [LINER.zExit, HPT.rTip - 0.002],
  [-0.9, 0.522],
  [-0.84, LINER.rOuter],
  [-0.46, LINER.rOuter],
  [-0.425, 0.522],
  [-0.406, 0.48],
  [LINER.zDome, LINER.rMid],
  [-0.406, 0.37],
  [-0.425, 0.328],
  [-0.46, LINER.rInner],
  [-0.84, LINER.rInner],
  [-0.9, 0.345],
  [LINER.zExit, HPT.rHub + 0.002],
];
/** The liner's hot side, a wall's thickness in from the cold one. */
const LINER_HOT: [number, number][] = LINER_COLD.map(([z, r], i) => {
  const d = LINER.wall;
  const dome = i >= 4 && i <= 8;
  const away = Math.sign(LINER.rMid - r);
  return [dome ? z - d : z, i === 6 ? r : r + away * d * (dome ? 0.55 : 1)] as [number, number];
});
/** The space inside the liner, as its inner and outer wall, each from the dome back to the exit. */
export function linerProfile(): { inner: [number, number][]; outer: [number, number][] } {
  return { inner: LINER_HOT.slice(6), outer: LINER_HOT.slice(0, 7).reverse() };
}
export function linerGeometry(): THREE.BufferGeometry {
  const L = LINER;
  const body = latheZ([...LINER_COLD, ...LINER_HOT.slice().reverse()], 128);
  const cutters: THREE.BufferGeometry[] = [];
  for (let i = 0; i < L.burners; i++) {
    const a = burnerAngle(i);
    cutters.push(placed(cylinder(0.021, 0.05, 'z', 14), [L.rMid * Math.cos(a), L.rMid * Math.sin(a), L.zDome]));
  }
  const holes = (z: number, r: number, count: number, phase: number) => {
    for (let i = 0; i < count; i++) {
      const a = phase + (i / count) * TAU;
      cutters.push(rodBetween(polar(0.285, a, z), polar(0.565, a, z), r, 8));
    }
  };
  holes(L.zPrimary, 0.011, 32, 0);
  holes(L.zDilution, 0.019, 16, TAU / 32);
  return subtract(body, merge(cutters));
}
export const burnerAngle = (i: number): number => ((i + 0.5) / LINER.burners) * TAU;

/** The fuel manifold: a ring round the combustor case, feeding the burners through it. */
export const MANIFOLD = { r: 0.625, z: -0.36, tube: 0.01 };
export function burnerPath(i: number): THREE.Vector3[] {
  const a = burnerAngle(i);
  return [polar(MANIFOLD.r, a, MANIFOLD.z), polar(0.6, a, -0.35), polar(0.55, a, -0.348), polar(0.47, a, -0.35), polar(LINER.rMid + 0.004, a, -0.36), polar(LINER.rMid, a, LINER.zDome + 0.006)];
}
/** How far the vaporising tubes reach into the flame, and where their two ends open back toward the dome. */
export const VAPORISER = { zTee: -0.535, half: 0.052, zMouth: -0.485, r: 0.0125 };
/**
 * The burners. Fuel and a little air go down a tube that stands in the middle
 * of the flame; the heat turns the fuel to vapour inside it, and the mixture
 * leaves from the two arms of the T, back toward the dome.
 */
export function burnersGeometry(): { feeds: THREE.BufferGeometry; tubes: THREE.BufferGeometry } {
  const feeds: THREE.BufferGeometry[] = [];
  const tubes: THREE.BufferGeometry[] = [];
  const v = VAPORISER;
  const r = LINER.rMid;
  for (let i = 0; i < LINER.burners; i++) {
    const a = burnerAngle(i);
    feeds.push(sweepRod(burnerPath(i), 0.0075, 20, 8));
    feeds.push(cylinder(0.02, 0.01, 'x', 12).rotateZ(a).translate(...polar(0.594, a, -0.35).toArray()));
    tubes.push(rodBetween(polar(r, a, LINER.zDome + 0.012), polar(r, a, v.zTee), 0.0165, 14));
    for (const s of [-1, 1]) {
      const b = a + (s * v.half) / r;
      tubes.push(sweepRod([polar(r, a, v.zTee), polar(r, a + (s * v.half * 0.6) / r, v.zTee - 0.004), polar(r, b, v.zTee + 0.018), polar(r, b, v.zMouth)], v.r, 14, 10));
    }
  }
  return { feeds: merge(feeds), tubes: merge(tubes) };
}
export const manifoldGeometry = (): THREE.BufferGeometry => new THREE.TorusGeometry(MANIFOLD.r, MANIFOLD.tube, 10, 96).translate(0, 0, MANIFOLD.z);

/** The two igniter plugs, low on either side of the combustion chamber. */
export const IGNITER = { z: -0.51, angles: [-56.25 * DEG, -123.75 * DEG], rTip: 0.535, rTop: 0.665 };
export function igniterGeometry(): { body: THREE.BufferGeometry; insulator: THREE.BufferGeometry } {
  const body: THREE.BufferGeometry[] = [];
  const ins: THREE.BufferGeometry[] = [];
  for (const a of IGNITER.angles) {
    body.push(rodBetween(polar(IGNITER.rTip, a, IGNITER.z), polar(0.6, a, IGNITER.z), 0.009, 12));
    body.push(rodBetween(polar(0.592, a, IGNITER.z), polar(0.616, a, IGNITER.z), 0.018, 6));
    ins.push(rodBetween(polar(0.616, a, IGNITER.z), polar(IGNITER.rTop, a, IGNITER.z), 0.011, 12));
  }
  return { body: merge(body), insulator: merge(ins) };
}

/** Thermocouples in the exhaust, and the ring main that averages them. */
export function egtProbesGeometry(): { probes: THREE.BufferGeometry; harness: THREE.BufferGeometry } {
  const probes: THREE.BufferGeometry[] = [];
  const z = EGT_PLANE.z;
  const rc = outerR(z) + CASE;
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) / 16) * TAU;
    probes.push(rodBetween(polar(0.43, a, z), polar(rc + 0.02, a, z), 0.005, 8));
    probes.push(rodBetween(polar(rc, a, z), polar(rc + 0.028, a, z), 0.012, 6));
  }
  return { probes: merge(probes), harness: new THREE.TorusGeometry(rc + 0.036, 0.006, 8, 96).translate(0, 0, z) };
}

// ───────────────────────────── reheat ─────────────────────────────

/** One ring that sprays fuel, and close behind it one gutter ring in whose lee the flame holds; both ride on the tail of the exhaust cone. */
export const REHEAT = { zSpray: -2.24, rSpray: 0.4, zGutter: -2.42, rGutter: 0.4, spokes: 8, zIgniter: -2.4 };
export function sprayRingGeometry(): THREE.BufferGeometry {
  const r = REHEAT;
  const parts: THREE.BufferGeometry[] = [new THREE.TorusGeometry(r.rSpray, 0.0085, 10, 96).translate(0, 0, r.zSpray)];
  for (let i = 0; i < r.spokes; i++) {
    const a = ((i + 0.5) / r.spokes) * TAU;
    parts.push(rodBetween(polar(innerR(r.zSpray) - 0.004, a, r.zSpray + 0.02), polar(r.rSpray, a, r.zSpray), 0.006, 8));
  }
  // the pipe that brings the fuel in through the wall of the jet pipe
  parts.push(rodBetween(polar(r.rSpray, -Math.PI / 2, r.zSpray), polar(0.66, -Math.PI / 2, r.zSpray), 0.011, 12));
  return merge(parts);
}
export function flameHolderGeometry(): THREE.BufferGeometry {
  const r = REHEAT;
  // a V-shaped gutter, open side downstream
  const v = latheZ(
    [
      [r.zGutter + 0.028, r.rGutter],
      [r.zGutter - 0.028, r.rGutter - 0.026],
      [r.zGutter - 0.031, r.rGutter - 0.021],
      [r.zGutter + 0.018, r.rGutter],
      [r.zGutter - 0.031, r.rGutter + 0.021],
      [r.zGutter - 0.028, r.rGutter + 0.026],
    ],
    96,
  );
  const parts = [outward(v)];
  for (let i = 0; i < r.spokes; i++) {
    const a = ((i + 0.5) / r.spokes) * TAU;
    const p0 = polar(innerR(r.zGutter) - 0.004, a, r.zGutter + 0.01);
    const p1 = polar(r.rGutter - 0.006, a, r.zGutter + 0.01);
    parts.push(rodBetween(p0, p1, 0.008, 8));
  }
  return merge(parts);
}
export function reheatIgniterGeometry(): THREE.BufferGeometry {
  const a = 78 * DEG;
  return merge([rodBetween(polar(0.425, a, REHEAT.zIgniter), polar(0.65, a, REHEAT.zIgniter), 0.009, 12), rodBetween(polar(0.625, a, REHEAT.zIgniter), polar(0.655, a, REHEAT.zIgniter), 0.02, 6)]);
}

// ───────────────────────────── nozzles ─────────────────────────────

/** Half-widths of the petals at the hinge and at the tip. The eighteen driven ones lie inside, the other eighteen cover the gaps from outside. */
const PETAL = { t: 0.008, driven: [0.05, 0.03], cover: [0.054, 0.0458], lift: 0.011 };
/** One petal, lying aft from its hinge at the origin along -Z, its back toward -Y: local +Y points in toward the axis. */
export function petalGeometry(driven: boolean): THREE.BufferGeometry {
  const p = PETAL;
  const [w0, w1] = driven ? p.driven : p.cover;
  const L = PRIMARY.length;
  const y0 = driven ? 0 : -p.lift;
  const shape = new THREE.Shape([new THREE.Vector2(-w0, 0), new THREE.Vector2(w0, 0), new THREE.Vector2(w1, -L), new THREE.Vector2(-w1, -L)]);
  const parts = [extrude(shape, p.t, 0, 2).rotateX(Math.PI / 2).translate(0, y0, 0)];
  // a rib along the back; on a driven petal it is the cam the jack's roller presses on
  const rib: [number, number][] = driven
    ? [
        [-0.02, y0 - p.t + 0.001],
        [-0.02, y0 - 0.02],
        [-0.12, y0 - 0.042],
        [-0.3, y0 - 0.034],
        [-L + 0.05, y0 - p.t + 0.001],
      ]
    : [
        [-0.03, y0 - p.t + 0.001],
        [-0.08, y0 - 0.02],
        [-0.3, y0 - 0.02],
        [-L + 0.06, y0 - p.t + 0.001],
      ];
  parts.push(outward(sideSolid(rib, driven ? -0.009 : -0.005, driven ? 0.009 : 0.005)));
  return merge(parts);
}
/** The eighteen air jacks that push the petals shut. Nothing pulls them open but the pressure of the gas inside. */
export const JACKS = { count: 18, r: 0.682, z0: -3.24, z1: -3.52, rBody: 0.024, stroke: 0.05 };
export function jackBodiesGeometry(): THREE.BufferGeometry {
  const j = JACKS;
  const parts: THREE.BufferGeometry[] = [ring(j.z0 + 0.02, j.z0 - 0.004, 0.622, j.r + 0.016, 96), ring(j.z1 + 0.03, j.z1 + 0.006, 0.622, j.r + 0.016, 96), new THREE.TorusGeometry(j.r + 0.032, 0.007, 8, 96).translate(0, 0, j.z0 - 0.05)];
  for (let i = 0; i < j.count; i++) {
    const a = petalAngleAt(2 * i);
    parts.push(rodBetween(polar(j.r, a, j.z0), polar(j.r, a, j.z1), j.rBody, 14));
  }
  return merge(parts);
}
/** The jacks' rods with their rollers, all in one: they move together. Drawn with the nozzle wide open. */
export function jackRodsGeometry(): THREE.BufferGeometry {
  const j = JACKS;
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < j.count; i++) {
    const a = petalAngleAt(2 * i);
    parts.push(rodBetween(polar(j.r, a, j.z1 + 0.04), polar(j.r, a, j.z1 - 0.12), 0.009, 10));
    parts.push(placed(cylinder(0.016, 0.03, 'y', 14)).rotateZ(a).translate(...polar(j.r, a, j.z1 - 0.13).toArray()));
  }
  return merge(parts);
}
/** Angle round the axis of petal i of 36: the even ones are driven. */
export const petalAngleAt = (i: number): number => ((i + 0.5) / PRIMARY.petals) * TAU;
/** How far the rods are out, 0 at the widest nozzle .. 1 at the narrowest. */
export const jackTravel = (a8: number): number => (petalAngle(a8) - petalAngle(A8_MAX * SIZING.a8)) / (petalAngle(A8_MIN * SIZING.a8) - petalAngle(A8_MAX * SIZING.a8));

/** The secondary nozzle: a fixed ring, two fixed side walls behind it and, between those, an upper and a lower bucket on pivots. */
export const SECONDARY = { z0: -3.5, zFront: -4.25, rFront: 0.636, zPivot: -5.02, yPivot: 0.3, forward: 0.75, aft: 0.41, aftEdge: 0.3, rExit: 0.643, t: 0.046, xWall: 0.628, zEnd: -5.45 };
export function secondaryFrontGeometry(): THREE.BufferGeometry {
  const s = SECONDARY;
  return latheZ(
    [
      [s.z0, 0.745],
      [-3.75, 0.74],
      [-4.05, 0.675],
      [s.zFront, s.rFront],
      [s.zFront, 0.692],
      [-3.95, 0.768],
      [s.z0, 0.81],
    ],
    108,
  );
}
export function sideWallsGeometry(): THREE.BufferGeometry {
  const s = SECONDARY;
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const outline = [v3(s.xWall, 0, s.zFront + 0.02), v3(0.7, 0, s.zFront + 0.02), v3(0.712, 0, s.zPivot), v3(s.xWall + 0.014, 0, s.zEnd), v3(s.xWall, 0, s.zEnd)];
    const shape = new THREE.Shape(outline.map((p) => new THREE.Vector2(side * p.x, -p.z)));
    parts.push(
      outward(
        extrude(shape, 0.57, 0, 2)
          .rotateX(-Math.PI / 2)
          .translate(0, -0.285, 0),
      ),
    );
    // the bosses the buckets' pivots turn in
    for (const y of [-s.yPivot, s.yPivot]) parts.push(placed(cylinder(0.062, 0.09, 'x', 28), [side * (s.xWall + 0.046), y, s.zPivot]));
  }
  return merge(parts);
}
/** The upper bucket in the frame of its pivots; the lower one is the same turned half round the engine's axis. */
export function bucketGeometry(): THREE.BufferGeometry {
  const s = SECONDARY;
  const a0 = Math.asin((s.yPivot + 0.004) / (s.rExit + 0.004));
  const phi = (v: number) => a0 + (Math.PI - 2 * a0) * v;
  const zAt = (u: number, v: number) => {
    // the rear edge is cut forward toward the sides, so that the two buckets meet edge to edge when they close behind the jet
    const y = s.rExit * Math.sin(phi(v)) - s.yPivot;
    const aft = s.aftEdge + ((s.aft - s.aftEdge) * y) / (s.rExit - s.yPivot);
    return s.forward + (-aft - s.forward) * u;
  };
  const rIn = (u: number) => s.rFront + (s.rExit - s.rFront) * u;
  const t = (u: number) => 0.022 + (s.t - 0.022) * Math.sin(Math.PI * Math.min(1, 0.12 + 0.88 * (1 - u) * 1.02));
  const point = (r: number, u: number, v: number) => v3(r * Math.cos(phi(v)), r * Math.sin(phi(v)) - s.yPivot, zAt(u, v));
  return panel(
    (u, v) => point(rIn(u), u, v),
    (u, v) => point(rIn(u) + t(u), u, v),
    14,
    36,
  );
}
/** Pivot shafts through the side walls with a crank on each outer end, in the bucket's frame. */
export const CRANK = { x: 0.755, r: 0.14, angle: 53 * DEG };
export function bucketPivotsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pin = v3(0, CRANK.r * Math.sin(CRANK.angle), CRANK.r * Math.cos(CRANK.angle));
  for (const s of [-1, 1]) {
    parts.push(rodBetween(v3(s * 0.585, 0, 0), v3(s * (CRANK.x + 0.02), 0, 0), 0.024, 18));
    parts.push(rodBetween(v3(s * CRANK.x, 0, 0), v3(s * CRANK.x, pin.y, pin.z), 0.016, 12));
    parts.push(placed(cylinder(0.022, 0.05, 'x', 16), [s * CRANK.x, pin.y, pin.z]));
    // the lug that ties the shaft to the bucket's side
    parts.push(placed(box(0.02, 0.05, 0.16), [s * 0.594, 0.022, 0]));
  }
  return merge(parts);
}
/** The fixed end of the screw jack that works a bucket, on the ring ahead of it (for the upper bucket; mirrored for the lower). */
export const BUCKET_JACK = { x: CRANK.x, y: SECONDARY.yPivot + 0.11, z: -4.2 };
export function bucketDriveGeometry(): THREE.BufferGeometry {
  const j = BUCKET_JACK;
  const parts: THREE.BufferGeometry[] = [new THREE.TorusGeometry(0.832, 0.009, 8, 96).translate(0, 0, -3.72)];
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      parts.push(placed(box(0.06, 0.07, 0.09), [sx * j.x, sy * j.y, j.z + 0.04]));
      parts.push(rodBetween(v3(sx * j.x, sy * j.y, j.z + 0.06), v3(sx * 0.735, sy * 0.39, -3.72), 0.01, 10));
      parts.push(rodBetween(v3(sx * j.x, sy * j.y, j.z + 0.03), v3(sx * 0.62, sy * 0.38, -4.1), 0.012, 10));
    }
  // the air motor that turns them all
  parts.push(placed(cylinder(0.045, 0.14, 'z', 24), [0, 0.86, -3.72]), placed(box(0.09, 0.07, 0.08), [0, 0.835, -3.72]));
  return merge(parts);
}

// ───────────────────────────── accessories ─────────────────────────────

/** The accessory gearbox: a curved casting under the casing between the compressors. */
export const GEARBOX = { z0: 0.74, z1: 0.34, rIn: 0.655, rOut: 0.745, span: 40 * DEG, centre: -90 * DEG };
export function gearboxGeometry(): THREE.BufferGeometry {
  const g = GEARBOX;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, g.rOut, g.centre - g.span, g.centre + g.span, false);
  shape.absarc(0, 0, g.rIn, g.centre + g.span, g.centre - g.span, true);
  shape.closePath();
  return merge([extrude(shape, g.z0 - g.z1, 0.008, 32).translate(0, 0, g.z1), rodBetween(v3(0, -0.56, RADIAL_DRIVE.z), v3(0, -0.67, RADIAL_DRIVE.z), 0.045, 20)]);
}
/** Where each accessory sits on the back of the gearbox. */
export const ACCESSORY = {
  generator: { a: -123 * DEG, r: 0.085, length: 0.34 },
  starter: { a: -106 * DEG, r: 0.066, length: 0.26 },
  fuelPump: { a: -73 * DEG, r: 0.055, length: 0.19 },
  oilPump: { a: -57 * DEG, r: 0.046, length: 0.15 },
};
type Accessory = keyof typeof ACCESSORY;
const ACC_R = 0.712;
const accessoryCentre = (k: Accessory): THREE.Vector3 => polar(ACC_R, ACCESSORY[k].a, GEARBOX.z1 - ACCESSORY[k].length / 2);
export const accessoryEnd = (k: Accessory): THREE.Vector3 => polar(ACC_R, ACCESSORY[k].a, GEARBOX.z1 - ACCESSORY[k].length);

/** The air turbine starter, with the elbow its air comes in by. */
export const STARTER_INLET = v3(-0.26, -0.86, 0.02);
export function starterGeometry(): { body: THREE.BufferGeometry; inlet: THREE.BufferGeometry } {
  const s = ACCESSORY.starter;
  const c = accessoryCentre('starter');
  const end = accessoryEnd('starter');
  const body = merge([placed(cylinder(s.r * 0.8, s.length * 0.5, 'z', 32), [c.x, c.y, c.z + 0.25 * s.length]), placed(cylinder(s.r * 0.9, s.length * 0.5, 'z', 32, s.r * 1.15), [c.x, c.y, c.z - 0.25 * s.length])]);
  const inlet = sweepPipe([end.clone().add(v3(0, 0, 0.03)), end.clone().add(v3(-0.01, -0.01, -0.04)), v3(-0.24, -0.79, 0.015), STARTER_INLET], 0.04, 0.033, 20, 20);
  return { body, inlet };
}
export function generatorGeometry(): THREE.BufferGeometry {
  const s = ACCESSORY.generator;
  const c = accessoryCentre('generator');
  return merge([placed(cylinder(s.r, s.length * 0.62, 'z', 36), [c.x, c.y, c.z + 0.19 * s.length]), placed(cylinder(s.r * 0.86, s.length * 0.4, 'z', 36), [c.x, c.y, c.z - 0.3 * s.length]), placed(box(0.05, 0.05, 0.08), [c.x - 0.08, c.y + 0.01, c.z])]);
}
export function oilPumpGeometry(): THREE.BufferGeometry {
  const s = ACCESSORY.oilPump;
  const c = accessoryCentre('oilPump');
  return merge([placed(cylinder(s.r, s.length, 'z', 24), [c.x, c.y, c.z]), placed(box(0.05, 0.05, 0.07), [c.x + 0.03, c.y - 0.03, c.z])]);
}
/** The engine's fuel pump, and under it the control unit whose throttle valve the electronic control moves. */
export const FCU = v3(0.27, -0.835, 0.17);
export function fuelPumpGeometry(): { pump: THREE.BufferGeometry; fcu: THREE.BufferGeometry } {
  const s = ACCESSORY.fuelPump;
  const c = accessoryCentre('fuelPump');
  const pump = placed(cylinder(s.r, s.length, 'z', 28), [c.x, c.y, c.z]);
  const fcu = merge([extrude(roundedRect(0.17, 0.12, 0.016), 0.2, 0.004, 6).translate(FCU.x, FCU.y, FCU.z - 0.1), placed(cylinder(0.03, 0.06, 'x', 18), [FCU.x + 0.11, FCU.y, FCU.z + 0.03])]);
  return { pump, fcu };
}
/** The reheat's own pump, driven by a small turbine on air from the compressor. */
export const REHEAT_PUMP = v3(0.2, -0.74, -1.55);
export function reheatPumpGeometry(): THREE.BufferGeometry {
  const p = REHEAT_PUMP;
  return merge([
    placed(cylinder(0.065, 0.13, 'z', 28), [p.x, p.y, p.z + 0.06]),
    placed(cylinder(0.05, 0.12, 'z', 28), [p.x, p.y, p.z - 0.07]),
    placed(cylinder(0.075, 0.018, 'z', 28), [p.x, p.y, p.z]),
    placed(box(0.09, 0.07, 0.12), [p.x + 0.1, p.y - 0.01, p.z - 0.05]),
    // the bracket on the casing
    rodBetween(v3(p.x * 0.78, p.y * 0.8, p.z), v3(p.x, p.y, p.z), 0.022, 10),
  ]);
}
/** A flat tank bent round a casing: a slice of a ring between two angles. */
function sector(r0: number, r1: number, a0: number, a1: number, z0: number, z1: number, bevel = 0.012): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, r1, a0, a1, false);
  shape.absarc(0, 0, r0, a1, a0, true);
  shape.closePath();
  return extrude(shape, z0 - z1, bevel, 20).translate(0, 0, z1);
}
export const OIL_TANK = { r0: 0.665, r1: 0.765, a0: -38 * DEG, a1: 2 * DEG, z0: 1.5, z1: 1.02 };
export function oilTankGeometry(): { tank: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const t = OIL_TANK;
  const c = polar(t.r1 + 0.008, t.a1 - 0.12, t.z0 - 0.1);
  return {
    tank: merge([sector(t.r0, t.r1, t.a0, t.a1, t.z0, t.z1), ...[1.4, 1.12].map((z) => sector(outerR(z) + CASE, t.r0 + 0.004, -30 * DEG, -26 * DEG, z + 0.02, z - 0.02, 0.002))]),
    cap: cylinder(0.024, 0.026, 'x', 18).rotateZ(t.a1 - 0.12).translate(c.x, c.y, c.z),
  };
}
/** The oil is cooled by the fuel on its way to the burners: one gets rid of heat, the other can use it. */
export const COOLER = { a: -48 * DEG, r: 0.72, z0: 0.96, z1: 0.8 };
export function oilCoolerGeometry(): THREE.BufferGeometry {
  const c = COOLER;
  const p = polar(c.r, c.a, 0);
  return merge([placed(cylinder(0.055, 0.15, 'z', 28), [p.x, p.y, 0.89]), placed(cylinder(0.062, 0.016, 'z', 28), [p.x, p.y, 0.96]), placed(cylinder(0.062, 0.016, 'z', 28), [p.x, p.y, 0.815]), rodBetween(polar(0.59, c.a, 0.89), polar(0.68, c.a, 0.89), 0.018, 10)]);
}
/** The two boxes of the electronic control: one governs, the other stands by. */
export const EEC = { r0: 0.655, r1: 0.735, a0: 172 * DEG, z0: 1.52, z1: 1.18 };
export function eecGeometry(): { boxes: THREE.BufferGeometry; plugs: THREE.BufferGeometry } {
  const e = EEC;
  const boxes: THREE.BufferGeometry[] = [];
  const plugs: THREE.BufferGeometry[] = [];
  for (const a of [e.a0, e.a0 + 24 * DEG]) {
    const c = polar((e.r0 + e.r1) / 2, a, 0);
    boxes.push(extrude(roundedRect(e.r1 - e.r0, 0.24, 0.01), e.z0 - e.z1, 0.004, 4).rotateZ(a).translate(c.x, c.y, e.z1));
    boxes.push(rodBetween(polar(0.6, a, 1.35), polar(e.r0 + 0.01, a, 1.35), 0.02, 10));
    for (const d of [-0.1, 0, 0.1]) {
      const p = polar((e.r0 + e.r1) / 2, a + d, e.z1 - 0.014);
      plugs.push(placed(cylinder(0.018, 0.03, 'z', 16), [p.x, p.y, p.z]));
    }
  }
  return { boxes: merge(boxes), plugs: merge(plugs) };
}
export const EXCITER = v3(-0.38, -0.65, -0.12);
export function exciterGeometry(): THREE.BufferGeometry {
  return merge([extrude(roundedRect(0.1, 0.09, 0.01), 0.2, 0.003, 4).translate(EXCITER.x, EXCITER.y, EXCITER.z - 0.1), rodBetween(v3(EXCITER.x * 0.74, EXCITER.y * 0.74, EXCITER.z), v3(EXCITER.x, EXCITER.y, EXCITER.z), 0.018, 10)]);
}
export function igniterLeadPaths(): THREE.Vector3[][] {
  return IGNITER.angles.map((a) => {
    const top = polar(IGNITER.rTop, a, IGNITER.z);
    const out = polar(IGNITER.rTop + 0.035, a, IGNITER.z + 0.04);
    return [v3(EXCITER.x, EXCITER.y - 0.02, EXCITER.z - 0.1), v3(EXCITER.x + 0.01, EXCITER.y - 0.03, EXCITER.z - 0.17), polar(0.72, a < -Math.PI / 2 ? -118 * DEG : -90 * DEG, -0.36), out, top];
  });
}
/** The air for the cabin, taken from behind the high-pressure compressor. */
export const BLEED_VALVE = { r: 0.58, z: -0.27 };
export function bleedValveGeometry(): THREE.BufferGeometry {
  const p = v3(0, BLEED_VALVE.r + 0.08, BLEED_VALVE.z);
  return merge([rodBetween(v3(0, 0.53, BLEED_VALVE.z), p, 0.042, 20), placed(cylinder(0.064, 0.06, 'y', 28), [p.x, p.y, p.z]), placed(box(0.07, 0.05, 0.11), [p.x - 0.08, p.y, p.z])]);
}
export function bleedDuctPath(): THREE.Vector3[] {
  return [v3(0, BLEED_VALVE.r + 0.1, BLEED_VALVE.z), v3(0, 0.78, -0.26), v3(0, 0.84, -0.18), v3(0, 0.86, 0.0), v3(0, 0.88, 0.5), v3(0, 0.95, 0.8), v3(0, 1.1, 0.9), v3(0, 1.24, 0.9)];
}

// ───────────────────────────── pipes ─────────────────────────────

export const pipe = (path: THREE.Vector3[], r = 0.01): THREE.BufferGeometry => sweepRod(path, r, Math.max(12, path.length * 8), 10);

export function fuelPaths(): Record<'supply' | 'pumpToCooler' | 'coolerToFcu' | 'toManifold' | 'toReheat' | 'reheatRing', THREE.Vector3[]> {
  const pumpEnd = accessoryEnd('fuelPump');
  const cool = polar(COOLER.r, COOLER.a, 0.89);
  return {
    supply: [v3(1.0, -1.02, 0.3), v3(0.7, -1.02, 0.24), v3(0.45, -0.98, 0.1), v3(0.27, -0.8, 0.09), pumpEnd],
    pumpToCooler: [pumpEnd.clone().add(v3(0.03, 0, 0.04)), v3(0.42, -0.72, 0.14), v3(0.56, -0.6, 0.35), v3(0.57, -0.6, 0.7), v3(cool.x + 0.02, cool.y - 0.03, 0.8)],
    coolerToFcu: [v3(cool.x - 0.02, cool.y - 0.04, 0.8), v3(0.46, -0.72, 0.6), v3(0.44, -0.8, 0.35), v3(FCU.x + 0.08, FCU.y, FCU.z + 0.1)],
    toManifold: [v3(FCU.x, FCU.y + 0.02, FCU.z - 0.1), v3(0.22, -0.74, -0.03), v3(0.12, -0.66, -0.2), polar(MANIFOLD.r, -80 * DEG, MANIFOLD.z)],
    toReheat: [v3(FCU.x + 0.05, FCU.y, FCU.z - 0.1), v3(0.32, -0.8, -0.3), v3(0.3, -0.78, -1.0), v3(REHEAT_PUMP.x + 0.04, REHEAT_PUMP.y - 0.02, REHEAT_PUMP.z + 0.12)],
    reheatRing: [v3(REHEAT_PUMP.x, REHEAT_PUMP.y, REHEAT_PUMP.z - 0.12), v3(0.14, -0.74, -1.85), v3(0.03, -0.71, REHEAT.zSpray + 0.08), v3(0, -0.655, REHEAT.zSpray)],
  };
}
/** Oil: from the tank to the pump, out to the bearings at both ends and the middle, and back by the scavenge pumps through the cooler. */
export function oilPaths(): Record<'tankToPump' | 'toFront' | 'toMiddle' | 'toRear' | 'scavenge' | 'toTank', THREE.Vector3[]> {
  const pump = accessoryEnd('oilPump');
  const cool = polar(COOLER.r, COOLER.a, 0.89);
  return {
    tankToPump: [polar(0.72, -36 * DEG, OIL_TANK.z1 + 0.02), polar(0.76, -40 * DEG, 0.7), polar(0.77, -50 * DEG, 0.3), pump.clone().add(v3(0.03, -0.01, -0.02)), pump],
    toFront: [pump, v3(0.42, -0.72, 0.28), polar(0.77, -66 * DEG, 0.6), polar(0.69, -72 * DEG, 0.9), polar(0.66, -54 * DEG, 1.5), polar(0.65, -54 * DEG, INLET_STRUTS.z), polar(0.4, -54 * DEG, INLET_STRUTS.z), polar(0.16, -54 * DEG, INLET_STRUTS.z)],
    toMiddle: [pump, v3(0.3, -0.62, 0.36), polar(0.6, -88 * DEG, 0.56), polar(0.4, -90 * DEG, 0.55), polar(0.2, -90 * DEG, 0.54)],
    toRear: [pump, v3(0.42, -0.62, 0.0), v3(0.48, -0.5, -0.5), v3(0.48, -0.46, -1.2), polar(0.63, -45 * DEG, REAR_FRAME.z), polar(0.4, -45 * DEG, REAR_FRAME.z), polar(0.15, -45 * DEG, -1.37)],
    scavenge: [polar(0.18, -90 * DEG, 0.6), polar(0.45, -90 * DEG, 0.62), polar(0.66, -90 * DEG, 0.64), polar(0.7, -70 * DEG, 0.7), polar(0.72, -58 * DEG, 0.78), v3(cool.x - 0.04, cool.y, 0.815)],
    toTank: [v3(cool.x, cool.y + 0.02, 0.96), polar(0.72, -44 * DEG, 1.02), polar(0.72, -37 * DEG, 1.1)],
  };
}

// ───────────────────────────── the test stand ─────────────────────────────

/** The floor under the engine's axis. */
export const FLOOR_Y = -1.9;
export const STAND = { x: 0.86, yBeam: -1.18, beam: 0.13, z0: 3.3, z1: -4.35, zCell: 3.72 };

/**
 * The stand: a cradle that carries intake, engine and nozzles on thin steel
 * plates standing on the floor. The plates hold the weight but give way fore
 * and aft, so the whole thrust goes into the load cell at the front.
 */
export function standGeometry(): { cradle: THREE.BufferGeometry; plates: THREE.BufferGeometry; loadCell: THREE.BufferGeometry; block: THREE.BufferGeometry } {
  const s = STAND;
  const b = s.beam;
  const zc = (s.z0 + s.z1) / 2;
  const cradle: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    cradle.push(placed(box(b, b, s.z0 - s.z1), [side * s.x, s.yBeam, zc]));
    // arms to the intake, the casing between the compressors, the turbine casing and the secondary nozzle
    const arm = (z: number, x: number, y: number) => cradle.push(rodBetween(v3(side * s.x, s.yBeam + 0.03, z), v3(side * x, y, z), 0.032, 14));
    arm(3.05, DUCT_HALF + WALL + 0.01, -0.45);
    arm(2.3, 0.6, -0.42);
    arm(MID_STRUTS.z, 0.62, -0.06);
    arm(-1.32, 0.6, -0.12);
    arm(-3.6, 0.78, -0.16);
    // the pads they are pinned to
    cradle.push(placed(box(0.05, 0.12, 0.12), [side * (DUCT_HALF + WALL + 0.02), -0.45, 3.05]));
    cradle.push(placed(cylinder(0.04, 0.09, 'x', 18), [side * 0.6, -0.06, MID_STRUTS.z]));
    cradle.push(placed(cylinder(0.04, 0.09, 'x', 18), [side * 0.59, -0.12, -1.32]));
    cradle.push(placed(cylinder(0.04, 0.07, 'x', 18), [side * 0.795, -0.16, -3.6]));
  }
  for (const z of [s.z0 - b / 2, 1.0, -1.32, s.z1 + b / 2]) cradle.push(placed(box(2 * s.x + b, b * 0.8, b * 0.8), [0, s.yBeam, z]));
  const plates: THREE.BufferGeometry[] = [];
  const h = s.yBeam - b / 2 - FLOOR_Y;
  for (const side of [-1, 1])
    for (const z of [2.7, 0.6, -1.7, -3.9]) {
      plates.push(placed(box(0.16, h, 0.014), [side * s.x, FLOOR_Y + h / 2, z]));
      plates.push(placed(box(0.26, 0.024, 0.16), [side * s.x, FLOOR_Y + 0.012, z]));
    }
  const block = merge([placed(box(0.5, s.yBeam + 0.12 - FLOOR_Y, 0.3), [0, (s.yBeam + 0.12 + FLOOR_Y) / 2, s.zCell + 0.15]), placed(box(0.8, 0.05, 0.7), [0, FLOOR_Y + 0.025, s.zCell + 0.2])]);
  const loadCell = merge([rodBetween(v3(0, s.yBeam, s.z0 - 0.04), v3(0, s.yBeam, s.zCell), 0.026, 14), placed(cylinder(0.062, 0.1, 'z', 28), [0, s.yBeam, (s.z0 + s.zCell) / 2 + 0.03]), placed(cylinder(0.08, 0.02, 'z', 28), [0, s.yBeam, s.zCell - 0.01])]);
  return { cradle: merge(cradle), plates: merge(plates), loadCell, block };
}

/** The air cart: a compressor on wheels, with a hose to the starter. */
export const CART = { x: -2.15, z: -0.25, w: 0.72, h: 0.8, d: 1.25 };
export function airCartGeometry(): { body: THREE.BufferGeometry; trim: THREE.BufferGeometry; wheels: THREE.BufferGeometry } {
  const c = CART;
  const y0 = FLOOR_Y + 0.24;
  const body = extrude(roundedRect(c.w, c.h, 0.05), c.d, 0.012, 6).translate(c.x, y0 + c.h / 2, c.z - c.d / 2);
  const trim: THREE.BufferGeometry[] = [placed(box(c.w * 0.9, 0.06, c.d * 0.96), [c.x, y0 - 0.02, c.z]), rodBetween(v3(c.x, y0 + 0.02, c.z + c.d / 2), v3(c.x, y0 + 0.02, c.z + c.d / 2 + 0.45), 0.02, 10), placed(cylinder(0.014, 0.3, 'x', 10), [c.x, y0 + 0.02, c.z + c.d / 2 + 0.45])];
  // louvres on the side that faces the engine, and the coupling the hose screws onto
  for (let i = 0; i < 6; i++) trim.push(placed(box(0.02, 0.03, 0.5), [c.x + c.w / 2 + 0.004, y0 + 0.3 + i * 0.07, c.z - 0.2]));
  trim.push(rodBetween(v3(c.x + c.w / 2 - 0.02, y0 + 0.2, c.z + 0.35), v3(c.x + c.w / 2 + 0.07, y0 + 0.2, c.z + 0.35), 0.066, 24));
  const wheels: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) wheels.push(placed(cylinder(0.13, 0.08, 'x', 24), [c.x + sx * (c.w / 2 - 0.02), FLOOR_Y + 0.13, c.z + sz * (c.d / 2 - 0.2)]));
  return { body, trim: merge(trim), wheels: merge(wheels) };
}
export function airHosePath(): THREE.Vector3[] {
  const c = CART;
  const y = FLOOR_Y + 0.44;
  return [v3(c.x + c.w / 2 + 0.05, y, c.z + 0.35), v3(c.x + c.w / 2 + 0.25, y - 0.05, c.z + 0.35), v3(-1.3, FLOOR_Y + 0.09, 0.12), v3(-0.95, FLOOR_Y + 0.09, 0.12), v3(-0.6, FLOOR_Y + 0.2, 0.08), v3(-0.32, -1.3, 0.03), v3(STARTER_INLET.x, -1.02, STARTER_INLET.z), STARTER_INLET];
}
/** The control room's cable to the electronic control. */
export function harnessPath(): THREE.Vector3[] {
  const e = polar((EEC.r0 + EEC.r1) / 2, EEC.a0 + 24 * DEG, EEC.z1 - 0.03);
  return [v3(-1.6, FLOOR_Y + 0.02, 1.7), v3(-1.05, FLOOR_Y + 0.05, 1.3), v3(-0.99, -1.3, 1.1), v3(-0.9, -0.9, 1.05), v3(e.x - 0.03, e.y - 0.1, 1.06), e];
}
/** Someone to give the engine its size, beside the mouth of the intake. */
export const FIGURE_AT = v3(-1.45, FLOOR_Y, 4.35);

// ───────────────────────────── the gas itself ─────────────────────────────

/** How far the visible jet reaches behind the nozzle. */
export const PLUME_LENGTH = 4.6;
/** Stations between which the stream is round, for the display (the intake ahead of it is drawn by its own rules). */
export const GAS_PATH = { zFront: FACE.z, zBack: PRIMARY.zHinge };

/** The gas inside the engine as a closed body, for glass casings and for looking up the nozzle (see `view/gasPath.ts`). */
export function gasBodyGeometry(): THREE.BufferGeometry {
  const outer = OUTER_WALL.map(([z, r]) => [z, r - 0.002] as [number, number]);
  const inner = INNER_WALL.map(([z, r]) => [z, r + 0.002] as [number, number]).reverse();
  const exit: [number, number][] = [
    [primaryExitZ(SIZING.a8) + 0.02, throatR(A8_MIN * SIZING.a8) - 0.004],
    [primaryExitZ(SIZING.a8) + 0.02, 0],
    [-2.625, 0],
  ];
  return latheZ([[FACE.z, 0], ...outer, ...exit, ...inner, [1.99, 0]], 96);
}
/** The jet, drawn at unit radius and unit length: the view stretches it to the nozzle. */
export function plumeGeometry(): THREE.BufferGeometry {
  const pts: [number, number][] = [[0, 0]];
  const n = 48;
  for (let i = 0; i <= n; i++) pts.push([-i / n, 1]);
  pts.push([-1, 0]);
  return latheZ(pts, 48);
}
