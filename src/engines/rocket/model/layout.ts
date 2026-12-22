import * as THREE from 'three';
import { v3 } from '../../../core/geom';
import { DESIGN } from '../cycle';

/**
 * Where everything is on the rocket engine and its test stand, in metres.
 *
 * The engine hangs from the stand with its axis on the Y axis, firing down.
 * Y = 0 is the gimbal pivot; the viewer stands on the +Z side. The whole
 * installation is built at full size and shown scaled down by SCALE.
 */

export const SCALE = 0.34;
const TAU = Math.PI * 2;

export const R_THROAT = DESIGN.rThroat;
export const R_EXIT = R_THROAT * Math.sqrt(DESIGN.eps);
export const R_EXT = R_THROAT * Math.sqrt(DESIGN.epsExtension);

/** heights along the engine axis */
export const Y = {
  /** top of the thrust adapter on the gimbal */
  adapter: 0.2,
  /** the gimbal pivot */
  gimbal: 0,
  /** where the oxygen dome meets the injector */
  domeBase: -0.12,
  /** the injector face */
  injector: -0.2,
  /** end of the cylindrical part of the chamber */
  cylinderEnd: -0.5,
  throat: -0.78,
  /** length of the bell, from the throat */
  bell: 1.18,
  /** length of the vacuum extension */
  extension: 1.7,
  /** the stand's deck, the concrete pad and the flame deflector */
  deck: 0.62,
  floor: -6.4,
};
export const Y_EXIT = Y.throat - Y.bell;
export const Y_EXT_EXIT = Y_EXIT - Y.extension;

/** the chamber's inner radius in its cylindrical part */
export const R_CHAMBER = 0.23;

/** the regeneratively cooled wall, drawn some eight times thicker than it is so it can be seen */
export const WALL = {
  /** the copper hot wall, between the gas and the bottom of the cooling channels */
  hot: 0.007,
  /** depth of the channels, the height of the lands between them */
  channel: 0.012,
  /** the gap between the lands and the closeout, so that the two solids never share a face */
  gap: 0.0005,
  /** the nickel closeout over the lands */
  closeout: 0.006,
  /** channels round the circumference */
  count: 60,
  /** share of the pitch taken by a land */
  land: 0.42,
};
export const WALL_TOTAL = WALL.hot + WALL.channel + WALL.gap + WALL.closeout;

/** A quadratic Bézier from p0 to p2 whose control point lies where the end tangents meet. */
function bell(x0: number, r0: number, a0: number, x2: number, r2: number, a2: number, steps: number): [number, number][] {
  const t0 = Math.tan(a0);
  const t2 = Math.tan(a2);
  const x1 = (r2 - r0 - x2 * t2 + x0 * t0) / (t0 - t2);
  const r1 = r0 + (x1 - x0) * t0;
  const out: [number, number][] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push([u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * r0 + 2 * u * t * r1 + t * t * r2]);
  }
  return out;
}

/**
 * The gas-side contour of the thrust chamber, from the injector face to the
 * exit of the bell, as [y, r] pairs running down the axis: the cylinder, a
 * smooth convergence, a short arc through the throat, then a parabolic bell
 * that starts at 30° and leaves at 8°.
 */
export function chamberContour(): [number, number][] {
  const pts: [number, number][] = [];
  const conv = 22;
  pts.push([Y.injector, R_CHAMBER]);
  for (let i = 0; i <= 6; i++) pts.push([Y.injector + ((Y.cylinderEnd - Y.injector) * i) / 6, R_CHAMBER]);
  pts.shift();
  for (let i = 1; i <= conv; i++) {
    const t = i / conv;
    pts.push([Y.cylinderEnd + (Y.throat - Y.cylinderEnd) * t, R_THROAT + (R_CHAMBER - R_THROAT) * 0.5 * (1 + Math.cos(Math.PI * t))]);
  }
  // downstream of the throat: an arc of 0.382 throat radii up to the start angle of the bell
  const rc = 0.382 * R_THROAT;
  const a0 = (30 * Math.PI) / 180;
  for (let i = 1; i <= 5; i++) {
    const a = (a0 * i) / 5;
    pts.push([Y.throat - rc * Math.sin(a), R_THROAT + rc * (1 - Math.cos(a))]);
  }
  const x0 = rc * Math.sin(a0);
  const r0 = R_THROAT + rc * (1 - Math.cos(a0));
  for (const [x, r] of bell(x0, r0, a0, Y.bell, R_EXIT, (8 * Math.PI) / 180, 36)) pts.push([Y.throat - x, r]);
  return pts;
}

