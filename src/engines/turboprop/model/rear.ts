import * as THREE from 'three';
import { box, cylinder, extrude, merge, placed, rodBetween, roundedRect, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { latheZ, polar } from '../../shared/blading';
import { CASE, DEG, INLET, ITD, LINER, TAU } from './layout';
import { GOVERNOR } from './front';
import { IGNITER, MANIFOLD } from './core';

/**
 * The back of the engine and everything round it: the accessory gearbox and
 * what it drives, the bleed valve, the ignition exciter, the pipes, and the
 * test stand with its fuel tank and battery.
 */

// ───────────────────────────── accessory gearbox ─────────────────────────────

export const AGB = { z0: INLET.zRear - 0.012, z1: -0.845, r: 0.235 };

export function agbGeometry(): THREE.BufferGeometry {
  const body = latheZ([
    [AGB.z0, 0.03],
    [AGB.z0, AGB.r],
    [AGB.z0 - 0.018, AGB.r + 0.005],
    [-0.8, 0.228],
    [-0.83, 0.208],
    [AGB.z1, 0.17],
    [AGB.z1, 0.03],
  ]);
  // mounting pads for the accessories on the rear face
  const pads = [STARTER, FUEL_PUMP, TACHO].map((a) => placed(cylinder(a.r + 0.014, 0.012, 'z', 28), [a.x, a.y, AGB.z1 - 0.004]));
  return merge([body, ...pads]);
}

/** The starter-generator: a motor that turns the gas generator to start it, then a generator once it runs. */
export const STARTER = { x: -0.1, y: 0.085, z0: AGB.z1, z1: -1.085, r: 0.068 };
export function starterGeometry(): { body: THREE.BufferGeometry; band: THREE.BufferGeometry; terminal: THREE.BufferGeometry } {
  const s = STARTER;
  const len = s.z0 - s.z1;
  const body = merge([placed(cylinder(s.r, len - 0.03, 'z', 36), [s.x, s.y, s.z1 + 0.03 + (len - 0.03) / 2]), placed(cylinder(s.r * 0.75, 0.03, 'z', 36, s.r), [s.x, s.y, s.z1 + 0.015])]);
  // cooling louvres round the commutator end
  const band = merge([
    placed(sweepPipe([v3(0, 0, -0.025), v3(0, 0, 0.025)], s.r + 0.004, s.r - 0.002, 2, 36), [s.x, s.y, s.z1 + 0.08]),
    ...Array.from({ length: 10 }, (_, i) => placed(box(0.006, 0.012, 0.04), [s.x + (s.r + 0.004) * Math.cos((i / 10) * TAU), s.y + (s.r + 0.004) * Math.sin((i / 10) * TAU), s.z1 + 0.14], [0, 0, (i / 10) * TAU])),
  ]);
  const terminal = merge([placed(box(0.04, 0.03, 0.05), [s.x - s.r - 0.012, s.y, s.z1 + 0.2]), placed(cylinder(0.007, 0.03, 'x', 8), [s.x - s.r - 0.04, s.y, s.z1 + 0.2])]);
  return { body, band, terminal };
}
export const starterTerminal = (): THREE.Vector3 => v3(STARTER.x - STARTER.r - 0.055, STARTER.y, STARTER.z1 + 0.2);

export const FUEL_PUMP = { x: 0.1, y: -0.075, z0: AGB.z1, z1: -0.905, r: 0.042 };
export function fuelPumpGeometry(): THREE.BufferGeometry {
  const p = FUEL_PUMP;
  return merge([placed(cylinder(p.r, p.z0 - p.z1, 'z', 28), [p.x, p.y, (p.z0 + p.z1) / 2]), placed(cylinder(0.012, 0.03, 'x', 10), [p.x + p.r + 0.01, p.y, p.z0 - 0.03])]);
}
export const fuelPumpInlet = (): THREE.Vector3 => v3(FUEL_PUMP.x + FUEL_PUMP.r + 0.025, FUEL_PUMP.y, FUEL_PUMP.z0 - 0.03);

/** The fuel control unit, behind the pump: the gas generator governor, acceleration and deceleration schedules, the cut-off valve. */
export const FCU = { x: 0.1, y: -0.075, z0: -1.035, z1: FUEL_PUMP.z1, w: 0.12, h: 0.105 };
export function fcuGeometry(): THREE.BufferGeometry {
  const f = FCU;
  const body = extrude(roundedRect(f.w, f.h, 0.014), f.z1 - f.z0, 0.003, 6).translate(f.x, f.y, f.z0);
  // the bellows that feel compressor delivery pressure, and the outlet to the burners
  const bellows = placed(cylinder(0.026, 0.04, 'y', 20), [f.x - 0.015, f.y + f.h / 2 + 0.018, f.z0 + 0.04]);
  const outlet = placed(cylinder(0.011, 0.024, 'y', 10), [f.x + 0.03, f.y - f.h / 2 - 0.01, f.z0 + 0.07]);
  return merge([body, bellows, outlet]);
}
export const fcuOutlet = (): THREE.Vector3 => v3(FCU.x + 0.03, FCU.y - FCU.h / 2 - 0.022, FCU.z0 + 0.07);
export const fcuSensePort = (): THREE.Vector3 => v3(FCU.x - 0.015, FCU.y + FCU.h / 2 + 0.04, FCU.z0 + 0.04);
/** The arm the power lever moves, and the arm of the condition lever. */
export const FCU_ARM = { x: FCU.x + FCU.w / 2 + 0.008, y: FCU.y + 0.02, z: FCU.z0 + 0.06, length: 0.065 };
export const CUTOFF_ARM = { x: FCU.x - FCU.w / 2 - 0.008, y: FCU.y + 0.02, z: FCU.z0 + 0.06, length: 0.05 };
export function leverGeometry(length: number): THREE.BufferGeometry {
  return merge([placed(box(0.006, 0.012, length), [0, 0, -length / 2 + 0.006]), placed(cylinder(0.01, 0.012, 'x', 12), [0, 0, 0])]);
}

export const TACHO = { x: -0.02, y: -0.16, z0: AGB.z1, z1: -0.9, r: 0.025 };
export function tachoGeometry(): THREE.BufferGeometry {
  const t = TACHO;
  return merge([placed(cylinder(t.r, t.z0 - t.z1, 'z', 20), [t.x, t.y, (t.z0 + t.z1) / 2]), placed(cylinder(0.009, 0.025, 'z', 8), [t.x, t.y, t.z1 - 0.012])]);
}

/** The oil tank is cast into the inlet case. Its filler neck and dipstick stand on top. */
export const OIL_FILLER = { y: AGB.r + 0.004, z: -0.735 };
export function oilFillerGeometry(): { neck: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const f = OIL_FILLER;
  const neck = merge([placed(cylinder(0.022, 0.06, 'y', 20), [0, f.y + 0.02, f.z]), placed(cylinder(0.03, 0.01, 'y', 20), [0, f.y - 0.004, f.z])]);
  const cap = merge([placed(cylinder(0.027, 0.014, 'y', 20), [0, f.y + 0.056, f.z]), placed(box(0.04, 0.01, 0.008), [0, f.y + 0.068, f.z])]);
  return { neck, cap };
}

export const OIL_FILTER = { x: 0.225, y: 0.07, z: -0.77, r: 0.032, len: 0.09 };
export function oilFilterGeometry(): THREE.BufferGeometry {
  const f = OIL_FILTER;
  return merge([placed(cylinder(f.r, f.len, 'x', 24), [f.x + f.len / 2 - 0.02, f.y, f.z]), placed(cylinder(f.r + 0.006, 0.012, 'x', 24), [f.x + f.len - 0.02, f.y, f.z])]);
}

// ───────────────────────────── on the gas generator case ─────────────────────────────

/** The compressor bleed valve: it lets some air off the compressor at low speed, so the compressor does not stall. */
export const BLEED = { angle: 125 * DEG, z: -0.252, r0: 0.236, r1: 0.29, rBody: 0.032, lift: 0.016 };
export function bleedValveGeometry(): { body: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const b = BLEED;
  const body = sweepPipe([polar(b.r0, b.angle, b.z), polar(b.r1, b.angle, b.z)], b.rBody, b.rBody - 0.005, 2, 28);
  // the cap, in a frame where +Y points out of the valve; the view lifts it along that line
  const cap = merge([placed(cylinder(b.rBody + 0.008, 0.008, 'y', 28), [0, 0.004, 0]), placed(cylinder(0.006, 0.04, 'y', 8), [0, -0.016, 0])]);
  return { body, cap };
}

/** The ignition exciter: a box that stores battery energy and lets it go across the plugs in heavy sparks. */
export const EXCITER = { x: -0.17, y: -0.29, z0: -0.47, z1: -0.33, w: 0.1, h: 0.055 };
export function exciterGeometry(): THREE.BufferGeometry {
  const e = EXCITER;
  return merge([extrude(roundedRect(e.w, e.h, 0.01), e.z1 - e.z0, 0.003, 6).translate(e.x, e.y, e.z0), ...[-1, 1].map((s) => placed(box(0.016, 0.03, 0.02), [e.x + s * 0.03, e.y + e.h / 2 + 0.012, (e.z0 + e.z1) / 2]))]);
}
export function igniterLeadPaths(): THREE.Vector3[][] {
  const e = EXCITER;
  return IGNITER.angles.map((a, i) => {
    const end = polar(IGNITER.rTop, a, IGNITER.z);
    const start = v3(e.x + (i === 0 ? 0.03 : -0.03), e.y, e.z1);
    return [start, v3(start.x, start.y + 0.01, e.z1 + 0.04), v3(end.x * 1.15, end.y * 1.12, -0.2), v3(end.x * 1.12, end.y * 1.12, IGNITER.z - 0.04), end];
  });
}

/** Harness of the ITT probes, out to the connector on the case. */
export const ITT_CONNECTOR = polar(CASE.r + 0.05, -60 * DEG, ITD.probeZ);

// ───────────────────────────── oil cooler ─────────────────────────────

/** The oil cooler hangs in the propeller's slipstream under the gearbox. */
export const OIL_COOLER = { x: 0, y: -0.43, z0: 0.18, z1: 0.42, w: 0.32, h: 0.1 };
export function oilCoolerGeometry(): { core: THREE.BufferGeometry; tanks: THREE.BufferGeometry; brackets: THREE.BufferGeometry } {
  const c = OIL_COOLER;
  const len = c.z1 - c.z0;
  const fins: THREE.BufferGeometry[] = [placed(box(c.w - 0.04, c.h * 0.7, len), [c.x, c.y, (c.z0 + c.z1) / 2])];
  for (let i = 0; i < 14; i++) fins.push(placed(box(0.003, c.h * 0.85, len), [c.x - c.w / 2 + 0.03 + (i * (c.w - 0.06)) / 13, c.y, (c.z0 + c.z1) / 2]));
  const tanks = merge([-1, 1].map((s) => placed(box(0.03, c.h, len + 0.02), [c.x + s * (c.w / 2 - 0.005), c.y, (c.z0 + c.z1) / 2])));
  const brackets = merge([-1, 1].map((s) => rodBetween(v3(c.x + s * (c.w / 2 - 0.005), c.y + c.h / 2, (c.z0 + c.z1) / 2), v3(s * 0.12, -0.215, 0.4), 0.008, 8)));
  return { core: merge(fins), tanks, brackets };
}

// ───────────────────────────── pipes ─────────────────────────────

export const pipe = (path: THREE.Vector3[], r = 0.006): THREE.BufferGeometry => sweepRod(path, r, Math.max(12, path.length * 8), 8);

/** Joins a point of the manifold. */
const manifoldAt = (a: number) => polar(MANIFOLD.r, a, MANIFOLD.z);

export function fuelPaths(): Record<'tankToPump' | 'fcuToManifold' | 'p3' | 'py', THREE.Vector3[]> {
  const inlet = fuelPumpInlet();
  const out = fcuOutlet();
  const join = manifoldAt(-28 * DEG);
  return {
    tankToPump: [v3(TANK.x + TANK.w / 2 + 0.02, TANK.y0 + 0.1, TANK.z + 0.3), v3(-0.8, FLOOR_Y + 0.06, -0.3), v3(-0.1, FLOOR_Y + 0.06, -0.62), v3(0.34, FLOOR_Y + 0.08, -0.9), v3(0.3, -0.6, -0.9), v3(0.22, -0.2, inlet.z), inlet],
    fcuToManifold: [out, v3(out.x + 0.02, out.y - 0.04, out.z + 0.05), v3(0.21, -0.24, -0.78), v3(0.23, -0.22, -0.55), v3(0.28, -0.19, -0.3), v3(0.29, -0.16, -0.1), v3(join.x + 0.01, join.y - 0.01, join.z - 0.03), join],
    // compressor delivery pressure to the bellows of the fuel control
    p3: [polar(CASE.r + 0.004, -105 * DEG, -0.2), polar(0.3, -105 * DEG, -0.22), v3(-0.02, -0.3, -0.5), v3(0.04, -0.12, -0.88), v3(0.07, -0.0, -1.0), fcuSensePort()],
    // the pneumatic signal from the power turbine governor back to the fuel control
    py: [v3(GOVERNOR.x + 0.02, GOVERNOR.y1 - 0.02, GOVERNOR.z - 0.08), v3(0.08, 0.26, 0.4), v3(0.2, 0.22, 0.2), polar(0.3, 45 * DEG, 0.0), polar(0.3, 40 * DEG, -0.4), v3(0.26, 0.1, -0.8), v3(0.17, 0.02, -0.95), v3(FCU.x + 0.02, FCU.y + FCU.h / 2 + 0.02, FCU.z0 + 0.09)],
  };
}

export function oilPaths(): Record<'feedForward' | 'feedNo2' | 'toCooler' | 'fromCooler' | 'scavenge', THREE.Vector3[]> {
  const c = OIL_COOLER;
  return {
    // pressure oil from the pump in the gearbox forward to the reduction gearbox, the power turbine bearings and the governor
    feedForward: [v3(-0.12, -0.2, AGB.z0 - 0.02), polar(0.27, 225 * DEG, -0.66), polar(0.3, 215 * DEG, -0.4), polar(0.3, 205 * DEG, -0.1), polar(0.272, 200 * DEG, 0.2), polar(0.238, 200 * DEG, 0.36)],
    // a branch into the case to the No. 2 bearing
    feedNo2: [polar(0.3, 213 * DEG, -0.33), polar(0.275, 205 * DEG, -0.272), polar(0.2, 205 * DEG, -0.265), polar(0.07, 205 * DEG, -0.222)],
    toCooler: [v3(0.06, -0.2, AGB.z0 - 0.02), v3(0.08, -0.3, -0.66), v3(0.06, -0.33, -0.3), v3(0.08, -0.36, 0.0), v3(c.x + c.w / 2 - 0.02, c.y, c.z0 - 0.02), v3(c.x + c.w / 2 - 0.005, c.y, c.z0 + 0.01)],
    fromCooler: [v3(c.x - c.w / 2 + 0.005, c.y, c.z0 + 0.01), v3(c.x - c.w / 2 + 0.02, c.y, c.z0 - 0.02), v3(-0.08, -0.36, 0.0), v3(-0.06, -0.33, -0.3), v3(-0.05, -0.3, -0.66), v3(-0.04, -0.2, AGB.z0 - 0.02)],
    scavenge: [v3(0.02, -0.234, 0.36), v3(0.03, -0.26, 0.2), v3(0.03, -0.285, -0.05), v3(0.02, -0.3, -0.4), v3(0.0, -0.27, -0.66), v3(0.0, -0.2, AGB.z0 - 0.02)],
  };
}

// ───────────────────────────── the test stand ─────────────────────────────

export const FLOOR_Y = -1.65;
/** The ring that holds the engine by its gas generator case, on four rubber mounts. */
export const MOUNT = { z: -0.215, r: 0.3, tube: 0.014 };
export const STAND = { x: 0.44, beam: 0.07, z0: -1.15, z1: 0.25, postZ: MOUNT.z, rearZ: -0.86, rearTop: -0.29 };

export function mountGeometry(): { ring: THREE.BufferGeometry; isolators: THREE.BufferGeometry } {
  const m = MOUNT;
  const ring = merge([new THREE.TorusGeometry(m.r, m.tube, 12, 96).translate(0, 0, m.z), ...[1, -1].map((s) => placed(box(0.14, 0.03, 0.05), [s * (m.r + 0.07), 0, m.z]))]);
  const isolators: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const a = 45 * DEG + (i * TAU) / 4;
    isolators.push(rodBetween(polar(CASE.r + CASE.t - 0.002, a, m.z), polar(m.r - m.tube + 0.002, a, m.z), 0.018, 16));
  }
  return { ring, isolators: merge(isolators) };
}

