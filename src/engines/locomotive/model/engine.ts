import * as THREE from 'three';
import { box, circleHole, crisp, cylinder, extrude, hollow, latheX as smoothLathe, merge, rodBetween, subtract, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { BANK, CYL_Z, EXHAUST, INTAKE, N_CYL } from '../params';
import * as L from './layout';

/**
 * The fixed parts of the engine itself: the welded frame and what is bolted
 * to it. Everything is a closed solid in true metres. Parts that repeat for
 * every cylinder are built once in the cylinder's own frame (see `layout.ts`).
 */

/** Solid of revolution about X with its corners kept sharp: profile as [x, radius]. */
export const latheX = (profile: [number, number][], segments = 48): THREE.BufferGeometry => crisp(smoothLathe(profile, segments));
/** Solid of revolution about the engine's axis: profile as [z, radius]. */
export const latheZ = (profile: [number, number][], segments = 48): THREE.BufferGeometry => latheX(profile, segments).rotateY(-Math.PI / 2);
/** Solid of revolution about a vertical axis: profile as [y, radius]. */
export const latheY = (profile: [number, number][], segments = 48): THREE.BufferGeometry => latheX(profile, segments).rotateZ(Math.PI / 2);

function polygon(points: [number, number][]): THREE.Shape {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
}

const mirrored = (pts: [number, number][]): [number, number][] =>
  pts
    .slice()
    .reverse()
    .map(([x, y]) => [-x, y] as [number, number]);

// ───────────────────────────── frame ─────────────────────────────

/** The corners of the frame's cross section on the A side: outside going up, and inside going up. */
function frameCorners(): { outer: [number, number][]; inner: [number, number][] } {
  const F = L.FRAME;
  const a = L.AXIS[0];
  const to = L.bankPoint(0, F.deck1, F.yOut);
  const ti = L.bankPoint(0, F.deck1, F.yIn);
  const t = (to.x - F.wallX) / a.x;
  const uo = L.bankPoint(0, F.deck0, F.yOut + F.wall);
  const ui = L.bankPoint(0, F.deck0, F.yIn);
  const u = (uo.x - F.innerX) / a.x;
  return {
    outer: [
      [F.flangeX, F.base],
      [F.flangeX, F.flangeTop],
      [F.wallX, F.flangeTop],
      [F.wallX, to.y - t * a.y],
      [to.x, to.y],
      [ti.x, ti.y],
    ],
    inner: [
      [F.innerX, F.base],
      [F.innerX, uo.y - u * a.y],
      [uo.x, uo.y],
      [ui.x, ui.y],
    ],
  };
}

/**
 * The frame: a trough of welded steel plate turned upside down over the
 * crankshaft, with a sloping deck on each side for six cylinders to hang in.
 */
export function frameGeometry(): THREE.BufferGeometry {
  const F = L.FRAME;
  const c = frameCorners();
  // up the outside of the A bank, over the V and down the B bank; then back the same way along the inside
  const innerB = c.inner.map(([x, y]) => [-x, y] as [number, number]);
  const shape = polygon([...c.outer, ...mirrored(c.outer), ...innerB, ...c.inner.slice().reverse()]);
  const trough = extrude(shape, 2 * F.half, 0, 4).translate(0, 0, -F.half);
  // holes in the decks for the cylinders, the push rods and the pump plungers
  const cutters: THREE.BufferGeometry[] = [];
  const mid = (F.deck0 + F.deck1) / 2;
  for (let i = 0; i < N_CYL; i++) {
    const local = [
      cylinder(L.JACKET.r + 0.002, 0.09, 'x', 40).translate(mid, 0, 0),
      cylinder(0.02, 0.09, 'x', 14).translate(mid, L.CAM.y, L.VALVE.dz),
      cylinder(0.02, 0.09, 'x', 14).translate(mid, L.CAM.y, -L.VALVE.dz),
      cylinder(0.026, 0.09, 'x', 16).translate(mid, L.CAM.y, 0),
    ];
    cutters.push(L.inCylinder(merge(local), i));
  }
  return subtract(trough, merge(cutters));
}

/** The plates that cross the frame between the cylinders and carry the main bearings. */
export function bulkheadGeometry(): THREE.BufferGeometry {
  const F = L.FRAME;
  const c = frameCorners();
  // a hair smaller than the space it stands in, so the two surfaces do not fight
  const k = 0.9988;
  const fit = ([x, y]: [number, number]): [number, number] => [x * k, 0.15 + (y - 0.15) * k];
  const half = c.inner.map(fit);
  half[0] = [half[0][0], F.base];
  const shape = polygon([...half, ...mirrored(half)]);
  shape.holes.push(circleHole(0, 0, L.MAIN.shell + 0.0003));
  for (const b of [0, 1]) shape.holes.push(circleHole(L.CAM_AT[b].x, L.CAM_AT[b].y, L.CAM.journalR + 0.004));
  for (const s of [-1, 1]) shape.holes.push(circleHole(s * 0.25, -0.2, 0.075));
  shape.holes.push(circleHole(0, 0.44, 0.1));
  shape.holes.push(circleHole(L.OIL_GALLERY.x, L.OIL_GALLERY.y, L.OIL_GALLERY.r + 0.006));
  const plate = extrude(shape, F.bulkhead, 0, 24).translate(0, 0, -F.bulkhead / 2);
  return merge(L.MAIN_Z.map((z) => plate.clone().translate(0, 0, z)));
}

export function mainBearingGeometry(): THREE.BufferGeometry {
  const M = L.MAIN;
  const ring = latheZ([
    [-0.05, M.r + 0.0005],
    [0.05, M.r + 0.0005],
    [0.05, M.shell],
    [-0.05, M.shell],
  ]);
  return merge(L.MAIN_Z.map((z) => ring.clone().translate(0, 0, z)));
}

export function panGeometry(): THREE.BufferGeometry {
  const P = L.PAN;
  const top = L.FRAME.base - 0.0003;
  const shape = polygon([
    [-P.half, top],
    [-P.half, P.floor],
    [P.half, P.floor],
    [P.half, top],
    [P.half - P.wall, top],
    [P.half - P.wall, P.floor + P.wall],
    [-P.half + P.wall, P.floor + P.wall],
    [-P.half + P.wall, top],
  ]);
  const len = P.z1 - P.z0 - 2 * P.wall;
  const end = box(2 * P.half, top - P.floor, P.wall - 0.0003);
  return merge([extrude(shape, len, 0, 4).translate(0, 0, P.z0 + P.wall), end.clone().translate(0, (top + P.floor) / 2, P.z0 + P.wall / 2), end.clone().translate(0, (top + P.floor) / 2, P.z1 - P.wall / 2)]);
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

/** The case over the timing gears at the drive end. */
export function gearCaseGeometry(): THREE.BufferGeometry {
  const half: [number, number][] = [
    [0.47, L.FRAME.base],
    [0.47, 0.1],
    [0.7, 0.22],
    [0.72, 0.52],
    [0.52, 0.72],
    [0.12, 0.76],
  ];
  return convexShell([...half, ...mirrored(half)], L.GEAR_CASE.z0, L.GEAR_CASE.z1 - 0.0003, L.GEAR_CASE.wall);
}

/** The cover over the free end, behind which the pumps are driven. */
export function frontCoverGeometry(): THREE.BufferGeometry {
  const half: [number, number][] = [
    [0.44, L.FRAME.base],
    [0.44, 0.25],
    [0.5, 0.42],
    [0.4, 0.55],
  ];
  return convexShell([...half, ...mirrored(half)], L.FRONT_COVER.z0 + 0.0003, L.FRONT_COVER.z1, 0.018);
}

// ───────────────────────────── one cylinder, in its own frame ─────────────────────────────

export function linerGeometry(): THREE.BufferGeometry {
  const N = L.LINER;
  return latheX(
    [
      [N.x0, L.RB],
      [N.x1, L.RB],
      [N.x1, N.lip],
      [N.x1 - 0.015, N.lip],
      [N.x1 - 0.015, N.r],
      [N.x0, N.r],
    ],
    56,
  );
}

/** The water jacket: a sleeve round the hot end of the liner, with the collar the cylinder hangs by. */
export function jacketGeometry(): THREE.BufferGeometry {
  const J = L.JACKET;
  const c0 = L.FRAME.deck1 + 0.0002;
  return latheX(
    [
      [J.x0, L.LINER.r + 0.0003],
      [J.x0, J.r],
      [c0, J.r],
      [c0, J.collarR],
      [c0 + J.collarH, J.collarR],
      [c0 + J.collarH, J.r],
      [J.x1, J.r],
      [J.x1, J.rIn],
      [J.x0 + 0.02, J.rIn],
      [J.x0 + 0.02, L.LINER.r + 0.0003],
    ],
    56,
  );
}

export function jacketCoolantGeometry(): THREE.BufferGeometry {
  const J = L.JACKET;
  return latheX(
    [
      [J.x0 + 0.0205, L.LINER.r + 0.0004],
      [J.x1 - 0.0155, L.LINER.r + 0.0004],
      [J.x1 - 0.0155, J.rIn - 0.0004],
      [J.x0 + 0.0205, J.rIn - 0.0004],
    ],
    40,
  );
}

export const STUD = { at: 0.165, r: 0.013 };

/** The cylinder head: a square block with two pairs of valves, their ports leading to the V, and the injector in the middle. */
export function headGeometry(): THREE.BufferGeometry {
  const H = L.HEAD;
  const x0 = H.x0 + 0.0002;
  const block = box(H.x1 - x0, 2 * H.half, 2 * H.half).translate((x0 + H.x1) / 2, 0, 0);
  const port = (spec: typeof INTAKE, k: number) => sweepRod(L.portLines(spec)[k], spec === INTAKE ? L.PORT.rIntake : L.PORT.rExhaust, 22, 14);
  const pockets: THREE.BufferGeometry[] = [];
  const bores: THREE.BufferGeometry[] = [];
  for (const spec of [INTAKE, EXHAUST]) {
    for (const s of L.valveSeats(spec)) {
      pockets.push(cylinder(spec.dia / 2 + 0.001, 0.02, 'x', 28).translate(H.x0 - 0.01 + L.VALVE.pocket, s.y, s.z));
      bores.push(cylinder(L.VALVE.stem + 0.0015, H.x1 - H.x0, 'x', 12).translate((H.x0 + H.x1) / 2 + 0.03, s.y, s.z));
    }
  }
  pockets.push(cylinder(L.INJECTOR.r + 0.0006, 0.26, 'x', 20).translate((H.x0 + H.x1) / 2, 0, 0));
  for (const sy of [-1, 1]) for (const sz of [-1, 1]) bores.push(cylinder(STUD.r + 0.0015, 0.26, 'x', 12).translate((H.x0 + H.x1) / 2, sy * STUD.at, sz * STUD.at));
  return subtract(block, merge([port(INTAKE, 0), port(EXHAUST, 0)]), merge([port(INTAKE, 1), port(EXHAUST, 1)]), merge(pockets), merge(bores));
}

/** The four long studs that clamp head, jacket and liner down on the frame. */
export function studsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const x0 = L.FRAME.deck1;
  const x1 = L.HEAD.x1 + 0.02;
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(cylinder(STUD.r, x1 - x0, 'x', 10).translate((x0 + x1) / 2, sy * STUD.at, sz * STUD.at));
      // the nuts sink a hair into the head: they stand in the walls of the cover, and undersides level with one another flicker
      parts.push(cylinder(0.022, 0.018, 'x', 6).translate(L.HEAD.x1 + 0.0084, sy * STUD.at, sz * STUD.at));
    }
  }
  return merge(parts);
}

