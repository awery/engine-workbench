import { clamp, clamp01, smoothstep } from '../../core/mathx';
import { CompressorMap, HEALTHY, type MapCondition, compressorExit, solveLinear, turbine, vent } from '../shared/components';
import { CP_AIR, CP_GAS, FAR_STOICH, G_AIR, G_GAS, LHV, P_REF, R_GAS, T_REF, burnedT, compressedT, farFor, nozzleExit, nozzleFlow } from '../shared/gasTurbine';

/**
 * The gas path of the Olympus 593.
 *
 * Station numbers: 0 free stream, 2 engine face, 25 between the compressors,
 * 3 compressor delivery, 4 high-pressure turbine entry, 45 between the
 * turbines, 5 behind the turbines (where the exhaust gas temperature is
 * measured), 7 the end of the jet pipe, behind the reheat flame, 8 the throat
 * of the primary nozzle, 9 the mouth of the secondary nozzle.
 *
 * Two shafts, one inside the other: seven stages of low-pressure compressor on
 * a single-stage turbine (N1), seven of high-pressure compressor on another
 * (N2). No bypass, no variable vanes, no bleed valves. What keeps the two
 * spools in step over a range of intake temperature from -50 to +127 °C is the
 * primary nozzle: opening it lowers the pressure behind the turbines, the
 * low-pressure turbine gets a larger share of the expansion, and N1 rises
 * against N2.
 *
 * Solved, like the turbofan's, by treating the spaces between the components
 * as small volumes whose pressures move together, implicitly, toward the
 * values at which everything that goes in comes out.
 */

export { CP_AIR, CP_GAS, FAR_STOICH, LHV } from '../shared/gasTurbine';
export { HEALTHY, type MapCondition, margin } from '../shared/components';

export const DESIGN = {
  /** shaft speeds at 100 %, rev/min */
  n1Rpm: 6500,
  n2Rpm: 8530,
  /** the speeds the gauges show at take-off on a standard day, which the maps are drawn for; hot, fast air at Mach 2 needs the rest */
  n1: 0.95,
  n2: 0.965,
  /** corrected air flow at the design speed, kg/s: 186 kg/s standing at sea level, behind the losses of the intake */
  flow: 189.7,
  lpcPR: 4.3,
  hpcPR: 3.605,
  etaLpc: 0.875,
  etaHpc: 0.88,
  /** turbine entry temperature at take-off, K */
  T4: 1330,
  etaHpt: 0.895,
  etaLpt: 0.905,
  etaBurner: 0.99,
  /** fraction of the pressure lost in the combustion chamber, and past the flame holder in the jet pipe */
  burnerLoss: 0.05,
  pipeLoss: 0.022,
  intakeRecovery: 0.981,
  mechanical: 0.99,
  /** power taken by the gearboxes from the high-pressure spool at 100 % N2 without the generator, W */
  hpAccessory: 140e3,
};

export const OMEGA1 = (DESIGN.n1Rpm * Math.PI) / 30;
export const OMEGA2 = (DESIGN.n2Rpm * Math.PI) / 30;

/** The seven-stage low-pressure compressor. */
export const LPC = new CompressorMap({
  flow: DESIGN.flow,
  pr: DESIGN.lpcPR,
  prSurge: 5.35,
  surgeExp: 1.75,
  choke: 1.03,
  chokeExp: 1.15,
  chokeFloor: 0.6,
  dip: [0.1, 0.55, 0.14],
  eta: DESIGN.etaLpc,
  etaFall: 0.45,
  lineExp: [2, 4],
});

/** The seven-stage high-pressure compressor. */
export const HPC = new CompressorMap({
  flow: DESIGN.flow,
  pr: DESIGN.hpcPR,
  prSurge: 4.5,
  surgeExp: 1.85,
  choke: 1.03,
  chokeExp: 1.0,
  chokeFloor: 0.5,
  dip: [0.08, 0.55, 0.14],
  eta: DESIGN.etaHpc,
  etaFall: 0.45,
  lineExp: [2, 4],
});

