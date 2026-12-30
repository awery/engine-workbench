import * as THREE from 'three';
import { type V3, box, coilSpring, cylinder, hollow, latheX, merge, placed, rodBetween, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { TAU } from '../../../core/mathx';
import * as l from './layout';

/**
 * Everything between the wire and the motors: pantographs, main breaker,
 * transformer, the racks of thyristors and diodes, smoothing coils, brake
 * resistors, and what keeps them cool. At the end, the ways the currents and
 * the air take, which the cables are drawn along and the moving lights follow.
 */

const T = l.TRAFO;
const R = l.RACK;

// ───────────────────────────── roof ─────────────────────────────

/** A string of porcelain sheds standing on y = 0. */
function insulator(height: number, r: number, sheds: number): THREE.BufferGeometry {
  const p: [number, number][] = [[0, 0], [0, r * 0.6]];
  for (let k = 0; k < sheds; k++) {
    const y = ((k + 0.5) / sheds) * height;
    p.push([y - 0.012, r * 0.55], [y - 0.006, r], [y + 0.004, r], [y + 0.014, r * 0.55]);
  }
  p.push([height, r * 0.6], [height, 0]);
  return l.latheY(p, 24);
}
const POSTS: [number, number][] = [
  [-0.42, -0.36],
  [0.42, -0.36],
  [-0.42, 0.36],
  [0.42, 0.36],
];
const roofY = 3.555;
/** Porcelain on the roof: feet of the pantographs, supports of the bar along the roof, and the bushing into the transformer. */
export function insulatorsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const p of l.PANTOS) for (const [x, z] of POSTS) parts.push(insulator(0.21, 0.06, 4).translate(x, roofY - 0.045, p.z + z));
  for (const z of [1.55, 4.75, 9.2]) parts.push(insulator(0.26, 0.055, 5).translate(0, roofY, z));
  parts.push(insulator(0.42, 0.09, 6).translate(l.BUSHING.x, roofY, l.BUSHING.z));
  // the breaker: two columns side by side, the contacts blown out by air in between
  for (const z of [-0.22, 0.22]) parts.push(insulator(0.36, 0.11, 6).translate(0, roofY + 0.04, l.HV_BREAKER.z + z));
  return merge(parts);
}
/** Metal under tension on the roof: 25 kV on the bar from the rear pantograph through the breaker to the bushing. */
export const ROOF_BAR_Y = roofY + 0.31;
export function roofLineGeometry(): THREE.BufferGeometry {
  const y = ROOF_BAR_Y;
  const parts: THREE.BufferGeometry[] = [
    rodBetween(v3(0, y, l.HV_BREAKER.z + 0.3), v3(0, y, 9.9), 0.018, 12),
    rodBetween(v3(0, y, l.BUSHING.z), v3(0, y, l.HV_BREAKER.z - 0.3), 0.018, 12),
    cylinder(0.035, 0.12, 'y', 16).translate(l.BUSHING.x, roofY + 0.44, l.BUSHING.z),
    rodBetween(v3(0, roofY + 0.48, l.BUSHING.z), v3(0, y, l.BUSHING.z + 0.16), 0.014, 8),
  ];
  return merge(parts);
}
/** Housing of the main breaker, with its air tank, and a surge arrester next to it. */
export function hvBreakerGeometry(): THREE.BufferGeometry {
  const z = l.HV_BREAKER.z;
  return merge([
    l.block(-0.24, 0.24, roofY - 0.03, roofY + 0.04, z - 0.42, z + 0.42),
    latheZAt([[-0.36, 0], [-0.36, 0.05], [-0.3, 0.075], [0.3, 0.075], [0.36, 0.05], [0.36, 0]], 0, ROOF_BAR_Y + 0.12, z),
    cylinder(0.045, 0.1, 'y', 16).translate(0, ROOF_BAR_Y + 0.05, z - 0.22),
    cylinder(0.045, 0.1, 'y', 16).translate(0, ROOF_BAR_Y + 0.05, z + 0.22),
  ]);
}
/** The moving contact of the breaker: a blade that lifts out of its jaw. Origin at its hinge. */
export const bladeGeometry = (): THREE.BufferGeometry => merge([box(0.03, 0.022, 0.42).translate(0, 0, -0.21), cylinder(0.03, 0.06, 'x', 14)]);
export const BLADE = { x: 0.17, y: ROOF_BAR_Y + 0.0, z: l.HV_BREAKER.z + 0.21 };

function latheZAt(profile: [number, number][], x: number, y: number, z: number): THREE.BufferGeometry {
  return l.latheZ(profile, 28).translate(x, y, z);
}

// ───────────────────────────── pantograph ─────────────────────────────

