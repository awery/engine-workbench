import { TAU, clamp, wrap } from '../../core/mathx';

/**
 * The valve gear of the Liberty ship's engine: Stephenson's link, one set for
 * each cylinder.
 *
 * Two eccentrics on the shaft beside each valve, one set for running ahead
 * and one for astern, move the two ends of a curved bar, the link. A block at
 * the foot of the valve rod sits in the link. Pull the link across until the
 * ahead eccentric's rod is under the block, and the valve moves as that
 * eccentric tells it; push it the other way and it obeys the astern one. In
 * between, each has a say: the valve travels less and shuts off the steam
 * earlier. In the very middle it hardly opens at all.
 *
 * Everything lies in the plane across the engine: x to starboard, y up from
 * the middle of the shaft, m. Angles of a crank are counted from the top,
 * growing as the engine runs ahead, clockwise seen from aft.
 */

/** crank and connecting rod: 48 inches of stroke, rods of eight feet */
export const CRANK = 0.6096;
export const STROKE = 2 * CRANK;
export const ROD = 2.4384;

/** throw of the eccentrics, and how far ahead of a quarter turn they are set, rad */
export const THROW = 0.0826;
export const ADVANCE = 0.595;

export const GEAR = {
  /** height of the valve rod's block with the valve in the middle */
  block: 2.857,
  /** distance of the eccentric rods' pins from the middle of the link */
  pin: 0.235,
  /** height of those pins below the middle line of the link's slot, which is where the block sits */
  drop: 0.0,
  /** the shaft that shifts the links, behind the engine, and its arms */
  shaft: { x: -1.2, y: 3.26 },
  arm: 0.4,
  /** how far the link goes to each side */
  shift: 0.205,
};
/** The rod is as long as it takes to stand under the block; the slot is an arc about the shaft. */
export const ECC_ROD = Math.sqrt(GEAR.block * GEAR.block + GEAR.pin * GEAR.pin * 0.2) + 0.0087;
export const LINK_R = GEAR.block;
/** rods between the arms of the reverse shaft and the middle of the links */
export const DRAG = Math.hypot(GEAR.shaft.x, GEAR.shaft.y - GEAR.arm - GEAR.block);
/** the arm swings this much to either side of hanging straight down */
export const SWING = Math.asin(GEAR.shift / GEAR.arm);

export interface Point {
  x: number;
  y: number;
}
export interface GearPose {
  /** middles of the ahead and the astern eccentric */
  ahead: Point;
  astern: Point;
  /** the link: its middle, and how far it leans, rad (positive: starboard end up) */
  mid: Point;
  lean: number;
  /** its pins */
  pinA: Point;
  pinB: Point;
  /** end of the arm on the reverse shaft */
  arm: Point;
  /** the block, and the lean of the link where it sits */
  block: Point;
  blockLean: number;
}
export const newPose = (): GearPose => ({
  ahead: { x: 0, y: 0 },
  astern: { x: 0, y: 0 },
  mid: { x: 0, y: GEAR.block },
  lean: 0,
  pinA: { x: 0, y: 0 },
  pinB: { x: 0, y: 0 },
  arm: { x: 0, y: 0 },
  block: { x: 0, y: GEAR.block },
  blockLean: 0,
});

/** Which edge of the valve lets the steam in: the middle of a piston valve ('in'), or the ends of a slide valve ('out'). */
export type Admission = 'in' | 'out';

/** Angle of an eccentric for a crank angle; `way` 1 for the ahead one, -1 for the astern one. */
export const eccAngle = (theta: number, way: number, type: Admission): number => theta + way * (type === 'out' ? Math.PI / 2 + ADVANCE : -(Math.PI / 2 - ADVANCE));

/**
 * Where everything stands with the crank at `theta` and the link pulled over
 * by `g`: 1 full ahead, 0 the middle, -1 full astern. `out` is used as the
 * first guess, which keeps the answer on the right side when the gear moves
 * little by little.
 */
