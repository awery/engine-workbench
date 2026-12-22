import { clamp, clamp01, smoothstep } from '../../core/mathx';
import { CP_AIR, CP_GAS, FAR_STOICH, G_AIR, G_GAS, P_REF, R_GAS, T_REF, burnedT, compressedT, farFor, nozzleExit, nozzleFlow, turbineFlow } from '../shared/gasTurbine';

/**
 * The gas path of the two-spool turbofan.
 *
 * Station numbers: 0 free stream, 2 fan face, 13 bypass duct behind the fan,
 * 18 bypass nozzle, 25 booster exit (the face of the high-pressure
 * compressor), 3 compressor delivery, 4 high-pressure turbine entry, 45
 * between the two turbines (where the exhaust gas temperature is measured),
 * 5 low-pressure turbine exit, 8 core nozzle.
 *
 * Two shafts. The low-pressure spool (N1) carries the fan, the three booster
 * stages and the four-stage low-pressure turbine; the high-pressure spool (N2)
 * the nine-stage compressor and the single-stage high-pressure turbine. Most
 * of the air the fan moves goes round the core, down the bypass duct and out
 * of its own nozzle without ever meeting fuel.
 *
 * How the gas path is solved. With two shafts, four components in a row
 * between the fan and the core nozzle, and a stream that divides, the turbojet's
 * way (one bisection inside another) would need four levels of search. Instead
 * the ducts between the components are treated as five small volumes whose
 * pressures are part of the state: each fills with what the component in
 * front of it delivers and empties into the one behind. Every step the five
 * pressures are moved together, implicitly, toward the values at which
 * everything that goes in comes out. That is cheap, it cannot become unstable,
 * and it behaves sensibly in every corner the operator can reach: cranking,
 * windmilling, surge, a valve dumping air from one stream into the other.
 *
 * Sized after the high-bypass engines of single-aisle airliners: a fan 1.55 m
 * across, about 320 kg/s of air, a bypass ratio a little over five, an overall
 * pressure ratio of about 27 and 110 kN of thrust.
 */

export { CP_AIR, CP_GAS, FAR_STOICH, LHV } from '../shared/gasTurbine';

export const DESIGN = {
  /** shaft speeds at 100 %, rev/min */
  n1Rpm: 5200,
  n2Rpm: 14460,
  /** air through the bypass and through the core at 100 % N1, sea level static, kg/s */
  bypassFlow: 285,
  coreFlow: 54,
  /** pressure ratio of the fan's outer part, which feeds the bypass */
  fanPR: 1.65,
  /** from the fan face to the booster exit: the fan's root and the three booster stages */
  boosterPR: 2.4,
  hpcPR: 11.25,
  etaFan: 0.89,
  etaBooster: 0.87,
  etaHpc: 0.845,
  /** turbine entry temperature at take-off, K */
  T4: 1525,
  etaHpt: 0.885,
  etaLpt: 0.91,
  etaBurner: 0.995,
  /** fraction of the delivery pressure lost in the combustion chamber, and in the bypass duct */
  burnerLoss: 0.05,
  ductLoss: 0.015,
  intakeRecovery: 0.995,
  mechanical: 0.99,
  /** power taken by the accessory gearbox from the high-pressure spool at 100 % N2 without the generator, W */
  hpAccessory: 60e3,
};

export const OMEGA1 = (DESIGN.n1Rpm * Math.PI) / 30;
export const OMEGA2 = (DESIGN.n2Rpm * Math.PI) / 30;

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

/** The outer part of the fan, which feeds the bypass. Its speed lines are steep: the tips are supersonic at full speed. */
export const FAN = new CompressorMap({
  flow: DESIGN.bypassFlow,
  pr: DESIGN.fanPR,
  prSurge: 1.92,
  surgeExp: 2.0,
  choke: 1.02,
  chokeExp: 1.0,
  chokeFloor: 0.9,
  dip: [0, 0.5, 0.1],
  eta: DESIGN.etaFan,
  etaFall: 0.15,
  lineExp: [2.2, 5],
});

