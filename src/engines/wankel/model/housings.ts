import * as THREE from 'three';
import { circleHole, cylinder, extrude, merge, placed, rodBetween, roundedRect, subtract, trim, union, v3 } from '../../../core/geom';
import { DEG } from '../../../core/mathx';
import { hullOfCircles } from '../../shared/loop';
import { block, latheZ, polygon } from '../../shared/solids';
import { EXHAUST_PORT, type P2, PLUG, SIDE_PORT, WIDTH, bore, boreNormal } from '../params';

/**
 * The engine's casing, in engine coordinates: a stack of five housings held
 * together by long bolts. Two rotor housings whose bore is the trochoid, and
 * three side housings that close them: the front one, the rear one, and the
 * intermediate one between the two rotors. Coolant runs lengthwise through all
 * five, in passages round the bore; the intake ports are windows in the side
 * housings, the exhaust ports windows in the running surface itself.
 */

/** Along the shaft: where each housing begins and ends. */
export const MID = 0.025;
export const ROTOR_Z = [MID + WIDTH / 2, -MID - WIDTH / 2];
const INNER = MID + WIDTH;
export const SIDE = 0.045;
export const END = INNER + SIDE;

/** How far the outside of the housings lies from the bore. */
const OUT = 0.032;
/** thickness of the steel sheet that forms the running surface */
const LINER = 0.002;
/**
 * What is left between two parts that touch. Faces that lie exactly on one another flicker where a
 * section shows them: the filling of the cut lies on the far side of the part that is cut, and the
 * face of the next part would be in the very same place.
 */
export const CLEAR = 0.00015;
/** flat foot of the housings, on which the oil pan is bolted */
export const FOOT = { x: 0.1, y: -0.152 };

/** Tension bolts, by their direction (deg), and the coolant passages between them: many round the plugs and the exhaust, few on the cool intake side. */
export const BOLTS = [10, 36, 62, 116, 142, 168, 200, 240, 262, 281, 315, 340];
const BOLT_OFF = 0.016;
/** `hot` passages lead the coolant from the front to the rear, the others back again */
export const PASSAGES: { from: number; to: number; hot: boolean }[] = [
  { from: 15.5, to: 30.5, hot: false },
  { from: 41.5, to: 56.5, hot: false },
  { from: 66, to: 70, hot: true },
  { from: 84, to: 93, hot: true },
  { from: 107, to: 110.5, hot: true },
  { from: 121.5, to: 136.5, hot: true },
  { from: 147.5, to: 162.5, hot: true },
  { from: 173.5, to: 194.5, hot: true },
  { from: 245.5, to: 256.5, hot: false },
  { from: 267.5, to: 275.5, hot: false },
  { from: 320.5, to: 334.5, hot: false },
];
const PASSAGE_OFF: [number, number] = [0.0085, 0.0235];
/** how deep the passages reach into the two outer side housings */
const PASSAGE_END = END - 0.011;

const point = (a: number, off: number): P2 => bore(a * DEG, off);

function hole(pts: P2[]): THREE.Path {
  const p = new THREE.Path();
  pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
}

/** The bore, `off` outside the running surface. */
export function boreOutline(off = 0, n = 200): P2[] {
  return Array.from({ length: n }, (_, i) => bore((i / n) * 2 * Math.PI, off));
}

/** Outline of the housings: an even wall round the bore, and below it the foot for the oil pan. */
function outline(): THREE.Shape {
  const pts: { d: number; p: P2 }[] = [];
  const foot = (d: number): number => {
    const s = Math.abs(Math.sin(d));
    const c = -Math.cos(d);
    return c <= 1e-6 ? 0 : Math.min(FOOT.x / Math.max(s, 1e-9), -FOOT.y / c);
  };
  for (const p of boreOutline(OUT, 180)) {
    const d = Math.atan2(p[0], p[1]);
    const r = Math.hypot(p[0], p[1]);
    const k = Math.max(r, foot(d)) / r;
    pts.push({ d, p: [p[0] * k, p[1] * k] });
  }
  for (const s of [1, -1]) pts.push({ d: Math.atan2(s * FOOT.x, FOOT.y), p: [s * FOOT.x, FOOT.y] });
  pts.sort((a, b) => a.d - b.d);
  return polygon(pts.map((q) => q.p));
}

