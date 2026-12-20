import * as THREE from 'three';
import { box, cylinder, extrude, gear, latheX, merge, placed, rodBetween, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { BLOCK, FRONT_COVER, PAN } from './block';
import { toEngine } from './layout';
import { FLYWHEEL, PULLEY } from './moving';

/**
 * What is bolted to the outside of the engine, in engine coordinates: the
 * cooling system with its pump, radiator and fan, the belt drive with the
 * alternator, the starter and the oil filter.
 */

// ───────────────────────────── cooling ─────────────────────────────

export const WATER_PUMP = { y: 0.16, r: 0.056, z0: FRONT_COVER.z1, z1: FRONT_COVER.z1 + 0.026, pulleyR: 0.06 };
/** Where the pump delivers into the front of each bank. */
export function blockInlet(bank: number): THREE.Vector3 {
  return toEngine(bank, v3(0.19, 0, 0)).setZ(BLOCK.half);
}
export const PUMP_INLET = v3(-0.078, 0.112, 0.348);
export const PUMP_OUTLET = v3(0.062, 0.238, 0.348);

/** Water pump: the body with its two arms to the banks, the inlet from the radiator and the thermostat housing on top. */
export function waterPumpGeometry(): { body: THREE.BufferGeometry; housing: THREE.BufferGeometry } {
  const w = WATER_PUMP;
  const zc = (w.z0 + w.z1) / 2;
  const parts: THREE.BufferGeometry[] = [placed(cylinder(w.r, w.z1 - w.z0, 'z', 36), [0, w.y, zc])];
  for (const bank of [0, 1]) {
    const to = blockInlet(bank);
    const s = Math.sign(to.x);
    parts.push(sweepRod([v3(s * 0.03, w.y - 0.012, zc), v3(s * 0.095, to.y + 0.004, zc), v3(to.x, to.y, to.z + 0.02), to], 0.019, 20, 14));
  }
  // nose that carries the pulley bearing
  parts.push(placed(cylinder(0.022, 0.014, 'z', 20), [0, w.y, w.z1 + 0.005]));
  parts.push(sweepPipe([v3(-0.036, w.y - 0.026, zc + 0.004), PUMP_INLET], 0.02, 0.016, 1, 18));
  const housing = merge([
    placed(cylinder(0.03, 0.03, 'z', 24), [0.03, w.y + 0.052, zc + 0.004]),
    sweepPipe([v3(0.034, w.y + 0.058, zc + 0.012), PUMP_OUTLET], 0.02, 0.016, 1, 18),
    placed(box(0.05, 0.014, 0.022), [0.022, w.y + 0.04, zc]),
  ]);
  return { body: merge(parts), housing };
}

/** A pulley with a plain rim, centred on the origin, turning about Z. */
export function pulleyGeometry(radius: number, width: number, bore: number): THREE.BufferGeometry {
  const h = width / 2;
  return latheX(
    [
      [-h, bore],
      [-h, radius + 0.002],
      [-h + 0.002, radius],
      [h - 0.002, radius],
      [h, radius + 0.002],
      [h, bore],
    ],
    48,
  ).rotateY(-Math.PI / 2);
}

export const RADIATOR = { z: 0.66, t: 0.04, x: 0.31, y0: -0.12, y1: 0.3, tank: 0.035 };
export const RAD_INLET = v3(RADIATOR.x + 0.018, 0.25, RADIATOR.z - 0.05);
export const RAD_OUTLET = v3(-RADIATOR.x - 0.018, -0.07, RADIATOR.z - 0.05);

export function radiatorGeometry(): { core: THREE.BufferGeometry; tanks: THREE.BufferGeometry } {
  const r = RADIATOR;
  const h = r.y1 - r.y0;
  const yc = (r.y0 + r.y1) / 2;
  const fins: THREE.BufferGeometry[] = [placed(box(2 * r.x, h, r.t * 0.7), [0, yc, r.z])];
  // the flat tubes the water runs through, with the fins between them
  const n = 20;
  for (let i = 0; i < n; i++) fins.push(placed(box(2 * r.x, 0.005, r.t), [0, r.y0 + ((i + 0.5) * h) / n, r.z]));
  const tanks: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) tanks.push(placed(box(r.tank, h + 0.02, r.t + 0.016), [s * (r.x + r.tank / 2), yc, r.z]));
  tanks.push(rodBetween(v3(RAD_INLET.x, RAD_INLET.y, r.z), RAD_INLET, 0.019, 16));
  tanks.push(rodBetween(v3(RAD_OUTLET.x, RAD_OUTLET.y, r.z), RAD_OUTLET, 0.019, 16));
  // filler neck and cap
  tanks.push(placed(cylinder(0.02, 0.03, 'y', 16), [-r.x - r.tank / 2, r.y1 + 0.022, r.z]));
  return { core: merge(fins), tanks: merge(tanks) };
}

