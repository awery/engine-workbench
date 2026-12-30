import * as THREE from 'three';
import { boltCircle, box, coilSpring, crisp, cylinder, gear, hollow, latheX, merge, placed, rodBetween, sweepRod, v3 } from '../../../core/geom';
import { TEETH } from '../params';
import * as l from './layout';
import { TAU, meshAngleOf } from './turning';

/**
 * A motor bogie, and what is special about this train's: the motors do not
 * ride on it. They hang from the body of the car, so that the bogie stays
 * light and quiet at speed, and drive their axles through a shaft that can
 * slide and swing, with a tripod joint at each end.
 *
 * Everything that belongs to one axle is drawn with that axle at z = 0 and
 * the motor behind it; for the other axle of the bogie it is all turned round.
 */

const D = l.DRIVE;
const W = l.WHEEL;
const G = l.GEARS;

// ───────────────────────────── wheels ─────────────────────────────

/** Two wheels on their axle, with the large gear. Origin on the axle. */
export function wheelsetGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [latheX([[-1.16, 0], [-1.16, 0.065], [-0.86, 0.065], [-0.86, 0.095], [0.86, 0.095], [0.86, 0.065], [1.16, 0.065], [1.16, 0]], 32)];
  for (const s of [1, -1]) {
    const profile: [number, number][] = [
      [W.x0 - 0.02, 0.096],
      [W.x0 - 0.02, 0.15],
      [W.x0 + 0.035, 0.175],
      [W.x0 + 0.05, 0.3],
      [W.x0 + 0.012, 0.385],
      [W.x0, 0.4],
      [W.x0, W.flange - 0.012],
      [W.x0 + 0.01, W.flange],
      [W.x0 + 0.022, W.flange],
      [W.x0 + 0.034, W.r + 0.006],
      [W.x1, W.r - 0.004],
      [W.x1, 0.4],
      [W.x0 + 0.09, 0.385],
      [W.x0 + 0.08, 0.3],
      [W.x0 + 0.085, 0.175],
      [W.x1 + 0.01, 0.15],
      [W.x1 + 0.01, 0.096],
    ];
    parts.push(latheX(profile.map(([x, r]) => [s * x, r]), 72));
  }
  return crisp(merge(parts), 0.5);
}
/** Bolts and paint marks on the wheels, that show them turning. */
export function wheelMarksGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) {
    parts.push(boltCircle(8, 0.135, 0.013, 0.02, s * (W.x1 + 0.015)));
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU;
      parts.push(placed(box(0.006, 0.05, 0.03), [s * (W.x1 + 0.001), 0.43 * Math.cos(a), 0.43 * Math.sin(a)], [a, 0, 0]));
    }
  }
  return merge(parts);
}

/** A gear in the plane across the train. Its first tooth points forward (-z), and it turns about x like the shaft it is on. */
const wheelX = (teeth: number, r: number, width: number, bore: number, x: number) => gear(teeth, r, width, bore).rotateY(Math.PI / 2).translate(x, 0, 0);
export const axleGearGeometry = (): THREE.BufferGeometry =>
  merge([
    wheelX(TEETH.axle, G.axle, D.width, 0.19, D.axleX),
    latheX([[D.axleX - 0.02, 0.096], [D.axleX - 0.02, 0.2], [D.axleX + 0.02, 0.2], [D.axleX + 0.02, 0.096]], 40),
  ]);

/** Offsets of the gears against each other so that tooth meets gap: turns of shaft and motor for a turn of the wheels, rad. */
export const shaftAngle = (theta: number): number => meshAngleOf(-theta, TEETH.axle, TEETH.pinion, D.axle, D.shaft);
export const motorAngle = (theta: number): number => meshAngleOf(shaftAngle(theta), TEETH.body, TEETH.motor, D.shaft, D.motor);

// ───────────────────────────── the sliding shaft ─────────────────────────────

