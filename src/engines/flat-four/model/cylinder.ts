import * as THREE from 'three';
import {
  boltCircle,
  box,
  coilSpring,
  cylinder,
  extrude,
  latheX,
  merge,
  placed,
  rodBetween,
  subtract,
  sweepPipe,
  sweepRod,
  union,
  v3,
} from '../../../core/geom';
import { BORE, COMPRESSION_HEIGHT, DECK, EXHAUST, INTAKE, ROOF, type ValveSpec } from '../params';

/**
 * Geometry of one cylinder assembly, in the cylinder's own frame:
 * +X runs along the cylinder axis away from the crankshaft, +Y is up and Z is
 * parallel to the crankshaft. The origin is on the crank axis. All four
 * cylinders are identical; the right bank is the same assembly turned half a
 * turn about the vertical axis, exactly as on the real engine.
 */

const RB = BORE / 2;

// ── key dimensions, shared with the valve train and the plumbing ──
export const CYL = {
  barrelBottom: 0.118,
  barrelTop: DECK + 0.006,
  barrelOuter: RB + 0.0045,
  flangeX: 0.128,
  finRadius: 0.089,
  headStart: 0.25,
  headEnd: 0.336,
  headRadius: 0.082,
  /** port flange centre: X and Y (Z is the valve's z) */
  portX: 0.309,
  portY: -0.108,
  boxX0: 0.33,
  boxX1: 0.398,
  boxFloor: 0.338,
  boxY0: -0.045,
  boxY1: 0.108,
  boxZ: 0.068,
  coverX: 0.414,
  guideRadius: 0.0085,
  stemRadius: 0.0055,
  valveLength: 0.105,
  springSeat: 0.3395,
  springLength: 0.036,
  springRadius: 0.0135,
  rockerPivotX: 0.376,
  rockerPivotY: 0.049,
  rockerSocketX: 0.369,
  rockerSocketY: 0.088,
  pushrodZ: 0.036,
  /** spark plug: point where its axis meets the chamber wall, and its direction (top plug; mirror Y for the bottom one) */
  plugSeat: [ROOF - 0.006, 0.058, 0] as [number, number, number],
  plugDir: [0.42, 0.9075, 0] as [number, number, number],
  /** depth of metal the plug thread passes through */
  plugWall: 0.03,
};

const INTAKE_THROAT = 0.0205;
const EXHAUST_THROAT = 0.018;

/** Steel barrel with its cooling fins and base flange. */
export function barrelGeometry(): THREE.BufferGeometry {
  const p: [number, number][] = [];
  const ro = CYL.barrelOuter;
  // inside: the bore
  p.push([CYL.barrelBottom, RB], [CYL.barrelTop, RB], [CYL.barrelTop, ro]);
  // outside, top to bottom: fins, then the flange that bolts to the crankcase
  const finTop = CYL.headStart - 0.004;
  const finBottom = CYL.flangeX + 0.022;
  const pitch = 0.0074;
  const t = 0.0018;
  const n = Math.floor((finTop - finBottom) / pitch);
  for (let i = 0; i <= n; i++) {
    const x = finTop - i * pitch;
    // fins are shorter near the base, where the barrel runs cooler
    const r = CYL.finRadius - 0.012 * Math.pow(i / n, 3);
    p.push([x + t / 2, ro], [x + t / 2, r], [x - t / 2, r], [x - t / 2, ro]);
  }
  p.push([CYL.flangeX + 0.011, ro], [CYL.flangeX + 0.011, 0.089], [CYL.flangeX, 0.089], [CYL.flangeX, ro], [CYL.barrelBottom, ro]);
  const nuts = boltCircle(8, 0.08, 0.0055, 0.008, CYL.flangeX + 0.015, Math.PI / 8);
  return merge([latheX(p, 56), nuts]);
}

function portPath(v: ValveSpec): THREE.Vector3[] {
  return [
    v3(ROOF - 0.004, 0, v.z),
    v3(ROOF + 0.01, 0, v.z),
    v3(0.305, -0.024, v.z),
    v3(CYL.portX, -0.062, v.z),
    v3(CYL.portX, CYL.portY - 0.008, v.z),
  ];
}