const P = l.PANTO;
/** Base frame with the springs and the air cylinder that raise it. Origin at the foot of the lower arm; the knee points to +z. */
export function pantoBaseGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const x of [-0.42, 0.42]) parts.push(l.block(x - 0.03, x + 0.03, -0.15, -0.09, -0.42, 0.42));
  for (const z of [-0.36, 0.36]) parts.push(l.block(-0.45, 0.45, -0.15, -0.09, z - 0.03, z + 0.03));
  for (const x of [-0.2, 0.2]) parts.push(l.block(x - 0.02, x + 0.02, -0.1, 0.04, -0.05, 0.05));
  parts.push(l.block(-0.24, 0.24, -0.13, -0.095, -0.1, 0.1));
  for (const x of [-0.12, 0.12]) parts.push(coilSpring(0.034, 0.007, 11, 0.3).rotateY(-Math.PI / 2).translate(x, -0.04, 0.04));
  parts.push(latheZAt([[-0.32, 0], [-0.32, 0.045], [-0.1, 0.045], [-0.1, 0.02], [0.0, 0.02], [0, 0]], 0, -0.035, 0));
  return merge(parts);
}
/** Lower arm, from its foot along +z. */
export const pantoLowerGeometry = (): THREE.BufferGeometry =>
  // the shaft at its foot stands a hair out of the brackets on either side
  merge([cylinder(0.032, 0.443, 'x', 18), rodBetween(v3(0, 0, 0), v3(0, 0, P.lower), 0.036, 18), cylinder(0.028, 0.2, 'x', 16).translate(0, 0, P.lower), rodBetween(v3(0.07, -0.05, 0.03), v3(0.05, -0.05, P.lower - 0.02), 0.011, 8)]);
/** Upper arm: a light fork from the knee along +z to the pan. */
export const pantoUpperGeometry = (): THREE.BufferGeometry =>
  merge([
    rodBetween(v3(0.075, 0, 0), v3(0.24, 0, P.upper), 0.017, 12),
    rodBetween(v3(-0.075, 0, 0), v3(-0.24, 0, P.upper), 0.017, 12),
    cylinder(0.014, 0.56, 'x', 12).translate(0, 0, P.upper),
    rodBetween(v3(-0.13, 0, 0.46), v3(0.13, 0, 0.46), 0.011, 8),
    rodBetween(v3(-0.18, 0, 0.92), v3(0.18, 0, 0.92), 0.011, 8),
  ]);
/** The pan with its horns, and the strips of carbon that the wire rubs on. Origin in the pin of the upper arm; the strips' top is `PAN_TOP` above. */
export const PAN_TOP = 0.085;
export function panGeometry(): { frame: THREE.BufferGeometry; strips: THREE.BufferGeometry } {
  const frame: THREE.BufferGeometry[] = [];
  const strips: THREE.BufferGeometry[] = [];
  for (const z of [-0.14, 0.14]) {
    frame.push(sweepRod([v3(-0.8, -0.16, z), v3(-0.72, -0.03, z), v3(-0.56, PAN_TOP - 0.035, z), v3(0.56, PAN_TOP - 0.035, z), v3(0.72, -0.03, z), v3(0.8, -0.16, z)], 0.013, 48, 8));
    strips.push(l.block(-0.5, 0.5, PAN_TOP - 0.025, PAN_TOP, z - 0.022, z + 0.022));
  }
  for (const x of [-0.27, 0.27]) {
    frame.push(rodBetween(v3(x, PAN_TOP - 0.04, -0.14), v3(x, PAN_TOP - 0.04, 0.14), 0.01, 8));
    frame.push(rodBetween(v3(x, 0, 0), v3(x, PAN_TOP - 0.04, 0), 0.014, 8));
  }
  return { frame: merge(frame), strips: merge(strips) };
}
/** Angles of the two arms against the horizontal for the height of the pan's pin above the foot. */
export function pantoPose(height: number): { lower: number; upper: number; knee: { y: number; z: number } } {
  const z = P.head;
  const d = Math.hypot(z, height);
  const along = Math.atan2(height, z);
  const a = Math.acos(Math.min(1, Math.max(-1, (P.lower ** 2 + d * d - P.upper ** 2) / (2 * P.lower * d))));
  const lower = along - a;
  const knee = { z: P.lower * Math.cos(lower), y: P.lower * Math.sin(lower) };
  return { lower, upper: Math.atan2(height - knee.y, z - knee.z), knee };
}
/** height of the pin when the strips are at the wire */
export const PANTO_UP = l.WIRE_Y - PAN_TOP - P.base;

// ───────────────────────────── transformer ─────────────────────────────

