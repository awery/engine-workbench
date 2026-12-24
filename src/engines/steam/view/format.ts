import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';

/** Figures the bench has no unit of its own for. */

export const mass = (kg: number, u: UnitSystem): string => (u === 'imperial' ? `${Math.round(kg * 2.20462).toLocaleString('en-GB')} lb` : `${Math.round(kg).toLocaleString('en-GB')} kg`);

/** A vacuum in the way it has always been measured on locomotives: by the height of water it holds up. */
export const vacuum = (pa: number, u: UnitSystem): string => (u === 'imperial' ? `${(pa / 249.1).toFixed(1)} in of water` : `${Math.round(pa / 9.807)} mm of water`);

export const pressure = (pa: number, u: UnitSystem): string => formatValue(pa, 'pressure', u, pa < 1e5 ? 2 : 1);

/** The same, short enough for a table. */
export const vacuumShort = (pa: number, u: UnitSystem): string => (u === 'imperial' ? `${(pa / 249.1).toFixed(1)} in H₂O` : `${Math.round(pa / 9.807)} mm H₂O`);