function passage(from: number, to: number, inset = 0): P2[] {
  const n = Math.max(2, Math.ceil((to - from) / 3));
  const [o0, o1] = PASSAGE_OFF;
  // an inset along the wall of so many metres is so many degrees
  const e = inset / 0.115 / DEG;
  const pts: P2[] = [];
  for (let i = 0; i <= n; i++) pts.push(point(from + e + ((to - from - 2 * e) * i) / n, o1 - inset));
  for (let i = n; i >= 0; i--) pts.push(point(from + e + ((to - from - 2 * e) * i) / n, o0 + inset));
  return pts;
}

/** A slice of a housing from z0 to z1, with what goes right through it. */
function slice(z0: number, z1: number, inside: THREE.Path[], passages: boolean): THREE.BufferGeometry {
  const s = outline();
  s.holes.push(...inside);
  if (passages) for (const p of PASSAGES) s.holes.push(hole(passage(p.from, p.to)));
  for (const a of BOLTS) {
    const [x, y] = point(a, BOLT_OFF);
    s.holes.push(circleHole(x, y, 0.0054));
  }
  return extrude(s, z1 - z0, 0, 10).translate(0, 0, z0);
}

/** A straight bar of a given section, its middle line through `at` in the direction `n` of the plane, from `d0` to `d1` along it. The section's width lies along z. */
export function bar(section: THREE.Shape, at: P2, n: P2, d0: number, d1: number, z: number): THREE.BufferGeometry {
  const m = new THREE.Matrix4().makeBasis(v3(0, 0, 1), v3(n[1], -n[0], 0), v3(n[0], n[1], 0));
  m.setPosition(at[0] + n[0] * d0, at[1] + n[1] * d0, z);
  return extrude(section, d1 - d0, 0, 8).applyMatrix4(m);
}

// ───────────────────────────── ports and plugs ─────────────────────────────

/** Middle of the exhaust port in the running surface, and the way it leads out. */
export const EXHAUST_OUT = (() => {
  const a = (EXHAUST_PORT.a0 + EXHAUST_PORT.a1) / 2;
  const p0 = bore(EXHAUST_PORT.a0);
  const p1 = bore(EXHAUST_PORT.a1);
  return { at: bore(a), n: boreNormal(a), height: Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), flange: 0.046 };
})();

/** The point `d` out from the running surface along the exhaust port, in the plane of a rotor. */
export const exhaustPoint = (d: number, rotor: number): THREE.Vector3 => v3(EXHAUST_OUT.at[0] + EXHAUST_OUT.n[0] * d, EXHAUST_OUT.at[1] + EXHAUST_OUT.n[1] * d, ROTOR_Z[rotor]);

/** The way the intake ports lead out through the side housings, and how far it is to the flange of the manifold. */
export const INTAKE_OUT = (() => {
  const n: P2 = [-0.932, 0.3625];
  return { at: SIDE_PORT.centre, n, flange: 0.09 };
})();
/** The four intake ports: the plane of each passage, its section (along z, across), and the face of the housing it opens in. */
export const INTAKES = [
  { name: 'front', z: INNER + 0.0205, w: 0.03, h: 0.036, face: INNER, rotor: 0, primary: false },
  { name: 'midFront', z: 0.0125, w: 0.0165, h: 0.036, face: MID, rotor: 0, primary: true },
  { name: 'midRear', z: -0.0125, w: 0.0165, h: 0.036, face: -MID, rotor: 1, primary: true },
  { name: 'rear', z: -INNER - 0.0205, w: 0.03, h: 0.036, face: -INNER, rotor: 1, primary: false },
];
export const intakePoint = (d: number, z: number): THREE.Vector3 => v3(INTAKE_OUT.at[0] + INTAKE_OUT.n[0] * d, INTAKE_OUT.at[1] + INTAKE_OUT.n[1] * d, z);

