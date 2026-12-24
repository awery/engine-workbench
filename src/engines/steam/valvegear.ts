import { DEG, TAU, clamp } from '../../core/mathx';

/**
 * The valve gear, worked out from the lengths of its rods.
 *
 * Each outside cylinder has a Walschaerts gear. Its valve gets two motions
 * added together by one upright lever. The foot of the lever is pulled along
 * by the crosshead: that part never changes, and it opens the port a little
 * just before the piston reaches the end of its stroke. The top of the lever
 * is moved by a small crank on the driving wheel through a curved, rocking
 * link. Where along the link the rod is held is up to the driver: far from
 * the middle, the valve travels far and steam is let in for most of the
 * stroke; near the middle, for a small part of it; on the other side of the
 * middle, the engine runs backwards.
 *
 * The inside cylinder has no gear of its own. Two levers in front of the
 * cylinders add the motions of the two outside valves and turn the sum round:
 * with the cranks at 120 degrees that is exactly the motion the third valve
 * needs. This is Gresley's conjugated gear.
 *
 * The same figures move the valves in the simulation and the rods in the
 * view, so what is seen is what lets the steam in.
 *
 * Lengths in metres, z toward the rear of the locomotive, y above the rail.
 * The crank angle is 0 with the pin at the front, and grows as the
 * locomotive runs forward: front, down, back, up.
 */

export const CRANK = 0.3302;
export const STROKE = 2 * CRANK;
/** outside connecting rods, and the inside one */
export const ROD = 3.048;
export const ROD_INSIDE = 2.75;
/** height of the coupled axles above the rail */
export const AXLE_Y = 1.016;
/** edge of the valve beyond the port when the valve stands in the middle ("steam lap") */
export const LAP = 0.0413;
/** the inner edge of the exhaust side just covers the port */
export const EXHAUST_LAP = 0.0;
/** width of a port along the valve */
export const PORT_WIDTH = 0.0445;

export const GEAR = {
  /** pin of the return crank: distance from the middle of the axle */
  ecc: 0.158,
  /** the point the expansion link rocks about */
  link: { z: -2.12, y: 1.66 },
  /** from there down to the pin of the eccentric rod */
  foot: 0.46,
  /** farthest the die goes from the middle of the link, m */
  die: 0.2,
  /** height of the valve spindle, and the station of the combination lever when upright */
  valveY: 1.5,
  leverZ: -4.02,
  /** combination lever: from the radius rod's pin to the valve's, and on to the union link's */
  a: 0.126,
  b: 0.81,
  /** where the union link is held on the arm under the crosshead, from the crosshead's pin */
  arm: { z: -0.12, y: -0.335 },
} as const;

export interface Point {
  z: number;
  y: number;
}

export interface GearPose {
  /** main crank pin and the pin of the return crank */
  pin: Point;
  ecc: Point;
  /** crosshead pin */
  crosshead: number;
  /** rocking angle of the link, rad, positive when its foot has gone forward */
  rock: number;
  foot: Point;
  die: Point;
  /** top, valve pin and foot of the combination lever */
  top: Point;
  valve: Point;
  low: Point;
  /** the crosshead's arm, where the union link holds */
  arm: Point;
}

const dist = (a: Point, b: Point) => Math.hypot(a.z - b.z, a.y - b.y);

const FOOT0: Point = { z: GEAR.link.z, y: GEAR.link.y - GEAR.foot };
const AXLE: Point = { z: 0, y: AXLE_Y };
export const ECC_ROD = dist(AXLE, FOOT0);
const TOP0: Point = { z: GEAR.leverZ, y: GEAR.valveY + GEAR.a };
export const RADIUS_ROD = dist(GEAR.link, TOP0);
const LOW0: Point = { z: GEAR.leverZ, y: GEAR.valveY - GEAR.b };
const ARM0: Point = { z: -ROD + GEAR.arm.z, y: AXLE_Y + GEAR.arm.y };
export const UNION = dist(LOW0, ARM0);

// direction from the axle to the foot of the link, and the same turned on by a quarter turn of forward running
const DIR = { z: (FOOT0.z - AXLE.z) / ECC_ROD, y: (FOOT0.y - AXLE.y) / ECC_ROD };
const NEXT = { z: -DIR.y, y: DIR.z };

