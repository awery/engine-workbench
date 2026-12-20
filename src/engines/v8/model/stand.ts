import * as THREE from 'three';
import { box, circleHole, cylinder, extrude, gear, hollow, latheX, merge, placed, rodBetween, sweepRod, v3 } from '../../../core/geom';
import { BLOCK } from './block';
import { BOTTLE, RADIATOR, STARTER } from './ancillaries';
import { RAIL } from './induction';
import { FLYWHEEL } from './moving';

/**
 * The test bed, in engine coordinates: the frame the engine stands on, the
 * dynamometer that loads it, and what a car would otherwise provide: fuel
 * tank, battery and the engine control unit.
 */

export const FLOOR_Y = -0.78;
const BED = { x: 0.42, w: 0.06, top: -0.3, z0: -1.62, z1: 0.86 };

/** Where the engine is held: two feet each side of the block. */
export const MOUNTS: [number, number, number][] = [
  [BLOCK.skirtX, -0.03, 0.12],
  [-BLOCK.skirtX, -0.03, 0.12],
  [BLOCK.skirtX, -0.03, -0.03],
  [-BLOCK.skirtX, -0.03, -0.03],
];

export function bedGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const b = BED;
  const yc = b.top - b.w / 2;
  const len = b.z1 - b.z0;
  const zc = (b.z0 + b.z1) / 2;
  for (const s of [1, -1]) {
    parts.push(placed(box(b.w, b.w, len), [s * b.x, yc, zc]));
    for (const z of [b.z0 + 0.08, -0.75, 0.0, b.z1 - 0.08]) {
      parts.push(placed(box(b.w, b.top - b.w - FLOOR_Y, b.w), [s * b.x, (b.top - b.w + FLOOR_Y) / 2, z]));
      parts.push(placed(cylinder(0.05, 0.014, 'y', 16), [s * b.x, FLOOR_Y + 0.007, z]));
    }
  }
  // cross members: under the engine feet, the dynamometer and the radiator
  for (const z of [0.12, -0.03, -0.6, -0.95, RADIATOR.z, b.z0 + 0.08]) parts.push(placed(box(2 * b.x - b.w, b.w, b.w), [0, yc, z]));
  // radiator posts and the bracket of the expansion bottle
  for (const s of [1, -1]) parts.push(placed(box(0.03, RADIATOR.y0 - b.top, 0.03), [s * 0.24, (RADIATOR.y0 + b.top) / 2, RADIATOR.z]));
  parts.push(rodBetween(v3(-RADIATOR.x - 0.02, BOTTLE.y0 - 0.004, RADIATOR.z - 0.02), v3(BOTTLE.x, BOTTLE.y0 - 0.004, BOTTLE.z), 0.008, 6));
  return merge(parts);
}

/** The four engine feet: a strut from the bed to each side of the block, on a rubber block. */
export function mountGeometry(): { struts: THREE.BufferGeometry; rubbers: THREE.BufferGeometry } {
  const struts: THREE.BufferGeometry[] = [];
  const rubbers: THREE.BufferGeometry[] = [];
  for (const [x, y, z] of MOUNTS) {
    const s = Math.sign(x);
    const foot = v3(s * 0.3, BED.top, z);
    const head = v3(x + s * 0.04, y, z);
    struts.push(rodBetween(foot, head, 0.016, 10));
    struts.push(placed(box(0.09, 0.012, 0.08), [s * 0.3, BED.top + 0.006, z]));
    struts.push(placed(box(0.012, 0.07, 0.07), [x + s * 0.006, y, z]));
    rubbers.push(placed(cylinder(0.026, 0.03, 'x', 16), [x + s * 0.027, y, z]));
  }
  return { struts: merge(struts), rubbers: merge(rubbers) };
}

// ───────────────────────────── dynamometer ─────────────────────────────

export const DYNO = { z0: -0.98, z1: -0.64, r: 0.2, arm: 0.48 };

