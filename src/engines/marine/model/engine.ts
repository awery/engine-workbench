import * as THREE from 'three';
import { box, circleHole, crisp, cylinder, extrude, hollow, latheX as smoothLathe, merge, rodBetween, subtract, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { CYL_Z, N_CYL } from '../params';
import * as L from './layout';

/**
 * The fixed parts of the engine itself, from the bedplate up to the exhaust
 * valve actuators. Everything is a closed solid in true metres. Parts that
 * repeat for every cylinder are built once on the engine's axis (x = 0, z = 0)
 * and moved to each cylinder.
 */

const Y = L.Y;
const Z = L.Z;

/** Solid of revolution about X with its corners kept sharp: profile as [x, radius]. */
export const latheX = (profile: [number, number][], segments = 48): THREE.BufferGeometry => crisp(smoothLathe(profile, segments));
/** Solid of revolution about the engine's axis: profile as [z, radius]. */
export const latheZ = (profile: [number, number][], segments = 48): THREE.BufferGeometry => latheX(profile, segments).rotateY(-Math.PI / 2);
/** Solid of revolution about a vertical axis: profile as [y, radius]. */
export const latheY = (profile: [number, number][], segments = 48): THREE.BufferGeometry => latheX(profile, segments).rotateZ(Math.PI / 2);

export function polygon(points: [number, number][]): THREE.Shape {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
}

export const mirrored = (pts: [number, number][]): [number, number][] =>
  pts
    .slice()
    .reverse()
    .map(([x, y]) => [-x, y] as [number, number]);

/** A body turned about its own axis (profile as [distance along it, radius]) and laid from one point toward another. */
export function leaning(profile: [number, number][], from: THREE.Vector3, to: THREE.Vector3, segments = 20): THREE.BufferGeometry {
  const q = new THREE.Quaternion().setFromUnitVectors(v3(1, 0, 0), to.clone().sub(from).normalize());
  return latheX(profile, segments).applyMatrix4(new THREE.Matrix4().compose(from, q, v3(1, 1, 1)));
}

/** The same part at every cylinder. */
export function perCylinder(make: (cyl: number) => THREE.BufferGeometry): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < N_CYL; i++) parts.push(make(i).translate(0, 0, CYL_Z[i]));
  return merge(parts);
}

// ───────────────────────────── bedplate ─────────────────────────────

/** The bedplate: a trough of welded plate as long as the engine, in which the crankshaft lies. */
export function bedplateGeometry(): THREE.BufferGeometry {
  const B = L.BED;
  const trough = extrude(
    polygon([
      [-B.half, Y.tankTop + 0.0003],
      [B.half, Y.tankTop + 0.0003],
      [B.half, Y.bedTop],
      [B.inner, Y.bedTop],
      [B.inner, B.floorTop],
      [-B.inner, B.floorTop],
      [-B.inner, Y.bedTop],
      [-B.half, Y.bedTop],
    ]),
    B.z1 - B.z0,
    0,
    4,
  ).translate(0, 0, B.z0);
  const h = Y.bedTop - B.floorTop - 0.0003;
  const fore = box(2 * B.inner - 0.0006, h, 0.1).translate(0, B.floorTop + 0.0003 + h / 2, B.z1 - 0.05);
  // the aft wall lets the shaft out
  const wall = polygon([
    [-B.inner + 0.0003, B.floorTop + 0.0003],
    [B.inner - 0.0003, B.floorTop + 0.0003],
    [B.inner - 0.0003, Y.bedTop],
    [-B.inner + 0.0003, Y.bedTop],
  ]);
  wall.holes.push(circleHole(0, 0, 0.34));
  const aft = extrude(wall, 0.1, 0, 28).translate(0, 0, B.z0);
  return merge([trough, fore, aft]);
}

