import { clamp, clamp01, lookup, smoothstep } from '../../core/mathx';

/**
 * What the control unit looks up. Angles are degrees of shaft before top dead
 * centre. The shaft turns half as fast again as in a piston engine for the same
 * stroke, so 18 degrees here are worth 12 there.
 */

export const ATM = 101325;
/** the boost the engine is built for, above the atmosphere, Pa */
export const BOOST = 0.62e5;

const RPM = [1000, 2000, 3000, 4000, 5000, 6000, 7000];
const PART_LOAD = [16, 27, 32, 34, 36, 37, 38];
const FULL_LOAD = [3, 5, 9, 13, 17, 21, 23];

/** Advance of the leading plugs, from speed and manifold pressure (as a share of the atmosphere). */
export function sparkMap(rpm: number, load: number): number {
  const part = lookup(RPM, PART_LOAD, rpm);
  const full = lookup(RPM, FULL_LOAD, rpm);
  return part + (full - part) * smoothstep(0.45, 1.25, load) - 3.5 * clamp(load - 1.25, 0, 0.8);
}

/** How long after the leading plug the trailing one fires, deg. */
export const splitMap = (load: number): number => 15 - 4 * clamp01(load);

/** Charge pressure the control unit asks for at full pedal, absolute, at sea level, Pa. */
export function boostMap(rpm: number): number {
  return ATM + BOOST * (1 - 0.4 * smoothstep(4200, 7000, rpm));
}

/** How much of the boost a pedal position asks for. */
export const boostShare = (pedal: number): number => smoothstep(0.55, 1, pedal);
