import * as THREE from 'three';
import { box, cylinder, extrude, gear, latheX, merge, placed, rodBetween, subtract, sweepPipe, union, v3 } from '../../../core/geom';
import { CYL_ANGLE, IMPELLER_R, N_CYL } from '../params';
import { latheZ } from './crankcase';
import { CASE, PORT, cylToEngine, cylQuaternion, polar, portPath } from './layout';
import { CRANK } from './moving';
import { INTAKE } from '../params';

/**
 * The back of the engine: the supercharger section, where a centrifugal
 * impeller turning at ten times crank speed takes the mixture from the
 * carburettor and sends it out through nine pipes to the cylinders; and the
 * accessory section behind it, which carries the gears that drive the
 * impeller, and the magnetos, starter, generator and pumps on its back face.
 * The carburettor hangs under the supercharger section, drawing its air from a
 * box with the carburettor heat valve.
 */

// ───────────────────────────── supercharger section ─────────────────────────────

/**
 * Axial stations of the blower case, front to back: the impeller's chamber,
 * the diffuser it discharges into, the collector ring round it that feeds the
 * nine outlets, and behind a wall the plenum the mixture enters from the
 * carburettor, to reach the eye of the impeller.
 */
export const BLOWER = {
  z0: CASE.z0,
  z1: -0.245,
  r: 0.232,
  /** the impeller's chamber */
  chamberZ: -0.125,
  /** diffuser passage between two walls, out to the collector */
  diffuserZ: [-0.137, -0.153] as [number, number],
  diffuserR: [0.075, 0.12] as [number, number],
  /** collector ring */
  collectorZ: [-0.112, -0.18] as [number, number],
  collectorR: 0.222,
  /** plenum behind the impeller's eye */
  plenumZ: [-0.188, -0.237] as [number, number],
  plenumR: 0.15,
  eyeR: 0.052,
  /** the nine outlets, at the cylinders' angles */
  outletZ: -0.146,
  outletR: 0.019,
  neckR: 0.0285,
  neckEnd: 0.262,
  /** the riser from the carburettor, under the case */
  riserZ: -0.2125,
  riserR: 0.021,
  padY: -0.255,
  /** mount lugs between the cylinders, for the engine mount ring */
  lugZ: -0.225,
};

/** The blower case: one casting from the main section back to the accessory section, hollow inside. */
export function blowerCaseGeometry(): THREE.BufferGeometry {
  const b = BLOWER;
  const [dz0, dz1] = b.diffuserZ;
  const [dr0, dr1] = b.diffuserR;
  const [cz0, cz1] = b.collectorZ;
  const [pz0, pz1] = b.plenumZ;
  // one section through the casting, outside front to back, then the cavity back to front
  let body = latheZ(
    [
      [b.z0, 0.066],
      [b.z0, 0.226],
      [b.z0 - 0.006, b.r],
      [b.z1 + 0.006, b.r],
      [b.z1, 0.226],
      [b.z1, 0.045],
      [pz1, 0.045],
      [pz1, b.plenumR],
      [pz0, b.plenumR],
      [pz0, b.eyeR],
      [cz1 + 0.005, b.eyeR],
      [dz1, dr0],
      [dz1, dr1],
      [cz1, dr1],
      [cz1, b.collectorR],
      [cz0, b.collectorR],
      [cz0, dr1],
      [dz0, dr1],
      [dz0, dr0],
      [b.chamberZ, dr0],
      [b.chamberZ, 0.066],
    ],
    96,
  );
  const bosses: THREE.BufferGeometry[] = [];
  const bores: THREE.BufferGeometry[] = [];
  for (let k = 0; k < N_CYL; k++) {
    const a = CYL_ANGLE[k];
    bosses.push(rodBetween(polar(a, 0.215, b.outletZ), polar(a, b.neckEnd, b.outletZ), b.neckR, 28));
    bores.push(rodBetween(polar(a, 0.2, b.outletZ), polar(a, b.neckEnd + 0.01, b.outletZ), b.outletR, 24));
  }
  // between the cylinders, all round but at the bottom where the riser comes in
  for (const a of LUG_ANGLES) bosses.push(rodBetween(polar(a, 0.222, b.lugZ), polar(a, 0.27, b.lugZ), 0.016, 16));
  bosses.push(rodBetween(v3(0, -0.2, b.riserZ), v3(0, b.padY, b.riserZ), 0.032, 28));
  bores.push(rodBetween(v3(0, -0.13, b.riserZ), v3(0, b.padY - 0.01, b.riserZ), b.riserR, 24));
  // the bosses stand clear of one another, as do the bores: one boolean for each
  body = subtract(union(body, merge(bosses)), merge(bores));
  return merge([body, diffuserVanesGeometry()]);
}

