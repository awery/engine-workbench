import * as THREE from 'three';
import { cylinder, hollow, latheX, merge, placed, sweepPipe, v3 } from '../../../core/geom';
import { EXHAUST, SIDE } from '../params';
import { AIRBOX, portPosition } from './induction';

/**
 * Exhaust system: four stacks into a crossflow muffler, the tailpipe, and the
 * shroud around the muffler that supplies hot air for carburettor heat.
 */

export const MUFFLER = { y: -0.35, z: -0.225, r: 0.056, half: 0.25 };
export const STACK = { outer: 0.0205, inner: 0.0187 };

/** Where each stack enters the muffler (x), front cylinders outboard. */
const ENTRY_X = [0.205, 0.205, 0.105, 0.105];

export function stackPath(cyl: number): THREE.Vector3[] {
  const s = SIDE[cyl];
  const port = portPosition(cyl, EXHAUST);
  const ex = s * ENTRY_X[cyl];
  const m = MUFFLER;
  const zEntry = m.z + 0.03;
  const yEntry = m.y + 0.04;
  const front = cyl < 2;
  return [
    v3(port.x, port.y - 0.001, port.z),
    v3(port.x, port.y - 0.07, port.z - 0.004),
    v3(port.x - s * 0.012, -0.27, port.z + (zEntry - port.z) * (front ? 0.32 : 0.45)),
    v3(ex + s * (front ? 0.055 : 0.1), yEntry + 0.05, port.z + (zEntry - port.z) * (front ? 0.72 : 0.82)),
    v3(ex + s * 0.004, yEntry + 0.018, zEntry + 0.03),
    v3(ex, yEntry - 0.012, zEntry - 0.004),
  ];
}

export function stackGeometry(cyl: number): THREE.BufferGeometry {
  const path = stackPath(cyl);
  const pipe = sweepPipe(path, STACK.outer, STACK.inner, 48, 18);
  const p = path[0];
  const flange = sweepPipe([v3(p.x, p.y - 0.007, p.z), v3(p.x, p.y + 0.0005, p.z)], 0.031, STACK.inner, 1, 20);
  return merge([pipe, flange]);
}

/** Position of the EGT probe on a stack, a hand's width below the flange. */
export function egtProbePosition(cyl: number): THREE.Vector3 {
  const p = stackPath(cyl)[0];
  return v3(p.x, p.y - 0.06, p.z);
}

export function egtProbeGeometry(cyl: number): THREE.BufferGeometry {
  const p = egtProbePosition(cyl);
  const s = SIDE[cyl];
  return merge([placed(cylinder(0.004, 0.03, 'x', 8), [p.x + s * 0.028, p.y, p.z]), placed(cylinder(0.0065, 0.008, 'x', 6), [p.x + s * 0.022, p.y, p.z])]);
}

/** Muffler body: a closed can with two perforated baffles inside. */
export function mufflerGeometry(): THREE.BufferGeometry {
  const { r, half } = MUFFLER;
  const outer = latheX(
    [
      [-half, 0],
      [-half, r - 0.016],
      [-half + 0.016, r],
      [half - 0.016, r],
      [half, r - 0.016],
      [half, 0],
    ],
    40,
  );
  const t = 0.0022;
  const inner = latheX(
    [
      [-half + t, 0],
      [-half + t, r - 0.016 - t * 0.4],
      [-half + 0.016, r - t],
      [half - 0.016, r - t],
      [half - t, r - 0.016 - t * 0.4],
      [half - t, 0],
    ],
    40,
  );
  const parts = [hollow(outer, inner)];
  // baffles: discs with a large off-centre hole, alternating sides, so the gas zigzags
  for (const [x, a] of [
    [-0.06, 0.5],
    [0.06, 3.6],
  ]) {
    const s = new THREE.Shape();
    s.absarc(0, 0, r - t * 0.5, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0.026 * Math.cos(a), 0.026 * Math.sin(a), 0.017, 0, Math.PI * 2, true);
    s.holes.push(hole);
    parts.push(new THREE.ExtrudeGeometry(s, { depth: 0.002, bevelEnabled: false, curveSegments: 24 }).rotateY(Math.PI / 2).translate(x, 0, 0));
  }
  return merge(parts).translate(0, MUFFLER.y, MUFFLER.z);
}

export function tailpipePath(): THREE.Vector3[] {
  const m = MUFFLER;
  return [v3(-0.02, m.y - 0.03, m.z - 0.01), v3(-0.02, m.y - 0.09, m.z - 0.02), v3(-0.02, m.y - 0.17, m.z - 0.055), v3(-0.02, m.y - 0.25, m.z - 0.12)];
}

export function tailpipeGeometry(): THREE.BufferGeometry {
  return sweepPipe(tailpipePath(), 0.026, 0.0242, 28, 20);
}

export const SHROUD = { x0: 0.035, x1: 0.165, r: 0.069 };

/** Sheet-metal jacket round part of the muffler. Air passing through it is heated for carburettor heat. */
export function heatShroudGeometry(): THREE.BufferGeometry {
  const { x0, x1, r } = SHROUD;
  const m = MUFFLER;
  const jacket = latheX(
    [
      [x0, m.r + 0.0004],
      [x0, r],
      [x1, r],
      [x1, m.r + 0.0004],
      [x1 - 0.004, m.r + 0.0004],
      [x1 - 0.004, r - 0.002],
      [x0 + 0.004, r - 0.002],
      [x0 + 0.004, m.r + 0.0004],
    ],
    36,
  ).translate(0, m.y, m.z);
  const p = hotAirPath();
  const stub = sweepPipe([p[0].clone().add(v3(0, -0.012, -0.012)), p[0].clone().add(v3(0, 0.008, 0.008))], 0.0245, 0.021, 1, 18);
  return merge([jacket, stub]);
}

/** Flexible duct carrying hot air from the shroud forward to the rear of the air box. */
export function hotAirPath(): THREE.Vector3[] {
  const m = MUFFLER;
  const start = v3(0.1, m.y + 0.052, m.z + 0.052);
  return [start, v3(0.1, m.y + 0.085, m.z + 0.085), v3(0.07, AIRBOX.hotY + 0.012, m.z + 0.125), v3(0.02, AIRBOX.hotY, AIRBOX.z0 - 0.045), v3(0, AIRBOX.hotY, AIRBOX.z0 - 0.02)];
}

/** Ribbed flexible ducting. */
export function hotAirDuctGeometry(): THREE.BufferGeometry {
  return sweepPipe(hotAirPath(), (t) => 0.0245 + 0.0014 * Math.sin(t * 60 * Math.PI), 0.021, 120, 16);
}
