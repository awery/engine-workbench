import { clamp, clamp01, smoothstep } from '../../core/mathx';
import { CP_AIR, CP_GAS, FAR_STOICH, G_AIR, G_GAS, P_REF, T_REF, burnedT, compressedT, farFor, nozzleFlow } from '../shared/gasTurbine';

/**
 * The gas turbine cycle of the free-turbine turboprop.
 *
 * Two shafts that share nothing but the gas. The gas generator is a
 * compressor (three axial stages and a centrifugal one) driven by the
 * compressor turbine; it makes hot gas under pressure and nothing else. The
 * power turbine behind it, on a shaft of its own, takes what is left out of
 * that gas and turns the propeller through the reduction gearbox. So the
 * propeller can be held still, feathered or run at any speed the governor
 * likes, and the gas generator does not care.
 *
 * Stations: 0 free stream, 1 inlet plenum, 2 compressor face, 3 compressor
 * delivery, 4 compressor turbine entry, 45 between the turbines (where the
 * interturbine temperature, ITT, is measured), 5 power turbine exit, 8 the
 * exhaust stacks. Sized after the small reverse-flow turboprops of commuter and
 * utility aircraft: about 3.6 kg/s of air, a pressure ratio of 8 and 750 kW
 * at the propeller.
 */

export const DESIGN = {
  /** gas generator speed at 100 %, rev/min */
  ngRpm: 37500,
  /** power turbine speed at 100 %, rev/min */
  ptRpm: 30000,
  /** reduction gearbox ratio: power turbine turns to one turn of the propeller */
  gear: 15,
  /** air mass flow, kg/s */
  flow: 3.6,
  pressureRatio: 8,
  etaCompressor: 0.8,
  /** compressor turbine entry temperature, K */
  T4: 1320,
  etaCT: 0.86,
  etaPT: 0.88,
  etaBurner: 0.98,
  /** fraction of the delivery pressure lost in the combustion chamber and its turns */
  burnerLoss: 0.05,
  /** total pressure recovered through the inlet screen and plenum */
  intakeRecovery: 0.985,
  mechanical: 0.99,
  gearEfficiency: 0.98,
  /** power taken from the gas generator by its pumps and gearbox at full speed, W */
  accessoryPower: 12e3,
  /** share of the compressor air let out by the bleed valve while it is open */
  bleedFraction: 0.07,
  /** jet pipe pressure over ambient at the design point: the exhaust stacks are wide and slow */
  exhaustRatio: 1.06,
  /** angle of the stacks to the engine axis: only the axial part of the exhaust jet pushes */
  stackAngle: (32 * Math.PI) / 180,
};

export const OMEGA_NG = (DESIGN.ngRpm * Math.PI) / 30;
export const OMEGA_PT = (DESIGN.ptRpm * Math.PI) / 30;
/** propeller speed at 100 % power turbine speed, rev/min */
export const PROP_RPM = DESIGN.ptRpm / DESIGN.gear;
export const OMEGA_PROP = OMEGA_PT / DESIGN.gear;

// ───────────────────────────── compressor map ─────────────────────────────

export interface MapCondition {
  /** the bleed valve is open: the axial stages unload and the surge line lifts */
  bleed: boolean;
  /** 0 healthy .. 1 badly fouled or eroded blading */
  wear: number;
  /** 0 clean .. 1 badly disturbed flow into the compressor (ice on the screen) */
  distortion: number;
}

export const HEALTHY: MapCondition = { bleed: false, wear: 0, distortion: 0 };

/** Corrected flow at which a speed line chokes, as a fraction of the design flow. */
export function chokeFlow(n: number, c: MapCondition = HEALTHY): number {
  return 1.035 * Math.max(Math.pow(n, 1.45), 0.53 * n) * (1 - 0.05 * c.wear);
}

/** Corrected flow at the surge end of a speed line. */
export function surgeFlow(n: number, c: MapCondition = HEALTHY): number {
  return chokeFlow(n, c) * 0.8986 * Math.pow(Math.max(n, 1e-3), 0.3);
}

/**
 * Pressure ratio at which the compressor surges at corrected speed `n`. The
 * axial stages in front of the centrifugal one have their weak spot at part
 * speed: that is the dip, and the reason for the bleed valve.
 */
