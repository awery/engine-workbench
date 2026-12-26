import * as THREE from 'three';
import { box, cylinder, extrude, latheX, merge, placed, rodBetween, subtract, sweepPipe, sweepRod, union, v3 } from '../../core/geom';

/**
 * A small exhaust turbocharger as a car engine has it: turbine and compressor
 * at the ends of one shaft along z, each in its spiral housing, with the
 * bearings between them, a wastegate past the turbine and the actuator that
 * works it. Drawn about its own axis (x = y = 0), compressor to the front; the
 * engine that uses it says where along z its two wheels are and places it.
 */

/** Where the turbine wheel and the compressor wheel stand on the shaft. */
export interface TurboPlace {
  zT: number;
  zC: number;
}

export const TB = {
  /** turbine and compressor wheels */
  turbineR: 0.027,
  compR: 0.028,
  /** the housings round them */
  turbineHousingR: 0.047,
  compHousingR: 0.05,
  /** the volutes: the spiral passages round each wheel */
  voluteR: 0.054,
  shaftR: 0.0045,
};

/** The turbine's inlet flange, on top of its volute, from the axis of the turbocharger. */
const MOUTH = { x: -0.024, y: 0.084 };
/** length of the wastegate's arm, and of the lever outside that turns it */
const ARM_R = 0.013;
const LEVER = 0.022;

export const turbineMouth = (t: TurboPlace): THREE.Vector3 => v3(MOUTH.x, MOUTH.y, t.zT);

/**
 * A volute: the centre line of a passage winding round the axis at a plane z,
 * clockwise as seen from the front (the way the wheels turn), from radius r0
 * at angle a0 through `sweep` radians to radius r1.
 */
function volute(z: number, r0: number, r1: number, a0: number, sweep: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const n = 28;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = a0 - t * sweep;
    const R = r0 + (r1 - r0) * t;
    pts.push(v3(R * Math.cos(a), R * Math.sin(a), z));
  }
  return pts;
}

/** The gas path in the turbine housing, about the turbocharger's axis: down from the inlet and winding inward round the wheel. */
export function turbineVolutePath(t: TurboPlace): THREE.Vector3[] {
  const z = t.zT;
  const inlet = turbineMouth(t);
  return [v3(inlet.x, inlet.y, z), v3(inlet.x + 0.002, inlet.y - 0.022, z), v3(-0.012, 0.056, z), ...volute(z, 0.054, 0.036, Math.PI / 2, 1.75 * Math.PI)];
}

/** The turbine housing: the volute fed from the collector, the wheel's bore, the outlet chamber with the wastegate's port opening into it. */
export function turbineHousingGeometry(at: TurboPlace): THREE.BufferGeometry {
  const z = at.zT;
  const path = turbineVolutePath(at);
  const scroll = sweepRod(path, (t) => 0.02 - 0.01 * t, 56, 16);
  const core = latheX(
    [
      [z - 0.05, 0],
      [z - 0.05, 0.038],
      [z - 0.044, 0.038],
      [z - 0.04, TB.turbineHousingR + 0.006],
      [z + 0.014, TB.turbineHousingR + 0.006],
      [z + 0.016, 0.03],
      [z + 0.016, 0],
    ],
    48,
  ).rotateY(-Math.PI / 2);
  const inlet = path[0];
  const outer = union(core, scroll, placed(box(0.06, 0.012, 0.034), [inlet.x, inlet.y + 0.002, z]));
  // the wheel's bore, and behind it the chamber the gas leaves through, toward the down pipe
  const bore = latheX(
    [
      [z - 0.06, 0],
      [z - 0.06, 0.0285],
      [z - 0.036, 0.0285],
      [z - 0.032, 0.047],
      [z - 0.016, 0.047],
      [z - 0.012, TB.turbineR + 0.0015],
      [z + 0.008, TB.turbineR + 0.0015],
      [z + 0.01, 0.006],
      [z + 0.03, 0.006],
      [z + 0.03, 0],
    ],
    40,
  ).rotateY(-Math.PI / 2);
  const passage = sweepRod(path, (t) => 0.0155 - 0.008 * t, 56, 14);
  const inletBore = rodBetween(inlet.clone().add(v3(0, 0.02, 0)), path[1], 0.0165, 18);
  // the wastegate's port: from the start of the volute straight through to the outlet chamber
  const w = wastegatePlace(at);
  const port = rodBetween(v3(w.x, w.y, z + 0.004), v3(w.x, w.y, w.z + 0.002), 0.0085, 16);
  return subtract(outer, bore, passage, inletBore, port);
}

