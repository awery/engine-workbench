import * as THREE from 'three';
import { box, circleHole, cylinder, extrude, gear, merge, signedVolume } from '../../../core/geom';
import { CRANK_R, CYL_Z, EXHAUST, FIRE_ANGLE, N_CYL, PROP_PITCH, ROD, exhaustLift, fuelCamLift } from '../params';
import { latheY, latheZ } from './engine';
import * as L from './layout';

/**
 * The parts that move: crankshaft and shafting, connecting rods, crossheads,
 * piston rods and pistons, the exhaust valves, the camshaft with its chain,
 * and the propeller. True metres.
 */

const Z = L.Z;

function webShape(): THREE.Shape {
  const W = L.WEB;
  // two circles and the tangents between them
  const a = Math.acos((W.rMain - W.rPin) / CRANK_R);
  const s = new THREE.Shape();
  s.absarc(0, 0, W.rMain, a, 2 * Math.PI - a, false);
  s.absarc(CRANK_R, 0, W.rPin, -a, a, false);
  s.closePath();
  return s;
}

/** The crankshaft: six cranks at 60 degrees, each built up from a pin shrunk into two webs. */
export function crankshaftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const gap = 0.88 - L.PIN.length - 2 * L.WEB.thick;
  for (const z of L.MAIN_Z) parts.push(cylinder(L.MAIN.r, gap + 0.002, 'z', 44).translate(0, 0, z));
  const web = extrude(webShape(), L.WEB.thick, 0.006, 28).translate(0, 0, -L.WEB.thick / 2);
  for (let i = 0; i < N_CYL; i++) {
    const a = L.pinPhase(i);
    const z = CYL_Z[i];
    parts.push(cylinder(L.PIN.r, L.PIN.length + 0.002, 'z', 40).translate(CRANK_R * Math.cos(a), CRANK_R * Math.sin(a), z));
    for (const s of [-1, 1]) parts.push(web.clone().rotateZ(a).translate(0, 0, z + s * (L.PIN.length / 2 + L.WEB.thick / 2)));
  }
  const fore = L.MAIN_Z[0] + gap / 2;
  parts.push(cylinder(0.22, 0.1, 'z', 28).translate(0, 0, fore + 0.05));
  // the aft end carries the wheel of the chain drive, as far as the back of the chain case
  const aft = L.MAIN_Z[L.MAIN_Z.length - 1] - gap / 2;
  const end = Z.caseAft + 0.0006;
  parts.push(cylinder(L.MAIN.r, aft - end, 'z', 44).translate(0, 0, (aft + end) / 2));
  return merge(parts);
}

/** Aft of the last crank: the wheel of the chain drive, the thrust shaft with its collar, and the turning wheel. */
export function thrustShaftGeometry(): { shaft: THREE.BufferGeometry; chainWheel: THREE.BufferGeometry; turningWheel: THREE.BufferGeometry } {
  const z0 = Z.caseAft - 0.0003;
  const z1 = Z.wheel - L.WHEEL.width / 2 - 0.1;
  const shaft = latheZ([
    [z1, 0],
    [z1, L.SHAFT.flangeR],
    [z1 + 0.08, L.SHAFT.flangeR],
    [z1 + 0.08, L.MAIN.r],
    [Z.thrust - L.THRUST.collar / 2, L.MAIN.r],
    [Z.thrust - L.THRUST.collar / 2, L.THRUST.collarR],
    [Z.thrust + L.THRUST.collar / 2, L.THRUST.collarR],
    [Z.thrust + L.THRUST.collar / 2, L.MAIN.r],
    [z0, L.MAIN.r],
    [z0, 0],
  ]);
  const chainWheel = gear(L.CHAIN.teeth, L.CHAIN.r - 0.03, 0.1, L.MAIN.r - 0.02).translate(0, 0, Z.chain);
  const turningWheel = gear(L.WHEEL.teeth, L.WHEEL.r, L.WHEEL.width, L.MAIN.r - 0.02).translate(0, 0, Z.wheel);
  return { shaft, chainWheel, turningWheel };
}

