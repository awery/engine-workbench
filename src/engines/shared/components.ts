import { clamp, clamp01, smoothstep } from '../../core/mathx';
import { G_AIR, nozzleFlow, turbineFlow } from './gasTurbine';

/**
 * The parts of a gas path that is solved as a chain of small volumes: maps of
 * the compressors, flow through turbines and openings in a form a solver can
 * follow through zero, and the small linear solver itself. Used by the
 * engines with two spools, where there are too many components in a row for
 * one search inside another.
 */

// ───────────────────────────── compressor maps ─────────────────────────────

/** What can be wrong with a compressor: its blades worn or bent, or its surge line lowered at part speed. */
export interface MapCondition {
  /** 0 healthy .. 1 badly damaged blading */
  wear: number;
  /** 0 .. 1: the part-speed weakness made worse (stator vanes set wrong, ice) */
  weak: number;
}

export const HEALTHY: MapCondition = { wear: 0, weak: 0 };

export interface MapShape {
  /** corrected flow at 100 % corrected speed on the design point, kg/s */
  flow: number;
  /** pressure ratio at the design point */
  pr: number;
  /** pressure ratio of the surge line at 100 % */
  prSurge: number;
  /** the pressure rise the surge line allows goes as the speed to this power */
  surgeExp: number;
  /** choke flow at 100 %, relative to the design flow */
  choke: number;
  /** choke flow goes as the speed to this power, but not below `chokeFloor` × speed */
  chokeExp: number;
  chokeFloor: number;
  /** a part-speed weakness of the surge line: depth, centre speed, width */
  dip: [number, number, number];
  /** isentropic efficiency at the design point, and how much it falls by at part speed */
  eta: number;
  etaFall: number;
  /** exponent of the speed lines at low and at high speed: the larger, the more nearly vertical near choke */
  lineExp: [number, number];
}

/**
 * A compressor map of the usual kind: lines of constant corrected speed
 * running from the surge line, where the flow breaks down, to choke, where no
 * more air will pass. Built so that 100 % speed passes the design flow at the
 * design pressure ratio.
 */
export class CompressorMap {
  /** surge flow at 100 % as a fraction of choke flow */
  private readonly ks: number;
  /** position along the 100 % line, 0 surge .. 1 choke, of the design point */
  readonly uDesign: number;

  constructor(readonly s: MapShape) {
    const e = s.lineExp[1];
    const r = (s.pr - 1) / (s.prSurge - 1);
    this.uDesign = Math.pow(1 - r, 1 / e);
    this.ks = (1 / s.choke - this.uDesign) / (1 - this.uDesign);
  }

  chokeFlow(n: number, c: MapCondition = HEALTHY): number {
    const s = this.s;
    const m = Math.max(n, 0);
    return s.choke * Math.max(Math.pow(m, s.chokeExp), s.chokeFloor * m) * (1 - 0.05 * c.wear);
  }

  surgeFlow(n: number, c: MapCondition = HEALTHY): number {
    return this.chokeFlow(n, c) * this.ks * Math.pow(Math.max(n, 1e-3), 0.3);
  }

  surgePR(n: number, c: MapCondition = HEALTHY): number {
    const s = this.s;
    const [depth, centre, width] = s.dip;
    const d = depth * (1 + 1.6 * c.weak);
    const dip = 1 - d * Math.exp(-Math.pow((n - centre - 0.06 * c.weak) / (width * (1 + 0.5 * c.weak)), 2));
    return 1 + (s.prSurge - 1) * Math.pow(Math.max(n, 0), s.surgeExp) * dip * (1 - 0.1 * c.wear);
  }

  private exponent(n: number): number {
    const [lo, hi] = this.s.lineExp;
    return lo + (hi - lo) * smoothstep(0.5, 1, n);
  }

  /** Pressure ratio on the speed line `n` at corrected flow `w` (fraction of design). */
  speedLinePR(n: number, w: number, c: MapCondition = HEALTHY): number {
    const ws = this.surgeFlow(n, c);
    const wc = this.chokeFlow(n, c);
    const u = clamp01((w - ws) / Math.max(1e-6, wc - ws));
    return 1 + (this.surgePR(n, c) - 1) * (1 - Math.pow(u, this.exponent(n)));
  }

