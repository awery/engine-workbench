import { DEG, clamp01, wrap } from '../../core/mathx';

/**
 * Geometry and timing shared by the simulation and the 3D model, so that what
 * is drawn is exactly what is computed. Dimensions follow the Mazda 13B, the
 * two-rotor engine of the RX-7. Lengths in metres.
 *
 * Axes: +Z is the axis of the eccentric shaft pointing to the front of the
 * engine, +Y is up along the long axis of the housings, +X is the side of the
 * spark plugs; both ports are on -X. Seen from the front everything turns
 * clockwise, which is a negative rotation about +Z.
 *
 * Angles in the plane of a rotor count from +Y clockwise, as a clock does:
 * the point at angle `a` and radius `r` is (r sin a, r cos a).
 *
 * How it moves: the rotor's centre rides on a journal of the shaft that is
 * `ECC` off its axis, and the ring gear in the rotor rolls round a gear fixed
 * to the housing with two thirds as many teeth. So the rotor turns once while
 * the shaft turns three times, and its three corners all follow one curve, a
 * trochoid, which is the shape of the housing. Between the rotor and the
 * housing there are three chambers. Each opens and closes twice in a turn of
 * the rotor: enough for the four strokes, spread over three turns of the shaft.
 */

export const N_ROTORS = 2;
/** chambers of one rotor, and of the engine: chamber `i` is flank `i % 3` of rotor `floor(i / 3)` */
export const FLANKS = 3;
export const N_CH = N_ROTORS * FLANKS;

/** how far the rotor's centre is off the shaft's axis */
export const ECC = 0.015;
/** from the rotor's centre to the middle of the round tip of an apex seal, and the radius of that tip */
export const R_GEN = 0.103;
export const TIP = 0.002;
/** width of a rotor housing */
export const WIDTH = 0.08;
export const COMPRESSION_RATIO = 9;

/** One turn of a chamber through its four strokes: three turns of the shaft. */
export const CYCLE = 1080;
export const CYCLE_RAD = 6 * Math.PI;

/** What one chamber takes in, from the smallest to the largest it gets. */
export const V_DISP = 3 * Math.sqrt(3) * ECC * (R_GEN + TIP) * WIDTH;
export const V_CLEAR = V_DISP / (COMPRESSION_RATIO - 1);
/** As the maker counts it: one chamber for each rotor. */
export const V_DISP_TOTAL = V_DISP * N_ROTORS;

/**
 * Shaft angle (deg) at which each flank of a rotor is at firing top dead
 * centre, counted on that rotor's own journal: it then points at +X, and so
 * does the flank.
 */
const FLANK_FIRE = [90, 810, 450];
/** The same for all six chambers, on the shaft: the rear journal is half a turn ahead of the front one. */
export const FIRE_ANGLE: number[] = Array.from({ length: N_CH }, (_, i) => wrap(FLANK_FIRE[i % 3] - 180 * Math.floor(i / 3), CYCLE));
/** The chambers in the order they fire, one every half turn of the shaft. */
export const FIRING_ORDER: number[] = Array.from({ length: N_CH }, (_, i) => i).sort((a, b) => FIRE_ANGLE[a] - FIRE_ANGLE[b]);
/** What a chamber is called: front or rear rotor, and which of its three faces. */
export const chamberName = (i: number): string => `${i < FLANKS ? 'F' : 'R'}${[1, 3, 2][i % 3]}`;

export const IDLE_RPM = 750;
export const REDLINE_RPM = 7000;
/** where the buzzer sounds, and where the control unit cuts the fuel */
export const BUZZER_RPM = 6800;
export const LIMIT_RPM = 7400;

/** Where a chamber is in its cycle (deg, 0..1080, firing top dead centre at 0), for a shaft angle in radians. */
export function cycleDeg(shaftRad: number, chamber: number): number {
  return wrap(shaftRad / DEG - FIRE_ANGLE[chamber], CYCLE);
}

/** Volume of a chamber at a cycle angle (rad): it swells and shrinks as a pure sine, twice in three turns of the shaft. */
export const chamberVolume = (ca: number): number => V_CLEAR + 0.5 * V_DISP * (1 - Math.cos((2 / 3) * ca));
/** How fast it does so, m3 per radian of shaft. */
export const volumeRate = (ca: number): number => (V_DISP / 3) * Math.sin((2 / 3) * ca);

