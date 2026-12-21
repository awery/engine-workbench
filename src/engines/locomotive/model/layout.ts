import * as THREE from 'three';
import { v3 } from '../../../core/geom';
import { BANK, BANK_ANGLE, BANK_AXIS, BORE, CYL_Z, DECK, EXHAUST, FIRE_ANGLE, INTAKE, PIN_Z, type ValveSpec } from '../params';
import { DEG } from '../../../core/mathx';

/**
 * Where everything is. All lengths here and in the rest of the model are true
 * metres; the whole model is then drawn at `SCALE`, so that an engine as long
 * as a van fits on the same bench as the others.
 *
 * Each cylinder has a frame of its own: +X up the cylinder axis from the
 * crankshaft, +Y toward the middle of the V (inboard), Z along the engine.
 * For the A bank that Z is the engine's; for the B bank it points the other
 * way, so that both banks can be built from the same parts with their ports
 * facing the V.
 */

export const SCALE = 0.3;

export const RB = BORE / 2;
const SB = Math.sin(BANK_ANGLE);
const CB = Math.cos(BANK_ANGLE);
/** axis of each bank (toward the heads) and the inboard direction across it, in the engine's frame */
export const AXIS = [v3(SB, CB, 0), v3(-SB, CB, 0)];
export const INBOARD = [v3(-CB, SB, 0), v3(CB, SB, 0)];
export const ZSIGN = [1, -1];

export function bankMatrix(bank: number, z = 0): THREE.Matrix4 {
  const m = new THREE.Matrix4().makeBasis(AXIS[bank], INBOARD[bank], v3(0, 0, ZSIGN[bank]));
  m.setPosition(0, 0, z);
  return m;
}

export function bankQuaternion(bank: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromRotationMatrix(bankMatrix(bank));
}

/** A point given in a bank's frame (x up the cylinders, y inboard) at engine position z. */
export function bankPoint(bank: number, x: number, y: number, z = 0): THREE.Vector3 {
  const a = AXIS[bank];
  const n = INBOARD[bank];
  return v3(a.x * x + n.x * y, a.y * x + n.y * y, z);
}

/** A point in a cylinder's own frame, in the engine's. */
export function cylToEngine(cyl: number, p: THREE.Vector3): THREE.Vector3 {
  const b = BANK[cyl];
  return bankPoint(b, p.x, p.y, CYL_Z[cyl] + ZSIGN[b] * p.z);
}

/** A geometry built in a cylinder's frame, moved to where that cylinder is. */
export function inCylinder(g: THREE.BufferGeometry, cyl: number): THREE.BufferGeometry {
  return g.clone().applyMatrix4(bankMatrix(BANK[cyl], CYL_Z[cyl]));
}

// ───────────────────────────── the cylinder, in its own frame ─────────────────────────────

/** the head's flat underside: the piston stops just short of it */
export const HEAD_FACE = DECK + 0.004;
export const LINER = { r: RB + 0.016, x0: 0.4, x1: HEAD_FACE, lip: RB + 0.0233 };
export const JACKET = { rIn: RB + 0.0235, r: 0.15, x0: 0.56, x1: HEAD_FACE, collarR: 0.178, collarH: 0.025 };
export const HEAD = { x0: HEAD_FACE, x1: HEAD_FACE + 0.2, half: 0.18 };
export const COVER = { x1: HEAD.x1 + 0.2, yOut: -0.262, yIn: 0.18, half: 0.172, wall: 0.012 };

/** the two valves of a pair stand at y = +/-dy; the intake pair at z = +dz, the exhaust pair at z = -dz */
export const VALVE = { dy: 0.055, dz: 0.055, stem: 0.008, length: 0.29, springLength: 0.0725, pocket: 0.008 };
export const valveZ = (spec: ValveSpec): number => (spec === INTAKE ? VALVE.dz : -VALVE.dz);
/** where the ports leave the head on its inboard face */
export const PORT = { intakeX: HEAD_FACE + 0.075, exhaustX: HEAD_FACE + 0.135, rIntake: 0.031, rExhaust: 0.029 };

