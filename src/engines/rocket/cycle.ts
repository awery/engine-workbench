import { clamp } from '../../core/mathx';

/**
 * The figures the rocket engine is worked out from: what kerosene and liquid
 * oxygen give when they burn, how a nozzle turns pressure into speed, the air
 * round the engine at any height, and the design point every pipe, pump and
 * valve is sized to.
 *
 * Nothing here changes with time. The simulation (`sim.ts`) calls these
 * functions with the state of the moment.
 */

export const G0 = 9.80665;
const K = 273.15;

// ───────────────────────────── propellants ─────────────────────────────

/** kerosene, kg/m3 */
export const RHO_FUEL = 810;
/** specific heat of kerosene as it warms in the cooling channels, J/(kg K) */
export const CP_FUEL = 2100;
/** liquid oxygen at its normal boiling point, 90.2 K */
export const LOX_BOIL = 90.19;

/** Density of liquid oxygen, kg/m3: denser the colder it is. */
export function loxDensity(T: number): number {
  return 1141 - 4.9 * (T - LOX_BOIL);
}

/**
 * Vapour pressure of liquid oxygen, Pa. Liquid oxygen boils at one
 * atmosphere at 90 K; a few kelvin warmer it boils at twice that. Anything in
 * the pump below this pressure flashes to gas.
 */
export function loxVapourPressure(T: number): number {
  return 101325 * Math.exp(820 * (1 / LOX_BOIL - 1 / Math.max(40, T)));
}

