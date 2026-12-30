import * as THREE from 'three';
import { box, cylinder, extrude, merge, placed, rodBetween, roundedRect, signedVolume, subtract, sweepPipe, sweepRod, v3 } from '../../core/geom';
import { type BearingSpec, type RowSpec, bearingGeometry, bladeRow, latheZ, polar, strut, wallRadius } from '../shared/blading';

export { type BearingSpec, type RowSpec, bearingGeometry, bladeGeometry, bladeRow, latheZ, polar } from '../shared/blading';

/**
 * Geometry of the turbofan, in metres at full size: a fan 1.57 m across, the
 * engine 3.4 m from the lip of the intake to the tip of the exhaust plug. It
 * lies along Z: air enters at +Z and leaves toward -Z; Y is up and both
 * shafts turn about the Z axis. The view draws it at SCALE, so that it sits
 * on the bench with the other engines.
 */

export const SCALE = 0.55;

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** A ring between two radii and two stations along the axis. */
const ring = (z0: number, z1: number, r0: number, r1: number, segments = 72): THREE.BufferGeometry =>
  latheZ(
    [
      [z0, r0],
      [z1, r0],
      [z1, r1],
      [z0, r1],
    ],
    segments,
  );

/** A wall of revolution of even thickness from a profile running front to back; `out` grows it outward. */
function shell(profile: [number, number][], t: number, segments = 96, out = true): THREE.BufferGeometry {
  const back = profile.map(([z, r]) => [z, Math.max(0.001, r + (out ? t : -t))] as [number, number]).reverse();
  return latheZ([...profile, ...back], segments);
}

// ───────────────────────────── the gas path ─────────────────────────────

/** The lip of the intake, the fan, and the splitter that parts the core stream from the bypass. */
export const FAN = { zLip: 1.62, zLE: 1.13, zTE: 0.93, z: 1.03, rTip: 0.782, rHubLE: 0.285, rHubTE: 0.315, blades: 24 };
export const SPLITTER = { z: 0.86, r: 0.44 };
export const BYPASS_EXIT = { z: -0.52, rOuter: 0.73, rInner: 0.51 };
export const CORE_EXIT = { z: -1.35, rOuter: 0.4, rPlug: 0.28, zPlug: -1.78 };

/** The inside of the intake, the fan case and the reverser sleeve: the outer wall of the bypass stream. */
export const BYPASS_OUTER: [number, number][] = [
  [FAN.zLip, 0.862],
  [1.59, 0.832],
  [1.52, 0.812],
  [1.35, 0.796],
  [FAN.zLE + 0.02, FAN.rTip + 0.004],
  [FAN.zTE - 0.02, FAN.rTip + 0.002],
  [0.8, 0.79],
  [0.5, 0.8],
  [0.15, 0.8],
  [-0.1, 0.79],
  [BYPASS_EXIT.z, BYPASS_EXIT.rOuter],
];
/** The splitter, the fan frame's inner ring and the core cowl: the inner wall of the bypass stream, then the outside of the core cowl to the core nozzle. */
export const BYPASS_INNER: [number, number][] = [
  [SPLITTER.z, SPLITTER.r],
  [0.75, 0.462],
  [0.55, 0.48],
  [0.3, 0.5],
  [0.0, 0.52],
  [-0.3, 0.528],
  [BYPASS_EXIT.z, BYPASS_EXIT.rInner],
  // full as far as the turbine's last stage, which is the widest part of the core, then in to the nozzle
  [-0.8, 0.506],
  [-1.04, 0.496],
  [-1.14, 0.484],
  [-1.19, 0.473],
  [-1.22, 0.463],
  [CORE_EXIT.z, CORE_EXIT.rOuter + 0.012],
];

/** The booster: three stages behind the fan root, between z0 and z1. */
export const BOOSTER = { z0: 0.84, z1: 0.5, stages: 3, rotorZ: [0.77, 0.67, 0.57], statorZ: [0.82, 0.72, 0.62, 0.52] };
/** The high-pressure compressor: nine stages. */
export const HPC = { z0: 0.27, z1: -0.27, stages: 9, rTip0: 0.268, rTip1: 0.236, rHub0: 0.152, rHub1: 0.205, pitch: 0.06 };
export const hpcRotorZ = (k: number): number => HPC.z0 - HPC.pitch * k - 0.016;
export const hpcStatorZ = (k: number): number => HPC.z0 - HPC.pitch * k - 0.044;
const hpcAlong = (z: number) => Math.min(1, Math.max(0, (HPC.z0 - z) / (HPC.z0 - HPC.z1)));
export const hpcTip = (z: number): number => HPC.rTip0 + (HPC.rTip1 - HPC.rTip0) * hpcAlong(z);
export const hpcHub = (z: number): number => HPC.rHub0 + (HPC.rHub1 - HPC.rHub0) * Math.pow(hpcAlong(z), 0.8);

/** The annular combustor, inside its casing. */
export const LINER = { zDome: -0.34, zExit: -0.62, rOuter: 0.322, rInner: 0.212, rMid: 0.267, wall: 0.003, zPrimary: -0.42, zDilution: -0.52, nozzles: 20 };
export const COMBUSTOR_CASE = { z0: -0.28, z1: -0.64, rOuter: 0.36, rInner: 0.17 };
export const HPT = { ngvZ: -0.655, rotorZ: -0.705, rHub: 0.262, rTip: 0.314, discZ0: -0.69, discZ1: -0.72 };
export const LPT = { stages: 4, nozzleZ: [-0.83, -0.9, -0.97, -1.04], rotorZ: [-0.86, -0.93, -1.0, -1.07], rHub0: 0.29, rHub1: 0.31, rTip0: 0.37, rTip1: 0.462 };
export const lptAlong = (z: number): number => Math.min(1, Math.max(0, (-0.8 - z) / 0.3));
export const lptTip = (z: number): number => LPT.rTip0 + (LPT.rTip1 - LPT.rTip0) * lptAlong(z);
export const lptHub = (z: number): number => LPT.rHub0 + (LPT.rHub1 - LPT.rHub0) * lptAlong(z);
export const REAR_FRAME = { z: -1.14 };
/** Where the exhaust gas temperature is measured: between the two turbines. */
export const EGT_PLANE = { z: -0.775 };

/** The outer wall of the core stream from the splitter to the core nozzle, as [z, r] front to back. */
export const CORE_OUTER: [number, number][] = [
  [SPLITTER.z - 0.005, SPLITTER.r - 0.006],
  [0.8, 0.428],
  [0.7, 0.418],
  [BOOSTER.z1, 0.405],
  [0.44, 0.39],
  [0.36, 0.33],
  [HPC.z0, HPC.rTip0],
  [HPC.z1, HPC.rTip1],
  [-0.29, 0.25],
  [-0.31, 0.3],
  [COMBUSTOR_CASE.z0 - 0.04, COMBUSTOR_CASE.rOuter - 0.004],
  [COMBUSTOR_CASE.z1 + 0.04, COMBUSTOR_CASE.rOuter - 0.004],
  [LINER.zExit - 0.005, HPT.rTip + 0.004],
  [HPT.discZ1 - 0.01, HPT.rTip + 0.002],
  [-0.8, LPT.rTip0],
  [-1.1, LPT.rTip1],
  [REAR_FRAME.z, LPT.rTip1],
  [-1.22, 0.445],
  [CORE_EXIT.z, CORE_EXIT.rOuter],
];
/** The inner wall of the core stream: fan hub, booster drum, the inner ducts and drums, the exhaust plug. */
export const CORE_INNER: [number, number][] = [
  [SPLITTER.z, FAN.rHubTE + 0.002],
  [BOOSTER.z0, 0.318],
  [BOOSTER.z1, 0.322],
  [0.44, 0.31],
  [0.36, 0.2],
  [HPC.z0, HPC.rHub0],
  [HPC.z1, HPC.rHub1],
  [-0.29, 0.21],
  [-0.31, 0.19],
  [COMBUSTOR_CASE.z0 - 0.04, COMBUSTOR_CASE.rInner + 0.004],
  [COMBUSTOR_CASE.z1 + 0.04, COMBUSTOR_CASE.rInner + 0.004],
  [LINER.zExit - 0.005, HPT.rHub - 0.004],
  [HPT.discZ1 - 0.01, HPT.rHub],
  [-0.8, LPT.rHub0],
  [-1.1, LPT.rHub1],
  [REAR_FRAME.z, LPT.rHub1],
  [CORE_EXIT.z, CORE_EXIT.rPlug],
];

export const bypassOuterR = (z: number): number => wallRadius(BYPASS_OUTER, z);
export const bypassInnerR = (z: number): number => wallRadius(BYPASS_INNER, z);
export const coreOuterR = (z: number): number => wallRadius(CORE_OUTER, z);
export const coreInnerR = (z: number): number => wallRadius(CORE_INNER, z);

// ───────────────────────────── blading ─────────────────────────────

/** The fan: 24 wide blades, twisted from nearly axial at the root to nearly flat across the stream at the tip. */
export const FAN_BLADES: RowSpec = {
  count: FAN.blades,
  z: FAN.z,
  rInner: 0.3,
  rOuter: FAN.rTip - 0.004,
  chord: [0.2, 0.27],
  thickness: 0.09,
  camber: -0.05,
  stagger: [16 * DEG, 60 * DEG],
  sections: 9,
};

