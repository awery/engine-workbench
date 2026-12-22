import { BladeElementPropeller, type PropResult } from '../shared/propeller';
import { PROP_BLADES, PROP_RADIUS } from './params';

/**
 * The flat-four's two-blade constant-speed propeller: the shared
 * blade-element model (see `shared/propeller.ts`) at this engine's size.
 */

export { bladeTwist, chordFraction, sectionPolar, type PropResult } from '../shared/propeller';

const propeller = new BladeElementPropeller({ radius: PROP_RADIUS, blades: PROP_BLADES });

/**
 * @param omega shaft speed, rad/s
 * @param V axial flight speed, m/s
 * @param beta75 blade angle at 75 % radius, rad
 * @param rho air density
 * @param induced induced velocity from the previous call (state)
 * @param dt time since the previous call, for the inflow lag
 */
export function propellerAero(omega: number, V: number, beta75: number, rho: number, induced: number, dt: number, out: PropResult): PropResult {
  return propeller.aero(omega, V, beta75, rho, induced, dt, out);
}

/** Steady solution, iterating the inflow to convergence. Used for curves and tests. */
export function propellerSteady(omega: number, V: number, beta75: number, rho: number): PropResult {
  return propeller.steady(omega, V, beta75, rho);
}