/** Centre line of a port, from the valve seat to the pipe flange, for flow paths. */
export function portCentreLine(v: ValveSpec): THREE.Vector3[] {
  return [v3(ROOF + 0.004, 0, v.z), v3(ROOF + 0.014, -0.002, v.z), v3(0.305, -0.026, v.z), v3(CYL.portX, -0.064, v.z), v3(CYL.portX, CYL.portY, v.z)];
}

function plugAxis(sign: 1 | -1): { seat: THREE.Vector3; dir: THREE.Vector3 } {
  const seat = v3(CYL.plugSeat[0], CYL.plugSeat[1] * sign, CYL.plugSeat[2]);
  const dir = v3(CYL.plugDir[0], CYL.plugDir[1] * sign, CYL.plugDir[2]).normalize();
  return { seat, dir };
}

/** One cooling fin of the head: a plate on each side of the core, open at the bottom where the ports are. */
function headFin(x: number, thickness: number): THREE.BufferGeometry {
  const zMax = 0.092;
  const yTop = 0.08;
  const yBottom = -0.104;
  const R = CYL.headRadius - 0.0006;
  const notch = 0.062;
  const corner = 0.022;
  const ear = (): THREE.Shape => {
    // outline in (z, y), for the side z > 0; mirrored for the other side
    const s = new THREE.Shape();
    s.moveTo(notch, yBottom);
    s.lineTo(zMax - corner, yBottom);
    s.absarc(zMax - corner, yBottom + corner, corner, -Math.PI / 2, 0, false);
    s.lineTo(zMax, yTop - corner);
    s.absarc(zMax - corner, yTop - corner, corner, 0, Math.PI / 2, false);
    const zTop = Math.sqrt(R * R - yTop * yTop);
    s.lineTo(zTop, yTop);
    const a0 = Math.atan2(yTop, zTop);
    const a1 = Math.atan2(-Math.sqrt(R * R - notch * notch), notch);
    s.absarc(0, 0, R, a0, a1, true);
    s.lineTo(notch, yBottom);
    return s;
  };
  // the shape's (x, y) is (z, y) of the cylinder; extruding along shape-Z gives the fin thickness along cylinder X
  const right = extrude(ear(), thickness, 0, 16).rotateY(Math.PI / 2);
  // after the turn: shape x -> -z, extrusion -> +x. Mirror by building the other ear with a half turn about X-less axis
  const a = placed(right, [x - thickness / 2, 0, 0]);
  const b = placed(right, [x + thickness / 2, 0, 0], [0, Math.PI, 0]);
  return merge([a, b]);
}

/**
 * Aluminium head: combustion chamber, both ports, valve guide bores, plug
 * holes and the rocker box, cut from one piece, plus the cooling fins.
 */