/** Outlet guide vanes: they take the swirl out of the bypass stream behind the fan. */
export const OGV: RowSpec = { count: 44, z: 0.69, rInner: 0.465, rOuter: 0.793, chord: [0.1, 0.12], thickness: 0.1, camber: 0.1, stagger: [-14 * DEG, -12 * DEG], sections: 5 };
/** The fan frame: thick struts across both streams that carry the fan case on the core, and the drive shaft to the gearbox. */
export const FAN_STRUTS = strut(0.42, 0.485, 0.8, 0.2, 0.13, 8, -Math.PI / 2);
export const CORE_STRUTS = strut(0.4, 0.27, 0.37, 0.11, 0.24, 8, -Math.PI / 2);
export const REAR_STRUTS = strut(REAR_FRAME.z, LPT.rHub1 - 0.004, LPT.rTip1 + 0.004, 0.09, 0.22, 12, -Math.PI / 2);

const BOOSTER_ROTOR = [64, 72, 76];
/** The narrowest a wall comes under a blade of the given chord: where a rotor's tip must clear it. */
const narrowest = (wall: (z: number) => number, z: number, chord: number): number => Math.min(wall(z - chord / 2), wall(z), wall(z + chord / 2));
const BOOSTER_STATOR = [70, 78, 84, 96];

export function boosterRotor(k: number): RowSpec {
  const z = BOOSTER.rotorZ[k];
  const c = 0.05 - 0.006 * k;
  return { count: BOOSTER_ROTOR[k], z, rInner: coreInnerR(z) - 0.004, rOuter: narrowest(coreOuterR, z, c) - 0.002, chord: [c, c], thickness: 0.09, camber: -0.07, stagger: [34 * DEG, 50 * DEG] };
}
export function boosterStator(k: number): RowSpec {
  const z = BOOSTER.statorZ[k];
  const c = 0.04 - 0.004 * k;
  return { count: BOOSTER_STATOR[k], z, rInner: coreInnerR(z) + 0.002, rOuter: coreOuterR(z) + 0.004, chord: [c, c], thickness: 0.09, camber: 0.08, stagger: [-22 * DEG, -18 * DEG], phase: 0.02 };
}

const HPC_ROTOR = [38, 53, 60, 68, 75, 82, 82, 80, 76];
const HPC_STATOR = [44, 52, 60, 68, 76, 84, 90, 96, 104];

export function hpcRotor(k: number): RowSpec {
  const z = hpcRotorZ(k);
  const f = k / (HPC.stages - 1);
  const c = 0.034 - 0.016 * f;
  return { count: HPC_ROTOR[k], z, rInner: hpcHub(z) - 0.003, rOuter: narrowest(hpcTip, z, c) - 0.0015, chord: [c, c * 0.85], thickness: 0.1, camber: -0.07, stagger: [(30 + 8 * f) * DEG, (56 - 8 * f) * DEG] };
}
export function hpcStator(k: number): RowSpec {
  const z = hpcStatorZ(k);
  const f = k / (HPC.stages - 1);
  const c = 0.026 - 0.008 * f;
  return { count: HPC_STATOR[k], z, rInner: hpcHub(z) + 0.0015, rOuter: hpcTip(z) + 0.003, chord: [c * 0.9, c], thickness: 0.1, camber: 0.08, stagger: [-24 * DEG, -18 * DEG], phase: 0.04 };
}
/** The inlet guide vanes of the core compressor; they and the first three rows of stators can be turned, as variable stator vanes. */
export const HPC_IGV: RowSpec = { count: 38, z: HPC.z0 + 0.02, rInner: HPC.rHub0 + 0.002, rOuter: HPC.rTip0 + 0.003, chord: [0.03, 0.036], thickness: 0.1, camber: -0.04, stagger: [-6 * DEG, -10 * DEG] };
/** How many of the stator rows (after the inlet guide vanes) are variable. */
export const VSV_ROWS = 3;

export const HPT_NGV: RowSpec = { count: 21, z: HPT.ngvZ, rInner: HPT.rHub - 0.004, rOuter: HPT.rTip + 0.004, chord: [0.05, 0.055], thickness: 0.22, camber: -0.2, stagger: [-38 * DEG, -42 * DEG] };
export const HPT_BLADES: RowSpec = { count: 80, z: HPT.rotorZ, rInner: HPT.rHub - 0.003, rOuter: HPT.rTip - 0.002, chord: [0.034, 0.03], thickness: 0.22, camber: 0.24, stagger: [18 * DEG, 40 * DEG] };

const LPT_NOZZLES = [60, 68, 76, 84];
const LPT_BLADES = [110, 118, 126, 134];
export function lptNozzle(k: number): RowSpec {
  const z = LPT.nozzleZ[k];
  return { count: LPT_NOZZLES[k], z, rInner: lptHub(z) - 0.003, rOuter: lptTip(z) + 0.003, chord: [0.034, 0.04], thickness: 0.16, camber: -0.16, stagger: [-34 * DEG, -40 * DEG] };
}
export function lptBlade(k: number): RowSpec {
  const z = LPT.rotorZ[k];
  return { count: LPT_BLADES[k], z, rInner: lptHub(z) - 0.002, rOuter: narrowest(lptTip, z, 0.03) - 0.002, chord: [0.03, 0.028], thickness: 0.14, camber: 0.18, stagger: [22 * DEG, 44 * DEG], sections: 5 };
}

// ───────────────────────────── the two rotors ─────────────────────────────

const LP_SHAFT_R = 0.045;
export const LP_SHAFT = { r: LP_SHAFT_R, bore: 0.03, z0: 0.97, z1: -1.24 };
export const HP_SHAFT = { r: 0.122, bore: 0.112, z0: 0.47, z1: -0.735 };

/** The spinner, the fan disc and the booster drum on the front of the low-pressure shaft. */
export function spinnerGeometry(): THREE.BufferGeometry {
  return latheZ(
    [
      [1.46, 0],
      [1.43, 0.06],
      [1.36, 0.14],
      [1.27, 0.21],
      [1.18, 0.262],
      [FAN.zLE + 0.02, FAN.rHubLE],
      [FAN.zLE + 0.02, 0.26],
      [1.2, 0.235],
      [1.3, 0.17],
      [1.4, 0.04],
      [1.42, 0],
    ],
    72,
  );
}

/** A white spiral painted on the spinner, so that anyone near the intake can see at a glance whether the fan is turning. */
export function spinnerStripeGeometry(): THREE.BufferGeometry {
  const outside: [number, number][] = [
    [1.46, 0],
    [1.43, 0.06],
    [1.36, 0.14],
    [1.27, 0.21],
    [1.18, 0.262],
    [FAN.zLE + 0.02, FAN.rHubLE],
  ];
  const pts: THREE.Vector3[] = [];
  const z0 = 1.445;
  const z1 = FAN.zLE + 0.05;
  for (let i = 0; i <= 40; i++) {
    const f = i / 40;
    const z = z0 + (z1 - z0) * f;
    pts.push(polar(wallRadius(outside, z) + 0.001, 0.4 + 1.6 * Math.PI * Math.sqrt(f), z));
  }
  return sweepRod(pts, 0.007, 120, 6);
}

export function fanDiscGeometry(): THREE.BufferGeometry {
  // a hair wider than the bore of the shaft that ends in it: walls level with one another flicker
  const bore = LP_SHAFT.bore + 0.0005;
  const parts = [
    latheZ([
      [FAN.zLE + 0.02, FAN.rHubLE],
      [FAN.zTE - 0.01, FAN.rHubTE],
      [FAN.zTE - 0.01, 0.27],
      [FAN.z - 0.02, 0.2],
      [FAN.z - 0.02, 0.09],
      [LP_SHAFT.z0 - 0.04, 0.075],
      [LP_SHAFT.z0 - 0.04, bore],
      [FAN.z + 0.02, bore],
      [FAN.z + 0.02, 0.2],
      [FAN.zLE, 0.26],
    ]),
  ];
  // the booster drum, bolted to the back of the fan disc
  const drum: [number, number][] = [
    [FAN.zTE - 0.01, FAN.rHubTE],
    [BOOSTER.z0, 0.316],
  ];
  for (const z of [0.78, 0.7, 0.6]) drum.push([z, coreInnerR(z) - 0.002]);
  drum.push([BOOSTER.z1 + 0.02, coreInnerR(BOOSTER.z1 + 0.02) - 0.002], [BOOSTER.z1 + 0.02, 0.29], [0.6, 0.292], [0.78, 0.29], [FAN.zTE - 0.03, 0.28]);
  parts.push(latheZ(drum));
  return merge(parts);
}

export function lpShaftGeometry(): THREE.BufferGeometry {
  const s = LP_SHAFT;
  return latheZ([
    [s.z0, s.r],
    [s.z1 + 0.02, s.r],
    [s.z1 + 0.02, 0.07],
    [s.z1, 0.07],
    [s.z1, s.bore],
    [s.z0, s.bore],
  ]);
}