/** The box over the valve gear: four walls and a lid, open underneath where the push rods come up. */
export function coverGeometry(): { walls: THREE.BufferGeometry; lid: THREE.BufferGeometry } {
  const C = L.COVER;
  const x0 = L.HEAD.x1 + 0.0002;
  const w = C.yIn - C.yOut;
  const yc = (C.yIn + C.yOut) / 2;
  const s = new THREE.Shape();
  s.moveTo(-C.half, C.yOut);
  s.lineTo(C.half, C.yOut);
  s.lineTo(C.half, C.yIn);
  s.lineTo(-C.half, C.yIn);
  s.closePath();
  const h = new THREE.Path();
  h.moveTo(-C.half + C.wall, C.yOut + C.wall);
  h.lineTo(-C.half + C.wall, C.yIn - C.wall);
  h.lineTo(C.half - C.wall, C.yIn - C.wall);
  h.lineTo(C.half - C.wall, C.yOut + C.wall);
  h.closePath();
  s.holes.push(h);
  const walls = extrude(s, C.x1 - C.wall - x0, 0, 4)
    .rotateY(Math.PI / 2)
    .translate(x0, 0, 0);
  const lid = box(C.wall - 0.0003, w, 2 * C.half).translate(C.x1 - C.wall / 2, yc, 0);
  return { walls, lid };
}

