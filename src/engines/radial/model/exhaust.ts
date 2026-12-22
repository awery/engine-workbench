import * as THREE from 'three';
import { latheX, merge, signedVolume, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import { EXHAUST, N_CYL } from '../params';
import { PORT, cylQuaternion, cylToEngine, polar, portPath } from './layout';
import { AIRBOX } from './rear';

/**
 * Exhaust: a short stack from each port forward into a collector ring in
 * front of the cylinders, which grows from the top to the bottom, where the
 * tail pipe leaves. A muff round the tail pipe heats air for the carburettor.
 */

export const COLLECTOR = { r: 0.36, z: 0.245, top: 0.026, bottom: 0.046, wall: 0.0025 };

const STACK = { outer: PORT.exhaustR + 0.0025, inner: PORT.exhaustR };

/** Tube radius of the collector ring at polar angle a (0 at the top). */
function collectorRadius(a: number): number {
  const t = Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) / Math.PI;
  return COLLECTOR.top + (COLLECTOR.bottom - COLLECTOR.top) * Math.pow(t, 0.85);
}

/**
 * A closed ring of round section about the Z axis, its section's radius
 * varying round the ring: watertight, so it can take part in booleans.
 */
function ringTube(R: number, z: number, rad: (a: number) => number, segments = 120, radial = 18): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const rho = rad(a);
    for (let j = 0; j < radial; j++) {
      const psi = (j / radial) * Math.PI * 2;
      const p = polar(a, R + rho * Math.cos(psi), z + rho * Math.sin(psi));
      pos.push(p.x, p.y, p.z);
    }
  }
  for (let i = 0; i < segments; i++) {
    const i1 = (i + 1) % segments;
    for (let j = 0; j < radial; j++) {
      const j1 = (j + 1) % radial;
      const a = i * radial + j;
      const b = i * radial + j1;
      const c = i1 * radial + j;
      const d = i1 * radial + j1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  if (signedVolume(g) < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
    g.setIndex(idx);
  }
  g.computeVertexNormals();
  return g;
}

/** Centre line of a stack in the cylinder frame, from the port flange into the collector ring. */
export function stackLocal(): THREE.Vector3[] {
  const port = portPath(EXHAUST);
  const f = port[port.length - 1];
  const d = f.clone().sub(port[port.length - 2]).normalize();
  return [f.clone().addScaledVector(d, 0.008), f.clone().addScaledVector(d, 0.035), v3(0.392, 0, 0.204), v3(0.372, 0, 0.228), v3(COLLECTOR.r, 0, COLLECTOR.z)];
}

export function stackPath(k: number): THREE.Vector3[] {
  return stackLocal().map((p) => cylToEngine(k, p));
}

/** The outlet stub under the ring, down to the slip joint with the tail pipe. */
const OUTLET = [v3(0, -COLLECTOR.r, COLLECTOR.z), v3(0, -COLLECTOR.r - 0.05, COLLECTOR.z + 0.002), v3(0, -0.452, COLLECTOR.z + 0.004)];

/** The collector ring with its nine stacks and the outlet stub, as one welded piece. */
export function collectorGeometry(): THREE.BufferGeometry {
  const c = COLLECTOR;
  const stack = stackLocal();
  const outer: THREE.BufferGeometry[] = [];
  const bores: THREE.BufferGeometry[] = [];
  for (let k = 0; k < N_CYL; k++) {
    const q = cylQuaternion(k);
    outer.push(sweepRod(stack, STACK.outer, 30, 18).applyQuaternion(q));
    const start = stack[0].clone().addScaledVector(stack[0].clone().sub(stack[1]).normalize(), 0.01);
    bores.push(sweepRod([start, ...stack], STACK.inner, 30, 16).applyQuaternion(q));
  }
  outer.push(sweepRod(OUTLET, c.bottom, 12, 24));
  bores.push(sweepRod([OUTLET[0].clone().add(v3(0, 0.01, 0)), ...OUTLET.slice(1), OUTLET[2].clone().add(v3(0, -0.01, 0))], c.bottom - c.wall, 12, 22));
  const ring = ringTube(c.r, c.z, collectorRadius);
  const inside = ringTube(c.r, c.z, (a) => collectorRadius(a) - c.wall);
  return subtract(union(ring, merge(outer)), inside, merge(bores));
}

export const TAIL = { outer: COLLECTOR.bottom + 0.004, inner: COLLECTOR.bottom - 0.0005 };

/** Centre line of the tail pipe: down under the lowest cylinders and back under the engine. */
export function tailpipePath(): THREE.Vector3[] {
  const z = COLLECTOR.z + 0.004;
  return [v3(0, -0.452, z), v3(0, -0.55, z + 0.002), v3(0, -0.66, 0.2), v3(0, -0.715, 0.07), v3(0, -0.73, -0.1), v3(0, -0.735, -0.3), v3(-0.035, -0.758, -0.42), v3(-0.09, -0.82, -0.5)];
}

export function tailpipeGeometry(): THREE.BufferGeometry {
  return sweepPipe(tailpipePath(), TAIL.outer, TAIL.inner, 60, 24);
}

/** The heat muff round the tail pipe: a shell open at the front, from which the hot air duct rises to the air box. */
export const MUFF = { y: -0.733, z0: -0.14, z1: -0.31, r: 0.07, t: 0.0025 };

export function muffGeometry(): THREE.BufferGeometry {
  const m = MUFF;
  // shell, open at the front for the cold air, closed round the pipe at the back
  const shell = latheX(
    [
      [m.z1, TAIL.outer + 0.0005],
      [m.z1, m.r],
      [m.z0, m.r],
      [m.z0, m.r - m.t],
      [m.z1 + m.t, m.r - m.t],
      [m.z1 + m.t, TAIL.outer + 0.0005],
    ],
    40,
  )
    .rotateY(-Math.PI / 2)
    .translate(0, m.y, 0);
  const duct = sweepPipe(hotDuctPath(), 0.029, 0.0265, 16, 20);
  return merge([shell, duct]);
}

/** The duct from the top of the muff up to the hole in the air box's floor. */
export function hotDuctPath(): THREE.Vector3[] {
  return [v3(0, MUFF.y + MUFF.r - 0.004, AIRBOX.hotZ), v3(0, -0.56, AIRBOX.hotZ), v3(0, AIRBOX.y1 - 0.004, AIRBOX.hotZ)];
}

/** Engine coordinates of the end of a stack in cylinder k (for labels and flows). */
export function stackMid(k: number): THREE.Vector3 {
  return cylToEngine(k, stackLocal()[2]);
}