// ───────────────────────────── sizing ─────────────────────────────

interface Sizing {
  /** throat area of the primary nozzle for take-off without reheat, m2 (effective) */
  a8: number;
  k4: number;
  prHpt: number;
  k45: number;
  prLpt: number;
  c0Hpt: number;
  c0Lpt: number;
  T25: number;
  P25: number;
  T3: number;
  P3: number;
  T45: number;
  T5: number;
  P5: number;
  q3: number;
  q5: number;
  fuel: number;
}

/** Turbines and nozzle sized so that the design point is in balance. */
function size(): Sizing {
  const D = DESIGN;
  const P2 = P_REF * D.intakeRecovery;
  const T2 = T_REF;
  const W = (D.flow * P2) / P_REF;
  const T25 = compressedT(T2, D.lpcPR, D.etaLpc);
  const P25 = P2 * D.lpcPR;
  const T3 = compressedT(T25, D.hpcPR, D.etaHpc);
  const P3 = P25 * D.hpcPR;
  const far = farFor(T3, D.T4, D.etaBurner);
  const fuel = far * W;
  const W4 = W + fuel;
  const P4 = P3 * (1 - D.burnerLoss);
  const k = (G_GAS - 1) / G_GAS;
  const dT1 = ((W * CP_AIR * (T3 - T25)) / D.mechanical + D.hpAccessory) / (W4 * CP_GAS);
  const T45 = D.T4 - dT1;
  const prHpt = Math.pow(1 - dT1 / (D.etaHpt * D.T4), -1 / k);
  const P45 = P4 / prHpt;
  const dT2 = (W * CP_AIR * (T25 - T2)) / D.mechanical / (W4 * CP_GAS);
  const T5 = T45 - dT2;
  const prLpt = Math.pow(1 - dT2 / (D.etaLpt * T45), -1 / k);
  const P5 = P45 / prLpt;
  return {
    a8: W4 / nozzleFlow(P5 * (1 - D.pipeLoss), T5, P_REF, 1, G_GAS),
    k4: (W4 * Math.sqrt(D.T4)) / P4,
    prHpt,
    k45: (W4 * Math.sqrt(T45)) / P45,
    prLpt,
    c0Hpt: CP_GAS * D.T4 * (1 - Math.pow(prHpt, -k)),
    c0Lpt: CP_GAS * T45 * (1 - Math.pow(prLpt, -k)),
    T25,
    P25,
    T3,
    P3,
    T45,
    T5,
    P5,
    q3: (W * Math.sqrt(T3)) / P3,
    q5: (W4 * Math.sqrt(T5)) / P5,
    fuel,
  };
}

export const SIZING = size();
/** Smallest and largest throat the petals of the primary nozzle can make, m2. Reheat needs the largest. */
export const A8_MIN = 0.9 * SIZING.a8;
export const A8_MAX = 1.45 * SIZING.a8;
/** Mouth of the secondary nozzle with its buckets in line, m2 */
export const A9 = 1.3;
/** Bucket angles, degrees: in line at supersonic speed, open at take-off to let outside air in, across the jet in reverse. */
export const BUCKET = { cruise: 0, takeoff: 21, reverse: 73 };
/** Share of the jet's push the buckets turn forward when they are across it, after the losses of turning. */
const REVERSE_EFFECT = 0.47;
/** Share of the ideal thrust the exhaust keeps after friction and the unevenness of the flow. */
const CV_DIVERGENT = 0.985;
const CV_EJECTOR = 0.945;

// ───────────────────────────── the gas path ─────────────────────────────