/** The fan's root and the booster stages, from the fan face to the compressor's face. */
export const BOOSTER = new CompressorMap({
  flow: DESIGN.coreFlow,
  pr: DESIGN.boosterPR,
  prSurge: 2.95,
  surgeExp: 1.6,
  choke: 1.03,
  chokeExp: 1.1,
  chokeFloor: 0.7,
  dip: [0.1, 0.5, 0.16],
  eta: DESIGN.etaBooster,
  etaFall: 0.25,
  lineExp: [2, 4],
});

/** The nine-stage high-pressure compressor. Its variable stator vanes keep its part-speed weakness modest. */
export const HPC = new CompressorMap({
  flow: DESIGN.coreFlow,
  pr: DESIGN.hpcPR,
  prSurge: 13.9,
  surgeExp: 2.3,
  choke: 1.03,
  chokeExp: 2.7,
  chokeFloor: 0.2,
  dip: [0.16, 0.62, 0.12],
  eta: DESIGN.etaHpc,
  etaFall: 0.7,
  lineExp: [2, 4],
});

// ───────────────────────────── sizing ─────────────────────────────

interface Sizing {
  /** bypass and core nozzle areas, m2 */
  a18: number;
  a8: number;
  /** flow capacity of each turbine, W sqrt(T) / P, and its design expansion ratio */
  k4: number;
  prHpt: number;
  k45: number;
  prLpt: number;
  /** square of the gas speed each turbine is designed for */
  c0Hpt: number;
  c0Lpt: number;
  /** conditions at the compressor face at the design point, for its corrected speed and flow */
  T25: number;
  P25: number;
  T3: number;
  P3: number;
  T45: number;
  T5: number;
  /** flow function of the combustion chamber at the design point */
  q3: number;
  fuel: number;
  thrust: number;
  bypassThrust: number;
  coreThrust: number;
}

/** Turbines and nozzles sized so that the design point is in balance. */
function size(): Sizing {
  const D = DESIGN;
  const P2 = P_REF * D.intakeRecovery;
  const T2 = T_REF;
  const T13 = compressedT(T2, D.fanPR, D.etaFan);
  const P13 = P2 * D.fanPR;
  const P18 = P13 * (1 - D.ductLoss);
  const a18 = D.bypassFlow / nozzleFlow(P18, T13, P_REF, 1, G_AIR);
  const T25 = compressedT(T2, D.boosterPR, D.etaBooster);
  const P25 = P2 * D.boosterPR;
  const T3 = compressedT(T25, D.hpcPR, D.etaHpc);
  const P3 = P25 * D.hpcPR;
  const far = farFor(T3, D.T4, D.etaBurner);
  const fuel = far * D.coreFlow;
  const W4 = D.coreFlow + fuel;
  const P4 = P3 * (1 - D.burnerLoss);
  const k = (G_GAS - 1) / G_GAS;
  // the high-pressure turbine drives the compressor and the accessories
  const powerHpc = D.coreFlow * CP_AIR * (T3 - T25);
  const dT1 = (powerHpc / D.mechanical + D.hpAccessory) / (W4 * CP_GAS);
  const T45 = D.T4 - dT1;
  const prHpt = Math.pow(1 - dT1 / (D.etaHpt * D.T4), -1 / k);
  const P45 = P4 / prHpt;
  // the low-pressure turbine drives the fan and the booster
  const powerLp = D.bypassFlow * CP_AIR * (T13 - T2) + D.coreFlow * CP_AIR * (T25 - T2);
  const dT2 = powerLp / D.mechanical / (W4 * CP_GAS);
  const T5 = T45 - dT2;
  const prLpt = Math.pow(1 - dT2 / (D.etaLpt * T45), -1 / k);
  const P5 = P45 / prLpt;
  const a8 = W4 / nozzleFlow(P5, T5, P_REF, 1, G_GAS);
  const bypass = nozzleExit(P18, T13, P_REF, G_AIR, CP_AIR);
  const core = nozzleExit(P5, T5, P_REF, G_GAS, CP_GAS);
  const bypassThrust = bypass.thrust(D.bypassFlow, a18);
  const coreThrust = core.thrust(W4, a8);
  return {
    a18,
    a8,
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
    q3: (D.coreFlow * Math.sqrt(T3)) / P3,
    fuel,
    thrust: bypassThrust + coreThrust,
    bypassThrust,
    coreThrust,
  };
}

