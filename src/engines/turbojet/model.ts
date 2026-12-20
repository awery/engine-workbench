import * as THREE from 'three';
import { box, cylinder, extrude, latheX, merge, placed, rodBetween, roundedRect, signedVolume, subtract, sweepPipe, sweepRod, v3 } from '../../core/geom';
import { clamp01 } from '../../core/mathx';
import { NOZZLE_RADIUS } from './cycle';

/**
 * Geometry of the turbojet. The engine lies along Z: air enters at +Z and the
 * jet leaves toward -Z. Y is up; the shaft is the Z axis. Dimensions in metres,
 * after the small single-shaft turbojets of the late 1950s: about 0.55 m across
 * and 2 m long.
 */

/** Solid of revolution about the engine axis. Profile points are [z, radius]. */
export const latheZ = (profile: [number, number][], segments = 72): THREE.BufferGeometry => latheX(profile, segments).rotateY(-Math.PI / 2);

/** A point at radius `r` and angle `a` (from +X toward +Y) in the plane z. */
export const polar = (r: number, a: number, z: number): THREE.Vector3 => v3(r * Math.cos(a), r * Math.sin(a), z);

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

// ───────────────────────────── the gas path ─────────────────────────────

/** The compressor annulus: eight stages between z0 and z1. */
export const COMP = { z0: 0.6, z1: 0.12, stages: 8, rTip0: 0.24, rTip1: 0.218, rHub0: 0.105, rHub1: 0.178, pitch: 0.06 };

const along = (z: number) => clamp01((COMP.z0 - z) / (COMP.z0 - COMP.z1));
/** Radius of the casing wall and of the rotor drum along the compressor. */
export const tipR = (z: number): number => COMP.rTip0 + (COMP.rTip1 - COMP.rTip0) * along(z);
export const hubR = (z: number): number => COMP.rHub0 + (COMP.rHub1 - COMP.rHub0) * Math.pow(along(z), 0.75);

export const rotorZ = (stage: number): number => COMP.z0 - COMP.pitch * stage - 0.019;
export const statorZ = (stage: number): number => COMP.z0 - COMP.pitch * stage - 0.047;

export const INTAKE = { zLip: 0.86, zFlange: 0.62, rThroat: 0.24, strutZ: 0.727, noseZ: 0.9 };
export const DIFFUSER = { strutZ: 0.075 };
/** The annular flame tube. */
export const LINER = { zDome: 0.012, zExit: -0.39, rOuter: 0.252, rInner: 0.134, rMid: 0.193, wall: 0.003, zPrimary: -0.09, zDilution: -0.22, burners: 12 };
/** Inner walls of the outer casing and outer walls of the inner casing round the combustion chamber. */
export const CHAMBER = { rOuter: 0.274, rInner: 0.112, z0: 0.0, z1: -0.34 };
export const TURBINE = { ngvZ: -0.405, rotorZ: -0.468, rHub: 0.166, rTip: 0.2305, discZ0: -0.452, discZ1: -0.484 };
export const EXHAUST = { z0: -0.5, zPipe: -0.9, zExit: -1.1, rPipe: 0.21, coneTip: -0.865, strutZ: -0.565, probeZ: -0.75 };
export const BEARINGS = { front: 0.668, centre: 0.005, rear: -0.37 };
export const SHAFT = { r: 0.047, bore: 0.034, z0: 0.066, z1: -0.435 };

// ───────────────────────────── blading ─────────────────────────────

export interface RowSpec {
  count: number;
  /** axial position of mid-chord */
  z: number;
  rInner: number;
  rOuter: number;
  /** chord at the inner and outer end */
  chord: [number, number];
  /** greatest thickness as a fraction of the chord */
  thickness: number;
  /** camber as a fraction of the chord; the sign gives the side the blade bows toward */
  camber: number;
  /** angle of the chord to the axis at the inner and outer end, rad; positive leans the trailing edge against the rotation */
  stagger: [number, number];
  phase?: number;
}

const CHORD_STATIONS = [0.1, 0.32, 0.62, 0.86];

