import * as THREE from 'three';
import { box, circleHole, cylinder, extrude, latheX, merge, placed, roundedRect, subtract } from '../../../core/geom';
import { CAM_Y, CYL_Z, SIDE } from '../params';
import { CYL } from './cylinder';

/**
 * Crankcase, oil sump and accessory housing, in engine coordinates
 * (+Z forward to the propeller, +Y up, +X the left bank).
 */

export const CASE = {
  zRear: -0.19,
  zFront: 0.165,
  deckX: 0.128,
  top: 0.172,
  bottom: -0.105,
  noseEnd: 0.262,
  noseBore: 0.031,
  sumpBottom: -0.215,
  sumpZ0: -0.175,
  sumpZ1: 0.135,
  accZ0: -0.19,
  accZ1: -0.26,
  accCentreY: 0.045,
  accW: 0.3,
  accH: 0.34,
  gearZ: -0.222,
};

/** Outline with straight sides and softened corners. Points anticlockwise. */
function softPolygon(pts: [number, number][], radius: number | number[]): THREE.Shape {
  const s = new THREE.Shape();
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i + n - 1) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const r = Array.isArray(radius) ? radius[i] : radius;
    const d0 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const d1 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const k0 = Math.min(r, d0 / 2) / d0;
    const k1 = Math.min(r, d1 / 2) / d1;
    const a: [number, number] = [p1[0] + (p0[0] - p1[0]) * k0, p1[1] + (p0[1] - p1[1]) * k0];
    const b: [number, number] = [p1[0] + (p2[0] - p1[0]) * k1, p1[1] + (p2[1] - p1[1]) * k1];
    if (i === 0) s.moveTo(a[0], a[1]);
    else s.lineTo(a[0], a[1]);
    if (r > 0) s.quadraticCurveTo(p1[0], p1[1], b[0], b[1]);
    else s.lineTo(b[0], b[1]);
  }
  s.closePath();
  return s;
}

const OUTER: [number, number][] = [
  [0.105, CASE.bottom],
  [CASE.deckX, -0.085],
  [CASE.deckX, 0.085],
  [0.062, CASE.top],
  [-0.062, CASE.top],
  [-CASE.deckX, 0.085],
  [-CASE.deckX, -0.085],
  [-0.105, CASE.bottom],
];
const INNER: [number, number][] = [
  [-0.097, CASE.bottom],
  [-0.12, -0.082],
  [-0.12, 0.082],
  [-0.057, 0.164],
  [0.057, 0.164],
  [0.12, 0.082],
  [0.12, -0.082],
  [0.097, CASE.bottom],
];

/** Rear faces of the four engine-mount lugs: [x, y, z]. */
export const MOUNT_LUGS: [number, number, number][] = [
  [0.172, 0.15, CASE.zRear + 0.004],
  [-0.172, 0.15, CASE.zRear + 0.004],
  [0.172, -0.105, CASE.zRear + 0.004],
  [-0.172, -0.105, CASE.zRear + 0.004],
];

