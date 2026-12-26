import * as THREE from 'three';
import { extrude, latheX, merge } from '../../core/geom';

/**
 * Solids given by their corners and profiles, for machines drawn in metres
 * with their long axis along z: plates, blocks, pins, eyes and rods.
 */

/** Solid of revolution about an axis along z; profile as [z, radius]. */
export const latheZ = (profile: [number, number][], segments = 48): THREE.BufferGeometry => latheX(profile, segments).rotateY(-Math.PI / 2);

/** Solid of revolution about an upright axis; profile as [y, radius]. */
export const latheY = (profile: [number, number][], segments = 48): THREE.BufferGeometry => latheX(profile, segments).rotateZ(Math.PI / 2);

/** A plate standing along z: its shape drawn as (z, y), its thickness from x0 to x1. */
export const plateX = (shape: THREE.Shape, x0: number, x1: number, bevel = 0, curve = 16): THREE.BufferGeometry =>
  extrude(shape, x1 - x0, bevel, curve)
    .rotateY(-Math.PI / 2)
    .translate(x1, 0, 0);

/** A plate standing across it, along x: its shape drawn as (x, y), its thickness from z0 to z1. */
export const plateZ = (shape: THREE.Shape, z0: number, z1: number, bevel = 0, curve = 24): THREE.BufferGeometry => extrude(shape, z1 - z0, bevel, curve).translate(0, 0, z0);

/** A level plate: its shape drawn as (x, -z), its thickness from y0 to y1. */
export const plateY = (shape: THREE.Shape, y0: number, y1: number, bevel = 0): THREE.BufferGeometry =>
  extrude(shape, y1 - y0, bevel)
    .rotateX(-Math.PI / 2)
    .translate(0, y0, 0);

/** A closed outline through some points. It always runs anticlockwise: only then does extruding turn the walls of its holes the right way round. */
export function polygon(points: [number, number][]): THREE.Shape {
  const s = new THREE.Shape();
  let area = 0;
  points.forEach(([a, b], i) => {
    const [c, d] = points[(i + 1) % points.length];
    area += a * d - c * b;
  });
  const round = area < 0 ? [...points].reverse() : points;
  round.forEach(([a, b], i) => (i ? s.lineTo(a, b) : s.moveTo(a, b)));
  s.closePath();
  return s;
}

/** A box given by its corners. */
export const block = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): THREE.BufferGeometry =>
  new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);

/** A short shaft across it, along x. */
export const pinX = (r: number, x0: number, x1: number, y = 0, z = 0, radial = 20): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(r, r, x1 - x0, radial).rotateZ(Math.PI / 2).translate((x0 + x1) / 2, y, z);

/** A ring across it, along x: a bearing bush or the eye of a rod. */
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

/** A pulley with a plain rim, centred on the origin, turning about Z. */
export function pulleyZ(radius: number, width: number, bore: number): THREE.BufferGeometry {
  const h = width / 2;
  return latheZ([
    [-h, bore],
    [-h, radius + 0.002],
    [-h + 0.002, radius],
    [h - 0.002, radius],
    [h, radius + 0.002],
    [h, bore],
  ]);
}
