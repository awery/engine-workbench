import * as THREE from 'three';
import { box, circleHole, cylinder, extrude, gear, merge, union } from '../../../core/geom';
import { DEG } from '../../../core/mathx';
import { latheX, latheZ, polygon } from './solids';
import { COMPRESSION_HEIGHT, CRANK_R, FIRE_ANGLE, PER_BANK, ROD, ROW_Z, pinAngle } from '../params';
import * as L from './layout';

/** The parts that move: crankshafts, rods, pistons, camshafts, gears, blower and the turning parts of the plant. True metres. */

// ───────────────────────────── crankshafts ─────────────────────────────

/** One crank web with its counterweight, the pin toward +X. */
function webShape(): THREE.Shape {
  const s = new THREE.Shape();
  const W = L.WEB;
  const half = 58 * DEG;
  s.absarc(CRANK_R, 0, W.tip, -Math.PI / 2, Math.PI / 2, false);
  s.lineTo(W.counterR * Math.cos(Math.PI - half), W.counterR * Math.sin(Math.PI - half));
  s.absarc(0, 0, W.counterR, Math.PI - half, Math.PI + half, false);
  s.closePath();
  return s;
}

/**
 * One of the three crankshafts, standing as it does at crank angle zero: seven
 * main journals and six pins, 60 degrees apart. Each pin carries the exhaust
 * piston of one bank and the inlet piston of the next.
 */
export function crankshaftGeometry(crank: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const W = L.WEB;
  const half = (L.MAIN_Z[0] - L.MAIN_Z[1]) / 2 - L.PIN.length / 2 - W.thick;
  for (const z of L.MAIN_Z) parts.push(cylinder(L.MAIN.r, 2 * half + 0.001, 'z', 32).translate(0, 0, z));
  const web = extrude(webShape(), W.thick, 0.003, 18).translate(0, 0, -W.thick / 2);
  for (let row = 0; row < PER_BANK; row++) {
    const a = pinAngle(crank, row, 0);
    const z = ROW_Z[row];
    parts.push(cylinder(L.PIN.r, L.PIN.length + 0.001, 'z', 28).translate(CRANK_R * Math.cos(a), CRANK_R * Math.sin(a), z));
    for (const s of [-1, 1]) parts.push(web.clone().rotateZ(a).translate(0, 0, z + s * (L.PIN.length / 2 + W.thick / 2)));
  }
  // the thin shaft inside the last journal that carries the drive to the phasing gears
  const back = L.MAIN_Z[PER_BANK] - half;
  const gearEnd = L.GEARS.z - L.GEARS.width / 2 - 0.012;
  parts.push(cylinder(0.036, back - gearEnd, 'z', 24).translate(0, 0, (back + gearEnd) / 2));
  const front = L.MAIN_Z[0] + half;
  const nose = crank === 2 ? L.PUMPS.z0 + 0.03 : L.CASE.z - 0.002;
  if (nose > front) parts.push(cylinder(0.034, nose - front, 'z', 20).translate(0, 0, (nose + front) / 2));
  return merge(parts);
}

export type GearKind = 'crank' | 'output' | 'upper' | 'lower';
/** A phasing gear, centred on the origin, with a dished web and a hub. */
export function phasingGearGeometry(kind: GearKind): THREE.BufferGeometry {
  const G = L.GEARS;
  const g = G[kind];
  const bore = kind === 'crank' ? 0.0363 : kind === 'output' ? L.COUPLING.shaftR + 0.0003 : 0.026;
  if (g.r < 0.12) return gear(g.teeth, g.r, G.width, bore);
  const rim = g.r - 0.034;
  const disc = latheZ(
    [
      [-0.034, bore],
      [-0.034, bore + 0.022],
      [-0.01, bore + 0.03],
      [-0.01, rim + 0.0005],
      [0.01, rim + 0.0005],
      [0.01, bore + 0.03],
      [0.034, bore + 0.022],
      [0.034, bore],
    ],
    40,
  );
  return merge([gear(g.teeth, g.r, G.width, rim), disc]);
}