/** What has to be cut out of a side housing for one intake port: the window in its face, and the passage out to the manifold. */
function intakeCutters(k: number): THREE.BufferGeometry[] {
  const i = INTAKES[k];
  const inward = Math.sign(i.z - i.face);
  const depth = Math.abs(i.z - i.face) + i.w / 2;
  const z0 = i.face - inward * 0.002;
  const window = extrude(polygon(SIDE_PORT.outline), depth + 0.002, 0, 4).translate(0, 0, inward > 0 ? z0 : z0 - depth - 0.002);
  return [window, bar(roundedRect(i.w, i.h, 0.006), INTAKE_OUT.at, INTAKE_OUT.n, -0.004, 0.13, i.z)];
}

const PLUG_HOLE = 0.0072;
/** the plug's end lies this far behind the running surface, so that the seals can pass */
export const PLUG_DEPTH = 0.0045;

export type PlugKind = 'leading' | 'trailing';
const plugFrame = (kind: PlugKind): { at: P2; n: P2 } => ({ at: bore(PLUG[kind]), n: boreNormal(PLUG[kind]) });
/** A point `d` out along a plug. */
export function plugPoint(kind: PlugKind, d: number, rotor: number): THREE.Vector3 {
  const { at, n } = plugFrame(kind);
  return v3(at[0] + n[0] * d, at[1] + n[1] * d, ROTOR_Z[rotor]);
}

// ───────────────────────────── the housings ─────────────────────────────

/**
 * Everything beyond the line that parts the side of a rotor housing that is
 * always heated, by the combustion and the exhaust, from the side that only
 * ever sees fresh air. The two halves are drawn as two pieces, so that each can
 * show its own temperature. There is no wall between them: together they are one closed solid.
 */
const HOT_DIR: P2 = [Math.sin(136 * DEG), Math.cos(136 * DEG)];
const beyond = (hot: boolean): THREE.BufferGeometry => {
  const s = hot ? 1 : -1;
  const m = new THREE.Matrix4().makeBasis(v3(HOT_DIR[0] * s, HOT_DIR[1] * s, 0), v3(-HOT_DIR[1] * s, HOT_DIR[0] * s, 0), v3(0, 0, 1));
  m.setPosition(HOT_DIR[0] * SPLIT, HOT_DIR[1] * SPLIT, 0);
  return block(0, 0.5, -0.5, 0.5, -0.5, 0.5).applyMatrix4(m);
};
const SPLIT = -0.022;
export interface Halves {
  hot: THREE.BufferGeometry;
  cool: THREE.BufferGeometry;
}
const halves = (g: THREE.BufferGeometry): Halves => ({ hot: trim(g, beyond(false)), cool: trim(g, beyond(true)) });

/** One rotor housing: an aluminium casting round the bore, with the flange of its exhaust port. */
export function rotorHousingGeometry(rotor: number): Halves {
  const zc = ROTOR_Z[rotor];
  const body = slice(zc - WIDTH / 2 + CLEAR, zc + WIDTH / 2 - CLEAR, [hole(boreOutline(LINER + CLEAR))], true);
  const e = EXHAUST_OUT;
  const flange = bar(roundedRect(WIDTH - 0.002, 0.052, 0.008), e.at, e.n, 0.012, e.flange, zc);
  const port = bar(roundedRect(EXHAUST_PORT.width, e.height, 0.005), e.at, e.n, -0.01, 0.07, zc);
  const cutters: THREE.BufferGeometry[] = [port];
  for (const kind of ['leading', 'trailing'] as const) {
    cutters.push(rodBetween(plugPoint(kind, PLUG_DEPTH - 0.0005, rotor), plugPoint(kind, 0.05, rotor), PLUG_HOLE, 24));
    cutters.push(rodBetween(plugPoint(kind, 0.0215, rotor), plugPoint(kind, 0.06, rotor), 0.0135, 24));
    // the narrow hole through which the plug reaches the chamber
    cutters.push(rodBetween(plugPoint(kind, -0.004, rotor), plugPoint(kind, 0.008, rotor), kind === 'leading' ? 0.0055 : 0.003, 16));
  }
  return halves(subtract(union(body, flange), ...cutters));
}

