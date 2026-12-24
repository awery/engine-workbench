import * as THREE from 'three';
import { circleHole, cylinder, gear, inverted, merge, roundedRect, subtract, sweepRod, union, v3 } from '../../../core/geom';
import { block, latheY, latheZ, plateX, plateY, plateZ, polygon } from '../../shared/solids';
import { wheelGeometry } from './cylinders';
import * as l from './layout';

/**
 * What stands still and carries the rest: bedplate, bearings, columns and
 * guides, thrust block and stern bearing, the ship's double bottom they are
 * bolted to; and the two small steam engines that turn and reverse the big one.
 */

type G = THREE.BufferGeometry;
const Z = l.CYL.z;

/** Bedplate: a box girder along each side, and a cross girder with a saddle under every bearing. */
export function bedplateGeometry(): G {
  const B = l.BED;
  const parts: G[] = [];
  const t = 0.036;
  // three castings, bolted together between the cylinders
  const joints = [B.z0, 0.97, 3.29, B.z1];
  for (let i = 0; i < 3; i++) {
    const [z0, z1] = [joints[i] + (i ? 0.0015 : 0), joints[i + 1] - (i < 2 ? 0.0015 : 0)];
    for (const s of [-1, 1]) {
      const [x0, x1] = s > 0 ? [B.in, B.out] : [-B.out, -B.in];
      const holes: G[] = [];
      for (const z of [Z[i] - 0.62, Z[i], Z[i] + 0.62]) if (z - 0.2 > z0 && z + 0.2 < z1) holes.push(cylinder(0.13, 0.3, 'x', 28).scale(1, 1.25, 1).translate(s * B.out, -0.42, z));
      parts.push(
        subtract(
          union(
            block(x0, x1, B.bottom + 0.0005, B.top - 0.06, z0, z1),
            // flanges: a wide foot on the tank top, and the seat of the columns
            block(s > 0 ? x0 : x0 - 0.13, s > 0 ? x1 + 0.13 : x1, B.bottom + 0.0003, B.bottom + 0.055, z0 + 0.0002, z1 - 0.0002),
            block(s > 0 ? x0 - 0.0 : x0 - 0.05, s > 0 ? x1 + 0.05 : x1, B.top - 0.062, B.top, Z[i] - 0.46, Z[i] + 0.46),
          ),
          block(x0 + t, x1 - t, B.bottom + 0.055, B.top - 0.1, z0 + t, z1 - t),
          ...holes,
        ),
      );
    }
  }
  for (const [z0, z1] of l.BEARINGS) {
    const saddle = new THREE.Shape();
    saddle.moveTo(-B.in - 0.0, B.bottom + 0.0007);
    saddle.lineTo(B.in, B.bottom + 0.0007);
    saddle.lineTo(B.in, -0.05);
    saddle.lineTo(0.52, -0.05);
    saddle.lineTo(0.42, 0);
    saddle.lineTo(0.2305, 0);
    saddle.absarc(0, 0, 0.2305, 0, -Math.PI, true);
    saddle.lineTo(-0.42, 0);
    saddle.lineTo(-0.52, -0.05);
    saddle.lineTo(-B.in, -0.05);
    saddle.closePath();
    for (const s of [-1, 1]) {
      const h = new THREE.Path(roundedRect(0.5, 0.52, 0.1).getPoints(8).map((p) => new THREE.Vector2(p.x + s * 0.64, p.y - 0.5)).reverse());
      saddle.holes.push(h);
    }
    const w = Math.min(0.3, z1 - z0);
    const mid = (z0 + z1) / 2;
    parts.push(plateZ(saddle, mid - w / 2, mid + w / 2, 0, 20));
  }
  return merge(parts);
}

