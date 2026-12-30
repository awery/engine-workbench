import * as THREE from 'three';
import { cylinder, extrude, merge, placed, rodBetween, roundedRect, subtract, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { type BearingSpec, type RowSpec, bearingGeometry, bladeRow, latheZ, polar, strut } from '../../shared/blading';
import {
  AX,
  BEARING_Z,
  BELLMOUTH,
  CASE,
  CASE_DOME,
  CENTRE_BODY,
  CT,
  DEG,
  DIFF,
  EXH,
  EXH_HUB,
  EXH_OUT,
  EXIT,
  GG_SHAFT,
  IMP,
  INLET,
  ITD,
  LINER,
  LINER_GAS,
  LINER_SHELL,
  N2_SUPPORT,
  PT,
  PT_SHAFT,
  SHROUD,
  STACK,
  TAU,
  type ZR,
  axHub,
  axRotorZ,
  axStatorZ,
  axTip,
  exhaustOuterFace,
  exitArc,
  impHub,
  impShroud,
  noseArc,
  offsetLine,
  ptHub,
  ptTip,
  stackPath,
  stackRadius,
} from './layout';

/**
 * The core of the turboprop: compressor, combustion, the two turbines and the
 * exhaust duct, all built round the engine axis from the lines in layout.ts.
 */

/** A sheet of metal along a [z, r] line, thickness t to the left of its direction of travel. */
export function sheet(line: ZR[], t: number, segments = 72): THREE.BufferGeometry {
  return latheZ([...line, ...offsetLine(line, t).reverse()], segments);
}

// ───────────────────────────── intake ─────────────────────────────

/** Rear wall, bellmouth and centre body of the inlet case. The oil tank is cast into the lower half. */
export function inletCaseGeometry(): THREE.BufferGeometry {
  const rear = latheZ([
    [INLET.zRear, INLET.rHub],
    [INLET.zRear, INLET.rScreen + 0.012],
    [INLET.zRear - 0.012, INLET.rScreen + 0.012],
    [INLET.zRear - 0.012, INLET.rHub],
  ]);
  // a hair in front of the compressor casing, which carries on along the same line: faces level with one another flicker
  const bell = sheet(offsetLine([[INLET.zScreen1, INLET.rScreen + 0.0115], ...BELLMOUTH.slice(1)], -0.0003), 0.006);
  const body = latheZ([[INLET.zRear, 0], ...CENTRE_BODY.slice().reverse().map(([z, r]) => [z, r - 0.0005] as ZR), [-0.53, 0.054], [-0.53, 0]], 48);
  return merge([rear, bell, body]);
}

/** The screen round the inlet, which keeps stones and birds out of the compressor. */
export function screenGeometry(): { mesh: THREE.BufferGeometry; frame: THREE.BufferGeometry } {
  const r = INLET.rScreen;
  // the mesh ends in the middle of the outer hoops, and the bars a hair inside them: faces level with one another flicker
  const mesh = latheZ([
    [INLET.zRear + 0.004, r],
    [INLET.zScreen1 - 0.004, r],
    [INLET.zScreen1 - 0.004, r + 0.0015],
    [INLET.zRear + 0.004, r + 0.0015],
  ]);
  const frame: THREE.BufferGeometry[] = [];
  for (const z of [INLET.zRear + 0.004, (INLET.zRear + INLET.zScreen1) / 2, INLET.zScreen1 - 0.004]) {
    frame.push(
      latheZ([
        [z - 0.004, r - 0.002],
        [z + 0.004, r - 0.002],
        [z + 0.004, r + 0.006],
        [z - 0.004, r + 0.006],
      ]),
    );
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    frame.push(rodBetween(polar(r + 0.002, a, INLET.zRear + 0.0003), polar(r + 0.002, a, INLET.zScreen1 - 0.0003), 0.003, 6));
  }
  return { mesh, frame: merge(frame) };
}

// ───────────────────────────── compressor ─────────────────────────────

const AX_ROTOR_BLADES = [24, 28, 32];
const AX_STATOR_VANES = [36, 42, 46];

export function axRotorRow(k: number): RowSpec {
  const z = axRotorZ(k);
  const chord = 0.022 - 0.003 * k;
  return {
    count: AX_ROTOR_BLADES[k],
    z,
    rInner: axHub(z) - 0.002,
    rOuter: axTip(z) - 0.0012,
    chord: [chord, chord * 0.85],
    thickness: 0.1,
    camber: -0.08,
    stagger: [(30 + 6 * k) * DEG, (58 - 6 * k) * DEG],
  };
}

export function axStatorRow(k: number): RowSpec {
  const z = axStatorZ(k);
  const chord = 0.016 - 0.002 * k;
  return {
    count: AX_STATOR_VANES[k],
    z,
    rInner: axHub(z) + 0.0012,
    rOuter: axTip(z) + 0.002,
    chord: [chord * 0.9, chord],
    thickness: 0.1,
    camber: 0.09,
    stagger: [-24 * DEG, -18 * DEG],
    phase: 0.04,
  };
}

/** Drum carrying the three rows of axial blades, from the bearing journal to the impeller. */
export function axialDrumGeometry(): THREE.BufferGeometry {
  const outer: ZR[] = [
    [-0.53, GG_SHAFT.r],
    [-0.53, AX.rHub0 - 0.004],
    [AX.z0 - 0.002, AX.rHub0],
  ];
  for (let i = 1; i <= 10; i++) {
    const z = AX.z0 + ((AX.z1 - AX.z0) * i) / 10;
    outer.push([z, axHub(z)]);
  }
  outer.push([AX.z1 + 0.002, AX.rHub1 - 0.012], [AX.z1 + 0.002, GG_SHAFT.r]);
  const discs: THREE.BufferGeometry[] = [latheZ(outer)];
  return merge(discs);
}

/** The impeller: its hub, the back face and the bore that fits the shaft. */
export function impellerDiscGeometry(): THREE.BufferGeometry {
  const p: ZR[] = [[IMP.z0 - 0.002, GG_SHAFT.r]];
  p.push([IMP.z0 - 0.002, impHub(0)[1]]);
  for (let i = 1; i <= 20; i++) p.push(impHub(i / 20));
  p.push([-0.293, IMP.rExit], [-0.29, 0.11], [IMP.backZ, 0.07], [IMP.backZ, 0.042], [-0.29, 0.036], [-0.29, GG_SHAFT.r]);
  return latheZ(p, 96);
}

/**
 * Builds a thin blade between two surfaces of the impeller channel. The blade
 * follows the meridional line from eye to tip, leaning forward into the
 * rotation at the eye and swept back at the tip.
 */
function impellerVane(angle: number, m0: number, thick: number): THREE.BufferGeometry {
  const NM = 22;
  const NH = 5;
  const pos: number[] = [];
  const idx: number[] = [];
  const wrap = (m: number) => 0.7 * (1 - m) * (1 - m) - 0.32 * m * m;
  const point = (i: number, j: number, side: number): THREE.Vector3 => {
    const m = m0 + ((1 - m0) * i) / NM;
    const h = j / NH;
    const a = impHub(m);
    const b = impShroud(m);
    // a hair inside the hub and the shroud, so the blade meets the hub and clears the casing
    const hh = -0.04 + 1.02 * h;
    const z = a[0] + (b[0] - a[0]) * hh;
    const r = a[1] + (b[1] - a[1]) * hh;
    const t = thick * (0.6 + 0.4 * (1 - h)) * Math.min(1, (i + 0.5) / 3);
    const phi = angle + wrap(m) * (1 - 0.25 * h) + (side * t) / (2 * r);
    return v3(r * Math.cos(phi), r * Math.sin(phi), z);
  };
  const W = NH + 1;
  const layer = (NM + 1) * W;
  for (const side of [-1, 1]) {
    for (let i = 0; i <= NM; i++) {
      for (let j = 0; j <= NH; j++) {
        const p = point(i, j, side);
        pos.push(p.x, p.y, p.z);
      }
    }
  }
  const at = (s: number, i: number, j: number) => s * layer + i * W + j;
  for (let i = 0; i < NM; i++) {
    for (let j = 0; j < NH; j++) {
      idx.push(at(0, i, j), at(0, i + 1, j), at(0, i, j + 1), at(0, i + 1, j), at(0, i + 1, j + 1), at(0, i, j + 1));
      idx.push(at(1, i, j), at(1, i, j + 1), at(1, i + 1, j), at(1, i + 1, j), at(1, i, j + 1), at(1, i + 1, j + 1));
    }
  }
  // close the four edges
  for (let i = 0; i < NM; i++) {
    for (const j of [0, NH]) {
      const flip = j === 0;
      const a0 = at(0, i, j);
      const a1 = at(0, i + 1, j);
      const b0 = at(1, i, j);
      const b1 = at(1, i + 1, j);
      if (flip) idx.push(a0, b0, a1, a1, b0, b1);
      else idx.push(a0, a1, b0, a1, b1, b0);
    }
  }
  for (let j = 0; j < NH; j++) {
    for (const i of [0, NM]) {
      const flip = i === NM;
      const a0 = at(0, i, j);
      const a1 = at(0, i, j + 1);
      const b0 = at(1, i, j);
      const b1 = at(1, i, j + 1);
      if (flip) idx.push(a0, b0, a1, a1, b0, b1);
      else idx.push(a0, a1, b0, a1, b1, b0);
    }
  }
  // the windings above run clockwise seen from outside: turn every triangle round so the faces look outward
  for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Main vanes from the eye to the tip, and splitter vanes between them from a third of the way along. */
export function impellerVanesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < IMP.blades; i++) {
    const a = (i / IMP.blades) * TAU;
    parts.push(impellerVane(a, 0, 0.0034));
    parts.push(impellerVane(a + Math.PI / IMP.blades, 0.38, 0.003));
  }
  return merge(parts);
}

