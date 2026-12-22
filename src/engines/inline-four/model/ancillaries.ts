import * as THREE from 'three';
import { box, cylinder, extrude, gear, latheX, merge, placed, rodBetween, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { BLOCK, hullOfCircles } from './block';
import { FLYWHEEL, PULLEY } from './moving';

/**
 * What is bolted to the outside of the engine, in engine coordinates: the
 * cooling system with its pump, radiator and fan, the belt drive with the
 * alternator, the starter and the oil filter.
 */

// ───────────────────────────── cooling ─────────────────────────────

export const WATER_PUMP = { x: -0.108, y: 0.118, r: 0.036, z0: BLOCK.half, z1: PULLEY.z - 0.016, pulleyR: 0.034 };
/** The thermostat housing, on the exhaust side of the head at its front end: hot water leaves the engine here. */
export const THERMOSTAT = { x: -0.092, y: 0.31, z: 0.17, r: 0.022 };
export const PUMP_INLET = v3(WATER_PUMP.x - 0.05, WATER_PUMP.y - 0.05, WATER_PUMP.z0 + 0.025);
export const THERMOSTAT_OUTLET = v3(-0.125, 0.33, 0.25);

/** Water pump on the front of the block, and the thermostat housing on the side of the head with its outlet. */
export function waterPumpGeometry(): { body: THREE.BufferGeometry; housing: THREE.BufferGeometry } {
  const w = WATER_PUMP;
  const zc = (w.z0 + w.z1) / 2;
  const body = merge([
    placed(cylinder(w.r, w.z1 - w.z0, 'z', 36), [w.x, w.y, zc]),
    // the volute's foot on the block
    placed(box(0.044, 0.05, 0.016), [-0.078, w.y - 0.012, w.z0 + 0.008]),
    // nose that carries the pulley bearing
    placed(cylinder(0.018, 0.014, 'z', 20), [w.x, w.y, w.z1 + 0.005]),
    sweepPipe([v3(w.x - 0.024, w.y - 0.024, zc), PUMP_INLET], 0.019, 0.015, 1, 18),
  ]);
  const t = THERMOSTAT;
  const housing = merge([placed(cylinder(t.r, 0.034, 'x', 24), [t.x, t.y, t.z]), sweepPipe([v3(t.x - 0.01, t.y + 0.004, t.z + 0.008), v3(t.x - 0.022, t.y + 0.016, t.z + 0.04), THERMOSTAT_OUTLET], 0.0185, 0.015, 16, 18)]);
  return { body, housing };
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

export const RADIATOR = { z: 0.6, t: 0.036, x: 0.29, y0: -0.02, y1: 0.33, tank: 0.032 };
export const RAD_INLET = v3(-RADIATOR.x - 0.016, 0.28, RADIATOR.z - 0.04);
export const RAD_OUTLET = v3(RADIATOR.x + 0.016, 0.02, RADIATOR.z - 0.04);

export function radiatorGeometry(): { core: THREE.BufferGeometry; tanks: THREE.BufferGeometry } {
  const r = RADIATOR;
  const h = r.y1 - r.y0;
  const yc = (r.y0 + r.y1) / 2;
  const fins: THREE.BufferGeometry[] = [placed(box(2 * r.x, h, r.t * 0.7), [0, yc, r.z])];
  const n = 18;
  for (let i = 0; i < n; i++) fins.push(placed(box(2 * r.x, 0.005, r.t), [0, r.y0 + ((i + 0.5) * h) / n, r.z]));
  const tanks: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) tanks.push(placed(box(r.tank, h + 0.02, r.t + 0.014), [s * (r.x + r.tank / 2), yc, r.z]));
  tanks.push(rodBetween(v3(RAD_INLET.x, RAD_INLET.y, r.z), RAD_INLET, 0.018, 16));
  tanks.push(rodBetween(v3(RAD_OUTLET.x, RAD_OUTLET.y, r.z), RAD_OUTLET, 0.018, 16));
  return { core: merge(fins), tanks: merge(tanks) };
}

/** Hot water from the thermostat to the top of the radiator. */
export function upperHosePath(): THREE.Vector3[] {
  return [THERMOSTAT_OUTLET, v3(-0.15, 0.32, 0.36), v3(-0.24, 0.3, 0.47), v3(-0.29, 0.285, 0.53), RAD_INLET];
}

/** Cooled water from the bottom of the radiator back across to the pump. */
export function lowerHosePath(): THREE.Vector3[] {
  return [RAD_OUTLET, v3(0.25, 0.0, 0.5), v3(0.05, 0.0, 0.42), v3(-0.11, 0.04, 0.34), v3(-0.14, 0.06, 0.28), PUMP_INLET];
}

export function hoseGeometry(path: THREE.Vector3[]): THREE.BufferGeometry {
  return sweepPipe(path, 0.02, 0.0158, 48, 18);
}

export const FAN = { y: 0.155, z: RADIATOR.z - 0.07, r: 0.165, blades: 7 };

/** The electric fan behind the radiator: its shroud and motor stand still, the rotor turns. */
export function fanGeometry(): { shroud: THREE.BufferGeometry; rotor: THREE.BufferGeometry } {
  const f = FAN;
  const ring = sweepPipe([v3(0, f.y, f.z - 0.03), v3(0, f.y, RADIATOR.z - RADIATOR.t / 2)], f.r + 0.014, f.r + 0.009, 1, 56);
  const motor = placed(cylinder(0.042, 0.046, 'z', 24), [0, f.y, f.z - 0.034]);
  const struts = [0, 1, 2].map((k) => {
    const a = (k / 3) * Math.PI * 2 + 0.5;
    return rodBetween(v3(0.04 * Math.cos(a), f.y + 0.04 * Math.sin(a), f.z - 0.04), v3((f.r + 0.01) * Math.cos(a), f.y + (f.r + 0.01) * Math.sin(a), f.z - 0.03), 0.006, 6);
  });
  const parts: THREE.BufferGeometry[] = [cylinder(0.046, 0.028, 'z', 28)];
  const s = new THREE.Shape();
  s.moveTo(0.042, -0.018);
  s.quadraticCurveTo(0.11, -0.046, f.r, -0.028);
  s.lineTo(f.r, 0.032);
  s.quadraticCurveTo(0.1, 0.028, 0.042, 0.02);
  s.closePath();
  const blade = extrude(s, 0.003, 0, 8).translate(0, 0, -0.0015);
  for (let k = 0; k < f.blades; k++) parts.push(blade.clone().rotateX(0.5).rotateZ((k / f.blades) * Math.PI * 2));
  return { shroud: merge([ring, motor, ...struts]), rotor: merge(parts) };
}

export const BOTTLE = { x: 0.38, y0: 0.18, h: 0.13, z: 0.5, r: 0.046 };

/** Expansion bottle: where the coolant goes when it swells with heat, and where its level can be seen. */
export function bottleGeometry(): { shell: THREE.BufferGeometry; cap: THREE.BufferGeometry; pipe: THREE.BufferGeometry } {
  const b = BOTTLE;
  const shell = sweepPipe([v3(b.x, b.y0, b.z), v3(b.x, b.y0 + b.h, b.z)], b.r, b.r - 0.003, 1, 32);
  const floor = placed(cylinder(b.r, 0.003, 'y', 32), [b.x, b.y0 - 0.0015, b.z]);
  const cap = placed(cylinder(0.022, 0.016, 'y', 16), [b.x, b.y0 + b.h + 0.008, b.z]);
  const lid = placed(cylinder(b.r, 0.003, 'y', 32), [b.x, b.y0 + b.h + 0.0015, b.z]);
  const r = RADIATOR;
  const pipe = sweepRod([v3(r.x + r.tank / 2, r.y1 + 0.006, r.z), v3(r.x + 0.03, r.y1 + 0.03, r.z - 0.05), v3(b.x - 0.02, b.y0 + b.h + 0.03, b.z + 0.03), v3(b.x, b.y0 + b.h + 0.006, b.z)], 0.0045, 30, 8);
  return { shell: merge([shell, floor, lid]), cap, pipe };
}

/** Coolant in the expansion bottle: a unit-height column to be scaled to the level. */
export function bottleCoolantGeometry(): THREE.BufferGeometry {
  return cylinder(BOTTLE.r - 0.004, 1, 'y', 28).translate(BOTTLE.x, 0.5, BOTTLE.z);
}

// ───────────────────────────── belt drive ─────────────────────────────

export const ALTERNATOR = { x: 0.13, y: 0.168, z0: 0.168, z1: 0.236, r: 0.056, pulleyR: 0.028 };

export function alternatorGeometry(): { body: THREE.BufferGeometry; bracket: THREE.BufferGeometry } {
  const a = ALTERNATOR;
  const zc = (a.z0 + a.z1) / 2;
  const parts: THREE.BufferGeometry[] = [placed(cylinder(a.r, a.z1 - a.z0, 'z', 36), [a.x, a.y, zc])];
  for (let k = 0; k < 12; k++) {
    const ang = (k / 12) * Math.PI * 2;
    parts.push(placed(box(0.007, 0.011, a.z1 - a.z0 - 0.012), [a.x + (a.r + 0.001) * Math.cos(ang), a.y + (a.r + 0.001) * Math.sin(ang), zc], [0, 0, ang]));
  }
  parts.push(placed(cylinder(0.015, PULLEY.z - a.z1 - 0.008, 'z', 16), [a.x, a.y, (a.z1 + PULLEY.z - 0.008) / 2]));
  const bracket = merge([placed(box(0.05, 0.02, 0.05), [a.x - 0.045, a.y - 0.035, a.z0 + 0.02]), placed(box(0.02, 0.06, 0.02), [a.x - 0.06, a.y - 0.07, a.z0 + 0.02])]);
  return { body: merge(parts), bracket };
}

/** The ribbed belt from the crankshaft pulley round the water pump and the alternator. */
export function beltGeometry(): THREE.BufferGeometry {
  const t = 0.004;
  const circles = [
    { x: 0, y: 0, r: PULLEY.r },
    { x: WATER_PUMP.x, y: WATER_PUMP.y, r: WATER_PUMP.pulleyR },
    { x: ALTERNATOR.x, y: ALTERNATOR.y, r: ALTERNATOR.pulleyR },
  ];
  const inner = hullOfCircles(
    circles.map((c) => ({ ...c, r: c.r + 0.0003 })),
    96,
  );
  const outer = hullOfCircles(
    circles.map((c) => ({ ...c, r: c.r + t })),
    96,
  );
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
const PINION_DIR = (-22 * Math.PI) / 180;
export const STARTER = {
  /** axis of the pinion: low on the intake side */
  x: (FLYWHEEL.r + PINION_R) * Math.cos(PINION_DIR),
  y: (FLYWHEEL.r + PINION_R) * Math.sin(PINION_DIR),
  dir: PINION_DIR,
  /** the pinion slides back along its shaft into the ring gear when the solenoid pulls */
  pinionRest: FLYWHEEL.z + 0.022,
  pinionEngaged: FLYWHEEL.z,
  motorR: 0.03,
  z0: -0.2,
  z1: -0.075,
};

export function starterGeometry(): THREE.BufferGeometry {
  const s = STARTER;
  const mx = s.x + 0.002;
  const my = s.y - 0.004;
  return merge([
    placed(cylinder(s.motorR, s.z1 - s.z0, 'z', 28), [mx, my, (s.z0 + s.z1) / 2]),
    placed(cylinder(0.018, 0.08, 'z', 20), [mx + 0.006, my + 0.04, s.z0 + 0.05]),
    placed(cylinder(0.007, s.z0 - s.pinionRest + 0.004, 'z', 12), [s.x, s.y, (s.z0 + s.pinionRest) / 2]),
    placed(box(0.012, 0.05, 0.05), [mx - 0.03, my + 0.012, s.z0 + 0.02]),
  ]);
}

export function pinionGeometry(): THREE.BufferGeometry {
  return gear(PINION_TEETH, PINION_R, 0.012, 0.007);
}

// ───────────────────────────── oil filter ─────────────────────────────

/** The oil filter, on a boss on the intake side of the block, pointing out and a little down. */
export const OIL_FILTER = { x: BLOCK.skirtX, y: 0.02, z: 0.12, r: 0.036, length: 0.085 };

export function oilFilterGeometry(): { can: THREE.BufferGeometry; base: THREE.BufferGeometry } {
  const f = OIL_FILTER;
  const can = latheX(
    [
      [0, 0],
      [0, f.r - 0.005],
      [0.005, f.r],
      [f.length - 0.004, f.r],
      [f.length, f.r - 0.003],
      [f.length, 0],
    ],
    32,
  ).translate(f.x + 0.012, f.y, f.z);
  const base = placed(cylinder(f.r + 0.004, 0.012, 'x', 28), [f.x + 0.006, f.y, f.z]);
  return { can, base };
}