/** Housing of the dynamometer. It is hung in bearings so that it is free to turn, and only the torque arm holds it still. */
export function dynoHousingGeometry(): { housing: THREE.BufferGeometry; coils: THREE.BufferGeometry; arm: THREE.BufferGeometry } {
  const d = DYNO;
  const housing = latheX(
    [
      [d.z0, 0.04],
      [d.z0, d.r],
      [d.z1, d.r],
      [d.z1, 0.04],
      [d.z1 - 0.04, 0.04],
      [d.z1 - 0.04, d.r - 0.03],
      [d.z0 + 0.04, d.r - 0.03],
      [d.z0 + 0.04, 0.04],
    ],
    56,
  ).rotateY(-Math.PI / 2);
  const trunnions = [d.z0 - 0.03, d.z1 + 0.03].map((z) =>
    latheX(
      [
        [z - 0.03, 0.04],
        [z - 0.03, 0.065],
        [z + 0.03, 0.065],
        [z + 0.03, 0.04],
      ],
      32,
    ).rotateY(-Math.PI / 2),
  );
  const fins = Array.from({ length: 9 }, (_, k) =>
    latheX(
      [
        [d.z0 + 0.05 + k * 0.03, d.r - 0.001],
        [d.z0 + 0.05 + k * 0.03, d.r + 0.012],
        [d.z0 + 0.058 + k * 0.03, d.r + 0.012],
        [d.z0 + 0.058 + k * 0.03, d.r - 0.001],
      ],
      56,
    ).rotateY(-Math.PI / 2),
  );
  // the field coils either side of the rotor
  const coil = (z: number) =>
    latheX(
      [
        [z - 0.022, 0.085],
        [z - 0.022, d.r - 0.04],
        [z + 0.022, d.r - 0.04],
        [z + 0.022, 0.085],
      ],
      48,
    ).rotateY(-Math.PI / 2);
  const zc = (d.z0 + d.z1) / 2;
  const arm = merge([placed(box(d.arm - d.r + 0.03, 0.035, 0.05), [(d.arm + d.r - 0.03) / 2, 0, zc]), placed(cylinder(0.016, 0.06, 'z', 12), [d.arm, 0, zc])]);
  return { housing: merge([housing, ...trunnions, ...fins]), coils: merge([coil(d.z0 + 0.075), coil(d.z1 - 0.075)]), arm };
}

/** The pedestals that carry the housing's bearings. */
export function dynoCradleGeometry(): THREE.BufferGeometry {
  const d = DYNO;
  const s = new THREE.Shape();
  const top = 0.09;
  s.moveTo(-0.24, BED.top);
  s.lineTo(0.24, BED.top);
  s.lineTo(0.1, top);
  s.lineTo(-0.1, top);
  s.closePath();
  s.holes.push(circleHole(0, 0, 0.066));
  const plate = extrude(s, 0.03, 0, 28).translate(0, 0, -0.015);
  const base = placed(box(2 * BED.x - BED.w, 0.012, 0.5), [0, BED.top + 0.006, (d.z0 + d.z1) / 2]);
  return merge([plate.clone().translate(0, 0, d.z0 - 0.03), plate.clone().translate(0, 0, d.z1 + 0.03), base]);
}

/** The load cell between the torque arm and the bed: the one place the engine's torque is felt, and so where it is measured. */
export function loadCellGeometry(): { link: THREE.BufferGeometry; cell: THREE.BufferGeometry } {
  const d = DYNO;
  const zc = (d.z0 + d.z1) / 2;
  const link = merge([rodBetween(v3(d.arm, -0.02, zc), v3(d.arm, BED.top + 0.012, zc), 0.007, 8), placed(box(0.09, 0.012, 0.09), [d.arm, BED.top + 0.006, zc]), placed(box(d.arm - BED.x + 0.06, 0.02, 0.06), [(d.arm + BED.x) / 2, BED.top - 0.01, zc])]);
  const cell = placed(box(0.05, 0.07, 0.03), [d.arm, (BED.top - 0.02) / 2, zc]);
  return { link, cell };
}

/** Rotor of the dynamometer: a toothed iron wheel turning between the field coils. Centred on the origin. */
export function dynoRotorGeometry(): THREE.BufferGeometry {
  return gear(18, DYNO.r - 0.052, 0.05, 0.03);
}