/** The wastegate: a flap over its port in the outlet chamber, on an arm whose spindle (along X) comes out of the housing to a lever. */
export const wastegatePlace = (t: TurboPlace) => ({ x: 0, y: 0.045, z: t.zT - 0.018, armR: ARM_R });

/** The flap on its arm, drawn shut with its spindle on the origin. */
export function wastegateFlapGeometry(): THREE.BufferGeometry {
  return merge([placed(cylinder(0.011, 0.003, 'z', 20), [0, -ARM_R, 0.0015]), rodBetween(v3(0, -ARM_R, 0.0035), v3(0, 0, 0.0035), 0.002, 6), placed(cylinder(0.0025, 0.07, 'x', 8), [-0.035, 0, 0.0035])]);
}

/** The air's path out of the compressor, about the turbocharger's axis: winding outward round the wheel and away downward. */
export function compressorVolutePath(t: TurboPlace): THREE.Vector3[] {
  const z = t.zC - 0.002;
  return [...volute(z, 0.038, 0.05, 1.8 * Math.PI, 1.8 * Math.PI), v3(0.052, -0.02, z), v3(0.052, -0.052, z)];
}

/** The compressor housing: the volute round the wheel and its outlet, with the inlet facing forward. */
export function compressorHousingGeometry(at: TurboPlace): THREE.BufferGeometry {
  const z = at.zC;
  const core = latheX(
    [
      [z - 0.016, 0.03],
      [z - 0.016, TB.compHousingR],
      [z + 0.012, TB.compHousingR],
      [z + 0.014, 0.036],
      [z + 0.05, 0.036],
      [z + 0.05, 0.031],
      [z + 0.014, 0.031],
      [z + 0.004, TB.compR + 0.0015],
      [z - 0.008, TB.compR + 0.0015],
      [z - 0.01, 0.03],
    ],
    48,
  ).rotateY(-Math.PI / 2);
  const scroll = sweepPipe(compressorVolutePath(at), (t) => 0.01 + 0.017 * Math.min(1, t * 1.15), (t) => 0.0075 + 0.0145 * Math.min(1, t * 1.15), 56, 16);
  return merge([core, scroll]);
}

/** The bearing housing between the two, with its oil and coolant connections. */
export function bearingHousingGeometry(t: TurboPlace): THREE.BufferGeometry {
  const z0 = t.zT + 0.016;
  const z1 = t.zC - 0.016;
  return merge([
    latheX(
      [
        [z0, 0.006],
        [z0, 0.03],
        [z0 + 0.006, 0.024],
        [z1 - 0.006, 0.024],
        [z1, 0.034],
        [z1 + 0.002, 0.034],
        [z1 + 0.002, 0.006],
      ],
      40,
    ).rotateY(-Math.PI / 2),
    placed(cylinder(0.006, 0.03, 'y', 10), [0, 0.034, (z0 + z1) / 2]),
    placed(cylinder(0.008, 0.024, 'y', 10), [0, -0.03, (z0 + z1) / 2]),
  ]);
}