/** Bronze sleeves the valve stems slide in, and the hardened rings they seat on. */
export function valveGuideGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const spec of [INTAKE, EXHAUST]) {
    for (const s of L.valveSeats(spec)) {
      parts.push(
        latheX(
          [
            [L.HEAD.x1 + 0.0003, L.VALVE.stem + 0.0006],
            [L.HEAD.x1 + 0.03, L.VALVE.stem + 0.0006],
            [L.HEAD.x1 + 0.03, L.VALVE.stem + 0.007],
            [L.HEAD.x1 + 0.0003, L.VALVE.stem + 0.007],
          ],
          14,
        ).translate(0, s.y, s.z),
      );
    }
  }
  return merge(parts);
}

/** The shaft the two rockers swing on, with its two pedestals. */
export function rockerShaftGeometry(): THREE.BufferGeometry {
  const R = L.ROCKER;
  const parts = [cylinder(0.0155, 0.24, 'z', 14).translate(R.pivotX, R.pivotY, 0)];
  const h = R.pivotX + 0.022 - L.HEAD.x1;
  for (const s of [-1, 1]) parts.push(box(h, 0.044, 0.028).translate(L.HEAD.x1 + h / 2 + 0.0003, R.pivotY, s * 0.103));
  return merge(parts);
}

