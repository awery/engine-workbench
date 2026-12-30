import * as THREE from 'three';
import { DEG } from '../../../core/mathx';
import { circleHole, cylinder, extrude, gear, latheX, merge, placed, rodBetween, v3 } from '../../../core/geom';
import {
  CAM_Y,
  CRANK_R,
  CYL_Z,
  EXHAUST,
  FIRE_ANGLE,
  INTAKE,
  PIN_PHASE,
  ROCKER_RATIO,
  ROD,
  SIDE,
  type ValveSpec,
  valveLift,
} from '../params';
import { CASE } from './crankcase';
import { CYL } from './cylinder';

/**
 * The rotating and reciprocating parts: crankshaft, connecting rods, camshaft,
 * tappets, push rods and the timing gears. All in engine coordinates.
 */

export const CRANK = {
  mainR: 0.0286,
  pinR: 0.027,
  pinLen: 0.03,
  webT: 0.015,
  flangeZ: 0.3,
  flangeR: 0.07,
  rearEnd: -0.236,
};

/** A crank web: a plate joining two shafts, with rounded ends. */
function web(x0: number, x1: number, z0: number, z1: number, halfWidth: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const a = Math.min(x0, x1);
  const b = Math.max(x0, x1);
  s.moveTo(a, -halfWidth);
  s.lineTo(b, -halfWidth);
  s.absarc(b, 0, halfWidth, -Math.PI / 2, Math.PI / 2, false);
  s.lineTo(a, halfWidth);
  s.absarc(a, 0, halfWidth, Math.PI / 2, Math.PI * 1.5, false);
  return extrude(s, Math.abs(z1 - z0), 0.0015, 14).translate(0, 0, Math.min(z0, z1));
}

/**
 * Crankshaft at crank angle zero, where cylinder 1 is at top dead centre.
 * Four throws: the two of each opposed pair are half a turn apart, so opposed
 * pistons always move in opposite directions and their forces cancel.
 */
export function crankshaftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pin = (i: number) => {
    const dir = Math.cos(PIN_PHASE[i]); // +1 or -1 along X at angle zero
    return placed(cylinder(CRANK.pinR, CRANK.pinLen + 0.002, 'z', 32), [dir * CRANK_R, 0, CYL_Z[i]]);
  };
  for (let i = 0; i < 4; i++) parts.push(pin(i));
  const px = PIN_PHASE.map((p) => Math.cos(p) * CRANK_R);
  const h = CRANK.pinLen / 2;
  const hw = 0.036;
  // from the front: front main, pin 1, pin 2, centre main, pin 3, pin 4, rear main
  parts.push(web(0, px[0], CYL_Z[0] + h, CYL_Z[0] + h + CRANK.webT, hw));
  parts.push(web(px[0], px[1], CYL_Z[1] + h, CYL_Z[0] - h, hw - 0.002));
  parts.push(web(px[1], 0, CYL_Z[1] - h - CRANK.webT, CYL_Z[1] - h, hw));
  parts.push(web(0, px[2], CYL_Z[2] + h, CYL_Z[2] + h + CRANK.webT, hw));
  parts.push(web(px[2], px[3], CYL_Z[3] + h, CYL_Z[2] - h, hw - 0.002));
  parts.push(web(px[3], 0, CYL_Z[3] - h - CRANK.webT, CYL_Z[3] - h, hw));

  const zFrontWeb = CYL_Z[0] + h + CRANK.webT;
  const zRearWeb = CYL_Z[3] - h - CRANK.webT;
  // centre main journal
  parts.push(placed(cylinder(CRANK.mainR, CYL_Z[1] - h - CRANK.webT - (CYL_Z[2] + h + CRANK.webT) + 0.002, 'z', 32), [0, 0, 0]));
  // rear main journal and the stub that carries the timing gear
  parts.push(
    latheX(
      [
        [zRearWeb + 0.001, 0],
        [zRearWeb + 0.001, CRANK.mainR],
        [CASE.zRear - 0.004, CRANK.mainR],
        [CASE.zRear - 0.004, 0.019],
        [CRANK.rearEnd, 0.019],
        [CRANK.rearEnd, 0],
      ],
      32,
    ).rotateY(-Math.PI / 2),
  );
  // front main journal, nose and propeller flange; hollow, because oil for the propeller passes through it
  parts.push(
    latheX(
      [
        [zFrontWeb - 0.001, 0.012],
        [zFrontWeb - 0.001, CRANK.mainR],
        [0.262, CRANK.mainR],
        [0.268, 0.034],
        [0.288, 0.034],
        [0.292, CRANK.flangeR],
        [CRANK.flangeZ + 0.006, CRANK.flangeR],
        [CRANK.flangeZ + 0.006, 0.012],
      ],
      40,
    ).rotateY(-Math.PI / 2),
  );
  // flange bushings for the propeller bolts
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    parts.push(placed(cylinder(0.007, 0.022, 'z', 10), [0.052 * Math.cos(a), 0.052 * Math.sin(a), CRANK.flangeZ + 0.002]));
  }
  return merge(parts);
}

