import * as THREE from 'three';
import { box, circleHole, cylinder, hollow, merge, subtract, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { DEG } from '../../../core/mathx';
import * as L from './layout';
import { bent, block, latheY, latheZ, pipeAlong, plateZ, polygon } from './solids';

/**
 * What stands round the engine on the bench: the skid, the main generator and
 * the bank of resistors it feeds, the radiator, the tanks, the battery, and
 * one driven axle of the locomotive with its motor. True metres.
 */

/** the foot of everything that stands on the floor */
const FL = L.FLOOR + L.FLOOR_GAP;
const HAIR = 0.0004;

// ───────────────────────────── skid ─────────────────────────────

export function skidGeometry(): THREE.BufferGeometry {
  const S = L.SKID;
  const h = S.top - FL;
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) parts.push(box(S.w, h, S.z1 - S.z0).translate(s * S.x, FL + h / 2, (S.z0 + S.z1) / 2));
  const inner = 2 * (S.x - S.w / 2) - 2 * HAIR;
  for (const z of [S.z0 + 0.12, -1.12, 0, S.z1 - 0.12]) parts.push(box(inner, h * 0.7, 0.14).translate(0, FL + h * 0.35, z));
  // the cradle of the generator
  const R = L.GENERATOR.r + HAIR;
  const cradle = new THREE.Shape();
  const a = 24 * DEG;
  cradle.moveTo(-S.x - 0.05, S.top + HAIR);
  cradle.lineTo(S.x + 0.05, S.top + HAIR);
  cradle.lineTo(R * Math.cos(a) + 0.05, -R * Math.sin(a));
  cradle.lineTo(R * Math.cos(a), -R * Math.sin(a));
  cradle.absarc(0, 0, R, -a, -Math.PI + a, true);
  cradle.lineTo(-R * Math.cos(a) - 0.05, -R * Math.sin(a));
  cradle.closePath();
  for (const z of [L.GENERATOR.z0 + 0.2, L.GENERATOR.z1 - 0.2]) parts.push(plateZ(cradle, z - 0.03, z + 0.03, 0, 28));
  return merge(parts);
}

// ───────────────────────────── main generator ─────────────────────────────

/** Where the brushes touch the commutator, along z. */
export const COMMUTATOR: [number, number] = [L.GENERATOR.z0 + 0.08, L.GENERATOR.z0 + 0.25];
const POLES = 8;