/** One blade standing on the +X axis: a twisted, tapered aerofoil, closed at both ends. */
export function bladeGeometry(s: RowSpec): THREE.BufferGeometry {
  const J = 4;
  const m = CHORD_STATIONS.length + 1;
  const P = 2 * m;
  const pos: number[] = [];
  const section = (f: number) => {
    const r = s.rInner + (s.rOuter - s.rInner) * f;
    const chord = s.chord[0] + (s.chord[1] - s.chord[0]) * f;
    const st = s.stagger[0] + (s.stagger[1] - s.stagger[0]) * f;
    const dz = -Math.cos(st);
    const dt = -Math.sin(st);
    const nz = -Math.sin(st);
    const nt = Math.cos(st);
    const pt = (x: number, side: number) => {
      const c = (x - 0.5) * chord;
      const y = s.camber * chord * 4 * x * (1 - x) + side * 1.15 * s.thickness * chord * Math.sqrt(x) * (1 - x);
      pos.push(r, c * dt + y * nt, s.z + c * dz + y * nz);
    };
    pt(0, 0);
    for (const x of CHORD_STATIONS) pt(x, 1);
    pt(1, 0);
    for (let k = CHORD_STATIONS.length - 1; k >= 0; k--) pt(CHORD_STATIONS[k], -1);
  };
  for (let j = 0; j < J; j++) section(j / (J - 1));
  // the end faces get their own corners, so the edge stays crisp
  section(0);
  section(1);
  const idx: number[] = [];
  for (let j = 0; j < J - 1; j++) {
    for (let k = 0; k < P; k++) {
      const a = j * P + k;
      const b = j * P + ((k + 1) % P);
      const c = (j + 1) * P + k;
      const d = (j + 1) * P + ((k + 1) % P);
      idx.push(a, c, b, b, c, d);
    }
  }
  const cap = (base: number, outer: boolean) => {
    const tri = (a: number, b: number, c: number) => (outer ? idx.push(base + a, base + c, base + b) : idx.push(base + a, base + b, base + c));
    tri(0, 1, P - 1);
    for (let i = 1; i <= m - 2; i++) {
      tri(i, i + 1, P - i - 1);
      tri(i, P - i - 1, P - i);
    }
    tri(m - 1, m, m + 1);
  };
  cap(J * P, false);
  cap(J * P + P, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A full ring of blades. */
export function bladeRow(s: RowSpec): THREE.BufferGeometry {
  const one = bladeGeometry(s);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < s.count; i++) parts.push(one.clone().rotateZ((s.phase ?? 0) + (i / s.count) * TAU));
  return merge(parts);
}

const ROTOR_BLADES = [23, 27, 31, 37, 43, 47, 53, 59];
const STATOR_VANES = [30, 34, 38, 44, 50, 56, 62, 68];

export function rotorRow(stage: number): RowSpec {
  const z = rotorZ(stage);
  const f = stage / (COMP.stages - 1);
  const chord = 0.036 - 0.014 * f;
  return {
    count: ROTOR_BLADES[stage],
    z,
    rInner: hubR(z) - 0.003,
    rOuter: tipR(z) - 0.0018,
    chord: [chord, chord * 0.86],
    thickness: 0.11,
    camber: -0.07,
    stagger: [(28 + 8 * f) * DEG, (58 - 10 * f) * DEG],
  };
}

export function statorRow(stage: number): RowSpec {
  const z = statorZ(stage);
  const f = stage / (COMP.stages - 1);
  const chord = 0.026 - 0.008 * f;
  return {
    count: STATOR_VANES[stage],
    z,
    rInner: hubR(z) + 0.0018,
    rOuter: tipR(z) + 0.003,
    chord: [chord * 0.9, chord],
    thickness: 0.1,
    camber: 0.09,
    stagger: [-24 * DEG, -18 * DEG],
    phase: 0.05,
  };
}

/** Fixed vanes that give the air its first swirl before the first rotor. */
export const IGV: RowSpec = { count: 23, z: 0.64, rInner: 0.1, rOuter: 0.243, chord: [0.024, 0.03], thickness: 0.1, camber: -0.05, stagger: [-6 * DEG, -10 * DEG] };

export const NGV: RowSpec = {
  count: 29,
  z: TURBINE.ngvZ,
  rInner: TURBINE.rHub - 0.004,
  rOuter: TURBINE.rTip + 0.004,
  chord: [0.05, 0.056],
  thickness: 0.2,
  camber: -0.2,
  stagger: [-38 * DEG, -42 * DEG],
};

export const TURBINE_BLADES: RowSpec = {
  count: 53,
  z: TURBINE.rotorZ,
  rInner: TURBINE.rHub - 0.003,
  rOuter: TURBINE.rTip - 0.002,
  chord: [0.034, 0.03],
  thickness: 0.22,
  camber: 0.24,
  stagger: [18 * DEG, 40 * DEG],
};

/** Struts: thick, symmetrical aerofoils that carry a bearing or a casing across the gas path. */
const strut = (z: number, rInner: number, rOuter: number, chord: number, thickness: number, count: number, phase = 0): RowSpec => ({ count, z, rInner, rOuter, chord: [chord, chord], thickness, camber: 0, stagger: [0, 0], phase });

export const FRONT_STRUTS = strut(INTAKE.strutZ, 0.095, 0.25, 0.075, 0.3, 4, -Math.PI / 2);
export const DIFFUSER_STRUTS = strut(DIFFUSER.strutZ, 0.148, 0.243, 0.04, 0.28, 6, -Math.PI / 2);
export const EXHAUST_STRUTS = strut(EXHAUST.strutZ, 0.15, 0.236, 0.07, 0.2, 4, Math.PI / 4);

// ───────────────────────────── the rotor ─────────────────────────────

/** The compressor drum with its front stub shaft and rear cone, and the disc webs inside it. */
export function drumGeometry(): THREE.BufferGeometry {
  const wall = 0.012;
  const outer: [number, number][] = [
    [0.722, 0.026],
    [0.64, 0.026],
    [0.618, 0.034],
    [0.612, 0.092],
  ];
  const n = 16;
  for (let i = 0; i <= n; i++) {
    const z = COMP.z0 + ((COMP.z1 - COMP.z0) * i) / n;
    outer.push([z, hubR(z)]);
  }
  // the rear cone, ending in the boss the main shaft plugs into
  const slope = (COMP.rHub1 - 0.072) / (0.106 - 0.062);
  outer.push([0.106, COMP.rHub1], [0.062, 0.072], [0.04, 0.062], [0.04, SHAFT.r], [SHAFT.z0, SHAFT.r], [0.076, 0.072], [0.076 + (COMP.rHub1 - wall - 0.002 - 0.072) / slope, COMP.rHub1 - wall - 0.002]);
  for (let i = n; i >= 0; i--) {
    const z = COMP.z0 + ((COMP.z1 - COMP.z0) * i) / n;
    outer.push([z - 0.002 * (1 - i / n), hubR(z) - wall]);
  }
  outer.push([0.598, 0.012], [0.722, 0.012]);
  const parts = [latheZ(outer)];
  // a disc under each row of blades carries their pull
  for (let k = 1; k < COMP.stages; k++) {
    const z = rotorZ(k);
    const ro = hubR(z) - wall + 0.002;
    parts.push(
      latheZ([
        [z - 0.004, ro],
        [z + 0.004, ro],
        [z + 0.004, 0.075],
        [z + 0.011, 0.066],
        [z + 0.011, 0.052],
        [z - 0.011, 0.052],
        [z - 0.011, 0.066],
        [z - 0.004, 0.075],
      ]),
    );
  }
  return merge(parts);
}

export function shaftGeometry(): THREE.BufferGeometry {
  const s = SHAFT;
  return latheZ([
    [s.z0, s.r],
    [s.z1 + 0.012, s.r],
    [s.z1 + 0.004, 0.074],
    [s.z1 - 0.006, 0.074],
    [s.z1 - 0.006, s.bore],
    [s.z0, s.bore],
  ]);
}

export function turbineDiscGeometry(): THREE.BufferGeometry {
  const t = TURBINE;
  const zm = (t.discZ0 + t.discZ1) / 2;
  return latheZ([
    [SHAFT.z1 - 0.006, 0.03],
    [SHAFT.z1 - 0.006, 0.078],
    [zm + 0.013, 0.086],
    [zm + 0.007, 0.125],
    [t.discZ0, 0.15],
    [t.discZ0, t.rHub],
    [t.discZ1, t.rHub],
    [t.discZ1, 0.15],
    [zm - 0.007, 0.125],
    [zm - 0.013, 0.086],
    [zm - 0.032, 0.07],
    [zm - 0.032, 0.03],
  ]);
}

/**
 * A pair of bevel gears takes the drive for the accessories off the front of
 * the shaft and turns it through a right angle. `apex` is where the two axes meet.
 */
export const BEVEL = { z: 0.706, apex: 0.742, r: 0.036 };
export function bevelGearGeometry(): THREE.BufferGeometry {
  return latheZ(
    [
      [BEVEL.z - 0.006, 0.026],
      [BEVEL.z - 0.006, BEVEL.r + 0.006],
      [BEVEL.z + 0.006, BEVEL.r - 0.006],
      [BEVEL.z + 0.006, 0.026],
    ],
    28,
  );
}

export interface BearingSpec {
  z: number;
  rShaft: number;
  rHousing: number;
  width: number;
  elements: number;
  balls: boolean;
}
export const BEARING_SPECS: Record<'front' | 'centre' | 'rear', BearingSpec> = {
  front: { z: BEARINGS.front, rShaft: 0.026, rHousing: 0.0605, width: 0.02, elements: 11, balls: true },
  centre: { z: BEARINGS.centre, rShaft: SHAFT.r, rHousing: 0.077, width: 0.02, elements: 16, balls: false },
  rear: { z: BEARINGS.rear, rShaft: SHAFT.r, rHousing: 0.077, width: 0.02, elements: 16, balls: false },
};

/** A rolling bearing: the inner race and the balls or rollers turn with the shaft, the outer race sits in its housing. */
export function bearingGeometry(b: BearingSpec): { inner: THREE.BufferGeometry; outer: THREE.BufferGeometry; elements: THREE.BufferGeometry } {
  const race = (b.rHousing - b.rShaft) * 0.27;
  const w = b.width / 2;
  const pitch = (b.rShaft + b.rHousing) / 2;
  const re = (b.rHousing - b.rShaft) / 2 - race * 0.82;
  const ring = (r0: number, r1: number) =>
    latheZ(
      [
        [b.z - w, r0],
        [b.z + w, r0],
        [b.z + w, r1],
        [b.z - w, r1],
      ],
      40,
    );
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < b.elements; i++) {
    const a = (i / b.elements) * TAU;
    const g = b.balls ? new THREE.SphereGeometry(re, 12, 8) : cylinder(re, b.width * 0.8, 'z', 12);
    parts.push(g.translate(pitch * Math.cos(a), pitch * Math.sin(a), b.z));
  }
  return { inner: ring(b.rShaft, b.rShaft + race), outer: ring(b.rHousing - race, b.rHousing), elements: merge(parts) };
}

