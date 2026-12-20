import * as THREE from 'three';
import { DEG } from '../../../core/mathx';
import { box, circleHole, coilSpring, cylinder, extrude, gear, latheX, merge, placed, sweepPipe, v3 } from '../../../core/geom';
import {
  BANK,
  BANK_AXIS,
  BORE_SPACING,
  CAM_Y,
  COMPRESSION_HEIGHT,
  CRANK_R,
  CYL_Z,
  EXHAUST,
  FIRE_ANGLE,
  INTAKE,
  N_CYL,
  PIN_OF,
  PIN_PHASE,
  PIN_Z,
  ROCKER_RATIO,
  ROD,
  VALVE_TILT,
  type ValveSpec,
  valveLift,
} from '../params';
import { CAM, LIFTER, PUSHROD_LENGTH, RB, ROCKER, VALVE, VALVE_DIR, VALVE_N, lifterDirection, onValveAxes, rodZ, valveHead } from './layout';

/**
 * Everything that turns or slides: crankshaft, connecting rods, pistons,
 * camshaft and its chain, lifters, push rods, rockers and valves.
 * The crankshaft and camshaft are in engine coordinates; the parts that
 * belong to one cylinder are in that cylinder's frame.
 */

// ───────────────────────────── crankshaft ─────────────────────────────

export const CRANK = {
  mainR: 0.0325,
  pinR: 0.0267,
  /** half the length of a crank pin: two rods ride side by side on each */
  pinHalf: 0.0242,
  webT: 0.019,
  snoutR: 0.02,
  snoutEnd: 0.338,
  flangeR: 0.046,
  flangeEnd: -0.258,
};
/** The five main bearings, front to rear. */
export const MAIN_Z = [2, 1, 0, -1, -2].map((k) => k * BORE_SPACING);
export const MAIN_HALF = BORE_SPACING / 2 - CRANK.pinHalf - CRANK.webT;

/**
 * A crank web with its counterweight, the pin toward +X. The web joins a main
 * journal to a crank pin; the fan opposite the pin balances the pin, the big
 * ends of two rods and part of two pistons.
 */
function webGeometry(counterR: number, halfAngle: number, z0: number): THREE.BufferGeometry {
  const pinBoss = 0.036;
  const s = new THREE.Shape();
  s.moveTo(CRANK_R, -pinBoss);
  s.absarc(CRANK_R, 0, pinBoss, -Math.PI / 2, Math.PI / 2, false);
  const a0 = Math.PI - halfAngle;
  s.lineTo(counterR * Math.cos(a0), counterR * Math.sin(a0));
  s.absarc(0, 0, counterR, a0, Math.PI + halfAngle, false);
  s.lineTo(CRANK_R, -pinBoss);
  return extrude(s, CRANK.webT, 0.0015, 18).translate(0, 0, z0);
}

/**
 * Crankshaft at crank angle zero, where cylinder 1 is at top dead centre.
 * The four pins stand in two planes at right angles, which is what makes the
 * engine smooth, and what gives each bank its uneven exhaust beat.
 */
export function crankshaftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const h = CRANK.pinHalf;
  for (let k = 0; k < 4; k++) {
    const a = PIN_PHASE[k];
    const z = PIN_Z[k];
    parts.push(placed(cylinder(CRANK.pinR, 2 * h + 0.002, 'z', 32), [CRANK_R * Math.cos(a), CRANK_R * Math.sin(a), z]));
    // the outer webs carry the heavy counterweights, the inner ones lighter ones
    const end = k === 0 || k === 3;
    const front = end && k === 0 ? webGeometry(0.084, 70 * DEG, z + h) : webGeometry(0.078, 52 * DEG, z + h);
    const rear = end && k === 3 ? webGeometry(0.084, 70 * DEG, z - h - CRANK.webT) : webGeometry(0.078, 52 * DEG, z - h - CRANK.webT);
    parts.push(front.rotateZ(a), rear.rotateZ(a));
  }
  for (const z of MAIN_Z) parts.push(placed(cylinder(CRANK.mainR, 2 * MAIN_HALF + 0.002, 'z', 36), [0, 0, z]));
  const zf = MAIN_Z[0] + MAIN_HALF;
  // the nose: oil pump drive, chain sprocket and the pulley are all pressed onto it
  parts.push(
    latheX(
      [
        [zf - 0.001, 0],
        [zf - 0.001, CRANK.mainR - 0.004],
        [zf + 0.012, CRANK.mainR - 0.004],
        [zf + 0.012, CRANK.snoutR],
        [CRANK.snoutEnd, CRANK.snoutR],
        [CRANK.snoutEnd, 0],
      ],
      32,
    ).rotateY(-Math.PI / 2),
  );
  const zr = MAIN_Z[4] - MAIN_HALF;
  // the flange the flywheel bolts to
  parts.push(
    latheX(
      [
        [CRANK.flangeEnd, 0],
        [CRANK.flangeEnd, CRANK.flangeR],
        [zr - 0.006, CRANK.flangeR],
        [zr - 0.006, CRANK.mainR + 0.003],
        [zr + 0.001, CRANK.mainR + 0.003],
        [zr + 0.001, 0],
      ],
      36,
    ).rotateY(-Math.PI / 2),
  );
  return merge(parts);
}