/** Main bearings: white metal in steel shells, held down by caps with two bolts each. */
export function mainBearingsGeometry(): { caps: G; shells: G; metal: G; bolts: G } {
  const caps: G[] = [];
  const shells: G[] = [];
  const metal: G[] = [];
  const bolts: G[] = [];
  const ring = (r0: number, r1: number, z0: number, z1: number) =>
    latheZ(
      [
        [z0, r0],
        [z1, r0],
        [z1, r1],
        [z0, r1],
        [z0, r0],
      ],
      44,
    );
  for (const [z0, z1] of l.BEARINGS) {
    const cap = new THREE.Shape();
    cap.moveTo(0.2305, 0.004);
    cap.lineTo(0.41, 0.004);
    cap.lineTo(0.41, 0.2);
    cap.lineTo(0.25, 0.36);
    cap.lineTo(-0.25, 0.36);
    cap.lineTo(-0.41, 0.2);
    cap.lineTo(-0.41, 0.004);
    cap.lineTo(-0.2305, 0.004);
    cap.absarc(0, 0, 0.2305, Math.PI, 0, true);
    cap.closePath();
    const mid = (z0 + z1) / 2;
    const w = Math.min(0.27, z1 - z0 - 0.03);
    caps.push(plateZ(cap, mid - w / 2, mid + w / 2, 0.006, 20));
    shells.push(ring(0.196, 0.23, z0, z1));
    metal.push(ring(l.SHAFT_R + 0.0008, 0.1957, z0 + 0.0005, z1 - 0.0005));
    for (const s of [-1, 1]) bolts.push(cylinder(0.036, 0.48, 'y', 16).translate(s * 0.33, 0.17, mid), cylinder(0.062, 0.06, 'y', 6).translate(s * 0.33, 0.31, mid), cylinder(0.075, 0.02, 'y', 20).translate(s * 0.33, 0.268, mid));
  }
  return { caps: merge(caps), shells: merge(shells), metal: merge(metal), bolts: merge(bolts) };
}

/** One column: a box casting, narrower toward the top, leaning in from the bedplate to the cylinders. `side` 1 in front, -1 behind. */
export function columnGeometry(side: number, k: number): G {
  const C = l.COLUMN;
  const t = 0.034;
  const outline = (d: number): THREE.Shape =>
    polygon(
      (
        [
          [-1.05 - d, 0.18 + d * 0.8],
          [-0.98 - d, 0.45],
          [-0.62 - d, 1.2],
          [-0.5 - d, 1.5],
          [-0.5 - d, 3.75 - d * 0.8],
          [-1.035 + d, 3.75 - d * 0.8],
          [-1.55 + d, 0.5],
          [-1.61 + d, 0.18 + d * 0.8],
        ] as [number, number][]
      ).map(([x, y]) => [-side * x, y]),
    );
  const taper = (g: G): G => {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = (p.getY(i) - 0.18) / 3.57;
      p.setZ(i, p.getZ(i) * (C.foot + (C.head - C.foot) * u));
    }
    g.computeVertexNormals();
    return g;
  };
  const wall = taper(plateZ(outline(0), -1, 1));
  const hole = inverted(taper(plateZ(outline(t), -1 + 0.11, 1 - 0.11)));
  const x = (a: number, b: number): [number, number] => (side > 0 ? [a, b] : [-b, -a]);
  const parts = [wall, hole, block(...x(1.0, 1.7), l.BED.top + 0.0005, 0.1805, -C.foot - 0.09, C.foot + 0.09), block(...x(0.47, 1.1), 3.7495, C.top - 0.0005, -C.head - 0.07, C.head + 0.07)];
  // ribs of the foot
  for (const s of [-1, 1]) parts.push(plateX(polygon([[s * (C.foot - 0.01), 0.18], [s * (C.foot + 0.08), 0.18], [s * (C.foot - 0.012), 0.42]]), ...x(1.29, 1.32)));
  for (const s of [-1, 1]) for (const q of [1.08, 1.62]) parts.push(cylinder(0.03, 0.05, 'y', 6).translate(side * q, 0.2, s * (C.foot + 0.05)));
  // brackets on the two forward columns behind carry the condenser
  if (side < 0 && k < 2)
    parts.push(
      subtract(plateZ(polygon([[-1.46, 0.98], [-1.61, 0.45], [-2.3, 0.45], [-2.3, 0.63], [-1.92, 0.7], [-1.62, 0.96]]), -0.2, 0.2), cylinder(0.075, 1, 'z', 20).translate(-1.72, 0.62, 0)),
    );
  return merge(parts).translate(0, 0, Z[k]);
}