export function generatorGeometry(): { shell: THREE.BufferGeometry; poles: THREE.BufferGeometry; coils: THREE.BufferGeometry; brushes: THREE.BufferGeometry; terminals: THREE.BufferGeometry } {
  const G = L.GENERATOR;
  const ri = G.r - G.wall;
  const bore = 0.0612;
  const body = latheZ(
    [
      [G.z0, bore],
      [G.z0, G.r - 0.03],
      [G.z0 + 0.03, G.r],
      [G.z1 - 0.03, G.r],
      [G.z1, G.r - 0.03],
      [G.z1, bore],
      [G.z1 - 0.03, bore],
      [G.z1 - 0.03, ri],
      [G.z0 + 0.03, ri],
      [G.z0 + 0.03, bore],
    ],
    60,
  );
  // windows over the commutator, through which the brushes are looked after, and in the far end for the cooling air
  const zc = (COMMUTATOR[0] + COMMUTATOR[1]) / 2;
  const windows: THREE.BufferGeometry[] = [20, 68, 112, 160].map((d) =>
    box(0.2, 0.19, 0.17)
      .translate(G.r, 0, zc)
      .rotateZ(d * DEG),
  );
  const vents = Array.from({ length: 8 }, (_, k) => cylinder(0.045, 0.1, 'z', 18).translate(0.33 * Math.cos((k / 8 + 1 / 16) * 2 * Math.PI), 0.33 * Math.sin((k / 8 + 1 / 16) * 2 * Math.PI), G.z1));
  const shell = subtract(body, merge([...windows, ...vents]));

  const poles: THREE.BufferGeometry[] = [];
  const coils: THREE.BufferGeometry[] = [];
  const brushes: THREE.BufferGeometry[] = [
    latheZ(
      [
        [COMMUTATOR[1] + 0.03, 0.275],
        [COMMUTATOR[1] + 0.03, 0.31],
        [COMMUTATOR[1] + 0.05, 0.31],
        [COMMUTATOR[1] + 0.05, 0.275],
      ],
      40,
    ),
  ];
  const z0 = G.z0 + 0.37;
  const z1 = G.z1 - 0.17;
  const len = z1 - z0;
  const mid = (z0 + z1) / 2;
  for (let k = 0; k < POLES; k++) {
    const a = ((k + 0.5) / POLES) * 2 * Math.PI;
    const r0 = G.armatureR + 0.007;
    poles.push(
      merge([box(ri - r0 - 0.026, 0.1, len - 0.04).translate((ri + r0 + 0.02) / 2, 0, mid), box(0.024, 0.17, len).translate(r0 + 0.012, 0, mid)]).rotateZ(a),
    );
    // the field winding round the pole
    const c0 = r0 + 0.03;
    const c1 = ri - 0.014;
    const w = 0.022;
    const side = 0.05 + HAIR + w / 2;
    const end = (len - 0.04) / 2 + HAIR + w / 2;
    const xc = (c0 + c1) / 2;
    const coil: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      coil.push(box(c1 - c0, w, 2 * end - w - 2 * HAIR).translate(xc, s * side, mid));
      coil.push(box(c1 - c0, 2 * side + w, w).translate(xc, 0, mid + s * end));
    }
    coils.push(merge(coil).rotateZ(a));
    // a holder with its brushes on the commutator, carried by an arm from the ring
    brushes.push(
      merge([box(0.05, 0.03, COMMUTATOR[1] - COMMUTATOR[0] - 0.03).translate(G.commutatorR + 0.0265, 0, zc), cylinder(0.012, COMMUTATOR[1] + 0.03 - zc, 'z', 10).translate(0.29, 0, (COMMUTATOR[1] + 0.03 + zc) / 2), box(0.05, 0.016, 0.03).translate(0.272, 0, zc)]).rotateZ(a),
    );
  }
  const B = G.box;
  return { shell, poles: merge(poles), coils: merge(coils), brushes: merge(brushes), terminals: block(-B.w / 2, B.w / 2, G.r * 0.96, B.y + B.h / 2, B.z - B.d / 2, B.z + B.d / 2) };
}

/** The heavy cables from the generator to the resistors. */
export function busPaths(): THREE.Vector3[][] {
  const B = L.GENERATOR.box;
  const K = L.LOAD_BANK;
  const zc = (K.z0 + K.z1) / 2;
  return [-0.09, 0.09].map((d) => [v3(B.w / 2 - 0.01, B.y, B.z + d), v3(0.5, B.y + 0.05, B.z + d), v3(K.x0 - 0.2, K.y1 - 0.18, zc + d), v3(K.x0 + 0.03, K.y1 - 0.4, zc + d)]);
}

/** And those to the motor on its axle. */
export function motorCablePaths(): THREE.Vector3[][] {
  const B = L.GENERATOR.box;
  const M = L.MOTOR;
  const y = L.WHEELS.y;
  return [0, 1].map((k) => [
    v3(B.w / 2 - 0.01, B.y - 0.035, B.z + 0.13 - 0.05 * k),
    v3(0.6, B.y - 0.05, B.z + 0.18 - 0.05 * k),
    v3(0.95, 0.14 - 0.05 * k, -1.08),
    v3(1.14 + 0.05 * k, -0.05, -0.62),
    v3(M.x - 0.03 + 0.06 * k, y + M.r + 0.1, -0.44),
    v3(M.x - 0.03 + 0.06 * k, y + M.r - 0.01, -0.42),
  ]);
}

/** From the battery to the generator, which it turns as a motor to start the engine. */
export function starterCablePaths(): THREE.Vector3[][] {
  const B = L.BATTERY;
  const G = L.GENERATOR.box;
  return [0, 0.06].map((d) => [
    v3(B.x1 - 0.08, B.y1 + 0.004, B.z0 + 0.12 + 2 * d),
    v3(B.x1 + 0.04, B.y1 + 0.07, B.z0 + 0.14 + 2 * d),
    v3(-1.1, -1.08, -1.52 + d),
    v3(-0.72, -0.92, -1.5 + d),
    v3(-0.6, -0.35, -1.47 + d),
    v3(-0.55, 0.12, -1.47 + d),
    v3(-0.42, 0.46, -1.47 + d),
    v3(-G.w / 2 + 0.01, G.y, -1.5 + d),
  ]);
}

