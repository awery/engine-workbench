import * as THREE from 'three';
import { v3 } from '../../../core/geom';
import { DEG } from '../../../core/mathx';
import { BORE, CRANK_R, CYL_Z, FIRE_ANGLE, PORT_TOP, ROD, STROKE } from '../params';

/**
 * Where everything is. All lengths here and in the rest of the model are true
 * metres, measured from the crankshaft's axis; the whole model is then drawn
 * at `SCALE`, so that an engine as tall as a three-storey house fits on the
 * same bench as the others.
 *
 * +Y is up, +Z forward (cylinder 1), +X the camshaft side, -X the exhaust side.
 */

export const SCALE = 0.15;

export const RB = BORE / 2;

/** Heights. */
export const Y = {
  /** the bench's floor: just under the tips of the propeller */
  floor: -2.95,
  /** the ship's tank top: the engine room floor, on which the bedplate stands */
  tankTop: -1.65,
  bedTop: 0.4,
  /** top of the frame box, underside of the cylinder frame */
  boxTop: 4.0,
  blockTop: 5.45,
  /** the piston crown at top dead centre */
  tdc: 6.6,
  /** underside of the cylinder cover, top of the liner */
  face: 6.615,
  coverTop: 7.05,
};

/** Stations along the engine, from forward to aft. */
export const Z = { fore: 2.66, aft: -2.66, chain: -2.92, caseAft: -3.18, thrust: -3.5, wheel: -4.05, stern: -5.55, prop: -6.6 };

/** Height of the crosshead pin at top dead centre, and the length of the piston rod from there to the crown. */
export const PIN_TDC = CRANK_R + ROD;
export const PISTON_ROD = Y.tdc - PIN_TDC;

// ───────────────────────────── running gear ─────────────────────────────

export const MAIN = { r: 0.3, shell: 0.336, half: 0.1 };
/** the seven main bearings: one between each pair of cranks and one at each end */
export const MAIN_Z: number[] = [CYL_Z[0] + 0.44, ...CYL_Z.map((z) => z - 0.44)];
export const PIN = { r: 0.3, length: 0.26 };
export const WEB = { thick: 0.17, rMain: 0.5, rPin: 0.42 };
export const BIG_END = { r: 0.42, width: 0.24 };
export const CROSSHEAD = { pinR: 0.17, pinHalf: 0.395, shoeX: 0.31, shoeHalf: 0.26, shoeZ0: 0.28, shoeZ1: 0.395, blockX: 0.2, blockZ: 0.1, blockTop: 0.3, foot: 0.36, eyeR: 0.27, eyeZ0: 0.115, eyeZ1: 0.255 };
export const GUIDE = { x0: 0.3103, x1: 0.43, z0: 0.27, z1: 0.3997, y0: 0.75, y1: 3.78 };
export const PISTON = { height: 0.42, dish: 0.03, rodR: 0.1, flangeR: 0.17 };

const FIRE_RAD = FIRE_ANGLE.map((a) => a * DEG);
/** Angle of a cylinder's crank past its top dead centre for a crankshaft angle, rad. */
export const crankAngle = (theta: number, cyl: number): number => theta - FIRE_RAD[cyl];
/** Where a crank pin is, for its angle past top dead centre. Ahead, the pin goes over the top toward the camshaft side. */
export const pinAt = (a: number): [number, number] => [CRANK_R * Math.sin(a), CRANK_R * Math.cos(a)];
/** Height of the crosshead pin for the same angle. */
export const crossheadAt = (a: number): number => {
  const s = CRANK_R * Math.sin(a);
  return CRANK_R * Math.cos(a) + Math.sqrt(ROD * ROD - s * s);
};
/** Direction on the crankshaft of a cylinder's crank pin at crankshaft angle zero, rad from +X. */
export const pinPhase = (cyl: number): number => Math.PI / 2 + FIRE_RAD[cyl];

// ───────────────────────────── structure ─────────────────────────────