/** The cross girders of the bedplate, each carrying a main bearing; and the seat of the thrust bearing. */
export function girderGeometry(): THREE.BufferGeometry {
  const B = L.BED;
  const x = B.inner - 0.003;
  const y0 = B.floorTop + 0.0003;
  const shape = polygon([
    [-x, y0],
    [x, y0],
    [x, -0.35],
    [0.66, -0.35],
    [0.66, 0.44],
    [-0.66, 0.44],
    [-0.66, -0.35],
    [-x, -0.35],
  ]);
  shape.holes.push(circleHole(0, 0, L.MAIN.shell + 0.0003));
  for (const s of [-1, 1]) shape.holes.push(circleHole(s * 1.1, -0.95, 0.32));
  const girder = extrude(shape, B.girder, 0, 28).translate(0, 0, -B.girder / 2);
  const parts = L.MAIN_Z.map((z) => girder.clone().translate(0, 0, z));
  // the thrust bearing sits in a saddle between two cheeks
  const T = L.THRUST;
  const w = x - T.r - 0.0003;
  for (const s of [-1, 1]) parts.push(box(w, 0.2 - y0, 0.3).translate(s * (T.r + 0.0003 + w / 2), (0.2 + y0) / 2, Z.thrust));
  parts.push(box(2 * T.r, -T.r - 0.0003 - y0, 0.3).translate(0, (-T.r - 0.0003 + y0) / 2, Z.thrust));
  return merge(parts);
}

export function mainBearingGeometry(): THREE.BufferGeometry {
  const M = L.MAIN;
  const ring = latheZ([
    [-M.half + 0.0003, M.r + 0.0005],
    [M.half - 0.0003, M.r + 0.0005],
    [M.half - 0.0003, M.shell],
    [-M.half + 0.0003, M.shell],
  ]);
  return merge(L.MAIN_Z.map((z) => ring.clone().translate(0, 0, z)));
}

/** The thrust bearing: a housing round the collar on the shaft, and the pads the collar pushes the ship with. */
export function thrustBearingGeometry(): { housing: THREE.BufferGeometry; pads: THREE.BufferGeometry } {
  const T = L.THRUST;
  const z = Z.thrust;
  const housing = latheZ([
    [z - T.half, 0.305],
    [z - T.half, T.r],
    [z + T.half, T.r],
    [z + T.half, 0.305],
    [z + T.half - 0.1, 0.305],
    [z + T.half - 0.1, T.collarR + 0.06],
    [z - T.half + 0.1, T.collarR + 0.06],
    [z - T.half + 0.1, 0.305],
  ]);
  const c = T.collar / 2 + 0.0004;
  const pad = (a: number, b: number) =>
    latheZ([
      [a, 0.34],
      [a, T.collarR],
      [b, T.collarR],
      [b, 0.34],
    ]);
  return { housing, pads: merge([pad(z + c, z + T.half - 0.1003), pad(z - T.half + 0.1003, z - c)]) };
}

// ───────────────────────────── frame box ─────────────────────────────

/** One wall of the frame box, seen from forward: the outside going up and the inside coming down. */
function boxWall(): [number, number][] {
  const o = L.BOX.outer;
  const w = L.BOX.wall;
  return [...o, [o[4][0] - w, o[4][1]], [o[3][0] - w, o[3][1] + 0.02], [o[2][0] - w, o[2][1]], [o[2][0] - w, o[0][1]]];
}

/** The frame box: the tall welded casing between bedplate and cylinders, in which the crossheads run. */
export function frameBoxGeometry(): THREE.BufferGeometry {
  const X = L.BOX;
  const wall = boxWall();
  const len = X.z1 - X.end - 0.0003 - X.z0;
  const right = extrude(polygon(wall), len, 0, 4).translate(0, 0, X.z0);
  const left = extrude(polygon(mirrored(wall)), len, 0, 4).translate(0, 0, X.z0);
  const end = extrude(polygon([...X.outer, ...mirrored(X.outer)]), X.end, 0, 4).translate(0, 0, X.z1 - X.end);
  return merge([right, left, end]);
}

