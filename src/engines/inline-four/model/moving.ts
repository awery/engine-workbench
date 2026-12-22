import * as THREE from 'three';
import { box, circleHole, coilSpring, cylinder, extrude, gear, latheX, merge, placed, sweepPipe, v3 } from '../../../core/geom';
import { DEG } from '../../../core/mathx';
import { BORE_SPACING, COMPRESSION_HEIGHT, CRANK_R, CYL_Z, EXHAUST, FIRE_ANGLE, INTAKE, N_CYL, PIN_PHASE, ROD, type ValveSpec, valveLift } from '../params';
import { BUCKET, CAM, CAM_AXIS, PAIR, RB, VALVE, stemDir, valveHead } from './layout';

/**
 * Everything that turns or slides: crankshaft, connecting rods, pistons,
 * valves and their tappets, the two camshafts and the chain that drives them,
 * and at the back the flywheel and the clutch. The crankshaft and camshafts
 * are drawn on their own axes; the parts of one cylinder about its axis.
 */

// ───────────────────────────── crankshaft ─────────────────────────────

export const CRANK = {
  mainR: 0.027,
  pinR: 0.024,
  /** half the length of a crank pin */
  pinHalf: 0.0115,
  webT: 0.016,
  snoutR: 0.017,
  snoutEnd: 0.282,
  flangeR: 0.04,
  flangeEnd: -0.222,
  /** half the length of a main journal */
  mainHalf: 0,
};
/** The five main bearings, front to rear: either side of each throw. */
export const MAIN_Z = [2, 1, 0, -1, -2].map((k) => k * BORE_SPACING);
CRANK.mainHalf = BORE_SPACING / 2 - CRANK.pinHalf - CRANK.webT;

/** A crank web with its counterweight, the pin toward +X, from z0 to z0 + webT. */
function webGeometry(counterR: number, halfAngle: number, z0: number): THREE.BufferGeometry {
  const pinBoss = 0.032;
  const s = new THREE.Shape();
  s.moveTo(CRANK_R, -pinBoss);
  s.absarc(CRANK_R, 0, pinBoss, -Math.PI / 2, Math.PI / 2, false);
  const a0 = Math.PI - halfAngle;
  s.lineTo(counterR * Math.cos(a0), counterR * Math.sin(a0));
  s.absarc(0, 0, counterR, a0, Math.PI + halfAngle, false);
  s.lineTo(CRANK_R, -pinBoss);
  return extrude(s, CRANK.webT, 0.0012, 18).translate(0, 0, z0);
}

/**
 * Crankshaft at crank angle zero, where cylinder 1 is at top dead centre.
 * The four pins lie in one plane, the outer two up when the inner two are
 * down: a flat crank, with a counterweight on every web.
 */
export function crankshaftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const h = CRANK.pinHalf;
  for (let i = 0; i < N_CYL; i++) {
    const a = PIN_PHASE[i];
    const z = CYL_Z[i];
    parts.push(placed(cylinder(CRANK.pinR, 2 * h + 0.002, 'z', 32), [CRANK_R * Math.cos(a), CRANK_R * Math.sin(a), z]));
    parts.push(webGeometry(0.07, 58 * DEG, z + h).rotateZ(a), webGeometry(0.07, 58 * DEG, z - h - CRANK.webT).rotateZ(a));
  }
  for (const z of MAIN_Z) parts.push(placed(cylinder(CRANK.mainR, 2 * CRANK.mainHalf + 0.002, 'z', 36), [0, 0, z]));
  const zf = MAIN_Z[0] + CRANK.mainHalf;
  // the nose: oil pump drive, chain sprocket and the pulley are all pressed onto it
  parts.push(
    latheX(
      [
        [zf - 0.001, 0],
        [zf - 0.001, CRANK.mainR - 0.004],
        [zf + 0.01, CRANK.mainR - 0.004],
        [zf + 0.01, CRANK.snoutR],
        [CRANK.snoutEnd, CRANK.snoutR],
        [CRANK.snoutEnd, 0],
      ],
      32,
    ).rotateY(-Math.PI / 2),
  );
  const zr = MAIN_Z[4] - CRANK.mainHalf;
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

export const ROD_GEOM = { bigR: 0.031, smallR: 0.0128, thickness: 0.021, pinR: 0.0105 };

