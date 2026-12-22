import * as THREE from 'three';
import { box, circleHole, cylinder, extrude, hollow, latheX, merge, placed, rodBetween, subtract, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { BORE_SPACING, CYL_Z, DECK, EXHAUST, INTAKE, N_CYL, type ValveSpec } from '../params';
import {
  BUCKET,
  CAM,
  CAM_AXIS,
  D0,
  ENGINE_HALF,
  GASKET,
  HEAD,
  INJECTOR,
  PAIR,
  PLUG,
  RB,
  VALVE,
  chamberGeometry,
  onStem,
  portLine,
  roofY,
} from './layout';
import { CRANK, MAIN_Z } from './moving';

/**
 * The castings, in engine coordinates: cylinder block, oil pan, cylinder head,
 * the camshaft caps and cover, the timing cover, and the small parts that live
 * in them: plugs, coils, the oil pump and its pick-up.
 */

export const BLOCK = {
  half: ENGINE_HALF,
  /** the crankcase walls, wide enough for the crank throws and counterweights */
  skirtX: 0.098,
  /** the walls round the cylinders */
  barrelX: 0.066,
  /** where the crankcase narrows to the barrels */
  shoulder: [0.052, 0.1] as [number, number],
  /** the pan rail: the block comes down below the crankshaft */
  railY: -0.045,
  bayR: 0.088,
  bulkhead: 0.022,
  /** the water jacket: a sleeve round all four cylinders at once, for the bores are cast in one piece */
  jacket: [RB + 0.006, RB + 0.0135] as [number, number],
  jacketY: [0.118, DECK - 0.012] as [number, number],
};

/** A stadium in plan round all four bores, standing from y0 to y1. */
function stadium(r: number, y0: number, y1: number): THREE.BufferGeometry {
  const z0 = CYL_Z[N_CYL - 1];
  const z1 = CYL_Z[0];
  const s = new THREE.Shape();
  // drawn in (x, -z) and stood up: the extrusion runs up Y
  s.absarc(0, -z1, r, Math.PI, 2 * Math.PI, false);
  s.absarc(0, -z0, r, 0, Math.PI, false);
  s.closePath();
  return extrude(s, y1 - y0, 0, 32)
    .rotateX(-Math.PI / 2)
    .translate(0, y0, 0);
}

/** The cylinder block: crankcase with its five bulkheads, the four bores cast together, and the water jacket round them. */
export function blockGeometry(): THREE.BufferGeometry {
  const b = BLOCK;
  const half: [number, number][] = [
    [b.skirtX, b.railY],
    [b.skirtX, b.shoulder[0]],
    [b.barrelX, b.shoulder[1]],
    [b.barrelX, DECK],
  ];
  const s = new THREE.Shape();
  const pts = [...half, ...half.map(([x, y]) => [-x, y] as [number, number]).reverse()];
  pts.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
  s.closePath();
  const body = extrude(s, 2 * b.half, 0, 4).translate(0, 0, -b.half);

  const bores = merge(CYL_Z.map((z) => placed(cylinder(RB, DECK + 0.01 - 0.07, 'y', 56), [0, (0.07 + DECK + 0.01) / 2, z])));
  const jacket = hollow(stadium(b.jacket[1], b.jacketY[0], b.jacketY[1]), stadium(b.jacket[0], b.jacketY[0] - 0.001, b.jacketY[1] + 0.001));
  // the bays the throws turn in, one for each cylinder, open to the pan
  const bayLen = BORE_SPACING - b.bulkhead;
  const bays = merge(CYL_Z.map((z) => placed(cylinder(b.bayR, bayLen, 'z', 48), [0, 0, z])));
  const floors = merge(CYL_Z.map((z) => placed(box(2 * b.bayR, 0.06, bayLen), [0, b.railY + 0.02, z])));
  const mains = placed(cylinder(CRANK.mainR + 0.0016, 2 * b.half + 0.02, 'z', 40), [0, 0, 0]);
  return subtract(body, bores, jacket, bays, floors, mains);
}

/** The coolant in the jacket round the cylinders. */
export function jacketCoolantGeometry(): THREE.BufferGeometry {
  const b = BLOCK;
  return hollow(stadium(b.jacket[1] - 0.0006, b.jacketY[0] + 0.0006, b.jacketY[1] - 0.0006), stadium(b.jacket[0] + 0.0006, b.jacketY[0], b.jacketY[1]));
}

export const PAN = { shallow: -0.12, deep: -0.19, step: [0.03, -0.02] as [number, number], wall: 0.004 };

function panProfile(inset: number, top: number): THREE.Shape {
  const h = BLOCK.half - inset;
  const s = new THREE.Shape();
  // side view: z to the right, y up; the sump is at the rear
  s.moveTo(h, top);
  s.lineTo(h, PAN.shallow + inset);
  s.lineTo(PAN.step[0] + inset * 0.4, PAN.shallow + inset);
  s.lineTo(PAN.step[1] + inset * 0.4, PAN.deep + inset);
  s.lineTo(-h, PAN.deep + inset);
  s.lineTo(-h, top);
  s.closePath();
  return s;
}

/** The oil pan: shallow under the front of the crankshaft, with the sump at the rear. */
export function panGeometry(): THREE.BufferGeometry {
  const turn = (g: THREE.BufferGeometry) => g.rotateY(-Math.PI / 2);
  const w = BLOCK.skirtX;
  const outer = turn(extrude(panProfile(0, BLOCK.railY), 2 * w, 0, 4).translate(0, 0, -w));
  const inner = turn(extrude(panProfile(PAN.wall, BLOCK.railY + 0.01), 2 * (w - PAN.wall), 0, 4).translate(0, 0, -(w - PAN.wall)));
  const drain = placed(cylinder(0.009, 0.008, 'y', 6), [0, PAN.deep - 0.003, -0.15]);
  return merge([subtract(outer, inner), drain]);
}

/** Inside of the sump, for the oil: floor height, and the box the oil stands in when the pan is full. */
export const OIL_POOL = { floor: PAN.deep + PAN.wall, z0: -BLOCK.half + PAN.wall, z1: PAN.step[1], width: 2 * (BLOCK.skirtX - PAN.wall), fullHeight: 0.055 };

// ───────────────────────────── cylinder head ─────────────────────────────

/** Radius of a port along its length, from the valve seat (t = 0) to the flange (t = 1). */
function portRadius(v: ValveSpec): (t: number) => number {
  const seat = v.dia / 2 + 0.0006;
  const throat = v === INTAKE ? 0.0142 : 0.0122;
  const flange = v === INTAKE ? 0.0128 : 0.0118;
  return (t) => (t < 0.1 ? seat - (seat - throat) * (t / 0.1) : throat - (throat - flange) * Math.min(1, (t - 0.1) / 0.6));
}

/** Where the camshafts turn freely: the lengths between their bearings. */
export const CAM_BAYS: [number, number][] = [
  [0.102, 0.171],
  [0.011, 0.08],
  [-0.08, -0.011],
  [-0.171, -0.102],
];
/** The five camshaft bearings, front to rear. */
export const CAM_JOURNAL_Z = [0.182, 0.091, 0, -0.091, -0.182];
/** Room for a lobe at full lift. */
const LOBE_ROOM = CAM.baseR + INTAKE.lift + 0.0022;

/**
 * The cylinder head: four pent-roof chambers, sixteen ports, the bores the
 * bucket tappets slide in, a well for each plug, a bore for each injector,
 * and the troughs the two camshafts turn in, which sit level with its top.
 * It is cut one cylinder at a time and the lengths put end to end.
 */
export function headGeometry(): THREE.BufferGeometry {
  const S = BORE_SPACING;
  const top = HEAD.top;
  const block = (z0: number, z1: number) => placed(box(2 * HEAD.half, top - D0, z1 - z0), [0, (D0 + top) / 2, (z0 + z1) / 2]);
  const body = block(-S / 2, S / 2);
  const cutters: THREE.BufferGeometry[] = [chamberGeometry(RB, D0 - 0.002)];
  for (const v of [INTAKE, EXHAUST]) {
    for (const k of PAIR) {
      const z = k * v.z;
      cutters.push(sweepRod(portLine(v, z, 0.006), portRadius(v), 32, 18));
      cutters.push(rodBetween(onStem(v, 0.012, 0, z), onStem(v, VALVE.seat + 0.002, 0, z), VALVE.guideR - 0.0001, 14));
      // the spring's pocket and the bore of the tappet above it, open into the camshaft's trough
      cutters.push(rodBetween(onStem(v, VALVE.seat, 0, z), onStem(v, BUCKET.top - BUCKET.h - 0.002, 0, z), VALVE.springR + 0.0018, 24));
      cutters.push(rodBetween(onStem(v, BUCKET.top - BUCKET.h - 0.004, 0, z), onStem(v, BUCKET.top + 0.03, 0, z), BUCKET.boreR, 28));
      // the pocket the hardened seat ring is pressed into
      cutters.push(rodBetween(onStem(v, -0.004, 0, z), onStem(v, 0.0035, 0, z), v.dia / 2 + 0.0014, 28));
    }
  }
  // the plug's thread, and the well above it the coil goes down
  const t = PLUG.tip;
  cutters.push(rodBetween(t.clone().add(v3(0, -0.004, 0)), t.clone().add(v3(0, PLUG.wall + 0.004, 0)), 0.0068, 14));
  cutters.push(rodBetween(t.clone().add(v3(0, PLUG.wall, 0)), v3(0, top + 0.01, 0), 0.0118, 20));
  // the injector's bore, from the side of the head into the chamber
  cutters.push(rodBetween(INJECTOR.tip.clone().addScaledVector(INJECTOR.out, -0.003), INJECTOR.tip.clone().addScaledVector(INJECTOR.out, 0.06), INJECTOR.bodyR + 0.0003, 14));
  const one = subtract(body, ...cutters);

  // the troughs between the camshaft bearings, and the bearing bores through the whole head
  const ends = [block(2 * S, ENGINE_HALF), block(-ENGINE_HALF, -2 * S)];
  let head = merge([...CYL_Z.map((z) => one.clone().translate(0, 0, z)), ...ends]);
  const troughs: THREE.BufferGeometry[] = [];
  for (const a of [CAM_AXIS.intake, CAM_AXIS.exhaust]) {
    for (const [z0, z1] of CAM_BAYS) troughs.push(placed(cylinder(LOBE_ROOM, z1 - z0, 'z', 40), [a.x, a.y, (z0 + z1) / 2]));
    troughs.push(placed(cylinder(CAM.journalR + 0.0004, 2 * ENGINE_HALF + 0.02, 'z', 32), [a.x, a.y, 0]));
  }
  head = subtract(head, merge(troughs));
  return head;
}

/** The caps over the camshaft bearings: one bridge across both camshafts at each bearing. */
export function camCapsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const top = HEAD.top;
  const h = CAM.journalR + 0.009;
  for (const z of CAM_JOURNAL_Z) {
    const bridge = placed(box(2 * HEAD.half - 0.012, h, CAM.capW), [0, top + h / 2, z]);
    const bores = merge([CAM_AXIS.intake, CAM_AXIS.exhaust].map((a) => placed(cylinder(CAM.journalR + 0.0004, CAM.capW + 0.01, 'z', 32), [a.x, a.y, z])));
    // the plug wells pass between the camshafts: the bridges stand clear of them
    parts.push(subtract(bridge, bores));
  }
  return merge(parts);
}