/** Tank, full of oil, with ribs that help it to cool. */
export function tankGeometry(): THREE.BufferGeometry {
  const { z0, z1, y0, y1, x } = T;
  const w = 0.022;
  const parts = [hollow(l.block(-x, x, y0, y1, z0, z1), l.block(-x + w, x - w, y0 + w, y1 - w, z0 + w, z1 - w))];
  for (const s of [1, -1]) for (let k = 0; k < 9; k++) parts.push(l.block(Math.min(s * x, s * (x + 0.05)), Math.max(s * x, s * (x + 0.05)), y0 + 0.08, y1 - 0.12, z0 + 0.3 + k * 0.375 - 0.012, z0 + 0.3 + k * 0.375 + 0.012));
  parts.push(l.block(-x - 0.04, x + 0.04, y1 - 0.05, y1 - 0.02, z0 - 0.04, z0));
  parts.push(l.block(-x - 0.04, x + 0.04, y1 - 0.05, y1 - 0.02, z1, z1 + 0.04));
  return merge(parts);
}
/** The iron core: two upright limbs, joined above and below. Built of thin sheets, stepped so that it fills the round coils. */
export function coreGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const c = T.core;
  const [za, zb] = T.limbs;
  const [ya, yb] = [0.7, 2.34];
  for (const [h, d] of [
    [c, c * 0.62],
    [c * 0.8, c * 0.84],
  ]) {
    const layers = d === c * 0.62 ? [[-d, d]] : [[-d, -c * 0.62], [c * 0.62, d]];
    for (const [a, b] of layers) {
      for (const z of [za, zb]) parts.push(l.block(a, b, ya + 0.24, yb - 0.24, z - h, z + h));
      for (const y of [ya, yb - 0.24]) parts.push(l.block(a, b, y, y + 0.24, za - h, zb + h));
    }
  }
  return merge(parts);
}
const ring = (r0: number, r1: number, y0: number, y1: number, z: number, seg = 44) => l.latheY([[y0, r0], [y1, r0], [y1, r1], [y0, r1]], seg).translate(0, 0, z);
/** The winding of the wire: many turns of thin copper, wound in flat discs, on the outside. */
export function primaryGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const [y0, y1] = T.limbY;
  const n = 15;
  for (const z of T.limbs) for (let k = 0; k < n; k++) parts.push(ring(0.415, 0.57, y0 + ((y1 - y0) * k) / n + 0.008, y0 + ((y1 - y0) * (k + 1)) / n - 0.008, z));
  return merge(parts);
}
/** The windings for the motors: a few turns of thick copper, close to the iron. */
export function secondaryGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const [y0, y1] = T.limbY;
  for (const z of T.limbs) {
    const pts: V3[] = [];
    const turns = 9;
    for (let k = 0; k <= turns * 20; k++) {
      const a = (k / 20) * TAU;
      pts.push(v3(0.325 * Math.cos(a), y0 + 0.035 + ((y1 - y0 - 0.07) * k) / (turns * 20), z + 0.325 * Math.sin(a)));
    }
    parts.push(sweepRod(new THREE.CatmullRomCurve3(pts), 0.041, turns * 40, 8));
  }
  return merge(parts);
}
/** Paper and board between the windings. */
export const barrierGeometry = (): THREE.BufferGeometry => merge(T.limbs.map((z) => ring(0.382, 0.4, T.limbY[0] - 0.04, T.limbY[1] + 0.04, z)));
/** Terminals on the lid for the windings of the motors, and the foot of the bushing. */
export function terminalsGeometry(): { posts: THREE.BufferGeometry; caps: THREE.BufferGeometry; bushing: THREE.BufferGeometry } {
  const posts: THREE.BufferGeometry[] = [];
  const caps: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 6; k++) {
    const z = T.z0 + 0.35 + k * 0.24;
    posts.push(insulator(0.13, 0.045, 2).translate(TERMINAL_X, T.y1, z));
    caps.push(cylinder(0.022, 0.07, 'y', 12).translate(TERMINAL_X, T.y1 + 0.16, z));
  }
  const bushing = l.latheY([[T.y1 - 0.25, 0], [T.y1 - 0.25, 0.05], [T.y1, 0.1], [roofY + 0.01, 0.1], [roofY + 0.01, 0]], 24).translate(l.BUSHING.x, 0, l.BUSHING.z);
  return { posts: merge(posts), caps: merge(caps), bushing };
}
export const TERMINAL_X = -0.55;

/** Radiator of the oil, with its fan and pump. */
export function coolerGeometry(): { core: THREE.BufferGeometry; frame: THREE.BufferGeometry; pipes: THREE.BufferGeometry } {
  const { z0, z1 } = l.COOLER;
  const [y0, y1] = [1.62, 2.62];
  const core: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 24; k++) core.push(l.block(0.42, 0.62, y0 + 0.05 + k * 0.038, y0 + 0.062 + k * 0.038, z0 + 0.08, z1 - 0.08));
  for (let k = 0; k < 7; k++) core.push(l.block(0.46, 0.58, y0 + 0.02, y1 - 0.02, z0 + 0.14 + k * 0.1, z0 + 0.16 + k * 0.1));
  const zm = (z0 + z1) / 2;
  const frame = merge([
    ...[z0 + 0.03, z1 - 0.07].map((z) => l.block(0.38, 0.66, 1.36, y1 + 0.06, z, z + 0.04)),
    l.block(0.38, 0.66, y0 - 0.03, y0 + 0.01, z0 + 0.03, z1 - 0.03),
    l.block(0.38, 0.66, y1 - 0.01, y1 + 0.03, z0 + 0.03, z1 - 0.03),
    // pump
    latheX([[-0.1, 0], [-0.1, 0.1], [0.12, 0.1], [0.12, 0.13], [0.22, 0.13], [0.22, 0]], 28).translate(0.1, 1.5, zm),
  ]);
  const pipes = merge(OIL_PATHS.map((p) => sweepPipe(new THREE.CatmullRomCurve3(p, false, 'centripetal'), 0.045, 0.037, 50, 14)));
  return { core: merge(core), frame, pipes };
}
/** The fan behind the radiator: hub at the origin, axis along x. */
export function fanGeometry(r = 0.36, blades = 8): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [cylinder(0.075, 0.09, 'x', 24)];
  for (let k = 0; k < blades; k++) parts.push(placed(box(0.012, r - 0.06, 0.13), [0, 0, 0], [0, 0.55, 0]).translate(0, 0.055 + (r - 0.06) / 2, 0).rotateX((k / blades) * TAU));
  return merge(parts);
}
export const COOLER_FAN = { x: 0.28, y: 2.12, z: (l.COOLER.z0 + l.COOLER.z1) / 2 };

// ───────────────────────────── racks of thyristors and diodes ─────────────────────────────