export interface GasInput {
  /** spool speeds, fractions of 100 % */
  n1: number;
  n2: number;
  /** total temperature and pressure at the engine face, ambient static pressure, flight speed and Mach number */
  T2: number;
  P2: number;
  pAmb: number;
  v0: number;
  mach: number;
  /** fuel reaching the main burners, and the reheat spray ring, kg/s */
  fuel: number;
  lit: boolean;
  reheatFuel: number;
  reheatLit: boolean;
  /** air drawn off behind the compressor for the aircraft, kg/s asked for */
  bleed: number;
  /** throat area of the primary nozzle, m2 */
  a8: number;
  /** angle of the secondary nozzle's buckets, degrees */
  buckets: number;
  lpc: MapCondition;
  hpc: MapCondition;
  /** 1 healthy; lower when the blades are worn or burned */
  hptHealth: number;
  /** 0..1 while that compressor is in the broken-down part of a surge cycle */
  lpcStall: number;
  hpcStall: number;
  /** 0..1: how unevenly the air arrives; a compressor fed unevenly surges earlier */
  distortion: number;
}

/** Everything the gas path is doing at one instant. Pressures and temperatures are totals unless named otherwise. */
export interface GasState {
  // the four volumes, Pa (state)
  P25: number;
  P3: number;
  P45: number;
  P5: number;

  T25: number;
  T3: number;
  P4: number;
  T4: number;
  T45: number;
  T5: number;
  /** at the end of the jet pipe, behind the reheat flame */
  P7: number;
  T7: number;

  /** air into the engine, through the high-pressure compressor, drawn off for the aircraft */
  W2: number;
  W3: number;
  Wbleed: number;
  /** gas through each turbine and out of the nozzle */
  W4: number;
  W45: number;
  W8: number;

  PRlpc: number;
  PRhpc: number;
  /** where each compressor stands on its map: corrected speed, corrected flow (fractions of design), the surge line's pressure ratio at that speed */
  nLpc: number;
  wLpc: number;
  surgeLpc: number;
  nHpc: number;
  wHpc: number;
  surgeHpc: number;
  etaLpc: number;
  etaHpc: number;

  powerLpc: number;
  powerHpc: number;
  powerHpt: number;
  powerLpt: number;

  /** fuel actually burned in the chamber and in the jet pipe, kg/s; the rest leaves unburned */
  burned: number;
  reheatBurned: number;
  far: number;

  /** the jet in the throat of the primary nozzle: velocity and static temperature, whether choked */
  V8: number;
  T8: number;
  choked: boolean;
  /** the jet as it leaves the secondary nozzle: velocity, static temperature, Mach number */
  V9: number;
  T9: number;
  M9: number;
  /** push of the jet as it leaves the primary nozzle, and once the secondary nozzle has finished with it, N */
  grossPrimary: number;
  gross: number;
  /** drag of taking the air aboard, N */
  ramDrag: number;
  /** gross thrust less ram drag, N (the drag of spilling air at the intake is not in it) */
  thrust: number;
}

/** share of the stoichiometric fuel that can burn inside the chamber; any more burns behind it, or not at all */
const RICH_LIMIT = 0.72;
/** share of the oxygen the reheat flame can use, and how completely it burns what it gets */
const REHEAT_LIMIT = 0.92;
export const ETA_REHEAT = 0.89;

export function burnerEfficiency(P3: number): number {
  return DESIGN.etaBurner - 0.1 * (1 - smoothstep(1.1e5, 3.5e5, P3));
}

export interface Jet {
  V: number;
  T: number;
  M: number;
  /** N */
  thrust: number;
}

const GE = (G_GAS + 1) / (2 * (G_GAS - 1));
/** Area of a supersonic stream of Mach number M relative to its throat. */
const areaRatio = (M: number): number => Math.pow((2 / (G_GAS + 1)) * (1 + 0.5 * (G_GAS - 1) * M * M), GE) / M;