export function standGeometry(): THREE.BufferGeometry {
  const s = STAND;
  const b = s.beam;
  const parts: THREE.BufferGeometry[] = [];
  const len = s.z1 - s.z0;
  const zc = (s.z0 + s.z1) / 2;
  for (const side of [1, -1]) {
    const x = side * s.x;
    // a rail along the floor each side
    parts.push(placed(box(b, b, len), [x, FLOOR_Y + b / 2, zc]));
    // the post that carries the mount ring
    parts.push(placed(box(b, -FLOOR_Y - b + 0.03, b), [x, (FLOOR_Y + b + 0.03) / 2, s.postZ]));
    parts.push(rodBetween(v3(x, FLOOR_Y + b, s.postZ + 0.42), v3(x, -0.55, s.postZ + 0.02), 0.022, 6));
    parts.push(rodBetween(v3(x, FLOOR_Y + b, s.postZ - 0.48), v3(x, -0.6, s.postZ - 0.02), 0.022, 6));
    // the rear post and its cradle under the accessory gearbox
    parts.push(placed(box(b * 0.8, s.rearTop - FLOOR_Y - b, b * 0.8), [x * 0.7, (s.rearTop + FLOOR_Y + b) / 2, s.rearZ]));
    parts.push(rodBetween(v3(x, FLOOR_Y + b, s.rearZ + 0.25), v3(x * 0.7, -0.85, s.rearZ), 0.018, 6));
  }
  for (const z of [s.z0 + b / 2, s.postZ, s.rearZ, s.z1 - b / 2]) parts.push(placed(box(2 * s.x - b, b, b), [0, FLOOR_Y + b / 2, z]));
  // cradle bar under the gearbox
  parts.push(placed(box(2 * s.x * 0.7 + b, 0.04, 0.06), [0, s.rearTop + 0.02, s.rearZ]));
  parts.push(placed(box(0.16, 0.06, 0.06), [0, s.rearTop + 0.07, s.rearZ]));
  return merge(parts);
}