// ───────────────────────────── casings ─────────────────────────────

/** Intake casing with a flared lip, as fitted for running on a test stand. */
export function intakeGeometry(): THREE.BufferGeometry {
  const i = INTAKE;
  return latheZ([
    [i.zFlange, i.rThroat],
    [0.74, 0.242],
    [0.8, 0.252],
    [0.835, 0.272],
    [0.855, 0.3],
    [i.zLip, 0.325],
    [i.zLip + 0.006, 0.338],
    [i.zLip - 0.004, 0.345],
    [0.84, 0.322],
    [0.815, 0.285],
    [0.78, 0.262],
    [0.74, 0.252],
    [i.zFlange + 0.012, 0.25],
    [i.zFlange + 0.012, 0.278],
    [i.zFlange, 0.278],
  ]);
}

/** The fixed nose fairing in the middle of the intake. It houses the front bearing and the accessory drive. */
export function noseGeometry(): THREE.BufferGeometry {
  return latheZ(
    [
      [INTAKE.noseZ, 0],
      [0.885, 0.03],
      [0.85, 0.062],
      [0.8, 0.086],
      [0.74, 0.099],
      [0.68, 0.104],
      [0.626, 0.105],
      [0.626, 0.096],
      [0.654, 0.096],
      [0.654, 0.0605],
      [0.684, 0.0605],
      [0.684, 0.064],
      [0.79, 0.064],
      [0.8, 0.04],
      [0.805, 0],
    ],
    56,
  );
}

export function compressorCasingGeometry(): THREE.BufferGeometry {
  const t = 0.007;
  const p: [number, number][] = [];
  const n = 16;
  for (let i = 0; i <= n; i++) {
    const z = INTAKE.zFlange + ((COMP.z1 - INTAKE.zFlange) * i) / n;
    p.push([z, tipR(z)]);
  }
  // back along the outside: a flange at each end and a stiffening ring over every row of vanes
  p.push([COMP.z1, 0.25], [COMP.z1 + 0.012, 0.25], [COMP.z1 + 0.012, tipR(COMP.z1 + 0.012) + t]);
  for (let k = COMP.stages - 2; k >= 0; k--) {
    const z = statorZ(k);
    const r = tipR(z) + t;
    p.push([z - 0.007, r], [z - 0.005, r + 0.007], [z + 0.005, r + 0.007], [z + 0.007, r]);
  }
  p.push([INTAKE.zFlange - 0.012, tipR(INTAKE.zFlange) + t], [INTAKE.zFlange - 0.012, 0.278], [INTAKE.zFlange, 0.278]);
  return latheZ(p);
}

/** Inner wall of the outer casing from the compressor to the turbine, as [z, r]. */
const OUTER_WALL: [number, number][] = [
  [COMP.z1, COMP.rTip1],
  [0.09, 0.228],
  [0.045, 0.26],
  [CHAMBER.z0, CHAMBER.rOuter],
  [CHAMBER.z1, CHAMBER.rOuter],
  [-0.372, 0.252],
  [-0.388, 0.2325],
  [EXHAUST.z0, TURBINE.rTip],
];
/** Outer wall of the inner casing, which forms the inside of the diffuser and the tunnel the shaft runs in. */
const INNER_WALL: [number, number][] = [
  [0.102, COMP.rHub1 - 0.001],
  [0.09, 0.166],
  [0.045, 0.127],
  [CHAMBER.z0, CHAMBER.rInner],
  [CHAMBER.z1, CHAMBER.rInner],
  [-0.372, 0.147],
  [-0.388, 0.164],
  [-0.444, TURBINE.rHub - 0.001],
];

function wallRadius(wall: [number, number][], z: number): number {
  for (let i = 1; i < wall.length; i++) {
    if (z >= wall[i][0]) {
      const [z0, r0] = wall[i - 1];
      const [z1, r1] = wall[i];
      return r0 + ((r1 - r0) * (z - z0)) / (z1 - z0);
    }
  }
  return wall[wall.length - 1][1];
}
export const outerWallR = (z: number): number => wallRadius(OUTER_WALL, z);
export const innerWallR = (z: number): number => wallRadius(INNER_WALL, z);

/** Diffuser, combustion chamber and turbine casing in one: the backbone of the engine. */
export function mainCasingGeometry(): THREE.BufferGeometry {
  const t = 0.006;
  const p: [number, number][] = OUTER_WALL.map(([z, r]) => [z, r]);
  p.push(
    [EXHAUST.z0, 0.262],
    [EXHAUST.z0 + 0.012, 0.262],
    [EXHAUST.z0 + 0.012, TURBINE.rTip + t + 0.002],
    [-0.388, 0.2325 + t + 0.002],
    [-0.372, 0.252 + t + 0.001],
    [CHAMBER.z1, CHAMBER.rOuter + t],
    [CHAMBER.z0, CHAMBER.rOuter + t],
    [0.045, 0.26 + t],
    [0.09, 0.228 + t],
    [COMP.z1 - 0.012, 0.2185 + t],
    [COMP.z1 - 0.012, 0.25],
    [COMP.z1, 0.25],
  );
  return latheZ(p);
}

export function innerCasingGeometry(): THREE.BufferGeometry {
  const t = 0.005;
  const p: [number, number][] = INNER_WALL.map(([z, r]) => [z, r]);
  for (let i = INNER_WALL.length - 1; i >= 0; i--) p.push([INNER_WALL[i][0], INNER_WALL[i][1] - t]);
  const parts = [latheZ(p)];
  // webs that hold the centre and rear bearings
  for (const b of [BEARING_SPECS.centre, BEARING_SPECS.rear]) {
    const ro = innerWallR(b.z) - t + 0.002;
    parts.push(
      latheZ([
        [b.z - 0.006, ro],
        [b.z + 0.006, ro],
        [b.z + 0.006, b.rHousing + 0.012],
        [b.z + 0.013, b.rHousing + 0.008],
        [b.z + 0.013, b.rHousing],
        [b.z - 0.013, b.rHousing],
        [b.z - 0.013, b.rHousing + 0.008],
        [b.z - 0.006, b.rHousing + 0.012],
      ]),
    );
  }
  return merge(parts);
}