export const cableGeometry = (paths: THREE.Vector3[][], r = 0.018): THREE.BufferGeometry => merge(paths.map((p) => sweepRod(p, r, 44, 10)));

// ───────────────────────────── load bank and battery ─────────────────────────────

/** The load: a cabinet of resistor ribbon that turns the generator's output into heat, and a fan to carry it off. */
export function loadBankGeometry(): { cabinet: THREE.BufferGeometry; grids: THREE.BufferGeometry; shroud: THREE.BufferGeometry } {
  const K = L.LOAD_BANK;
  const w = K.x1 - K.x0;
  const d = K.z1 - K.z0;
  const xc = (K.x0 + K.x1) / 2;
  const zc = (K.z0 + K.z1) / 2;
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(box(0.07, K.y1 - FL, 0.07).translate(xc + sx * (w / 2 - 0.035), (K.y1 + FL) / 2, zc + sz * (d / 2 - 0.035)));
  parts.push(box(w - 0.141, 0.05, d - 0.141).translate(xc, FL + 0.2, zc));
  for (const sz of [-1, 1]) parts.push(box(w - 0.141, 0.07, 0.07).translate(xc, K.y1 - 0.035, zc + sz * (d / 2 - 0.035)));
  for (const sx of [-1, 1]) parts.push(box(0.07, 0.07, d - 0.141).translate(xc + sx * (w / 2 - 0.035), K.y1 - 0.035, zc));
  // a plate over the top with a round opening for the fan
  const top = polygon([
    [-w / 2 + 0.071, -d / 2 + 0.071],
    [w / 2 - 0.071, -d / 2 + 0.071],
    [w / 2 - 0.071, d / 2 - 0.071],
    [-w / 2 + 0.071, d / 2 - 0.071],
  ]);
  top.holes.push(circleHole(0, 0, K.fanR + 0.02));
  parts.push(plateZ(top, 0, 0.008, 0, 40).rotateX(Math.PI / 2).translate(xc, K.y1 - 0.002, zc));
  const grids: THREE.BufferGeometry[] = [];
  const n = 13;
  for (let r = 0; r < 5; r++) for (let k = 0; k < n; k++) grids.push(box(w - 0.18, 0.15, 0.012).translate(xc, FL + 0.38 + r * 0.24, K.z0 + 0.13 + (k * (d - 0.26)) / (n - 1)));
  return { cabinet: merge(parts), grids: merge(grids), shroud: sweepPipe([v3(xc, K.y1, zc), v3(xc, K.y1 + 0.16, zc)], K.fanR + 0.04, K.fanR + 0.018, 1, 40) };
}

export function batteryGeometry(): { case: THREE.BufferGeometry; cells: THREE.BufferGeometry } {
  const B = L.BATTERY;
  const w = B.x1 - B.x0;
  const d = B.z1 - B.z0;
  const h = B.y1 - FL;
  const cells: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 8; j++) cells.push(cylinder(0.022, 0.0496, 'y', 10).translate(B.x0 + 0.1 + (i * (w - 0.2)) / 3, B.y1 - 0.0248, B.z0 + 0.07 + (j * (d - 0.14)) / 7));
  return { case: box(w, h - 0.05, d).translate((B.x0 + B.x1) / 2, FL + (h - 0.05) / 2, (B.z0 + B.z1) / 2), cells: merge(cells) };
}

// ───────────────────────────── cooling ─────────────────────────────