/** The plates across the frame box between the cylinders, and on them the guides the crossheads slide in. */
export function transverseGeometry(): { plates: THREE.BufferGeometry; guides: THREE.BufferGeometry } {
  const half: [number, number][] = [
    [1.48, 0.56],
    [0.725, 2.9],
    [0.725, Y.boxTop - 0.04],
  ];
  const shape = polygon([...half, ...mirrored(half)]);
  shape.holes.push(circleHole(0, 1.45, 0.42));
  shape.holes.push(circleHole(0, 3.0, 0.3));
  const plate = extrude(shape, 0.08, 0, 28).translate(0, 0, -0.04);
  const G = L.GUIDE;
  const rails: THREE.BufferGeometry[] = [];
  for (const z of CYL_Z) {
    for (const sz of [-1, 1]) {
      for (const sx of [-1, 1]) rails.push(box(G.x1 - G.x0, G.y1 - G.y0, G.z1 - G.z0).translate((sx * (G.x0 + G.x1)) / 2, (G.y0 + G.y1) / 2, z + (sz * (G.z0 + G.z1)) / 2));
    }
  }
  return { plates: merge(L.MAIN_Z.map((z) => plate.clone().translate(0, 0, z))), guides: merge(rails) };
}

function convexShell(outline: [number, number][], z0: number, z1: number, wall: number): THREE.BufferGeometry {
  const cx = outline.reduce((s, p) => s + p[0], 0) / outline.length;
  const cy = outline.reduce((s, p) => s + p[1], 0) / outline.length;
  const inset = outline.map(([x, y]) => {
    const d = Math.hypot(x - cx, y - cy);
    const k = (d - wall * 1.25) / d;
    return [cx + (x - cx) * k, cy + (y - cy) * k] as [number, number];
  });
  const outer = extrude(polygon(outline), z1 - z0, 0, 4).translate(0, 0, z0);
  const inner = extrude(polygon(inset), z1 - z0 - 2 * wall, 0, 4).translate(0, 0, z0 + wall);
  return hollow(outer, inner);
}

/** The casing of the chain drive at the aft end, open below into the bedplate. */
export function chainCaseGeometry(): THREE.BufferGeometry {
  const wall = 0.05;
  const z0 = Z.caseAft;
  const z1 = Z.aft - 0.0003;
  const shell = convexShell(
    [
      [-1.78, Y.bedTop + 0.0003],
      [1.78, Y.bedTop + 0.0003],
      [1.9, 3.6],
      [1.9, 5.1],
      [0.3, 5.1],
      [-0.8, 4.0],
      [-1.78, 1.0],
    ],
    z0,
    z1,
    wall,
  );
  const bottom = box(3.44, 0.34, z1 - z0 - 2 * wall - 0.01).translate(0, Y.bedTop + 0.07, (z0 + z1) / 2);
  const camshaft = cylinder(L.CAM.r + 0.03, 0.2, 'z', 24).translate(L.CAM.x, L.CAM.y, z1);
  return subtract(shell, merge([bottom, camshaft]));
}

// ───────────────────────────── cylinder frame ─────────────────────────────

/**
 * The cylinder frame: one iron casting for all six cylinders. Each has a room
 * of its own round the foot of its liner, open on the exhaust side to the
 * scavenge air receiver; the floor of that room keeps it apart from the crankcase.
 */
export function blockGeometry(): THREE.BufferGeometry {
  const K = L.BLOCK;
  const y0 = Y.boxTop + 0.0003;
  const outer = box(2 * K.half, Y.blockTop - y0, Z.fore - Z.aft).translate(0, (Y.blockTop + y0) / 2, 0);
  const bays = CYL_Z.map((z) => box(2 * K.inner, K.roof - K.floor, 2 * K.bay).translate(0, (K.roof + K.floor) / 2, z));
  const holes: THREE.BufferGeometry[] = [];
  for (const z of CYL_Z) {
    holes.push(cylinder(L.LINER.r + 0.0005, 0.3, 'y', 48).translate(0, (K.roof + Y.blockTop) / 2, z));
    holes.push(cylinder(L.STUFFING.r + 0.0005, 0.3, 'y', 32).translate(0, (y0 + K.floor) / 2, z));
    holes.push(box(0.3, K.door.y1 - K.door.y0, 2 * K.door.half).translate(-(K.half + K.inner) / 2, (K.door.y0 + K.door.y1) / 2, z));
  }
  return subtract(outer, merge(bays), merge(holes));
}