export function headGeometry(): THREE.BufferGeometry {
  const R = CYL.headRadius;
  // body of revolution, including the chamber and the bore that screws over the barrel
  let body = latheX(
    [
      [ROOF, 0],
      [ROOF, 0.058],
      [CYL.barrelTop, RB],
      [CYL.barrelTop, CYL.barrelOuter],
      [CYL.headStart, CYL.barrelOuter],
      [CYL.headStart, R],
      [CYL.headEnd, R],
      [CYL.headEnd, 0],
    ],
    64,
  );

  // port bosses hanging below the head, and the rocker box on its outer end
  const bossLen = 0.07;
  const bossY = CYL.portY + bossLen / 2;
  const bossI = placed(cylinder(0.0265, bossLen, 'y', 28), [CYL.portX, bossY, INTAKE.z]);
  const bossE = placed(cylinder(0.0265, bossLen, 'y', 28), [CYL.portX, bossY, EXHAUST.z]);
  const boxW = CYL.boxX1 - CYL.boxX0;
  const boxH = CYL.boxY1 - CYL.boxY0;
  const rockerBox = placed(box(boxW, boxH, CYL.boxZ * 2), [CYL.boxX0 + boxW / 2, CYL.boxY0 + boxH / 2, 0]);
  body = union(body, bossI, bossE, rockerBox);

  // cavities
  const cutters: THREE.BufferGeometry[] = [];
  // rocker box interior, open toward the cover
  cutters.push(placed(box(0.08, boxH - 0.014, CYL.boxZ * 2 - 0.014), [CYL.boxFloor + 0.04, CYL.boxY0 + boxH / 2, 0]));
  // ports: a 45-degree seat at the chamber, then the throat curving down to the flange
  const port = (v: ValveSpec, throat: number) =>
    sweepRod(
      portPath(v),
      (t) => (t < 0.07 ? v.dia / 2 + 0.0008 - (v.dia / 2 + 0.0008 - throat) * (t / 0.07) : throat + 0.0015 * Math.min(1, (t - 0.07) / 0.5)),
      40,
      24,
    );
  cutters.push(port(INTAKE, INTAKE_THROAT), port(EXHAUST, EXHAUST_THROAT));
  // valve guide bores from each port through to the rocker box
  for (const v of [INTAKE, EXHAUST]) {
    cutters.push(rodBetween(v3(ROOF + 0.012, 0, v.z), v3(CYL.boxFloor + 0.004, 0, v.z), CYL.guideRadius, 16));
  }
  // spark plug holes, one above and one below
  for (const sign of [1, -1] as const) {
    const { seat, dir } = plugAxis(sign);
    cutters.push(rodBetween(seat.clone().addScaledVector(dir, -0.012), seat.clone().addScaledVector(dir, 0.06), 0.0072, 14));
  }
  // push rod holes in the inboard wall of the rocker box
  for (const z of [-0.0335, 0.0335]) {
    cutters.push(rodBetween(v3(CYL.boxX0 - 0.004, 0.0925, z), v3(CYL.boxFloor + 0.004, 0.0915, z), 0.0092, 14));
  }
  body = subtract(body, ...cutters);

  // fins
  const fins: THREE.BufferGeometry[] = [];
  const pitch = 0.0082;
  for (let x = CYL.headStart + 0.006; x < CYL.boxX0 - 0.003; x += pitch) fins.push(headFin(x, 0.0022));
  return merge([body, ...fins]);
}

/** Pressed-steel rocker box cover. */
export function rockerCoverGeometry(): THREE.BufferGeometry {
  const h = CYL.boxY1 - CYL.boxY0;
  const w = CYL.boxZ * 2;
  const shape = new THREE.Shape();
  const r = 0.014;
  const hw = w / 2;
  const hh = h / 2;
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.absarc(hw - r, -hh + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(hw, hh - r);
  shape.absarc(hw - r, hh - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-hw + r, hh);
  shape.absarc(-hw + r, hh - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hh + r);
  shape.absarc(-hw + r, -hh + r, r, Math.PI, Math.PI * 1.5, false);
  // shape (x, y) = (z, y) of the cylinder; extrusion becomes +X
  const lid = extrude(shape, CYL.coverX - CYL.boxX1, 0.004, 10).rotateY(Math.PI / 2);
  const screws: THREE.BufferGeometry[] = [];
  for (const [sy, sz] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
    [0, 1],
    [0, -1],
  ]) {
    screws.push(placed(cylinder(0.004, 0.004, 'x', 8), [CYL.coverX - CYL.boxX1 + 0.001, sy * (hh - 0.012), sz * (hw - 0.01)]));
  }
  return placed(merge([lid, ...screws]), [CYL.boxX1, CYL.boxY0 + hh, 0]);
}

/**
 * Piston with its crown at x = 0 and the skirt toward -X. Hollow underneath,
 * with the pin bosses, so a section shows how the rod attaches.
 */
