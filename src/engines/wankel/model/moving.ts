import * as THREE from 'three';
import { box, circleHole, cylinder, extrude, gear, merge, placed, rodBetween, sweepPipe, v3 } from '../../../core/geom';
import { DEG } from '../../../core/mathx';
import { ChainLoop, linkGeometry } from '../../shared/loop';
import { latheZ, polygon } from '../../shared/solids';
import { CORNER, ECC, FLANKS, FLANK_C, FLANK_R, type P2, RECESS, R_GEN, TIP, WIDTH, flankRadius } from '../params';
import { COVER, END, FOOT, ROTOR_Z } from './housings';

/**
 * What turns. The eccentric shaft and everything on it is drawn at shaft angle
 * zero, when the front journal points up and the rear one down. The rotors are
 * drawn about their own centre, z counted from the middle of their housing,
 * with their first corner up; `side` is the side their gear is on: 1 for the
 * front rotor, -1 for the rear one.
 */

/** The fixed gear, and the ring gear in the rotor with half as many teeth again. */
export const GEAR = { teeth: 34, ring: 51, r: 2 * ECC, ringR: 3 * ECC, z0: 0.0205, z1: 0.0385 };
const JOURNAL = 0.037;
const BEARING = 0.0415;
export const MAIN_R = 0.0215;

// ───────────────────────────── eccentric shaft ─────────────────────────────

export const PULLEY = { z: 0.213, w: 0.022, r: 0.068 };
export const FLYWHEEL = { z: -END - 0.031, r: 0.17, teeth: 126, w: 0.012 };
const NOSE = PULLEY.z + 0.016;

/** Shaft with its two round lobes, on which the rotors turn. */
export function shaftGeometry(): THREE.BufferGeometry {
  const lobe = (rotor: number, side: number) => {
    const z0 = -0.036 * side;
    const z1 = 0.0185 * side;
    const s = new THREE.Shape();
    s.absarc(0, 0, JOURNAL, 0, 2 * Math.PI, false);
    // bored hollow on its heavy side, to save weight and to lead oil into the rotor
    s.holes.push(circleHole(0, 0.0215, 0.0085));
    return extrude(s, Math.abs(z1 - z0), 0.0006, 48).translate(0, side * ECC, ROTOR_Z[rotor] + Math.min(z0, z1));
  };
  const main = latheZ(
    [
      [FLYWHEEL.z - 0.012, 0],
      [FLYWHEEL.z - 0.012, 0.019],
      [-END - 0.004, 0.019],
      [-END - 0.004, MAIN_R],
      [END + 0.004, MAIN_R],
      [END + 0.0045, 0.0195],
      [NOSE, 0.0195],
      [NOSE, 0],
    ],
    48,
  );
  return merge([main, lobe(0, 1), lobe(1, -1)]);
}

/** A half disc from z0 to z1, its heavy side toward `dir` (deg, clockwise from up). */
function weight(r: number, hub: number, bore: number, dir: number, half: number, z0: number, z1: number): THREE.BufferGeometry {
  const pts: P2[] = [];
  const n = 28;
  for (let i = 0; i <= n; i++) {
    const a = (dir - half + (2 * half * i) / n) * DEG;
    pts.push([r * Math.sin(a), r * Math.cos(a)]);
  }
  for (let i = 0; i <= n; i++) {
    const a = (dir + half + 12 + ((360 - 2 * half - 24) * i) / n) * DEG;
    pts.push([hub * Math.sin(a), hub * Math.cos(a)]);
  }
  const s = polygon(pts);
  s.holes.push(circleHole(0, 0, bore));
  return extrude(s, z1 - z0, 0.0008, 32).translate(0, 0, z0);
}

/**
 * The balance weight at the front, opposite the front lobe. The two rotors
 * balance each other as they circle, but not in the same plane: the pair would
 * rock the engine end over end, were it not for a weight at each end.
 */
