import { DEG, clamp, smoothstep } from '../../core/mathx';

/**
 * Geometry and timing of the low-speed marine diesel, shared by the
 * simulation and the 3D model. Dimensions follow the 50 cm bore class of
 * two-stroke crosshead engines that drive bulk carriers and small tankers
 * directly, with no gearbox and no clutch: six cylinders, a stroke four times
 * the bore, one exhaust valve in each cylinder cover and a ring of air ports
 * at the bottom of each liner. Lengths in metres, true size (the model draws
 * them smaller, see `model/layout.ts`).
 *
 * Axes: +Z is the crankshaft axis pointing forward (cylinder 1 is at the
 * forward end, the propeller far aft), +Y is up, +X is the camshaft side and
 * -X the exhaust side. Running ahead, the crankshaft turns clockwise seen
 * from forward: a part on the crank is drawn at `rotation.z = -theta`.
 */

export const N_CYL = 6;

export const BORE = 0.5;
export const STROKE = 2.0;
export const CRANK_R = STROKE / 2;
export const ROD = 2.05;
/** Whole-stroke compression ratio. The air is only trapped once the exhaust valve has closed, a quarter of the way up. */
export const COMPRESSION_RATIO = 20;

export const PISTON_AREA = (Math.PI / 4) * BORE * BORE;
export const V_DISP = PISTON_AREA * STROKE;
export const V_CLEAR = V_DISP / (COMPRESSION_RATIO - 1);
export const V_DISP_TOTAL = V_DISP * N_CYL;

/** One cylinder fires every 60 degrees, in this order when running ahead; astern the order runs backwards. */
export const FIRING_ORDER = [1, 5, 3, 4, 2, 6];
/** Crank angle (deg, 0..360) at which each cylinder is at top dead centre, running ahead. */
export const FIRE_ANGLE: number[] = (() => {
  const a = new Array<number>(N_CYL).fill(0);
  FIRING_ORDER.forEach((n, k) => (a[n - 1] = k * 60));
  return a;
})();

/** Distance between neighbouring cylinders. */
export const CYL_SPACING = 0.88;
export const CYL_Z: number[] = Array.from({ length: N_CYL }, (_, i) => (2.5 - i) * CYL_SPACING);

/** Piston travel down from TDC for a crank angle measured from that cylinder's TDC (rad). */
export function pistonTravel(theta: number): number {
  const s = Math.sin(theta);
  return CRANK_R * (1 - Math.cos(theta)) + ROD - Math.sqrt(ROD * ROD - CRANK_R * CRANK_R * s * s);
}

export function cylinderVolume(theta: number): number {
  return V_CLEAR + PISTON_AREA * pistonTravel(theta);
}

/**
 * The scavenge ports: a ring of slots through the liner wall, uncovered by
 * the piston crown itself for 40 degrees either side of bottom dead centre.
 */
export const SCAVENGE = { open: 140, close: 220 };
/** Piston travel at which the crown reaches the top edge of the ports. */
export const PORT_TOP = pistonTravel(SCAVENGE.open * DEG);
export const PORT_HEIGHT = STROKE - PORT_TOP;
/** Share of the liner's circumference that is port and not bar. */
export const PORT_SHARE = 0.62;
/** Port area uncovered (m2) for a piston travel. */
export function portArea(travel: number): number {
  return Math.PI * BORE * PORT_SHARE * clamp(travel - PORT_TOP, 0, PORT_HEIGHT);
}

/**
 * The exhaust valve: one, in the middle of the cylinder cover, pushed open by
 * oil from a cam-driven pump and closed by compressed air. It opens before the
 * ports so that the cylinder has blown down by the time the air comes in, and
 * closes after them.
 */
export const EXHAUST = { open: 110, close: 255, lift: 0.085, dia: 0.27, opening: 28, closing: 34 };
/**
 * Lift (m) at a crank angle in degrees past TDC, counted the way the engine
 * turns ahead. The cam is fixed on its shaft, so astern the valve opens 105
 * and closes 250 degrees past TDC of the engine's own turning: nearly the same.
 */