/** Connecting rod along +Y: big end at the origin, small end at y = ROD. */
export function rodGeometry(): THREE.BufferGeometry {
  const { bigR, smallR, thickness } = ROD_GEOM;
  const s = new THREE.Shape();
  const a0 = 0.42;
  const a1 = 0.75;
  s.moveTo(bigR * Math.cos(a0), -bigR * Math.sin(a0));
  s.lineTo(ROD - smallR * Math.cos(a1), -smallR * Math.sin(a1));
  s.absarc(ROD, 0, smallR, Math.PI + a1, Math.PI - a1, false);
  s.lineTo(bigR * Math.cos(a0), bigR * Math.sin(a0));
  s.absarc(0, 0, bigR, a0, Math.PI * 2 - a0, false);
  s.holes.push(circleHole(0, 0, CRANK.pinR + 0.0002));
  s.holes.push(circleHole(ROD, 0, ROD_GEOM.pinR + 0.0002));
  const parts = [extrude(s, thickness, 0.0013, 20).translate(0, 0, -thickness / 2)];
  // cap bolts either side of the big end
  for (const sy of [1, -1]) {
    parts.push(placed(cylinder(0.0038, 0.054, 'x', 8), [0.001, sy * 0.0278, 0]));
    parts.push(placed(cylinder(0.006, 0.005, 'x', 6), [-0.027, sy * 0.0278, 0]));
  }
  // drawn along +X: stand it up
  return merge(parts).rotateZ(Math.PI / 2);
}

// ───────────────────────────── piston ─────────────────────────────

const RP = RB - 0.0004;
const RING_GROOVES: [number, number][] = [
  [-0.0055, -0.0042],
  [-0.0098, -0.0083],
  [-0.0155, -0.0128],
];
export const PISTON = { skirt: -0.046 };

/** Flat-topped piston with its crown at y = 0 and the skirt below; hollow underneath, with the pin bosses. */
export function pistonGeometry(): THREE.BufferGeometry {
  const p: [number, number][] = [
    [0, 0],
    [0, RP - 0.0014],
    [-0.0014, RP],
  ];
  for (const [lo, hi] of RING_GROOVES) p.push([hi, RP], [hi, RP - 0.003], [lo, RP - 0.003], [lo, RP]);
  p.push([PISTON.skirt, RP], [PISTON.skirt, RP - 0.003], [-0.021, RP - 0.0045], [-0.012, RP - 0.012], [-0.007, 0]);
  const parts = [latheX(p, 56)];
  for (const s of [1, -1]) {
    parts.push(sweepPipe([v3(-COMPRESSION_HEIGHT, 0, s * 0.0122), v3(-COMPRESSION_HEIGHT, 0, s * (RP - 0.004))], 0.0165, ROD_GEOM.pinR + 0.0002, 1, 24));
    parts.push(placed(box(0.018, 0.024, RP - 0.0165), [-COMPRESSION_HEIGHT + 0.014, 0, s * (0.0122 + (RP - 0.0165) / 2)]));
  }
  return merge(parts).rotateZ(Math.PI / 2);
}

/** Two compression rings and the oil control ring. */
export function ringsGeometry(): THREE.BufferGeometry {
  return merge(
    RING_GROOVES.map(([lo, hi]) =>
      latheX(
        [
          [lo + 0.0002, RP - 0.0026],
          [hi - 0.0002, RP - 0.0026],
          [hi - 0.0002, RB - 0.00005],
          [lo + 0.0002, RB - 0.00005],
        ],
        56,
      ),
    ),
  ).rotateZ(Math.PI / 2);
}

export function pistonPinGeometry(): THREE.BufferGeometry {
  return placed(sweepPipe([v3(0, 0, -(RB - 0.006)), v3(0, 0, RB - 0.006)], ROD_GEOM.pinR, 0.0062, 1, 20), [0, -COMPRESSION_HEIGHT, 0]);
}