/** The shaft from the output gear to the generator, with its half of the coupling. */
export function outputShaftGeometry(): THREE.BufferGeometry {
  const C = L.COUPLING;
  return latheZ(
    [
      [L.GEARCASE.z1 - 0.045, 0],
      [L.GEARCASE.z1 - 0.045, C.shaftR],
      [C.z1, C.shaftR],
      [C.z1, C.r],
      [C.z1 - 0.03, C.r],
      [C.z1 - 0.03, C.r - 0.02],
      [C.z0 + 0.03, C.r - 0.02],
      [C.z0 + 0.03, C.r],
      [C.z0, C.r],
      [C.z0, 0],
    ],
    36,
  );
}

// ───────────────────────────── rods and pistons ─────────────────────────────

/** half the width of the blade rod where it sits between the two prongs of the fork */
const BLADE = 0.0175;
const FORK = 0.043;
const eye = (r: number, x: number) => {
  const s = new THREE.Shape();
  s.absarc(x, 0, r, 0, 2 * Math.PI, false);
  return s;
};
const plate = (shape: THREE.Shape, z0: number, z1: number, curve = 24) => extrude(shape, z1 - z0, 0.002, curve).translate(0, 0, z0);
const big = 0.064;
const small = 0.034;
const SMALL_PIN = 0.0205;

function rodProfile(from: number, to: number, wA: number, wB: number): THREE.Shape {
  return polygon([
    [from, -wA],
    [to, -wB],
    [to, wB],
    [from, wA],
  ]);
}

/** The rod of an inlet piston: one eye round the crank pin, at the origin, and the other round the piston pin at x = ROD. */
export function bladeRodGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const a = 0.42;
  const b = 0.75;
  s.absarc(0, 0, big, a, 2 * Math.PI - a, false);
  s.absarc(ROD, 0, small, -(Math.PI - b), Math.PI - b, false);
  s.closePath();
  s.holes.push(circleHole(0, 0, L.PIN.r + 0.0004));
  s.holes.push(circleHole(ROD, 0, SMALL_PIN));
  return plate(s, -BLADE, BLADE, 28);
}

/** The rod of an exhaust piston: at the crank pin it is forked, and the blade rod of the next bank swings between its prongs. */
export function forkRodGeometry(): THREE.BufferGeometry {
  const crotch = 0.112;
  const prongs = [-1, 1].map((s) => {
    const shape = new THREE.Shape();
    const a = 0.4;
    shape.absarc(0, 0, big, a, 2 * Math.PI - a, false);
    shape.lineTo(crotch + 0.045, -0.023);
    shape.lineTo(crotch + 0.045, 0.023);
    shape.closePath();
    shape.holes.push(circleHole(0, 0, L.PIN.r + 0.0004));
    return s > 0 ? plate(shape, BLADE + 0.0015, FORK, 28) : plate(shape, -FORK, -BLADE - 0.0015, 28);
  });
  const yoke = plate(rodProfile(crotch, crotch + 0.055, 0.0255, 0.0245), -FORK + 0.0005, FORK - 0.0005);
  const shank = plate(rodProfile(crotch + 0.02, ROD - 0.02, 0.0245, 0.02), -0.0165, 0.0165);
  const end = eye(small, ROD);
  end.holes.push(circleHole(ROD, 0, SMALL_PIN));
  const head = plate(end, -0.0185, 0.0185, 24);
  return union(prongs[0], prongs[1], yoke, shank, head);
}

export const PISTON = { length: 0.235, r: L.RB - 0.0005, crown: 0.017 };

/** The piston, crown at x = 0 and the skirt toward -X: long enough to keep its ports covered when it stands at the inner dead centre. */
export function pistonGeometry(): THREE.BufferGeometry {
  const P = PISTON;
  const r = P.r;
  const inside = 0.0555;
  return latheX(
    [
      [0, 0],
      [0, r - 0.003],
      [-0.003, r],
      [-P.length, r],
      [-P.length, inside],
      [-0.17, inside],
      [-0.1, 0.05],
      [-P.crown - 0.03, 0.048],
      [-P.crown - 0.008, 0.036],
      [-P.crown, 0],
    ],
    40,
  );
}