/** Vanes of the radial diffuser: wedges that slow the air leaving the impeller tip. */
export function diffuserVanesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const depth = DIFF.zFront - DIFF.zRear + 0.002;
  for (let i = 0; i < DIFF.vanes; i++) {
    const a = (i / DIFF.vanes) * TAU;
    const s = new THREE.Shape();
    // leading edge near the impeller, nearly tangential; the vane thickens and turns outward
    const pts: [number, number, number][] = [
      [DIFF.r0 + 0.006, 0, 0],
      [DIFF.r1 - 0.004, 0.42, -0.006],
      [DIFF.r1 - 0.004, 0.42, 0.009],
    ];
    pts.forEach(([r, da, w], k) => {
      const phi = a + da;
      const x = r * Math.cos(phi) - w * Math.sin(phi);
      const y = r * Math.sin(phi) + w * Math.cos(phi);
      if (k === 0) s.moveTo(x, y);
      else s.lineTo(x, y);
    });
    s.closePath();
    parts.push(extrude(s, depth, 0, 4).translate(0, 0, DIFF.zRear - 0.001));
  }
  return merge(parts);
}

/** The inner face of the compressor casing, from the bellmouth to the diffuser exit. */
const COMPRESSOR_LINE = (): ZR[] => {
  const p: ZR[] = [[INLET.zScreen1, INLET.rScreen + 0.012], ...BELLMOUTH.slice(1)];
  for (let i = 1; i <= 8; i++) {
    const z = AX.z0 + ((AX.z1 - AX.z0) * i) / 8;
    p.push([z, axTip(z)]);
  }
  for (let i = 1; i <= 14; i++) p.push(impShroud(i / 14));
  p.push([DIFF.zRear, DIFF.r0], [DIFF.zRear, DIFF.r1]);
  return p;
};

