import { DEG, clamp, clamp01, lerp, wrap } from '../../core/mathx';
import { sliderTravel } from '../shared/crank';

/**
 * Geometry and timing of the Napier Deltic, shared by the simulation and the
 * 3D model: the D18-25 that ran in pairs in the twenty-two Class 55
 * locomotives of British Railways. Lengths in metres, true size (the model
 * draws them smaller, see `model/layout.ts`).
 *
 * Three banks of six cylinders form a triangle standing on its point, with a
 * crankshaft in each corner. Every cylinder is a tube open at both ends with
 * two pistons in it that meet in the middle; it has no cylinder head and no
 * valves. One piston uncovers the exhaust ports near its end of the tube, the
 * other the inlet ports near the other end.
 *
 * Published: bore, stroke, compression ratio, firing order, port timing, the
 * speeds of the blower, the output. The distance between the crankshafts, the
 * length of the rods and the spacing of the cylinders are not in the sources;
 * they are worked out from the outer dimensions of the engine and the length
 * of its liners.
 *
 * Axes: +Z is the direction of the crankshafts, pointing to the free end (the
 * blower), +Y is up, +X is to the right seen from the free end. Seen from
 * there the two upper crankshafts turn clockwise and the lower one turns the
 * other way. Bank A is on the left, bank B lies across the top, bank C is on
 * the right; cylinder 1 of each is at the free end.
 */

export const N_CYL = 18;
export const PER_BANK = 6;
export const BANKS = 3;

export const BORE = 0.1302;
/** Stroke of one piston; the two of a cylinder together make twice as much. */
export const STROKE = 0.18415;
export const CRANK_R = STROKE / 2;
export const ROD = 0.36;
export const COMPRESSION_RATIO = 17.5;

export const PISTON_AREA = (Math.PI / 4) * BORE * BORE;
/** Swept volume of a cylinder, by both pistons. */
export const V_DISP = 2 * PISTON_AREA * STROKE;
export const V_DISP_TOTAL = V_DISP * N_CYL;

/** Bank of each cylinder: 0 = A (left), 1 = B (top), 2 = C (right). */
export const BANK: number[] = Array.from({ length: N_CYL }, (_, i) => Math.floor(i / PER_BANK));
/** Place of each cylinder along its bank, 0 at the free end. */
export const ROW: number[] = Array.from({ length: N_CYL }, (_, i) => i % PER_BANK);
export const cylName = (i: number): string => `${'ABC'[BANK[i]]}${ROW[i] + 1}`;

// ───────────────────────────── phasing ─────────────────────────────

/** The crankshafts, by the banks that meet at them. */
export const AB = 0;
export const BC = 1;
export const CA = 2;
export const CRANK_NAMES = ['AB', 'BC', 'CA'];
/** Which way each turns: +1 clockwise seen from the free end. The lowest is the odd one out. */
export const CRANK_DIR = [1, 1, -1];
/** The crankshaft at the exhaust end of each bank, and the one at its inlet end. */
export const EXHAUST_CRANK = [CA, AB, BC];
export const INLET_CRANK = [AB, BC, CA];

/**
 * The exhaust piston runs this many degrees of crank ahead of the inlet
 * piston in the same cylinder.
 *
 * The angle is not a matter of taste: the triangle fixes it. Each crank pin
 * carries the rod of an exhaust piston of one bank and of an inlet piston of
 * the next, and the two banks stand 60 degrees apart. Follow the pins once
 * round the triangle, corner by corner, and the leads and the corners have to
 * add up to whole turns: 3 x lead + 60 (or - 60) for each crankshaft, by the
 * way it turns. With all three turning the same way that comes out only for a
 * lead of 60 degrees, far too much. With one of them turning back it is 20.
 */
export const LEAD = 20;

/** Crank angle at which the first cylinder of each bank fires: the three of a row follow at 40 degrees. */
const BANK_FIRE = [80, 40, 0];
/** The six throws of each crankshaft stand 60 degrees apart; the rows fire in the order 1-5-3-4-2-6. */
const ROW_ORDER = [1, 5, 3, 4, 2, 6];
export const ROW_FIRE: number[] = (() => {
  const a = new Array<number>(PER_BANK).fill(0);
  ROW_ORDER.forEach((n, k) => (a[n - 1] = k * 60));
  return a;
})();

