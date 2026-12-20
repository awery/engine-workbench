import * as THREE from 'three';
import { cylinder, latheX, merge, placed, rodBetween, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import { EXHAUST_FLANGE, D0, cylAt, cylToEngine, toEngine } from './layout';

/**
 * The exhaust, in engine coordinates. Each bank has its own manifold: four
 * short pipes into one collector. Because the crankshaft is of the cross-plane
 * kind, the four cylinders of a bank do not fire at even intervals, so the
 * pulses arrive in the collector in a lopsided rhythm, which is the sound of
 * this kind of engine. From the collectors two separate pipes run to the rear,
 * each with its catalytic converter and silencer.
 */

export const HEADER = { primary: 0.019, primaryBore: 0.0168, collector: 0.031, collectorBore: 0.0278 };
/** Where each side's pipe runs under the stand. */
export const PIPE = { x: 0.3, y: -0.22, r: 0.03, bore: 0.027, catZ: [-0.66, -0.86] as [number, number], silencerZ: [-1.08, -1.4] as [number, number], end: -1.56 };

/** Centre line of a cylinder's primary pipe, from the port flange to the collector. */
export function primaryPath(cyl: number, into = 0): THREE.Vector3[] {
  const f = EXHAUST_FLANGE;
  const at = (dx: number, dy: number) => cylToEngine(cyl, v3(f.x + dx, f.y + dy, f.z));
  const start = at(0, 0);
  const c = collectorCentre(cyl & 1);
  const pts = [start, at(0, -0.03), at(-0.03, -0.066).add(v3(0, 0, -0.028)), v3(c.x, c.y, start.z - 0.075)];
  if (into > 0) pts.unshift(at(0, into));
  return pts;
}

/** The collector runs along the outside of its bank, below the ports. */
export function collectorCentre(bank: number): THREE.Vector3 {
  return toEngine(bank, v3(D0 - 0.06, -0.15, 0)).setZ(0);
}

/** Centre line of a bank's collector, from its closed front end to the joint with the pipe. */
export function collectorPath(bank: number): THREE.Vector3[] {
  const c = collectorCentre(bank);
  const s = Math.sign(c.x);
  const front = primaryPath(cylAt(bank, bank === 0 ? 0 : 3))[3].z + 0.045;
  return [v3(c.x, c.y, front), v3(c.x, c.y, -0.19), v3(c.x + s * 0.012, c.y - 0.05, -0.31), v3(s * PIPE.x, PIPE.y + 0.02, -0.46), v3(s * PIPE.x, PIPE.y, -0.58)];
}

/** One bank's exhaust manifold: four primaries and their collector, hollow all through. */
export function manifoldGeometry(bank: number): THREE.BufferGeometry {
  const cyls = [0, 1, 2, 3].map((k) => cylAt(bank, k));
  const path = collectorPath(bank);
  const outer = union(sweepRod(path, HEADER.collector, 60, 22), merge(cyls.map((i) => sweepRod(primaryPath(i), HEADER.primary, 26, 18))));
  // the bore of the collector stops short of its front end, which is closed, and runs out of the open rear end
  const dir = path[4].clone().sub(path[3]).normalize();
  const bore = sweepRod([path[0].clone().add(v3(0, 0, -0.004)), ...path.slice(1), path[4].clone().addScaledVector(dir, 0.004)], HEADER.collectorBore, 60, 20);
  const bores = merge(cyls.map((i) => sweepRod(primaryPath(i, 0.004), HEADER.primaryBore, 26, 16)));
  return subtract(outer, bore, bores);
}

/** The oxygen sensor screwed into a collector, just before the joint. */
export function lambdaSensorPosition(bank: number): { base: THREE.Vector3; tip: THREE.Vector3 } {
  const p = collectorPath(bank);
  const s = Math.sign(p[0].x);
  const base = v3(p[1].x, p[1].y, -0.14);
  return { base: base.clone().add(v3(s * 0.01, 0.022, 0)), tip: base.clone().add(v3(s * 0.035, 0.078, 0)) };
}

export function lambdaSensorGeometry(bank: number): THREE.BufferGeometry {
  const { base, tip } = lambdaSensorPosition(bank);
  const dir = tip.clone().sub(base).normalize();
  const mid = base.clone().addScaledVector(dir, 0.024);
  return merge([rodBetween(base, mid, 0.009, 6), rodBetween(mid, tip, 0.0055, 10)]);
}

/** Centre line of one side's pipe from the collector joint to the open end. */
export function pipePath(bank: number): THREE.Vector3[] {
  const s = bank === 0 ? 1 : -1;
  return [v3(s * PIPE.x, PIPE.y, -0.58), v3(s * PIPE.x, PIPE.y, -1.0), v3(s * PIPE.x, PIPE.y, PIPE.end)];
}

function shell(z0: number, z1: number, radius: number, neck: number): THREE.BufferGeometry {
  // a can round the pipe, with cones at both ends
  const t = 0.002;
  return latheX(
    [
      [z0, neck],
      [z0 + 0.03, radius],
      [z1 - 0.03, radius],
      [z1, neck],
      [z1 - 0.003, neck - t],
      [z1 - 0.031, radius - t],
      [z0 + 0.031, radius - t],
      [z0 + 0.003, neck - t],
    ],
    32,
  ).rotateY(-Math.PI / 2);
}

/** One side's pipe to the rear, with its catalytic converter and its silencer. */
export function pipeGeometry(bank: number): { pipe: THREE.BufferGeometry; converter: THREE.BufferGeometry; brick: THREE.BufferGeometry; silencer: THREE.BufferGeometry } {
  const s = bank === 0 ? 1 : -1;
  const x = s * PIPE.x;
  const y = PIPE.y;
  const seg = (front: number, rear: number) => sweepPipe([v3(x, y, front), v3(x, y, rear)], PIPE.r, PIPE.bore, 1, 24);
  // front and rear ends of the two cans
  const [cf, cr] = PIPE.catZ;
  const [sf, sr] = PIPE.silencerZ;
  const flange = placed(cylinder(PIPE.r + 0.012, 0.008, 'z', 12), [x, y, -0.584]);
  const pipe = merge([seg(-0.58, cf - 0.004), seg(cr + 0.004, sf - 0.004), seg(sr + 0.004, PIPE.end), subtract(flange, placed(cylinder(PIPE.bore, 0.02, 'z', 16), [x, y, -0.584]))]);
  const converter = shell(cr, cf, 0.062, PIPE.r).translate(x, y, 0);
  // the ceramic honeycomb inside the converter
  const brick = placed(cylinder(0.059, cf - cr - 0.075, 'z', 28), [x, y, (cf + cr) / 2]);
  const silencer = shell(sr, sf, 0.085, PIPE.r).translate(x, y, 0);
  return { pipe, converter, brick, silencer };
}
