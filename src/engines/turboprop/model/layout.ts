import * as THREE from 'three';
import { clamp01 } from '../../../core/mathx';
import { v3 } from '../../../core/geom';

/**
 * Where everything is in the turboprop: the walls of the gas path, as [z, r]
 * lines, and the regions of gas between them.
 *
 * The engine lies along Z with the propeller at +Z. Y is up. Dimensions in
 * metres, after the small reverse-flow free-turbine turboprops of commuter and
 * utility aircraft: about half a metre across the gas generator case.
 *
 * The gas path doubles back twice. Air enters through a screen at the back,
 * runs forward through the compressor and out of the diffuser into the space
 * round the flame tube, still running forward. It enters the flame tube near
 * its front, burns, and the gas runs back to the rear of the flame tube,
 * where the exit duct turns it right round and inward. Forward again through
 * the compressor turbine and the power turbine, it leaves sideways through two
 * stacks just behind the reduction gearbox. So z alone does not say where a
 * point is in the gas path: the regions below are shapes in the (z, r) plane.
 */

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export type ZR = [number, number];

// ───────────────────────────── compressor ─────────────────────────────

/** The three axial stages, from the compressor face to the impeller eye. */
export const AX = { z0: -0.52, z1: -0.365, stages: 3, rTip0: 0.105, rTip1: 0.097, rHub0: 0.056, rHub1: 0.074 };
const axAlong = (z: number) => clamp01((z - AX.z0) / (AX.z1 - AX.z0));
export const axTip = (z: number): number => AX.rTip0 + (AX.rTip1 - AX.rTip0) * axAlong(z);
export const axHub = (z: number): number => AX.rHub0 + (AX.rHub1 - AX.rHub0) * Math.pow(axAlong(z), 0.8);
export const axRotorZ = (k: number): number => -0.503 + 0.05 * k;
export const axStatorZ = (k: number): number => -0.477 + 0.05 * k;

/**
 * The centrifugal impeller. Its hub and its shroud are quarter ellipses round
 * the same corner: the air comes in axially at the eye and leaves radially at
 * the tip.
 */
export const IMP = { z0: -0.365, rExit: 0.135, hubDz: 0.068, hubDr: 0.061, shroudDz: 0.056, shroudDr: 0.038, backZ: -0.285, blades: 13 };
/** A point on the hub line, m from 0 (eye) to 1 (tip). */
export const impHub = (m: number): ZR => [IMP.z0 + IMP.hubDz * Math.sin((m * Math.PI) / 2), IMP.rExit - IMP.hubDr * Math.cos((m * Math.PI) / 2)];
export const impShroud = (m: number): ZR => [IMP.z0 + IMP.shroudDz * Math.sin((m * Math.PI) / 2), IMP.rExit - IMP.shroudDr * Math.cos((m * Math.PI) / 2)];

/** The radial diffuser: a flat channel with vanes, then the air spills into the case. */
export const DIFF = { zRear: -0.309, zFront: -0.297, r0: 0.137, r1: 0.19, coverZ: -0.285, vanes: 22 };

// ───────────────────────────── gas generator case and combustion ─────────────────────────────

export const CASE = { r: 0.252, t: 0.006, z1: 0.1 };
/** Inner face of the rear of the case, from the diffuser exit round to the straight. */
export const CASE_DOME: ZR[] = [
  [DIFF.zRear, DIFF.r1],
  [-0.307, 0.212],
  [-0.298, 0.232],
  [-0.283, 0.246],
  [-0.262, CASE.r],
];

/**
 * The annular flame tube. Its dome is at the front; the gas inside runs
 * backward to the exit duct.
 */
