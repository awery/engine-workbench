import * as THREE from 'three';
import { type V3, box, crisp, cylinder, hollow, merge, placed, plain, rodBetween, signedVolume, subtract, sweepRod, v3 } from '../../../core/geom';
import { figureGeometry } from '../../shared/figure';
import * as l from './layout';

/**
 * The body of the power car: its hull with the nose that Jacques Cooper drew,
 * the raised roof over the brake resistors, the windows, the lamps, the plough
 * and the cab. The hull is one surface, given by a handful of figures at a
 * number of places behind the tip of the nose. Whatever lies on it (glass,
 * lamps, seams) is found by looking at that surface from the front or from
 * the side.
 */

// ───────────────────────────── the surface ─────────────────────────────

/** distance behind the tip, and there: top, underside, half width, its height, shoulder, its height, half width of the underside */
const STATIONS: number[][] = [
  //d     top    under  half   at     shldr  at     floor
  [0.0, 1.27, 0.9, 0.42, 1.12, 0.36, 1.2, 0.34],
  [0.05, 1.37, 0.8, 0.7, 1.13, 0.6, 1.29, 0.55],
  [0.16, 1.46, 0.72, 0.92, 1.16, 0.8, 1.38, 0.72],
  [0.36, 1.56, 0.64, 1.06, 1.2, 0.95, 1.48, 0.84],
  [0.8, 1.77, 0.53, 1.17, 1.28, 1.06, 1.69, 0.95],
  [1.4, 2.08, 0.47, 1.26, 1.4, 1.14, 2.0, 1.04],
  [2.0, 2.45, 0.47, 1.325, 1.5, 1.18, 2.34, 1.1],
  [2.45, 2.83, 0.475, 1.36, 1.56, 1.17, 2.68, 1.13],
  [2.9, 3.18, 0.48, 1.385, 1.62, 1.15, 2.98, 1.15],
  [3.4, 3.4, 0.49, 1.4, 1.68, 1.15, 3.18, 1.17],
  [4.2, 3.53, 0.5, 1.407, 1.7, 1.17, 3.28, 1.18],
  [5.2, 3.57, 0.5, 1.407, 1.7, 1.18, 3.31, 1.18],
];
const COLUMNS = STATIONS[0].length;
/** Slopes of a curve through the stations that does not swing past them. */
const SLOPES = STATIONS.map((row, i) =>
  row.map((_, c) => {
    if (c === 0) return 0;
    const a = STATIONS[i - 1];
    const b = STATIONS[i + 1];
    if (!b) return 0;
    const next = (b[c] - row[c]) / (b[0] - row[0]);
    if (!a) return next;
    const last = (row[c] - a[c]) / (row[0] - a[0]);
    return last * next <= 0 ? 0 : (2 * last * next) / (last + next);
  }),
);
interface Section {
  top: number;
  under: number;
  half: number;
  halfY: number;
  shoulder: number;
  shoulderY: number;
  floor: number;
}
export function section(d: number): Section {
  const last = STATIONS.length - 1;
  const v = new Array<number>(COLUMNS);
  if (d <= 0) STATIONS[0].forEach((x, c) => (v[c] = x));
  else if (d >= STATIONS[last][0]) STATIONS[last].forEach((x, c) => (v[c] = x));
  else {
    let i = 0;
    while (STATIONS[i + 1][0] < d) i++;
    const h = STATIONS[i + 1][0] - STATIONS[i][0];
    const t = (d - STATIONS[i][0]) / h;
    for (let c = 1; c < COLUMNS; c++) {
      const [p, q, m, n] = [STATIONS[i][c], STATIONS[i + 1][c], SLOPES[i][c] * h, SLOPES[i + 1][c] * h];
      v[c] = p * (2 * t ** 3 - 3 * t * t + 1) + m * (t ** 3 - 2 * t * t + t) + q * (3 * t * t - 2 * t ** 3) + n * (t ** 3 - t * t);
    }
  }
  return { top: v[1], under: v[2], half: v[3], halfY: v[4], shoulder: v[5], shoulderY: v[6], floor: v[7] };
}

