import * as THREE from 'three';
import { box, cylinder, extrude, hollow, merge, placed, rodBetween, roundedRect, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import { N_CYL } from '../params';
import { INTAKE_FLANGE, cylToEngine } from './layout';

/**
 * Induction and fuel, in engine coordinates: air box, duct, throttle body,
 * the intake manifold in the valley with a runner to each port, and the two
 * fuel rails with an injector for every cylinder.
 */

export const PLENUM = { x: 0.062, y0: 0.312, y1: 0.388, z0: -0.215, z1: 0.222, wall: 0.004 };
export const RUNNER = { outer: 0.0195, inner: 0.016 };
export const THROTTLE = { y: 0.35, z0: PLENUM.z1, z1: PLENUM.z1 + 0.06, bore: 0.04, outer: 0.05 };
export const RAIL = { x: 0.073, y: 0.293, z0: -0.2, z1: 0.206, r: 0.009 };

/** Centre line of a runner from inside the plenum to the port flange on the head. */
export function runnerPath(cyl: number, into = 0): THREE.Vector3[] {
  const f = INTAKE_FLANGE;
  const flange = cylToEngine(cyl, f);
  const before = cylToEngine(cyl, v3(f.x, f.y + 0.016, f.z));
  const s = Math.sign(flange.x);
  const z = flange.z;
  const pts = [v3(s * 0.035, 0.352, z), v3(s * 0.078, 0.35, z), v3(s * 0.103, 0.328, z), v3(s * 0.1045, 0.294, z), before, flange];
  if (into > 0) pts.push(cylToEngine(cyl, v3(f.x, f.y - into, f.z)));
  return pts;
}

function plenumBox(inset: number): THREE.BufferGeometry {
  const p = PLENUM;
  const w = 2 * (p.x - inset);
  const h = p.y1 - p.y0 - 2 * inset;
  const len = p.z1 - p.z0 - 2 * inset;
  return extrude(roundedRect(w, h, 0.022 - inset), len, 0, 10).translate(0, (p.y0 + p.y1) / 2, p.z0 + inset);
}

/** The intake manifold: a plenum over the valley, with eight runners curving down to the ports. */
export function manifoldGeometry(): THREE.BufferGeometry {
  const cyls = Array.from({ length: N_CYL }, (_, i) => i);
  const outer = union(plenumBox(0), merge(cyls.map((i) => sweepRod(runnerPath(i), RUNNER.outer, 26, 18))));
  const inner = merge(cyls.map((i) => sweepRod(runnerPath(i, 0.004), RUNNER.inner, 26, 16)));
  const mouth = placed(cylinder(THROTTLE.bore, 0.03, 'z', 32), [0, THROTTLE.y, PLENUM.z1]);
  return subtract(outer, plenumBox(PLENUM.wall), inner, mouth);
}

/** Throttle body on the front of the plenum. */
export function throttleBodyGeometry(): THREE.BufferGeometry {
  const t = THROTTLE;
  const body = sweepPipe([v3(0, t.y, t.z0), v3(0, t.y, t.z1)], t.outer, t.bore, 1, 40);
  // the motor that turns the plate, on its side
  const motor = placed(box(0.04, 0.05, 0.04), [t.outer + 0.016, t.y, (t.z0 + t.z1) / 2]);
  const flange = sweepPipe([v3(0, t.y, t.z0), v3(0, t.y, t.z0 + 0.008)], t.outer + 0.008, t.outer - 0.001, 1, 40);
  return merge([body, motor, flange]);
}

/** Throttle plate with its spindle along X, centred on the origin, shut when it stands upright. */
export function throttlePlateGeometry(): THREE.BufferGeometry {
  const plate = cylinder(THROTTLE.bore - 0.0006, 0.002, 'z', 40);
  const spindle = cylinder(0.004, 2 * THROTTLE.outer + 0.004, 'x', 10);
  return merge([plate, spindle]);
}

export const AIRBOX = { x0: 0.27, x1: 0.47, y0: 0.29, y1: 0.44, z0: 0.34, z1: 0.54 };

/** Centre line of the duct from the air box to the throttle body. */
export function ductPath(): THREE.Vector3[] {
  const t = THROTTLE;
  const b = AIRBOX;
  const y = (b.y0 + b.y1) / 2;
  const z = (b.z0 + b.z1) / 2;
  return [v3(b.x0 - 0.004, y, z), v3(0.2, y, z), v3(0.09, t.y + 0.004, z - 0.03), v3(0.012, t.y, t.z1 + 0.07), v3(0, t.y, t.z1 + 0.03), v3(0, t.y, t.z1 - 0.012)];
}

export function ductGeometry(): { duct: THREE.BufferGeometry; meter: THREE.BufferGeometry } {
  const p = ductPath();
  const duct = sweepPipe(p, 0.047, 0.042, 60, 28);
  // the air flow meter, a short collar in the straight part of the duct
  const meter = merge([sweepPipe([v3(0.205, p[0].y, p[0].z), v3(0.25, p[0].y, p[0].z)], 0.053, 0.0465, 1, 28), placed(box(0.03, 0.03, 0.04), [0.2275, p[0].y + 0.06, p[0].z])]);
  return { duct, meter };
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
  const snorkel = sweepPipe([v3(b.x1 - 0.05, cy - 0.02, b.z1 - 0.002), v3(b.x1 - 0.05, cy - 0.02, b.z1 + 0.09)], 0.04, 0.036, 1, 24);
  const clips = [-1, 1].map((s) => placed(box(0.012, 0.03, 0.012), [cx + s * 0.06, cy, b.z0 - 0.004]));
  // a pleated paper panel across the box, between the snorkel side and the duct side
  const pleats: THREE.BufferGeometry[] = [];
  const n = 14;
  for (let i = 0; i < n; i++) pleats.push(placed(box(0.008, h - 0.02, (d - 0.02) / n - 0.002), [cx + 0.025, cy, b.z0 + 0.01 + ((i + 0.5) * (d - 0.02)) / n]));
  return { shell: merge([hollow(outer, inner), snorkel, ...clips]), element: merge(pleats) };
}

/** Where the air enters: in front of the snorkel. */
export function snorkelMouth(): THREE.Vector3 {
  const b = AIRBOX;
  return v3(b.x1 - 0.05, (b.y0 + b.y1) / 2 - 0.02, b.z1 + 0.09);
}

/** The two fuel rails and the pipe that joins them across the front. */
export function fuelRailGeometry(): THREE.BufferGeometry {
  const r = RAIL;
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) parts.push(rodBetween(v3(s * r.x, r.y, r.z0), v3(s * r.x, r.y, r.z1), r.r, 14));
  parts.push(sweepRod([v3(r.x, r.y, r.z1 - 0.004), v3(r.x - 0.012, r.y, r.z1 + 0.01), v3(-r.x + 0.012, r.y, r.z1 + 0.01), v3(-r.x, r.y, r.z1 - 0.004)], 0.005, 30, 10));
  // the pressure sensor on the end of the left rail
  parts.push(placed(cylinder(0.008, 0.02, 'z', 6), [r.x, r.y, r.z0 - 0.01]));
  return merge(parts);
}

/** Where a cylinder's injector sits: its inlet on the rail and its nozzle in the runner, aimed at the back of the intake valve. */
export function injectorLine(cyl: number): { rail: THREE.Vector3; nozzle: THREE.Vector3 } {
  const p = runnerPath(cyl);
  const nozzle = p[4];
  const s = Math.sign(nozzle.x);
  return { rail: v3(s * RAIL.x, RAIL.y, nozzle.z), nozzle };
}

export function injectorGeometry(cyl: number): THREE.BufferGeometry {
  const { rail, nozzle } = injectorLine(cyl);
  const dir = nozzle.clone().sub(rail);
  const len = dir.length();
  dir.normalize();
  const at = (d: number) => rail.clone().addScaledVector(dir, d);
  return merge([rodBetween(at(0.006), at(len - 0.012), 0.0078, 12), rodBetween(at(len - 0.012), at(len - 0.002), 0.0045, 10), placed(box(0.012, 0.014, 0.012), [0, 0, 0]).translate(at(0.016).x, at(0.016).y + 0.011, at(0.016).z)]);
}
