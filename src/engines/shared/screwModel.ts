import * as THREE from 'three';
import { merge, signedVolume } from '../../core/geom';
import { latheZ } from './solids';

/** A ship's propeller with fixed blades, m. */
export interface ScrewShape {
  r: number;
  hubR: number;
  hubHalf: number;
  blades: number;
  /** how far it would go in one turn if the water were a nut */
  pitch: number;
}

/** One blade: a slice of a screw surface, thick at the root and fine at the tip. Its root is on the +X side of the axis. */
function bladeGeometry(P: ScrewShape): THREE.BufferGeometry {
  const r0 = P.hubR * 0.86;
  const pitch = P.pitch;
  const K = 16;
  const M = 9;
  const n = 2 * M;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k <= K; k++) {
    const t = k / K;
    const r = r0 + (P.r - r0) * t;
    const chord = 1.75 * Math.sqrt(Math.max(0.02, Math.sin(Math.PI * (0.12 + 0.86 * t))));
    const thick = 0.17 * (1 - t) + 0.02;
    const phi = Math.atan(pitch / (2 * Math.PI * r));
    const skew = -0.22 * t * t;
    for (let j = 0; j < n; j++) {
      const upper = j < M;
      const s = upper ? -0.5 + j / M : 0.5 - (j - M) / M;
      const h = (upper ? 0.5 : -0.5) * thick * Math.sqrt(Math.max(0, 1 - 4 * s * s));
      const along = (s + skew) * chord;
      const th = (along * Math.cos(phi) - h * Math.sin(phi)) / r;
      pos.push(r * Math.cos(th), r * Math.sin(th), along * Math.sin(phi) + h * Math.cos(phi));
    }
  }
  for (let k = 0; k < K; k++) {
    for (let j = 0; j < n; j++) {
      const a = k * n + j;
      const b = k * n + ((j + 1) % n);
      const c = (k + 1) * n + j;
      const d = (k + 1) * n + ((j + 1) % n);
      idx.push(a, b, d, a, d, c);
    }
  }
  // close the root and the tip
  for (const [k, flip] of [
    [0, true],
    [K, false],
  ] as [number, boolean][]) {
    const base = pos.length / 3;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let j = 0; j < n; j++) {
      cx += pos[(k * n + j) * 3] / n;
      cy += pos[(k * n + j) * 3 + 1] / n;
      cz += pos[(k * n + j) * 3 + 2] / n;
    }
    pos.push(cx, cy, cz);
    for (let j = 0; j < n; j++) {
      const a = k * n + j;
      const b = k * n + ((j + 1) % n);
      if (flip) idx.push(base, b, a);
      else idx.push(base, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  if (signedVolume(g) < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
    g.setIndex(idx);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Boss and blades of a right-handed screw, turning about z with its middle at
 * z = 0. The pointed cap of the boss, which comes last through the water, is
 * at -z.
 */
export function screwGeometry(P: ScrewShape): { hub: THREE.BufferGeometry; blades: THREE.BufferGeometry } {
  const hub = latheZ(
    [
      [-P.hubHalf - 0.55, 0],
      [-P.hubHalf - 0.5, 0.14],
      [-P.hubHalf - 0.2, 0.36],
      [-P.hubHalf, P.hubR * 0.92],
      [0, P.hubR],
      [P.hubHalf, P.hubR * 0.9],
      [P.hubHalf, 0],
    ],
    40,
  );
  const blade = bladeGeometry(P);
  const blades: THREE.BufferGeometry[] = [];
  for (let k = 0; k < P.blades; k++) blades.push(blade.clone().rotateZ((k / P.blades) * Math.PI * 2));
  return { hub, blades: merge(blades) };
}
