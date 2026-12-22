import { clamp, smoothstep } from '../../core/mathx';
import { PHASER_RANGE } from './params';

/**
 * The maps of the engine control unit, as plain functions of speed and load so
 * that the panel can draw them. Load is manifold pressure over standard sea-level
 * pressure: 0.3 at idle, 1 with the throttle open and no boost, about 2.4 at full boost.
 */

export const LOAD_MAX = 2.6;
/** Boost (above sea-level pressure) asked for at full pedal between about 1750 and 4300 rpm, Pa. */
export const BOOST_PLATEAU = 1.18e5;
export const MAP_RPM_MAX = 6500;

/** Ignition advance (deg before TDC) the control unit starts from, warm and with good fuel. */
export function sparkMap(rpm: number, load: number): number {
  const light = smoothstep(0.95, 0.3, load);
  const boosted = smoothstep(1.0, 2.3, load);
  return (
    13 +
    17 * smoothstep(600, 4800, rpm) +
    13 * light -
    5 * smoothstep(1400, 700, rpm) * light -
    (17 + 12 * smoothstep(2500, 4500, rpm)) * boosted * (1 - 0.3 * smoothstep(2200, 5500, rpm))
  );
}

/** Highest charge pressure the control unit asks for at full pedal, absolute Pa at sea level. */
export function boostMap(rpm: number): number {
  const rise = smoothstep(1000, 1750, rpm);
  const fall = smoothstep(3000, 6600, rpm);
  return 101325 + BOOST_PLATEAU * rise - 0.8e5 * fall;
}

/** Largest pressure ratio the compressor is allowed, so that it does not overspeed in thin air. */
export const PR_LIMIT = 2.75;

/** Intake camshaft advance the control unit asks for, degrees of crank. */
export function camMap(rpm: number, load: number): number {
  // idle and light load near idle: retarded, so that little exhaust is left in the cylinder
  const off = smoothstep(1000, 1500, rpm) * smoothstep(0.2, 0.35, load);
  // part load: well advanced, the overlap keeps exhaust in the cylinder, which saves throttling
  const part = 36 * smoothstep(1.05, 0.8, load);
  // full load: advanced at low speed, where an early close traps the charge; less so at high
  // speed, where the moving air keeps filling the cylinder after bottom centre
  const full = (36 - 24 * smoothstep(2500, 5500, rpm)) * smoothstep(0.8, 1.05, load);
  return clamp(off * (part + full), 0, PHASER_RANGE);
}

/** Fuel rail pressure the high-pressure pump is set to, Pa above ambient. */
export function railMap(rpm: number, load: number): number {
  return 45e5 + 155e5 * smoothstep(0.35, 2.0, load) * smoothstep(900, 4000, rpm) + 20e5 * smoothstep(1500, 6000, rpm);
}

/**
 * Throttle plate opening for a pedal position: the first 60 % of the pedal opens it fully,
 * slowly at first, because a small opening already lets in most of what the engine can take.
 */
export function plateFor(pedal: number): number {
  const x = clamp(pedal / 0.6, 0, 1);
  return (Math.exp(4.5 * x) - 1) / (Math.exp(4.5) - 1);
}

/** Share of the available boost asked for at a pedal position: only the last part of the pedal. */
export function boostShare(pedal: number): number {
  return smoothstep(0.55, 0.97, pedal);
}