export const frontWeightGeometry = (): THREE.BufferGeometry => weight(0.064, 0.03, 0.0196, 180, 78, END + 0.0062, END + 0.021);

/** The flywheel with the ring gear for the starter; its rim is heavier on the side opposite the rear lobe. */
export function flywheelGeometry(): THREE.BufferGeometry {
  const f = FLYWHEEL;
  const s = new THREE.Shape();
  s.absarc(0, 0, f.r - 0.006, 0, 2 * Math.PI, false);
  s.holes.push(circleHole(0, 0, 0.0191));
  // drilled lighter on one side: what is left is the rear balance weight
  for (const a of [-60, -36, -12, 12, 36, 60]) s.holes.push(circleHole(0.13 * Math.sin((180 + a) * DEG), 0.13 * Math.cos((180 + a) * DEG), 0.0125));
  const disc = extrude(s, 0.014, 0.001, 32).translate(0, 0, f.z - 0.009);
  const bolts = Array.from({ length: 6 }, (_, k) => placed(cylinder(0.006, 0.006, 'z', 6), [0.031 * Math.sin((k * Math.PI) / 3), 0.031 * Math.cos((k * Math.PI) / 3), f.z - 0.012]));
  return merge([disc, gear(f.teeth, f.r, f.w, f.r - 0.0065).translate(0, 0, f.z + 0.002), ...bolts]);
}

/** Pulley for the belt, with the timing marks on its rim. */
export function pulleyGeometry(): THREE.BufferGeometry {
  const p = PULLEY;
  const h = p.w / 2;
  const body = latheZ(
    [
      [p.z - h, 0.0198],
      [p.z - h, p.r + 0.002],
      [p.z - h + 0.002, p.r],
      [p.z + h - 0.002, p.r],
      [p.z + h, p.r + 0.002],
      [p.z + h, p.r - 0.008],
      [p.z + 0.002, p.r - 0.01],
      [p.z + 0.002, 0.032],
      [p.z + h, 0.03],
      [p.z + h, 0.0198],
    ],
    56,
  );
  const nut = placed(cylinder(0.017, 0.012, 'z', 6), [0, 0, NOSE + 0.004]);
  const mark = placed(box(0.003, 0.004, p.w), [0, p.r + 0.001, p.z]);
  return merge([body, nut, mark]);
}

// ───────────────────────────── the gears ─────────────────────────────

/** The fixed gear on its sleeve, bolted into an outer side housing; the shaft's main bearing sits inside it. It never turns. */
export function fixedGearGeometry(rotor: number): { gear: THREE.BufferGeometry; bearing: THREE.BufferGeometry } {
  const side = rotor === 0 ? 1 : -1;
  const zc = ROTOR_Z[rotor];
  const g = GEAR;
  const zg = zc + (side * (g.z0 + g.z1)) / 2;
  const teeth = gear(g.teeth, g.r, g.z1 - g.z0, 0.0245).translate(0, 0, zg);
  const at = (d: number) => zc + side * d;
  const ring = (d0: number, d1: number, r: number, inner = 0.0245) => sweepPipe([v3(0, 0, at(d0)), v3(0, 0, at(d1))], r, inner, 1, 48);
  const flange = END - Math.abs(zc);
  const sleeve = [ring(g.z1, flange + 0.0002, 0.036), ring(flange + 0.0002, flange + 0.005, 0.05)];
  return { gear: merge([teeth, ...sleeve]), bearing: ring(g.z0 + 0.001, flange + 0.004, 0.0244, MAIN_R + 0.0003) };
}

