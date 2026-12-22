import * as THREE from 'three';
import { boltCircle, box, coilSpring, cylinder, extrude, latheX, merge, placed, rodBetween, subtract, sweepRod, union, v3 } from '../../../core/geom';
import { DECK, EXHAUST, INTAKE, type ValveSpec } from '../params';
import {
  BARREL,
  CAM,
  DOME,
  HEAD,
  PLUG,
  PORT,
  RB,
  ROCKER,
  ROCKER_BOX,
  ROD_Y,
  VALVE,
  onValveAxis,
  portPath,
  rockerCup,
  rockerPivot,
  seatDistance,
  tappetDir,
  tappetSeat,
  valveDir,
  valveTip,
} from './layout';

interface Block {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
}

/**
 * One cylinder assembly in its own frame (see `layout.ts`): +X out along the
 * axis, +Z forward, the crank axis through the origin. All nine are the same.
 */

type Kind = 'intake' | 'exhaust';
const specOf = (k: Kind): ValveSpec => (k === 'intake' ? INTAKE : EXHAUST);

// ───────────────────────────── barrel ─────────────────────────────

/** Steel barrel: the bore, the machined fins, and the flange held down on the crankcase by a ring of nuts. */
export function barrelGeometry(): THREE.BufferGeometry {
  const p: [number, number][] = [];
  const ro = BARREL.outer;
  p.push([BARREL.skirt, RB], [BARREL.top, RB], [BARREL.top, ro]);
  const pitch = 0.0066;
  const t = 0.0017;
  const n = Math.floor((BARREL.finTo - BARREL.finFrom) / pitch);
  for (let i = 0; i <= n; i++) {
    const x = BARREL.finTo - i * pitch;
    // the fins grow a little toward the head, where the heat is
    const r = BARREL.finR - 0.01 * Math.pow(i / n, 2);
    p.push([x + t / 2, ro], [x + t / 2, r], [x - t / 2, r], [x - t / 2, ro]);
  }
  const f0 = BARREL.flange;
  const f1 = f0 + BARREL.flangeT;
  p.push([f1, ro], [f1, BARREL.flangeR], [f0, BARREL.flangeR], [f0, ro + 0.002], [BARREL.skirt, ro + 0.002]);
  return latheX(p, 64);
}

/** Hold-down nuts round the barrel flange. */
export function flangeNutsGeometry(): THREE.BufferGeometry {
  return boltCircle(12, BARREL.flangeR - 0.009, 0.0052, 0.009, BARREL.flange + BARREL.flangeT + 0.0045, Math.PI / 12);
}

// ───────────────────────────── head ─────────────────────────────

function boxBlock(b: Block, inset = 0): THREE.BufferGeometry {
  const w = b.x1 - b.x0 - 2 * inset;
  const h = b.y1 - b.y0 - 2 * inset;
  const d = b.z1 - b.z0 - 2 * inset;
  // the box's outline in (y, z), rounded at the corners, extruded along x
  const r = Math.min(0.012, h / 3, d / 3);
  const s = new THREE.Shape();
  const y0 = b.y0 + inset;
  const y1 = b.y1 - inset;
  const z0 = b.z0 + inset;
  const z1 = b.z1 - inset;
  s.moveTo(y0 + r, z0);
  s.lineTo(y1 - r, z0);
  s.quadraticCurveTo(y1, z0, y1, z0 + r);
  s.lineTo(y1, z1 - r);
  s.quadraticCurveTo(y1, z1, y1 - r, z1);
  s.lineTo(y0 + r, z1);
  s.quadraticCurveTo(y0, z1, y0, z1 - r);
  s.lineTo(y0, z0 + r);
  s.quadraticCurveTo(y0, z0, y0 + r, z0);
  void d;
  // shape (x, y) = (y, z) of the cylinder, extruded along shape-Z; turn shape-Z onto +X
  const g = extrude(s, w, 0, 6);
  const m = new THREE.Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1);
  g.applyMatrix4(m);
  return g.translate(b.x0 + inset, 0, 0);
}