/** Guide of a crosshead on its back column: a bright plate, hollow for the cooling water, with bars that hold the shoe when the engine runs astern. */
export function guideGeometry(k: number): { plate: G; bars: G; bolts: G } {
  const g = l.GUIDE;
  const box = subtract(block(-0.499, g.x, g.y0, g.y1, -g.half, g.half), block(-0.475, g.x - 0.03, g.y0 + 0.05, g.y1 - 0.05, -g.half + 0.05, g.half - 0.05));
  const bars: G[] = [];
  const bolts: G[] = [];
  for (const s of [-1, 1]) {
    const [a, b] = s > 0 ? [g.half - 0.01, g.half + 0.055] : [-g.half - 0.055, -g.half + 0.01];
    const [c, d] = s > 0 ? [g.half - 0.06, g.half + 0.055] : [-g.half - 0.055, -g.half + 0.06];
    bars.push(block(g.x + 0.0005, g.x + 0.0665, g.y0 + 0.01, g.y1 - 0.01, a, b), block(g.x + 0.066, g.x + 0.105, g.y0 + 0.01, g.y1 - 0.01, c, d));
    for (let i = 0; i < 6; i++) bolts.push(cylinder(0.017, 0.03, 'x', 6).translate(g.x + 0.119, g.y0 + 0.15 + (i * (g.y1 - g.y0 - 0.3)) / 5, s * (g.half + 0.02)));
  }
  const at = (x: G) => x.translate(0, 0, Z[k]);
  return { plate: at(box), bars: at(merge(bars)), bolts: at(merge(bolts)) };
}

/** Guides of the valve rods under the chests, and the bearings of the reverse shaft on the back columns. */
export function bracketsGeometry(): G {
  const parts: G[] = [];
  for (const [k, z] of l.CHEST.z.entries()) {
    const x = 0.12;
    // a stool under the chest with a bush for the rod
    parts.push(
      latheY(
        [
          [3.26, l.CHEST.rod + 0.001],
          [3.26, 0.085],
          [3.36, 0.085],
          [3.36, l.CHEST.rod + 0.001],
          [3.26, l.CHEST.rod + 0.001],
        ],
        24,
      ).translate(0, 0, z),
    );
    for (const s of [-1, 1]) {
      const fy = l.CYL.foot;
      parts.push(plateZ(polygon([[s * 0.07, 3.27], [s * 0.07, 3.35], [s * x, 3.42], [s * x, fy], [s * (x + 0.05), fy], [s * (x + 0.05), 3.39]]), -0.05, 0.05).translate(0, 0, z));
    }
    if (k === 0) continue;
  }
  // three bearings of the reverse shaft
  const S = l.REVERSE;
  for (const z of [Z[0], Z[1], 3.04]) {
    const ring = latheZ(
      [
        [-0.07, S.r + 0.001],
        [-0.07, 0.11],
        [0.07, 0.11],
        [0.07, S.r + 0.001],
        [-0.07, S.r + 0.001],
      ],
      32,
    ).translate(S.x, S.y, z);
    parts.push(ring);
    // on a column where there is one, else on a bracket down from the LP cylinder's foot
    const xf = l.columnFace(S.y);
    if (z < 3) parts.push(block(S.x + 0.09, xf + 0.02, S.y - 0.09, S.y + 0.09, z - 0.065, z + 0.065));
    else parts.push(plateZ(polygon([[S.x - 0.05, S.y + 0.098], [S.x + 0.05, S.y + 0.098], [-0.82, l.CYL.foot], [-1.0, l.CYL.foot]]), z - 0.035, z + 0.035), block(-1.0, -0.6, l.CYL.foot + 0.0003, l.CYL.foot + 0.05, z - 0.07, z + 0.92));
  }
  return merge(parts);
}

// ───────────────────────────── the reversing engine ─────────────────────────────