/** Outside of the flame tube, from the outer rim of its exit round the dome to the inner rim, as [z, r]. */
const LINER_COLD: [number, number][] = [
  [LINER.zExit, TURBINE.rTip - 0.0015],
  [-0.355, 0.247],
  [-0.3, LINER.rOuter],
  [-0.03, LINER.rOuter],
  [-0.005, 0.238],
  [0.008, 0.215],
  [LINER.zDome, LINER.rMid],
  [0.008, 0.171],
  [-0.005, 0.148],
  [-0.03, LINER.rInner],
  [-0.3, LINER.rInner],
  [-0.345, 0.14],
  [LINER.zExit, TURBINE.rHub + 0.0015],
];
/** Inside of the flame tube, where the flame is: the inner wall from the exit forward to the dome, then the outer wall back. */
const LINER_HOT_INNER: [number, number][] = [
  [LINER.zExit, TURBINE.rHub + 0.0015 + LINER.wall],
  [-0.345, 0.14 + LINER.wall],
  [-0.3, LINER.rInner + LINER.wall],
  [-0.03, LINER.rInner + LINER.wall],
  [-0.0065, 0.149 + LINER.wall * 0.6],
  [0.005, 0.172],
  [LINER.zDome - LINER.wall, LINER.rMid],
];
const LINER_HOT_OUTER: [number, number][] = [
  [LINER.zDome - LINER.wall, LINER.rMid],
  [0.005, 0.214],
  [-0.0065, 0.237 - LINER.wall * 0.6],
  [-0.03, LINER.rOuter - LINER.wall],
  [-0.3, LINER.rOuter - LINER.wall],
  [-0.355, 0.247 - LINER.wall],
  [LINER.zExit, TURBINE.rTip - 0.0015 - LINER.wall],
];

/** The space inside the flame tube, as its inner and outer wall, each running from the dome back to the exit. */
export function linerProfile(): { inner: [number, number][]; outer: [number, number][] } {
  return { inner: [...LINER_HOT_INNER].reverse(), outer: [...LINER_HOT_OUTER] };
}

/** The flame tube: a double-walled ring, closed at the front by a dome that holds the burners, pierced by air holes. */
export function flameTubeGeometry(): THREE.BufferGeometry {
  const L = LINER;
  const shell = latheZ([...LINER_COLD, ...LINER_HOT_INNER, ...LINER_HOT_OUTER.slice(1)], 96);
  const cutters: THREE.BufferGeometry[] = [];
  for (let i = 0; i < L.burners; i++) {
    const a = (i / L.burners) * TAU;
    cutters.push(placed(cylinder(0.017, 0.05, 'z', 14), [L.rMid * Math.cos(a), L.rMid * Math.sin(a), L.zDome]));
  }
  const radial = (z: number, r: number, count: number, phase: number) => {
    for (let i = 0; i < count; i++) {
      const a = phase + (i / count) * TAU;
      cutters.push(rodBetween(polar(0.115, a, z), polar(0.27, a, z), r, 10));
    }
  };
  radial(L.zPrimary, 0.008, 24, 0);
  radial(L.zDilution, 0.013, 12, TAU / 24);
  return subtract(shell, merge(cutters));
}

/** Where burner `i` sits on the dome. */
export const burnerAngle = (i: number): number => (i / LINER.burners) * TAU;

/** Centre line of a burner's feed arm, from the fuel manifold through the casing to the spray nozzle. */
export function burnerPath(i: number): THREE.Vector3[] {
  const a = burnerAngle(i);
  return [polar(MANIFOLD.r, a, MANIFOLD.z), polar(0.27, a, 0.034), polar(0.236, a, 0.044), polar(0.205, a, 0.04), polar(LINER.rMid, a, 0.026), polar(LINER.rMid, a, 0.002)];
}

export const MANIFOLD = { r: 0.308, z: 0.03, tube: 0.008 };

export function burnersGeometry(): { arms: THREE.BufferGeometry; nozzles: THREE.BufferGeometry } {
  const arms: THREE.BufferGeometry[] = [];
  const nozzles: THREE.BufferGeometry[] = [];
  for (let i = 0; i < LINER.burners; i++) {
    const a = burnerAngle(i);
    arms.push(sweepRod(burnerPath(i).slice(0, 5), 0.0055, 20, 8));
    const c = polar(LINER.rMid, a, 0);
    // the spray nozzle, and the ring of swirl vanes round it that spins air into the flame
    nozzles.push(placed(cylinder(0.0085, 0.034, 'z', 12), [c.x, c.y, 0.012]));
    nozzles.push(new THREE.TorusGeometry(0.0145, 0.0028, 6, 16).translate(c.x, c.y, LINER.zDome - 0.004));
    for (let k = 0; k < 6; k++) {
      const b = (k / 6) * TAU;
      nozzles.push(placed(box(0.012, 0.0016, 0.006), [c.x + 0.0105 * Math.cos(b), c.y + 0.0105 * Math.sin(b), LINER.zDome - 0.004], [0.5, 0, b]));
    }
  }
  return { arms: merge(arms), nozzles: merge(nozzles) };
}

export function manifoldGeometry(): THREE.BufferGeometry {
  return new THREE.TorusGeometry(MANIFOLD.r, MANIFOLD.tube, 10, 72).translate(0, 0, MANIFOLD.z);
}

/** The two igniter plugs, high on either side. */
export const IGNITER = { z: -0.055, angles: [55 * DEG, 125 * DEG], rTip: 0.244, rTop: 0.325 };

export function igniterGeometry(): { body: THREE.BufferGeometry; insulator: THREE.BufferGeometry } {
  const body: THREE.BufferGeometry[] = [];
  const ins: THREE.BufferGeometry[] = [];
  for (const a of IGNITER.angles) {
    body.push(rodBetween(polar(IGNITER.rTip, a, IGNITER.z), polar(0.283, a, IGNITER.z), 0.0065, 12));
    body.push(rodBetween(polar(0.278, a, IGNITER.z), polar(0.296, a, IGNITER.z), 0.013, 6));
    ins.push(rodBetween(polar(0.296, a, IGNITER.z), polar(IGNITER.rTop, a, IGNITER.z), 0.008, 12));
  }
  return { body: merge(body), insulator: merge(ins) };
}

/** Box of electronics that turns battery current into the heavy sparks of the igniters. */
export const IGNITION_UNIT = { x: 0, y: 0.318, z: -0.2, w: 0.11, h: 0.05, d: 0.15 };

export function ignitionUnitGeometry(): THREE.BufferGeometry {
  const u = IGNITION_UNIT;
  const body = extrude(roundedRect(u.w, u.h, 0.008), u.d, 0.003, 6).translate(u.x, u.y, u.z - u.d / 2);
  const feet = [-1, 1].map((s) => placed(box(0.018, 0.024, u.d * 0.7), [u.x + s * 0.035, u.y - u.h / 2 - 0.008, u.z]));
  return merge([body, ...feet]);
}

