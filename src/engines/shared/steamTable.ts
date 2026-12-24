import { clamp } from '../../core/mathx';

/**
 * Properties of water and steam between a twenty-fifth of a bar and 25 bar.
 *
 * Saturated steam comes from a table; superheated steam from Callendar's old
 * equation, which says that pressure times volume grows in step with the heat
 * in the steam. In this range it is right to within one per cent, and simple
 * enough to be solved thousands of times a second for six cylinder ends.
 */

/** [pressure, bar; boiling point, °C; volume of dry steam, m3/kg; heat in boiling water; heat in dry steam, kJ/kg] */
const TABLE: [number, number, number, number, number][] = [
  [0.04, 28.96, 34.8, 121.4, 2553.7],
  [0.06, 36.16, 23.74, 151.5, 2566.6],
  [0.1, 45.81, 14.67, 191.8, 2584.2],
  [0.2, 60.06, 7.649, 251.4, 2609.7],
  [0.5, 81.33, 3.24, 340.5, 2645.9],
  [1.0, 99.63, 1.694, 417.5, 2675.5],
  [1.5, 111.37, 1.159, 467.1, 2693.6],
  [2.0, 120.23, 0.8857, 504.7, 2706.7],
  [3.0, 133.55, 0.6058, 561.5, 2725.3],
  [4.0, 143.63, 0.4625, 604.7, 2738.6],
  [5.0, 151.86, 0.3749, 640.2, 2748.7],
  [6.0, 158.85, 0.3157, 670.6, 2756.8],
  [8.0, 170.43, 0.2404, 721.1, 2769.1],
  [10.0, 179.91, 0.1944, 762.8, 2778.1],
  [12.0, 187.99, 0.1633, 798.7, 2784.8],
  [14.0, 195.07, 0.1408, 830.3, 2790.0],
  [16.0, 201.41, 0.1238, 858.8, 2794.0],
  [18.0, 207.15, 0.1104, 884.8, 2797.1],
  [20.0, 212.42, 0.0996, 908.8, 2799.5],
  [25.0, 223.99, 0.08, 962.1, 2803.1],
];

export const P_MIN = 0.04e5;
export const P_MAX = 25e5;
/** Callendar: of every joule added to dry steam at constant pressure, this share appears as pressure times volume */
const CAL = 0.3 / 1.3;
const VF = 0.0011;

// the table again on an even grid of ln p, so that a look-up is one multiplication and one interpolation
const N = 400;
const L0 = Math.log(P_MIN);
const DL = (Math.log(P_MAX) - L0) / (N - 1);
const gT = new Float64Array(N);
const gPv = new Float64Array(N); // p vg, which hardly changes: far better to interpolate than vg itself
const gHf = new Float64Array(N);
const gHg = new Float64Array(N);
for (let i = 0, k = 0; i < N; i++) {
  const lp = L0 + i * DL;
  const bar = Math.exp(lp) / 1e5;
  while (k < TABLE.length - 2 && bar > TABLE[k + 1][0]) k++;
  const a = TABLE[k];
  const b = TABLE[k + 1];
  const t = clamp((Math.log(bar) - Math.log(a[0])) / (Math.log(b[0]) - Math.log(a[0])), 0, 1);
  gT[i] = a[1] + (b[1] - a[1]) * t;
  const pva = a[0] * 1e5 * a[2];
  const pvb = b[0] * 1e5 * b[2];
  gPv[i] = pva + (pvb - pva) * t;
  gHf[i] = (a[3] + (b[3] - a[3]) * t) * 1e3;
  gHg[i] = (a[4] + (b[4] - a[4]) * t) * 1e3;
}

function look(g: Float64Array, p: number): number {
  const x = (Math.log(p < P_MIN ? P_MIN : p > P_MAX ? P_MAX : p) - L0) / DL;
  const i = x >= N - 1 ? N - 2 : x | 0;
  return g[i] + (g[i + 1] - g[i]) * (x - i);
}