export const LINER = { zDome: 0.044, zRear: -0.18, rIn: 0.158, rOut: 0.218, rMid: 0.188, wall: 0.003, nozzles: 14, zNozzle: 0.014 };
/** Inside of the flame tube, where the flame is. */
export const LINER_GAS: ZR[] = [
  [LINER.zRear, LINER.rIn + LINER.wall],
  [0.024, LINER.rIn + LINER.wall],
  [0.038, 0.168],
  [LINER.zDome, LINER.rMid],
  [0.038, 0.208],
  [0.024, LINER.rOut - LINER.wall],
  [LINER.zRear, LINER.rOut - LINER.wall],
];
/** Outside of the flame tube. */
export const LINER_SHELL: ZR[] = [
  [LINER.zRear, LINER.rIn],
  [0.026, LINER.rIn],
  [0.042, 0.166],
  [LINER.zDome + 0.004, LINER.rMid],
  [0.042, 0.21],
  [0.026, LINER.rOut],
  [LINER.zRear, LINER.rOut],
];

/**
 * The exit duct at the back of the flame tube: the outer wall is half an
 * ellipse that turns the gas through 180 degrees and inward, the nose is the
 * small bend on the inside of the turn.
 */
export const EXIT = { zc: LINER.zRear, rc: 0.156, ar: 0.059, az: 0.065, noseR: 0.146, noseRadius: 0.015, t: 0.003 };
export function exitArc(grow = 0, n = 24): ZR[] {
  const pts: ZR[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI;
    pts.push([EXIT.zc - (EXIT.az + grow) * Math.sin(a), EXIT.rc + (EXIT.ar + grow) * Math.cos(a)]);
  }
  return pts;
}
export function noseArc(n = 12): ZR[] {
  const pts: ZR[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI;
    // from the bottom of the nose round the back to the top
    pts.push([EXIT.zc - EXIT.noseRadius * Math.sin(a), EXIT.noseR - EXIT.noseRadius * Math.cos(a)]);
  }
  return pts;
}

// ───────────────────────────── turbines ─────────────────────────────

export const CT = { zIn: LINER.zRear, ngvZ: -0.158, rotorZ: -0.124, zOut: -0.1, rHub: 0.097, rTip: 0.131, discZ0: -0.134, discZ1: -0.114 };
/** The interturbine duct, where the ITT probes sit. */
export const ITD = { z0: CT.zOut, z1: -0.08, probeZ: -0.09, probes: 8 };
export const PT = { zIn: ITD.z1, ngvZ: -0.067, rotorZ: -0.039, zOut: -0.025, rHub0: 0.1, rHub1: 0.104, rTip0: 0.144, rTip1: 0.146, discZ0: -0.05, discZ1: -0.028 };
export const ptHub = (z: number): number => PT.rHub0 + ((PT.rHub1 - PT.rHub0) * (z - PT.zIn)) / (PT.zOut - PT.zIn);
export const ptTip = (z: number): number => PT.rTip0 + ((PT.rTip1 - PT.rTip0) * (z - PT.zIn)) / (PT.zOut - PT.zIn);
/** Shroud of the turbines, as [z, r] from the CT entry forward to the PT exit. */
export const SHROUD: ZR[] = [
  [CT.zIn, CT.rTip],
  [CT.zOut, CT.rTip],
  [PT.zIn, PT.rTip0],
  [PT.zOut, PT.rTip1],
];

// ───────────────────────────── exhaust ─────────────────────────────

/** Inner face of the outer wall of the exhaust duct, from the PT exit forward. */
export const EXH_OUT: ZR[] = [
  [PT.zOut, PT.rTip1],
  [0.06, 0.152],
  [0.085, 0.185],
  [0.1, 0.222],
  [0.112, 0.241],
  [0.285, 0.241],
  [0.295, 0.228],
];
/** The inner wall: the housing of the power turbine shaft and its bearings. */
export const EXH_HUB: ZR[] = [
  [PT.zOut, PT.rHub1],
  [0.06, 0.1],
  [0.12, 0.088],
  [0.295, 0.085],
];
export const EXH = { zFront: 0.295, t: 0.004 };

/**
 * The two exhaust stacks, one each side. Each leaves the duct sideways and
 * turns back so that the gas leaves 32 degrees off the axis, toward the rear.
 */
