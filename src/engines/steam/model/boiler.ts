import * as THREE from 'three';
import { cylinder, extrude, merge, placed, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import { BOILER, CAB, FIREBOX, GLASS, block, eyeX, insideCylinderRoom, latheZ, plateX, plateY, plateZ, polygon, shellRadius, studs } from './layout';

/**
 * The boiler: firebox, tubes, smokebox and what is in them.
 */

const B = BOILER;
const F = FIREBOX;
const Y = B.y;

// ───────────────────────────── outlines of the firebox ─────────────────────────────

/** The wrapper seen from behind, grown by `d`: the round top of the boiler, and sides that spread to the width of the grate. */
export function shellShape(d = 0, bottom = F.ringY): THREE.Shape {
  const r = B.rBack + d;
  const w = F.halfShell + d;
  const s = new THREE.Shape();
  s.moveTo(w, bottom);
  s.bezierCurveTo(w, bottom + 0.5, r, Y - 0.55, r, Y);
  s.absarc(0, Y, r, 0, Math.PI, false);
  s.bezierCurveTo(-r, Y - 0.55, -w, bottom + 0.5, -w, bottom);
  s.closePath();
  return s;
}
/** The copper firebox seen from behind, shrunk by `d`. */
export function boxShape(d = 0, bottom = F.ringY): THREE.Shape {
  const w = F.halfBox - d;
  const u = 0.82 - d;
  const top = F.crown - d;
  const s = new THREE.Shape();
  s.moveTo(w, bottom);
  s.bezierCurveTo(w, bottom + 0.55, u, 2.35, u, 2.85);
  s.bezierCurveTo(u, 3.16, u - 0.08, top - 0.03, 0.4, top);
  s.lineTo(-0.4, top);
  s.bezierCurveTo(-(u - 0.08), top - 0.03, -u, 3.16, -u, 2.85);
  s.bezierCurveTo(-u, 2.35, -w, bottom + 0.55, -w, bottom);
  s.closePath();
  return s;
}
/** The combustion chamber, which carries the box forward into the barrel. */
export function chamberShape(d = 0): THREE.Shape {
  const c = F.chamber;
  const r = c.r - d;
  const top = F.crown - d;
  const a = 0.6;
  const s = new THREE.Shape();
  s.moveTo(r * Math.cos(a), c.y + r * Math.sin(a));
  s.quadraticCurveTo(0.5 - d, top - 0.01, 0.32, top);
  s.lineTo(-0.32, top);
  s.quadraticCurveTo(-0.5 + d, top - 0.01, -r * Math.cos(a), c.y + r * Math.sin(a));
  s.absarc(0, c.y, r, Math.PI - a, Math.PI * 2 + a, false);
  s.closePath();
  return s;
}

// ───────────────────────────── tubes ─────────────────────────────

export interface Tube {
  x: number;
  y: number;
  r: number;
}
/** 43 large flues with the superheater in them, above, and 121 small tubes below. */
export const TUBES: { flues: Tube[]; small: Tube[] } = (() => {
  const c = F.chamber;
  const R = c.r - 0.022;
  /** Rows of tubes from a height down, each row set in the gaps of the one above, until there are enough. */
  const fill = (top: number, r: number, pitch: number, total: number): Tube[] => {
    const out: Tube[] = [];
    for (let row = 0, y = top; out.length < total && y > c.y - R + r; row++, y -= pitch * 0.867) {
      const half = Math.sqrt(Math.max(0, (R - r) ** 2 - (y - c.y) ** 2));
      const line: Tube[] = [];
      for (let i = -12; i <= 12; i++) {
        const x = (i + (row % 2) / 2) * pitch;
        if (Math.abs(x) <= half) line.push({ x, y, r });
      }
      // the last row takes what is left over, from its middle outward
      line.sort((p, q) => Math.abs(p.x) - Math.abs(q.x));
      out.push(...line.slice(0, total - out.length));
    }
    return out;
  };
  const flues = fill(F.crown - 0.115, 0.0667, 0.1505, 43);
  const low = Math.min(...flues.map((t) => t.y));
  const small = fill(low - 0.0667 - 0.0286 - 0.012, 0.0286, 0.0675, 121);
  return { flues, small };
})();

const holeAt = (t: Tube, grow = 0): THREE.Path => {
  const p = new THREE.Path();
  p.absarc(t.x, t.y, t.r + grow, 0, Math.PI * 2, true);
  return p;
};

/** A thin tube along the locomotive, open at both ends. */
function tubeZ(x: number, y: number, rOut: number, rIn: number, z0: number, z1: number, radial: number): THREE.BufferGeometry {
  return latheZ(
    [
      [z0, rIn],
      [z1, rIn],
      [z1, rOut],
      [z0, rOut],
      [z0, rIn],
    ],
    radial,
  ).translate(x, y, 0);
}

/**
 * Puts the triangles of a geometry in order, those farthest to the right
 * first, and notes where each lies. Hundreds of tubes lie one behind the
 * other: with this only the few rows just behind a cut need to be drawn (see
 * `showLayers`).
 */
function layered(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.attributes.position;
  const n = (g.index?.count ?? pos.count) / 3;
  const at = (i: number) => g.index?.getX(i) ?? i;
  const x = Float32Array.from({ length: n }, (_, t) => (pos.getX(at(3 * t)) + pos.getX(at(3 * t + 1)) + pos.getX(at(3 * t + 2))) / 3);
  const order = Uint32Array.from({ length: n }, (_, t) => t).sort((a, b) => x[b] - x[a]);
  const index = new Uint32Array(3 * n);
  order.forEach((t, k) => {
    for (let c = 0; c < 3; c++) index[3 * k + c] = at(3 * t + c);
  });
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.userData.x = Float32Array.from(order, (t) => x[t]);
  return g;
}
/** Draw only what lies between two distances from the middle of the locomotive, m; nothing at all if `to` is not less than `from`. */
export function showLayers(g: THREE.BufferGeometry, from: number, to: number): void {
  const x = g.userData.x as Float32Array;
  // the first triangle that lies farther to the left than a distance
  const first = (limit: number) => {
    let lo = 0;
    let hi = x.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (x[mid] > limit) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const a = first(from);
  g.setDrawRange(3 * a, 3 * Math.max(0, first(to) - a));
}

export function tubesGeometry(): { small: THREE.BufferGeometry; flues: THREE.BufferGeometry } {
  const z0 = B.tubePlateFront - 0.012;
  const z1 = B.tubePlateBack + 0.012;
  return {
    small: layered(merge(TUBES.small.map((t) => tubeZ(t.x, t.y, t.r, t.r - 0.0035, z0, z1, 10)))),
    flues: layered(merge(TUBES.flues.map((t) => tubeZ(t.x, t.y, t.r, t.r - 0.0045, z0, z1, 14)))),
  };
}

export function tubePlatesGeometry(): { front: THREE.BufferGeometry; back: THREE.BufferGeometry } {
  const all = [...TUBES.flues, ...TUBES.small];
  const front = new THREE.Shape();
  front.absarc(0, Y, B.rFront - B.plate, 0, Math.PI * 2, false);
  const dry = new THREE.Path();
  dry.absarc(0, DRY_PIPE.y, DRY_PIPE.r, 0, Math.PI * 2, true);
  front.holes.push(...all.map((t) => holeAt(t)), dry);
  const back = chamberShape(0);
  back.holes.push(...all.map((t) => holeAt(t)));
  return { front: plateZ(front, B.tubePlateFront, B.tubePlateFront + 0.026, 0, 10), back: plateZ(back, B.tubePlateBack - 0.026, B.tubePlateBack, 0, 10) };
}

// ───────────────────────────── shell ─────────────────────────────

/** steam pipe from the dome through the steam space to the smokebox */
export const DRY_PIPE = { y: 3.5, r: 0.092 };

const ringProfile = (z0: number, z1: number, grow: number, thick: number): [number, number][] => {
  const [a, b] = B.taper;
  const stations = [z0, a, b, z1].filter((z, i) => i === 0 || i === 3 || (z > z0 && z < z1));
  const outer = stations.map((z) => [z, shellRadius(z) + grow] as [number, number]);
  const inner = stations.map((z) => [z, shellRadius(z) + grow - thick] as [number, number]);
  return [...outer, ...inner.reverse()];
};

export function barrelGeometry(): THREE.BufferGeometry {
  const ring = latheZ(ringProfile(B.tubePlateFront, F.shell[0], 0, B.plate), 72).translate(0, Y, 0);
  return subtract(ring, cylinder(B.dome.r - 0.07, 0.5, 'y', 32).translate(0, Y + 0.95, B.dome.z));
}

/** The clothing of the boiler: insulation under painted sheet, held by bands. */
export function laggingGeometry(): { barrel: THREE.BufferGeometry; firebox: THREE.BufferGeometry; bands: THREE.BufferGeometry } {
  const t = B.lagging;
  const ring = latheZ(ringProfile(B.tubePlateFront, F.shell[0], t, t - 0.002), 72).translate(0, Y, 0);
  const barrel = subtract(ring, cylinder(B.dome.r + 0.004, 0.6, 'y', 32).translate(0, Y + 0.95, B.dome.z));
  const box = plateZ(shellShape(t, F.ringY + 0.05), F.shell[0] - 0.05, CAB.front, 0, 30);
  const firebox = subtract(
    box,
    plateZ(shellShape(0.002, F.ringY - 0.1), F.shell[0] - 0.002, CAB.front + 0.1, 0, 30),
    cylinder(B.rBack + 0.0445, 0.4, 'z', 64).translate(0, Y, F.shell[0] - 0.2),
    ...B.safety.map((z) => cylinder(0.075, 0.4, 'y', 20).translate(0, Y + B.rBack, z)),
  );
  const band = (z: number) => {
    const r = shellRadius(z) + t;
    return latheZ(
      [
        [z - 0.03, r + 0.001],
        [z + 0.03, r + 0.001],
        [z + 0.03, r + 0.007],
        [z - 0.03, r + 0.007],
        [z - 0.03, r + 0.001],
      ],
      72,
    ).translate(0, Y, 0);
  };
  const hoop = shellShape(t + 0.007, F.ringY + 0.05);
  const hole = shellShape(t + 0.001, F.ringY + 0.02);
  const strip = (z: number) => subtract(plateZ(hoop, z - 0.03, z + 0.03, 0, 30), plateZ(hole, z - 0.1, z + 0.1, 0, 30));
  return { barrel, firebox, bands: merge([band(-3.05), band(-1.75), band(-0.2), band(1.55), band(2.9), strip(3.96), strip(5.0)]) };
}

/** The wrapper of the firebox with its front and back plates. */
export function fireboxShellGeometry(): THREE.BufferGeometry {
  const [z0, z1] = F.shell;
  const p = B.plate;
  const d = F.door;
  return subtract(
    plateZ(shellShape(0), z0, z1, 0, 30),
    plateZ(shellShape(-p, F.ringY - 0.2), z0 + p, z1 - p, 0, 30),
    cylinder(B.rBack - p, 0.12, 'z', 64).translate(0, Y, z0),
    block(-d.w / 2, d.w / 2, d.y - d.h / 2, d.y + d.h / 2, z1 - 0.1, z1 + 0.1),
    ...B.safety.map((z) => cylinder(0.045, 0.3, 'y', 20).translate(0, Y + B.rBack, z)),
  );
}

/** The inner firebox of copper: sides, crown, back plate, and the combustion chamber in front. */
export function innerFireboxGeometry(): THREE.BufferGeometry {
  const [z0, z1] = F.box;
  const t = F.copper;
  const d = F.door;
  const box = subtract(
    plateZ(boxShape(0), z0, z1, 0, 24),
    plateZ(boxShape(t, F.ringY - 0.2), z0 + t, z1 - t, 0, 24),
    plateZ(chamberShape(t), z0 - 0.1, z0 + 0.1, 0, 24),
    block(-d.w / 2, d.w / 2, d.y - d.h / 2, d.y + d.h / 2, z1 - 0.1, z1 + 0.1),
  );
  const tunnel = chamberShape(0);
  tunnel.holes.push(new THREE.Path(chamberShape(t).getPoints(24).reverse()));
  return merge([box, plateZ(tunnel, B.tubePlateBack, z0 + 0.0005, 0, 24)]);
}

/** Ring that closes the water space round the grate, and the sleeve of the fire hole. */
export function foundationGeometry(): THREE.BufferGeometry {
  const [z0, z1] = F.shell;
  const [b0, b1] = F.box;
  const outer = polygon([
    [-F.halfShell + 0.018, -z0 - 0.018],
    [-F.halfShell + 0.018, -z1 + 0.018],
    [F.halfShell - 0.018, -z1 + 0.018],
    [F.halfShell - 0.018, -z0 - 0.018],
  ]);
  const hole = new THREE.Path();
  hole.moveTo(-F.halfBox, -b0);
  hole.lineTo(F.halfBox, -b0);
  hole.lineTo(F.halfBox, -b1);
  hole.lineTo(-F.halfBox, -b1);
  hole.closePath();
  outer.holes.push(hole);
  const d = F.door;
  const sleeve = polygon([
    [-d.w / 2, d.y - d.h / 2],
    [d.w / 2, d.y - d.h / 2],
    [d.w / 2, d.y + d.h / 2],
    [-d.w / 2, d.y + d.h / 2],
  ]);
  const w = d.w / 2 - 0.02;
  const h = d.h / 2 - 0.02;
  const inner = new THREE.Path();
  inner.moveTo(-w, d.y - h);
  inner.lineTo(-w, d.y + h);
  inner.lineTo(w, d.y + h);
  inner.lineTo(w, d.y - h);
  inner.closePath();
  sleeve.holes.push(inner);
  // its underside a hair above the edge of the wrapper it reaches into: level with it, it would flicker
  return merge([plateY(outer, F.ringY + 0.001, F.ringY + 0.07), plateZ(sleeve, b1 - 0.014, z1 + 0.01)]);
}

/** Stays: copper bolts through the water legs, and long steel ones from the crown to the wrapper. */
export function staysGeometry(): { side: THREE.BufferGeometry; crown: THREE.BufferGeometry } {
  const side: THREE.BufferGeometry[] = [];
  const crown: THREE.BufferGeometry[] = [];
  const half = (shape: THREE.Shape) => {
    // the right-hand side of an outline as a table from height to half width
    const pts = shape.getPoints(40).filter((p) => p.x > 0);
    return (y: number): number => {
      let best = 0;
      for (let i = 0; i + 1 < pts.length; i++) {
        const [a, b] = [pts[i], pts[i + 1]];
        if ((a.y - y) * (b.y - y) <= 0 && a.y !== b.y) best = Math.max(best, a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y));
      }
      return best;
    };
  };
  const wShell = half(shellShape(-0.01));
  const wBox = half(boxShape(0.006));
  for (const s of [-1, 1]) {
    for (let y = 1.62; y < 2.95; y += 0.135)
      for (let z = 4.18; z < 5.8; z += 0.135) side.push(cylinder(0.011, wShell(y) - wBox(y), 'x', 7).translate((s * (wShell(y) + wBox(y))) / 2, y, z));
  }
  for (let z = 2.9; z < 5.75; z += 0.19)
    for (const x of [-0.36, -0.18, 0, 0.18, 0.36]) {
      if (z > B.safety[0] - 0.12 && z < B.safety[1] + 0.12 && x === 0) continue;
      const y0 = F.crown - 0.006;
      const y1 = Y + Math.sqrt((B.rBack - 0.012) ** 2 - x * x);
      crown.push(cylinder(0.013, y1 - y0, 'y', 7).translate(x, (y0 + y1) / 2, z));
    }
  // and lengthwise at the back, between the two back plates, ending inside both like the others
  for (let y = 1.68; y < 3.2; y += 0.16)
    for (let x = -0.7; x <= 0.71; x += 0.14) {
      if (Math.abs(x) < 0.29 && Math.abs(y - F.door.y) < 0.24) continue;
      side.push(cylinder(0.011, F.shell[1] - F.box[1] - 0.004, 'z', 7).translate(x, y, (F.shell[1] + F.box[1]) / 2 - 0.008));
    }
  return { side: merge(side), crown: merge(crown) };
}

// ───────────────────────────── fire ─────────────────────────────

/** height of the grate at a station */
export const grateAt = (z: number): number => {
  const [z0, z1] = F.box;
  const t = Math.min(1, Math.max(0, (z - z0) / (z1 - z0)));
  return F.grateY[0] + (F.grateY[1] - F.grateY[0]) * t;
};

export function grateGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const [z0, z1] = F.box;
  const slope = Math.atan2(F.grateY[1] - F.grateY[0], z1 - z0);
  const L = z1 - z0 - 0.06;
  for (let x = -0.98; x < 0.99; x += 0.049) parts.push(new THREE.BoxGeometry(0.02, 0.085, L).rotateX(-slope).translate(x, grateAt((z0 + z1) / 2) - 0.045, (z0 + z1) / 2));
  for (const z of [z0 + 0.08, (z0 + z1) / 2, z1 - 0.08]) parts.push(new THREE.BoxGeometry(2.05, 0.05, 0.06).translate(0, grateAt(z) - 0.115, z));
  return merge(parts);
}