/** The shaft from the flywheel to the dynamometer, with a flexible coupling at each end. On the crank axis. */
export function driveShaftGeometry(): { shaft: THREE.BufferGeometry; couplings: THREE.BufferGeometry } {
  const d = DYNO;
  const zf = FLYWHEEL.z - 0.008;
  const shaft = merge([rodBetween(v3(0, 0, zf), v3(0, 0, d.z0 - 0.07), 0.024, 20), placed(cylinder(0.06, 0.012, 'z', 24), [0, 0, zf - 0.008]), placed(cylinder(0.06, 0.012, 'z', 24), [0, 0, d.z1 + 0.075])]);
  const doughnut = (z: number) =>
    latheX(
      [
        [z - 0.02, 0.026],
        [z - 0.02, 0.07],
        [z - 0.012, 0.078],
        [z + 0.012, 0.078],
        [z + 0.02, 0.07],
        [z + 0.02, 0.026],
      ],
      28,
    ).rotateY(-Math.PI / 2);
  return { shaft, couplings: merge([doughnut(zf - 0.034), doughnut(d.z1 + 0.102)]) };
}

/** Hoop over the spinning shaft. */
export function shaftGuardGeometry(): THREE.BufferGeometry {
  const zc = (FLYWHEEL.z + DYNO.z1) / 2 - 0.01;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = Math.PI * (i / 16);
    pts.push(v3(0.13 * Math.cos(a), 0.13 * Math.sin(a), zc));
  }
  const hoop = [v3(0.13, BED.top, zc), ...pts, v3(-0.13, BED.top, zc)];
  return merge([-0.1, 0.1].map((dz) => sweepRod(hoop.map((p) => v3(p.x, p.y, p.z + dz)), 0.006, 60, 8)));
}

// ───────────────────────────── fuel, battery, control unit ─────────────────────────────

export const TANK = { x: 0.66, y: -0.22, z: -0.32, w: 0.3, h: 0.34, d: 0.46, wall: 0.004 };
export const TANK_FUEL = { floor: TANK.y - TANK.h / 2 + TANK.wall, fullHeight: TANK.h - 2 * TANK.wall - 0.02 };

export function tankGeometry(): { shell: THREE.BufferGeometry; cap: THREE.BufferGeometry; pump: THREE.BufferGeometry; frame: THREE.BufferGeometry } {
  const t = TANK;
  const outer = placed(box(t.w, t.h, t.d), [t.x, t.y, t.z]);
  const inner = placed(box(t.w - 2 * t.wall, t.h - 2 * t.wall, t.d - 2 * t.wall), [t.x, t.y, t.z]);
  const top = t.y + t.h / 2;
  const cap = placed(cylinder(0.03, 0.018, 'y', 20), [t.x + 0.06, top + 0.009, t.z + 0.14]);
  // the electric pump stands in the fuel, which keeps it cool
  const pump = merge([placed(cylinder(0.022, 0.2, 'y', 18), [t.x - 0.05, t.y - 0.05, t.z - 0.12]), placed(cylinder(0.04, 0.01, 'y', 20), [t.x - 0.05, top + 0.005, t.z - 0.12]), placed(cylinder(0.03, 0.02, 'y', 16), [t.x - 0.05, TANK_FUEL.floor + 0.012, t.z - 0.12])]);
  const legs: THREE.BufferGeometry[] = [placed(box(t.w + 0.02, 0.01, t.d + 0.02), [t.x, t.y - t.h / 2 - 0.005, t.z])];
  const bottom = t.y - t.h / 2 - 0.01;
  for (const sx of [1, -1]) for (const sz of [1, -1]) legs.push(placed(box(0.03, bottom - FLOOR_Y, 0.03), [t.x + sx * (t.w / 2 - 0.015), (bottom + FLOOR_Y) / 2, t.z + sz * (t.d / 2 - 0.015)]));
  return { shell: hollow(outer, inner), cap, pump, frame: merge(legs) };
}

/** Fuel in the tank: a unit-height block to be scaled to the level. */
export function tankFuelGeometry(): THREE.BufferGeometry {
  const t = TANK;
  return box(t.w - 2 * t.wall - 0.002, 1, t.d - 2 * t.wall - 0.002).translate(t.x, 0.5, t.z);
}