const zr = (i: number) => (l.RACKS[i].z0 + l.RACKS[i].z1) / 2;
/** Frame of a rack, its bars and the coils of its gate circuits. */
export function rackFrameGeometry(i: number): THREE.BufferGeometry {
  const { z0, z1 } = l.RACKS[i];
  const parts: THREE.BufferGeometry[] = [];
  for (const x of [R.x0, R.x1 - 0.05]) for (const z of [z0, (z0 + z1) / 2 - 0.02, z1 - 0.04]) parts.push(l.block(x, x + 0.05, R.y0, R.y1, z, z + 0.04));
  for (const y of [1.6, 1.82, R.y1 - 0.04]) {
    for (const x of [R.x0 + 0.005, R.x1 - 0.045]) parts.push(l.block(x, x + 0.04, y, y + 0.03, z0 + 0.04, z1 - 0.04));
    for (const z of [z0 + 0.005, z1 - 0.035]) parts.push(l.block(R.x0 + 0.05, R.x1 - 0.05, y, y + 0.03, z, z + 0.03));
  }
  // panel at the back that everything is mounted on
  parts.push(l.block(-0.02, 0.0, 1.85, R.y1 - 0.05, z0 + 0.05, z1 - 0.05));
  return merge(parts);
}
const CELLS = 6;
const PITCH = 0.2;
/** cooling fins of the four rows: a pair of blocks beside each cell, clamped together by long bolts */
export function heatSinksGeometry(i: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const z = zr(i);
  for (const y of R.rows) {
    for (let k = 0; k <= CELLS; k++) {
      const zc = z + (k - CELLS / 2) * PITCH;
      for (let f = -3; f <= 3; f++) parts.push(l.block(0.24, 0.52, y - 0.105 + (f + 3) * 0.031, y - 0.095 + (f + 3) * 0.031, zc - 0.05, zc + 0.05));
      parts.push(l.block(0.35, 0.41, y - 0.1, y + 0.1, zc - 0.051, zc + 0.051));
    }
    for (const s of [1, -1]) parts.push(rodBetween(v3(R.face - 0.04, y + s * 0.122, z - 0.66), v3(R.face - 0.04, y + s * 0.122, z + 0.66), 0.008, 8));
  }
  return merge(parts);
}
/** The cells of one row: flat discs of silicon in porcelain, pressed between the fins. Rows 0 and 1 are thyristors, 2 and 3 diodes. */
export function cellsGeometry(i: number, row: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const y = R.rows[row];
  const z = zr(i);
  for (let k = 0; k < CELLS; k++) {
    const zc = z + (k - (CELLS - 1) / 2) * PITCH;
    parts.push(l.latheZ([[-0.047, 0], [-0.047, 0.06], [-0.026, 0.06], [-0.02, 0.078], [-0.008, 0.078], [0, 0.066], [0.008, 0.078], [0.02, 0.078], [0.026, 0.06], [0.047, 0.06], [0.047, 0]], 26).translate(R.face - 0.0, y, zc));
  }
  return merge(parts);
}
/** Boxes that send the pulses to the thyristors, contactors and the drum that turns the motors round. */
export function rackGearGeometry(i: number): { gate: THREE.BufferGeometry; boxes: THREE.BufferGeometry; copper: THREE.BufferGeometry; cans: THREE.BufferGeometry } {
  const { z0, z1 } = l.RACKS[i];
  const z = zr(i);
  const boxes: THREE.BufferGeometry[] = [];
  const cans: THREE.BufferGeometry[] = [];
  // boxes of electronics behind the cells
  const gate: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 4; k++) gate.push(l.block(-0.5, -0.05, 2.0 + 0.27 * k, 2.2 + 0.27 * k, z0 + 0.08, z1 - 0.08));
  // contactors: a row of arc chutes
  for (let k = 0; k < 5; k++) boxes.push(l.block(0.2, 0.44, 1.63, 1.79, z0 + 0.16 + k * 0.27, z0 + 0.3 + k * 0.27));
  // capacitors that put the thyristors out when they work as a chopper
  for (let k = 0; k < 5; k++) cans.push(l.latheY([[1.63, 0], [1.63, 0.07], [1.79, 0.07], [1.8, 0.06], [1.8, 0]], 20).translate(-0.22, 0, z0 + 0.2 + k * 0.28));
  const copper: THREE.BufferGeometry[] = [];
  for (const [k, y] of R.rows.entries()) copper.push(l.block(0.14, 0.2, y - 0.02, y + 0.02, z - 0.68, z + 0.68), l.block(0.14, 0.34, y - 0.02, y + 0.02, z + (k % 2 ? 0.64 : -0.68), z + (k % 2 ? 0.68 : -0.64)));
  for (const e of [-0.7, 0.7]) copper.push(l.block(0.12, 0.16, 1.7, 2.95, z + e - 0.015, z + e + 0.015));
  return { gate: merge(gate), boxes: merge(boxes), copper: merge(copper), cans: merge(cans) };
}