/** Two arched courses of fire brick, held up by the side walls: the flames have to go round its rear edge. */
export function archGeometry(): THREE.BufferGeometry {
  const a = F.arch;
  const len = Math.hypot(a.z1 - a.z0, a.y1 - a.y0);
  const slope = Math.atan2(a.y1 - a.y0, a.z1 - a.z0);
  const s = new THREE.Shape();
  const w = 0.88;
  s.moveTo(-w, -0.12);
  s.quadraticCurveTo(0, 0.12, w, -0.12);
  s.lineTo(w, -0.12 + a.t);
  s.quadraticCurveTo(0, 0.12 + a.t, -w, -0.12 + a.t);
  s.closePath();
  const rows: THREE.BufferGeometry[] = [];
  const n = 5;
  for (let i = 0; i < n; i++) rows.push(extrude(s, len / n - 0.012, 0, 18).translate(0, 0, (i * len) / n));
  return merge(rows).rotateX(-slope).translate(0, a.y0, a.z0);
}

/** The pan that catches the ash, with a door at its front and its back. The carrying axle runs through a hump in it. */
export function ashpanGeometry(): THREE.BufferGeometry {
  const [z0, z1] = [F.box[0] - 0.02, F.box[1] + 0.02];
  const yTop = F.ringY;
  // side sheets
  const side = polygon([
    [z0, yTop],
    [z0, 0.82],
    [z0 + 0.42, 0.72],
    [4.72, 1.24],
    [5.49, 1.24],
    [z1, 1.0],
    [z1, yTop],
  ]);
  const floor = polygon([
    [z0 + 0.012, 0.835],
    [z0 + 0.42, 0.735],
    [4.72, 1.255],
    [5.49, 1.255],
    [z1 - 0.012, 1.015],
    [z1 - 0.012, 1.0],
    [5.49, 1.24],
    [4.72, 1.24],
    [z0 + 0.42, 0.72],
    [z0 + 0.012, 0.82],
  ]);
  const w = 0.96;
  return merge([plateX(side, w, w + 0.012), plateX(side, -w - 0.012, -w), plateX(floor, -w, w)]);
}
/** The front damper: a flap over the front of the ashpan, hinged at its top. */
export const DAMPER = { z: F.box[0] - 0.02, y: F.ringY - 0.02, h: 0.54, w: 1.86 };
export function damperGeometry(): THREE.BufferGeometry {
  return merge([block(-DAMPER.w / 2, DAMPER.w / 2, -DAMPER.h, 0, -0.012, 0), cylinder(0.018, DAMPER.w + 0.12, 'x', 12), block(-0.03, 0.03, -DAMPER.h + 0.08, -DAMPER.h + 0.13, -0.06, -0.012)]);
}

