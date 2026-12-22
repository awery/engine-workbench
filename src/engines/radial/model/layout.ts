import * as THREE from 'three';
import { v3 } from '../../../core/geom';
import { DEG } from '../../../core/mathx';
import { BORE, CYL_ANGLE, DECK, EXHAUST, INTAKE, N_CYL, V_CLEAR, VALVE_TILT, type ValveSpec } from '../params';

/**
 * Where everything sits. Each cylinder is modelled once in its own frame and
 * the nine copies are turned into place:
 *
 * - local +X runs out along the cylinder axis from the crank axis,
 * - local +Z is the engine's +Z, forward toward the propeller,
 * - local +Y completes the frame; it points the way the crank pin travels as
 *   it sweeps past the cylinder.
 *
 * The cylinder frame is the engine frame turned about Z by the cylinder's
 * angle plus a quarter turn, so the rod angles of `rodKinematics`, measured
 * about +Z from the cylinder axis, are rotations about local +Z.
 */

export const RB = BORE / 2;
const S20 = Math.sin(20 * DEG);
const C20 = Math.cos(20 * DEG);

/** Rotation that carries the cylinder frame of cylinder k into the engine frame. */
export function cylQuaternion(k: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), CYL_ANGLE[k] + Math.PI / 2);
}

/** A point of cylinder k's frame in engine coordinates. */
export function cylToEngine(k: number, p: THREE.Vector3): THREE.Vector3 {
  return p.clone().applyQuaternion(cylQuaternion(k));
}

/** A point at polar angle `a` (from +Y, about +Z, as the cylinders) and radius r, at height z. */
export function polar(a: number, r: number, z = 0): THREE.Vector3 {
  return v3(-r * Math.sin(a), r * Math.cos(a), z);
}

// ───────────────────────────── crankcase ─────────────────────────────

/**
 * The main crankcase: a nine-sided drum whose flats carry the cylinders.
 * Cylinder k's flat faces along its axis.
 */
export const CASE = {
  /** distance of each flat from the axis: the cylinder base flanges sit here */
  apothem: 0.245,
  circum: 0.245 / C20,
  z0: -0.098,
  z1: 0.098,
  /** the cavity the crank, the master rod and the link rods swing in */
  cavityR: 0.196,
  cavityZ: 0.072,
  /** main bearing bores, front and rear */
  bearingR: 0.066,
  bossR: 0.1,
  /** radius of the cylinder holes */
  holeR: 0.0735,
};

/** Nose section: the cam ring, the tappets and the front main bearing; the propeller shaft leaves through it. */
export const NOSE = {
  z0: CASE.z1,
  /** tappet guides stand round the cam ring in this band */
  bandZ0: 0.118,
  bandZ1: 0.2,
  bandR: 0.198,
  coneZ: 0.265,
  coneR: 0.115,
  /** thrust bearing housing at the very front */
  noseZ1: 0.335,
  noseR: 0.088,
};

// ───────────────────────────── cylinder ─────────────────────────────

/** Barrel: a steel sleeve with machined cooling fins, its skirt reaching into the crankcase. */
export const BARREL = {
  skirt: 0.211,
  flange: CASE.apothem,
  flangeT: 0.013,
  flangeR: 0.094,
  top: DECK,
  outer: RB + 0.0058,
  finR: 0.087,
  finFrom: CASE.apothem + 0.02,
  finTo: 0.361,
};

/**
 * Hemispherical combustion chamber: a spherical cap on the bore, deep enough
 * to hold the clearance volume above a flat crown at top dead centre.
 */
export const DOME = (() => {
  // cap volume pi h (3 a^2 + h^2) / 6 = V_CLEAR, solved for h by bisection
  const a = RB;
  let lo = 0.01;
  let hi = RB;
  for (let i = 0; i < 60; i++) {
    const h = (lo + hi) / 2;
    if ((Math.PI * h * (3 * a * a + h * h)) / 6 > V_CLEAR) hi = h;
    else lo = h;
  }
  const h = (lo + hi) / 2;
  const r = (a * a + h * h) / (2 * h);
  return { h, r, cx: DECK + h - r, roof: DECK + h };
})();

