import { STROKE } from './valvegear';

/**
 * Main figures of the locomotive, as published for the class A3 of the London
 * and North Eastern Railway, in SI units. Where the books give none (how the
 * fire burns, what the pipes lose) the value is one that makes the engine
 * do what test runs recorded.
 */

/** a long ton in kilograms, and a pound per square inch in pascals */
const TON = 1016.05;
export const PSI = 6894.76;

export const N_CYL = 3;
/** right-hand, inside and left-hand cylinder: how far the crank of each stands behind the right-hand one, rad */
export const PHASE = [0, (2 * Math.PI) / 3, (-2 * Math.PI) / 3];
export const CYL_NAMES = ['Right', 'Inside', 'Left'];

export const BORE = 0.4826;
export const PISTON_ROD = 0.082;
export const AREA_FRONT = (Math.PI / 4) * BORE * BORE;
export const AREA_BACK = AREA_FRONT - (Math.PI / 4) * PISTON_ROD * PISTON_ROD;
/** room left between piston and cover at the end of the stroke, and in the port, as a share of the stroke */
export const CLEARANCE = 0.085;
export const SWEPT = AREA_FRONT * STROKE;

export const WHEEL_R = 1.016;
export const ENGINE_MASS = 96.25 * TON;
/** the part of it that rests on the three coupled axles */
export const ADHESIVE_MASS = 66.25 * TON;
export const TENDER_MASS = 62.4 * TON;
/** wheels, rods and cranks, as a mass at the tread */
export const WHEEL_MASS = 9500;

/** working pressure, gauge, Pa */
export const BOILER_P = 220 * PSI;
export const GRATE = 3.832; // m2
/** room for water and steam in the boiler, m3 */
export const BOILER_VOLUME = 12.2;
/** water in the boiler, m3, at the bottom and the top of the gauge glass, and where the top of the firebox comes dry */
export const GLASS_LOW = 7.95;
export const GLASS_HIGH = 9.95;
export const CROWN_DRY = 7.35;
/** iron and copper that warm and cool with the water, J/K */
export const BOILER_METAL = 27e3 * 490;

/** heat in the coal, J/kg: in the coke, and in the gas that fresh coal gives off */
export const COKE_HEAT = 29.5e6;
export const GAS_HEAT = 36e6;
export const GAS_SHARE = 0.3;
export const COAL_HEAT = COKE_HEAT * (1 - GAS_SHARE) + GAS_HEAT * GAS_SHARE;
/** a good fire, kg on the grate */
export const GOOD_FIRE = 520;

/** opening of the two blast nozzles together, m2 */
export const BLAST_AREA = 0.0262;

/** fastest the running gear is meant for, m/s: a hundred miles an hour */
export const SPEED_LIMIT = 44.7;
export const G = 9.81;

/** cylinder volume in front of the piston at a share of the stroke, m3 */
export const volFront = (t: number): number => AREA_FRONT * STROKE * (CLEARANCE + t);
export const volBack = (t: number): number => AREA_BACK * STROKE * (CLEARANCE + 1 - t);
/** the pull at the rim by the old rule: tractive effort at 85 % of boiler pressure, N */
export const RATED_EFFORT = (0.85 * BOILER_P * BORE * BORE * STROKE * 1.5) / (2 * WHEEL_R);
