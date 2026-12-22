import * as THREE from 'three';
import { v3 } from '../../../core/geom';
import { BORE, BORE_SPACING, CYL_Z, DECK, EXHAUST, INTAKE, PISTON_AREA, VALVE_TILT, V_CLEAR, type ValveSpec } from '../params';

/**
 * Where things are in the inline four, shared by every part of the model.
 *
 * Everything is drawn in the engine frame of `params.ts`: +Z to the front
 * (timing chain and belt), +Y up the cylinders, +X the intake side; the
 * exhaust manifold and the turbocharger hang on the -X side. The parts of one
 * cylinder are drawn about its own axis (x = 0, z = 0) and moved along Z to it.
 */

export const RB = BORE / 2;
/** thickness of the head gasket */
export const GASKET = 0.0012;
/** the face of the head that sits on the gasket */
export const D0 = DECK + GASKET;

const ct = Math.cos(VALVE_TILT);
const st = Math.sin(VALVE_TILT);
const tt = Math.tan(VALVE_TILT);

/** Half the length of the block and the head along the crankshaft. */
export const ENGINE_HALF = 0.205;

// ───────────────────────────── combustion chamber ─────────────────────────────

/**
 * The chamber is a pent roof: two planes square to the two rows of valves,
 * meeting along the middle of the bore over the spark plug, standing on a short
 * wall the height of which gives the compression ratio. The piston is flat.
 */
const TENT = tt * RB * RB * RB * (Math.PI - 4 / 3);
/** height of the straight wall of the chamber above the gasket face */
export const CHAMBER_WALL = (V_CLEAR - PISTON_AREA * GASKET - TENT) / PISTON_AREA;

/** Height of the chamber roof at a distance x across the bore. */
export function roofY(x: number): number {
  return D0 + CHAMBER_WALL + Math.max(0, RB - Math.abs(x)) * tt;
}

/**
 * A solid with the plan of the bore whose top follows the chamber roof.
 * @param radius plan radius
 * @param base height of its flat bottom
 * @param lower how far below the true roof the top is kept
 * @param closed false leaves the bottom open, for a surface that carries on into another
 */
