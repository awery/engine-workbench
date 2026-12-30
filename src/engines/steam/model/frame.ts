import * as THREE from 'three';
import { boltCircle, box, cylinder, merge, placed, rodBetween, subtract, sweepRod, v3 } from '../../../core/geom';
import { CLACK, clackX, shellShape } from './boiler';
import { AXLES, BOARD, BOILER, CAB, CARRYING, DRAWBAR, FIREBOX, FRAME, INSIDE, PIT, WEIGHSHAFT, block, eyeX, latheZ, onIncline, pinX, plateX, plateZ, polygon, shellRadius } from './layout';
import { BARS } from './running';

/**
 * What everything hangs on: frames, running boards, cab; and the testing
 * plant the locomotive stands on, with rollers under its driving wheels.
 */

// ───────────────────────────── frames ─────────────────────────────

export function framesGeometry(): THREE.BufferGeometry {
  const A = AXLES;
  const notch = (z: number, y0: number, w: number, y1: number): [number, number][] => [
    [z - w, y0],
    [z - w, y1],
    [z + w, y1],
    [z + w, y0],
  ];
  const F = FRAME;
  const low = 0.76;
  const shape = polygon([
    // along the bottom to the rear
    [F.front, 0.86],
    [-6.5, 0.86],
    [-6.3, 1.04],
    [-3.7, 1.04],
    [-3.5, low],
    ...notch(A[0], low, 0.16, 1.22),
    ...notch(A[1], low, 0.16, 1.22),
    ...notch(A[2], low, 0.16, 1.22),
    [3.35, low],
    [3.72, 0.4],
    [4.66, 0.4],
    [4.8, 0.5],
    ...notch(CARRYING.z, 0.5, 0.11, 0.7),
    [5.6, 0.5],
    [5.8, 0.72],
    [F.back, 0.72],
    // and back along the top
    [F.back, 1.3],
    [6.05, 1.3],
    [5.92, 0.96],
    [5.52, 1.2],
    [4.7, 1.2],
    [4.52, 0.68],
    [3.9, 0.68],
    [3.62, 1.2],
    [3.3, 1.46],
    [-3.18, 1.46],
    [-3.34, 1.62],
    [-3.34, 1.92],
    [-5.36, 1.92],
    [-5.44, 1.38],
    [-6.16, 1.38],
    [-6.3, 1.7],
    [F.front, 1.7],
  ]);
  const hole = (z: number, y: number, r: number) => {
    const h = new THREE.Path();
    h.absarc(z, y, r, 0, Math.PI * 2, true);
    shape.holes.push(h);
  };
  // the exhaust pipes of the outside cylinders pass through, and some weight is saved
  hole(-5.19, 1.8, 0.1);
  hole(-4.455, 1.8, 0.1);
  for (const z of [-1.1, 1.1]) {
    hole(z, 1.02, 0.17);
  }
  hole(-6.72, 1.28, 0.16);
  const parts = [1, -1].map((s) => plateX(shape, s > 0 ? F.x0 : -F.x1, s > 0 ? F.x1 : -F.x0));
  const across = (z: number, y0: number, y1: number, t = 0.024) => parts.push(block(-F.x0, F.x0, y0, y1, z - t / 2, z + t / 2));
  across(-6.36, 1.06, 1.68);
  across(-0.98, 0.8, 0.98);
  across(1.1, 0.84, 1.42);
  across(3.32, 0.8, 1.42);
  across(6.4, 0.76, 1.28);
  // over the leading axle: the plate that carries the rear end of the inside slide bars
  // its foot is a hair narrower than the bar it sinks into: sides level with one another flicker
  const e = onIncline(INSIDE.s - BARS.to + 0.03, BARS.top - 0.02);
  parts.push(block(-F.x0, F.x0, e.y - 0.005, 1.85, e.z - 0.014, e.z + 0.014), block(-0.099, 0.099, e.y - 0.012, e.y + 0.03, e.z - 0.05, e.z + 0.05));
  for (const s of [1, -1]) parts.push(block(s > 0 ? F.x0 - 0.02 : -F.x0, s > 0 ? F.x0 : -F.x0 + 0.02, 1.3, 1.85, e.z - 0.06, e.z + 0.06));
  // drag box
  parts.push(block(-0.62, 0.62, 0.8, 1.26, 7.34, 7.42), block(-0.16, 0.16, 0.98, 1.12, 7.0, 7.42));
  return merge(parts);
}