/** The gas between the piston and the head gasket: a unit-height tube up +Y, closed at the piston end only. */
export function sweptGasGeometry(radius: number): THREE.BufferGeometry {
  const seg = 56;
  const pos: number[] = [];
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2;
    const a1 = ((k + 1) / seg) * Math.PI * 2;
    const x0 = radius * Math.cos(a0);
    const z0 = radius * Math.sin(a0);
    const x1 = radius * Math.cos(a1);
    const z1 = radius * Math.sin(a1);
    pos.push(x0, 0, z0, x0, 1, z0, x1, 0, z1, x1, 0, z1, x0, 1, z0, x1, 1, z1);
    pos.push(0, 0, 0, x0, 0, z0, x1, 0, z1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// ───────────────────────────── valves and tappets ─────────────────────────────

/** Poppet valve: face at x = 0, stem toward +X; the rig lays it along its stem. */
export function valveGeometry(v: ValveSpec): THREE.BufferGeometry {
  const r = v.dia / 2;
  const L = VALVE.length;
  const s = VALVE.stemR;
  return latheX(
    [
      [0, 0],
      [0, r - 0.0009],
      [0.0013, r],
      [0.0024, r],
      [0.006, r * 0.58],
      [0.012, s + 0.003],
      [0.022, s],
      [L - 0.006, s],
      [L - 0.0054, s - 0.0007],
      [L - 0.0042, s - 0.0007],
      [L - 0.0036, s],
      [L, s],
      [L, 0],
    ],
    24,
  );
}

/** The guides of all four valves of a cylinder, pressed into the head. */
export function valveGuidesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const v of [INTAKE, EXHAUST]) {
    const d = stemDir(v);
    for (const k of PAIR) {
      const h = valveHead(v, k * v.z);
      parts.push(sweepPipe([h.clone().addScaledVector(d, 0.026), h.clone().addScaledVector(d, VALVE.seat + 0.006)], VALVE.guideR, VALVE.stemR + 0.0002, 1, 14));
    }
  }
  return merge(parts);
}

/** The hardened seat rings of a cylinder, in the chamber roof. */
export function valveSeatsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const v of [INTAKE, EXHAUST]) {
    const r = v.dia / 2;
    for (const k of PAIR) {
      const h = valveHead(v, k * v.z);
      const ring = latheX(
        [
          [-0.0004, r + 0.0002],
          [-0.0004, r + 0.0013],
          [0.0035, r + 0.0013],
          [0.0035, r + 0.0002],
        ],
        32,
      );
      parts.push(ring.rotateZ(Math.atan2(stemDir(v).y, stemDir(v).x)).translate(h.x, h.y, h.z));
    }
  }
  return merge(parts);
}

/** Valve spring from x = 0 to its fitted length; scale X to compress. */
export function valveSpringGeometry(): THREE.BufferGeometry {
  return coilSpring(VALVE.springR - 0.0016, 0.0017, 5.5, VALVE.springLength);
}

/** Spring retainer with its keepers, at x = 0, spring side toward -X. */
export function retainerGeometry(): THREE.BufferGeometry {
  const s = VALVE.stemR;
  return latheX(
    [
      [-0.0018, s],
      [-0.0018, VALVE.springR + 0.0006],
      [0.001, VALVE.springR + 0.0006],
      [0.0035, s + 0.0035],
      [0.0035, s],
    ],
    24,
  );
}

/** Bucket tappet: its top, where the cam presses, at x = 0, and the cup opening toward -X over the spring. */
export function bucketGeometry(): THREE.BufferGeometry {
  const r = BUCKET.r;
  return latheX(
    [
      [0, 0],
      [0, r - 0.0008],
      [-0.0008, r],
      [-BUCKET.h, r],
      [-BUCKET.h, r - 0.0014],
      [-0.0042, r - 0.0014],
      [-0.0042, 0],
    ],
    32,
  );
}

// ───────────────────────────── camshafts ─────────────────────────────

/** Rotation of a camshaft for a crank angle (rad): half speed, the same way round, for they are driven by a chain. */
export function camAngle(crank: number): number {
  return -crank / 2;
}

/** Direction from a camshaft's axis to its tappets, as an angle from +X. */
export function followerAngle(v: ValveSpec): number {
  const d = stemDir(v);
  return Math.atan2(-d.y, -d.x);
}