export function pistonGeometry(): THREE.BufferGeometry {
  const rp = RB - 0.0004;
  const skirt = -0.078;
  const body = latheX(
    [
      [0, 0],
      [0, rp - 0.002],
      [-0.002, rp],
      [-0.006, rp],
      [-0.006, rp - 0.0035],
      [-0.0085, rp - 0.0035],
      [-0.0085, rp],
      [-0.0135, rp],
      [-0.0135, rp - 0.0035],
      [-0.016, rp - 0.0035],
      [-0.016, rp],
      [-0.023, rp],
      [-0.023, rp - 0.0035],
      [-0.027, rp - 0.0035],
      [-0.027, rp],
      [skirt, rp],
      [skirt, rp - 0.004],
      [-0.03, rp - 0.0055],
      [-0.016, rp - 0.016],
      [-0.012, 0],
    ],
    56,
  );
  // bosses that carry the piston pin, one each side of the rod
  const bosses: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) {
    bosses.push(placed(sweepPipe([v3(-COMPRESSION_HEIGHT, 0, s * 0.017), v3(-COMPRESSION_HEIGHT, 0, s * (rp - 0.0045))], 0.021, 0.0126, 1, 24)));
    bosses.push(placed(box(0.026, 0.03, rp - 0.0215), [-COMPRESSION_HEIGHT + 0.019, 0, s * (0.017 + (rp - 0.0215) / 2)]));
  }
  return merge([body, ...bosses]);
}

/** The three rings: two compression rings and the oil control ring. */
export function ringsGeometry(): THREE.BufferGeometry {
  const rp = RB - 0.0004;
  const parts: THREE.BufferGeometry[] = [];
  for (const [x0, x1] of [
    [-0.0085, -0.006],
    [-0.016, -0.0135],
    [-0.027, -0.023],
  ]) {
    parts.push(latheX([[x0 + 0.0003, rp - 0.003], [x1 - 0.0003, rp - 0.003], [x1 - 0.0003, RB - 0.00005], [x0 + 0.0003, RB - 0.00005]], 56));
  }
  return merge(parts);
}

/** Piston pin, along Z, at the pin height. */
export function pistonPinGeometry(): THREE.BufferGeometry {
  return placed(sweepPipe([v3(0, 0, -(RB - 0.006)), v3(0, 0, RB - 0.006)], 0.0125, 0.008, 1, 20), [-COMPRESSION_HEIGHT, 0, 0]);
}

/** Poppet valve: face at x = 0, stem toward +X. */
export function valveGeometry(v: ValveSpec, stemRadius: number): THREE.BufferGeometry {
  const r = v.dia / 2;
  const L = CYL.valveLength;
  return latheX(
    [
      [0, 0],
      [0, r - 0.0012],
      [0.0018, r],
      [0.0032, r],
      [0.0075, r * 0.62],
      [0.014, stemRadius + 0.004],
      [0.026, stemRadius],
      [L - 0.008, stemRadius],
      [L - 0.0072, stemRadius - 0.0009],
      [L - 0.0056, stemRadius - 0.0009],
      [L - 0.0048, stemRadius],
      [L, stemRadius],
      [L, 0],
    ],
    28,
  );
}

/** Bronze valve guide, pressed into the head between the port and the rocker box. */
export function valveGuideGeometry(z: number, stemRadius: number): THREE.BufferGeometry {
  return sweepPipe([v3(ROOF + 0.02, 0, z), v3(CYL.boxFloor + 0.008, 0, z)], CYL.guideRadius, stemRadius + 0.0003, 1, 18);
}

/** Hardened seat ring in the chamber roof. */
export function valveSeatGeometry(v: ValveSpec, throat: number = v === INTAKE ? INTAKE_THROAT : EXHAUST_THROAT): THREE.BufferGeometry {
  const r = v.dia / 2;
  void throat;
  return placed(latheX([[-0.0005, r + 0.0003], [-0.0005, r + 0.003], [0.004, r + 0.003], [0.004, r + 0.0003]], 28), [ROOF, 0, v.z]);
}

/** Valve spring from x = 0 to its free length; scale X to compress. */
export function valveSpringGeometry(): THREE.BufferGeometry {
  return coilSpring(CYL.springRadius, 0.0019, 5.5, CYL.springLength);
}