export function bufferBeamGeometry(): { beam: THREE.BufferGeometry; buffers: THREE.BufferGeometry; steel: THREE.BufferGeometry } {
  const z = FRAME.front;
  const buffers: THREE.BufferGeometry[] = [];
  const steel: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) {
    buffers.push(
      latheZ(
        [
          [z - 0.05, 0],
          [z - 0.05, 0.17],
          [z - 0.075, 0.17],
          [z - 0.11, 0.115],
          [z - 0.36, 0.1],
          [z - 0.36, 0],
        ],
        32,
      ).translate(s * 0.87, 1.06, 0),
    );
    steel.push(
      latheZ(
        [
          [z - 0.36, 0],
          [z - 0.36, 0.07],
          [z - 0.585, 0.07],
          [z - 0.6, 0.23],
          [z - 0.62, 0.23],
          [z - 0.635, 0.15],
          [z - 0.64, 0],
        ],
        36,
      ).translate(s * 0.87, 1.06, 0),
    );
    // guard irons
    steel.push(block(s * 0.7525 - 0.03, s * 0.7525 + 0.03, 0.1, 0.9, z + 0.06, z + 0.09));
  }
  // hook and screw coupling
  steel.push(
    block(-0.02, 0.02, 1.0, 1.1, z - 0.2, z - 0.05),
    sweepRod(new THREE.CatmullRomCurve3([0, 1, 2, 3, 4, 5, 6].map((k) => v3(0, 1.05 + 0.06 * Math.cos(k * 0.72), z - 0.2 - 0.06 * Math.sin(k * 0.72)))), 0.02, 20, 10),
    placed(new THREE.TorusGeometry(0.055, 0.014, 8, 20), [0, 0.96, z - 0.27], [0, Math.PI / 2, 0], [1, 1.5, 1]),
    cylinder(0.02, 0.3, 'y', 12).translate(0, 0.76, z - 0.27),
  );
  return { beam: merge([block(-1.25, 1.25, 0.82, 1.3, z - 0.05, z), block(-1.25, 1.25, 1.3, BOARD.front - 0.001, z - 0.012, z)]), buffers: merge(buffers), steel: merge(steel) };
}

/** Running boards, stepped down over the front, and the small splashers over the coupled wheels. */
export function boardsGeometry(): { boards: THREE.BufferGeometry; splashers: THREE.BufferGeometry } {
  const y = BOARD.y;
  const f = BOARD.front;
  const t = 0.014;
  // a hair into the front sheet of the cab: the clothing of the firebox, which they run through, ends level with it
  const back = CAB.front + 0.001;
  const parts: THREE.BufferGeometry[] = [];
  const splash: THREE.BufferGeometry[] = [];
  const line: [number, number][] = [];
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    line.push([-5.46 + 0.42 * u, f + (y - f) * (u * u * (3 - 2 * u))]);
  }
  const ramp = polygon([...line, ...line.map(([a, b]) => [a, b - t] as [number, number]).reverse()]);
  const chord = 0.42;
  for (const s of [1, -1]) {
    const m = (a: number, b: number): [number, number] => (s > 0 ? [a, b] : [-b, -a]);
    // the main steam pipe comes through in front, the arm of the reach rod further back
    const strip = (z0: number, z1: number) => parts.push(block(...m(BOARD.x0, BOARD.x1), y - t, y, z0, z1));
    strip(-5.04, WEIGHSHAFT.z - 0.24);
    if (s > 0) {
      parts.push(block(...m(BOARD.x0, WEIGHSHAFT.reachX - 0.022), y - t, y, WEIGHSHAFT.z - 0.24, WEIGHSHAFT.z + 0.24));
      strip(WEIGHSHAFT.z + 0.24, back);
    } else strip(WEIGHSHAFT.z - 0.24, back);
    const edges = [-5.04, ...AXLES.flatMap((z) => [z - chord, z + chord]), 3.9];
    for (let i = 0; i + 1 < edges.length; i += 2) parts.push(block(...m(0.66, BOARD.x0), y - t, y, edges[i], edges[i + 1]));
    parts.push(plateX(ramp, ...m(0.66, BOARD.x1)));
    // the edge that hangs down along the outside
    parts.push(block(...m(BOARD.x1 - 0.012, BOARD.x1), y - 0.09, y - t, -5.02, back));
    for (const z of AXLES) {
      const r = 1.1;
      const h = y - 1.016;
      const a = Math.asin(h / r);
      const face = new THREE.Shape();
      face.absarc(0, 0, r, a, Math.PI - a, false);
      face.closePath();
      const top = new THREE.Shape();
      top.absarc(0, 0, r + 0.0005, a, Math.PI - a, false);
      top.absarc(0, 0, r - 0.01, Math.PI - a, a, true);
      top.closePath();
      splash.push(plateX(face, ...m(BOARD.x0, BOARD.x0 + 0.01), 0, 24).translate(0, 1.016, z), plateX(top, ...m(0.655, BOARD.x0 + 0.014), 0, 24).translate(0, 1.016, z));
    }
    // steps
    for (const [z, y0] of [
      [-6.75, 0.62],
      [6.95, 0.6],
    ]) {
      for (const h of [0, 0.42]) parts.push(block(...m(1.02, 1.24), y0 + h, y0 + h + 0.02, z - 0.16, z + 0.16));
      parts.push(block(...m(1.02, 1.035), y0, z < 0 ? f - t : 1.72, z - 0.16, z + 0.16));
    }
  }
  // over the edge of the buffer beam, a hair proud of it at the front and the ends
  parts.push(block(-1.251, 1.251, f - t, f, FRAME.front - 0.013, -5.46));
  return { boards: merge(parts), splashers: merge(splash) };
}