export function injectorGeometry(): THREE.BufferGeometry {
  const I = L.INJECTOR;
  return latheX(
    [
      [I.tip, 0],
      [I.tip, 0.005],
      [I.tip + 0.012, 0.0075],
      [I.tip + 0.016, I.r],
      [L.HEAD.x1 + 0.0004, I.r],
      [L.HEAD.x1 + 0.0004, 0.027],
      [L.HEAD.x1 + 0.03, 0.027],
      [L.HEAD.x1 + 0.03, 0.014],
      [I.top, 0.014],
      [I.top, 0],
    ],
    20,
  );
}

/** One injection pump: a plunger in a barrel, standing on the deck over its cam. */
export function pumpGeometry(): THREE.BufferGeometry {
  const P = L.PUMP;
  // a hair into the deck: its foot runs under the collar of the jacket, and must not lie level with it
  const x0 = L.FRAME.deck1 - 0.0006;
  return latheX(
    [
      [x0, 0],
      [x0, 0.042],
      [x0 + 0.016, 0.042],
      [x0 + 0.016, P.r],
      [P.x1, P.r],
      [P.x1, 0.02],
      [P.top, 0.02],
      [P.top, 0],
    ],
    22,
  ).translate(0, P.y, 0);
}

/** The thin steel pipe from a pump to its injector, in the cylinder frame. */
export function fuelPipePath(): THREE.Vector3[] {
  const P = L.PUMP;
  const I = L.INJECTOR;
  return [v3(P.top - 0.004, P.y, 0), v3(P.top + 0.05, P.y - 0.018, 0), v3(L.HEAD.x1 + 0.01, P.y - 0.02, 0), v3(I.top + 0.006, P.y + 0.01, 0), v3(I.top + 0.012, -0.09, 0), v3(I.top + 0.008, -0.02, 0), v3(I.top - 0.004, 0, 0)];
}
export const fuelPipeGeometry = (): THREE.BufferGeometry => sweepRod(fuelPipePath(), 0.0055, 44, 8);

