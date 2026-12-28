import { R_AIR } from '../../core/atmosphere';
import { clamp } from '../../core/mathx';

/** Gas-dynamics helpers shared by the engine simulations. */

/** Mass flow through an orifice from (pu, Tu) to pd for air-like gas, kg/s. */
export function orifice(pu: number, Tu: number, pd: number, area: number): number {
  if (area <= 0 || pu <= pd) return 0;
  const pr = pd / pu;
  let psi: number;
  if (pr <= 0.5283) psi = 0.6847;
  else if (pr > 0.985) psi = (0.1718 * (1 - pr)) / 0.015; // linear near equal pressures, for stability
  else psi = Math.pow(pr, 0.7143) * Math.sqrt(7 * (1 - Math.pow(pr, 0.2857)));
  return (area * pu * psi) / Math.sqrt(R_AIR * Tu);
}

/** Ratio of specific heats, falling with temperature and lower for burned gas. */
export function gammaOf(T: number, burnedFrac: number): number {
  const gu = clamp(1.39 - 7.5e-5 * (T - 300), 1.27, 1.4);
  const gb = clamp(1.36 - 6.5e-5 * (T - 300), 1.19, 1.36);
  return gu + (gb - gu) * burnedFrac;
}

/**
 * Heat it takes to warm a kilogram of gas from T0 to T at constant pressure,
 * J/kg: the specific heat that goes with `gammaOf`, added up over the way.
 */
export function heatContent(T: number, T0: number, burnedFrac: number): number {
  const slope = 7.5e-5 - 1e-5 * burnedFrac;
  return R_AIR * (T - T0 + Math.log((gammaOf(T0, burnedFrac) - 1) / (gammaOf(T, burnedFrac) - 1)) / slope);
}