export const ROD_GEOM = { bigR: 0.0375, smallR: 0.0195, thickness: 0.024 };

/** Connecting rod along +X: big end at the origin, small end at x = ROD. */
export function rodGeometry(): THREE.BufferGeometry {
  const { bigR, smallR, thickness } = ROD_GEOM;
  const s = new THREE.Shape();
  // outline: big-end ring, tapering I-beam shank, small-end ring
  const a0 = 0.42; // half-angle where the shank leaves the big end
  const a1 = 0.75;
  s.moveTo(bigR * Math.cos(a0), -bigR * Math.sin(a0));
  s.lineTo(ROD - smallR * Math.cos(a1), -smallR * Math.sin(a1));
  s.absarc(ROD, 0, smallR, Math.PI + a1, Math.PI - a1, false);
  s.lineTo(bigR * Math.cos(a0), bigR * Math.sin(a0));
  s.absarc(0, 0, bigR, a0, Math.PI * 2 - a0, false);
  s.holes.push(circleHole(0, 0, 0.0272));
  s.holes.push(circleHole(ROD, 0, 0.0127));
  const body = extrude(s, thickness, 0.002, 20).translate(0, 0, -thickness / 2);
  const parts = [body];
  // cap bolts either side of the big end
  for (const sy of [1, -1]) {
    parts.push(placed(cylinder(0.0048, 0.07, 'x', 8), [0.0, sy * 0.0335, 0]));
    parts.push(placed(cylinder(0.0075, 0.007, 'x', 6), [-0.036, sy * 0.0335, 0]));
  }
  return merge(parts);
}

/** Cam lift (m) at a cam-lobe angle measured from the nose of the lobe, rad. */
function lobeLift(v: ValveSpec, angleFromNose: number): number {
  // the lobe turns at half crank speed
  const centre = (v.open + v.close) / 2;
  const cycle = centre + (angleFromNose / DEG) * 2;
  return valveLift(v, ((cycle % 720) + 720) % 720) / ROCKER_RATIO;
}

export const CAM = { baseR: 0.0165, shaftR: 0.011, lobeW: 0.016, gearZ: CASE.gearZ, front: 0.162 };

function lobeGeometry(v: ValveSpec): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const n = 72;
  for (let i = 0; i <= n; i++) {
    // angle measured in the direction of rotation; the nose is at angle zero
    const a = (i / n) * Math.PI * 2 - Math.PI;
    const r = CAM.baseR + lobeLift(v, -a);
    const x = r * Math.cos(a);
    const y = r * Math.sin(a);
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  return extrude(s, CAM.lobeW, 0.001, 4).translate(0, 0, -CAM.lobeW / 2);
}

export interface LobeSpec {
  cyl: number;
  valve: 'intake' | 'exhaust';
  /** position of the lobe along the camshaft */
  z: number;
  /** direction the tappet lies in, as seen from the cam: 0 for the left bank, pi for the right */
  tappetDir: number;
}

export function lobeSpecs(): LobeSpec[] {
  const out: LobeSpec[] = [];
  for (let i = 0; i < 4; i++) {
    for (const valve of ['intake', 'exhaust'] as const) {
      const v = valve === 'intake' ? INTAKE : EXHAUST;
      out.push({ cyl: i, valve, z: CYL_Z[i] + SIDE[i] * Math.sign(v.z) * CYL.pushrodZ, tappetDir: SIDE[i] > 0 ? 0 : Math.PI });
    }
  }
  return out;
}

/** Rotation of the camshaft for a given crank angle (rad). It turns at half speed, driven through an idler. */
export function camAngle(crank: number): number {
  return crank / 2;
}

/**
 * Camshaft at crank angle zero. Eight lobes, one per valve, each turned so its
 * nose reaches the tappet when that valve should be fully open.
 */
export function camshaftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(rodBetween(v3(0, 0, CAM.gearZ - 0.012), v3(0, 0, CAM.front), CAM.shaftR, 20));
  // journals
  for (const z of [0, CASE.zRear + 0.008, CAM.front - 0.012]) parts.push(placed(cylinder(0.017, 0.022, 'z', 24), [0, 0, z]));
  for (const spec of lobeSpecs()) {
    const v = spec.valve === 'intake' ? INTAKE : EXHAUST;
    const peak = FIRE_ANGLE[spec.cyl] + (v.open + v.close) / 2; // crank degrees at full lift
    const noseAtZero = spec.tappetDir - camAngle(peak * DEG);
    parts.push(lobeGeometry(v).rotateZ(noseAtZero).translate(0, 0, spec.z));
  }
  return merge(parts).translate(0, CAM_Y, 0);
}