export const BED = { half: 1.78, inner: 1.65, floorTop: -1.52, z0: -3.9, z1: 2.9, girder: 0.2 };
/** the frame box: corners of the outside of one wall going up, and its thickness */
export const BOX = {
  outer: [
    [1.78, Y.bedTop],
    [1.78, 0.52],
    [1.6, 0.52],
    [0.8, 2.9],
    [0.8, Y.boxTop],
  ] as [number, number][],
  wall: 0.07,
  z0: Z.aft,
  z1: 2.8,
  end: 0.06,
};
/** the cylinder frame: one casting for all six, with the scavenge space round the foot of each liner */
export const BLOCK = { half: 0.8, inner: 0.7, floor: 4.1, roof: 5.33, bay: 0.38, door: { y0: 4.45, y1: 5.05, half: 0.25 } };
export const STUFFING = { y0: 3.84, y1: 4.16, r: 0.17, flangeR: 0.24 };
export const LINER = { y0: 4.35, r: 0.31, collarR: 0.4, collarTop: 5.62, upperR: 0.335, topR: 0.36, topFrom: 6.36 };
/** the ring of scavenge ports: uncovered by the piston crown over the last of its stroke */
export const PORTS = { count: 16, y0: Y.tdc - STROKE, y1: Y.tdc - PORT_TOP, width: 0.058 };
export const JACKET = { y0: 5.6203, y1: 6.3597, r: 0.44, rIn: 0.42, lid: 0.03 };
export const COVER = { r: 0.56, seatY: 6.755, seatR: 0.125, domeR: 0.15, throatR: 0.16, throatY: 6.79, studR: 0.5, studs: 8 };
/** the exhaust valve: where the underside of its head is when shut */
export const VALVE = { y: 6.71, discR: 0.135, stemR: 0.035, pistonY: 1.44, top: 1.62, ram: 1.72 };
export const HOUSING = { top: 8.0, flangeR: 0.3, flangeTop: 7.11, r: 0.27, chamberR: 0.215, roof: 7.7, guideR: 0.06, guideY: 7.3, portY: 7.5, portR: 0.15 };
export const ACTUATOR = { y0: 8.0003, airTop: 8.36, r: 0.17, boreR: 0.13, oilTop: 8.56, oilR: 0.09, oilBore: 0.045, cap: 8.6 };
/** the fuel valves lean in through the cover from outside the exhaust valve housing, one on each side */
export const FUEL_VALVE = { tipR: 0.2, tipY: 6.692, topR: 0.44, topY: 7.17, r: 0.034 };
export const START_VALVE = { tipR: 0.21, tipY: 6.7, topR: 0.43, topY: 7.2, r: 0.04 };

// ───────────────────────────── camshaft side ─────────────────────────────

export const CAM = { x: 1.1, y: 4.42, r: 0.1, baseR: 0.19, fuelLift: 0.06, exhaustLift: 0.05, rollerR: 0.07, width: 0.1 };
export const CAM_BOX = { x0: 0.8003, x1: 1.45, y0: 4.05, y1: 4.85, wall: 0.04, z0: Z.aft + 0.0003, z1: Z.fore };
export const FUEL_PUMP = { dz: 0.17, r: 0.1, y1: 5.6, topR: 0.115, top: 5.72, guideR: 0.075 };
export const EXH_PUMP = { dz: -0.19, r: 0.09, top: 5.3, guideR: 0.075 };
/** the shaft that turns every fuel pump's plunger at once */
export const RACK = { x: 1.3, y: 5.12, r: 0.025, lever: 0.11, travel: 0.9 };
export const FUEL_MAIN = { x: 1.36, y: 4.93, r: 0.035 };
export const DISTRIBUTOR = { z0: Z.fore + 0.0003, z1: Z.fore + 0.3, r: 0.24 };
export const AIR_MAIN = { x: 0.92, y: 6.3, r: 0.045 };

/** Distance between the wheels of the chain drive, and the unit vectors along and across it. */
export const CHAIN_SPAN = Math.hypot(CAM.x, CAM.y);
/** Both wheels have the same number of teeth; their radius is the one that lets a whole number of links go round the two of them. */
export const CHAIN = { teeth: 24, links: 87, width: 0.11, r: CHAIN_SPAN / (Math.PI * (87 / 24 - 1)) };
export const CHAIN_LENGTH = 2 * CHAIN_SPAN + 2 * Math.PI * CHAIN.r;
export const CHAIN_PITCH = CHAIN_LENGTH / CHAIN.links;
const CX = CAM.x / CHAIN_SPAN;
const CY = CAM.y / CHAIN_SPAN;
/**
 * A point of the chain and the direction it is travelling in when running
 * ahead: up from the crankshaft on the exhaust side, over the camshaft wheel,
 * down on the other side and back under the crankshaft wheel.
 */
export function chainAt(s: number, out: { x: number; y: number; angle: number }): void {
  const r = CHAIN.r;
  const D = CHAIN_SPAN;
  const arc = Math.PI * r;
  s = ((s % CHAIN_LENGTH) + CHAIN_LENGTH) % CHAIN_LENGTH;
  // across the line of centres, toward the camshaft side
  const nx = CY;
  const ny = -CX;
  if (s < D) {
    out.x = -r * nx + CX * s;
    out.y = -r * ny + CY * s;
    out.angle = Math.atan2(CY, CX);
  } else if (s < D + arc) {
    const phi = Math.atan2(-ny, -nx) - (s - D) / r;
    out.x = CAM.x + r * Math.cos(phi);
    out.y = CAM.y + r * Math.sin(phi);
    out.angle = phi - Math.PI / 2;
  } else if (s < 2 * D + arc) {
    const t = s - D - arc;
    out.x = CAM.x + r * nx - CX * t;
    out.y = CAM.y + r * ny - CY * t;
    out.angle = Math.atan2(-CY, -CX);
  } else {
    const phi = Math.atan2(ny, nx) - (s - 2 * D - arc) / r;
    out.x = r * Math.cos(phi);
    out.y = r * Math.sin(phi);
    out.angle = phi - Math.PI / 2;
  }
}