type P2 = [number, number];
const bezier = (a: P2, b: P2, c: P2, t: number): P2 => {
  const s = 1 - t;
  return [s * s * a[0] + 2 * s * t * b[0] + t * t * c[0], s * s * a[1] + 2 * s * t * b[1] + t * t * c[1]];
};
/** The right half of a section in four pieces: underside, lower side, upper side, roof. As [x, y]. */
function pieces(s: Section, inset = 0): [P2, P2, P2][] {
  const under = s.under + inset;
  const top = s.top - inset;
  const half = s.half - inset;
  const shoulder = s.shoulder - inset * 0.85;
  const shoulderY = s.shoulderY - inset * 0.6;
  const floor = s.floor - inset;
  const corner: P2 = [floor, under];
  const wide: P2 = [half, s.halfY];
  const edge: P2 = [shoulder, shoulderY];
  return [
    [[0, under], [floor / 2, under], corner],
    [corner, [half - 0.02, under + 0.06], wide],
    [wide, [half, s.halfY + 0.4 * (shoulderY - s.halfY)], edge],
    [edge, [shoulder - 0.62 * (top - shoulderY) - 0.06, top], [0, top]],
  ];
}
const COUNTS = [3, 9, 10, 11];
/** A closed loop round the section at `z`, from the middle of the underside up the right side and down the left. */
function loopAt(z: number, inset: number): V3[] {
  const s = section(z - l.FRONT);
  const right: P2[] = [];
  pieces(s, inset).forEach(([a, b, c], k) => {
    for (let i = 0; i < COUNTS[k]; i++) right.push(bezier(a, b, c, i / COUNTS[k]));
  });
  right.push([0, s.top - inset]);
  const out = right.map(([x, y]) => v3(x, y, z));
  for (let i = right.length - 2; i > 0; i--) out.push(v3(-right[i][0], right[i][1], z));
  return out;
}

/** Half the width of the hull at a height, `d` behind the tip; 0 above and below it. */
export function halfWidth(d: number, y: number): number {
  const s = section(d);
  if (y >= s.top || y <= s.under) return 0;
  const [, low, high, roof] = pieces(s);
  const [a, b, c] = y < s.halfY ? low : y < s.shoulderY ? high : roof;
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 26; k++) {
    const m = (lo + hi) / 2;
    if (bezier(a, b, c, m)[1] < y) lo = m;
    else hi = m;
  }
  return bezier(a, b, c, (lo + hi) / 2)[0];
}
/** Seen from the front: the point of the nose at (x, y). */
export function onNose(x: number, y: number): V3 {
  let lo = 0;
  let hi = 5;
  for (let k = 0; k < 26; k++) {
    const m = (lo + hi) / 2;
    if (halfWidth(m, y) < Math.abs(x)) lo = m;
    else hi = m;
  }
  return v3(x, y, l.FRONT + (lo + hi) / 2);
}
/** Seen from the side: the point of the hull at (z, y), on the right (1) or the left (-1). */
export const onSide = (z: number, y: number, side: number): V3 => v3(side * halfWidth(z - l.FRONT, y), y, z);

// ───────────────────────────── solids from surfaces ─────────────────────────────

function facesOut(pos: number[], angle: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (signedVolume(g) < 0) {
    const a = g.attributes.position.array as Float32Array;
    for (let i = 0; i < a.length; i += 9)
      for (let k = 0; k < 3; k++) {
        const t = a[i + 3 + k];
        a[i + 3 + k] = a[i + 6 + k];
        a[i + 6 + k] = t;
      }
  }
  g.computeVertexNormals();
  return crisp(g, angle);
}
const push = (pos: number[], ...p: V3[]) => p.forEach((q) => pos.push(q.x, q.y, q.z));