export const STACK = { zRoot: 0.195, rIn: 0.08, flare: 0.012, t: 0.004 };
export function stackPath(side: 1 | -1): THREE.Vector3[] {
  const s = side;
  return [v3(s * 0.205, 0, 0.198), v3(s * 0.27, 0, 0.196), v3(s * 0.318, 0, 0.178), v3(s * 0.35, 0, 0.145), v3(s * 0.372, 0, 0.108), v3(s * 0.387, 0, 0.083)];
}
export const stackRadius = (t: number): number => STACK.rIn + STACK.flare * t * t;

// ───────────────────────────── intake ─────────────────────────────

/** The inlet plenum: air comes in through a screen all round and turns forward into the compressor. */
export const INLET = { zRear: -0.69, zScreen1: -0.565, rScreen: 0.24, rHub: 0.05 };
/** The bellmouth: front wall of the plenum, from the screen into the compressor. */
export const BELLMOUTH: ZR[] = [
  [INLET.zScreen1, INLET.rScreen],
  [-0.565, 0.2],
  [-0.56, 0.16],
  [-0.55, 0.13],
  [-0.535, 0.112],
  [AX.z0, AX.rTip0],
];
/** The centre body, which carries the front bearing of the gas generator. */
export const CENTRE_BODY: ZR[] = [
  [AX.z0, AX.rHub0],
  [-0.56, 0.054],
  [-0.62, 0.051],
  [INLET.zRear, INLET.rHub],
];

// ───────────────────────────── shafts and bearings ─────────────────────────────

/** Front face of the cone that carries the No. 2 bearing in front of the impeller. */
export const N2_SUPPORT: ZR[] = [
  [DIFF.coverZ, 0.14],
  [-0.27, 0.104],
  [-0.235, 0.064],
  [-0.215, 0.05],
];

export const GG_SHAFT = { r: 0.019, z0: -0.73, z1: CT.discZ0 };
export const PT_SHAFT = { r: 0.024, z0: PT.discZ1, z1: 0.4 };
export const BEARING_Z = { no1: -0.6, no2: -0.215, no3: 0.11, no4: 0.27 };

// ───────────────────────────── front: gearbox and propeller ─────────────────────────────

/** The reduction gearbox: two planetary stages, 4 : 1 then 3.75 : 1. */
export const RGB = { z0: 0.3, z1: 0.74, stage1Z: 0.4, stage2Z: 0.58 };
export const GEARS = {
  stage1: { sun: 18, planet: 18, ring: 54, module: 0.00333, width: 0.034, planets: 3 },
  stage2: { sun: 24, planet: 21, ring: 66, module: 0.00375, width: 0.05, planets: 3 },
};
export const pitchR = (teeth: number, module: number): number => (teeth * module) / 2;

export const PROP = { bladeZ: 0.84, hubR: 0.13, spinnerZ0: 0.75, spinnerTip: 1.06, spinnerR: 0.21, flangeZ: 0.74 };

// ───────────────────────────── the gas regions ─────────────────────────────

/** What is at a point of the (z, r) plane. 0 means metal or outside the engine. */
export const REGION = {
  none: 0,
  inlet: 1,
  axial: 2,
  impeller: 3,
  diffuser: 4,
  plenum: 5,
  liner: 6,
  exit: 7,
  ct: 8,
  itd: 9,
  pt: 10,
  exhaust: 11,
  /** used only by the stacks, which are not round the axis */
  stack: 12,
} as const;

export interface GasRegion {
  id: number;
  polygon: ZR[];
  /** how far along the region the gas has come at (z, r), 0..1 */
  stream: (z: number, r: number) => number;
}

/** Offset a [z, r] line sideways by d; positive d moves it to the left of its direction of travel. */
export function offsetLine(pts: ZR[], d: number): ZR[] {
  const out: ZR[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dz = b[0] - a[0];
    const dr = b[1] - a[1];
    const len = Math.hypot(dz, dr) || 1;
    out.push([pts[i][0] - (dr / len) * d, pts[i][1] + (dz / len) * d]);
  }
  return out;
}

