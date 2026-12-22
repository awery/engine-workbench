import { DEG, TAU } from '../../core/mathx';

/**
 * Geometry and timing shared by the simulation and the 3D model, so that what
 * is drawn is exactly what is computed. Dimensions follow a Pratt & Whitney
 * R-985 class engine: nine cylinders of 5 3/16 in bore and stroke (16.2 litres),
 * 6 : 1 compression, a single-speed supercharger geared 10 : 1, 450 hp for
 * take-off at 2300 rpm and 36.5 inHg. Lengths in metres.
 *
 * Axes: +Z is the crankshaft axis pointing forward to the propeller, +Y is up,
 * +X is to the left seen from the cockpit. Seen from the cockpit the crankshaft
 * turns clockwise, which is a positive rotation about +Z. The cylinders stand
 * in the plane z = 0 and are numbered clockwise from the top, also seen from
 * the cockpit: cylinder 1 points straight up, cylinder 5 and 6 straddle the
 * bottom.
 */

export const N_CYL = 9;

export const BORE = 0.13176;
export const STROKE = 0.13176;
export const CRANK_R = STROKE / 2;
export const COMPRESSION_RATIO = 6.0;

export const PISTON_AREA = (Math.PI / 4) * BORE * BORE;
/** swept volume of the master cylinder; the others differ by a fraction of a percent */
export const V_DISP = PISTON_AREA * STROKE;
/** chamber volume above the master piston at its top dead centre, the same in every head */
export const V_CLEAR = V_DISP / (COMPRESSION_RATIO - 1);

/** Direction of each cylinder axis: k x 40 degrees clockwise from the top, seen from behind. */
export const CYL_ANGLE = Array.from({ length: N_CYL }, (_, k) => k * 40 * DEG);

/** Unit vector along cylinder k, outward from the crank axis. */
export function cylDir(k: number): { x: number; y: number } {
  const a = CYL_ANGLE[k];
  return { x: -Math.sin(a), y: Math.cos(a) };
}

/**
 * Crank angle (deg, 0..720) at which each cylinder would be at firing top dead
 * centre if every piston were driven by its own rod. Firing order
 * 1-3-5-7-9-2-4-6-8: the pin passes every cylinder once a turn, and fires
 * every other one, so the odd cylinders fire on the first turn and the even
 * ones on the second, one every 80 degrees.
 */
export const FIRE_ANGLE = Array.from({ length: N_CYL }, (_, k) => (k % 2 === 0 ? 40 * k : 360 + 40 * k));
export const FIRING_ORDER = [0, 2, 4, 6, 8, 1, 3, 5, 7];

// ───────────────────────────── master and link rods ─────────────────────────────

/** The master rod's piston is in cylinder 1. */
export const MASTER_CYL = 0;
/** big end to piston pin of the master rod */
export const MASTER_ROD = 0.2794;
/** distance of the eight knuckle pins from the centre of the master rod's big end */
export const KNUCKLE_R = 0.0635;
/**
 * Knuckle pin to piston pin of the eight link rods, all alike. Chosen so that,
 * on average, the link-rod pistons rise as far as the master piston; one by
 * one they do not (see `TOP`).
 */
export const LINK_ROD = 0.2171;

/** Positions of the running gear at one crank angle, in the plane of the cylinders. */
export interface RodState {
  /** centre of the crank pin */
  pin: { x: number; y: number };
  /** angle of the master rod, rad from +Y, positive about +Z (as the cylinders) */
  masterAngle: number;
  /** knuckle pin centres, by cylinder (index 0 unused: the master rod's own piston) */
  knuckle: { x: number; y: number }[];
  /** distance of each piston pin from the crank axis, along its cylinder */
  s: number[];
  /** angle of each rod from its cylinder axis, rad, positive about +Z */
  rodAngle: number[];
}

export function makeRodState(): RodState {
  return {
    pin: { x: 0, y: 0 },
    masterAngle: 0,
    knuckle: Array.from({ length: N_CYL }, () => ({ x: 0, y: 0 })),
    s: new Array<number>(N_CYL).fill(0),
    rodAngle: new Array<number>(N_CYL).fill(0),
  };
}

/**
 * The exact kinematics of the articulated rods at crank angle `theta` (rad,
 * positive about +Z; zero with the pin toward cylinder 1). Only the master rod
 * moves like an ordinary connecting rod. The link rods ride on knuckle pins in
 * the master rod's big end, which swings as the master rod tilts, so each link
 * rod piston follows a slightly different path from its neighbours.
 */
