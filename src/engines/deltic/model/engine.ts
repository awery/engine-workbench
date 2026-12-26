import * as THREE from 'three';
import { box, circleHole, cylinder, extrude, merge, rodBetween, subtract, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { DEG } from '../../../core/mathx';
import { CRANK_POS, EXHAUST, INLET, ROW_Z } from '../params';
import * as L from './layout';
import { bent, block, latheX, latheY, latheZ, pipeAlong, plateZ, polygon, studs } from './solids';

/**
 * The engine itself, as far as it stands still. A bank is built once, in its
 * own frame, and set three times; the crankcases are drawn round a crankshaft
 * with the middle of the triangle toward +X. True metres.
 */

/** Two solids that touch are kept this far apart, so that a cut through both does not show their faces fighting. */
const HAIR = 0.0004;

// ───────────────────────────── cylinder blocks and liners ─────────────────────────────

/** What is bored out of a block for one cylinder: seats for the liner, and round it the exhaust belt, the water jacket and the air belt. */
function boreGeometry(): THREE.BufferGeometry {
  const B = L.BELT;
  const seat = L.LINER.collar + HAIR;
  const r = L.LINER.r + HAIR;
  const e = L.BLOCK.half + 0.002;
  return latheX(
    [
      [-e, 0],
      [-e, r],
      [B.exhaust[0], r],
      [B.exhaust[0], B.r],
      [B.exhaust[1], B.r],
      [B.exhaust[1], seat],
      [B.water[0], seat],
      [B.water[0], B.waterR],
      [B.water[1], B.waterR],
      [B.water[1], seat],
      [B.air[0], seat],
      [B.air[0], B.r],
      [B.air[1], B.r],
      [B.air[1], r],
      [e, r],
      [e, 0],
    ],
    36,
  );
}

/** The block of one bank: a single casting of light metal for six cylinders. */
function bankBlock(): THREE.BufferGeometry {
  const K = L.BLOCK;
  const B = L.BELT;
  const slab = box(2 * K.half, 2 * K.y, 2 * K.z);
  const bore = boreGeometry();
  // one cylinder's hollows at a time: they do not touch each other, but those of one cylinder overlap
  const first: THREE.BufferGeometry[] = [];
  const second: THREE.BufferGeometry[] = [];
  const { fork, blade } = L.NOTCH;
  for (const z of ROW_Z) {
    first.push(bore.clone().translate(0, 0, z));
    // out through the outer wall to the manifold, in through the inner wall from the air trunk
    second.push(block(B.exhaust[0] + 0.006, B.exhaust[1] - 0.006, K.y - 0.032, K.y + 0.01, z - 0.058, z + 0.058));
    second.push(block(B.air[0] + 0.004, B.air[1] - 0.004, -K.y - 0.01, -K.y + 0.032, z - 0.058, z + 0.058));
    second.push(cylinder(L.INJECTOR.r + HAIR, 0.05, 'y', 16).translate(0, K.y, z));
    // room for the rods
    second.push(block(-K.half - 0.003, -K.half + fork.block, -fork.r, fork.r, z - fork.half, z + fork.half));
    second.push(block(K.half - blade.block, K.half + 0.003, -blade.r, blade.r, z - blade.half, z + blade.half));
  }
  return subtract(slab, merge(first), merge(second));
}

let builtBlock: THREE.BufferGeometry | null = null;
/** The three blocks. */
export function blocksGeometry(): THREE.BufferGeometry {
  builtBlock ??= bankBlock();
  return merge(L.everyBank(builtBlock));
}

/** A liner: a long tube of steel, open at both ends, with nine exhaust ports near one of them and fourteen inlet ports near the other, and notches at the ends where the rods swing. */
export function linerGeometry(): THREE.BufferGeometry {
  const N = L.LINER;
  const B = L.BELT;
  const tube = latheX(
    [
      [-N.half, L.RB],
      [N.half, L.RB],
      [N.half, N.r],
      [B.air[0], N.r],
      [B.air[0], N.collar],
      [B.water[1], N.collar],
      [B.water[1], N.r],
      [B.water[0], N.r],
      [B.water[0], N.collar],
      [B.exhaust[1], N.collar],
      [B.exhaust[1], N.r],
      [-N.half, N.r],
    ],
    56,
  );
  const holes: THREE.BufferGeometry[] = [];
  const ring = (p: { count: number; share: number }, [x0, x1]: [number, number], slant: number) => {
    const width = (p.share * 2 * Math.PI * L.RB) / p.count;
    for (let k = 0; k < p.count; k++) {
      holes.push(
        box(x1 - x0, 0.034, width)
          .rotateX(slant)
          .translate((x0 + x1) / 2, (L.RB + N.r) / 2, 0)
          .rotateX(((k + 0.5) / p.count) * 2 * Math.PI),
      );
    }
  };
  ring(EXHAUST, L.PORTS.exhaust, 0);
  // the inlet ports are cut aslant, so that the air goes in swirling
  ring(INLET, L.PORTS.inlet, 32 * DEG);
  holes.push(cylinder(N.hole, 0.03, 'y', 14).translate(0, L.RB + 0.005, 0));
  const { fork, blade } = L.NOTCH;
  const wide = N.r + 0.01;
  holes.push(block(-N.half - 0.003, -N.half + fork.liner, -wide, wide, -fork.half, fork.half));
  holes.push(block(N.half - blade.liner, N.half + 0.003, -wide, wide, -blade.half, blade.half));
  return subtract(tube, merge(holes));
}

/** The water round the hot middle of every liner. */
export function coolantGeometry(): THREE.BufferGeometry {
  const B = L.BELT;
  const g = latheX(
    [
      [B.water[0] + HAIR, L.LINER.r + HAIR],
      [B.water[0] + HAIR, B.waterR - HAIR],
      [B.water[1] - HAIR, B.waterR - HAIR],
      [B.water[1] - HAIR, L.LINER.r + HAIR],
    ],
    32,
  );
  return merge(L.everyCylinder(g));
}

// ───────────────────────────── crankcases ─────────────────────────────

/** A point of a crankcase's outline: `f` from the crankshaft toward the bank on that side (+1 or -1) of the bisector, `t` across it, outward positive. */
function corner(side: number, f: number, t: number): [number, number] {
  const a = side * 30 * DEG;
  const n = side * 120 * DEG;
  return [f * Math.cos(a) + t * Math.cos(n), f * Math.sin(a) + t * Math.sin(n)];
}
const FACE = L.CASE.face - HAIR;
const LIP = 0.1;
const FLANGE = 0.014;

/** The thin wall in the inner corner, between the ends of two blocks. */
function innerCorner(): THREE.Shape {
  const m = FACE / Math.cos(30 * DEG);
  return polygon([corner(1, FACE, -LIP), corner(1, FACE - FLANGE, -LIP), [m - FLANGE / Math.cos(30 * DEG), 0], corner(-1, FACE - FLANGE, -LIP), corner(-1, FACE, -LIP), [m, 0]]);
}

const polar = ([x, y]: [number, number]): number => Math.atan2(y, x);

/** The wall of an upper crankcase: an arc from one bank round to the other, with a flange at either end. */
function upperWall(): THREE.Shape {
  const C = L.CASE;
  const ri = L.CASE_R - C.wall;
  const tIn = Math.sqrt(ri * ri - (FACE - FLANGE) ** 2);
  const s = new THREE.Shape();
  const p = corner(1, FACE, LIP);
  s.moveTo(p[0], p[1]);
  const outer = corner(1, FACE, C.half);
  s.lineTo(outer[0], outer[1]);
  s.absarc(0, 0, Math.hypot(...outer), polar(outer), 2 * Math.PI - polar(outer), false);
  for (const q of [corner(-1, FACE, LIP), corner(-1, FACE - FLANGE, LIP)]) s.lineTo(q[0], q[1]);
  const inner = corner(1, FACE - FLANGE, tIn);
  s.absarc(0, 0, ri, 2 * Math.PI - polar(inner), polar(inner), true);
  const last = corner(1, FACE - FLANGE, LIP);
  s.lineTo(last[0], last[1]);
  s.closePath();
  return s;
}

/** The wall of the lower crankcase, drawn in the engine's frame: it runs down into the sump. */
function lowerWall(): THREE.Shape {
  const [, cy] = CRANK_POS[2];
  const C = L.CASE;
  const S = L.SUMP;
  // the frame of the corner turned upright: the bisector points up
  const up = ([x, y]: [number, number]): [number, number] => [-y, cy + x];
  const R = L.CASE_R;
  const ri = R - C.wall;
  const tIn = Math.sqrt(ri * ri - (FACE - FLANGE) ** 2);
  const side = (s: number): [number, number][] => {
    const a0 = polar(corner(1, FACE, C.half));
    const arc: [number, number][] = [];
    for (let k = 0; k <= 5; k++) arc.push([R * Math.cos(s * (a0 + ((90 * DEG - a0) * k) / 5)), R * Math.sin(s * (a0 + ((90 * DEG - a0) * k) / 5))]);
    const outer = [corner(s, FACE, LIP), corner(s, FACE, C.half), ...arc.slice(1)].map(up);
    const x = s * R;
    return [...outer, [-x, -0.95], [-s * S.half, S.y0]] as [number, number][];
  };
  const inside = (s: number): [number, number][] => {
    const a0 = polar(corner(1, FACE - FLANGE, tIn));
    const arc: [number, number][] = [];
    for (let k = 0; k <= 5; k++) arc.push([ri * Math.cos(s * (a0 + ((90 * DEG - a0) * k) / 5)), ri * Math.sin(s * (a0 + ((90 * DEG - a0) * k) / 5))]);
    const inner = [corner(s, FACE - FLANGE, LIP), ...arc].map(up);
    return [...inner, [-s * ri, -0.955], [-s * (S.half - 0.008), S.y0 + S.wall]] as [number, number][];
  };
  return polygon([...side(1), ...side(-1).reverse(), ...inside(-1), ...inside(1).reverse()]);
}

/** The three crankcases with the sump under the lowest. */
export function crankcaseGeometry(): { upper: THREE.BufferGeometry; lower: THREE.BufferGeometry } {
  const z = L.CASE.z;
  const at = (g: THREE.BufferGeometry, k: number) =>
    g
      .clone()
      .rotateZ(L.inward(k))
      .translate(CRANK_POS[k][0], CRANK_POS[k][1], 0);
  const wall = plateZ(upperWall(), -z, z, 0, 40);
  const inner = plateZ(innerCorner(), -z, z);
  // the ends of the sump, below the round end walls
  const S = L.SUMP;
  const ri = L.CASE_R - L.CASE.wall - 0.002;
  const [, cy] = CRANK_POS[2];
  const end = (z0: number) => {
    const s = polygon([
      [-ri, cy - 0.06],
      [-ri, -0.955],
      [-(S.half - 0.01), S.y0 + S.wall + HAIR],
      [S.half - 0.01, S.y0 + S.wall + HAIR],
      [ri, -0.955],
      [ri, cy - 0.06],
    ]);
    return plateZ(s, z0, z0 + 0.012);
  };
  const upper = merge([at(wall, 0), at(inner, 0), at(wall, 1), at(inner, 1)]);
  const lower = merge([plateZ(lowerWall(), -z, z), at(inner, 2), end(z - 0.0525), end(-z + 0.0405)]);
  return { upper, lower };
}

/** Seven walls across each crankcase, each with a main bearing in it; the outermost two close the ends. */
export function bulkheadGeometry(): THREE.BufferGeometry {
  const ri = L.CASE_R - L.CASE.wall - HAIR;
  const f = FACE - 0.001;
  const f1 = FACE - FLANGE - HAIR;
  const lip = LIP - HAIR;
  const s = new THREE.Shape();
  const move = (p: [number, number], k: number) => (k ? s.lineTo(p[0], p[1]) : s.moveTo(p[0], p[1]));
  move(corner(1, f, -lip), 0);
  move(corner(1, f, lip), 1);
  move(corner(1, f1, lip), 1);
  const t = Math.sqrt(ri * ri - f1 * f1);
  const a = polar(corner(1, f1, t));
  s.absarc(0, 0, ri, a, 2 * Math.PI - a, false);
  move(corner(-1, f1, lip), 1);
  move(corner(-1, f, lip), 1);
  move(corner(-1, f, -lip), 1);
  move(corner(-1, f1 - 0.001, -lip), 1);
  move([(FACE - FLANGE - 0.001) / Math.cos(30 * DEG), 0], 1);
  move(corner(1, f1 - 0.001, -lip), 1);
  s.closePath();
  s.holes.push(circleHole(0, 0, L.MAIN.shell + HAIR));
  const one = extrude(s, L.BULKHEAD, 0, 28).translate(0, 0, -L.BULKHEAD / 2);
  return merge(L.MAIN_Z.flatMap((z) => L.everyCrank(one).map((g) => g.translate(0, 0, z))));
}

/** The shells of the twenty-one main bearings. */
export function mainBearingGeometry(): THREE.BufferGeometry {
  const M = L.MAIN;
  const h = M.length / 2;
  const shell = latheZ(
    [
      [-h, M.r + 0.0003],
      [-h, M.shell],
      [h, M.shell],
      [h, M.r + 0.0003],
    ],
    32,
  );
  return merge(L.MAIN_Z.flatMap((z) => CRANK_POS.map(([x, y]) => shell.clone().translate(x, y, z))));
}

/** The nuts of the through bolts that hold crankcases and blocks together, and the caps on the ends of the upper crankshafts. */
export function boltsGeometry(): THREE.BufferGeometry {
  const at: THREE.Vector3[] = [];
  const n = 13;
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < n; k++) at.push(v3(0, 0, (k / (n - 1) - 0.5) * 2 * (L.CASE.z - 0.05)));
  const nut = studs(at, 0.011, 0.016, 'x', 6);
  for (let crank = 0; crank < 3; crank++) {
    for (const s of [1, -1]) {
      // on the back of the flange, just outside the wall
      const [x, y] = corner(s, FACE - 0.004, L.CASE.half + 0.007);
      const g = nut
        .clone()
        .rotateZ(s * 30 * DEG + Math.PI)
        .translate(x, y, 0)
        .rotateZ(L.inward(crank))
        .translate(CRANK_POS[crank][0], CRANK_POS[crank][1], 0);
      parts.push(g);
    }
  }
  for (const k of [0, 1]) {
    parts.push(
      latheZ(
        [
          [L.CASE.z + HAIR, 0],
          [L.CASE.z + HAIR, 0.095],
          [L.CASE.z + 0.02, 0.09],
          [L.CASE.z + 0.026, 0.05],
          [L.CASE.z + 0.026, 0],
        ],
        28,
      ).translate(CRANK_POS[k][0], CRANK_POS[k][1], 0),
    );
  }
  return merge(parts);
}

