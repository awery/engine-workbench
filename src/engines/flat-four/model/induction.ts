import * as THREE from 'three';
import { box, cylinder, latheX, merge, placed, rodBetween, subtract, sweepPipe, v3 } from '../../../core/geom';
import { CYL_Z, EXHAUST, INTAKE, SIDE, type ValveSpec } from '../params';
import { CASE, PLENUM } from './crankcase';
import { CYL } from './cylinder';

/**
 * Induction system: air filter, air box with the carburettor-heat doors, the
 * updraught carburettor under the sump and the four intake pipes.
 */

/** Position of a port flange in engine coordinates. */
export function portPosition(cyl: number, v: ValveSpec): THREE.Vector3 {
  return v3(SIDE[cyl] * CYL.portX, CYL.portY, CYL_Z[cyl] + SIDE[cyl] * v.z);
}

export const CARB = {
  z: PLENUM.riserZ,
  top: CASE.sumpBottom - 0.002,
  bottom: -0.305,
  throttleY: -0.24,
  venturiY: -0.278,
  boreR: 0.024,
  throatR: 0.0165,
  bowlX: 0.078,
  bowlY: -0.262,
  bowlSize: [0.066, 0.06, 0.072] as [number, number, number],
};

/** Carburettor barrel: throttle bore above, venturi below. Air flows upward through it. */
export function carbBodyGeometry(): THREE.BufferGeometry {
  const { top, bottom, venturiY, boreR, throatR } = CARB;
  const g = latheX(
    [
      [top, boreR],
      [-0.262, boreR],
      [venturiY + 0.006, throatR + 0.001],
      [venturiY, throatR],
      [venturiY - 0.006, throatR + 0.0012],
      [bottom, 0.0265],
      [bottom, 0.037],
      [-0.29, 0.035],
      [top - 0.01, 0.035],
      [top - 0.01, 0.047],
      [top, 0.047],
    ],
    40,
  );
  // lathe axis X -> Y
  g.rotateZ(Math.PI / 2);
  return g.translate(0, 0, CARB.z);
}

/** Float bowl beside the barrel, hollow. */
export function floatBowlGeometry(): THREE.BufferGeometry {
  const [w, h, d] = CARB.bowlSize;
  const outer = placed(box(w, h, d), [CARB.bowlX, CARB.bowlY, CARB.z]);
  const inner = placed(box(w - 0.008, h - 0.008, d - 0.008), [CARB.bowlX, CARB.bowlY, CARB.z]);
  const shell = subtract(outer, inner);
  // bridge to the barrel and the inlet fitting on top
  const bridge = placed(box(0.012, 0.03, 0.03), [0.04, CARB.bowlY - 0.008, CARB.z]);
  return merge([shell, bridge]);
}

export const BOWL_FUEL = {
  x: CARB.bowlX,
  z: CARB.z,
  floor: CARB.bowlY - CARB.bowlSize[1] / 2 + 0.0045,
  width: CARB.bowlSize[0] - 0.009,
  depth: CARB.bowlSize[2] - 0.009,
  fullHeight: 0.036,
};

/** Unit-height block of fuel standing on y = 0. */
export function bowlFuelGeometry(): THREE.BufferGeometry {
  return box(BOWL_FUEL.width, 1, BOWL_FUEL.depth).translate(BOWL_FUEL.x, 0.5, BOWL_FUEL.z);
}

/** Float, centred on the origin, axis along Z. */
export function floatGeometry(): THREE.BufferGeometry {
  return merge([cylinder(0.0125, 0.05, 'z', 20), placed(box(0.03, 0.003, 0.006), [-0.02, 0.008, 0])]);
}

/** Main discharge nozzle: from the bottom of the bowl up into the venturi throat. */
export function nozzleGeometry(): THREE.BufferGeometry {
  return sweepPipe(
    [v3(0.05, BOWL_FUEL.floor + 0.004, CARB.z), v3(0.03, CARB.venturiY - 0.014, CARB.z), v3(0.006, CARB.venturiY - 0.014, CARB.z), v3(0, CARB.venturiY - 0.006, CARB.z), v3(0, CARB.venturiY + 0.004, CARB.z)],
    0.0036,
    0.002,
    24,
    10,
  );
}
export const NOZZLE_PATH = [v3(0.05, BOWL_FUEL.floor + 0.004, CARB.z), v3(0.03, CARB.venturiY - 0.014, CARB.z), v3(0.006, CARB.venturiY - 0.014, CARB.z), v3(0, CARB.venturiY - 0.004, CARB.z), v3(0, CARB.venturiY + 0.012, CARB.z)];

/** Throttle plate centred on the origin, lying flat (closed) with its shaft along X. */
export function throttlePlateGeometry(): THREE.BufferGeometry {
  return merge([cylinder(CARB.boreR - 0.0007, 0.0018, 'y', 32), rodBetween(v3(-0.05, 0, 0), v3(0.036, 0, 0), 0.0032, 10)]);
}

/** Lever on the end of the throttle shaft. */
export function leverArmGeometry(length = 0.04): THREE.BufferGeometry {
  return merge([placed(box(0.004, length, 0.012), [0, length / 2, 0]), cylinder(0.008, 0.006, 'x', 12), placed(cylinder(0.004, 0.008, 'x', 8), [0, length - 0.004, 0])]);
}