/** Centre lines of the two ignition leads. */
export function igniterLeadPaths(): THREE.Vector3[][] {
  const u = IGNITION_UNIT;
  return IGNITER.angles.map((a, i) => {
    const s = i === 0 ? 1 : -1;
    const end = polar(IGNITER.rTop, a, IGNITER.z);
    return [v3(u.x + s * 0.03, u.y, u.z + u.d / 2), v3(u.x + s * 0.05, u.y + 0.012, u.z + u.d / 2 + 0.035), v3(end.x * 0.8, end.y + 0.03, IGNITER.z - 0.03), end.clone().multiplyScalar(1.04), end];
  });
}

// ───────────────────────────── exhaust ─────────────────────────────

export function exhaustCasingGeometry(): THREE.BufferGeometry {
  const e = EXHAUST;
  const t = 0.004;
  return latheZ([
    [e.z0, TURBINE.rTip],
    [-0.56, 0.2325],
    [e.zPipe, e.rPipe],
    [e.zExit, NOZZLE_RADIUS],
    [e.zExit, NOZZLE_RADIUS + t],
    [e.zPipe, e.rPipe + t],
    [-0.56, 0.2325 + t],
    [e.z0 - 0.012, TURBINE.rTip + t + 0.002],
    [e.z0 - 0.012, 0.262],
    [e.z0, 0.262],
  ]);
}

/** The cone behind the turbine disc: it lets the ring of gas close up into a round jet without tearing. */
export function exhaustConeGeometry(): THREE.BufferGeometry {
  const t = 0.004;
  const outer: [number, number][] = [
    [EXHAUST.coneTip, 0],
    [-0.84, 0.028],
    [-0.79, 0.064],
    [-0.7, 0.11],
    [-0.6, 0.147],
    [-0.54, 0.16],
    [-0.498, 0.162],
  ];
  const inner: [number, number][] = [];
  for (let i = outer.length - 1; i >= 1; i--) inner.push([outer[i][0], outer[i][1] - t]);
  inner.push([EXHAUST.coneTip + 0.012, 0]);
  return latheZ([...outer, ...inner], 56);
}

export function egtProbesGeometry(): { probes: THREE.BufferGeometry; harness: THREE.BufferGeometry } {
  const probes: THREE.BufferGeometry[] = [];
  const z = EXHAUST.probeZ;
  const rc = 0.2325 + ((EXHAUST.rPipe - 0.2325) * (z + 0.56)) / (EXHAUST.zPipe + 0.56) + 0.004;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + TAU / 12;
    probes.push(rodBetween(polar(0.178, a, z), polar(rc + 0.012, a, z), 0.0035, 8));
    probes.push(rodBetween(polar(rc - 0.002, a, z), polar(rc + 0.02, a, z), 0.009, 6));
  }
  return { probes: merge(probes), harness: new THREE.TorusGeometry(rc + 0.026, 0.0045, 8, 64).translate(0, 0, z) };
}

// ───────────────────────────── accessories ─────────────────────────────

/** The accessory gearbox hangs under the intake casing, driven by a shaft that runs down inside the bottom strut. */
export const GEARBOX = { y: -0.395, z0: 0.676, z1: 0.806, w: 0.36, h: 0.11 };
export const DRIVE = { z: BEVEL.apex, yTop: -BEVEL.r + 0.006, yBottom: GEARBOX.y + 0.02 };

export function gearboxGeometry(): THREE.BufferGeometry {
  const g = GEARBOX;
  const body = extrude(roundedRect(g.w, g.h, 0.028), g.z1 - g.z0, 0.004, 8).translate(0, g.y, g.z0);
  // the neck that carries the drive shaft down from the casing
  const neck = sweepPipe([v3(0, -0.246, DRIVE.z), v3(0, g.y + g.h / 2 - 0.004, DRIVE.z)], 0.03, 0.016, 2, 20);
  return merge([body, neck]);
}

export function driveShaftGeometry(): THREE.BufferGeometry {
  const d = DRIVE;
  const shaft = placed(cylinder(0.0075, d.yTop - d.yBottom, 'y', 12), [0, (d.yTop + d.yBottom) / 2, d.z]);
  const bevel = placed(cylinder(BEVEL.r + 0.006, 0.012, 'y', 24, BEVEL.r - 0.006), [0, -BEVEL.r, d.z]);
  const gear = placed(cylinder(0.04, 0.012, 'y', 24), [0, d.yBottom + 0.012, d.z]);
  return merge([shaft, bevel, gear]);
}

export const STARTER = { x: -0.1, y: GEARBOX.y, z0: 0.456, z1: GEARBOX.z0, r: 0.06 };
export function starterGeometry(): { body: THREE.BufferGeometry; band: THREE.BufferGeometry; terminal: THREE.BufferGeometry } {
  const s = STARTER;
  const len = s.z1 - s.z0;
  const body = merge([placed(cylinder(s.r, len - 0.02, 'z', 32), [s.x, s.y, (s.z0 + s.z1) / 2 + 0.01]), placed(cylinder(s.r * 0.8, 0.02, 'z', 32, s.r), [s.x, s.y, s.z0 + 0.01])]);
  const band = placed(sweepPipe([v3(0, 0, -0.02), v3(0, 0, 0.02)], s.r + 0.003, s.r - 0.001, 2, 32), [s.x, s.y, s.z0 + 0.06]);
  const terminal = placed(cylinder(0.008, 0.03, 'y', 8), [s.x - 0.02, s.y - s.r - 0.008, s.z0 + 0.06]);
  return { body, band, terminal };
}
export const starterTerminal = (): THREE.Vector3 => v3(STARTER.x - 0.02, STARTER.y - STARTER.r - 0.022, STARTER.z0 + 0.06);

export const FUEL_PUMP = { x: 0.1, y: GEARBOX.y, z0: 0.596, z1: GEARBOX.z0, r: 0.042 };
/** The fuel control unit: governor, acceleration control and pressure valves in one casting. */
export const FCU = { x: 0.1, y: GEARBOX.y, z0: 0.47, z1: FUEL_PUMP.z0, w: 0.1, h: 0.092 };

export function fuelPumpGeometry(): THREE.BufferGeometry {
  const p = FUEL_PUMP;
  return merge([placed(cylinder(p.r, p.z1 - p.z0, 'z', 24), [p.x, p.y, (p.z0 + p.z1) / 2]), placed(cylinder(0.012, 0.03, 'x', 10), [p.x + p.r + 0.008, p.y, p.z0 + 0.04])]);
}
export const fuelPumpInlet = (): THREE.Vector3 => v3(FUEL_PUMP.x + FUEL_PUMP.r + 0.022, FUEL_PUMP.y, FUEL_PUMP.z0 + 0.04);