// ───────────────────────────── along the banks ─────────────────────────────

const along = (bank: number, x: number, y: number, z0: number, z1: number): THREE.Vector3[] => [L.bankPoint(bank, x, y, z0), L.bankPoint(bank, x, y, z1)];
const BANK_Z = { z0: -1.24, z1: 1.3 };

/** Low-pressure fuel: a pipe along each bank with a branch to every pump. */
export function fuelHeaderGeometry(): THREE.BufferGeometry {
  const H = L.FUEL_HEADER;
  const parts: THREE.BufferGeometry[] = [];
  for (const b of [0, 1]) parts.push(rodBetween(...(along(b, H.x, H.y, BANK_Z.z0, BANK_Z.z1 + 0.04) as [THREE.Vector3, THREE.Vector3]), H.r, 12));
  for (let i = 0; i < N_CYL; i++) parts.push(rodBetween(L.cylToEngine(i, v3(H.x, H.y, 0)), L.cylToEngine(i, v3(H.x + 0.01, L.PUMP.y - L.PUMP.r + 0.004, 0)), 0.006, 8));
  return merge(parts);
}

/** The water rails: cold in low along the outside of each bank, hot out at the level of the heads. */
export function waterRailGeometry(): { inlet: THREE.BufferGeometry; outlet: THREE.BufferGeometry } {
  const I = L.WATER_IN;
  const O = L.WATER_OUT;
  const inlet: THREE.BufferGeometry[] = [];
  const outlet: THREE.BufferGeometry[] = [];
  for (const b of [0, 1]) {
    inlet.push(rodBetween(...(along(b, I.x, I.y, BANK_Z.z0, BANK_Z.z1 + 0.02) as [THREE.Vector3, THREE.Vector3]), I.r, 16));
    outlet.push(rodBetween(...(along(b, O.x, O.y, BANK_Z.z0, BANK_Z.z1 + 0.02) as [THREE.Vector3, THREE.Vector3]), O.r, 16));
  }
  for (let i = 0; i < N_CYL; i++) {
    inlet.push(sweepRod(jacketInletPath(i), 0.014, 10, 8));
    outlet.push(rodBetween(L.cylToEngine(i, v3(O.x, O.y, -0.12)), L.cylToEngine(i, v3(O.x, -L.HEAD.half + 0.004, -0.12)), 0.014, 8));
  }
  return { inlet: merge(inlet), outlet: merge(outlet) };
}

/** From the cold rail into a cylinder's water jacket. */
export function jacketInletPath(cyl: number): THREE.Vector3[] {
  const I = L.WATER_IN;
  return [L.cylToEngine(cyl, v3(I.x, I.y, 0.106)), L.cylToEngine(cyl, v3(I.x, -0.2, 0.106)), L.cylToEngine(cyl, v3(I.x, -0.1, 0.106))];
}

// ───────────────────────────── air and exhaust ─────────────────────────────

/** The charge air manifold lying in the V, with a branch to every head. */
export function airManifoldGeometry(): THREE.BufferGeometry {
  const A = L.AIR_MANIFOLD;
  const parts = [sweepPipe([v3(0, A.y, A.z0), v3(0, A.y, A.z1)], A.r, A.r - A.wall, 1, 28), cylinder(A.r - 0.0005, A.wall, 'z', 28).translate(0, A.y, A.z0 + A.wall / 2)];
  for (let i = 0; i < N_CYL; i++) parts.push(sweepPipe(L.intakeBranch(i), 0.037, 0.031, 14, 14));
  return merge(parts);
}