const impPoly = (): ZR[] => {
  const hub: ZR[] = [];
  const shroud: ZR[] = [];
  for (let i = 0; i <= 16; i++) {
    hub.push(impHub(i / 16));
    shroud.push(impShroud(i / 16));
  }
  return [...hub, [DIFF.zFront, DIFF.r0], [DIFF.zRear, DIFF.r0], ...shroud.reverse()];
};

const axPoly = (): ZR[] => {
  const hub: ZR[] = [];
  const tip: ZR[] = [];
  for (let i = 0; i <= 10; i++) {
    const z = AX.z0 + ((AX.z1 - AX.z0) * i) / 10;
    hub.push([z, axHub(z)]);
    tip.push([z, axTip(z)]);
  }
  return [...hub, ...tip.reverse()];
};

/** Outer face of the exhaust duct's outer wall, from the PT exit to where it meets the case. */
const exhOuterFace = (): ZR[] => offsetLine(EXH_OUT, EXH.t);
/** Radius of the outside of the exhaust duct at z, over the flare where it meets the case. */
export function exhaustOuterFace(z: number): number {
  const f = exhOuterFace();
  for (let i = 1; i < f.length; i++) {
    if (z <= f[i][0]) {
      const [z0, r0] = f[i - 1];
      const [z1, r1] = f[i];
      return r0 + ((r1 - r0) * (z - z0)) / (z1 - z0);
    }
  }
  return f[f.length - 1][1];
}

const plenumPoly = (): ZR[] => {
  const duct = exhOuterFace();
  return [
    ...CASE_DOME,
    [CASE.z1 - 0.006, CASE.r],
    [CASE.z1 - 0.006, exhaustOuterFace(CASE.z1 - 0.006)],
    duct[2],
    duct[1],
    [PT.zOut, PT.rTip1 + 0.004],
    [PT.zIn, PT.rTip0 + 0.004],
    [CT.zOut, CT.rTip + 0.004],
    [EXIT.zc - 0.005, CT.rTip + 0.004],
    [EXIT.zc - 0.005, CT.rHub - 0.003],
    [-0.2613, CT.rHub - 0.003],
    N2_SUPPORT[1],
    N2_SUPPORT[0],
    [DIFF.coverZ, DIFF.r1],
    [DIFF.zFront, DIFF.r1],
  ];
};

const exitPoly = (): ZR[] => [...exitArc(0), [EXIT.zc, EXIT.noseR - EXIT.noseRadius], ...noseArc(), [EXIT.zc, LINER.rOut - LINER.wall]];

/** Solid bits inside other regions: the skin of the flame tube and its exit duct, and the nose. */
const masks = (): ZR[][] => {
  const outer = exitArc(EXIT.t);
  const inner = exitArc(0).reverse();
  return [LINER_SHELL, [...outer, ...inner], [...noseArc(), [EXIT.zc + 0.0001, EXIT.noseR + EXIT.noseRadius], [EXIT.zc + 0.0001, EXIT.noseR - EXIT.noseRadius]]];
};

const along = (a: number, b: number) => (x: number) => clamp01((x - a) / (b - a));

