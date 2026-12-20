import * as THREE from 'three';
import { box, circleHole, cylinder, extrude, latheX, merge, placed, rodBetween, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import { BANK_ANGLE, BORE_SPACING, CAM_Y, DECK, EXHAUST, INTAKE, N_CYL, PIN_Z, VALVE_TILT, type ValveSpec } from '../params';
import {
  BANK_CYL_Z,
  BANK_Y0,
  BANK_Y1,
  CAM,
  CAM_B,
  D0,
  GASKET,
  HEAD_HALF,
  LIFTER,
  LIFTER_DIR,
  PLUG,
  RB,
  ROCKER,
  VALVE,
  VALVE_DIR,
  VALVE_N,
  chamberGeometry,
  cylToEngine,
  headTopX,
  onValveAxes,
  portLine,
  rodZ,
} from './layout';
import { CRANK } from './moving';

/**
 * The castings: cylinder block, oil pan, cylinder heads and their covers.
 * The block and pan are in engine coordinates; a head and what sits on it are
 * in the frame of their bank, so one head serves both sides.
 */

export const BLOCK = {
  half: 0.2475,
  skirtX: 0.135,
  /** the pan rail, below the crankshaft: this is a deep-skirt block */
  railY: -0.065,
  valleyY: 0.168,
  bayR: 0.09,
  bulkhead: 0.024,
  jacket: [RB + 0.0055, RB + 0.0125] as [number, number],
  jacketX: [0.152, DECK - 0.012] as [number, number],
};

const A = Math.PI / 2 - BANK_ANGLE;
/** A point of the left bank's frame, in the engine's cross-section. */
const eng = (xb: number, yb: number): [number, number] => [xb * Math.cos(A) - yb * Math.sin(A), xb * Math.sin(A) + yb * Math.cos(A)];

/** The corners of the block's cross-section on the left side, bottom to valley. */
function halfOutline(): [number, number][] {
  const outer = eng(DECK, BANK_Y0);
  const inner = eng(DECK, BANK_Y1);
  // the outer face of the bank runs down to the skirt, the valley face down to the valley floor
  const t0 = (outer[0] - BLOCK.skirtX) / Math.cos(A);
  const t1 = (inner[1] - BLOCK.valleyY) / Math.sin(A);
  return [
    [BLOCK.skirtX, BLOCK.railY],
    [BLOCK.skirtX, outer[1] - t0 * Math.sin(A)],
    outer,
    inner,
    [inner[0] - t1 * Math.cos(A), BLOCK.valleyY],
  ];
}

/** Half-width of the valley at a height. */
export function valleyHalfWidth(y: number): number {
  const h = halfOutline();
  const floor = h[4];
  return floor[0] + (y - floor[1]) / Math.tan(A);
}

/** The line of a lifter and its push rod at a height x up the cylinder axis, in the cylinder frame. */
export function pushRodLine(x: number, z: number): THREE.Vector3 {
  const t = (x - CAM_B.x) / LIFTER_DIR.x;
  return v3(x, CAM_B.y + t * LIFTER_DIR.y, z);
}

/**
 * The cylinder block: both banks, the valley between them, the crankcase with
 * its five bulkheads, the camshaft tunnel, the lifter bores and the water
 * jackets round the cylinders, cut from one piece.
 */
export function blockGeometry(): THREE.BufferGeometry {
  const half = halfOutline();
  const s = new THREE.Shape();
  const pts = [...half, ...half.map(([x, y]) => [-x, y] as [number, number]).reverse()];
  pts.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
  s.closePath();
  let body = extrude(s, 2 * BLOCK.half, 0, 4).translate(0, 0, -BLOCK.half);

  // the walls that close the valley at both ends
  const wall = new THREE.Shape();
  const top = half[3];
  const floor = half[4];
  wall.moveTo(-floor[0] - 0.002, floor[1] - 0.002);
  wall.lineTo(floor[0] + 0.002, floor[1] - 0.002);
  wall.lineTo(top[0] - 0.002, top[1] - 0.002);
  wall.lineTo(-top[0] + 0.002, top[1] - 0.002);
  wall.closePath();
  const t = 0.014;
  body = union(body, merge([extrude(wall, t, 0, 4).translate(0, 0, BLOCK.half - t), extrude(wall, t, 0, 4).translate(0, 0, -BLOCK.half)]));

  const cyls = Array.from({ length: N_CYL }, (_, i) => i);
  // cylinder bores, open to the crankcase
  const bores = merge(cyls.map((i) => rodBetween(cylToEngine(i, v3(0.076, 0, 0)), cylToEngine(i, v3(DECK + 0.01, 0, 0)), RB, 56)));
  // water jackets: neighbours run into each other, so they are cut in two passes
  const jacket = (i: number) => sweepPipe([cylToEngine(i, v3(BLOCK.jacketX[0], 0, 0)), cylToEngine(i, v3(BLOCK.jacketX[1], 0, 0))], BLOCK.jacket[1], BLOCK.jacket[0], 1, 40);
  const jacketsA = merge(cyls.filter((i) => (i >> 1) % 2 === 0).map(jacket));
  const jacketsB = merge(cyls.filter((i) => (i >> 1) % 2 === 1).map(jacket));
  // lifter bores, carrying on as the push rod holes up to the deck
  const liftTop = CAM.baseR + CAM.rollerR + LIFTER.length + 0.014;
  const lifters = merge(
    cyls.flatMap((i) =>
      [INTAKE, EXHAUST].map((v) => {
        const a = CAM_B.clone().addScaledVector(LIFTER_DIR, 0.016).setZ(rodZ(v));
        const b = pushRodLine(DECK + 0.006, rodZ(v));
        const len = a.distanceTo(b);
        return sweepRod([cylToEngine(i, a), cylToEngine(i, b)], (u) => (u * len < liftTop - 0.016 ? LIFTER.boreR : 0.0066), 28, 16);
      }),
    ),
  );
  // the four bays of the crankcase, one for each crank throw, open to the pan
  const bayLen = BORE_SPACING - BLOCK.bulkhead;
  const bays = merge(PIN_Z.map((z) => placed(cylinder(BLOCK.bayR, bayLen, 'z', 48), [0, 0, z])));
  const bayFloors = merge(PIN_Z.map((z) => placed(box(2 * BLOCK.bayR, 0.09, bayLen), [0, BLOCK.railY - 0.01 + 0.045, z])));
  // the camshaft tunnel and the line of main bearing bores
  const tunnels = merge([placed(cylinder(CAM.tunnelR, 0.5, 'z', 40), [0, CAM_Y, 0.014]), placed(cylinder(CRANK.mainR + 0.0016, 0.53, 'z', 40), [0, 0, 0])]);
  return subtract(body, bores, jacketsA, jacketsB, lifters, bays, bayFloors, tunnels);
}

/** The coolant in the jackets round the cylinders of one bank: the same rings the block was cut with, a little smaller. */
export function jacketCoolantGeometry(cyl: number): THREE.BufferGeometry {
  return sweepPipe([cylToEngine(cyl, v3(BLOCK.jacketX[0] + 0.0006, 0, 0)), cylToEngine(cyl, v3(BLOCK.jacketX[1] - 0.0006, 0, 0))], BLOCK.jacket[1] - 0.0006, BLOCK.jacket[0] + 0.0006, 1, 32);
}

export const PAN = { shallow: -0.115, deep: -0.2, step: [0.02, -0.03] as [number, number], wall: 0.004 };

function panProfile(inset: number, top: number): THREE.Shape {
  const h = BLOCK.half - inset;
  const s = new THREE.Shape();
  // side view: z to the right, y up. The sump is at the rear.
  s.moveTo(h, top);
  s.lineTo(h, PAN.shallow + inset);
  s.lineTo(PAN.step[0] + inset * 0.4, PAN.shallow + inset);
  s.lineTo(PAN.step[1] + inset * 0.4, PAN.deep + inset);
  s.lineTo(-h, PAN.deep + inset);
  s.lineTo(-h, top);
  s.closePath();
  return s;
}

/** The oil pan: shallow under the front of the crankshaft, with a deep sump at the rear. */
export function panGeometry(): THREE.BufferGeometry {
  // the profile is drawn in (z, y) and extruded across the engine
  const turn = (g: THREE.BufferGeometry) => g.rotateY(-Math.PI / 2);
  const w = BLOCK.skirtX;
  const outer = turn(extrude(panProfile(0, BLOCK.railY), 2 * w, 0, 4).translate(0, 0, -w));
  const inner = turn(extrude(panProfile(PAN.wall, BLOCK.railY + 0.01), 2 * (w - PAN.wall), 0, 4).translate(0, 0, -(w - PAN.wall)));
  const drain = placed(cylinder(0.009, 0.008, 'y', 6), [0, PAN.deep - 0.003, -0.15]);
  return merge([subtract(outer, inner), drain]);
}

/** Inside of the sump, for the oil: floor height, and the box the oil stands in when the pan is full. */
export const OIL_POOL = { floor: PAN.deep + PAN.wall, z0: -BLOCK.half + PAN.wall, z1: PAN.step[1], width: 2 * (BLOCK.skirtX - PAN.wall), fullHeight: 0.07 };

/** Plate that closes the top of the valley, under the intake manifold. */
export function valleyCoverGeometry(): THREE.BufferGeometry {
  const y1 = halfOutline()[3][1];
  const y0 = y1 - 0.008;
  const s = new THREE.Shape();
  s.moveTo(-valleyHalfWidth(y0), y0);
  s.lineTo(valleyHalfWidth(y0), y0);
  s.lineTo(valleyHalfWidth(y1), y1);
  s.lineTo(valleyHalfWidth(y1) - 0.01, y1 + 0.004);
  s.lineTo(-valleyHalfWidth(y1) + 0.01, y1 + 0.004);
  s.lineTo(-valleyHalfWidth(y1), y1);
  s.closePath();
  const len = 2 * (BLOCK.half - 0.016);
  return extrude(s, len, 0, 4).translate(0, 0, -len / 2);
}

export const FRONT_COVER = { z0: BLOCK.half, z1: BLOCK.half + 0.036, lowR: 0.066, highR: 0.082, wall: 0.004 };

function coverOutline(grow: number): THREE.Shape {
  const ra = FRONT_COVER.lowR + grow;
  const rb = FRONT_COVER.highR + grow;
  const b = Math.asin((rb - ra) / CAM_Y);
  const s = new THREE.Shape();
  s.absarc(0, 0, ra, Math.PI + b, 2 * Math.PI - b, false);
  s.absarc(0, CAM_Y, rb, -b, Math.PI + b, false);
  s.closePath();
  return s;
}

/** The cover over the timing chain and the oil pump, on the front of the block. */
export function frontCoverGeometry(): THREE.BufferGeometry {
  const c = FRONT_COVER;
  const outer = extrude(coverOutline(0), c.z1 - c.z0, 0.003, 24).translate(0, 0, c.z0);
  const inner = extrude(coverOutline(-c.wall), c.z1 - c.z0 - c.wall + 0.002, 0, 24).translate(0, 0, c.z0 - 0.002);
  const seal = placed(cylinder(0.038, 0.02, 'z', 32), [0, 0, c.z1]);
  return subtract(outer, inner, seal);
}

// ───────────────────────────── cylinder head ─────────────────────────────

/** Radius of a port along its length, from the valve seat (t = 0) to the flange (t = 1). */
function portRadius(v: ValveSpec): (t: number) => number {
  const seat = v.dia / 2 + 0.0008;
  const throat = v === INTAKE ? 0.0225 : 0.0172;
  const flange = v === INTAKE ? 0.016 : 0.0165;
  return (t) => (t < 0.08 ? seat - (seat - throat) * (t / 0.08) : throat - (throat - flange) * Math.min(1, (t - 0.08) / 0.55));
}

/** The rail the rockers stand on: where it lies along and across the valve stems. */
const RAIL = { d0: VALVE.seat - 0.003, d1: VALVE.length - ROCKER.pivotDrop - ROCKER.railGap, half: 0.008 };

/** Cross-section of a head: the deck, the valley face, the top face with the rocker rail standing on it, and the exhaust face. */
function headOutline(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(D0, BANK_Y0);
  s.lineTo(D0, BANK_Y1);
  s.lineTo(headTopX(BANK_Y1), BANK_Y1);
  for (const [d, n] of [
    [VALVE.seat, ROCKER.arm + RAIL.half],
    [RAIL.d1, ROCKER.arm + RAIL.half],
    [RAIL.d1, ROCKER.arm - RAIL.half],
    [VALVE.seat, ROCKER.arm - RAIL.half],
  ]) {
    const p = onValveAxes(d, n);
    s.lineTo(p.x, p.y);
  }
  s.lineTo(headTopX(BANK_Y0), BANK_Y0);
  s.closePath();
  return s;
}

/**
 * One cylinder head, in its bank's frame: four wedge chambers, eight ports,
 * the valve guide bores, plug holes, push rod holes and the rocker rail.
 * The same casting serves both banks, turned end for end. It is cut one
 * cylinder at a time and the four lengths are then put end to end.
 */
export function headGeometry(): THREE.BufferGeometry {
  const outline = headOutline();
  const S = BORE_SPACING;
  const body = extrude(outline, S, 0, 4).translate(0, 0, -S / 2);
  const chamber = chamberGeometry(RB, D0 - 0.002);
  const intakePort = sweepRod(portLine(INTAKE, 0.006), portRadius(INTAKE), 32, 20);
  const exhaustPort = sweepRod(portLine(EXHAUST, 0.006), portRadius(EXHAUST), 28, 20);
  const guides = merge([INTAKE, EXHAUST].map((v) => rodBetween(onValveAxes(0.012, 0, v.z), onValveAxes(VALVE.seat + 0.012, 0, v.z), VALVE.guideR - 0.0001, 16)));
  const plug = rodBetween(PLUG.tip.clone().addScaledVector(PLUG.dir, -0.005), PLUG.tip.clone().addScaledVector(PLUG.dir, 0.1), 0.0068, 14);
  const rods = merge([INTAKE, EXHAUST].map((v) => rodBetween(pushRodLine(D0 - 0.004, rodZ(v)), pushRodLine(D0 + 0.075, rodZ(v)), 0.0064, 14)));
  // the pockets the hardened seat rings are pressed into, round each valve in the chamber roof
  const seats = merge([INTAKE, EXHAUST].map((v) => rodBetween(onValveAxes(-0.004, 0, v.z), onValveAxes(0.0041, 0, v.z), v.dia / 2 + 0.0015, 28)));
  const one = subtract(body, chamber, intakePort, exhaustPort, guides, seats, plug, rods);
  const endLen = HEAD_HALF - 2 * S;
  const end = extrude(outline, endLen, 0, 4);
  return merge([...BANK_CYL_Z.map((z) => one.clone().translate(0, 0, z)), end.clone().translate(0, 0, 2 * S), end.clone().translate(0, 0, -HEAD_HALF)]);
}

/** Maps a shape drawn across (x) and along (y) the valve stems, from a valve head, into the bank frame. */
function onStems(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const o = onValveAxes(0, 0);
  const m = new THREE.Matrix4().makeBasis(VALVE_N, VALVE_DIR, v3(0, 0, -1)).setPosition(o);
  return g.applyMatrix4(m);
}

export const COVER = { n0: -0.04, n1: 0.088, height: 0.068, wall: 0.003, half: HEAD_HALF - 0.008 };

function coverProfile(inset: number): [number, number][] {
  const r = 0.016 - inset;
  const n0 = COVER.n0 + inset;
  const n1 = COVER.n1 - inset;
  const h = VALVE.seat + COVER.height - inset;
  const pts: [number, number][] = [[n0, VALVE.seat]];
  for (let i = 0; i <= 6; i++) {
    const a = Math.PI - (i / 6) * (Math.PI / 2);
    pts.push([n0 + r + r * Math.cos(a), h - r + r * Math.sin(a)]);
  }
  for (let i = 0; i <= 6; i++) {
    const a = Math.PI / 2 - (i / 6) * (Math.PI / 2);
    pts.push([n1 - r + r * Math.cos(a), h - r + r * Math.sin(a)]);
  }
  pts.push([n1, VALVE.seat]);
  return pts;
}

/** Valve cover: the lid over the rockers and springs of one head. */
export function valveCoverGeometry(): THREE.BufferGeometry {
  const outer = coverProfile(0);
  const inner = coverProfile(COVER.wall);
  const arch = new THREE.Shape();
  outer.forEach(([x, y], i) => (i === 0 ? arch.moveTo(x, y) : arch.lineTo(x, y)));
  inner
    .slice()
    .reverse()
    .forEach(([x, y]) => arch.lineTo(x, y));
  arch.closePath();
  const end = new THREE.Shape();
  outer.forEach(([x, y], i) => (i === 0 ? end.moveTo(x, y) : end.lineTo(x, y)));
  end.closePath();
  const L = COVER.half;
  const t = COVER.wall;
  const parts = [extrude(arch, 2 * (L - t), 0, 4).translate(0, 0, -(L - t)), extrude(end, t, 0, 4).translate(0, 0, L - t), extrude(end, t, 0, 4).translate(0, 0, -L)];
  return onStems(merge(parts));
}

export const COIL = { n: 0.012, w: 0.05, h: 0.03, len: 0.066 };

/** Where a cylinder's coil stands on the valve cover, and where its lead leaves it, in the cylinder frame. */
export function coilPosition(): { centre: THREE.Vector3; outlet: THREE.Vector3 } {
  const d = VALVE.seat + COVER.height + COIL.h / 2;
  return { centre: onValveAxes(d, COIL.n, 0.012), outlet: onValveAxes(d - 0.004, COIL.n - COIL.w / 2 - 0.006, 0.012) };
}

/** The four ignition coils of one bank, one over each cylinder. */
export function coilsGeometry(): { bodies: THREE.BufferGeometry; outlets: THREE.BufferGeometry } {
  const c = coilPosition();
  const bodies: THREE.BufferGeometry[] = [];
  const outlets: THREE.BufferGeometry[] = [];
  for (const z of BANK_CYL_Z) {
    bodies.push(box(COIL.h, COIL.w, COIL.len).rotateZ(VALVE_TILT).translate(c.centre.x, c.centre.y, c.centre.z + z));
    const a = onValveAxes(VALVE.seat + COVER.height + COIL.h / 2 - 0.004, COIL.n - COIL.w / 2 + 0.002, 0.012 + z);
    outlets.push(rodBetween(a, v3(c.outlet.x, c.outlet.y, c.outlet.z + z), 0.0065, 10));
  }
  return { bodies: merge(bodies), outlets: merge(outlets) };
}

/** Head gasket: a thin steel sheet with a hole for each bore and each push rod. */
export function headGasketGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(BANK_Y0, -HEAD_HALF);
  s.lineTo(BANK_Y1, -HEAD_HALF);
  s.lineTo(BANK_Y1, HEAD_HALF);
  s.lineTo(BANK_Y0, HEAD_HALF);
  s.closePath();
  for (const z of BANK_CYL_Z) {
    s.holes.push(circleHole(0, z, RB + 0.0008));
    for (const v of [INTAKE, EXHAUST]) s.holes.push(circleHole(pushRodLine(DECK, 0).y, z + rodZ(v), 0.0066));
  }
  // drawn in (y, z) and laid on the deck
  const m = new THREE.Matrix4().makeBasis(v3(0, 1, 0), v3(0, 0, 1), v3(1, 0, 0));
  // a hair thinner than the gap it fills: faces that lie exactly on those of the head and the block would flicker where a section shows them
  const clear = 0.00015;
  return extrude(s, GASKET - 2 * clear, 0, 40).applyMatrix4(m).translate(DECK + clear, 0, 0);
}