export function fcuGeometry(): THREE.BufferGeometry {
  const f = FCU;
  const body = extrude(roundedRect(f.w, f.h, 0.012), f.z1 - f.z0, 0.003, 6).translate(f.x, f.y, f.z0);
  // the capsule that feels compressor delivery pressure, and the lever the thrust lever moves
  const capsule = placed(cylinder(0.022, 0.03, 'y', 16), [f.x, f.y + f.h / 2 + 0.013, f.z0 + 0.05]);
  const outlet = placed(cylinder(0.011, 0.024, 'z', 10), [f.x + 0.02, f.y - 0.01, f.z0 - 0.01]);
  return merge([body, capsule, outlet]);
}
export const fcuOutlet = (): THREE.Vector3 => v3(FCU.x + 0.02, FCU.y - 0.01, FCU.z0 - 0.022);
export const fcuSensePort = (): THREE.Vector3 => v3(FCU.x, FCU.y + FCU.h / 2 + 0.028, FCU.z0 + 0.05);
export const FCU_LEVER = { x: FCU.x + FCU.w / 2 + 0.006, y: FCU.y + 0.012, z: FCU.z0 + 0.075, length: 0.06 };
export function fcuLeverGeometry(): THREE.BufferGeometry {
  return merge([placed(box(0.006, 0.014, FCU_LEVER.length), [0, 0, -FCU_LEVER.length / 2 + 0.006]), placed(cylinder(0.009, 0.01, 'x', 12), [0, 0, 0])]);
}

/** The high-pressure cock: the last tap before the burners. */
export const HP_COCK = { x: 0.17, y: -0.3, z: 0.2 };
export function hpCockGeometry(): { body: THREE.BufferGeometry; lever: THREE.BufferGeometry } {
  const h = HP_COCK;
  const body = merge([placed(box(0.04, 0.04, 0.05), [h.x, h.y, h.z]), placed(cylinder(0.011, 0.07, 'z', 10), [h.x, h.y, h.z])]);
  const lever = merge([placed(box(0.008, 0.012, 0.07), [0, 0.006, 0.026]), placed(cylinder(0.01, 0.014, 'y', 10), [0, 0, 0])]);
  return { body, lever };
}

export const OIL_PUMP = { x: 0.09, y: GEARBOX.y, z0: GEARBOX.z1, z1: GEARBOX.z1 + 0.055, r: 0.036 };
export function oilPumpGeometry(): THREE.BufferGeometry {
  const p = OIL_PUMP;
  return merge([placed(cylinder(p.r, p.z1 - p.z0, 'z', 20), [p.x, p.y, (p.z0 + p.z1) / 2]), placed(box(0.05, 0.03, 0.03), [p.x, p.y - p.r, p.z0 + 0.025])]);
}

export const TACHO = { x: -0.1, y: GEARBOX.y, z0: GEARBOX.z1, z1: GEARBOX.z1 + 0.06, r: 0.024 };
export function tachoGeometry(): THREE.BufferGeometry {
  const p = TACHO;
  return placed(cylinder(p.r, p.z1 - p.z0, 'z', 16), [p.x, p.y, (p.z0 + p.z1) / 2]);
}

export const OIL_TANK = { x: -0.335, y: 0.03, z0: 0.2, z1: 0.48, w: 0.1, h: 0.27 };
export function oilTankGeometry(): { tank: THREE.BufferGeometry; cap: THREE.BufferGeometry; straps: THREE.BufferGeometry } {
  const t = OIL_TANK;
  const tank = extrude(roundedRect(t.w, t.h, 0.04), t.z1 - t.z0, 0.01, 10).translate(t.x, t.y, t.z0);
  const cap = merge([placed(cylinder(0.02, 0.022, 'y', 14), [t.x, t.y + t.h / 2 + 0.008, t.z1 - 0.07]), placed(cylinder(0.026, 0.008, 'y', 8), [t.x, t.y + t.h / 2 + 0.022, t.z1 - 0.07])]);
  const straps = merge([t.z0 + 0.06, t.z1 - 0.06].map((z) => merge([placed(box(0.012, t.h + 0.01, 0.014), [t.x - t.w / 2 - 0.004, t.y, z]), placed(box(t.w + 0.07, 0.008, 0.014), [t.x + 0.03, t.y + t.h / 2 + 0.002, z]), placed(box(t.w + 0.07, 0.008, 0.014), [t.x + 0.03, t.y - t.h / 2 - 0.002, z])])));
  return { tank, cap, straps };
}

/** Oil is cooled by the fuel on its way to the burners. */
export const OIL_COOLER = { x: 0.13, y: -0.295, z0: 0.3, z1: 0.42, r: 0.03 };
export function oilCoolerGeometry(): THREE.BufferGeometry {
  const c = OIL_COOLER;
  return merge([placed(cylinder(c.r, c.z1 - c.z0, 'z', 20), [c.x, c.y, (c.z0 + c.z1) / 2]), placed(cylinder(c.r + 0.004, 0.012, 'z', 20), [c.x, c.y, c.z0 + 0.01]), placed(cylinder(c.r + 0.004, 0.012, 'z', 20), [c.x, c.y, c.z1 - 0.01])]);
}

/** The bleed valve sits on top of the compressor casing, over the fifth stage. */
export const BLEED = { z: 0.33, y0: 0.229, y1: 0.3, r: 0.04, lift: 0.018 };
export function bleedValveGeometry(): { body: THREE.BufferGeometry; cap: THREE.BufferGeometry; actuator: THREE.BufferGeometry } {
  const b = BLEED;
  const body = sweepPipe([v3(0, b.y0, b.z), v3(0, b.y1, b.z)], b.r, b.r - 0.006, 2, 28);
  const cap = merge([placed(cylinder(b.r + 0.008, 0.008, 'y', 28), [0, 0.004, 0]), placed(cylinder(0.006, 0.05, 'y', 8), [0, -0.022, 0])]);
  const actuator = merge([placed(cylinder(0.016, 0.05, 'z', 14), [0, b.y1 - 0.02, b.z - b.r - 0.03]), placed(box(0.01, 0.01, 0.03), [0, b.y1 - 0.02, b.z - b.r - 0.004])]);
  return { body, cap, actuator };
}

// ───────────────────────────── pipes ─────────────────────────────

export const pipe = (path: THREE.Vector3[], r = 0.006): THREE.BufferGeometry => sweepRod(path, r, Math.max(12, path.length * 8), 8);

export function fuelPaths(): Record<'tankToPump' | 'fcuToCooler' | 'coolerToCock' | 'cockToManifold' | 'sense', THREE.Vector3[]> {
  const inlet = fuelPumpInlet();
  const out = fcuOutlet();
  const c = OIL_COOLER;
  const h = HP_COCK;
  const bottom = polar(MANIFOLD.r, -72 * DEG, MANIFOLD.z);
  return {
    tankToPump: [v3(TANK.x + TANK.w / 2 + 0.03, TANK.y0 + 0.1, TANK.z + 0.3), v3(-0.5, TANK.y0 + 0.02, 0.58), v3(0.05, -0.95, 0.63), v3(0.3, -0.62, inlet.z), v3(0.25, GEARBOX.y, inlet.z), inlet],
    fcuToCooler: [out, v3(out.x + 0.012, out.y + 0.03, out.z - 0.02), v3(c.x, c.y, c.z1 + 0.012), v3(c.x, c.y, c.z1)],
    coolerToCock: [v3(c.x, c.y, c.z0), v3(c.x + 0.012, c.y, c.z0 - 0.03), v3(h.x, h.y, h.z + 0.05), v3(h.x, h.y, h.z + 0.035)],
    cockToManifold: [v3(h.x, h.y, h.z - 0.035), v3(h.x - 0.01, h.y, h.z - 0.09), v3(bottom.x + 0.01, bottom.y - 0.006, bottom.z + 0.05), bottom],
    sense: [fcuSensePort(), v3(FCU.x + 0.01, -0.3, 0.46), v3(0.105, -0.245, 0.3), v3(0.1, -0.24, 0.15), polar(0.236, -66 * DEG, 0.09)],
  };
}