/** Port: a tube from the valve throat to the flange, tapering out of the seat. */
function portCutter(v: ValveSpec, r: number): THREE.BufferGeometry {
  const path = portPath(v);
  const ext = path[path.length - 1].clone().addScaledVector(path[path.length - 1].clone().sub(path[path.length - 2]).normalize(), 0.03);
  return sweepRod([...path, ext], (t) => (t < 0.08 ? v.dia / 2 - 0.002 - (v.dia / 2 - 0.002 - r) * (t / 0.08) : r), 40, 22);
}

function portBoss(v: ValveSpec, r: number): THREE.BufferGeometry {
  const path = portPath(v);
  return sweepRod(path.slice(1), r + 0.007, 24, 22);
}

/** One head fin: a plate across the head, cut away where the push rods, the ports and the plugs pass. */
function headFin(x: number, t: number): THREE.BufferGeometry {
  const R = HEAD.finR;
  const core = HEAD.core - 0.0008;
  const s = new THREE.Shape();
  // outline in (y, z); the flat on the push-rod side (y < finYMin)
  const yMin = HEAD.finYMin;
  const aMin = Math.asin(yMin / R);
  const n = 48;
  // outer edge from the flat, round through +y, back to the flat
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= n; i++) {
    const a = aMin + ((Math.PI - 2 * aMin) * i) / n;
    // a runs from the flat's lower end (z < 0) round to its upper end
    pts.push(new THREE.Vector2(R * Math.sin(a), -R * Math.cos(a)));
  }
  s.moveTo(pts[0].x, pts[0].y);
  for (const p of pts.slice(1)) s.lineTo(p.x, p.y);
  s.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, core, 0, Math.PI * 2, true);
  s.holes.push(hole);
  let fin = extrude(s, t, 0, 8);
  // shape (x, y) = (y, z), extrusion along +x
  const m = new THREE.Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1);
  fin.applyMatrix4(m).translate(x - t / 2, 0, 0);
  if (x > 0.405) {
    // the ports leave front and back
    fin = subtract(fin, merge([placed(box(0.02, 0.07, 0.1), [x, 0, 0.11]), placed(box(0.02, 0.07, 0.1), [x, 0, -0.11])]));
  }
  if (x > 0.41) {
    // round the plug bosses, front and back
    fin = subtract(fin, merge(PLUG.map((p) => rodBetween(p.seat, p.seat.clone().addScaledVector(p.dir, 0.07), 0.015, 20))));
  }
  return fin;
}

/**
 * Aluminium head: the hemispherical chamber, the two ports, the valve guides,
 * the plug bosses front and back and the two rocker boxes, one piece; the
 * fins are added round it.
 */