/** Pin of the return crank when the main crank is at an angle. */
export function eccAt(theta: number, out: Point = { z: 0, y: 0 }): Point {
  const c = Math.sin(theta) * GEAR.ecc; // cos(theta - 90)
  const s = -Math.cos(theta) * GEAR.ecc;
  out.z = DIR.z * c + NEXT.z * s;
  out.y = AXLE_Y + DIR.y * c + NEXT.y * s;
  return out;
}

/** How far the crosshead stands in front of the axle. */
export function crossheadAt(theta: number, rod = ROD): number {
  const s = CRANK * Math.sin(theta);
  return CRANK * Math.cos(theta) + Math.sqrt(rod * rod - s * s);
}

export function newPose(): GearPose {
  const p = (): Point => ({ z: 0, y: 0 });
  return { pin: p(), ecc: p(), crosshead: 0, rock: 0, foot: p(), die: p(), top: p(), valve: p(), low: p(), arm: p() };
}

/** A point of the expansion link, given in the link's own upright position, after it has rocked. */
export function onLink(z: number, y: number, rock: number, out: Point): Point {
  // foot forward (-z) for a positive angle
  const dz = z - GEAR.link.z;
  const dy = y - GEAR.link.y;
  const c = Math.cos(rock);
  const s = Math.sin(rock);
  out.z = GEAR.link.z + dz * c + dy * s;
  out.y = GEAR.link.y - dz * s + dy * c;
  return out;
}

/** The slot of the link: an arc about the front end of the radius rod, so that moving the die does not move the valve when the link is upright. */
export function slotAt(offset: number, out: Point): Point {
  out.y = GEAR.link.y + offset;
  const dy = out.y - TOP0.y;
  out.z = TOP0.z + Math.sqrt(RADIUS_ROD * RADIUS_ROD - dy * dy);
  return out;
}

/**
 * Every pin of one outside gear.
 * @param theta angle of that side's crank, rad
 * @param s position of the die: 1 full forward gear .. -1 full reverse
 */
export function solveGear(theta: number, s: number, out: GearPose): GearPose {
  out.pin.z = -CRANK * Math.cos(theta);
  out.pin.y = AXLE_Y - CRANK * Math.sin(theta);
  eccAt(theta, out.ecc);
  out.crosshead = -crossheadAt(theta);
  // the link: its foot is on a circle about the trunnion and at the length of the eccentric rod from the return crank
  const T = GEAR.link;
  const dz = out.ecc.z - T.z;
  const dy = out.ecc.y - T.y;
  const D = Math.hypot(dz, dy);
  const along = (D * D + GEAR.foot * GEAR.foot - ECC_ROD * ECC_ROD) / (2 * D);
  const off = Math.sqrt(Math.max(0, GEAR.foot * GEAR.foot - along * along));
  // of the two crossings, the one in front of the line from the trunnion to the axle
  out.foot.z = T.z + (dz * along + dy * off) / D;
  out.foot.y = T.y + (dy * along - dz * off) / D;
  out.rock = Math.atan2(-(out.foot.z - T.z), -(out.foot.y - T.y));
  slotAt(-s * GEAR.die, out.die);
  onLink(out.die.z, out.die.y, out.rock, out.die);
  // the lever: its middle pin slides level with the spindle, its ends are held by the radius rod and the union link
  out.arm.z = out.crosshead + GEAR.arm.z;
  out.arm.y = AXLE_Y + GEAR.arm.y;
  const { a, b, valveY } = GEAR;
  let v = GEAR.leverZ;
  let phi = 0; // lean of the lever, positive when its top is to the rear
  for (let i = 0; i < 8; i++) {
    const sn = Math.sin(phi);
    const cs = Math.cos(phi);
    const rz = v + a * sn - out.die.z;
    const ry = valveY + a * cs - out.die.y;
    const uz = v - b * sn - out.arm.z;
    const uy = valveY - b * cs - out.arm.y;
    const f1 = rz * rz + ry * ry - RADIUS_ROD * RADIUS_ROD;
    const f2 = uz * uz + uy * uy - UNION * UNION;
    const a11 = 2 * rz;
    const a12 = 2 * (rz * a * cs - ry * a * sn);
    const a21 = 2 * uz;
    const a22 = 2 * (-uz * b * cs + uy * b * sn);
    const det = a11 * a22 - a12 * a21;
    const dv = (f1 * a22 - f2 * a12) / det;
    const dp = (f2 * a11 - f1 * a21) / det;
    v -= dv;
    phi -= dp;
    if (Math.abs(dv) + Math.abs(dp) < 1e-9) break;
  }
  out.valve.z = v;
  out.valve.y = valveY;
  out.top.z = v + a * Math.sin(phi);
  out.top.y = valveY + a * Math.cos(phi);
  out.low.z = v - b * Math.sin(phi);
  out.low.y = valveY - b * Math.cos(phi);
  return out;
}

