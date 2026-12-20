import * as THREE from 'three';
import { box, cylinder, extrude, merge, placed, rodBetween, roundedRect, sweepRod, v3 } from '../../../core/geom';
import { INTAKE, SIDE } from '../params';
import { FUEL_PUMP, STARTER } from './accessories';
import { MOUNT_LUGS } from './crankcase';
import { CARB, portPosition } from './induction';

/**
 * The test stand: firewall, tubular engine mount, frame, and the "airframe"
 * systems the engine needs to run: fuel tank, selector valve, strainer, boost
 * pump, primer, battery and their lines.
 */

export const FIREWALL = { z: -0.47, w: 0.84, y0: -0.45, y1: 0.42, t: 0.004 };
export const FLOOR_Y = -1.3;

export function firewallGeometry(): THREE.BufferGeometry {
  const f = FIREWALL;
  const h = f.y1 - f.y0;
  const plate = extrude(roundedRect(f.w, h, 0.04), f.t, 0, 8).translate(0, f.y0 + h / 2, f.z - f.t);
  // stiffening beads pressed into the sheet
  const beads = [-0.2, 0.2].map((y) => placed(box(f.w - 0.12, 0.012, 0.003), [0, y - 0.015, f.z + 0.0012]));
  return merge([plate, ...beads]);
}

/** Where the mount tubes meet the firewall, per side: upper, middle, lower. */
const WALL_POINTS: [number, number][] = [
  [0.32, 0.31],
  [0.345, 0.0],
  [0.32, -0.3],
];

/** Welded steel-tube engine mount between the firewall and the four crankcase lugs. */
export function engineMountGeometry(): { tubes: THREE.BufferGeometry; bushes: THREE.BufferGeometry } {
  const tubes: THREE.BufferGeometry[] = [];
  const bushes: THREE.BufferGeometry[] = [];
  const zw = FIREWALL.z;
  for (const [lx, ly, lz] of MOUNT_LUGS) {
    const s = Math.sign(lx);
    const lug = v3(lx, ly, lz - 0.02);
    const ends = ly > 0 ? [WALL_POINTS[0], WALL_POINTS[1]] : [WALL_POINTS[2], WALL_POINTS[1]];
    for (const [wx, wy] of ends) tubes.push(rodBetween(lug, v3(s * wx, wy, zw + 0.004), 0.011, 12));
    // cup that holds the rubber bush, and the bush itself
    tubes.push(placed(cylinder(0.024, 0.012, 'z', 16), [lx, ly, lz - 0.02]));
    bushes.push(placed(cylinder(0.02, 0.014, 'z', 16), [lx, ly, lz - 0.007]));
  }
  for (const s of [1, -1]) {
    for (const [wx, wy] of WALL_POINTS) tubes.push(placed(cylinder(0.022, 0.008, 'z', 12), [s * wx, wy, zw + 0.004]));
    // vertical member joining the three wall points
    tubes.push(rodBetween(v3(s * WALL_POINTS[0][0], WALL_POINTS[0][1], zw + 0.012), v3(s * WALL_POINTS[1][0], WALL_POINTS[1][1], zw + 0.012), 0.008, 10));
    tubes.push(rodBetween(v3(s * WALL_POINTS[1][0], WALL_POINTS[1][1], zw + 0.012), v3(s * WALL_POINTS[2][0], WALL_POINTS[2][1], zw + 0.012), 0.008, 10));
  }
  return { tubes: merge(tubes), bushes: merge(bushes) };
}

