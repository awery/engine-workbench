import * as THREE from 'three';
import { type V3, box, boltCircle, crisp, cylinder, latheX, merge, placed, rodBetween, sweepRod, v3 } from '../../../core/geom';
import { TAU } from '../../../core/mathx';
import * as l from './layout';

/** The testing plant: rollers in place of the track, the wire overhead, and the post that keeps the car where it is. */

const R = l.ROLLER;
const AXIS = -R.r;

/** One pair of rollers on its shaft, with holes that show it turning. Origin on its axis. */
export function rollerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [latheX([[-1.75, 0], [-1.75, 0.075], [1.75, 0.075], [1.75, 0]], 24)];
  for (const s of [1, -1]) {
    const rim = latheX(
      (
        [
          [R.x0, 0.55],
          [R.x0, R.r - 0.006],
          [R.x0 + 0.012, R.r],
          [R.x1 - 0.012, R.r],
          [R.x1, R.r - 0.006],
          [R.x1, 0.55],
        ] as [number, number][]
      ).map(([x, r]) => [s * x, r]),
      80,
    );
    parts.push(rim, latheX([[s * (R.x0 - 0.03), 0.076], [s * (R.x0 - 0.03), 0.15], [s * (R.x1 + 0.03), 0.15], [s * (R.x1 + 0.03), 0.076]], 32));
    const mid = s * ((R.x0 + R.x1) / 2);
    for (let k = 0; k < 6; k++) parts.push(box(0.05, 0.405, 0.13).translate(mid, 0.35, 0).rotateX((k / 6) * TAU));
  }
  return crisp(merge(parts), 0.5);
}

/** Bearings, the machines that brake the rollers, and the foundation. */
export function plantGeometry(): { iron: THREE.BufferGeometry; machines: THREE.BufferGeometry } {
  const iron: THREE.BufferGeometry[] = [l.block(-2.3, 2.3, -l.PIT, -l.PIT + 0.12, -10.2, 12.1)];
  const machines: THREE.BufferGeometry[] = [];
  for (const { z } of l.AXLES) {
    for (const s of [1, -1]) {
      iron.push(l.block(Math.min(s * 1.12, s * 1.36), Math.max(s * 1.12, s * 1.36), -l.PIT + 0.12, AXIS - 0.14, z - 0.26, z + 0.26));
      iron.push(cylinder(0.15, 0.2, 'x', 28).translate(s * 1.24, AXIS, z));
    }
    // a generator on the left end of each shaft takes the power the wheels give
    machines.push(latheX([[-2.2, 0], [-2.2, 0.28], [-2.14, 0.36], [-1.72, 0.36], [-1.66, 0.28], [-1.66, 0.09], [-1.6, 0.09], [-1.6, 0]], 40).translate(0, AXIS, z));
    machines.push(l.block(-2.16, -1.7, -l.PIT + 0.12, AXIS - 0.3, z - 0.3, z + 0.3));
  }
  // low walls that the floor beside the train rests on
  for (const s of [1, -1]) iron.push(l.block(Math.min(s * 2.2, s * 2.3), Math.max(s * 2.2, s * 2.3), -l.PIT + 0.12, -l.PIT + 0.4, -10.2, 12.1));
  // the post, on the middle line behind the car
  const p = l.DRAWBAR;
  iron.push(l.block(-0.28, 0.28, -l.PIT + 0.12, p.y + 0.24, p.post, p.post + 0.24));
  iron.push(l.plateX(l.polygon([[p.post + 0.23, -l.PIT + 0.12], [p.post + 0.46, -l.PIT + 0.12], [p.post + 0.23, p.y + 0.1]]), -0.05, 0.05));
  return { iron: merge(iron), machines: merge(machines) };
}
/** Bar with a measuring cell between the car and the post. */
export function drawbarGeometry(): THREE.BufferGeometry {
  const p = l.DRAWBAR;
  return merge([
    rodBetween(v3(0, p.y, l.BACK - 0.02), v3(0, p.y, p.post + 0.02), 0.045, 18),
    l.latheZ([[-0.2, 0], [-0.2, 0.09], [-0.15, 0.11], [0.15, 0.11], [0.2, 0.09], [0.2, 0]], 28).translate(0, p.y, (l.BACK + p.post) / 2),
    boltCircle(8, 0.15, 0.018, 0.04, 0).rotateY(Math.PI / 2).translate(0, p.y, p.post - 0.02),
    cylinder(0.2, 0.05, 'z', 28).translate(0, p.y, p.post - 0.025),
  ]);
}

