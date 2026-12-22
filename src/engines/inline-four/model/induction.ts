import * as THREE from 'three';
import { box, cylinder, extrude, hollow, merge, placed, rodBetween, roundedRect, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import { CYL_Z, INTAKE, N_CYL } from '../params';
import { CAM_AXIS, INJECTOR, PAIR, PORT_FLANGE, RAIL } from './layout';
import { COVER } from './block';
import { PUMP_LOBE } from './moving';

/**
 * Induction and fuel, in engine coordinates: the air box, the hose to the
 * compressor, the charge pipes to and from the intercooler in front, the
 * throttle body and the intake manifold on the +X side, and the
 * high-pressure fuel system: the pump worked by the exhaust camshaft, the
 * rail and the four injectors that spray straight into the cylinders.
 */

export const PLENUM = { x0: 0.13, x1: 0.2, y0: 0.268, y1: 0.342, z0: -0.18, z1: 0.175, wall: 0.0035 };
export const RUNNER = { outer: 0.0155, inner: 0.0128 };
export const THROTTLE = { x: (PLENUM.x0 + PLENUM.x1) / 2, y: (PLENUM.y0 + PLENUM.y1) / 2, z0: PLENUM.z1, z1: PLENUM.z1 + 0.05, bore: 0.029, outer: 0.036 };

/** Centre line of one runner, from inside the plenum to the port flange on the head (and on into the port). */
export function runnerPath(cyl: number, k: number, into = 0): THREE.Vector3[] {
  const f = PORT_FLANGE.intake;
  const z = CYL_Z[cyl] + k * INTAKE.z * 0.88;
  const pts = [v3(PLENUM.x0 + 0.02, 0.3, CYL_Z[cyl] + k * 0.019), v3(0.12, 0.293, z), v3(0.096, 0.279, z), v3(f.x + 0.004, f.y, z)];
  if (into > 0) pts.push(v3(f.x - into, f.y, z));
  return pts;
}

function plenumBox(inset: number): THREE.BufferGeometry {
  const p = PLENUM;
  const w = p.x1 - p.x0 - 2 * inset;
  const h = p.y1 - p.y0 - 2 * inset;
  const len = p.z1 - p.z0 - 2 * inset;
  return extrude(roundedRect(w, h, 0.02 - inset), len, 0, 10).translate((p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2, p.z0 + inset);
}

/** The intake manifold: a plenum along the side of the head, with two short runners to each cylinder. */
export function manifoldGeometry(): THREE.BufferGeometry {
  const runners: THREE.BufferGeometry[] = [];
  const bores: THREE.BufferGeometry[] = [];
  for (let i = 0; i < N_CYL; i++) {
    for (const k of PAIR) {
      runners.push(sweepRod(runnerPath(i, k), RUNNER.outer, 20, 16));
      bores.push(sweepRod(runnerPath(i, k, 0.004), RUNNER.inner, 20, 14));
    }
  }
  // the flange that bolts to the head, one plate along all eight ports
  const f = PORT_FLANGE.intake;
  const flange = placed(box(0.01, 0.044, 0.38), [f.x + 0.006, f.y, 0]);
  const outer = union(plenumBox(0), merge(runners), flange);
  const mouth = placed(cylinder(THROTTLE.bore, 0.03, 'z', 32), [THROTTLE.x, THROTTLE.y, PLENUM.z1]);
  return subtract(outer, plenumBox(PLENUM.wall), merge(bores), mouth);
}

/** Throttle body on the front of the plenum, its motor on the side. */
export function throttleBodyGeometry(): THREE.BufferGeometry {
  const t = THROTTLE;
  const body = sweepPipe([v3(t.x, t.y, t.z0), v3(t.x, t.y, t.z1)], t.outer, t.bore, 1, 40);
  const motor = placed(box(0.036, 0.046, 0.036), [t.x + t.outer + 0.014, t.y, (t.z0 + t.z1) / 2]);
  const flange = sweepPipe([v3(t.x, t.y, t.z0), v3(t.x, t.y, t.z0 + 0.007)], t.outer + 0.008, t.outer - 0.001, 1, 40);
  return merge([body, motor, flange]);
}

/** Throttle plate with its spindle along X, centred on the origin, shut when it stands upright. */
export function throttlePlateGeometry(): THREE.BufferGeometry {
  const plate = cylinder(THROTTLE.bore - 0.0006, 0.002, 'z', 40);
  const spindle = cylinder(0.0035, 2 * THROTTLE.outer + 0.004, 'x', 10);
  return merge([plate, spindle]);
}

// ───────────────────────────── air box and charge air ─────────────────────────────

export const AIRBOX = { x0: -0.36, x1: -0.19, y0: 0.32, y1: 0.43, z0: 0.12, z1: 0.36 };

/** The turbocharger's axis: across from the engine, below the exhaust manifold. Its shaft lies along Z. */
export const TURBO = { x: -0.178, y: 0.158, zT: -0.012, zC: 0.074 };

/** Centre line of the hose from the air box down to the compressor's inlet. */
export function inletHosePath(): THREE.Vector3[] {
  const b = AIRBOX;
  const xb = (b.x0 + b.x1) / 2;
  return [v3(xb, b.y0 + 0.004, 0.2), v3(xb, 0.27, 0.2), v3(xb + 0.01, 0.215, 0.205), v3(-0.205, 0.17, 0.19), v3(TURBO.x, TURBO.y, 0.16), v3(TURBO.x, TURBO.y, TURBO.zC + 0.04)];
}

/** The hose, with the air-flow meter in its upper, straight part. */
export function inletHoseGeometry(): { hose: THREE.BufferGeometry; meter: THREE.BufferGeometry } {
  const p = inletHosePath();
  const hose = sweepPipe(p, 0.034, 0.03, 60, 24);
  const meter = merge([sweepPipe([v3(p[0].x, 0.282, p[0].z), v3(p[0].x, 0.31, p[0].z)], 0.039, 0.0335, 1, 24), placed(box(0.03, 0.026, 0.034), [p[0].x + 0.05, 0.296, p[0].z])]);
  return { hose, meter };
}

/** Air box with the filter element inside and a snorkel that takes its air from the front. */
export function airBoxGeometry(): { shell: THREE.BufferGeometry; element: THREE.BufferGeometry } {
  const b = AIRBOX;
  const cx = (b.x0 + b.x1) / 2;
  const cy = (b.y0 + b.y1) / 2;
  const cz = (b.z0 + b.z1) / 2;
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const d = b.z1 - b.z0;
  const outer = placed(box(w, h, d), [cx, cy, cz]);
  const inner = placed(box(w - 0.008, h - 0.008, d - 0.008), [cx, cy, cz]);
  const snorkel = sweepPipe([v3(cx - 0.03, cy, b.z1 - 0.002), v3(cx - 0.03, cy, b.z1 + 0.08)], 0.035, 0.031, 1, 24);
  const outlet = sweepPipe([v3(cx, b.y0 + 0.002, 0.2), v3(cx, b.y0 - 0.012, 0.2)], 0.037, 0.033, 1, 24);
  // a pleated paper panel lying across the box: the air comes in above it and leaves below
  const pleats: THREE.BufferGeometry[] = [];
  const n = 14;
  for (let i = 0; i < n; i++) pleats.push(placed(box(w - 0.02, 0.03, (d - 0.02) / n - 0.002), [cx, cy - 0.005, b.z0 + 0.01 + ((i + 0.5) * (d - 0.02)) / n]));
  return { shell: merge([hollow(outer, inner), snorkel, outlet]), element: merge(pleats) };
}

/** Where the air enters: in front of the snorkel. */
export function snorkelMouth(): THREE.Vector3 {
  const b = AIRBOX;
  return v3((b.x0 + b.x1) / 2 - 0.03, (b.y0 + b.y1) / 2, b.z1 + 0.08);
}

export const INTERCOOLER = { z: 0.72, t: 0.05, x: 0.27, y0: -0.2, y1: -0.05, tank: 0.04 };

/** The intercooler in front: a core of flat tubes and fins between two end tanks. */
export function intercoolerGeometry(): { core: THREE.BufferGeometry; tanks: THREE.BufferGeometry } {
  const c = INTERCOOLER;
  const h = c.y1 - c.y0;
  const yc = (c.y0 + c.y1) / 2;
  const fins: THREE.BufferGeometry[] = [placed(box(2 * c.x, h, c.t * 0.7), [0, yc, c.z])];
  const n = 12;
  for (let i = 0; i < n; i++) fins.push(placed(box(2 * c.x, 0.006, c.t), [0, c.y0 + ((i + 0.5) * h) / n, c.z]));
  const tanks = [1, -1].map((s) => placed(box(c.tank, h + 0.02, c.t + 0.012), [s * (c.x + c.tank / 2), yc, c.z]));
  return { core: merge(fins), tanks: merge(tanks) };
}

/** The hot pipe, from the compressor's outlet down and forward to the intercooler's left tank. */
export function hotPipePath(): THREE.Vector3[] {
  const t = TURBO;
  const c = INTERCOOLER;
  const yc = (c.y0 + c.y1) / 2;
  return [v3(t.x + 0.052, t.y - 0.048, t.zC - 0.002), v3(t.x + 0.05, t.y - 0.09, t.zC + 0.004), v3(-0.16, 0.01, 0.13), v3(-0.26, -0.08, 0.28), v3(-0.32, -0.12, 0.47), v3(-0.33, yc, 0.62), v3(-c.x - c.tank - 0.025, yc, c.z - 0.005), v3(-c.x - c.tank + 0.002, yc, c.z)];
}

/** The cold pipe, from the intercooler's right tank back and up to the throttle body. */
export function coldPipePath(): THREE.Vector3[] {
  const t = THROTTLE;
  const c = INTERCOOLER;
  const yc = (c.y0 + c.y1) / 2;
  return [v3(c.x + c.tank - 0.002, yc, c.z), v3(c.x + c.tank + 0.025, yc, c.z - 0.005), v3(0.335, -0.06, 0.6), v3(0.33, 0.12, 0.46), v3(0.25, 0.29, 0.34), v3(t.x, t.y, t.z1 + 0.06), v3(t.x, t.y, t.z1 - 0.004)];
}

export function chargePipeGeometry(path: THREE.Vector3[]): THREE.BufferGeometry {
  return sweepPipe(path, 0.03, 0.026, 72, 22);
}

// ───────────────────────────── high-pressure fuel ─────────────────────────────

/** The rail and its pressure sensor. */
export function railGeometry(): THREE.BufferGeometry {
  const r = RAIL;
  return merge([rodBetween(v3(r.x, r.y, r.z0), v3(r.x, r.y, r.z1), r.r, 16), placed(cylinder(0.008, 0.022, 'z', 6), [r.x, r.y, r.z1 + 0.01]), ...CYL_Z.map((z) => placed(cylinder(0.011, 0.016, 'x', 14), [r.x - 0.006, r.y, z]))]);
}

/** One injector, from its cup on the rail down its bore to the nozzle at the edge of the chamber. */
export function injectorGeometry(cyl: number): THREE.BufferGeometry {
  const z = CYL_Z[cyl];
  const at = (d: number) => INJECTOR.tip.clone().addScaledVector(INJECTOR.out, d).setZ(z);
  return merge([rodBetween(at(0.0), at(0.045), INJECTOR.bodyR - 0.0012, 14), rodBetween(at(0.045), at(INJECTOR.length), INJECTOR.bodyR + 0.0012, 14), placed(box(0.014, 0.012, 0.014), [0, 0, 0]).translate(at(0.052).x, at(0.052).y + 0.012, z)]);
}

/** Where the high-pressure pump stands: on a carrier on the rear of the head, over the exhaust camshaft's square lobe. */
export const HP_PUMP = { x: CAM_AXIS.exhaust.x, y0: CAM_AXIS.exhaust.y + 0.022, y1: CAM_AXIS.exhaust.y + 0.085, z: PUMP_LOBE.z, r: 0.021 };

export function hpPumpGeometry(): { body: THREE.BufferGeometry; carrier: THREE.BufferGeometry } {
  const p = HP_PUMP;
  const a = CAM_AXIS.exhaust;
  const body = merge([placed(cylinder(p.r, p.y1 - p.y0 - 0.02, 'y', 24), [p.x, (p.y0 + p.y1 + 0.02) / 2, p.z]), placed(box(0.06, 0.008, 0.05), [p.x, p.y0 + 0.024, p.z]), placed(cylinder(0.008, 0.03, 'x', 10), [p.x + 0.03, p.y1 - 0.02, p.z])]);
  // the carrier closes the end of the camshaft's trough and guides the plunger
  const carrier = subtract(placed(box(0.064, 0.07, 0.022), [a.x, a.y + 0.005, p.z - 0.002]), placed(cylinder(0.024, 0.03, 'z', 32), [a.x, a.y, p.z]));
  return { body, carrier: merge([carrier, placed(cylinder(0.0085, 0.024, 'y', 16), [p.x, p.y0 + 0.008, p.z])]) };
}

/** The plunger, standing on the lobe: a rod along +Y from its foot. */
export function plungerGeometry(): THREE.BufferGeometry {
  return merge([placed(cylinder(0.0055, 0.04, 'y', 14), [0, 0.02, 0]), placed(cylinder(0.009, 0.004, 'y', 18), [0, 0.002, 0])]);
}

/** The steel pipe from the pump's outlet over the back of the head to the rail. */
export function hpLinePath(): THREE.Vector3[] {
  const p = HP_PUMP;
  const r = RAIL;
  return [v3(p.x + 0.045, p.y1 - 0.02, p.z), v3(0.0, p.y1 - 0.02, p.z - 0.006), v3(0.07, COVER.y0 + 0.02, p.z - 0.008), v3(r.x, r.y + 0.03, r.z0 - 0.02), v3(r.x, r.y, r.z0 - 0.002)];
}

export function hpLineGeometry(): THREE.BufferGeometry {
  return sweepRod(hpLinePath(), 0.0035, 60, 8);
}
