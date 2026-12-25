import * as THREE from 'three';
import { clamp01 } from '../../core/mathx';

const COOL = new THREE.Color(0x8fa6c2);
const HOT = new THREE.Color(0xff7a3d);
const WHITE = new THREE.Color(0xffd27a);

/** Temperatures (deg C) between which the exhaust goes from grey-blue to orange, and from orange to yellow-white. */
export interface ExhaustScale {
  orange: [from: number, to: number];
  white: [from: number, to: number];
}

const PETROL: ExhaustScale = { orange: [80, 600], white: [600, 950] };

/**
 * Colour of the exhaust of a piston engine at a temperature in deg C. Diesels
 * run cooler and bring a scale of their own; gas turbines have another way of
 * colouring gas altogether, in gasColor.ts.
 */
export function exhaustColor(tC: number, out: THREE.Color, scale: ExhaustScale = PETROL): THREE.Color {
  const { orange, white } = scale;
  out.copy(COOL).lerp(HOT, clamp01((tC - orange[0]) / (orange[1] - orange[0])));
  if (tC > white[0]) out.lerp(WHITE, clamp01((tC - white[0]) / (white[1] - white[0])));
  return out;
}