export function surgePR(n: number, c: MapCondition = HEALTHY): number {
  const dip = 1 - 0.14 * Math.exp(-Math.pow((n - 0.68) / 0.13, 2));
  const lift = c.bleed ? 1 + 0.16 * (1 - smoothstep(0.75, 0.95, n)) : 1;
  const health = (1 - 0.1 * c.wear) * (1 - 0.2 * c.distortion);
  return 1 + 8.73 * Math.pow(n, 2.6) * dip * lift * health;
}

function lineExponent(n: number): number {
  return 2 + 2 * smoothstep(0.5, 1, n);
}

/** Pressure ratio on the speed line `n` at corrected flow `w` (fraction of design). */
export function speedLinePR(n: number, w: number, c: MapCondition = HEALTHY): number {
  const ws = surgeFlow(n, c);
  const wc = chokeFlow(n, c);
  const u = clamp01((w - ws) / Math.max(1e-6, wc - ws));
  return 1 + (surgePR(n, c) - 1) * (1 - Math.pow(u, lineExponent(n)));
}

/** Corrected flow delivered at speed `n` against pressure ratio `pr`; `u` is the position along the speed line, 0 at surge, 1 at choke. */
function compressorFlow(n: number, pr: number, c: MapCondition): { w: number; u: number } {
  const ws = surgeFlow(n, c);
  const wc = chokeFlow(n, c);
  const r = (pr - 1) / Math.max(1e-6, surgePR(n, c) - 1);
  const u = r >= 1 ? 0 : r >= 0 ? Math.pow(1 - r, 1 / lineExponent(n)) : Math.min(1.3, 1 + 0.3 * -r);
  return { w: ws + (wc - ws) * u, u };
}

function compressorEfficiency(n: number, u: number, c: MapCondition): number {
  const peak = DESIGN.etaCompressor + 0.003 - 0.42 * (1 - n) * (1 - n);
  return clamp(peak - 0.35 * (u - 0.62) * (u - 0.62) - 0.06 * c.wear - 0.03 * c.distortion, 0.45, 0.86);
}

// ───────────────────────────── sizing ─────────────────────────────

interface Sizing {
  /** flow capacities W sqrt(T) / P of the two turbines at their design expansion ratios, and those ratios */
  kCT: number;
  prCT: number;
  kPT: number;
  prPT: number;
  /** effective area of the two exhaust stacks together, m2 */
  a8: number;
  /** square of the gas speed each turbine is designed for */
  c0CT: number;
  c0PT: number;
  /** flow function of the combustion chamber at the design point */
  q3: number;
  fuel: number;
  T3: number;
  T45: number;
  T5: number;
  /** power turbine output at the design point, W */
  powerPT: number;
}

const ctTemp = (T: number, x: number, eta: number, g: number) => T * (1 - eta * (1 - Math.pow(x, (g - 1) / g)));

/** Turbines and exhaust sized so that the design point is in balance. */
function size(): Sizing {
  const D = DESIGN;
  const P2 = P_REF * D.intakeRecovery;
  const T3 = compressedT(T_REF, D.pressureRatio, D.etaCompressor);
  const P4 = P2 * D.pressureRatio * (1 - D.burnerLoss);
  const far = farFor(T3, D.T4, D.etaBurner);
  const fuel = far * D.flow;
  const W4 = D.flow + fuel;
  const powerC = D.flow * CP_AIR * (T3 - T_REF);
  const dT = (powerC / D.mechanical + D.accessoryPower) / (W4 * CP_GAS);
  const T45 = D.T4 - dT;
  const k = (G_GAS - 1) / G_GAS;
  const prCT = Math.pow(1 - dT / (D.etaCT * D.T4), -1 / k);
  const P45 = P4 / prCT;
  const P5 = P_REF * D.exhaustRatio;
  const prPT = P45 / P5;
  const dTis = T45 * (1 - Math.pow(prPT, -k));
  const T5 = T45 - D.etaPT * dTis;
  const a8 = W4 / nozzleFlow(P5, T5, P_REF, 1, G_GAS);
  return {
    kCT: (W4 * Math.sqrt(D.T4)) / P4,
    prCT,
    kPT: (W4 * Math.sqrt(T45)) / P45,
    prPT,
    a8,
    c0CT: CP_GAS * D.T4 * (1 - Math.pow(prCT, -k)),
    c0PT: CP_GAS * dTis,
    q3: (D.flow * Math.sqrt(T3)) / (P2 * D.pressureRatio),
    fuel,
    T3,
    T45,
    T5,
    powerPT: W4 * CP_GAS * (T45 - T5),
  };
}

export const SIZING = size();

// ───────────────────────────── the matched cycle ─────────────────────────────