/** A solid through loops of equally many points, closed at both ends. */
export function loft(loops: V3[][], angle = 0.5): THREE.BufferGeometry {
  const pos: number[] = [];
  const n = loops[0].length;
  for (let i = 0; i + 1 < loops.length; i++)
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      const [a, b, c, d] = [loops[i][j], loops[i][k], loops[i + 1][j], loops[i + 1][k]];
      push(pos, a, b, c, b, d, c);
    }
  const cap = (loop: V3[], flip: boolean) => {
    const mid = v3();
    loop.forEach((p) => mid.addScaledVector(p, 1 / n));
    for (let j = 0; j < n; j++) {
      const [a, b] = [loop[j], loop[(j + 1) % n]];
      if (flip) push(pos, mid, a, b);
      else push(pos, mid, b, a);
    }
  };
  cap(loops[0], false);
  cap(loops[loops.length - 1], true);
  return facesOut(pos, angle);
}

/** A thin solid between two surfaces that are given over the same square. */
export function slab(nu: number, nv: number, outer: (u: number, v: number) => V3, inner: (u: number, v: number) => V3, angle = 0.5): THREE.BufferGeometry {
  const pos: number[] = [];
  const grid = (f: (u: number, v: number) => V3) => Array.from({ length: nu + 1 }, (_, i) => Array.from({ length: nv + 1 }, (_, j) => f(i / nu, j / nv)));
  const A = grid(outer);
  const B = grid(inner);
  const quad = (a: V3, b: V3, c: V3, d: V3) => push(pos, a, b, c, a, c, d);
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      quad(A[i][j], A[i + 1][j], A[i + 1][j + 1], A[i][j + 1]);
      quad(B[i][j], B[i][j + 1], B[i + 1][j + 1], B[i + 1][j]);
    }
  for (let i = 0; i < nu; i++) {
    quad(A[i][0], B[i][0], B[i + 1][0], A[i + 1][0]);
    quad(A[i][nv], A[i + 1][nv], B[i + 1][nv], B[i][nv]);
  }
  for (let j = 0; j < nv; j++) {
    quad(A[0][j], A[0][j + 1], B[0][j + 1], B[0][j]);
    quad(A[nu][j], B[nu][j], B[nu][j + 1], A[nu][j + 1]);
  }
  return facesOut(pos, angle);
}

/** A piece of the hull's surface, from `out` metres outside it to `inn` metres inside. */
function patch(at: (u: number, v: number) => V3, nu: number, nv: number, out: number, inn: number): THREE.BufferGeometry {
  const e = 1e-3;
  const normal = (u: number, v: number): V3 => {
    const du = at(Math.min(1, u + e), v).sub(at(Math.max(0, u - e), v));
    const dv = at(u, Math.min(1, v + e)).sub(at(u, Math.max(0, v - e)));
    const n = du.cross(dv).normalize();
    const p = at(u, v);
    return n.dot(v3(p.x, p.y - 1.8, -2)) < 0 ? n.negate() : n;
  };
  return slab(nu, nv, (u, v) => at(u, v).addScaledVector(normal(u, v), out), (u, v) => at(u, v).addScaledVector(normal(u, v), -inn));
}
/** four corners, anticlockwise from the lower left, blended over the unit square */
type Quad = [P2, P2, P2, P2];
const blend = ([a, b, c, d]: Quad, u: number, v: number): P2 => {
  const f = (k: 0 | 1) => (1 - v) * ((1 - u) * a[k] + u * b[k]) + v * ((1 - u) * d[k] + u * c[k]);
  return [f(0), f(1)];
};
/** Corners as [x, y], seen from the front. */
const nosePatch = (q: Quad, out: number, inn: number, nu = 12, nv = 8) => patch((u, v) => onNose(...blend(q, u, v)), nu, nv, out, inn);
/** Corners as [z, y], seen from the side. */
const sidePatch = (q: Quad, side: number, out: number, inn: number, nu = 6, nv = 6) => patch((u, v) => onSide(...blend(q, u, v), side), nu, nv, out, inn);
/** The same corners mirrored left to right. */
const other = (q: Quad): Quad => [q[1], q[0], q[3], q[2]].map(([x, y]) => [-x, y] as P2) as Quad;
/** The corners drawn in, or out, by a margin. */
const shrink = (q: Quad, m: number): Quad => {
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4;
  const cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  return q.map(([x, y]) => [x + (x > cx ? -m : m), y + (y > cy ? -m : m)] as P2) as Quad;
};