/** A bed of coal of thickness 1 above the grate, to be stretched: lumps on top, flat beneath. */
export function fireBedGeometry(): THREE.BufferGeometry {
  const [z0, z1] = F.box;
  const g = new THREE.BoxGeometry(2.0, 1, z1 - z0 - 0.05, 46, 1, 40);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const top = pos.getY(i) > 0;
    const lump = 0.12 * (Math.sin(x * 41 + z * 17) + Math.sin(z * 37 - x * 23) + Math.sin(x * 71 + z * 59));
    // banked up a little under the door and in the back corners, as a good fire is
    const bank = 0.35 * Math.max(0, (z / (z1 - z0)) * 2) + 0.12 * Math.abs(x);
    pos.setY(i, top ? 1 + lump + bank : 0);
  }
  g.computeVertexNormals();
  return g;
}

// ───────────────────────────── smokebox ─────────────────────────────

export function smokeboxGeometry(): { shell: THREE.BufferGeometry; saddle: THREE.BufferGeometry } {
  const s = B.smokebox;
  const ring = latheZ(
    [
      [s.front, s.r],
      [B.tubePlateFront, s.r],
      [B.tubePlateFront, s.r - s.plate],
      [s.front + 0.02, s.r - s.plate],
      [s.front + 0.02, 0.76],
      [s.front, 0.76],
      [s.front, s.r],
    ],
    72,
  ).translate(0, Y, 0);
  const hole = (z: number) => cylinder(0.27, 0.5, 'y', 32).translate(0, Y + s.r, z);
  const shell = subtract(ring, hole(B.chimney.z[0]), hole(B.chimney.z[1]), cylinder(0.2, 0.4, 'y', 24).translate(0, Y - s.r, (B.chimney.z[0] + B.chimney.z[1]) / 2));
  const saddle = subtract(
    merge([block(-0.627, 0.627, 1.9, 2.32, -5.35, -4.08)]),
    cylinder(s.r + 0.001, 3, 'z', 72).translate(0, Y, -4.7),
    // the used steam comes up through it, and it stands on the covers of the inside cylinder
    cylinder(0.2, 0.6, 'y', 24).translate(0, 1.95, (B.chimney.z[0] + B.chimney.z[1]) / 2),
    insideCylinderRoom(),
  );
  return { shell, saddle };
}

