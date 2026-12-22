import * as THREE from 'three';
import { box, cylinder, extrude, latheX, merge, placed, rodBetween, roundedRect, sweepRod, v3 } from '../../../core/geom';
import { FUEL_PUMP_IN, FUEL_PUMP_OUT, MAGNETO, OIL_PUMP_IN, OIL_PUMP_OUT, STARTER_TERMINAL } from './accessories';
import { polar } from './layout';
import { BLOWER, CARB, LUG_ANGLES } from './rear';

/**
 * The test stand: the engine mount ring on rubber bushes, the steel-tube mount
 * back to the firewall, the frame, and behind the firewall what an aeroplane
 * would carry: the fuel tank with its selector valve, strainer, wobble pump and
 * primer, the oil tank, the battery, the starter contactor and the booster coil.
 */

export const FLOOR_Y = -1.65;
export const FIREWALL = { z: -0.62, x: 0.5, y0: -0.62, y1: 0.52, t: 0.004 };

export function firewallGeometry(): THREE.BufferGeometry {
  const f = FIREWALL;
  const h = f.y1 - f.y0;
  const plate = extrude(roundedRect(2 * f.x, h, 0.04), f.t, 0, 8).translate(0, f.y0 + h / 2, f.z - f.t);
  const beads = [-0.25, 0.25].map((y) => placed(box(2 * f.x - 0.12, 0.012, 0.003), [0, y, f.z + 0.0012]));
  return merge([plate, ...beads]);
}

/** The mount ring behind the intake pipes, and the bushes between it and the lugs on the blower case. */
export const MOUNT_RING = { r: 0.3, z: BLOWER.lugZ, tube: 0.012 };

/** Pairs of lugs each tied back to a corner of the firewall. */
const STRUT_PAIRS: [number, number][] = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
];

function strutCorner(a: number): THREE.Vector3 {
  return polar(a, 0.56, FIREWALL.z + 0.004);
}

export function mountGeometry(): { ring: THREE.BufferGeometry; bushes: THREE.BufferGeometry } {
  const m = MOUNT_RING;
  const parts: THREE.BufferGeometry[] = [new THREE.TorusGeometry(m.r, m.tube, 12, 120).translate(0, 0, m.z)];
  const bushes: THREE.BufferGeometry[] = [];
  for (const a of LUG_ANGLES) bushes.push(rodBetween(polar(a, 0.271, m.z), polar(a, m.r - m.tube + 0.001, m.z), 0.017, 14));
  for (const [i, j] of STRUT_PAIRS) {
    const a = LUG_ANGLES[i];
    const b = LUG_ANGLES[j];
    const corner = strutCorner((a + b) / 2);
    for (const x of [a, b]) parts.push(rodBetween(polar(x, m.r, m.z - 0.006), corner, 0.011, 12));
    parts.push(placed(cylinder(0.026, 0.008, 'z', 16), [corner.x, corner.y, FIREWALL.z + 0.004]));
  }
  return { ring: merge(parts), bushes: merge(bushes) };
}

/** The frame that carries the firewall and the tanks, standing on the floor. */
export const FRAME = { x: 0.58, t: 0.05, top: 0.58, z: FIREWALL.z - FIREWALL.t - 0.025 };

