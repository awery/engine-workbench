import * as THREE from 'three';
import { box, cylinder, extrude, merge, placed, rodBetween, roundedRect, sweepRod, v3 } from '../../../core/geom';
import { N_CYL } from '../params';
import { latheZ } from './crankcase';
import { PLUG, cylToEngine } from './layout';
import { CRANK } from './moving';
import { ACCESSORY } from './rear';

/**
 * What stands on the back of the accessory section, seen from behind (from
 * the cockpit, +X on the left): the two magnetos at the top, the starter in
 * the middle on the crankshaft's axis, the generator low on the right, the
 * engine-driven fuel pump low on the left and the oil pump at the bottom. In
 * front of them, the ignition harness: a ring behind the cylinders with a lead
 * to every plug.
 */

const FACE = ACCESSORY.z1;

/** Magnetos, by the side they stand on as seen from the cockpit. Each fires one plug of every cylinder. */
export const MAGNETO = {
  L: { x: 0.092, y: 0.1 },
  R: { x: -0.092, y: 0.1 },
  /** body along -Z from the mounting face */
  length: 0.118,
  w: 0.074,
  h: 0.082,
};

/** Scintilla-type magneto: flange, body and the distributor block on its back with the harness outlet. */
export function magnetoGeometry(side: 'L' | 'R'): { body: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const m = MAGNETO[side];
  const z0 = FACE;
  const flange = placed(cylinder(0.046, 0.008, 'z', 28), [m.x, m.y, z0 - 0.004]);
  const shell = extrude(roundedRect(MAGNETO.w, MAGNETO.h, 0.022), MAGNETO.length - 0.035, 0.003, 6).translate(m.x, m.y, z0 - MAGNETO.length + 0.027);
  // the breaker cover on the side away from the starter
  const cover = placed(cylinder(0.02, 0.014, 'x', 18), [m.x + Math.sign(m.x) * (MAGNETO.w / 2 + 0.006), m.y - 0.012, z0 - 0.062]);
  const cap = merge([
    placed(cylinder(0.038, 0.03, 'z', 28), [m.x, m.y + 0.004, z0 - MAGNETO.length + 0.012]),
    placed(cylinder(0.014, 0.024, 'y', 16), [m.x, m.y + 0.046, z0 - MAGNETO.length + 0.012]),
  ]);
  return { body: merge([flange, shell, cover]), cap };
}

/** Where a magneto's harness conduit leaves its distributor. */
export function magnetoOutlet(side: 'L' | 'R'): THREE.Vector3 {
  const m = MAGNETO[side];
  return v3(m.x, m.y + 0.058, FACE - MAGNETO.length + 0.012);
}

/** Direct-cranking electric starter on the crankshaft's axis: its jaw engages a jaw on the end of the crankshaft. */
export const STARTER = { r: 0.064, z1: FACE - 0.155, jawRest: -0.327, jawEngaged: CRANK.tailEnd - 0.0135 };

export function starterGeometry(): THREE.BufferGeometry {
  const s = STARTER;
  const body = latheZ(
    [
      [FACE, 0],
      [FACE, 0.074],
      [FACE - 0.009, 0.074],
      [FACE - 0.009, s.r],
      [s.z1 + 0.02, s.r],
      [s.z1 + 0.008, s.r - 0.006],
      [s.z1, s.r - 0.024],
      [s.z1 - 0.008, 0.02],
      [s.z1 - 0.008, 0],
    ],
    48,
  );
  // cooling band and the terminal box with its solenoid
  const band = latheZ(
    [
      [FACE - 0.07, s.r - 0.001],
      [FACE - 0.07, s.r + 0.004],
      [FACE - 0.09, s.r + 0.004],
      [FACE - 0.09, s.r - 0.001],
    ],
    48,
  );
  const terminal = merge([placed(box(0.04, 0.022, 0.05), [0, s.r + 0.008, FACE - 0.115]), placed(cylinder(0.005, 0.012, 'y', 8), [0.008, s.r + 0.024, FACE - 0.115])]);
  return merge([body, band, terminal]);
}

/** Where the starter cable connects. */
export const STARTER_TERMINAL = v3(0.008, STARTER.r + 0.03, FACE - 0.115);

/** The starter's jaw, along Z about its own centre: three dogs that engage those on the crankshaft's tail. */
export function starterJawGeometry(): THREE.BufferGeometry {
  const dogs = [0, 1, 2].map((i) => placed(box(0.012, 0.022, 0.008), [0, 0.016, 0.009]).rotateZ((i * 2 * Math.PI) / 3));
  return merge([cylinder(0.03, 0.01, 'z', 28), placed(cylinder(0.012, 0.03, 'z', 14), [0, 0, -0.02]), ...dogs]);
}