/** Thin bearing shells in the five main bearings. */
export function mainBearingGeometry(): THREE.BufferGeometry {
  return merge(MAIN_Z.map((z) => sweepPipe([v3(0, 0, z - MAIN_HALF + 0.001), v3(0, 0, z + MAIN_HALF - 0.001)], CRANK.mainR + 0.0016, CRANK.mainR + 0.0002, 1, 36)));
}

export const ROD_GEOM = { bigR: 0.0345, smallR: 0.0168, thickness: 0.0235, pinR: 0.0118 };

/** Connecting rod along +X: big end at the origin, small end at x = ROD. */
export function rodGeometry(): THREE.BufferGeometry {
  const { bigR, smallR, thickness } = ROD_GEOM;
  const s = new THREE.Shape();
  const a0 = 0.4;
  const a1 = 0.72;
  s.moveTo(bigR * Math.cos(a0), -bigR * Math.sin(a0));
  s.lineTo(ROD - smallR * Math.cos(a1), -smallR * Math.sin(a1));
  s.absarc(ROD, 0, smallR, Math.PI + a1, Math.PI - a1, false);
  s.lineTo(bigR * Math.cos(a0), bigR * Math.sin(a0));
  s.absarc(0, 0, bigR, a0, Math.PI * 2 - a0, false);
  s.holes.push(circleHole(0, 0, CRANK.pinR + 0.0002));
  s.holes.push(circleHole(ROD, 0, ROD_GEOM.pinR + 0.0002));
  const parts = [extrude(s, thickness, 0.0015, 20).translate(0, 0, -thickness / 2)];
  // cap bolts either side of the big end
  for (const sy of [1, -1]) {
    parts.push(placed(cylinder(0.0042, 0.062, 'x', 8), [0.002, sy * 0.0312, 0]));
    parts.push(placed(cylinder(0.0068, 0.006, 'x', 6), [-0.03, sy * 0.0312, 0]));
  }
  return merge(parts);
}

// ───────────────────────────── piston ─────────────────────────────

const RP = RB - 0.0004;
const RING_GROOVES: [number, number][] = [
  [-0.006, -0.0045],
  [-0.011, -0.0095],
  [-0.0175, -0.0145],
];
export const PISTON = { skirt: -0.052 };

/** Flat-topped piston with its crown at x = 0 and the skirt toward -X; hollow underneath, with the pin bosses. */
export function pistonGeometry(): THREE.BufferGeometry {
  const p: [number, number][] = [
    [0, 0],
    [0, RP - 0.0015],
    [-0.0015, RP],
  ];
  for (const [lo, hi] of RING_GROOVES) p.push([hi, RP], [hi, RP - 0.0034], [lo, RP - 0.0034], [lo, RP]);
  p.push([PISTON.skirt, RP], [PISTON.skirt, RP - 0.0035], [-0.023, RP - 0.005], [-0.013, RP - 0.014], [-0.008, 0]);
  const parts = [latheX(p, 56)];
  for (const s of [1, -1]) {
    parts.push(sweepPipe([v3(-COMPRESSION_HEIGHT, 0, s * 0.0135), v3(-COMPRESSION_HEIGHT, 0, s * (RP - 0.0045))], 0.0185, ROD_GEOM.pinR + 0.0002, 1, 24));
    parts.push(placed(box(0.02, 0.028, RP - 0.0185), [-COMPRESSION_HEIGHT + 0.016, 0, s * (0.0135 + (RP - 0.0185) / 2)]));
  }
  return merge(parts);
}