function lobeGeometry(v: ValveSpec, width: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const n = 96;
  const centre = (v.open + v.close) / 2;
  for (let i = 0; i <= n; i++) {
    // the nose is at angle zero; the camshaft turns at half crank speed
    const a = (i / n) * Math.PI * 2 - Math.PI;
    const cycle = centre + (a / DEG) * 2;
    const r = CAM.baseR + valveLift(v, ((cycle % 720) + 720) % 720);
    if (i === 0) s.moveTo(r * Math.cos(a), r * Math.sin(a));
    else s.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  return extrude(s, width, 0.0006, 4).translate(0, 0, -width / 2);
}

/** Front and rear ends of the camshafts. */
export const CAM_ENDS = { front: 0.212, rear: -0.214 };

/**
 * A camshaft at crank angle zero (and the phaser at rest), on its own axis:
 * eight lobes, each turned so that its nose reaches its tappet when that valve
 * should be fully open. The exhaust camshaft carries at its rear end the
 * square lobe that works the high-pressure fuel pump.
 */
export function camshaftGeometry(v: ValveSpec): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const e = CAM_ENDS;
  parts.push(placed(cylinder(CAM.shaftR, e.front - e.rear, 'z', 24), [0, 0, (e.front + e.rear) / 2]));
  for (const z of [0.182, 0.091, 0, -0.091, -0.182]) parts.push(placed(cylinder(CAM.journalR, CAM.journalW, 'z', 32), [0, 0, z]));
  const centre = (v.open + v.close) / 2;
  for (let i = 0; i < N_CYL; i++) {
    // crank degrees at full lift
    const peak = FIRE_ANGLE[i] + centre;
    const noseAtZero = followerAngle(v) - camAngle(peak * DEG);
    for (const k of PAIR) parts.push(lobeGeometry(v, CAM.lobeW).rotateZ(noseAtZero).translate(0, 0, CYL_Z[i] + k * v.z));
  }
  if (v === EXHAUST) parts.push(pumpLobeGeometry().translate(0, 0, PUMP_LOBE.z));
  return merge(parts);
}

/** The lobe that works the high-pressure pump: four rises a turn, one for each injection. */
export const PUMP_LOBE = { z: -0.208, baseR: 0.0158, rise: 0.0032, width: 0.009 };

export function pumpLobeGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const n = 120;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = PUMP_LOBE.baseR + PUMP_LOBE.rise * 0.5 * (1 + Math.cos(4 * a));
    if (i === 0) s.moveTo(r * Math.cos(a), r * Math.sin(a));
    else s.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  return extrude(s, PUMP_LOBE.width, 0.0005, 4).translate(0, 0, -PUMP_LOBE.width / 2);
}

/** How far the pump's plunger is pushed up by its lobe, for the exhaust camshaft at a rotation (rad). */
export function pumpLift(camRotation: number): number {
  // the plunger stands straight above the camshaft
  const a = Math.PI / 2 - camRotation;
  return PUMP_LOBE.rise * 0.5 * (1 + Math.cos(4 * a));
}

// ───────────────────────────── timing chain ─────────────────────────────

const CHAIN_PITCH = 0.00635;
const CRANK_TEETH = 20;
export const SPROCKET = { crankR: (CHAIN_PITCH * CRANK_TEETH) / (2 * Math.PI), camR: (CHAIN_PITCH * CRANK_TEETH) / Math.PI };

/**
 * The chain's path, wrapped round the crank sprocket and both camshaft
 * sprockets. The chain runs the way the crankshaft turns: clockwise as seen
 * from the front, up the exhaust side, over the camshafts and down the
 * intake side.
 */