/** The all-round reversing gear on the HP front column: a worm wheel with a crank pin. About its own axis. */
export function reverseWheelGeometry(): G {
  const W = l.REVERSE.wheel;
  const disc = subtract(gear(56, W.r, 0.075, 0.045), ...[0, 1, 2, 3].map((i) => cylinder(0.062, 0.2, 'z', 20).translate(0.17 * Math.cos(0.785 + (i * Math.PI) / 2), 0.17 * Math.sin(0.785 + (i * Math.PI) / 2), 0)));
  return merge([disc, cylinder(0.05, 0.36, 'z', 24).translate(0, 0, -0.1), cylinder(0.034, 0.1, 'z', 18).translate(W.crank, 0, 0.055), cylinder(0.06, 0.05, 'z', 20).translate(W.crank, 0, 0.055)]);
}
/** Its bracket, worm shaft, the two small cylinders, and the hand wheel for when there is no steam. */
export function reverseEngineGeometry(): { frame: G; worm: G; hand: G } {
  const { x, y, r } = l.REVERSE.wheel;
  const z = l.REVERSE.lever.z - 0.055;
  const wx = x + r + 0.045;
  const col = l.columnFace(y);
  const frame = merge([
    // arm from the column to the bearing of the wheel, and up and down to those of the worm
    block(-col - 0.02, x + 0.07, y - 0.12, y + 0.12, l.COLUMN.foot * 0.6, z - 0.17),
    latheZ([[-0.29, 0.0505], [-0.29, 0.1], [-0.05, 0.1], [-0.05, 0.0505], [-0.29, 0.0505]], 28).translate(x, y, z),
    block(x - 0.02, wx + 0.05, y - 0.37, y - 0.27, z - 0.2, z - 0.09),
    block(wx - 0.05, wx + 0.05, y - 0.37, y - 0.27, z - 0.1, z + 0.05),
    block(x - 0.02, wx + 0.05, y + 0.27, y + 0.37, z - 0.2, z - 0.09),
    block(wx - 0.05, wx + 0.05, y + 0.27, y + 0.37, z - 0.1, z + 0.05),
    block(x - 0.02, x + 0.07, y - 0.37, y + 0.37, z - 0.2, z - 0.09),
    // the engine: two cylinders at the foot of the worm
    block(wx - 0.09, wx + 0.09, y - 0.74, y - 0.69, z - 0.17, z + 0.12),
    cylinder(0.062, 0.26, 'y', 24).translate(wx, y - 0.56, z - 0.1),
    cylinder(0.062, 0.26, 'y', 24).translate(wx, y - 0.56, z + 0.05),
    block(wx - 0.05, wx + 0.05, y - 0.45, y - 0.36, z - 0.16, z + 0.11),
    block(wx - 0.045, wx + 0.045, l.STATION.y, y - 0.739, z - 0.07, z + 0.02),
  ]);
  return { frame, worm: merge([wormGeometry(0.05, 0.36, 0.034).translate(wx, y, z), cylinder(0.02, 1.0, 'y', 14).translate(wx, y + 0.12, z)]), hand: merge([wheelGeometry(0.26, 0.017, 5).rotateX(Math.PI / 2).translate(wx, y + 0.62, z)]) };
}
/** A worm about y: a screw thread round a core. */
function wormGeometry(r: number, length: number, pitch: number): G {
  const pts: THREE.Vector3[] = [];
  const turns = (length * 0.92) / pitch;
  for (let i = 0; i <= turns * 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    pts.push(v3(r * Math.cos(a), -length * 0.46 + (i / 12) * pitch, r * Math.sin(a)));
  }
  return merge([cylinder(r * 0.9, length, 'y', 24), sweepRod(new THREE.CatmullRomCurve3(pts), pitch * 0.3, pts.length * 2, 6)]);
}

// ───────────────────────────── the turning engine ─────────────────────────────

/** Turning engine at the aft end: a worm that can be swung into the big wheel, driven by a small steam engine. */
export function turningEngineGeometry(): { base: G; worm: G; fly: G } {
  const T = l.TURNING;
  const wx = T.r + T.worm;
  const bed = l.BED;
  const base = merge([
    block(1.12, 1.6, bed.top + 0.0004, bed.top + 0.06, bed.z1 - 0.42, bed.z1 - 0.0),
    block(1.14, 1.58, bed.top - 0.55, bed.top + 0.0595, bed.z1 - 0.004, bed.z1 + 0.06),
    block(1.22, 1.5, bed.top + 0.0595, 0.6, bed.z1 - 0.34, bed.z1 - 0.06),
    cylinder(0.095, 0.3, 'y', 24).translate(1.36, 0.745, bed.z1 - 0.2),
    cylinder(0.115, 0.03, 'y', 24).translate(1.36, 0.905, bed.z1 - 0.2),
    cylinder(0.05, 0.22, 'y', 20).translate(1.5, 0.74, bed.z1 - 0.2),
  ]);
  return {
    base,
    worm: merge([wormGeometry(0.055, 0.42, 0.055).translate(wx, 0, T.z), cylinder(0.026, 0.86, 'y', 16).translate(wx, 0.1, T.z), cylinder(0.075, 0.1, 'y', 24).translate(wx, 0.32, T.z), cylinder(0.075, 0.08, 'y', 24).translate(wx, -0.29, T.z), block(wx - 0.02, 1.3, 0.28, 0.36, T.z - 0.03, T.z + 0.03), cylinder(0.09, 0.09, 'y', 24).translate(wx, 0.5, T.z), cylinder(0.022, 0.42, 'x', 14).translate(wx + 0.21, 0.5, T.z)]),
    fly: merge([gearlessDisc(0.24, 0.06), cylinder(0.024, 0.34, 'z', 14).translate(0, 0, -0.15)]).translate(1.36, 0.46, bed.z1 + 0.13),
  };
}
const gearlessDisc = (r: number, w: number): G => {
  const s = new THREE.Shape();
  s.absarc(0, 0, r, 0, Math.PI * 2, false);
  for (let i = 0; i < 5; i++) s.holes.push(circleHole(0.14 * Math.cos((i / 5) * Math.PI * 2), 0.14 * Math.sin((i / 5) * Math.PI * 2), 0.036));
  return plateZ(s, -w / 2, w / 2, 0.004);
};