/** Lamps over the buffers: one on each side is the signal of an express. */
export function lampsGeometry(): { body: THREE.BufferGeometry; lens: THREE.BufferGeometry } {
  const body: THREE.BufferGeometry[] = [];
  const lens: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) {
    const y = BOARD.front;
    body.push(block(s * 0.87 - 0.075, s * 0.87 + 0.075, y + 0.02, y + 0.2, -7.06, -6.92), cylinder(0.05, 0.07, 'y', 18).translate(s * 0.87, y + 0.235, -6.99), cylinder(0.055, 0.03, 'z', 20).translate(s * 0.87, y + 0.12, -7.075), block(s * 0.87 - 0.02, s * 0.87 + 0.02, y, y + 0.05, -7.0, -6.98));
    lens.push(new THREE.SphereGeometry(0.047, 18, 12).scale(1, 1, 0.4).translate(s * 0.87, y + 0.12, -7.09));
  }
  return { body: merge(body), lens: merge(lens) };
}

/** Hand rails along the boiler. */
export function handrailsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const y = 3.17;
  const at = (z: number) => Math.sqrt((shellRadius(z) + BOILER.lagging) ** 2 - (y - BOILER.y) ** 2);
  for (const s of [1, -1]) {
    const pts: THREE.Vector3[] = [];
    for (let z = -5.9; z <= 5.76; z += 0.5) pts.push(v3(s * (at(z) + 0.075), y, z));
    pts.push(v3(s * (at(5.7) + 0.075), y, CAB.front));
    parts.push(sweepRod(pts, 0.0145, 60, 10));
    for (const z of [-5.7, -4.2, -2.4, -0.6, 1.3, 3.1, 4.9]) parts.push(rodBetween(v3(s * (at(z) - 0.012), y, z), v3(s * (at(z) + 0.075), y, z), 0.012, 10), new THREE.SphereGeometry(0.025, 12, 10).translate(s * (at(z) + 0.075), y, z));
  }
  return merge(parts);
}

// ───────────────────────────── cab ─────────────────────────────