export const BRIDGE = { thick: 0.02, x: HEAD_FACE + VALVE.length };
export const ROCKER = { pivotX: BRIDGE.x + BRIDGE.thick + 0.018, pivotY: -0.1, armValve: 0.1, armRod: 0.115, pad: 0.018, cup: 0.02 };
export const ROCKER_RATIO = ROCKER.armRod / ROCKER.armValve;

/** the camshaft of a bank, in the bank's frame; the push rods stand straight above it */
export const CAM = { x: 0.52, y: -0.215, baseR: 0.037, rollerR: 0.016, shaftR: 0.03, journalR: 0.043, lobeW: 0.03 };
export const CAM_AT = [bankPoint(0, CAM.x, CAM.y), bankPoint(1, CAM.x, CAM.y)];
/** the plunger of the injection pump rises on a lobe of its own, between the two valve lobes */
export const PUMP_CAM: ValveSpec = { open: 655, close: 785, lift: 0.011, dia: 0, count: 1 };
export const LIFTER = { height: 0.05, seat: 0.042 };
export const PUMP = { y: CAM.y, x0: 0.7, x1: 0.865, r: 0.032, top: 0.888 };
/** the control shaft that turns every pump's plunger at once */
export const RACK = { x: 0.82, y: -0.3, r: 0.011, lever: 0.05, travel: 0.75 };
export const FUEL_HEADER = { x: 0.725, y: -0.335, r: 0.012 };
export const WATER_IN = { x: 0.765, y: -0.4, r: 0.032 };
export const WATER_OUT = { x: 1.06, y: -0.315, r: 0.03 };
export const INJECTOR = { tip: HEAD_FACE - 0.004, top: HEAD.x1 + 0.055, r: 0.0175 };

/** Cycle angle at which a cam's lobe points straight at its follower. */
export const lobePeak = (spec: ValveSpec): number => (spec.open + spec.close) / 2;
/** Direction of a lobe on its camshaft at crank angle zero, rad from +X about +Z. */
export function lobeAngle(cyl: number, spec: ValveSpec): number {
  return BANK_AXIS[BANK[cyl]] + ((FIRE_ANGLE[cyl] + lobePeak(spec)) / 2) * DEG;
}
/** The camshafts turn the way the crankshaft does, at half its speed. */
export const camAngle = (crank: number): number => -crank / 2;

// ───────────────────────────── the frame, in the engine's frame ─────────────────────────────

export const FRAME = {
  /** the top decks, in a bank's frame */
  deck0: 0.655,
  deck1: 0.7,
  yOut: -0.31,
  yIn: 0.2,
  wall: 0.025,
  half: 1.31,
  base: -0.4,
  wallX: 0.44,
  innerX: 0.4,
  flangeX: 0.52,
  flangeTop: -0.34,
  bulkhead: 0.036,
};
/** the seven main bearings: one between each pair of crank pins and one at each end */
export const MAIN_Z: number[] = [PIN_Z[0] + 0.21, ...PIN_Z.map((z) => z - 0.21)];
export const MAIN = { r: 0.105, shell: 0.118, length: 0.14 };
export const PIN = { r: 0.082, length: 0.156 };
export const PAN = { half: 0.45, wall: 0.02, floor: -0.78, z0: -1.44, z1: 1.41 };
export const OIL_POOL = { floor: PAN.floor + PAN.wall, fullHeight: 0.3 };