/** The stuffing box: rings round the piston rod that scrape the oil down and keep the scavenge air up. */
export function stuffingBoxGeometry(): THREE.BufferGeometry {
  const S = L.STUFFING;
  const r = L.PISTON.rodR + 0.0005;
  return latheY(
    [
      [S.y0, r],
      [S.y0, S.r],
      [L.BLOCK.floor + 0.0003, S.r],
      [L.BLOCK.floor + 0.0003, S.flangeR],
      [S.y1, S.flangeR],
      [S.y1, r],
    ],
    32,
  );
}

/** The liner: a thick iron tube with a ring of ports near its foot. The piston uncovers them at the bottom of its stroke. */
export function linerGeometry(): THREE.BufferGeometry {
  const N = L.LINER;
  const tube = latheY(
    [
      [N.y0, L.RB],
      [Y.face, L.RB],
      [Y.face, N.topR],
      [N.topFrom, N.topR],
      [N.topFrom, N.upperR],
      [N.collarTop, N.upperR],
      [N.collarTop, N.collarR],
      [Y.blockTop + 0.0003, N.collarR],
      [Y.blockTop + 0.0003, N.r],
      [N.y0, N.r],
    ],
    64,
  );
  const P = L.PORTS;
  const slots: THREE.BufferGeometry[] = [];
  for (let k = 0; k < P.count; k++) {
    slots.push(
      box(0.2, P.y1 - P.y0, P.width)
        .translate((L.RB + N.r) / 2, (P.y0 + P.y1) / 2, 0)
        .rotateY(((k + 0.5) / P.count) * Math.PI * 2),
    );
  }
  return subtract(tube, merge(slots));
}

/** The cooling jacket round the hot end of the liner. */
export function jacketGeometry(): THREE.BufferGeometry {
  const J = L.JACKET;
  const r = L.LINER.upperR + 0.0003;
  return latheY(
    [
      [J.y0, r],
      [J.y0, J.r],
      [J.y1, J.r],
      [J.y1, r],
      [J.y1 - J.lid, r],
      [J.y1 - J.lid, J.rIn],
      [J.y0 + J.lid, J.rIn],
      [J.y0 + J.lid, r],
    ],
    56,
  );
}

export function jacketCoolantGeometry(): THREE.BufferGeometry {
  const J = L.JACKET;
  const r = L.LINER.upperR + 0.0004;
  return latheY(
    [
      [J.y0 + J.lid + 0.0004, r],
      [J.y1 - J.lid - 0.0004, r],
      [J.y1 - J.lid - 0.0004, J.rIn - 0.0004],
      [J.y0 + J.lid + 0.0004, J.rIn - 0.0004],
    ],
    40,
  );
}

/** Where a fuel valve's nozzle is and where its top stands, for the valve on the camshaft side (+1) or the exhaust side (-1). */
export function fuelValveLine(side: number): [THREE.Vector3, THREE.Vector3] {
  const F = L.FUEL_VALVE;
  return [v3(side * F.tipR, F.tipY, 0), v3(side * F.topR, F.topY, 0)];
}
/** The same for the starting air valve, on the forward side of the cover. */
export function startValveLine(): [THREE.Vector3, THREE.Vector3] {
  const S = L.START_VALVE;
  return [v3(0, S.tipY, S.tipR), v3(0, S.topY, S.topR)];
}