/** The drum of the low-pressure turbine, with a disc under each row of blades and the cone that joins it to the shaft. */
export function lptDrumGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const outer: [number, number][] = [[-0.82, LPT.rHub0 - 0.01]];
  for (const z of [-0.86, -0.93, -1.0, -1.07]) outer.push([z, lptHub(z) - 0.004]);
  outer.push([-1.1, LPT.rHub1 - 0.004], [-1.1, LPT.rHub1 - 0.016]);
  for (let i = outer.length - 2; i >= 1; i--) outer.push([outer[i][0], outer[i][1] - 0.014]);
  outer.push([-0.82, LPT.rHub0 - 0.022]);
  parts.push(latheZ(outer));
  for (const z of LPT.rotorZ) {
    const ro = lptHub(z) - 0.016;
    parts.push(
      latheZ([
        [z + 0.008, ro],
        [z + 0.008, 0.2],
        [z + 0.016, 0.16],
        [z + 0.016, 0.12],
        [z - 0.016, 0.12],
        [z - 0.016, 0.16],
        [z - 0.008, 0.2],
        [z - 0.008, ro],
      ]),
    );
  }
  // the cone from the last disc down to the shaft
  parts.push(
    latheZ([
      [-1.062, 0.125],
      [-1.078, 0.125],
      [-1.13, 0.062],
      [-1.13, LP_SHAFT.r + 0.001],
      [-1.11, LP_SHAFT.r + 0.001],
      [-1.07, 0.1],
    ]),
  );
  return merge(parts);
}

/** The core compressor's drum with its discs, the shaft and the turbine disc: one rotor, turning inside the low-pressure shaft's bearings. */
export function hpDrumGeometry(): THREE.BufferGeometry {
  const wall = 0.01;
  const parts: THREE.BufferGeometry[] = [];
  const outer: [number, number][] = [
    [HP_SHAFT.z0, HP_SHAFT.r],
    [0.36, HP_SHAFT.r],
    [0.31, 0.14],
  ];
  const n = 14;
  for (let i = 0; i <= n; i++) {
    const z = HPC.z0 + ((HPC.z1 - HPC.z0) * i) / n;
    outer.push([z, hpcHub(z)]);
  }
  outer.push([HPC.z1 - 0.01, hpcHub(HPC.z1)], [-0.32, HP_SHAFT.r + 0.01], [-0.36, HP_SHAFT.r]);
  outer.push([-0.36, HP_SHAFT.bore], [HPC.z1 + 0.01, HP_SHAFT.bore + 0.02]);
  for (let i = n; i >= 0; i--) {
    const z = HPC.z0 + ((HPC.z1 - HPC.z0) * i) / n;
    outer.push([z, hpcHub(z) - wall]);
  }
  outer.push([0.31, 0.13], [0.36, HP_SHAFT.bore], [HP_SHAFT.z0, HP_SHAFT.bore]);
  parts.push(latheZ(outer));
  for (let k = 1; k < HPC.stages; k++) {
    const z = hpcRotorZ(k);
    const ro = hpcHub(z) - wall + 0.002;
    parts.push(
      latheZ([
        [z - 0.004, ro],
        [z + 0.004, ro],
        [z + 0.004, 0.15],
        [z + 0.009, 0.14],
        [z + 0.009, HP_SHAFT.r + 0.012],
        [z - 0.009, HP_SHAFT.r + 0.012],
        [z - 0.009, 0.14],
        [z - 0.004, 0.15],
      ]),
    );
  }
  // the shaft through the combustor and the turbine disc
  const t = HPT;
  const zm = (t.discZ0 + t.discZ1) / 2;
  parts.push(
    latheZ([
      [-0.36, HP_SHAFT.r],
      [-0.66, HP_SHAFT.r],
      [zm + 0.016, 0.16],
      [zm + 0.008, 0.21],
      [t.discZ0, 0.235],
      [t.discZ0, t.rHub],
      [t.discZ1, t.rHub],
      [t.discZ1, 0.235],
      [zm - 0.008, 0.21],
      [zm - 0.016, 0.16],
      [HP_SHAFT.z1, HP_SHAFT.r],
      [HP_SHAFT.z1, HP_SHAFT.bore],
      [-0.36, HP_SHAFT.bore],
    ]),
  );
  return merge(parts);
}

/**
 * The bevel gear on the front of the core shaft that drives the accessories,
 * and the shaft that carries the drive out through a strut of the fan frame
 * to the gearbox on the fan case.
 */
export const RADIAL_DRIVE = { z: FAN_STRUTS.z, rBevel: 0.15, yTop: -0.16, yBottom: -0.84, r: 0.016 };
export function bevelGearGeometry(): THREE.BufferGeometry {
  const z = RADIAL_DRIVE.z + 0.035;
  return latheZ(
    [
      [z - 0.012, HP_SHAFT.r],
      [z - 0.012, RADIAL_DRIVE.rBevel + 0.012],
      [z + 0.012, RADIAL_DRIVE.rBevel - 0.012],
      [z + 0.012, HP_SHAFT.r],
    ],
    48,
  );
}
export function radialShaftGeometry(): THREE.BufferGeometry {
  const d = RADIAL_DRIVE;
  return merge([
    placed(cylinder(d.r, d.yTop - d.yBottom, 'y', 14), [0, (d.yTop + d.yBottom) / 2, 0]),
    placed(cylinder(0.034, 0.02, 'y', 24, 0.02), [0, d.yTop, 0]),
    placed(cylinder(0.05, 0.016, 'y', 24), [0, d.yBottom + 0.01, 0]),
  ]);
}

export const BEARINGS: Record<'fan' | 'fanRoller' | 'hpBall' | 'hpRoller' | 'lptRoller', BearingSpec> = {
  fan: { z: 0.9, rShaft: 0.08, rHousing: 0.13, width: 0.03, elements: 16, balls: true },
  fanRoller: { z: 0.81, rShaft: 0.07, rHousing: 0.115, width: 0.028, elements: 18, balls: false },
  hpBall: { z: 0.39, rShaft: HP_SHAFT.r, rHousing: 0.168, width: 0.03, elements: 22, balls: true },
  hpRoller: { z: -0.74, rShaft: LP_SHAFT_R, rHousing: 0.112, width: 0.024, elements: 20, balls: false },
  lptRoller: { z: -1.19, rShaft: LP_SHAFT_R, rHousing: 0.095, width: 0.026, elements: 18, balls: false },
};

// ───────────────────────────── casings ─────────────────────────────

/** The core's own casings: booster case, the front frame, the compressor case, the combustor case and the turbine cases. */
export function coreCasingGeometry(): THREE.BufferGeometry {
  const p: [number, number][] = CORE_OUTER.slice(1, -1).map(([z, r]) => [z, r]);
  const back: [number, number][] = [];
  for (let i = p.length - 1; i >= 0; i--) back.push([p[i][0], p[i][1] + (p[i][0] < COMBUSTOR_CASE.z0 && p[i][0] > COMBUSTOR_CASE.z1 ? 0.012 : 0.008)]);
  return latheZ([...p, ...back], 96);
}

/** Rings that stiffen the compressor case over each row of stators, and the bosses of the variable vanes. */
export function hpcRibsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < HPC.stages; k++) {
    const z = hpcStatorZ(k);
    const r = hpcTip(z) + 0.008;
    parts.push(ring(z + 0.006, z - 0.006, r, r + 0.012, 64));
  }
  return merge(parts);
}

/** The variable stator vanes are turned all together by a ring round the case for each row, moved by an actuator. */
export const VSV = { rods: 24 };
export function vsvRingsGeometry(): { rings: THREE.BufferGeometry; levers: THREE.BufferGeometry } {
  const rings: THREE.BufferGeometry[] = [];
  const levers: THREE.BufferGeometry[] = [];
  const zs = [HPC_IGV.z, ...Array.from({ length: VSV_ROWS }, (_, k) => hpcStatorZ(k))];
  for (const z of zs) {
    const r = hpcTip(z) + 0.04;
    rings.push(new THREE.TorusGeometry(r, 0.006, 6, 72).translate(0, 0, z - 0.018));
    for (let i = 0; i < VSV.rods; i++) {
      const a = (i / VSV.rods) * TAU;
      levers.push(rodBetween(polar(hpcTip(z) + 0.012, a, z), polar(r, a, z - 0.018), 0.003, 5));
    }
  }
  return { rings: merge(rings), levers: merge(levers) };
}

/** The variable bleed valves: doors round the duct behind the booster that open into the bypass stream. */
export const VBV = { count: 12, z: 0.465, r: 0.402, length: 0.075, width: 0.11 };
/** One door, hinged along its front edge, lying closed in the wall of the duct. */
export function vbvDoorGeometry(): THREE.BufferGeometry {
  return box(VBV.width, 0.008, VBV.length).translate(0, 0.004, -VBV.length / 2);
}
export const vbvAngle = (i: number): number => ((i + 0.5) / VBV.count) * TAU;

