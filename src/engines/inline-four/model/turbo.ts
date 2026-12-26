import * as THREE from 'three';
import { box, cylinder, merge, placed, rodBetween, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import * as cell from '../../shared/testCell';
import * as tm from '../../shared/turboModel';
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

/** Where the collector meets the turbine's inlet, on top of its volute. */
export const TURBINE_INLET = tm.turbineMouth(TURBO).add(v3(TURBO.x, TURBO.y, 0));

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

// ───────────────────────────── the turbocharger, about its own axis ─────────────────────────────

export const turbineVolutePath = (): THREE.Vector3[] => tm.turbineVolutePath(TURBO);
export const turbineHousingGeometry = (): THREE.BufferGeometry => tm.turbineHousingGeometry(TURBO);
export const compressorVolutePath = (): THREE.Vector3[] => tm.compressorVolutePath(TURBO);
export const compressorHousingGeometry = (): THREE.BufferGeometry => tm.compressorHousingGeometry(TURBO);
export const bearingHousingGeometry = (): THREE.BufferGeometry => tm.bearingHousingGeometry(TURBO);
export const rotorGeometry = (): THREE.BufferGeometry => tm.rotorGeometry(TURBO);
export const wastegateActuatorGeometry = (): { can: THREE.BufferGeometry; rod: THREE.BufferGeometry } => tm.wastegateActuatorGeometry(TURBO);
export const WASTEGATE = tm.wastegatePlace(TURBO);
export const WG_LEVER = tm.leverPlace(TURBO);
export { TB, wastegateFlapGeometry, wastegateLeverGeometry } from '../../shared/turboModel';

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

const SYSTEM: cell.ExhaustSystem = { outlet: v3(TURBO.x, TURBO.y, TURBO.zT - 0.05), down: downPipePath(), cat: CAT, silencer: SILENCER };
export const tailPipePath = (): THREE.Vector3[] => cell.tailPipePath(SYSTEM);
export const exhaustGeometry = () => cell.exhaustGeometry(SYSTEM);
/** Where the exhaust leaves the tail pipe. */
export const tailEnd = (): THREE.Vector3 => cell.tailEnd(SYSTEM);

/** The oxygen sensor, in the down pipe just after the turbine, where it sees the gas of all four cylinders. */
export function lambdaSensorGeometry(): THREE.BufferGeometry {
  const p = downPipePath()[2];
  return merge([rodBetween(p.clone().add(v3(-0.02, 0.02, 0)), p.clone().add(v3(-0.05, 0.05, 0)), 0.009, 6), rodBetween(p.clone().add(v3(-0.05, 0.05, 0)), p.clone().add(v3(-0.07, 0.07, 0)), 0.006, 10)]);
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