/** Filter for the 1500 V wire: capacitors by the dozen, and the fast breaker for direct current. */
export function commonGeometry(): { cans: THREE.BufferGeometry; frame: THREE.BufferGeometry; breaker: THREE.BufferGeometry } {
  const { z0, z1 } = l.COMMON;
  const cans: THREE.BufferGeometry[] = [];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 7; k++) cans.push(l.block(0.08, 0.46, 1.68 + r * 0.42, 1.98 + r * 0.42, z0 + 0.1 + k * 0.215, z0 + 0.265 + k * 0.215), cylinder(0.02, 0.05, 'y', 10).translate(0.27, 2.005 + r * 0.42, z0 + 0.18 + k * 0.215));
  const frame: THREE.BufferGeometry[] = [];
  for (const x of [0.02, 0.5]) for (const z of [z0, z1 - 0.04]) frame.push(l.block(x, x + 0.04, 1.36, 2.98, z, z + 0.04));
  for (let r = 0; r <= 3; r++) frame.push(l.block(0.02, 0.54, 1.63 + r * 0.42, 1.66 + r * 0.42, z0 + 0.04, z1 - 0.04));
  const breaker = merge([l.block(-0.45, -0.1, 1.5, 1.95, z0 + 0.3, z0 + 0.75), l.block(-0.43, -0.12, 1.98, 2.4, z0 + 0.32, z0 + 0.73), cylinder(0.05, 0.3, 'z', 16).translate(-0.28, 1.72, z0 + 0.86)]);
  return { cans: merge(cans), frame: merge(frame), breaker };
}

/** Smoothing coil of one bogie, under the floor: flat turns of aluminium round an open middle. */
export function smoothingCoilGeometry(z: number): { coil: THREE.BufferGeometry; frame: THREE.BufferGeometry } {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 9; k++) parts.push(ring(0.2 + k * 0.035, 0.224 + k * 0.035, 0.66, 1.14, 0, 40));
  // a pair, one behind the other across the car
  const pair = merge(parts);
  const both = merge([pair.clone().translate(0.55, 0, z), pair.translate(-0.55, 0, z)]);
  // crossed bars of wood above and below, one lying on the other
  const frame: THREE.BufferGeometry[] = [];
  for (const x of [0.55, -0.55])
    for (const [y, a] of [
      [0.575, 0.785],
      [0.617, -0.785],
      [1.165, 0.785],
      [1.207, -0.785],
    ])
      frame.push(placed(box(1.04, 0.04, 0.05), [x, y, z], [0, a, 0]));
  return { coil: both, frame: merge(frame) };
}

// ───────────────────────────── brake resistors ─────────────────────────────

/** Elements of a bank: ribbons of a metal that stands heat, folded to and fro in the wind. */
export function gridGeometry(i: number): THREE.BufferGeometry {
  const { z0, z1 } = l.RESISTORS[i];
  const parts: THREE.BufferGeometry[] = [];
  const n = 24;
  const step = (z1 - z0 - 0.16) / (n - 1);
  for (let k = 0; k < n; k++) {
    const z = z0 + 0.08 + k * step;
    for (const [a, b] of [
      [-0.68, -0.03],
      [0.03, 0.68],
    ]) {
      parts.push(l.block(a, b, 3.68, 3.7, z - 0.012, z + 0.012), l.block(a, b, 3.76, 3.78, z - 0.012, z + 0.012), l.block(a, b, 3.84, 3.86, z - 0.012, z + 0.012));
      // the folds
      const e = k % 2 ? a : b;
      const w = e === a ? 0.02 : -0.02;
      parts.push(l.block(Math.min(e, e + w), Math.max(e, e + w), 3.701, 3.759, z - 0.012, z + 0.012));
      const f = k % 2 ? b : a;
      const u = f === a ? 0.02 : -0.02;
      parts.push(l.block(Math.min(f, f + u), Math.max(f, f + u), 3.781, 3.839, z - 0.012, z + 0.012));
    }
  }
  return merge(parts);
}
export function gridFrameGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const { z0, z1 } of l.RESISTORS) {
    for (const x of [-0.72, -0.02, 0.69]) for (const y of [3.63, 3.885]) parts.push(l.block(x, x + 0.03, y, y + 0.025, z0, z1));
    for (const x of [-0.72, -0.02, 0.69]) for (const z of [z0, z1 - 0.03]) parts.push(l.block(x, x + 0.03, 3.656, 3.884, z, z + 0.03));
  }
  return merge(parts);
}

// ───────────────────────────── fans, air and the rest ─────────────────────────────

/** A motor blower: spiral housing with its electric motor, and the duct along the floor to the two motors of its bogie. */
export function blowerGeometry(i: number): { housing: THREE.BufferGeometry; motor: THREE.BufferGeometry; duct: THREE.BufferGeometry } {
  const z = l.BLOWERS[i];
  const s = new THREE.Shape();
  const n = 48;
  for (let k = 0; k <= n; k++) {
    const a = (k / n) * TAU;
    const r = 0.36 + (0.13 * k) / n;
    const [x, y] = [r * Math.cos(-a - Math.PI / 2), r * Math.sin(-a - Math.PI / 2)];
    if (k) s.lineTo(x, y);
    else s.moveTo(x, y);
  }
  s.lineTo(0.26, -0.49);
  s.closePath();
  const eye = new THREE.Path();
  eye.absarc(0, 0, 0.19, 0, TAU, true);
  s.holes.push(eye);
  const y = 2.06;
  const housing = l.plateX(s, 0.02, 0.4).translate(0, y, z);
  const motor = merge([latheX([[-0.42, 0], [-0.42, 0.1], [-0.38, 0.14], [-0.08, 0.14], [-0.02, 0.1], [-0.02, 0]], 28).translate(0, y, z), l.block(-0.36, -0.08, 1.36, y - 0.13, z - 0.12, z + 0.12), latheX([[-0.02, 0], [-0.02, 0.17], [0.39, 0.17], [0.39, 0.15], [0.05, 0.12], [0.05, 0]], 24).translate(0, y, z)]);
  const duct: THREE.BufferGeometry[] = [];
  const bogie = l.BOGIES[i];
  const ends = AIR_DROPS(bogie);
  const far = ends[0] - 0.12;
  const near = Math.max(z, ends[1]) + 0.26;
  duct.push(hollow(l.block(-0.3, 0.12, 1.365, 1.56, far, near), l.block(-0.285, 0.105, 1.38, 1.545, far + 0.015, near - 0.015)));
  duct.push(l.block(0.0, 0.3, 1.45, 1.58, z - 0.2, z + 0.24));
  return { housing, motor, duct: merge(duct) };
}
/** where the air goes down through the floor to the two motors of a bogie, z */
export const AIR_DROPS = (bogie: number): [number, number] => {
  const m = l.HALF_BASE - l.DRIVE.motor[0];
  return [bogie - m, bogie + m];
};