/** The frame that carries the firewall, standing on the floor. */
export function standFrameGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const t = 0.05;
  const x = 0.37;
  const zc = FIREWALL.z - FIREWALL.t - t / 2;
  const top = 0.44;
  for (const s of [1, -1]) {
    // upright
    parts.push(placed(box(t, top - FLOOR_Y, t), [s * x, (top + FLOOR_Y) / 2, zc]));
    // foot along the thrust line
    parts.push(placed(box(t, t, 1.5), [s * x, FLOOR_Y + t / 2, zc - 0.05]));
    // braces: thrust pushes the top of the stand forward
    parts.push(rodBetween(v3(s * x, FLOOR_Y + t, zc - 0.72), v3(s * x, 0.12, zc - 0.02), 0.02, 4).rotateY(0));
    parts.push(rodBetween(v3(s * x, FLOOR_Y + t, zc + 0.62), v3(s * x, -0.55, zc + 0.02), 0.02, 4));
    // levelling pads
    for (const dz of [-0.76, 0.66]) parts.push(placed(cylinder(0.04, 0.012, 'y', 14), [s * x, FLOOR_Y + 0.006, zc + dz]));
  }
  // cross members
  parts.push(placed(box(2 * x + t, t, t), [0, top + t / 2, zc]));
  parts.push(placed(box(2 * x - t, t, t), [0, -0.5, zc]));
  parts.push(placed(box(2 * x - t, t, t), [0, FLOOR_Y + t / 2, zc - 0.72]));
  parts.push(placed(box(2 * x - t, t, t), [0, FLOOR_Y + t / 2, zc + 0.3]));
  // shelf for the tank and the battery tray
  parts.push(placed(box(0.52, 0.008, 0.33), [0, TANK.y - TANK.h / 2 - 0.004, TANK.z]));
  parts.push(placed(box(0.012, 0.012, 0.33), [0.25, TANK.y - TANK.h / 2 - 0.014, TANK.z]));
  parts.push(placed(box(0.012, 0.012, 0.33), [-0.25, TANK.y - TANK.h / 2 - 0.014, TANK.z]));
  parts.push(placed(box(BATTERY.w + 0.02, 0.006, BATTERY.d + 0.02), [BATTERY.x, BATTERY.y - BATTERY.h / 2 - 0.003, BATTERY.z]));
  parts.push(rodBetween(v3(BATTERY.x, BATTERY.y - BATTERY.h / 2 - 0.006, BATTERY.z), v3(BATTERY.x, -0.475, zc), 0.008, 6));
  return merge(parts);
}

// ── fuel system ──

export const TANK = { x: 0, y: 0.27, z: -0.66, w: 0.46, h: 0.3, d: 0.3 };

/** Tank shell (the fuel inside is drawn separately). */
export function tankGeometry(): { shell: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const k = TANK;
  const shell = extrude(roundedRect(k.w, k.h, 0.035), k.d, 0.012, 6).translate(k.x, k.y, k.z - k.d / 2);
  const cap = merge([placed(cylinder(0.03, 0.014, 'y', 20), [k.x - 0.12, k.y + k.h / 2 + 0.007, k.z]), placed(cylinder(0.034, 0.008, 'y', 20), [k.x - 0.12, k.y + k.h / 2 + 0.018, k.z])]);
  return { shell, cap };
}

/** Unit-height block of fuel standing on y = 0, the size of the inside of the tank. */
export const TANK_FUEL = { floor: TANK.y - TANK.h / 2 + 0.006, fullHeight: TANK.h - 0.012 };
export function tankFuelGeometry(): THREE.BufferGeometry {
  return box(TANK.w - 0.014, 1, TANK.d - 0.014).translate(TANK.x, 0.5, TANK.z);
}

export const FUEL_VALVE = { x: 0.25, y: 0.09, z: FIREWALL.z + 0.022 };
export const STRAINER = { x: 0.25, y: -0.04, z: FIREWALL.z + 0.035 };
export const BOOST_PUMP = { x: 0.25, y: -0.17, z: FIREWALL.z + 0.035 };
export const PRIMER = { x: 0.33, y: -0.12, z: FIREWALL.z + 0.02 };

export function fuelValveGeometry(): { body: THREE.BufferGeometry; handle: THREE.BufferGeometry } {
  const p = FUEL_VALVE;
  const body = merge([placed(box(0.044, 0.044, 0.036), [p.x, p.y, p.z]), placed(cylinder(0.012, 0.016, 'z', 12), [p.x, p.y, p.z + 0.026])]);
  // handle centred on the origin, pointing up (+Y) when ON; the view turns it about Z
  const handle = merge([placed(box(0.012, 0.06, 0.006), [0, 0.012, 0]), cylinder(0.011, 0.008, 'z', 12)]);
  return { body, handle };
}