/** Angles of the mount lugs: between the cylinders, leaving the bottom to the riser. */
export const LUG_ANGLES = Array.from({ length: N_CYL }, (_, j) => (CYL_ANGLE[j] ?? 0) + Math.PI / N_CYL).filter((a) => Math.abs(a - Math.PI) > 0.1);

/** Twelve curved vanes across the diffuser, turning the fast swirl of mixture into pressure. */
function diffuserVanesGeometry(): THREE.BufferGeometry {
  const [z0, z1] = BLOWER.diffuserZ;
  const [r0, r1] = BLOWER.diffuserR;
  const vanes: THREE.BufferGeometry[] = [];
  const n = 12;
  for (let i = 0; i < n; i++) {
    const s = new THREE.Shape();
    const steps = 8;
    const edge = (side: number) => {
      const pts: THREE.Vector2[] = [];
      for (let j = 0; j <= steps; j++) {
        const t = j / steps;
        const r = r0 + 0.004 + (r1 - r0 - 0.006) * t;
        // the vane leans back against the swirl, which runs the way the impeller turns (+Z)
        const a = (i / n) * Math.PI * 2 + 0.55 * t + side * (0.0014 / r);
        pts.push(new THREE.Vector2(r * Math.cos(a), r * Math.sin(a)));
      }
      return pts;
    };
    const a = edge(1);
    const bk = edge(-1).reverse();
    s.moveTo(a[0].x, a[0].y);
    for (const p of [...a.slice(1), ...bk]) s.lineTo(p.x, p.y);
    s.closePath();
    vanes.push(extrude(s, z0 - z1 + 0.0008, 0, 1).translate(0, 0, z1 - 0.0004));
  }
  return merge(vanes);
}

// ───────────────────────────── impeller and its drive ─────────────────────────────

/**
 * Impeller drive: a large gear on the crankshaft's tail drives a compound
 * intermediate gear on a stud above it, whose large wheel drives the pinion on
 * the impeller's sleeve: (120 / 15) x (75 / 60) = 10. Module 1.5 mm throughout.
 */
export const IMP_DRIVE = {
  module: 0.0015,
  crankTeeth: 120,
  smallTeeth: 15,
  bigTeeth: 75,
  pinionTeeth: 60,
  /** distance of the intermediate gear's stud above the axis */
  stud: (0.0015 * (120 + 15)) / 2,
  /** the crank gear and the intermediate's small wheel */
  zA: -0.278,
  /** the intermediate's large wheel and the impeller pinion */
  zB: -0.259,
  width: 0.01,
};

/** Direction from the axis to the intermediate gear's stud. */
export const STUD_DIR = Math.PI / 2;

/** The impeller with its hub and the sleeve back to its pinion, about the crank axis. */
export function impellerGeometry(): THREE.BufferGeometry {
  const R = IMPELLER_R;
  const back = BLOWER.chamberZ - 0.002;
  const eye = BLOWER.plenumZ[0] + 0.006;
  const hub = latheZ(
    [
      [back, 0.0335],
      [back, 0.05],
      [back - 0.002, R],
      [back - 0.0065, R],
      [back - 0.009, 0.05],
      [eye, 0.046],
      [eye, 0.0335],
    ],
    64,
  );
  // the vanes: radial plates from the hub to the tip, tall at the eye where the mixture enters
  const vanes: THREE.BufferGeometry[] = [];
  const s = new THREE.Shape();
  const tipZ = BLOWER.diffuserZ[1] + 0.002;
  s.moveTo(0.044, back - 0.004);
  s.lineTo(R - 0.0005, back - 0.004);
  s.lineTo(R - 0.0005, tipZ);
  s.quadraticCurveTo(0.054, tipZ - 0.004, 0.05, eye + 0.001);
  s.lineTo(0.044, eye + 0.001);
  s.closePath();
  const t = 0.0024;
  // shape (x, y) = (radius, z); extruded across, along y
  const m = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, -t / 2, 0, 1, 0, 0, 0, 0, 0, 1);
  const vane = extrude(s, t, 0, 4).applyMatrix4(m);
  const n = 16;
  for (let i = 0; i < n; i++) vanes.push(vane.clone().rotateZ((i / n) * Math.PI * 2));
  // the sleeve comes through its pinion and stands a hair proud of it: level with it the two would flicker
  const sleeveEnd = IMP_DRIVE.zB - IMP_DRIVE.width / 2 - 0.0002;
  const sleeve = latheZ(
    [
      [eye + 0.002, 0.0335],
      [eye + 0.002, 0.038],
      [sleeveEnd, 0.038],
      [sleeveEnd, 0.0335],
    ],
    40,
  );
  return merge([hub, ...vanes, sleeve]);
}