/** The case round the phasing gears: a flat triangular box across the drive end. */
export function gearCaseGeometry(): THREE.BufferGeometry {
  const G = L.GEARCASE;
  const outline = (r: number): THREE.Shape => {
    const s = new THREE.Shape();
    const [ab, bc, ca] = CRANK_POS;
    s.absarc(ca[0], ca[1], r, 210 * DEG, 330 * DEG, false);
    s.absarc(bc[0], bc[1], r, -30 * DEG, 90 * DEG, false);
    s.absarc(ab[0], ab[1], r, 90 * DEG, 210 * DEG, false);
    s.closePath();
    return s;
  };
  const wall = outline(G.r);
  wall.holes.push(new THREE.Path(outline(G.r - G.wall).getPoints(20).reverse()));
  const front = outline(G.r);
  for (const [x, y] of CRANK_POS) front.holes.push(circleHole(x, y, 0.0375));
  for (const p of L.BLOWER_SHAFT.at) front.holes.push(circleHole(p.x, p.y, L.BLOWER_SHAFT.tube + HAIR));
  for (let bank = 0; bank < 3; bank++) {
    const p = L.bankPoint(bank, L.CAM.x, L.CAM.y);
    front.holes.push(circleHole(p.x, p.y, L.CAM.shaftR + 0.001));
  }
  const back = outline(G.r);
  back.holes.push(circleHole(0, 0, L.COUPLING.shaftR + 0.001));
  back.holes.push(circleHole(CRANK_POS[0][0], CRANK_POS[0][1], 0.0255));
  return merge([
    plateZ(wall, G.z0 + G.wall + HAIR, G.z1 - G.wall - HAIR, 0, 20),
    plateZ(front, G.z1 - G.wall, G.z1, 0, 20),
    plateZ(back, G.z0, G.z0 + G.wall, 0, 20),
  ]);
}

