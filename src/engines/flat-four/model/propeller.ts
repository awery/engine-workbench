import * as THREE from 'three';
import { cylinder, latheX, merge, placed, signedVolume } from '../../../core/geom';
import { PROP_RADIUS } from '../params';
import { bladeTwist, chordFraction } from '../propeller';
import { CRANK } from './crank';

/**
 * Constant-speed propeller: hub, spinner and two twisted blades.
 * The blade is built along +Y with its leading edge toward -X, which is the
 * direction it moves when the shaft turns clockwise as seen from behind.
 * Turning the blade about its own (Y) axis changes the pitch.
 */

export const HUB = { z0: CRANK.flangeZ + 0.006, z1: 0.4, radius: 0.07, spinnerBase: 0.118, spinnerEnd: 0.62 };

/** Aerofoil outline (NACA four-digit, cambered), chord from x = 0 (leading edge) to 1. */
function aerofoil(thickness: number, n: number): [number, number][] {
  const m = 0.04;
  const p = 0.4;
  const camber = (x: number) => (x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * x - x * x));
  const thick = (x: number) => 5 * thickness * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const pts: [number, number][] = [];
  // upper surface from trailing edge to leading edge, then lower surface back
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

/**
 * One blade between two radial fractions. With no pitch applied the 75 %
 * station lies flat in the plane of rotation.
 */
export function bladeGeometry(from = 0.1, to = 1, stations = 34): THREE.BufferGeometry {
  const half = 14;
  const ring = half * 2;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s <= stations; s++) {
    const xi = from + ((to - from) * s) / stations;
    // near the hub the blade becomes a round shank
    const round = 1 - THREE.MathUtils.smoothstep(xi, 0.12, 0.3);
    const chord = THREE.MathUtils.lerp(chordFraction(Math.max(xi, 0.3)) * PROP_RADIUS, 0.075, round) * (xi > 0.3 ? chordFraction(xi) / chordFraction(Math.max(xi, 0.3)) : 1);
    const thickness = THREE.MathUtils.lerp(0.19 - 0.12 * xi, 0.9, round * round);
    const beta = bladeTwist(Math.max(xi, 0.16));
    const cb = Math.cos(beta);
    const sb = Math.sin(beta);
    const y = xi * PROP_RADIUS;
    for (const [xc, yc] of aerofoil(thickness, half)) {
      const u = (0.36 - xc) * chord; // along the chord, toward the leading edge
      const w = (yc - 0.02 * (1 - round)) * chord; // toward the cambered (forward) face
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
  // close both ends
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

/** Hub that clamps the blade roots and bolts to the crankshaft flange. */
export function hubGeometry(): THREE.BufferGeometry {
  const h = HUB;
  const zc = (h.z0 + h.z1) / 2;
  const parts: THREE.BufferGeometry[] = [placed(cylinder(h.radius, h.z1 - h.z0, 'z', 32), [0, 0, zc])];
  for (const s of [1, -1]) {
    // sockets the blades turn in
    parts.push(placed(cylinder(0.046, 0.05, 'y', 28), [0, s * 0.082, zc]));
    parts.push(placed(cylinder(0.05, 0.012, 'y', 28), [0, s * 0.104, zc]));
  }
  // pitch-change cylinder on the front
  parts.push(placed(cylinder(0.04, 0.05, 'z', 24), [0, 0, h.z1 + 0.025]));
  return merge(parts);
}

/** Position of the blade axis along the shaft. */
export const BLADE_Z = (HUB.z0 + HUB.z1) / 2;

export function spinnerGeometry(): THREE.BufferGeometry {
  const h = HUB;
  const z0 = h.z0 - 0.004;
  const len = h.spinnerEnd - z0;
  const profile: [number, number][] = [[z0, 0], [z0, h.spinnerBase]];
  const n = 26;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    profile.push([z0 + len * t, h.spinnerBase * Math.pow(1 - Math.pow(t, 1.9), 0.62)]);
  }
  return latheX(profile, 48).rotateY(-Math.PI / 2);
}