/** Hoses between the engine and the radiator: hot water out at the top, cooled water back at the bottom. */
export function upperHosePath(): THREE.Vector3[] {
  return [PUMP_OUTLET, v3(0.1, 0.268, 0.42), v3(0.2, 0.272, 0.53), v3(0.29, 0.262, 0.585), RAD_INLET];
}

export function lowerHosePath(): THREE.Vector3[] {
  return [RAD_OUTLET, v3(-0.3, -0.066, 0.56), v3(-0.22, -0.03, 0.47), v3(-0.13, 0.06, 0.39), PUMP_INLET];
}

export function hoseGeometry(path: THREE.Vector3[]): THREE.BufferGeometry {
  return sweepPipe(path, 0.021, 0.0165, 48, 18);
}

export const FAN = { y: 0.09, z: RADIATOR.z - 0.075, r: 0.185, blades: 7 };

/** The electric fan behind the radiator: its shroud and motor stand still, the rotor turns. */
export function fanGeometry(): { shroud: THREE.BufferGeometry; rotor: THREE.BufferGeometry } {
  const f = FAN;
  const ring = sweepPipe([v3(0, f.y, f.z - 0.03), v3(0, f.y, RADIATOR.z - RADIATOR.t / 2)], f.r + 0.014, f.r + 0.009, 1, 56);
  const motor = placed(cylinder(0.045, 0.05, 'z', 24), [0, f.y, f.z - 0.035]);
  const struts = [0, 1, 2].map((k) => {
    const a = (k / 3) * Math.PI * 2 + 0.5;
    return rodBetween(v3(0.04 * Math.cos(a), f.y + 0.04 * Math.sin(a), f.z - 0.04), v3((f.r + 0.01) * Math.cos(a), f.y + (f.r + 0.01) * Math.sin(a), f.z - 0.03), 0.006, 6);
  });
  // rotor, centred on the origin: a hub and swept, twisted blades
  const parts: THREE.BufferGeometry[] = [cylinder(0.05, 0.03, 'z', 28)];
  const s = new THREE.Shape();
  s.moveTo(0.045, -0.02);
  s.quadraticCurveTo(0.12, -0.05, f.r, -0.03);
  s.lineTo(f.r, 0.035);
  s.quadraticCurveTo(0.11, 0.03, 0.045, 0.022);
  s.closePath();
  const blade = extrude(s, 0.003, 0, 8).translate(0, 0, -0.0015);
  for (let k = 0; k < f.blades; k++) {
    const b = blade.clone().rotateX(0.5);
    parts.push(b.rotateZ((k / f.blades) * Math.PI * 2));
  }
  return { shroud: merge([ring, motor, ...struts]), rotor: merge(parts) };
}

export const BOTTLE = { x: -0.39, y0: 0.15, h: 0.15, z: 0.52, r: 0.052 };

/** Expansion bottle: where the coolant goes when it swells with heat, and where its level can be seen. */
export function bottleGeometry(): { shell: THREE.BufferGeometry; cap: THREE.BufferGeometry; pipe: THREE.BufferGeometry } {
  const b = BOTTLE;
  const shell = sweepPipe([v3(b.x, b.y0, b.z), v3(b.x, b.y0 + b.h, b.z)], b.r, b.r - 0.003, 1, 32);
  const floor = placed(cylinder(b.r, 0.003, 'y', 32), [b.x, b.y0 - 0.0015, b.z]);
  const cap = placed(cylinder(0.024, 0.016, 'y', 16), [b.x, b.y0 + b.h + 0.008, b.z]);
  const lid = placed(cylinder(b.r, 0.003, 'y', 32), [b.x, b.y0 + b.h + 0.0015, b.z]);
  const r = RADIATOR;
  const pipe = sweepRod([v3(-r.x - r.tank / 2, r.y1 + 0.03, r.z), v3(-r.x - 0.03, r.y1 + 0.03, r.z - 0.06), v3(b.x + 0.02, b.y0 + b.h + 0.03, b.z + 0.03), v3(b.x, b.y0 + b.h + 0.006, b.z)], 0.005, 30, 8);
  return { shell: merge([shell, floor, lid]), cap, pipe };
}

/** Coolant in the expansion bottle: a unit-height column to be scaled to the level. */
export function bottleCoolantGeometry(): THREE.BufferGeometry {
  return cylinder(BOTTLE.r - 0.004, 1, 'y', 28).translate(BOTTLE.x, 0.5, BOTTLE.z);
}

// ───────────────────────────── belt drive ─────────────────────────────

export const ALTERNATOR = { x: 0.24, y: 0.2, z0: 0.255, z1: 0.305, r: 0.062, pulleyR: 0.03 };