/** The crankcase: an arch open to the sump below, with bearing webs, the nose and the cylinder bores. */
export function crankcaseGeometry(): THREE.BufferGeometry {
  const len = CASE.zFront - CASE.zRear;
  // arch-shaped shell, open at the bottom
  const arch = softPolygon([...OUTER, ...INNER], [0, 0.012, 0.03, 0.03, 0.03, 0.03, 0.012, 0, 0, 0.01, 0.026, 0.026, 0.026, 0.026, 0.01, 0]);
  let shell: THREE.BufferGeometry = extrude(arch, len, 0, 8).translate(0, 0, CASE.zRear);
  // bores where the cylinder skirts enter
  const bores = CYL_Z.map((z, i) => placed(cylinder(CYL.barrelOuter + 0.0007, 0.04, 'x', 40), [SIDE[i] * 0.124, 0, z]));
  shell = subtract(shell, ...bores);

  const parts: THREE.BufferGeometry[] = [shell];

  // front wall with the opening for the nose
  const front = softPolygon(OUTER, [0, 0.012, 0.03, 0.03, 0.03, 0.03, 0.012, 0]);
  front.holes.push(circleHole(0, 0, 0.05));
  parts.push(extrude(front, 0.012, 0, 8).translate(0, 0, CASE.zFront));

  // nose: carries the long front main bearing
  const nose = latheX(
    [
      [CASE.zFront + 0.002, CASE.noseBore],
      [CASE.noseEnd, CASE.noseBore],
      [CASE.noseEnd, 0.046],
      [0.236, 0.05],
      [0.19, 0.066],
      [CASE.zFront + 0.002, 0.066],
    ],
    48,
  ).rotateY(-Math.PI / 2);
  parts.push(nose);

  // bearing webs: centre main and rear main, each with a bore for the camshaft
  const web = (): THREE.Shape => {
    const s = softPolygon(
      [
        [0.1205, -0.07],
        [0.1205, 0.082],
        [0.0575, 0.1645],
        [-0.0575, 0.1645],
        [-0.1205, 0.082],
        [-0.1205, -0.07],
        [-0.05, -0.045],
        [0.05, -0.045],
      ],
      [0, 0.026, 0.026, 0.026, 0.026, 0, 0.02, 0.02],
    );
    s.holes.push(circleHole(0, 0, 0.0298));
    s.holes.push(circleHole(0, CAM_Y, 0.0172));
    // lightening windows
    s.holes.push(circleHole(0.075, 0.05, 0.022));
    s.holes.push(circleHole(-0.075, 0.05, 0.022));
    return s;
  };
  parts.push(extrude(web(), 0.03, 0, 10).translate(0, 0, -0.015));
  parts.push(extrude(web(), 0.014, 0, 10).translate(0, 0, CASE.zRear + 0.001));

  // raised pads the cylinders bolt to
  for (let i = 0; i < CYL_Z.length; i++) {
    const pad = latheX(
      [
        [0.1255, CYL.barrelOuter + 0.0008],
        [0.1286, CYL.barrelOuter + 0.0008],
        [0.1286, 0.095],
        [0.1255, 0.095],
      ],
      40,
    );
    if (SIDE[i] < 0) pad.rotateY(Math.PI);
    parts.push(pad.translate(0, 0, CYL_Z[i]));
  }

  // the two case halves bolt together along the top
  parts.push(placed(box(0.012, 0.014, len), [0, CASE.top + 0.006, CASE.zRear + len / 2]));
  for (let z = CASE.zRear + 0.03; z < CASE.zFront; z += 0.048) {
    parts.push(placed(cylinder(0.005, 0.022, 'x', 6), [0, CASE.top + 0.007, z]));
  }
  // tappet bosses along both sides, level with the camshaft
  for (const s of [1, -1]) {
    parts.push(placed(box(0.012, 0.03, len - 0.03), [s * 0.103, CAM_Y + 0.002, CASE.zRear + len / 2], [0, 0, s * -0.65]));
  }
  // engine mount lugs at the rear, on ears that reach outboard of the accessory housing
  for (const [x, y, z] of MOUNT_LUGS) {
    const s = Math.sign(x);
    parts.push(placed(cylinder(0.019, 0.034, 'z', 16), [x, y, z + 0.017]));
    const inner = y > 0 ? 0.07 : 0.11;
    parts.push(placed(box(Math.abs(x) - inner, 0.03, 0.022), [s * (Math.abs(x) + inner) / 2, y - Math.sign(y) * 0.006, z + 0.015]));
  }
  return merge(parts);
}