  /**
   * Corrected flow (fraction of design) delivered at speed `n` against the
   * pressure ratio `pr`, and `u`, the position along the speed line: 0 at
   * surge, 1 at choke. Below a pressure ratio of one the stream drives the
   * blades and a little more passes.
   */
  flowAt(n: number, pr: number, c: MapCondition, out: { w: number; u: number }): void {
    const ws = this.surgeFlow(n, c);
    const wc = this.chokeFlow(n, c);
    const r = (pr - 1) / Math.max(1e-6, this.surgePR(n, c) - 1);
    const u = r >= 1 ? 0 : r >= 0 ? Math.pow(1 - r, 1 / this.exponent(n)) : Math.min(1.35, 1 + 0.35 * -r);
    out.u = u;
    // a stopped compressor is a restriction that still lets air through when something pushes it: the flow goes as the
    // square root of the pressure drop, made linear very near zero so that the solver can follow it
    const drop = 1 - pr;
    const through = drop <= 0 ? 0 : drop < 0.002 ? drop / Math.sqrt(0.002) : Math.sqrt(drop);
    out.w = ws + (wc - ws) * u + 1.5 * through * (1 - Math.min(1, n * 3));
  }

  efficiency(n: number, u: number, c: MapCondition): number {
    const s = this.s;
    const peak = s.eta - s.etaFall * (1 - n) * (1 - n);
    return clamp(peak - 0.3 * (u - this.uDesign) * (u - this.uDesign) - 0.06 * c.wear - 0.02 * c.weak, 0.42, 0.93);
  }
}

/** Surge margin: the share of the pressure rise the compressor can hold at this speed that is still in hand. Zero on the surge line. */
export function margin(pr: number, prSurge: number): number {
  return prSurge > 1.0005 ? clamp((prSurge - pr) / (prSurge - 1), -1, 1) : 1;
}

// ───────────────────────────── flows a solver can follow ─────────────────────────────

/** Temperature after a compressor working at pressure ratio pr; below one, it acts as a turbine and the stream gives up heat. */
export function compressorExit(Tin: number, pr: number, eta: number): number {
  const x = Math.pow(Math.max(pr, 0.4), (G_AIR - 1) / G_AIR) - 1;
  return Tin * (1 + (x >= 0 ? x / eta : x * eta));
}

/**
 * Flow through an opening either way, kg/s, positive from side 1 to side 2.
 * Within a band of nearly equal pressures it is made linear in their
 * difference, as the flow through a real, viscous opening is: a nozzle's
 * square-root law has an infinite slope at zero, which no solver can follow.
 */
export function vent(p1: number, T1: number, p2: number, T2: number, area: number, g: number): number {
  if (area <= 0) return 0;
  const dp = p1 - p2;
  const lo = Math.min(p1, p2);
  const band = 0.004 * lo;
  const T = dp >= 0 ? T1 : T2;
  if (Math.abs(dp) >= band) return Math.sign(dp) * nozzleFlow(lo + Math.abs(dp), T, lo, area, g);
  return (nozzleFlow(lo + band, T, lo, area, g) * dp) / band;
}

/** Flow through a turbine, with the same linear band near an expansion ratio of one, and a little backflow allowed through it. */
export function turbine(k: number, prDesign: number, pIn: number, Tin: number, pOut: number): number {
  const x = pOut / pIn;
  if (x <= 0.99) return turbineFlow(k, prDesign, pIn, Tin, pOut);
  const edge = turbineFlow(k, prDesign, pIn, Tin, 0.99 * pIn);
  return (edge * (1 - Math.min(x, 1.02))) / 0.01;
}

/** Solve the n x n system A x = b in place (Gaussian elimination with partial pivoting); the answer is left in b. */
export function solveLinear(A: Float64Array, b: Float64Array, n: number): boolean {
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[piv * n + c])) piv = r;
    if (Math.abs(A[piv * n + c]) < 1e-14) return false;
    if (piv !== c) {
      for (let j = 0; j < n; j++) {
        const t = A[c * n + j];
        A[c * n + j] = A[piv * n + j];
        A[piv * n + j] = t;
      }
      const t = b[c];
      b[c] = b[piv];
      b[piv] = t;
    }
    for (let r = c + 1; r < n; r++) {
      const f = A[r * n + c] / A[c * n + c];
      if (f === 0) continue;
      for (let j = c; j < n; j++) A[r * n + j] -= f * A[c * n + j];
      b[r] -= f * b[c];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let v = b[r];
    for (let j = r + 1; j < n; j++) v -= A[r * n + j] * b[j];
    b[r] = v / A[r * n + r];
    if (!Number.isFinite(b[r])) return false;
  }
  return true;
}