/** The elbow from one head up to the exhaust manifold. */
export const exhaustBranchGeometry = (cyl: number): THREE.BufferGeometry => sweepPipe(L.exhaustBranch(cyl), 0.036, 0.029, 14, 14);

/** The exhaust manifold over the V, with or without the elbows from the heads. */
export function exhaustManifoldGeometry(branches = true): THREE.BufferGeometry {
  const E = L.EXH_MANIFOLD;
  const parts = [sweepPipe([v3(0, E.y, E.z0), v3(0, E.y, E.z1)], E.r, E.r - E.wall, 1, 32), cylinder(E.r - 0.0005, E.wall, 'z', 32).translate(0, E.y, E.z0 + E.wall / 2)];
  if (branches) for (let i = 0; i < N_CYL; i++) parts.push(exhaustBranchGeometry(i));
  // bellows between the sections, so the pipe can grow as it heats
  for (const z of [-0.42, 0.42]) parts.push(latheZ([[z - 0.03, E.r + 0.0005], [z - 0.03, E.r + 0.012], [z + 0.03, E.r + 0.012], [z + 0.03, E.r + 0.0005]], 32).translate(0, E.y, 0));
  return merge(parts);
}

/** The casings of the turbocharger, from the engine outward: gas inlet, turbine, bearings, compressor. */
export function turboCasingGeometry(): { turbine: THREE.BufferGeometry; nozzles: THREE.BufferGeometry; bearing: THREE.BufferGeometry; compressor: THREE.BufferGeometry; filter: THREE.BufferGeometry; filterEnd: THREE.BufferGeometry } {
  const T = L.TURBO;
  const up = (g: THREE.BufferGeometry) => g.translate(0, T.y, 0);
  const rm = L.EXH_MANIFOLD.r;
  const [c0, c1] = T.collector;
  // gas comes in along the axis, passes the wheel, and is gathered in a chamber that opens upward to the stack
  const body = latheZ([
    [T.inlet, rm - 0.012],
    [T.inlet, rm + 0.004],
    [T.nozzle - 0.01, T.turbineR + 0.02],
    [c0 - 0.03, T.casingR],
    [c1 + 0.02, T.casingR],
    [c1 + 0.02, 0.075],
    [c1, 0.075],
    [c1, T.casingR - 0.02],
    [c0, T.casingR - 0.02],
    [c0 - 0.02, T.turbineR + 0.004],
    [T.nozzle - 0.005, T.turbineR + 0.004],
  ]);
  // a hair wider than the bore of the stack that stands in it: walls level with one another flicker
  const opening = cylinder(T.stackR - 0.011, 0.3, 'y', 28).translate(0, T.casingR, T.stackZ);
  const turbine = up(subtract(body, opening));
  // the ring of fixed blades that turns the gas onto the wheel
  const vanes: THREE.BufferGeometry[] = [];
  const n = 22;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    vanes.push(
      box(0.006, T.turbineR - 0.125, 0.03)
        .rotateY(0.5)
        .translate(0, (T.turbineR + 0.125) / 2, T.nozzle + 0.012)
        .rotateZ(a),
    );
  }
  vanes.push(latheZ([[T.nozzle - 0.004, 0], [T.nozzle - 0.004, 0.06], [T.nozzle + 0.03, 0.125], [T.nozzle + 0.03, 0]], 28));
  const nozzles = up(merge(vanes));
  const [b0, b1] = T.bearing;
  const bearing = up(
    latheZ([
      [b0 + 0.0003, 0.033],
      [b0 + 0.0003, 0.2],
      [b0 + 0.03, 0.2],
      [b0 + 0.05, 0.14],
      [b1 - 0.04, 0.14],
      [b1 - 0.02, 0.2],
      [b1 - 0.0003, 0.2],
      [b1 - 0.0003, 0.033],
    ]),
  );
  const [v0, v1] = T.volute;
  const eyeR = 0.135;
  const scroll = latheZ([
    [v0, 0.075],
    [v0, T.voluteR],
    [v1, T.voluteR],
    [v1, eyeR + 0.025],
    [T.eye, eyeR + 0.025],
    [T.eye, eyeR],
    [v1 - 0.025, eyeR],
    [v1 - 0.025, T.voluteR - 0.022],
    [v0 + 0.025, T.voluteR - 0.022],
    [v0 + 0.025, 0.075],
  ]);
  const outlet = cylinder(0.085, 0.3, 'y', 24).translate(0, -T.voluteR, (v0 + v1) / 2);
  const compressor = up(subtract(scroll, outlet));
  const [f0, f1] = T.filter;
  const filter = up(
    latheZ([
      [f0 + 0.0003, eyeR + 0.0255],
      [f0 + 0.0003, T.filterR],
      [f1 - 0.02, T.filterR],
      [f1 - 0.02, T.filterR - 0.03],
      [f0 + 0.03, T.filterR - 0.03],
      [f0 + 0.03, eyeR + 0.0255],
    ]),
  );
  const filterEnd = up(
    latheZ([
      [f1 - 0.0197, 0],
      [f1 - 0.0197, T.filterR + 0.004],
      [f1, T.filterR + 0.004],
      [f1, 0],
    ]),
  );
  return { turbine, nozzles, bearing, compressor, filter, filterEnd };
}