export const SIZING = size();
/** exit radii of the two propelling nozzles, m: the core nozzle is an annulus round the exhaust plug (the model is drawn to them) */
export const BYPASS_AREA = SIZING.a18 / 0.97;
export const CORE_AREA = SIZING.a8 / 0.97;

/** Area of the variable bleed valves, fully open, as a fraction of the core nozzle's: they can dump a good share of the booster's air at low speed. */
const VBV_AREA = 0.11 * SIZING.a8;
/** Effective area of the reverser's cascades, as a fraction of the bypass nozzle's: a little larger, so the fan does not stall when its exit is moved. */
const CASCADE_AREA = 1.06 * SIZING.a18;
/** Share of the bypass air the cascades turn forward; the axial component of its velocity, after the losses of turning. */
export const REVERSE_EFFECT = 0.72;

// ───────────────────────────── the gas path ─────────────────────────────

/** Conditions at the engine's face and the operator's and controller's settings that the gas path needs, at one instant. */
export interface GasInput {
  /** spool speeds, fractions of 100 % */
  n1: number;
  n2: number;
  /** total temperature and pressure at the fan face, ambient static pressure, flight speed */
  T2: number;
  P2: number;
  pAmb: number;
  v0: number;
  /** fuel reaching the burners, kg/s */
  fuel: number;
  lit: boolean;
  /** air drawn off behind the compressor for the aircraft (air conditioning, anti-icing), kg/s asked for */
  bleed: number;
  /** variable bleed valves: 0 shut .. 1 open */
  vbv: number;
  /** reverser sleeve: 0 stowed .. 1 deployed */
  reverser: number;
  fan: MapCondition;
  booster: MapCondition;
  hpc: MapCondition;
  /** 1 healthy; lower when the blades are worn or burned */
  hptHealth: number;
  /** 0..1 while that compressor is in the broken-down part of a surge cycle */
  fanStall: number;
  boosterStall: number;
  hpcStall: number;
}

/** Everything the gas path is doing at one instant. Pressures and temperatures are totals unless named otherwise. */
export interface GasState {
  // the five volumes, Pa (state)
  P13: number;
  P25: number;
  P3: number;
  P45: number;
  P5: number;

  T13: number;
  T25: number;
  T3: number;
  P4: number;
  T4: number;
  T45: number;
  T5: number;

  /** air into the fan face, kg/s */
  W2: number;
  /** air the fan delivers to the bypass, and what leaves through the bypass nozzle and through the cascades */
  W13: number;
  W18: number;
  Wcasc: number;
  /** air the booster delivers, what the variable bleed valves dump into the bypass, what the compressor passes */
  W25: number;
  Wvbv: number;
  W3: number;
  /** air drawn off for the aircraft */
  Wbleed: number;
  /** gas through each turbine and out of the core nozzle */
  W4: number;
  W45: number;
  W8: number;

  /** pressure ratios */
  PRfan: number;
  PRbooster: number;
  PRhpc: number;
  /** where each compressor stands on its map: corrected speed, corrected flow (fractions of design), the surge line's pressure ratio at that speed */
  nFan: number;
  wFan: number;
  surgeFan: number;
  nBooster: number;
  wBooster: number;
  surgeBooster: number;
  nHpc: number;
  wHpc: number;
  surgeHpc: number;
  etaFan: number;
  etaBooster: number;
  etaHpc: number;

  /** power absorbed by the fan, the booster and the compressor, and delivered by the two turbines, W */
  powerFan: number;
  powerBooster: number;
  powerHpc: number;
  powerHpt: number;
  powerLpt: number;

  /** fuel actually burned in the chamber, kg/s; the rest leaves unburned */
  burned: number;
  far: number;