export interface CycleInput {
  /** gas generator speed as a fraction of the design speed */
  n: number;
  /** power turbine speed as a fraction of its design speed */
  npt: number;
  /** total temperature and pressure at the compressor face */
  T2: number;
  P2: number;
  /** ambient static pressure, Pa */
  pAmb: number;
  /** flight speed, m/s */
  v0: number;
  /** fuel reaching the nozzles, kg/s */
  fuel: number;
  lit: boolean;
  map: MapCondition;
  /** 1 healthy; lower when the compressor turbine is worn or burned */
  ctHealth: number;
  /** if set, the compressor is surging: it holds this fraction of its surge pressure rise and passes little air */
  stalled?: number;
}

export interface CycleState {
  /** air entering the compressor, kg/s */
  W2: number;
  /** air let out through the bleed valve, kg/s */
  Wbleed: number;
  /** gas through the turbines and out of the stacks, kg/s */
  W4: number;
  PR: number;
  PRsurge: number;
  /** the point on the compressor map: corrected speed and flow as fractions of design */
  nCorr: number;
  wCorr: number;
  P3: number;
  T3: number;
  P4: number;
  T4: number;
  /** between the turbines: the ITT station */
  P45: number;
  T45: number;
  P5: number;
  T5: number;
  /** static temperature and velocity leaving the stacks */
  T8: number;
  V8: number;
  /** thrust of the exhaust jet, net of the momentum of the air taken in, N */
  jetThrust: number;
  /** power absorbed by the compressor and delivered by the compressor turbine, W */
  powerC: number;
  powerCT: number;
  /** power and torque the gas delivers to the power turbine, W and N m on its own shaft */
  powerPT: number;
  torquePT: number;
  /** fuel actually burned, kg/s */
  burned: number;
  far: number;
  etaC: number;
  etaCT: number;
  etaPT: number;
  /** the compressor cannot hold the pressure the turbines need: surge */
  surge: boolean;
}

function emptyState(i: CycleInput): CycleState {
  return {
    W2: 0,
    Wbleed: 0,
    W4: 0,
    PR: 1,
    PRsurge: surgePR(0, i.map),
    nCorr: 0,
    wCorr: 0,
    P3: i.P2,
    T3: i.T2,
    P4: i.P2,
    T4: i.T2,
    P45: i.P2,
    T45: i.T2,
    P5: i.pAmb,
    T5: i.T2,
    T8: i.T2,
    V8: 0,
    jetThrust: 0,
    powerC: 0,
    powerCT: 0,
    powerPT: 0,
    torquePT: 0,
    burned: 0,
    far: 0,
    etaC: 0.5,
    etaCT: DESIGN.etaCT,
    etaPT: 0,
    surge: false,
  };
}

/** share of the stoichiometric fuel that can burn inside the chamber */
const RICH_LIMIT = 0.72;

/**
 * Combustion is less complete at the low pressures of starting and idling, and
 * poor indeed at the barely raised pressure of a light-off, when much of the
 * fuel leaves the chamber half burned.
 */
export function burnerEfficiency(P3: number): number {
  return DESIGN.etaBurner - 0.1 * (1 - smoothstep(1.05e5, 2.6e5, P3)) - 0.25 * (1 - smoothstep(1.0e5, 1.25e5, P3));
}

/**
 * Expansion ratio pOut/pIn at which a turbine of capacity k passes the flow W,
 * from Stodola's ellipse turned round; 0 when it cannot pass that much at this
 * inlet pressure however low the outlet pressure.
 */
function passRatio(k: number, prDesign: number, W: number, Tin: number, pIn: number): number {
  const phi = (W * Math.sqrt(Tin)) / (k * pIn);
  const xd = 1 / prDesign;
  const y = 1 - phi * phi * (1 - xd * xd);
  return y > 0 ? Math.sqrt(y) : 0;
}

/**
 * Everything downstream of the compressor for a given delivery pressure and
 * air flow. The gas has to pass both turbines and leave through the stacks:
 * the turbines' expansion ratios follow from the flow, and what comes back is
 * how much more the stacks would pass than the engine delivers. The
 * compressor pressure ratio at which that is zero is the operating point.
 */