export function compressorCaseGeometry(): THREE.BufferGeometry {
  const line = COMPRESSOR_LINE();
  const parts = [sheet(line, 0.007, 96)];
  // stiffening rings over the stators, and the flange where the gas generator case bolts on
  for (let k = 0; k < AX.stages; k++) {
    const z = axStatorZ(k);
    const r = axTip(z) + 0.006;
    parts.push(
      latheZ([
        [z - 0.007, r],
        [z + 0.007, r],
        [z + 0.005, r + 0.008],
        [z - 0.005, r + 0.008],
      ]),
    );
  }
  return merge(parts);
}

/** The cover in front of the diffuser, and the cone from it that carries the No. 2 bearing. */
export function diffuserCoverGeometry(): THREE.BufferGeometry {
  const cover = latheZ([
    [DIFF.zFront, DIFF.r0 + 0.002],
    [DIFF.zFront, DIFF.r1],
    [DIFF.coverZ, DIFF.r1],
    [DIFF.coverZ, N2_SUPPORT[0][1]],
  ]);
  const cone = sheet(N2_SUPPORT.slice().reverse(), 0.004);
  return merge([cover, cone]);
}

// ───────────────────────────── gas generator case ─────────────────────────────

export function ggCaseGeometry(): THREE.BufferGeometry {
  // it ends a hair inside the front wall: faces level with one another flicker
  const line: ZR[] = [...CASE_DOME, [CASE.z1 - 0.0003, CASE.r]];
  const parts = [sheet(line, CASE.t, 96)];
  // flanges front and rear, and a belt where the engine mount ring clamps on
  parts.push(
    latheZ([
      [CASE.z1 - 0.012, CASE.r + CASE.t],
      [CASE.z1, CASE.r + CASE.t],
      [CASE.z1, CASE.r + 0.022],
      [CASE.z1 - 0.012, CASE.r + 0.022],
    ]),
  );
  // the front wall closes the case onto the exhaust duct
  const face = exhaustOuterFace(CASE.z1 - 0.006);
  parts.push(
    latheZ([
      [CASE.z1 - 0.006, face],
      [CASE.z1, exhaustOuterFace(CASE.z1)],
      [CASE.z1, CASE.r + CASE.t],
      [CASE.z1 - 0.006, CASE.r + CASE.t],
    ]),
  );
  parts.push(
    latheZ([
      [DIFF.zRear - 0.012, DIFF.r1 + 0.004],
      [DIFF.zRear + 0.004, DIFF.r1 + 0.004],
      [DIFF.zRear + 0.004, 0.214],
      [DIFF.zRear - 0.012, 0.214],
    ]),
  );
  return merge(parts);
}

