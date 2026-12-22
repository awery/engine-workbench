import { R_AIR } from '../../core/atmosphere';
import { orifice } from './gasdyn';

/**
 * An exhaust turbocharger: a turbine in the exhaust and a compressor in the
 * intake on one free shaft, joined to the engine by nothing but gas.
 *
 * The compressor is described by one curve, the same at every speed once
 * pressure rise is divided by the square of the speed and flow by the speed.
 * Ask it for more pressure than that curve has at the flow going through and
 * the flow breaks down and reverses for a moment: surge.
 *
 * The turbine is a nozzle followed by a wheel whose efficiency depends on how
 * fast its blades move compared with the gas that drives them.
 */

export interface TurboSpec {
  /** moment of inertia of the rotor, kg m2 */
  inertia: number;
  /** shaft speed at the design point, rad/s */
  speedDesign: number;
  /** compressor pressure ratio and air flow (kg/s, sea-level air) at the design point */
  prDesign: number;
  flowDesign: number;
  /** best efficiency of the compressor and of the turbine */
  etaC: number;
  etaT: number;
  /** effective area of the turbine's nozzle ring, m2 */
  turbineArea: number;
  /** expansion ratio and gas temperature (K) the turbine is matched to */
  turbinePr: number;
  turbineT: number;
  /** bearing loss at design speed, W */
  loss: number;
  /** flaps behind the compressor that stop air running back through it */
  nonReturn: boolean;
  /**
   * Flow at the surge line as a share of the flow at the same speed's design point: 0.6
   * when left out. A compressor for a car engine, which must work over a much wider range
   * of flows, has its surge line further to the left (with a flatter curve to match).
   */
  surgeFlow?: number;
  /**
   * How far (as a share of the peak head) the pressure may rise past the top of a speed line
   * before the air runs back: across that band the wheel still passes its peak flow, so that
   * the pulses of a few cylinders do not tip it into surge. If the engine takes less than that
   * flow, the pressure goes on rising out of the band and the compressor surges all the same.
   * 0 when left out: the air runs back as soon as the peak is passed.
   */
  stallBand?: number;
}

const K_AIR = 0.2857;
const K_GAS = 0.248;
const CP_AIR = 1005;
const CP_GAS = 1150;
/** the compressor curve: head (as a share of the design head at that speed) against flow (likewise) */
const PHI_SURGE = 0.6;
const HEAD_MAX = 1.291;
const HEAD_A = 1.818;
/** blade speed over gas speed at which the turbine does best */
const UC_BEST = 0.68;

export class Turbocharger {
  /** shaft speed, rad/s */
  omega = 0;
  /** air through the compressor, kg/s (negative while it surges) */
  flowC = 0;
  /** air temperature leaving the compressor, K */
  T2 = 288.15;
  /** gas through the turbine, kg/s */
  flowT = 0;
  /** gas temperature leaving the turbine, K */
  T4 = 288.15;
  powerC = 0;
  powerT = 0;
  surging = false;
  /** how far the compressor is from surge: 1 at the far end of its curve, 0 on the surge line */
  margin = 1;
  efficiencyC = 0;
  efficiencyT = 0;

  private headDesign: number;
  private c0Design: number;
  private phiSurge: number;
  private headA: number;

  constructor(readonly spec: TurboSpec) {
    this.headDesign = Math.pow(spec.prDesign, K_AIR) - 1;
    this.phiSurge = spec.surgeFlow ?? PHI_SURGE;
    // the curve still passes through the design point
    this.headA = spec.surgeFlow === undefined ? HEAD_A : (HEAD_MAX - 1) / ((1 - this.phiSurge) * (1 - this.phiSurge));
    this.c0Design = Math.sqrt(2 * CP_GAS * spec.turbineT * (1 - Math.pow(1 / spec.turbinePr, K_GAS)));
  }

  get rpm(): number {
    return this.omega * 9.549297;
  }

  /** For drawing the compressor map: the pressure ratio at a speed (share of design speed) and a flow (kg/s of sea-level air), or NaN left of the surge line. */
  ratioAt(U: number, flow: number): number {
    const x = flow / this.spec.flowDesign - this.phiSurge * U;
    if (x < 0) return NaN;
    const head = HEAD_MAX * U * U - this.headA * x * x;
    return head > 0 ? Math.pow(1 + head * this.headDesign, 1 / K_AIR) : NaN;
  }