/** How a chain wheel must be keyed to its shaft for its teeth to fall between the rollers of the chain. */
export function chainWheelPhase(wheel: 'crank' | 'cam'): number {
  const step = (2 * Math.PI) / CHAIN.teeth;
  const along = wheel === 'crank' ? 2 * CHAIN_SPAN + Math.PI * CHAIN.r : CHAIN_SPAN;
  const start = wheel === 'crank' ? Math.atan2(-CX, CY) : Math.atan2(CX, -CY);
  return start + along / CHAIN.r - step / 2;
}

// ───────────────────────────── air and exhaust ─────────────────────────────

/** the scavenge air receiver: a drum the length of the engine, low on the exhaust side */
export const SCAV = { x: -1.65, y: 4.75, r: 0.55, wall: 0.02, z0: -3.6497, z1: 2.5 };
/** the exhaust receiver, above it */
export const EXH = { x: -1.65, y: 7.7, r: 0.48, wall: 0.025, z0: -2.5, z1: 2.45 };
/**
 * The turbocharger is the locomotive's, half as big again and turned to face
 * aft: `at` takes a station along that one's axis to where it is here.
 */
export const TURBO = { x: EXH.x, y: EXH.y, inlet: -2.85, k: 1.5, from: 1.36 };
export const turboZ = (station: number): number => TURBO.inlet - TURBO.k * (station - TURBO.from);
/** the air cooler, and under it the space the auxiliary blowers draw from */
export const COOLER = { x0: -2.15, x1: -1.15, y0: 4.15, y1: 7.05, z0: -4.4, z1: -3.65, wall: 0.03, core: [5.75, 6.9] as [number, number], neckR: 0.15 };
export const BLOWER = { dx: 0.26, r: 0.22, z: -3.25, motorR: 0.16, motor: [-4.95, -4.4003] as [number, number] };
export const UPTAKE = { top: 10.0 };

// ───────────────────────────── shafting and propeller ─────────────────────────────

export const THRUST = { collarR: 0.62, collar: 0.14, r: 0.8, half: 0.3 };
export const WHEEL = { r: 1.2, teeth: 96, width: 0.16 };
export const TURNING_GEAR = { teeth: 10, angle: 0.2, rest: -4.33, bodyR: 0.2 };
export const SHAFT = { r: 0.2, flangeR: 0.36 };
export const PROP = { r: 2.8, hubR: 0.5, hubHalf: 0.5, blades: 4 };
export const turningPinionAt = (): THREE.Vector3 => {
  const d = WHEEL.r + (WHEEL.r * TURNING_GEAR.teeth) / WHEEL.teeth;
  return v3(d * Math.cos(TURNING_GEAR.angle), d * Math.sin(TURNING_GEAR.angle), 0);
};

// ───────────────────────────── the engine room round it ─────────────────────────────

/** the piece of the ship's double bottom the engine and its pumps stand on */
export const TANK_TOP = { x0: -3.1, x1: 3.9, z0: -5.28, z1: 3.3 };
export const GALLERY = { y: 3.3, x0: 0.86, x1: 2.2, z0: -2.6, z1: 2.6, rail: 1.05 };
export const BOTTLE = { x: 3.15, z: [2.45, 1.25], r: 0.5, height: 3.2 };
export const COMPRESSOR = { x: 3.15, z: 0.2 };
export const AIR_VALVE = v3(1.75, 2.75, 2.95);
export const OIL_PUMP = { x: 2.55, z: -0.75 };
export const OIL_FILTER = { x: 2.55, z: -1.6 };
export const OIL_COOLER = { x: 3.25, y: -0.9, r: 0.3, z0: -2.5, z1: -0.6 };
export const OIL_MAIN = { x: 1.9, y: 0.12, r: 0.06 };
export const FUEL_UNIT = { x: 2.7, z: -3.5 };
export const WATER_PUMP = { x: -2.45, z: 1.6 };
export const WATER_COOLER = { x: -2.45, z: 0.3 };
export const PREHEATER = { x: -2.45, y: -0.95, z0: 2.25, z1: 3.0, r: 0.2 };
export const WATER_IN = { x: -0.98, y: 5.62, r: 0.06 };
export const WATER_OUT = { x: -0.62, y: 7.2, r: 0.055 };
export const FIGURES = [
  { at: v3(1.65, GALLERY.y + 0.04, 0.9), turn: -Math.PI / 2 },
  { at: v3(2.15, Y.tankTop, -4.65), turn: -Math.PI / 2 },
];

/** A point given across and up the engine at a cylinder's position along it. */
export const atCyl = (cyl: number, x: number, y: number, dz = 0): THREE.Vector3 => v3(x, y, CYL_Z[cyl] + dz);