/** The dished door in the front, with its two long hinges and the handle that screws it tight. It turns about its left-hand edge. */
export const DOOR_HINGE = { x: -0.86, z: B.smokebox.front };
export function smokeboxDoorGeometry(): { door: THREE.BufferGeometry; steel: THREE.BufferGeometry } {
  const r = 0.8;
  const z = 0;
  const dish = latheZ(
    [
      [z, 0],
      [z, r],
      [z - 0.03, r],
      [z - 0.05, r - 0.03],
      [z - 0.11, r * 0.6],
      [z - 0.135, r * 0.3],
      [z - 0.14, 0],
    ],
    64,
  ).translate(-DOOR_HINGE.x, 0, 0);
  const strap = (y: number) => {
    const s = polygon([
      [-0.02, y - 0.03],
      [0.1, y - 0.035],
      [1.3, y - 0.02],
      [1.3, y + 0.02],
      [0.1, y + 0.035],
      [-0.02, y + 0.03],
    ]);
    // bent over the dish
    const g = plateZ(s, -0.012, 0);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + DOOR_HINGE.x;
      const q = Math.hypot(x, y) / r;
      pos.setZ(i, pos.getZ(i) - 0.012 - 0.122 * Math.max(0, 1 - q ** 2.2));
    }
    g.computeVertexNormals();
    return g;
  };
  return {
    door: dish,
    steel: merge([
      strap(0.36),
      strap(-0.36),
      cylinder(0.02, 1.0, 'y', 12).translate(-0.01, 0, -0.03),
      cylinder(0.03, 0.1, 'z', 16).translate(-DOOR_HINGE.x, 0, -0.18),
      placed(cylinder(0.012, 0.34, 'y', 10), [-DOOR_HINGE.x + 0.09, -0.13, -0.2], [0, 0, 0.6]),
      placed(cylinder(0.012, 0.34, 'y', 10), [-DOOR_HINGE.x - 0.02, -0.16, -0.22], [0, 0, -0.12]),
    ]),
  };
}

