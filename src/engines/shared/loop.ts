import * as THREE from 'three';
import { box, cylinder, extrude, merge, placed } from '../../core/geom';

/** Belts and chains: what runs in a loop round a set of wheels. */

export interface Wheel {
  x: number;
  y: number;
  r: number;
}

/** The convex outline wrapped round a set of circles, anticlockwise. */
export function hullOfCircles(circles: Wheel[], perCircle = 96): [number, number][] {
  const pts: [number, number][] = [];
  for (const c of circles) for (let i = 0; i < perCircle; i++) pts.push([c.x + c.r * Math.cos((i / perCircle) * Math.PI * 2), c.y + c.r * Math.sin((i / perCircle) * Math.PI * 2)]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (const p of pts.slice().reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** A flat belt round the outside of a set of pulleys, `w` wide, in the plane z. */
export function beltRound(circles: Wheel[], z: number, w: number): THREE.BufferGeometry {
  const t = 0.004;
  const inner = hullOfCircles(
    circles.map((c) => ({ ...c, r: c.r + 0.0003 })),
    96,
  );
  const outer = hullOfCircles(
    circles.map((c) => ({ ...c, r: c.r + t })),
    96,
  );
  const s = new THREE.Shape();
  outer.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
  s.closePath();
  const hole = new THREE.Path();
  inner.forEach(([x, y], i) => (i === 0 ? hole.moveTo(x, y) : hole.lineTo(x, y)));
  hole.closePath();
  s.holes.push(hole);
  return extrude(s, w, 0, 4).translate(0, 0, z - w / 2);
}

/** The path of a chain round its sprockets. It runs clockwise as seen from the front and starts at the bottom of the first sprocket. */
export class ChainLoop {
  readonly length: number;
  readonly links: number;
  readonly pts: [number, number][];
  private cum: number[] = [0];

  constructor(sprockets: Wheel[], pitch: number) {
    const cw = hullOfCircles(sprockets, 720).reverse();
    let start = 0;
    for (let i = 1; i < cw.length; i++) if (cw[i][1] < cw[start][1]) start = i;
    this.pts = [...cw.slice(start), ...cw.slice(0, start)];
    for (let i = 1; i <= this.pts.length; i++) {
      const a = this.pts[i - 1];
      const b = this.pts[i % this.pts.length];
      this.cum.push(this.cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    this.length = this.cum[this.pts.length];
    this.links = Math.round(this.length / pitch);
  }

  /** A point on the path, a distance s along it in the direction the chain runs: x, y and the direction of travel. */
  point(s: number, out: { x: number; y: number; a: number }): void {
    const { pts, cum, length } = this;
    s = ((s % length) + length) % length;
    // binary search for the segment
    let lo = 0;
    let hi = pts.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const a = pts[lo];
    const b = pts[(lo + 1) % pts.length];
    const seg = cum[lo + 1] - cum[lo];
    const k = seg > 0 ? (s - cum[lo]) / seg : 0;
    out.x = a[0] + k * (b[0] - a[0]);
    out.y = a[1] + k * (b[1] - a[1]);
    out.a = Math.atan2(b[1] - a[1], b[0] - a[0]);
  }
}

/** One link of the chain, lying along +X, centred on the origin. */
export function linkGeometry(loop: ChainLoop, width: number): THREE.BufferGeometry {
  const p = loop.length / loop.links;
  const plate = (z: number) => placed(box(p * 1.05, 0.0046, 0.001), [0, 0, z]);
  const pin = (x: number) => placed(cylinder(0.0017, width, 'z', 8), [x, 0, 0]);
  return merge([plate(width / 2 - 0.0005), plate(-width / 2 + 0.0005), pin(-p / 2 + 0.0004), pin(p / 2 - 0.0004)]);
}