// ───────────────────────────── hull ─────────────────────────────

const F = l.FRONT;
/** panes: the windscreen in two halves, and two windows on each side of the cab */
const SCREEN: Quad = [
  [0.045, 2.5],
  [0.98, 2.5],
  [0.9, 2.95],
  [0.045, 2.95],
];
const SIDE_PANES: Quad[] = [
  [
    [F + 2.68, 2.5],
    [F + 3.2, 2.5],
    [F + 3.2, 2.94],
    [F + 2.98, 2.94],
  ],
  [
    [F + 3.34, 2.48],
    [F + 3.9, 2.48],
    [F + 3.9, 2.97],
    [F + 3.34, 2.97],
  ],
];
/** glass over the lamps of one side */
const LAMP_PANE: Quad = [
  [0.24, 1.5],
  [0.86, 1.47],
  [0.93, 1.63],
  [0.24, 1.67],
];
export const LAMPS = [
  { x: 0.4, y: 1.585, r: 0.07 },
  { x: 0.63, y: 1.57, r: 0.062 },
];

const stationsZ = (): number[] => {
  const d = [0, 0.02, 0.05, 0.1, 0.16, 0.25, 0.36, 0.5, 0.65, 0.8, 1, 1.2, 1.4, 1.6, 1.8, 2, 2.15, 2.3, 2.45, 2.6, 2.75, 2.9, 3.05, 3.2, 3.4, 3.7, 4.2, 5.2];
  const z = d.map((x) => F + x);
  for (let x = -5; x < l.BACK - 0.5; x += 1.5) z.push(x);
  z.push(l.BACK - 0.08);
  return z;
};
/** The hull before anything is cut into it: its skin, 60 mm with its ribs and lining, round a hollow. */
function rawHull(): THREE.BufferGeometry {
  const zs = stationsZ();
  const outer = zs.map((z) => loopAt(z, 0));
  outer.push(loopAt(l.BACK, 0.05));
  const inner = zs.filter((z) => z > F + 0.3 && z < l.BACK - 0.3).map((z) => loopAt(z, 0.06));
  inner.push(loopAt(l.BACK - 0.09, 0.06));
  return hollow(loft(outer), loft(inner));
}

/** Skin of the body with its openings: windows, lamps, and room for the bogies. */
export function hullGeometry(): THREE.BufferGeometry {
  const cutters: THREE.BufferGeometry[] = [];
  for (const q of [SCREEN, other(SCREEN), LAMP_PANE, other(LAMP_PANE)]) cutters.push(nosePatch(q, 0.2, 0.2, 8, 6));
  for (const s of [1, -1]) for (const q of SIDE_PANES) cutters.push(sidePatch(q, s, 0.15, 0.2, 5, 5));
  for (const z of l.BOGIES) {
    cutters.push(l.block(-1.2, 1.2, 0.2, 1.285, z - 2.12, z + 2.12));
    cutters.push(l.block(-2, 2, 0.2, 1.1, z - 2.02, z + 2.02));
  }
  return crisp(plain(subtract(rawHull(), ...cutters)), 0.5);
}