/** Head gasket: a thin steel sheet with a hole for each bore. */
export function headGasketGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const w = BLOCK.barrelX;
  s.moveTo(-w, -BLOCK.half);
  s.lineTo(w, -BLOCK.half);
  s.lineTo(w, BLOCK.half);
  s.lineTo(-w, BLOCK.half);
  s.closePath();
  for (const z of CYL_Z) s.holes.push(circleHole(0, z, RB + 0.0008));
  // drawn in (x, z) and laid on the deck
  const m = new THREE.Matrix4().makeBasis(v3(1, 0, 0), v3(0, 0, 1), v3(0, 1, 0));
  // a hair thinner than the gap it fills: faces that lie exactly on those of the head and the block would flicker in a section
  const clear = 0.00015;
  // the shape's y is engine z; the second mirror (the extrusion then runs down) keeps the faces pointing outward
  return extrude(s, GASKET - 2 * clear, 0, 40)
    .applyMatrix4(m)
    .scale(1, -1, 1)
    .translate(0, DECK + GASKET - clear, 0);
}

export const COVER = { y0: HEAD.top, height: 0.056, wall: 0.003, half: ENGINE_HALF - 0.004, x: HEAD.half - 0.002 };

function coverShape(inset: number): THREE.Shape {
  const c = COVER;
  const r = 0.02 - inset;
  const x = c.x - inset;
  const y0 = c.y0 - (inset > 0 ? 0.001 : 0);
  const y1 = c.y0 + c.height - inset;
  const s = new THREE.Shape();
  s.moveTo(-x, y0);
  s.lineTo(x, y0);
  s.absarc(x - r, y1 - r, r, 0, Math.PI / 2, false);
  s.absarc(-x + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  s.closePath();
  return s;
}

/** The camshaft cover, over both camshafts, with a tube for each plug well. */
export function camCoverGeometry(): THREE.BufferGeometry {
  const c = COVER;
  const outer = extrude(coverShape(0), 2 * c.half, 0, 8).translate(0, 0, -c.half);
  const inner = extrude(coverShape(c.wall), 2 * (c.half - c.wall), 0, 8).translate(0, 0, -(c.half - c.wall));
  const wells = merge(CYL_Z.map((z) => placed(cylinder(0.0125, c.height + 0.01, 'y', 24), [0, c.y0 + c.height / 2, z])));
  const shell = subtract(outer, inner, wells);
  // the tubes round the plug wells, from the cover down to the head
  const tubes = merge(CYL_Z.map((z) => sweepPipe([v3(0, c.y0 + 0.001, z), v3(0, c.y0 + c.height - 0.001, z)], 0.0155, 0.0125, 1, 24)));
  const filler = placed(cylinder(0.02, 0.014, 'y', 24), [0.04, c.y0 + c.height + 0.006, 0.09]);
  return merge([shell, tubes, filler]);
}

export const COIL = { r: 0.011, h: 0.03, top: COVER.y0 + COVER.height + 0.028 };

/** The four coils, each down its plug well onto the plug, with its head on the cover. */
export function coilsGeometry(): { bodies: THREE.BufferGeometry; boots: THREE.BufferGeometry } {
  const bodies: THREE.BufferGeometry[] = [];
  const boots: THREE.BufferGeometry[] = [];
  const terminal = PLUG.tip.y + PLUG.length + 0.004;
  for (const z of CYL_Z) {
    bodies.push(placed(box(0.034, COIL.h, 0.05), [0.006, COIL.top - COIL.h / 2, z]));
    bodies.push(placed(box(0.02, 0.018, 0.024), [0.03, COIL.top - 0.012, z]));
    boots.push(rodBetween(v3(0, terminal - 0.012, z), v3(0, COIL.top - COIL.h + 0.002, z), 0.0095, 14));
  }
  return { bodies: merge(bodies), boots: merge(boots) };
}

/** Centre line of a coil's path down the well to its plug, in engine coordinates. */
export function coilPath(cyl: number): THREE.Vector3[] {
  const z = CYL_Z[cyl];
  const terminal = PLUG.tip.y + PLUG.length + 0.004;
  return [v3(0.03, COIL.top - 0.012, z), v3(0.006, COIL.top - 0.012, z), v3(0, COIL.top - COIL.h, z), v3(0, terminal, z)];
}

export interface PlugGeometry {
  shell: THREE.BufferGeometry;
  insulator: THREE.BufferGeometry;
}

/** Spark plug in place in the head, in the cylinder frame. */
export function sparkPlugGeometry(): PlugGeometry {
  const w = PLUG.wall;
  const shell = latheX(
    [
      [-0.003, 0],
      [-0.003, 0.0055],
      [w, 0.0062],
      [w, 0.0095],
      [w + 0.01, 0.0095],
      [w + 0.01, 0.0074],
      [w + 0.024, 0.0074],
      [w + 0.024, 0],
    ],
    6,
  );
  const insulator = latheX(
    [
      [w + 0.024, 0],
      [w + 0.024, 0.0058],
      [w + 0.042, 0.005],
      [w + 0.044, 0.0029],
      [PLUG.length, 0.0029],
      [PLUG.length, 0],
    ],
    14,
  );
  const m = new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(PLUG.tip.x, PLUG.tip.y + 0.004, PLUG.tip.z);
  return { shell: shell.applyMatrix4(m), insulator: insulator.applyMatrix4(m) };
}

// ───────────────────────────── timing cover ─────────────────────────────

export const FRONT_COVER = { z0: BLOCK.half, z1: BLOCK.half + 0.038, crankR: 0.05, camR: 0.056, wall: 0.004 };

/** Outline of the timing cover as seen from the front: round the crank sprocket and both camshaft sprockets. */
function coverOutline(grow: number): THREE.Shape {
  const c = FRONT_COVER;
  const circles = [
    { x: 0, y: 0, r: c.crankR + grow },
    { x: CAM_AXIS.intake.x, y: CAM_AXIS.intake.y, r: c.camR + grow },
    { x: CAM_AXIS.exhaust.x, y: CAM_AXIS.exhaust.y, r: c.camR + grow },
  ];
  const pts = hullOfCircles(circles, 64);
  const s = new THREE.Shape();
  pts.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
  s.closePath();
  return s;
}

/** The convex outline wrapped round a set of circles, anticlockwise. */
export function hullOfCircles(circles: { x: number; y: number; r: number }[], perCircle = 96): [number, number][] {
  const pts: [number, number][] = [];
  for (const c of circles) for (let i = 0; i < perCircle; i++) pts.push([c.x + c.r * Math.cos((i / perCircle) * Math.PI * 2), c.y + c.r * Math.sin((i / perCircle) * Math.PI * 2)]);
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

/** The cover over the timing chain, on the front of the block and the head. */
export function frontCoverGeometry(): THREE.BufferGeometry {
  const c = FRONT_COVER;
  const outer = extrude(coverOutline(0), c.z1 - c.z0, 0.003, 24).translate(0, 0, c.z0);
  const inner = extrude(coverOutline(-c.wall), c.z1 - c.z0 - c.wall + 0.002, 0, 24).translate(0, 0, c.z0 - 0.002);
  const seal = placed(cylinder(CRANK.snoutR + 0.004, 0.02, 'z', 32), [0, 0, c.z1]);
  return subtract(outer, inner, seal);
}

// ───────────────────────────── lubrication ─────────────────────────────

/** The oil pump round the nose of the crankshaft, behind the chain, with its pick-up tube down to the sump. */
export function oilPumpGeometry(): { body: THREE.BufferGeometry; pickup: THREE.BufferGeometry } {
  const z0 = BLOCK.half + 0.0005;
  const body = merge([sweepPipe([v3(0, 0, z0), v3(0, 0, z0 + 0.009)], 0.046, CRANK.snoutR + 0.0004, 1, 40), placed(box(0.04, 0.034, 0.009), [0.046, -0.026, z0 + 0.0045])]);
  return { body, pickup: sweepPipe(pickupPath(), 0.0085, 0.007, 48, 14) };
}

/** From the strainer in the sump to the pump. */
export function pickupPath(): THREE.Vector3[] {
  return [v3(0.02, PAN.deep + 0.02, -0.1), v3(0.035, PAN.deep + 0.045, -0.06), v3(0.06, -0.09, 0.0), v3(0.07, -0.075, 0.12), v3(0.07, -0.066, 0.19), v3(0.058, -0.04, BLOCK.half + 0.005)];
}

/** The strainer on the end of the pick-up tube. */
export function strainerGeometry(): THREE.BufferGeometry {
  return placed(cylinder(0.026, 0.012, 'y', 24, 0.012), [0.02, PAN.deep + 0.013, -0.1]);
}

/** The bearing shells: a thin ring in each of the five main bearings. */
export function mainBearingGeometry(): THREE.BufferGeometry {
  return merge(MAIN_Z.map((z) => sweepPipe([v3(0, 0, z - CRANK.mainHalf + 0.001), v3(0, 0, z + CRANK.mainHalf - 0.001)], CRANK.mainR + 0.0016, CRANK.mainR + 0.0002, 1, 36)));
}
