import * as THREE from 'three';
import { crisp, latheX as smoothLathe, sweepRod } from '../../../core/geom';

/** Turned parts with sharp edges, as the rest of the model needs them; plates and blocks come from `shared/solids.ts`. */

/** Solid of revolution about X; profile as [x, radius]. */
export const latheX = (profile: [number, number][], segments = 48): THREE.BufferGeometry => crisp(smoothLathe(profile, segments));
/** About an axis along z; profile as [z, radius]. */
export const latheZ = (profile: [number, number][], segments = 48): THREE.BufferGeometry => latheX(profile, segments).rotateY(-Math.PI / 2);
/** About an upright axis; profile as [y, radius]. */
export const latheY = (profile: [number, number][], segments = 48): THREE.BufferGeometry => latheX(profile, segments).rotateZ(Math.PI / 2);

export { block, plateZ, polygon, studs } from '../../shared/solids';

/** A pipe is laid in straight pieces: the corners of a line of points, rounded to a bend of this radius or to what there is room for. */
export function bent(points: THREE.Vector3[], radius: number): THREE.Vector3[] {
  const out = [points[0].clone()];
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const before = points[i - 1].clone().sub(p);
    const after = points[i + 1].clone().sub(p);
    // a piece between two corners is shared by them
    const room = Math.min(before.length() * (i === 1 ? 0.98 : 0.49), after.length() * (i === points.length - 2 ? 0.98 : 0.49));
    before.normalize();
    after.normalize();
    const half = before.angleTo(after) / 2;
    if (half > Math.PI / 2 - 0.02) {
      out.push(p.clone());
      continue;
    }
    const reach = Math.min(room, radius / Math.tan(half));
    const r = reach * Math.tan(half);
    const middle = before.clone().add(after).normalize().multiplyScalar(Math.hypot(reach, r)).add(p);
    const u = before.multiplyScalar(reach).add(p).sub(middle);
    const v = after.multiplyScalar(reach).add(p).sub(middle);
    const turn = Math.PI - 2 * half;
    const steps = Math.max(2, Math.ceil(turn / 0.2));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      out.push(u.clone().multiplyScalar(Math.sin((1 - t) * turn) / Math.sin(turn)).addScaledVector(v, Math.sin(t * turn) / Math.sin(turn)).add(middle));
    }
  }
  out.push(points[points.length - 1].clone());
  return out;
}

/** The line through such points, followed from point to point, so that a ring of the pipe stands at each of them and the long straight pieces cost nothing. */
class Laid extends THREE.Curve<THREE.Vector3> {
  constructor(private points: THREE.Vector3[]) {
    super();
  }
  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const n = this.points.length - 1;
    const i = Math.min(n - 1, Math.floor(t * n + 1e-6));
    return target.lerpVectors(this.points[i], this.points[i + 1], t * n - i);
  }
  override getPointAt(u: number, target?: THREE.Vector3): THREE.Vector3 {
    return this.getPoint(u, target);
  }
  override getTangentAt(u: number, target = new THREE.Vector3()): THREE.Vector3 {
    const n = this.points.length - 1;
    const i = Math.round(u * n);
    target.set(0, 0, 0);
    if (i > 0) target.add(this.points[i].clone().sub(this.points[i - 1]).normalize());
    if (i < n) target.add(this.points[i + 1].clone().sub(this.points[i]).normalize());
    return target.normalize();
  }
}

export const pipeAlong = (points: THREE.Vector3[], radius: number, radial = 12): THREE.BufferGeometry => sweepRod(new Laid(points), radius, points.length - 1, radial);
