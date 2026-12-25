import * as THREE from 'three';
import { cylinder, latheX, merge, placed } from '../../../core/geom';
import { PROP_RADIUS } from '../params';
import { chordFraction } from '../propeller';
import { type BladeShape, propellerBlade } from '../../shared/propellerModel';
import { CRANK } from './crank';

/**
 * Constant-speed propeller: hub, spinner and two twisted blades.
 * The blade is built along +Y with its leading edge toward -X, which is the
 * direction it moves when the shaft turns clockwise as seen from behind.
 * Turning the blade about its own (Y) axis changes the pitch.
 */

export const HUB = { z0: CRANK.flangeZ + 0.006, z1: 0.4, radius: 0.07, spinnerBase: 0.118, spinnerEnd: 0.62 };

const BLADE: BladeShape = {
  radius: PROP_RADIUS,
  camber: 0.04,
  chord: (x) => chordFraction(Math.max(x, 0.3)) * PROP_RADIUS,
  thickness: (x) => 0.19 - 0.12 * x,
  shank: { width: 0.075, thickness: 0.9, from: 0.12, to: 0.3 },
  axis: { at: 0.36, shank: 0 },
  twistFrom: 0.16,
};

/** One blade between two radial fractions: a round shank in the hub, blending into the twisted aerofoil. */
export const bladeGeometry = (from = 0.1, to = 1, stations = 34): THREE.BufferGeometry => propellerBlade(BLADE, from, to, stations);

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