/** All the panes. */
export function glassGeometry(): THREE.BufferGeometry {
  const parts = [SCREEN, other(SCREEN)].map((q) => nosePatch(shrink(q, 0.004), -0.006, 0.03, 10, 6));
  for (const s of [1, -1]) for (const q of SIDE_PANES) parts.push(sidePatch(shrink(q, 0.004), s, -0.006, 0.03, 5, 5));
  return merge(parts);
}
export const lampGlassGeometry = (): THREE.BufferGeometry => merge([LAMP_PANE, other(LAMP_PANE)].map((q) => nosePatch(shrink(q, 0.004), -0.002, 0.014, 8, 4)));
/** The dark box behind the glass, and the rims round the lamps. */
export function lampBoxGeometry(): THREE.BufferGeometry {
  const parts = [LAMP_PANE, other(LAMP_PANE)].map((q) => nosePatch(shrink(q, -0.03), -0.24, 0.26, 8, 4));
  return merge(parts);
}
/** One lens of a lamp, facing forward. */
export function lampGeometry(k: number, side: number): THREE.BufferGeometry {
  const { x, y, r } = LAMPS[k];
  const p = onNose(side * x, y);
  const dish = l.latheZ(
    [
      [0, 0],
      [0, r],
      [0.05, r * 0.9],
      [0.09, r * 0.4],
      [0.09, 0],
    ],
    28,
  );
  return dish.translate(p.x, p.y - 0.01, p.z + 0.07 + 0.1 * Math.abs(x));
}

/** Seams, wipers and the grille between the lamps: everything thin and black on the nose. */
export function noseTrimGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // the cap over the coupler: it opens in two halves
  const line = (a: P2, b: P2, w = 0.007, n = 10) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const L = Math.hypot(dx, dy);
    const [nx, ny] = [(-dy / L) * w, (dx / L) * w];
    parts.push(nosePatch([[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]], 0.003, 0.012, n, 1));
  };
  line([0, 0.86], [0, 1.44], 0.007, 14);
  for (const s of [1, -1]) {
    line([s * 0.004, 1.445], [s * 0.86, 1.405], 0.007, 14);
    line([s * 0.862, 0.95], [s * 0.862, 1.4], 0.007, 8);
  }
  // grille
  for (let k = -5; k <= 5; k++) parts.push(nosePatch([[k * 0.034 - 0.011, 1.51], [k * 0.034 + 0.011, 1.51], [k * 0.034 + 0.011, 1.67], [k * 0.034 - 0.011, 1.67]], 0.004, 0.02, 1, 6));
  // wipers
  for (const s of [1, -1]) {
    const a = onNose(s * 0.12, 2.47);
    const b = onNose(s * 0.62, 2.62);
    a.y += 0.02;
    a.z -= 0.02;
    b.y += 0.02;
    b.z -= 0.03;
    parts.push(rodBetween(a, b, 0.009, 8));
  }
  return merge(parts);
}

/** The plough under the nose, and the skirt behind it. */
export function ploughGeometry(): THREE.BufferGeometry {
  // it starts in the thickness of the underside and reaches forward as it comes down
  const plan = (s: number, v: number): V3 => {
    const d = 0.56 + 0.8 * s * s;
    const top = section(d).under + 0.012;
    const y = 0.19 + (top - 0.19) * v;
    return v3(s * (0.94 + 0.1 * (1 - v)), y, F + d - 0.2 * (1 - v) ** 2);
  };
  const front = slab(28, 5, (u, v) => plan(2 * u - 1, v), (u, v) => plan(2 * u - 1, v).add(v3(0, 0, 0.05)));
  const parts = [front];
  for (const s of [1, -1]) parts.push(l.block(s * 0.5 - 0.04, s * 0.5 + 0.04, 0.26, 0.485, F + 0.78, F + 1.6));
  return merge(parts);
}