/** The gas-side contour of the bolted-on vacuum extension, from the bell exit down. */
export function extensionContour(): [number, number][] {
  const pts: [number, number][] = [[Y_EXIT, R_EXIT]];
  for (const [x, r] of bell(0, R_EXIT, (15 * Math.PI) / 180, Y.extension, R_EXT, (6 * Math.PI) / 180, 30)) pts.push([Y_EXIT - x, r]);
  return pts;
}

/** Radius of a contour given as [y, r] running down the axis, at height y; flat beyond either end. */
export function radiusAt(contour: [number, number][], y: number): number {
  if (y >= contour[0][0]) return contour[0][1];
  for (let i = 1; i < contour.length; i++) {
    if (y >= contour[i][0]) {
      const [y0, r0] = contour[i - 1];
      const [y1, r1] = contour[i];
      return y0 === y1 ? r1 : r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
    }
  }
  return contour[contour.length - 1][1];
}

/** The oxygen dome over the injector: a shallow cap. */
export const DOME = { r: R_CHAMBER + WALL_TOTAL + 0.012, top: -0.005, wall: 0.012 };
/** the injector plate, between the dome and the chamber */
export const INJECTOR = { top: Y.domeBase, face: Y.injector, rings: 7, baffles: 6, baffleDepth: 0.06 };

/** the turbopump: a vertical shaft beside the chamber; oxygen pump on top, fuel pump, then the turbine */
export const TP = {
  x: 0.68,
  z: 0,
  shaftTop: 0.3,
  shaftBottom: -0.46,
  /** heights of the impellers and the turbine disc */
  loxImpeller: 0.175,
  fuelImpeller: -0.065,
  turbine: -0.335,
  nozzles: -0.295,
  /** volutes: ring radius and the radius of their passage */
  loxVolute: { r: 0.2, tube: 0.055 },
  fuelVolute: { r: 0.18, tube: 0.048 },
  turbineManifold: { r: 0.215, tube: 0.042 },
  inletTop: 0.4,
  rotorBlades: 41,
};

/** the gas generator, beside the turbine, and its exhaust duct down past the nozzle */
export const GG = {
  x0: TP.x + 0.24,
  x1: TP.x + 0.6,
  y: -0.295,
  r: 0.065,
  duct: { r: 0.085, x: TP.x + 0.06, bottom: -1.62 },
};

/** the main valves, the igniter cartridges and the chill-down bleed */
export const MOV = v3(0.34, 0.16, 0.0);
export const MFV = v3(0.36, -0.22, -0.3);
export const CHILL = v3(TP.x - 0.18, TP.loxImpeller + 0.02, 0.22);
/** the fuel enters the cooling channels through a manifold round the bell, near the exit */
export const FUEL_INLET_Y = Y_EXIT + 0.12;
/** the fuel downcomer runs down the back of the bell, on this bearing from +X toward -Z */
export const DOWNCOMER_ANGLE = 0.62;

/** the vertical test stand */
export const STAND = {
  /** the four columns */
  columns: [v3(-1.9, 0, -1.5), v3(1.9, 0, -1.5), v3(-1.9, 0, 1.5), v3(1.9, 0, 1.5)],
  column: 0.16,
  /** main beams along X, at these Z, under the deck */
  beamZ: 0.75,
  beam: { h: 0.22, w: 0.18 },
  deckThickness: 0.06,
  top: Y.deck + 0.4,
  /** run tanks standing on the deck, behind the engine */
  loxTank: { x: -1.1, z: -1.25, r: 1.15, h: 6.3 },
  fuelTank: { x: 1.25, z: -1.25, r: 0.95, h: 5.57 },
  /** helium bottles on the pad, left of the stand */
  helium: { x: -3.0, z: 0.6, r: 0.2, h: 1.9, count: 6 },
};

/** the flame deflector: a curved steel ramp that turns the exhaust away behind the stand */
export const DEFLECTOR = { cz: -2.4, cy: Y.floor + 3.5, r: 3.5, halfWidth: 1.5, aTop: (62 * Math.PI) / 180 };
/** height of the deflector's surface under the engine axis */
export const DEFLECTOR_Y = DEFLECTOR.cy - Math.sqrt(DEFLECTOR.r ** 2 - DEFLECTOR.cz ** 2);

/** people for scale: on the pad and on the deck */
export const FIGURES = [
  { at: v3(-2.3, Y.floor, 2.0), turn: 0.5 },
  { at: v3(-0.6, Y.deck + STAND.deckThickness / 2, 1.05), turn: -0.3 },
];

/** A point at radius r and angle a about the engine axis (from +X toward -Z), at height y. */
export const around = (r: number, a: number, y: number): THREE.Vector3 => v3(r * Math.cos(a), y, -r * Math.sin(a));

export { TAU };