/** The running surface: a sheet of steel cast into the housing, plated with chrome on the inside. */
export function linerGeometry(rotor: number): Halves {
  const zc = ROTOR_Z[rotor];
  const s = polygon(boreOutline(LINER));
  s.holes.push(hole(boreOutline(0)));
  const ring = extrude(s, WIDTH - 2 * CLEAR, 0, 4).translate(0, 0, zc - WIDTH / 2 + CLEAR);
  const e = EXHAUST_OUT;
  const port = bar(roundedRect(EXHAUST_PORT.width, e.height, 0.005), e.at, e.n, -0.01, 0.02, zc);
  return halves(subtract(ring, port, ...(['leading', 'trailing'] as const).map((k) => rodBetween(plugPoint(k, -0.006, rotor), plugPoint(k, 0.006, rotor), k === 'leading' ? 0.0055 : 0.003, 16))));
}

/** Opening round the eccentric shaft: wide in the middle, so that its lobes can be passed through; in the outer housings the fixed gears sit in it. */
const SHAFT_HOLE = { mid: 0.053, end: 0.0365 };

/** A cast-iron side housing: 'front', 'mid' or 'rear'. */
export function sideHousingGeometry(which: 'front' | 'mid' | 'rear'): THREE.BufferGeometry {
  const centre = circleHole(0, 0, which === 'mid' ? SHAFT_HOLE.mid : SHAFT_HOLE.end);
  const body = which === 'mid' ? slice(-MID, MID, [centre], true) : which === 'front' ? slice(INNER, END, [centre], false) : slice(-END, -INNER, [centre], false);
  const mine = which === 'mid' ? [1, 2] : which === 'front' ? [0] : [3];
  const z = which === 'mid' ? 0 : INTAKES[mine[0]].z;
  const flange = bar(roundedRect(which === 'mid' ? 0.049 : 0.043, 0.06, 0.006), INTAKE_OUT.at, INTAKE_OUT.n, 0.05, INTAKE_OUT.flange, z);
  const cutters = mine.flatMap(intakeCutters);
  // the passages go right through the middle housing, and end inside the outer ones
  if (which !== 'mid') {
    const from = INNER - 0.002;
    cutters.push(merge(PASSAGES.map((p) => extrude(polygon(passage(p.from, p.to)), PASSAGE_END - from, 0, 4).translate(0, 0, which === 'front' ? from : -PASSAGE_END))));
  }
  return subtract(union(body, flange), ...cutters);
}

/** The long bolts that hold the stack together. */
export function tensionBoltsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const a of BOLTS) {
    const [x, y] = point(a, BOLT_OFF);
    parts.push(rodBetween(v3(x, y, -END - 0.002), v3(x, y, END + 0.004), 0.0046, 10));
    parts.push(placed(cylinder(0.0085, 0.008, 'z', 6), [x, y, -END - 0.004 - CLEAR]));
  }
  return merge(parts);
}

/** The coolant in the passages. */
export function coolantGeometry(): THREE.BufferGeometry {
  return merge(PASSAGES.map((p) => extrude(polygon(passage(p.from, p.to, 0.0005)), 2 * PASSAGE_END - 0.001, 0, 4).translate(0, 0, -PASSAGE_END + 0.0005)));
}

/** Middle of a coolant passage, for the flow in it. */
export function passagePoint(k: number, z: number): THREE.Vector3 {
  const p = PASSAGES[k];
  const [x, y] = point((p.from + p.to) / 2, (PASSAGE_OFF[0] + PASSAGE_OFF[1]) / 2);
  return v3(x, y, z);
}

/** Where the metering pump's oil enters a rotor housing: just past the intake port, so that the seals carry it round. */
export const OIL_NOZZLE = 338;
export function oilNozzle(rotor: number, d: number): THREE.Vector3 {
  const [x, y] = point(OIL_NOZZLE, d);
  return v3(x, y, ROTOR_Z[rotor]);
}

// ───────────────────────────── plugs ─────────────────────────────

/** One plug: threaded shell, white insulator and terminal. */
export function plugGeometry(kind: PlugKind, rotor: number): { shell: THREE.BufferGeometry; insulator: THREE.BufferGeometry } {
  const at = (d: number) => plugPoint(kind, d, rotor);
  const shell = merge([rodBetween(at(PLUG_DEPTH), at(0.0225), PLUG_HOLE - 0.0004, 18), rodBetween(at(0.0225), at(0.031), 0.0112, 6), rodBetween(at(0.031), at(0.035), 0.0085, 18), rodBetween(at(0.056), at(0.061), 0.003, 10)]);
  const insulator = merge([rodBetween(at(0.035), at(0.056), 0.0052, 16)]);
  return { shell, insulator };
}

