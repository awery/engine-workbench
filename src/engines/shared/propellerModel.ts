import * as THREE from 'three';
import { signedVolume } from '../../core/geom';
import { clamp01 } from '../../core/mathx';
import type { BenchContext } from '../../core/types';
import { bladeTwist } from './propeller';

/** How the propellers of the aircraft engines are drawn. */

/** Aerofoil outline (NACA four-digit, cambered), chord from x = 0 (leading edge) to 1. */
function aerofoil(camber: number, thickness: number, n: number): [number, number][] {
  const m = camber;
  const p = 0.4;
  const mean = (x: number) => (x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * x - x * x));
  const thick = (x: number) => 5 * thickness * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const pts: [number, number][] = [];
  // upper surface from trailing edge to leading edge, then lower surface back
  for (let i = 0; i < n; i++) {
    const x = 0.5 * (1 + Math.cos((Math.PI * i) / n));
    pts.push([x, mean(x) + thick(x)]);
  }
  for (let i = 0; i < n; i++) {
    const x = 0.5 * (1 - Math.cos((Math.PI * i) / n));
    pts.push([x, mean(x) - thick(x)]);
  }
  return pts;
}

/** The shape of a blade. Everything that varies along it is given at a fraction x of the radius. */
export interface BladeShape {
  /** of the propeller, m */
  radius: number;
  /** height of the camber line, as a share of the chord */
  camber: number;
  /** m */
  chord: (x: number) => number;
  /** as a share of the chord */
  thickness: (x: number) => number;
  /** near the hub the blade is a round shank: how wide it is (m), how nearly round (1), and over which part of the radius it turns into the aerofoil */
  shank: { width: number; thickness: number; from: number; to: number };
  /** the chordwise point the blade turns about: on the aerofoil, and how much nearer the leading edge that is on the shank */
  axis: { at: number; shank: number };
  /** nearer the hub than this the twist stays the same */
  twistFrom: number;
}

/**
 * One blade between two radial fractions. It is built along +Y with its
 * leading edge toward -X, which is the way it moves as the shaft turns
 * (positive about +Z). Turning it about its own (Y) axis changes the pitch;
 * unturned, the 75 % station lies flat in the plane of rotation.
 */
export function propellerBlade(shape: BladeShape, from: number, to: number, stations: number): THREE.BufferGeometry {
  const { radius, shank, axis } = shape;
  const half = 14;
  const ring = half * 2;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s <= stations; s++) {
    const xi = from + ((to - from) * s) / stations;
    const round = 1 - THREE.MathUtils.smoothstep(xi, shank.from, shank.to);
    const chord = THREE.MathUtils.lerp(shape.chord(xi), shank.width, round);
    const thickness = THREE.MathUtils.lerp(shape.thickness(xi), shank.thickness, round * round);
    const beta = bladeTwist(Math.max(xi, shape.twistFrom));
    const cb = Math.cos(beta);
    const sb = Math.sin(beta);
    const y = xi * radius;
    for (const [xc, yc] of aerofoil(shape.camber, thickness, half)) {
      const u = (axis.at - axis.shank * round - xc) * chord; // along the chord, toward the leading edge
      const w = (yc - 0.02 * (1 - round)) * chord; // toward the cambered (forward) face
      pos.push(-cb * u + sb * w, y, sb * u + cb * w);
    }
  }
  for (let s = 0; s < stations; s++) {
    for (let j = 0; j < ring; j++) {
      const a = s * ring + j;
      const b = s * ring + ((j + 1) % ring);
      const c = (s + 1) * ring + j;
      const d = (s + 1) * ring + ((j + 1) % ring);
      idx.push(a, b, c, b, d, c);
    }
  }
  // close both ends
  const cap = (s: number, flip: boolean) => {
    const base = pos.length / 3;
    let cx = 0;
    let cz = 0;
    for (let j = 0; j < ring; j++) {
      cx += pos[(s * ring + j) * 3];
      cz += pos[(s * ring + j) * 3 + 2];
    }
    pos.push(cx / ring, pos[s * ring * 3 + 1], cz / ring);
    for (let j = 0; j < ring; j++) {
      const a = s * ring + j;
      const b = s * ring + ((j + 1) % ring);
      if (flip) idx.push(base, b, a);
      else idx.push(base, a, b);
    }
  };
  cap(0, false);
  cap(stations, true);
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

/** Brightness of the blur from the hub outward: how far out, 0..1, and the colour there. */
type Stops = [at: number, rgba: string][];

/** The blur of the turning blades. */
export class PropellerDisc {
  readonly mesh: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;

  /**
   * @param hub radius of the clear middle, in 128ths of the disc
   * @param strongest how opaque it gets, and by how many turns a second more than the first four
   */
  constructor(
    ctx: BenchContext,
    o: { radius: number; z: number; segments: number; hub: number; stops: Stops },
    private strongest: { opacity: number; over: number },
  ) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(128, 128, o.hub, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    for (const [at, color] of o.stops) grad.addColorStop(at, color);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, color: 0xdfe6ee });
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(o.radius, o.segments), material);
    this.mesh.position.z = o.z;
    this.mesh.renderOrder = 3;
    ctx.cutaway.register(material, 'fixture');
  }

  /** @param revs turns per second as they pass on the screen, zero while paused */
  update(revs: number, ink: THREE.Color): void {
    this.mesh.visible = revs > 4;
    this.mesh.material.opacity = this.strongest.opacity * clamp01((revs - 4) / this.strongest.over);
    // a pale blur against a dark backdrop, a dark one against a pale backdrop
    this.mesh.material.color.copy(ink);
  }

  dispose(): void {
    this.mesh.material.map?.dispose();
    this.mesh.material.dispose();
  }
}