/** The ring gear in the rotor: its teeth point inward and roll round the fixed gear. */
export function ringGearGeometry(side: number): THREE.BufferGeometry {
  const g = GEAR;
  const m = (2 * g.ringR) / g.ring;
  const s = new THREE.Shape();
  s.absarc(0, 0, 0.0495, 0, 2 * Math.PI, false);
  const h = new THREE.Path();
  const step = (2 * Math.PI) / g.ring;
  const tip = g.ringR - 0.8 * m;
  const root = g.ringR + 1.05 * m;
  for (let i = 0; i < g.ring; i++) {
    // a tooth straight down, where the two gears touch at shaft angle zero: the fixed gear has a gap there
    const a = -Math.PI / 2 + i * step;
    const pts: [number, number][] = [
      [root, a - step * 0.3],
      [tip, a - step * 0.12],
      [tip, a + step * 0.12],
      [root, a + step * 0.3],
    ];
    pts.forEach(([r, b], k) => (i === 0 && k === 0 ? h.moveTo(r * Math.cos(b), r * Math.sin(b)) : h.lineTo(r * Math.cos(b), r * Math.sin(b))));
  }
  h.closePath();
  s.holes.push(h);
  return extrude(s, g.z1 - g.z0 - 0.0005, 0, 40).translate(0, 0, side > 0 ? g.z0 : -g.z1 + 0.0005);
}

// ───────────────────────────── rotor ─────────────────────────────

const HALF = WIDTH / 2 - 0.0005;
const SLOT = 0.00215;
const SLOT_FLOOR = 0.0935;

/** A point of the rotor: `r` out in direction `a` (rad, clockwise from the first corner), `l` to the side of it, further round. */
const at = (a: number, r: number, l = 0): P2 => [r * Math.sin(a) + l * Math.cos(a), r * Math.cos(a) - l * Math.sin(a)];

/** The rotor's outline with a slot at each corner for its seal; `recess` cuts the tub in each flank down to its floor. */
function outline(recess: boolean): THREE.Shape {
  const pts: P2[] = [];
  const n = 36;
  // where the slot meets the flank
  const edge = Math.asin(SLOT / CORNER);
  const lip = Math.atan2(RECESS.half, Math.sqrt(FLANK_R * FLANK_R - RECESS.half * RECESS.half) - FLANK_C);
  const foot = Math.atan2(RECESS.half, RECESS.floor);
  for (let k = 0; k < FLANKS; k++) {
    const corner = k * 120 * DEG;
    const mid = corner + 60 * DEG;
    pts.push(at(corner, SLOT_FLOOR, -SLOT), at(corner, SLOT_FLOOR, SLOT));
    const g0 = -60 * DEG + edge;
    const arc = (from: number, to: number, count: number) => {
      for (let i = 0; i <= count; i++) {
        const g = from + ((to - from) * i) / count;
        pts.push(at(mid + g, flankRadius(g)));
      }
    };
    if (!recess) arc(g0, -g0, n);
    else {
      arc(g0, -lip, 8);
      pts.push(at(mid - foot, Math.hypot(RECESS.half, RECESS.floor)), at(mid + foot, Math.hypot(RECESS.half, RECESS.floor)));
      arc(lip, -g0, 8);
    }
  }
  return polygon(pts);
}

/** The hollows in the rotor, three to a flank: the engine's oil is thrown about in them and carries off the heat. */
function hollows(): THREE.Path[] {
  const out: THREE.Path[] = [];
  const inner = 0.052;
  for (let k = 0; k < FLANKS; k++) {
    const mid = (60 + 120 * k) * DEG;
    for (const [a, b] of [
      [-50, -17],
      [-13, 13],
      [17, 50],
    ]) {
      const pts: P2[] = [];
      for (let i = 0; i <= 10; i++) {
        const g = (a + ((b - a) * i) / 10) * DEG;
        // the wall is as thick under the tub as it is beside it
        const wall = Math.min(flankRadius(g) - 0.0065, (RECESS.floor - 0.0055) / Math.cos(g) + (Math.abs(g) > 38 * DEG ? 1 : 0));
        pts.push(at(mid + g, wall));
      }
      for (let i = 10; i >= 0; i--) pts.push(at(mid + (a + ((b - a) * i) / 10) * DEG, inner));
      const h = new THREE.Path();
      pts.forEach(([x, y], i) => (i ? h.lineTo(x, y) : h.moveTo(x, y)));
      h.closePath();
      out.push(h);
    }
  }
  return out;
}