export function standFrameGeometry(): THREE.BufferGeometry {
  const f = FRAME;
  const parts: THREE.BufferGeometry[] = [];
  const t = f.t;
  const zc = f.z;
  const zBack = TANK.z - TANK.d / 2 + 0.03;
  for (const s of [1, -1]) {
    // upright behind the firewall, and a second behind the tank
    parts.push(placed(box(t, f.top - FLOOR_Y, t), [s * f.x, (f.top + FLOOR_Y) / 2, zc]));
    parts.push(placed(box(t, TANK.y - TANK.h / 2 - FLOOR_Y, t), [s * f.x, (TANK.y - TANK.h / 2 + FLOOR_Y) / 2, zBack]));
    // foot along the thrust line, well forward: the thrust tries to tip the stand over
    parts.push(placed(box(t, t, 1.75), [s * f.x, FLOOR_Y + t / 2, zc - 0.12]));
    // brace from the foot's front up to the firewall
    parts.push(rodBetween(v3(s * f.x, FLOOR_Y + t, zc + 0.72), v3(s * f.x, -0.62, zc + 0.02), 0.02, 4));
    // rail under the tank shelf
    parts.push(placed(box(t, t, zc - zBack + t), [s * f.x, TANK.y - TANK.h / 2 - t / 2, (zc + zBack) / 2]));
    for (const dz of [-0.95, 0.72]) parts.push(placed(cylinder(0.045, 0.012, 'y', 14), [s * f.x, FLOOR_Y + 0.006, zc + dz]));
  }
  // cross members
  parts.push(placed(box(2 * f.x + t, t, t), [0, f.top + t / 2, zc]));
  parts.push(placed(box(2 * f.x - t, t, t), [0, -0.7, zc]));
  parts.push(placed(box(2 * f.x - t, t, t), [0, FLOOR_Y + t / 2, zc + 0.6]));
  parts.push(placed(box(2 * f.x - t, t, t), [0, FLOOR_Y + t / 2, zBack]));
  // tank shelf, and the battery tray
  parts.push(placed(box(2 * f.x - t, 0.008, TANK.d + 0.04), [0, TANK.y - TANK.h / 2 - 0.004, TANK.z]));
  parts.push(placed(box(BATTERY.w + 0.03, 0.008, BATTERY.d + 0.03), [BATTERY.x, BATTERY.y - BATTERY.h / 2 - 0.004, BATTERY.z]));
  parts.push(rodBetween(v3(BATTERY.x - BATTERY.w / 2, BATTERY.y - BATTERY.h / 2 - 0.006, BATTERY.z), v3(-f.x + t / 2, BATTERY.y - BATTERY.h / 2 - 0.006, BATTERY.z), 0.01, 6));
  parts.push(rodBetween(v3(BATTERY.x, BATTERY.y - BATTERY.h / 2 - 0.006, BATTERY.z + BATTERY.d / 2), v3(BATTERY.x, BATTERY.y - BATTERY.h / 2 - 0.006, zc - t / 2), 0.01, 6));
  // straps holding the oil tank
  for (const dx of [-0.16, 0.16]) parts.push(placed(box(0.02, 0.006, 0.02), [OIL_TANK.x + dx, OIL_TANK.y, zc - 0.02]));
  return merge(parts);
}

// ───────────────────────────── fuel ─────────────────────────────

/** 200 litres, above the engine so the fuel can reach the carburettor by gravity. */
export const TANK = { x: 0, y: 0.5, z: -1.0, w: 0.8, h: 0.42, d: 0.6 };

export function tankGeometry(): { shell: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const k = TANK;
  const shell = extrude(roundedRect(k.w, k.h, 0.05), k.d, 0.015, 6).translate(k.x, k.y, k.z - k.d / 2);
  const cap = merge([placed(cylinder(0.035, 0.016, 'y', 20), [k.x - 0.2, k.y + k.h / 2 + 0.02, k.z]), placed(cylinder(0.04, 0.01, 'y', 20), [k.x - 0.2, k.y + k.h / 2 + 0.032, k.z])]);
  return { shell, cap };
}

export const TANK_FUEL = { floor: TANK.y - TANK.h / 2 + 0.008, fullHeight: TANK.h - 0.016 };
export function tankFuelGeometry(): THREE.BufferGeometry {
  return box(TANK.w - 0.02, 1, TANK.d - 0.02).translate(TANK.x, 0.5, TANK.z);
}

const BACK = FIREWALL.z - FIREWALL.t;
export const FUEL_VALVE = { x: 0.36, y: 0.2, z: BACK - 0.022 };
export const STRAINER = { x: 0.36, y: -0.2, z: BACK - 0.035 };
export const WOBBLE = { x: 0.22, y: -0.38, z: BACK - 0.04 };
export const PRIMER = { x: 0.4, y: 0.02, z: BACK - 0.02 };

export function fuelValveGeometry(): { body: THREE.BufferGeometry; handle: THREE.BufferGeometry } {
  const p = FUEL_VALVE;
  const body = merge([placed(box(0.044, 0.044, 0.036), [p.x, p.y, p.z]), placed(cylinder(0.012, 0.016, 'z', 12), [p.x, p.y, p.z - 0.026])]);
  // handle about the origin, pointing up (+Y) when ON; the view turns it about Z
  const handle = merge([placed(box(0.012, 0.06, 0.006), [0, 0.012, 0]), cylinder(0.011, 0.008, 'z', 12)]);
  return { body, handle };
}