export function alternatorGeometry(): { body: THREE.BufferGeometry; bracket: THREE.BufferGeometry } {
  const a = ALTERNATOR;
  const zc = (a.z0 + a.z1) / 2;
  const parts: THREE.BufferGeometry[] = [placed(cylinder(a.r, a.z1 - a.z0, 'z', 36), [a.x, a.y, zc])];
  // cooling slots round the case, shown as ribs
  for (let k = 0; k < 12; k++) {
    const ang = (k / 12) * Math.PI * 2;
    parts.push(placed(box(0.008, 0.012, a.z1 - a.z0 - 0.012), [a.x + (a.r + 0.001) * Math.cos(ang), a.y + (a.r + 0.001) * Math.sin(ang), zc], [0, 0, ang]));
  }
  parts.push(placed(cylinder(0.016, 0.012, 'z', 16), [a.x, a.y, a.z1 + 0.004]));
  const bracket = merge([placed(box(0.09, 0.02, 0.02), [a.x - 0.09, a.y - 0.03, a.z0 - 0.002]), placed(box(0.02, 0.07, 0.02), [a.x - 0.03, a.y - 0.085, a.z0 - 0.002])]);
  return { body: merge(parts), bracket };
}

/** Convex outline wrapped round a set of circles: the path of a belt over its pulleys. */
function wrap(circles: { x: number; y: number; r: number }[]): [number, number][] {
  const pts: [number, number][] = [];
  for (const c of circles) for (let i = 0; i < 96; i++) pts.push([c.x + c.r * Math.cos((i / 96) * Math.PI * 2), c.y + c.r * Math.sin((i / 96) * Math.PI * 2)]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (const p of pts.slice().reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** The ribbed belt from the crankshaft pulley round the water pump and the alternator. */
export function beltGeometry(): THREE.BufferGeometry {
  const t = 0.004;
  const circles = [
    { x: 0, y: 0, r: PULLEY.r },
    { x: 0, y: WATER_PUMP.y, r: WATER_PUMP.pulleyR },
    { x: ALTERNATOR.x, y: ALTERNATOR.y, r: ALTERNATOR.pulleyR },
  ];
  const inner = wrap(circles.map((c) => ({ ...c, r: c.r + 0.0003 })));
  const outer = wrap(circles.map((c) => ({ ...c, r: c.r + t })));
  const s = new THREE.Shape();
  outer.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
  s.closePath();
  const hole = new THREE.Path();
  inner.forEach(([x, y], i) => (i === 0 ? hole.moveTo(x, y) : hole.lineTo(x, y)));
  hole.closePath();
  s.holes.push(hole);
  const w = PULLEY.w - 0.004;
  return extrude(s, w, 0, 4).translate(0, 0, PULLEY.z - w / 2);
}

// ───────────────────────────── starter ─────────────────────────────

export const PINION_TEETH = 11;
const PINION_R = (FLYWHEEL.r / FLYWHEEL.teeth) * PINION_TEETH;
const PINION_DIR = (200 * Math.PI) / 180;
export const STARTER = {
  /** axis of the pinion */
  x: (FLYWHEEL.r + PINION_R) * Math.cos(PINION_DIR),
  y: (FLYWHEEL.r + PINION_R) * Math.sin(PINION_DIR),
  dir: PINION_DIR,
  /** the pinion slides back along its shaft into the ring gear when the solenoid pulls */
  pinionRest: FLYWHEEL.z + 0.024,
  pinionEngaged: FLYWHEEL.z,
  motorR: 0.032,
  z0: -0.232,
  z1: -0.085,
};

export function starterGeometry(): THREE.BufferGeometry {
  const s = STARTER;
  const mx = s.x - 0.003;
  const my = s.y - 0.004;
  return merge([
    placed(cylinder(s.motorR, s.z1 - s.z0, 'z', 28), [mx, my, (s.z0 + s.z1) / 2]),
    // the solenoid that throws the pinion and closes the heavy contacts
    placed(cylinder(0.019, 0.085, 'z', 20), [mx - 0.026, my - 0.036, s.z0 + 0.06]),
    placed(cylinder(0.008, 0.05, 'z', 12), [s.x, s.y, s.z0 - 0.018]),
    placed(box(0.05, 0.03, 0.012), [mx + 0.03, my + 0.02, s.z0 + 0.03]),
  ]);
}

export function pinionGeometry(): THREE.BufferGeometry {
  return gear(PINION_TEETH, PINION_R, 0.014, 0.008);
}

// ───────────────────────────── oil filter ─────────────────────────────

export const OIL_FILTER = { x: 0.075, z: 0.13, r: 0.04, length: 0.09 };

export function oilFilterGeometry(): { can: THREE.BufferGeometry; base: THREE.BufferGeometry } {
  const f = OIL_FILTER;
  const top = PAN.shallow - 0.012;
  const can = latheX(
    [
      [0, 0],
      [0, f.r - 0.006],
      [0.006, f.r],
      [f.length - 0.004, f.r],
      [f.length, f.r - 0.003],
      [f.length, 0],
    ],
    32,
  )
    .rotateZ(-Math.PI / 2)
    .translate(f.x, top, f.z);
  const base = placed(cylinder(f.r + 0.004, 0.012, 'y', 28), [f.x, PAN.shallow - 0.006, f.z]);
  return { can, base };
}