// ───────────────────────────── air: trunks and blower ─────────────────────────────

/** The air trunk along the inner side of every bank, open toward the block, and the pipe that feeds it from the blower. */
export function trunkGeometry(): THREE.BufferGeometry {
  const T = L.TRUNK;
  const w = T.wall;
  const channel = polygon([
    [T.x0, T.y1],
    [T.x0, T.y0],
    [T.x1, T.y0],
    [T.x1, T.y1],
    [T.x1 - w, T.y1],
    [T.x1 - w, T.y0 + w],
    [T.x0 + w, T.y0 + w],
    [T.x0 + w, T.y1],
  ]);
  const lid = polygon([
    [T.x0, T.y1],
    [T.x0, T.y0],
    [T.x1, T.y0],
    [T.x1, T.y1],
  ]);
  const xc = (T.x0 + T.x1) / 2;
  const yc = (T.y0 + T.y1) / 2;
  const front = polygon([
    [T.x0, T.y1],
    [T.x0, T.y0],
    [T.x1, T.y0],
    [T.x1, T.y1],
  ]);
  front.holes.push(circleHole(xc, yc, DELIVERY.inner));
  const one = merge([plateZ(channel, T.z0 + w + HAIR, T.z1 - w - HAIR), plateZ(lid, T.z0, T.z0 + w), plateZ(front, T.z1 - w, T.z1, 0, 24)]);
  return merge(L.everyBank(one));
}