const bearingFeed = (z: number, a: number, r: number): THREE.Vector3 => polar(r, a, z);

export function oilPaths(): Record<'tankToPump' | 'toFront' | 'pumpToCooler' | 'toCentre' | 'toRear' | 'scavengeFront' | 'scavengeRear' | 'toTank', THREE.Vector3[]> {
  const t = OIL_TANK;
  const p = OIL_PUMP;
  const c = OIL_COOLER;
  const pumpIn = v3(p.x, p.y - p.r - 0.015, p.z0 + 0.025);
  const pumpOut = v3(p.x + 0.02, p.y - p.r - 0.012, p.z0 + 0.025);
  const left = -150 * DEG;
  return {
    tankToPump: [v3(t.x, t.y - t.h / 2, t.z1 - 0.05), v3(t.x + 0.02, -0.25, t.z1 + 0.03), v3(-0.2, -0.47, 0.68), v3(0, -0.475, 0.8), pumpIn],
    // round the intake and in through the right-hand strut to the front bearing
    toFront: [pumpOut, v3(0.23, -0.38, 0.82), v3(0.335, -0.1, 0.77), v3(0.262, 0, INTAKE.strutZ), v3(0.09, 0, INTAKE.strutZ), v3(0.066, 0, BEARINGS.front)],
    // the oil for the two hot bearings goes through the cooler first
    pumpToCooler: [pumpOut, v3(0.21, -0.47, 0.68), v3(0.215, -0.33, 0.52), v3(c.x + c.r + 0.02, c.y, c.z1), v3(c.x + c.r - 0.004, c.y, c.z1 - 0.025)],
    // then along the bottom of the compressor and in through a diffuser strut
    toCentre: [v3(c.x - c.r + 0.004, c.y, c.z0 + 0.025), v3(0.08, -0.27, 0.25), v3(0.02, -0.262, 0.14), bearingFeed(DIFFUSER.strutZ, -90 * DEG, 0.252), bearingFeed(DIFFUSER.strutZ, -90 * DEG, 0.14), v3(0, -0.098, 0.03), v3(0, -0.082, BEARINGS.centre)],
    // and on along the shaft tunnel to the bearing in front of the turbine
    toRear: [v3(0, -0.098, 0.03), v3(0.012, -0.1, -0.05), v3(0.012, -0.1, -0.3), v3(0, -0.098, BEARINGS.rear + 0.02), v3(0, -0.082, BEARINGS.rear)],
    scavengeFront: [v3(-0.012, -0.066, BEARINGS.front), v3(-0.03, -0.09, 0.7), v3(-0.02, -0.2, DRIVE.z - 0.004), v3(-0.02, -0.3, DRIVE.z), v3(-0.03, GEARBOX.y + 0.03, DRIVE.z)],
    scavengeRear: [v3(-0.02, -0.08, BEARINGS.rear), v3(-0.03, -0.097, -0.3), v3(-0.03, -0.097, -0.02), bearingFeed(DIFFUSER.strutZ, left, 0.14), bearingFeed(DIFFUSER.strutZ, left, 0.252), v3(-0.21, -0.21, 0.3), v3(-0.2, -0.33, 0.56), v3(-0.15, GEARBOX.y + 0.03, 0.69)],
    toTank: [v3(-0.17, GEARBOX.y, 0.74), v3(-0.27, -0.36, 0.7), v3(-0.37, -0.2, 0.58), v3(t.x - 0.02, t.y + t.h / 2 - 0.04, t.z1 + 0.03), v3(t.x, t.y + t.h / 2 - 0.05, t.z1 - 0.005)],
  };
}

// ───────────────────────────── the test stand ─────────────────────────────

export const FLOOR_Y = -1.3;
export const TRUNNION = { z: -0.03, x: 0.286, r: 0.022 };
export const STAND = { x: 0.37, beam: 0.07, z0: -0.85, z1: 0.9, frontZ: 0.5 };

export function trunnionGeometry(): THREE.BufferGeometry {
  const t = TRUNNION;
  return merge([1, -1].flatMap((s) => [placed(cylinder(t.r, 0.11, 'x', 20), [s * (t.x + 0.035), 0, t.z]), placed(box(0.02, 0.09, 0.11), [s * (t.x - 0.004), 0, t.z])]));
}

export function standGeometry(): { frame: THREE.BufferGeometry; blocks: THREE.BufferGeometry; links: THREE.BufferGeometry } {
  const s = STAND;
  const b = s.beam;
  const frame: THREE.BufferGeometry[] = [];
  const blocks: THREE.BufferGeometry[] = [];
  const links: THREE.BufferGeometry[] = [];
  const len = s.z1 - s.z0;
  const zc = (s.z0 + s.z1) / 2;
  for (const side of [1, -1]) {
    const x = side * s.x;
    frame.push(placed(box(b, b, len), [x, FLOOR_Y + b / 2, zc]));
    // the main post under each trunnion, braced fore and aft against the thrust
    frame.push(placed(box(b, -0.06 - FLOOR_Y - b, b), [x, (FLOOR_Y + b - 0.06) / 2, TRUNNION.z]));
    frame.push(rodBetween(v3(x, FLOOR_Y + b, TRUNNION.z + 0.62), v3(x, -0.3, TRUNNION.z + 0.03), 0.024, 4));
    frame.push(rodBetween(v3(x, FLOOR_Y + b, TRUNNION.z - 0.55), v3(x, -0.45, TRUNNION.z - 0.03), 0.024, 4));
    blocks.push(placed(box(0.1, 0.12, 0.13), [x, -0.02, TRUNNION.z]));
    // a swinging link steadies the front and lets the engine grow as it heats
    const top = polar(tipR(s.frontZ) + 0.02, side > 0 ? -58 * DEG : -122 * DEG, s.frontZ);
    links.push(rodBetween(v3(x, FLOOR_Y + b, s.frontZ), top, 0.014, 10));
    links.push(placed(cylinder(0.02, 0.03, 'z', 12), [top.x, top.y, top.z]));
    links.push(placed(cylinder(0.02, 0.03, 'z', 12), [x, FLOOR_Y + b + 0.01, s.frontZ]));
  }
  for (const z of [s.z0 + b / 2, TRUNNION.z, s.frontZ, s.z1 - b / 2]) frame.push(placed(box(2 * s.x - b, b, b), [0, FLOOR_Y + b / 2, z]));
  return { frame: merge(frame), blocks: merge(blocks), links: merge(links) };
}