// ───────────────────────────── combustion ─────────────────────────────

/** The flame tube, with its rows of air holes, and the exit duct with its nose. */
export function flameTubeGeometry(): THREE.BufferGeometry {
  const shell = latheZ([...LINER_SHELL, ...LINER_GAS.slice().reverse()], 96);
  const cutters: THREE.BufferGeometry[] = [];
  const ring = (z: number, r0: number, r1: number, radius: number, count: number, phase: number) => {
    for (let i = 0; i < count; i++) {
      const a = phase + (i / count) * TAU;
      cutters.push(rodBetween(polar(r0, a, z), polar(r1, a, z), radius, 10));
    }
  };
  // primary holes near the dome, then dilution holes that cool the gas before the turbine
  ring(-0.012, 0.205, 0.23, 0.006, 20, 0);
  ring(-0.012, 0.145, 0.172, 0.005, 20, TAU / 40);
  ring(-0.105, 0.205, 0.23, 0.0095, 10, TAU / 20);
  ring(-0.105, 0.145, 0.172, 0.008, 10, 0);
  const tube = subtract(shell, merge(cutters));
  const duct = latheZ([...exitArc(0), ...exitArc(EXIT.t).reverse()], 96);
  // the lip of the nose runs a hair inside the walls it joins: faces level with one another flicker
  const lip = EXIT.noseRadius - 0.0003;
  const nose = latheZ([...noseArc(), [EXIT.zc + 0.001, EXIT.noseR + lip], [EXIT.zc + 0.001, EXIT.noseR - lip]], 96);
  return merge([tube, duct, nose]);
}