/** The fan case and the bypass duct's outer wall as far as the reverser: one forged ring with its containment wrap. */
export function fanCaseGeometry(): THREE.BufferGeometry {
  const p: [number, number][] = [
    [1.32, 0.797],
    [FAN.zLE + 0.02, FAN.rTip + 0.004],
    [FAN.zTE - 0.02, FAN.rTip + 0.002],
    [0.8, 0.79],
    [0.5, 0.8],
    [0.17, 0.8],
    [0.17, 0.83],
    [0.4, 0.83],
    [0.5, 0.835],
    [0.8, 0.825],
    [0.9, 0.85],
    [1.2, 0.85],
    [1.25, 0.815],
    [1.32, 0.815],
  ];
  return latheZ(p, 96);
}

/** The splitter and the inner wall of the bypass duct: the fan frame's hub and the inner fixed structure of the reverser. */
export function bypassInnerWallGeometry(): THREE.BufferGeometry {
  const p: [number, number][] = BYPASS_INNER.slice(0, 7).map(([z, r]) => [z, r]);
  p.push([BYPASS_EXIT.z, BYPASS_EXIT.rInner - 0.01], [-0.3, 0.515], [0.0, 0.508], [0.3, 0.488], [0.55, 0.468], [0.75, 0.45], [SPLITTER.z - 0.012, SPLITTER.r - 0.006]);
  return latheZ(p, 96);
}

/**
 * The cowl round the hot end of the core, from the bypass exit to the core nozzle. Behind the
 * turbine case it is itself the wall of the core stream; in front of that it steps out round the
 * case, the struts of the rear frame and the cooling ring.
 */
export function coreCowlGeometry(): THREE.BufferGeometry {
  const p: [number, number][] = BYPASS_INNER.slice(6).map(([z, r]) => [z, r]);
  const zCase = -1.2205;
  p.push([CORE_EXIT.z, CORE_EXIT.rOuter], [zCase, 0.4452], [zCase, 0.4545], [-1.19, 0.4675], [-1.14, 0.476], [-1.04, 0.487], [-0.8, 0.496], [BYPASS_EXIT.z, BYPASS_EXIT.rInner - 0.01]);
  return latheZ(p, 96);
}

/** The plug in the core nozzle, and the turbine rear frame's hub. */
export function plugGeometry(): THREE.BufferGeometry {
  return latheZ(
    [
      [REAR_FRAME.z + 0.03, LPT.rHub1 - 0.004],
      [-1.22, 0.3],
      [CORE_EXIT.z, CORE_EXIT.rPlug],
      [-1.5, 0.22],
      [-1.65, 0.12],
      [CORE_EXIT.zPlug, 0],
      [-1.6, 0],
      [-1.5, 0.12],
      [CORE_EXIT.z + 0.04, 0.24],
      [REAR_FRAME.z + 0.03, 0.27],
    ],
    72,
  );
}

/** Inner casings: the hub of the core's front frame and the shaft tunnel through the combustor. */
export function innerCasingsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // the front frame's hub, joining the booster's inner wall to the compressor's, and the web that holds the core's ball bearing
  parts.push(
    latheZ([
      [0.5, 0.315],
      [0.44, 0.305],
      [0.36, 0.195],
      [0.3, 0.157],
      [0.3, 0.17],
      [0.36, 0.208],
      [0.44, 0.293],
      [0.5, 0.302],
    ]),
  );
  const hb = BEARINGS.hpBall;
  parts.push(ring(hb.z + 0.012, hb.z - 0.012, hb.rHousing, 0.236));
  // the web in the turbine rear frame that holds the last bearing
  parts.push(ring(BEARINGS.lptRoller.z + 0.012, BEARINGS.lptRoller.z - 0.012, BEARINGS.lptRoller.rHousing, 0.27));
  // the inner wall of the combustor case: the diffuser's hub, the combustor's inner wall, the turbine's inner seal
  const inner = CORE_INNER.slice(7, 12).map(([z, r]) => [z, r] as [number, number]);
  const back: [number, number][] = [];
  for (let i = inner.length - 1; i >= 0; i--) back.push([inner[i][0], inner[i][1] - 0.008]);
  parts.push(latheZ([...inner, ...back]));
  // the forward sump round the fan bearings
  parts.push(
    latheZ([
      [0.95, 0.14],
      [0.95, 0.125],
      [0.78, 0.115],
      [0.62, 0.27],
      [0.6, 0.285],
      [0.6, 0.3],
      [0.64, 0.29],
      [0.8, 0.13],
      [0.93, 0.145],
    ]),
  );
  return merge(parts);
}

/** Outside of the nacelle: the intake cowl, the fan cowl doors and the reverser's translating sleeve. */
export const NACELLE = { zInlet: 0.84, zSleeve: 0.17, travel: 0.42, rMax: 0.945 };

export function inletCowlGeometry(): THREE.BufferGeometry {
  const lip = FAN.zLip;
  return latheZ(
    [
      [1.32, 0.797],
      [1.35, BYPASS_OUTER[3][1]],
      [1.52, 0.812],
      [1.59, 0.832],
      [lip, 0.862],
      [lip + 0.006, 0.88],
      [lip - 0.01, 0.9],
      [1.5, 0.928],
      [1.3, 0.942],
      [1.0, NACELLE.rMax],
      [NACELLE.zInlet, NACELLE.rMax],
      [NACELLE.zInlet, 0.93],
      [1.2, 0.86],
      [1.25, 0.818],
      [1.32, 0.818],
    ],
    96,
  );
}

export function fanCowlGeometry(): THREE.BufferGeometry {
  return latheZ(
    [
      [NACELLE.zInlet - 0.004, NACELLE.rMax],
      [0.5, NACELLE.rMax - 0.002],
      [NACELLE.zSleeve + 0.004, NACELLE.rMax - 0.006],
      [NACELLE.zSleeve + 0.004, NACELLE.rMax - 0.02],
      [0.5, NACELLE.rMax - 0.016],
      [NACELLE.zInlet - 0.004, NACELLE.rMax - 0.014],
    ],
    96,
  );
}

/** The translating sleeve, at its stowed position: the outer skin of the aft nacelle and the outer wall of the bypass duct to the nozzle. */
export function sleeveGeometry(): THREE.BufferGeometry {
  const z0 = NACELLE.zSleeve;
  return latheZ(
    [
      [z0, 0.8],
      [-0.1, 0.79],
      [BYPASS_EXIT.z, BYPASS_EXIT.rOuter],
      [BYPASS_EXIT.z, BYPASS_EXIT.rOuter + 0.008],
      [-0.38, 0.81],
      [-0.2, 0.9],
      [-0.02, 0.93],
      [z0 - 0.06, NACELLE.rMax - 0.008],
      [z0, NACELLE.rMax - 0.008],
      [z0, 0.9],
      [z0 - 0.02, 0.9],
      [z0 - 0.02, 0.878],
      [z0 - CASCADES.length - 0.02, 0.878],
      [z0 - CASCADES.length - 0.02, 0.808],
      [z0 - 0.02, 0.808],
    ],
    96,
  );
}

/** The cascades: rows of curved vanes in a ring of boxes round the fan case, hidden inside the sleeve until it runs aft. */
export const CASCADES = { z0: 0.17, length: 0.36, rInner: 0.815, rOuter: 0.865, boxes: 16, vanes: 10 };
export function cascadeGeometry(): THREE.BufferGeometry {
  const c = CASCADES;
  const parts: THREE.BufferGeometry[] = [];
  // the frames, axial and round; the axial ones end a hair inside the rings: faces level with one another flicker
  for (let i = 0; i < c.boxes; i++) {
    const a = (i / c.boxes) * TAU;
    const mid = polar((c.rInner + c.rOuter) / 2, a, c.z0 - c.length / 2);
    parts.push(placed(box(0.012, c.rOuter - c.rInner, c.length - 0.001), [mid.x, mid.y, mid.z], [0, 0, a - Math.PI / 2]));
  }
  parts.push(ring(c.z0, c.z0 - 0.02, c.rInner, c.rOuter + 0.012, 96));
  parts.push(ring(c.z0 - c.length + 0.02, c.z0 - c.length, c.rInner, c.rOuter, 96));
  // the turning vanes: each a curved ring segment, leaning forward
  for (let k = 0; k < c.vanes; k++) {
    const z = c.z0 - 0.04 - ((c.length - 0.06) * k) / (c.vanes - 1);
    parts.push(
      latheZ(
        [
          [z, c.rInner + 0.002],
          [z + 0.004, c.rInner + 0.002],
          [z + 0.02, c.rOuter - 0.004],
          [z + 0.016, c.rOuter - 0.004],
        ],
        96,
      ),
    );
  }
  return merge(parts);
}

