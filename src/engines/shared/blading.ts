import * as THREE from 'three';
import { cylinder, latheX, merge, v3 } from '../../core/geom';

/**
 * What every gas turbine is built from: solids of revolution about the engine
 * axis, rings of blades, and the bearings the rotors turn in.
 *
 * The engines that use this lie along Z with the shaft on the Z axis and Y up.
 * Dimensions are in metres.
 */

const TAU = Math.PI * 2;

/** Solid of revolution about the engine axis. Profile points are [z, radius]. */
export const latheZ = (profile: [number, number][], segments = 72): THREE.BufferGeometry => latheX(profile, segments).rotateY(-Math.PI / 2);

/** A point at radius `r` and angle `a` (from +X toward +Y) in the plane z. */
export const polar = (r: number, a: number, z: number): THREE.Vector3 => v3(r * Math.cos(a), r * Math.sin(a), z);

export interface RowSpec {
  count: number;
  /** axial position of mid-chord */
  z: number;
  rInner: number;
  rOuter: number;
  /** chord at the inner and outer end */
  chord: [number, number];
  /** greatest thickness as a fraction of the chord */
  thickness: number;
  /** camber as a fraction of the chord; the sign gives the side the blade bows toward */
  camber: number;
  /** angle of the chord to the axis at the inner and outer end, rad; positive leans the trailing edge against the rotation */
  stagger: [number, number];
  phase?: number;
  /** spanwise sections (default 4); long, strongly twisted blades want more */
  sections?: number;
}

const CHORD_STATIONS = [0.1, 0.32, 0.62, 0.86];

/** One blade standing on the +X axis: a twisted, tapered aerofoil, closed at both ends. */
export function bladeGeometry(s: RowSpec): THREE.BufferGeometry {
  const J = Math.max(2, s.sections ?? 4);
  const m = CHORD_STATIONS.length + 1;
  const P = 2 * m;
  const pos: number[] = [];
  const section = (f: number) => {
    const r = s.rInner + (s.rOuter - s.rInner) * f;
    const chord = s.chord[0] + (s.chord[1] - s.chord[0]) * f;
    const st = s.stagger[0] + (s.stagger[1] - s.stagger[0]) * f;
    const dz = -Math.cos(st);
    const dt = -Math.sin(st);
    const nz = -Math.sin(st);
    const nt = Math.cos(st);
    const pt = (x: number, side: number) => {
      const c = (x - 0.5) * chord;
      const y = s.camber * chord * 4 * x * (1 - x) + side * 1.15 * s.thickness * chord * Math.sqrt(x) * (1 - x);
      pos.push(r, c * dt + y * nt, s.z + c * dz + y * nz);
    };
    pt(0, 0);
    for (const x of CHORD_STATIONS) pt(x, 1);
    pt(1, 0);
    for (let k = CHORD_STATIONS.length - 1; k >= 0; k--) pt(CHORD_STATIONS[k], -1);
  };
  for (let j = 0; j < J; j++) section(j / (J - 1));
  // the end faces get their own corners, so the edge stays crisp
  section(0);
  section(1);
  const idx: number[] = [];
  for (let j = 0; j < J - 1; j++) {
    for (let k = 0; k < P; k++) {
      const a = j * P + k;
      const b = j * P + ((k + 1) % P);
      const c = (j + 1) * P + k;
      const d = (j + 1) * P + ((k + 1) % P);
      idx.push(a, c, b, b, c, d);
    }
  }
  const cap = (base: number, outer: boolean) => {
    const tri = (a: number, b: number, c: number) => (outer ? idx.push(base + a, base + c, base + b) : idx.push(base + a, base + b, base + c));
    tri(0, 1, P - 1);
    for (let i = 1; i <= m - 2; i++) {
      tri(i, i + 1, P - i - 1);
      tri(i, P - i - 1, P - i);
    }
    tri(m - 1, m, m + 1);
  };
  cap(J * P, false);
  cap(J * P + P, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A full ring of blades. */
export function bladeRow(s: RowSpec): THREE.BufferGeometry {
  const one = bladeGeometry(s);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < s.count; i++) parts.push(one.clone().rotateZ((s.phase ?? 0) + (i / s.count) * TAU));
  return merge(parts);
}

/** Struts: thick, symmetrical aerofoils that carry a bearing or a casing across the gas path. */
export const strut = (z: number, rInner: number, rOuter: number, chord: number, thickness: number, count: number, phase = 0): RowSpec => ({
  count,
  z,
  rInner,
  rOuter,
  chord: [chord, chord],
  thickness,
  camber: 0,
  stagger: [0, 0],
  phase,
});

export interface BearingSpec {
  z: number;
  rShaft: number;
  rHousing: number;
  width: number;
  elements: number;
  balls: boolean;
}

/** A rolling bearing: the inner race and the balls or rollers turn with the shaft, the outer race sits in its housing. */
export function bearingGeometry(b: BearingSpec): { inner: THREE.BufferGeometry; outer: THREE.BufferGeometry; elements: THREE.BufferGeometry } {
  const race = (b.rHousing - b.rShaft) * 0.27;
  const w = b.width / 2;
  const pitch = (b.rShaft + b.rHousing) / 2;
  const re = (b.rHousing - b.rShaft) / 2 - race * 0.82;
  const ring = (r0: number, r1: number) =>
    latheZ(
      [
        [b.z - w, r0],
        [b.z + w, r0],
        [b.z + w, r1],
        [b.z - w, r1],
      ],
      40,
    );
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < b.elements; i++) {
    const a = (i / b.elements) * TAU;
    const g = b.balls ? new THREE.SphereGeometry(re, 12, 8) : cylinder(re, b.width * 0.8, 'z', 12);
    parts.push(g.translate(pitch * Math.cos(a), pitch * Math.sin(a), b.z));
  }
  return { inner: ring(b.rShaft, b.rShaft + race), outer: ring(b.rHousing - race, b.rHousing), elements: merge(parts) };
}

/** Radius of a wall given as [z, r] points running from front (+z) to back, at z. Flat beyond either end. */
export function wallRadius(wall: [number, number][], z: number): number {
  if (z >= wall[0][0]) return wall[0][1];
  for (let i = 1; i < wall.length; i++) {
    if (z >= wall[i][0]) {
      const [z0, r0] = wall[i - 1];
      const [z1, r1] = wall[i];
      return z0 === z1 ? r1 : r0 + ((r1 - r0) * (z - z0)) / (z1 - z0);
    }
  }
  return wall[wall.length - 1][1];
}