const JOINT = { r: 0.088, wall: 0.018, roller: 0.03, pitch: 0.052 };
/** The two gears on the line of the shaft, each with the cup of a tripod joint in its hub. Origin on the shaft. */
export function cupsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [wheelX(TEETH.body, G.body, D.width, 0.1, D.bodyX), wheelX(TEETH.pinion, G.pinion, D.width, 0.1, D.axleX)];
  for (const [x, s] of [
    [D.bodyX, -1],
    [D.axleX, 1],
  ])
    parts.push(
      latheX(
        [
          [x - s * 0.075, 0],
          [x - s * 0.075, 0.105],
          [x + s * 0.1, 0.105],
          [x + s * 0.1, JOINT.r],
          [x - s * 0.05, JOINT.r],
          [x - s * 0.05, 0],
        ],
        40,
      ),
    );
  return crisp(merge(parts), 0.6);
}
/** The shaft with a spider of three arms at each end, a roller on each arm. */
export function tripodShaftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [latheX([[D.axleX - 0.02, 0], [D.axleX - 0.02, 0.03], [D.axleX + 0.12, 0.036], [D.bodyX - 0.12, 0.036], [D.bodyX + 0.02, 0.03], [D.bodyX + 0.02, 0]], 24)];
  for (const x of [D.axleX, D.bodyX])
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU;
      const arm = merge([cylinder(0.014, 0.08, 'y', 12).translate(0, 0.045, 0), cylinder(JOINT.roller, 0.026, 'y', 20).translate(0, JOINT.pitch + 0.012, 0)]);
      parts.push(arm.rotateX(a).translate(x, 0, 0));
    }
  return merge(parts);
}

/** The outline round two circles, as a shape in (z, y). */
function around(a: [number, number], ra: number, b: [number, number], rb: number): THREE.Shape {
  const pts: [number, number][] = [];
  for (const [c, r] of [
    [a, ra],
    [b, rb],
  ] as [[number, number], number][])
    for (let k = 0; k < 40; k++) pts.push([c[0] + r * Math.cos((k / 40) * TAU), c[1] + r * Math.sin((k / 40) * TAU)]);
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o: number[], p: number[], q: number[]) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const half = (list: [number, number][]) => {
    const h: [number, number][] = [];
    for (const p of list) {
      while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 1e-9) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return l.polygon([...half(pts), ...half(pts.slice().reverse())]);
}
function gearCase(a: [number, number], ra: number, b: [number, number], rb: number, x: number, half: number): THREE.BufferGeometry {
  const wall = 0.014;
  return hollow(l.plateX(around(a, ra + 0.03, b, rb + 0.03), x - half, x + half), l.plateX(around(a, ra + 0.03 - wall, b, rb + 0.03 - wall), x - half + wall, x + half - wall));
}
/** Gear case on the axle, with the arm that keeps it from turning round with it. */
export const axleCaseGeometry = (): THREE.BufferGeometry => {
  const eye: [number, number] = [0.86, 0.5];
  return merge([
    gearCase(D.axle, G.axle, D.shaft, G.pinion, D.axleX, 0.09),
    l.plateX(l.polygon([[0.24, 0.52], [eye[0], eye[1] - 0.03], [eye[0], eye[1] + 0.03], [0.3, 0.6]]), D.axleX - 0.03, D.axleX + 0.03),
    l.eyeX(0.055, 0.02, D.axleX - 0.04, D.axleX + 0.04, eye[1], eye[0]),
  ]);
};
/** Gear case on the motor, hanging from the body with it. */
export const bodyCaseGeometry = (): THREE.BufferGeometry => gearCase(D.shaft, G.body, D.motor, G.motor, D.bodyX, 0.072);

// ───────────────────────────── the motor ─────────────────────────────

