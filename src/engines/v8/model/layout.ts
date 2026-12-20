import * as THREE from 'three';
import { v3 } from '../../../core/geom';
import {
  BANK,
  BANK_ANGLE,
  BANK_OFFSET,
  BORE,
  BORE_SPACING,
  CAM_Y,
  DECK,
  EXHAUST,
  INTAKE,
  PISTON_AREA,
  ROCKER_RATIO,
  VALVE_TILT,
  V_CLEAR,
  type ValveSpec,
} from '../params';

/**
 * Where things are in the V8, shared by every part of the model.
 *
 * Two frames are used. The engine frame is the one of `params.ts`: +Z to the
 * front, +Y up, +X the left bank. Each bank also has a frame of its own, in
 * which the head and everything in a cylinder are drawn: +X runs up the
 * cylinder axis from the crankshaft, +Y points into the valley between the
 * banks, and Z lies along the crankshaft. The right bank's frame is the left
 * one turned half a turn about the vertical, exactly as its cylinder head is
 * the same casting turned round; so along the right bank +Z points to the rear.
 */

export const RB = BORE / 2;
/** thickness of the head gasket */
export const GASKET = 0.0012;
/** the face of the head that sits on the gasket, measured up the cylinder axis */
export const D0 = DECK + GASKET;

const ct = Math.cos(VALVE_TILT);
const st = Math.sin(VALVE_TILT);
const tt = Math.tan(VALVE_TILT);

// ───────────────────────────── frames ─────────────────────────────

/** Engine z of the middle of each bank: the left bank sits ahead of the right. */
export const BANK_Z = [BANK_OFFSET / 2, -BANK_OFFSET / 2];
/** Positions of a bank's four cylinders along its own Z. */
export const BANK_CYL_Z = [1.5, 0.5, -0.5, -1.5].map((k) => k * BORE_SPACING);

export function bankQuaternion(bank: number): THREE.Quaternion {
  const z = new THREE.Vector3(0, 0, 1);
  if (bank === 0) return new THREE.Quaternion().setFromAxisAngle(z, Math.PI / 2 - BANK_ANGLE);
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  return new THREE.Quaternion().setFromAxisAngle(z, -(Math.PI / 2 - BANK_ANGLE)).multiply(turn);
}

export function bankMatrix(bank: number): THREE.Matrix4 {
  return new THREE.Matrix4().compose(v3(0, 0, BANK_Z[bank]), bankQuaternion(bank), v3(1, 1, 1));
}

const BANK_M = [bankMatrix(0), bankMatrix(1)];

/** Engine coordinates of a point given in a bank's frame. */
export function toEngine(bank: number, p: THREE.Vector3): THREE.Vector3 {
  return p.clone().applyMatrix4(BANK_M[bank]);
}

/** Position of a cylinder along its bank's own Z. */
export function cylBankZ(cyl: number): number {
  return (BANK[cyl] === 0 ? 1 : -1) * BANK_CYL_Z[cyl >> 1];
}

/** The cylinder at a given place along a bank, counted from that bank's +Z end. */
export function cylAt(bank: number, k: number): number {
  return bank === 0 ? 2 * k : 2 * (3 - k) + 1;
}

/** Engine coordinates of a point given in a cylinder's frame (the bank frame, moved to that cylinder). */
export function cylToEngine(cyl: number, p: THREE.Vector3): THREE.Vector3 {
  return toEngine(BANK[cyl], v3(p.x, p.y, p.z + cylBankZ(cyl)));
}

// ───────────────────────────── combustion chamber ─────────────────────────────

/**
 * The chamber is a wedge in the head: its roof leans with the valves, deepest
 * on the exhaust side where the plug sits, and runs out to nothing at the
 * quench line on the valley side. Beyond that line the head comes down flat to
 * the gasket, and the piston squeezes the mixture out of the gap toward the plug.
 */