// ───────────────────────── tables for the simulation ─────────────────────────

const NA = 180;
const NS = 21;
const table = new Float64Array(NA * NS);
/** where the valve stands on average: the spindle is set so that this is its middle */
export const VALVE_MID = (() => {
  const pose = newPose();
  let sum = 0;
  for (let j = 0; j < NS; j++) {
    for (let i = 0; i < NA; i++) {
      const v = solveGear((i * TAU) / NA, -1 + (2 * j) / (NS - 1), pose).valve.z;
      table[j * NA + i] = v;
      sum += v;
    }
  }
  const mid = sum / (NA * NS);
  for (let k = 0; k < table.length; k++) table[k] = mid - table[k];
  return mid;
})();

/** How far an outside valve stands forward of its middle, m. */
export function valveAt(theta: number, s: number): number {
  const x = (((theta / TAU) % 1) + 1) % 1 * NA;
  const i = x | 0;
  const fx = x - i;
  const i1 = i + 1 === NA ? 0 : i + 1;
  const y = ((clamp(s, -1, 1) + 1) / 2) * (NS - 1);
  const j = y >= NS - 1 ? NS - 2 : y | 0;
  const fy = y - j;
  const lo = table[j * NA + i] * (1 - fx) + table[j * NA + i1] * fx;
  const hi = table[(j + 1) * NA + i] * (1 - fx) + table[(j + 1) * NA + i1] * fx;
  return lo * (1 - fy) + hi * fy;
}

/** Share of the stroke behind the piston, counted from the front, at a crank angle. */
export function travelAt(theta: number, rod = ROD): number {
  return (CRANK + rod - crossheadAt(theta, rod)) / STROKE;
}

/** Share of the stroke at which the valve shuts off the steam, for the front and the back end, with the die at `s` (forward). */
export function cutoffs(s: number): [number, number] {
  const close = (sign: number, from: number): number => {
    // from the dead centre on, find where the port shuts again
    let open = false;
    for (let k = 0; k <= 360; k++) {
      const th = from + (k * DEG) / 2;
      const o = sign * valveAt(th, s) - LAP;
      if (o > 0) open = true;
      else if (open || k > 60) {
        const t = travelAt(th);
        return sign > 0 ? t : 1 - t;
      }
    }
    return 1;
  };
  return [close(1, 0), close(-1, Math.PI)];
}

const NC = 41;
const cutTable = Float64Array.from({ length: NC }, (_, i) => {
  const [f, b] = cutoffs(i / (NC - 1));
  return (f + b) / 2;
});
/** longest cut-off the gear gives */
export const FULL_GEAR = cutTable[NC - 1];
/** what is still let in, by the lead alone, with the gear in the middle */
export const MID_GEAR = cutTable[0];

/** Cut-off, as a share of the stroke, with the die at a position. */
export function cutoffAt(s: number): number {
  const x = Math.min(1, Math.abs(s)) * (NC - 1);
  const i = Math.min(NC - 2, x | 0);
  return cutTable[i] + (cutTable[i + 1] - cutTable[i]) * (x - i);
}

/** Position of the die for a reading on the driver's cut-off scale, 0 in the middle, negative in reverse. */
export function dieFor(cut: number): number {
  const c = Math.min(Math.abs(cut), FULL_GEAR);
  // below a tenth the scale has no more to do with what the valve lets in: it runs evenly to the middle
  const low = 0.1;
  const inv = (q: number) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (cutoffAt(m) < q) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  };
  const s = c < low ? (inv(low) * c) / low : inv(c);
  return Math.sign(cut) * s;
}