export const MANIFOLD = { r: 0.292, z: LINER.zNozzle, tube: 0.007 };
export const nozzleAngle = (i: number): number => ((i + 0.5) / LINER.nozzles) * TAU;
/** Centre line of fuel nozzle i, from the manifold through the case into the flame tube. */
export function nozzlePath(i: number): THREE.Vector3[] {
  const a = nozzleAngle(i);
  return [polar(MANIFOLD.r, a, MANIFOLD.z), polar(0.268, a, MANIFOLD.z), polar(0.214, a, MANIFOLD.z), polar(0.204, a, MANIFOLD.z - 0.004)];
}

export function fuelNozzlesGeometry(): { stems: THREE.BufferGeometry; tips: THREE.BufferGeometry; manifold: THREE.BufferGeometry } {
  const stems: THREE.BufferGeometry[] = [];
  const tips: THREE.BufferGeometry[] = [];
  for (let i = 0; i < LINER.nozzles; i++) {
    const a = nozzleAngle(i);
    const p = nozzlePath(i);
    stems.push(rodBetween(p[0], p[1], 0.0075, 10));
    stems.push(rodBetween(polar(0.255, a, MANIFOLD.z), polar(0.264, a, MANIFOLD.z), 0.013, 8));
    tips.push(rodBetween(p[1], p[3], 0.0045, 10));
  }
  return { stems: merge(stems), tips: merge(tips), manifold: new THREE.TorusGeometry(MANIFOLD.r, MANIFOLD.tube, 10, 96).translate(0, 0, MANIFOLD.z) };
}

/** The two igniter plugs, low on either side, near the front of the flame tube. */
export const IGNITER = { z: -0.03, angles: [-35 * DEG, 215 * DEG], rTip: 0.212, rTop: 0.3 };
export function igniterGeometry(): { body: THREE.BufferGeometry; insulator: THREE.BufferGeometry } {
  const body: THREE.BufferGeometry[] = [];
  const ins: THREE.BufferGeometry[] = [];
  for (const a of IGNITER.angles) {
    body.push(rodBetween(polar(IGNITER.rTip, a, IGNITER.z), polar(0.268, a, IGNITER.z), 0.006, 12));
    body.push(rodBetween(polar(0.262, a, IGNITER.z), polar(0.278, a, IGNITER.z), 0.012, 6));
    ins.push(rodBetween(polar(0.278, a, IGNITER.z), polar(IGNITER.rTop, a, IGNITER.z), 0.0075, 12));
  }
  return { body: merge(body), insulator: merge(ins) };
}

// ───────────────────────────── turbines ─────────────────────────────

export const CT_NGV: RowSpec = { count: 14, z: CT.ngvZ, rInner: CT.rHub - 0.003, rOuter: CT.rTip + 0.003, chord: [0.022, 0.024], thickness: 0.2, camber: -0.2, stagger: [-40 * DEG, -44 * DEG] };
export const CT_BLADES: RowSpec = { count: 47, z: CT.rotorZ, rInner: CT.rHub - 0.002, rOuter: CT.rTip - 0.0012, chord: [0.019, 0.017], thickness: 0.22, camber: 0.24, stagger: [18 * DEG, 40 * DEG] };
export const PT_NGV: RowSpec = { count: 17, z: PT.ngvZ, rInner: ptHub(PT.ngvZ) - 0.003, rOuter: ptTip(PT.ngvZ) + 0.003, chord: [0.021, 0.023], thickness: 0.2, camber: 0.2, stagger: [40 * DEG, 44 * DEG] };
export const PT_BLADES: RowSpec = { count: 41, z: PT.rotorZ, rInner: ptHub(PT.rotorZ) - 0.002, rOuter: ptTip(PT.rotorZ) - 0.0012, chord: [0.02, 0.018], thickness: 0.22, camber: -0.24, stagger: [-18 * DEG, -42 * DEG] };