/** The rotor: cast iron, hollow, with a tub in each flank. */
export function rotorGeometry(side: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  /** a layer of it between two planes; the gear is on the side where z is positive */
  const layer = (z0: number, z1: number, recess: boolean, hole: number, hollow: boolean) => {
    const s = outline(recess);
    s.holes.push(circleHole(0, 0, hole));
    if (hollow) s.holes.push(...hollows());
    parts.push(extrude(s, z1 - z0, 0, 28).translate(0, 0, side > 0 ? z0 : -z1));
  };
  const hub = (z0: number, z1: number, r: number) => {
    const s = new THREE.Shape();
    s.absarc(0, 0, 0.0535, 0, 2 * Math.PI, false);
    s.holes.push(circleHole(0, 0, r));
    parts.push(extrude(s, z1 - z0, 0, 28).translate(0, 0, side > 0 ? z0 : -z1));
  };
  const w = RECESS.width / 2;
  const face = 0.033;
  layer(-HALF, -face, false, 0.0585, false);
  layer(-face, -w, false, BEARING, true);
  layer(-w, 0.0195, true, BEARING, true);
  layer(0.0195, w, true, 0.0496, true);
  layer(w, face, false, 0.0496, true);
  layer(face, HALF, false, 0.0585, false);
  hub(-HALF, -face, BEARING);
  hub(face, HALF, 0.0496);
  return merge(parts);
}

/** The bearing the rotor turns in on its lobe. */
export function rotorBearingGeometry(side: number): THREE.BufferGeometry {
  return sweepPipe([v3(0, 0, -0.0365 * side), v3(0, 0, 0.0192 * side)], BEARING - 0.0001, JOURNAL + 0.0002, 1, 48);
}

/** An apex seal: a blade of iron across the whole width, standing in its slot at corner `k`, with a rounded tip that runs along the housing. `cut` shortens a broken one. */
export function apexSealGeometry(k: number, cut = 1): THREE.BufferGeometry {
  const a = k * 120 * DEG;
  const pts: P2[] = [at(a, SLOT_FLOOR + 0.0012, -TIP), at(a, R_GEN, -TIP)];
  for (let i = 1; i < 10; i++) {
    const b = Math.PI - (Math.PI * i) / 10;
    pts.push(at(a, R_GEN + (TIP - 0.00005) * Math.sin(b), TIP * Math.cos(b)));
  }
  pts.push(at(a, R_GEN, TIP), at(a, SLOT_FLOOR + 0.0012, TIP));
  const len = 2 * (WIDTH / 2 - 0.0002);
  return extrude(polygon(pts), len * cut, 0, 4).translate(0, 0, -len / 2);
}

/** What seals the rotor's two faces against the side housings: a thin strip along each flank, a button at each corner, and two rings that keep the oil inside. */
export function sideSealsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const z0 = HALF - 0.0008;
  const z1 = WIDTH / 2 - 0.0002;
  for (const s of [1, -1]) {
    const put = (g: THREE.BufferGeometry) => parts.push(g.translate(0, 0, s > 0 ? z0 : -z1));
    for (let k = 0; k < FLANKS; k++) {
      const mid = (60 + 120 * k) * DEG;
      const pts: P2[] = [];
      const lim = 55.5;
      for (let i = 0; i <= 20; i++) {
        const g = (-lim + (2 * lim * i) / 20) * DEG;
        pts.push(at(mid + g, flankRadius(g) - 0.0045));
      }
      for (let i = 20; i >= 0; i--) {
        const g = (-lim + (2 * lim * i) / 20) * DEG;
        pts.push(at(mid + g, flankRadius(g) - 0.006));
      }
      put(extrude(polygon(pts), z1 - z0, 0, 4));
      const [x, y] = at(k * 120 * DEG, 0.0935);
      const button = new THREE.Shape();
      button.absarc(x, y, 0.0056, 0, 2 * Math.PI, false);
      put(extrude(button, z1 - z0, 0, 16));
    }
    for (const r of [0.0612, 0.0655]) {
      const ring = new THREE.Shape();
      ring.absarc(0, 0, r + 0.0013, 0, 2 * Math.PI, false);
      ring.holes.push(circleHole(0, 0, r));
      put(extrude(ring, z1 - z0, 0, 40));
    }
  }
  return merge(parts);
}