// ───────────────────────────── the plane of a rotor ─────────────────────────────

export type P2 = [x: number, y: number];

/** Shaft angle on a rotor's own journal: the rear rotor is half a turn ahead of the front one. */
export const journalAngle = (shaftRad: number, rotor: number): number => shaftRad + rotor * Math.PI;

export const rotorCentre = (journal: number): P2 => [ECC * Math.sin(journal), ECC * Math.cos(journal)];

/**
 * The bore of the housing. `a` is the direction (rad) in which the rotor's
 * corner points as it passes there, `off` a distance outward from the running
 * surface. The seal's round tip rolls along inside, so the surface lies `TIP`
 * outside the curve that the middle of the tip follows.
 */
export function bore(a: number, off = 0): P2 {
  const x = ECC * Math.sin(3 * a) + R_GEN * Math.sin(a);
  const y = ECC * Math.cos(3 * a) + R_GEN * Math.cos(a);
  const dx = 3 * ECC * Math.cos(3 * a) + R_GEN * Math.cos(a);
  const dy = -3 * ECC * Math.sin(3 * a) - R_GEN * Math.sin(a);
  const l = Math.hypot(dx, dy);
  const d = TIP + off;
  return [x - (dy / l) * d, y + (dx / l) * d];
}

/** Direction square to the bore there, pointing outward. */
export function boreNormal(a: number): P2 {
  const p = bore(a);
  const q = bore(a, 1);
  return [q[0] - p[0], q[1] - p[1]];
}

/**
 * The flanks of the rotor are arcs of a circle from corner to corner. At top
 * dead centre the middle of a flank comes within `CLEARANCE` of the housing's
 * waist.
 */
export const CLEARANCE = 0.0006;
/** from the rotor's centre to a corner of the body, behind the seal, and to the middle of a flank */
export const CORNER = R_GEN - 0.0006;
export const FLANK_MID = R_GEN + TIP - 2 * ECC - CLEARANCE;
const HALF_CHORD = CORNER * Math.sin(Math.PI / 3);
const SAGITTA = FLANK_MID - CORNER * Math.cos(Math.PI / 3);
/** radius of the arc, and the distance of its centre behind the rotor's centre */
export const FLANK_R = (HALF_CHORD * HALF_CHORD + SAGITTA * SAGITTA) / (2 * SAGITTA);
export const FLANK_C = FLANK_R - FLANK_MID;

/** From the rotor's centre to its outline, in a direction `g` (rad) from the middle of a flank, within ±60 degrees. */
export function flankRadius(g: number): number {
  const c = Math.cos(g);
  const s = FLANK_C * Math.sin(g);
  return -FLANK_C * c + Math.sqrt(FLANK_R * FLANK_R - s * s);
}

/** Outline of a rotor drawn about its centre with its first corner up, `n` points to a flank. */
export function rotorOutline(n = 40, inset = 0): P2[] {
  const pts: P2[] = [];
  for (let k = 0; k < FLANKS; k++) {
    for (let i = 0; i < n; i++) {
      const g = ((i / n) * 120 - 60) * DEG;
      const a = (60 + 120 * k) * DEG + g;
      const r = flankRadius(g) - inset;
      pts.push([r * Math.sin(a), r * Math.cos(a)]);
    }
  }
  return pts;
}

/** Signed distance from the outline of the rotor on its journal, along the line from its centre: negative inside. */
export function outsideRotor(p: P2, journal: number): number {
  const c = rotorCentre(journal);
  const dx = p[0] - c[0];
  const dy = p[1] - c[1];
  // direction from the middle of the nearest flank: the first corner points at a third of the journal's angle
  const g = wrap(Math.atan2(dx, dy) - journal / 3, (2 * Math.PI) / 3) - Math.PI / 3;
  return Math.hypot(dx, dy) - flankRadius(g);
}

// ───────────────────────────── ports ─────────────────────────────

/** When a port opens and shuts for a chamber, by its cycle angle: the chamber is largest at 270 and 810, smallest at 0 and 540. */
export interface PortTiming {
  open: number;
  close: number;
}

