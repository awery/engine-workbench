import { TAU, clamp, clamp01 } from '../../core/mathx';
import { BRIDGE_DROP, CHOPPER_HZ, MEAN } from './params';

/**
 * What the thyristors do with the voltage, instant by instant.
 *
 * A thyristor lets current through in one direction only, and only after it
 * has been told to; it goes out by itself when the current stops. Under the 25
 * kV wire that happens at the end of each half wave: fire late, and only the
 * rest of the half wave gets through. In a mixed bridge two thyristors do
 * this in turn, and two diodes carry the current on in between, pushed by the
 * coil in the circuit. Under the 1500 V wire the voltage never comes to an end
 * by itself, so a second, auxiliary thyristor puts the first one out, 300
 * times a second: a chopper.
 */

/** points of one record */
export const POINTS = 120;
export const AC_HZ = 50;
/** the record is one full wave of 50 Hz, or as long as six pulses of the chopper: both 20 ms */
export const RECORD = 1 / AC_HZ;
/** coil that smooths the current of one bogie, H */
const L_SMOOTH = 9e-3;

/** Firing angle, rad, at which a bridge on `rms` volts gives `volts` with `amps` flowing. */
export function firingAngle(rms: number, volts: number, amps: number): number {
  if (rms < 10) return Math.PI;
  return Math.acos(clamp((2 * (volts + BRIDGE_DROP * amps)) / (MEAN * rms) - 1, -1, 1));
}

/** Power over apparent power, for a bridge fired at an angle: a late start draws current long before it brings power. */
export function powerFactor(angle: number): number {
  const on = Math.sqrt(Math.max(1e-6, (Math.PI - angle) / Math.PI));
  return clamp01((MEAN * (1 + Math.cos(angle))) / 2 / on);
}

/** Effective current in the transformer winding for a steady current behind the bridge. */
export const windingAmps = (angle: number, amps: number): number => amps * Math.sqrt(Math.max(0, (Math.PI - angle) / Math.PI));

export interface Record20ms {
  /** what comes in: the wave of the winding, or the voltage of the wire */
  supply: Float32Array;
  /** what the motors get */
  volts: Float32Array;
  /** current of the bogie, A */
  amps: Float32Array;
}
export const newRecord = (): Record20ms => ({ supply: new Float32Array(POINTS), volts: new Float32Array(POINTS), amps: new Float32Array(POINTS) });

/** Which thyristor conducts at a phase of the wave (0..1): 1 or 2, or 0 while the diodes carry the current on. */
export function conducting(phase: number, angle: number, dead = false): 0 | 1 | 2 {
  const x = (((phase % 1) + 1) % 1) * TAU;
  const half = x >= Math.PI ? 1 : 0;
  if (x - half * Math.PI < angle) return 0;
  if (half === 1 && dead) return 0;
  return half === 0 ? 1 : 2;
}

/** Is the chopper on at a phase (0..1) of the record? */
export function chopperOn(phase: number, duty: number): boolean {
  const p = phase * RECORD * CHOPPER_HZ;
  return p - Math.floor(p) < duty;
}

function ripple(out: Record20ms, mean: number): void {
  // the coil adds up the difference between the voltage and its mean
  let avg = 0;
  for (let i = 0; i < POINTS; i++) avg += out.volts[i] / POINTS;
  const h = RECORD / POINTS / L_SMOOTH;
  let x = 0;
  let sum = 0;
  for (let i = 0; i < POINTS; i++) {
    x += (out.volts[i] - avg) * h;
    out.amps[i] = x;
    sum += x / POINTS;
  }
  for (let i = 0; i < POINTS; i++) out.amps[i] = mean > 0 ? Math.max(0, out.amps[i] - sum + mean) : 0;
}

/** One wave of 50 Hz through the bridge. `dead`: the second thyristor does not fire. */
export function recordBridge(out: Record20ms, rms: number, angle: number, amps: number, dead = false): void {
  const peak = Math.SQRT2 * rms;
  const on = amps > 1;
  for (let i = 0; i < POINTS; i++) {
    const phase = (i + 0.5) / POINTS;
    const u = peak * Math.sin(TAU * phase);
    out.supply[i] = u;
    out.volts[i] = on && conducting(phase, angle, dead) ? Math.abs(u) : 0;
  }
  ripple(out, amps);
}

/** Six pulses of the chopper. */
export function recordChopper(out: Record20ms, wire: number, duty: number, amps: number): void {
  const on = amps > 1;
  for (let i = 0; i < POINTS; i++) {
    out.supply[i] = wire;
    out.volts[i] = on && chopperOn((i + 0.5) / POINTS, duty) ? wire : 0;
  }
  ripple(out, amps);
}