/** Its rings, three to hold the gas and two to scrape the oil, and the pin. */
export function ringsGeometry(): THREE.BufferGeometry {
  const ring = (x: number, h: number) =>
    latheX(
      [
        [x, PISTON.r - 0.003],
        [x, L.RB - 0.0001],
        [x + h, L.RB - 0.0001],
        [x + h, PISTON.r - 0.003],
      ],
      40,
    );
  return merge([ring(-0.02, 0.004), ring(-0.031, 0.004), ring(-0.042, 0.004), ring(-0.205, 0.006), ring(-0.219, 0.006), cylinder(0.02, 0.116, 'z', 18).translate(-COMPRESSION_HEIGHT, 0, 0)]);
}

/** The gas between two crowns: a tube one metre long from x = 0, to be stretched. */
export function gasGeometry(): THREE.BufferGeometry {
  return cylinder(L.RB - 0.0006, 1, 'x', 40).translate(0.5, 0, 0);
}

// ───────────────────────────── camshafts and pumps ─────────────────────────────

/** Angle at which a cam lifts the plunger of its pump most, degrees past the smallest volume of its cylinder. */
export const PUMP_PEAK = 6;
const CAM_HALF = 52;
/** Lift of a pump's tappet, for the cycle angle of its cylinder in degrees. */
export function tappetLift(deg: number): number {
  const x = ((((deg - PUMP_PEAK + 180) % 360) + 360) % 360) - 180;
  if (Math.abs(x) >= CAM_HALF) return 0;
  const c = Math.cos((x / CAM_HALF) * 90 * DEG);
  return L.CAM.lift * c * c;
}