/** The aluminium head, screwed and shrunk on to the barrel. */
export const HEAD = {
  x0: 0.368,
  core: 0.082,
  finR: 0.106,
  /** fins stop short of this on the push-rod side */
  finYMin: -0.086,
  finFrom: 0.38,
  finTo: 0.458,
  /** outline of the crown of the head, [x, r] from the fins to the axis */
  crown: [
    [0.452, 0.082],
    [0.468, 0.072],
    [0.481, 0.05],
    [0.488, 0.024],
    [0.49, 0],
  ] as [number, number][],
};

/** Unit vector along a valve's axis, from the chamber outward. */
export function valveDir(v: ValveSpec): THREE.Vector3 {
  return v3(Math.cos(VALVE_TILT), 0, v.side * Math.sin(VALVE_TILT));
}

export const VALVE = {
  /** the valve axes pass through the centre of the dome's sphere */
  stemR: 0.0058,
  length: 0.125,
  guideR: 0.0095,
  /** distances from the dome centre along the valve axis */
  springSeat: 0.116,
  springLength: 0.054,
  springR: 0.0175,
};

/** Distance from the dome centre to the face of a valve head sitting on its seat. */
export function seatDistance(v: ValveSpec): number {
  return Math.sqrt(DOME.r * DOME.r - (v.dia / 2) * (v.dia / 2));
}

/** Point on a valve's axis at distance d from the dome centre, in the cylinder frame. */
export function onValveAxis(v: ValveSpec, d: number): THREE.Vector3 {
  return valveDir(v).multiplyScalar(d).add(v3(DOME.cx, 0, 0));
}

/** Centre of the valve head's face when shut. */
export function valveHead(v: ValveSpec): THREE.Vector3 {
  return onValveAxis(v, seatDistance(v));
}

/** Tip of the stem when shut. */
export function valveTip(v: ValveSpec): THREE.Vector3 {
  return onValveAxis(v, seatDistance(v) + VALVE.length);
}

// ───────────────────────────── valve gear ─────────────────────────────

/**
 * Rockers turn about axes parallel to local Y. Each has its valve arm on the
 * valve's centre plane and its push-rod arm out on the push rod's side; the
 * intake rocker's shaft spans the width of the head, because its push rod
 * comes up the side of the cylinder.
 */
export const ROCKER = {
  valveArm: 0.035,
  rodArm: 0.027,
};

/** Direction of the cam ring's tappet for each valve of a cylinder, from the cylinder's own axis (rad, about +Z). */
export const TAPPET_ANGLE = { exhaust: -12 * DEG, intake: -27 * DEG };

/** Cam ring and tappets, in the nose section. */
export const CAM = {
  /** axial centre of each track */
  zIntake: 0.149,
  zExhaust: 0.169,
  trackW: 0.016,
  baseR: 0.125,
  /** the ring's internal teeth, which the reduction gear drives */
  teethZ0: 0.127,
  teethZ1: 0.139,
  rollerR: 0.0085,
  /** tappet: from the roller axle out to the push rod's ball seat */
  tappetLength: 0.052,
  tappetR: 0.0085,
  /** valve lift over tappet lift */
  ratio: ROCKER.valveArm / ROCKER.rodArm,
};

/** Rocker pivot for a valve, in the cylinder frame. */
export function rockerPivot(v: ValveSpec): THREE.Vector3 {
  const tip = valveTip(v);
  const a = ROCKER.valveArm;
  // the arm meets the stem square to the stem, so the tip moves along it as the rocker starts to turn
  return v3(tip.x - 0.5 * a, 0, tip.z + v.side * 0.866 * a);
}

/** Lateral position (local Y) of each valve's push rod at its rocker. */
export const ROD_Y = { exhaust: -0.045, intake: -0.116 };

/** Where the push rod's tappet end sits with the valve shut, in the cylinder frame. */
export function tappetSeat(kind: 'intake' | 'exhaust'): THREE.Vector3 {
  const a = TAPPET_ANGLE[kind];
  const r = CAM.baseR + CAM.rollerR + CAM.tappetLength;
  // turned into the cylinder frame: angle a from the axis toward local +Y
  return v3(r * Math.cos(a), r * Math.sin(a), kind === 'intake' ? CAM.zIntake : CAM.zExhaust);
}

/** Unit direction of a tappet's guide in the cylinder frame (radial from the crank axis). */
export function tappetDir(kind: 'intake' | 'exhaust'): THREE.Vector3 {
  const a = TAPPET_ANGLE[kind];
  return v3(Math.cos(a), Math.sin(a), 0);
}