function studCircle(make: (x: number, z: number) => THREE.BufferGeometry): THREE.BufferGeometry[] {
  const C = L.COVER;
  const out: THREE.BufferGeometry[] = [];
  for (let k = 0; k < C.studs; k++) {
    const a = ((k + 0.5) / C.studs) * Math.PI * 2;
    out.push(make(C.studR * Math.cos(a), C.studR * Math.sin(a)));
  }
  return out;
}

/**
 * The cylinder cover: a steel forging with the exhaust valve in the middle of
 * its dome, and leaning in round it two fuel valves and a starting air valve.
 */
export function coverGeometry(): THREE.BufferGeometry {
  const C = L.COVER;
  const y0 = Y.face + 0.0003;
  const body = latheY(
    [
      [y0, L.RB],
      [y0, C.r],
      [Y.coverTop, C.r],
      [Y.coverTop, C.throatR],
      [C.throatY, C.throatR],
      [C.seatY + 0.015, C.seatR],
      [C.seatY, C.seatR],
      [C.seatY, C.domeR],
    ],
    64,
  );
  const pockets: THREE.BufferGeometry[] = [];
  const bore = (line: [THREE.Vector3, THREE.Vector3], r: number) => {
    const d = line[1].clone().sub(line[0]).normalize();
    pockets.push(rodBetween(line[0].clone().addScaledVector(d, -0.04), line[1].clone().addScaledVector(d, 0.06), r + 0.0006, 20));
  };
  bore(fuelValveLine(1), L.FUEL_VALVE.r);
  bore(fuelValveLine(-1), L.FUEL_VALVE.r);
  bore(startValveLine(), L.START_VALVE.r);
  pockets.push(...studCircle((x, z) => cylinder(0.03, 0.6, 'y', 12).translate(x, Y.coverTop - 0.2, z)));
  return subtract(body, merge(pockets));
}

/** The long studs that hold each cover down on its liner against two hundred bar. */
export function studsGeometry(cyl = 0): THREE.BufferGeometry {
  const y0 = Y.blockTop + 0.0003;
  const y1 = Y.coverTop + 0.07;
  const stud = merge([cylinder(0.028, y1 - y0, 'y', 10).translate(0, (y0 + y1) / 2, 0), cylinder(0.052, 0.05, 'y', 6).translate(0, Y.coverTop + 0.0253, 0)]);
  // where two covers meet, the nuts of the one run into those of the other: turned a little at every second cylinder, no flats lie level
  if (cyl % 2) stud.rotateY(Math.PI / 6);
  return merge(studCircle((x, z) => stud.clone().translate(x, 0, z)));
}

/** A fuel valve: a spring-loaded needle that lifts when the pump's pressure arrives. */
export function fuelValveGeometry(side: number): THREE.BufferGeometry {
  const [tip, top] = fuelValveLine(side);
  const len = tip.distanceTo(top);
  const r = L.FUEL_VALVE.r;
  return leaning(
    [
      [0, 0],
      [0, 0.012],
      [0.03, 0.018],
      [0.05, r],
      [len, r],
      [len, 0.05],
      [len + 0.1, 0.05],
      [len + 0.1, 0],
    ],
    tip,
    top,
  );
}

export function startValveGeometry(): THREE.BufferGeometry {
  const [tip, top] = startValveLine();
  const len = tip.distanceTo(top);
  const r = L.START_VALVE.r;
  return leaning(
    [
      [0, 0],
      [0, 0.03],
      [0.02, r],
      [len, r],
      [len, 0.065],
      [len + 0.1, 0.065],
      [len + 0.1, 0],
    ],
    tip,
    top,
  );
}