/** The raised roof over the brake resistors, open below. */
export function fairingGeometry(): THREE.BufferGeometry {
  const { z0, z1, top } = l.FAIRING;
  const loop = (z: number, inset: number): V3[] => {
    const up = Math.min(1, Math.max(0, (z - z0) / 1.0));
    const down = Math.min(1, Math.max(0, (z1 - z) / 0.9));
    const ease = (t: number) => t * t * (3 - 2 * t);
    const yt = 3.2 + (top - 3.2) * Math.min(0.02 + 0.98 * ease(up), 0.36 + 0.64 * ease(down)) - inset;
    const bw = 1.03 - 0.12 * (1 - ease(up)) - inset;
    const tw = Math.min(bw - 0.02, 0.9 - 0.18 * (1 - ease(up)) - inset * 0.8);
    const y0 = 3.18 + inset * 0.5;
    const half: P2[] = [[0, y0], [bw * 0.5, y0], [bw, y0], [bw - 0.01, y0 + 0.4 * (yt - y0)]];
    const r = Math.min(0.1, (yt - y0) * 0.5);
    for (let i = 0; i <= 5; i++) half.push(bezier([tw + 0.03, yt - r], [tw, yt], [tw - r, yt + 0.0], i / 5));
    half.push([tw * 0.5, yt + 0.02], [0, yt + 0.028]);
    const pts = half.map(([x, y]) => v3(x, y, z));
    for (let i = half.length - 2; i > 0; i--) pts.push(v3(-half[i][0], half[i][1], z));
    return pts;
  };
  const zs = [z0, z0 + 0.12, z0 + 0.3, z0 + 0.5, z0 + 0.7, z0 + 0.88, z0 + 1, -6.5, -5, z1 - 0.9, z1 - 0.7, z1 - 0.45, z1 - 0.2, z1];
  const inner = zs.filter((z) => z > z0 + 0.25 && z < z1 - 0.1);
  return hollow(loft(zs.map((z) => loop(z, 0))), loft(inner.map((z) => loop(z, 0.045))));
}
/** Louvres in the sides of the raised roof, through which the resistors get rid of their heat. */
export function louvresGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const [a, b] = [l.FAIRING.z0 + 1.02, l.FAIRING.z1 - 0.95];
  for (const s of [1, -1]) {
    const lean = Math.atan2(0.1, 0.52) * s;
    const at = (g: THREE.BufferGeometry, z: number) => placed(g, [s * 0.968, 3.7, z], [0, 0, lean]);
    parts.push(at(box(0.05, 0.4, b - a), (a + b) / 2));
    const n = 46;
    for (let k = 0; k <= n; k++) parts.push(at(box(0.085, 0.42, 0.022), a + ((b - a) * k) / n));
    for (const y of [-0.215, 0.215]) parts.push(placed(box(0.09, 0.03, b - a + 0.06), [s * 0.968 - Math.sin(lean) * y, 3.7 + y, (a + b) / 2], [0, 0, lean]));
  }
  return merge(parts);
}

// ───────────────────────────── inside ─────────────────────────────

/** The floor in two pieces, with the transformer between them, and the walls across the body. */
export function floorGeometry(): THREE.BufferGeometry {
  const { y0, y1 } = l.FLOOR;
  return merge([l.block(-1.27, 1.27, y0, y1, F + 2.6, l.TRAFO.z0 - 0.06), l.block(-1.27, 1.27, y0, y1, l.TRAFO.z1 + 0.06, l.BACK - 0.12)]);
}
export function bulkheadsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const z of [l.CAB.back, l.TRAFO.z0 - 0.2, l.TRAFO.z1 + 0.22]) {
    const s = new THREE.Shape();
    loopAt(z, 0.065)
      .filter((p) => p.y > l.FLOOR.y1 + 0.01)
      .forEach((p, i) => (i ? s.lineTo(p.x, p.y) : s.moveTo(p.x, p.y)));
    // a hair below the underside of the duct that goes through it: faces level with one another flicker
    s.lineTo(-1.25, l.FLOOR.y1 + 0.0035);
    s.lineTo(1.25, l.FLOOR.y1 + 0.0035);
    s.closePath();
    // a doorway along the left side
    const hole = new THREE.Path();
    hole.moveTo(-1.02, 1.62);
    hole.lineTo(-1.02, 3.0);
    hole.lineTo(-0.62, 3.0);
    hole.lineTo(-0.62, 1.62);
    hole.closePath();
    s.holes.push(hole);
    parts.push(l.plateZ(s, z - 0.02, z + 0.02));
  }
  return merge(parts);
}