/** Two compression rings and the oil control ring. */
export function ringsGeometry(): THREE.BufferGeometry {
  return merge(
    RING_GROOVES.map(([lo, hi]) =>
      latheX(
        [
          [lo + 0.0002, RP - 0.003],
          [hi - 0.0002, RP - 0.003],
          [hi - 0.0002, RB - 0.00005],
          [lo + 0.0002, RB - 0.00005],
        ],
        56,
      ),
    ),
  );
}

export function pistonPinGeometry(): THREE.BufferGeometry {
  return placed(sweepPipe([v3(0, 0, -(RB - 0.007)), v3(0, 0, RB - 0.007)], ROD_GEOM.pinR, 0.0072, 1, 20), [-COMPRESSION_HEIGHT, 0, 0]);
}

/** The gas between the piston and the head gasket: a unit-length tube along +X, closed at the piston end only. */
export function sweptGasGeometry(radius: number): THREE.BufferGeometry {
  const seg = 56;
  const pos: number[] = [];
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2;
    const a1 = ((k + 1) / seg) * Math.PI * 2;
    const y0 = radius * Math.cos(a0);
    const z0 = radius * Math.sin(a0);
    const y1 = radius * Math.cos(a1);
    const z1 = radius * Math.sin(a1);
    pos.push(0, y0, z0, 0, y1, z1, 1, y0, z0, 0, y1, z1, 1, y1, z1, 1, y0, z0);
    pos.push(0, 0, 0, 0, y1, z1, 0, y0, z0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// ───────────────────────────── valves ─────────────────────────────

/** Poppet valve: face at x = 0, stem toward +X. It is drawn leaning with the stems. */
export function valveGeometry(v: ValveSpec): THREE.BufferGeometry {
  const r = v.dia / 2;
  const L = VALVE.length;
  const s = VALVE.stemR;
  return latheX(
    [
      [0, 0],
      [0, r - 0.001],
      [0.0015, r],
      [0.0028, r],
      [0.007, r * 0.6],
      [0.014, s + 0.0035],
      [0.026, s],
      [L - 0.007, s],
      [L - 0.0063, s - 0.0008],
      [L - 0.005, s - 0.0008],
      [L - 0.0043, s],
      [L, s],
      [L, 0],
    ],
    28,
  );
}

const tilted = (g: THREE.BufferGeometry, at: THREE.Vector3): THREE.BufferGeometry => g.rotateZ(VALVE_TILT).translate(at.x, at.y, at.z);

/** Both valve guides of one cylinder, pressed into the head. */
export function valveGuidesGeometry(): THREE.BufferGeometry {
  return merge([INTAKE, EXHAUST].map((v) => sweepPipe([onValveAxes(0.032, 0, v.z), onValveAxes(VALVE.seat + 0.007, 0, v.z)], VALVE.guideR, VALVE.stemR + 0.0002, 1, 16)));
}

/** Both hardened seat rings of one cylinder, in the chamber roof. */
export function valveSeatsGeometry(): THREE.BufferGeometry {
  return merge(
    [INTAKE, EXHAUST].map((v) => {
      const r = v.dia / 2;
      const ring = latheX(
        [
          [-0.0004, r + 0.0002],
          [-0.0004, r + 0.0014],
          [0.004, r + 0.0014],
          [0.004, r + 0.0002],
        ],
        32,
      );
      return tilted(ring, valveHead(v));
    }),
  );
}

/** Valve spring from x = 0 to its fitted length; scale X to compress. */
export function valveSpringGeometry(): THREE.BufferGeometry {
  return coilSpring(VALVE.springR, 0.0019, 5.5, VALVE.springLength);
}

/** Spring retainer with its keepers, at x = 0, spring side toward -X. */
export function retainerGeometry(): THREE.BufferGeometry {
  const s = VALVE.stemR;
  return latheX(
    [
      [-0.002, s],
      [-0.002, VALVE.springR + 0.0028],
      [0.001, VALVE.springR + 0.0028],
      [0.004, s + 0.004],
      [0.004, s],
    ],
    24,
  );
}

// ───────────────────────────── rockers, push rods, lifters ─────────────────────────────

/** A point given across the valve stems (n, toward the valley) and along them (d), from the rocker pivot. */
const fromPivot = (n: number, d: number): [number, number] => [n * VALVE_N.x + d * VALVE_DIR.x, n * VALVE_N.y + d * VALVE_DIR.y];

/** Rocker arm, drawn at rest in the cylinder frame, with its pivot at the origin. */
export function rockerGeometry(): THREE.BufferGeometry {
  const outline: [number, number][] = [
    [ROCKER.pushArm + 0.006, -ROCKER.cupDrop + 0.001],
    [ROCKER.pushArm + 0.006, 0.006],
    [0.012, 0.012],
    [-0.012, 0.0135],
    [-ROCKER.arm + 0.002, 0.0145],
    [-ROCKER.arm - 0.006, 0.0115],
    [-ROCKER.arm - 0.006, ROCKER.pivotDrop + 0.0005],
    [-ROCKER.arm + 0.004, ROCKER.pivotDrop + 0.0005],
    [-0.014, -0.0085],
    [0.011, -0.0095],
    [ROCKER.pushArm - 0.004, -ROCKER.cupDrop - 0.003],
    [ROCKER.pushArm + 0.003, -ROCKER.cupDrop - 0.003],
  ];
  const s = new THREE.Shape();
  outline.forEach(([n, d], i) => {
    const [x, y] = fromPivot(n, d);
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  });
  s.closePath();
  s.holes.push(circleHole(0, 0, 0.0052));
  const body = extrude(s, 0.013, 0.0012, 8).translate(0, 0, -0.0065);
  // the trunnion it rocks on, and the bolt that holds it to the rail
  const trunnion = cylinder(0.005, 0.024, 'z', 14);
  const bolt = cylinder(0.0032, ROCKER.railGap + 0.004, 'x', 8)
    .translate(-(ROCKER.railGap + 0.004) / 2 + 0.004, 0, 0)
    .rotateZ(VALVE_TILT);
  return merge([body, trunnion, bolt]);
}

/** Push rod along +X from its lower end. */
export function pushRodGeometry(): THREE.BufferGeometry {
  const L = PUSHROD_LENGTH;
  return latheX(
    [
      [0, 0],
      [0.002, 0.0036],
      [0.007, 0.0042],
      [L - 0.007, 0.0042],
      [L - 0.002, 0.0036],
      [L, 0],
    ],
    12,
  );
}

/** Hydraulic roller lifter along +X, with the centre of its roller at the origin. */
export function lifterGeometry(): THREE.BufferGeometry {
  const R = LIFTER.radius;
  const L = LIFTER.length;
  const body = latheX(
    [
      [0.0075, 0],
      [0.0075, R],
      [L, R],
      [L, 0.0062],
      [LIFTER.seat, 0.0048],
      [LIFTER.seat, 0],
    ],
    22,
  );
  const ears = [1, -1].map((s) => placed(box(0.017, 0.013, 0.0028), [0.0005, 0, s * 0.0068]));
  const roller = cylinder(CAM.rollerR, 0.0105, 'z', 22);
  return merge([body, ...ears, roller]);
}

// ───────────────────────────── camshaft ─────────────────────────────

/** Rotation of the camshaft for a crank angle (rad): half speed, the same way round, for it is driven by a chain. */
export function camAngle(crank: number): number {
  return -crank / 2;
}

export interface LobeSpec {
  cyl: number;
  valve: ValveSpec;
  /** position along the camshaft, in the engine frame */
  z: number;
  /** direction of its lifter as seen from the camshaft */
  dir: number;
}

export function lobeSpecs(): LobeSpec[] {
  const out: LobeSpec[] = [];
  for (let i = 0; i < N_CYL; i++) {
    const s = BANK[i] === 0 ? 1 : -1;
    for (const valve of [INTAKE, EXHAUST]) out.push({ cyl: i, valve, z: CYL_Z[i] + s * rodZ(valve), dir: lifterDirection(BANK[i]) });
  }
  return out;
}

function lobeGeometry(v: ValveSpec): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const n = 80;
  const centre = (v.open + v.close) / 2;
  for (let i = 0; i <= n; i++) {
    // the nose is at angle zero; the cam turns at half crank speed
    const a = (i / n) * Math.PI * 2 - Math.PI;
    const cycle = centre + (a / DEG) * 2;
    const r = CAM.baseR + valveLift(v, ((cycle % 720) + 720) % 720) / ROCKER_RATIO;
    if (i === 0) s.moveTo(r * Math.cos(a), r * Math.sin(a));
    else s.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  return extrude(s, CAM.lobeW, 0.0008, 4).translate(0, 0, -CAM.lobeW / 2);
}

export const CAM_FRONT = 0.2745;

/**
 * Camshaft at crank angle zero, on its own axis (to be placed at the camshaft
 * height). Sixteen lobes, each turned so that its nose reaches its lifter when
 * that valve should be fully open.
 */
export function camshaftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(placed(cylinder(CAM.shaftR, CAM_FRONT + 0.232, 'z', 24), [0, 0, (CAM_FRONT - 0.232) / 2]));
  for (const z of MAIN_Z) parts.push(placed(cylinder(CAM.journalR, CAM.journalW, 'z', 32), [0, 0, z]));
  for (const spec of lobeSpecs()) {
    const peak = FIRE_ANGLE[spec.cyl] + (spec.valve.open + spec.valve.close) / 2; // crank degrees at full lift
    const noseAtZero = spec.dir - camAngle(peak * DEG);
    parts.push(lobeGeometry(spec.valve).rotateZ(noseAtZero).translate(0, 0, spec.z));
  }
  return merge(parts);
}

// ───────────────────────────── timing chain ─────────────────────────────

const CHAIN_PITCH = 0.009525;
export const CHAIN = (() => {
  const teeth = 20;
  const r1 = (CHAIN_PITCH * teeth) / (2 * Math.PI);
  const r2 = 2 * r1;
  const beta = Math.asin((r2 - r1) / CAM_Y);
  const straight = Math.sqrt(CAM_Y * CAM_Y - (r2 - r1) * (r2 - r1));
  const length = 2 * straight + r1 * (Math.PI - 2 * beta) + r2 * (Math.PI + 2 * beta);
  return { z: 0.2665, width: 0.008, teeth, r1, r2, beta, straight, length, links: Math.round(length / CHAIN_PITCH) };
})();

/**
 * A point on the chain's path, a distance s along it in the direction it
 * runs: up the left side as seen from the front, over the camshaft sprocket
 * and down the right. Returns x, y and the direction of travel.
 */
export function chainPoint(s: number, out: { x: number; y: number; a: number }): void {
  const { r1, r2, beta, straight, length } = CHAIN;
  s = ((s % length) + length) % length;
  const mx = Math.cos(beta);
  const my = -Math.sin(beta);
  if (s < straight) {
    // up the left side
    const k = s / straight;
    out.x = -r1 * mx + k * (-r2 * mx + r1 * mx);
    out.y = r1 * my + k * (CAM_Y + r2 * my - r1 * my);
    out.a = Math.atan2(CAM_Y + (r2 - r1) * my, -(r2 - r1) * mx);
    return;
  }
  s -= straight;
  const arc2 = r2 * (Math.PI + 2 * beta);
  if (s < arc2) {
    const a = Math.PI + beta - s / r2;
    out.x = r2 * Math.cos(a);
    out.y = CAM_Y + r2 * Math.sin(a);
    out.a = a - Math.PI / 2;
    return;
  }
  s -= arc2;
  if (s < straight) {
    const k = s / straight;
    out.x = r2 * mx + k * (r1 * mx - r2 * mx);
    out.y = CAM_Y + r2 * my + k * (r1 * my - CAM_Y - r2 * my);
    out.a = Math.atan2(-(CAM_Y + (r2 - r1) * my), -(r2 - r1) * mx);
    return;
  }
  s -= straight;
  const a = -beta - s / r1;
  out.x = r1 * Math.cos(a);
  out.y = r1 * Math.sin(a);
  out.a = a - Math.PI / 2;
}

/** One link of the chain, lying along +X, centred on the origin. */
export function chainLinkGeometry(): THREE.BufferGeometry {
  const p = CHAIN.links ? CHAIN.length / CHAIN.links : CHAIN_PITCH;
  const plate = (z: number) => placed(box(p * 1.05, 0.0058, 0.0012), [0, 0, z]);
  const pin = (x: number) => placed(cylinder(0.0024, CHAIN.width, 'z', 10), [x, 0, 0]);
  return merge([plate(CHAIN.width / 2 - 0.0006), plate(-CHAIN.width / 2 + 0.0006), pin(-p / 2 + 0.0005), pin(p / 2 - 0.0005)]);
}

function sprocketGeometry(teeth: number, radius: number, bore: number, hubR: number): THREE.BufferGeometry {
  const w = CHAIN.width - 0.0034;
  const g = gear(teeth, radius - 0.0012, w, bore);
  const hub = latheX(
    [
      [-0.007, bore],
      [0.007, bore],
      [0.007, hubR],
      [-0.007, hubR],
    ],
    28,
  ).rotateY(-Math.PI / 2);
  return merge([g, hub]);
}

export function crankSprocketGeometry(): THREE.BufferGeometry {
  return sprocketGeometry(CHAIN.teeth, CHAIN.r1, CRANK.snoutR, CRANK.snoutR + 0.006);
}

export function camSprocketGeometry(): THREE.BufferGeometry {
  const s = sprocketGeometry(CHAIN.teeth * 2, CHAIN.r2, 0.008, 0.024);
  // the three bolts that hold it to the camshaft
  const bolts = [0, 1, 2].map((k) => {
    const a = (k / 3) * Math.PI * 2 + 0.5;
    return placed(cylinder(0.0045, 0.006, 'z', 6), [0.015 * Math.cos(a), 0.015 * Math.sin(a), 0.009]);
  });
  return merge([s, ...bolts]);
}

// ───────────────────────────── both ends of the crankshaft ─────────────────────────────

export const PULLEY = { z: 0.322, r: 0.082, w: 0.024 };

/** Torsional damper and belt pulley on the nose of the crankshaft. */
export function damperGeometry(): THREE.BufferGeometry {
  const z0 = PULLEY.z - PULLEY.w / 2;
  const z1 = PULLEY.z + PULLEY.w / 2;
  const r = PULLEY.r;
  const p: [number, number][] = [
    [z0 - 0.022, CRANK.snoutR],
    [z0 - 0.022, 0.034],
    [z0, 0.034],
    [z0, r],
  ];
  // the grooves the ribbed belt runs in
  const ribs = 6;
  for (let i = 0; i < ribs; i++) {
    const a = z0 + (PULLEY.w * i) / ribs;
    const b = z0 + (PULLEY.w * (i + 1)) / ribs;
    p.push([a + 0.0008, r], [(a + b) / 2, r - 0.0026], [b - 0.0008, r]);
  }
  p.push([z1, r], [z1, r - 0.012], [z1 - 0.006, r - 0.016], [z1 - 0.006, 0.03], [z1 + 0.008, 0.03], [z1 + 0.008, CRANK.snoutR]);
  return latheX(p, 64).rotateY(-Math.PI / 2);
}

export const FLYWHEEL = { z: -0.266, r: 0.166, teeth: 132, t: 0.012 };

/** Flywheel with the starter ring gear round its rim. */
export function flywheelGeometry(): THREE.BufferGeometry {
  const f = FLYWHEEL;
  const ring = gear(f.teeth, f.r, f.t, f.r - 0.012);
  const disc = new THREE.Shape();
  disc.absarc(0, 0, f.r - 0.011, 0, Math.PI * 2, false);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    disc.holes.push(circleHole(0.105 * Math.cos(a), 0.105 * Math.sin(a), 0.017));
  }
  disc.holes.push(circleHole(0, 0, 0.02));
  const plate = extrude(disc, 0.016, 0, 32).translate(0, 0, -0.008);
  const bolts = [0, 1, 2, 3, 4, 5].map((k) => {
    const a = (k / 6) * Math.PI * 2;
    return placed(cylinder(0.006, 0.006, 'z', 6), [0.034 * Math.cos(a), 0.034 * Math.sin(a), -0.011]);
  });
  return merge([ring, plate, ...bolts]);
}

/** Position of the pin a cylinder's rod runs on, in that cylinder's frame, for a crank angle in rad: returns the angle from the cylinder axis. */
export function pinAngle(cyl: number, crank: number): number {
  const engine = PIN_PHASE[PIN_OF[cyl]] - crank;
  return BANK[cyl] === 0 ? engine - BANK_AXIS[0] : BANK_AXIS[1] - engine;
}