/** The housing of the exhaust valve: the gas leaves through its side, and the spindle is guided down its middle. */
export function valveHousingGeometry(): THREE.BufferGeometry {
  const H = L.HOUSING;
  const y0 = Y.coverTop + 0.0003;
  const stem = L.VALVE.stemR + 0.0004;
  const body = latheY(
    [
      [y0, L.COVER.throatR],
      [y0, H.flangeR],
      [H.flangeTop, H.flangeR],
      [H.flangeTop, H.r],
      [H.top - 0.18, H.r],
      [H.top - 0.1, 0.18],
      [H.top, 0.18],
      [H.top, stem],
      [H.guideY, stem],
      [H.guideY, H.guideR],
      [H.roof, H.guideR],
      [H.roof, H.chamberR],
      [H.flangeTop + 0.02, H.chamberR],
    ],
    48,
  );
  const port = cylinder(H.portR, 0.3, 'x', 28).translate(-0.25, H.portY, 0);
  return subtract(body, port);
}

/** On top of the valve: the air cylinder that closes it, and the oil cylinder that opens it. */
export function valveActuatorGeometry(): THREE.BufferGeometry {
  const A = L.ACTUATOR;
  const body = latheY(
    [
      [A.y0, A.boreR],
      [A.y0, A.r],
      [A.airTop, A.r],
      [A.airTop, A.oilR],
      [A.oilTop, A.oilR],
      [A.oilTop, A.oilBore],
      [A.airTop - 0.03, A.oilBore],
      [A.airTop - 0.03, A.boreR],
    ],
    36,
  );
  return merge([body, cylinder(A.oilR, A.cap - A.oilTop - 0.0003, 'y', 36).translate(0, (A.cap + A.oilTop + 0.0003) / 2, 0)]);
}

/** The elbow from one valve housing to the exhaust receiver. */
export function exhaustBranchPath(cyl: number): THREE.Vector3[] {
  const H = L.HOUSING;
  const E = L.EXH;
  const z = CYL_Z[cyl];
  return [v3(-H.r + 0.005, H.portY, z), v3(-0.6, H.portY + 0.02, z), v3(-0.95, E.y - 0.08, z), v3(E.x + E.r - 0.04, E.y - 0.01, z)];
}
export const exhaustBranchGeometry = (cyl: number): THREE.BufferGeometry => sweepPipe(exhaustBranchPath(cyl), L.HOUSING.portR + 0.02, L.HOUSING.portR, 16, 20);

// ───────────────────────────── camshaft side ─────────────────────────────

function rectangle(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}

/** The camshaft housing along the side of the cylinder frame. */
export function camBoxGeometry(): THREE.BufferGeometry {
  const B = L.CAM_BOX;
  const w = B.wall;
  const shape = polygon(rectangle(B.x0, B.y0, B.x1, B.y1));
  const inner = new THREE.Path();
  rectangle(B.x0 + w, B.y0 + w, B.x1 - w, B.y1 - w)
    .reverse()
    .forEach(([x, y], i) => (i ? inner.lineTo(x, y) : inner.moveTo(x, y)));
  inner.closePath();
  shape.holes.push(inner);
  const tube = extrude(shape, B.z1 - B.z0 - 2 * w, 0, 4).translate(0, 0, B.z0 + w);
  const holes: THREE.BufferGeometry[] = [];
  for (const z of CYL_Z) {
    holes.push(cylinder(L.FUEL_PUMP.guideR + 0.0006, 0.12, 'y', 20).translate(L.CAM.x, B.y1 - w / 2, z + L.FUEL_PUMP.dz));
    holes.push(cylinder(L.EXH_PUMP.guideR + 0.0006, 0.12, 'y', 20).translate(L.CAM.x, B.y1 - w / 2, z + L.EXH_PUMP.dz));
  }
  const end = polygon(rectangle(B.x0, B.y0, B.x1, B.y1));
  end.holes.push(circleHole(L.CAM.x, L.CAM.y, L.CAM.r + 0.012));
  const cap = extrude(end, w - 0.0003, 0, 24);
  return merge([subtract(tube, merge(holes)), cap.clone().translate(0, 0, B.z0), cap.clone().translate(0, 0, B.z1 - w + 0.0003)]);
}