// ───────────────────────────── thrust block, stern, ship ─────────────────────────────

/** Kingsbury thrust block: the collar on the shaft leans on eight tilting shoes on each side, and they on the ship. */
export function thrustBlockGeometry(): { housing: G; shoes: G; bolts: G } {
  const T = l.THRUST;
  const outer = latheZ(
    [
      [T.z0, 0.0],
      [T.z0, 0.34],
      [T.z0 + 0.1, 0.34],
      [T.z0 + 0.13, T.collarR + 0.12],
      [T.z1 - 0.13, T.collarR + 0.12],
      [T.z1 - 0.1, 0.34],
      [T.z1, 0.34],
      [T.z1, 0.0],
    ],
    48,
  );
  const housing = subtract(
    union(outer, block(-0.74, 0.74, l.BED.bottom + 0.0004, -0.62, T.z0 + 0.02, T.z1 - 0.02), block(-0.56, 0.56, -0.7, -0.02, T.z0 + 0.16, T.z1 - 0.16), block(-0.68, 0.68, -0.05, 0.05, T.z0 + 0.14, T.z1 - 0.14)),
    latheZ(
      [
        [T.z0 - 0.1, 0],
        [T.z0 - 0.1, l.SHAFT_R + 0.004],
        [T.z0 + 0.13, l.SHAFT_R + 0.004],
        [T.z0 + 0.131, 0.33],
        [T.z - 0.26, 0.33],
        [T.z - 0.26, T.collarR + 0.045],
        [T.z + 0.26, T.collarR + 0.045],
        [T.z + 0.26, 0.33],
        [T.z1 - 0.131, 0.33],
        [T.z1 - 0.13, l.SHAFT_R + 0.004],
        [T.z1 + 0.1, l.SHAFT_R + 0.004],
        [T.z1 + 0.1, 0],
      ],
      44,
    ),
  );
  const shoes: G[] = [];
  for (const s of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const h = 0.33;
      const shoe = new THREE.Shape();
      shoe.absarc(0, 0, T.collarR - 0.015, a - h, a + h, false);
      shoe.absarc(0, 0, l.SHAFT_R + 0.045, a + h, a - h, true);
      shoe.closePath();
      const face = T.z + s * (T.collar / 2 + 0.0015);
      shoes.push(plateZ(shoe, Math.min(face, face + s * 0.085), Math.max(face, face + s * 0.085), 0, 8));
      shoes.push(cylinder(0.045, 0.035, 'z', 16).translate(0.33 * Math.cos(a), 0.33 * Math.sin(a), face + s * 0.102));
    }
    shoes.push(latheZ([[T.z + s * 0.1845, l.SHAFT_R + 0.04], [T.z + s * 0.1845, T.collarR + 0.03], [T.z + s * 0.255, T.collarR + 0.03], [T.z + s * 0.255, l.SHAFT_R + 0.04], [T.z + s * 0.1845, l.SHAFT_R + 0.04]].sort((p, q) => (s > 0 ? 0 : 0)) as [number, number][], 40));
  }
  const bolts: G[] = [];
  for (const s of [-1, 1]) for (const z of [T.z0 + 0.24, T.z1 - 0.24]) bolts.push(cylinder(0.032, 0.2, 'y', 14).translate(s * 0.63, 0.01, z), cylinder(0.055, 0.05, 'y', 6).translate(s * 0.63, 0.075, z));
  return { housing, shoes: merge(shoes.map(facing)), bolts: merge(bolts) };
}
/** Turned the right way out, whichever end its profile began at. */
function facing(g: G): G {
  const p = g.attributes.position;
  const idx = g.index;
  const n = idx ? idx.count : p.count;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let v = 0;
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(p, idx ? idx.getX(i) : i);
    b.fromBufferAttribute(p, idx ? idx.getX(i + 1) : i + 1);
    c.fromBufferAttribute(p, idx ? idx.getX(i + 2) : i + 2);
    v += a.dot(b.cross(c));
  }
  return v < 0 ? inverted(g) : g;
}