/** The jaw on the end of the crankshaft, turning with it. */
export function crankJawGeometry(): THREE.BufferGeometry {
  const z = CRANK.tailEnd;
  const dogs = [0, 1, 2].map((i) => placed(box(0.012, 0.022, 0.008), [0, 0.016, z - 0.004]).rotateZ((i * 2 * Math.PI) / 3 + Math.PI / 3));
  return merge([placed(cylinder(CRANK.tailR, 0.006, 'z', 28), [0, 0, z + 0.003]), ...dogs]);
}

/** Generator: low on the right as seen from the cockpit. */
export const GENERATOR = { x: -0.1, y: -0.095, r: 0.052, length: 0.19 };

export function generatorGeometry(): THREE.BufferGeometry {
  const g = GENERATOR;
  const body = latheZ(
    [
      [FACE, 0],
      [FACE, 0.058],
      [FACE - 0.01, 0.058],
      [FACE - 0.01, g.r],
      [FACE - g.length + 0.012, g.r],
      [FACE - g.length, g.r - 0.014],
      [FACE - g.length, 0],
    ],
    40,
  ).translate(g.x, g.y, 0);
  // the brush band with its cooling slots, and the terminal block
  const band = latheZ(
    [
      [FACE - g.length + 0.05, g.r - 0.001],
      [FACE - g.length + 0.05, g.r + 0.003],
      [FACE - g.length + 0.02, g.r + 0.003],
      [FACE - g.length + 0.02, g.r - 0.001],
    ],
    40,
  ).translate(g.x, g.y, 0);
  const terminal = placed(box(0.026, 0.018, 0.04), [g.x - g.r * 0.7, g.y - g.r * 0.7, FACE - 0.07], [0, 0, Math.PI / 4]);
  return merge([body, band, terminal]);
}

/** Engine-driven fuel pump: low on the left. */
export const FUEL_PUMP = { x: 0.105, y: -0.092, r: 0.034, length: 0.07 };

export function fuelPumpGeometry(): THREE.BufferGeometry {
  const p = FUEL_PUMP;
  const body = latheZ(
    [
      [FACE, 0],
      [FACE, 0.04],
      [FACE - 0.008, 0.04],
      [FACE - 0.008, p.r],
      [FACE - p.length, p.r],
      [FACE - p.length - 0.008, 0.022],
      [FACE - p.length - 0.008, 0],
    ],
    32,
  ).translate(p.x, p.y, 0);
  // inlet and outlet fittings, and the relief valve's adjuster
  const fittings = merge([
    placed(cylinder(0.008, 0.02, 'x', 12), [p.x + p.r + 0.008, p.y, FACE - 0.04]),
    placed(cylinder(0.008, 0.02, 'y', 12), [p.x, p.y - p.r - 0.008, FACE - 0.04]),
    placed(cylinder(0.007, 0.016, 'z', 6), [p.x, p.y, FACE - p.length - 0.014]),
  ]);
  return merge([body, fittings]);
}

export const FUEL_PUMP_IN = v3(FUEL_PUMP.x + FUEL_PUMP.r + 0.018, FUEL_PUMP.y, FACE - 0.04);
export const FUEL_PUMP_OUT = v3(FUEL_PUMP.x, FUEL_PUMP.y - FUEL_PUMP.r - 0.018, FACE - 0.04);

/** Oil pump at the bottom of the back face: a pressure stage and a larger scavenge stage. */
export const OIL_PUMP = { x: 0, y: -0.155, w: 0.072, h: 0.05, d: 0.06 };

export function oilPumpGeometry(): THREE.BufferGeometry {
  const o = OIL_PUMP;
  return merge([
    placed(box(o.w, o.h, o.d), [o.x, o.y, FACE - o.d / 2]),
    placed(box(o.w + 0.012, o.h + 0.012, 0.008), [o.x, o.y, FACE - 0.004]),
    // inlet from the tank, below; outlet back to the tank, on the side
    placed(cylinder(0.009, 0.02, 'y', 12), [o.x + 0.018, o.y - o.h / 2 - 0.01, FACE - 0.035]),
    placed(cylinder(0.009, 0.02, 'y', 12), [o.x - 0.018, o.y - o.h / 2 - 0.01, FACE - 0.035]),
  ]);
}