/** The blocker doors: hinged at the front of the sleeve's inner skin; as it runs aft, links pull them down across the bypass duct. */
export const BLOCKERS = { count: 12, hingeZ: NACELLE.zSleeve - 0.012, hingeR: 0.792, length: 0.29, stowed: 2 * DEG, deployed: 70 * DEG };
/** Where the doors sit round the duct: evenly, one at the bottom, and none at the top, where the bifurcation crosses the duct. */
export const blockerAngles = (): number[] => Array.from({ length: BLOCKERS.count }, (_, i) => -Math.PI / 2 + (i * TAU) / BLOCKERS.count).filter((a) => Math.abs(Math.cos(a - Math.PI / 2) - 1) > 1e-6);
/** One door, lying aft from its hinge at the origin along -Z, curved to the duct; it swings about the X axis. */
export function blockerDoorGeometry(): THREE.BufferGeometry {
  const b = BLOCKERS;
  const half0 = (Math.PI * b.hingeR) / b.count - 0.006;
  const half1 = (Math.PI * (b.hingeR - b.length * Math.sin(b.deployed))) / b.count - 0.004;
  const shape = new THREE.Shape();
  shape.moveTo(-half0, 0);
  shape.lineTo(half0, 0);
  shape.lineTo(half1, -b.length);
  shape.lineTo(-half1, -b.length);
  shape.closePath();
  // lying in the plane y = 0 (the duct wall), across x, running aft along -z
  return extrude(shape, 0.012, 0.002, 2).rotateX(Math.PI / 2).translate(0, 0.006, 0);
}

/** Hydraulic actuators that drive the sleeve: the cylinders sit on the fixed structure, the rods push the sleeve. */
export const REV_ACTUATORS = { angles: [30 * DEG, 150 * DEG, 210 * DEG, 330 * DEG], r: 0.885, z0: 0.2, length: 0.3 };
export function reverserActuatorGeometry(): { cylinders: THREE.BufferGeometry; rods: THREE.BufferGeometry } {
  const a = REV_ACTUATORS;
  const cyl: THREE.BufferGeometry[] = [];
  const rods: THREE.BufferGeometry[] = [];
  for (const ang of a.angles) {
    cyl.push(rodBetween(polar(a.r, ang, a.z0 + 0.05), polar(a.r, ang, a.z0 - a.length + 0.08), 0.018, 12));
    rods.push(rodBetween(polar(a.r, ang, a.z0 - a.length + 0.1), polar(a.r, ang, NACELLE.zSleeve - 0.33), 0.008, 8));
  }
  return { cylinders: merge(cyl), rods: merge(rods) };
}

/** The pylon fairing over the top of the engine, and the upper bifurcation that carries it through the bypass duct to the core. */
/** The pylon's side outline, as (z, y) running round it. */
const PYLON: [number, number][] = [
  [0.95, 0.94],
  [0.95, 1.12],
  [0.7, 1.5],
  [-0.9, 1.5],
  [-1.15, 1.28],
  // the foot reaches into the core cowl, and is cut to its round
  [-1.15, 0.459],
  [-1.04, 0.473],
  [-0.8, 0.483],
  [-0.52, 0.487],
  [-0.52, 0.94],
];
export const PYLON_HALF_WIDTH = 0.1;

/** A polygon moved in by d all round (each corner along its bisector): good enough for a small inset of a simple outline. */
function inset(pts: [number, number][], d: number): [number, number][] {
  const n = pts.length;
  // the sign of the area says which side is inside
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % n];
    area += x0 * y1 - x1 * y0;
  }
  const side = area > 0 ? 1 : -1;
  return pts.map(([x, y], i) => {
    const [xp, yp] = pts[(i + n - 1) % n];
    const [xn, yn] = pts[(i + 1) % n];
    const e0 = new THREE.Vector2(x - xp, y - yp).normalize();
    const e1 = new THREE.Vector2(xn - x, yn - y).normalize();
    // inward normals of the two edges (left of the direction of travel for an anticlockwise outline)
    const n0 = new THREE.Vector2(-e0.y, e0.x).multiplyScalar(side);
    const n1 = new THREE.Vector2(-e1.y, e1.x).multiplyScalar(side);
    const b = n0.clone().add(n1).normalize();
    const k = d / Math.max(0.3, b.dot(n0));
    return [x + b.x * k, y + b.y * k];
  });
}

/** A box-section strut drawn in (z, y) and extruded across x: hollow, as the real pylon is. */
function sideExtrusion(outline: [number, number][], halfWidth: number, bevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  // the shape's x becomes the engine's z; its extrusion runs across x
  return extrude(shape, 2 * (halfWidth - bevel), bevel, 4)
    .translate(0, 0, -(halfWidth - bevel))
    .rotateY(-Math.PI / 2);
}

export function pylonGeometry(): THREE.BufferGeometry {
  const w = PYLON_HALF_WIDTH;
  // it stands on the core cowl, and ends half-way into the cowl's wall
  const cowl: [number, number][] = BYPASS_INNER.slice(6).map(([z, r]) => [z, r - 0.005]);
  const [front, back] = [BYPASS_EXIT.z + 0.1, CORE_EXIT.z];
  const inCowl = latheZ([[front, 0], [front, cowl[0][1]], ...cowl, [back, 0]], 96);
  return subtract(sideExtrusion(PYLON, w, 0.012), sideExtrusion(inset(PYLON, 0.03), w - 0.02, 0.004), inCowl);
}
const BIFURCATION: [number, number][] = [
  [0.3, 0.5],
  [0.32, 0.65],
  [0.3, 0.8],
  [-0.45, 0.79],
  [-0.48, 0.53],
];
/** A hollow fairing: the bleed duct and the services run through it. */
export function bifurcationGeometry(): THREE.BufferGeometry {
  return subtract(sideExtrusion(BIFURCATION, 0.05, 0.02), sideExtrusion(inset(BIFURCATION, 0.014), 0.038, 0.004));
}

/** The fan cowl doors are hinged at the top; these are the latches along the bottom. */
export function latchGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const z of [0.72, 0.5, 0.28]) parts.push(placed(box(0.05, 0.012, 0.09), [0, -NACELLE.rMax - 0.002, z]));
  return merge(parts);
}

// ───────────────────────────── combustor and turbines ─────────────────────────────

/** Outside of the liner, from the outer rim of its exit round the dome to the inner rim, as [z, r]. */
const LINER_COLD: [number, number][] = [
  [LINER.zExit, HPT.rTip - 0.002],
  [-0.59, 0.318],
  [-0.56, LINER.rOuter],
  [-0.37, LINER.rOuter],
  [-0.352, 0.308],
  [-0.343, 0.29],
  [LINER.zDome, LINER.rMid],
  [-0.343, 0.244],
  [-0.352, 0.226],
  [-0.37, LINER.rInner],
  [-0.56, LINER.rInner],
  [-0.59, 0.236],
  [LINER.zExit, HPT.rHub + 0.002],
];
const LINER_HOT_INNER: [number, number][] = [
  [LINER.zExit, HPT.rHub + 0.002 + LINER.wall],
  [-0.59, 0.236 + LINER.wall],
  [-0.56, LINER.rInner + LINER.wall],
  [-0.37, LINER.rInner + LINER.wall],
  [-0.354, 0.227 + LINER.wall * 0.6],
  [-0.346, 0.245],
  [LINER.zDome - LINER.wall, LINER.rMid],
];
const LINER_HOT_OUTER: [number, number][] = [
  [LINER.zDome - LINER.wall, LINER.rMid],
  [-0.346, 0.289],
  [-0.354, 0.307 - LINER.wall * 0.6],
  [-0.37, LINER.rOuter - LINER.wall],
  [-0.56, LINER.rOuter - LINER.wall],
  [-0.59, 0.318 - LINER.wall],
  [LINER.zExit, HPT.rTip - 0.002 - LINER.wall],
];

/** The space inside the liner, as its inner and outer wall, each from the dome back to the exit. */
export function linerProfile(): { inner: [number, number][]; outer: [number, number][] } {
  return { inner: [...LINER_HOT_INNER].reverse(), outer: [...LINER_HOT_OUTER] };
}

export function linerGeometry(): THREE.BufferGeometry {
  const L = LINER;
  const body = latheZ([...LINER_COLD, ...LINER_HOT_INNER, ...LINER_HOT_OUTER.slice(1)], 120);
  const cutters: THREE.BufferGeometry[] = [];
  for (let i = 0; i < L.nozzles; i++) {
    const a = nozzleAngle(i);
    cutters.push(placed(cylinder(0.019, 0.05, 'z', 14), [L.rMid * Math.cos(a), L.rMid * Math.sin(a), L.zDome]));
  }
  const radial = (z: number, r: number, count: number, phase: number) => {
    for (let i = 0; i < count; i++) {
      const a = phase + (i / count) * TAU;
      cutters.push(rodBetween(polar(0.19, a, z), polar(0.345, a, z), r, 8));
    }
  };
  radial(L.zPrimary, 0.01, 40, 0);
  radial(L.zDilution, 0.016, 20, TAU / 40);
  return subtract(body, merge(cutters));
}

export const nozzleAngle = (i: number): number => ((i + 0.5) / LINER.nozzles) * TAU;