/** The radiator, standing upright behind the generator, with the ring round its fan and the tank above that keeps it full. */
export function radiatorGeometry(): { core: THREE.BufferGeometry; tanks: THREE.BufferGeometry; stand: THREE.BufferGeometry; shroud: THREE.BufferGeometry; header: THREE.BufferGeometry } {
  const R = L.RADIATOR;
  const w = R.x1 - R.x0;
  const h = R.y1 - R.y0;
  const xc = (R.x0 + R.x1) / 2;
  const yc = (R.y0 + R.y1) / 2;
  const zc = (R.z0 + R.z1) / 2;
  const tubes: THREE.BufferGeometry[] = [];
  const n = 38;
  for (let k = 0; k < n; k++) tubes.push(box(0.01, h - 0.14, R.z1 - R.z0 - 0.012).translate(R.x0 + 0.055 + (k * (w - 0.11)) / (n - 1), yc, zc));
  const d = R.z1 - R.z0 + 0.03;
  const tanks = merge([box(w, 0.0695, d).translate(xc, R.y0 + 0.035, zc), box(w, 0.0695, d).translate(xc, R.y1 - 0.035, zc)]);
  const stand: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const x = xc + s * (w / 2 + 0.0305);
    stand.push(box(0.06, L.HEADER_TANK.y0 - 0.001 - FL, 0.1).translate(x, (L.HEADER_TANK.y0 - 0.001 + FL) / 2, zc));
    stand.push(box(0.06, 0.05, 0.5).translate(x, FL + 0.025, zc + 0.301));
  }
  stand.push(box(w + 0.0004, 0.06, 0.06).translate(xc, FL + 0.2, zc));
  // a plate in front of the core with a round opening, in which the fan turns
  const plate = polygon([
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ]);
  const ro = R.fanR + 0.025;
  plate.holes.push(circleHole(0, 0, ro - 0.012));
  const shroud = merge([
    plateZ(plate, R.z1 + 0.03, R.z1 + 0.036, 0, 48).translate(xc, yc, 0),
    latheZ(
      [
        [R.z1 + 0.0364, ro - 0.012],
        [R.z1 + 0.0364, ro],
        [R.hub.z + 0.06, ro],
        [R.hub.z + 0.06, ro - 0.012],
      ],
      56,
    ).translate(R.hub.x, R.hub.y, 0),
    // the bearing of the fan, on three arms
    ...[90, 210, 330].map((a) =>
      box(ro - 0.055, 0.02, 0.012)
        .translate((ro + 0.045) / 2, 0, 0)
        .rotateZ(a * DEG)
        .translate(R.hub.x, R.hub.y, R.hub.z + 0.05),
    ),
    latheZ(
      [
        [R.hub.z + 0.043, 0.026],
        [R.hub.z + 0.043, 0.05],
        [R.hub.z + 0.083, 0.05],
        [R.hub.z + 0.083, 0.026],
      ],
      24,
    ).translate(R.hub.x, R.hub.y, 0),
  ]);
  const T = L.HEADER_TANK;
  const tw = w - 0.2;
  const tb = (grow: number) => box(tw + grow, T.y1 - T.y0 + grow, T.z1 - T.z0 + grow).translate(xc, (T.y0 + T.y1) / 2, (T.z0 + T.z1) / 2);
  // the plate under the tank stands a hair proud of the uprights that hold it: faces level with one another flicker
  const header = merge([hollow(tb(0), tb(-2 * T.wall)), cylinder(0.045, 0.04, 'y', 18).translate(xc + 0.25, T.y1 + 0.0204, (T.z0 + T.z1) / 2), box(w + 0.1222, 0.012, 0.1012).translate(xc, T.y0 - 0.0065, zc)]);
  return { core: merge(tubes), tanks, stand: merge(stand), shroud, header };
}

/** The water in the header tank: a block one metre high, to be shrunk to its level. */
export function headerWaterGeometry(): THREE.BufferGeometry {
  const T = L.HEADER_TANK;
  const R = L.RADIATOR;
  return box(R.x1 - R.x0 - 0.2 - 2 * T.wall - 0.002, 1, T.z1 - T.z0 - 2 * T.wall - 0.002).translate((R.x0 + R.x1) / 2, 0.5, (T.z0 + T.z1) / 2);
}

const WATER_PUMP = v3(0, L.crankPoint(2).y, (L.PUMPS.water.z0 + L.PUMPS.water.z1) / 2);

/** the plane in front of the crankcases in which the hot water is gathered */
const HOT_Z = L.THERMOSTAT.z;

/** Hot water from the exhaust manifolds of the three banks to the thermostat, and on to the tank over the radiator. The pipes make a frame round the front of the engine. */
export function hotWaterPaths(): THREE.Vector3[][] {
  const T = L.THERMOSTAT;
  const y = 0.165;
  const out = (bank: number, z: number) => L.bankPoint(bank, -0.17, y, z);
  const start = L.MANIFOLD.z - 0.004;
  // along the edge of the bank as far as the upright
  const corner = (bank: number, x: number) => {
    const a = L.bankPoint(bank, 0, y, HOT_Z);
    const b = L.bankPoint(bank, 1, y, HOT_Z);
    return a.lerp(b, (x - a.x) / (b.x - a.x));
  };
  const H = L.HEADER_TANK;
  return [
    [out(0, start), out(0, HOT_Z), corner(0, T.x), T],
    [out(1, start), out(1, HOT_Z), v3(out(1, 0).x, T.y, HOT_Z)],
    [out(2, start), out(2, HOT_Z), corner(2, -T.x), v3(-T.x, T.y, HOT_Z), T],
    [T, v3(T.x, T.y, -2.36), v3(T.x, H.y1 - 0.004, -2.36)],
  ].map((p) => bent(p, 0.09));
}