const DELIVERY = { outer: 0.04, inner: 0.034 };
export function deliveryGeometry(): THREE.BufferGeometry {
  return merge([0, 1, 2].map((bank) => sweepPipe(L.deliveryPath(bank), DELIVERY.outer, DELIVERY.inner, 26, 24)));
}

/** The blower: the casing round its wheel with the scroll that gathers the air, the ring of screens behind it, the gearbox, and the filter in front. */
export function blowerGeometry(): { casing: THREE.BufferGeometry; screen: THREE.BufferGeometry; gearbox: THREE.BufferGeometry; filter: THREE.BufferGeometry; ends: THREE.BufferGeometry } {
  const B = L.BLOWER;
  const zc = (B.z0 + B.z1) / 2;
  const arc = (r: number, from: number, to: number, n = 18): [number, number][] =>
    Array.from({ length: n + 1 }, (_, k) => {
      // angle from the direction toward the axis, so that the throat lies at zero
      const a = from + ((to - from) * k) / n;
      return [zc + r * Math.sin(a), B.scrollR - r * Math.cos(a)];
    });
  const ro = B.scroll;
  const ri = B.scroll - 0.008;
  const front = B.filter[0] - 0.02;
  const back = B.back[1] - 0.025;
  const profile: [number, number][] = [
    [front, B.eye + 0.007],
    [front, B.eye + 0.02],
    [zc + 0.09, B.eye + 0.02],
    [zc + 0.062, 0.21],
    ...arc(ro, 0.85, 2 * Math.PI - 0.85, 30),
    [zc - 0.062, 0.21],
    [zc - 0.09, B.eye + 0.02],
    [back + 0.008, B.eye + 0.02],
    [back + 0.008, B.backR + 0.006],
    [back, B.backR + 0.006],
    [back, B.eye + 0.007],
    [zc - 0.075, B.eye + 0.007],
    [zc - 0.024, B.r + 0.004],
    ...arc(ri, 2 * Math.PI - 0.36, 0.36, 30),
    [zc + 0.024, B.r + 0.004],
    [zc + 0.075, B.eye + 0.007],
  ];
  const holes = [0, 1, 2].map((bank) => {
    const p = L.deliveryPath(bank)[0];
    return cylinder(DELIVERY.inner, 0.09, 'z', 24).translate(p.x, p.y, zc - 0.055);
  });
  const casing = subtract(latheZ(profile, 64), merge(holes));

  const bars: THREE.BufferGeometry[] = [];
  const z0 = B.back[0] + 0.0083;
  const z1 = back - 0.0003;
  for (let k = 0; k < 44; k++) bars.push(box(0.004, 0.012, z1 - z0).translate(0, B.backR, (z0 + z1) / 2).rotateZ((k / 44) * 2 * Math.PI));
  bars.push(
    latheZ(
      [
        [B.back[0], 0.0186],
        [B.back[0], B.backR + 0.006],
        [B.back[0] + 0.008, B.backR + 0.006],
        [B.back[0] + 0.008, 0.0186],
      ],
      40,
    ),
  );

  // an arm to either side, where the two thin shafts come in from the drive end
  const lobe = (r: number, R: number): THREE.Shape => {
    const s = new THREE.Shape();
    const q = L.BLOWER_SHAFT.at[1];
    const a = Math.atan2(q.y, q.x);
    s.absarc(0, 0, R, 180 * DEG - a + 65 * DEG, 360 * DEG + a - 65 * DEG, false);
    s.absarc(q.x, q.y, r, a - 90 * DEG, a + 90 * DEG, false);
    s.lineTo(0, R + 0.012);
    s.absarc(-q.x, q.y, r, 90 * DEG - a, 270 * DEG - a, false);
    s.closePath();
    return s;
  };
  const [g0, g1] = B.gearbox;
  const ring = lobe(0.036, 0.085);
  ring.holes.push(new THREE.Path(lobe(0.029, 0.077).getPoints(16).reverse()));
  const plate = (behind: boolean): THREE.Shape => {
    const s = lobe(0.036, 0.085);
    if (behind) for (const p of L.BLOWER_SHAFT.at) s.holes.push(circleHole(p.x, p.y, L.BLOWER_SHAFT.r + 0.001));
    else s.holes.push(circleHole(0, 0, 0.0185));
    return s;
  };
  const gearbox = merge([plateZ(ring, g0 + 0.007 + HAIR, g1 - 0.007 - HAIR, 0, 16), plateZ(plate(true), g0, g0 + 0.007, 0, 16), plateZ(plate(false), g1 - 0.007, g1, 0, 16)]);

  const [f0, f1] = B.filter;
  const filter = latheZ(
    [
      [f0 + HAIR, B.filterR - 0.055],
      [f0 + HAIR, B.filterR],
      [f1 - 0.02, B.filterR],
      [f1 - 0.02, B.filterR - 0.055],
    ],
    56,
  );
  const ends = merge([
    latheZ(
      [
        [f0 - 0.02 + HAIR, B.eye + 0.005],
        [f0 - 0.02 + HAIR, B.eye + 0.024],
        [f0 - 0.008, B.filterR + 0.006],
        [f0, B.filterR + 0.006],
        [f0, B.eye + 0.005],
      ],
      56,
    ),
    latheZ(
      [
        [f1 - 0.02 + HAIR, 0],
        [f1 - 0.02 + HAIR, B.filterR + 0.006],
        [f1, B.filterR + 0.006],
        [f1, 0],
      ],
      56,
    ),
  ]);
  return { casing, screen: merge(bars), gearbox, filter, ends };
}

