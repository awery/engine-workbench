import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';

/** Figures the bench has no unit of its own for. */

const HG = 3386.39;

/** A pressure as an engine-room gauge shows it: above the air outside in bar or psi, below it as a vacuum. */
export const gauge = (pa: number, u: UnitSystem): string => (pa < -300 ? vacuum(-pa, u) : formatValue(Math.max(0, pa), 'pressure', u, u === 'imperial' ? 0 : pa < 5e5 ? 2 : 1));
/** A vacuum by the height of mercury it holds up. */
export const vacuum = (pa: number, u: UnitSystem): string => (u === 'imperial' ? `−${(pa / HG).toFixed(1)} inHg` : `−${(pa / 1e5).toFixed(2)} bar`);

/** Power as marine engineers reckoned it, in thousands of watts or in horsepower. */
export const power = (w: number, u: UnitSystem): string => (u === 'imperial' ? `${Math.round(w / 745.7).toLocaleString('en-GB')} hp` : `${Math.round(w / 1e3).toLocaleString('en-GB')} kW`);
export const mass = (kg: number, u: UnitSystem): string => (u === 'imperial' ? `${Math.round(kg * 2.20462).toLocaleString('en-GB')} lb` : `${Math.round(kg).toLocaleString('en-GB')} kg`);

/** The push of the propeller: tens of tonnes, for which newtons are too small and too restless. */
export const thrust = (n: number, u: UnitSystem): string => (u === 'imperial' ? `${(Math.round(Math.abs(n) / 444.822) * 100).toLocaleString('en-GB')} lbf` : `${(Math.abs(n) / 1e3).toFixed(0)} kN`);