/** Crank angle (deg, 0..360) at which each cylinder is at its smallest volume, about to fire. Eighteen angles, 20 degrees apart. */
export const FIRE_ANGLE: number[] = Array.from({ length: N_CYL }, (_, i) => (BANK_FIRE[BANK[i]] + ROW_FIRE[ROW[i]]) % 360);
/** All eighteen in the order they fire, as indices: C1 A6 B1 C5 A1 B5 ... */
export const FIRING_SEQUENCE: number[] = Array.from({ length: N_CYL }, (_, i) => i).sort((a, b) => FIRE_ANGLE[a] - FIRE_ANGLE[b]);

/** Direction of the axis of each bank from its exhaust end to its inlet end, rad from +X about +Z. */
export const BANK_AXIS = [120 * DEG, 0, -120 * DEG];

/** Direction in which the crank pin of a row points, rad from +X about +Z, for a crank angle in radians. */
export function pinAngle(crank: number, row: number, crankRad: number): number {
  // the pin points along its cylinder when the piston is at its inner dead centre;
  // for the exhaust piston that is half the lead before the cylinder fires
  const bank = EXHAUST_CRANK.indexOf(crank);
  const at = (BANK_FIRE[bank] + ROW_FIRE[row] - LEAD / 2) * DEG;
  return BANK_AXIS[bank] - CRANK_DIR[crank] * (crankRad - at);
}

// ───────────────────────────── the triangle ─────────────────────────────

/** Distance between two crankshafts, which is the length of a bank from crank to crank. */
export const TRIANGLE = 1.2;
/** The crankshafts, round the middle of the triangle. */
export const CRANK_POS: [x: number, y: number][] = [
  [-TRIANGLE / 2, TRIANGLE / (2 * Math.sqrt(3))],
  [TRIANGLE / 2, TRIANGLE / (2 * Math.sqrt(3))],
  [0, -TRIANGLE / Math.sqrt(3)],
];

/** Distance between neighbouring cylinders of a bank. */
export const CYL_SPACING = 0.265;
export const ROW_Z: number[] = Array.from({ length: PER_BANK }, (_, j) => (2.5 - j) * CYL_SPACING);

/** How far a piston has moved out from its inner dead centre, for the angle of its own crank past it (rad). */
export const pistonTravel = (theta: number): number => sliderTravel(theta, CRANK_R, ROD);

const HALF_LEAD = (LEAD / 2) * DEG;
/** Travel of the exhaust piston and of the inlet piston for a cycle angle in rad (0 = smallest volume). */
export const exhaustTravel = (a: number): number => pistonTravel(a + HALF_LEAD);
export const inletTravel = (a: number): number => pistonTravel(a - HALF_LEAD);

/** The space between the crowns if both pistons stood at their inner dead centres together, which they never do. */
export const DEAD_GAP = ((): number => {
  const least = exhaustTravel(0) + inletTravel(0);
  const most = exhaustTravel(Math.PI) + inletTravel(Math.PI);
  return (most - COMPRESSION_RATIO * least) / (COMPRESSION_RATIO - 1);
})();
/** Distance from a crankshaft to the crown of its piston at the inner dead centre. */
export const CROWN_IDC = (TRIANGLE - DEAD_GAP) / 2;
/** Distance from the piston pin to the crown. */
export const COMPRESSION_HEIGHT = CROWN_IDC - CRANK_R - ROD;

export function cylinderVolume(a: number): number {
  return PISTON_AREA * (DEAD_GAP + exhaustTravel(a) + inletTravel(a));
}

// ───────────────────────────── ports ─────────────────────────────

export interface PortSpec {
  /** opening and closing, degrees of cycle angle (0 = smallest volume) */
  open: number;
  close: number;
  /** travel at which the crown reaches the edge of the ports, m */
  edge: number;
  /** how many there are round the liner, and which share of its circumference they take */
  count: number;
  share: number;
}