/** Shroud ring round both turbines, with the inner platforms of the vane rings. */
export function turbineShroudGeometry(): THREE.BufferGeometry {
  const outer = sheet(SHROUD, 0.004);
  // the vane rings' inner platforms are fixed; the stretch between the turbines too
  const ctPlatform = latheZ([
    [CT.zIn, CT.rHub - 0.003],
    [CT.ngvZ + 0.012, CT.rHub - 0.003],
    [CT.ngvZ + 0.012, CT.rHub],
    [CT.zIn, CT.rHub],
  ]);
  const itd = latheZ([
    [ITD.z0 - 0.006, CT.rHub - 0.003],
    [PT.ngvZ + 0.012, ptHub(PT.ngvZ + 0.012) - 0.003],
    [PT.ngvZ + 0.012, ptHub(PT.ngvZ + 0.012)],
    [ITD.z1, PT.rHub0],
    [ITD.z0 - 0.006, CT.rHub],
  ]);
  return merge([outer, ctPlatform, itd]);
}

export function ctDiscGeometry(): THREE.BufferGeometry {
  const zm = (CT.discZ0 + CT.discZ1) / 2;
  return latheZ([
    [CT.discZ0 - 0.004, GG_SHAFT.r],
    [CT.discZ0 - 0.004, 0.05],
    [CT.discZ0, 0.075],
    [CT.discZ0, CT.rHub],
    [CT.discZ1, CT.rHub],
    [CT.discZ1, 0.075],
    [zm + 0.004, 0.045],
    [zm + 0.004, 0.012],
    [zm - 0.01, 0.012],
    [zm - 0.01, GG_SHAFT.r],
  ]);
}

export function ptDiscGeometry(): THREE.BufferGeometry {
  return latheZ([
    [PT.discZ0, 0.03],
    [PT.discZ0, 0.07],
    [PT.discZ0 + 0.002, ptHub(PT.rotorZ)],
    [PT.discZ1, ptHub(PT.rotorZ)],
    [PT.discZ1, 0.07],
    [PT.discZ1 + 0.008, 0.045],
    [PT.discZ1 + 0.008, PT_SHAFT.r],
    [PT.discZ1 - 0.004, PT_SHAFT.r],
    [PT.discZ1 - 0.004, 0.03],
  ]);
}

export function ggShaftGeometry(): THREE.BufferGeometry {
  const s = GG_SHAFT;
  return latheZ([
    [s.z0, 0],
    [s.z0, s.r * 0.8],
    [s.z0 + 0.01, s.r],
    [s.z1, s.r],
    [s.z1, 0],
  ]);
}

export function ptShaftGeometry(): THREE.BufferGeometry {
  const s = PT_SHAFT;
  return latheZ([
    [s.z0, 0],
    [s.z0, s.r],
    [s.z1 - 0.02, s.r],
    [s.z1 - 0.012, s.r * 0.8],
    [s.z1, s.r * 0.8],
    [s.z1, 0],
  ]);
}

export const BEARING_SPECS: Record<'no1' | 'no2' | 'no3' | 'no4', BearingSpec> = {
  no1: { z: BEARING_Z.no1, rShaft: GG_SHAFT.r, rHousing: 0.042, width: 0.016, elements: 12, balls: true },
  no2: { z: BEARING_Z.no2, rShaft: GG_SHAFT.r, rHousing: 0.042, width: 0.016, elements: 14, balls: false },
  no3: { z: BEARING_Z.no3, rShaft: PT_SHAFT.r, rHousing: 0.05, width: 0.016, elements: 14, balls: false },
  no4: { z: BEARING_Z.no4, rShaft: PT_SHAFT.r, rHousing: 0.05, width: 0.018, elements: 12, balls: true },
};
export { bearingGeometry };