/** Six hundred litres of kerosene on the floor beside the stand. */
export const TANK = { x: -1.12, z: 0.25, w: 0.7, d: 1.15, y0: FLOOR_Y + 0.1, h: 0.76, wall: 0.012 };
export const TANK_FUEL = { floor: TANK.y0 + TANK.wall, fullHeight: TANK.h - 2 * TANK.wall - 0.02 };

export function tankGeometry(): { shell: THREE.BufferGeometry; feet: THREE.BufferGeometry; cap: THREE.BufferGeometry; pump: THREE.BufferGeometry } {
  const t = TANK;
  const shell = extrude(roundedRect(t.w, t.d, 0.07), t.h, 0.012, 8)
    .rotateX(-Math.PI / 2)
    .translate(t.x, t.y0, t.z);
  const feet = merge([-1, 1].map((s) => placed(box(t.w - 0.1, t.y0 - FLOOR_Y, 0.1), [t.x, (t.y0 + FLOOR_Y) / 2, t.z + s * 0.38])));
  const cap = merge([placed(cylinder(0.05, 0.03, 'y', 20), [t.x - 0.12, t.y0 + t.h + 0.012, t.z - 0.3]), placed(cylinder(0.06, 0.012, 'y', 10), [t.x - 0.12, t.y0 + t.h + 0.03, t.z - 0.3])]);
  // the low-pressure pump stands in the fuel, at the outlet
  const pump = merge([placed(cylinder(0.045, 0.16, 'y', 18), [t.x + t.w / 2 - 0.09, t.y0 + 0.1, t.z + 0.3]), placed(cylinder(0.014, 0.1, 'x', 10), [t.x + t.w / 2 - 0.02, t.y0 + 0.1, t.z + 0.3])]);
  return { shell, feet, cap, pump };
}

export function tankFuelGeometry(): THREE.BufferGeometry {
  const t = TANK;
  return extrude(roundedRect(t.w - 2 * t.wall, t.d - 2 * t.wall, 0.06), 1, 0, 8).rotateX(-Math.PI / 2);
}

export const BATTERY = { x: 0.95, z: 0.5, w: 0.34, d: 0.56, h: 0.3, y0: FLOOR_Y + 0.12 };

export function batteryGeometry(): { case: THREE.BufferGeometry; posts: THREE.BufferGeometry; cart: THREE.BufferGeometry } {
  const b = BATTERY;
  const body = extrude(roundedRect(b.w, b.d, 0.02), b.h, 0.006, 6)
    .rotateX(-Math.PI / 2)
    .translate(b.x, b.y0, b.z);
  const posts = merge([-1, 1].map((s) => placed(cylinder(0.014, 0.03, 'y', 10), [b.x - 0.08, b.y0 + b.h + 0.012, b.z + s * 0.18])));
  const cart: THREE.BufferGeometry[] = [placed(box(b.w + 0.08, 0.03, b.d + 0.08), [b.x, b.y0 - 0.016, b.z])];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cart.push(placed(cylinder(0.045, 0.03, 'x', 16), [b.x + sx * (b.w / 2 + 0.02), FLOOR_Y + 0.045, b.z + sz * (b.d / 2 - 0.05)]));
  return { case: body, posts, cart: merge(cart) };
}
export const batteryPost = (): THREE.Vector3 => v3(BATTERY.x - 0.08, BATTERY.y0 + BATTERY.h + 0.03, BATTERY.z - 0.18);

export function starterCablePath(): THREE.Vector3[] {
  const a = batteryPost();
  const b = starterTerminal();
  return [a, v3(a.x - 0.03, a.y + 0.07, a.z), v3(0.6, FLOOR_Y + 0.5, 0.48), v3(0.25, -0.9, 0.47), v3(b.x + 0.02, b.y - 0.22, b.z), b];
}

// ───────────────────────────── the gas itself ─────────────────────────────

/** How far the visible jet reaches behind the nozzle. */
export const PLUME_LENGTH = 1.6;

/**
 * The walls of the gas path from the intake to the nozzle: the inner wall
 * (nose, drum, inner casing, exhaust cone) and the outer wall, each as [z, r]
 * running from the front of the engine to the back.
 */
export function gasPathProfile(): { inner: [number, number][]; outer: [number, number][] } {
  const outer: [number, number][] = [
    [0.8, 0.251],
    [0.74, 0.2415],
    [INTAKE.zFlange, INTAKE.rThroat - 0.0005],
  ];
  const n = 12;
  for (let i = 1; i <= n; i++) {
    const z = INTAKE.zFlange + ((COMP.z1 - INTAKE.zFlange) * i) / n;
    outer.push([z, tipR(z) - 0.0005]);
  }
  for (let i = 1; i < OUTER_WALL.length; i++) outer.push([OUTER_WALL[i][0], OUTER_WALL[i][1] - 0.0005]);
  outer.push([-0.56, 0.232], [EXHAUST.zPipe, EXHAUST.rPipe - 0.0005], [EXHAUST.zExit, NOZZLE_RADIUS - 0.0005]);
  // up the middle from the tip of the exhaust cone: along the inner casing, the drum and the nose
  const inner: [number, number][] = [
    [EXHAUST.coneTip - 0.002, 0],
    [-0.84, 0.0285],
    [-0.79, 0.0645],
    [-0.7, 0.1105],
    [-0.6, 0.1475],
    [-0.54, 0.1605],
    [-0.498, 0.1625],
    [-0.444, TURBINE.rHub],
  ];
  for (let i = INNER_WALL.length - 2; i >= 0; i--) inner.push([INNER_WALL[i][0], INNER_WALL[i][1] + 0.0005]);
  for (let i = n; i >= 0; i--) {
    const z = COMP.z0 + ((COMP.z1 - COMP.z0) * i) / n;
    inner.push([z, hubR(z) + 0.0005]);
  }
  inner.push([0.626, 0.1055], [0.68, 0.1045], [0.74, 0.0995], [0.8, 0.0865]);
  return { inner: inner.reverse(), outer };
}

/** The two ends of the gas path along the axis. */
export const GAS_PATH = { zFront: 0.8, zBack: EXHAUST.zExit };

/**
 * The space the air and gas occupy, from the intake to the nozzle, as one
 * closed body. It is shaded as a volume (see `view/gasPath.ts`).
 */
export function gasPathGeometry(): THREE.BufferGeometry {
  const { inner, outer } = gasPathProfile();
  return latheZ([...inner.reverse(), ...outer, [EXHAUST.zExit, 0]], 64);
}

/** The jet behind the nozzle: a body that the gas shader fades out along its length. */
export function plumeGeometry(): THREE.BufferGeometry {
  const z0 = EXHAUST.zExit;
  return latheZ(
    [
      [z0, 0],
      [z0, NOZZLE_RADIUS - 0.001],
      [z0 - 0.5 * PLUME_LENGTH, NOZZLE_RADIUS * 1.12],
      [z0 - PLUME_LENGTH, NOZZLE_RADIUS * 1.3],
      [z0 - PLUME_LENGTH, 0],
    ],
    40,
  );
}

/** Check used by the tests: every solid here must face outward. */
export const volumeOf = signedVolume;