const M = l.MOTOR;
const CORE: [number, number] = [0.05, 0.36];
export const COMMUTATOR: [number, number] = [-0.155, -0.045];
const RC = 0.135;
/** Frame of the motor: a ring of steel that carries the magnetic field round, with its end shields and the lugs it hangs by. Origin on the shaft. */
export function motorFrameGeometry(): THREE.BufferGeometry {
  const { r, x0, x1 } = M;
  const shell = latheX(
    [
      [x0, 0.075],
      [x0, r * 0.7],
      [x0 + 0.05, r - 0.03],
      [x0 + 0.16, r],
      [x1 - 0.06, r],
      [x1, r - 0.05],
      [x1, 0.075],
      [x1 - 0.03, 0.075],
      [x1 - 0.03, r - 0.09],
      [x1 - 0.08, r - 0.05],
      [x0 + 0.17, r - 0.05],
      [x0 + 0.16, r - 0.022],
      [x0 + 0.06, r - 0.055],
      [x0 + 0.022, r * 0.7 - 0.02],
      [x0 + 0.022, 0.075],
    ],
    56,
  );
  const lugs = [-0.04, 0.3].flatMap((x) => [l.block(x, x + 0.06, r - 0.05, r + 0.05, -0.2, -0.1), l.block(x, x + 0.06, r - 0.05, r + 0.05, 0.1, 0.2)]);
  return crisp(merge([shell, ...lugs, boltCircle(12, r * 0.62, 0.011, 0.02, x1 + 0.006)]), 0.5);
}
const POLE_ANGLES = [0, 1, 2, 3].map((k) => (k / 4) * TAU + TAU / 8);
/** Four poles of iron, and between them four narrow ones that help the brushes. */
export function polesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const arc = (r0: number, r1: number, half: number) => {
    const s = new THREE.Shape();
    s.absarc(0, 0, r1, -half, half, false);
    s.absarc(0, 0, r0, half, -half, true);
    s.closePath();
    return l.plateX(s, CORE[0], CORE[1], 0, 14);
  };
  for (const a of POLE_ANGLES) {
    parts.push(arc(0.192, 0.212, 0.52).rotateX(-a));
    parts.push(arc(0.2125, M.r - 0.049, 0.2).rotateX(-a));
    parts.push(arc(0.194, M.r - 0.049, 0.05).rotateX(-a + TAU / 8));
  }
  return merge(parts);
}
/** The field coils round the poles: this is what the field current runs through. */
export function fieldCoilsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const r = 0.243;
  const across = 0.092;
  for (const a of POLE_ANGLES) {
    // a flat ring of copper bar round the neck of the pole, lying in the frame of a pole that points along z
    const s = new THREE.Shape();
    const [x0, x1] = [CORE[0] - 0.034, CORE[1] + 0.034];
    s.moveTo(x0, -across);
    s.lineTo(x1, -across);
    s.lineTo(x1, across);
    s.lineTo(x0, across);
    s.closePath();
    const h = new THREE.Path();
    const m = 0.032;
    h.moveTo(x0 + m, -across + m);
    h.lineTo(x0 + m, across - m);
    h.lineTo(x1 - m, across - m);
    h.lineTo(x1 - m, -across + m);
    h.closePath();
    s.holes.push(h);
    for (const lift of [0, 0.0165]) parts.push(new THREE.ExtrudeGeometry(s, { depth: 0.0145, bevelEnabled: false }).translate(0, 0, r - 0.028 + lift).rotateX(-a));
  }
  return merge(parts);
}
/** What turns: laminated iron with slots, and the shaft with the small gear. Origin on the shaft. */
export function armatureGeometry(): THREE.BufferGeometry {
  return merge([
    wheelX(46, 0.176, CORE[1] - CORE[0], 0.055, (CORE[0] + CORE[1]) / 2),
    latheX([[M.x0 - 0.02, 0], [M.x0 - 0.02, 0.04], [COMMUTATOR[0], 0.045], [COMMUTATOR[0], 0.054], [M.x1 - 0.03, 0.054], [M.x1 - 0.03, 0.05], [D.bodyX + 0.07, 0.045], [D.bodyX + 0.07, 0]], 28),
    wheelX(TEETH.motor, G.motor, D.width, 0.046, D.bodyX),
  ]);
}
/** The copper that turns: bars in the slots, their ends, and the commutator they lead to. */
export function windingGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = 46;
  for (let k = 0; k < n; k++) parts.push(placed(box(CORE[1] - CORE[0] + 0.012, 0.019, 0.011), [0, 0, 0]).translate((CORE[0] + CORE[1]) / 2, 0.172, 0).rotateX(((k + 0.5) / n) * TAU));
  // the ends, where each bar goes over to its other half
  parts.push(latheX([[CORE[1] + 0.004, 0.09], [CORE[1] + 0.004, 0.17], [CORE[1] + 0.045, 0.158], [CORE[1] + 0.045, 0.1]], 46));
  parts.push(latheX([[CORE[0] - 0.004, 0.09], [CORE[0] - 0.004, 0.17], [CORE[0] - 0.06, 0.15], [COMMUTATOR[1] + 0.003, 0.142], [COMMUTATOR[1] + 0.003, 0.1]], 46));
  return merge(parts);
}
export function commutatorGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = 58;
  const [a, b] = COMMUTATOR;
  for (let k = 0; k < n; k++) parts.push(box(b - a, 0.04, (TAU * RC) / n - 0.0035).translate((a + b) / 2, RC - 0.02, 0).rotateX((k / n) * TAU));
  return merge([...parts, latheX([[a, 0.056], [a, 0.095], [b, 0.095], [b, 0.056]], 40)]);
}
/** Carbon brushes in their holders: four, one behind each narrow pole. */
export function brushesGeometry(): { holders: THREE.BufferGeometry; brushes: THREE.BufferGeometry } {
  const holders: THREE.BufferGeometry[] = [];
  const brushes: THREE.BufferGeometry[] = [];
  const mid = (COMMUTATOR[0] + COMMUTATOR[1]) / 2;
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU;
    for (const x of [-0.026, 0.026]) brushes.push(box(0.036, 0.05, 0.022).translate(mid + x, RC + 0.0255, 0).rotateX(a));
    holders.push(merge([box(0.1, 0.03, 0.006).translate(mid, RC + 0.05, 0.0145), box(0.1, 0.03, 0.006).translate(mid, RC + 0.05, -0.0145), box(0.1, 0.012, 0.036).translate(mid, RC + 0.058, 0), box(0.03, 0.045, 0.014).translate(mid, RC + 0.087, 0)]).rotateX(a));
  }
  return { holders: merge(holders), brushes: merge(brushes) };
}
/** middle of the brush gear, from the middle of the shaft */
export const BRUSH = { x: (COMMUTATOR[0] + COMMUTATOR[1]) / 2, r: RC };