/** The fuel manifold: a ring round the combustor case, feeding the nozzles through the case. */
export const MANIFOLD = { r: 0.405, z: -0.315, tube: 0.009 };
export function nozzlePath(i: number): THREE.Vector3[] {
  const a = nozzleAngle(i);
  return [polar(MANIFOLD.r, a, MANIFOLD.z), polar(0.385, a, MANIFOLD.z - 0.008), polar(0.37, a, -0.3), polar(0.33, a, -0.3), polar(LINER.rMid + 0.004, a, -0.315), polar(LINER.rMid, a, LINER.zDome + 0.004)];
}
export function fuelNozzlesGeometry(): { stems: THREE.BufferGeometry; tips: THREE.BufferGeometry } {
  const stems: THREE.BufferGeometry[] = [];
  const tips: THREE.BufferGeometry[] = [];
  for (let i = 0; i < LINER.nozzles; i++) {
    const a = nozzleAngle(i);
    stems.push(sweepRod(nozzlePath(i), 0.0065, 20, 8));
    // a flange on the case, and the swirler round the tip in the dome
    stems.push(placed(cylinder(0.018, 0.01, 'x', 12), [0, 0, 0]).rotateZ(a).translate(...polar(0.375, a, -0.3).toArray()));
    const c = polar(LINER.rMid, a, LINER.zDome + 0.006);
    tips.push(placed(cylinder(0.01, 0.024, 'z', 12), [c.x, c.y, c.z]));
    tips.push(new THREE.TorusGeometry(0.016, 0.0035, 6, 16).translate(c.x, c.y, LINER.zDome - 0.003));
  }
  return { stems: merge(stems), tips: merge(tips) };
}
export function manifoldGeometry(): THREE.BufferGeometry {
  return new THREE.TorusGeometry(MANIFOLD.r, MANIFOLD.tube, 10, 96).translate(0, 0, MANIFOLD.z);
}

/** The two igniter plugs, low on either side of the combustor case. */
export const IGNITER = { z: -0.43, angles: [-60 * DEG, -120 * DEG], rTip: 0.318, rTop: 0.43 };
export function igniterGeometry(): { body: THREE.BufferGeometry; insulator: THREE.BufferGeometry } {
  const body: THREE.BufferGeometry[] = [];
  const ins: THREE.BufferGeometry[] = [];
  for (const a of IGNITER.angles) {
    body.push(rodBetween(polar(IGNITER.rTip, a, IGNITER.z), polar(0.375, a, IGNITER.z), 0.008, 12));
    body.push(rodBetween(polar(0.37, a, IGNITER.z), polar(0.392, a, IGNITER.z), 0.016, 6));
    ins.push(rodBetween(polar(0.392, a, IGNITER.z), polar(IGNITER.rTop, a, IGNITER.z), 0.01, 12));
  }
  return { body: merge(body), insulator: merge(ins) };
}

/** Thermocouples between the turbines, on a harness round the case. */
export function egtProbesGeometry(): { probes: THREE.BufferGeometry; harness: THREE.BufferGeometry } {
  const probes: THREE.BufferGeometry[] = [];
  const z = EGT_PLANE.z;
  const rc = coreOuterR(z) + 0.008;
  for (let i = 0; i < 9; i++) {
    const a = ((i + 0.5) / 9) * TAU;
    probes.push(rodBetween(polar(coreInnerR(z) + 0.02, a, z), polar(rc + 0.02, a, z), 0.004, 8));
    probes.push(rodBetween(polar(rc, a, z), polar(rc + 0.028, a, z), 0.011, 6));
  }
  return { probes: merge(probes), harness: new THREE.TorusGeometry(rc + 0.034, 0.005, 8, 96).translate(0, 0, z) };
}

/** The case's cooling: a ring manifold that sprays fan air on the turbine case to keep the blade tips close. */
export function clearanceManifoldGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const z of [-0.86, -0.95, -1.04]) parts.push(new THREE.TorusGeometry(lptTip(z) + 0.03, 0.009, 8, 96).translate(0, 0, z));
  return merge(parts);
}

// ───────────────────────────── accessories ─────────────────────────────

/** The accessory gearbox: a curved casting under the fan case, driven by the radial shaft through the bottom strut. */
export const GEARBOX = { z0: 0.8, z1: 0.48, rIn: 0.84, rOut: 0.912, span: 39 * DEG, centre: -90 * DEG };
export function gearboxGeometry(): THREE.BufferGeometry {
  const g = GEARBOX;
  const shape = new THREE.Shape();
  const a0 = g.centre - g.span;
  const a1 = g.centre + g.span;
  shape.absarc(0, 0, g.rOut, a0, a1, false);
  shape.absarc(0, 0, g.rIn, a1, a0, true);
  shape.closePath();
  return extrude(shape, g.z0 - g.z1, 0.006, 32).translate(0, 0, g.z1);
}
/** Where each accessory sits on the gearbox: an angle round the engine, and on the front or the back face. */
export const ACCESSORY = {
  generator: { a: -122 * DEG, front: false, r: 0.068, length: 0.24 },
  starter: { a: -104 * DEG, front: false, r: 0.05, length: 0.19 },
  fuelPump: { a: -78 * DEG, front: false, r: 0.042, length: 0.13 },
  oilPump: { a: -63 * DEG, front: false, r: 0.036, length: 0.1 },
};
const ACC_R = (GEARBOX.rIn + GEARBOX.rOut) / 2;
/** The transfer gearbox: where the radial shaft from the core turns the drive along to the accessory gearbox. */
export const TGB = { z: 0.42, r: 0.862 };
export function transferGearboxGeometry(): THREE.BufferGeometry {
  const c = polar(TGB.r, -90 * DEG, TGB.z);
  return merge([extrude(roundedRect(0.09, 0.05, 0.012), 0.12, 0.004, 4).translate(c.x, c.y, TGB.z - 0.05), placed(cylinder(0.022, 0.08, 'z', 14), [c.x, c.y, GEARBOX.z1 - 0.01])]);
}
function accessoryAt(k: keyof typeof ACCESSORY): { centre: THREE.Vector3; dir: number; spec: (typeof ACCESSORY)[keyof typeof ACCESSORY] } {
  const s = ACCESSORY[k];
  const dir = s.front ? 1 : -1;
  const z = (s.front ? GEARBOX.z0 : GEARBOX.z1) + (dir * s.length) / 2;
  return { centre: polar(ACC_R, s.a, z), dir, spec: s };
}
export function accessoryEnd(k: keyof typeof ACCESSORY): THREE.Vector3 {
  const { centre, dir, spec } = accessoryAt(k);
  return centre.clone().add(v3(0, 0, (dir * spec.length) / 2));
}

/** The air turbine starter, with its inlet elbow for the duct from the start valve. */
export function starterGeometry(): { body: THREE.BufferGeometry; inlet: THREE.BufferGeometry } {
  const { centre, spec } = accessoryAt('starter');
  const body = merge([
    placed(cylinder(spec.r, spec.length * 0.6, 'z', 32), [centre.x, centre.y, centre.z + 0.2 * spec.length]),
    placed(cylinder(spec.r * 0.9, spec.length * 0.4, 'z', 32, spec.r * 1.18), [centre.x, centre.y, centre.z - 0.3 * spec.length]),
  ]);
  const end = centre.clone().add(v3(0, 0, -0.5 * spec.length));
  const inlet = sweepPipe([end.clone().add(v3(0, 0, 0.02)), end.clone().add(v3(0, 0, -0.03)), STARTER_INLET], 0.032, 0.026, 16, 20);
  return { body, inlet };
}
/** where the start-air duct meets the starter's inlet elbow */
export const STARTER_INLET = polar(0.9, -112 * DEG, 0.25);

/** The integrated drive generator: a constant-speed drive and the alternator in one, with its own oil. */
export function generatorGeometry(): THREE.BufferGeometry {
  const { centre, spec } = accessoryAt('generator');
  return merge([
    placed(cylinder(spec.r, spec.length * 0.7, 'z', 32), [centre.x, centre.y, centre.z + 0.12 * spec.length]),
    placed(cylinder(spec.r * 0.85, spec.length * 0.3, 'z', 32), [centre.x, centre.y, centre.z - 0.32 * spec.length]),
    placed(box(0.04, 0.03, 0.06), [centre.x - 0.05, centre.y + 0.03, centre.z]),
  ]);
}

export function oilPumpGeometry(): THREE.BufferGeometry {
  const { centre, spec } = accessoryAt('oilPump');
  return merge([placed(cylinder(spec.r, spec.length, 'z', 20), [centre.x, centre.y, centre.z]), placed(box(0.06, 0.04, 0.05), [centre.x, centre.y - spec.r, centre.z])]);
}

/** The engine-driven fuel pump, and on it the fuel metering unit that the control sets. */
export function fuelPumpGeometry(): { pump: THREE.BufferGeometry; fmu: THREE.BufferGeometry } {
  const { centre, spec } = accessoryAt('fuelPump');
  const pump = placed(cylinder(spec.r, spec.length, 'z', 24), [centre.x, centre.y, centre.z]);
  const f = FMU_POS();
  const fmu = extrude(roundedRect(0.07, 0.12, 0.012), 0.1, 0.003, 6)
    .rotateZ(FMU_ANGLE)
    .translate(f.x, f.y, f.z - 0.05);
  return { pump, fmu };
}
const FMU_ANGLE = -70 * DEG;
export const FMU_POS = (): THREE.Vector3 => polar(ACC_R, FMU_ANGLE, 0.255);
export const fmuOutlet = (): THREE.Vector3 => polar(ACC_R - 0.045, FMU_ANGLE - 0.02, 0.24);