export function strainerGeometry(): { head: THREE.BufferGeometry; bowl: THREE.BufferGeometry } {
  const p = STRAINER;
  const head = merge([placed(cylinder(0.03, 0.018, 'y', 20), [p.x, p.y + 0.02, p.z]), placed(box(0.02, 0.012, 0.036), [p.x, p.y + 0.022, p.z + 0.02])]);
  const bowl = merge([placed(cylinder(0.026, 0.045, 'y', 20), [p.x, p.y - 0.012, p.z]), placed(cylinder(0.006, 0.012, 'y', 8), [p.x, p.y - 0.04, p.z])]);
  return { head, bowl };
}

/** Hand-operated wobble pump: a body on the firewall and a handle rocked to and fro. */
export function wobblePumpGeometry(): { body: THREE.BufferGeometry; handle: THREE.BufferGeometry } {
  const p = WOBBLE;
  const body = merge([
    placed(cylinder(0.045, 0.05, 'z', 28), [p.x, p.y, p.z]),
    placed(box(0.1, 0.1, 0.012), [p.x, p.y, BACK - 0.006]),
    placed(cylinder(0.01, 0.03, 'x', 10), [p.x + 0.05, p.y + 0.02, p.z]),
    placed(cylinder(0.01, 0.03, 'x', 10), [p.x - 0.05, p.y - 0.02, p.z]),
  ]);
  // handle about its pivot on the pump's spindle, pointing up
  const handle = merge([placed(cylinder(0.012, 0.016, 'z', 14), [0, 0, 0]), placed(box(0.012, 0.16, 0.008), [0, 0.08, 0]), placed(cylinder(0.014, 0.05, 'z', 12), [0, 0.16, -0.025])]);
  return { body, handle };
}

/** Where the wobble pump's handle pivots. */
export const WOBBLE_PIVOT = v3(WOBBLE.x, WOBBLE.y, WOBBLE.z - 0.033);

/** Hand primer: plunger body on the back of the firewall. The knob moves along -Z. */
export function primerGeometry(): { body: THREE.BufferGeometry; knob: THREE.BufferGeometry } {
  const p = PRIMER;
  const body = placed(cylinder(0.011, 0.05, 'z', 14), [p.x, p.y, p.z - 0.006]);
  const knob = merge([placed(cylinder(0.004, 0.05, 'z', 8), [0, 0, -0.02]), placed(cylinder(0.014, 0.014, 'z', 14), [0, 0, -0.05])]);
  return { body, knob };
}

/** The primer's nozzle: into the plenum of the blower case, low on the left, from where the impeller spreads the fuel to every cylinder. */
export const PRIMER_ANGLE = (240 * Math.PI) / 180;
export const PRIMER_NOZZLE = polar(PRIMER_ANGLE, BLOWER.r + 0.004, -0.212);

export function primerNozzleGeometry(): THREE.BufferGeometry {
  return merge([rodBetween(polar(PRIMER_ANGLE, BLOWER.r - 0.004, -0.212), polar(PRIMER_ANGLE, BLOWER.r + 0.016, -0.212), 0.008, 6), rodBetween(polar(PRIMER_ANGLE, BLOWER.r - 0.09, -0.212), polar(PRIMER_ANGLE, BLOWER.r, -0.212), 0.0028, 8)]);
}

const THRU = FIREWALL.z + 0.01;