/** The camshaft of a bank in the bank's frame, round its own axis, as it stands at crank angle zero. It turns clockwise, at the speed of the crankshafts. */
export function camshaftGeometry(bank: number): THREE.BufferGeometry {
  const C = L.CAM;
  // from its last bearing to just inside the case of the phasing gears
  const front = L.CAMBOX.z - 0.02;
  const back = L.GEARCASE.z1 - 0.045;
  const parts: THREE.BufferGeometry[] = [cylinder(C.shaftR, front - back, 'z', 18).translate(0, 0, (front + back) / 2)];
  for (let row = 0; row < PER_BANK; row++) {
    const cyl = bank * PER_BANK + row;
    const s = new THREE.Shape();
    const n = 48;
    for (let k = 0; k < n; k++) {
      // the point of the cam that is under the tappet (at +Y) when the cylinder is at `deg`
      const deg = (k / n) * 360;
      const r = C.baseR + tappetLift(deg);
      const a = 90 * DEG + (deg + FIRE_ANGLE[cyl]) * DEG;
      if (k === 0) s.moveTo(r * Math.cos(a), r * Math.sin(a));
      else s.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
    s.closePath();
    parts.push(extrude(s, C.width, 0, 2).translate(0, 0, ROW_Z[row] - C.width / 2));
  }
  for (const z of L.MAIN_Z.slice(1, -1)) parts.push(cylinder(C.baseR + C.lift + 0.002, 0.022, 'z', 24).translate(0, 0, z));
  return merge(parts);
}

/** The tappet of a pump, its foot on the base circle of the cam at the origin, up along +Y. */
export function tappetGeometry(): THREE.BufferGeometry {
  return merge([cylinder(0.0155, 0.02, 'y', 18).translate(0, 0.01, 0), cylinder(0.006, 0.07, 'y', 12).translate(0, 0.0545, 0)]);
}

/** The control rod that turns the plungers of all six pumps of a bank at once, in the bank's frame. */
export function rackGeometry(): THREE.BufferGeometry {
  const R = L.RACK;
  const parts: THREE.BufferGeometry[] = [cylinder(R.r, 2 * R.z, 'z', 12).translate(R.x, R.y, 0)];
  for (const z of ROW_Z) parts.push(box(0.012, 0.018, 0.02).translate(R.x - 0.004, R.y, z));
  return merge(parts);
}

// ───────────────────────────── blower ─────────────────────────────

/** The wheel: a thin disc with vanes on both of its sides, drawing air from the front and from the back. */
export function blowerWheelGeometry(): { wheel: THREE.BufferGeometry; shaft: THREE.BufferGeometry } {
  const B = L.BLOWER;
  const zc = (B.z0 + B.z1) / 2;
  const hub = latheZ(
    [
      [zc - 0.07, 0.0182],
      [zc - 0.07, 0.036],
      [zc - 0.03, 0.05],
      [zc - 0.004, 0.1],
      [zc - 0.003, B.r],
      [zc + 0.003, B.r],
      [zc + 0.004, 0.1],
      [zc + 0.03, 0.05],
      [zc + 0.07, 0.036],
      [zc + 0.07, 0.0182],
    ],
    44,
  );
  const parts: THREE.BufferGeometry[] = [hub];
  for (const side of [1, -1]) {
    // a vane seen from the side: [along the shaft from the middle, radius]
    const vane = polygon([
      [side * 0.0035, B.r - 0.001],
      [side * 0.018, B.r - 0.001],
      [side * 0.066, 0.108],
      [side * 0.069, 0.038],
      [side * 0.029, 0.052],
      [side * 0.005, 0.1],
    ]);
    const thin = extrude(vane, 0.004, 0, 2).translate(0, 0, -0.002).rotateY(-Math.PI / 2);
    for (let k = 0; k < 19; k++) parts.push(thin.clone().translate(0, 0, zc).rotateZ(((k + (side > 0 ? 0 : 0.5)) / 19) * 2 * Math.PI));
  }
  const shaft = cylinder(0.018, B.z1 + 0.03 - (B.gearbox[0] + 0.02), 'z', 18).translate(0, 0, (B.z1 + 0.03 + B.gearbox[0] + 0.02) / 2);
  return { wheel: merge(parts), shaft };
}

/** One of the two thin shafts that drive the blower from the phasing gears, the whole length of the engine: in two halves, because it can break. */
export function blowerShaftGeometry(): { gears: THREE.BufferGeometry; blower: THREE.BufferGeometry } {
  const S = L.BLOWER_SHAFT;
  const half = (z0: number, z1: number) => cylinder(S.r, z1 - z0, 'z', 14).translate(0, 0, (z0 + z1) / 2);
  return { gears: half(S.z0, S.breaks), blower: half(S.breaks, S.z1) };
}

// ───────────────────────────── generator, fan and train ─────────────────────────────

/** The armature: iron with the winding in its slots, and the commutator at the far end. */
export function armatureGeometry(): { iron: THREE.BufferGeometry; copper: THREE.BufferGeometry; shaft: THREE.BufferGeometry } {
  const G = L.GENERATOR;
  const z1 = G.z1 - 0.14;
  const z0 = G.z0 + 0.34;
  const iron = latheZ(
    [
      [z0, 0.0605],
      [z0, G.armatureR - 0.012],
      [z1, G.armatureR - 0.012],
      [z1, 0.0605],
    ],
    48,
  );
  const copper: THREE.BufferGeometry[] = [];
  const n = 36;
  for (let k = 0; k < n; k++) {
    copper.push(
      box(0.014, 0.018, z1 - z0 + 0.1)
        .translate(0, G.armatureR - 0.009, (z0 + z1) / 2 - 0.0)
        .rotateZ((k / n) * 2 * Math.PI),
    );
  }
  // the commutator: a drum of copper bars that the brushes rub on
  const c0 = G.z0 + 0.08;
  const c1 = G.z0 + 0.25;
  const m = 54;
  for (let k = 0; k < m; k++) {
    copper.push(
      box(((2 * Math.PI * G.commutatorR) / m) * 0.84, 0.03, c1 - c0)
        .translate(0, G.commutatorR - 0.015, (c0 + c1) / 2)
        .rotateZ((k / m) * 2 * Math.PI),
    );
  }
  const hub = latheZ(
    [
      [c0 + 0.01, 0.0605],
      [c0 + 0.01, G.commutatorR - 0.031],
      [c1 + 0.02, G.commutatorR - 0.031],
      [c1 + 0.02, 0.0605],
    ],
    32,
  );
  const far = G.z0 + 0.012;
  const shaft = cylinder(0.06, L.COUPLING.z0 - far + 0.0005, 'z', 24).translate(0, 0, (L.COUPLING.z0 + far) / 2);
  return { iron: merge([iron, hub]), copper: merge(copper), shaft };
}

/** A fan with its hub at the origin, blowing along z. */
export function fanGeometry(radius: number, blades = 8): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [cylinder(radius * 0.2, 0.08, 'z', 20)];
  for (let k = 0; k < blades; k++) {
    parts.push(
      box(radius * 0.8, radius * 0.3, 0.007)
        .rotateX(0.5)
        .translate(radius * 0.58, 0, 0)
        .rotateZ((k / blades) * 2 * Math.PI),
    );
  }
  return merge(parts);
}