export function chamberGeometry(radius: number, base: number, lower = 0, closed = true): THREE.BufferGeometry {
  const rings = 10;
  const seg = 64;
  const pos: number[] = [];
  const top = (r: number, a: number): number[] => {
    const x = r * Math.cos(a);
    return [x, roofY(x) - lower, r * Math.sin(a)];
  };
  const tri = (a: number[], b: number[], c: number[]) => pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2;
    const a1 = ((k + 1) / seg) * Math.PI * 2;
    for (let j = 0; j < rings; j++) {
      const r0 = (radius * j) / rings;
      const r1 = (radius * (j + 1)) / rings;
      // roof, facing up
      if (j > 0) tri(top(r0, a0), top(r0, a1), top(r1, a0));
      tri(top(r1, a0), top(r0, a1), top(r1, a1));
    }
    const b0 = [radius * Math.cos(a0), base, radius * Math.sin(a0)];
    const b1 = [radius * Math.cos(a1), base, radius * Math.sin(a1)];
    const t0 = top(radius, a0);
    const t1 = top(radius, a1);
    tri(b0, t0, b1);
    tri(b1, t0, t1);
    if (closed) tri([0, base, 0], b0, b1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// ───────────────────────────── valve gear ─────────────────────────────

/** Which side a valve is on: +1 intake (+X), -1 exhaust. */
export const side = (v: ValveSpec): number => (v === INTAKE ? 1 : -1);

/** Direction of a valve's stem, from the head of the valve up to its tip. */
export function stemDir(v: ValveSpec): THREE.Vector3 {
  return v3(side(v) * st, ct, 0);
}

/** Across a valve's stem, away from the middle of the engine. */
export function stemNormal(v: ValveSpec): THREE.Vector3 {
  return v3(side(v) * ct, -st, 0);
}

/** Angle to turn a part drawn along +X so that it lies along a valve's stem. */
export function stemAngle(v: ValveSpec): number {
  return Math.PI / 2 - side(v) * VALVE_TILT;
}

export const VALVE = {
  length: 0.104,
  stemR: 0.003,
  guideR: 0.0055,
  /** the spring seat in the head is this far up the stem from the valve head */
  seat: 0.062,
  springLength: 0.036,
  springR: 0.0115,
};

/**
 * Bucket tappet: a cup over the end of the valve, sliding in a bore in the
 * head, on whose top the cam lobe presses directly.
 */
export const BUCKET = { r: 0.0148, h: 0.024, top: VALVE.length + 0.0032, boreR: 0.0151 };

export const CAM = { baseR: 0.0168, journalR: 0.0135, shaftR: 0.0115, lobeW: 0.0135, journalW: 0.022, capW: 0.026 };

/** Middle of a valve's face when it is shut, in the cylinder's frame (z is the valve's own offset). */
export function valveHead(v: ValveSpec, z = 0): THREE.Vector3 {
  // (the x of a valve in params already carries the sign of its side)
  return v3(v.x, roofY(v.x), z);
}

/** A point given along a valve's stem (d, from the valve head) and across it (n, outward). */
export function onStem(v: ValveSpec, d: number, n = 0, z = 0): THREE.Vector3 {
  const h = valveHead(v, z);
  const s = stemDir(v);
  const o = stemNormal(v);
  return v3(h.x + d * s.x + n * o.x, h.y + d * s.y + n * o.y, z);
}

/** The camshafts lie on the lines of their valve stems, a base circle above the tappets. */
const CAM_D = BUCKET.top + CAM.baseR + 0.0002;
export const CAM_AXIS = {
  intake: onStem(INTAKE, CAM_D),
  exhaust: onStem(EXHAUST, CAM_D),
};
export const camAxis = (v: ValveSpec): THREE.Vector3 => (v === INTAKE ? CAM_AXIS.intake : CAM_AXIS.exhaust);

/** Positions of each valve along the crankshaft, in the cylinder's frame: two of each. */
export const PAIR = [1, -1];

// ───────────────────────────── cylinder head ─────────────────────────────

export const HEAD = {
  /** half-width of the casting */
  half: 0.074,
  /** its top face, where the camshaft bearing caps sit: level with the camshafts */
  top: (CAM_AXIS.intake.y + CAM_AXIS.exhaust.y) / 2,
};

/** Where an intake port leaves the head on the +X face, or an exhaust port on the -X face. */
export const PORT_FLANGE = {
  intake: v3(HEAD.half, D0 + 0.05, 0),
  exhaust: v3(-HEAD.half, D0 + 0.04, 0),
};

/** Centre line of a valve's port from the valve to its flange, in the cylinder frame. */
export function portLine(v: ValveSpec, z: number, beyond = 0): THREE.Vector3[] {
  const s = side(v);
  const up = (d: number) => onStem(v, d, 0, z);
  const f = v === INTAKE ? PORT_FLANGE.intake : PORT_FLANGE.exhaust;
  // the two ports of a cylinder draw together a little toward the flange
  const zf = z * 0.88;
  if (v === INTAKE) {
    return [up(-0.004), up(0.011), v3(s * 0.032, D0 + 0.034, z * 0.97), v3(s * 0.052, f.y - 0.002, zf), v3(f.x + beyond, f.y, zf)];
  }
  return [up(-0.004), up(0.01), v3(s * 0.031, D0 + 0.028, z * 0.97), v3(s * 0.05, f.y - 0.002, zf), v3(f.x - beyond, f.y, zf)];
}

/** Spark plug: upright in the middle of the roof, between the camshafts. */
export const PLUG = {
  tip: v3(0, roofY(0) - 0.0035, 0),
  dir: v3(0, 1, 0),
  /** depth of metal the thread passes through */
  wall: 0.019,
  length: 0.078,
};

/**
 * The injector of direct injection: in the side of the chamber under the
 * intake ports, its nozzle at the edge of the roof, aimed down across the bore.
 */
export const INJECTOR = (() => {
  const tipX = 0.034;
  const tip = v3(tipX, roofY(tipX) + 0.0004, 0);
  // from the nozzle outward, rising gently
  const out = v3(0.97, 0.24, 0).normalize();
  return { tip, out, length: 0.075, bodyR: 0.0072 };
})();

/** The high-pressure rail the injectors stand on, along the intake side of the head. */
export const RAIL = (() => {
  const end = INJECTOR.tip.clone().addScaledVector(INJECTOR.out, INJECTOR.length);
  return { x: end.x + 0.004, y: end.y + 0.002, r: 0.0095, z0: CYL_Z[3] - 0.045, z1: CYL_Z[0] + 0.035 };
})();

/** Positions of the four cylinders along the crankshaft, front to rear. */
export { CYL_Z, BORE_SPACING };