/**
 * The cup at the top of the push rod, on the rocker's push-rod arm, with the
 * valve shut. The arm is set square to the push rod, so the cup moves along it.
 */
export function rockerCup(v: ValveSpec, kind: 'intake' | 'exhaust'): THREE.Vector3 {
  const p = rockerPivot(v);
  const y = ROD_Y[kind];
  // first guess of the push rod's direction, from tappet to a point near the pivot
  const seat = tappetSeat(kind);
  let cup = v3(p.x, y, p.z + v.side * ROCKER.rodArm);
  for (let i = 0; i < 4; i++) {
    const d = v3(cup.x - seat.x, 0, cup.z - seat.z).normalize();
    // a point turning about +Y moves along (z, -x) of its offset; set the offset so that is along d
    const sense = kind === 'exhaust' ? 1 : -1;
    // offset u with (u.z, -u.x) = sense * d * |u|  =>  u = (-sense d.z, sense d.x) * arm
    cup = v3(p.x - sense * d.z * ROCKER.rodArm, y, p.z + sense * d.x * ROCKER.rodArm);
  }
  return cup;
}

/** Rotation of a rocker about local +Y for a valve lift (positive opens, for the exhaust; the intake turns the other way). */
export function rockerTurn(v: ValveSpec, lift: number): number {
  return (v.side > 0 ? 1 : -1) * (lift / ROCKER.valveArm);
}

/** Rocker housings: wall and cover thickness, and how far along its valve's axis each box begins and its floor lies. */
export const ROCKER_BOX = {
  wall: 0.005,
  cover: 0.007,
  /** the boxes grow out of the head from here (distance from the dome centre along the valve axis) */
  base: 0.09,
  /** the floor inside, clear of the ports below; the springs stand lower, in their own pockets */
  floor: 0.14,
};

/**
 * The cam drive: a gear on the crankshaft turns a compound reduction gear on
 * a fixed stud, whose pinion drives the ring's internal teeth, so the ring
 * turns at one eighth of crank speed the other way: (40 / 32) x (8 / 80).
 */
export const CAM_DRIVE = {
  module: 0.0025,
  crankTeeth: 40,
  gearTeeth: 32,
  pinionTeeth: 8,
  ringTeeth: 80,
  /** the stud, below the crank */
  angle: Math.PI,
  crankZ: 0.121,
  pinionZ: 0.133,
};

/**
 * Spark plugs: one in the front of the head and one in the back, each set off
 * to the side away from the push rods so it clears the valve seats and the
 * ports. `tilt` is the angle from the cylinder axis, `round` how far round
 * from local +Y toward +Z (front) or -Z (rear). Plug 0 is the front plug,
 * fired by the right magneto; plug 1 the rear plug, fired by the left.
 */
export function plugAt(tilt: number, round: number) {
  const dir = v3(Math.cos(tilt), Math.sin(tilt) * Math.cos(round), Math.sin(tilt) * Math.sin(round));
  const seat = v3(DOME.cx, 0, 0).addScaledVector(dir, DOME.r);
  return { dir, seat, tip: seat.clone().addScaledVector(dir, -0.004) };
}
export const PLUG_TILT = 54 * DEG;
export const PLUG_ROUND = 45 * DEG;
export const PLUG = [plugAt(PLUG_TILT, PLUG_ROUND), plugAt(PLUG_TILT, -PLUG_ROUND)];

/** Ports: centre lines from the valve throat to the flange, in the cylinder frame. */
export function portPath(v: ValveSpec): THREE.Vector3[] {
  const s = v.side;
  const throat = onValveAxis(v, seatDistance(v) + 0.006);
  if (v === EXHAUST) {
    // forward, turning down toward the collector ring in front of the engine
    return [throat, onValveAxis(v, seatDistance(v) + 0.02), v3(0.443, 0, s * 0.085), v3(0.438, 0, s * 0.112), v3(0.431, 0, s * 0.13)];
  }
  return [throat, onValveAxis(v, seatDistance(v) + 0.02), v3(0.441, 0, s * 0.085), v3(0.434, 0, s * 0.112), v3(0.424, 0, s * 0.128)];
}

export const PORT = {
  exhaustR: 0.0215,
  intakeR: 0.0225,
};

/** Number of cylinders, again, for the model files. */
export const N = N_CYL;
export { INTAKE, EXHAUST, S20 };