/** The stern of the ship, as far as it is needed: the tube the shaft goes out through, lined with strips of lignum vitae. */
export function sternGeometry(): { tube: G; wood: G } {
  const S = l.STERN;
  const r = l.SHAFT_R + 0.012;
  const tube = merge([
    latheZ([[S.z0 - 0.12, r + 0.002], [S.z0 - 0.12, 0.29], [S.z0 - 0.04, 0.29], [S.z0 - 0.04, S.r], [S.z1, S.r - 0.03], [S.z1, r + 0.045], [S.z0, r + 0.045], [S.z0, r + 0.002], [S.z0 - 0.12, r + 0.002]], 40),
    block(-0.5, 0.5, l.BED.bottom + 0.0004, -0.3, S.z0 + 0.06, S.z0 + 0.16),
    block(-0.5, 0.5, l.BED.bottom + 0.0006, -0.93, S.z0 - 0.2, S.z0 + 0.3),
  ]);
  return { tube, wood: latheZ([[S.z0 + 0.001, r + 0.0008], [S.z1 - 0.001, r + 0.0008], [S.z1 - 0.001, r + 0.0445], [S.z0 + 0.001, r + 0.0445], [S.z0 + 0.001, r + 0.0008]], 40) };
}

/** A piece of the ship's double bottom, whose upper plating is the engine-room floor's tank top. */
export function doubleBottomGeometry(): { top: G; frames: G } {
  const T = l.TANK_TOP;
  const low = l.KEEL + 0.03;
  const top = merge([block(-T.x, T.x, T.y - 0.028, T.y, T.z0, T.z1)]);
  const frames: G[] = [block(-T.x + 0.05, T.x - 0.05, l.KEEL, low, T.z0 + 0.05, T.z1 - 0.05)];
  // the middle one stands just beside the middle, or a section along the shaft would show nothing else
  for (const x of [-2.2, -1.32, -0.05, 1.32, 2.2]) frames.push(block(x - 0.013, x + 0.013, low - 0.001, T.y - 0.0275, T.z0 + 0.06, T.z1 - 0.06));
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const z = T.z0 + 0.1 + ((T.z1 - T.z0 - 0.2) * i) / n;
    const s = polygon([[-T.x + 0.06, low - 0.0005], [T.x - 0.06, low - 0.0005], [T.x - 0.06, T.y - 0.0278], [-T.x + 0.06, T.y - 0.0278]]);
    for (const x of [-2.57, -1.76, -0.66, 0.66, 1.76, 2.57]) {
      const w = Math.abs(x) < 1 ? 0.62 : 0.42;
      s.holes.push(new THREE.Path(roundedRect(w, 0.85, w * 0.45).getPoints(8).map((p) => new THREE.Vector2(p.x + x, p.y + (low + T.y) / 2)).reverse()));
    }
    frames.push(plateZ(s, z - 0.012, z + 0.012));
  }
  return { top, frames: merge(frames) };
}

/** Floor plates in front of the engine, where it is worked from, on their legs, with a rail. */
export function platformGeometry(): { plates: G; frame: G } {
  const S = l.STATION;
  const [x0, x1, z0, z1] = [S.x - 0.02, 2.92, -1.9, 2.9];
  const legs: G[] = [];
  for (const x of [x0 + 0.08, x1 - 0.08]) for (const z of [z0 + 0.1, 0.5, z1 - 0.1]) legs.push(block(x - 0.03, x + 0.03, l.BED.bottom + 0.0003, S.y - 0.029, z - 0.03, z + 0.03));
  legs.push(block(x0 + 0.02, x1 - 0.02, S.y - 0.1, S.y - 0.0285, z0 + 0.05, z0 + 0.12), block(x0 + 0.02, x1 - 0.02, S.y - 0.1, S.y - 0.0285, z1 - 0.12, z1 - 0.05));
  return { plates: plateY(polygon([[x0, -z0], [x1, -z0], [x1, -z1], [x0, -z1]]), S.y - 0.028, S.y), frame: merge(legs) };
}