/** height of the blast nozzles, of the spreaders and of the petticoats above the rail */
export const BLAST = { base: 1.95, nozzle: 2.34, rNozzle: 0.0915, spreader: 2.46, petticoat: 2.6, choke: 3.12, rChoke: 0.19 };

/** The exhaust stand: a round foot, out of which two pipes part to the two nozzles. */
export function blastPipeGeometry(): THREE.BufferGeometry {
  const [za, zb] = B.chimney.z;
  const mid = (za + zb) / 2;
  const b = BLAST;
  const wall = 0.0165;
  // the pipes are drawn too long at the top, and cut off level
  const leg = (z: number, extra: number, beyond: number) => {
    const at = (share: number) => mid + (z - mid) * share;
    const path = [v3(0, b.base + 0.02, at(0.1)), v3(0, b.base + 0.12, at(0.42)), v3(0, b.nozzle - 0.1, z), v3(0, b.nozzle + beyond, z)];
    return sweepRod(path, (t) => 0.112 + (b.rNozzle - 0.112) * Math.min(1, t / 0.85) + extra, 14, 24);
  };
  const round = (r: number, y0: number, y1: number) => cylinder(r, y1 - y0, 'y', 36).translate(0, (y0 + y1) / 2, mid);
  return subtract(
    union(round(0.198, b.base, b.base + 0.03), round(0.156, b.base + 0.01, b.base + 0.075), leg(za, wall, 0.03), leg(zb, wall, 0.03)),
    round(0.14, b.base - 0.1, b.base + 0.06),
    leg(za, 0, 0.06),
    leg(zb, 0, 0.06),
    block(-0.3, 0.3, b.nozzle, b.nozzle + 0.2, za - 0.3, zb + 0.3),
  );
}
/** Solid of revolution about an upright axis; profile as [height, radius]. */
export function upright(profile: [number, number][], segments = 36): THREE.BufferGeometry {
  return latheZ(profile, segments).rotateX(-Math.PI / 2);
}

