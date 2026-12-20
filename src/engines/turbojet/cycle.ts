import { clamp, clamp01, smoothstep } from '../../core/mathx';

/**
 * The gas turbine cycle of the single-spool turbojet: what each component
 * does to the air passing through it, and the operating point at which
 * compressor, combustion chamber, turbine and nozzle agree on one mass flow.
 *
 * Station numbers follow the usual convention: 0 free stream, 2 compressor
 * face, 3 compressor delivery, 4 turbine entry, 5 turbine exit (jet pipe),
 * 8 nozzle throat. Sized after the small axial turbojets of the late 1950s:
 * about 24 kg/s of air, a pressure ratio of 5.5 and 15 kN of thrust.
 */

export const R_GAS = 287.05;
export const CP_AIR = 1005;
export const CP_GAS = 1148;
const G_AIR = 1.4;
const G_GAS = 1.333;
/** lower heating value of kerosene, J/kg */
export const LHV = 43.1e6;
/** stoichiometric fuel/air ratio of kerosene */
export const FAR_STOICH = 0.068;
const T_REF = 288.15;
const P_REF = 101325;

export const DESIGN = {
  /** shaft speed at 100 %, rev/min */
  rpm: 13800,
  /** air mass flow, kg/s */
  flow: 24,
  pressureRatio: 5.5,
  etaCompressor: 0.84,
  /** turbine entry temperature, K */
  T4: 1150,
  etaTurbine: 0.87,
  etaBurner: 0.98,
  /** fraction of the delivery pressure lost in the combustion chamber */
  burnerLoss: 0.05,
  intakeRecovery: 0.99,
  mechanical: 0.99,
  /** power taken by the gearbox, pumps and generator at full speed, W */
  accessoryPower: 30e3,
  /** share of the compressor air blown overboard while the bleed valve is open */
  bleedFraction: 0.085,
};

export const OMEGA_DESIGN = (DESIGN.rpm * Math.PI) / 30;

// ───────────────────────────── compressor map ─────────────────────────────