/** outline of the cab seen from behind */
function cabShape(d: number, bottom: number): THREE.Shape {
  const w = CAB.side - d;
  const h = CAB.top - CAB.roof;
  const R = (CAB.side ** 2 + h * h) / (2 * h);
  const yc = CAB.top - R;
  const r = R - d;
  const a = Math.asin(w / r);
  const s = new THREE.Shape();
  s.moveTo(-w, bottom);
  s.lineTo(w, bottom);
  s.lineTo(w, yc + r * Math.cos(a));
  s.absarc(0, yc, r, Math.PI / 2 - a, Math.PI / 2 + a, false);
  s.closePath();
  return s;
}
export function cabGeometry(): { sheets: THREE.BufferGeometry; roof: THREE.BufferGeometry; floor: THREE.BufferGeometry } {
  const { front, back, side, floor } = CAB;
  const bottom = 1.7;
  const windowIn = (z0: number, z1: number) => {
    const p = new THREE.Path();
    p.moveTo(z0, 2.78);
    p.lineTo(z0, 3.28);
    p.lineTo(z1, 3.28);
    p.lineTo(z1, 2.78);
    p.closePath();
    return p;
  };
  const sheet = new THREE.Shape();
  sheet.moveTo(front, bottom);
  sheet.lineTo(back, bottom);
  sheet.lineTo(back, 2.5);
  sheet.bezierCurveTo(back, 2.72, 7.12, 2.66, 7.12, 2.92);
  sheet.lineTo(7.12, CAB.roof);
  sheet.lineTo(front, CAB.roof);
  sheet.closePath();
  sheet.holes.push(windowIn(5.98, 6.44), windowIn(6.53, 6.99));
  const parts = [plateX(sheet, side - 0.012, side), plateX(sheet, -side, -side + 0.012)];
  // the front, fitted round the firebox, with a window on each side
  const face = plateZ(cabShape(0.0125, bottom), front, front + 0.012, 0, 30);
  const look = (s: number) => plateZ(polygon([[s * 1.24, 3.0], [s * 1.24, 3.38], [s * 0.98, 3.6], [s * 1.06, 3.02]].slice() as [number, number][]), front - 0.1, front + 0.1);
  parts.push(subtract(face, plateZ(shellShape(0.0005, 1.0), front - 0.2, front + 0.2, 0, 30), look(1), look(-1)));
  const roof = subtract(plateZ(cabShape(-0.012, CAB.roof - 0.02), front - 0.03, 7.36, 0, 36), plateZ(cabShape(0.0, 1.0), front - 0.2, 7.6, 0, 36));
  const boards = [block(-side + 0.013, side - 0.013, floor - 0.04, floor, FIREBOX.shell[1] + 0.03, back)];
  // the seats, let a hair into the floor: the driver's feet stand level with it
  for (const s of [1, -1]) boards.push(block(s > 0 ? 0.62 : -side + 0.013, s > 0 ? side - 0.013 : -0.62, floor - 0.001, floor + 0.44, 6.72, 7.16));
  return { sheets: merge(parts), roof, floor: merge(boards) };
}