/** The shaft from the engine to the propeller: on a ship it is many times this long. */
export function propellerShaftGeometry(): THREE.BufferGeometry {
  const z1 = Z.wheel - L.WHEEL.width / 2 - 0.1003;
  const z0 = Z.prop + L.PROP.hubHalf - 0.02;
  return latheZ(
    [
      [z0, 0],
      [z0, L.SHAFT.r],
      [z1 - 0.08, L.SHAFT.r],
      [z1 - 0.08, L.SHAFT.flangeR],
      [z1, L.SHAFT.flangeR],
      [z1, 0],
    ],
    32,
  );
}

/** One blade: a slice of a screw surface, thick at the root and fine at the tip. Its root is on the +X side of the axis. */
function bladeGeometry(): THREE.BufferGeometry {
  const P = L.PROP;
  const r0 = P.hubR * 0.86;
  const pitch = 2 * Math.PI * 0.7 * P.r * Math.tan(PROP_PITCH);
  const K = 16;
  const M = 9;
  const n = 2 * M;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k <= K; k++) {
    const t = k / K;
    const r = r0 + (P.r - r0) * t;
    const chord = 1.75 * Math.sqrt(Math.max(0.02, Math.sin(Math.PI * (0.12 + 0.86 * t))));
    const thick = 0.17 * (1 - t) + 0.02;
    const phi = Math.atan(pitch / (2 * Math.PI * r));
    const skew = -0.22 * t * t;
    for (let j = 0; j < n; j++) {
      const upper = j < M;
      const s = upper ? -0.5 + j / M : 0.5 - (j - M) / M;
      const h = (upper ? 0.5 : -0.5) * thick * Math.sqrt(Math.max(0, 1 - 4 * s * s));
      const along = (s + skew) * chord;
      const th = (along * Math.cos(phi) - h * Math.sin(phi)) / r;
      pos.push(r * Math.cos(th), r * Math.sin(th), along * Math.sin(phi) + h * Math.cos(phi));
    }
  }
  for (let k = 0; k < K; k++) {
    for (let j = 0; j < n; j++) {
      const a = k * n + j;
      const b = k * n + ((j + 1) % n);
      const c = (k + 1) * n + j;
      const d = (k + 1) * n + ((j + 1) % n);
      idx.push(a, b, d, a, d, c);
    }
  }
  // close the root and the tip
  for (const [k, flip] of [
    [0, true],
    [K, false],
  ] as [number, boolean][]) {
    const base = pos.length / 3;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let j = 0; j < n; j++) {
      cx += pos[(k * n + j) * 3] / n;
      cy += pos[(k * n + j) * 3 + 1] / n;
      cz += pos[(k * n + j) * 3 + 2] / n;
    }
    pos.push(cx, cy, cz);
    for (let j = 0; j < n; j++) {
      const a = k * n + j;
      const b = k * n + ((j + 1) % n);
      if (flip) idx.push(base, b, a);
      else idx.push(base, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  if (signedVolume(g) < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
    g.setIndex(idx);
  }
  g.computeVertexNormals();
  return g;
}

/** The propeller: four fixed blades. Ahead, it screws itself forward through the water. */
export function propellerGeometry(): { hub: THREE.BufferGeometry; blades: THREE.BufferGeometry } {
  const P = L.PROP;
  const hub = latheZ(
    [
      [-P.hubHalf - 0.55, 0],
      [-P.hubHalf - 0.5, 0.14],
      [-P.hubHalf - 0.2, 0.36],
      [-P.hubHalf, P.hubR * 0.92],
      [0, P.hubR],
      [P.hubHalf, P.hubR * 0.9],
      [P.hubHalf, 0],
    ],
    40,
  );
  const blade = bladeGeometry();
  const blades: THREE.BufferGeometry[] = [];
  for (let k = 0; k < P.blades; k++) blades.push(blade.clone().rotateZ((k / P.blades) * Math.PI * 2));
  const at = (g: THREE.BufferGeometry) => g.translate(0, 0, Z.prop);
  return { hub: at(hub), blades: at(merge(blades)) };
}

/** A connecting rod, lying along +X from the crank pin to the crosshead pin: forked at the top to straddle the crosshead. */
export function rodGeometry(): THREE.BufferGeometry {
  const B = L.BIG_END;
  const C = L.CROSSHEAD;
  const big = new THREE.Shape();
  big.absarc(0, 0, B.r, 0, Math.PI * 2, false);
  big.holes.push(circleHole(0, 0, L.PIN.r + 0.0005));
  const parts = [extrude(big, B.width, 0.006, 40).translate(0, 0, -B.width / 2)];
  const x0 = B.r - 0.03;
  const x1 = ROD - 0.5;
  parts.push(cylinder(0.15, x1 - x0, 'x', 28, 0.12).translate((x0 + x1) / 2, 0, 0));
  parts.push(box(0.2, 0.42, 2 * C.eyeZ1).translate(ROD - 0.41, 0, 0));
  // the two cheeks of the fork, each with an eye for the crosshead pin
  const beta = Math.asin(0.2 / C.eyeR);
  const cheek = new THREE.Shape();
  cheek.moveTo(ROD - 0.5, -0.2);
  cheek.lineTo(ROD - C.eyeR * Math.cos(beta), -0.2);
  cheek.absarc(ROD, 0, C.eyeR, -(Math.PI - beta), Math.PI - beta, false);
  cheek.lineTo(ROD - 0.5, 0.2);
  cheek.closePath();
  cheek.holes.push(circleHole(ROD, 0, C.pinR + 0.0005));
  const plate = extrude(cheek, C.eyeZ1 - C.eyeZ0, 0.004, 32);
  parts.push(plate.clone().translate(0, 0, C.eyeZ0), plate.clone().translate(0, 0, -C.eyeZ1));
  return merge(parts);
}

/**
 * What goes straight up and down: piston, piston rod and crosshead, bolted
 * into one piece. The origin is the top of the piston crown.
 */
export function runnerGeometry(): { piston: THREE.BufferGeometry; rings: THREE.BufferGeometry; rod: THREE.BufferGeometry; crosshead: THREE.BufferGeometry; shoes: THREE.BufferGeometry } {
  const P = L.PISTON;
  const C = L.CROSSHEAD;
  const r = L.RB - 0.0006;
  const piston = latheY(
    [
      [-P.dish, 0],
      [-P.dish, 0.12],
      [0, 0.21],
      [0, r],
      [-P.height, r],
      [-P.height, 0],
    ],
    64,
  );
  const ring = (y: number) =>
    latheY(
      [
        [y - 0.012, r - 0.006],
        [y - 0.012, L.RB - 0.0003],
        [y + 0.012, L.RB - 0.0003],
        [y + 0.012, r - 0.006],
      ],
      64,
    );
  const rings = merge([-0.07, -0.13, -0.19, -0.25].map(ring));
  const pin = -L.PISTON_ROD;
  const top = pin + C.foot;
  const rod = latheY(
    [
      [top, 0],
      [top, P.rodR],
      [-P.height - 0.06, P.rodR],
      [-P.height - 0.06, P.flangeR],
      [-P.height - 0.0003, P.flangeR],
      [-P.height - 0.0003, 0],
    ],
    32,
  );
  const crosshead = merge([
    cylinder(C.pinR, 2 * C.pinHalf, 'z', 36).translate(0, pin, 0),
    box(2 * C.blockX, C.blockTop + C.pinR, 2 * C.blockZ).translate(0, pin + (C.blockTop - C.pinR) / 2, 0),
    cylinder(0.2, C.foot - C.blockTop - 0.0003, 'y', 28).translate(0, pin + (C.foot + C.blockTop) / 2, 0),
  ]);
  const shoe = box(2 * C.shoeX, 2 * C.shoeHalf, C.shoeZ1 - C.shoeZ0);
  const shoes = merge([-1, 1].map((s) => shoe.clone().translate(0, pin, (s * (C.shoeZ0 + C.shoeZ1)) / 2)));
  return { piston, rings, rod, crosshead, shoes };
}

/** The exhaust valve: head, long spindle, and on it the piston of the air spring. Origin: the underside of the head. */
export function exhaustValveGeometry(): THREE.BufferGeometry {
  const V = L.VALVE;
  return latheY(
    [
      [0, 0],
      [0, 0.12],
      [0.02, V.discR],
      [0.045, V.discR],
      [0.11, 0.05],
      [0.2, V.stemR],
      [V.pistonY, V.stemR],
      [V.pistonY, L.ACTUATOR.boreR - 0.0015],
      [V.pistonY + 0.04, L.ACTUATOR.boreR - 0.0015],
      [V.pistonY + 0.04, V.stemR],
      [V.top, V.stemR],
      [V.top, L.ACTUATOR.oilBore - 0.0005],
      [V.ram, L.ACTUATOR.oilBore - 0.0005],
      [V.ram, 0],
    ],
    36,
  );
}

const wrap360 = (a: number): number => ((a % 360) + 360) % 360;

/** Outline of a cam for one cylinder. The follower stands straight above the shaft, which turns with the crankshaft. */
function camShape(cyl: number, lift: number, profile: (camDeg: number) => number): THREE.Shape {
  const s = new THREE.Shape();
  const n = 120;
  for (let k = 0; k < n; k++) {
    const deg = (k / n) * 360;
    const r = L.CAM.baseR + lift * profile(deg - 90 - FIRE_ANGLE[cyl]);
    const a = (deg * Math.PI) / 180;
    if (k) s.lineTo(r * Math.cos(a), r * Math.sin(a));
    else s.moveTo(r * Math.cos(a), r * Math.sin(a));
  }
  s.closePath();
  return s;
}

/** Lift of an exhaust valve's cam follower, 0..1, at a cam angle in degrees. */
export const exhaustCamLift = (camDeg: number): number => exhaustLift(wrap360(camDeg)) / EXHAUST.lift;

/**
 * The camshaft, about its own axis. The exhaust cams are fixed on it; the fuel
 * cams are a separate piece, because they are turned on the shaft to reverse the engine.
 */
export function camshaftGeometry(): { shaft: THREE.BufferGeometry; fuelCams: THREE.BufferGeometry; wheel: THREE.BufferGeometry } {
  const C = L.CAM;
  const z0 = Z.chain - 0.09;
  const z1 = Z.fore - 0.06;
  const shaft = [cylinder(C.r, z1 - z0, 'z', 28).translate(0, 0, (z0 + z1) / 2)];
  const fuel: THREE.BufferGeometry[] = [];
  for (let i = 0; i < N_CYL; i++) {
    shaft.push(extrude(camShape(i, C.exhaustLift, exhaustCamLift), C.width, 0, 4).translate(0, 0, CYL_Z[i] + L.EXH_PUMP.dz - C.width / 2));
    const shape = camShape(i, C.fuelLift, fuelCamLift);
    shape.holes.push(circleHole(0, 0, C.r + 0.0004));
    fuel.push(extrude(shape, C.width, 0, 20).translate(0, 0, CYL_Z[i] + L.FUEL_PUMP.dz - C.width / 2));
  }
  const wheel = gear(L.CHAIN.teeth, L.CHAIN.r - 0.03, 0.1, C.r - 0.01).translate(0, 0, Z.chain);
  return { shaft: merge(shaft), fuelCams: merge(fuel), wheel };
}

/** A cam follower: a roller in a guide that rises into the foot of its pump. Origin: the roller's axis. */
export function followerGeometry(height: number): THREE.BufferGeometry {
  return merge([cylinder(L.CAM.rollerR, 0.08, 'z', 24), cylinder(L.FUEL_PUMP.guideR, height - 0.03, 'y', 24).translate(0, 0.03 + (height - 0.03) / 2, 0)]);
}
/** Height of a follower's roller above the camshaft with the follower on the base of its cam. */
export const FOLLOWER_Y = L.CAM.y + L.CAM.baseR + L.CAM.rollerR + 0.0004;

/** The regulating shaft, about its own axis: one lever for each fuel pump. */
export function rackShaftGeometry(): THREE.BufferGeometry {
  const R = L.RACK;
  const parts = [cylinder(R.r, Z.fore - Z.aft - 0.4, 'z', 12)];
  for (const z of CYL_Z) parts.push(box(R.lever, 0.03, 0.04).translate(-R.lever / 2, 0, z + L.FUEL_PUMP.dz));
  return merge(parts);
}

/** One link of the roller chain, lying along +X. */
export function chainLinkGeometry(): THREE.BufferGeometry {
  const w = L.CHAIN.width;
  const pitch = L.CHAIN_PITCH;
  const plate = box(pitch * 1.25, 0.06, 0.014);
  return merge([cylinder(0.034, w, 'z', 12), plate.clone().translate(pitch / 2, 0, w / 2 - 0.007), plate.clone().translate(pitch / 2, 0, -w / 2 + 0.007)]);
}

/** The wheel of an auxiliary blower with its shaft, about its own axis (along the engine). */
export function blowerWheelGeometry(): THREE.BufferGeometry {
  const B = L.BLOWER;
  const parts: THREE.BufferGeometry[] = [cylinder(B.r * 0.3, 0.16, 'z', 20)];
  const n = 9;
  for (let k = 0; k < n; k++) {
    parts.push(
      box(B.r * 0.72, 0.01, 0.12)
        .rotateX(0.6)
        .translate(B.r * 0.62, 0, 0)
        .rotateZ((k / n) * Math.PI * 2),
    );
  }
  const back = B.motor[1] - B.z;
  parts.push(cylinder(0.03, -back, 'z', 10).translate(0, 0, back / 2));
  return merge(parts);
}

export function turningPinionGeometry(): THREE.BufferGeometry {
  const T = L.TURNING_GEAR;
  return gear(T.teeth, (L.WHEEL.r * T.teeth) / L.WHEEL.teeth, 0.2, 0);
}

// ───────────────────────────── the gas in a cylinder ─────────────────────────────
// Drawn in a frame of its own that has +X up the cylinder's axis.

/** The gas the piston sweeps: a tube one metre long from x = 0, to be stretched from the crown to the cover; open above, where the gas under the cover joins it. */
export function sweptGasGeometry(): THREE.BufferGeometry {
  const r = L.RB - 0.0006;
  const tube = new THREE.CylinderGeometry(r, r, 1, 48, 1, true).rotateZ(-Math.PI / 2).translate(0.5, 0, 0);
  const shelf = new THREE.RingGeometry(0.21, r, 48).rotateY(Math.PI / 2);
  return merge([tube, shelf]);
}

/** The gas in the hollow of the cover, up to the exhaust valve. Origin: the cover's face. */
export function coverGasGeometry(): THREE.BufferGeometry {
  const h = L.COVER.seatY - L.Y.face - 0.0008;
  const pts = [new THREE.Vector2(L.RB - 0.0006, 0), new THREE.Vector2(L.COVER.domeR - 0.0006, h), new THREE.Vector2(0, h)];
  return new THREE.LatheGeometry(pts, 48).rotateZ(-Math.PI / 2);
}

/** The gas in the dish of the piston crown, which travels with the piston. Origin: the top of the crown. */
export function dishGasGeometry(): THREE.BufferGeometry {
  const d = L.PISTON.dish - 0.0006;
  const pts = [new THREE.Vector2(0, -d), new THREE.Vector2(0.12, -d), new THREE.Vector2(0.21, 0)];
  return new THREE.LatheGeometry(pts, 48).rotateZ(-Math.PI / 2);
}
