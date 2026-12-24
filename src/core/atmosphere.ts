/** International Standard Atmosphere, up through the troposphere into the lower stratosphere, with a temperature offset. */

export const R_AIR = 287.05; // J/(kg K)
export const P0 = 101325; // Pa
export const T0 = 288.15; // K
export const RHO0 = 1.225; // kg/m3

/** where the air stops getting colder with height, m */
export const TROPOPAUSE = 11000;

export interface AirState {
  /** static pressure, Pa */
  p: number;
  /** static temperature, K */
  T: number;
  /** density, kg/m3 */
  rho: number;
}

/**
 * @param altitude pressure altitude in metres
 * @param seaLevelTempC the temperature the air would have at sea level, in deg C (ISA = 15)
 */
export function atmosphere(altitude: number, seaLevelTempC = 15): AirState {
  const h = Math.max(-500, Math.min(20000, altitude));
  const tIsa = T0 - 0.0065 * Math.min(h, TROPOPAUSE);
  let p = P0 * Math.pow(tIsa / T0, 5.25588);
  // above the tropopause the temperature stays the same and the pressure falls exponentially
  if (h > TROPOPAUSE) p *= Math.exp((-9.80665 * (h - TROPOPAUSE)) / (R_AIR * tIsa));
  const T = tIsa + (seaLevelTempC - 15);
  return { p, T, rho: p / (R_AIR * T) };
}

/** Saturation vapour pressure of water over liquid, Pa (Magnus formula). */
export function saturationVapourPressure(Tk: number): number {
  const tc = Tk - 273.15;
  return 610.94 * Math.exp((17.625 * tc) / (tc + 243.04));
}

/** Dew point in K for a given temperature and relative humidity (0..1). */
export function dewPoint(Tk: number, rh: number): number {
  const tc = Tk - 273.15;
  const g = Math.log(Math.max(1e-4, rh)) + (17.625 * tc) / (243.04 + tc);
  return (243.04 * g) / (17.625 - g) + 273.15;
}