/** Mach number at which a stream has grown to `ratio` times its throat. */
export function machForArea(ratio: number): number {
  if (ratio <= 1) return 1;
  let lo = 1;
  let hi = 6;
  for (let k = 0; k < 36; k++) {
    const mid = 0.5 * (lo + hi);
    if (areaRatio(mid) < ratio) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * The jet once the secondary nozzle has finished with it. With the buckets in
 * line the nozzle is a widening duct in which a choked jet goes on expanding
 * and speeding up, pushing on the walls as it does. That is worth a great deal
 * at Mach 2, where the jet pipe holds fifteen times the outside pressure. At
 * take-off it holds four times: the duct would be far too wide, the jet would
 * be sucked below the outside pressure and pull the walls back. So the buckets
 * open and let outside air in round the jet.
 */
export function secondaryNozzle(pt: number, Tt: number, W: number, a8: number, pAmb: number, buckets: number, q: number): Jet {
  const g = G_GAS;
  const primary = nozzleExit(pt, Tt, pAmb, g, CP_GAS);
  const conv = Math.max(0, primary.thrust(W, a8));
  const ejector: Jet = { V: primary.V, T: primary.Te, M: primary.V / Math.sqrt(g * R_GAS * primary.Te), thrust: conv * CV_EJECTOR };
  // in flight the blunt tail left between the jet and the outside of the nacelle is dragged along
  const open = clamp01(buckets / BUCKET.takeoff);
  if (!primary.choked || W < 1) {
    const r = clamp01((buckets - BUCKET.takeoff) / (BUCKET.reverse - BUCKET.takeoff));
    return { ...ejector, thrust: ejector.thrust * (1 - (1 + REVERSE_EFFECT) * smoothstep(0.1, 1, r)) - 0.05 * q * open };
  }
  // fully widened, unless the jet comes away from the walls first: it does once it is well below the outside pressure
  const stat = (M: number) => Math.pow(1 + 0.5 * (g - 1) * M * M, -g / (g - 1));
  let M = machForArea(A9 / a8);
  let area = A9;
  if (pt * stat(M) < 0.45 * pAmb) {
    M = Math.sqrt((2 / (g - 1)) * (Math.pow((0.45 * pAmb) / pt, -(g - 1) / g) - 1));
    area = a8 * areaRatio(M);
  }
  const Te = Tt / (1 + 0.5 * (g - 1) * M * M);
  const V = M * Math.sqrt(g * R_GAS * Te);
  const divergent = W * V * CV_DIVERGENT + (pt * stat(M) - pAmb) * area;
  const r = clamp01((buckets - BUCKET.takeoff) / (BUCKET.reverse - BUCKET.takeoff));
  const forward = divergent * (1 - open) + (ejector.thrust - 0.14 * q) * open;
  return {
    V: V + (ejector.V - V) * open,
    T: Te + (ejector.T - Te) * open,
    M: M + (ejector.M - M) * open,
    thrust: forward * (1 - (1 + REVERSE_EFFECT) * smoothstep(0.1, 1, r)),
  };
}

/** volumes of the spaces between the components, m3 */
const VOLUME = { P25: 0.25, P3: 0.35, P45: 0.15, P5: 1.8 };
const KEYS = ['P25', 'P3', 'P45', 'P5'] as const;
type Key = (typeof KEYS)[number];
const N = KEYS.length;

/** temperature rise of air churned by a compressor that delivers almost no pressure, at full speed, K */
const CHURN_HEAT = 60;

export class OlympusGas {
  readonly s: GasState;
  private flowOut = { w: 0, u: 0 };
  private f0 = new Float64Array(N);
  private f1 = new Float64Array(N);
  private jac = new Float64Array(N * N);
  private rhs = new Float64Array(N);
  private cap = new Float64Array(N);

  constructor(i: GasInput) {
    const T = i.T2;
    this.s = {
      P25: i.P2, P3: i.P2, P45: i.pAmb, P5: i.pAmb,
      T25: T, T3: T, P4: i.P2, T4: T, T45: T, T5: T, P7: i.pAmb, T7: T,
      W2: 0, W3: 0, Wbleed: 0, W4: 0, W45: 0, W8: 0,
      PRlpc: 1, PRhpc: 1,
      nLpc: 0, wLpc: 0, surgeLpc: 1, nHpc: 0, wHpc: 0, surgeHpc: 1, etaLpc: 0.5, etaHpc: 0.5,
      powerLpc: 0, powerHpc: 0, powerHpt: 0, powerLpt: 0,
      burned: 0, reheatBurned: 0, far: 0,
      V8: 0, T8: T, choked: false, V9: 0, T9: T, M9: 0,
      grossPrimary: 0, gross: 0, ramDrag: 0, thrust: 0,
    };
    this.evaluate(i);
  }

  /** Back to still air at the given conditions. */
  reset(i: GasInput): void {
    const s = this.s;
    s.P25 = s.P3 = i.P2;
    s.P45 = s.P5 = i.pAmb;
    this.evaluate(i);
  }

  /**
   * Work out every flow, temperature and power from the four pressures in the
   * state. `net` receives, for each volume, what flows in less what flows out.
   */
  evaluate(i: GasInput, net?: Float64Array): void {
    const s = this.s;
    const D = DESIGN;
    const fo = this.flowOut;
    const theta2 = i.T2 / T_REF;
    const sq2 = Math.sqrt(theta2);

    // ── low-pressure compressor ──
    const nL = i.n1 / D.n1 / sq2;
    const prL = s.P25 / i.P2;
    LPC.flowAt(nL, prL, i.lpc, fo);
    const W2 = ((fo.w * D.flow * (i.P2 / P_REF)) / sq2) * (1 - 0.75 * i.lpcStall);
    const wL = fo.w;
    const etaL = LPC.efficiency(nL, fo.u, i.lpc);
    const surgeL = 1 + (LPC.surgePR(nL, i.lpc) - 1) * (1 - 0.24 * i.distortion);
    // a compressor that delivers almost no pressure still churns the air, and that work all ends up as heat
    const idleL = clamp(1 - (prL - 1) / (0.5 * Math.max(1e-4, surgeL - 1)), 0, 2);
    const T25 = compressorExit(i.T2, prL, etaL) + CHURN_HEAT * idleL * idleL * i.n1 * i.n1 + 130 * i.lpcStall * i.n1 * i.n1;

    // ── high-pressure compressor ──
    const sq25 = Math.sqrt(T25 / SIZING.T25);
    const nH = i.n2 / D.n2 / sq25;
    const prH = s.P3 / s.P25;
    HPC.flowAt(nH, prH, i.hpc, fo);
    const W3 = ((fo.w * D.flow * D.intakeRecovery * (s.P25 / SIZING.P25)) / sq25) * (1 - 0.75 * i.hpcStall);
    const etaH = HPC.efficiency(nH, fo.u, i.hpc);
    const surgeH = HPC.surgePR(nH, i.hpc);
    const idleH = clamp(1 - (prH - 1) / (0.5 * Math.max(1e-4, surgeH - 1)), 0, 2);
    const T3 = compressorExit(T25, prH, etaH) + CHURN_HEAT * idleH * idleH * i.n2 * i.n2 + 180 * i.hpcStall * i.n2 * i.n2;

    // ── air for the aircraft, taken from behind the compressor while it has the pressure to give it ──
    const Wbleed = Math.min(i.bleed * clamp01((s.P3 - 1.5e5) / 1.5e5), Math.max(0, 0.08 * W3));

    // ── combustion chamber ──
    const Wair = Math.max(0, W3 - Wbleed);
    let T4 = T3;
    let burned = 0;
    if (i.lit && Wair > 1e-3) {
      burned = Math.min(i.fuel, RICH_LIMIT * FAR_STOICH * Wair);
      T4 = burnedT(T3, burned / Wair, burnerEfficiency(s.P3));
    }
    const q3 = (Wair * Math.sqrt(Math.max(T3, 1))) / Math.max(s.P3, 1) / SIZING.q3;
    const P4 = s.P3 * (1 - Math.min(0.1, D.burnerLoss * q3 * q3));
    const g = i.lit ? G_GAS : G_AIR;
    const cp = i.lit ? CP_GAS : CP_AIR;
    const k = (g - 1) / g;

    // ── the two single-stage turbines ──
    const W4 = turbine(SIZING.k4 * (1 + 0.03 * (1 - i.hptHealth)), SIZING.prHpt, P4, T4, s.P45);
    const x1 = s.P45 < P4 ? 1 - Math.pow(s.P45 / P4, k) : 0;
    const nu1 = i.n2 / D.n2 / Math.sqrt(Math.max(1e-9, (cp * T4 * x1) / SIZING.c0Hpt));
    const T45 = T4 * (1 - D.etaHpt * clamp(1 - 0.8 * (1 - nu1) * (1 - nu1), 0.25, 1) * i.hptHealth * x1);
    const W45 = turbine(SIZING.k45, SIZING.prLpt, s.P45, T45, s.P5);
    const x2 = s.P5 < s.P45 ? 1 - Math.pow(s.P5 / s.P45, k) : 0;
    const nu2 = i.n1 / D.n1 / Math.sqrt(Math.max(1e-9, (cp * T45 * x2) / SIZING.c0Lpt));
    const T5 = T45 * (1 - D.etaLpt * clamp(1 - 0.9 * (1 - nu2) * (1 - nu2), 0.25, 1) * x2);

    // ── the jet pipe: fuel sprayed into the exhaust burns with the oxygen the engine has left over ──
    let T7 = T5;
    let reheatBurned = 0;
    if (i.reheatLit && W45 > 1) {
      const oxygen = Math.max(0, REHEAT_LIMIT * FAR_STOICH * Wair - burned);
      reheatBurned = Math.min(i.reheatFuel, oxygen);
      T7 = T5 + (ETA_REHEAT * reheatBurned * LHV) / ((W45 + reheatBurned) * CP_GAS);
    }
    const q5 = (W45 * Math.sqrt(Math.max(T5, 1))) / Math.max(s.P5, 1) / SIZING.q5;
    // the flame holder and the pipe cost pressure, and heating a moving gas costs a little more
    const P7 = s.P5 * (1 - Math.min(0.12, (D.pipeLoss + 0.022 * (T7 / T5 - 1)) * q5 * q5));
    const W8 = vent(P7, T7, i.pAmb, i.T2, i.a8, g);

    if (net) {
      net[0] = W2 - W3;
      net[1] = W3 - Wbleed + burned - W4;
      net[2] = W4 - W45;
      net[3] = W45 + reheatBurned - W8;
      const cap = this.cap;
      cap[0] = VOLUME.P25 / (R_GAS * T25);
      cap[1] = VOLUME.P3 / (R_GAS * 0.5 * (T3 + T4));
      cap[2] = VOLUME.P45 / (R_GAS * T45);
      cap[3] = VOLUME.P5 / (R_GAS * 0.5 * (T5 + T7));
      return;
    }

    s.T25 = T25;
    s.T3 = T3;
    s.P4 = P4;
    s.T4 = T4;
    s.T45 = T45;
    s.T5 = T5;
    s.P7 = P7;
    s.T7 = T7;
    s.W2 = W2;
    s.W3 = W3;
    s.Wbleed = Wbleed;
    s.W4 = W4;
    s.W45 = W45;
    s.W8 = W8;
    s.PRlpc = prL;
    s.PRhpc = prH;
    s.nLpc = nL;
    s.wLpc = wL;
    s.surgeLpc = surgeL;
    s.etaLpc = etaL;
    s.nHpc = nH;
    s.wHpc = fo.w;
    s.surgeHpc = surgeH;
    s.etaHpc = etaH;
    s.burned = burned;
    s.reheatBurned = reheatBurned;
    s.far = Wair > 1e-3 ? burned / Wair : 0;
    s.powerLpc = W2 * CP_AIR * (T25 - i.T2);
    s.powerHpc = W3 * CP_AIR * (T3 - T25);
    s.powerHpt = W4 * cp * (T4 - T45);
    s.powerLpt = W45 * cp * (T45 - T5);

    const primary = nozzleExit(P7, T7, i.pAmb, g, cp);
    s.V8 = W8 > 0 ? primary.V : 0;
    s.T8 = primary.Te;
    s.choked = primary.choked;
    s.grossPrimary = W8 > 0 ? primary.thrust(W8, i.a8) : 0;
    const q = 0.7 * i.pAmb * i.mach * i.mach;
    const jet = secondaryNozzle(P7, T7, Math.max(0, W8), i.a8, i.pAmb, i.buckets, q);
    s.V9 = W8 > 0 ? jet.V : 0;
    s.T9 = jet.T;
    s.M9 = W8 > 0 ? jet.M : 0;
    s.gross = jet.thrust;
    s.ramDrag = W2 * i.v0;
    s.thrust = s.gross - s.ramDrag;
  }

  /** Advance the pressures by dt, implicitly (see the turbofan's `cycle.ts`). A very long dt is a Newton iteration toward the steady state. */
  step(i: GasInput, dt: number): void {
    const s = this.s;
    const { f0, f1, jac: J, rhs: b } = this;
    this.evaluate(i, f0);
    const c = Array.from(this.cap);
    for (let j = 0; j < N; j++) {
      const key = KEYS[j];
      const p = s[key];
      const h = Math.max(5, 1e-4 * p);
      s[key] = p + h;
      this.evaluate(i, f1);
      s[key] = p;
      for (let r = 0; r < N; r++) J[r * N + j] = (f1[r] - f0[r]) / h;
    }
    for (let r = 0; r < N; r++) {
      for (let j = 0; j < N; j++) J[r * N + j] = (r === j ? c[r] / dt : 0) - J[r * N + j];
      b[r] = f0[r];
    }
    if (solveLinear(J, b, N)) {
      for (let j = 0; j < N; j++) {
        const key: Key = KEYS[j];
        const p = s[key];
        // never more than a third of the way in one step: the flows are far from linear
        s[key] = clamp(p + clamp(b[j], -0.33 * p, 0.5 * p), 0.25 * i.pAmb, 8e6);
      }
    }
    this.evaluate(i);
  }

  /** Bring the gas path to the steady state for fixed spool speeds and fuel flow: short steps first, then ever longer ones. */
  settle(i: GasInput, iterations = 30, firstStep = 0.004): void {
    let dt = firstStep;
    for (let k = 0; k < iterations; k++) {
      this.step(i, dt);
      dt = Math.min(5, dt * 1.6);
    }
  }

  /** Largest imbalance of what goes into and out of the four volumes, kg/s: zero in a steady state. */
  imbalance(i: GasInput): number {
    this.evaluate(i, this.f0);
    let m = 0;
    for (let r = 0; r < N; r++) m = Math.max(m, Math.abs(this.f0[r]));
    this.evaluate(i);
    return m;
  }
}

// ───────────────────────────── shaft balance ─────────────────────────────

/** Power taken from the high-pressure spool by the gearboxes, W, with the generator carrying `generator` watts. */
export function accessoryPower(n2: number, generator: number): number {
  return DESIGN.hpAccessory * n2 * n2 + (n2 > 0.3 ? generator / 0.85 : 0);
}

/** Net power on each spool, W: what its turbine gives less what its compressor takes. */
export function spoolPowers(s: GasState, n2: number, generator = 0): { lp: number; hp: number } {
  return {
    lp: s.powerLpt * DESIGN.mechanical - s.powerLpc,
    hp: s.powerHpt * DESIGN.mechanical - s.powerHpc - accessoryPower(n2, generator),
  };
}

/** Standard-day, sea-level static conditions at the engine face, everything healthy and shut. */
export function staticInput(): GasInput {
  return {
    n1: 0,
    n2: 0,
    T2: T_REF,
    P2: P_REF * DESIGN.intakeRecovery,
    pAmb: P_REF,
    v0: 0,
    mach: 0,
    fuel: 0,
    lit: false,
    reheatFuel: 0,
    reheatLit: false,
    bleed: 0,
    a8: SIZING.a8,
    buckets: BUCKET.takeoff,
    lpc: HEALTHY,
    hpc: HEALTHY,
    hptHealth: 1,
    lpcStall: 0,
    hpcStall: 0,
    distortion: 0,
  };
}

/** Speeds corrected to the air at the engine face, as fractions of the design speeds: the two figures everything is scheduled by. */
export const corrected1 = (n1: number, T2: number): number => n1 / DESIGN.n1 / Math.sqrt(T2 / T_REF);
export const corrected2 = (n2: number, T2: number): number => n2 / DESIGN.n2 / Math.sqrt(T2 / T_REF);

/** Throat area the nozzle is scheduled to at a corrected N2, dry: the take-off area at full speed, wider as the engine slows or the air grows hot. */
export function a8Schedule(n2c: number): number {
  return SIZING.a8 * (1 + 0.36 * (1 - smoothstep(0.86, 0.99, n2c)));
}

export interface SteadyPoint {
  n1: number;
  n2: number;
  fuel: number;
  state: GasState;
}

/**
 * The steady running point at high-pressure spool speed n2 with the nozzle at
 * `base.a8` (or, if that is negative, at its schedule): the low-pressure speed
 * and the fuel flow at which both spools hold their speed. Null if the engine
 * cannot sustain itself there.
 */
export function steadyAt(n2: number, base: GasInput, guess?: { n1: number; fuel: number }, generator = 0): SteadyPoint | null {
  const n2c = corrected2(n2, base.T2);
  const delta = base.P2 / P_REF;
  const input: GasInput = { ...base, n2, lit: true, n1: guess?.n1 ?? n2 * Math.max(0.2, 1.6 * n2c - 0.6), fuel: guess?.fuel ?? delta * (0.15 + 3.7 * Math.pow(n2c, 4)) };
  if (base.a8 < 0) input.a8 = a8Schedule(n2c);
  const gas = new OlympusGas(input);
  let n1 = input.n1;
  let fuel = input.fuel;
  const residual = (a: number, f: number): [number, number] => {
    input.n1 = a;
    input.fuel = f;
    gas.settle(input, 10, 0.05);
    const p = spoolPowers(gas.s, n2, generator);
    return [p.lp / 1e6, p.hp / 1e6];
  };
  gas.settle(input, 60);
  for (let it = 0; it < 40; it++) {
    const [r1, r2] = residual(n1, fuel);
    if (Math.abs(r1) < 1e-3 * (0.1 + delta) && Math.abs(r2) < 1e-3 * (0.1 + delta)) return { n1, n2, fuel, state: { ...gas.s } };
    const dn = 0.004;
    const df = Math.max(0.004, 0.01 * fuel);
    const [a1, a2] = residual(n1 + dn, fuel);
    const [b1, b2] = residual(n1, fuel + df);
    const j11 = (a1 - r1) / dn;
    const j21 = (a2 - r2) / dn;
    const j12 = (b1 - r1) / df;
    const j22 = (b2 - r2) / df;
    const det = j11 * j22 - j12 * j21;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
    let sn = -(r1 * j22 - r2 * j12) / det;
    let sf = -(j11 * r2 - j21 * r1) / det;
    // damped: the spools' balance is far from linear at low speed
    const scale = Math.min(1, 0.1 / Math.abs(sn), (0.35 * fuel + 0.03) / Math.abs(sf));
    sn *= scale;
    sf *= scale;
    n1 = clamp(n1 + sn, 0.03, 1.2);
    fuel = clamp(fuel + sf, 0.005, 12);
  }
  return null;
}