/** Cooled water back from the radiator to the pumps, and from there into the front of the three blocks. */
export function coldWaterPaths(): THREE.Vector3[][] {
  const R = L.RADIATOR;
  const W = WATER_PUMP;
  const x = 0.26;
  const y = 0.04;
  const into = (bank: number) => [L.bankPoint(bank, x, y, W.z), L.bankPoint(bank, x, y, L.BLOCK.z - 0.004)];
  const [low, side, front] = [-1.07, -0.56, 1.22];
  return [
    [v3(-0.9, R.y0 + 0.035, -2.36), v3(-0.9, R.y0 + 0.035, -2.2), v3(-0.9, low, -2.2), v3(side, low, -2.2), v3(side, low, front), v3(0, W.y, front), v3(0, W.y, L.PUMPS.water.z1 - 0.004)],
    [L.bankPoint(0, -0.52, y, W.z), ...into(0)],
    // up past the lower right bank and round the corner to the upper one
    [L.bankPoint(2, 0.52, y, W.z), L.bankPoint(2, -0.36, y, W.z), L.bankPoint(1, 0.36, y, W.z), ...into(1)],
    into(2),
  ].map((p) => bent(p, 0.09));
}

/** The bypass: while the thermostat is shut the water goes straight back to the pumps. */
export function bypassPath(): THREE.Vector3[] {
  const T = L.THERMOSTAT;
  return bent([T, v3(-0.97, T.y, T.z), v3(-0.97, 0.3, 1.0), v3(-0.416, -0.66, 1.17), v3(0, WATER_PUMP.y, 1.19)], 0.1);
}

export function waterPipeGeometry(): { hot: THREE.BufferGeometry; cold: THREE.BufferGeometry; thermostat: THREE.BufferGeometry } {
  const T = L.THERMOSTAT;
  const at = (g: THREE.BufferGeometry) => g.translate(T.x, T.y, T.z);
  return {
    hot: merge(hotWaterPaths().map((p, k) => pipeAlong(p, k === 3 ? 0.036 : 0.028, 14))),
    cold: merge([...coldWaterPaths().map((p, k) => pipeAlong(p, k ? 0.026 : 0.036, 14)), pipeAlong(bypassPath(), 0.02, 12)]),
    thermostat: merge([at(cylinder(0.065, 0.13, 'y', 22)), at(cylinder(0.078, 0.02, 'y', 22).translate(0, 0.0754, 0)), at(cylinder(0.02, 0.05, 'y', 12).translate(0, 0.1108, 0))]),
  };
}

// ───────────────────────────── oil ─────────────────────────────

export function oilCoolerGeometry(): THREE.BufferGeometry {
  const C = L.OIL_COOLER;
  return merge([
    latheZ([
      [C.z0, 0],
      [C.z0, C.r * 0.7],
      [C.z0 + 0.05, C.r],
      [C.z1 - 0.05, C.r],
      [C.z1, C.r * 0.7],
      [C.z1, 0],
    ]).translate(C.x, C.y, 0),
    ...[C.z0 + 0.2, C.z1 - 0.2].map((z) => block(C.x - 0.06, C.x + 0.06, FL, C.y - C.r * 0.8, z - 0.02, z + 0.02)),
  ]);
}

export function oilFilterGeometry(): THREE.BufferGeometry {
  const F = L.OIL_FILTER;
  return merge([
    latheY([
      [F.y0, 0],
      [F.y0, F.r],
      [F.y1 - 0.04, F.r],
      [F.y1 - 0.04, F.r + 0.012],
      [F.y1 - 0.02, F.r + 0.012],
      [F.y1, F.r * 0.6],
      [F.y1, 0],
    ]).translate(F.x, 0, F.z),
    block(F.x - 0.07, F.x + 0.07, FL, F.y0 - HAIR, F.z - 0.07, F.z + 0.07),
  ]);
}