/** Spring retainer with its keepers, at x = 0, spring side toward -X. */
export function retainerGeometry(stemRadius: number): THREE.BufferGeometry {
  return latheX([[-0.002, stemRadius], [-0.002, CYL.springRadius + 0.003], [0.001, CYL.springRadius + 0.003], [0.004, stemRadius + 0.004], [0.004, stemRadius]], 24);
}

/**
 * Rocker arm in the XY plane with its pivot at the origin. The push rod socket
 * is above the pivot and the valve pad below it.
 */
export function rockerGeometry(): THREE.BufferGeometry {
  const up = CYL.rockerSocketY - CYL.rockerPivotY;
  const down = CYL.rockerPivotY;
  const s = new THREE.Shape();
  // a slim lever with a boss round the pivot
  s.moveTo(-0.012, up + 0.004);
  s.lineTo(0.0, up + 0.007);
  s.lineTo(0.008, up + 0.002);
  s.lineTo(0.012, 0.012);
  s.lineTo(0.014, -0.006);
  s.lineTo(0.02, -down + 0.012);
  s.lineTo(0.022, -down - 0.006);
  s.lineTo(0.008, -down - 0.008);
  s.lineTo(0.004, -down + 0.01);
  s.lineTo(-0.012, -0.01);
  s.lineTo(-0.013, 0.01);
  s.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.0062, 0, Math.PI * 2, true);
  s.holes.push(hole);
  return extrude(s, 0.014, 0.0015, 10).translate(0, 0, -0.007);
}

/** Shaft the two rockers pivot on. */
export function rockerShaftGeometry(): THREE.BufferGeometry {
  return rodBetween(v3(CYL.rockerPivotX, CYL.rockerPivotY, -CYL.boxZ + 0.007), v3(CYL.rockerPivotX, CYL.rockerPivotY, CYL.boxZ - 0.007), 0.006, 14);
}

export interface PlugGeometry {
  shell: THREE.BufferGeometry;
  insulator: THREE.BufferGeometry;
  /** position of the electrodes, in the cylinder frame */
  tip: THREE.Vector3;
  /** outer end, where the ignition lead connects */
  terminal: THREE.Vector3;
}

/** Spark plug, placed in the head. `sign` +1 is the top plug, -1 the bottom one. */
export function sparkPlugGeometry(sign: 1 | -1): PlugGeometry {
  const { seat, dir } = plugAxis(sign);
  // built along +X, then turned onto the plug axis
  const shell = latheX(
    [
      [-0.004, 0],
      [-0.004, 0.0058],
      [CYL.plugWall, 0.0068],
      [CYL.plugWall, 0.0112],
      [CYL.plugWall + 0.012, 0.0112],
      [CYL.plugWall + 0.012, 0.0085],
      [CYL.plugWall + 0.03, 0.0085],
      [CYL.plugWall + 0.03, 0],
    ],
    6,
  );
  const insulator = latheX(
    [
      [CYL.plugWall + 0.03, 0],
      [CYL.plugWall + 0.03, 0.0065],
      [CYL.plugWall + 0.05, 0.0055],
      [CYL.plugWall + 0.052, 0.0032],
      [CYL.plugWall + 0.058, 0.0032],
      [CYL.plugWall + 0.058, 0],
    ],
    14,
  );
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
  const m = new THREE.Matrix4().compose(seat, q, new THREE.Vector3(1, 1, 1));
  shell.applyMatrix4(m);
  insulator.applyMatrix4(m);
  return {
    shell,
    insulator,
    tip: seat.clone().addScaledVector(dir, -0.006),
    terminal: seat.clone().addScaledVector(dir, CYL.plugWall + 0.058),
  };
}

/** Thin tube that shrouds a push rod between the crankcase and the rocker box. */
export function shroudTubeGeometry(from: THREE.Vector3, to: THREE.Vector3): THREE.BufferGeometry {
  return sweepPipe([from, to], 0.0105, 0.009, 1, 16);
}

/** The gas in the cylinder: a unit-length cylinder along +X, to be scaled between crown and roof. */
export function gasGeometry(): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(RB - 0.0007, RB - 0.0007, 1, 48, 1, false).rotateZ(-Math.PI / 2).translate(0.5, 0, 0);
}