/**
 * The Kylchap exhaust above each nozzle: a spreader that splits the jet in
 * four, so that it has more edge to drag gas along with, a petticoat, and the
 * chimney's own bell-mouthed throat.
 */
export function kylchapGeometry(): THREE.BufferGeometry {
  const b = BLAST;
  const parts: THREE.BufferGeometry[] = [];
  const wall = (profile: [number, number][], t: number): [number, number][] => [...profile, ...profile.map(([y, r]) => [y, r - t] as [number, number]).reverse()];
  for (const z of B.chimney.z) {
    // four lobes
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      parts.push(
        sweepPipe([v3(Math.cos(a) * 0.045, b.spreader - 0.05, z + Math.sin(a) * 0.045), v3(Math.cos(a) * 0.058, b.spreader + 0.05, z + Math.sin(a) * 0.058), v3(Math.cos(a) * 0.085, b.spreader + 0.17, z + Math.sin(a) * 0.085)], (t) => 0.05 + 0.012 * t, (t) => 0.045 + 0.012 * t, 8, 14),
      );
    }
    parts.push(upright(wall([[b.petticoat - 0.03, 0.225], [b.petticoat + 0.03, 0.176], [b.petticoat + 0.2, 0.166], [b.petticoat + 0.42, 0.178]], 0.007), 32).translate(0, 0, z));
    parts.push(cylinder(0.008, 0.62, 'x', 8).translate(0, b.spreader + 0.02, z), cylinder(0.008, 0.72, 'x', 8).translate(0, b.petticoat + 0.12, z));
  }
  return merge(parts);
}

/** Bell mouths, throats and the double chimney. */
export function chimneyGeometry(): { throat: THREE.BufferGeometry; outer: THREE.BufferGeometry } {
  const b = BLAST;
  const [za, zb] = B.chimney.z;
  const top = B.chimney.top;
  const throat = merge(
    [za, zb].map((z) =>
      upright(
        [
          // the two bell mouths stand side by side, a hair apart
          [b.choke - 0.16, 0.2395],
          [b.choke - 0.08, 0.212],
          [b.choke, b.rChoke + 0.008],
          [top - 0.004, 0.228],
          [top - 0.004, 0.22],
          [b.choke, b.rChoke],
          [b.choke - 0.08, 0.204],
          [b.choke - 0.16, 0.2315],
        ],
        40,
      ).translate(0, 0, z),
    ),
  );
  // the casting outside: an oval with a lip, standing on a foot that follows the round of the smokebox
  const oval = (r: number, mid: number, half: number): THREE.Shape => {
    const s = new THREE.Shape();
    s.absarc(0, -(mid + half), r, Math.PI, Math.PI * 2, false);
    s.absarc(0, -(mid - half), r, 0, Math.PI, false);
    s.closePath();
    return s;
  };
  const mid = (za + zb) / 2;
  const half = (zb - za) / 2;
  const cut = (g: THREE.BufferGeometry) => subtract(g, cylinder(0.2285, 1.2, 'y', 36).translate(0, 3.8, za), cylinder(0.2285, 1.2, 'y', 36).translate(0, 3.8, zb));
  const foot = subtract(plateY(oval(0.33, mid, half), 3.7, 3.8, 0), cylinder(B.smokebox.r + 0.001, 3, 'z', 72).translate(0, Y, mid));
  const outer = cut(plateY(oval(0.262, mid, half), 3.76, top - 0.05, 0));
  const lip = cut(plateY(oval(0.285, mid, half), top - 0.062, top, 0.012));
  return { throat, outer: merge([cut(foot), outer, lip]) };
}

/** Ring of small jets round the blast nozzles: live steam from the boiler, to draw the fire when the engine does not. */
export function blowerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const z of B.chimney.z) {
    parts.push(new THREE.TorusGeometry(0.135, 0.011, 10, 30).rotateX(Math.PI / 2).translate(0, BLAST.nozzle - 0.005, z));
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      parts.push(cylinder(0.006, 0.04, 'y', 8, 0.004).translate(0.135 * Math.cos(a), BLAST.nozzle + 0.02, z + 0.135 * Math.sin(a)));
    }
  }
  const [za, zb] = B.chimney.z;
  parts.push(sweepRod([v3(0.135, BLAST.nozzle - 0.005, zb), v3(0.3, BLAST.nozzle, zb + 0.3), v3(0.42, 2.6, -3.5), v3(0.45, 2.75, -3.1)], 0.012, 20, 8));
  parts.push(sweepRod([v3(-0.135, BLAST.nozzle - 0.005, za), v3(-0.18, BLAST.nozzle - 0.005, (za + zb) / 2), v3(-0.135, BLAST.nozzle - 0.005, zb)], 0.012, 12, 8));
  return merge(parts);
}

// ───────────────────────────── superheater ─────────────────────────────

export const HEADER = { z: -3.4, y: 3.47 };
/** The header: one box for the wet steam that comes, one for the hot steam that goes. */
export function headerGeometry(): THREE.BufferGeometry {
  const { z, y } = HEADER;
  const s = new THREE.Shape();
  s.moveTo(-0.62, y - 0.07);
  s.lineTo(0.62, y - 0.07);
  s.lineTo(0.62, y + 0.05);
  s.quadraticCurveTo(0, y + 0.2, -0.62, y + 0.05);
  s.closePath();
  return merge([plateZ(s, z - 0.11, z - 0.004, 0.008), plateZ(s, z + 0.004, z + 0.11, 0.008), cylinder(0.115, 0.2, 'z', 24).translate(0, DRY_PIPE.y, -3.2)]);
}