/** A stub with one half of a universal joint: two ears that hold the cross, at the origin. The shaft goes off toward -Z. */
function forkEnd(length: number, r: number): THREE.BufferGeometry[] {
  const ear = (s: number) => box(0.016, 0.044, 0.07).translate(s * 0.036, 0, -0.022);
  return [ear(1), ear(-1), cylinder(0.046, 0.016, 'z', 18).translate(0, 0, -0.063), cylinder(r, length - 0.07, 'z', 18).translate(0, 0, -0.07 - (length - 0.07) / 2)];
}

/** The two pieces that turn on fixed axes: out of the phasing gear case, and into the hub of the fan. Each has its joint at the origin. */
export const cardanStubGeometry = (): THREE.BufferGeometry => merge(forkEnd(0.13, 0.024));

/** The shaft between them, from the origin toward +Z over `length`, with a fork at either end turned a quarter to the stubs. */
export function cardanShaftGeometry(length: number): THREE.BufferGeometry {
  const C = L.CARDAN;
  const near = merge(forkEnd(0.1, C.r)).rotateY(Math.PI).rotateZ(Math.PI / 2);
  const far = merge(forkEnd(0.1, C.r)).rotateZ(Math.PI / 2).translate(0, 0, length);
  const cross = (z: number) => [cylinder(0.011, 0.084, 'x', 10).translate(0, 0, z), cylinder(0.011, 0.084, 'y', 10).translate(0, 0, z)];
  return merge([near, far, cylinder(C.r, length - 0.19, 'z', 20).translate(0, 0, length / 2), ...cross(0), ...cross(length)]);
}

/** One driven axle, lying along z with its middle at the origin: two wheels, the axle and the big gear. */
export function wheelsetGeometry(): { wheels: THREE.BufferGeometry; axle: THREE.BufferGeometry; gear: THREE.BufferGeometry } {
  const W = L.WHEELS;
  const wheel = (z: number, side: number) =>
    latheZ(
      [
        [z - side * 0.035, 0.0705],
        [z - side * 0.035, 0.12],
        [z - side * 0.012, 0.15],
        [z - side * 0.012, W.r - 0.085],
        [z - side * 0.05, W.r - 0.07],
        // the flange runs along the inner side of the rail
        [z - side * 0.05, W.r + 0.028],
        [z - side * 0.03, W.r + 0.028],
        [z - side * 0.018, W.r + 0.001],
        [z + side * 0.085, W.r - 0.001],
        [z + side * 0.085, W.r - 0.07],
        [z + side * 0.012, W.r - 0.085],
        [z + side * 0.012, 0.15],
        [z + side * 0.06, 0.12],
        [z + side * 0.06, 0.0705],
      ].map(([a, r]) => [a, r] as [number, number]),
      56,
    );
  // the profile of the wheel at the far side runs the other way along z: turned round, it is the same wheel
  const near = wheel(0, 1);
  const wheels = merge([near.clone().translate(0, 0, W.z[0]), near.clone().rotateY(Math.PI).translate(0, 0, W.z[1])]);
  const axle = cylinder(0.07, W.z[0] - W.z[1] + 0.42, 'z', 24).translate(0, 0, (W.z[0] + W.z[1]) / 2);
  const G = L.MOTOR_GEAR;
  const big = merge([
    gear(G.wheel.teeth, G.wheel.r, G.width, G.wheel.r - 0.05),
    latheZ(
      [
        [-0.05, 0.0703],
        [-0.05, 0.11],
        [-0.012, 0.13],
        [-0.012, G.wheel.r - 0.0497],
        [0.012, G.wheel.r - 0.0497],
        [0.012, 0.13],
        [0.05, 0.11],
        [0.05, 0.0703],
      ],
      40,
    ),
  ]).translate(0, 0, G.z);
  return { wheels, axle, gear: big };
}

export const motorPinionGeometry = (): THREE.BufferGeometry =>
  merge([gear(L.MOTOR_GEAR.pinion.teeth, L.MOTOR_GEAR.pinion.r, L.MOTOR_GEAR.width, 0.0453), cylinder(0.045, 0.3, 'z', 18).translate(0, 0, -0.08)]);