export function rodKinematics(theta: number, out: RodState = makeRodState()): RodState {
  const R = CRANK_R;
  const L = MASTER_ROD;
  const sn = Math.sin(theta);
  const cs = Math.cos(theta);
  const cx = -R * sn;
  const cy = R * cs;
  out.pin.x = cx;
  out.pin.y = cy;
  // master piston pin on the +Y axis
  const s0 = R * cs + Math.sqrt(L * L - R * R * sn * sn);
  out.s[0] = s0;
  // unit vector of the master rod, big end to small end, and its normal (turned +90 deg about Z)
  const mx = -cx / L;
  const my = (s0 - cy) / L;
  const nx = -my;
  const ny = mx;
  out.masterAngle = Math.atan2(-mx, my);
  out.rodAngle[0] = out.masterAngle;
  out.knuckle[0].x = cx;
  out.knuckle[0].y = cy;
  for (let k = 1; k < N_CYL; k++) {
    const a = CYL_ANGLE[k];
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // the knuckle pin sits on the big end in the direction of its cylinder at top dead centre of cylinder 1
    const px = cx + KNUCKLE_R * (ca * mx + sa * nx);
    const py = cy + KNUCKLE_R * (ca * my + sa * ny);
    out.knuckle[k].x = px;
    out.knuckle[k].y = py;
    const ex = -sa;
    const ey = ca;
    const pe = px * ex + py * ey;
    const pp = px * px + py * py;
    const s = pe + Math.sqrt(LINK_ROD * LINK_ROD - pp + pe * pe);
    out.s[k] = s;
    // the rod's lean from its cylinder axis comes from how far the knuckle pin lies to one side of that axis
    const side = px * ey - py * ex;
    out.rodAngle[k] = Math.asin(Math.max(-1, Math.min(1, side / LINK_ROD)));
  }
  return out;
}

// ───────────────────────────── tables for the simulation ─────────────────────────────

const STEPS = 1440; // a quarter of a degree
const S_TAB = new Float64Array(N_CYL * (STEPS + 1));
const DS_TAB = new Float64Array(N_CYL * (STEPS + 1));
{
  const st = makeRodState();
  for (let i = 0; i <= STEPS; i++) {
    rodKinematics((i / STEPS) * TAU, st);
    for (let k = 0; k < N_CYL; k++) S_TAB[k * (STEPS + 1) + i] = st.s[k];
  }
  const h = TAU / STEPS;
  for (let k = 0; k < N_CYL; k++) {
    const o = k * (STEPS + 1);
    for (let i = 0; i <= STEPS; i++) {
      const a = S_TAB[o + (i === 0 ? STEPS - 1 : i - 1)];
      const b = S_TAB[o + (i === STEPS ? 1 : i + 1)];
      DS_TAB[o + i] = (b - a) / (2 * h);
    }
  }
}

function lookup(tab: Float64Array, k: number, theta: number): number {
  let u = (theta / TAU) % 1;
  if (u < 0) u += 1;
  const f = u * STEPS;
  const i = Math.floor(f);
  const o = k * (STEPS + 1) + i;
  return tab[o] + (tab[o + 1] - tab[o]) * (f - i);
}

/** Distance of cylinder k's piston pin from the crank axis, at crank angle theta (rad). */
export function pinDistance(k: number, theta: number): number {
  return lookup(S_TAB, k, theta);
}

/** Highest and lowest piston pin positions, the true top dead centre and the stroke of each cylinder. */
export const TOP: number[] = [];
export const BOTTOM: number[] = [];
/** how far each cylinder's true top dead centre lies from its nominal angle, deg (positive: later) */
export const TDC_OFFSET: number[] = [];
export const STROKE_OF: number[] = [];
{
  for (let k = 0; k < N_CYL; k++) {
    let hi = -1;
    let lo = 9;
    let at = 0;
    for (let i = 0; i < STEPS; i++) {
      const s = S_TAB[k * (STEPS + 1) + i];
      if (s > hi) {
        hi = s;
        at = i;
      }
      if (s < lo) lo = s;
    }
    // refine the peak with a parabola through the neighbours
    const o = k * (STEPS + 1);
    const y0 = S_TAB[o + (at === 0 ? STEPS - 1 : at - 1)];
    const y1 = S_TAB[o + at];
    const y2 = S_TAB[o + at + 1];
    const d = (0.5 * (y0 - y2)) / (y0 - 2 * y1 + y2);
    const peakDeg = ((at + d) / STEPS) * 360;
    TOP.push(y1 - 0.25 * (y0 - y2) * d);
    BOTTOM.push(lo);
    STROKE_OF.push(TOP[k] - lo);
    let off = peakDeg - CYL_ANGLE[k] / DEG;
    off = ((off + 540) % 360) - 180;
    TDC_OFFSET.push(off);
  }
}

/** Where the master piston's pin stands at top dead centre; the heads are all set for it. */
export const S_TOP = TOP[MASTER_CYL];

/** Volume of cylinder k at crank angle theta (rad). */
export function cylinderVolume(k: number, theta: number): number {
  return V_CLEAR + PISTON_AREA * (S_TOP - lookup(S_TAB, k, theta));
}

/** dV/dtheta of cylinder k, m3 per rad. */
export function volumeRate(k: number, theta: number): number {
  return -PISTON_AREA * lookup(DS_TAB, k, theta);
}

/** Compression ratio of each cylinder, as the link rods leave it. */
export const CR_OF = Array.from({ length: N_CYL }, (_, k) => {
  const vMin = V_CLEAR + PISTON_AREA * (S_TOP - TOP[k]);
  return (vMin + PISTON_AREA * STROKE_OF[k]) / vMin;
});