export function headGeometry(): THREE.BufferGeometry {
  const crown = HEAD.crown;
  let body = latheX(
    [
      [DOME.roof, 0],
      ...domeProfile(0),
      [DECK, BARREL.outer],
      [HEAD.x0, BARREL.outer],
      [HEAD.x0, HEAD.core],
      ...crown,
    ],
    72,
  );
  const plugBoss = (i: number) => {
    const p = PLUG[i];
    return rodBetween(p.seat.clone().addScaledVector(p.dir, 0.005), p.seat.clone().addScaledVector(p.dir, 0.046), 0.0135, 24);
  };
  const hx = housing('exhaust');
  const hi = housing('intake');
  const arm = hi.arm!;
  const cupBox = hi.cupBox!;
  const inFrame = (v: ValveSpec, g: THREE.BufferGeometry) => g.applyMatrix4(valveFrame(v));
  const armTube = (r: number, y0: number, y1: number) => inFrame(INTAKE, rodBetween(v3(arm.x, y0, arm.z), v3(arm.x, y1, arm.z), r, 24));
  // pieces that stand clear of one another go in together, one boolean per group
  body = union(
    body,
    merge([plugBoss(0), plugBoss(1), portBoss(EXHAUST, PORT.exhaustR), portBoss(INTAKE, PORT.intakeR)]),
    merge([inFrame(EXHAUST, boxBlock(hx.tower)), inFrame(INTAKE, boxBlock(hi.tower))]),
    armTube(arm.r, arm.y1, arm.y0),
    inFrame(INTAKE, boxBlock(cupBox)),
  );

  const w = ROCKER_BOX.wall;
  const inside = (b: Block, floor: number) => boxBlock({ ...b, x0: floor - w, x1: b.x1 + 0.01 + w }, w);
  const pushRodHole = (kind: Kind) => {
    const cup = rockerCup(specOf(kind), kind);
    const d = cup.clone().sub(tappetSeat(kind)).normalize();
    return rodBetween(cup.clone().addScaledVector(d, -0.07), cup.clone().addScaledVector(d, 0.01), 0.0105, 16);
  };
  body = subtract(
    body,
    // inside the boxes, open at the top for the covers; and the plug holes
    merge([
      inFrame(EXHAUST, inside(hx.tower, ROCKER_BOX.floor)),
      inFrame(INTAKE, inside(hi.tower, ROCKER_BOX.floor)),
      ...PLUG.map((p) => rodBetween(p.seat.clone().addScaledVector(p.dir, -0.01), p.seat.clone().addScaledVector(p.dir, 0.05), 0.0071, 16)),
    ]),
    // the ports, and the pockets the springs stand in
    merge([
      portCutter(EXHAUST, PORT.exhaustR),
      portCutter(INTAKE, PORT.intakeR),
      ...[INTAKE, EXHAUST].map((v) => rodBetween(onValveAxis(v, VALVE.springSeat), onValveAxis(v, VALVE.springSeat + 0.06), VALVE.springR + 0.004, 24)),
    ]),
    // valve guide bores from the port to the rocker box, and the push rod holes
    merge([
      ...[INTAKE, EXHAUST].map((v) => rodBetween(onValveAxis(v, seatDistance(v) + 0.02), onValveAxis(v, VALVE.springSeat + 0.004), VALVE.guideR, 16)),
      pushRodHole('exhaust'),
      pushRodHole('intake'),
    ]),
    // the intake rocker's arm out to the side, and the box over its push rod
    armTube(arm.r - w, arm.y1 - 0.01, arm.y0 + w),
    inFrame(INTAKE, inside(cupBox, cupBox.x0 + w)),
  );

  const fins: THREE.BufferGeometry[] = [];
  const pitch = 0.0078;
  for (let x = HEAD.finFrom; x <= HEAD.finTo + 1e-6; x += pitch) fins.push(headFin(x, 0.0021));
  return merge([body, ...fins]);
}

/** Points along the chamber's dome from its rim up to the roof, as [x, r], rim first or roof first. */
function domeProfile(inset: number, roofFirst = true): [number, number][] {
  const pts: [number, number][] = [];
  const r = DOME.r - inset;
  const a0 = Math.acos((DECK - DOME.cx) / r);
  const n = 14;
  for (let i = 1; i < n; i++) {
    const a = (a0 * i) / n;
    pts.push([DOME.cx + r * Math.cos(a), r * Math.sin(a)]);
  }
  pts.push([DECK, Math.sqrt(r * r - (DECK - DOME.cx) * (DECK - DOME.cx))]);
  return roofFirst ? pts : pts.reverse();
}

/** The charge above the piston crown at top dead centre: the dome. */
export function domeGasGeometry(inset: number, base: number): THREE.BufferGeometry {
  const pts = domeProfile(inset);
  const rim = pts[pts.length - 1][1];
  return latheX([[DOME.roof - inset, 0], ...pts.slice(0, -1), [base, rim], [base, 0]], 40);
}

// ───────────────────────────── rocker housings ─────────────────────────────

/**
 * A valve's own frame: X out along the valve's axis from the centre of the
 * dome, Y the cylinder's Y, and Z = X cross Y. The rocker boxes stand along
 * their valves, so the two of them make the V on top of the head.
 */
export function valveFrame(v: ValveSpec): THREE.Matrix4 {
  const a = valveDir(v);
  const y = v3(0, 1, 0);
  return new THREE.Matrix4().makeBasis(a, y, a.clone().cross(y)).setPosition(DOME.cx, 0, 0);
}

interface Housing {
  /** the box over the valve, in the valve's frame */
  tower: Block;
  /** intake only: the arm of the rocker's shaft out to the push rod at the side, along Y at (x, z) */
  arm?: { x: number; z: number; r: number; y0: number; y1: number };
  /** intake only: the box over the push rod's cup */
  cupBox?: Block;
}