/** Fuel strainer (gascolator): the lowest point of the fuel system, with a glass bowl. */
export function strainerGeometry(): { head: THREE.BufferGeometry; bowl: THREE.BufferGeometry } {
  const p = STRAINER;
  const head = merge([placed(cylinder(0.03, 0.018, 'y', 20), [p.x, p.y + 0.02, p.z]), placed(box(0.02, 0.012, 0.036), [p.x, p.y + 0.022, p.z - 0.02])]);
  const bowl = merge([placed(cylinder(0.026, 0.045, 'y', 20), [p.x, p.y - 0.012, p.z]), placed(cylinder(0.006, 0.012, 'y', 8), [p.x, p.y - 0.04, p.z])]);
  return { head, bowl };
}

/** Electric boost pump. */
export function boostPumpGeometry(): THREE.BufferGeometry {
  const p = BOOST_PUMP;
  return merge([
    placed(cylinder(0.026, 0.075, 'y', 20), [p.x, p.y, p.z]),
    placed(cylinder(0.029, 0.01, 'y', 20), [p.x, p.y + 0.03, p.z]),
    placed(cylinder(0.029, 0.01, 'y', 20), [p.x, p.y - 0.03, p.z]),
    placed(box(0.02, 0.03, 0.04), [p.x, p.y, p.z - 0.022]),
  ]);
}

/** Hand primer pump: plunger body on the firewall. The knob moves along +Z. */
export function primerGeometry(): { body: THREE.BufferGeometry; knob: THREE.BufferGeometry } {
  const p = PRIMER;
  const body = placed(cylinder(0.011, 0.05, 'z', 14), [p.x, p.y, p.z + 0.006]);
  const knob = merge([placed(cylinder(0.004, 0.05, 'z', 8), [0, 0, 0.02]), placed(cylinder(0.014, 0.014, 'z', 14), [0, 0, 0.05])]);
  return { body, knob };
}

/** Centre lines of the fuel plumbing, in flow order. */
export function fuelPaths(): Record<'tankToValve' | 'valveToStrainer' | 'strainerToBoost' | 'boostToPump' | 'pumpToCarb' | 'strainerToPrimer' | 'primerToTee', THREE.Vector3[]> {
  const k = TANK;
  const fv = FUEL_VALVE;
  const st = STRAINER;
  const bp = BOOST_PUMP;
  const ep = FUEL_PUMP;
  const bowlSide = CARB.bowlX + CARB.bowlSize[0] / 2;
  return {
    tankToValve: [v3(fv.x, k.y - k.h / 2 + 0.004, k.z + 0.08), v3(fv.x, k.y - k.h / 2 - 0.04, k.z + 0.1), v3(fv.x, fv.y, FIREWALL.z - 0.03), v3(fv.x, fv.y, fv.z - 0.01)],
    valveToStrainer: [v3(fv.x, fv.y - 0.02, fv.z), v3(fv.x, st.y + 0.03, st.z)],
    strainerToBoost: [v3(st.x, st.y + 0.012, st.z), v3(st.x - 0.045, st.y + 0.005, st.z), v3(bp.x - 0.05, bp.y + 0.07, bp.z), v3(bp.x, bp.y + 0.04, bp.z)],
    boostToPump: [v3(bp.x, bp.y - 0.038, bp.z), v3(bp.x - 0.02, bp.y - 0.07, bp.z + 0.02), v3(0.19, -0.2, -0.36), v3(ep.x + 0.05, ep.y - 0.03, ep.z - 0.035), v3(ep.x + 0.028, ep.y, ep.z - 0.03)],
    pumpToCarb: [v3(ep.x, ep.y - 0.03, ep.z - 0.03), v3(ep.x + 0.012, -0.17, -0.25), v3(0.122, -0.228, -0.17), v3(0.127, -0.236, -0.04), v3(0.13, -0.247, CARB.z - 0.004), v3(bowlSide + 0.001, -0.247, CARB.z)],
    strainerToPrimer: [v3(st.x + 0.028, st.y + 0.02, st.z), v3(PRIMER.x, st.y + 0.02, PRIMER.z), v3(PRIMER.x, PRIMER.y + 0.01, PRIMER.z - 0.004)],
    primerToTee: [v3(PRIMER.x, PRIMER.y - 0.012, PRIMER.z), v3(PRIMER.x - 0.02, -0.22, -0.4), v3(0.2, -0.262, -0.345), v3(0.06, -0.25, -0.31), PRIMER_TEE.clone()],
  };
}

