import * as THREE from 'three';
import { box, cylinder, hollow, merge, rodBetween, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { latheY, latheZ } from './engine';
import * as L from './layout';

/**
 * What stands round the engine on the test bed: the skid, the traction
 * alternator and the bank of resistors it feeds, the radiators, the tanks and
 * the batteries. True metres.
 */

/** the foot of everything that stands on the floor */
const FL = L.FLOOR + L.FLOOR_GAP;

// ───────────────────────────── skid ─────────────────────────────

export function skidGeometry(): THREE.BufferGeometry {
  const R = L.RAIL;
  const h = R.top - 0.0003 - FL;
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) parts.push(box(R.w, h, R.z1 - R.z0).translate(s * R.x, FL + h / 2, (R.z0 + R.z1) / 2));
  const inner = 2 * (R.x - R.w / 2) - 0.0006;
  for (const z of [R.z0 + 0.1, -1.56, R.z1 - 0.1]) parts.push(box(inner, 0.16, 0.18).translate(0, FL + 0.08, z));
  return merge(parts);
}

// ───────────────────────────── alternator ─────────────────────────────

export function alternatorGeometry(): { shell: THREE.BufferGeometry; windings: THREE.BufferGeometry; exciter: THREE.BufferGeometry; terminals: THREE.BufferGeometry; feet: THREE.BufferGeometry } {
  const A = L.ALTERNATOR;
  const shell = latheZ(
    [
      [A.z1, 0.3],
      [A.z1, A.r],
      [A.z0, A.r],
      [A.z0, 0.14],
      [A.z0 + 0.03, 0.14],
      [A.z0 + 0.03, A.r - A.wall],
      [A.z1 - 0.03, A.r - A.wall],
      [A.z1 - 0.03, 0.3],
    ],
    56,
  );
  // the stator winding: a ring of copper close round the rotor
  const windings = latheZ(
    [
      [A.z0 + 0.06, A.rotorR + 0.012],
      [A.z0 + 0.06, A.r - A.wall - 0.0005],
      [A.z1 - 0.06, A.r - A.wall - 0.0005],
      [A.z1 - 0.06, A.rotorR + 0.012],
    ],
    56,
  );
  const exciter = latheZ([
    [A.exciter, 0],
    [A.exciter, 0.24],
    [A.z0 - 0.0003, 0.27],
    [A.z0 - 0.0003, 0.095],
    [A.exciter + 0.03, 0.095],
    [A.exciter + 0.03, 0],
  ]);
  const B = A.box;
  const terminals = box(B.w, B.h, B.d).translate(0, B.y, B.z);
  const feet: THREE.BufferGeometry[] = [];
  for (const z of [A.z1 - 0.2, A.z0 + 0.2]) {
    for (const s of [-1, 1]) feet.push(box(0.26, 0.1, 0.16).translate(s * 0.535, L.RAIL.top + 0.05, z));
  }
  return { shell, windings, exciter, terminals, feet: merge(feet) };
}

/** The three heavy cables from the alternator to the resistors. */
export function busPaths(): THREE.Vector3[][] {
  const B = L.ALTERNATOR.box;
  const K = L.LOAD_BANK;
  const zc = (K.z0 + K.z1) / 2;
  return [-0.12, 0, 0.12].map((d) => [v3(-B.w / 2 + 0.02, B.y, B.z + d), v3(-0.75, B.y + 0.1, B.z + d), v3(K.x1 + 0.25, K.y1 - 0.2, zc + d), v3(K.x1 - 0.02, K.y1 - 0.32, zc + d)]);
}

// ───────────────────────────── starting ─────────────────────────────

export function starterGeometry(): THREE.BufferGeometry {
  const S = L.STARTER;
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const at = L.starterAt(side);
    parts.push(cylinder(S.bodyR, S.z1 - S.z0, 'z', 24).translate(at.x, at.y, (S.z0 + S.z1) / 2));
    parts.push(cylinder(0.04, 0.2, 'z', 16).translate(at.x + side * 0.03, at.y + S.bodyR + 0.03, S.z0 + 0.14));
    // the nose that carries the pinion's shaft out to the ring gear
    parts.push(cylinder(0.02, 0.12, 'z', 12).translate(at.x, at.y, S.z0 - 0.06));
  }
  return merge(parts);
}

export function batteryGeometry(): { case: THREE.BufferGeometry; cells: THREE.BufferGeometry } {
  const B = L.BATTERY;
  const w = B.x1 - B.x0;
  const d = B.z1 - B.z0;
  const h = B.y1 - FL;
  const caseGeo = box(w, h - 0.05, d).translate((B.x0 + B.x1) / 2, FL + (h - 0.05) / 2, (B.z0 + B.z1) / 2);
  const cells: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 8; j++) cells.push(cylinder(0.022, 0.05, 'y', 10).translate(B.x0 + 0.1 + (i * (w - 0.2)) / 3, B.y1 - 0.025, B.z0 + 0.07 + (j * (d - 0.14)) / 7));
  }
  return { case: caseGeo, cells: merge(cells) };
}