  /** the two jets: velocity and static temperature in the exit plane, whether choked */
  V18: number;
  T18: number;
  V8: number;
  T8: number;
  coreChoked: boolean;
  /** thrust of the bypass stream (negative when the cascades turn it forward), of the core, the drag of taking the air aboard, and the net, N */
  thrustBypass: number;
  thrustCore: number;
  ramDrag: number;
  thrust: number;
}

/** share of the stoichiometric fuel that can burn inside the chamber; any more burns behind it, or not at all */
const RICH_LIMIT = 0.72;

/** Combustion is less complete at the low pressures of starting and idling. */
export function burnerEfficiency(P3: number): number {
  return DESIGN.etaBurner - 0.12 * (1 - smoothstep(1.1e5, 3.5e5, P3));
}

/** Temperature after a compressor working at pressure ratio pr; below one, it acts as a turbine and the stream gives up heat. */
function compressorExit(Tin: number, pr: number, eta: number): number {
  const x = Math.pow(Math.max(pr, 0.4), (G_AIR - 1) / G_AIR) - 1;
  return Tin * (1 + (x >= 0 ? x / eta : x * eta));
}

/**
 * Flow through an opening either way, kg/s, positive from side 1 to side 2.
 * Within a band of nearly equal pressures it is made linear in their
 * difference, as the flow through a real, viscous opening is: a nozzle's
 * square-root law has an infinite slope at zero, which no solver can follow.
 */
function vent(p1: number, T1: number, p2: number, T2: number, area: number, g: number): number {
  if (area <= 0) return 0;
  const dp = p1 - p2;
  const lo = Math.min(p1, p2);
  const band = 0.004 * lo;
  const T = dp >= 0 ? T1 : T2;
  if (Math.abs(dp) >= band) return Math.sign(dp) * nozzleFlow(lo + Math.abs(dp), T, lo, area, g);
  return (nozzleFlow(lo + band, T, lo, area, g) * dp) / band;
}

/** Flow through a turbine, with the same linear band near an expansion ratio of one, and a little backflow allowed through it. */
function turbine(k: number, prDesign: number, pIn: number, Tin: number, pOut: number): number {
  const x = pOut / pIn;
  if (x <= 0.99) return turbineFlow(k, prDesign, pIn, Tin, pOut);
  const edge = turbineFlow(k, prDesign, pIn, Tin, 0.99 * pIn);
  return (edge * (1 - Math.min(x, 1.02))) / 0.01;
}

/** volumes of the ducts between the components, m3; small enough not to matter to anything the eye can follow */
const VOLUME = { P13: 2.0, P25: 0.15, P3: 0.07, P45: 0.08, P5: 0.5 };
const KEYS = ['P13', 'P25', 'P3', 'P45', 'P5'] as const;
type Key = (typeof KEYS)[number];

/** temperature rise of air churned by a compressor that delivers almost no pressure, at full speed, K */
const CHURN_HEAT = 60;

export class TurbofanGas {
  readonly s: GasState;
  private flowOut = { w: 0, u: 0 };
  // scratch for the implicit update
  private f0 = new Float64Array(5);
  private f1 = new Float64Array(5);
  private jac = new Float64Array(25);
  private rhs = new Float64Array(5);
  private cap = new Float64Array(5);

  constructor(i: GasInput) {
    this.s = {
      P13: i.P2,
      P25: i.P2,
      P3: i.P2,
      P45: i.pAmb,
      P5: i.pAmb,
      T13: i.T2,
      T25: i.T2,
      T3: i.T2,
      P4: i.P2,
      T4: i.T2,
      T45: i.T2,
      T5: i.T2,
      W2: 0,
      W13: 0,
      W18: 0,
      Wcasc: 0,
      W25: 0,
      Wvbv: 0,
      W3: 0,
      Wbleed: 0,
      W4: 0,
      W45: 0,
      W8: 0,
      PRfan: 1,
      PRbooster: 1,
      PRhpc: 1,
      nFan: 0,
      wFan: 0,
      surgeFan: 1,
      nBooster: 0,
      wBooster: 0,
      surgeBooster: 1,
      nHpc: 0,
      wHpc: 0,
      surgeHpc: 1,
      etaFan: 0.5,
      etaBooster: 0.5,
      etaHpc: 0.5,
      powerFan: 0,
      powerBooster: 0,
      powerHpc: 0,
      powerHpt: 0,
      powerLpt: 0,
      burned: 0,
      far: 0,
      V18: 0,
      T18: i.T2,
      V8: 0,
      T8: i.T2,
      coreChoked: false,
      thrustBypass: 0,
      thrustCore: 0,
      ramDrag: 0,
      thrust: 0,
    };
    this.evaluate(i);
  }

