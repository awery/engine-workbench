import * as THREE from 'three';
import { box, cylinder, latheX, merge, placed, signedVolume } from '../../../core/geom';
import { PROP_RADIUS } from '../params';
import { bladeTwist, chordFraction } from '../../shared/propeller';
import { NOSE } from './layout';

/**
 * Two-blade counterweight propeller (Hamilton Standard type): a steel hub
 * clamping the blade roots, a counterweight on a bracket at each blade's
 * shank, and the pitch-change cylinder in front. Oil pressure in the cylinder
 * turns the blades toward fine pitch; the counterweights, flung outward,
 * turn them back toward coarse.
 *
 * A blade is built along +Y with its leading edge toward -X, which is the way
 * it moves as the shaft turns (positive about +Z). Turning it about its own
 * axis (Y) changes the pitch; with no turn the 75 % station lies flat.
 */

export const HUB = { z0: NOSE.noseZ1 + 0.02, z1: 0.495, r: 0.078, cylinderR: 0.086, cylinderZ1: 0.6 };
export const BLADE_Z = 0.425;
/**
 * Chord relative to the standard planform, for the drawing. The simulation
 * widens its blades by a quarter to match the published thrust; drawn that
 * wide they look like paddles, and these blades were not.
 */
const CHORD_SCALE = 1.0;

/** Aerofoil outline (NACA four-digit, cambered), chord from x = 0 (leading edge) to 1. */
function aerofoil(thickness: number, n: number): [number, number][] {
  const m = 0.04;
  const p = 0.4;
  const camber = (x: number) => (x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * x - x * x));
  const thick = (x: number) => 5 * thickness * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const x = 0.5 * (1 + Math.cos((Math.PI * i) / n));
    pts.push([x, camber(x) + thick(x)]);
  }
  for (let i = 0; i < n; i++) {
    const x = 0.5 * (1 - Math.cos((Math.PI * i) / n));
    pts.push([x, camber(x) - thick(x)]);
  }
  return pts;
}

/** One blade between two radial fractions: a round shank in the hub, blending into the twisted aerofoil. */
export function bladeGeometry(from = 0.075, to = 1, stations = 40): THREE.BufferGeometry {
  const R = PROP_RADIUS;
  const half = 14;
  const ring = half * 2;
  const pos: number[] = [];
  const idx: number[] = [];
  const shank = 0.088;
  for (let s = 0; s <= stations; s++) {
    const xi = from + ((to - from) * s) / stations;
    const round = 1 - THREE.MathUtils.smoothstep(xi, 0.11, 0.25);
    const aero = chordFraction(Math.max(xi, 0.25)) * R * CHORD_SCALE * (xi > 0.25 ? chordFraction(xi) / chordFraction(0.25) : 1);
    const chord = THREE.MathUtils.lerp(aero, shank, round);
    const thickness = THREE.MathUtils.lerp(0.17 - 0.11 * xi, 0.98, round * round);
    const beta = bladeTwist(Math.max(xi, 0.16));
    const cb = Math.cos(beta);
    const sb = Math.sin(beta);
    const y = xi * R;
    for (const [xc, yc] of aerofoil(thickness, half)) {
      const u = (0.38 - 0.12 * round - xc) * chord;
      const w = (yc - 0.02 * (1 - round)) * chord;
      pos.push(-cb * u + sb * w, y, sb * u + cb * w);
    }
  }
  for (let s = 0; s < stations; s++) {
    for (let j = 0; j < ring; j++) {
      const a = s * ring + j;
      const b = s * ring + ((j + 1) % ring);
      const c = (s + 1) * ring + j;
      const d = (s + 1) * ring + ((j + 1) % ring);
      idx.push(a, b, c, b, d, c);
    }
  }
  const cap = (s: number, flip: boolean) => {
    const base = pos.length / 3;
    let cx = 0;
    let cz = 0;
    for (let j = 0; j < ring; j++) {
      cx += pos[(s * ring + j) * 3];
      cz += pos[(s * ring + j) * 3 + 2];
    }
    pos.push(cx / ring, pos[s * ring * 3 + 1], cz / ring);
    for (let j = 0; j < ring; j++) {
      const a = s * ring + j;
      const b = s * ring + ((j + 1) % ring);
      if (flip) idx.push(base, b, a);
      else idx.push(base, a, b);
    }
  };
  cap(0, false);
  cap(stations, true);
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

/** The hub: barrel on the shaft's splines, the two sockets the blades turn in, and the pitch-change cylinder in front. */
export function hubGeometry(): THREE.BufferGeometry {
  const h = HUB;
  const zc = BLADE_Z;
  const barrel = latheX(
    [
      [h.z0, 0.045],
      [h.z0, h.r - 0.01],
      [h.z0 + 0.012, h.r],
      [h.z1 - 0.012, h.r],
      [h.z1, h.r - 0.012],
      [h.z1, 0.045],
    ],
    48,
  ).rotateY(-Math.PI / 2);
  const parts: THREE.BufferGeometry[] = [barrel];
  for (const s of [1, -1]) {
    // the socket and its clamp ring
    parts.push(placed(cylinder(0.058, 0.07, 'y', 32), [0, s * (h.r + 0.02), zc]));
    parts.push(placed(cylinder(0.064, 0.014, 'y', 32), [0, s * (h.r + 0.05), zc]));
    // clamp bolts across the barrel
    for (const dz of [-0.05, 0.05]) parts.push(placed(cylinder(0.008, 0.03, 'x', 6), [0.0, s * (h.r + 0.012), zc + dz], [0, 0, 0]));
  }
  // the cylinder, with its dome nut
  const cyl = latheX(
    [
      [h.z1 - 0.002, 0],
      [h.z1 - 0.002, h.cylinderR],
      [h.cylinderZ1 - 0.018, h.cylinderR],
      [h.cylinderZ1 - 0.006, h.cylinderR - 0.02],
      [h.cylinderZ1, 0.03],
      [h.cylinderZ1 + 0.014, 0.022],
      [h.cylinderZ1 + 0.014, 0],
    ],
    48,
  ).rotateY(-Math.PI / 2);
  parts.push(cyl);
  return merge(parts);
}

/**
 * The counterweight bracket clamped to a blade's shank, in the blade's own
 * frame (blade along +Y, hub centre at the origin): an arm reaching forward
 * with a round weight on its end.
 */
export function counterweightGeometry(): THREE.BufferGeometry {
  const r = HUB.r + 0.075;
  return merge([
    placed(cylinder(0.05, 0.03, 'y', 24), [0, r, 0]),
    placed(box(0.034, 0.024, 0.075), [0, r, 0.06]),
    placed(cylinder(0.032, 0.085, 'y', 22), [0, r - 0.01, 0.105]),
  ]);
}