export function exhaustLift(deg: number): number {
  if (deg <= EXHAUST.open || deg >= EXHAUST.close) return 0;
  return EXHAUST.lift * smoothstep(EXHAUST.open, EXHAUST.open + EXHAUST.opening, deg) * smoothstep(EXHAUST.close, EXHAUST.close - EXHAUST.closing, deg);
}

/** The starting air valve in each cover is held open over this part of the down stroke. */
export const START_AIR = { open: 2, close: 98 };

/** Start of injection with the timing as built, degrees before TDC. */
export const INJECTION_ADVANCE = 3;
/** Fuel per injection with the fuel index at 100 %, kg. */
export const FUEL_MAX = 0.04;
/** Crank angle one injection lasts, degrees, for a given fuel quantity. */
export const injectionDuration = (fuel: number): number => 4 + 14 * (fuel / FUEL_MAX);
/**
 * The fuel cam is symmetric: it lifts the plunger over the 50 degrees round
 * TDC, holds it, and lets it down again 120 degrees later. To run astern the
 * fuel cams are turned back on their shaft by that angle, so that the other
 * flank does the lifting.
 */
export const FUEL_CAM = { from: -25, rise: 50, hold: 70, reverse: 120 };
/** Lift of a fuel pump plunger (0..1) where the cam stands at `deg` degrees past the point that lifts at TDC. */
export function fuelCamLift(deg: number): number {
  const x = ((((deg + 180) % 360) + 360) % 360) - 180;
  const top = FUEL_CAM.from + FUEL_CAM.rise;
  if (x < top) return smoothstep(FUEL_CAM.from, top, x);
  if (x < top + FUEL_CAM.hold) return 1;
  return smoothstep(top + FUEL_CAM.hold + FUEL_CAM.rise, top + FUEL_CAM.hold, x);
}

export const RATED_RPM = 127;
export const RATED_POWER = 9.48e6;
export const OVERSPEED_RPM = 139;
/** The slowest the engine will run steadily. */
export const MIN_RPM = 28;
/** Below this the speed lever is at STOP. */
export const LEVER_STOP = 15;
/** Starting air is shut off and fuel takes over once the engine turns this fast. */
export const START_RPM = 22;
/** The fuel pumps are not allowed to inject until the engine turns this fast the right way. */
export const FIRING_RPM = 8;
/** Speeds at which the shafting twists in resonance: the engine may pass through but not stay. */
export const BARRED = { from: 56, to: 64 };
/** What the automatic slow-down brings the engine to. */
export const SLOWDOWN_RPM = 45;

/** Speeds a bridge telegraph asks for. */
export const TELEGRAPH = [
  { label: 'Dead slow', rpm: 32 },
  { label: 'Slow', rpm: 48 },
  { label: 'Half', rpm: 75 },
  { label: 'Full', rpm: 100 },
  { label: 'Sea speed', rpm: 127 },
];

/** Jacket water above this slows the engine down, deg C. */
export const JACKET_ALARM = 92;
/** Units the faults are on. */
export const LEAK_CYL = 2;
export const DEAD_CYL = 4;
export const FIRE_CYL = 1;

// ── propeller and ship ──
export const PROP_D = 5.6;
export const PROP_BLADES = 4;
/** Effective pitch angle of the blades at 0.7 of the radius. */
export const PROP_PITCH = Math.atan(0.95 / (0.7 * Math.PI));
/** Share of the ship's speed lost in the hull's wake before the water reaches the propeller. */
export const WAKE = 0.3;
/** Share of the thrust lost again because the propeller sucks at the stern. */
export const THRUST_DEDUCTION = 0.2;
export const KNOT = 0.514444;
export const SERVICE_SPEED = 14.5 * KNOT;

/** Where in its two-stroke cycle a cylinder is, for a cycle angle in degrees. */
export type Phase = 'power' | 'blowdown' | 'scavenge' | 'compression';
export function phaseOf(deg: number): Phase {
  if (deg < EXHAUST.open) return 'power';
  if (deg < SCAVENGE.open) return 'blowdown';
  if (deg < SCAVENGE.close) return 'scavenge';
  if (deg < EXHAUST.close) return 'blowdown';
  return 'compression';
}