/** Smallest volume of each cylinder, at its own top dead centre. */
export const V_MIN_OF = Array.from({ length: N_CYL }, (_, k) => V_CLEAR + PISTON_AREA * (S_TOP - TOP[k]));

// ───────────────────────────── piston, head and valves ─────────────────────────────

/** Piston pin to piston crown. */
export const COMPRESSION_HEIGHT = 0.058;
/** Distance from the crank axis to the base of the head's dome: the master piston's crown at top dead centre. */
export const DECK = S_TOP + COMPRESSION_HEIGHT;

export interface ValveSpec {
  /** opening and closing, degrees of cycle angle (0 = firing top dead centre) */
  open: number;
  close: number;
  /** maximum lift, m */
  lift: number;
  /** head diameter, m */
  dia: number;
  /** +1 the valve leans toward the front of the head, -1 toward the back */
  side: 1 | -1;
}

/** Intake at the back of the head, fed from the supercharger: opens 18 deg before top centre, closes 64 deg after bottom centre. */
export const INTAKE: ValveSpec = { open: 342, close: 604, lift: 0.0125, dia: 0.054, side: -1 };
/** Exhaust at the front, in the cooling air: opens 70 deg before bottom centre, closes 15 deg after top centre. */
export const EXHAUST: ValveSpec = { open: 110, close: 375, lift: 0.0122, dia: 0.05, side: 1 };
/** Both valves lean 30 degrees from the cylinder axis, in a hemispherical head. */
export const VALVE_TILT = 30 * DEG;

/** Magneto timing, degrees before each cylinder's own top dead centre (the breaker cam is compensated for the link rods). */
export const SPARK_ADVANCE = 20;
/** The booster coil's spark comes through the left magneto's trailing electrode, just before top centre. */
export const BOOSTER_ADVANCE = 2;

// ───────────────────────────── cam ring ─────────────────────────────

/**
 * One ring with an intake track and an exhaust track of four lobes each,
 * turning at one eighth of crank speed against the crankshaft. Nine cylinders
 * need one valve event each per two turns: a lobe every 90 degrees, met by the
 * tappets 40 degrees apart as the ring turns back under them, serves them in
 * firing order.
 */
export const CAM_LOBES = 4;
export const CAM_RATIO = -1 / 8;

/** Turn of the cam ring for a crank angle (rad), zero with cylinder 1 at firing top centre. */
export function camRingAngle(theta: number): number {
  return theta * CAM_RATIO;
}

// ───────────────────────────── supercharger, propeller ─────────────────────────────

/** Impeller speed over crankshaft speed. */
export const BLOWER_RATIO = 10;
/** Impeller tip radius, chosen with its slip and efficiency to give the published take-off manifold pressure. */
export const IMPELLER_R = 0.072;

export const PROP_DIAMETER = 2.59;
export const PROP_RADIUS = PROP_DIAMETER / 2;
export const PROP_BLADES = 2;
/** Counterweight propeller: oil pressure turns the blades to fine pitch, the counterweights to coarse. */
export const PITCH_MIN = 11.5;
export const PITCH_MAX = 24;
export const PITCH_MANUAL_MIN = 0;
export const PITCH_MANUAL_MAX = 35;

export const RATED_RPM = 2300;

// ───────────────────────────── helpers ─────────────────────────────

/** Valve lift (m) at a cycle angle in degrees (0..720). */
export function valveLift(v: ValveSpec, cycleDeg: number): number {
  let a = cycleDeg;
  if (a < v.open && a + 720 < v.close) a += 720;
  if (a <= v.open || a >= v.close) return 0;
  const s = (a - v.open) / (v.close - v.open);
  return v.lift * Math.pow(Math.sin(Math.PI * s), 1.5);
}

/** Cycle angle (deg, 0..720) of a cylinder for a crank angle in radians, counted from its nominal top centre. */
export function cycleAngleDeg(crankRad: number, cyl: number): number {
  let a = crankRad / DEG - FIRE_ANGLE[cyl];
  a %= 720;
  if (a < 0) a += 720;
  return a;
}

export type Stroke = 'power' | 'exhaust' | 'intake' | 'compression';
export function strokeOf(cycleDeg: number): Stroke {
  if (cycleDeg < 180) return 'power';
  if (cycleDeg < 360) return 'exhaust';
  if (cycleDeg < 540) return 'intake';
  return 'compression';
}

/**
 * Which magneto fires which plug. Each head has a plug in front and one
 * behind; the right magneto fires the front plugs and the left magneto the
 * rear ones, so a dead magneto leaves one plug firing in each cylinder.
 * Plug index 0 = the front plug, 1 = the rear plug.
 */
export function plugOfMagneto(mag: 'L' | 'R'): 0 | 1 {
  return mag === 'L' ? 1 : 0;
}

/** The cylinders that hang below the crankcase, where oil drains when the engine stands. */
export const LOWER_CYLINDERS = [3, 4, 5, 6];
/** Share of the oil that settles in each cylinder, by how far below the crank it hangs. */
export const DRAIN_SHARE = [0, 0, 0.04, 0.42, 1, 1, 0.42, 0.04, 0];
