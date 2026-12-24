import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';

/** Figures the bench has no unit of its own for: a train's are too large for volts and newtons. */

export const volts = (v: number): string => (v >= 9950 ? `${(v / 1e3).toFixed(1)} kV` : `${Math.round(v).toLocaleString('en-GB')} V`);
export const amps = (a: number): string => `${Math.round(a).toLocaleString('en-GB')} A`;
export const power = (w: number, u: UnitSystem): string => (u === 'imperial' ? `${Math.round(w / 745.7).toLocaleString('en-GB')} hp` : `${Math.round(w / 1e3).toLocaleString('en-GB')} kW`);
export const force = (n: number, u: UnitSystem): string => (u === 'imperial' ? `${(n / 4448.22).toFixed(1)} klbf` : `${(n / 1e3).toFixed(n < 9950 ? 1 : 0)} kN`);
export const speed = (v: number, u: UnitSystem): string => formatValue(v, 'landSpeed', u);
export const heat = (c: number, u: UnitSystem): string => formatValue(c, 'temperature', u);
