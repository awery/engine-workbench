import * as THREE from 'three';
import { cylinder, gear, latheX, merge, placed, rodBetween, sweepRod, v3 } from '../../../core/geom';
import * as cell from '../../shared/testCell';
import { BOTTLE, INTERCOOLER, OIL_COOLER, RADIATOR, RAIL, STARTER } from './ancillaries';
import { END } from './housings';
import { FLYWHEEL } from './moving';

/** The test bed the engine stands on, the dynamometer behind it, and what the car would otherwise provide: fuel tank, battery and control unit. */

export const FLOOR_Y = -0.78;
export const BED = { x: 0.42, w: 0.06, top: -0.3, z0: -1.4, z1: 0.8 };

/** Two feet each side, on the front and on the rear housing. */
const FOOT_Z = END - 0.022;
export const MOUNTS: [number, number, number][] = [
  [0.108, -0.085, FOOT_Z],
  [-0.108, -0.085, FOOT_Z],
  [0.108, -0.085, -FOOT_Z],
  [-0.108, -0.085, -FOOT_Z],
];

export const bedGeometry = (): THREE.BufferGeometry =>
  cell.bedGeometry(BED, FLOOR_Y, {
    cross: [FOOT_Z, -FOOT_Z, -0.75, -1.07, RADIATOR.z, INTERCOOLER.z, BED.z0 + 0.08],
    posts: [
      { x: 0.25, z: RADIATOR.z, top: RADIATOR.y0 },
      { x: 0.2, z: INTERCOOLER.z, top: INTERCOOLER.y0 },
      { x: OIL_COOLER.x - 0.02, z: OIL_COOLER.z, top: OIL_COOLER.y0 },
    ],
    legs: [BED.z0 + 0.08, -0.62, 0.05, BED.z1 - 0.08],
    bottle: BOTTLE,
    radiator: RADIATOR,
  });
export const mountGeometry = () => cell.mountGeometry(MOUNTS, BED);

// ───────────────────────────── dynamometer ─────────────────────────────

export const DYNO = { z0: -1.08, z1: -0.74, r: 0.2, arm: 0.48 };
const SHAFT_Z = FLYWHEEL.z - 0.016;

/** The shaft from the flywheel to the dynamometer, with a flexible coupling at each end, and the dynamometer's toothed iron rotor on it. */
export function driveShaftGeometry(): { shaft: THREE.BufferGeometry; couplings: THREE.BufferGeometry; rotor: THREE.BufferGeometry } {
  const d = DYNO;
  const z0 = SHAFT_Z;
  const shaft = merge([
    placed(cylinder(0.052, 0.012, 'z', 28), [0, 0, z0 - 0.002]),
    rodBetween(v3(0, 0, z0 - 0.056), v3(0, 0, d.z1 + 0.088), 0.024, 20),
    placed(cylinder(0.05, 0.012, 'z', 24), [0, 0, z0 - 0.048]),
    placed(cylinder(0.05, 0.012, 'z', 24), [0, 0, d.z1 + 0.076]),
  ]);
  const doughnut = (z: number) =>
    latheX(
      [
        [z - 0.017, 0.022],
        [z - 0.017, 0.062],
        [z - 0.011, 0.07],
        [z + 0.011, 0.07],
        [z + 0.017, 0.062],
        [z + 0.017, 0.022],
      ],
      28,
    ).rotateY(-Math.PI / 2);
  const rotor = merge([gear(18, d.r - 0.052, 0.05, 0).translate(0, 0, (d.z0 + d.z1) / 2), rodBetween(v3(0, 0, d.z0 + 0.03), v3(0, 0, d.z1 + 0.072), 0.03, 24)]);
  return { shaft, couplings: merge([doughnut(z0 - 0.025), doughnut(d.z1 + 0.1)]), rotor };
}

export const shaftGuardGeometry = (): THREE.BufferGeometry => cell.shaftGuardGeometry((SHAFT_Z + DYNO.z1) / 2 - 0.02, BED);

// ───────────────────────────── fuel, battery, control unit ─────────────────────────────

export const TANK = { x: 0.66, y: -0.22, z: -0.42, w: 0.3, h: 0.34, d: 0.46, wall: 0.004 };
export const TANK_FUEL = cell.tankFuelLevel(TANK);

/** From the pump in the tank behind the flywheel and up to the rail on the other side of the engine. */
export function fuelLinePath(): THREE.Vector3[] {
  const t = TANK;
  const top = t.y + t.h / 2;
  return [v3(t.x - 0.05, top + 0.01, t.z - 0.12), v3(t.x - 0.06, top + 0.07, t.z - 0.13), v3(0.42, 0.08, -0.45), v3(0.18, 0.23, -0.32), v3(-0.06, 0.235, -0.25), v3(-0.19, 0.19, -0.215), v3(RAIL.x, RAIL.y, RAIL.z0 - 0.03), v3(RAIL.x, RAIL.y, RAIL.z0 - 0.002)];
}
export const fuelLineGeometry = (): THREE.BufferGeometry => sweepRod(fuelLinePath(), 0.004, 90, 10);

export const BATTERY = { x: -0.5, y: BED.top + 0.01 + 0.095, z: 0.02, w: 0.17, h: 0.19, d: 0.26 };

/** Heavy cables: battery positive under the engine to the starter, and the earth strap to the front housing. */
export function cablePaths(): { positive: THREE.Vector3[]; earth: THREE.Vector3[] } {
  const b = BATTERY;
  const top = b.y + b.h / 2 + 0.02;
  const s = STARTER;
  const end = v3(s.x + 0.004, s.y + 0.064, s.z0 + 0.078);
  return {
    positive: [v3(b.x + 0.04, top, b.z - 0.09), v3(b.x + 0.07, top + 0.02, b.z - 0.13), v3(-0.36, -0.27, -0.11), v3(0.03, -0.275, -0.1), v3(0.19, -0.215, -0.125), v3(0.217, -0.08, -0.13), v3(0.212, 0.08, -0.115), v3(0.196, end.y + 0.004, end.z + 0.02), end],
    earth: [v3(b.x + 0.04, top, b.z + 0.09), v3(b.x + 0.08, top + 0.03, b.z + 0.1), v3(-0.36, -0.2, 0.15), v3(-0.2, -0.17, 0.155), v3(-0.106, -0.12, END - 0.016)],
  };
}

export const ECU = { x: 0.5, y: 0.05, z: -0.06, w: 0.05, h: 0.16, d: 0.2 };
/** The wiring loom from the control unit to the coils, and on over the engine to injectors and throttle. */
export function loomPaths(): THREE.Vector3[][] {
  const e = ECU;
  const plug = v3(e.x - e.w / 2 - 0.02, e.y + 0.02, e.z);
  const fork = v3(0.36, 0.05, 0.01);
  return [
    [plug, v3(0.42, 0.07, -0.04), fork, v3(0.27, -0.06, 0.0), v3(0.2, -0.105, 0.0)],
    [fork, v3(0.27, 0.17, 0.01), v3(0.12, 0.225, 0.02), v3(-0.02, 0.215, 0.03), v3(-0.074, 0.24, 0.05)],
  ];
}
export const loomGeometry = (): THREE.BufferGeometry => merge(loomPaths().map((p) => sweepRod(p, 0.0075, 50, 10)));