/**
 * The rocker box of each valve, sized round what it holds: the spring, the
 * rocker and the cup the push rod sits in. The exhaust push rod comes up
 * close to the valve, so one box holds all; the intake push rod comes up the
 * side of the cylinder, so its rocker reaches out to it along an arm, with a
 * small box over the cup at the end: the elbow on the back of the head.
 */
export function housing(kind: Kind): Housing {
  const v = specOf(kind);
  const inv = valveFrame(v).invert();
  const P = rockerPivot(v).applyMatrix4(inv);
  const T = valveTip(v).applyMatrix4(inv);
  const C = rockerCup(v, kind).applyMatrix4(inv);
  // across the frame, which side the pivot and the push rod lie on
  const s = Math.sign(P.z);
  const spring = VALVE.springR + 0.004 + ROCKER_BOX.wall;
  const top = Math.max(T.x, C.x) + 0.022;
  const span = (a: number, b: number) => ({ z0: Math.min(a, b), z1: Math.max(a, b) });
  if (kind === 'exhaust') {
    return { tower: { x0: ROCKER_BOX.base, x1: top, y0: C.y - 0.016, y1: spring, ...span(-s * spring, C.z + s * 0.016) } };
  }
  return {
    tower: { x0: ROCKER_BOX.base, x1: top, y0: -spring, y1: spring, ...span(-s * spring, P.z + s * 0.02) },
    arm: { x: P.x, z: P.z, r: 0.02, y0: -spring + 0.004, y1: C.y - 0.006 },
    cupBox: { x0: P.x - 0.026, x1: top, y0: C.y - 0.017, y1: C.y + 0.017, ...span(P.z - s * 0.014, C.z + s * 0.016) },
  };
}

/** Covers on the rocker boxes, each with its hold-down bolt. */
export function rockerCoversGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const cover = (v: ValveSpec, b: Block) => {
    const lid = boxBlock({ ...b, x0: b.x1, x1: b.x1 + ROCKER_BOX.cover }, 0.0015);
    const bolt = placed(cylinder(0.006, 0.008, 'x', 6), [b.x1 + ROCKER_BOX.cover + 0.003, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2]);
    parts.push(merge([lid, bolt]).applyMatrix4(valveFrame(v)));
  };
  cover(EXHAUST, housing('exhaust').tower);
  const hi = housing('intake');
  cover(INTAKE, hi.tower);
  cover(INTAKE, hi.cupBox!);
  return merge(parts);
}

// ───────────────────────────── valves ─────────────────────────────

/** A valve along +X: face at x = 0, tip at x = VALVE.length. */
export function valveGeometry(v: ValveSpec): THREE.BufferGeometry {
  const r = v.dia / 2;
  const s = VALVE.stemR;
  return latheX(
    [
      [0, 0],
      [0, r - 0.002],
      [0.0025, r],
      [0.0045, r - 0.0012],
      [0.016, s + 0.003],
      [0.026, s],
      [VALVE.length - 0.001, s],
      [VALVE.length, s - 0.001],
      [VALVE.length, 0],
    ],
    28,
  );
}

/** Seat ring and bronze guide of one valve, in the cylinder frame. */
export function seatAndGuide(v: ValveSpec): { seat: THREE.BufferGeometry; guide: THREE.BufferGeometry } {
  const d = seatDistance(v);
  const r = v.dia / 2;
  const seat = latheX(
    [
      [0, r - 0.0045],
      [0.0035, r - 0.0005],
      [0.0035, r + 0.0045],
      [0, r + 0.0045],
    ],
    32,
  );
  const guide = latheX(
    [
      [0.02, VALVE.stemR + 0.0003],
      [VALVE.springSeat - d + 0.012, VALVE.stemR + 0.0003],
      [VALVE.springSeat - d + 0.012, VALVE.guideR - 0.0002],
      [0.02, VALVE.guideR - 0.0002],
    ],
    20,
  );
  const q = valveQuaternion(v);
  const at = onValveAxis(v, d - 0.0005);
  const m = new THREE.Matrix4().compose(at, q, new THREE.Vector3(1, 1, 1));
  return { seat: seat.applyMatrix4(m), guide: guide.applyMatrix4(m) };
}