function wedgeVolume(q: number): number {
  let v = 0;
  const n = 600;
  const dy = (2 * RB) / n;
  for (let i = 0; i < n; i++) {
    const y = -RB + (i + 0.5) * dy;
    if (y >= q) break;
    v += (q - y) * tt * 2 * Math.sqrt(RB * RB - y * y) * dy;
  }
  return v;
}

/** Where the chamber roof meets the flat of the head: set so that the chamber gives the compression ratio. */
export const QUENCH_Y = (() => {
  const target = V_CLEAR - PISTON_AREA * GASKET;
  let lo = -RB;
  let hi = RB;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (wedgeVolume(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
})();

/** Height of the chamber roof up the cylinder axis, at a distance y toward the valley. */
export function roofX(y: number): number {
  return D0 + Math.max(0, QUENCH_Y - y) * tt;
}

/**
 * A solid with the plan of the bore whose top follows the chamber roof.
 * @param radius plan radius
 * @param base where its flat bottom lies, measured up the cylinder axis
 * @param lower how far below the true roof the top is kept
 * @param closed false leaves the bottom open, for a surface that carries on into another
 */
export function chamberGeometry(radius: number, base: number, lower = 0, closed = true): THREE.BufferGeometry {
  const rings = 8;
  const seg = 48;
  const pos: number[] = [];
  const top = (r: number, a: number): number[] => {
    const y = r * Math.cos(a);
    return [roofX(y) - lower, y, r * Math.sin(a)];
  };
  const tri = (a: number[], b: number[], c: number[]) => pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2;
    const a1 = ((k + 1) / seg) * Math.PI * 2;
    for (let j = 0; j < rings; j++) {
      const r0 = (radius * j) / rings;
      const r1 = (radius * (j + 1)) / rings;
      // roof, facing up the cylinder
      if (j > 0) tri(top(r0, a0), top(r1, a0), top(r0, a1));
      tri(top(r1, a0), top(r1, a1), top(r0, a1));
    }
    const b0 = [base, radius * Math.cos(a0), radius * Math.sin(a0)];
    const b1 = [base, radius * Math.cos(a1), radius * Math.sin(a1)];
    const t0 = top(radius, a0);
    const t1 = top(radius, a1);
    tri(b0, b1, t0);
    tri(b1, t1, t0);
    if (closed) tri([base, 0, 0], b1, b0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// ───────────────────────────── valve gear ─────────────────────────────

/** Both valves stand in a row along the head, leaning toward the valley. */
export const VALVE_Y = -0.008;
/** direction of the valve stems, from head to tip, in the bank frame */
export const VALVE_DIR = v3(ct, st, 0);
/** across the valve stems, toward the valley */
export const VALVE_N = v3(-st, ct, 0);

export const VALVE = {
  length: 0.118,
  stemR: 0.004,
  guideR: 0.0064,
  /** the spring seat (the top face of the head) is this far up the stem from the valve head */
  seat: 0.07,
  springLength: 0.042,
  springR: 0.0135,
};

/** Middle of a valve's face when it is shut, in the cylinder frame. */
export function valveHead(v: ValveSpec): THREE.Vector3 {
  return v3(roofX(VALVE_Y), VALVE_Y, v.z);
}

/** A point given along the stems (d) and across them toward the valley (n), measured from the valve head. */
export function onValveAxes(d: number, n: number, z = 0): THREE.Vector3 {
  const h = roofX(VALVE_Y);
  return v3(h + d * ct - n * st, VALVE_Y + d * st + n * ct, z);
}

export const ROCKER = {
  /** pivot to valve tip */
  arm: 0.036,
  /** pivot to push rod cup */
  pushArm: 0.036 / ROCKER_RATIO,
  /** the pivot sits this far below the valve tip, measured along the stems */
  pivotDrop: 0.004,
  cupDrop: 0.006,
  /** the rail the rockers stand on is this far below their pivots */
  railGap: 0.011,
};

/** Rocker pivot, in the cylinder frame (z = 0). */
export const ROCKER_PIVOT = onValveAxes(VALVE.length - ROCKER.pivotDrop, ROCKER.arm);
/** Push rod cup of a rocker at rest. */
export const ROCKER_CUP = onValveAxes(VALVE.length - ROCKER.pivotDrop - ROCKER.cupDrop, ROCKER.arm + ROCKER.pushArm);

/** The camshaft, seen from a bank's frame. */
export const CAM_B = v3(CAM_Y * Math.sin(BANK_ANGLE), CAM_Y * Math.cos(BANK_ANGLE), 0);

export const CAM = { baseR: 0.019, rollerR: 0.0085, journalR: 0.0275, journalW: 0.016, lobeW: 0.013, shaftR: 0.0165, tunnelR: 0.0285 };
export const LIFTER = { radius: 0.0105, length: 0.05, seat: 0.04, boreR: 0.0109 };

/** Direction of the lifters and push rods: from the camshaft to the rocker cups. */
export const LIFTER_DIR = ROCKER_CUP.clone().sub(CAM_B).setZ(0).normalize();
export const LIFTER_ANGLE = Math.atan2(LIFTER_DIR.y, LIFTER_DIR.x);
/** Where the push rod sits in a lifter that is on the base circle of its cam. */
export const LIFTER_SEAT = CAM_B.clone().addScaledVector(LIFTER_DIR, CAM.baseR + CAM.rollerR + LIFTER.seat);
export const PUSHROD_LENGTH = ROCKER_CUP.distanceTo(LIFTER_SEAT);

/** Position of each valve's push rod along the bank: beside the intake port, and in line with the exhaust valve. */
export function rodZ(v: ValveSpec): number {
  return v === INTAKE ? 0.024 : EXHAUST.z;
}

/** Direction in which a bank's lifters lie as seen from the camshaft, as an angle from +X in the engine frame. */
export function lifterDirection(bank: number): number {
  const a = Math.PI / 2 - BANK_ANGLE + LIFTER_ANGLE;
  return bank === 0 ? a : Math.PI - a;
}

// ───────────────────────────── cylinder head ─────────────────────────────

/** Half-length of a head along its bank. */
export const HEAD_HALF = 0.235;
/** Width of a bank: the exhaust face and the valley face, across the cylinder axis. */
export const BANK_Y0 = -0.068;
export const BANK_Y1 = 0.097;

/** Height of the head's top face up the cylinder axis, at a distance y toward the valley: it lies square to the valve stems. */
export function headTopX(y: number): number {
  const t = onValveAxes(VALVE.seat, 0);
  return t.x - (y - t.y) * tt;
}

/** Where the intake port opens on the valley face of the head, in the cylinder frame. */
export const INTAKE_FLANGE = v3(D0 + 0.03, BANK_Y1, -0.0025);
/** Where the exhaust port opens on the outer face of the head. */
export const EXHAUST_FLANGE = v3(D0 + 0.034, BANK_Y0, -0.034);

/** Centre line of a port from the valve to its flange, in the cylinder frame. */
export function portLine(v: ValveSpec, beyond = 0): THREE.Vector3[] {
  const h = valveHead(v);
  const up = (d: number) => h.clone().addScaledVector(VALVE_DIR, d);
  if (v === INTAKE) {
    const f = INTAKE_FLANGE;
    return [up(-0.004), up(0.012), v3(D0 + 0.03, 0.02, 0.018), v3(D0 + 0.032, 0.05, 0.005), v3(f.x, 0.078, f.z + 0.0005), v3(f.x, f.y + beyond, f.z)];
  }
  const f = EXHAUST_FLANGE;
  return [up(-0.004), up(0.011), v3(D0 + 0.031, -0.022, -0.031), v3(D0 + 0.035, -0.046, f.z), v3(f.x, f.y - beyond, f.z)];
}

export const PLUG = {
  /** the electrodes */
  tip: v3(D0 + 0.011, -0.036, -0.004),
  /** from the electrodes out through the head */
  dir: v3(0.55, -0.8, 0.22).normalize(),
  /** depth of metal the thread passes through */
  wall: 0.026,
  length: 0.084,
};