/** Centre lines of the fuel plumbing, in the order the fuel flows. */
export function fuelPaths(): Record<'tankToValve' | 'valveToStrainer' | 'strainerToWobble' | 'wobbleToPump' | 'pumpToCarb' | 'strainerToPrimer' | 'primerToNozzle', THREE.Vector3[]> {
  const k = TANK;
  const fv = FUEL_VALVE;
  const st = STRAINER;
  const w = WOBBLE;
  const pin = FUEL_PUMP_IN;
  const pout = FUEL_PUMP_OUT;
  const bowlSide = CARB.w / 2 + CARB.bowl.w;
  const noz = PRIMER_NOZZLE;
  const out = polar(PRIMER_ANGLE, BLOWER.r + 0.06, -0.212);
  return {
    tankToValve: [v3(fv.x, k.y - k.h / 2 - 0.004, k.z + 0.2), v3(fv.x, k.y - k.h / 2 - 0.05, k.z + 0.24), v3(fv.x, fv.y + 0.02, BACK - 0.1), v3(fv.x, fv.y, fv.z - 0.018)],
    valveToStrainer: [v3(fv.x, fv.y - 0.022, fv.z), v3(fv.x, st.y + 0.03, st.z)],
    strainerToWobble: [v3(st.x - 0.01, st.y + 0.022, st.z + 0.038), v3(st.x - 0.03, st.y - 0.02, st.z + 0.03), v3(w.x + 0.09, w.y + 0.02, w.z), v3(w.x + 0.065, w.y + 0.02, w.z)],
    wobbleToPump: [v3(w.x - 0.065, w.y - 0.02, w.z), v3(w.x - 0.1, w.y - 0.02, w.z + 0.02), v3(0.14, -0.33, THRU), v3(0.17, -0.2, -0.47), v3(pin.x + 0.03, pin.y - 0.01, pin.z - 0.02), v3(pin.x, pin.y, pin.z)],
    pumpToCarb: [v3(pout.x, pout.y, pout.z), v3(pout.x + 0.006, -0.2, -0.36), v3(0.105, -0.262, -0.3), v3(0.09, -0.292, -0.245), v3(bowlSide + 0.012, -0.292, CARB.z), v3(bowlSide - 0.001, -0.292, CARB.z)],
    strainerToPrimer: [v3(st.x + 0.028, st.y + 0.02, st.z), v3(PRIMER.x + 0.03, st.y + 0.04, PRIMER.z), v3(PRIMER.x, PRIMER.y - 0.012, PRIMER.z + 0.004)],
    primerToNozzle: [v3(PRIMER.x, PRIMER.y + 0.012, PRIMER.z), v3(PRIMER.x - 0.03, PRIMER.y + 0.03, THRU - 0.02), v3(0.32, 0.0, THRU), v3(out.x + 0.04, out.y + 0.02, -0.4), v3(out.x, out.y, -0.28), v3(out.x, out.y, -0.212), noz.clone()],
  };
}

/** A fuel, oil or primer line: tube with a nut at each end. */
export function lineGeometry(path: THREE.Vector3[], radius = 0.0048): THREE.BufferGeometry {
  const n = path.length;
  const nut = (a: THREE.Vector3, b: THREE.Vector3) => rodBetween(a, a.clone().lerp(b, Math.min(1, 0.014 / a.distanceTo(b))), radius + 0.0028, 6);
  return merge([sweepRod(path, radius, Math.max(8, n * 10), 8), nut(path[0], path[1]), nut(path[n - 1], path[n - 2])]);
}

// ───────────────────────────── oil ─────────────────────────────

/** The oil tank: the engine keeps almost no oil in itself (a dry sump), so it carries its own tank. */
export const OIL_TANK = { x: 0.28, y: 0.06, z: -0.79, r: 0.12, length: 0.5 };

export function oilTankGeometry(): { shell: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const o = OIL_TANK;
  const half = o.length / 2;
  const shell = latheX(
    [
      [-half, 0],
      [-half, o.r - 0.015],
      [-half + 0.015, o.r],
      [half - 0.015, o.r],
      [half, o.r - 0.015],
      [half, 0],
    ],
    40,
  ).translate(o.x, o.y, o.z);
  const cap = merge([placed(cylinder(0.026, 0.04, 'y', 18), [o.x - 0.12, o.y + o.r + 0.01, o.z]), placed(cylinder(0.03, 0.01, 'y', 18), [o.x - 0.12, o.y + o.r + 0.032, o.z])]);
  return { shell, cap };
}

export function oilPaths(): { feed: THREE.Vector3[]; back: THREE.Vector3[] } {
  const o = OIL_TANK;
  const i = OIL_PUMP_IN;
  const r = OIL_PUMP_OUT;
  return {
    feed: [v3(o.x - 0.15, o.y - o.r + 0.004, o.z + 0.04), v3(o.x - 0.15, o.y - o.r - 0.06, o.z + 0.08), v3(0.07, -0.26, THRU - 0.03), v3(0.04, -0.27, -0.48), v3(i.x, -0.26, i.z - 0.02), v3(i.x, i.y, i.z)],
    back: [v3(r.x, r.y, r.z), v3(r.x, -0.25, r.z - 0.02), v3(-0.05, -0.27, -0.48), v3(-0.06, -0.26, THRU - 0.03), v3(0.1, -0.25, BACK - 0.12), v3(o.x + o.length / 2 + 0.06, -0.1, o.z), v3(o.x + o.length / 2 + 0.05, o.y + o.r + 0.03, o.z), v3(o.x + 0.15, o.y + o.r + 0.03, o.z), v3(o.x + 0.15, o.y + o.r - 0.004, o.z)],
  };
}