/** Elements: in every flue the steam goes to the firebox end and back, twice, in thin tubes. */
export function elementsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const zEnd = B.tubePlateBack - 0.55;
  const z0 = B.tubePlateFront - 0.05;
  TUBES.flues.forEach((t, i) => {
    const e = 0.025;
    const r = 0.0145;
    for (const [sx, sy] of [
      [-1, 1],
      [1, 1],
      [-1, -1],
      [1, -1],
    ])
      parts.push(cylinder(r, zEnd - z0, 'z', 7).translate(t.x + sx * e, t.y + sy * e, (z0 + zEnd) / 2));
    for (const sx of [-1, 1]) parts.push(sweepRod(new THREE.CatmullRomCurve3([0, 1, 2, 3, 4].map((k) => v3(t.x + sx * e, t.y + e * Math.cos((k * Math.PI) / 4), zEnd - 0.001 + e * Math.sin((k * Math.PI) / 4)))), r, 8, 7));
    // up to the header, one in and one out
    const hx = Math.max(-0.58, Math.min(0.58, t.x * 0.95 + ((i % 3) - 1) * 0.012));
    parts.push(sweepRod([v3(t.x - e, t.y + e, z0 + 0.005), v3(t.x - e, t.y + e + 0.01, z0 - 0.06), v3(hx - 0.012, HEADER.y - 0.2, HEADER.z + 0.075), v3(hx - 0.012, HEADER.y - 0.06, HEADER.z + 0.06)], r, 12, 6));
    parts.push(sweepRod([v3(t.x + e, t.y - e, z0 + 0.005), v3(t.x + e, t.y - e, z0 - 0.2), v3(hx + 0.012, HEADER.y - 0.24, HEADER.z - 0.07), v3(hx + 0.012, HEADER.y - 0.06, HEADER.z - 0.06)], r, 12, 6));
  });
  return layered(merge(parts));
}

// ───────────────────────────── steam pipes, dome, fittings ─────────────────────────────

export const REGULATOR = { y: 3.72, z: B.dome.z };
export function dryPipeGeometry(): THREE.BufferGeometry {
  const { r, y } = DRY_PIPE;
  return merge([sweepPipe([v3(0, REGULATOR.y - 0.06, REGULATOR.z), v3(0, 3.6, REGULATOR.z), v3(0, y + 0.012, REGULATOR.z - 0.12), v3(0, y, REGULATOR.z - 0.3), v3(0, y, 0), v3(0, y, -1.5), v3(0, y, -3.12)], r, r - 0.009, 60, 22), upright([[REGULATOR.y - 0.07, r - 0.02], [REGULATOR.y + 0.02, r - 0.02], [REGULATOR.y + 0.02, r + 0.03], [REGULATOR.y - 0.07, r + 0.03], [REGULATOR.y - 0.07, r - 0.02]], 26).translate(0, 0, REGULATOR.z)]);
}
/** The regulator: a bell-shaped valve that lifts off its seat in the dome. */
export function regulatorGeometry(): THREE.BufferGeometry {
  return merge([
    upright([[0, 0.055], [0, 0.092], [0.02, 0.1], [0.1, 0.092], [0.125, 0.05], [0.13, 0], [0.115, 0], [0.112, 0.045], [0.09, 0.078], [0.02, 0.08], [0.012, 0.055]].map(([a, b]) => [a, b] as [number, number]), 26),
    cylinder(0.013, 0.1, 'y', 10).translate(0, 0.17, 0),
  ]);
}
/** Its rod, through the steam space to the handle in the cab. */
export function regulatorRodGeometry(): THREE.BufferGeometry {
  const x = 0.15;
  const y = 3.66;
  return merge([cylinder(0.017, F.shell[1] + 0.1 - B.dome.z, 'z', 12).translate(x, y, (F.shell[1] + 0.1 + B.dome.z) / 2), block(-0.02, x + 0.02, y + 0.19, y + 0.225, B.dome.z - 0.02, B.dome.z + 0.02), block(x - 0.015, x + 0.015, y - 0.01, y + 0.21, B.dome.z - 0.022, B.dome.z + 0.022)]);
}

export function domeGeometry(): { shell: THREE.BufferGeometry; cover: THREE.BufferGeometry } {
  const { r, top, z } = B.dome;
  const shell = subtract(
    upright([[3.72, r - 0.07], [3.9, r - 0.07], [3.935, r - 0.12], [3.945, 0], [3.927, 0], [3.918, r - 0.13], [3.885, r - 0.09], [3.72, r - 0.09]].map(([a, b]) => [a, b] as [number, number]), 40).translate(0, 0, z),
    cylinder(shellRadius(z) - 0.0005, 1.4, 'z', 72).translate(0, Y, z),
  );
  const outer: [number, number][] = [
    [3.72, r + 0.05],
    [3.8, r + 0.035],
    [3.84, r],
    [3.9, r - 0.01],
    [3.95, r - 0.05],
    [3.975, r - 0.14],
    [top, 0],
  ];
  const t = 0.012;
  const inner: [number, number][] = [
    [top - t, 0],
    [3.975 - t, r - 0.145],
    [3.942, r - 0.058],
    [3.895, r - 0.022],
    [3.83, r - 0.014],
    [3.72, r - 0.014],
  ];
  const cover = subtract(upright([...outer, ...inner], 48).translate(0, 0, z), cylinder(shellRadius(z) + B.lagging + 0.0005, 1.4, 'z', 72).translate(0, Y, z));
  return { shell, cover };
}

