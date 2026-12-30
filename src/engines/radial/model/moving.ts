import * as THREE from 'three';
import { box, cylinder, extrude, gear, latheX, merge, placed, subtract, union, v3 } from '../../../core/geom';
import { COMPRESSION_HEIGHT, CRANK_R, EXHAUST, INTAKE, KNUCKLE_R, LINK_ROD, MASTER_ROD, N_CYL, type ValveSpec, valveLift } from '../params';
import { CAM, CAM_DRIVE, RB, TAPPET_ANGLE } from './layout';

/**
 * The parts that move: the crankshaft, the master rod with its eight link
 * rods, the pistons, and the cam ring with its reduction gear.
 */

// ───────────────────────────── crankshaft ─────────────────────────────

export const CRANK = {
  pinR: 0.0345,
  pinZ: 0.042,
  cheekZ: 0.026,
  journalR: 0.047,
  frontJournal: [0.068, 0.112] as [number, number],
  rearJournal: [-0.112, -0.068] as [number, number],
  /** the propeller shaft, forward through the nose */
  shaftR: 0.042,
  shaftEnd: 0.43,
  /** the tail, back to the blower and accessory drives */
  tailEnd: -0.3,
  tailR: 0.03,
  counterweightR: 0.142,
};

function cheekShape(): THREE.Shape {
  // round the axis and the pin, with the counterweight hanging opposite the pin
  const s = new THREE.Shape();
  const rp = 0.05;
  const ra = 0.062;
  const R = CRANK.counterweightR;
  const half = 62 * (Math.PI / 180);
  // the pin is at +Y; the counterweight spans the -Y side
  s.moveTo(-rp, CRANK_R);
  s.absarc(0, CRANK_R, rp, Math.PI, 0, true);
  s.lineTo(ra, 0);
  // down to the counterweight's edge
  s.lineTo(R * Math.sin(half) * 0.92, -R * Math.cos(half) * 0.9);
  s.absarc(0, 0, R, -Math.PI / 2 + half, -Math.PI / 2 - half, true);
  s.lineTo(-ra, 0);
  s.lineTo(-rp, CRANK_R);
  return s;
}

/** The crankshaft, single throw, pin at +Y in its own frame. */
export function crankshaftGeometry(): THREE.BufferGeometry {
  const c = CRANK;
  const cheek = extrude(cheekShape(), c.cheekZ, 0.002, 32);
  const front = cheek.clone().translate(0, 0, c.pinZ);
  const rear = cheek.clone().translate(0, 0, -c.pinZ - c.cheekZ);
  const pin = placed(cylinder(c.pinR, 2 * c.pinZ + 0.004, 'z', 40), [0, CRANK_R, 0]);
  // journals and the shafts beyond, as one turned profile along Z
  const shaft = latheX(
    [
      [c.pinZ + c.cheekZ - 0.002, 0],
      [c.pinZ + c.cheekZ - 0.002, c.journalR + 0.006],
      [c.frontJournal[0], c.journalR + 0.006],
      [c.frontJournal[0], c.journalR],
      [c.frontJournal[1] + 0.02, c.journalR],
      [c.frontJournal[1] + 0.024, c.shaftR + 0.003],
      [0.3, c.shaftR + 0.003],
      [0.305, c.shaftR],
      [c.shaftEnd - 0.004, c.shaftR],
      [c.shaftEnd, c.shaftR - 0.004],
      [c.shaftEnd, 0],
    ],
    40,
  ).rotateY(-Math.PI / 2);
  const tail = latheX(
    [
      [-(c.pinZ + c.cheekZ) + 0.002, 0],
      [-(c.pinZ + c.cheekZ) + 0.002, c.journalR + 0.006],
      [c.rearJournal[1], c.journalR + 0.006],
      [c.rearJournal[1], c.journalR],
      [c.rearJournal[0], c.journalR],
      [c.rearJournal[0] - 0.006, c.tailR + 0.006],
      [c.tailEnd + 0.004, c.tailR],
      [c.tailEnd, c.tailR - 0.004],
      [c.tailEnd, 0],
    ],
    32,
  ).rotateY(-Math.PI / 2);
  return union(merge([front, rear]), pin, shaft, tail);
}

/** Front and rear main bearings: roller races in the crankcase. */
export function mainBearingsGeometry(): THREE.BufferGeometry {
  const ring = (z0: number, z1: number) =>
    latheX(
      [
        [z0, CRANK.journalR + 0.0002],
        [z1, CRANK.journalR + 0.0002],
        [z1, CRANK.journalR + 0.017],
        [z0, CRANK.journalR + 0.017],
      ],
      40,
    ).rotateY(-Math.PI / 2);
  return merge([ring(CRANK.frontJournal[0] + 0.006, CRANK.frontJournal[1] - 0.004), ring(CRANK.rearJournal[0] + 0.004, CRANK.rearJournal[1] - 0.006)]);
}