/** Housings round the bearings, and the webs that tie them to the casings. */
export function bearingHousingsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const housing = (b: BearingSpec, rWeb: number, zWeb: number) => {
    parts.push(
      latheZ([
        [b.z - 0.014, b.rHousing],
        [b.z + 0.014, b.rHousing],
        [b.z + 0.014, b.rHousing + 0.006],
        [b.z - 0.014, b.rHousing + 0.006],
      ]),
    );
    parts.push(
      latheZ([
        [zWeb - 0.003, b.rHousing + 0.004],
        [zWeb + 0.003, b.rHousing + 0.004],
        [zWeb + 0.003, rWeb],
        [zWeb - 0.003, rWeb],
      ]),
    );
  };
  housing(BEARING_SPECS.no1, CENTRE_BODY[2][1] - 0.004, BEARING_Z.no1);
  housing(BEARING_SPECS.no2, N2_SUPPORT[3][1] + 0.002, BEARING_Z.no2);
  housing(BEARING_SPECS.no3, EXH_HUB[2][1] - EXH.t, BEARING_Z.no3);
  housing(BEARING_SPECS.no4, EXH_HUB[3][1] - EXH.t, BEARING_Z.no4);
  return merge(parts);
}

/** Probes that measure the gas between the turbines, and the harness that averages them. */
export function ittProbesGeometry(): { probes: THREE.BufferGeometry; harness: THREE.BufferGeometry } {
  const probes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < ITD.probes; i++) {
    const a = ((i + 0.25) / ITD.probes) * TAU;
    probes.push(rodBetween(polar(0.112, a, ITD.probeZ), polar(CASE.r + 0.02, a, ITD.probeZ), 0.0028, 8));
    probes.push(rodBetween(polar(CASE.r + 0.004, a, ITD.probeZ), polar(CASE.r + 0.018, a, ITD.probeZ), 0.0075, 6));
  }
  return { probes: merge(probes), harness: new THREE.TorusGeometry(CASE.r + 0.024, 0.004, 8, 96).translate(0, 0, ITD.probeZ) };
}

// ───────────────────────────── exhaust ─────────────────────────────

/** Inner face of the exhaust duct: forward along the outer wall, down the front wall, back along the hub. */
const EXHAUST_LINE = (): ZR[] => [...EXH_OUT, [EXH.zFront, EXH_HUB[3][1]], ...EXH_HUB.slice(0, 3).reverse()];

export function exhaustDuctGeometry(): THREE.BufferGeometry {
  const duct = sheet(EXHAUST_LINE(), EXH.t, 96);
  const cutters = [1, -1].map((s) => placed(cylinder(STACK.rIn - 0.002, 0.06, 'x', 32), [s * 0.24, 0, STACK.zRoot]));
  return subtract(duct, merge(cutters));
}

export function stackGeometry(side: 1 | -1): THREE.BufferGeometry {
  return sweepPipe(stackPath(side), (t) => stackRadius(t) + STACK.t, stackRadius, 32, 32);
}

export const EXHAUST_STRUTS = strut(0.19, EXH_HUB[3][1] - 0.001, EXH_OUT[4][1] + 0.001, 0.05, 0.22, 4, Math.PI / 4);
export { bladeRow };

/** The thin dish that closes the front of the duct, where the gearbox bolts on. */
export function rgbAdapterGeometry(): THREE.BufferGeometry {
  // a hair smaller than the flange of the gearbox that it sits in: rims level with one another flicker
  return latheZ([
    [EXH.zFront + EXH.t, 0.08],
    [EXH.zFront + EXH.t, 0.2545],
    [EXH.zFront + EXH.t + 0.012, 0.2545],
    [EXH.zFront + EXH.t + 0.012, 0.08],
  ]);
}

// ───────────────────────────── a small helper for pipes ─────────────────────────────

export const pipe = (path: THREE.Vector3[], r = 0.006): THREE.BufferGeometry => sweepRod(path, r, Math.max(12, path.length * 8), 8);

/** A box for a unit bolted to the casing: rounded corners, extruded along Z. */
export function unitBox(w: number, h: number, d: number, x: number, y: number, z0: number, round = 0.01): THREE.BufferGeometry {
  return extrude(roundedRect(w, h, round), d, 0.003, 6).translate(x, y, z0);
}

export { cylinder, placed, rodBetween, v3 };