/** From the pumps through the cooler and the filter to the bearings of the three crankshafts. */
export function oilPipePaths(): THREE.Vector3[][] {
  const C = L.OIL_COOLER;
  const F = L.OIL_FILTER;
  const y = L.crankPoint(2).y;
  const wall = L.CASE_R - 0.004;
  const [left, right] = [L.crankPoint(0), L.crankPoint(1)];
  // the two pipes to the upper crankcases run alongside a bank, outside its pumps
  const beside = 0.36;
  return [
    [v3(0.08, y - 0.06, 0.97), v3(0.36, C.y, 1.04), v3(C.x, C.y, 1.04), v3(C.x, C.y, C.z1 - 0.01)],
    [v3(C.x, C.y, C.z0 + 0.01), v3(C.x, C.y, F.z + F.r - 0.006)],
    [v3(F.x - F.r + 0.006, F.y1 - 0.09, F.z), v3(wall, y - 0.03, F.z)],
    [v3(F.x, F.y1 - 0.006, F.z), v3(F.x, -0.235, F.z), L.bankPoint(2, -0.6, beside, F.z), v3(L.bankPoint(2, -0.6, beside).x, right.y, F.z), v3(right.x + wall, right.y, F.z)],
    [v3(-wall, y - 0.03, 0.2), L.bankPoint(0, -0.42, beside, 0.2).setY(y - 0.03), L.bankPoint(0, 0.6, beside, 0.2), v3(L.bankPoint(0, 0.6, beside).x, left.y, 0.2), v3(left.x - wall, left.y, 0.2)],
  ].map((p) => bent(p, 0.08));
}

export const oilPipeGeometry = (): THREE.BufferGeometry => merge(oilPipePaths().map((p, k) => pipeAlong(p, k < 2 ? 0.026 : 0.018, 12)));

// ───────────────────────────── fuel ─────────────────────────────

export function tankGeometry(): { shell: THREE.BufferGeometry; cap: THREE.BufferGeometry; feet: THREE.BufferGeometry; pump: THREE.BufferGeometry } {
  const T = L.TANK;
  const w = T.x1 - T.x0;
  const d = T.z1 - T.z0;
  const y0 = FL + 0.06;
  const h = T.y1 - y0;
  const xc = (T.x0 + T.x1) / 2;
  const zc = (T.z0 + T.z1) / 2;
  const at = (less: number) => box(w - less, h - less, d - less).translate(xc, y0 + h / 2, zc);
  const P = L.TRANSFER_PUMP;
  return {
    shell: hollow(at(0), at(2 * T.wall)),
    cap: cylinder(0.06, 0.05, 'y', 18).translate(xc + 0.2, T.y1 + 0.0254, T.z1 - 0.3),
    feet: merge([-1, 0, 1].map((k) => box(w, 0.0597, 0.12).translate(xc, FL + 0.03, zc + k * (d / 2 - 0.2)))),
    pump: merge([cylinder(0.055, 0.22, 'z', 18).translate(P.x, P.y, P.z), cylinder(0.048, 0.2, 'y', 16).translate(P.x, P.y, P.z + 0.28), box(0.11, 0.14, 0.46).translate(P.x, FL + 0.07, P.z + 0.12)]),
  };
}

export function tankFuelGeometry(): THREE.BufferGeometry {
  const T = L.TANK;
  return box(T.x1 - T.x0 - 2 * T.wall - 0.004, 1, T.z1 - T.z0 - 2 * T.wall - 0.004).translate((T.x0 + T.x1) / 2, 0.5, (T.z0 + T.z1) / 2);
}

/** From the tank through the pump and the filter to the pipes along the three banks. */
export function fuelLinePaths(): THREE.Vector3[][] {
  const P = L.TRANSFER_PUMP;
  const T = L.TANK;
  const H = L.HEADER;
  const at = (bank: number, z: number) => L.bankPoint(bank, H.x, H.y, z);
  const z = 0.8;
  const tee = v3(-0.88, -0.62, z);
  const [a, b, c] = [0, 1, 2].map((bank) => at(bank, H.z - 0.004));
  const over = 0.7;
  const under = -1.0;
  return [
    [v3(T.x1 - 0.004, P.y - 0.03, P.z), v3(P.x - 0.05, P.y - 0.03, P.z)],
    [v3(P.x, P.y + 0.09, P.z + 0.28), v3(P.x, tee.y, P.z + 0.28), v3(tee.x, tee.y, z - 0.12), tee],
    [v3(tee.x, a.y, z), v3(a.x, a.y, z), a],
    // over the upper left crankshaft
    [tee, v3(tee.x, over, z), v3(b.x, over, z), v3(b.x, b.y, z), b],
    // under the pumps to the other side
    [tee, v3(tee.x, under, z + 0.05), v3(c.x, under, z + 0.05), v3(c.x, c.y, z), c],
  ].map((p) => bent(p, 0.07));
}

