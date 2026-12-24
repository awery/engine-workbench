import * as THREE from 'three';
import { extrude, latheX, merge } from '../../../core/geom';
import { AXLE_Y, CRANK, ROD, ROD_INSIDE, VALVE_MID } from '../valvegear';

/**
 * Where everything is. All of the model is drawn in metres, as on the
 * locomotive itself: x to its right-hand side, y up from the top of the rail,
 * z to the rear, with the driving axle at z = 0. The front is at -z. One
 * scale at the root brings the whole down to the size of the bench.
 */
export const SCALE = 0.22;
/** height of the rail in the world of the bench */
export const RAIL_Y = -0.42;
/** the floor of the testing plant below the rail, m */
export const PIT = 1.62;
/** the pit's floor, in the world of the bench */
export const FLOOR_Y = RAIL_Y - PIT * SCALE;

/** A place on the locomotive, in the world of the bench. */
export const toWorld = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x * SCALE, RAIL_Y + y * SCALE, z * SCALE);

// ───────────────────────────── wheels and frames ─────────────────────────────

export const WHEEL = { r: 1.016, flange: 1.046, x0: 0.68, x1: 0.826, hub: 0.872 };
/** leading, driving and trailing coupled axle */
export const AXLES = [-2.21, 0, 2.21];
export const BOGIE = { r: 0.4825, z: [-5.791, -3.886], x0: 0.68, x1: 0.815 };
export const CARRYING = { r: 0.559, z: 5.105, x0: 0.68, x1: 0.82 };
export const FRAME = { x0: 0.628, x1: 0.656, front: -7.12, back: 7.42 };
export const BOARD = { y: 2.0, front: 1.72, x0: 0.86, x1: 1.3 };

/** planes in which the rods on each side run: middle of each, and half its thickness, m from the middle of the locomotive */
export const PLANE = {
  coupling: { x: 0.92, h: 0.034 },
  main: { x: 1.022, h: 0.036 },
  returnCrank: { x: 1.092, h: 0.02 },
  /** link, combination lever, the crosshead's arm */
  gear: { x: 1.1375, h: 0.018 },
  /** eccentric rod, radius rod, union link */
  rods: { x: 1.1815, h: 0.015 },
  /** arms that lift the radius rods */
  lift: { x: 1.222, h: 0.014 },
};
/** the shaft with the arms that lift the radius rods, and the arm the reach rod from the cab pulls at */
export const WEIGHSHAFT = { z: -1.105, y: 1.8, arm: 0.55, reach: 0.31, reachX: 1.262 };

// ───────────────────────────── cylinders ─────────────────────────────

/** half the length of a cylinder's bore, and of a steam chest */
export const CYL = { r: 0.2413, half: 0.425, cover: 0.05, wall: 0.034, piston: 0.13, chest: 0.54, valveR: 0.1016, z: -(ROD + 1.84), x: PLANE.main.x };
/** crosshead pin to the middle of the piston */
export const PISTON_REACH = 1.84;
/** ports: distance of their edges from the middle of the chest, m */
export const PORT = { in: 0.338, out: 0.3825 };
export const VALVE_Y = 1.5;
/** from the pin of the combination lever to the middle of the valve */
export const VALVE_REACH = VALVE_MID - CYL.z;

/** the inside cylinder looks down on the driving axle: 1 in 8 */
export const INCLINE = Math.atan(1 / 8);
export const INSIDE = { reach: 1.8, s: ROD_INSIDE + 1.8, valveX: 0.43 };
/** a point on the line of the inside cylinder, at a distance in front of the driving axle */
export const onIncline = (s: number, off = 0): { z: number; y: number } => ({
  z: -s * Math.cos(INCLINE) + off * Math.sin(INCLINE),
  y: AXLE_Y + s * Math.sin(INCLINE) + off * Math.cos(INCLINE),
});
export const INSIDE_Z = onIncline(INSIDE.s).z;

/**
 * The two levers in front of the cylinders. The long one turns on a fixed pin,
 * its one arm twice as long as the other: the long arm holds the right-hand
 * valve, the short one carries the pin of the second lever, which has equal
 * arms and joins the left-hand valve to the inside one.
 */
const equalMid = (-CYL.x + INSIDE.valveX) / 2;
export const LEVERS = {
  z: -5.74,
  y: VALVE_Y,
  right: CYL.x,
  left: -CYL.x,
  inside: INSIDE.valveX,
  /** middle of the equal lever, when both stand square */
  equal: equalMid,
  pivot: equalMid + (CYL.x - equalMid) / 3,
};

// ───────────────────────────── boiler ─────────────────────────────

export const BOILER = {
  y: 2.857,
  /** shell: radius at the front and at the back, and between which stations it widens */
  rFront: 0.876,
  rBack: 0.978,
  taper: [-1.2, 1.1] as [number, number],
  plate: 0.018,
  lagging: 0.045,
  tubePlateFront: -3.1,
  tubePlateBack: 2.69,
  smokebox: { front: -6.0, r: 0.921, plate: 0.016 },
  dome: { z: 0.62, r: 0.36, top: 3.985 },
  safety: [4.42, 4.78],
  chimney: { z: [-4.98, -4.5], top: 3.99 },
};
export const shellRadius = (z: number): number => {
  const [a, b] = BOILER.taper;
  const t = Math.min(1, Math.max(0, (z - a) / (b - a)));
  return BOILER.rFront + (BOILER.rBack - BOILER.rFront) * t;
};