/** Masts on the left, with their arms and the wire: a contact wire, and a rope above it that carries it. */
const SPAN: [number, number] = [-9.6, 11];
export const MASTS = [-4.4, 8.6];
export function catenaryGeometry(): { wire: THREE.BufferGeometry; masts: THREE.BufferGeometry; insulators: THREE.BufferGeometry } {
  const [a, b] = SPAN;
  const y = l.WIRE_Y;
  const sag = (z: number) => {
    const [m0, m1] = MASTS;
    const t = (z - m0) / (m1 - m0);
    return y + 0.62 + 0.5 * (2 * t - 1) ** 2;
  };
  const rope: V3[] = [];
  for (let k = 0; k <= 24; k++) {
    const z = a + ((b - a) * k) / 24;
    rope.push(v3(0, Math.min(y + 1.35, sag(z)), z));
  }
  const wire: THREE.BufferGeometry[] = [rodBetween(v3(0, y + 0.011, a), v3(0, y + 0.011, b), 0.011, 10), sweepRod(rope, 0.009, 60, 6)];
  for (let z = a + 0.8; z < b; z += 1.55) wire.push(rodBetween(v3(0, y + 0.012, z), v3(0, Math.min(y + 1.35, sag(z)), z), 0.004, 5));
  const masts: THREE.BufferGeometry[] = [];
  const insulators: THREE.BufferGeometry[] = [];
  const mx = -2.45;
  for (const z of MASTS) {
    masts.push(l.block(mx - 0.09, mx + 0.09, -l.PIT + 0.12, y + 1.75, z - 0.012, z + 0.012));
    for (const e of [-0.1, 0.1]) masts.push(l.block(mx - 0.09, mx + 0.09, -l.PIT + 0.12, y + 1.75, z + e - 0.012, z + e + 0.012));
    const top = y + 1.12;
    masts.push(rodBetween(v3(mx + 0.5, top + 0.28, z), v3(0.05, top, z), 0.024, 12));
    masts.push(rodBetween(v3(mx + 0.5, y + 0.25, z), v3(0, top - 0.03, z), 0.024, 12));
    masts.push(rodBetween(v3(-1.35, y + 0.46, z), v3(-0.1, y + 0.05, z), 0.014, 10));
    for (const h of [top + 0.28, y + 0.25]) {
      const g: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 6; k++) g.push(latheX([[0.03 + k * 0.06, 0], [0.03 + k * 0.06, 0.06], [0.05 + k * 0.06, 0.06], [0.07 + k * 0.06, 0.028], [0.07 + k * 0.06, 0]], 20));
      insulators.push(merge(g).translate(mx + 0.09, h, z));
    }
  }
  return { wire: merge(wire), masts: merge(masts), insulators: merge(insulators) };
}

/** A strip of platform beside the nose for somebody to stand on. */
export const PLATFORM = { x: 2.25, y: 0.0, z: -12.9 };
export function platformGeometry(): THREE.BufferGeometry {
  const { x, y, z } = PLATFORM;
  return merge([l.block(x - 0.45, x + 0.5, y - 0.07, y, z - 0.6, z + 0.6), ...[-0.38, 0.43].flatMap((dx) => [-0.5, 0.5].map((dz) => l.block(x + dx - 0.04, x + dx + 0.04, -l.PIT, y - 0.07, z + dz - 0.04, z + dz + 0.04))), placed(box(0.05, 0.05, 1.2), [x + 0.02, y - 0.6, z])]);
}