/** Fuel tank on the floor beside the stand. */
export const TANK = { x: -1.3, z: -0.6, w: 0.62, d: 0.95, y0: FLOOR_Y + 0.1, h: 0.62, wall: 0.012 };
export const TANK_FUEL = { floor: TANK.y0 + TANK.wall, fullHeight: TANK.h - 2 * TANK.wall - 0.02 };

export function tankGeometry(): { shell: THREE.BufferGeometry; feet: THREE.BufferGeometry; cap: THREE.BufferGeometry; pump: THREE.BufferGeometry } {
  const t = TANK;
  const shell = extrude(roundedRect(t.w, t.d, 0.07), t.h, 0.012, 8)
    .rotateX(-Math.PI / 2)
    .translate(t.x, t.y0, t.z);
  // a hair below the tank: faces that lie on one another flicker
  const high = t.y0 - FLOOR_Y - 0.0005;
  const feet = merge([-1, 1].map((s) => placed(box(t.w - 0.1, high, 0.1), [t.x, FLOOR_Y + high / 2, t.z + s * 0.32])));
  const cap = merge([placed(cylinder(0.05, 0.03, 'y', 20), [t.x - 0.12, t.y0 + t.h + 0.012, t.z - 0.25]), placed(cylinder(0.06, 0.012, 'y', 10), [t.x - 0.12, t.y0 + t.h + 0.03, t.z - 0.25])]);
  // the boost pump stands in the fuel at the outlet
  const pump = merge([placed(cylinder(0.045, 0.16, 'y', 18), [t.x + t.w / 2 - 0.09, t.y0 + 0.1, t.z + 0.3]), placed(cylinder(0.014, 0.1, 'x', 10), [t.x + t.w / 2 - 0.02, t.y0 + 0.1, t.z + 0.3])]);
  return { shell, feet, cap, pump };
}