export interface PlugGeometry {
  shell: THREE.BufferGeometry;
  insulator: THREE.BufferGeometry;
  /** outer end, where the lead from the coil connects */
  terminal: THREE.Vector3;
}

/** Spark plug in place in the head, in the cylinder frame. */
export function sparkPlugGeometry(): PlugGeometry {
  const w = PLUG.wall;
  // built along +X, then turned onto the plug's axis
  const shell = latheX(
    [
      [-0.003, 0],
      [-0.003, 0.0058],
      [w, 0.0066],
      [w, 0.0104],
      [w + 0.011, 0.0104],
      [w + 0.011, 0.008],
      [w + 0.026, 0.008],
      [w + 0.026, 0],
    ],
    6,
  );
  const insulator = latheX(
    [
      [w + 0.026, 0],
      [w + 0.026, 0.0062],
      [w + 0.046, 0.0052],
      [w + 0.048, 0.003],
      [PLUG.length, 0.003],
      [PLUG.length, 0],
    ],
    14,
  );
  const q = new THREE.Quaternion().setFromUnitVectors(v3(1, 0, 0), PLUG.dir);
  const m = new THREE.Matrix4().compose(PLUG.tip.clone().addScaledVector(PLUG.dir, 0.004), q, v3(1, 1, 1));
  shell.applyMatrix4(m);
  insulator.applyMatrix4(m);
  return { shell, insulator, terminal: PLUG.tip.clone().addScaledVector(PLUG.dir, PLUG.length + 0.004) };
}