/** Battery cables to the two starting motors. */
export function starterCablePaths(): THREE.Vector3[][] {
  const B = L.BATTERY;
  const S = L.STARTER;
  const from = v3(B.x1 - 0.06, B.y1 + 0.01, B.z0 + 0.1);
  const zs = S.z0 + 0.14;
  const near = L.starterAt(-1);
  const far = L.starterAt(1);
  return [
    [from, v3(-1.2, FL + 0.06, zs + 0.05), v3(near.x - 0.25, FL + 0.06, zs), v3(near.x - 0.12, near.y + 0.05, zs), v3(near.x - 0.03, near.y + S.bodyR + 0.03, zs)],
    [from.clone().add(v3(0, 0, 0.08)), v3(-1.2, FL + 0.05, zs + 0.3), v3(0, FL + 0.05, zs + 0.34), v3(far.x + 0.3, FL + 0.06, zs + 0.2), v3(far.x + 0.16, far.y + 0.05, zs), v3(far.x + 0.03, far.y + S.bodyR + 0.03, zs)],
  ];
}

// ───────────────────────────── resistors ─────────────────────────────

/** The load: a cabinet of resistor ribbon that turns the alternator's output into heat, and a fan to carry it off. */
export function loadBankGeometry(): { cabinet: THREE.BufferGeometry; grids: THREE.BufferGeometry; shroud: THREE.BufferGeometry } {
  const K = L.LOAD_BANK;
  const w = K.x1 - K.x0;
  const d = K.z1 - K.z0;
  const xc = (K.x0 + K.x1) / 2;
  const zc = (K.z0 + K.z1) / 2;
  const parts: THREE.BufferGeometry[] = [];
  // an open frame: four posts, a floor, and rails round the top
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(box(0.07, K.y1 - FL, 0.07).translate(xc + sx * (w / 2 - 0.035), (K.y1 + FL) / 2, zc + sz * (d / 2 - 0.035)));
  parts.push(box(w - 0.141, 0.05, d - 0.141).translate(xc, FL + 0.2, zc));
  for (const sz of [-1, 1]) parts.push(box(w - 0.141, 0.07, 0.07).translate(xc, K.y1 - 0.035, zc + sz * (d / 2 - 0.035)));
  for (const sx of [-1, 1]) parts.push(box(0.07, 0.07, d - 0.141).translate(xc + sx * (w / 2 - 0.035), K.y1 - 0.035, zc));
  const grids: THREE.BufferGeometry[] = [];
  const rows = 4;
  const n = 15;
  for (let r = 0; r < rows; r++) {
    const y = FL + 0.42 + r * 0.26;
    for (let k = 0; k < n; k++) grids.push(box(w - 0.2, 0.15, 0.012).translate(xc, y, K.z0 + 0.14 + (k * (d - 0.28)) / (n - 1)));
  }
  const shroud = sweepPipe([v3(xc, K.y1, zc), v3(xc, K.y1 + 0.2, zc)], K.fanR + 0.04, K.fanR + 0.015, 1, 36);
  return { cabinet: merge(parts), grids: merge(grids), shroud };
}

// ───────────────────────────── cooling ─────────────────────────────

/** The radiators: a flat core lying on a stand, with two fans drawing air up through it. */
export function radiatorGeometry(): { core: THREE.BufferGeometry; tanks: THREE.BufferGeometry; stand: THREE.BufferGeometry; shrouds: THREE.BufferGeometry } {
  const R = L.RADIATOR;
  const w = R.x1 - R.x0;
  const d = R.z1 - R.z0;
  const xc = (R.x0 + R.x1) / 2;
  const zc = (R.z0 + R.z1) / 2;
  // the core as a comb of flat tubes, so that it reads as a radiator and air can be seen to pass through it
  const tubes: THREE.BufferGeometry[] = [];
  const n = 34;
  for (let k = 0; k < n; k++) tubes.push(box(0.012, R.coreH, d - 0.26).translate(R.x0 + 0.06 + (k * (w - 0.12)) / (n - 1), R.core + R.coreH / 2, zc));
  const tank = box(w - 0.04, R.coreH + 0.04, 0.12);
  const tanks = merge([tank.clone().translate(xc, R.core + R.coreH / 2, R.z0 + 0.065), tank.clone().translate(xc, R.core + R.coreH / 2, R.z1 - 0.065)]);
  const stand: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) stand.push(box(0.08, R.core - 0.02 - FL, 0.08).translate(xc + sx * (w / 2 - 0.04), (R.core - 0.02 + FL) / 2, zc + sz * (d / 2 - 0.04)));
    stand.push(box(0.06, 0.1, d - 0.161).translate(xc + sx * (w / 2 - 0.04), R.core - 0.07, zc));
  }
  // a hood over the core with a round opening for each fan
  const hoodY = R.core + R.coreH + 0.02;
  const shrouds: THREE.BufferGeometry[] = [];
  for (const z of L.FAN_Z) shrouds.push(sweepPipe([v3(xc, hoodY, z), v3(xc, R.top, z)], R.fanR + 0.045, R.fanR + 0.02, 1, 40));
  return { core: merge(tubes), tanks, stand: merge(stand), shrouds: merge(shrouds) };
}