/** Pop safety valves over the firebox: body, and the valve with its spring that lifts. */
export function safetyValveGeometry(): { body: THREE.BufferGeometry; valve: THREE.BufferGeometry } {
  const y = Y + B.rBack;
  return {
    body: merge(B.safety.map((z) => upright([[y - 0.02, 0.032], [y + 0.06, 0.032], [y + 0.075, 0.062], [y + 0.15, 0.062], [y + 0.15, 0.072], [y + 0.05, 0.072], [y + 0.03, 0.09], [y + 0.012, 0.1], [y - 0.02, 0.044]].map(([a, b]) => [a, b] as [number, number]), 24).translate(0, 0, z))),
    valve: merge(B.safety.map((z) => upright([[y + 0.078, 0], [y + 0.078, 0.046], [y + 0.095, 0.05], [y + 0.12, 0.03], [y + 0.165, 0.028], [y + 0.18, 0.012], [y + 0.18, 0]].map(([a, b]) => [a, b] as [number, number]), 20).translate(0, 0, z))),
  };
}

export const WHISTLE = { x: 0.24, y: 3.93, z: 5.5 };
export function whistleGeometry(): THREE.BufferGeometry {
  return merge([
    upright([[0, 0], [0, 0.045], [0.02, 0.045], [0.035, 0.014], [0.07, 0.014], [0.085, 0.038], [0.1, 0.038], [0.1, 0]].map(([a, b]) => [a, b] as [number, number]), 18),
    upright([[0.12, 0], [0.12, 0.004], [0.24, 0.004], [0.24, 0]].map(([a, b]) => [a, b] as [number, number]), 8),
    upright([[0.125, 0.033], [0.125, 0.038], [0.24, 0.038], [0.255, 0.02], [0.262, 0], [0.25, 0], [0.235, 0.033]].map(([a, b]) => [a, b] as [number, number]), 18),
    cylinder(0.012, 0.16, 'y', 8).translate(0, -0.07, 0),
  ]);
}

/** Clack boxes: check valves on the flanks of the barrel through which the feed water enters. */
export const CLACK = { z: -1.62, y: 2.95 };
export function clackGeometry(side: number): THREE.BufferGeometry {
  const r = shellRadius(CLACK.z);
  const x = Math.sqrt((r + B.lagging) ** 2 - (CLACK.y - Y) ** 2);
  return merge([cylinder(0.075, 0.03, 'x', 20).translate(side * (x + 0.013), CLACK.y, CLACK.z), cylinder(0.045, 0.14, 'x', 18).translate(side * (x - 0.02), CLACK.y, CLACK.z), cylinder(0.052, 0.15, 'y', 18).translate(side * (x + 0.075), CLACK.y - 0.01, CLACK.z), cylinder(0.03, 0.05, 'y', 6).translate(side * (x + 0.075), CLACK.y + 0.085, CLACK.z)]);
}
export const clackX = (): number => Math.sqrt((shellRadius(CLACK.z) + B.lagging) ** 2 - (CLACK.y - Y) ** 2) + 0.075;

/** Rivets round the smokebox front and studs of the door ring. */
export function smokeboxRivetsGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    pts.push(v3(Math.cos(a) * 0.865, Y + Math.sin(a) * 0.865, B.smokebox.front - 0.004));
  }
  return studs(pts, 0.013, 0.012, 'z', 8);
}

/** Tapered plugs of soft metal in the crown: they melt when no water covers them. */
export const PLUGS = [v3(0, F.crown, 4.6), v3(0, F.crown, 5.2)];
export function plugsGeometry(): THREE.BufferGeometry {
  return merge(PLUGS.map((p) => upright([[p.y - 0.03, 0], [p.y - 0.03, 0.02], [p.y + 0.035, 0.03], [p.y + 0.035, 0]].map(([a, b]) => [a, b] as [number, number]), 14).translate(p.x, 0, p.z)));
}

/** Gauge glasses on the backhead: the tube with its fittings, and the column of water in it, 1 m tall to be stretched. */
export function glassGeometry(): { fittings: THREE.BufferGeometry; tube: THREE.BufferGeometry; water: THREE.BufferGeometry } {
  const fittings: THREE.BufferGeometry[] = [];
  const tubes: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const x = s * GLASS.x;
    for (const y of [GLASS.y0 - 0.02, GLASS.y1 + 0.02]) fittings.push(cylinder(0.02, 0.16, 'z', 14).translate(x, y, GLASS.z + 0.02), cylinder(0.026, 0.05, 'y', 14).translate(x, y, GLASS.z + 0.09));
    tubes.push(eyeX(0.017, 0.013, -0.12, 0.12).rotateZ(Math.PI / 2).translate(x, (GLASS.y0 + GLASS.y1) / 2, GLASS.z + 0.09));
  }
  return { fittings: merge(fittings), tube: merge(tubes), water: cylinder(0.0125, 1, 'y', 12).translate(0, 0.5, 0) };
}