export function tankFuelGeometry(): THREE.BufferGeometry {
  const t = TANK;
  return extrude(roundedRect(t.w - 2 * t.wall, t.d - 2 * t.wall, 0.06), 1, 0, 8).rotateX(-Math.PI / 2);
}

export const BATTERY = { x: 1.15, z: -0.75, w: 0.34, d: 0.5, h: 0.3, y0: FLOOR_Y + 0.12 };

export function batteryGeometry(): { case: THREE.BufferGeometry; posts: THREE.BufferGeometry; cart: THREE.BufferGeometry } {
  const b = BATTERY;
  const body = extrude(roundedRect(b.w, b.d, 0.02), b.h, 0.006, 6)
    .rotateX(-Math.PI / 2)
    .translate(b.x, b.y0, b.z);
  const posts = merge([-1, 1].map((s) => placed(cylinder(0.014, 0.03, 'y', 10), [b.x - 0.08, b.y0 + b.h + 0.012, b.z + s * 0.16])));
  const cart: THREE.BufferGeometry[] = [placed(box(b.w + 0.08, 0.03, b.d + 0.08), [b.x, b.y0 - 0.016, b.z])];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cart.push(placed(cylinder(0.045, 0.03, 'x', 16), [b.x + sx * (b.w / 2 + 0.02), FLOOR_Y + 0.045, b.z + sz * (b.d / 2 - 0.05)]));
  return { case: body, posts, cart: merge(cart) };
}
export const batteryPost = (): THREE.Vector3 => v3(BATTERY.x - 0.08, BATTERY.y0 + BATTERY.h + 0.03, BATTERY.z + 0.16);

export function starterCablePath(): THREE.Vector3[] {
  const a = batteryPost();
  const b = starterTerminal();
  return [a, v3(a.x - 0.03, a.y + 0.08, a.z + 0.02), v3(0.7, FLOOR_Y + 0.4, -1.1), v3(0.1, -0.7, -1.2), v3(-0.24, -0.2, -1.0), v3(b.x - 0.04, b.y, b.z - 0.02), b];
}

export { LINER };