/** The tubes round the two thin shafts, from the phasing gears to the blower. */
export function shaftTubeGeometry(): THREE.BufferGeometry {
  const S = L.BLOWER_SHAFT;
  const tube = latheZ(
    [
      [L.GEARCASE.z1 - 0.01, S.tube - 0.004],
      [L.GEARCASE.z1 - 0.01, S.tube],
      [L.BLOWER.gearbox[0] - HAIR, S.tube],
      [L.BLOWER.gearbox[0] - HAIR, S.tube - 0.004],
    ],
    20,
  );
  return merge(S.at.map((p) => tube.clone().translate(p.x, p.y, 0)));
}

// ───────────────────────────── exhaust ─────────────────────────────

const manifoldX = (L.MANIFOLD.x0 + L.MANIFOLD.x1) / 2;

/** The exhaust manifold along the outer side of each bank, open toward the block. */
export function manifoldGeometry(): THREE.BufferGeometry {
  const M = L.MANIFOLD;
  const w = M.wall;
  const channel = polygon([
    [M.x0, M.y0],
    [M.x0 + w, M.y0],
    [M.x0 + w, M.y1 - 0.028],
    [M.x0 + 0.03, M.y1 - w],
    [M.x1 - 0.03, M.y1 - w],
    [M.x1 - w, M.y1 - 0.028],
    [M.x1 - w, M.y0],
    [M.x1, M.y0],
    [M.x1, M.y1 - 0.024],
    [M.x1 - 0.024, M.y1],
    [M.x0 + 0.024, M.y1],
    [M.x0, M.y1 - 0.024],
  ]);
  const lid = polygon([
    [M.x0, M.y0],
    [M.x1, M.y0],
    [M.x1, M.y1 - 0.024],
    [M.x1 - 0.024, M.y1],
    [M.x0 + 0.024, M.y1],
    [M.x0, M.y1 - 0.024],
  ]);
  const ends = [plateZ(lid, -M.z, -M.z + w), plateZ(lid, M.z - w, M.z)];
  const walls = plateZ(channel, -M.z + w + HAIR, M.z - w - HAIR);
  const hole = (z: number) => cylinder(L.PIPE.r - L.PIPE.wall, 0.06, 'y', 28).translate(manifoldX, M.y1, z);
  const parts: THREE.BufferGeometry[] = [];
  for (let bank = 0; bank < 3; bank++) {
    const at = bank === 1 ? L.RISER_Z : [L.LONG_PIPE_Z[bank]];
    parts.push(merge([subtract(walls, merge(at.map(hole))), ...ends]).applyMatrix4(L.bankMatrix(bank)));
  }
  return merge(parts);
}

