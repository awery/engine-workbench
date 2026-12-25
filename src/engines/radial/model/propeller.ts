import * as THREE from 'three';
import { box, cylinder, latheX, merge, placed } from '../../../core/geom';
import { PROP_RADIUS } from '../params';
import { chordFraction } from '../../shared/propeller';
import { type BladeShape, propellerBlade } from '../../shared/propellerModel';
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
 * The outline is the standard one. The simulation widens its blades by a
 * quarter to match the published thrust; drawn that wide they look like
 * paddles, and these blades were not.
 */
const BLADE: BladeShape = {
  radius: PROP_RADIUS,
  camber: 0.04,
  chord: (x) => chordFraction(Math.max(x, 0.25)) * PROP_RADIUS,
  thickness: (x) => 0.17 - 0.11 * x,
  shank: { width: 0.088, thickness: 0.98, from: 0.11, to: 0.25 },
  axis: { at: 0.38, shank: 0.12 },
  twistFrom: 0.16,
};

/** One blade between two radial fractions: a round shank in the hub, blending into the twisted aerofoil. */
export const bladeGeometry = (from = 0.075, to = 1, stations = 40): THREE.BufferGeometry => propellerBlade(BLADE, from, to, stations);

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