function downstream(i: CycleInput, s: CycleState, P3: number, T3: number, W3: number): number {
  const D = DESIGN;
  const g = i.lit ? G_GAS : G_AIR;
  const cp = i.lit ? CP_GAS : CP_AIR;
  const k = (g - 1) / g;
  let T4 = T3;
  let burned = 0;
  if (i.lit && W3 > 1e-4) {
    burned = Math.min(i.fuel, RICH_LIMIT * FAR_STOICH * W3);
    T4 = burnedT(T3, burned / W3, burnerEfficiency(P3));
  }
  const q = (W3 * Math.sqrt(T3)) / P3 / SIZING.q3;
  const P4 = P3 * (1 - Math.min(0.09, D.burnerLoss * q * q));
  const W4 = W3 + burned;
  s.P3 = P3;
  s.T3 = T3;
  s.P4 = P4;
  s.T4 = T4;
  s.W4 = W4;
  s.burned = burned;
  s.far = W3 > 1e-4 ? burned / W3 : 0;

  // the compressor turbine
  const x1 = passRatio(SIZING.kCT, SIZING.prCT, W4, T4, P4);
  if (x1 <= 0) return W4;
  const dh1 = cp * T4 * (1 - Math.pow(x1, k));
  const nu1 = i.n / Math.sqrt(Math.max(1e-9, dh1 / SIZING.c0CT));
  const eta1 = D.etaCT * clamp(1 - 0.8 * (1 - nu1) * (1 - nu1), 0.25, 1) * i.ctHealth;
  const P45 = P4 * x1;
  const T45 = ctTemp(T4, x1, eta1, g);
  s.P45 = P45;
  s.T45 = T45;
  s.etaCT = eta1;
  s.powerCT = W4 * cp * (T4 - T45);

  // the power turbine: an impulse wheel whose torque falls in a straight line from twice its design value at standstill
  const x2 = passRatio(SIZING.kPT, SIZING.prPT, W4, T45, P45);
  if (x2 <= 0) return W4;
  const P5 = P45 * x2;
  const dh2 = cp * T45 * (1 - Math.pow(x2, k));
  const speedRef = Math.sqrt(Math.max(0, dh2 / SIZING.c0PT));
  const nu2 = speedRef > 1e-4 ? i.npt / speedRef : 10;
  const shape = Math.max(-0.4, nu2 * (2 - nu2));
  const eta2 = D.etaPT * shape;
  const T5 = T45 - (eta2 * dh2) / cp;
  s.P5 = P5;
  s.T5 = T5;
  s.etaPT = eta2;
  s.powerPT = W4 * dh2 * eta2;
  const omegaRef = speedRef * OMEGA_PT;
  s.torquePT = nu2 > 0.05 ? s.powerPT / (i.npt * OMEGA_PT) : speedRef > 1e-4 ? (W4 * dh2 * D.etaPT * (2 - nu2)) / omegaRef : 0;

  // the exhaust stacks
  const crit = Math.pow(2 / (g + 1), g / (g - 1));
  const choked = i.pAmb / P5 < crit;
  const pe = choked ? P5 * crit : Math.min(P5, i.pAmb);
  s.T8 = T5 * Math.pow(pe / Math.max(P5, 1), k);
  s.V8 = Math.sqrt(Math.max(0, 2 * cp * (T5 - s.T8)));
  s.jetThrust = (W4 * s.V8 + (pe - i.pAmb) * SIZING.a8) * Math.cos(D.stackAngle);
  return W4 - nozzleFlow(P5, T5, i.pAmb, SIZING.a8, g);
}

/** temperature rise from churning at full speed and no pressure rise, K, and the share of the surge pressure rise below which it sets in */
const CHURN_HEAT = 45;
const CHURN_BELOW = 0.5;