/** Hot water from the two outlet rails, over the free end and across to the radiators. */
export function hotWaterPaths(): THREE.Vector3[][] {
  const O = L.WATER_OUT;
  const R = L.RADIATOR;
  const T = L.THERMOSTAT;
  const a = L.bankPoint(0, O.x, O.y, 1.3);
  const b = L.bankPoint(1, O.x, O.y, 1.3);
  const y = R.core + R.coreH / 2;
  return [
    [a, v3(a.x - 0.06, a.y + 0.06, 1.345), v3(0.3, 1.03, 1.35), v3(-0.3, 1.03, 1.35), T],
    [b, v3(b.x - 0.03, b.y + 0.03, 1.34), T],
    [T, v3(-1.05, T.y - 0.05, T.z), v3(-1.3, y + 0.12, R.z0 + 0.5), v3(R.x1 - 0.1, y, R.z0 + 0.1)],
  ];
}

/** Cooled water back from the radiators to the pump, and from the pump to the two inlet rails. */
export function coldWaterPaths(): THREE.Vector3[][] {
  const I = L.WATER_IN;
  const R = L.RADIATOR;
  const W = L.WATER_PUMP;
  const y = R.core + R.coreH / 2;
  const a = L.bankPoint(0, I.x, I.y, 1.3);
  const b = L.bankPoint(1, I.x, I.y, 1.3);
  const out = v3(W.x, W.y + W.r - 0.01, (W.z0 + W.z1) / 2);
  return [
    [v3(R.x1 - 0.1, y, R.z1 - 0.1), v3(-1.2, y - 0.3, R.z1 - 0.2), v3(-0.9, -0.3, 2.2), v3(W.x - 0.1, W.y - 0.05, 1.9), v3(W.x, W.y, W.z1 + 0.05)],
    [out, v3(W.x - 0.12, 0.3, 1.5), v3(b.x - 0.02, b.y - 0.1, 1.4), b],
    [out, v3(W.x + 0.2, 0.22, 1.6), v3(0.33, 0.3, 1.66), v3(a.x + 0.06, a.y - 0.12, 1.5), a],
  ];
}

/** The bypass: while the thermostat is shut the water goes straight back to the pump. */
export function bypassPath(): THREE.Vector3[] {
  const W = L.WATER_PUMP;
  const T = L.THERMOSTAT;
  return [T, v3(T.x + 0.02, 0.6, T.z + 0.12), v3(W.x - 0.2, 0.15, W.z1 + 0.1), v3(W.x - 0.06, W.y + 0.02, W.z1 + 0.04)];
}

export function waterPipeGeometry(): { hot: THREE.BufferGeometry; cold: THREE.BufferGeometry; thermostat: THREE.BufferGeometry } {
  const hot = merge(hotWaterPaths().map((p) => sweepRod(p, 0.04, 40, 12)));
  const cold = merge([...coldWaterPaths().map((p, i) => sweepRod(p, i ? 0.034 : 0.04, 44, 12)), sweepRod(bypassPath(), 0.024, 30, 10)]);
  const T = L.THERMOSTAT;
  const thermostat = merge([cylinder(0.075, 0.14, 'y', 20).translate(T.x, T.y, T.z), cylinder(0.085, 0.02, 'y', 20).translate(T.x, T.y + 0.07, T.z)]);
  return { hot, cold, thermostat };
}

// ───────────────────────────── oil ─────────────────────────────

export function oilCoolerGeometry(): THREE.BufferGeometry {
  const C = L.OIL_COOLER;
  return latheZ([
    [C.z0, 0],
    [C.z0, C.r * 0.75],
    [C.z0 + 0.05, C.r],
    [C.z1 - 0.05, C.r],
    [C.z1, C.r * 0.75],
    [C.z1, 0],
  ]).translate(C.x, C.y, 0);
}