// ───────────────────────────── the bogie ─────────────────────────────

/** Frame of the bogie, with its middle at z = 0: two beams outside the wheels, joined by two tubes. */
export function bogieFrameGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const b = l.HALF_BASE;
  for (const s of [1, -1]) {
    const beam = l.polygon([
      [-b - 0.5, 0.66],
      [-b + 0.42, 0.66],
      [-0.62, 0.5],
      [0.62, 0.5],
      [b - 0.42, 0.66],
      [b + 0.5, 0.66],
      [b + 0.5, 0.78],
      [b - 0.4, 0.82],
      [0.6, 0.72],
      [-0.6, 0.72],
      [-b + 0.4, 0.82],
      [-b - 0.5, 0.78],
    ]);
    const x = [s * 0.92, s * 1.07].sort((p, q) => p - q);
    parts.push(l.plateX(beam, x[0], x[1], 0.012, 4));
    // seat of the spring that carries the body
    parts.push(cylinder(0.18, 0.05, 'y', 28).translate(s * 0.995, 0.745, 0));
    for (const e of [-1, 1]) parts.push(l.block(x[0] + 0.02, x[1] - 0.02, 0.5, 0.665, e * (b + 0.46) - 0.03, e * (b + 0.46) + 0.03));
  }
  for (const z of [-0.24, 0.24]) parts.push(cylinder(0.085, 1.9, 'x', 28).translate(0, 0.62, z));
  parts.push(l.block(-0.16, 0.16, 0.5, 0.74, -0.2, 0.2));
  return crisp(merge(parts), 0.5);
}
/** Axle boxes with their guiding rods. Bogie at z = 0. */
export function axleBoxesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [1, -1])
    for (const e of [-1, 1]) {
      const z = e * l.HALF_BASE;
      parts.push(latheX([[s * 0.92, 0], [s * 0.92, 0.135], [s * 1.12, 0.135], [s * 1.15, 0.1], [s * 1.15, 0]], 36).translate(0, 0.46, z));
      parts.push(l.block(Math.min(s * 0.93, s * 1.06), Math.max(s * 0.93, s * 1.06), 0.36, 0.42, z - 0.34, z + 0.34));
      parts.push(boltCircle(6, 0.085, 0.012, 0.02, s * 1.157).translate(0, 0.46, z));
      // rod that holds the box fore and aft, with rubber in its eyes
      parts.push(rodBetween(v3(s * 0.995, 0.4, z - e * 0.34), v3(s * 0.995, 0.54, e * 0.72), 0.028, 12));
    }
  return merge(parts);
}
/** Springs: two on each axle box, and one under each side of the body. */
export function springsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const up = (g: THREE.BufferGeometry, x: number, y: number, z: number) => parts.push(g.rotateZ(Math.PI / 2).translate(x, y, z));
  for (const s of [1, -1]) {
    for (const e of [-1, 1]) for (const d of [-0.24, 0.24]) up(coilSpring(0.072, 0.015, 4.2, 0.215), s * 0.995, 0.435, e * l.HALF_BASE + d);
    up(coilSpring(0.13, 0.025, 4.6, 0.46), s * 0.995, 0.795, 0);
  }
  return merge(parts);
}
/** Dampers, and the brake blocks on the treads of the wheels. */
export function dampersGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) {
    // against swinging about the upright axis: long ones to the body
    parts.push(rodBetween(v3(s * 1.15, 0.8, -0.72), v3(s * 1.15, 0.86, 0.1), 0.045, 18));
    parts.push(rodBetween(v3(s * 1.15, 0.86, 0.1), v3(s * 1.15, 0.89, 0.6), 0.02, 12));
    parts.push(l.block(Math.min(s * 1.06, s * 1.16), Math.max(s * 1.06, s * 1.16), 0.76, 0.84, -0.78, -0.7));
    for (const e of [-1, 1]) {
      parts.push(rodBetween(v3(s * 1.09, 0.4, e * (l.HALF_BASE + 0.4)), v3(s * 1.09, 0.62, e * (l.HALF_BASE + 0.4)), 0.032, 14));
      parts.push(rodBetween(v3(s * 1.09, 0.6, e * (l.HALF_BASE + 0.4)), v3(s * 1.09, 0.75, e * (l.HALF_BASE + 0.4)), 0.016, 10));
    }
  }
  return merge(parts);
}
/** Brake blocks: on the outer side of each wheel, on a hanger from the frame. `e` is the end of the bogie. */
export function brakeBlocksGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [1, -1])
    for (const e of [-1, 1]) {
      const shape = new THREE.Shape();
      shape.absarc(0, 0, W.r + 0.055, -0.3, 0.3, false);
      shape.absarc(0, 0, W.r + 0.008, 0.3, -0.3, true);
      shape.closePath();
      const [x0, x1] = [s * (W.x0 + 0.04), s * W.x1].sort((p, q) => p - q);
      const shoe = l.plateX(shape, x0, x1, 0, 10);
      if (e < 0) shoe.rotateY(Math.PI).translate(x0 + x1, 0, 0);
      parts.push(shoe.translate(0, 0.46, e * l.HALF_BASE));
      parts.push(rodBetween(v3(s * 0.77, 0.5, e * (l.HALF_BASE + W.r + 0.055)), v3(s * 0.96, 0.67, e * (l.HALF_BASE + 0.47)), 0.02, 10));
    }
  return merge(parts);
}