/** Every region of gas, in the order they are tested: the first that holds a point owns it. */
export function gasRegions(): GasRegion[] {
  const s = (f: (z: number, r: number) => number) => f;
  return [
    { id: REGION.liner, polygon: LINER_GAS, stream: s((z) => clamp01((LINER.zDome - z) / (LINER.zDome - LINER.zRear))) },
    {
      id: REGION.exit,
      polygon: exitPoly(),
      stream: s((z, r) => clamp01(Math.atan2(EXIT.zc - z, r - EXIT.noseR) / Math.PI)),
    },
    { id: REGION.ct, polygon: [[CT.zIn, CT.rHub], [CT.zOut, CT.rHub], [CT.zOut, CT.rTip], [CT.zIn, CT.rTip]], stream: s((z) => along(CT.zIn, CT.zOut)(z)) },
    { id: REGION.itd, polygon: [[ITD.z0, CT.rHub], [ITD.z1, PT.rHub0], [ITD.z1, PT.rTip0], [ITD.z0, CT.rTip]], stream: s((z) => along(ITD.z0, ITD.z1)(z)) },
    { id: REGION.pt, polygon: [[PT.zIn, PT.rHub0], [PT.zOut, PT.rHub1], [PT.zOut, PT.rTip1], [PT.zIn, PT.rTip0]], stream: s((z) => along(PT.zIn, PT.zOut)(z)) },
    { id: REGION.exhaust, polygon: [...EXH_HUB, ...EXH_OUT.slice().reverse()], stream: s((z) => along(PT.zOut, EXH.zFront)(z)) },
    ...masks().map((polygon) => ({ id: REGION.none, polygon, stream: () => 0 })),
    { id: REGION.plenum, polygon: plenumPoly(), stream: s((z) => along(DIFF.zRear, LINER.zDome)(z)) },
    { id: REGION.diffuser, polygon: [[DIFF.zRear, DIFF.r0], [DIFF.zFront, DIFF.r0], [DIFF.zFront, DIFF.r1], [DIFF.zRear, DIFF.r1]], stream: s((_z, r) => along(DIFF.r0, DIFF.r1)(r)) },
    {
      id: REGION.impeller,
      polygon: impPoly(),
      stream: s((z, r) => clamp01(Math.atan2(z - IMP.z0, IMP.rExit - r) / (Math.PI / 2))),
    },
    { id: REGION.axial, polygon: axPoly(), stream: s((z) => along(AX.z0, AX.z1)(z)) },
    {
      id: REGION.inlet,
      polygon: [[INLET.zRear, INLET.rScreen], ...BELLMOUTH, ...CENTRE_BODY],
      stream: s((_z, r) => clamp01((INLET.rScreen - r) / (INLET.rScreen - AX.rHub0))),
    },
  ];
}

function inside(poly: ZR[], z: number, r: number): boolean {
  let inPoly = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [zi, ri] = poly[i];
    const [zj, rj] = poly[j];
    if (ri > r !== rj > r && z < ((zj - zi) * (r - ri)) / (rj - ri) + zi) inPoly = !inPoly;
  }
  return inPoly;
}

/** Finds which region a point of the (z, r) plane is in. Build once, ask often. */
export class RegionMap {
  readonly regions: GasRegion[];
  private boxes: [number, number, number, number][];

  constructor() {
    this.regions = gasRegions();
    this.boxes = this.regions.map((g) => {
      let z0 = Infinity;
      let z1 = -Infinity;
      let r0 = Infinity;
      let r1 = -Infinity;
      for (const [z, r] of g.polygon) {
        z0 = Math.min(z0, z);
        z1 = Math.max(z1, z);
        r0 = Math.min(r0, r);
        r1 = Math.max(r1, r);
      }
      return [z0, z1, r0, r1];
    });
  }

  /** The region at (z, r), or null where there is no gas. */
  at(z: number, r: number): GasRegion | null {
    for (let i = 0; i < this.regions.length; i++) {
      const b = this.boxes[i];
      if (z < b[0] || z > b[1] || r < b[2] || r > b[3]) continue;
      if (inside(this.regions[i].polygon, z, r)) return this.regions[i].id === REGION.none ? null : this.regions[i];
    }
    return null;
  }
}

/** The span of the (z, r) plane the gas display covers. */
export const GAS_BOX = { z0: -0.7, z1: 0.3, r1: 0.26 };

/** Distance from a point to a stack's centre line, and how far along it the nearest point is (0..1). */
export function stackDistance(p: THREE.Vector3, side: 1 | -1): { d: number; t: number } {
  const pts = stackPath(side);
  let best = Infinity;
  let bestT = 0;
  let run = 0;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += pts[i].distanceTo(pts[i - 1]);
  const ab = new THREE.Vector3();
  const ap = new THREE.Vector3();
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    ab.subVectors(b, a);
    const len = ab.length();
    ap.subVectors(p, a);
    const u = clamp01(ap.dot(ab) / (len * len));
    const d = ap.addScaledVector(ab, -u).length();
    if (d < best) {
      best = d;
      bestT = (run + u * len) / total;
    }
    run += len;
  }
  return { d: best, t: bestT };
}