// ───────────────────────────── electrical ─────────────────────────────

export const BATTERY = { x: -0.32, y: -0.42, z: -0.82, w: 0.26, h: 0.22, d: 0.17 };

export function batteryGeometry(): { case: THREE.BufferGeometry; posts: THREE.BufferGeometry } {
  const b = BATTERY;
  const body = merge([placed(box(b.w, b.h, b.d), [b.x, b.y, b.z]), placed(box(b.w + 0.006, 0.02, b.d + 0.006), [b.x, b.y + b.h / 2 - 0.012, b.z])]);
  const posts = merge([placed(cylinder(0.01, 0.02, 'y', 10), [b.x - 0.08, b.y + b.h / 2 + 0.01, b.z]), placed(cylinder(0.01, 0.02, 'y', 10), [b.x + 0.08, b.y + b.h / 2 + 0.01, b.z])]);
  return { case: body, posts };
}

/** Starter contactor and booster coil on the back of the firewall. */
export const CONTACTOR = { x: -0.12, y: 0.38, z: BACK - 0.03 };
export const BOOSTER = { x: 0.16, y: 0.36, z: BACK - 0.035 };

export function contactorGeometry(): THREE.BufferGeometry {
  const c = CONTACTOR;
  return merge([placed(cylinder(0.026, 0.056, 'x', 16), [c.x, c.y, c.z]), placed(box(0.034, 0.008, 0.05), [c.x, c.y - 0.026, c.z + 0.008])]);
}

export function boosterCoilGeometry(): THREE.BufferGeometry {
  const b = BOOSTER;
  return merge([placed(box(0.09, 0.06, 0.05), [b.x, b.y, b.z]), placed(box(0.1, 0.07, 0.006), [b.x, b.y, BACK - 0.003]), placed(cylinder(0.008, 0.016, 'y', 10), [b.x + 0.025, b.y + 0.036, b.z])]);
}

/** Heavy cable from the battery to the contactor and through the firewall to the starter; and the booster coil's lead to the left magneto. */
export function cablePaths(): { battery: THREE.Vector3[]; starter: THREE.Vector3[]; booster: THREE.Vector3[] } {
  const b = BATTERY;
  const c = CONTACTOR;
  const s = STARTER_TERMINAL;
  const bo = BOOSTER;
  const mag = MAGNETO.L;
  return {
    battery: [v3(b.x + 0.08, b.y + b.h / 2 + 0.02, b.z), v3(b.x + 0.09, b.y + b.h / 2 + 0.1, b.z + 0.05), v3(-0.36, 0.1, BACK - 0.07), v3(-0.25, 0.38, BACK - 0.05), v3(c.x - 0.045, c.y, BACK - 0.03), v3(c.x - 0.028, c.y, c.z)],
    starter: [v3(c.x + 0.028, c.y, c.z), v3(c.x + 0.05, c.y - 0.02, BACK - 0.01), v3(-0.05, 0.3, THRU), v3(-0.02, 0.2, -0.5), v3(s.x, s.y + 0.03, s.z - 0.03), v3(s.x, s.y, s.z)],
    booster: [v3(bo.x + 0.025, bo.y + 0.044, bo.z), v3(bo.x + 0.02, bo.y + 0.08, BACK - 0.02), v3(0.15, 0.3, THRU), v3(0.16, 0.2, -0.5), v3(mag.x + MAGNETO.w / 2 + 0.02, mag.y - 0.012, -0.41), v3(mag.x + MAGNETO.w / 2 + 0.013, mag.y - 0.012, -0.397)],
  };
}

export function cableGeometry(path: THREE.Vector3[], radius = 0.0065): THREE.BufferGeometry {
  return sweepRod(path, radius, path.length * 12, 8);
}