/** The pipes from the manifolds up to the collector drum: three short ones from the upper bank, one long one from each of the others. */
export function exhaustPipeGeometry(): THREE.BufferGeometry {
  const P = L.PIPE;
  const parts: THREE.BufferGeometry[] = [];
  const flange = (at: THREE.Vector3, dir: THREE.Vector3) =>
    latheX(
      [
        [0.0005, P.r + HAIR],
        [0.0005, P.r + 0.02],
        [0.012, P.r + 0.02],
        [0.012, P.r + HAIR],
      ],
      28,
    )
      .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(1, 0, 0), dir))
      .translate(at.x, at.y, at.z);
  for (const z of L.RISER_Z) {
    const from = L.bankPoint(1, manifoldX, L.MANIFOLD.y1 + 0.0005, z);
    // leaning in under the drum
    parts.push(sweepPipe([from, v3(from.x, from.y + 0.05, z), v3(-0.07, L.DRUM.y - L.DRUM.r + 0.0, z), v3(-0.05, L.DRUM.y - L.DRUM.r + 0.022, z)], P.r, P.r - P.wall, 14, 28));
    parts.push(flange(from, v3(0, 1, 0)));
  }
  for (const bank of [0, 2]) {
    const path = L.exhaustPipePath(bank);
    path[0] = L.bankPoint(bank, manifoldX, L.MANIFOLD.y1 + 0.0005, L.LONG_PIPE_Z[bank]);
    parts.push(sweepPipe(path, P.r, P.r - P.wall, 60, 28));
    parts.push(flange(path[0], L.bankDir(bank, 0, 1)));
  }
  return merge(parts);
}

/** The collector drum over the engine, where the exhaust of all eighteen cylinders comes together, and its drains. */
export function drumGeometry(): THREE.BufferGeometry {
  const D = L.DRUM;
  const shell = latheZ(
    [
      [-D.z, 0],
      [-D.z, D.r - 0.03],
      [-D.z + 0.03, D.r],
      [D.z - 0.03, D.r],
      [D.z, D.r - 0.03],
      [D.z, 0],
      [D.z - D.wall, 0],
      [D.z - D.wall, D.r - 0.033],
      [D.z - 0.033, D.r - D.wall],
      [-D.z + 0.033, D.r - D.wall],
      [-D.z + D.wall, D.r - 0.033],
      [-D.z + D.wall, 0],
    ],
    48,
  ).translate(0, D.y, 0);
  const inner = L.PIPE.r - L.PIPE.wall;
  const holes: THREE.BufferGeometry[] = L.RISER_Z.map((z) => cylinder(inner, 0.07, 'y', 24).translate(-0.05, D.y - D.r + 0.01, z));
  for (const bank of [0, 2]) holes.push(cylinder(inner, 0.06, 'x', 24).translate((bank === 0 ? -1 : 1) * (D.r - 0.004), D.y, L.LONG_PIPE_Z[bank]));
  holes.push(cylinder(L.STACK.r - L.STACK.wall, 0.12, 'y', 32).translate(0, D.y + D.r - 0.02, L.STACK.z));
  return subtract(shell, merge(holes));
}