/** The oil tank, on the right of the fan case. */
export const OIL_TANK = { a: -20 * DEG, z0: 0.68, z1: 0.38, r: 0.885, w: 0.09, h: 0.16 };
export function oilTankGeometry(): { tank: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const t = OIL_TANK;
  const c = polar(t.r, t.a, 0);
  const tank = extrude(roundedRect(t.w, t.h, 0.035), t.z0 - t.z1, 0.008, 8)
    .rotateZ(t.a)
    .translate(c.x, c.y, t.z1);
  const capPos = polar(t.r + t.w / 2 + 0.01, t.a, t.z0 - 0.06);
  const cap = placed(cylinder(0.018, 0.022, 'x', 14), [0, 0, 0]).rotateZ(t.a).translate(capPos.x, capPos.y, capPos.z);
  return { tank, cap };
}

/** The electronic engine control: a box on the left of the fan case, cooled by the air round it. */
export const EEC = { a: 200 * DEG, z0: 0.72, z1: 0.44, r: 0.885, w: 0.08, h: 0.22 };
export function eecGeometry(): { box: THREE.BufferGeometry; plugs: THREE.BufferGeometry } {
  const e = EEC;
  const c = polar(e.r, e.a, 0);
  const body = extrude(roundedRect(e.w, e.h, 0.01), e.z0 - e.z1, 0.004, 4)
    .rotateZ(e.a)
    .translate(c.x, c.y, e.z1);
  const plugs: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) {
    const p = polar(e.r, e.a + (k - 1) * 0.05, e.z1 - 0.012);
    plugs.push(placed(cylinder(0.016, 0.024, 'z', 14), [p.x, p.y, p.z]));
  }
  return { box: body, plugs: merge(plugs) };
}

/** The ignition exciters on the fan case, and their leads to the plugs. */
export const EXCITER = { a: -40 * DEG, z: 0.62, r: 0.88 };
export function exciterGeometry(): THREE.BufferGeometry {
  const c = polar(EXCITER.r, EXCITER.a, EXCITER.z);
  return extrude(roundedRect(0.07, 0.1, 0.01), 0.16, 0.003, 4).rotateZ(EXCITER.a).translate(c.x, c.y, c.z - 0.08);
}
export function igniterLeadPaths(): THREE.Vector3[][] {
  return IGNITER.angles.map((a, i) => {
    const start = polar(EXCITER.r - 0.03, EXCITER.a + (i - 0.5) * 0.04, EXCITER.z - 0.09);
    return [start, polar(0.84, -62 * DEG, 0.5), polar(0.8, -90 * DEG + (i - 0.5) * 0.02, 0.35), polar(0.5, -90 * DEG + (i - 0.5) * 0.02, 0.34), polar(0.45, -90 * DEG + (a + Math.PI / 2) * 0.5, 0.0), polar(IGNITER.rTop + 0.02, a, IGNITER.z + 0.05), polar(IGNITER.rTop, a, IGNITER.z)];
  });
}

/** The core's bleed valve, high on the compressor case, and the duct from it up through the bifurcation to the aircraft. */
export const BLEED_VALVE = { z: -0.2, a: 90 * DEG, r: 0.29 };
export function bleedDuctPath(): THREE.Vector3[] {
  return [polar(BLEED_VALVE.r, BLEED_VALVE.a, BLEED_VALVE.z), v3(0, 0.36, -0.2), v3(0, 0.52, -0.16), v3(0, 0.8, -0.1), v3(0, 1.05, -0.12), v3(0, 1.3, -0.25), v3(0, 1.45, -0.45)];
}
export function bleedValveGeometry(): THREE.BufferGeometry {
  const p = polar(BLEED_VALVE.r + 0.06, BLEED_VALVE.a, BLEED_VALVE.z);
  return merge([placed(cylinder(0.045, 0.05, 'y', 20), [p.x, p.y, p.z]), placed(box(0.04, 0.04, 0.08), [p.x + 0.05, p.y, p.z])]);
}
/** The start-air duct: from the aircraft's bleed duct in the pylon, round the fan case to the start valve and the starter. */
export function startDuctPath(): THREE.Vector3[] {
  return [PYLON_PORT.clone().add(v3(0.03, 0, 0)), v3(-0.08, 1.06, 0.5), v3(-0.16, 0.89, 0.42), polar(0.89, 140 * DEG, 0.34), polar(0.89, 185 * DEG, 0.3), polar(0.89, 220 * DEG, 0.27), polar(0.9, 238 * DEG, 0.25), STARTER_INLET];
}
export const START_VALVE = { a: 185 * DEG, z: 0.3, r: 0.89 };
export function startValveGeometry(): { body: THREE.BufferGeometry; actuator: THREE.BufferGeometry } {
  const v = START_VALVE;
  const c = polar(v.r, v.a, v.z);
  const body = merge([
    placed(cylinder(0.038, 0.06, 'y', 20), [0, 0, 0])
      .rotateZ(v.a)
      .translate(c.x, c.y, c.z),
  ]);
  const a = polar(v.r + 0.01, v.a, v.z + 0.06);
  const actuator = placed(box(0.05, 0.04, 0.06), [a.x, a.y, a.z]);
  return { body, actuator };
}

// ───────────────────────────── pipes ─────────────────────────────

export const pipe = (path: THREE.Vector3[], r = 0.008): THREE.BufferGeometry => sweepRod(path, r, Math.max(12, path.length * 8), 8);

/** Fuel: from the test cell's supply down the pylon to the pump, through the metering unit, through the fan frame to the manifold. */
export function fuelPaths(): Record<'supply' | 'pumpToFmu' | 'toManifold', THREE.Vector3[]> {
  const pumpIn = accessoryEnd('fuelPump');
  const out = fmuOutlet();
  return {
    supply: [v3(0.12, 1.5, 0.2), v3(0.14, 1.12, 0.34), v3(0.18, 0.9, 0.36), polar(0.895, 40 * DEG, 0.33), polar(0.895, 0, 0.31), polar(0.895, -40 * DEG, 0.3), polar(0.9, -70 * DEG, 0.31), pumpIn.clone().add(v3(0.02, -0.02, -0.02)), pumpIn],
    pumpToFmu: [pumpIn, FMU_POS().add(v3(0, 0, 0.05))],
    toManifold: [out, polar(0.8, -88 * DEG, 0.36), polar(0.6, -90 * DEG, 0.37), polar(0.47, -90 * DEG, 0.37), polar(0.44, -91 * DEG, 0.25), polar(0.44, -91 * DEG, -0.15), polar(0.43, -91 * DEG, -0.27), polar(MANIFOLD.r, -91 * DEG, MANIFOLD.z)],
  };
}

/** Oil: tank to pump, pump to the forward sump through the bottom strut and to the aft sump along the core, and back. */
export function oilPaths(): Record<'tankToPump' | 'toForward' | 'toAft' | 'scavenge' | 'toTank', THREE.Vector3[]> {
  const t = OIL_TANK;
  const pump = accessoryEnd('oilPump');
  const tankOut = polar(t.r - 0.03, t.a - 0.05, t.z1 + 0.04);
  return {
    tankToPump: [tankOut, polar(0.86, -45 * DEG, t.z1 + 0.06), polar(0.86, -68 * DEG, pump.z + 0.02), pump],
    toForward: [pump, polar(0.82, -80 * DEG, 0.47), polar(0.8, -90 * DEG, 0.47), polar(0.5, -90 * DEG, 0.47), polar(0.33, -90 * DEG, 0.47), polar(0.2, -90 * DEG, 0.62), polar(0.15, -90 * DEG, 0.82)],
    toAft: [polar(0.5, -90 * DEG, 0.47), polar(0.45, -94 * DEG, 0.2), polar(0.44, -94 * DEG, -0.4), polar(0.46, -94 * DEG, -0.8), polar(0.475, -94 * DEG, REAR_FRAME.z), polar(0.2, -94 * DEG, REAR_FRAME.z), polar(0.1, -94 * DEG, BEARINGS.lptRoller.z)],
    scavenge: [polar(0.15, -88 * DEG, 0.78), polar(0.3, -88 * DEG, 0.5), polar(0.5, -90 * DEG, 0.5), polar(0.8, -90 * DEG, 0.5), polar(0.86, -90 * DEG, GEARBOX.z1 + 0.02)],
    toTank: [polar(0.915, -80 * DEG, GEARBOX.z0 - 0.04), polar(0.9, -50 * DEG, 0.66), polar(t.r - 0.02, t.a - 0.04, t.z0 - 0.04)],
  };
}

// ───────────────────────────── the test cell ─────────────────────────────

/** The floor of the test cell, below the engine's axis. */
export const FLOOR_Y = -1.75;
/** The thrust frame: a beam frame hung from the ceiling on flexures, to which the engine is bolted by its pylon; a load cell takes the thrust. */
export const FRAME = { y: 1.58, x: 0.34, beam: 0.14, z0: -1.25, z1: 1.0, ceiling: 2.15 };