  /** Back to still air at the given conditions. */
  reset(i: GasInput): void {
    const s = this.s;
    s.P13 = s.P25 = s.P3 = i.P2;
    s.P45 = s.P5 = i.pAmb;
    this.evaluate(i);
  }

  /**
   * Work out every flow, temperature and power from the five pressures in the
   * state. `net` receives, for each volume, what flows in less what flows out.
   */
  evaluate(i: GasInput, net?: Float64Array): void {
    const s = this.s;
    const D = DESIGN;
    const fo = this.flowOut;
    const theta2 = i.T2 / T_REF;
    const delta2 = i.P2 / P_REF;
    const sq2 = Math.sqrt(theta2);

    // ── fan, outer part: from the fan face into the bypass duct ──
    const nFan = i.n1 / sq2;
    const prFan = s.P13 / i.P2;
    FAN.flowAt(nFan, prFan, i.fan, fo);
    const W13 = fo.w * D.bypassFlow * delta2 / sq2 * (1 - 0.7 * i.fanStall);
    const etaFan = FAN.efficiency(nFan, fo.u, i.fan);
    const T13 = compressorExit(i.T2, prFan, etaFan) + 30 * i.fanStall * i.n1 * i.n1;
    s.nFan = nFan;
    s.wFan = fo.w;
    s.surgeFan = FAN.surgePR(nFan, i.fan);
    s.etaFan = etaFan;

    // ── fan root and booster: from the fan face to the compressor's face ──
    const prB = s.P25 / i.P2;
    BOOSTER.flowAt(nFan, prB, i.booster, fo);
    const W25 = fo.w * D.coreFlow * delta2 / sq2 * (1 - 0.7 * i.boosterStall);
    const etaB = BOOSTER.efficiency(nFan, fo.u, i.booster);
    const surgeB = BOOSTER.surgePR(nFan, i.booster);
    const idleB = clamp(1 - (prB - 1) / (0.5 * Math.max(1e-4, surgeB - 1)), 0, 2);
    const T25 = compressorExit(i.T2, prB, etaB) + CHURN_HEAT * 0.4 * idleB * idleB * i.n1 * i.n1 + 70 * i.boosterStall * i.n1 * i.n1;
    s.nBooster = nFan;
    s.wBooster = fo.w;
    s.surgeBooster = surgeB;
    s.etaBooster = etaB;

    // ── variable bleed valves: booster air let out into the bypass duct ──
    const Wvbv = i.vbv > 0.001 ? vent(s.P25, T25, s.P13, T13, i.vbv * VBV_AREA, G_AIR) : 0;

    // ── high-pressure compressor ──
    const theta25 = T25 / SIZING.T25;
    const delta25 = s.P25 / SIZING.P25;
    const sq25 = Math.sqrt(theta25);
    const nHpc = i.n2 / sq25;
    const prC = s.P3 / s.P25;
    HPC.flowAt(nHpc, prC, i.hpc, fo);
    const W3 = fo.w * D.coreFlow * delta25 / sq25 * (1 - 0.75 * i.hpcStall);
    const etaC = HPC.efficiency(nHpc, fo.u, i.hpc);
    const surgeC = HPC.surgePR(nHpc, i.hpc);
    // a compressor that delivers almost no pressure still churns the air, and that work all ends up as heat
    const idleC = clamp(1 - (prC - 1) / (0.5 * Math.max(1e-4, surgeC - 1)), 0, 2);
    const T3 = compressorExit(T25, prC, etaC) + CHURN_HEAT * idleC * idleC * i.n2 * i.n2 + 220 * i.hpcStall * i.n2 * i.n2;
    s.nHpc = nHpc;
    s.wHpc = fo.w;
    s.surgeHpc = surgeC;
    s.etaHpc = etaC;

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
    const q = (Wair * Math.sqrt(Math.max(T3, 1))) / Math.max(s.P3, 1) / SIZING.q3;
    const P4 = s.P3 * (1 - Math.min(0.09, D.burnerLoss * q * q));
    const g = i.lit ? G_GAS : G_AIR;
    const cp = i.lit ? CP_GAS : CP_AIR;
    const k = (g - 1) / g;

    // ── high-pressure turbine: its nozzle guide vanes are choked over most of the range ──
    const W4 = turbine(SIZING.k4 * (1 + 0.03 * (1 - i.hptHealth)), SIZING.prHpt, P4, T4, s.P45);
    const x1 = s.P45 < P4 ? 1 - Math.pow(s.P45 / P4, k) : 0;
    const nu1 = i.n2 / Math.sqrt(Math.max(1e-9, (cp * T4 * x1) / SIZING.c0Hpt));
    const eta1 = D.etaHpt * clamp(1 - 0.8 * (1 - nu1) * (1 - nu1), 0.25, 1) * i.hptHealth;
    const T45 = T4 * (1 - eta1 * x1);

    // ── low-pressure turbine ──
    const W45 = turbine(SIZING.k45, SIZING.prLpt, s.P45, T45, s.P5);
    const x2 = s.P5 < s.P45 ? 1 - Math.pow(s.P5 / s.P45, k) : 0;
    const nu2 = i.n1 / Math.sqrt(Math.max(1e-9, (cp * T45 * x2) / SIZING.c0Lpt));
    const eta2 = D.etaLpt * clamp(1 - 1.3 * (1 - nu2) * (1 - nu2), 0.25, 1);
    const T5 = T45 * (1 - eta2 * x2);

    // ── the two nozzles, and the cascades when the reverser is out ──
    const rev = clamp01(i.reverser);
    const P18 = s.P13 * (1 - D.ductLoss * clamp01(s.wFan * s.wFan));
    // when the duct is below the pressure outside, air comes in backwards through the nozzle
    const W18 = vent(P18, T13, i.pAmb, i.T2, SIZING.a18 * (1 - 0.95 * rev), G_AIR);
    const Wcasc = rev > 0.001 ? vent(s.P13 * (1 - 2 * D.ductLoss), T13, i.pAmb, i.T2, CASCADE_AREA * rev, G_AIR) : 0;
    const W8 = vent(s.P5 * 0.99, T5, i.pAmb, i.T2, SIZING.a8, g);

    if (net) {
      net[0] = W13 + Wvbv - W18 - Wcasc;
      net[1] = W25 - W3 - Wvbv;
      net[2] = W3 - Wbleed + (i.lit ? burned : 0) - W4;
      net[3] = W4 - W45;
      net[4] = W45 - W8;
      const cap = this.cap;
      cap[0] = VOLUME.P13 / (R_GAS * T13);
      cap[1] = VOLUME.P25 / (R_GAS * T25);
      cap[2] = VOLUME.P3 / (R_GAS * 0.5 * (T3 + T4));
      cap[3] = VOLUME.P45 / (R_GAS * T45);
      cap[4] = VOLUME.P5 / (R_GAS * T5);
      return;
    }

    s.T13 = T13;
    s.T25 = T25;
    s.T3 = T3;
    s.P4 = P4;
    s.T4 = T4;
    s.T45 = T45;
    s.T5 = T5;
    s.W2 = W13 + W25;
    s.W13 = W13;
    s.W18 = W18;
    s.Wcasc = Wcasc;
    s.W25 = W25;
    s.Wvbv = Wvbv;
    s.W3 = W3;
    s.Wbleed = Wbleed;
    s.W4 = W4;
    s.W45 = W45;
    s.W8 = W8;
    s.PRfan = prFan;
    s.PRbooster = prB;
    s.PRhpc = prC;
    s.burned = burned;
    s.far = Wair > 1e-3 ? burned / Wair : 0;
    // work done on the air the valves dump is only done as far as the valves
    s.powerFan = W13 * CP_AIR * (T13 - i.T2);
    s.powerBooster = W25 * CP_AIR * (T25 - i.T2);
    s.powerHpc = W3 * CP_AIR * (T3 - T25);
    s.powerHpt = W4 * cp * (T4 - T45);
    s.powerLpt = W45 * cp * (T45 - T5);

    const by = nozzleExit(P18, T13, i.pAmb, G_AIR, CP_AIR);
    s.V18 = by.V;
    s.T18 = by.Te;
    const core = nozzleExit(s.P5 * 0.99, T5, i.pAmb, g, cp);
    s.V8 = core.V;
    s.T8 = core.Te;
    s.coreChoked = core.choked;
    // the cascades turn their share of the bypass air forward
    const casc = nozzleExit(s.P13 * (1 - 2 * D.ductLoss), T13, i.pAmb, G_AIR, CP_AIR);
    s.thrustBypass = (W18 > 0 ? by.thrust(W18, SIZING.a18 * (1 - 0.95 * rev)) : 0) - REVERSE_EFFECT * Math.max(0, Wcasc) * casc.V;
    s.thrustCore = W8 > 0 ? core.thrust(W8, SIZING.a8) : 0;
    s.ramDrag = s.W2 * i.v0;
    s.thrust = s.thrustBypass + s.thrustCore - s.ramDrag;
  }