/** The drain pipes at the lowest points of the drum, down the right side of the engine to a can on the floor. */
const DRAIN = { x: 0.93, over: 0.69, z: 0.53, can: 0.13 };
export const DRAIN_PATHS = [-1, 1].map((s) =>
  bent([v3(0.02, L.DRUM.y - L.DRUM.r - 0.001, s * DRAIN.z), v3(0.02, DRAIN.over, s * DRAIN.z), v3(DRAIN.x, DRAIN.over, s * DRAIN.z), v3(DRAIN.x, L.FLOOR + L.FLOOR_GAP + DRAIN.can + 0.01, s * DRAIN.z)], 0.1),
);
export const drainGeometry = (): THREE.BufferGeometry =>
  merge([
    ...DRAIN_PATHS.map((p) => pipeAlong(p, 0.009, 10)),
    ...[-1, 1].map((s) =>
      latheY(
        [
          [0, 0],
          [0, 0.07],
          [DRAIN.can, 0.07],
          [DRAIN.can, 0.064],
          [0.006, 0.064],
          [0.006, 0],
        ],
        24,
      ).translate(DRAIN.x, L.FLOOR + L.FLOOR_GAP, s * DRAIN.z),
    ),
  ]);

export function stackGeometry(): THREE.BufferGeometry {
  const S = L.STACK;
  const y0 = L.DRUM.y + Math.sqrt(L.DRUM.r ** 2 - S.r ** 2) - 0.006;
  return latheY(
    [
      [y0, S.r - S.wall],
      [y0, S.r],
      [S.top, S.r],
      [S.top, S.r + 0.012],
      [S.top + 0.02, S.r + 0.012],
      [S.top + 0.02, S.r - S.wall],
    ],
    40,
  ).translate(0, 0, S.z);
}

// ───────────────────────────── fuel injection ─────────────────────────────

/** The housings of the three camshafts, on the outer sides of the banks. */
export function camBoxGeometry(): THREE.BufferGeometry {
  const C = L.CAMBOX;
  const w = C.wall;
  const rect = (x0: number, x1: number, y0: number, y1: number) =>
    polygon([
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ]);
  const ring = rect(C.x0, C.x1, C.y0, C.y1);
  const hole = rect(C.x0 + w, C.x1 - w, C.y0 + w, C.y1 - w);
  ring.holes.push(new THREE.Path(hole.getPoints().reverse()));
  const holes = ROW_Z.map((z) => cylinder(0.0085, 0.05, 'y', 16).translate(L.CAM.x, C.y1, z));
  const tube = subtract(plateZ(ring, -C.z + w + HAIR, C.z - w - HAIR), merge(holes));
  const back = rect(C.x0, C.x1, C.y0, C.y1);
  back.holes.push(circleHole(L.CAM.x, L.CAM.y, L.CAM.shaftR + 0.001));
  const bearings: THREE.BufferGeometry[] = [];
  for (const z of L.MAIN_Z.slice(1, -1)) {
    const s = rect(C.x0 + w + HAIR, C.x1 - w - HAIR, C.y0 + w + HAIR, C.y1 - w - HAIR);
    s.holes.push(circleHole(L.CAM.x, L.CAM.y, L.CAM.baseR + L.CAM.lift + 0.0024));
    bearings.push(plateZ(s, z - 0.009, z + 0.009, 0, 20));
  }
  return merge(L.everyBank(merge([tube, plateZ(back, -C.z, -C.z + w), plateZ(rect(C.x0, C.x1, C.y0, C.y1), C.z - w, C.z), ...bearings])));
}

/** The eighteen injection pumps, standing on the camshaft housings. */
export function pumpsGeometry(): THREE.BufferGeometry {
  const P = L.PUMP;
  const y0 = L.CAMBOX.y1 + HAIR;
  const g = latheY(
    [
      [y0, 0.0068],
      [y0, P.r + 0.007],
      [y0 + 0.008, P.r + 0.007],
      [y0 + 0.008, P.r],
      [P.y1 - 0.016, P.r],
      [P.y1, 0.011],
      [P.y1, 0],
      [P.y1 - 0.02, 0],
      [P.y1 - 0.02, 0.0068],
    ],
    22,
  ).translate(L.CAM.x, 0, 0);
  return merge(L.everyCylinder(g));
}

/** The injectors, one through the outer wall in the middle of every cylinder. */
export function injectorGeometry(): THREE.BufferGeometry {
  const I = L.INJECTOR;
  const g = latheY(
    [
      [I.tip, 0],
      [I.tip, 0.0035],
      [L.LINER.r - 0.002, 0.0074],
      [0.0955, 0.0074],
      [0.0975, I.r],
      [I.y1 - 0.03, I.r],
      [I.y1 - 0.03, I.r + 0.006],
      [I.y1 - 0.016, I.r + 0.006],
      [I.y1 - 0.016, 0.007],
      [I.y1, 0.007],
      [I.y1, 0],
    ],
    20,
  );
  return merge(L.everyCylinder(g));
}

/** From a pump to its injector, in the cylinder's frame. */
export const FUEL_PIPE = [v3(L.CAM.x, L.PUMP.y1 - 0.004, 0), v3(L.CAM.x - 0.004, L.PUMP.y1 + 0.03, 0), v3(0.045, L.PUMP.y1 + 0.036, 0), v3(0.008, 0.25, 0), v3(0, L.INJECTOR.y1 - 0.003, 0)];
export const fuelPipeGeometry = (): THREE.BufferGeometry => merge(L.everyCylinder(sweepRod(FUEL_PIPE, 0.0042, 20, 6)));