// ───────────────────────────── oil pump ─────────────────────────────

const PITCH = 0.008;
/** The oil pump, low in the front cover, and the chain that drives it off the shaft. */
export const OIL_PUMP = { x: -0.04, y: -0.092, z0: END + 0.0025, z1: END + 0.0195, r: 0.023, teeth: 24 };
const SPROCKET = { teeth: 20, r: (PITCH * 20) / (2 * Math.PI), pumpR: (PITCH * OIL_PUMP.teeth) / (2 * Math.PI) };
export const PUMP_CHAIN = (() => {
  const loop = new ChainLoop(
    [
      { x: 0, y: 0, r: SPROCKET.r },
      { x: OIL_PUMP.x, y: OIL_PUMP.y, r: SPROCKET.pumpR },
    ],
    PITCH,
  );
  return { z: END + 0.0285, width: 0.007, loop, r: SPROCKET.r, ratio: SPROCKET.teeth / OIL_PUMP.teeth };
})();
export const pumpLinkGeometry = (): THREE.BufferGeometry => linkGeometry(PUMP_CHAIN.loop, PUMP_CHAIN.width);

function sprocket(teeth: number, r: number, bore: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  for (let i = 0; i < teeth; i++) {
    for (const [f, d] of [
      [-0.32, -0.0021],
      [-0.12, 0.0018],
      [0.12, 0.0018],
      [0.32, -0.0021],
    ]) {
      const a = ((i + f) / teeth) * 2 * Math.PI;
      const x = (r + d) * Math.cos(a);
      const y = (r + d) * Math.sin(a);
      if (i === 0 && f === -0.32) s.moveTo(x, y);
      else s.lineTo(x, y);
    }
  }
  s.closePath();
  s.holes.push(circleHole(0, 0, bore));
  return extrude(s, 0.004, 0, 16).translate(0, 0, -0.002);
}

export const shaftSprocketGeometry = (): THREE.BufferGeometry => sprocket(SPROCKET.teeth, SPROCKET.r, 0.0196).translate(0, 0, PUMP_CHAIN.z);

/** Its body on the front housing, and the wheel with the shaft of its rotor, drawn on its own axis. */
export function oilPumpGeometry(): { body: THREE.BufferGeometry; wheel: THREE.BufferGeometry } {
  const p = OIL_PUMP;
  const zc = (p.z0 + p.z1) / 2;
  const body = merge([placed(cylinder(p.r, p.z1 - p.z0, 'z', 32), [p.x, p.y, zc]), rodBetween(v3(p.x, p.y, zc), v3(p.x, FOOT.y + 0.012, zc), 0.0095, 12)]);
  const wheel = merge([sprocket(p.teeth, SPROCKET.pumpR, 0.006).translate(0, 0, PUMP_CHAIN.z), rodBetween(v3(0, 0, p.z1), v3(0, 0, PUMP_CHAIN.z + 0.004), 0.0061, 14)]);
  return { body, wheel };
}

/** Clearance left inside the front cover in front of the chain. */
export const COVER_ROOM = COVER.z1 - COVER.wall - (PUMP_CHAIN.z + PUMP_CHAIN.width / 2);