  /**
   * Advance the five pressures by dt, implicitly: the step is taken from the
   * linearised flows at its end, so it is stable however short the volumes'
   * own time constants. A very long dt is a Newton iteration toward the
   * steady state.
   */
  step(i: GasInput, dt: number): void {
    const s = this.s;
    const f0 = this.f0;
    const f1 = this.f1;
    const J = this.jac;
    const b = this.rhs;
    const cap = this.cap;
    this.evaluate(i, f0);
    const c = Array.from(cap);
    for (let j = 0; j < 5; j++) {
      const key = KEYS[j];
      const p = s[key];
      const h = Math.max(5, 1e-4 * p);
      s[key] = p + h;
      this.evaluate(i, f1);
      s[key] = p;
      for (let r = 0; r < 5; r++) J[r * 5 + j] = (f1[r] - f0[r]) / h;
    }
    // (C/dt - J) dP = f
    for (let r = 0; r < 5; r++) {
      for (let j = 0; j < 5; j++) J[r * 5 + j] = (r === j ? c[r] / dt : 0) - J[r * 5 + j];
      b[r] = f0[r];
    }
    if (solve5(J, b)) {
      for (let j = 0; j < 5; j++) {
        const key: Key = KEYS[j];
        const p = s[key];
        // never more than a third of the way in one step: the flows are far from linear
        const d = clamp(b[j], -0.33 * p, 0.5 * p);
        s[key] = clamp(p + d, 0.25 * i.pAmb, 8e6);
      }
    }
    this.evaluate(i);
  }