/** The pinion on the impeller's sleeve, its bore a hair inside the sleeve's wall. */
export function impellerPinionGeometry(): THREE.BufferGeometry {
  const d = IMP_DRIVE;
  return gear(d.pinionTeeth, (d.module * d.pinionTeeth) / 2, d.width, 0.0378).translate(0, 0, d.zB);
}

/** The large gear on the crankshaft's tail. */
export function crankDriveGearGeometry(): THREE.BufferGeometry {
  const d = IMP_DRIVE;
  return merge([gear(d.crankTeeth, (d.module * d.crankTeeth) / 2, d.width, CRANK.tailR - 0.002).translate(0, 0, d.zA), latheZ([[d.zA + d.width / 2, CRANK.tailR - 0.001], [d.zA + d.width / 2 + 0.006, CRANK.tailR - 0.001], [d.zA + d.width / 2 + 0.006, 0.05], [d.zA + d.width / 2, 0.05]], 40)]);
}

/** The compound intermediate gear, about its own stud (origin on the stud's axis). */
export function intermediateGearGeometry(): THREE.BufferGeometry {
  const d = IMP_DRIVE;
  const small = gear(d.smallTeeth, (d.module * d.smallTeeth) / 2, d.width, 0.0062).translate(0, 0, d.zA);
  const big = gear(d.bigTeeth, (d.module * d.bigTeeth) / 2, d.width, 0.0062).translate(0, 0, d.zB);
  const hub = latheZ([[d.zB - d.width / 2, 0.0062], [d.zB - d.width / 2, 0.0095], [d.zA + d.width / 2, 0.0095], [d.zA + d.width / 2, 0.0062]], 20);
  return merge([small, big, hub]);
}

/** Where the intermediate gear's stud stands. */
export function studCentre(): THREE.Vector3 {
  return v3(IMP_DRIVE.stud * Math.cos(STUD_DIR), IMP_DRIVE.stud * Math.sin(STUD_DIR), 0);
}

export function studGeometry(): THREE.BufferGeometry {
  const c = studCentre();
  const z0 = BLOWER.z1 + 0.002;
  const z1 = ACCESSORY.z1 + 0.006;
  return placed(cylinder(0.006, z0 - z1, 'z', 14), [c.x, c.y, (z0 + z1) / 2]);
}

// ───────────────────────────── accessory section ─────────────────────────────

export const ACCESSORY = { z0: BLOWER.z1, z1: -0.335, r: 0.215, wall: 0.008 };

/** The accessory case: a hollow cover over the impeller gears, its back face carrying the accessories. */
export function accessoryCaseGeometry(): THREE.BufferGeometry {
  const a = ACCESSORY;
  const t = a.wall;
  return latheZ(
    [
      // outside, front to back
      [a.z0, a.r - t],
      [a.z0, a.r],
      [a.z0 - 0.06, a.r - 0.012],
      [a.z1 + 0.012, a.r - 0.028],
      [a.z1, a.r - 0.04],
      [a.z1, 0.046],
      // inside, back to front
      [a.z1 + t, 0.046],
      [a.z1 + t, a.r - 0.04 - t * 0.6],
      [a.z1 + 0.012 + t * 0.4, a.r - 0.028 - t],
      [a.z0 - 0.06, a.r - 0.012 - t],
      [a.z0 - 0.004, a.r - t],
    ],
    90,
  );
}

// ───────────────────────────── intake pipes ─────────────────────────────

/** Centre line of cylinder k's intake pipe in the cylinder frame, from the blower outlet to the port flange. */
export function intakePipeLocal(): THREE.Vector3[] {
  const port = portPath(INTAKE);
  const flange = port[port.length - 1];
  const out = flange.clone().sub(port[port.length - 2]).normalize();
  const z = BLOWER.outletZ;
  return [v3(BLOWER.neckEnd + 0.0005, 0, z), v3(BLOWER.neckEnd + 0.012, 0, z), v3(0.295, 0, z - 0.005), v3(0.335, 0, z - 0.019), v3(0.375, 0, z - 0.024), flange.clone().addScaledVector(out, 0.035), flange.clone().addScaledVector(out, 0.008)];
}