/** A bladed wheel about Z: hub from z0 to z1, its radius going from rHub0 to rHub1, and n blades leaning by `lean` rad. */
function wheel(z0: number, z1: number, rHub0: number, rHub1: number, rTip0: number, rTip1: number, n: number, lean: number): THREE.BufferGeometry {
  const hub = latheX(
    [
      [z0, 0],
      [z0, rHub0],
      [(z0 + z1) / 2, (rHub0 + rHub1) / 2 + 0.002],
      [z1, rHub1],
      [z1, 0],
    ],
    32,
  ).rotateY(-Math.PI / 2);
  const parts = [hub];
  const zc = (z0 + z1) / 2;
  const h = (z1 - z0) / 2;
  const s = new THREE.Shape();
  // a blade seen side on, in (radius, axial): from the hub out to its tip
  s.moveTo(rHub0 - 0.001, -h);
  s.lineTo(rTip0, -h);
  s.lineTo(rTip1, h);
  s.lineTo(rHub1 - 0.001, h);
  s.closePath();
  const blade = extrude(s, 0.0012, 0, 4)
    .translate(0, 0, -0.0006)
    .rotateX(Math.PI / 2)
    .rotateX(lean)
    .translate(0, 0, zc);
  for (let k = 0; k < n; k++) parts.push(blade.clone().rotateZ((k / n) * Math.PI * 2));
  return merge(parts);
}

/** The shaft with both wheels on it: turbine at the back, compressor at the front. */
export function rotorGeometry(t: TurboPlace): THREE.BufferGeometry {
  // the gas comes in at the rim of the turbine and leaves along the axis toward the back; the air enters the compressor along the axis from the front and leaves at its rim
  const turbine = wheel(t.zT - 0.012, t.zT + 0.008, 0.007, 0.012, TB.turbineR * 0.85, TB.turbineR, 11, 0.4);
  const compressor = wheel(t.zC - 0.007, t.zC + 0.014, 0.014, 0.005, TB.compR, TB.compR * 0.7, 12, -0.45);
  const shaft = placed(cylinder(TB.shaftR, t.zC - t.zT, 'z', 12), [0, 0, (t.zT + t.zC) / 2]);
  const nut = placed(cylinder(0.004, 0.006, 'z', 6), [0, 0, t.zC + 0.016]);
  return merge([turbine, compressor, shaft, nut]);
}

/** The wastegate's actuator, on a bracket off the compressor housing, and the rod to the lever on the wastegate's spindle. */
const actuatorPlace = (t: TurboPlace) => ({ x: -0.072, y: 0.0, z: t.zC - 0.024, r: 0.024 });
/** Where the lever on the spindle takes the rod, about the turbocharger's axis. */
export const leverPlace = (t: TurboPlace) => ({ x: -0.07, y: wastegatePlace(t).y, z: wastegatePlace(t).z + 0.0035, arm: LEVER });

export function wastegateActuatorGeometry(t: TurboPlace): { can: THREE.BufferGeometry; rod: THREE.BufferGeometry } {
  const a = actuatorPlace(t);
  const l = leverPlace(t);
  const can = merge([placed(cylinder(a.r, 0.03, 'z', 28), [a.x, a.y, a.z + 0.015]), placed(box(0.034, 0.008, 0.03), [a.x + 0.032, a.y + 0.008, a.z + 0.015]), placed(cylinder(0.004, 0.02, 'y', 8), [a.x, a.y + a.r + 0.008, a.z + 0.015])]);
  const rod = merge([rodBetween(v3(a.x, a.y + 0.005, a.z), v3(l.x, l.y - l.arm, l.z), 0.0025, 8)]);
  return { can, rod };
}

/** The lever on the end of the wastegate's spindle, drawn with the spindle on the origin. */
export function wastegateLeverGeometry(): THREE.BufferGeometry {
  return merge([placed(box(0.004, LEVER + 0.006, 0.008), [0, -LEVER / 2, 0]), placed(cylinder(0.004, 0.008, 'x', 10), [0, 0, 0])]);
}