/** The compressor for brakes and pantographs, with its tanks under the floor. */
export function compressorGeometry(): { body: THREE.BufferGeometry; tanks: THREE.BufferGeometry } {
  const z = l.COMPRESSOR.z;
  const body = merge([
    l.latheZ([[-0.5, 0], [-0.5, 0.13], [-0.46, 0.17], [-0.05, 0.17], [-0.05, 0]], 32).translate(0.3, 1.66, z),
    l.block(0.08, 0.52, 1.44, 1.86, z - 0.02, z + 0.42),
    ...[0.1, 0.3].map((d) => cylinder(0.085, 0.26, 'y', 24).translate(0.3, 1.99, z + d)),
    ...[0.1, 0.3].flatMap((d) => [0, 1, 2, 3].map((k) => cylinder(0.11, 0.012, 'y', 24).translate(0.3, 1.9 + k * 0.05, z + d))),
    l.block(0.06, 0.54, 1.36, 1.44, z - 0.5, z + 0.44),
  ]);
  const tanks = merge([-0.62, 0.62].map((x) => l.latheZ([[-0.62, 0], [-0.62, 0.1], [-0.55, 0.19], [0.55, 0.19], [0.62, 0.1], [0.62, 0]], 32).translate(x, 0.9, 2.45)));
  return { body, tanks };
}
/** Battery and its charger, at the rear. */
export function batteryGeometry(): { cells: THREE.BufferGeometry; caps: THREE.BufferGeometry; box: THREE.BufferGeometry } {
  const { z0, z1 } = l.BATTERY;
  const cells: THREE.BufferGeometry[] = [];
  const caps: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++)
    for (let k = 0; k < 6; k++) {
      cells.push(l.block(-0.3 + i * 0.13, -0.19 + i * 0.13, 1.46, 1.74, z0 + 0.1 + k * 0.135, z0 + 0.22 + k * 0.135));
      caps.push(cylinder(0.014, 0.03, 'y', 8).translate(-0.245 + i * 0.13, 1.755, z0 + 0.13 + k * 0.135), cylinder(0.014, 0.03, 'y', 8).translate(-0.245 + i * 0.13, 1.755, z0 + 0.19 + k * 0.135));
    }
  const tray = merge([l.block(-0.36, 0.54, 1.4, 1.45, z0, z1), l.block(-0.36, -0.33, 1.45, 1.62, z0, z1), l.block(0.51, 0.54, 1.45, 1.62, z0, z1), l.block(-0.34, 0.5, 2.1, 2.9, z0 + 0.1, z1 - 0.1)]);
  return { cells: merge(cells), caps: merge(caps), box: tray };
}

// ───────────────────────────── ways of the currents, the oil and the air ─────────────────────────────