export const FIREBOX = {
  /** outer wrapper, inner box of copper, and the grate, front and back */
  shell: [3.95, 5.95] as [number, number],
  box: [4.06, 5.85] as [number, number],
  ringY: 1.42,
  halfShell: 1.14,
  halfBox: 1.05,
  copper: 0.014,
  crown: 3.313,
  /** the grate falls toward the front */
  grateY: [1.45, 1.62] as [number, number],
  door: { y: 2.36, w: 0.42, h: 0.3 },
  chamber: { y: 2.8, r: 0.78 },
  /** the brick arch, from under the tubes up and back */
  arch: { z0: 4.09, y0: 2.1, z1: 5.05, y1: 2.62, t: 0.12 },
};
/** heights of the bottom and the top of the gauge glass above the rail */
export const GLASS = { y0: 3.385, y1: 3.625, z: 6.0, x: 0.42 };
/** height of the water above the rail for a reading of the glass, 0 to 1 */
/** the steam pipe in the boiler has to stay above the water */
export const DRY_LIMIT = 3.66;
export const waterY = (level: number): number => Math.max(FIREBOX.ringY, GLASS.y0 + (GLASS.y1 - GLASS.y0) * level);

export const CAB = { front: 5.76, back: 7.44, floor: 1.86, side: 1.32, roof: 3.42, top: 3.975 };
/** where the engine pulls */
export const DRAWBAR = { y: 1.05, z: 7.46, post: 9.05 };

// ───────────────────────────── drawing tools ─────────────────────────────

/** Solid of revolution about an axis along the locomotive; profile as [z, radius]. */
export const latheZ = (profile: [number, number][], segments = 48): THREE.BufferGeometry => latheX(profile, segments).rotateY(-Math.PI / 2);

/** A plate standing along the locomotive: its shape drawn as (z, y), its thickness from x0 to x1. */
export const plateX = (shape: THREE.Shape, x0: number, x1: number, bevel = 0, curve = 16): THREE.BufferGeometry =>
  extrude(shape, x1 - x0, bevel, curve)
    .rotateY(-Math.PI / 2)
    .translate(x1, 0, 0);

/** A plate standing across the locomotive: its shape drawn as (x, y), its thickness from z0 to z1. */
export const plateZ = (shape: THREE.Shape, z0: number, z1: number, bevel = 0, curve = 24): THREE.BufferGeometry => extrude(shape, z1 - z0, bevel, curve).translate(0, 0, z0);

/** A level plate: its shape drawn as (x, -z), its thickness from y0 to y1. */
export const plateY = (shape: THREE.Shape, y0: number, y1: number, bevel = 0): THREE.BufferGeometry =>
  extrude(shape, y1 - y0, bevel)
    .rotateX(-Math.PI / 2)
    .translate(0, y0, 0);

export function polygon(points: [number, number][]): THREE.Shape {
  const s = new THREE.Shape();
  points.forEach(([a, b], i) => (i ? s.lineTo(a, b) : s.moveTo(a, b)));
  s.closePath();
  return s;
}

/** A box given by its corners. */
export const block = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): THREE.BufferGeometry =>
  new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);

/** A short shaft across the locomotive. */
export const pinX = (r: number, x0: number, x1: number, y = 0, z = 0, radial = 20): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(r, r, x1 - x0, radial).rotateZ(Math.PI / 2).translate((x0 + x1) / 2, y, z);

/** A ring across the locomotive: a bearing bush or the eye of a rod. */
export function eyeX(rOut: number, rIn: number, x0: number, x1: number, y = 0, z = 0): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.absarc(0, 0, rOut, 0, Math.PI * 2, false);
  const h = new THREE.Path();
  h.absarc(0, 0, rIn, 0, Math.PI * 2, true);
  s.holes.push(h);
  return plateX(s, x0, x1, 0, 14).translate(0, y, z);
}

/**
 * A rod between two pins, lying along +z from the first pin at the origin to
 * the second at `length`. Flanged like a rolled beam, as fast engines have
 * them: strength at the edges, no more weight in the middle than is needed.
 */
export function rodX(o: { length: number; rA: number; rB: number; bore: number; boreB?: number; hA: number; hB: number; half: number; flange?: number }): THREE.BufferGeometry {
  const { length: L, rA, rB, hA, hB, half } = o;
  const za = rA * 0.86;
  const zb = L - rB * 0.86;
  const f = o.flange ?? 0;
  const parts = [eyeX(rA, o.bore, -half, half), eyeX(rB, o.boreB ?? o.bore, -half, half, 0, L)];
  const strip = (a0: number, a1: number, b0: number, b1: number, h: number) =>
    parts.push(
      plateX(
        polygon([
          [za, a0],
          [zb, b0],
          [zb, b1],
          [za, a1],
        ]),
        -h,
        h,
      ),
    );
  if (f > 0) {
    strip(hA - f, hA, hB - f, hB, half * 0.92);
    strip(-hA, -hA + f, -hB, -hB + f, half * 0.92);
    strip(-hA + f, hA - f, -hB + f, hB - f, half * 0.34);
  } else strip(-hA, hA, -hB, hB, half * 0.85);
  return merge(parts);
}

/** Bolts or rivets along a line. */
export function studs(points: THREE.Vector3[], r: number, h: number, axis: 'x' | 'y' | 'z', radial = 6): THREE.BufferGeometry {
  return merge(
    points.map((p) => {
      const g = new THREE.CylinderGeometry(r, r, h, radial);
      if (axis === 'x') g.rotateZ(Math.PI / 2);
      else if (axis === 'z') g.rotateX(Math.PI / 2);
      return g.translate(p.x, p.y, p.z);
    }),
  );
}
export { CRANK };