/** The exhaust stack: up from the turbine, through a silencer, to the sky. */
export function stackGeometry(): { pipe: THREE.BufferGeometry; silencer: THREE.BufferGeometry } {
  const T = L.TURBO;
  const S = L.STACK;
  const y0 = T.y + T.casingR - 0.03;
  const pipe = sweepPipe([v3(0, y0, T.stackZ), v3(0, S.pipeTop + 0.03, T.stackZ)], T.stackR, T.stackR - 0.012, 1, 28);
  const silencer = latheY([
    [S.pipeTop, T.stackR + 0.0005],
    [S.pipeTop, S.drumR],
    [S.drumTop, S.drumR],
    [S.drumTop, T.stackR + 0.03],
    [S.top, T.stackR + 0.03],
    [S.top, T.stackR + 0.015],
    [S.drumTop - 0.015, T.stackR + 0.015],
    [S.drumTop - 0.015, S.drumR - 0.015],
    [S.pipeTop + 0.015, S.drumR - 0.015],
    [S.pipeTop + 0.015, T.stackR + 0.0005],
  ]).translate(0, 0, T.stackZ);
  return { pipe, silencer };
}

/** The intercooler: a box of finned tubes the charge air is pushed through, cooled by the engine's water. */
export function intercoolerGeometry(): { casing: THREE.BufferGeometry; core: THREE.BufferGeometry; neck: THREE.BufferGeometry } {
  const I = L.INTERCOOLER;
  const T = L.TURBO;
  const w = 2 * I.x;
  const h = I.y1 - I.y0;
  const d = I.z1 - I.z0;
  const yc = (I.y0 + I.y1) / 2;
  const zc = (I.z0 + I.z1) / 2;
  const casing = hollow(box(w, h, d).translate(0, yc, zc), box(w - 2 * I.wall, h - 2 * I.wall, d - 2 * I.wall).translate(0, yc, zc));
  // the core: a block of thin plates standing on edge, the air passing between them
  const plates: THREE.BufferGeometry[] = [];
  const n = 26;
  const cw = w - 2 * I.wall - 0.02;
  for (let k = 0; k < n; k++) plates.push(box(0.008, h - 2 * I.wall - 0.03, 0.34).translate(-cw / 2 + 0.004 + (k * (cw - 0.008)) / (n - 1), yc, I.z0 + 0.3));
  const zv = (T.volute[0] + T.volute[1]) / 2;
  const neck = sweepPipe([v3(0, I.y1 - 0.004, zv), v3(0, T.y - T.voluteR + 0.03, zv)], 0.098, 0.085, 1, 24);
  return { casing, core: merge(plates), neck };
}