/** Centre line of the short lead from a cylinder's coil down to its plug, in the cylinder frame. */
export function plugLeadPath(): THREE.Vector3[] {
  const c = coilPosition();
  const t = sparkPlugGeometry().terminal;
  const out = c.outlet.clone().addScaledVector(VALVE_N, -0.03);
  const above = t.clone().addScaledVector(PLUG.dir, 0.03);
  return [c.outlet, out, v3((out.x + above.x) / 2 + 0.012, (out.y + above.y) / 2 - 0.012, (out.z + above.z) / 2), above, t];
}

/** The oil pump round the nose of the crankshaft, behind the chain, with its pick-up tube down to the sump. */
export function oilPumpGeometry(): { body: THREE.BufferGeometry; pickup: THREE.BufferGeometry } {
  const z0 = BLOCK.half + 0.0005;
  const body = merge([
    sweepPipe([v3(0, 0, z0), v3(0, 0, z0 + 0.011)], 0.058, CRANK.snoutR + 0.0004, 1, 40),
    placed(box(0.05, 0.04, 0.011), [0.058, -0.03, z0 + 0.0055]),
  ]);
  return { body, pickup: sweepPipe(pickupPath(), 0.0095, 0.0078, 48, 14) };
}

/** From the strainer in the sump to the pump. */
export function pickupPath(): THREE.Vector3[] {
  return [v3(0.03, PAN.deep + 0.022, -0.11), v3(0.045, PAN.deep + 0.05, -0.07), v3(0.075, -0.098, 0.0), v3(0.085, -0.094, 0.12), v3(0.085, -0.085, 0.215), v3(0.075, -0.05, BLOCK.half + 0.006)];
}

/** The strainer on the end of the pick-up tube. */
export function strainerGeometry(): THREE.BufferGeometry {
  return placed(cylinder(0.03, 0.014, 'y', 24, 0.014), [0.03, PAN.deep + 0.015, -0.11]);
}
