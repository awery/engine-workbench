import { DEG } from '../../core/mathx';

/** What every engine with a crankshaft and connecting rods works out the same way, whatever its size. */

/** How far a piston has come down from top dead centre, for a crank angle counted from there (rad), a crank radius and a rod length. */
export function sliderTravel(theta: number, crank: number, rod: number): number {
  const s = Math.sin(theta);
  return crank * (1 - Math.cos(theta)) + rod - Math.sqrt(rod * rod - crank * crank * s * s);
}

/** How fast a piston of the given area opens up its cylinder on the way, m3 per radian of crank. */
export function sweepRate(theta: number, area: number, crank: number, rod: number): number {
  const s = Math.sin(theta);
  const c = Math.cos(theta);
  return area * crank * s * (1 + (crank * c) / Math.sqrt(rod * rod - crank * crank * s * s));
}

/** Where a cylinder is in its four-stroke cycle (deg, 0..720, firing top dead centre at 0), for a crank angle in radians and the angle it fires at in degrees. */
export function cycleAngle(crankRad: number, fireAngle: number): number {
  let a = crankRad / DEG - fireAngle;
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