const zc = (i: number) => l.COILS[i];
const side = -0.82;
/** From the pantograph for 25 kV along the roof, through the breaker and down into the transformer. */
export const HV_PATH: V3[] = [v3(0, l.PANTO.base, l.PANTOS[0].z), v3(0, ROOF_BAR_Y, l.PANTOS[0].z - 0.5), v3(0, ROOF_BAR_Y, l.HV_BREAKER.z + 0.3), v3(0, ROOF_BAR_Y + 0.12, l.HV_BREAKER.z), v3(0, ROOF_BAR_Y, l.HV_BREAKER.z - 0.3), v3(0, ROOF_BAR_Y, l.BUSHING.z + 0.3), v3(0, roofY + 0.3, l.BUSHING.z), v3(0, T.y1 + 0.4, l.BUSHING.z), v3(0, 2.24, l.BUSHING.z)];
/** Winding of the transformer for each bogie to its rack, along the wall. */
export const secondaryPath = (i: number): V3[] => {
  const z = T.z0 + 0.35 + (i ? 4 : 1) * 0.24;
  const end = i ? l.RACKS[1].z0 + 0.1 : l.RACKS[0].z1 - 0.1;
  return [v3(TERMINAL_X, T.y1 + 0.16, z), v3(TERMINAL_X - 0.06, 2.85, z), v3(side, 2.96, z + (i ? 0.3 : -0.3)), v3(side, 2.96, end + (i ? -0.35 : 0.35)), v3(side + 0.25, 2.93, end), v3(-0.3, 2.9, end), v3(0.14, 2.9, end)];
};
/** From the pantograph for 1500 V through the filter to both racks. */
export const DC_DOWN: V3[] = [v3(-0.35, l.PANTO.base - 0.05, l.PANTOS[1].z), v3(-0.42, 3.72, l.PANTOS[1].z - 0.45), v3(-0.42, 3.4, l.PANTOS[1].z - 0.62), v3(-0.3, 2.9, l.COMMON.z1 - 0.2), v3(-0.28, 2.3, l.COMMON.z0 + 0.52), v3(-0.28, 1.72, l.COMMON.z0 + 0.52)];
export const dcPath = (i: number): V3[] =>
  i
    ? [v3(-0.28, 1.72, l.COMMON.z0 + 0.52), v3(-0.6, 1.66, l.COMMON.z0 + 0.6), v3(side - 0.24, 1.72, l.COMMON.z0 + 1.1), v3(side - 0.24, 1.72, 0), v3(side - 0.24, 1.72, l.RACKS[1].z0 - 0.5), v3(-0.6, 1.95, l.RACKS[1].z0), v3(-0.1, 2.28, l.RACKS[1].z0 + 0.12), v3(0.14, 2.3, l.RACKS[1].z0 + 0.12)]
    : [v3(-0.28, 1.72, l.COMMON.z0 + 0.52), v3(-0.6, 1.72, l.COMMON.z0 + 0.3), v3(-0.72, 1.8, l.RACKS[0].z1 + 0.5), v3(-0.5, 2.1, l.RACKS[0].z1), v3(-0.1, 2.28, l.RACKS[0].z1 - 0.12), v3(0.14, 2.3, l.RACKS[0].z1 - 0.12)];
/** From a rack down through the smoothing coil to its motors. `m` is 0 for the front motor of the bogie, 1 for the rear one. */
export const motorPath = (i: number, m: number): V3[] => {
  const rack = zr(i);
  const e = i ? -1 : 1;
  const coil = zc(i);
  const [my, mx] = [l.DRIVE.motor[1], m ? -0.24 : 0.24];
  const mz = AIR_DROPS(l.BOGIES[i])[m];
  return [
    v3(0.14, 1.95, rack + e * 0.7),
    v3(0.14, 1.62, rack + e * 0.72),
    v3(0.36, 1.33, rack + e * 0.98),
    v3(0.55, 1.18, coil - e * 0.52),
    v3(0.8, 1.02, coil - e * 0.1),
    v3(0.5, 0.9, coil + e * 0.24),
    v3(0.3, 0.8, coil),
    v3(0.45, 1.17, coil - e * 0.55),
    v3(mx * 1.2, 1.29, (coil + mz) / 2),
    v3(mx, 1.285, mz + (m ? -0.34 : 0.34)),
    v3(mx, my + 0.24, mz + (m ? -0.17 : 0.17)),
  ];
};
/** Round the armature of a motor: in at one brush, along the bars and out at the next. */
export const armaturePath = (i: number, m: number): V3[] => {
  const z = AIR_DROPS(l.BOGIES[i])[m];
  const y = l.DRIVE.motor[1];
  const s = m ? -1 : 1;
  const f = m ? -1 : 1;
  const r = 0.2;
  return [v3(s * 0.24, y + 0.24, z + f * 0.17), v3(s * 0.0, y + 0.262, z + f * 0.1), v3(s * -0.1, y + r + 0.03, z), v3(s * -0.09, y + 0.16, z), v3(s * 0.05, y + 0.172, z - f * 0.03), v3(s * 0.36, y + 0.14, z - f * 0.1), v3(s * 0.4, y, z - f * 0.15), v3(s * 0.34, y - 0.12, z - f * 0.12), v3(s * 0.04, y - 0.172, z - f * 0.03), v3(s * -0.09, y - 0.16, z), v3(s * -0.1, y - r - 0.04, z)];
};
/** Round the coil of the upper pole that faces the viewer. */
export const fieldPath = (i: number, m: number): V3[] => {
  const z = AIR_DROPS(l.BOGIES[i])[m];
  const y = l.DRIVE.motor[1];
  const s = m ? -1 : 1;
  const [a, b] = [0.034, 0.376];
  const at = (x: number, across: number, up: number) => {
    // the pole points up and to the rear at 45 degrees; `across` is along the way round
    const c = Math.SQRT1_2;
    return v3(s * x, y + up * c + across * c, z + s * (up * c - across * c));
  };
  const u = 0.235;
  const w = 0.078;
  return [at(a, -w, u), at(b, -w, u), at(b, w, u), at(a, w, u), at(a, -w, u)];
};
/** When braking: from the motors up to the resistors in the roof and back. */
export const gridPath = (i: number): V3[] => {
  const rack = zr(i);
  const bank = l.RESISTORS[i];
  const up = i ? [v3(0.16, 1.7, rack - 0.7), v3(0.16, 3.0, rack - 0.72), v3(side, 3.08, rack - 1.3), v3(side, 3.08, 2.0), v3(side, 3.08, bank.z1 + 0.6), v3(-0.5, 3.45, bank.z1 + 0.2)] : [v3(0.16, 1.7, rack + 0.7), v3(0.16, 2.6, rack + 0.74), v3(0.12, 3.3, rack + 0.74), v3(0.12, 3.5, rack + 0.6)];
  const run: V3[] = [];
  const n = 8;
  for (let k = 0; k <= n; k++) {
    const z = bank.z1 - 0.1 - ((bank.z1 - bank.z0 - 0.2) * k) / n;
    const x = k % 2 ? 0.62 : -0.62;
    run.push(v3(-x, 3.77, z), v3(x, 3.77, z));
  }
  return [...up, ...run];
};
/** From the battery to the coils of the poles: only when braking. */
export const excitationPath = (i: number): V3[] => {
  const z = AIR_DROPS(l.BOGIES[i])[1];
  const b = l.BATTERY.z0;
  return i ? [v3(-0.1, 1.76, b + 0.2), v3(-0.5, 1.7, b - 0.1), v3(-0.62, 1.42, b - 0.5), v3(-0.6, 1.33, z + 0.5), v3(-0.3, 1.25, z + 0.3), v3(-0.24, 1.12, z - 0.12)] : [v3(-0.1, 1.76, b + 0.2), v3(-0.5, 1.7, b - 0.1), v3(-1.0, 1.42, b - 0.6), v3(-1.02, 1.42, 2), v3(-1.02, 1.42, -3), v3(-0.9, 1.4, z + 0.8), v3(-0.35, 1.27, z + 0.3), v3(-0.24, 1.12, z - 0.12)];
};
/** From the transformer to a brush on an axle, through the wheel into the rail: the way home of the current. */
export const EARTH_PATH: V3[] = [v3(-0.2, 0.74, 1.2), v3(-0.5, 0.56, 2.0), v3(-1.0, 0.56, 3.6), v3(-1.16, 0.5, l.AXLES[2].z - 0.4), v3(-1.0, l.WHEEL.r, l.AXLES[2].z), v3(-0.8, l.WHEEL.r - 0.05, l.AXLES[2].z), v3(-0.76, 0.2, l.AXLES[2].z), v3(-0.76, 0.01, l.AXLES[2].z)];

