import type { Quantity, UnitSystem } from './types';

/**
 * Simulations publish values in these base units:
 *   rpm: rev/min · temperature: deg C · pressure, manifoldPressure: Pa
 *   force: N · power: W · torque: N m · speed, velocity: m/s (shown as km/h or knots, and as m/s or ft/s)
 *   fuelFlow: kg/s of aviation gasoline
 *   landSpeed: m/s (shown as km/h or mph)
 *   volumeFlow: litres/s · massFlow, gramFlow, fuelMassFlow: kg/s (shown as kg/s, g/s and kg/h)
 *   volume, smallVolume: litres (smallVolume shown as mL or fl oz) · voltage: V · current: A · percent: 0..1
 *   angle: degrees · ratio: plain number · altitude: m
 */

interface UnitDef {
  unit: string;
  /** converts from the base unit */
  to: (v: number) => number;
  decimals: number;
}

/** density of aviation gasoline, kg per litre */
const AVGAS_KG_PER_L = 0.72;

const TABLE: Record<Quantity, Record<UnitSystem, UnitDef>> = {
  none: {
    metric: { unit: '', to: (v) => v, decimals: 1 },
    imperial: { unit: '', to: (v) => v, decimals: 1 },
  },
  rpm: {
    metric: { unit: 'rpm', to: (v) => v, decimals: 0 },
    imperial: { unit: 'rpm', to: (v) => v, decimals: 0 },
  },
  temperature: {
    metric: { unit: '°C', to: (v) => v, decimals: 0 },
    imperial: { unit: '°F', to: (v) => v * 1.8 + 32, decimals: 0 },
  },
  pressure: {
    metric: { unit: 'bar', to: (v) => v / 1e5, decimals: 2 },
    imperial: { unit: 'psi', to: (v) => v / 6894.76, decimals: 1 },
  },
  manifoldPressure: {
    metric: { unit: 'kPa', to: (v) => v / 1e3, decimals: 1 },
    imperial: { unit: 'inHg', to: (v) => v / 3386.39, decimals: 1 },
  },
  force: {
    metric: { unit: 'N', to: (v) => v, decimals: 0 },
    imperial: { unit: 'lbf', to: (v) => v / 4.44822, decimals: 0 },
  },
  power: {
    metric: { unit: 'kW', to: (v) => v / 1e3, decimals: 1 },
    imperial: { unit: 'hp', to: (v) => v / 745.7, decimals: 0 },
  },
  torque: {
    metric: { unit: 'N·m', to: (v) => v, decimals: 0 },
    imperial: { unit: 'lb·ft', to: (v) => v / 1.35582, decimals: 0 },
  },
  speed: {
    metric: { unit: 'km/h', to: (v) => v * 3.6, decimals: 0 },
    imperial: { unit: 'kt', to: (v) => v / 0.514444, decimals: 0 },
  },
  landSpeed: {
    metric: { unit: 'km/h', to: (v) => v * 3.6, decimals: 0 },
    imperial: { unit: 'mph', to: (v) => v / 0.44704, decimals: 0 },
  },
  velocity: {
    metric: { unit: 'm/s', to: (v) => v, decimals: 0 },
    imperial: { unit: 'ft/s', to: (v) => v / 0.3048, decimals: 0 },
  },
  fuelFlow: {
    metric: { unit: 'L/h', to: (v) => (v / AVGAS_KG_PER_L) * 3600, decimals: 1 },
    imperial: { unit: 'gph', to: (v) => ((v / AVGAS_KG_PER_L) * 3600) / 3.78541, decimals: 1 },
  },
  volumeFlow: {
    metric: { unit: 'L/h', to: (v) => v * 3600, decimals: 1 },
    imperial: { unit: 'gph', to: (v) => (v * 3600) / 3.78541, decimals: 1 },
  },
  massFlow: {
    metric: { unit: 'kg/s', to: (v) => v, decimals: 1 },
    imperial: { unit: 'lb/s', to: (v) => v / 0.453592, decimals: 1 },
  },
  gramFlow: {
    metric: { unit: 'g/s', to: (v) => v * 1e3, decimals: 0 },
    imperial: { unit: 'lb/min', to: (v) => (v / 0.453592) * 60, decimals: 1 },
  },
  fuelMassFlow: {
    metric: { unit: 'kg/h', to: (v) => v * 3600, decimals: 0 },
    imperial: { unit: 'lb/h', to: (v) => (v / 0.453592) * 3600, decimals: 0 },
  },
  volume: {
    metric: { unit: 'L', to: (v) => v, decimals: 1 },
    imperial: { unit: 'US gal', to: (v) => v / 3.78541, decimals: 1 },
  },
  smallVolume: {
    metric: { unit: 'mL', to: (v) => v * 1000, decimals: 0 },
    imperial: { unit: 'fl oz', to: (v) => (v * 1000) / 29.5735, decimals: 1 },
  },
  voltage: {
    metric: { unit: 'V', to: (v) => v, decimals: 1 },
    imperial: { unit: 'V', to: (v) => v, decimals: 1 },
  },
  current: {
    metric: { unit: 'A', to: (v) => v, decimals: 0 },
    imperial: { unit: 'A', to: (v) => v, decimals: 0 },
  },
  percent: {
    metric: { unit: '%', to: (v) => v * 100, decimals: 0 },
    imperial: { unit: '%', to: (v) => v * 100, decimals: 0 },
  },
  angle: {
    metric: { unit: '°', to: (v) => v, decimals: 1 },
    imperial: { unit: '°', to: (v) => v, decimals: 1 },
  },
  ratio: {
    metric: { unit: '', to: (v) => v, decimals: 2 },
    imperial: { unit: '', to: (v) => v, decimals: 2 },
  },
  altitude: {
    metric: { unit: 'm', to: (v) => v, decimals: 0 },
    imperial: { unit: 'ft', to: (v) => v / 0.3048, decimals: 0 },
  },
};

export function unitOf(q: Quantity, sys: UnitSystem): string {
  return TABLE[q][sys].unit;
}

export function convert(v: number, q: Quantity, sys: UnitSystem): number {
  return TABLE[q][sys].to(v);
}

export function defaultDecimals(q: Quantity, sys: UnitSystem): number {
  return TABLE[q][sys].decimals;
}

const nf = new Map<number, Intl.NumberFormat>();
function fmt(decimals: number): Intl.NumberFormat {
  let f = nf.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: true,
    });
    nf.set(decimals, f);
  }
  return f;
}

/** Number only, converted and rounded for display. */
export function formatNumber(v: number, q: Quantity, sys: UnitSystem, decimals?: number): string {
  if (!Number.isFinite(v)) return '–';
  const d = decimals ?? TABLE[q][sys].decimals;
  let x = TABLE[q][sys].to(v);
  // avoid "-0"
  if (Math.abs(x) < 0.5 * Math.pow(10, -d)) x = 0;
  return fmt(d).format(x);
}

/** Number with its unit. */
export function formatValue(v: number, q: Quantity, sys: UnitSystem, decimals?: number): string {
  const u = TABLE[q][sys].unit;
  const n = formatNumber(v, q, sys, decimals);
  if (!u) return n;
  return u === '°' || u === '%' ? `${n}${u}` : `${n} ${u}`;
}