export const OIL_PUMP_IN = v3(OIL_PUMP.x + 0.018, OIL_PUMP.y - OIL_PUMP.h / 2 - 0.02, FACE - 0.035);
export const OIL_PUMP_OUT = v3(OIL_PUMP.x - 0.018, OIL_PUMP.y - OIL_PUMP.h / 2 - 0.02, FACE - 0.035);

// ───────────────────────────── ignition harness ─────────────────────────────

/** The harness ring, behind the cylinders and clear of their fins and the intake pipes. */
export const HARNESS = { z: -0.106, r: 0.29, tube: 0.0085 };

export function harnessRingGeometry(): THREE.BufferGeometry {
  const t = new THREE.TorusGeometry(HARNESS.r, HARNESS.tube, 10, 120).translate(0, 0, HARNESS.z);
  // a clip at each cylinder, holding the ring to the crankcase
  const clips: THREE.BufferGeometry[] = [];
  for (let k = 0; k < N_CYL; k++) {
    clips.push(rodBetween(cylToEngine(k, v3(0.252, 0.06, -0.1)), cylToEngine(k, v3(HARNESS.r - 0.006, 0.06, HARNESS.z)), 0.0035, 6));
  }
  return merge([t, ...clips]);
}

/** Point on the harness ring at an angle (rad) from cylinder k's axis toward its +Y side, in cylinder k's frame. */
function ringPoint(beta: number): THREE.Vector3 {
  return v3(HARNESS.r * Math.cos(beta), HARNESS.r * Math.sin(beta), HARNESS.z);
}

/** End of a plug's insulator, where its lead screws on, and the way out of it, in the cylinder frame. */
export function plugTerminal(plug: number): { at: THREE.Vector3; dir: THREE.Vector3 } {
  const p = PLUG[plug];
  return { at: p.seat.clone().addScaledVector(p.dir, 0.074), dir: p.dir.clone() };
}

/**
 * Centre line of the lead from the harness ring to a plug, in the cylinder
 * frame. Both leave the ring on the side away from the push rods; the front
 * one goes forward between this cylinder's fins and the next cylinder's
 * intake push rod.
 */
export function leadLocal(plug: number): THREE.Vector3[] {
  const { at, dir } = plugTerminal(plug);
  const elbow = at.clone().addScaledVector(dir, 0.016);
  if (plug === 1) {
    return [ringPoint(0.28), v3(0.3, 0.096, HARNESS.z - 0.002), v3(0.37, 0.13, -0.106), v3(0.44, 0.126, -0.103), elbow, at];
  }
  // inside the next cylinder's intake push rod, which crosses the gap on its way back to its rocker
  return [ringPoint(0.39), v3(0.3, 0.112, -0.085), v3(0.325, 0.112, -0.02), v3(0.37, 0.116, 0.05), v3(0.44, 0.12, 0.094), elbow, at];
}

/** A plug lead in engine coordinates. */
export function leadPath(k: number, plug: number): THREE.Vector3[] {
  return leadLocal(plug).map((p) => cylToEngine(k, p));
}

/** The eighteen plug leads, with the elbow nut at each plug. */
export function leadsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < N_CYL; k++) {
    for (let plug = 0; plug < 2; plug++) {
      const path = leadPath(k, plug);
      parts.push(sweepRod(path, 0.0042, path.length * 10, 8));
      const { at, dir } = plugTerminal(plug);
      parts.push(rodBetween(cylToEngine(k, at.clone().addScaledVector(dir, -0.003)), cylToEngine(k, at.clone().addScaledVector(dir, 0.012)), 0.0068, 6));
    }
  }
  return merge(parts);
}

/** The conduit from each magneto's distributor forward over the case to the harness ring. */
export function magnetoLeadPath(side: 'L' | 'R'): THREE.Vector3[] {
  const o = magnetoOutlet(side);
  const s = Math.sign(MAGNETO[side].x);
  const ring = HARNESS.r - 0.004;
  return [o, v3(o.x, o.y + 0.03, o.z + 0.02), v3(s * 0.08, 0.23, -0.33), v3(s * 0.065, 0.262, -0.24), v3(s * 0.052, 0.27, -0.16), v3(s * 0.044, Math.sqrt(ring * ring - 0.044 * 0.044), HARNESS.z)];
}

export function magnetoLeadsGeometry(): THREE.BufferGeometry {
  return merge((['L', 'R'] as const).map((s) => sweepRod(magnetoLeadPath(s), 0.0085, 40, 10)));
}