  /**
   * Bring the gas path to the steady state for fixed spool speeds and fuel
   * flow. The first steps are short, so the pressures find their way as they
   * would in the engine; the steps then lengthen until each is a Newton
   * iteration. Started far from the answer, a Newton iteration alone can be
   * thrown anywhere.
   */
  settle(i: GasInput, iterations = 30, firstStep = 0.004): void {
    let dt = firstStep;
    for (let k = 0; k < iterations; k++) {
      this.step(i, dt);
      dt = Math.min(5, dt * 1.6);
    }
  }

  /** Imbalance of what goes into and out of the five volumes, kg/s, largest of them: zero in a steady state. */
  imbalance(i: GasInput): number {
    this.evaluate(i, this.f0);
    let m = 0;
    for (let r = 0; r < 5; r++) m = Math.max(m, Math.abs(this.f0[r]));
    this.evaluate(i);
    return m;
  }
}

/** Solve the 5 x 5 system A x = b in place (Gaussian elimination with partial pivoting); the answer is left in b. */
function solve5(A: Float64Array, b: Float64Array): boolean {
  const n = 5;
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

/** Surge margin: the share of the pressure rise the compressor can hold at this speed that is still in hand. Zero on the surge line. */
export function margin(pr: number, prSurge: number): number {
  return prSurge > 1.0005 ? clamp((prSurge - pr) / (prSurge - 1), -1, 1) : 1;
}

// ───────────────────────────── shaft balance ─────────────────────────────

/** Power taken from the high-pressure spool by the accessory gearbox, W, at speed n2 with the generator carrying `generator` watts. */
export function accessoryPower(n2: number, generator: number): number {
  return DESIGN.hpAccessory * n2 * n2 + (n2 > 0.3 ? generator / 0.85 : 0);
}

/** Net power on each spool, W: what its turbine gives less what its compressors take. */
export function spoolPowers(s: GasState, n2: number, generator = 0): { lp: number; hp: number } {
  return {
    lp: s.powerLpt * DESIGN.mechanical - s.powerFan - s.powerBooster,
    hp: s.powerHpt * DESIGN.mechanical - s.powerHpc - accessoryPower(n2, generator),
  };
}

/** Standard-day, sea-level static conditions at the fan face, everything healthy and shut. */
export function staticInput(): GasInput {
  return {
    n1: 0,
    n2: 0,
    T2: T_REF,
    P2: P_REF * DESIGN.intakeRecovery,
    pAmb: P_REF,
    v0: 0,
    fuel: 0,
    lit: false,
    bleed: 0,
    vbv: 0,
    reverser: 0,
    fan: HEALTHY,
    booster: HEALTHY,
    hpc: HEALTHY,
    hptHealth: 1,
    fanStall: 0,
    boosterStall: 0,
    hpcStall: 0,
  };
}

/** Speed below which the variable bleed valves are open, as a corrected N2, and how far they are open at the bottom of the range. */
export function vbvSchedule(n2c: number): number {
  return 1 - smoothstep(0.75, 0.92, n2c);
}

export interface SteadyPoint {
  n1: number;
  n2: number;
  fuel: number;
  state: GasState;
}

/**
 * The steady running point at high-pressure spool speed n2: the low-pressure
 * speed and the fuel flow at which both spools hold their speed. Null if the
 * engine cannot sustain itself there.
 */
export function steadyAt(n2: number, base: GasInput, guess?: { n1: number; fuel: number }, generator = 0): SteadyPoint | null {
  const input: GasInput = { ...base, n2, lit: true, n1: guess?.n1 ?? Math.max(0.05, 1.6 * n2 * n2 - 0.6 * n2), fuel: guess?.fuel ?? 0.05 + 1.2 * Math.pow(n2, 4) };
  input.vbv = base.vbv >= 0 ? base.vbv : vbvSchedule(n2);
  const gas = new TurbofanGas(input);
  let n1 = input.n1;
  let fuel = input.fuel;
  // Newton on (n1, fuel) with the two spool powers as the residuals
  const residual = (a: number, f: number): [number, number] => {
    input.n1 = a;
    input.fuel = f;
    gas.settle(input, 10, 0.05);
    const p = spoolPowers(gas.s, n2, generator);
    return [p.lp / 1e6, p.hp / 1e6];
  };
  gas.settle(input, 60);
  for (let it = 0; it < 30; it++) {
    const [r1, r2] = residual(n1, fuel);
    if (Math.abs(r1) < 2e-4 && Math.abs(r2) < 2e-4) {
      return { n1, n2, fuel, state: { ...gas.s } };
    }
    const dn = 0.004;
    const df = Math.max(0.002, 0.01 * fuel);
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
    const scale = Math.min(1, 0.12 / Math.abs(sn), (0.4 * fuel + 0.02) / Math.abs(sf));
    sn *= scale;
    sf *= scale;
    n1 = clamp(n1 + sn, 0.03, 1.2);
    fuel = clamp(fuel + sf, 0.003, 3);
  }
  return null;
}

/** The conditions of the reference test: corrected speeds and flows are quoted against these. */
export const REFERENCE = { T: T_REF, P: P_REF };