/** the gears at the drive end that turn the two camshafts */
const MODULE = Math.hypot(CAM.x, CAM.y) / 65;
export const GEARS = {
  z: -(FRAME.half + 0.065),
  width: 0.07,
  crank: { teeth: 30, r: MODULE * 15 },
  idler: { teeth: 20, r: MODULE * 10 },
  cam: { teeth: 60, r: MODULE * 30 },
};
/** centre of the idler between the crankshaft and the camshaft of a bank */
export function idlerAt(bank: number): THREE.Vector3 {
  const d = CAM_AT[bank].clone().normalize();
  return d.multiplyScalar(GEARS.crank.r + GEARS.idler.r);
}
export const GEAR_CASE = { z0: -(FRAME.half + 0.13), z1: -FRAME.half, wall: 0.02 };
export const FLYWHEEL = { z: -1.5, r: 0.52, ringR: 0.56, teeth: 140, width: 0.05 };
export const STARTER = { teeth: 11, r: (0.56 * 11) / 140, angle: -12 * DEG, bodyR: 0.085, z0: -1.43, z1: -1.03, rest: -1.44, engaged: FLYWHEEL.z };
export const starterAt = (side: number): THREE.Vector3 => {
  const d = FLYWHEEL.ringR + STARTER.r;
  return v3(side * d * Math.cos(STARTER.angle), d * Math.sin(STARTER.angle), 0);
};

// ───────────────────────────── air and exhaust ─────────────────────────────

export const AIR_MANIFOLD = { y: 0.87, r: 0.085, wall: 0.008, z0: -1.22, z1: 1.42 };
export const EXH_MANIFOLD = { y: 1.32, r: 0.11, wall: 0.011, z0: -1.2, z1: 1.36 };
export const TURBO = {
  y: EXH_MANIFOLD.y,
  inlet: 1.36,
  nozzle: 1.525,
  turbine: 1.58,
  turbineR: 0.195,
  collector: [1.63, 1.89] as [number, number],
  casingR: 0.3,
  bearing: [1.91, 2.07] as [number, number],
  impeller: [2.1, 2.25] as [number, number],
  impellerR: 0.21,
  voluteR: 0.34,
  volute: [2.07, 2.22] as [number, number],
  eye: 2.31,
  filter: [2.31, 2.6] as [number, number],
  filterR: 0.3,
  stackZ: 1.76,
  stackR: 0.125,
};
export const STACK = { pipeTop: 2.0, drumR: 0.3, drumTop: 2.55, top: 2.78 };
export const INTERCOOLER = { x: 0.31, y0: 0.56, y1: 0.975, z0: 1.42, z1: 2.27, wall: 0.012 };
export const FRONT_COVER = { z0: FRAME.half, z1: FRAME.half + 0.11 };

// ───────────────────────────── the rest of the plant ─────────────────────────────

export const FLOOR = -1.0;
/** Whatever stands on the floor begins this far above it, m: seen from inside through a cut, an underside level with the floor flickers. */
export const FLOOR_GAP = 0.003;
export const RAIL = { x: 0.56, w: 0.2, top: FRAME.base, z0: -2.95, z1: 1.56 };
export const ALTERNATOR = { z0: -2.55, z1: -1.62, r: 0.6, wall: 0.07, rotorR: 0.45, exciter: -2.86, box: { y: 0.66, w: 0.5, h: 0.16, d: 0.42, z: -2.1 } };
export const OIL_COOLER = { x: 0.67, y: -0.12, r: 0.11, z0: 0.1, z1: 1.2 };
export const OIL_FILTER = { x: 0.69, z: -0.32, r: 0.12, y0: -0.36, y1: 0.16 };
export const OIL_PUMP = { x: 0.22, y: -0.27, z0: FRONT_COVER.z1, z1: FRONT_COVER.z1 + 0.15 };
export const OIL_GALLERY = { x: 0.33, y: -0.3, r: 0.02 };
export const WATER_PUMP = { x: -0.3, y: -0.08, r: 0.13, z0: FRONT_COVER.z1, z1: FRONT_COVER.z1 + 0.14 };
export const GOVERNOR = { x: 0.43, y: 0.43, z: FRONT_COVER.z1 + 0.08, w: 0.15, h: 0.26, d: 0.16 };
export const THERMOSTAT = v3(-0.78, 0.94, 1.36);
export const RADIATOR = { x0: -2.5, x1: -1.42, z0: 0.3, z1: 2.5, core: 0.52, coreH: 0.14, top: 0.92, fanR: 0.43, fanY: 0.8 };
export const FAN_Z = [RADIATOR.z0 + 0.58, RADIATOR.z1 - 0.58];
export const LOAD_BANK = { x0: -2.4, x1: -1.45, z0: -2.7, z1: -1.3, y1: 0.75, fanR: 0.36 };
export const BATTERY = { x0: -2.1, x1: -1.45, z0: -1.0, z1: -0.1, y1: -0.42 };
export const TANK = { x0: 1.3, x1: 2.2, z0: -0.9, z1: 2.2, y1: -0.28, wall: 0.012 };
/** the fuel stands a hair above the tank's inside bottom, for the same reason */
const FUEL_FLOOR = FLOOR + FLOOR_GAP + 0.06 + TANK.wall + 0.002;
export const TANK_FUEL = { floor: FUEL_FLOOR, fullHeight: TANK.y1 - TANK.wall - 0.03 - FUEL_FLOOR };
export const TRANSFER_PUMP = v3(1.12, -0.72, -0.55);
export const FIGURE = v3(1.3, FLOOR, -2.25);