/** 71 degrees before the chamber is largest, to 48 after it is smallest. */
export const EXHAUST: PortTiming = { open: 270 - 71, close: 540 + 48 };
/** 32 degrees after it is smallest, to 50 after it is largest. */
export const INTAKE: PortTiming = { open: 540 + 32, close: 810 + 50 };

/** The corner ahead of a chamber, and the one behind it, as directions in the housing (rad). */
export const leadingCorner = (caDeg: number): number => (150 + caDeg / 3) * DEG;
export const trailingCorner = (caDeg: number): number => (30 + caDeg / 3) * DEG;

/**
 * The exhaust port is a window in the running surface. It opens to a chamber
 * when the corner ahead of the chamber uncovers its first edge, and shuts when
 * the corner behind the chamber has passed its second: the timing is where the
 * window stands.
 */
export const EXHAUST_PORT = { a0: leadingCorner(EXHAUST.open), a1: trailingCorner(EXHAUST.close), width: 0.062 };

function lengthAlong(a0: number, a1: number): number {
  let l = 0;
  let p = bore(a0);
  for (let i = 1; i <= 20; i++) {
    const q = bore(a0 + ((a1 - a0) * i) / 20);
    l += Math.hypot(q[0] - p[0], q[1] - p[1]);
    p = q;
  }
  return l;
}

/** The whole window, its corners rounded off, m2. */
export const EXHAUST_AREA = 0.93 * EXHAUST_PORT.width * lengthAlong(EXHAUST_PORT.a0, EXHAUST_PORT.a1);
/** Shaft angle in which a corner sweeps across the window. */
const EXHAUST_SWEEP = (3 * (EXHAUST_PORT.a1 - EXHAUST_PORT.a0)) / DEG;

/** Open area of the exhaust port to a chamber, m2. */
export function exhaustArea(caDeg: number): number {
  if (caDeg <= EXHAUST.open || caDeg >= EXHAUST.close) return 0;
  return EXHAUST_AREA * Math.min(1, (caDeg - EXHAUST.open) / EXHAUST_SWEEP, (EXHAUST.close - caDeg) / EXHAUST_SWEEP);
}

/**
 * The intake ports are windows in the side walls, one at each side of the
 * rotor. No corner passes over them: it is the flank itself that uncovers them
 * and covers them again. A window with a given timing can lie only where the
 * rotor covers it both when the port is to open and when it has shut. Its
 * outer edge keeps clear of the housing's surface, so that the seals at the
 * rotor's corners never lose their footing, its inner edge clear of the oil
 * seals.
 */
export const SIDE_PORT: { centre: P2; outline: P2[] } = (() => {
  // flank 0 on the front journal, whose cycle starts at 90 degrees of shaft
  const at = (ca: number) => (ca + FLANK_FIRE[0]) * DEG;
  const allowed = (p: P2): boolean => outsideRotor(p, at(INTAKE.open)) <= 0 && outsideRotor(p, at(INTAKE.close)) <= 0 && insideBore(p, 0.007) && Math.hypot(p[0], p[1]) > 0.0745;
  // the middle of what is allowed: a corner of the housing, up on the intake side
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let x = -0.11; x < 0.0; x += 0.001) {
    for (let y = 0; y < 0.125; y += 0.001) {
      if (!allowed([x, y])) continue;
      sx += x;
      sy += y;
      n++;
    }
  }
  const centre: P2 = [sx / n, sy / n];
  const outline: P2[] = [];
  const rays = 48;
  for (let k = 0; k < rays; k++) {
    const a = (k / rays) * 2 * Math.PI;
    let r = 0;
    while (r < 0.028 && allowed([centre[0] + (r + 0.0005) * Math.sin(a), centre[1] + (r + 0.0005) * Math.cos(a)])) r += 0.0005;
    outline.push([centre[0] + r * Math.sin(a), centre[1] + r * Math.cos(a)]);
  }
  return { centre, outline };
})();

/** Whether a point lies inside the bore by at least `margin`. */
export function insideBore(p: P2, margin = 0): boolean {
  // the direction from the shaft is close to the bore's own parameter; look for the nearest point of the bore round it
  const guess = Math.atan2(p[0], p[1]);
  let best = Infinity;
  let side = 0;
  for (let k = -12; k <= 12; k++) {
    const a = guess + k * 2 * DEG;
    const q = bore(a);
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < best) {
      best = d;
      const nrm = boreNormal(a);
      side = (p[0] - q[0]) * nrm[0] + (p[1] - q[1]) * nrm[1];
    }
  }
  return side < 0 && best >= margin;
}