/** Where a plug's lead is pushed on. */
export const plugCap = (kind: PlugKind, rotor: number): THREE.Vector3 => plugPoint(kind, 0.05, rotor);

// ───────────────────────────── oil pan and front cover ─────────────────────────────

export const COVER = { z0: END + 0.0005, z1: END + 0.042, wall: 0.005 };
export const PAN = { x: 0.098, y: -0.242, z0: -END + 0.004, z1: COVER.z1 - 0.004, wall: 0.003 };

export function panGeometry(): THREE.BufferGeometry {
  const p = PAN;
  const w = p.wall;
  const top = FOOT.y - 0.0005;
  const outer = merge([block(-p.x, p.x, p.y, top, p.z0, p.z1)]);
  const inner = block(-p.x + w, p.x - w, p.y + w, top + 0.02, p.z0 + w, p.z1 - w);
  const plug = placed(cylinder(0.009, 0.008, 'y', 6), [0.03, p.y - 0.004, -0.1]);
  return merge([subtract(outer, inner), plug]);
}

/** The oil lying in the pan: its floor, and its depth with the full charge. */
export const OIL_POOL = { floor: PAN.y + PAN.wall + 0.0005, full: 0.074, x: PAN.x - PAN.wall - 0.001, z0: PAN.z0 + PAN.wall + 0.001, z1: PAN.z1 - PAN.wall - 0.001 };

const coverOutline = (inset: number): THREE.Shape =>
  polygon(
    hullOfCircles(
      [
        { x: 0, y: 0, r: 0.094 - inset },
        { x: 0.086, y: FOOT.y + 0.0145, r: 0.014 - inset },
        { x: -0.086, y: FOOT.y + 0.0145, r: 0.014 - inset },
      ],
      72,
    ),
  );

/** The cover in front, over the balance weight and the oil pump's chain. It is open at the bottom, where the oil runs back into the pan. */
export function frontCoverGeometry(): THREE.BufferGeometry {
  const c = COVER;
  const outer = extrude(coverOutline(0), c.z1 - c.z0, 0.003, 8).translate(0, 0, c.z0);
  const inner = extrude(coverOutline(c.wall), c.z1 - c.z0 - c.wall + 0.004, 0, 8).translate(0, 0, c.z0 - 0.004);
  const seal = placed(cylinder(0.0225, 0.03, 'z', 32), [0, 0, c.z1]);
  const drain = block(-0.07, 0.07, FOOT.y - 0.01, FOOT.y + 0.02, c.z0 + 0.004, c.z1 - 0.01);
  return subtract(outer, inner, seal, drain);
}

/** The strainer in the pan and the tube up to the oil pump. */
export function pickupPath(pump: THREE.Vector3): THREE.Vector3[] {
  return [v3(pump.x - 0.005, PAN.y + 0.022, 0.05), v3(pump.x - 0.005, PAN.y + 0.045, 0.06), v3(pump.x, PAN.y + 0.06, 0.12), v3(pump.x, pump.y - 0.03, pump.z - 0.001), pump];
}

export function strainerGeometry(pump: THREE.Vector3): THREE.BufferGeometry {
  const p = pickupPath(pump)[0];
  return latheZ(
    [
      [-0.008, 0],
      [-0.008, 0.026],
      [0.002, 0.024],
      [0.006, 0.008],
      [0.006, 0],
    ],
    28,
  )
    .rotateX(-Math.PI / 2)
    .translate(p.x, p.y, p.z);
}

// ───────────────────────────── the gas ─────────────────────────────

/** All the space inside one rotor housing: the picture of the gas leaves out what the rotor fills. */
export function gasGeometry(rotor: number): THREE.BufferGeometry {
  return extrude(polygon(boreOutline(-0.0003, 160)), WIDTH - 0.0006, 0, 4).translate(0, 0, ROTOR_Z[rotor] - WIDTH / 2 + 0.0003);
}