/** Linear interpolation in a table of [x, y] pairs, held flat beyond its ends. */
export function table(t: readonly (readonly [number, number])[], x: number): number {
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (x <= t[i][0]) {
      const [x0, y0] = t[i - 1];
      const [x1, y1] = t[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return t[t.length - 1][1];
}

/**
 * Temperature of the burned gas by mixture ratio (kilograms of oxygen for
 * each kilogram of kerosene), at chamber pressure, K. The hottest mixture is
 * a little short of oxygen: at the chemically exact ratio, 3.4, so much of the
 * gas breaks up again that it is cooler. Far on the fuel-rich side, as in the
 * gas generator, the gas is cool enough for a turbine to stand.
 */
const FLAME_T: [number, number][] = [
  [0, 300],
  [0.2, 700],
  [0.3, 900],
  [0.4, 1120],
  [0.6, 1500],
  [1.0, 2250],
  [1.5, 2950],
  [2.0, 3420],
  [2.4, 3630],
  [2.7, 3680],
  [3.0, 3660],
  [3.5, 3560],
  [4.5, 3250],
  [8, 2300],
  [30, 900],
];
export const flameTemp = (mr: number): number => table(FLAME_T, mr);

/**
 * Characteristic velocity by mixture ratio, m/s: chamber pressure times throat
 * area over mass flow. It measures how much pressure a kilogram a second of
 * burned propellant holds up behind the throat, and so how good the
 * combustion is, apart from the nozzle. Theoretical values; the real
 * injector reaches about 97.5 % of them.
 */
const CSTAR: [number, number][] = [
  [0.2, 900],
  [0.3, 1040],
  [0.5, 1180],
  [1.0, 1470],
  [1.5, 1690],
  [2.0, 1790],
  [2.3, 1805],
  [2.6, 1795],
  [3.0, 1750],
  [3.5, 1680],
  [4.5, 1530],
  [8, 1150],
];
export const CSTAR_EFFICIENCY = 0.975;
export const cstar = (mr: number): number => table(CSTAR, mr) * CSTAR_EFFICIENCY;

/** ratio of specific heats of the main chamber gas as it expands in the nozzle */
export const GAMMA = 1.21;

/** The fuel-rich gas of the gas generator. */
export const GG_GAS = { gamma: 1.13, R: 361 };
const ggCp = (GG_GAS.gamma * GG_GAS.R) / (GG_GAS.gamma - 1);
export const GG_CP = ggCp;

/** Characteristic velocity of a gas of this kind and temperature, m/s. */
export function cstarOf(T: number, gamma: number, R: number): number {
  const gam = Math.sqrt(gamma) * Math.pow(2 / (gamma + 1), (gamma + 1) / (2 * (gamma - 1)));
  return Math.sqrt(R * T) / gam;
}

// ───────────────────────────── nozzle ─────────────────────────────

/** Area over throat area at a Mach number, for isentropic flow. */
export function areaRatio(M: number, g = GAMMA): number {
  const k = (g + 1) / (2 * (g - 1));
  return (1 / M) * Math.pow((2 / (g + 1)) * (1 + ((g - 1) / 2) * M * M), k);
}

/** Supersonic Mach number at an area ratio. */
export function machAt(eps: number, g = GAMMA): number {
  if (eps <= 1) return 1;
  let lo = 1;
  let hi = 12;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (areaRatio(mid, g) < eps) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Subsonic Mach number at an area ratio, for the converging part of the chamber. */
export function machSubsonicAt(eps: number, g = GAMMA): number {
  if (eps <= 1) return 1;
  let lo = 1e-4;
  let hi = 1;
  for (let i = 0; i < 50; i++) {
    const mid = 0.5 * (lo + hi);
    if (areaRatio(mid, g) > eps) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Static over total pressure at a Mach number. */
export const pressureRatio = (M: number, g = GAMMA): number => Math.pow(1 + ((g - 1) / 2) * M * M, -g / (g - 1));
/** Static over total temperature at a Mach number. */
export const temperatureRatio = (M: number, g = GAMMA): number => 1 / (1 + ((g - 1) / 2) * M * M);

/** Wall pressure over chamber pressure along the diverging part, tabulated on a log scale of area ratio for speed. */
const WALL_TABLE_N = 512;
const WALL_EPS_MAX = 80;
const wallTable = (() => {
  const t = new Float64Array(WALL_TABLE_N);
  for (let i = 0; i < WALL_TABLE_N; i++) t[i] = pressureRatio(machAt(Math.exp((Math.log(WALL_EPS_MAX) * i) / (WALL_TABLE_N - 1))));
  return t;
})();

/** Wall pressure over chamber pressure at an area ratio in the diverging part. */
export function wallPressureRatio(eps: number, g = GAMMA): number {
  if (g !== GAMMA) return pressureRatio(machAt(eps, g), g);
  const x = (Math.log(Math.max(1, Math.min(WALL_EPS_MAX, eps))) / Math.log(WALL_EPS_MAX)) * (WALL_TABLE_N - 1);
  const i = Math.min(WALL_TABLE_N - 2, Math.floor(x));
  const f = x - i;
  return wallTable[i] + (wallTable[i + 1] - wallTable[i]) * f;
}

/**
 * Thrust coefficient in a vacuum for a nozzle flowing full to an area ratio:
 * thrust over chamber pressure times throat area. The momentum of the gas
 * plus the pressure still on the exit plane.
 */
export function cfVacuum(eps: number, g = GAMMA): number {
  const pr = wallPressureRatio(eps, g);
  const a = ((2 * g * g) / (g - 1)) * Math.pow(2 / (g + 1), (g + 1) / (g - 1)) * (1 - Math.pow(pr, (g - 1) / g));
  return Math.sqrt(a) + eps * pr;
}

/** how far below the outside air the wall pressure can fall before the flow lets go of the wall (Summerfield) */
export const SEPARATION_RATIO = 0.4;
/** a bell nozzle loses a little to the gas leaving not quite straight */
export const NOZZLE_EFFICIENCY = 0.985;

export interface NozzleFlow {
  /** thrust coefficient, with the separated part of the bell doing nothing */
  cf: number;
  /** static pressure of the jet at the exit (at the separation line if it has separated), Pa */
  pe: number;
  /** exit Mach number */
  me: number;
  /** area ratio at which the flow leaves the wall: the full area ratio if it does not separate */
  epsFlow: number;
  separated: boolean;
}

/**
 * How the nozzle flows at a chamber pressure into outside air at `pa`. If the
 * wall pressure falls to 0.4 of the outside air before the exit, the jet
 * leaves the wall there; beyond that line the outside air comes back up
 * inside the bell, and that part of the nozzle neither helps nor hinders.
 */
export function nozzleFlow(pc: number, pa: number, eps: number, g = GAMMA): NozzleFlow {
  if (pc <= pa * 1.05 || pc < 1000) return { cf: 0, pe: pa, me: 0, epsFlow: eps, separated: false };
  let epsFlow = eps;
  let separated = false;
  const pSep = SEPARATION_RATIO * pa;
  if (pc * wallPressureRatio(eps, g) < pSep) {
    separated = true;
    // the area ratio at which the wall pressure falls to the separation pressure
    let lo = 1;
    let hi = eps;
    for (let i = 0; i < 40; i++) {
      const mid = 0.5 * (lo + hi);
      if (pc * wallPressureRatio(mid, g) > pSep) lo = mid;
      else hi = mid;
    }
    epsFlow = Math.max(1.0001, 0.5 * (lo + hi));
  }
  const me = machAt(epsFlow, g);
  const pe = pc * pressureRatio(me, g);
  const cf = Math.max(0, NOZZLE_EFFICIENCY * cfVacuum(epsFlow, g) - (epsFlow * pa) / pc);
  return { cf, pe, me, epsFlow, separated };
}

// ───────────────────────────── the air round the engine ─────────────────────────────

/**
 * Static pressure of the standard atmosphere, Pa, up to where it no longer
 * matters to an engine; the top of the altitude scale is taken as vacuum.
 */
export function ambientPressure(h: number): number {
  if (h >= ALTITUDE_VACUUM) return 0;
  if (h < 11000) return 101325 * Math.pow((288.15 - 0.0065 * h) / 288.15, 5.25588);
  if (h < 20000) return 22632 * Math.exp(-(h - 11000) / 6341.6);
  if (h < 32000) return 5474.9 * Math.pow((216.65 + 0.001 * (h - 20000)) / 216.65, -34.1632);
  if (h < 47000) return 868.02 * Math.pow((228.65 + 0.0028 * (h - 32000)) / 228.65, -12.2011);
  if (h < 51000) return 110.91 * Math.exp(-(h - 47000) / 7922);
  return 66.94 * Math.exp(-(h - 51000) / 7000);
}

/** Static temperature of the standard atmosphere, K. */
export function ambientTemperature(h: number): number {
  if (h < 11000) return 288.15 - 0.0065 * h;
  if (h < 20000) return 216.65;
  if (h < 32000) return 216.65 + 0.001 * (h - 20000);
  if (h < 47000) return 228.65 + 0.0028 * (h - 32000);
  if (h < 51000) return 270.65;
  return Math.max(190, 270.65 - 0.0028 * (h - 51000));
}

export const ALTITUDE_VACUUM = 100000;

// ───────────────────────────── the design point ─────────────────────────────

/**
 * The engine at its rated point: 100 % on the stand at sea level. Every
 * resistance of the plumbing and every size of the turbopump below is worked
 * out from these figures, so that the engine, left to itself at 100 %,
 * settles on them.
 */
export const DESIGN = {
  /** chamber pressure, Pa */
  pc: 97e5,
  /** mixture ratio in the chamber */
  mr: 2.4,
  /** mixture ratio in the gas generator */
  mrGG: 0.34,
  /** turbopump speed, rev/min */
  rpm: 30000,
  /** throat radius, m */
  rThroat: 0.1316,
  /** exit over throat area of the bell, and with the vacuum extension bolted on */
  eps: 16,
  epsExtension: 45,
  /** gas generator pressure, Pa */
  pGG: 58e5,
  /** pressure behind the turbine, set by the choked exhaust duct, Pa */
  pTurbineExit: 1.55e5,
  /** run-tank ullage pressures, Pa absolute */
  tankLox: 3.5e5,
  tankFuel: 3.0e5,
  /** height of the liquid in the run tanks above the pump inlets, m */
  head: 5,
  /** pressure drops at the rated point, Pa */
  dpLineLox: 0.4e5,
  dpLineFuel: 0.3e5,
  dpInjLox: 0.2 * 97e5,
  dpInjFuel: 0.18 * 97e5,
  dpJacket: 22e5,
  dpMov: 2.5e5,
  dpTrim: 8e5,
  dpMfv: 2e5,
  /** where the gas generator control valve and the mixture valve sit at the rated point (fraction open) */
  ggOpen: 0.7,
  trimOpen: 0.6,
  /** pump efficiencies */
  etaLox: 0.72,
  etaFuel: 0.68,
  /** suction pressure, above vapour pressure, that each pump needs at full speed and flow, Pa */
  npspLox: 1.3e5,
  npspFuel: 1.0e5,
  /** turbine: nozzle angle, blade loss factor, blade speed over spouting velocity */
  turbineAngle: 20,
  turbineLoss: 0.85,
  bladeSpeedRatio: 0.28,
  /** heat flux into the throat wall, W/m2, and the wall's own resistance to it, m2 K/W */
  qThroat: 45e6,
  wallResistance: 5e-6,
  /** hot-side temperature of the throat wall, K */
  wallTemp: 760,
  /** heat the whole cooling jacket takes up, W */
  jacketHeat: 18.5e6,
  /** temperature of the kerosene arriving at the engine, K */
  fuelTemp: 290,
};

const sq = (x: number) => x * x;

/** Everything sized from the design point. */
function size() {
  const D = DESIGN;
  const At = Math.PI * sq(D.rThroat);
  const cs = cstar(D.mr);
  const wChamber = (D.pc * At) / cs;
  const mo = (wChamber * D.mr) / (1 + D.mr);
  const mf = wChamber / (1 + D.mr);
  const rhoO = loxDensity(LOX_BOIL);
  const omega = (D.rpm * 2 * Math.PI) / 60;

  // pump inlets and outlets
  const pInO = D.tankLox + rhoO * G0 * D.head - D.dpLineLox;
  const pInF = D.tankFuel + RHO_FUEL * G0 * D.head - D.dpLineFuel;
  const pOutO = D.pc + D.dpInjLox + D.dpMov + D.dpTrim;
  const pOutF = D.pc + D.dpInjFuel + D.dpJacket + D.dpMfv;
  const dpPumpO = pOutO - pInO;
  const dpPumpF = pOutF - pInF;

  // gas generator and turbine
  const Tgg = flameTemp(D.mrGG);
  const g = GG_GAS.gamma;
  const PR = D.pGG / D.pTurbineExit;
  const dhs = ggCp * Tgg * (1 - Math.pow(PR, -(g - 1) / g));
  const c0 = Math.sqrt(2 * dhs);
  const cosA = Math.cos((D.turbineAngle * Math.PI) / 180);
  const u = D.bladeSpeedRatio * c0;
  const rTurbine = u / omega;
  // impulse stage: torque = 2 phi w r (c0 cos a - u)
  const etaT = (4 * D.turbineLoss * u * (c0 * cosA - u)) / (c0 * c0);

  // power balance: the gas generator takes some of the pumps' own flow
  let wgg = 9;
  let powerO = 0;
  let powerF = 0;
  for (let i = 0; i < 30; i++) {
    const qo = (mo + (wgg * D.mrGG) / (1 + D.mrGG)) / rhoO;
    const qf = (mf + wgg / (1 + D.mrGG)) / RHO_FUEL;
    powerO = (qo * dpPumpO) / D.etaLox;
    powerF = (qf * dpPumpF) / D.etaFuel;
    wgg = (powerO + powerF) * (1 + BEARING_LOSS) / (etaT * dhs);
  }
  const moGG = (wgg * D.mrGG) / (1 + D.mrGG);
  const mfGG = wgg / (1 + D.mrGG);
  const qO = (mo + moGG) / rhoO;
  const qF = (mf + mfGG) / RHO_FUEL;
  const torqueO = powerO / omega;
  const torqueF = powerF / omega;
  const cstarGG = cstarOf(Tgg, g, GG_GAS.R);
  const turbineArea = (wgg * cstarGG) / D.pGG;

  // resistances, Pa per (kg/s)^2, at the design openings
  return {
    At,
    wChamber,
    mo,
    mf,
    rhoO,
    omega,
    pInO,
    pInF,
    pOutO,
    pOutF,
    dpPumpO,
    dpPumpF,
    qO,
    qF,
    torqueO,
    torqueF,
    powerO,
    powerF,
    wgg,
    moGG,
    mfGG,
    Tgg,
    cstarGG,
    turbineArea,
    rTurbine,
    etaT,
    c0,
    kInjO: D.dpInjLox / sq(mo),
    kInjF: D.dpInjFuel / sq(mf),
    kJacket: D.dpJacket / sq(mf),
    kMov: D.dpMov / sq(mo),
    kTrim: D.dpTrim / sq(mo),
    kMfv: D.dpMfv / sq(mf),
    kLineO: D.dpLineLox / sq(mo + moGG),
    kLineF: D.dpLineFuel / sq(mf + mfGG),
    kGGo: (pOutO - D.pGG) / sq(moGG),
    kGGf: (pOutF - D.pGG) / sq(mfGG),
    /** coolant-side heat transfer coefficient at the rated flow, W/(m2 K) */
    hCoolant: 0,
  };
}

/** bearing and seal drag as a fraction of the pump power at the rated point */
export const BEARING_LOSS = 0.012;

export const SIZING = size();

/** Temperature of the coolant beside the throat at the rated point, K: it has come most of the way up from the exit. */
export const COOLANT_AT_THROAT = DESIGN.fuelTemp + 0.62 * (DESIGN.jacketHeat / (SIZING.mf * CP_FUEL));
SIZING.hCoolant = 1 / ((DESIGN.wallTemp - COOLANT_AT_THROAT) / DESIGN.qThroat - DESIGN.wallResistance);

/** Throat area, m2. */
export const THROAT_AREA = SIZING.At;

/**
 * Pump head and power, both as fractions of the rated values, at a speed `n`
 * (fraction of rated) and a flow `q` (fraction of rated). A centrifugal pump
 * gives a little more pressure at low flow than at its rated flow, and its
 * pressure goes with the square of its speed. Run with no flow at all it
 * still absorbs over half its power, churning.
 */
export function pumpHead(n: number, q: number): number {
  return 1.15 * n * Math.abs(n) - 0.15 * q * Math.abs(q);
}
export function pumpTorque(n: number, q: number): number {
  if (n <= 1e-4) return 0;
  const x = clamp(q / n, 0, 1.8);
  return (n * n * (1.15 - 0.15 * x * x)) / (2 - x);
}

/**
 * Torque of an impulse turbine, N m, for a gas flow `w` with spouting
 * velocity `c0` on blades moving at `u`: the gas leaves the nozzles at about
 * c0, strikes the blades and is turned back. The faster the blades already
 * go, the less of a kick they get: at a standstill the torque is greatest.
 */
export function turbineTorque(w: number, c0: number, u: number, r: number): number {
  const cosA = Math.cos((DESIGN.turbineAngle * Math.PI) / 180);
  return 2 * DESIGN.turbineLoss * w * r * (c0 * cosA - u);
}

/** Spouting velocity: the speed a gas would reach expanding without loss through the turbine's pressure ratio. */
export function spoutingVelocity(cp: number, T: number, gamma: number, pr: number): number {
  if (pr <= 1) return 0;
  return Math.sqrt(2 * cp * T * (1 - Math.pow(pr, -(gamma - 1) / gamma)));
}

/** In kelvin, for the outputs that are published in degrees Celsius. */
export const kelvin = (c: number): number => c + K;