export const fuelLineGeometry = (): THREE.BufferGeometry => merge(fuelLinePaths().map((p) => pipeAlong(p, 0.01, 10)));

// ───────────────────────────── one axle of the locomotive ─────────────────────────────

/** The rails and the trestles that carry the axle, and the motor, which rests on the axle with one side and on a bracket with the other. */
export function trackGeometry(): { rails: THREE.BufferGeometry; trestles: THREE.BufferGeometry; motor: THREE.BufferGeometry } {
  const W = L.WHEELS;
  const top = W.railTop;
  const rail = polygon([
    [-0.075, FL + 0.05],
    [0.075, FL + 0.05],
    [0.075, FL + 0.062],
    [0.012, FL + 0.075],
    [0.012, top - 0.035],
    [0.036, top - 0.028],
    [0.036, top],
    [-0.036, top],
    [-0.036, top - 0.028],
    [-0.012, top - 0.035],
    [-0.012, FL + 0.075],
    [-0.075, FL + 0.062],
  ]);
  const zr = [W.z[0] + 0.04, W.z[1] - 0.04];
  const rails = merge(zr.map((z) => plateZ(rail, -0.72, 0.72).rotateY(Math.PI / 2).translate(W.x, 0, z)));
  const trestles: THREE.BufferGeometry[] = [];
  for (const x of [-0.5, 0, 0.5]) trestles.push(box(0.2, 0.0495, W.z[0] - W.z[1] + 0.5).translate(W.x + x, FL + 0.0248, (W.z[0] + W.z[1]) / 2));
  for (const z of [W.z[0] + 0.17, W.z[1] - 0.17]) {
    const s = polygon([
      [-0.2, FL + 0.05],
      [0.2, FL + 0.05],
      [0.085, W.y],
      [0.085, W.y + 0.1],
      [-0.085, W.y + 0.1],
      [-0.085, W.y],
    ]);
    s.holes.push(circleHole(0, W.y, 0.0704));
    trestles.push(plateZ(s, z - 0.035, z + 0.035, 0, 24).translate(W.x, 0, 0));
  }
  const M = L.MOTOR;
  const zc = (M.z0 + M.z1) / 2;
  trestles.push(block(M.x - M.r - 0.03, M.x - M.r + 0.07, FL, W.y - 0.1, zc - 0.12, zc + 0.12));
  const motor: THREE.BufferGeometry[] = [
    latheZ(
      [
        [M.z0, 0],
        [M.z0, M.r - 0.05],
        [M.z0 + 0.05, M.r],
        [M.z1 - 0.05, M.r],
        [M.z1, M.r - 0.05],
        [M.z1, 0.046],
        [M.z1 - 0.08, 0.046],
        [M.z1 - 0.08, 0],
      ],
      44,
    ).translate(M.x, W.y, 0),
    block(M.x - M.r - 0.03, M.x - M.r + 0.03, W.y - 0.0995, W.y + 0.05, zc - 0.11, zc + 0.11),
  ];
  // the two bearings with which it rests on the axle
  for (const z of [M.z0 + 0.14, M.z1 - 0.14]) {
    const s = polygon([
      [M.x + M.r * 0.86, W.y - 0.1],
      [W.x, W.y - 0.115],
      [W.x + 0.081, W.y - 0.081],
      [W.x + 0.115, W.y],
      [W.x + 0.081, W.y + 0.081],
      [W.x, W.y + 0.115],
      [M.x + M.r * 0.86, W.y + 0.1],
    ]);
    s.holes.push(circleHole(W.x, W.y, 0.0704));
    motor.push(plateZ(s, z - 0.08, z + 0.08, 0, 24));
  }
  return { rails, trestles: merge(trestles), motor: merge(motor) };
}