// ───────────────────────────── master and link rods ─────────────────────────────

export const MASTER = {
  boreR: CRANK.pinR + 0.0006,
  /** narrow enough for the link rods' eyes to clear it */
  hubR: 0.0442,
  hubZ: 0.04,
  flangeR: 0.083,
  flangeZ0: 0.0142,
  flangeZ1: 0.0262,
  knucklePinR: 0.0092,
  smallEndR: 0.03,
  smallEndZ: 0.021,
};

/** Outline of a rod's shank in its plane, from x0 to x1, tapering from w0 to w1 (full widths). */
function shankShape(x0: number, x1: number, w0: number, w1: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(x0, -w0 / 2);
  s.lineTo(x1, -w1 / 2);
  s.lineTo(x1, w1 / 2);
  s.lineTo(x0, w0 / 2);
  s.closePath();
  return s;
}

/** An I-section shank: the outline extruded to the full thickness, its two faces pocketed to leave a web. */
function shank(x0: number, x1: number, w0: number, w1: number, t: number, web: number): THREE.BufferGeometry {
  const full = extrude(shankShape(x0, x1, w0, w1), t, 0.0015, 4).translate(0, 0, -t / 2);
  const inset = 0.0055;
  const pocket = (sign: number) => extrude(shankShape(x0 + 0.012, x1 - 0.012, w0 - 2 * inset, w1 - 2 * inset), t, 0, 4).translate(0, 0, sign > 0 ? web / 2 : -t - web / 2);
  return subtract(full, pocket(1), pocket(-1));
}

/**
 * The master rod, in its own frame: big end on the origin, the rod along +X
 * to the piston pin at x = MASTER_ROD. Two flanges round the big end carry
 * the eight knuckle pins the link rods hang on.
 */
export function masterRodGeometry(): THREE.BufferGeometry {
  const m = MASTER;
  const hub = latheX(
    [
      [-m.hubZ, m.boreR],
      [m.hubZ, m.boreR],
      [m.hubZ, m.hubR],
      [-m.hubZ, m.hubR],
    ],
    48,
  ).rotateY(-Math.PI / 2);
  const flange = (z0: number, z1: number) => {
    const s = new THREE.Shape();
    s.absarc(0, 0, m.flangeR, 0, Math.PI * 2, false);
    const h = new THREE.Path();
    h.absarc(0, 0, m.boreR, 0, Math.PI * 2, true);
    s.holes.push(h);
    return extrude(s, z1 - z0, 0.0012, 48).translate(0, 0, z0);
  };
  // the shank starts clear of the link rods' eyes, which ride between the flanges
  const shaft = shank(0.066, MASTER_ROD - m.smallEndR + 0.004, 0.05, 0.03, 0.04, 0.011);
  const small = latheX(
    [
      [-m.smallEndZ, 0.0178],
      [m.smallEndZ, 0.0178],
      [m.smallEndZ, m.smallEndR],
      [-m.smallEndZ, m.smallEndR],
    ],
    32,
  )
    .rotateY(-Math.PI / 2)
    .translate(MASTER_ROD, 0, 0);
  return union(hub, flange(m.flangeZ0, m.flangeZ1), flange(-m.flangeZ1, -m.flangeZ0), shaft, small);
}

/** The eight knuckle pins, in the master rod's frame. */
export function knucklePinsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 1; k < N_CYL; k++) {
    const a = (k * 2 * Math.PI) / N_CYL;
    parts.push(placed(cylinder(MASTER.knucklePinR, 2 * MASTER.flangeZ1 + 0.004, 'z', 16), [KNUCKLE_R * Math.cos(a), KNUCKLE_R * Math.sin(a), 0]));
  }
  return merge(parts);
}

/** A link rod: eye on its knuckle pin at the origin, along +X to the piston pin at x = LINK_ROD. */
export function linkRodGeometry(): THREE.BufferGeometry {
  const big = latheX(
    [
      [-0.0128, MASTER.knucklePinR + 0.0004],
      [0.0128, MASTER.knucklePinR + 0.0004],
      [0.0128, 0.0175],
      [-0.0128, 0.0175],
    ],
    28,
  ).rotateY(-Math.PI / 2);
  const shaft = shank(0.012, LINK_ROD - 0.022, 0.026, 0.024, 0.026, 0.008);
  const small = latheX(
    [
      [-0.019, 0.0178],
      [0.019, 0.0178],
      [0.019, 0.0265],
      [-0.019, 0.0265],
    ],
    28,
  )
    .rotateY(-Math.PI / 2)
    .translate(LINK_ROD, 0, 0);
  return union(big, shaft, small);
}