/** Lift of a tappet (m) for a crank angle in rad. */
export function tappetLift(spec: LobeSpec, crank: number): number {
  const v = spec.valve === 'intake' ? INTAKE : EXHAUST;
  let a = crank / DEG - FIRE_ANGLE[spec.cyl];
  a = ((a % 720) + 720) % 720;
  return valveLift(v, a) / ROCKER_RATIO;
}

export const TAPPET = { length: 0.04, radius: 0.0115 };

/** Hydraulic tappet along +X, with its cam face at x = 0. */
export function tappetGeometry(): THREE.BufferGeometry {
  return latheX(
    [
      [0, 0],
      [0, 0.0135],
      [0.004, 0.0135],
      [0.006, TAPPET.radius],
      [TAPPET.length, TAPPET.radius],
      [TAPPET.length, 0.006],
      [TAPPET.length - 0.006, 0.004],
      [TAPPET.length - 0.006, 0],
    ],
    20,
  );
}

/** Hollow push rod between two points; oil travels up the middle to the rockers. */
export function pushRodGeometry(length: number): THREE.BufferGeometry {
  return latheX(
    [
      [0, 0],
      [0.002, 0.0042],
      [0.008, 0.0048],
      [length - 0.008, 0.0048],
      [length - 0.002, 0.0042],
      [length, 0],
    ],
    12,
  );
}

// ── timing gears, on the rear of the engine ──

export interface GearSpec {
  id: string;
  teeth: number;
  radius: number;
  x: number;
  y: number;
  /** id of the gear that drives this one; undefined for the crank gear */
  drivenBy?: string;
}

const IDLER = { x: 0.04479, y: 0.03993 };
/**
 * The idler of the right magneto sits lower, on the other side of the line from the crank to that
 * magneto: it meshes with both of them and stands clear of the cam gear, which the left idler
 * alone drives. Meshing with the cam gear as well, it would close a ring of gears whose teeth do
 * not come out even.
 */
const IDLER_R = { x: -0.05198, y: 0.02998 };
export const GEARS: GearSpec[] = [
  { id: 'crank', teeth: 20, radius: 0.03, x: 0, y: 0 },
  { id: 'idlerL', teeth: 20, radius: 0.03, x: IDLER.x, y: IDLER.y, drivenBy: 'crank' },
  { id: 'idlerR', teeth: 20, radius: 0.03, x: IDLER_R.x, y: IDLER_R.y, drivenBy: 'crank' },
  { id: 'cam', teeth: 40, radius: 0.06, x: 0, y: CAM_Y, drivenBy: 'idlerL' },
  { id: 'magL', teeth: 20, radius: 0.03, x: IDLER.x + 0.052, y: IDLER.y + 0.03, drivenBy: 'idlerL' },
  { id: 'magR', teeth: 20, radius: 0.03, x: -IDLER.x - 0.052, y: IDLER.y + 0.03, drivenBy: 'idlerR' },
  { id: 'pump', teeth: 12, radius: 0.018, x: 0, y: -0.048, drivenBy: 'crank' },
  { id: 'pumpIdler', teeth: 12, radius: 0.018, x: 0.036, y: -0.048, drivenBy: 'pump' },
];

export function gearGeometry(spec: GearSpec): THREE.BufferGeometry {
  const bore = spec.radius * 0.3;
  const g = gear(spec.teeth, spec.radius, 0.012, bore);
  // hub collars either side, so the gear does not look like a washer
  const collar = (z0: number, z1: number) =>
    latheX(
      [
        [z0, bore],
        [z1, bore],
        [z1, spec.radius * 0.48],
        [z0, spec.radius * 0.48],
      ],
      20,
    ).rotateY(-Math.PI / 2);
  return merge([g, collar(0.006, 0.01), collar(-0.01, -0.006)]);
}

/** Large ring gear behind the propeller: the starter drives the engine through it. */
export const RING_GEAR = { z: 0.2835, radius: 0.165, teeth: 108 };
export function ringGearGeometry(): THREE.BufferGeometry {
  const g = gear(RING_GEAR.teeth, RING_GEAR.radius, 0.011, 0.15);
  // support disc with spokes and the pulley groove for the alternator belt
  const disc = new THREE.Shape();
  disc.absarc(0, 0, 0.152, 0, Math.PI * 2, false);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    disc.holes.push(circleHole(0.1 * Math.cos(a), 0.1 * Math.sin(a), 0.028));
  }
  disc.holes.push(circleHole(0, 0, 0.034));
  const plate = extrude(disc, 0.006, 0, 24).translate(0, 0, -0.003);
  const pulley = latheX(
    [
      [-0.016, 0.13],
      [-0.016, 0.146],
      [-0.012, 0.14],
      [-0.008, 0.146],
      [-0.004, 0.146],
      [-0.004, 0.13],
    ],
    64,
  ).rotateY(-Math.PI / 2);
  return merge([g, plate, pulley]);
}