/** Cylinder k's intake pipe, in engine coordinates. */
export function intakePipePath(k: number): THREE.Vector3[] {
  return intakePipeLocal().map((p) => cylToEngine(k, p));
}

export const PIPE = { outer: PORT.intakeR + 0.0025, inner: PORT.intakeR };

/** The nine intake pipes, each with the packing nut that seals it into its blower outlet. */
export function intakePipesGeometry(): THREE.BufferGeometry {
  const local = intakePipeLocal();
  const pipe = sweepPipe(local, PIPE.outer, PIPE.inner, 48, 22);
  // a hair past the end of the pipe: level with it the two would flicker
  const nutEnd = local[0].x - 0.0002;
  const nut = latheX(
    [
      [nutEnd, PIPE.outer + 0.0002],
      [BLOWER.neckEnd + 0.022, PIPE.outer + 0.0002],
      [BLOWER.neckEnd + 0.022, PIPE.outer + 0.003],
      [nutEnd, PIPE.outer + 0.005],
    ],
    6,
  ).translate(0, 0, BLOWER.outletZ);
  const one = merge([pipe, nut]);
  const all: THREE.BufferGeometry[] = [];
  for (let k = 0; k < N_CYL; k++) all.push(one.clone().applyQuaternion(cylQuaternion(k)));
  return merge(all);
}

// ───────────────────────────── carburettor ─────────────────────────────

/** Updraft pressure carburettor under the blower case: the air comes up through the venturi and past the throttle. */
export const CARB = {
  z: BLOWER.riserZ,
  top: BLOWER.padY,
  throttleY: -0.276,
  venturiY: -0.312,
  bottom: -0.352,
  boreR: 0.024,
  throatR: 0.016,
  w: 0.095,
  d: 0.085,
  /** the float chamber, on the left (+X) */
  bowlX: 0.06,
  bowl: { y0: -0.338, y1: -0.272, w: 0.022, d: 0.066 },
};

/** Float chamber's fuel: a unit-height block standing on y = 0. */
export const BOWL_FUEL = { floor: CARB.bowl.y0 + 0.004, fullHeight: CARB.bowl.y1 - CARB.bowl.y0 - 0.014 };

/** The way through the carburettor; `grow` widens it all along. */
function venturiBore(grow = 0): THREE.BufferGeometry {
  const c = CARB;
  // lathe about X turned onto Y: [x, r] with x the height
  return latheX(
    [
      [c.top + 0.01, 0],
      [c.top + 0.01, c.boreR + grow],
      [c.throttleY - 0.012, c.boreR + grow],
      [c.venturiY + 0.012, c.throatR + 0.004 + grow],
      [c.venturiY, c.throatR + grow],
      [c.venturiY - 0.016, c.throatR + 0.006 + grow],
      [c.bottom - 0.01, c.boreR + 0.003 + grow],
      [c.bottom - 0.01, 0],
    ],
    32,
  )
    .rotateZ(Math.PI / 2)
    .translate(0, 0, c.z);
}

export function carburettorGeometry(): { body: THREE.BufferGeometry; flanges: THREE.BufferGeometry } {
  const c = CARB;
  const h = c.top - c.bottom;
  const bw = c.bowl;
  let body = placed(box(c.w, h - 0.012, c.d), [0, (c.top + c.bottom) / 2, c.z]);
  body = union(body, placed(box(bw.w + 0.006, bw.y1 - bw.y0, bw.d), [c.w / 2 + bw.w / 2 - 0.003, (bw.y0 + bw.y1) / 2, c.z]));
  body = subtract(body, venturiBore(), placed(box(bw.w - 0.004, bw.y1 - bw.y0 - 0.008, bw.d - 0.008), [c.w / 2 + bw.w / 2 - 0.001, (bw.y0 + bw.y1) / 2, c.z]));
  // the automatic mixture control's capsule on the right, and the throttle shaft's bosses
  const amc = merge([placed(cylinder(0.02, 0.026, 'x', 20), [-c.w / 2 - 0.013, c.top - 0.03, c.z]), placed(cylinder(0.006, 0.012, 'x', 10), [-c.w / 2 - 0.03, c.top - 0.03, c.z])]);
  const shaftBosses = [1, -1].map((s) => placed(cylinder(0.0075, 0.012, 'x', 14), [s * (c.w / 2 + 0.005), c.throttleY, c.z]));
  // the flanges overlap the body: their bore is a hair wider, for walls level with one another flicker
  const flange = (y: number) => subtract(placed(box(c.w + 0.014, 0.007, c.d + 0.014), [0, y, c.z]), venturiBore(0.0002));
  return { body: merge([body, amc, ...shaftBosses]), flanges: merge([flange(c.top - 0.0035), flange(c.bottom + 0.0035)]) };
}