  /** The pressure ratio on the surge line at a flow (kg/s of sea-level air). */
  surgeRatio(flow: number): number {
    const U = flow / this.spec.flowDesign / this.phiSurge;
    return Math.pow(1 + HEAD_MAX * U * U * this.headDesign, 1 / K_AIR);
  }

  reset(T: number): void {
    this.omega = 0;
    this.flowC = this.flowT = 0;
    this.T2 = this.T4 = T;
    this.powerC = this.powerT = 0;
    this.surging = false;
    this.margin = 1;
    this.efficiencyC = this.efficiencyT = 0;
  }

  /**
   * @param h step, s
   * @param p1 T1 air at the compressor inlet
   * @param p2 pressure the compressor delivers against
   * @param p3 T3 gas in front of the turbine
   * @param p4 pressure behind the turbine
   * @param etaScale areaScale condition of the turbine: 1 = clean
   */
  step(h: number, p1: number, T1: number, p2: number, p3: number, T3: number, p4: number, etaScale = 1, areaScale = 1): void {
    const s = this.spec;
    const U = this.omega / s.speedDesign;
    const u2 = U * U;
    const dens = p1 / (R_AIR * T1) / 1.225;

    // ── compressor ──
    const Y = Math.pow(p2 / p1, K_AIR) - 1;
    /** the pressure rise asked for, in units of the design head */
    const need = (Y * (T1 / 288.15)) / this.headDesign;
    const have = HEAD_MAX * u2;
    let flow: number;
    if (need <= have) {
      flow = (this.phiSurge * U + Math.sqrt((have - need) / this.headA)) * s.flowDesign * dens;
      this.surging = false;
      this.margin = u2 > 1e-4 ? Math.min(1, (have - need) / have) : 1;
    } else if (need < have * (1 + (s.stallBand ?? 0))) {
      // a pulse just past the peak: the air still goes forward
      flow = this.phiSurge * U * s.flowDesign * dens;
      this.surging = false;
      this.margin = 0;
    } else {
      // more than the wheel can hold: the air runs back through it
      flow = s.nonReturn ? 0 : -0.3 * s.flowDesign * dens * Math.sqrt(Math.min(1, need - have));
      this.surging = U > 0.3;
      this.margin = 0;
    }
    let eta = s.etaC;
    if (flow > 0 && U > 0.05) {
      const phi = flow / (U * s.flowDesign * dens);
      const d = (phi - 0.92) / 0.92;
      eta = s.etaC * Math.max(0.45, 1 - 0.75 * d * d);
    }
    this.efficiencyC = eta;
    const rise = Y > 0 ? Y / eta : 0;
    this.flowC = flow;
    this.T2 = flow > 0 ? T1 * (1 + rise) : T1;
    this.powerC = flow > 0 ? flow * CP_AIR * T1 * rise : 0;

    // ── turbine ──
    let pt = 0;
    if (p3 > p4 * 1.0005) {
      const mt = orifice(p3, T3, p4, s.turbineArea * areaScale);
      const dh = CP_GAS * T3 * (1 - Math.pow(p4 / p3, K_GAS));
      const c0 = Math.sqrt(2 * dh);
      const x = (U * UC_BEST * this.c0Design) / c0;
      const d = (x - UC_BEST) / UC_BEST;
      const et = s.etaT * etaScale * Math.max(0.12, 1 - d * d);
      pt = mt * dh * et;
      this.flowT = mt;
      this.T4 = T3 - (dh * et) / CP_GAS;
      this.efficiencyT = et;
    } else {
      this.flowT = 0;
      this.T4 = T3;
      this.efficiencyT = 0;
    }
    this.powerT = pt;

    // ── the shaft ──
    let E = 0.5 * s.inertia * this.omega * this.omega;
    E += (pt - this.powerC - s.loss * (u2 + 0.02 * U)) * h;
    this.omega = E > 0 ? Math.sqrt((2 * E) / s.inertia) : 0;
  }
}