/** Boiling point at a pressure (absolute, Pa), °C. */
export const satT = (p: number): number => look(gT, p);
/** Heat in boiling water, J/kg. */
export const waterH = (p: number): number => look(gHf, p);
/** Heat in dry saturated steam, J/kg. */
export const dryH = (p: number): number => look(gHg, p);
/** Volume of a kilogram of dry saturated steam, m3. */
export const dryV = (p: number): number => look(gPv, p) / p;

/** Pressure at which water boils at a temperature in °C, Pa. */
export function satP(T: number): number {
  let lo = 0;
  let hi = N - 1;
  if (T <= gT[0]) return P_MIN;
  if (T >= gT[N - 1]) return P_MAX;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (gT[m] < T) lo = m;
    else hi = m;
  }
  return Math.exp(L0 + DL * (lo + (T - gT[lo]) / (gT[hi] - gT[lo])));
}

/** Specific heat of superheated steam, J/(kg K): greater the higher the pressure. */
const cpSteam = (p: number): number => 1980 + 2.6e-4 * p;

/** Heat in steam at a pressure and a temperature in °C, J/kg. */
export function steamH(p: number, T: number): number {
  return dryH(p) + cpSteam(p) * Math.max(0, T - satT(p));
}

/** Volume of a kilogram of steam of heat content `h` at a pressure, m3; wet steam included. */
export function steamV(p: number, h: number): number {
  const hg = dryH(p);
  const pv = look(gPv, p);
  if (h >= hg) return (pv + CAL * (h - hg)) / p;
  const hf = waterH(p);
  const x = clamp((h - hf) / (hg - hf), 0, 1);
  return VF + x * (pv / p - VF);
}

/** Temperature of steam of heat content `h` at a pressure, °C. */
export function steamT(p: number, h: number): number {
  return satT(p) + Math.max(0, h - dryH(p)) / cpSteam(p);
}

/**
 * Pressure of a closed volume of steam, from its volume and its internal
 * energy per kilogram. `guess` is the pressure a moment ago: with it, two
 * rounds are enough.
 */
export function pressureOf(v: number, u: number, guess: number): number {
  // superheated, or just dry: u = ug + (p v - p vg) / 0.3
  let p = clamp(guess, P_MIN, P_MAX);
  for (let i = 0; i < 3; i++) {
    const pvg = look(gPv, p);
    const ug = look(gHg, p) - pvg;
    p = clamp((0.3 * (u - ug) + pvg) / v, P_MIN, P_MAX);
  }
  if (v >= look(gPv, p) / p) return p;
  // wet: part of it is water, and boils or condenses as the pressure changes
  p = clamp(guess, P_MIN, P_MAX);
  const f = (q: number) => {
    const vg = look(gPv, q) / q;
    const hf = look(gHf, q);
    const x = (v - VF) / (vg - VF);
    return hf - q * VF + x * (look(gHg, q) - q * vg - (hf - q * VF)) - u;
  };
  for (let i = 0; i < 6; i++) {
    const y = f(p);
    const dp = p * 0.01;
    const slope = (f(p + dp) - y) / dp;
    if (!(slope > 0)) break;
    const next = clamp(p - y / slope, 0.5 * p, 2 * p);
    if (Math.abs(next - p) < 1e-4 * p) return clamp(next, P_MIN, P_MAX);
    p = next;
  }
  return clamp(p, P_MIN, P_MAX);
}

/**
 * Steam through an opening, kg/s, from a pressure to a lower one; `v` is the
 * volume of a kilogram before it. Beyond a certain ratio it passes at the speed
 * of sound, and lowering the pressure behind it brings no more.
 */
export function steamFlow(area: number, p1: number, v: number, p2: number): number {
  if (area <= 0 || p1 <= p2) return 0;
  const r = Math.max(p2 / p1, 0.546);
  // 2n/(n-1) with n = 1.3
  const psi = Math.sqrt(Math.max(0, 8.667 * (Math.pow(r, 1.53846) - Math.pow(r, 1.76923))));
  return area * psi * Math.sqrt(p1 / v);
}