export interface MapCondition {
  /** the bleed valve is open: front stages unload and the surge line lifts */
  bleed: boolean;
  /** 0 healthy .. 1 badly eroded or fouled blading */
  wear: number;
  /** 0 clean .. 1 badly distorted flow into the compressor (ice, crosswind) */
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
 * Pressure ratio at which the compressor surges at corrected speed `n`.
 * A fixed-geometry axial compressor has its weak spot at part speed, where the
 * front stages are close to stalling: that is the dip, and the reason for the
 * bleed valve.
 */
export function surgePR(n: number, c: MapCondition = HEALTHY): number {
  const dip = 1 - 0.2 * Math.exp(-Math.pow((n - 0.64) / 0.13, 2));
  const lift = c.bleed ? 1 + 0.2 * (1 - smoothstep(0.75, 0.95, n)) : 1;
  const health = (1 - 0.1 * c.wear) * (1 - 0.2 * c.distortion);
  return 1 + 5.6 * Math.pow(n, 2.6) * dip * lift * health;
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

/**
 * Corrected flow delivered at speed `n` against pressure ratio `pr`.
 * `u` is the position along the speed line: 0 at surge, 1 at choke.
 */
function compressorFlow(n: number, pr: number, c: MapCondition): { w: number; u: number } {
  const ws = surgeFlow(n, c);
  const wc = chokeFlow(n, c);
  const r = (pr - 1) / Math.max(1e-6, surgePR(n, c) - 1);
  // below a pressure ratio of one the stream drives the blades and a little more passes
  const u = r >= 1 ? 0 : r >= 0 ? Math.pow(1 - r, 1 / lineExponent(n)) : Math.min(1.3, 1 + 0.3 * -r);
  return { w: ws + (wc - ws) * u, u };
}

function compressorEfficiency(n: number, u: number, c: MapCondition): number {
  const peak = DESIGN.etaCompressor - 0.42 * (1 - n) * (1 - n);
  return clamp(peak - 0.35 * (u - 0.62) * (u - 0.62) - 0.06 * c.wear - 0.03 * c.distortion, 0.45, 0.9);
}

// ───────────────────────────── turbine and nozzle ─────────────────────────────

/** Flow through a convergent nozzle of effective area `area`, kg/s. */
function nozzleFlow(pt: number, Tt: number, pBack: number, area: number, g: number): number {
  if (pt <= pBack) return 0;
  const crit = Math.pow(2 / (g + 1), g / (g - 1));
  const pr = Math.max(pBack / pt, crit);
  return ((area * pt) / Math.sqrt(R_GAS * Tt)) * Math.sqrt(((2 * g) / (g - 1)) * (Math.pow(pr, 2 / g) - Math.pow(pr, (g + 1) / g)));
}

interface Sizing {
  /** turbine flow capacity: W sqrt(T) / P at the design expansion ratio */
  k4: number;
  /** design expansion ratio of the turbine */
  prT: number;
  /** effective area of the propelling nozzle, m2 */
  a8: number;
  /** fuel flow at the design point, kg/s */
  fuel: number;
  /** thrust at the design point, N */
  thrust: number;
  T3: number;
  T5: number;
  /** flow function of the combustion chamber at the design point */
  q3: number;
  /** square of the gas speed the turbine is designed for */
  c0sq: number;
}

/** Turbine and nozzle sized so that the design point is in balance. */
function size(): Sizing {
  const D = DESIGN;
  const P2 = P_REF * D.intakeRecovery;
  const T3 = T_REF * (1 + (Math.pow(D.pressureRatio, (G_AIR - 1) / G_AIR) - 1) / D.etaCompressor);
  const P4 = P2 * D.pressureRatio * (1 - D.burnerLoss);
  const far = (CP_GAS * (D.T4 - T_REF) - CP_AIR * (T3 - T_REF)) / (D.etaBurner * LHV - CP_GAS * (D.T4 - T_REF));
  const fuel = far * D.flow;
  const W4 = D.flow + fuel;
  const powerC = D.flow * CP_AIR * (T3 - T_REF);
  const dT = (powerC / D.mechanical + D.accessoryPower) / (W4 * CP_GAS);
  const T5 = D.T4 - dT;
  const prT = Math.pow(1 - dT / (D.etaTurbine * D.T4), -G_GAS / (G_GAS - 1));
  const P5 = P4 / prT;
  const k4 = (W4 * Math.sqrt(D.T4)) / P4;
  const a8 = W4 / nozzleFlow(P5, T5, P_REF, 1, G_GAS);
  const crit = Math.pow(2 / (G_GAS + 1), G_GAS / (G_GAS - 1));
  const T8 = (T5 * 2) / (G_GAS + 1);
  const thrust = W4 * Math.sqrt(G_GAS * R_GAS * T8) + (P5 * crit - P_REF) * a8;
  const q3 = (D.flow * Math.sqrt(T3)) / (P2 * D.pressureRatio);
  const c0sq = CP_GAS * D.T4 * (1 - Math.pow(prT, -(G_GAS - 1) / G_GAS));
  return { k4, prT, a8, fuel, thrust, T3, T5, q3, c0sq };
}

export const SIZING = size();
/** exit radius of the propelling nozzle, m (the model is drawn to it) */
export const NOZZLE_RADIUS = Math.sqrt(SIZING.a8 / (0.97 * Math.PI));

function turbineFlow(p4: number, T4: number, p5: number): number {
  if (p5 >= p4) return 0;
  const x = p5 / p4;
  const xd = 1 / SIZING.prT;
  // Stodola's ellipse: nearly constant once the expansion ratio is high
  return ((SIZING.k4 * p4) / Math.sqrt(T4)) * Math.sqrt((1 - x * x) / (1 - xd * xd));
}

// ───────────────────────────── the matched cycle ─────────────────────────────

export interface CycleInput {
  /** shaft speed as a fraction of the design speed */
  n: number;
  /** total temperature and pressure at the compressor face */
  T2: number;
  P2: number;
  /** ambient static pressure, Pa */
  pAmb: number;
  /** flight speed, m/s */
  v0: number;
  /** fuel reaching the burners, kg/s */
  fuel: number;
  lit: boolean;
  map: MapCondition;
  /** 1 healthy; lower when the turbine blades are damaged */
  turbineHealth: number;
  /** if set, the compressor is surging: it holds this fraction of its surge pressure rise and passes little air */
  stalled?: number;
}

export interface CycleState {
  /** air entering the compressor, kg/s */
  W2: number;
  /** air blown overboard through the bleed valve, kg/s */
  Wbleed: number;
  /** gas through the turbine and the nozzle, kg/s */
  W4: number;
  /** compressor pressure ratio */
  PR: number;
  /** pressure ratio at which this speed line surges */
  PRsurge: number;
  /** corrected speed and corrected flow, as fractions of design: the point on the compressor map */
  nCorr: number;
  wCorr: number;
  P3: number;
  T3: number;
  P4: number;
  T4: number;
  P5: number;
  T5: number;
  /** static temperature and velocity in the nozzle throat */
  T8: number;
  V8: number;
  choked: boolean;
  thrust: number;
  /** power absorbed by the compressor and delivered by the turbine, W */
  powerC: number;
  powerT: number;
  /** fuel actually burned in the chamber, kg/s; the rest leaves unburned */
  burned: number;
  /** fuel/air ratio in the chamber */
  far: number;
  etaC: number;
  /** the compressor cannot hold the pressure the turbine needs: surge */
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
    P5: i.pAmb,
    T5: i.T2,
    T8: i.T2,
    V8: 0,
    choked: false,
    thrust: 0,
    powerC: 0,
    powerT: 0,
    burned: 0,
    far: 0,
    etaC: 0.5,
    surge: false,
  };
}

/** share of the stoichiometric fuel that can burn inside the chamber; any more burns in the jet pipe, or not at all */
const RICH_LIMIT = 0.72;

/** Combustion is less complete at the low pressures of starting and idling. */
export function burnerEfficiency(P3: number): number {
  return DESIGN.etaBurner - 0.1 * (1 - smoothstep(1.05e5, 2.2e5, P3));
}

/**
 * Everything downstream of the compressor for a given delivery pressure and
 * air flow: burn the fuel, then find the jet pipe pressure at which the
 * turbine and the nozzle pass the same flow.
 */
function downstream(i: CycleInput, s: CycleState, P3: number, T3: number, W3: number): void {
  const D = DESIGN;
  const g = i.lit ? G_GAS : G_AIR;
  const cp = i.lit ? CP_GAS : CP_AIR;
  let T4 = T3;
  let burned = 0;
  if (i.lit && W3 > 1e-4) {
    // no more fuel can burn than the air in the chamber allows
    burned = Math.min(i.fuel, RICH_LIMIT * FAR_STOICH * W3);
    const far = burned / W3;
    T4 = T_REF + (CP_AIR * (T3 - T_REF) + burnerEfficiency(P3) * far * LHV) / ((1 + far) * CP_GAS);
  }
  // the pressure lost in the chamber goes with the square of the flow through it
  const q = (W3 * Math.sqrt(T3)) / P3 / SIZING.q3;
  const P4 = P3 * (1 - Math.min(0.09, D.burnerLoss * q * q));
  s.P3 = P3;
  s.T3 = T3;
  s.P4 = P4;
  s.T4 = T4;
  s.burned = burned;
  s.far = W3 > 1e-4 ? burned / W3 : 0;

  // jet pipe pressure: turbine flow falls and nozzle flow rises as it increases
  let lo = i.pAmb;
  let hi = P4;
  let P5 = lo;
  let T5 = T4;
  let W4 = 0;
  if (hi > lo * 1.00001) {
    const k = (g - 1) / g;
    for (let it = 0; it < 22; it++) {
      P5 = 0.5 * (lo + hi);
      const x = 1 - Math.pow(P5 / P4, k);
      // blade speed against gas speed: the turbine is at its best when they are in their design proportion
      const nu = i.n / Math.sqrt(Math.max(1e-9, (cp * T4 * x) / SIZING.c0sq));
      const etaT = D.etaTurbine * clamp(1 - 0.8 * (1 - nu) * (1 - nu), 0.25, 1) * i.turbineHealth;
      T5 = T4 * (1 - etaT * x);
      W4 = turbineFlow(P4, T4, P5);
      if (W4 > nozzleFlow(P5, T5, i.pAmb, SIZING.a8, g)) lo = P5;
      else hi = P5;
    }
  }
  s.P5 = P5;
  s.T5 = T5;
  s.W4 = W4;
  s.powerT = W4 * cp * (T4 - T5);

  // the propelling nozzle
  const crit = Math.pow(2 / (g + 1), g / (g - 1));
  const pr = i.pAmb / P5;
  s.choked = pr < crit;
  const pe = s.choked ? P5 * crit : i.pAmb;
  s.T8 = T5 * Math.pow(pe / P5, (g - 1) / g);
  s.V8 = Math.sqrt(Math.max(0, 2 * cp * (T5 - s.T8)));
  s.thrust = W4 * s.V8 + (pe - i.pAmb) * SIZING.a8;
}

/** temperature rise from churning at full speed and no pressure rise, K, and the share of the surge pressure rise below which it sets in */
const CHURN_HEAT = 50;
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
  const compress = (pr: number, eta: number) => i.T2 * (1 + (Math.pow(Math.max(pr, 0.5), (G_AIR - 1) / G_AIR) - 1) / eta);