/** Throttle butterfly and its shaft, about the shaft (along X) at the origin; shut it lies across the bore. */
export function throttleGeometry(): THREE.BufferGeometry {
  return merge([cylinder(CARB.boreR - 0.0008, 0.0024, 'y', 28), cylinder(0.0032, CARB.w + 0.02, 'x', 10), placed(box(0.006, 0.032, 0.008), [CARB.w / 2 + 0.014, -0.012, 0])]);
}

/** Ice on the walls of the venturi and round the throttle, at a level from 0 to 1. */
export function iceGeometry(level: number): THREE.BufferGeometry {
  const c = CARB;
  const t = 0.002 + 0.007 * level;
  return latheX(
    [
      [c.throttleY + 0.008, c.boreR - 0.0005],
      [c.throttleY - 0.01, c.boreR - 0.0005],
      [c.venturiY + 0.012, c.throatR + 0.0035],
      [c.venturiY - 0.006, c.throatR + 0.0015],
      [c.venturiY - 0.006, c.throatR + 0.0015 - t * 0.6],
      [c.venturiY + 0.012, c.throatR + 0.0035 - t],
      [c.throttleY - 0.01, c.boreR - 0.0005 - t],
      [c.throttleY + 0.008, c.boreR - 0.0005 - t * 0.5],
    ],
    32,
  )
    .rotateZ(Math.PI / 2)
    .translate(0, 0, c.z);
}

export function bowlFuelGeometry(): THREE.BufferGeometry {
  const c = CARB;
  const bw = c.bowl;
  return box(bw.w - 0.006, 1, bw.d - 0.01).translate(c.w / 2 + bw.w / 2 - 0.001, 0.5, c.z);
}

// ───────────────────────────── air box ─────────────────────────────

/**
 * The carburettor air box: cold air comes in through the screened mouth in
 * front, hot air from the muff round the exhaust tail pipe through the hole
 * in its floor. A flap hinged on the floor covers one or the other.
 */
export const AIRBOX = { y0: CARB.bottom, y1: -0.44, z0: -0.29, z1: -0.135, w: 0.12, wall: 0.003, hotZ: -0.242, hotR: 0.028, hingeZ: -0.204, flap: 0.074 };

export function airBoxGeometry(): THREE.BufferGeometry {
  const a = AIRBOX;
  const h = a.y0 - a.y1;
  const d = a.z1 - a.z0;
  const yc = (a.y0 + a.y1) / 2;
  const zc = (a.z0 + a.z1) / 2;
  const t = a.wall;
  const shell = subtract(
    placed(box(a.w, h, d), [0, yc, zc]),
    placed(box(a.w - 2 * t, h - 2 * t, d - 2 * t), [0, yc, zc]),
    merge([
      // the cold air mouth in front, the hot air hole in the floor, the outlet to the carburettor
      placed(box(a.w - 0.024, h - 0.022, 0.02), [0, yc, a.z1]),
      placed(cylinder(a.hotR, 0.02, 'y', 24), [0, a.y1, a.hotZ]),
      placed(cylinder(CARB.boreR + 0.003, 0.02, 'y', 24), [0, a.y0, CARB.z]),
    ]),
  );
  // the screen across the mouth
  const bars: THREE.BufferGeometry[] = [];
  for (let i = -4; i <= 4; i++) bars.push(placed(box(0.0016, h - 0.022, 0.0016), [i * 0.0115, yc, a.z1 - 0.0015]));
  for (let j = -2; j <= 2; j++) bars.push(placed(box(a.w - 0.024, 0.0016, 0.0016), [0, yc + j * 0.0115, a.z1 - 0.0028]));
  return merge([shell, ...bars, placed(cylinder(0.004, a.w + 0.012, 'x', 10), [0, a.y1 + t + 0.003, a.hingeZ])]);
}

/** The heat valve's flap, about its hinge (along X) at the origin; at rest it lies back over the hot air hole. */
export function heatFlapGeometry(): THREE.BufferGeometry {
  const a = AIRBOX;
  return placed(box(a.w - 2 * a.wall - 0.006, 0.0025, a.flap), [0, 0.0015, -a.flap / 2]);
}