/** Floor, desk and seat of the cab. The driver sits in the middle. */
export function cabGeometry(): { desk: THREE.BufferGeometry; seat: THREE.BufferGeometry; dials: THREE.BufferGeometry; wheel: THREE.BufferGeometry } {
  const y = l.CAB.floor;
  const z = F + 2.72;
  const top = y + 0.72;
  const desk = merge([
    l.block(-1.2, 1.2, y - 0.05, y, F + 2.45, l.CAB.back - 0.03),
    // desk: a table with a raised panel behind it
    l.block(-0.98, 0.98, top - 0.05, top, z - 0.12, z + 0.42),
    l.block(-0.9, -0.82, y, top - 0.05, z - 0.05, z + 0.35),
    l.block(0.82, 0.9, y, top - 0.05, z - 0.05, z + 0.35),
    l.block(-0.75, 0.75, y, top - 0.05, z - 0.1, z - 0.04),
    placed(box(1.7, 0.2, 0.05), [0, top + 0.1, z - 0.06], [-0.6, 0, 0]),
  ]);
  const seat = merge([
    l.block(-0.25, 0.25, y + 0.42, y + 0.52, z + 0.62, z + 1.1),
    placed(box(0.48, 0.66, 0.1), [0, y + 0.86, z + 1.14], [0.14, 0, 0]),
    cylinder(0.05, 0.42, 'y', 14).translate(0, y + 0.21, z + 0.86),
    cylinder(0.2, 0.04, 'y', 20).translate(0, y + 0.02, z + 0.86),
  ]);
  const dials: THREE.BufferGeometry[] = [];
  for (let k = -3; k <= 3; k++) dials.push(placed(cylinder(k === 0 ? 0.085 : 0.06, 0.012, 'z', 24), [k * 0.21, top + 0.115, z - 0.028], [-0.6, 0, 0]));
  const wheel = merge([new THREE.TorusGeometry(0.15, 0.013, 8, 32).rotateX(Math.PI / 2), l.latheY([[-0.03, 0], [-0.03, 0.03], [0.012, 0.03], [0.012, 0]], 16), rodBetween(v3(-0.15, 0, 0), v3(0.15, 0, 0), 0.009, 8), rodBetween(v3(0, 0, -0.15), v3(0, 0, 0.15), 0.009, 8)]);
  return { desk, seat, dials: merge(dials), wheel };
}
/** place of the traction wheel on the desk */
export const HANDWHEEL = { x: 0.05, y: l.CAB.floor + 0.76, z: F + 2.94 };

/** The driver, seated. */
export function driverGeometry(): THREE.BufferGeometry {
  const y = l.CAB.floor;
  const z = F + 3.62;
  const seat = y + 0.52;
  const parts: THREE.BufferGeometry[] = [new THREE.CapsuleGeometry(0.16, 0.34, 6, 18).scale(1.12, 1, 0.7).translate(0, seat + 0.34, z + 0.02), cylinder(0.05, 0.1, 'y', 14).translate(0, seat + 0.66, z), new THREE.SphereGeometry(0.105, 20, 16).scale(0.92, 1.1, 1).translate(0, seat + 0.79, z - 0.01)];
  for (const s of [1, -1]) {
    parts.push(sweepRod([v3(s * 0.1, seat + 0.08, z), v3(s * 0.12, seat + 0.09, z - 0.3), v3(s * 0.12, seat + 0.05, z - 0.42), v3(s * 0.12, seat - 0.25, z - 0.45), v3(s * 0.12, y + 0.06, z - 0.44)], 0.068, 20, 12));
    parts.push(l.block(s * 0.12 - 0.05, s * 0.12 + 0.05, y + 0.005, y + 0.08, z - 0.62, z - 0.38));
    parts.push(sweepRod([v3(s * 0.21, seat + 0.5, z), v3(s * 0.29, seat + 0.28, z - 0.06), v3(s * 0.26, seat + 0.24, z - 0.3), v3(s * 0.17, seat + 0.27, z - 0.5)], 0.043, 18, 10));
  }
  return merge(parts);
}

/** Someone beside the train, to show how big it is. */
export const bystander = figureGeometry;
