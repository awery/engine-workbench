import * as THREE from 'three';
import { box, cylinder, extrude, latheX, merge, placed, rodBetween, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import { CYL_Z, EXHAUST, N_CYL } from '../params';
import { PAIR, PORT_FLANGE } from './layout';
import { TURBO } from './induction';

/**
 * The exhaust side, in engine coordinates: the cast four-into-one manifold,
 * the turbocharger (turbine, bearing housing, compressor, wastegate and the
 * diverter valve), and the exhaust from the turbine back past the dynamometer:
 * down pipe, catalytic converter, silencer.
 *
 * The turbocharger's parts are drawn about its own axis (x = y = 0); the rig
 * places them at TURBO.x, TURBO.y.
 */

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

/** Where the collector meets the turbine's inlet, on top of its volute. */
export const TURBINE_INLET = v3(TURBO.x - 0.024, TURBO.y + 0.084, TURBO.zT);

/** Centre line of one cylinder's primary, from its port flange to the collector. */
export function primaryPath(cyl: number): THREE.Vector3[] {
  const f = PORT_FLANGE.exhaust;
  const z = CYL_Z[cyl];
  const zc = TURBO.zT;
  return [v3(f.x + 0.003, f.y, z), v3(f.x - 0.02, f.y, z), v3(-0.115, f.y - 0.004, z * 0.62 + zc * 0.38), v3(-0.142, f.y - 0.012, z * 0.2 + zc * 0.8), v3(TURBINE_INLET.x, TURBINE_INLET.y + 0.012, zc)];
}

/** The exhaust manifold: a primary from each cylinder's two ports, gathered over the turbine. */
export function manifoldGeometry(): THREE.BufferGeometry {
  const outer: THREE.BufferGeometry[] = [];
  const inner: THREE.BufferGeometry[] = [];
  for (let i = 0; i < N_CYL; i++) {
    outer.push(sweepRod(primaryPath(i), 0.0185, 28, 16));
    inner.push(sweepRod(primaryPath(i), 0.015, 28, 14));
    // the two ports open into the primary through a split flange window
    const f = PORT_FLANGE.exhaust;
    for (const k of PAIR) inner.push(rodBetween(v3(f.x + 0.004, f.y, CYL_Z[i] + k * EXHAUST.z * 0.88), v3(f.x - 0.02, f.y, CYL_Z[i] + k * 0.006), 0.0115, 12));
  }
  const f = PORT_FLANGE.exhaust;
  const flange = placed(box(0.01, 0.04, 0.37), [f.x - 0.005, f.y, 0]);
  const collector = rodBetween(v3(TURBINE_INLET.x, TURBINE_INLET.y + 0.016, TURBO.zT), v3(TURBINE_INLET.x, TURBINE_INLET.y - 0.002, TURBO.zT), 0.026, 24);
  const bore = rodBetween(v3(TURBINE_INLET.x, TURBINE_INLET.y + 0.02, TURBO.zT), v3(TURBINE_INLET.x, TURBINE_INLET.y - 0.01, TURBO.zT), 0.021, 20);
  return subtract(union(merge(outer), flange, collector), merge(inner), bore);
}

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
export function turbineVolutePath(): THREE.Vector3[] {
  const z = TURBO.zT;
  const inlet = TURBINE_INLET.clone().sub(v3(TURBO.x, TURBO.y, 0));
  return [v3(inlet.x, inlet.y, z), v3(inlet.x + 0.002, inlet.y - 0.022, z), v3(-0.012, 0.056, z), ...volute(z, 0.054, 0.036, Math.PI / 2, 1.75 * Math.PI)];
}

/** The turbine housing: the volute fed from the collector, the wheel's bore, the outlet chamber with the wastegate's port opening into it. */
export function turbineHousingGeometry(): THREE.BufferGeometry {
  const z = TURBO.zT;
  const path = turbineVolutePath();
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
  const w = WASTEGATE;
  const port = rodBetween(v3(w.x, w.y, z + 0.004), v3(w.x, w.y, w.z + 0.002), 0.0085, 16);
  return subtract(outer, bore, passage, inletBore, port);
}

/** The wastegate: a flap over its port in the outlet chamber, on an arm whose spindle (along X) comes out of the housing to a lever. */
export const WASTEGATE = { x: 0, y: 0.045, z: TURBO.zT - 0.018, armR: 0.013 };

/** The flap on its arm, drawn shut with its spindle on the origin. */
export function wastegateFlapGeometry(): THREE.BufferGeometry {
  const w = WASTEGATE;
  return merge([placed(cylinder(0.011, 0.003, 'z', 20), [0, -w.armR, 0.0015]), rodBetween(v3(0, -w.armR, 0.0035), v3(0, 0, 0.0035), 0.002, 6), placed(cylinder(0.0025, 0.07, 'x', 8), [-0.035, 0, 0.0035])]);
}

/** The air's path out of the compressor, about the turbocharger's axis: winding outward round the wheel and away downward. */
export function compressorVolutePath(): THREE.Vector3[] {
  const z = TURBO.zC - 0.002;
  return [...volute(z, 0.038, 0.05, 1.8 * Math.PI, 1.8 * Math.PI), v3(0.052, -0.02, z), v3(0.052, -0.052, z)];
}

/** The compressor housing: the volute round the wheel and its outlet, with the inlet facing forward. */
export function compressorHousingGeometry(): THREE.BufferGeometry {
  const z = TURBO.zC;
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
  const scroll = sweepPipe(compressorVolutePath(), (t) => 0.01 + 0.017 * Math.min(1, t * 1.15), (t) => 0.0075 + 0.0145 * Math.min(1, t * 1.15), 56, 16);
  return merge([core, scroll]);
}

/** The bearing housing between the two, with its oil and coolant connections. */
export function bearingHousingGeometry(): THREE.BufferGeometry {
  const z0 = TURBO.zT + 0.016;
  const z1 = TURBO.zC - 0.016;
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
export function rotorGeometry(): THREE.BufferGeometry {
  const t = TURBO;
  // the gas comes in at the rim of the turbine and leaves along the axis toward the back; the air enters the compressor along the axis from the front and leaves at its rim
  const turbine = wheel(t.zT - 0.012, t.zT + 0.008, 0.007, 0.012, TB.turbineR * 0.85, TB.turbineR, 11, 0.4);
  const compressor = wheel(t.zC - 0.007, t.zC + 0.014, 0.014, 0.005, TB.compR, TB.compR * 0.7, 12, -0.45);
  const shaft = placed(cylinder(TB.shaftR, t.zC - t.zT, 'z', 12), [0, 0, (t.zT + t.zC) / 2]);
  const nut = placed(cylinder(0.004, 0.006, 'z', 6), [0, 0, t.zC + 0.016]);
  return merge([turbine, compressor, shaft, nut]);
}

/** The wastegate's actuator, on a bracket off the compressor housing, and the rod to the lever on the wastegate's spindle. */
export const WG_ACTUATOR = { x: -0.072, y: 0.0, z: TURBO.zC - 0.024, r: 0.024 };
/** Where the lever on the spindle takes the rod, about the turbocharger's axis. */
export const WG_LEVER = { x: -0.07, y: WASTEGATE.y, z: WASTEGATE.z + 0.0035, arm: 0.022 };

export function wastegateActuatorGeometry(): { can: THREE.BufferGeometry; rod: THREE.BufferGeometry } {
  const a = WG_ACTUATOR;
  const l = WG_LEVER;
  const can = merge([placed(cylinder(a.r, 0.03, 'z', 28), [a.x, a.y, a.z + 0.015]), placed(box(0.034, 0.008, 0.03), [a.x + 0.032, a.y + 0.008, a.z + 0.015]), placed(cylinder(0.004, 0.02, 'y', 8), [a.x, a.y + a.r + 0.008, a.z + 0.015])]);
  const rod = merge([rodBetween(v3(a.x, a.y + 0.005, a.z), v3(l.x, l.y - l.arm, l.z), 0.0025, 8)]);
  return { can, rod };
}

/** The lever on the end of the wastegate's spindle, drawn with the spindle on the origin. */
export function wastegateLeverGeometry(): THREE.BufferGeometry {
  return merge([placed(box(0.004, WG_LEVER.arm + 0.006, 0.008), [0, -WG_LEVER.arm / 2, 0]), placed(cylinder(0.004, 0.008, 'x', 10), [0, 0, 0])]);
}

/** The diverter valve on the compressor's outlet: when the throttle shuts, it lets the compressed air back round to the inlet. */
export const DIVERTER = { x: 0.066, y: -0.036, z: TURBO.zC - 0.002, r: 0.016, travel: 0.006 };

export function diverterBodyGeometry(): THREE.BufferGeometry {
  const d = DIVERTER;
  return merge([sweepPipe([v3(d.x - 0.01, d.y, d.z), v3(d.x + 0.028, d.y, d.z)], d.r, d.r - 0.003, 1, 20), placed(cylinder(d.r, 0.004, 'x', 20), [d.x + 0.03, d.y, d.z]), placed(box(0.012, 0.016, 0.012), [d.x + 0.018, d.y + d.r + 0.004, d.z])]);
}

/** The diverter's poppet, at the origin when shut; it draws back along +X as it opens. */
export function diverterPoppetGeometry(): THREE.BufferGeometry {
  return merge([placed(cylinder(DIVERTER.r - 0.0045, 0.005, 'x', 18), [0, 0, 0]), placed(cylinder(0.003, 0.02, 'x', 8), [0.012, 0, 0])]);
}

// ───────────────────────────── from the turbine back ─────────────────────────────

/** Centre line of the down pipe, from the turbine's outlet down under the engine. */
export function downPipePath(): THREE.Vector3[] {
  const t = TURBO;
  return [v3(t.x, t.y, t.zT - 0.048), v3(t.x, t.y - 0.01, t.zT - 0.1), v3(t.x - 0.02, t.y - 0.09, -0.19), v3(-0.205, -0.08, -0.27), v3(-0.21, -0.14, CAT.z0 + 0.004)];
}

export const CAT = { x: -0.21, y: -0.17, z0: -0.33, z1: -0.53, r: 0.052 };
export const SILENCER = { x: -0.33, y: -0.2, z0: -0.95, z1: -1.3, r: 0.068 };

/** From the converter back past the dynamometer to the silencer, and the tail pipe out of it. */
export function tailPipePath(): THREE.Vector3[] {
  const c = CAT;
  const s = SILENCER;
  return [v3(c.x, c.y + 0.03, c.z1 - 0.06), v3(c.x - 0.03, c.y + 0.03, c.z1 - 0.16), v3(s.x, s.y, s.z0 + 0.12), v3(s.x, s.y, s.z0 + 0.002)];
}

export function exhaustGeometry(): { downPipe: THREE.BufferGeometry; converter: THREE.BufferGeometry; brick: THREE.BufferGeometry; pipe: THREE.BufferGeometry; silencer: THREE.BufferGeometry } {
  const c = CAT;
  const s = SILENCER;
  const downPipe = merge([sweepPipe(downPipePath(), 0.031, 0.027, 48, 18), sweepPipe([v3(TURBO.x, TURBO.y, TURBO.zT - 0.05), v3(TURBO.x, TURBO.y, TURBO.zT - 0.058)], 0.042, 0.027, 1, 24)]);
  const converter = latheX(
    [
      [c.z0 + 0.004, 0.025],
      [c.z0 + 0.004, 0.031],
      [c.z0 - 0.04, c.r],
      [c.z1 + 0.04, c.r],
      [c.z1 - 0.004, 0.031],
      [c.z1 - 0.004, 0.025],
      [c.z1 + 0.04, c.r - 0.003],
      [c.z0 - 0.04, c.r - 0.003],
    ],
    36,
  )
    .rotateY(-Math.PI / 2)
    .translate(c.x, c.y, 0);
  const brick = placed(cylinder(c.r - 0.004, Math.abs(c.z1 - c.z0) - 0.1, 'z', 36), [c.x, c.y, (c.z0 + c.z1) / 2]);
  const pipe = merge([sweepPipe([v3(c.x, c.y, c.z1 - 0.002), v3(c.x, c.y + 0.03, c.z1 - 0.06)], 0.026, 0.022, 8, 16), sweepPipe(tailPipePath(), 0.026, 0.022, 40, 16), sweepPipe([v3(s.x + 0.02, s.y - 0.02, s.z1 + 0.004), v3(s.x + 0.02, s.y - 0.02, s.z1 - 0.12)], 0.026, 0.022, 1, 16)]);
  const silencer = merge([placed(cylinder(s.r, Math.abs(s.z1 - s.z0), 'z', 36), [s.x, s.y, (s.z0 + s.z1) / 2])]);
  return { downPipe, converter, brick, pipe, silencer };
}

/** The oxygen sensor, in the down pipe just after the turbine, where it sees the gas of all four cylinders. */
export function lambdaSensorGeometry(): THREE.BufferGeometry {
  const p = downPipePath()[2];
  return merge([rodBetween(p.clone().add(v3(-0.02, 0.02, 0)), p.clone().add(v3(-0.05, 0.05, 0)), 0.009, 6), rodBetween(p.clone().add(v3(-0.05, 0.05, 0)), p.clone().add(v3(-0.07, 0.07, 0)), 0.006, 10)]);
}

/** Where the exhaust leaves the tail pipe. */
export function tailEnd(): THREE.Vector3 {
  const s = SILENCER;
  return v3(s.x + 0.02, s.y - 0.02, s.z1 - 0.12);
}

/** The turbocharger's oil feed, from a tapping on the block up to the top of the bearing housing (engine coordinates). */
export function oilFeedPath(): THREE.Vector3[] {
  const t = TURBO;
  return [v3(-0.067, 0.13, 0.04), v3(-0.1, 0.14, 0.045), v3(-0.14, 0.215, 0.04), v3(t.x, 0.218, 0.032), v3(t.x, t.y + 0.047, 0.032)];
}

/** And the drain, from the bottom of the bearing housing back into the crankcase. */
export function oilDrainPath(): THREE.Vector3[] {
  const t = TURBO;
  return [v3(t.x, t.y - 0.04, 0.032), v3(t.x, t.y - 0.07, 0.032), v3(-0.15, 0.04, 0.03), v3(-0.115, 0.02, 0.03), v3(-0.097, 0.02, 0.03)];
}