/** A fuel pump: a plunger in a barrel, standing on the camshaft housing over its cam. */
export function fuelPumpGeometry(): THREE.BufferGeometry {
  const P = L.FUEL_PUMP;
  const y0 = L.CAM_BOX.y1 + 0.0003;
  return latheY(
    [
      [5.3, 0],
      [5.3, P.guideR + 0.0007],
      [y0, P.guideR + 0.0007],
      [y0, 0.13],
      [y0 + 0.05, 0.13],
      [y0 + 0.05, P.r],
      [P.y1, P.r],
      [P.y1, P.topR],
      [P.top, P.topR],
      [P.top, 0],
    ],
    28,
  ).translate(L.CAM.x, 0, P.dz);
}

/** The pump that works the exhaust valve: its plunger pushes oil up a pipe to the valve's own piston. */
export function exhaustPumpGeometry(): THREE.BufferGeometry {
  const P = L.EXH_PUMP;
  const y0 = L.CAM_BOX.y1 + 0.0003;
  return latheY(
    [
      [5.12, 0],
      [5.12, P.guideR + 0.0007],
      [y0, P.guideR + 0.0007],
      [y0, 0.12],
      [y0 + 0.05, 0.12],
      [y0 + 0.05, P.r],
      [P.top, P.r],
      [P.top, 0],
    ],
    28,
  ).translate(L.CAM.x, 0, P.dz);
}

/** High-pressure fuel pipes from a pump to the two fuel valves of its cylinder. */
export function fuelPipePaths(): THREE.Vector3[][] {
  const P = L.FUEL_PUMP;
  const x = L.CAM.x;
  const head = (side: number) => {
    const [tip, top] = fuelValveLine(side);
    return top.clone().addScaledVector(top.clone().sub(tip).normalize(), 0.1);
  };
  const a = head(1);
  const b = head(-1);
  return [
    [v3(x + 0.02, P.top - 0.005, P.dz), v3(x + 0.02, P.top + 0.4, P.dz), v3(0.9, 6.95, 0.08), v3(a.x + 0.12, a.y + 0.07, 0), a.clone().add(v3(0.004, 0.004, 0))],
    [v3(x - 0.03, P.top - 0.005, P.dz - 0.02), v3(x - 0.06, P.top + 0.45, 0.02), v3(0.72, 7.05, -0.34), v3(0.15, 7.36, -0.46), v3(-0.36, 7.4, -0.34), v3(b.x + 0.02, b.y + 0.06, -0.07), b.clone().add(v3(-0.004, 0.004, 0))],
  ];
}
export const fuelPipeGeometry = (): THREE.BufferGeometry => merge(fuelPipePaths().map((p) => sweepRod(p, 0.014, 40, 8)));

/** The oil pipe from the exhaust valve's pump up to the top of the valve. */
export function hydraulicPipePath(): THREE.Vector3[] {
  const P = L.EXH_PUMP;
  const A = L.ACTUATOR;
  return [v3(L.CAM.x, P.top - 0.005, P.dz), v3(L.CAM.x, P.top + 0.7, P.dz), v3(0.82, 7.45, P.dz - 0.12), v3(0.32, A.cap + 0.02, -0.12), v3(0.06, A.cap + 0.1, -0.02), v3(0, A.cap - 0.005, 0)];
}
export const hydraulicPipeGeometry = (): THREE.BufferGeometry => sweepRod(hydraulicPipePath(), 0.022, 40, 10);

/** Low-pressure fuel along the pumps, with a branch into the foot of each. */
export function fuelMainGeometry(): THREE.BufferGeometry {
  const F = L.FUEL_MAIN;
  const parts = [rodBetween(v3(F.x, F.y, Z.aft + 0.2), v3(F.x, F.y, Z.fore - 0.15), F.r, 14)];
  for (const z of CYL_Z) parts.push(rodBetween(v3(F.x, F.y, z + L.FUEL_PUMP.dz), v3(L.CAM.x + 0.09, F.y + 0.03, z + L.FUEL_PUMP.dz), 0.018, 8));
  return merge(parts);
}

