import * as THREE from 'three';
import { clamp01 } from '../../../core/mathx';

/**
 * One colour scale for the steam wherever it is drawn, by its pressure: from
 * orange as it comes from the boilers, through rose in the receivers, to
 * violet in the vacuum. The scale goes by ratios, for the pressure falls to a
 * third from one cylinder to the next and to a tenth of that at the end.
 */

const STOPS = [new THREE.Color(0.19, 0.13, 0.95), new THREE.Color(0.95, 0.13, 0.42), new THREE.Color(1.0, 0.36, 0.03)];
const LOW = Math.log(0.13e5);
const SPAN = Math.log(16e5) - LOW;

/** @param p absolute pressure, Pa */
export function steamColor(p: number, out: THREE.Color): THREE.Color {
  const x = clamp01((Math.log(Math.max(1e3, p)) - LOW) / SPAN) * 2;
  return x < 1 ? out.copy(STOPS[0]).lerp(STOPS[1], x) : out.copy(STOPS[1]).lerp(STOPS[2], x - 1);
}
/** The same for a swatch on the page. */
export function steamCss(p: number): string {
  const c = steamColor(p, new THREE.Color());
  return `#${c.getHexString()}`;
}