/** Pin and beam of the body in the middle of the bogie, through which it is pulled along. */
export function pivotGeometry(): THREE.BufferGeometry {
  // the pin ends a hair below the top of the beam: faces level with one another flicker
  const parts = [l.latheY([[0.56, 0], [0.56, 0.07], [1.1, 0.07], [1.1, 0.16], [1.2965, 0.2], [1.2965, 0]], 32), l.block(-1.12, 1.12, 1.2, 1.298, -0.16, 0.16)];
  for (const s of [1, -1]) parts.push(cylinder(0.17, 0.05, 'y', 28).translate(s * 0.995, 1.28, 0));
  return merge(parts);
}

/** Bellows that bring the cooling air from the body into a motor. Origin on the motor's shaft. */
export function bellowsGeometry(): THREE.BufferGeometry {
  const profile: [number, number][] = [];
  const [y0, y1] = [l.MOTOR.r - 0.03, l.FLOOR.y0 - D.motor[1] + 0.02];
  const n = 5;
  for (let k = 0; k <= 2 * n; k++) profile.push([y0 + ((y1 - y0) * k) / (2 * n), k % 2 ? 0.085 : 0.1]);
  const inner = profile.map(([y, r]) => [y, r - 0.008] as [number, number]).reverse();
  return l.latheY([...profile, ...inner], 28).translate(-0.09, 0, 0);
}
/** Cables from the body to a motor: armature and field, there and back. */
export function motorCablesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const [i, x] of [0.17, 0.215, 0.26, 0.305].entries()) parts.push(sweepRod([v3(x, 0.24, 0.17), v3(x, 0.34, 0.25), v3(x, 0.37 + 0.005 * i, 0.32), v3(x, 0.42, 0.34)], 0.015, 14, 8));
  return merge(parts);
}