/** The pipe along each bank that brings the fuel to its six pumps, in the bank's frame. */
export function fuelHeaderGeometry(): THREE.BufferGeometry {
  const H = L.HEADER;
  const parts: THREE.BufferGeometry[] = [cylinder(H.r, 2 * H.z, 'z', 12).translate(H.x, H.y, 0)];
  for (const z of ROW_Z) parts.push(rodBetween(v3(H.x, H.y, z), v3(L.CAM.x + L.PUMP.r - 0.003, H.y, z), 0.0055, 8));
  return merge(L.everyBank(merge(parts)));
}

/** The governor on the upper block, and the rods from it to the control rods of the three banks. */
export function governorGeometry(): { body: THREE.BufferGeometry; links: THREE.BufferGeometry } {
  const G = L.GOVERNOR;
  const top = G.y0 + G.h;
  const body = merge([
    block(G.x - G.w / 2, G.x + G.w / 2, G.y0, G.y0 + 0.11, G.z - G.d / 2, G.z + G.d / 2),
    cylinder(0.052, G.h - 0.11 - HAIR, 'y', 24).translate(G.x, G.y0 + 0.11 + HAIR + (G.h - 0.11) / 2, G.z),
    cylinder(0.03, 0.02, 'y', 18).translate(G.x, top + 0.0104, G.z),
  ]);
  const at = (bank: number) => L.bankPoint(bank, L.RACK.x, L.RACK.y, L.RACK.z + 0.02);
  const z = L.RACK.z + 0.022;
  const y = G.y0 + 0.07;
  const links = merge([
    sweepRod([v3(G.x - G.w / 2 + 0.01, y, z), at(1)], 0.006, 2, 8),
    sweepRod([v3(G.x + G.w / 2 - 0.01, y, z), v3(0.62, 0.63, z), v3(0.875, 0.4, z), v3(0.86, 0.02, z), at(2)], 0.006, 40, 8),
    sweepRod([at(1), v3(-0.35, 0.655, z), v3(-0.66, 0.62, z), v3(-0.875, 0.38, z), v3(-0.8, 0.05, z), at(0)], 0.006, 50, 8),
  ]);
  return { body, links };
}

// ───────────────────────────── oil and water at the free end ─────────────────────────────

/** Two oil pumps and the water pumps, on the end of the lower crankshaft. */
export function pumpClusterGeometry(): { oil: THREE.BufferGeometry; water: THREE.BufferGeometry } {
  const P = L.PUMPS;
  const [, y] = CRANK_POS[2];
  const oil = merge([
    latheZ(
      [
        [L.CASE.z + HAIR, 0.036],
        [L.CASE.z + HAIR, P.r + 0.02],
        [P.z0 + 0.008, P.r + 0.02],
        [P.z0 + 0.008, P.r],
        [P.z1, P.r],
        [P.z1, 0],
        [P.z0 + 0.04, 0],
        [P.z0 + 0.04, 0.036],
      ],
      32,
    ).translate(0, y, 0),
    ...[-1, 1].map((s) => cylinder(0.042, 0.13, 'z', 20).translate(s * 0.13, y - 0.07, P.z0 + 0.09)),
  ]);
  const W = P.water;
  const water = merge([
    latheZ(
      [
        [W.z0, 0],
        [W.z0, W.r],
        [W.z1 - 0.02, W.r],
        [W.z1, W.r - 0.025],
        [W.z1, 0.045],
        [W.z1 + 0.03, 0.045],
        [W.z1 + 0.03, 0],
      ],
      36,
    ).translate(0, y, 0),
  ]);
  return { oil, water };
}

/** The two feet of the engine on either side: plates from the lower crankcase out to the beams of the skid. */
export function feetGeometry(): THREE.BufferGeometry {
  const [, cy] = CRANK_POS[2];
  const R = L.CASE_R + 0.0006;
  const S = L.SKID;
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const shape = polygon(
      (
        [
          [R * Math.cos(20 * DEG), cy + R * Math.sin(20 * DEG)],
          [R, cy],
          [R, -0.935],
          [S.x - S.w / 2 + 0.01, S.top + 0.016],
          [S.x + S.w / 2 - 0.01, S.top + 0.016],
          [S.x + S.w / 2 - 0.01, S.top + 0.06],
          [R + 0.07, cy + 0.06],
        ] as [number, number][]
      ).map(([x, y]) => [s * x, y] as [number, number]),
    );
    for (const z of S.legs) for (const d of [-0.035, 0.035]) parts.push(plateZ(shape, z + d - 0.007, z + d + 0.007));
    for (const z of S.legs) parts.push(box(S.w - 0.01, 0.0155, 0.12).translate(s * S.x, S.top + 0.0004 + 0.00775, z));
  }
  return merge(parts);
}

/** The oil lying in the sump: a block one metre high, to be shrunk to its level. */
export const oilPoolGeometry = (): THREE.BufferGeometry => box(2 * L.OIL_POOL.half, 1, 2 * L.CASE.z - 0.11).translate(0, 0.5, 0);