/** Cylinders with a primer nozzle (numbers 1, 2 and 4, as on the real engine). */
export const PRIMED_CYLINDERS = [0, 1, 3];
export const PRIMER_TEE = v3(0, -0.232, -0.15);

/** Primer line from the tee to the intake port of a cylinder. */
export function primerLinePath(cyl: number): THREE.Vector3[] {
  const s = SIDE[cyl];
  const port = portPosition(cyl, INTAKE);
  const dz = Math.sign(s * INTAKE.z);
  const zOut = port.z + dz * 0.036;
  return [
    PRIMER_TEE.clone(),
    v3(s * 0.06, -0.23, PRIMER_TEE.z + (zOut - PRIMER_TEE.z) * 0.25),
    v3(s * 0.135, -0.226, PRIMER_TEE.z + (zOut - PRIMER_TEE.z) * 0.75),
    v3(s * 0.23, -0.205, zOut),
    v3(port.x - s * 0.004, port.y - 0.018, zOut),
    v3(port.x, port.y + 0.01, port.z + dz * 0.03),
    v3(port.x, port.y + 0.012, port.z + dz * 0.02),
  ];
}

/** A fuel or primer line: thin tube with a nut at each end. */
export function lineGeometry(path: THREE.Vector3[], radius = 0.0048): THREE.BufferGeometry {
  const n = path.length;
  const nut = (a: THREE.Vector3, b: THREE.Vector3) => rodBetween(a, a.clone().lerp(b, Math.min(1, 0.014 / a.distanceTo(b))), radius + 0.0028, 6);
  return merge([sweepRod(path, radius, Math.max(8, n * 10), 8), nut(path[0], path[1]), nut(path[n - 1], path[n - 2])]);
}

// ── electrical ──

export const BATTERY = { x: -0.2, y: -0.12, z: -0.63, w: 0.2, h: 0.17, d: 0.13 };

export function batteryGeometry(): { case: THREE.BufferGeometry; posts: THREE.BufferGeometry } {
  const b = BATTERY;
  const body = merge([placed(box(b.w, b.h, b.d), [b.x, b.y, b.z]), placed(box(b.w + 0.006, 0.02, b.d + 0.006), [b.x, b.y + b.h / 2 - 0.012, b.z])]);
  const posts = merge([placed(cylinder(0.009, 0.018, 'y', 10), [b.x - 0.06, b.y + b.h / 2 + 0.009, b.z]), placed(cylinder(0.009, 0.018, 'y', 10), [b.x + 0.06, b.y + b.h / 2 + 0.009, b.z])]);
  return { case: body, posts };
}

/** Starter contactor on the firewall. */
export const CONTACTOR = { x: -0.12, y: 0.33, z: FIREWALL.z + 0.03 };
export function contactorGeometry(): THREE.BufferGeometry {
  const c = CONTACTOR;
  return merge([placed(cylinder(0.024, 0.05, 'x', 16), [c.x, c.y, c.z]), placed(box(0.03, 0.008, 0.05), [c.x, c.y - 0.024, c.z - 0.008])]);
}

/** Heavy cable from the battery to the contactor, and on to the starter. */
export function starterCablePaths(): [THREE.Vector3[], THREE.Vector3[]] {
  const b = BATTERY;
  const c = CONTACTOR;
  const s = STARTER;
  return [
    [v3(b.x + 0.06, b.y + b.h / 2 + 0.016, b.z), v3(b.x + 0.07, b.y + b.h / 2 + 0.09, b.z + 0.05), v3(-0.24, 0.1, FIREWALL.z - 0.06), v3(-0.2, 0.33, FIREWALL.z - 0.04), v3(c.x - 0.04, c.y, FIREWALL.z - 0.01), v3(c.x - 0.022, c.y, c.z)],
    [v3(c.x + 0.022, c.y, c.z), v3(-0.04, 0.31, -0.36), v3(0.03, 0.215, -0.17), v3(0.04, 0.203, 0.08), v3(0.1, 0.165, 0.178), v3(0.165, 0.05, 0.2), v3(s.x + 0.036, s.y + 0.058, s.z0 + 0.04)],
  ];
}

export function cableGeometry(path: THREE.Vector3[], radius = 0.0055): THREE.BufferGeometry {
  return sweepRod(path, radius, path.length * 12, 8);
}