/** The governor: a hydraulic speed regulator in a box of its own, driven from the gear train. */
export function governorGeometry(): { body: THREE.BufferGeometry; links: THREE.BufferGeometry } {
  const G = L.GOVERNOR;
  // its drive ends a hair inside the box, not level with the cover it comes through
  const body = merge([box(G.w, G.h, G.d).translate(G.x, G.y, G.z), cylinder(0.05, 0.07, 'y', 20).translate(G.x, G.y + G.h / 2 + 0.035, G.z), cylinder(0.04, 0.051, 'z', 16).translate(G.x, G.y - 0.06, G.z - G.d / 2 - 0.0245)]);
  // the linkage from the governor's output arm to the two rack shafts
  const out = v3(G.x - G.w / 2 - 0.02, G.y + 0.08, G.z);
  const links: THREE.BufferGeometry[] = [rodBetween(v3(G.x - G.w / 2, out.y, out.z), out, 0.009, 8)];
  for (const b of [0, 1]) {
    const end = L.bankPoint(b, L.RACK.x, L.RACK.y, BANK_Z.z1 + 0.05);
    links.push(sweepRod([out, v3(out.x * 0.6 + end.x * 0.4, Math.max(out.y, end.y) + 0.06, out.z), v3(end.x, end.y, out.z - 0.02), end], 0.007, 24, 8));
  }
  return { body, links: merge(links) };
}

/** The centrifugal water pump at the free end. */
export function waterPumpGeometry(): THREE.BufferGeometry {
  const W = L.WATER_PUMP;
  return latheZ([
    [W.z0 + 0.0003, 0],
    [W.z0 + 0.0003, 0.06],
    [W.z0 + 0.03, 0.06],
    [W.z0 + 0.03, W.r],
    [W.z1 - 0.03, W.r],
    [W.z1 - 0.01, 0.075],
    [W.z1 + 0.06, 0.07],
    [W.z1 + 0.06, 0],
  ]).translate(W.x, W.y, 0);
}

export function oilPumpGeometry(): THREE.BufferGeometry {
  const O = L.OIL_PUMP;
  return merge([box(0.2, 0.15, O.z1 - O.z0 - 0.0006).translate(O.x, O.y, (O.z0 + O.z1) / 2), cylinder(0.05, 0.04, 'z', 18).translate(O.x - 0.045, O.y, O.z1 + 0.02), cylinder(0.05, 0.04, 'z', 18).translate(O.x + 0.045, O.y, O.z1 + 0.02)]);
}

/** Suction pipe from the strainer in the sump up to the oil pump. */
export function oilSuctionPath(): THREE.Vector3[] {
  const O = L.OIL_PUMP;
  return [v3(O.x - 0.1, L.PAN.floor + 0.07, 0.9), v3(O.x - 0.06, L.PAN.floor + 0.07, L.PAN.z1 - 0.12), v3(O.x, L.PAN.floor + 0.12, L.PAN.z1 + 0.05), v3(O.x, O.y - 0.16, O.z1 - 0.06), v3(O.x, O.y - 0.07, O.z1 - 0.07)];
}

export function oilSuctionGeometry(): { pipe: THREE.BufferGeometry; strainer: THREE.BufferGeometry } {
  const p = oilSuctionPath();
  return { pipe: sweepRod(p, 0.03, 30, 12), strainer: box(0.26, 0.05, 0.3).translate(p[0].x, L.PAN.floor + 0.055, p[0].z - 0.1) };
}

/** The main oil gallery along the inside of the frame, with a drilling to each main bearing. */
export function oilGalleryGeometry(): THREE.BufferGeometry {
  const G = L.OIL_GALLERY;
  const parts = [rodBetween(v3(G.x, G.y, -1.28), v3(G.x, G.y, 1.3), G.r, 12)];
  for (const z of L.MAIN_Z) parts.push(rodBetween(v3(G.x, G.y, z + 0.03), v3(0.105, -0.085, z + 0.03), 0.009, 8));
  return merge(parts);
}

/** Every cylinder's fixed parts that are the same twelve times over, placed along both banks. */
export function perCylinder(make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  const g = make();
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < N_CYL; i++) parts.push(L.inCylinder(g, i));
  return merge(parts);
}

export { BANK, CYL_Z };