/** Valve head centres in the cylinder frame: both valves of a pair. */
export function valveSeats(spec: ValveSpec): THREE.Vector3[] {
  const z = valveZ(spec);
  return [v3(HEAD_FACE, -VALVE.dy, z), v3(HEAD_FACE, VALVE.dy, z)];
}

/** Centre line of a port from the valve throats to the inboard face of the head, in the cylinder frame: one line per valve. */
export function portLines(spec: ValveSpec): THREE.Vector3[][] {
  const z = valveZ(spec);
  const x0 = HEAD_FACE;
  const out = spec === INTAKE ? PORT.intakeX : PORT.exhaustX;
  const rise = out - x0;
  return [
    [v3(x0 - 0.012, -VALVE.dy, z), v3(x0 + 0.5 * rise, -VALVE.dy, z), v3(x0 + 0.95 * rise, -0.002, z), v3(out, 0.09, z), v3(out, HEAD.half + 0.02, z)],
    [v3(x0 - 0.012, VALVE.dy, z), v3(x0 + 0.45 * rise, VALVE.dy + 0.002, z), v3(x0 + 0.88 * rise, 0.105, z), v3(out, HEAD.half + 0.02, z)],
  ];
}

/** Where a port leaves the head, in the engine's frame. */
export function portMouth(cyl: number, spec: ValveSpec): THREE.Vector3 {
  return cylToEngine(cyl, v3(spec === INTAKE ? PORT.intakeX : PORT.exhaustX, HEAD.half, valveZ(spec)));
}

/** The branch from the air manifold to a cylinder's intake port. */
export function intakeBranch(cyl: number): THREE.Vector3[] {
  const b = BANK[cyl];
  const s = b === 0 ? 1 : -1;
  const m = portMouth(cyl, INTAKE);
  const inward = INBOARD[b];
  return [v3(s * 0.045, AIR_MANIFOLD.y + 0.055, m.z), v3(s * 0.125, m.y + 0.004, m.z), m.clone().addScaledVector(inward, 0.012), m.clone().addScaledVector(inward, -0.01)];
}

/** The elbow from a cylinder's exhaust port up to the manifold over the V. */
export function exhaustBranch(cyl: number): THREE.Vector3[] {
  const b = BANK[cyl];
  const s = b === 0 ? 1 : -1;
  const m = portMouth(cyl, EXHAUST);
  const inward = INBOARD[b];
  return [m.clone().addScaledVector(inward, -0.01), m.clone().addScaledVector(inward, 0.02), v3(s * 0.165, EXH_MANIFOLD.y - 0.17, m.z), v3(s * 0.07, EXH_MANIFOLD.y - 0.055, m.z)];
}