/** Solve the operating point of the engine at one instant. */
export function solveCycle(i: CycleInput, out?: CycleState): CycleState {
  const s = out ?? emptyState(i);
  const theta = i.T2 / T_REF;
  const delta = i.P2 / P_REF;
  const nc = i.n / Math.sqrt(theta);
  const toFlow = (DESIGN.flow * delta) / Math.sqrt(theta);
  const prS = surgePR(nc, i.map);
  s.nCorr = nc;
  s.PRsurge = prS;
  s.surge = false;
  if (i.n < 0.004) {
    Object.assign(s, emptyState(i));
    s.PRsurge = prS;
    return s;
  }
  const bleed = i.map.bleed ? DESIGN.bleedFraction : 0;
  const compress = (pr: number, eta: number) => compressedT(i.T2, pr, eta);

  if (i.stalled !== undefined) {
    // surging: the flow has broken down and the delivery pressure has collapsed
    const pr = 1 + (prS - 1) * i.stalled;
    const T3 = compress(pr, 0.45);
    const W3 = 0.45 * surgeFlow(nc, i.map) * toFlow;
    downstream(i, s, i.P2 * pr, T3, W3);
    s.W2 = W3;
    s.Wbleed = 0;
    s.PR = pr;
    s.wCorr = W3 / toFlow;
    s.etaC = 0.45;
    s.powerC = W3 * CP_AIR * (T3 - i.T2) * 1.6;
    s.jetThrust -= W3 * i.v0;
    s.surge = true;
    return s;
  }

  // compressor flow falls and the flow the turbines and stacks can pass rises with delivery pressure: find where they meet
  const residual = (pr: number): number => {
    const c = compressorFlow(nc, pr, i.map);
    const eta = compressorEfficiency(nc, c.u, i.map);
    const W2 = c.w * toFlow;
    const W3 = W2 * (1 - bleed);
    const idle = clamp(1 - (pr - 1) / (CHURN_BELOW * Math.max(1e-4, prS - 1)), 0, 2);
    const r = downstream(i, s, i.P2 * pr, compress(pr, eta) + CHURN_HEAT * idle * idle * i.n * i.n, W3);
    s.W2 = W2;
    s.Wbleed = W2 - W3;
    s.PR = pr;
    s.wCorr = c.w;
    s.etaC = eta;
    return r;
  };
  let lo = Math.max(0.6, (i.pAmb / i.P2) * 1.0002);
  let hi = prS;
  if (residual(hi) > 0) {
    // even at the surge line the turbines cannot swallow what the compressor delivers
    s.surge = true;
  } else if (residual(lo) <= 0) {
    Object.assign(s, emptyState(i));
    s.nCorr = nc;
    s.PRsurge = prS;
    return s;
  } else {
    for (let k = 0; k < 26; k++) {
      const mid = 0.5 * (lo + hi);
      if (residual(mid) > 0) lo = mid;
      else hi = mid;
    }
    residual(0.5 * (lo + hi));
  }
  // work is done on the bleed air only as far as the valve, between the axial and the centrifugal stages
  const dT = s.T3 - i.T2;
  s.powerC = (s.W2 - s.Wbleed) * CP_AIR * dT + s.Wbleed * CP_AIR * dT * 0.4;
  s.jetThrust -= s.W2 * i.v0;
  return s;
}

/** Surge margin: the share of the pressure rise the compressor can hold at this speed that is still in hand. */
export function surgeMargin(s: CycleState): number {
  return s.PRsurge > 1.0005 ? clamp((s.PRsurge - s.PR) / (s.PRsurge - 1), -1, 1) : 1;
}

/** Net power on the gas generator shaft at an operating point, W. */
export function netPower(s: CycleState, n: number): number {
  return s.powerCT * DESIGN.mechanical - s.powerC - DESIGN.accessoryPower * n * n;
}

export interface SteadyPoint {
  n: number;
  fuel: number;
  state: CycleState;
}

/**
 * Fuel flow that holds the gas generator at speed `n` in the given air with
 * the power turbine at `npt`, or null if no fuel flow will.
 */
export function steadyFuel(n: number, base: Omit<CycleInput, 'n' | 'fuel' | 'lit'>): SteadyPoint | null {
  const at = (fuel: number) => solveCycle({ ...base, n, fuel, lit: true });
  let lo = 0.0005;
  let hi = 0.2;
  if (netPower(at(lo), n) > 0) return null;
  let top = at(hi);
  for (let k = 0; k < 30 && (top.surge || netPower(top, n) < 0); k++) {
    hi *= 0.85;
    top = at(hi);
    if (hi < lo * 1.05) return null;
  }
  if (netPower(top, n) < 0) return null;
  let state = top;
  for (let k = 0; k < 28; k++) {
    const mid = 0.5 * (lo + hi);
    state = at(mid);
    if (state.surge || netPower(state, n) > 0) hi = mid;
    else lo = mid;
  }
  const fuel = 0.5 * (lo + hi);
  state = at(fuel);
  return state.surge ? null : { n, fuel, state };
}

/** Standard-day, sea-level static conditions at the compressor face, power turbine at `npt`. */
export function staticInlet(map: MapCondition = HEALTHY, npt = 1): Omit<CycleInput, 'n' | 'fuel' | 'lit'> {
  return { T2: T_REF, P2: P_REF * DESIGN.intakeRecovery, pAmb: P_REF, v0: 0, npt, map, ctHealth: 1 };
}

/** Gas generator speed below which the bleed valve is open. */
export const BLEED_CLOSES = 0.8;