/** Dials, handles and pipes on the back of the firebox. */
export const CAB_GAUGE = { x: 0, y: 3.5, z: FIREBOX.shell[1] + 0.13, r: 0.105 };
export const REVERSER = { x: 0.98, y: 2.72, z: 6.18 };
export const BRAKE_HANDLE = { x: 0.62, y: 2.78, z: 6.1 };
export function backheadGeometry(): { brass: THREE.BufferGeometry; steel: THREE.BufferGeometry; dial: THREE.BufferGeometry } {
  const z = FIREBOX.shell[1];
  const g = CAB_GAUGE;
  const ringOf = (x: number, y: number, r: number) =>
    latheZ(
      [
        [z + 0.04, 0],
        [z + 0.04, r + 0.012],
        [z + 0.105, r + 0.012],
        [z + 0.105, r],
        [z + 0.085, r],
        [z + 0.085, 0],
      ],
      36,
    ).translate(x, y, 0);
  const face = (x: number, y: number, r: number) => cylinder(r - 0.001, 0.004, 'z', 36).translate(x, y, z + 0.0875);
  const wheel = (x: number, y: number, r: number) => [new THREE.TorusGeometry(r, 0.009, 8, 22).translate(x, y, z + 0.16), cylinder(0.01, 0.15, 'z', 10).translate(x, y, z + 0.085), cylinder(0.005, 2 * r, 'x', 6).translate(x, y, z + 0.16), cylinder(0.005, 2 * r, 'y', 6).translate(x, y, z + 0.16)];
  return {
    brass: merge([ringOf(g.x, g.y, g.r), ringOf(-0.3, 3.62, 0.07), ringOf(0.3, 3.62, 0.07), block(-0.4, 0.4, 3.24, 3.33, z + 0.001, z + 0.07), ...wheel(-0.62, 3.12, 0.05), ...wheel(0.62, 3.12, 0.05), ...wheel(-0.3, 3.285, 0.045), ...wheel(0.0, 3.285, 0.045), ...wheel(-0.74, 2.86, 0.05)]),
    steel: merge([
      // reversing screw in its stand
      block(REVERSER.x - 0.05, REVERSER.x + 0.05, CAB.floor, REVERSER.y - 0.09, REVERSER.z - 0.1, REVERSER.z + 0.1),
      cylinder(0.055, 0.5, 'z', 20).translate(REVERSER.x, REVERSER.y, REVERSER.z),
      block(BRAKE_HANDLE.x - 0.05, BRAKE_HANDLE.x + 0.05, BRAKE_HANDLE.y - 0.1, BRAKE_HANDLE.y - 0.02, z + 0.01, BRAKE_HANDLE.z + 0.05),
      // its pipe ends inside the floor boards
      cylinder(0.02, 0.9, 'y', 12).translate(BRAKE_HANDLE.x, BRAKE_HANDLE.y - 0.49, BRAKE_HANDLE.z),
      // shelf over the fire hole, and the slides of its doors
      block(-0.34, 0.34, FIREBOX.door.y + 0.225, FIREBOX.door.y + 0.245, z, z + 0.16),
      block(-0.46, 0.46, FIREBOX.door.y - 0.2, FIREBOX.door.y - 0.175, z, z + 0.05),
      block(-0.46, 0.46, FIREBOX.door.y + 0.175, FIREBOX.door.y + 0.2, z, z + 0.05),
    ]),
    dial: merge([face(g.x, g.y, g.r), face(-0.3, 3.62, 0.07), face(0.3, 3.62, 0.07)]),
  };
}
/** One half of the sliding fire hole door. Origin at the middle of the hole, shut. */
export function fireDoorGeometry(s: number): THREE.BufferGeometry {
  const d = FIREBOX.door;
  const z = FIREBOX.shell[1];
  return merge([block(s > 0 ? 0.001 : -d.w / 2 - 0.012, s > 0 ? d.w / 2 + 0.012 : -0.001, d.y - 0.173, d.y + 0.173, z + 0.012, z + 0.032), block(s * 0.05 - 0.012, s * 0.05 + 0.012, d.y - 0.06, d.y + 0.06, z + 0.032, z + 0.07)]);
}
/** The driver's handles: regulator (origin on the rod), reversing wheel, brake, and the needle of the gauge. */
export const regulatorHandleGeometry = (): THREE.BufferGeometry => merge([cylinder(0.038, 0.06, 'z', 18), block(-0.62, 0.0, -0.018, 0.018, -0.008, 0.008), cylinder(0.02, 0.14, 'z', 12).translate(-0.6, 0, 0.06)]);
export function reverserHandleGeometry(): THREE.BufferGeometry {
  return merge([cylinder(0.03, 0.05, 'z', 16), block(-0.012, 0.012, -0.19, 0.19, -0.01, 0.01), cylinder(0.017, 0.12, 'z', 12).translate(0, 0.175, 0.06)]);
}
export const brakeLeverGeometry = (): THREE.BufferGeometry => merge([cylinder(0.026, 0.05, 'y', 14), block(-0.01, 0.01, -0.008, 0.008, 0, 0.24), cylinder(0.016, 0.08, 'y', 12).translate(0, 0.03, 0.23)]);
export const needleGeometry = (r: number): THREE.BufferGeometry => merge([block(-0.004, 0.004, -0.25 * r, 0.86 * r, 0, 0.003), cylinder(0.009, 0.006, 'z', 12)]);

// ───────────────────────────── feed water ─────────────────────────────