export function solveGear(theta: number, g: number, type: Admission, out: GearPose): GearPose {
  const a = eccAngle(theta, 1, type);
  const b = eccAngle(theta, -1, type);
  out.ahead.x = THROW * Math.sin(a);
  out.ahead.y = THROW * Math.cos(a);
  out.astern.x = THROW * Math.sin(b);
  out.astern.y = THROW * Math.cos(b);
  // the ahead rod goes to the starboard pin, so ahead the link is pulled to port
  const swing = -g * SWING;
  out.arm.x = GEAR.shaft.x + GEAR.arm * Math.sin(swing);
  out.arm.y = GEAR.shaft.y - GEAR.arm * Math.cos(swing);

  // three rods of fixed length hold the link: Newton's method for its place and its lean
  let x = out.mid.x;
  let y = out.mid.y;
  let q = out.lean;
  if (!(Math.abs(y - GEAR.block) < 0.3) || !(Math.abs(q) < 0.8)) {
    x = -g * GEAR.shift;
    y = GEAR.block;
    q = 0;
  }
  const c = GEAR.pin;
  for (let i = 0; i < 12; i++) {
    const cs = Math.cos(q);
    const sn = Math.sin(q);
    const ax = x + c * cs - out.ahead.x;
    const ay = y + c * sn - GEAR.drop - out.ahead.y;
    const bx = x - c * cs - out.astern.x;
    const by = y - c * sn - GEAR.drop - out.astern.y;
    const dx = x - out.arm.x;
    const dy = y - out.arm.y;
    const f1 = ax * ax + ay * ay - ECC_ROD * ECC_ROD;
    const f2 = bx * bx + by * by - ECC_ROD * ECC_ROD;
    const f3 = dx * dx + dy * dy - DRAG * DRAG;
    // rows: d/dx, d/dy, d/dq (halved, and so are the right-hand sides)
    const m1 = [ax, ay, c * (ay * cs - ax * sn)];
    const m2 = [bx, by, c * (bx * sn - by * cs)];
    const m3 = [dx, dy, 0];
    const det = m1[0] * (m2[1] * m3[2] - m2[2] * m3[1]) - m1[1] * (m2[0] * m3[2] - m2[2] * m3[0]) + m1[2] * (m2[0] * m3[1] - m2[1] * m3[0]);
    const r = [-f1 / 2, -f2 / 2, -f3 / 2];
    const sx = (r[0] * (m2[1] * m3[2] - m2[2] * m3[1]) - m1[1] * (r[1] * m3[2] - m2[2] * r[2]) + m1[2] * (r[1] * m3[1] - m2[1] * r[2])) / det;
    const sy = (m1[0] * (r[1] * m3[2] - m2[2] * r[2]) - r[0] * (m2[0] * m3[2] - m2[2] * m3[0]) + m1[2] * (m2[0] * r[2] - r[1] * m3[0])) / det;
    const sq = (m1[0] * (m2[1] * r[2] - r[1] * m3[1]) - m1[1] * (m2[0] * r[2] - r[1] * m3[0]) + r[0] * (m2[0] * m3[1] - m2[1] * m3[0])) / det;
    x += sx;
    y += sy;
    q += sq;
    if (Math.abs(sx) + Math.abs(sy) + Math.abs(sq) < 1e-12) break;
  }
  out.mid.x = x;
  out.mid.y = y;
  out.lean = q;
  out.pinA.x = x + c * Math.cos(q);
  out.pinA.y = y + c * Math.sin(q) - GEAR.drop;
  out.pinB.x = x - c * Math.cos(q);
  out.pinB.y = y - c * Math.sin(q) - GEAR.drop;
  // the slot is an arc whose centre lies LINK_R below the middle of the link; the block is where it crosses the valve rod's line
  const cx = x + LINK_R * Math.sin(q);
  const cy = y - LINK_R * Math.cos(q);
  out.block.x = 0;
  out.block.y = cy + Math.sqrt(LINK_R * LINK_R - cx * cx);
  out.blockLean = Math.asin(clamp(cx / LINK_R, -1, 1));
  return out;
}

// ── the same as a table, for the simulation ──

const NG = 41;
const NA = 180;
const tables = (['in', 'out'] as Admission[]).map((type) => {
  const t = new Float32Array(NG * NA);
  const pose = newPose();
  for (let j = 0; j < NG; j++) {
    const g = -1 + (2 * j) / (NG - 1);
    pose.mid.x = -g * GEAR.shift;
    pose.mid.y = GEAR.block;
    pose.lean = 0;
    for (let i = 0; i < NA; i++) t[j * NA + i] = solveGear((i / NA) * TAU, g, type, pose).block.y - GEAR.block;
  }
  return t;
});
/** Height of a valve above its middle, m, for a crank angle and a place of the gear. */
export function liftAt(theta: number, g: number, type: Admission): number {
  const t = tables[type === 'in' ? 0 : 1];
  const x = (wrap(theta, TAU) / TAU) * NA;
  const i = x >= NA ? NA - 1 : x | 0;
  const fx = x - i;
  const i1 = i + 1 === NA ? 0 : i + 1;
  const y = (clamp(g, -1, 1) + 1) * 0.5 * (NG - 1);
  const j = y >= NG - 1 ? NG - 2 : y | 0;
  const lo = t[j * NA + i] * (1 - fx) + t[j * NA + i1] * fx;
  const hi = t[(j + 1) * NA + i] * (1 - fx) + t[(j + 1) * NA + i1] * fx;
  return lo + (hi - lo) * (y - j);
}

/** Height of the crosshead pin above the shaft at a crank angle. */
export function crossheadAt(theta: number): number {
  const s = CRANK * Math.sin(theta);
  return CRANK * Math.cos(theta) + Math.sqrt(ROD * ROD - s * s);
}
/** Share of the stroke above the piston, 0 at the top. */
export const travelAt = (theta: number): number => (CRANK + ROD - crossheadAt(theta)) / STROKE;