// ───────────────────────────── pistons ─────────────────────────────

export const PISTON = {
  top: COMPRESSION_HEIGHT,
  bottom: -0.028,
  pinR: 0.0172,
  grooves: [0.05, 0.043, 0.036, -0.02],
};

/** A piston on its own pin, the pin on the origin and the crown at +X. */
export function pistonGeometry(): THREE.BufferGeometry {
  const r = RB - 0.0003;
  const body = latheX(
    [
      [PISTON.top - 0.014, 0],
      [PISTON.top - 0.014, r - 0.009],
      [PISTON.bottom + 0.004, r - 0.0055],
      [PISTON.bottom, r - 0.0055],
      [PISTON.bottom, r - 0.0002],
      [PISTON.top - 0.004, r],
      [PISTON.top - 0.0015, r - 0.0012],
      [PISTON.top, r - 0.004],
      [PISTON.top, 0],
    ],
    56,
  );
  // pin bosses across the inside, and the bore for the pin
  const bosses = placed(cylinder(0.026, 2 * (r - 0.006), 'z', 24), [0, 0, 0]);
  // the rod's small end swings between the bosses
  const withBosses = union(body, subtract(bosses, placed(box(0.09, 0.08, 0.043), [-0.005, 0, 0])));
  return subtract(withBosses, cylinder(PISTON.pinR + 0.0003, 2 * r + 0.01, 'z', 24));
}

export function pistonRingsGeometry(): THREE.BufferGeometry {
  const r = RB - 0.0003;
  return merge(
    PISTON.grooves.map((x) =>
      latheX(
        [
          [x - 0.0012, r - 0.004],
          [x + 0.0012, r - 0.004],
          [x + 0.0012, r + 0.00025],
          [x - 0.0012, r + 0.00025],
        ],
        56,
      ),
    ),
  );
}

export function pistonPinGeometry(): THREE.BufferGeometry {
  return latheX(
    [
      [-RB + 0.003, 0.011],
      [RB - 0.003, 0.011],
      [RB - 0.003, PISTON.pinR],
      [-RB + 0.003, PISTON.pinR],
    ],
    24,
  ).rotateY(-Math.PI / 2);
}

/** The charge the piston sweeps: a unit-length cylinder along +X, scaled to the gap between crown and deck. */
export function sweptGasGeometry(r: number): THREE.BufferGeometry {
  return latheX(
    [
      [0, 0],
      [0, r],
      [1, r],
      [1, 0],
    ],
    40,
  );
}

// ───────────────────────────── cam ring ─────────────────────────────

/** Radius of a cam track at ring angle psi (rad, about +Z from +Y, in the ring's frame). */
export function camRadius(v: ValveSpec, kind: 'intake' | 'exhaust', psi: number): number {
  const period = Math.PI / 2;
  let u = (psi - TAPPET_ANGLE[kind]) % period;
  if (u < 0) u += period;
  // a quarter of the ring passes under a tappet in two turns of the crank
  const cycle = (u / period) * 720;
  return CAM.baseR + valveLift(v, cycle) / CAM.ratio;
}

/** The cam ring: two tracks of four lobes, the web, and the internal teeth the reduction gear drives. */
export function camRingGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const track = (v: ValveSpec, kind: 'intake' | 'exhaust', zc: number) => {
    const s = new THREE.Shape();
    const n = 720;
    for (let i = 0; i < n; i++) {
      const psi = (i / n) * Math.PI * 2;
      const r = camRadius(v, kind, psi);
      const x = -r * Math.sin(psi);
      const y = r * Math.cos(psi);
      if (i === 0) s.moveTo(x, y);
      else s.lineTo(x, y);
    }
    s.closePath();
    const h = new THREE.Path();
    h.absarc(0, 0, CAM.baseR - 0.008, 0, Math.PI * 2, true);
    s.holes.push(h);
    parts.push(extrude(s, CAM.trackW, 0, 40).translate(0, 0, zc - CAM.trackW / 2));
  };
  track(INTAKE, 'intake', CAM.zIntake);
  track(EXHAUST, 'exhaust', CAM.zExhaust);
  // the web joining the tracks to the toothed rim
  const d = CAM_DRIVE;
  const rRing = (d.module * d.ringTeeth) / 2;
  const rWeb = rRing + d.module * 1.3;
  // it ends a hair behind the front of the exhaust track and a hair inside both tracks: level faces flicker
  const webFront = CAM.zExhaust + CAM.trackW / 2 - 0.0002;
  const webR = CAM.baseR - 0.008 + 0.0002;
  const web = latheX(
    [
      [CAM.teethZ1, rWeb],
      [webFront, rWeb],
      [webFront, webR],
      [CAM.teethZ1, webR],
    ],
    80,
  ).rotateY(-Math.PI / 2);
  parts.push(web);
  parts.push(
    internalGear(d.ringTeeth, rRing, CAM.teethZ1 - CAM.teethZ0, rWeb + 0.006)
      .rotateZ(ringToothPhase())
      .translate(0, 0, (CAM.teethZ0 + CAM.teethZ1) / 2),
  );
  return merge(parts);
}