const zk = (l.COOLER.z0 + l.COOLER.z1) / 2;
export const OIL_PATHS: V3[][] = [
  [v3(0.62, 2.36, T.z1 - 0.12), v3(0.62, 2.38, T.z1 + 0.2), v3(0.52, 2.68, l.COOLER.z0 + 0.15), v3(0.52, 2.68, l.COOLER.z1 - 0.2), v3(0.52, 2.62, l.COOLER.z1 - 0.14)],
  [v3(0.52, 1.62, l.COOLER.z0 + 0.16), v3(0.5, 1.52, zk - 0.1), v3(0.3, 1.5, zk)],
  [v3(0.02, 1.5, zk), v3(-0.12, 1.48, zk - 0.2), v3(-0.1, 1.2, T.z1 + 0.35), v3(0.1, 0.86, T.z1 + 0.2), v3(0.2, 0.84, T.z1 - 0.12)],
];
/** Cooling air of the motors of a bogie: in at the blower, along the floor, down the bellows, through the motor and out below. */
export const airPath = (i: number, m: number): V3[] => {
  const z = l.BLOWERS[i];
  const drop = AIR_DROPS(l.BOGIES[i])[m];
  const y = l.DRIVE.motor[1];
  const s = m ? -1 : 1;
  const x = -0.09 * s;
  return [v3(0.75, 2.4, z), v3(0.42, 2.08, z), v3(0.2, 1.9, z + 0.1), v3(0.15, 1.52, z + 0.05), v3(-0.09, 1.46, z + (drop > z ? 0.25 : -0.25)), v3(x, 1.46, drop + (drop > z ? -0.2 : 0.2)), v3(x, 1.3, drop), v3(x, y + 0.24, drop), v3(s * 0.05, y + 0.19, drop), v3(s * 0.4, y + 0.19, drop), v3(s * 0.43, y - 0.1, drop), v3(s * 0.43, y - 0.5, drop)];
};
/** Air through the brake resistors: up from the body, out at the louvres. */
export const gridAirPath = (i: number, s: number, k: number): V3[] => {
  const { z0, z1 } = l.RESISTORS[i];
  const z = z0 + ((k + 0.5) / 4) * (z1 - z0);
  return [v3(s * 0.22, 3.6, z), v3(s * 0.3, 3.72, z), v3(s * 0.55, 3.86, z), v3(s * 0.95, 3.8, z), v3(s * 1.5, 3.95, z + 0.12)];
};

/** The cables themselves, along the ways that need one. */
export function cablesGeometry(): { power: THREE.BufferGeometry; bars: THREE.BufferGeometry } {
  const power: THREE.BufferGeometry[] = [];
  const rod = (p: V3[], r: number) => sweepRod(new THREE.CatmullRomCurve3(p, false, 'centripetal'), r, Math.max(24, p.length * 10), 8);
  power.push(rod(DC_DOWN, 0.03), rod(dcPath(0), 0.028), rod(dcPath(1), 0.028));
  power.push(rod(gridPath(1).slice(0, 6), 0.024), rod(gridPath(0).slice(0, 4), 0.024));
  for (const i of [0, 1]) {
    power.push(rod(excitationPath(i), 0.014));
    for (const m of [0, 1]) power.push(rod(motorPath(i, m), 0.018));
  }
  power.push(rod(EARTH_PATH.slice(0, 5), 0.024));
  return { power: merge(power), bars: merge([0, 1].map((i) => rod(secondaryPath(i), 0.026))) };
}