export const CHAIN = (() => {
  const circles = [
    { x: 0, y: 0, r: SPROCKET.crankR },
    { x: CAM_AXIS.intake.x, y: CAM_AXIS.intake.y, r: SPROCKET.camR },
    { x: CAM_AXIS.exhaust.x, y: CAM_AXIS.exhaust.y, r: SPROCKET.camR },
  ];
  const ccw = hull(circles, 720);
  // clockwise, starting at the bottom of the crank sprocket
  const cw = ccw.slice().reverse();
  let start = 0;
  for (let i = 1; i < cw.length; i++) if (cw[i][1] < cw[start][1]) start = i;
  const pts = [...cw.slice(start), ...cw.slice(0, start)];
  const cum: number[] = [0];
  for (let i = 1; i <= pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i % pts.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const length = cum[pts.length];
  return { z: 0.2195, width: 0.0075, pts, cum, length, links: Math.round(length / CHAIN_PITCH) };
})();

function hull(circles: { x: number; y: number; r: number }[], perCircle: number): [number, number][] {
  const pts: [number, number][] = [];
  for (const c of circles) for (let i = 0; i < perCircle; i++) pts.push([c.x + c.r * Math.cos((i / perCircle) * Math.PI * 2), c.y + c.r * Math.sin((i / perCircle) * Math.PI * 2)]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (const p of pts.slice().reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** A point on the chain's path, a distance s along it in the direction it runs: x, y and the direction of travel. */
export function chainPoint(s: number, out: { x: number; y: number; a: number }): void {
  const { pts, cum, length } = CHAIN;
  s = ((s % length) + length) % length;
  // binary search for the segment
  let lo = 0;
  let hi = pts.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  const a = pts[lo];
  const b = pts[(lo + 1) % pts.length];
  const seg = cum[lo + 1] - cum[lo];
  const k = seg > 0 ? (s - cum[lo]) / seg : 0;
  out.x = a[0] + k * (b[0] - a[0]);
  out.y = a[1] + k * (b[1] - a[1]);
  out.a = Math.atan2(b[1] - a[1], b[0] - a[0]);
}

/** One link of the chain, lying along +X, centred on the origin. */
export function chainLinkGeometry(): THREE.BufferGeometry {
  const p = CHAIN.length / CHAIN.links;
  const plate = (z: number) => placed(box(p * 1.05, 0.0046, 0.001), [0, 0, z]);
  const pin = (x: number) => placed(cylinder(0.0017, CHAIN.width, 'z', 8), [x, 0, 0]);
  return merge([plate(CHAIN.width / 2 - 0.0005), plate(-CHAIN.width / 2 + 0.0005), pin(-p / 2 + 0.0004), pin(p / 2 - 0.0004)]);
}

function sprocketGeometry(teeth: number, radius: number, bore: number, hubR: number): THREE.BufferGeometry {
  const w = CHAIN.width - 0.003;
  const g = gear(teeth, radius - 0.001, w, bore);
  const hub = latheX(
    [
      [-0.006, bore],
      [0.006, bore],
      [0.006, hubR],
      [-0.006, hubR],
    ],
    28,
  ).rotateY(-Math.PI / 2);
  return merge([g, hub]);
}

export function crankSprocketGeometry(): THREE.BufferGeometry {
  return sprocketGeometry(CRANK_TEETH, SPROCKET.crankR, CRANK.snoutR, CRANK.snoutR + 0.005);
}

/** The exhaust camshaft's sprocket, bolted to the end of the camshaft. */
export function camSprocketGeometry(): THREE.BufferGeometry {
  const s = sprocketGeometry(CRANK_TEETH * 2, SPROCKET.camR, 0.006, 0.02);
  const bolt = placed(cylinder(0.008, 0.008, 'z', 6), [0, 0, 0.009]);
  return merge([s, bolt]);
}

/** The phaser on the intake camshaft: its housing turns with the sprocket, its vanes with the camshaft. */
export const PHASER = { r: 0.033, z0: CHAIN.z + 0.005, z1: CHAIN.z + 0.024, vanes: 4 };

export function phaserHousingGeometry(): THREE.BufferGeometry {
  const p = PHASER;
  const sprocket = sprocketGeometry(CRANK_TEETH * 2, SPROCKET.camR, 0.006, 0.02);
  const drum = sweepPipe([v3(0, 0, p.z0 - CHAIN.z), v3(0, 0, p.z1 - CHAIN.z)], p.r, p.r - 0.004, 1, 40);
  const lid = placed(cylinder(p.r, 0.003, 'z', 40), [0, 0, p.z1 - CHAIN.z - 0.0015]);
  // the lugs between the vanes' chambers
  const lugs: THREE.BufferGeometry[] = [];
  for (let k = 0; k < p.vanes; k++) {
    const a = (k / p.vanes) * Math.PI * 2 + Math.PI / p.vanes;
    lugs.push(placed(box(0.012, 0.01, p.z1 - p.z0 - 0.004), [(p.r - 0.009) * Math.cos(a), (p.r - 0.009) * Math.sin(a), (p.z0 + p.z1) / 2 - CHAIN.z - 0.001], [0, 0, a]));
  }
  return merge([sprocket, drum, lid, ...lugs]);
}

/** The rotor of the phaser with its vanes, keyed to the intake camshaft. */
export function phaserRotorGeometry(): THREE.BufferGeometry {
  const p = PHASER;
  const hub = placed(cylinder(0.014, p.z1 - p.z0 - 0.004, 'z', 28), [0, 0, (p.z0 + p.z1) / 2 - CHAIN.z - 0.001]);
  const vanes: THREE.BufferGeometry[] = [];
  for (let k = 0; k < p.vanes; k++) {
    const a = (k / p.vanes) * Math.PI * 2;
    vanes.push(placed(box(p.r - 0.018, 0.006, p.z1 - p.z0 - 0.005), [((p.r + 0.01) / 2) * Math.cos(a), ((p.r + 0.01) / 2) * Math.sin(a), (p.z0 + p.z1) / 2 - CHAIN.z - 0.001], [0, 0, a]));
  }
  return merge([hub, ...vanes]);
}

/** The tensioner's shoe on the slack side of the chain, and the fixed guide on the tight side. */
export function chainGuidesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    // the straight run on this side: the longest edge of the path there
    const pts = CHAIN.pts;
    let a = pts[0];
    let b = pts[1];
    let best = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (Math.sign(p[0] + q[0]) === s && len > best) {
        best = len;
        a = p;
        b = q;
      }
    }
    // shortened to stay clear of the sprockets
    const trim = 0.03 / best;
    a = [a[0] + (b[0] - a[0]) * trim, a[1] + (b[1] - a[1]) * trim];
    b = [b[0] - (b[0] - a[0]) * trim, b[1] - (b[1] - a[1]) * trim];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    let nx = -dy / len;
    let ny = dx / len;
    if (Math.sign(nx) !== s) {
      nx = -nx;
      ny = -ny;
    }
    const off = 0.0064;
    parts.push(placed(box(len, 0.007, CHAIN.width + 0.004), [(a[0] + b[0]) / 2 + nx * off, (a[1] + b[1]) / 2 + ny * off, CHAIN.z], [0, 0, Math.atan2(dy, dx)]));
    if (s < 0) {
      // the hydraulic tensioner that presses on the shoe, from the block
      const m = [(a[0] + b[0]) / 2 + nx * 0.02, (a[1] + b[1]) / 2 + ny * 0.02];
      parts.push(placed(cylinder(0.008, 0.026, 'x', 12), [m[0] - 0.006, m[1], CHAIN.z], [0, 0, Math.atan2(ny, nx)]));
    }
  }
  return merge(parts);
}

// ───────────────────────────── both ends of the crankshaft ─────────────────────────────

export const PULLEY = { z: 0.264, r: 0.072, w: 0.022 };

/** Torsional damper and belt pulley on the nose of the crankshaft. */
export function damperGeometry(): THREE.BufferGeometry {
  const z0 = PULLEY.z - PULLEY.w / 2;
  const z1 = PULLEY.z + PULLEY.w / 2;
  const r = PULLEY.r;
  const p: [number, number][] = [
    [z0 - 0.02, CRANK.snoutR],
    [z0 - 0.02, 0.03],
    [z0, 0.03],
    [z0, r],
  ];
  const ribs = 6;
  for (let i = 0; i < ribs; i++) {
    const a = z0 + (PULLEY.w * i) / ribs;
    const b = z0 + (PULLEY.w * (i + 1)) / ribs;
    p.push([a + 0.0008, r], [(a + b) / 2, r - 0.0024], [b - 0.0008, r]);
  }
  p.push([z1, r], [z1, r - 0.011], [z1 - 0.005, r - 0.015], [z1 - 0.005, 0.026], [z1 + 0.007, 0.026], [z1 + 0.007, CRANK.snoutR]);
  return latheX(p, 64).rotateY(-Math.PI / 2);
}

export const FLYWHEEL = { z: -0.231, r: 0.142, teeth: 128, t: 0.012 };

/** Flywheel with the starter ring gear round its rim and the face the clutch disc is pressed against. */
export function flywheelGeometry(): THREE.BufferGeometry {
  const f = FLYWHEEL;
  const ring = gear(f.teeth, f.r, f.t, f.r - 0.011);
  const disc = new THREE.Shape();
  disc.absarc(0, 0, f.r - 0.01, 0, Math.PI * 2, false);
  disc.holes.push(circleHole(0, 0, 0.018));
  const plate = extrude(disc, 0.018, 0, 40).translate(0, 0, -0.009);
  const bolts = [0, 1, 2, 3, 4, 5].map((k) => {
    const a = (k / 6) * Math.PI * 2;
    return placed(cylinder(0.0055, 0.006, 'z', 6), [0.03 * Math.cos(a), 0.03 * Math.sin(a), 0.011]);
  });
  return merge([ring, plate, ...bolts]);
}

/** The clutch: a cover bolted to the flywheel, with the pressure plate and the diaphragm spring inside it. */
export const CLUTCH = { discZ: FLYWHEEL.z - 0.013, discR: 0.112, coverZ0: FLYWHEEL.z - 0.009, coverZ1: FLYWHEEL.z - 0.05, coverR: 0.125, releaseZ: FLYWHEEL.z - 0.062, releaseTravel: 0.008 };

/** The clutch cover with its pressure plate and diaphragm spring: these turn with the flywheel. */
export function clutchCoverGeometry(): THREE.BufferGeometry {
  const c = CLUTCH;
  const cover = latheX(
    [
      [c.coverZ0, c.coverR],
      [c.coverZ0, c.coverR + 0.008],
      [c.coverZ0 - 0.004, c.coverR + 0.008],
      [c.coverZ0 - 0.004, c.coverR + 0.002],
      [c.coverZ1 + 0.004, c.coverR - 0.006],
      [c.coverZ1 + 0.004, 0.07],
      [c.coverZ1, 0.07],
      [c.coverZ1, c.coverR - 0.002],
    ],
    56,
  ).rotateY(-Math.PI / 2);
  // the pressure plate, which squeezes the disc against the flywheel
  const plate = latheX(
    [
      [c.discZ - 0.0045, 0.075],
      [c.discZ - 0.0045, c.discR],
      [c.discZ - 0.016, c.discR],
      [c.discZ - 0.016, 0.075],
    ],
    56,
  ).rotateY(-Math.PI / 2);
  // the fingers of the diaphragm spring, reaching in to the release bearing
  const fingers: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 18; k++) {
    const a = (k / 18) * Math.PI * 2;
    fingers.push(placed(box(0.05, 0.007, 0.0016), [0.05 * Math.cos(a), 0.05 * Math.sin(a), c.coverZ1 + 0.002], [0, 0, a]));
  }
  return merge([cover, plate, ...fingers]);
}