function polygonArea(pts: P2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    s += x0 * y1 - x1 * y0;
  }
  return Math.abs(s) / 2;
}

/** The two side ports of a rotor together, m2. */
export const INTAKE_AREA = 2 * polygonArea(SIDE_PORT.outline);

/** Share of the side ports that a chamber sees, every 4 degrees from opening to closing: found by letting the rotor pass over them. */
const INTAKE_SHARE: number[] = (() => {
  const grid: P2[] = [];
  const o = SIDE_PORT.outline;
  const c = SIDE_PORT.centre;
  // points spread evenly over the window: rings about its centre, each standing for its share of the area
  for (let ring = 0; ring < 6; ring++) for (const p of o) grid.push([c[0] + (p[0] - c[0]) * Math.sqrt((ring + 0.5) / 6), c[1] + (p[1] - c[1]) * Math.sqrt((ring + 0.5) / 6)]);
  const steps = Math.round((INTAKE.close - INTAKE.open) / 4);
  return Array.from({ length: steps + 1 }, (_, k) => {
    const j = (INTAKE.open + 4 * k + FLANK_FIRE[0]) * DEG;
    let open = 0;
    for (const p of grid) if (outsideRotor(p, j) > 0) open++;
    return open / grid.length;
  });
})();

/** Open area of the two side ports to a chamber, m2. */
export function intakeArea(caDeg: number): number {
  const x = (caDeg - INTAKE.open) / 4;
  if (x <= 0 || x >= INTAKE_SHARE.length - 1) return 0;
  const k = Math.floor(x);
  return INTAKE_AREA * (INTAKE_SHARE[k] + (INTAKE_SHARE[k + 1] - INTAKE_SHARE[k]) * (x - k));
}

// ───────────────────────────── the chamber's shape ─────────────────────────────

/** Area of a chamber as drawn, between flank and housing, m2: for checking the model against `chamberVolume`. */
export function drawnArea(caDeg: number, n = 160): number {
  const j = (caDeg + FLANK_FIRE[0]) * DEG;
  const c = rotorCentre(j);
  const a0 = trailingCorner(caDeg);
  const a1 = leadingCorner(caDeg);
  const pts: P2[] = [];
  for (let i = 0; i <= n; i++) pts.push(bore(a0 + ((a1 - a0) * i) / n));
  for (let i = n; i >= 0; i--) {
    const g = ((i / n) * 120 - 60) * DEG;
    const a = (90 + caDeg / 3) * DEG + g;
    const r = flankRadius(g);
    pts.push([c[0] + r * Math.sin(a), c[1] + r * Math.cos(a)]);
  }
  return polygonArea(pts);
}

/**
 * The recess in each flank, a shallow tub that holds most of the charge when
 * the chamber is smallest and lets the flame through past the waist of the
 * housing. Its flat floor lies `floor` from the rotor's centre: as deep as it
 * takes to give the compression ratio.
 */
export const RECESS = (() => {
  const half = 0.048;
  const width = 0.05;
  const want = V_CLEAR - drawnArea(0) * WIDTH;
  const volume = (floor: number) => {
    let v = 0;
    const n = 60;
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.5) / n) * 2 * half - half;
      v += Math.max(0, Math.sqrt(FLANK_R * FLANK_R - t * t) - FLANK_C - floor) * ((2 * half) / n) * width;
    }
    return v;
  };
  let lo = FLANK_MID - 0.03;
  let hi = FLANK_MID;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (volume(mid) > want) lo = mid;
    else hi = mid;
  }
  return { half, width, floor: (lo + hi) / 2 };
})();

// ───────────────────────────── plugs ─────────────────────────────

/**
 * Two plugs to a rotor, either side of the housing's waist: the trailing one
 * above it, the leading one below, ahead in the way the charge is moving. The
 * charge is swept along with the rotor, so the flame of the leading plug does
 * most of the work, and the one behind it catches what lags.
 */
export const PLUG = { trailing: 77 * DEG, leading: 100 * DEG };

/** Pedal travel to throttle opening: gentle at first. */
export const plateFor = (pedal: number): number => Math.pow(clamp01(pedal / 0.7), 1.9);