const port = (half: number, lead: number, count: number, share: number): PortSpec => ({
  open: 180 - lead - half,
  close: 180 - lead + half,
  edge: pistonTravel((180 - half) * DEG),
  count,
  share,
});

/**
 * Nine exhaust ports, open while the exhaust piston is within 68 degrees of
 * its outer dead centre, and fourteen inlet ports, open within 53.5 degrees
 * of the inlet piston's. With the lead between the pistons the exhaust opens
 * 34.5 degrees before the inlet, both are open together for 101.5 degrees, and
 * the exhaust closes first: for the last 5.5 degrees the blower fills a
 * cylinder that is shut at the other end.
 */
export const EXHAUST = port(68, LEAD / 2, 9, 0.62);
export const INLET = port(53.5, -LEAD / 2, 14, 0.66);
/** Length of the ports along the liner: they end where the crown stands at the outer dead centre. */
export const EXHAUST_HEIGHT = STROKE - EXHAUST.edge;
export const INLET_HEIGHT = STROKE - INLET.edge;

/** Port area uncovered (m2) for a travel of the piston that covers it. */
export const portArea = (p: PortSpec, travel: number): number => Math.PI * BORE * p.share * clamp(travel - p.edge, 0, STROKE - p.edge);

/** Where in its two-stroke cycle a cylinder is, for a cycle angle in degrees. */
export type Phase = 'power' | 'blowdown' | 'scavenge' | 'fill' | 'compression';
export function phaseOf(deg: number): Phase {
  if (deg < EXHAUST.open) return 'power';
  if (deg < INLET.open) return 'blowdown';
  if (deg < EXHAUST.close) return 'scavenge';
  if (deg < INLET.close) return 'fill';
  return 'compression';
}

/** Cycle angle (deg, 0..360) of a cylinder for a crank angle in radians. */
export const cycleAngleDeg = (crankRad: number, cyl: number): number => wrap(crankRad / DEG - FIRE_ANGLE[cyl], 360);

// ───────────────────────────── running ─────────────────────────────

/** Start of injection, degrees before the smallest volume. */
export const INJECTION_ADVANCE = 14;
/** Fuel per injection with the rack against its stop, kg. */
export const FUEL_MAX = 2.0e-4;
/** Crank angle one injection lasts, degrees, for a given fuel quantity. */
export const injectionDuration = (fuel: number): number => 5 + 17 * (fuel / FUEL_MAX);

export const IDLE_RPM = 600;
export const RATED_RPM = 1500;
export const OVERSPEED_RPM = 1725;
/** 1650 brake horsepower. */
export const RATED_POWER = 1230e3;

/** The blower wheel turns this much faster than the crankshafts. */
export const BLOWER_RATIO = 5.72;

/** Speed the governor holds for a position of the power handle, 0..1. The handle has no notches. */
export const handleRpm = (h: number): number => IDLE_RPM + (RATED_RPM - IDLE_RPM) * clamp01(h);
/** Share of the full output that the generator is asked for with it. */
export function handleLoad(h: number): number {
  const x = clamp01(h);
  return clamp01(x / 0.06) * lerp(0.07, 1, Math.pow(x, 1.7));
}

/** Water temperature at which the engine is taken off load, deg C. */
export const COOLANT_ALARM = 95;
/** The cylinder whose injector the "stuck shut" fault is on (B3), and the one whose liner cracks (C2). */
export const DEAD_CYL = 8;
export const CRACK_CYL = 13;

// ───────────────────────────── train ─────────────────────────────

/** A Class 55 has two of these engines, each with its generator. */
export const ENGINES_IN_LOCO = 2;
export const LOCO_MASS = 101e3;
/** One coach with its passengers. */
export const COACH_MASS = 37e3;
/** 100 mph */
export const LINE_SPEED = 44.7;
export const MPH = 0.44704;

/** Resistance to motion on the level, N: bearings, flanges, and air. */
export function trainResistance(v: number, coaches: number): number {
  const mass = LOCO_MASS + coaches * COACH_MASS;
  return mass * (0.013 + 0.00021 * v) + (5.2 + 0.85 * coaches) * v * v;
}