/** Rotation that turns +X onto a valve's axis. */
export function valveQuaternion(v: ValveSpec): THREE.Quaternion {
  return new THREE.Quaternion().setFromUnitVectors(v3(1, 0, 0), valveDir(v));
}

/** Two nested springs along +X from x = 0, to be scaled along X as the valve opens. */
export function valveSpringGeometry(): THREE.BufferGeometry {
  return merge([coilSpring(VALVE.springR - 0.0022, 0.0022, 6.5, VALVE.springLength), coilSpring(VALVE.springR - 0.0068, 0.0016, 8, VALVE.springLength)]);
}

export function retainerGeometry(): THREE.BufferGeometry {
  return latheX(
    [
      [-0.004, VALVE.stemR],
      [-0.004, VALVE.springR - 0.004],
      [0, VALVE.springR + 0.001],
      [0.003, VALVE.springR + 0.001],
      [0.003, VALVE.stemR],
    ],
    24,
  );
}

// ───────────────────────────── rockers ─────────────────────────────

/**
 * A rocker, modelled about its own pivot: a boss on the shaft, the arm to the
 * valve on the valve's plane (y = 0) ending in a pad, and the arm to the push
 * rod ending in a ball socket on the push rod's side. The intake rocker is a
 * bell crank: its two arms are joined by a length of shaft across the head.
 */
export function rockerGeometry(kind: Kind): THREE.BufferGeometry {
  const v = specOf(kind);
  const p = rockerPivot(v);
  const tip = valveTip(v).sub(p);
  const cup = rockerCup(v, kind).sub(p);
  const yRod = ROD_Y[kind];
  const parts: THREE.BufferGeometry[] = [];
  const arm = (a: THREE.Vector3, b: THREE.Vector3, r: number) => parts.push(rodBetween(a, b, r, 10));
  // shaft boss under both arms
  parts.push(rodBetween(v3(0, Math.min(0, yRod) - 0.01, 0), v3(0, Math.max(0, yRod) + 0.01, 0), 0.0105, 20));
  arm(v3(0, 0, 0), v3(tip.x, 0, tip.z), 0.0062);
  // pad on the stem tip
  parts.push(placed(cylinder(0.0075, 0.012, 'y', 14), [tip.x + 0.003, 0, tip.z]));
  arm(v3(0, yRod, 0), v3(cup.x, yRod, cup.z), 0.0062);
  // adjusting screw and the socket the push rod's ball sits in
  parts.push(placed(new THREE.SphereGeometry(0.0078, 14, 10), [cup.x, yRod, cup.z]));
  return merge(parts);
}

/** The fixed shafts the rockers turn on, across their boxes, in the cylinder frame. */
export function rockerShaftsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const shaft = (kind: Kind, y0: number, y1: number) => {
    const p = rockerPivot(specOf(kind));
    parts.push(rodBetween(v3(p.x, y0, p.z), v3(p.x, y1, p.z), 0.0055, 14));
  };
  const hx = housing('exhaust').tower;
  shaft('exhaust', hx.y0 + 0.001, hx.y1 - 0.001);
  const hi = housing('intake');
  shaft('intake', hi.cupBox!.y0 + 0.001, hi.tower.y1 - 0.001);
  return merge(parts);
}

// ───────────────────────────── push rods and tappets ─────────────────────────────

/** A push rod along +X from its tappet ball (x = 0) to its top ball. */
export function pushRodGeometry(kind: Kind): THREE.BufferGeometry {
  const len = rockerCup(specOf(kind), kind).distanceTo(tappetSeat(kind));
  return merge([
    cylinder(0.0055, len - 0.012, 'x', 12).translate(len / 2, 0, 0),
    new THREE.SphereGeometry(0.0072, 12, 8).translate(0.004, 0, 0),
    new THREE.SphereGeometry(0.0062, 12, 8).translate(len - 0.004, 0, 0),
  ]);
}

/** Length of a push rod, ball to ball. */
export function pushRodLength(kind: Kind): number {
  return rockerCup(specOf(kind), kind).distanceTo(tappetSeat(kind));
}

