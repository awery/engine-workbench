/**
 * Thermodynamics shared by the gas turbines: the properties of air and of
 * combustion gas, and the few relations every component model is made of
 * (compression, expansion, burning, flow through a nozzle or a turbine).
 *
 * Temperatures and pressures are totals (stagnation values) unless named
 * static; temperatures in kelvin, pressures in pascals, flows in kg/s.
 */

export const R_GAS = 287.05;
export const CP_AIR = 1005;
export const CP_GAS = 1148;
export const G_AIR = 1.4;
export const G_GAS = 1.333;
/** lower heating value of kerosene, J/kg */
export const LHV = 43.1e6;
/** stoichiometric fuel/air ratio of kerosene */
export const FAR_STOICH = 0.068;
/** standard sea-level temperature and pressure, the reference for corrected speeds and flows */
export const T_REF = 288.15;
export const P_REF = 101325;

/** Pressure ratio at which a convergent nozzle chokes, for a gas of ratio of specific heats g: about 1.89 for air. */
export const chokingRatio = (g: number): number => Math.pow((g + 1) / 2, g / (g - 1));

/** Temperature after compressing from T by the pressure ratio pr with isentropic efficiency eta. */
export function compressedT(T: number, pr: number, eta: number, g = G_AIR): number {
  return T * (1 + (Math.pow(Math.max(pr, 0.5), (g - 1) / g) - 1) / eta);
}

/** Temperature after expanding from T by the pressure ratio pr (> 1) with isentropic efficiency eta. */
export function expandedT(T: number, pr: number, eta: number, g = G_GAS): number {
  return T * (1 - eta * (1 - Math.pow(Math.max(pr, 1), -(g - 1) / g)));
}

/**
 * Temperature at the exit of a combustion chamber that receives air at T3 and
 * burns fuel at the fuel/air ratio `far` with efficiency `eta`.
 */
export function burnedT(T3: number, far: number, eta: number): number {
  return T_REF + (CP_AIR * (T3 - T_REF) + eta * far * LHV) / ((1 + far) * CP_GAS);
}

/** Fuel/air ratio that heats air from T3 to T4. */
export function farFor(T3: number, T4: number, eta: number): number {
  return (CP_GAS * (T4 - T_REF) - CP_AIR * (T3 - T_REF)) / (eta * LHV - CP_GAS * (T4 - T_REF));
}

/** Flow through a convergent nozzle of effective area `area` from total pressure pt and temperature Tt into back pressure pBack. */
export function nozzleFlow(pt: number, Tt: number, pBack: number, area: number, g: number): number {
  if (pt <= pBack) return 0;
  const crit = Math.pow(2 / (g + 1), g / (g - 1));
  const pr = Math.max(pBack / pt, crit);
  return ((area * pt) / Math.sqrt(R_GAS * Tt)) * Math.sqrt(((2 * g) / (g - 1)) * (Math.pow(pr, 2 / g) - Math.pow(pr, (g + 1) / g)));
}

export interface NozzleExit {
  /** static pressure in the exit plane */
  pe: number;
  /** static temperature in the exit plane */
  Te: number;
  /** velocity in the exit plane, m/s */
  V: number;
  choked: boolean;
  /** gross thrust per unit of mass flow, N per kg/s, plus the pressure thrust: call with the flow and the area */
  thrust: (flow: number, area: number) => number;
}

/** Conditions in the exit plane of a convergent nozzle. */
export function nozzleExit(pt: number, Tt: number, pAmb: number, g: number, cp: number): NozzleExit {
  const crit = Math.pow(2 / (g + 1), g / (g - 1));
  const choked = pt > 0 && pAmb / pt < crit;
  const pe = choked ? pt * crit : Math.min(pt, pAmb);
  const Te = Tt * Math.pow(Math.max(1e-6, pe / Math.max(pt, 1e-6)), (g - 1) / g);
  const V = Math.sqrt(Math.max(0, 2 * cp * (Tt - Te)));
  return { pe, Te, V, choked, thrust: (flow, area) => flow * V + (pe - pAmb) * area };
}

/**
 * Flow through a turbine by Stodola's ellipse: once the expansion ratio is
 * high the flow hardly depends on it, as through a choked nozzle.
 *
 * @param k flow capacity, W sqrt(T) / P at the design expansion ratio
 * @param prDesign the design expansion ratio
 */
export function turbineFlow(k: number, prDesign: number, pIn: number, Tin: number, pOut: number): number {
  if (pOut >= pIn) return 0;
  const x = pOut / pIn;
  const xd = 1 / prDesign;
  return ((k * pIn) / Math.sqrt(Tin)) * Math.sqrt((1 - x * x) / (1 - xd * xd));
}