export const INJECTOR = { x: 1.06, y: 1.22, z: 6.3 };
/** The way of the feed water from an injector to its clack box. */
export const feedPath = (s: number): THREE.Vector3[] => {
  const { x, y, z } = INJECTOR;
// under the running board, and up through it to the clack box
  const under = BOARD.y - 0.055;
  return [v3(s * x, y, z - 0.16), v3(s * 1.14, y + 0.02, z - 0.4), v3(s * 1.225, 1.5, 5.66), v3(s * 1.228, 1.86, 5.42), v3(s * 1.228, under, 5.05), v3(s * 1.228, under, 4.0), v3(s * 1.0, under, 3.4), v3(s * 0.96, under, 2.0), v3(s * 0.96, under, -1.2), v3(s * 0.965, under + 0.05, -1.54), v3(s * clackX(), 2.35, CLACK.z), v3(s * clackX(), CLACK.y - 0.07, CLACK.z)];
};
/** Water from the plant's measuring tank to an injector. */
export const suctionPath = (s: number): THREE.Vector3[] => {
  const { x, y, z } = INJECTOR;
  return [v3(s * 1.45, -PIT + 0.12, 8.2), v3(s * 1.45, -PIT + 0.4, 7.7), v3(s * 1.3, 0.2, 7.0), v3(s * x, y - 0.12, z + 0.32), v3(s * x, y, z + 0.17)];
};
/** Live steam from the cab to the injector on the right; exhaust steam to the one on the left. */
export const injectorSteamPath = (s: number): THREE.Vector3[] => {
  const { x, y, z } = INJECTOR;
  if (s > 0) return [v3(0.62, 3.12, FIREBOX.shell[1] + 0.02), v3(0.8, 2.9, FIREBOX.shell[1] + 0.1), v3(1.12, 2.3, 6.02), v3(1.12, 1.7, 6.08), v3(x, y + 0.1, z)];
  return [v3(-0.5, 1.72, -4.05), v3(-0.56, 1.66, -3.6), v3(-0.575, 1.55, -2.9), v3(-0.575, 1.55, 3.0), v3(-0.6, 0.95, 3.7), v3(-0.72, 0.62, 4.1), v3(-1.0, 0.66, 4.6), v3(-1.06, 0.8, 5.6), v3(-x, y - 0.1, z)];
};
export function injectorsGeometry(): { bodies: THREE.BufferGeometry; pipes: THREE.BufferGeometry; steam: THREE.BufferGeometry } {
  const { x, y, z } = INJECTOR;
  const bodies: THREE.BufferGeometry[] = [];
  const pipes: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) {
    const k = s > 0 ? 1 : 1.35;
    bodies.push(
      latheZ(
        [
          [-0.17, 0],
          [-0.17, 0.045 * k],
          [-0.1, 0.05 * k],
          [-0.04, 0.034 * k],
          [0.05, 0.06 * k],
          [0.13, 0.062 * k],
          [0.17, 0.045 * k],
          [0.17, 0],
        ],
        24,
      ).translate(s * x, y, z),
      cylinder(0.022, 0.14, 'y', 12).translate(s * x, y - 0.1, z - 0.06),
    );
    pipes.push(sweepRod(feedPath(s), 0.026, 140, 12), sweepRod(suctionPath(s), 0.036, 44, 12));
  }
  return { bodies: merge(bodies), pipes: merge(pipes), steam: merge([sweepRod(injectorSteamPath(1), 0.022, 40, 10), sweepRod(injectorSteamPath(-1), 0.05, 90, 12)]) };
}

// ───────────────────────────── plates with names on them ─────────────────────────────

export const NAMEPLATE = { x: BOARD.x0 + 0.016, y: BOARD.y + 0.075, z: AXLES[1], w: 1.3, h: 0.13 };
export const CAB_NUMBER = { x: CAB.side + 0.0015, y: 2.2, z: 6.6, w: 1.1, h: 0.36 };

// ───────────────────────────── the testing plant ─────────────────────────────