/** The tube round a push rod, from the nose section to the rocker box, with its packing nuts. */
export function pushRodTubeGeometry(kind: Kind): THREE.BufferGeometry {
  const seat = tappetSeat(kind);
  const cup = rockerCup(specOf(kind), kind);
  const d = cup.clone().sub(seat).normalize();
  const a = seat.clone().addScaledVector(d, 0.022);
  const b = cup.clone().addScaledVector(d, -0.05);
  const len = a.distanceTo(b);
  const q = new THREE.Quaternion().setFromUnitVectors(v3(1, 0, 0), d);
  const tube = latheX(
    [
      [0, 0.0085],
      [0.012, 0.0085],
      [0.012, 0.0102],
      [0.03, 0.0102],
      [0.034, 0.0092],
      [len - 0.03, 0.0092],
      [len - 0.026, 0.0108],
      [len, 0.0108],
      [len, 0.0085],
    ],
    18,
  );
  const m = new THREE.Matrix4().compose(a, q, new THREE.Vector3(1, 1, 1));
  return tube.applyMatrix4(m);
}

/** A tappet along +X: its roller at x = 0, the ball seat for the push rod at x = CAM.tappetLength. */
export function tappetGeometry(): THREE.BufferGeometry {
  const L = CAM.tappetLength;
  return merge([
    latheX(
      [
        [0.006, CAM.tappetR - 0.003],
        [0.012, CAM.tappetR],
        [L - 0.002, CAM.tappetR],
        [L, CAM.tappetR - 0.002],
        [L, 0],
        [0.006, 0],
      ],
      18,
    ),
    // fork and roller
    placed(cylinder(CAM.rollerR, 0.009, 'z', 18), [0, 0, 0]),
    placed(box(0.012, 0.004, 0.013), [0.006, 0, 0]),
  ]);
}

/** Rest position of a tappet's roller axle, and the direction it slides in, in the cylinder frame. */
export function tappetRest(kind: Kind): { at: THREE.Vector3; dir: THREE.Vector3 } {
  const dir = tappetDir(kind);
  const at = tappetSeat(kind).addScaledVector(dir, -CAM.tappetLength);
  return { at, dir };
}

// ───────────────────────────── spark plugs ─────────────────────────────

/** A spark plug along +X from its firing end (x = 0) outward: shell and insulator. */
export function sparkPlugGeometry(): { shell: THREE.BufferGeometry; insulator: THREE.BufferGeometry } {
  const shell = latheX(
    [
      [0.001, 0.0058],
      [0.019, 0.0068],
      [0.0195, 0.0105],
      [0.031, 0.0105],
      [0.031, 0.0072],
      [0.04, 0.0072],
      [0.04, 0.0058],
    ],
    6,
  );
  const insulator = latheX(
    [
      [-0.002, 0],
      [-0.002, 0.0022],
      [0.004, 0.0038],
      [0.04, 0.0058],
      [0.062, 0.0058],
      [0.064, 0.004],
      [0.072, 0.004],
      [0.072, 0],
    ],
    20,
  );
  return { shell, insulator };
}

/** Rotation and position of plug i in the cylinder frame. */
export function plugPlacement(i: number): { at: THREE.Vector3; q: THREE.Quaternion } {
  const p = PLUG[i];
  return { at: p.seat.clone().addScaledVector(p.dir, 0.001), q: new THREE.Quaternion().setFromUnitVectors(v3(1, 0, 0), p.dir) };
}

/** Flanges at the port mouths, where the intake pipe and the exhaust stack bolt on. */
export function portFlangesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const [v, r] of [
    [EXHAUST, PORT.exhaustR],
    [INTAKE, PORT.intakeR],
  ] as const) {
    const path = portPath(v);
    const end = path[path.length - 1];
    const d = end.clone().sub(path[path.length - 2]).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(v3(1, 0, 0), d);
    const ring = latheX(
      [
        [0, r],
        [0.008, r],
        [0.008, r + 0.012],
        [0, r + 0.012],
      ],
      24,
    );
    parts.push(ring.applyMatrix4(new THREE.Matrix4().compose(end, q, new THREE.Vector3(1, 1, 1))));
  }
  return merge(parts);
}

export { ROCKER };