/** The starting air main along the covers, with a branch to each starting valve. */
export function startAirBranch(cyl: number): THREE.Vector3[] {
  const A = L.AIR_MAIN;
  const [tip, top] = startValveLine();
  const head = top.clone().addScaledVector(top.clone().sub(tip).normalize(), 0.1);
  const z = CYL_Z[cyl];
  return [v3(A.x, A.y, z + 0.47), v3(0.62, 6.95, z + 0.52), v3(0.2, head.y + 0.08, z + head.z + 0.03), v3(0, head.y - 0.004, z + head.z - 0.002)];
}
export function startAirGeometry(): THREE.BufferGeometry {
  const A = L.AIR_MAIN;
  const parts = [rodBetween(v3(A.x, A.y, Z.aft + 0.5), v3(A.x, A.y, Z.fore + 0.3), A.r, 14)];
  for (let i = 0; i < N_CYL; i++) parts.push(sweepRod(startAirBranch(i), 0.022, 20, 8));
  return merge(parts);
}

/** The starting air distributor on the forward end of the camshaft: it tells each starting valve when to open. */
export function distributorGeometry(): THREE.BufferGeometry {
  const D = L.DISTRIBUTOR;
  return latheZ(
    [
      [D.z0, 0],
      [D.z0, D.r],
      [D.z1 - 0.05, D.r],
      [D.z1 - 0.05, 0.12],
      [D.z1, 0.12],
      [D.z1, 0],
    ],
    32,
  ).translate(L.CAM.x, L.CAM.y, 0);
}

/** The governor's actuator at the aft end, and the rod from it to the fuel rack. */
export function governorGeometry(): THREE.BufferGeometry {
  const R = L.RACK;
  const z = Z.aft - 0.2;
  return merge([box(0.3, 0.4, 0.3).translate(R.x + 0.12, 5.3003, z), cylinder(0.07, 0.12, 'y', 20).translate(R.x + 0.12, 5.56, z), rodBetween(v3(R.x, R.y, z + 0.15), v3(R.x, R.y, Z.aft + 0.25), 0.02, 8)]);
}

// ───────────────────────────── cooling water on the engine ─────────────────────────────

/** Jacket water: in low along the exhaust side into each jacket, out at the top. */
export function waterInletPath(cyl: number): THREE.Vector3[] {
  const I = L.WATER_IN;
  const z = CYL_Z[cyl];
  return [v3(I.x, I.y, z), v3(-0.7, I.y + 0.05, z), v3(-L.JACKET.r + 0.01, L.JACKET.y0 + 0.09, z)];
}
export function waterOutletPath(cyl: number): THREE.Vector3[] {
  const O = L.WATER_OUT;
  const z = CYL_Z[cyl] + 0.28;
  return [v3(-0.33, L.JACKET.y1 - 0.08, z), v3(-0.56, L.JACKET.y1 + 0.05, z), v3(O.x, 6.8, z), v3(O.x, O.y, z)];
}
export function waterRailGeometry(): { inlet: THREE.BufferGeometry; outlet: THREE.BufferGeometry } {
  const I = L.WATER_IN;
  const O = L.WATER_OUT;
  const inlet = [rodBetween(v3(I.x, I.y, Z.aft + 0.3), v3(I.x, I.y, Z.fore + 0.25), I.r, 16)];
  const outlet = [rodBetween(v3(O.x, O.y, Z.aft + 0.4), v3(O.x, O.y, Z.fore + 0.25), O.r, 16)];
  for (let i = 0; i < N_CYL; i++) {
    inlet.push(sweepRod(waterInletPath(i), 0.03, 10, 10));
    outlet.push(sweepRod(waterOutletPath(i), 0.028, 14, 10));
  }
  return { inlet: merge(inlet), outlet: merge(outlet) };
}