export const ROLLER = { r: 0.7, x0: 0.66, x1: 0.86 };
/** One pair of rollers on its shaft, with lightening holes that show it turning. Origin on its axis. */
export function rollerGeometry(): THREE.BufferGeometry {
  const { r, x0, x1 } = ROLLER;
  const s = new THREE.Shape();
  s.absarc(0, 0, r, 0, Math.PI * 2, false);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const h = new THREE.Path();
    h.absarc(0.4 * Math.cos(a), 0.4 * Math.sin(a), 0.135, 0, Math.PI * 2, true);
    s.holes.push(h);
  }
  return merge([plateX(s, x0, x1, 0.006, 40), plateX(s, -x1, -x0, 0.006, 40), pinX(0.09, -2.15, 1.2, 0, 0, 28), boltCircle(8, 0.16, 0.018, 0.02, x1 + 0.008), boltCircle(8, 0.16, 0.018, 0.02, -x1 - 0.008)]);
}
/** The brakes on the rollers: hydraulic ones, that take the place of the train. */
export function plantBrakesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const z of AXLES) {
    const y = -ROLLER.r;
    parts.push(cylinder(0.62, 0.42, 'x', 48).translate(-1.84, y, z), cylinder(0.68, 0.05, 'x', 48).translate(-1.84, y, z), block(-2.06, -1.62, -PIT, y - 0.3, z - 0.4, z + 0.4), boltCircle(16, 0.55, 0.018, 0.03, -1.62).translate(0, y, z));
    parts.push(rodBetween(v3(-1.84, y + 0.6, z + 0.2), v3(-1.84, y + 0.6, z + 0.9), 0.03, 10));
  }
  return merge(parts);
}
/** Bearings of the rollers, girders with the rails for the wheels that do not drive, and the foundation. */
export function plantGeometry(): { bearings: THREE.BufferGeometry; girders: THREE.BufferGeometry; rails: THREE.BufferGeometry } {
  const bearings: THREE.BufferGeometry[] = [];
  const girders: THREE.BufferGeometry[] = [];
  const rails: THREE.BufferGeometry[] = [];
  const y = -ROLLER.r;
  const shape = (z: number) => polygon([[z - 0.34, -PIT + 0.05], [z + 0.34, -PIT + 0.05], [z + 0.15, y + 0.02], [z + 0.13, y + 0.13], [z - 0.13, y + 0.13], [z - 0.15, y + 0.02]]);
  for (const z of AXLES) for (const x of [1.02, -1.02]) bearings.push(plateX(shape(z), x - 0.09, x + 0.09, 0.008), eyeX(0.155, 0.0905, x - 0.11, x + 0.11, y, z));
  for (const s of [1, -1]) bearings.push(block(s * 1.02 - 0.16, s * 1.02 + 0.16, -PIT, -PIT + 0.05, -3.0, 3.0));
  for (const s of [1, -1]) {
    const x = s * 0.7525;
    for (const [z0, z1, legs] of [
      [-6.75, -3.0, [-6.45, -4.84, -3.3]],
      [3.0, 7.35, [3.3, 5.1, 7.05]],
    ] as [number, number, number[]][]) {
      rails.push(block(x - 0.035, x + 0.035, -0.045, 0, z0, z1), block(x - 0.009, x + 0.009, -0.13, -0.045, z0, z1), block(x - 0.07, x + 0.07, -0.152, -0.13, z0, z1));
      girders.push(block(x - 0.14, x + 0.14, -0.18, -0.152, z0, z1), block(x - 0.012, x + 0.012, -0.5, -0.18, z0, z1), block(x - 0.14, x + 0.14, -0.528, -0.5, z0, z1));
      for (const z of legs) girders.push(block(x - 0.1, x + 0.1, -PIT + 0.03, -0.528, z - 0.012, z + 0.012), block(x - 0.012, x + 0.012, -PIT + 0.03, -0.528, z - 0.1, z + 0.1), block(x - 0.18, x + 0.18, -PIT, -PIT + 0.03, z - 0.18, z + 0.18));
    }
  }
  for (const z of [-6.45, -4.84, -3.3, 3.3, 5.1, 7.05]) girders.push(block(-0.74, 0.74, -0.42, -0.36, z - 0.05, z + 0.05));
  return { bearings: merge(bearings), girders: merge(girders), rails: merge(rails) };
}

/** The post that holds the engine back, and the cell in its drawbar that weighs the pull. */
export function drawbarGeometry(): { bar: THREE.BufferGeometry; post: THREE.BufferGeometry; cell: THREE.BufferGeometry } {
  const { y, z, post } = DRAWBAR;
  const side = polygon([[post - 0.12, y + 0.22], [post + 0.16, y + 0.22], [post + 0.5, -PIT + 0.05], [post - 0.32, -PIT + 0.05]]);
  return {
    bar: merge([rodBetween(v3(0, y, z - 0.3), v3(0, y, post + 0.1), 0.04, 18), cylinder(0.05, 0.3, 'y', 18).translate(0, y, z - 0.1), cylinder(0.075, 0.08, 'z', 6).translate(0, y, post + 0.26)]),
    cell: merge([cylinder(0.17, 0.3, 'z', 36).translate(0, y, post - 0.42), cylinder(0.2, 0.04, 'z', 36).translate(0, y, post - 0.55), cylinder(0.2, 0.04, 'z', 36).translate(0, y, post - 0.29), cylinder(0.015, 0.24, 'y', 10).translate(0.0, y + 0.24, post - 0.42), cylinder(0.09, 0.05, 'x', 26).translate(0, y + 0.42, post - 0.42)]),
    post: merge([plateX(side, 0.2, 0.24), plateX(side, -0.24, -0.2), block(-0.2, 0.2, y - 0.2, y + 0.2, post + 0.1, post + 0.15), block(-0.5, 0.5, -PIT, -PIT + 0.05, post - 0.5, post + 0.7)]),
  };
}

