import { P0 } from '../../core/atmosphere';
import { pressureOf, steamFlow, steamV } from './steamTable';

/** pressure of the outside air, Pa: every steam gauge reads from here */
export const ATM = P0;

/** Steam in a closed space: one end of a cylinder, a steam chest, a receiver. */
export interface SteamSpace {
  /** steam in it, kg, and its internal energy, J */
  m: number;
  U: number;
  /** pressure, absolute, Pa */
  p: number;
}

/** Fill a space of volume `V` with steam of a pressure and a heat content (J/kg). */
export function fillSpace(e: SteamSpace, V: number, p: number, h: number): void {
  const v = steamV(p, h);
  e.p = p;
  e.m = V / v;
  e.U = e.m * (h - p * v);
}

/** The pressure that goes with what is in the space now. */
export function settle(e: SteamSpace, V: number): void {
  e.p = pressureOf(V / e.m, e.U / e.m, e.p);
}

/**
 * Let steam from `a` (volume Va) through an opening into `b` for a small time
 * `h`; when `b` is null, into a place where the pressure stays at `back`.
 * Returns the flow, kg/s.
 */
export function passSteam(a: SteamSpace, Va: number, b: SteamSpace | null, area: number, h: number, back = ATM): number {
  const pb = b ? b.p : back;
  if (area <= 0 || a.p <= pb || a.m < 1e-6) return 0;
  const v = Va / a.m;
  let dm = steamFlow(area, a.p, v, pb) * h;
  // in one small step no more than brings the two level
  const ca = a.m / a.p / 1.3;
  const cb = b ? b.m / b.p / 1.3 : 1e9;
  dm = Math.min(dm, (0.7 * (a.p - pb)) / (1 / ca + 1 / cb), 0.5 * a.m);
  const enthalpy = a.U / a.m + a.p * v;
  a.m -= dm;
  a.U -= dm * enthalpy;
  if (b) {
    b.m += dm;
    b.U += dm * enthalpy;
  }
  return dm / h;
}