export function oilFilterGeometry(): THREE.BufferGeometry {
  const F = L.OIL_FILTER;
  return latheY([
    [F.y0, 0],
    [F.y0, F.r],
    [F.y1 - 0.04, F.r],
    [F.y1 - 0.04, F.r + 0.012],
    [F.y1 - 0.02, F.r + 0.012],
    [F.y1, F.r * 0.6],
    [F.y1, 0],
  ]).translate(F.x, 0, F.z);
}

/** From the pump through the cooler and the filter into the gallery. */
export function oilPipePaths(): THREE.Vector3[][] {
  const P = L.OIL_PUMP;
  const C = L.OIL_COOLER;
  const F = L.OIL_FILTER;
  const G = L.OIL_GALLERY;
  return [
    [v3(P.x + 0.045, P.y, P.z1 + 0.03), v3(P.x + 0.2, P.y + 0.02, P.z1 + 0.1), v3(C.x, C.y, P.z1 + 0.02), v3(C.x, C.y, C.z1 - 0.02)],
    [v3(C.x, C.y, C.z0 + 0.02), v3(C.x, C.y - 0.02, -0.05), v3(F.x, F.y0 + 0.1, F.z + 0.16), v3(F.x, F.y0 + 0.12, F.z)],
    [v3(F.x, F.y0 + 0.2, F.z), v3(F.x - 0.1, F.y0 + 0.16, F.z - 0.2), v3(L.FRAME.wallX + 0.02, G.y + 0.02, F.z - 0.26), v3(G.x, G.y, F.z - 0.27)],
  ];
}

export function oilPipeGeometry(): THREE.BufferGeometry {
  return merge(oilPipePaths().map((p) => sweepRod(p, 0.028, 30, 10)));
}

// ───────────────────────────── fuel ─────────────────────────────

export function tankGeometry(): { shell: THREE.BufferGeometry; cap: THREE.BufferGeometry; feet: THREE.BufferGeometry; pump: THREE.BufferGeometry } {
  const T = L.TANK;
  const w = T.x1 - T.x0;
  const d = T.z1 - T.z0;
  const y0 = FL + 0.06;
  const h = T.y1 - y0;
  const xc = (T.x0 + T.x1) / 2;
  const zc = (T.z0 + T.z1) / 2;
  const shell = hollow(box(w, h, d).translate(xc, y0 + h / 2, zc), box(w - 2 * T.wall, h - 2 * T.wall, d - 2 * T.wall).translate(xc, y0 + h / 2, zc));
  const cap = cylinder(0.06, 0.05, 'y', 18).translate(xc + 0.2, T.y1 + 0.025, T.z1 - 0.3);
  const feet = merge([-1, 0, 1].map((k) => box(w, 0.0597, 0.12).translate(xc, FL + 0.03, zc + k * (d / 2 - 0.2))));
  const P = L.TRANSFER_PUMP;
  const pump = merge([cylinder(0.06, 0.22, 'z', 18).translate(P.x, P.y, P.z), cylinder(0.05, 0.2, 'y', 16).translate(P.x, P.y, P.z + 0.3), box(0.12, 0.28, 0.5).translate(P.x, FL + 0.14, P.z + 0.14)]);
  return { shell, cap, feet, pump };
}

export function tankFuelGeometry(): THREE.BufferGeometry {
  const T = L.TANK;
  return box(T.x1 - T.x0 - 2 * T.wall - 0.004, 1, T.z1 - T.z0 - 2 * T.wall - 0.004).translate((T.x0 + T.x1) / 2, 0.5, (T.z0 + T.z1) / 2);
}

/** From the tank through the pump and filter, under the engine's end and up to the two fuel rails. */
export function fuelLinePaths(): THREE.Vector3[][] {
  const P = L.TRANSFER_PUMP;
  const H = L.FUEL_HEADER;
  const T = L.TANK;
  const a = L.bankPoint(0, H.x, H.y, 1.34);
  const b = L.bankPoint(1, H.x, H.y, 1.34);
  const tee = v3(0.62, 0.2, 1.62);
  return [
    [v3(T.x0 + 0.01, FL + 0.2, P.z), v3(P.x + 0.06, P.y - 0.04, P.z - 0.02), v3(P.x, P.y, P.z + 0.1), v3(P.x, P.y, P.z + 0.3), v3(P.x - 0.02, P.y + 0.1, 0.6), v3(0.86, -0.3, 1.5), tee],
    [tee, v3(a.x + 0.04, a.y - 0.1, 1.48), a],
    [tee, v3(0.3, 0.36, 1.7), v3(-0.45, 0.42, 1.62), v3(b.x - 0.04, b.y - 0.08, 1.46), b],
  ];
}

export function fuelLineGeometry(): THREE.BufferGeometry {
  return merge(fuelLinePaths().map((p) => sweepRod(p, 0.012, 50, 8)));
}

export { rodBetween };