/** The firing platform behind the cab: weighed coal instead of a tender. */
export const PLATFORM = { z0: 7.56, z1: 9.75, y: CAB.floor, w: 1.3 };
export function platformGeometry(): { deck: THREE.BufferGeometry; frame: THREE.BufferGeometry; bin: THREE.BufferGeometry; coal: THREE.BufferGeometry } {
  const { z0, z1, y, w } = PLATFORM;
  const frame: THREE.BufferGeometry[] = [];
  for (const x of [-w + 0.06, w - 0.06])
    for (const z of [z0 + 0.06, z1 - 0.06]) {
      frame.push(block(x - 0.05, x + 0.05, -PIT, y - 0.04, z - 0.05, z + 0.05));
      frame.push(cylinder(0.018, 1.0, 'y', 10).translate(x, y + 0.5, z));
    }
  for (const x of [-w + 0.06, w - 0.06]) frame.push(cylinder(0.018, z1 - z0 - 0.12, 'z', 10).translate(x, y + 1.0, (z0 + z1) / 2), cylinder(0.014, z1 - z0 - 0.12, 'z', 10).translate(x, y + 0.55, (z0 + z1) / 2), block(x - 0.03, x + 0.03, y - 0.16, y - 0.04, z0, z1));
  const b = { z0: 8.62, z1: 9.62, x: 0.85, h: 0.82 };
  const bin = [
    block(-b.x, b.x, y, y + 0.03, b.z0, b.z1),
    block(-b.x, -b.x + 0.03, y + 0.03, y + b.h, b.z0, b.z1),
    block(b.x - 0.03, b.x, y + 0.03, y + b.h, b.z0, b.z1),
    block(-b.x + 0.03, b.x - 0.03, y + 0.03, y + b.h, b.z1 - 0.03, b.z1),
    block(-b.x + 0.03, b.x - 0.03, y + 0.03, y + 0.3, b.z0, b.z0 + 0.03),
  ];
  // a heap of lumps
  let seed = 3;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const coal: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 330; i++) {
    const x = (rnd() * 2 - 1) * (b.x - 0.1);
    const u = rnd();
    const z = b.z0 + 0.09 + u * (b.z1 - b.z0 - 0.18);
    const top = 0.28 + 0.66 * Math.sqrt(u) - 0.25 * (x / b.x) ** 2;
    const r = 0.045 + 0.05 * rnd();
    coal.push(placed(new THREE.DodecahedronGeometry(r, 0), [x, y + 0.03 + Math.max(r, top - rnd() * 0.16), z], [rnd() * 6, rnd() * 6, rnd() * 6], [1, 0.75, 1.15]));
  }
  // the shovel, leaning on the bin
  bin.push(placed(cylinder(0.014, 0.9, 'y', 10), [0.56, y + 0.62, b.z0 - 0.1], [0.24, 0, 0]), placed(box(0.24, 0.3, 0.012), [0.56, y + 0.15, b.z0 - 0.21], [0.24, 0, 0]));
  return { deck: block(-w, w, y - 0.04, y, z0, z1), frame: merge(frame), bin: merge(bin), coal: merge(coal) };
}

/** Tank that measures the water put into the boiler. */
export const TANK = { x: -1.75, z: 8.9, r: 0.46, h: 2.1 };
export function tankGeometry(): { tank: THREE.BufferGeometry; pipes: THREE.BufferGeometry } {
  const t = TANK;
  const y0 = -PIT;
  return {
    tank: merge([cylinder(t.r, t.h, 'y', 44).translate(t.x, y0 + 0.2 + t.h / 2, t.z), cylinder(t.r + 0.02, 0.05, 'y', 44).translate(t.x, y0 + 0.22, t.z), cylinder(t.r + 0.02, 0.05, 'y', 44).translate(t.x, y0 + 0.18 + t.h, t.z), ...[0, 1, 2, 3].map((i) => block(-0.04, 0.04, 0, 0.2, -0.04, 0.04).translate(t.x + 0.33 * Math.cos(i * 1.571 + 0.78), y0, t.z + 0.33 * Math.sin(i * 1.571 + 0.78)))]),
    pipes: merge([sweepRod([v3(t.x, y0 + 0.32, t.z - t.r + 0.02), v3(t.x + 0.05, y0 + 0.14, t.z - t.r - 0.16), v3(-1.45, y0 + 0.12, 8.2)], 0.036, 20, 12), sweepRod([v3(-1.45, y0 + 0.1, 8.24), v3(-0.6, y0 + 0.08, 8.3), v3(0.6, y0 + 0.08, 8.3), v3(1.45, y0 + 0.12, 8.2)], 0.036, 24, 12)]),
  };
}