export const AIRBOX = { x: 0.054, y0: -0.374, y1: CARB.bottom, z0: -0.062, z1: 0.15, hotY: -0.34 };

/** Air box under the carburettor: cold air from the filter at the front, hot air from the exhaust shroud at the rear. */
export function airBoxGeometry(): THREE.BufferGeometry {
  const { x, y0, y1, z0, z1, hotY } = AIRBOX;
  const h = y1 - y0;
  const len = z1 - z0;
  const outer = placed(box(x * 2, h, len), [0, y0 + h / 2, z0 + len / 2]);
  const inner = placed(box(x * 2 - 0.006, h - 0.006, len - 0.006), [0, y0 + h / 2, z0 + len / 2]);
  const top = placed(cylinder(0.028, 0.03, 'y', 24), [0, y1, CARB.z]);
  const front = placed(box(x * 2 - 0.016, h - 0.016, 0.03), [0, y0 + h / 2, z1]);
  const rear = placed(cylinder(0.021, 0.03, 'z', 20), [0, hotY, z0]);
  const shell = subtract(outer, inner, top, front, rear);
  const stub = sweepPipe([v3(0, hotY, z0 - 0.022), v3(0, hotY, z0 + 0.001)], 0.0245, 0.021, 1, 20);
  return merge([shell, stub]);
}

/** Pleated paper element of the air filter, at the front of the air box. */
export function airFilterGeometry(): { frame: THREE.BufferGeometry; element: THREE.BufferGeometry } {
  const { x, y0, y1, z1 } = AIRBOX;
  const h = y1 - y0;
  const cy = y0 + h / 2;
  const depth = 0.04;
  const frame = subtract(placed(box(x * 2 + 0.012, h + 0.012, depth), [0, cy, z1 + depth / 2]), placed(box(x * 2 - 0.012, h - 0.012, depth + 0.02), [0, cy, z1 + depth / 2]));
  const pleats: THREE.BufferGeometry[] = [];
  const n = 17;
  for (let i = 0; i < n; i++) {
    const px = -x + 0.008 + (i / (n - 1)) * (x * 2 - 0.016);
    pleats.push(placed(box(0.0032, h - 0.013, depth - 0.008), [px, cy, z1 + depth / 2], [0, i % 2 ? 0.22 : -0.22, 0]));
  }
  return { frame, element: merge(pleats) };
}

/** A flat door for the carburettor-heat valve, hinged along its top edge (the X axis), hanging down. */
export function airDoorGeometry(height: number): THREE.BufferGeometry {
  return merge([placed(box(AIRBOX.x * 2 - 0.012, height, 0.002), [0, -height / 2, 0]), rodBetween(v3(-AIRBOX.x + 0.004, 0, 0), v3(AIRBOX.x - 0.004, 0, 0), 0.003, 8)]);
}

/** Centre line of the intake pipe of a cylinder, from inside the plenum to the port flange. */
export function intakePipePath(cyl: number): THREE.Vector3[] {
  const s = SIDE[cyl];
  const port = portPosition(cyl, INTAKE);
  const zMin = PLENUM.zMid - PLENUM.len / 2 + 0.03;
  const zMax = PLENUM.zMid + PLENUM.len / 2 - 0.03;
  const z0 = Math.max(zMin, Math.min(zMax, port.z));
  const y = -0.181;
  return [
    v3(s * 0.022, y, z0),
    v3(s * 0.075, y, z0),
    v3(s * 0.15, y + 0.002, z0 + (port.z - z0) * 0.55),
    v3(s * 0.255, y + 0.012, port.z),
    v3(s * 0.299, y + 0.034, port.z),
    v3(port.x, port.y - 0.002, port.z),
  ];
}

export const INTAKE_PIPE = { outer: 0.0215, inner: 0.0195 };

export function intakePipeGeometry(cyl: number): THREE.BufferGeometry {
  const path = intakePipePath(cyl);
  const pipe = sweepPipe(path, INTAKE_PIPE.outer, INTAKE_PIPE.inner, 40, 20);
  const port = path[path.length - 1];
  // flange at the head and the hose connector at the sump
  const flange = sweepPipe([v3(port.x, port.y - 0.006, port.z), v3(port.x, port.y + 0.0005, port.z)], 0.03, INTAKE_PIPE.inner, 1, 20);
  const s = SIDE[cyl];
  const clamp = sweepPipe([v3(s * 0.106, path[1].y, path[1].z), v3(s * 0.132, path[1].y, path[1].z + (path[2].z - path[1].z) * 0.25)], 0.0245, INTAKE_PIPE.inner, 1, 20);
  return merge([pipe, flange, clamp]);
}

/** Riser from the carburettor into the plenum (the hole through the sump floor). */
export function riserGeometry(): THREE.BufferGeometry {
  return sweepPipe([v3(0, CARB.top - 0.001, CARB.z), v3(0, PLENUM.y0 + 0.006, CARB.z)], 0.028, CARB.boreR, 1, 24);
}

export { EXHAUST };