/** Wet sump: a cast tub under the crankcase. The induction passes through it. */
export function sumpGeometry(): THREE.BufferGeometry {
  const b = CASE.sumpBottom;
  const outer: [number, number][] = [
    [-0.105, CASE.bottom],
    [-0.105, b],
    [0.105, b],
    [0.105, CASE.bottom],
  ];
  const inner: [number, number][] = [
    [0.098, CASE.bottom],
    [0.098, b + 0.007],
    [-0.098, b + 0.007],
    [-0.098, CASE.bottom],
  ];
  const tub = softPolygon([...outer, ...inner], [0, 0.03, 0.03, 0, 0, 0.024, 0.024, 0]);
  const len = CASE.sumpZ1 - CASE.sumpZ0;
  const parts: THREE.BufferGeometry[] = [extrude(tub, len, 0, 8).translate(0, 0, CASE.sumpZ0)];
  const end = softPolygon(outer, [0, 0.03, 0.03, 0]);
  parts.push(extrude(end, 0.007, 0, 8).translate(0, 0, CASE.sumpZ0 - 0.007));
  parts.push(extrude(end, 0.007, 0, 8).translate(0, 0, CASE.sumpZ1));
  // flange that bolts up to the crankcase
  for (const s of [1, -1]) parts.push(placed(box(0.012, 0.008, len + 0.014), [s * 0.109, CASE.bottom - 0.004, CASE.sumpZ0 + len / 2]));
  // drain plug
  parts.push(placed(cylinder(0.009, 0.01, 'y', 6), [0.06, b - 0.004, -0.12]));
  return merge(parts);
}

/** Space the oil can occupy in the sump: a box of unit height standing on y = 0. */
export const OIL_BOX = { width: 0.19, depth: CASE.sumpZ1 - CASE.sumpZ0 - 0.004, floor: CASE.sumpBottom + 0.0075, fullHeight: 0.07 };
export function oilGeometry(): THREE.BufferGeometry {
  return box(OIL_BOX.width, 1, OIL_BOX.depth).translate(0, 0.5, (CASE.sumpZ0 + CASE.sumpZ1) / 2);
}

export const PLENUM = { x: 0.04, y0: CASE.sumpBottom + 0.007, y1: -0.15, zMid: -0.02, len: 0.25, riserZ: 0.02 };

/**
 * Induction plenum cast into the sump. The mixture rising from the carburettor
 * is warmed here by the oil before it divides into the four intake pipes.
 */
export function plenumGeometry(): THREE.BufferGeometry {
  const h = PLENUM.y1 - PLENUM.y0;
  const outer = placed(box(PLENUM.x * 2, h, PLENUM.len), [0, PLENUM.y0 + h / 2, PLENUM.zMid]);
  const inner = placed(box(PLENUM.x * 2 - 0.008, h - 0.008, PLENUM.len - 0.008), [0, PLENUM.y0 + h / 2, PLENUM.zMid]);
  // the hole ends inside the wall of the riser that stands in it: level with the riser's bore the two would flicker
  const riser = placed(cylinder(0.0278, 0.03, 'y', 24), [0, PLENUM.y0, PLENUM.riserZ]);
  return subtract(outer, inner, riser);
}

/** Accessory housing on the rear of the crankcase: it encloses the gear train. */
export function accessoryCaseGeometry(): THREE.BufferGeometry {
  const depth = CASE.accZ0 - CASE.accZ1;
  const ring = roundedRect(CASE.accW, CASE.accH, 0.06);
  const hole = roundedRect(CASE.accW - 0.016, CASE.accH - 0.016, 0.053);
  ring.holes.push(new THREE.Path(hole.getPoints(12).reverse()));
  const parts: THREE.BufferGeometry[] = [];
  parts.push(extrude(ring, depth - 0.008, 0, 12).translate(0, CASE.accCentreY, CASE.accZ1 + 0.008));
  const back = roundedRect(CASE.accW, CASE.accH, 0.06);
  parts.push(extrude(back, 0.008, 0, 12).translate(0, CASE.accCentreY, CASE.accZ1));
  // bolt bosses round the edge
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const x = Math.cos(a) * (CASE.accW / 2 - 0.006);
    const y = CASE.accCentreY + Math.sin(a) * (CASE.accH / 2 - 0.006);
    parts.push(placed(cylinder(0.006, 0.006, 'z', 6), [x * 0.98, y, CASE.accZ1 - 0.002]));
  }
  return merge(parts);
}