  if (i.stalled !== undefined) {
    // surging: the flow has broken down, the delivery pressure has collapsed
    const pr = 1 + (prS - 1) * i.stalled;
    const eta = 0.45;
    const T3 = compress(pr, eta);
    // what little the turbine draws is all that passes
    downstream(i, s, i.P2 * pr, T3, 0.3 * surgeFlow(nc, i.map) * toFlow);
    const W3 = Math.min(s.W4, surgeFlow(nc, i.map) * toFlow);
    downstream(i, s, i.P2 * pr, T3, Math.max(W3 - i.fuel, 0.05));
    s.W2 = s.W4;
    s.Wbleed = 0;
    s.PR = pr;
    s.wCorr = s.W2 / toFlow;
    s.etaC = eta;
    s.powerC = s.W2 * CP_AIR * (T3 - i.T2) * 1.6;
    s.thrust -= s.W2 * i.v0;
    s.surge = true;
    return s;
  }

  // compressor flow falls and turbine flow rises with delivery pressure: find where they meet
  const residual = (pr: number): number => {
    const c = compressorFlow(nc, pr, i.map);
    const eta = compressorEfficiency(nc, c.u, i.map);
    const W2 = c.w * toFlow;
    const W3 = W2 * (1 - bleed);
    // a compressor that is delivering almost no pressure still churns the air, and that work all ends up as heat
    const idle = clamp(1 - (pr - 1) / (CHURN_BELOW * Math.max(1e-4, prS - 1)), 0, 2);
    downstream(i, s, i.P2 * pr, compress(pr, eta) + CHURN_HEAT * idle * idle * i.n * i.n, W3);
    s.W2 = W2;
    s.Wbleed = W2 - W3;
    s.PR = pr;
    s.wCorr = c.w;
    s.etaC = eta;
    return W3 + s.burned - s.W4;
  };
  let lo = Math.max(0.6, (i.pAmb / i.P2) * 1.0002);
  let hi = prS;
  if (residual(hi) > 0) {
    // even at the surge line the turbine cannot swallow what the compressor delivers
    s.surge = true;
  } else if (residual(lo) <= 0) {
    // nothing drives a flow through the engine
    Object.assign(s, emptyState(i));
    s.nCorr = nc;
    s.PRsurge = prS;
    return s;
  } else {
    for (let k = 0; k < 24; k++) {
      const mid = 0.5 * (lo + hi);
      if (residual(mid) > 0) lo = mid;
      else hi = mid;
    }
    residual(0.5 * (lo + hi));
  }
  // work is done on the bleed air only as far as the valve, about half way along
  const dT = s.T3 - i.T2;
  s.powerC = (s.W2 - s.Wbleed) * CP_AIR * dT + s.Wbleed * CP_AIR * dT * 0.5;
  s.thrust -= s.W2 * i.v0;
  return s;
}