/**
 * Direction from the crank axis to the reduction gear's stud, as a standard
 * angle (from +X, about +Z), the way `meshAngle` takes it.
 */
export function reductionGearDir(): number {
  return CAM_DRIVE.angle + Math.PI / 2;
}

/**
 * Turn of the ring's teeth within the ring, so that they mesh with the
 * reduction pinion while the lobes keep the valve timing. The pinion turns
 * with the reduction gear at meshAngle(theta, 40, 32, phi); a pinion tooth
 * and a space of the ring meet on the line of centres, which fixes the
 * ring's teeth at that angle over ten plus a constant, against the lobes'
 * -theta / 8.
 */
function ringToothPhase(): number {
  const d = CAM_DRIVE;
  const phi = reductionGearDir();
  const k = d.crankTeeth / d.gearTeeth;
  const r = d.pinionTeeth / d.ringTeeth;
  // the gear's angle less its share of theta, from meshAngle
  const gear0 = k * phi + phi + Math.PI + Math.PI / d.gearTeeth;
  // a pinion tooth on the line of centres needs a space of the ring there
  return r * gear0 + phi * (1 - r);
}

/** A ring gear with teeth on the inside. */
function internalGear(teeth: number, pitchR: number, width: number, outerR: number): THREE.BufferGeometry {
  const m = (2 * pitchR) / teeth;
  const rTip = pitchR - m * 0.9;
  const rRoot = pitchR + m * 1.1;
  const s = new THREE.Shape();
  s.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  const step = (Math.PI * 2) / teeth;
  const pts: [number, number][] = [];
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    // a tooth space centred on a: wide at the root, narrow toward the tip
    pts.push([rTip, a - step * 0.3], [rRoot, a - step * 0.13], [rRoot, a + step * 0.13], [rTip, a + step * 0.3]);
  }
  for (let k = 0; k < pts.length; k++) {
    const [r, a] = pts[k];
    if (k === 0) hole.moveTo(r * Math.cos(a), r * Math.sin(a));
    else hole.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  hole.closePath();
  s.holes.push(hole);
  return extrude(s, width, 0, 6).translate(0, 0, -width / 2);
}

/** Gear on the crankshaft that drives the cam. */
export function crankGearGeometry(): THREE.BufferGeometry {
  const d = CAM_DRIVE;
  // cut on a collar of the crankshaft just ahead of the front main bearing
  return gear(d.crankTeeth, (d.module * d.crankTeeth) / 2, 0.01, CRANK.journalR + 0.0001).translate(0, 0, d.crankZ);
}

/** The compound reduction gear: a large gear meshing with the crank's, and a pinion driving the ring. Its own axis at the origin. */
export function reductionGearGeometry(): THREE.BufferGeometry {
  const d = CAM_DRIVE;
  return merge([
    gear(d.gearTeeth, (d.module * d.gearTeeth) / 2, 0.01, 0.007).translate(0, 0, d.crankZ),
    gear(d.pinionTeeth, (d.module * d.pinionTeeth) / 2, 0.012, 0.004).translate(0, 0, d.pinionZ),
    cylinder(0.0075, d.pinionZ - d.crankZ, 'z', 12).translate(0, 0, (d.crankZ + d.pinionZ) / 2),
  ]);
}

/** Centre of the reduction gear's stud. */
export function reductionGearCentre(): THREE.Vector3 {
  const d = CAM_DRIVE;
  const r = (d.module * (d.crankTeeth + d.gearTeeth)) / 2;
  return v3(-r * Math.sin(d.angle), r * Math.cos(d.angle), 0);
}

export { CRANK_R, KNUCKLE_R };