export function thrustFrameGeometry(): { frame: THREE.BufferGeometry; flexures: THREE.BufferGeometry; loadCell: THREE.BufferGeometry; ceiling: THREE.BufferGeometry } {
  const f = FRAME;
  const b = f.beam;
  const frame: THREE.BufferGeometry[] = [];
  const flex: THREE.BufferGeometry[] = [];
  const len = f.z1 - f.z0;
  const zc = (f.z0 + f.z1) / 2;
  for (const s of [1, -1]) frame.push(placed(box(b, b, len), [s * f.x, f.y, zc]));
  for (const z of [f.z0 + b / 2, -0.4, 0.45, f.z1 - b / 2]) frame.push(placed(box(2 * f.x + b, b * 0.8, b * 0.8), [0, f.y, z]));
  // the mounting plate the pylon is bolted to
  frame.push(placed(box(0.3, 0.05, 1.5), [0, f.y - b / 2 - 0.02, -0.15]));
  // four flexure plates: stiff vertically, free fore and aft
  for (const s of [1, -1])
    for (const z of [f.z0 + 0.2, f.z1 - 0.2]) {
      flex.push(placed(box(0.12, f.ceiling - f.y - b / 2, 0.012), [s * f.x, (f.ceiling + f.y + b / 2) / 2, z]));
    }
  // the load cell between the frame and the ceiling structure, ahead of the engine
  const loadCell = merge([
    rodBetween(v3(0, f.y, f.z1), v3(0, f.y, f.z1 + 0.35), 0.022, 12),
    placed(cylinder(0.05, 0.07, 'z', 24), [0, f.y, f.z1 + 0.18]),
    placed(box(0.12, f.ceiling - f.y + 0.05, 0.1), [0, (f.ceiling + f.y) / 2 + 0.02, f.z1 + 0.4]),
    // it ends a hair inside the girders, and above their underside: faces level with one another flicker
    placed(box(2 * f.x + 0.159, 0.12, 0.12), [0, f.ceiling + 0.0605, f.z1 + 0.4]),
  ]);
  // the girders of the cell's roof structure that it all hangs from
  const ceiling = merge([1, -1].map((s) => placed(box(0.16, 0.22, 3.4), [s * f.x, f.ceiling + 0.11, -0.1])));
  return { frame: merge(frame), flexures: merge(flex), loadCell, ceiling };
}

/**
 * The cell's start-air main: compressed air from the plant behind the cell's
 * wall stands in for the aircraft's auxiliary power unit. It runs along the
 * outside of the left roof girder and drops beside the pylon to a shut-off
 * valve, the one the APU BLEED switch works.
 */
export const AIR_MAIN = { x: -0.6, y: FRAME.ceiling + 0.11, z0: -1.8, zDrop: 0.78, yValve: 1.97, yEnd: 1.76, r: 0.05 };
/** where the start air enters the pylon, on its left side */
export const PYLON_PORT = v3(-PYLON_HALF_WIDTH - 0.01, 1.38, 0.62);
/** The rigid main, from off-stage along the girder and down to the hose coupling. */
export function airMainPath(): THREE.Vector3[] {
  const a = AIR_MAIN;
  return [v3(a.x, a.y, a.z0), v3(a.x, a.y, a.zDrop - 0.3), v3(a.x, a.y, a.zDrop - 0.12), v3(a.x, a.y - 0.08, a.zDrop - 0.01), v3(a.x, a.y - 0.2, a.zDrop), v3(a.x, a.yEnd, a.zDrop)];
}
/** The flexible hose from the main to the pylon: hung slack, so it carries none of the thrust past the load cell. */
export function airHosePath(): THREE.Vector3[] {
  const a = AIR_MAIN;
  const p = PYLON_PORT;
  return [v3(a.x, a.yEnd, a.zDrop), v3(a.x + 0.02, 1.52, a.zDrop - 0.02), v3(-0.44, 1.33, 0.69), v3(-0.25, 1.35, 0.635), v3(p.x - 0.06, p.y, p.z), p];
}
/** The air's whole way from the plant to the pylon, for the flow particles. */
export function airSupplyPath(): THREE.Vector3[] {
  return [...airMainPath(), ...airHosePath().slice(1)];
}
export function airMainGeometry(): { main: THREE.BufferGeometry; clamps: THREE.BufferGeometry; valve: THREE.BufferGeometry; actuator: THREE.BufferGeometry } {
  const a = AIR_MAIN;
  const girderOuter = -FRAME.x - 0.08;
  const main = merge([
    pipe(airMainPath(), a.r),
    // the coupling the hose screws onto
    placed(cylinder(a.r + 0.016, 0.07, 'y', 24), [a.x, a.yEnd + 0.03, a.zDrop]),
  ]);
  // straps from the main to the girder
  const clampW = girderOuter - (a.x - a.r);
  const clamps = merge([-1.4, -0.7, 0.0, 0.5].map((z) => placed(box(clampW, 0.035, 0.05), [(girderOuter + a.x - a.r) / 2, a.y, z])));
  // a flanged valve body on the drop, with its actuator on the outboard side
  const valve = merge([
    placed(cylinder(a.r + 0.025, 0.13, 'y', 24), [a.x, a.yValve, a.zDrop]),
    placed(cylinder(a.r + 0.045, 0.02, 'y', 24), [a.x, a.yValve + 0.075, a.zDrop]),
    placed(cylinder(a.r + 0.045, 0.02, 'y', 24), [a.x, a.yValve - 0.075, a.zDrop]),
  ]);
  const actuator = merge([
    rodBetween(v3(a.x - a.r - 0.02, a.yValve, a.zDrop), v3(a.x - 0.13, a.yValve, a.zDrop), 0.014, 10),
    placed(box(0.1, 0.11, 0.11), [a.x - 0.18, a.yValve, a.zDrop]),
  ]);
  return { main, clamps, valve, actuator };
}

/** The control room's cable: the electrical supply and the control's data link, down the pylon. */
export function harnessPath(): THREE.Vector3[] {
  const e = polar(EEC.r, EEC.a, EEC.z0 + 0.02);
  return [v3(-0.12, 1.5, 0.4), v3(-0.12, 1.12, 0.62), v3(-0.5, 0.86, 0.78), e];
}

// ───────────────────────────── the gas itself ─────────────────────────────

/** How far the visible jets reach behind the nozzles. */
export const PLUME_LENGTH = { bypass: 2.2, core: 2.4 };

/** The bypass stream's walls, front to back. */
export function bypassProfile(): { inner: [number, number][]; outer: [number, number][] } {
  const outer: [number, number][] = BYPASS_OUTER.map(([z, r]) => [z, r - 0.002]);
  // in front of the splitter the two streams are one: the inner wall is the spinner and the fan hub
  const inner: [number, number][] = [[FAN.zLip, 0.001], [1.462, 0.001], [1.43, 0.062], [1.36, 0.142], [1.27, 0.212], [1.18, 0.264], [FAN.zLE, FAN.rHubLE + 0.002], [FAN.zTE, FAN.rHubTE + 0.002]];
  for (const [z, r] of BYPASS_INNER.slice(0, 7)) inner.push([z, r + 0.002]);
  return { inner, outer };
}

/** The core stream's walls, front to back. */
export function coreProfile(): { inner: [number, number][]; outer: [number, number][] } {
  return { inner: CORE_INNER.map(([z, r]) => [z, r + 0.001]), outer: CORE_OUTER.map(([z, r]) => [z, r - 0.001]) };
}

export const GAS_PATH = { zFront: FAN.zLip, zBack: CORE_EXIT.z };

/** The air and gas inside the engine as closed bodies, one for each stream (see `view/gasPath.ts`). */
export function bypassBodyGeometry(): THREE.BufferGeometry {
  const { inner, outer } = bypassProfile();
  return latheZ([...outer, [BYPASS_EXIT.z, BYPASS_EXIT.rInner + 0.002], ...inner.slice().reverse()], 96);
}
export function coreBodyGeometry(): THREE.BufferGeometry {
  const { inner, outer } = coreProfile();
  return latheZ([...outer, ...inner.slice().reverse()], 72);
}

/** The two jets behind the nozzles: a hollow ring of fan air round a column of hot gas. */
export function bypassPlumeGeometry(): THREE.BufferGeometry {
  const z0 = BYPASS_EXIT.z;
  const L = PLUME_LENGTH.bypass;
  return latheZ(
    [
      [z0, BYPASS_EXIT.rInner],
      [z0, BYPASS_EXIT.rOuter - 0.002],
      [z0 - 0.5 * L, BYPASS_EXIT.rOuter * 0.96],
      [z0 - L, BYPASS_EXIT.rOuter * 1.08],
      [z0 - L, 0.001],
      [CORE_EXIT.z, CORE_EXIT.rOuter + 0.012],
      [-0.9, 0.49],
    ],
    64,
  );
}
export function corePlumeGeometry(): THREE.BufferGeometry {
  const z0 = CORE_EXIT.z;
  const L = PLUME_LENGTH.core;
  return latheZ(
    [
      [z0, CORE_EXIT.rPlug],
      [z0, CORE_EXIT.rOuter - 0.002],
      [z0 - 0.4 * L, CORE_EXIT.rOuter * 0.82],
      [z0 - L, CORE_EXIT.rOuter * 0.95],
      [z0 - L, 0],
      [CORE_EXIT.zPlug, 0],
      [-1.5, 0.22],
    ],
    48,
  );
}

/** Check used by the tests: every solid here must face outward. */
export const volumeOf = signedVolume;