/** Centre line of the fuel line from the pump in the tank to the rear end of the left fuel rail. */
export function fuelLinePath(): THREE.Vector3[] {
  const t = TANK;
  const top = t.y + t.h / 2;
  return [v3(t.x - 0.05, top + 0.01, t.z - 0.12), v3(t.x - 0.06, top + 0.07, t.z - 0.13), v3(0.44, 0.2, -0.33), v3(0.26, 0.33, -0.3), v3(0.12, 0.325, -0.265), v3(RAIL.x, RAIL.y + 0.004, RAIL.z0 - 0.034), v3(RAIL.x, RAIL.y, RAIL.z0 - 0.012)];
}

export function fuelLineGeometry(): THREE.BufferGeometry {
  return sweepRod(fuelLinePath(), 0.0045, 80, 10);
}

export const BATTERY = { x: -0.445, y: -0.205, z: 0.3, w: 0.17, h: 0.19, d: 0.26 };

export function batteryGeometry(): { case: THREE.BufferGeometry; posts: THREE.BufferGeometry } {
  const b = BATTERY;
  const body = placed(box(b.w, b.h, b.d), [b.x, b.y, b.z]);
  const lid = placed(box(b.w + 0.006, 0.02, b.d + 0.006), [b.x, b.y + b.h / 2 - 0.012, b.z]);
  const posts = merge([-1, 1].map((s) => placed(cylinder(0.009, 0.02, 'y', 12), [b.x + 0.04, b.y + b.h / 2 + 0.01, b.z + s * 0.09])));
  return { case: merge([body, lid]), posts };
}

/** Heavy cables: battery positive to the starter, and the earth strap to the block. */
export function cablePaths(): { positive: THREE.Vector3[]; earth: THREE.Vector3[] } {
  const b = BATTERY;
  const top = b.y + b.h / 2 + 0.02;
  const sol = v3(STARTER.x - 0.029, STARTER.y - 0.04, STARTER.z0 + 0.1);
  return {
    positive: [v3(b.x + 0.04, top, b.z - 0.09), v3(b.x + 0.07, top + 0.02, b.z - 0.16), v3(-0.36, -0.2, 0.0), v3(-0.3, -0.17, -0.1), v3(sol.x - 0.03, sol.y - 0.02, sol.z + 0.02), sol],
    earth: [v3(b.x + 0.04, top, b.z + 0.09), v3(b.x + 0.09, top + 0.03, b.z + 0.06), v3(-0.25, -0.05, 0.24), v3(-BLOCK.skirtX - 0.002, -0.01, 0.2)],
  };
}

export const ECU = { x: -0.47, y: 0.02, z: -0.2, w: 0.05, h: 0.16, d: 0.2 };

export function ecuGeometry(): { box: THREE.BufferGeometry; post: THREE.BufferGeometry } {
  const e = ECU;
  const body = placed(box(e.w, e.h, e.d), [e.x, e.y, e.z]);
  const ribs = Array.from({ length: 7 }, (_, k) => placed(box(0.008, e.h - 0.02, 0.006), [e.x - e.w / 2 - 0.004, e.y, e.z - e.d / 2 + 0.025 + k * 0.025]));
  const plug = placed(box(0.02, 0.05, 0.09), [e.x + e.w / 2 + 0.01, e.y + 0.02, e.z]);
  const post = placed(box(0.03, e.y - e.h / 2 - BED.top, 0.03), [-BED.x, (e.y - e.h / 2 + BED.top) / 2, e.z]);
  const shelf = placed(box(0.09, 0.008, e.d), [e.x + 0.01, e.y - e.h / 2 - 0.004, e.z]);
  return { box: merge([body, ...ribs, plug]), post: merge([post, shelf]) };
}

/** The wiring loom from the control unit to the back of the engine, where it fans out to coils, injectors and sensors. */
export function loomPath(): THREE.Vector3[] {
  const e = ECU;
  return [v3(e.x + e.w / 2 + 0.02, e.y + 0.02, e.z), v3(e.x + 0.1, e.y + 0.12, e.z - 0.04), v3(-0.3, 0.36, -0.27), v3(-0.14, 0.42, -0.275), v3(-0.03, 0.36, -0.262), v3(0, 0.33, -0.225)];
}

export function loomGeometry(): THREE.BufferGeometry {
  return sweepRod(loomPath(), 0.009, 70, 10);
}