/**
 * Surge margin: the share of the pressure rise the compressor can hold at this
 * speed that is still in hand. Zero on the surge line.
 */
export function surgeMargin(s: CycleState): number {
  return s.PRsurge > 1.0005 ? clamp((s.PRsurge - s.PR) / (s.PRsurge - 1), -1, 1) : 1;
}

/** Net power on the shaft at an operating point, W. */
export function netPower(s: CycleState, n: number): number {
  return s.powerT * DESIGN.mechanical - s.powerC - DESIGN.accessoryPower * n * n;
}

export interface SteadyPoint {
  n: number;
  fuel: number;
  state: CycleState;
}

/**
 * Fuel flow that holds the engine at speed `n` in the given air, or null if no
 * fuel flow will (too slow to sustain itself, or the running line is over the
 * surge line there).
 */
export function steadyFuel(n: number, base: Omit<CycleInput, 'n' | 'fuel' | 'lit'>): SteadyPoint | null {
  const at = (fuel: number) => solveCycle({ ...base, n, fuel, lit: true });
  let lo = 0.002;
  let hi = 1.2;
  if (netPower(at(lo), n) > 0) return null;
  // more fuel means more shaft power until the compressor surges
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

/** Standard-day, sea-level static conditions at the compressor face. */
export function staticInlet(map: MapCondition = HEALTHY): Omit<CycleInput, 'n' | 'fuel' | 'lit'> {
  return { T2: T_REF, P2: P_REF * DESIGN.intakeRecovery, pAmb: P_REF, v0: 0, map, turbineHealth: 1 };
}

/** Speed below which the bleed valve is open. */
export const BLEED_CLOSES = 0.8;