/** The clutch disc: friction linings on a hub with its torsion springs. It turns with the shaft behind it. */
export function clutchDiscGeometry(): THREE.BufferGeometry {
  const c = CLUTCH;
  const lining = latheX(
    [
      [c.discZ + 0.004, 0.076],
      [c.discZ + 0.004, c.discR - 0.002],
      [c.discZ - 0.004, c.discR - 0.002],
      [c.discZ - 0.004, 0.076],
    ],
    56,
  ).rotateY(-Math.PI / 2);
  const hub = latheX(
    [
      [c.discZ + 0.008, 0.012],
      [c.discZ + 0.008, 0.06],
      [c.discZ - 0.008, 0.06],
      [c.discZ - 0.008, 0.012],
    ],
    36,
  ).rotateY(-Math.PI / 2);
  const springs: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    springs.push(placed(cylinder(0.0055, 0.022, 'x', 10), [0.045 * Math.cos(a), 0.045 * Math.sin(a), c.discZ], [0, 0, a + Math.PI / 2]));
  }
  return merge([lining, hub, ...springs]);
}

/** The release bearing, which the pedal pushes forward against the diaphragm's fingers. */
export function releaseBearingGeometry(): THREE.BufferGeometry {
  return latheX(
    [
      [-0.008, 0.02],
      [0.008, 0.02],
      [0.008, 0.032],
      [-0.008, 0.036],
    ],
    32,
  ).rotateY(-Math.PI / 2);
}

/** Position of the pin a cylinder's rod runs on: its angle from +X, for a crank angle in rad. */
export function pinAngle(cyl: number, crank: number): number {
  return PIN_PHASE[cyl] - crank;
}

export { BUCKET };
