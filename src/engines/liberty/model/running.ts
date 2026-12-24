import * as THREE from 'three';
import { circleHole, cylinder, extrude, gear, merge, subtract, sweepRod, v3 } from '../../../core/geom';
import { CRANK, DRAG, ECC_ROD, GEAR, LINK_R, ROD, THROW, eccAngle } from '../linkgear';
import { PHASE, PROP_PITCH_M, VALVES } from '../params';
import { screwGeometry } from '../../shared/screwModel';
import { block, latheY, latheZ, plateZ, polygon } from '../../shared/solids';
import * as l from './layout';

/**
 * All that turns, and the rods that turn it: crankshaft and shafting,
 * connecting rods and crossheads, eccentrics, rods and links of the valve
 * gear, the beams of the pumps, the propeller. Each rod is drawn from its own
 * first pin, so that the pose only has to say where that is and which way it
 * points.
 */

type G = THREE.BufferGeometry;

const disc = (ro: number, ri: number): THREE.Shape => {
  const s = new THREE.Shape();
  s.absarc(0, 0, ro, 0, Math.PI * 2, false);
  if (ri > 0) s.holes.push(circleHole(0, 0, ri));
  return s;
};
/** a ring about an axis along z */
const eyeZ = (ro: number, ri: number, z0: number, z1: number, x = 0, y = 0, curve = 20): G => plateZ(disc(ro, ri), z0, z1, 0, curve).translate(x, y, 0);
const pinZ = (r: number, z0: number, z1: number, x = 0, y = 0, n = 28): G => cylinder(r, z1 - z0, 'z', n).translate(x, y, (z0 + z1) / 2);

// ───────────────────────────── shaft ─────────────────────────────

/** Crankshaft, built up of round pieces shrunk into the webs, with the HP crank upright; bright all over. */
export function crankshaftGeometry(): { shaft: G; wheel: G; bolts: G } {
  const R = l.SHAFT_R;
  const W = l.WEB;
  const parts: G[] = [];
  const web = new THREE.Shape();
  const a = Math.acos((W.rMain - W.rPin) / CRANK);
  web.absarc(0, 0, W.rMain, Math.PI / 2 + a, Math.PI / 2 - a + Math.PI * 2, false);
  web.absarc(0, CRANK, W.rPin, Math.PI / 2 - a, Math.PI / 2 + a, false);
  web.closePath();
  let from = -1.1;
  for (const k of [0, 1, 2]) {
    const zc = l.CYL.z[k];
    const turn = (g: G) => g.rotateZ(-PHASE[k]);
    parts.push(pinZ(R, from, zc - W.from - 0.02, 0, 0, 40), turn(pinZ(l.PIN.r, zc - W.to + 0.02, zc + W.to - 0.02, 0, CRANK, 40)));
    for (const s of [-1, 1]) parts.push(turn(plateZ(web.clone(), zc + (s > 0 ? W.from : -W.to), zc + (s > 0 ? W.to : -W.from), 0.008, 28)));
    from = zc + W.from + 0.02;
  }
  parts.push(pinZ(R, from, l.FLANGE.z0 + 0.02, 0, 0, 40));
  const c = l.COUPLING;
  const mid = (c.z0 + c.z1) / 2;
  parts.push(pinZ(c.r, c.z0, mid - 0.001, 0, 0, 44), pinZ(c.r, mid + 0.001, c.z1, 0, 0, 44), pinZ(l.FLANGE.r, l.FLANGE.z0, l.FLANGE.z1 - 0.0005, 0, 0, 44));
  const bolts: G[] = [];
  for (let i = 0; i < 6; i++) {
    const b = (i / 6) * Math.PI * 2;
    bolts.push(pinZ(0.034, c.z0 - 0.035, c.z1 + 0.035, 0.26 * Math.cos(b), 0.26 * Math.sin(b), 6), pinZ(0.034, l.FLANGE.z0 - 0.035, 2 * l.FLANGE.z1 - l.FLANGE.z0 + 0.035, 0.26 * Math.cos(b), 0.26 * Math.sin(b), 6));
  }
  const T = l.TURNING;
  const rim = subtract(gear(T.teeth, T.r, T.width, 0.7), new THREE.TorusGeometry(T.r + 0.055, 0.075, 16, 96));
  const wheel: G[] = [rim, eyeZ(0.29, R - 0.005, -T.width / 2, T.width / 2, 0, 0, 24)];
  for (let i = 0; i < 6; i++) wheel.push(block(-0.055, 0.055, 0.26, 0.72, -0.045, 0.045).rotateZ((i / 6) * Math.PI * 2));
  return { shaft: merge(parts), wheel: merge(wheel).translate(0, 0, T.z), bolts: merge(bolts) };
}

/** The two eccentrics of one cylinder: discs set off the middle of the shaft. Turn with it. */
export function eccentricsGeometry(k: number): G {
  const E = l.ECC;
  const parts: G[] = [];
  for (const way of [1, -1]) {
    const a = eccAngle(PHASE[k], way, VALVES[k].type);
    const [x, y] = [THROW * Math.sin(a), THROW * Math.cos(a)];
    const z = l.CHEST.z[k] - way * E.off;
    const s = disc(E.r, 0);
    s.holes.push(circleHole(-x, -y, l.SHAFT_R - 0.004));
    parts.push(plateZ(s, z - E.half, z + E.half, 0, 28).translate(x, y, 0));
  }
  return merge(parts);
}

/** Thrust shaft with its collar, and the shaft on to the propeller. In the ship there are some forty metres more of it. */
export function tailShaftGeometry(): G {
  const [F, T, P] = [l.FLANGE, l.THRUST, l.PROP];
  const z0 = F.z1 + 0.0005;
  const R = l.SHAFT_R;
  return latheZ(
    [
      [z0, 0],
      [z0, F.r],
      [z0 + 0.085, F.r],
      [z0 + 0.085, R],
      [T.z - T.collar / 2, R],
      [T.z - T.collar / 2, T.collarR],
      [T.z + T.collar / 2, T.collarR],
      [T.z + T.collar / 2, R],
      [6.86, R],
      [6.86, 0.31],
      [7.06, 0.31],
      [7.06, R + 0.012],
      [P.z - P.hubHalf + 0.05, R + 0.012],
      [P.z - P.hubHalf + 0.05, 0],
    ],
    44,
  );
}
export function propellerGeometry(): { hub: G; blades: G } {
  const P = l.PROP;
  const g = screwGeometry({ r: P.r, hubR: P.hubR, hubHalf: P.hubHalf, blades: P.blades, pitch: PROP_PITCH_M });
  // its pointed cap looks aft; half a turn about the upright keeps the hand of the screw
  const at = (x: G) => x.rotateY(Math.PI).translate(0, 0, P.z);
  return { hub: at(g.hub), blades: at(g.blades) };
}

// ───────────────────────────── connecting rod and crosshead ─────────────────────────────

/** Connecting rod, hanging from the crosshead pin at the origin to the crank pin at y = -ROD. */
export function connectingRodGeometry(): { rod: G; brasses: G; bolts: G } {
  const X = l.CROSSHEAD;
  const B = l.BIG_END;
  const parts: G[] = [];
  const brasses: G[] = [];
  const bolts: G[] = [];
  const [e0, e1] = [X.half + 0.008, X.pin - 0.004];
  for (const s of [-1, 1]) {
    const [z0, z1] = s > 0 ? [e0, e1] : [-e1, -e0];
    // foot of the fork, under the brasses, and the cap on top of them
    parts.push(block(-0.19, 0.19, -0.23, -0.125, z0, z1), block(-0.19, 0.19, 0.125, 0.2, z0, z1));
    brasses.push(subtract(block(-0.175, 0.175, -0.1246, 0.1246, z0 + 0.004, z1 - 0.004), cylinder(X.pinR + 0.0006, 1, 'z', 32)));
    for (const t of [-1, 1]) bolts.push(cylinder(0.024, 0.5, 'y', 14).translate(t * 0.15, -0.015, (z0 + z1) / 2), cylinder(0.04, 0.04, 'y', 6).translate(t * 0.15, 0.22, (z0 + z1) / 2), cylinder(0.04, 0.035, 'y', 6).translate(t * 0.15, -0.2475, (z0 + z1) / 2));
  }
  // the fork, seen along the crank pin's other axis: a Y that closes to the round of the rod
  const fork = polygon([
    [e0, -0.2],
    [e1, -0.2],
    [e1 - 0.01, -0.34],
    [0.12, -0.72],
    [0.085, -0.86],
    [-0.085, -0.86],
    [-0.12, -0.72],
    [-e1 + 0.01, -0.34],
    [-e1, -0.2],
    [-e0, -0.2],
    [-0.12, -0.31],
    [-0.05, -0.42],
    [0.05, -0.42],
    [0.12, -0.31],
  ]);
  parts.push(extrude(fork, 0.2, 0.012, 4).rotateY(-Math.PI / 2).translate(0.1, 0, 0));
  const y1 = -ROD;
  parts.push(
    latheY(
      [
        [y1 + B.up + 0.03, 0],
        [y1 + B.up + 0.03, 0.17],
        [y1 + B.up + 0.09, 0.125],
        [y1 + B.up + 0.2, 0.108],
        [-0.84, 0.085],
        [-0.7, 0.085],
        [-0.7, 0],
      ],
      32,
    ),
    plateZ(roundRect(-B.x, B.x, y1 + 0.2005, y1 + B.up + 0.05, 0.02), -B.half + 0.01, B.half - 0.01),
    plateZ(roundRect(-B.x, B.x, y1 - B.down, y1 - 0.2005, 0.02), -B.half + 0.01, B.half - 0.01),
  );
  brasses.push(subtract(block(-B.x + 0.012, B.x - 0.012, y1 - 0.2, y1 + 0.2, -B.half, B.half), cylinder(l.PIN.r + 0.0008, 1, 'z', 44).translate(0, y1, 0)));
  for (const s of [-1, 1])
    for (const t of [-1, 1]) {
      const [x, z] = [s * 0.243, t * 0.1];
      bolts.push(cylinder(0.031, B.down + 0.43, 'y', 16).translate(x, y1 + (0.34 - B.down) / 2, z), cylinder(0.05, 0.05, 'y', 6).translate(x, y1 + B.up + 0.075, z), cylinder(0.05, 0.038, 'y', 6).translate(x, y1 - B.down - 0.019, z));
    }
  return { rod: merge(parts), brasses: merge(brasses), bolts: merge(bolts) };
}
function roundRect(x0: number, x1: number, y0: number, y1: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0);
  s.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x1, y1 - r);
  s.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  s.lineTo(x0 + r, y1);
  s.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x0, y0 + r);
  s.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  s.closePath();
  return s;
}

/** Crosshead at the foot of the piston rod, about its pin; its shoe slides on the back column. The LP one has longer pins, for the pumps. */
export function crossheadGeometry(k: number): { body: G; shoe: G; metal: G } {
  const X = l.CROSSHEAD;
  const g = l.GUIDE;
  const pin = k === 2 ? X.lpPin : X.pin;
  const body = merge([
    block(-X.x, X.x, -X.down, X.up, -X.half, X.half),
    pinZ(X.pinR, -X.pin, X.pin, 0, 0, 32),
    // nut of the piston rod
    cylinder(0.115, 0.07, 'y', 6).translate(0, -X.down - 0.035, 0),
    ...(k === 2 ? [pinZ(0.056, -pin, pin), pinZ(0.075, -pin, -pin + 0.012), pinZ(0.075, pin - 0.012, pin)] : []),
  ]);
  // toward the pin it is as narrow as the block, so that the fork of the rod can pass
  const shoe = merge([block(g.x + 0.062, -X.x + 0.001, -0.2, 0.18, -X.half + 0.002, X.half - 0.002), block(g.x + 0.022, g.x + 0.063, -0.3, 0.3, -g.half + 0.012, g.half - 0.012)]);
  const metal = block(g.x + 0.001, g.x + 0.0218, -0.296, 0.296, -g.half + 0.014, g.half - 0.014);
  return { body, shoe, metal };
}

// ───────────────────────────── link gear ─────────────────────────────

/** Rod of an eccentric with the strap round it: from the middle of the eccentric up to the link's pin at y = ECC_ROD. `way` 1 ahead, -1 astern. */
export function eccentricRodGeometry(way: number): { rod: G; strap: G; bolts: G } {
  const E = l.ECC;
  const K = l.LINK;
  const z = -way * E.off;
  const strap = merge([
    eyeZ(E.strap, E.r + 0.0008, z - E.half + 0.002, z + E.half - 0.002, 0, 0, 36),
    // lugs of the two halves, and the palm of the rod
    ...[-1, 1].map((s) => block(s > 0 ? E.r + 0.03 : -E.r - 0.115, s > 0 ? E.r + 0.115 : -E.r - 0.03, -0.075, 0.075, z - E.half + 0.004, z + E.half - 0.004)),
    block(-0.12, 0.12, E.r + 0.02, E.strap + 0.05, z - E.half + 0.003, z + E.half - 0.003),
  ]);
  const L = ECC_ROD;
  const fork: G[] = [];
  for (const s of [-1, 1]) {
    const [z0, z1] = s > 0 ? [K.fork0, K.fork1] : [-K.fork1, -K.fork0];
    fork.push(eyeZ(0.066, K.pinR + 0.0008, z0, z1, 0, L), block(-0.042, 0.042, L - 0.2, L - 0.05, z0, z1));
  }
  const y0 = E.strap + 0.045;
  const yoke = polygon([
    [K.fork0, L - 0.16],
    [K.fork1, L - 0.16],
    [K.fork1, L - 0.22],
    [0.036, L - 0.46],
    [0.036, L - 0.52],
    [-0.036, L - 0.52],
    [-0.036, L - 0.46],
    [-K.fork1, L - 0.22],
    [-K.fork1, L - 0.16],
    [-K.fork0, L - 0.16],
    [-0.03, L - 0.36],
    [0.03, L - 0.36],
  ]);
  const rod = merge([
    ...fork,
    extrude(yoke, 0.084, 0.004, 4).rotateY(-Math.PI / 2).translate(0.042, 0, 0),
    sweepRod([v3(0, y0 - 0.002, z), v3(0, L - 0.49, 0)], (t) => 0.052 - 0.012 * t, 8, 20),
    latheY(
      [
        [y0, 0],
        [y0, 0.105],
        [y0 + 0.035, 0.105],
        [y0 + 0.06, 0.055],
        [y0 + 0.06, 0],
      ],
      24,
    )
      // the palm is no wider than the strap: the rod of the other eccentric passes close by
      .scale(1, 1, 0.52)
      .translate(0, 0, z),
  ]);
  const bolts: G[] = [];
  for (const s of [-1, 1]) bolts.push(cylinder(0.02, 0.24, 'y', 10).translate(s * (E.r + 0.082), 0, z), cylinder(0.034, 0.03, 'y', 6).translate(s * (E.r + 0.082), 0.1, z), cylinder(0.034, 0.03, 'y', 6).translate(s * (E.r + 0.082), -0.1, z));
  return { rod, strap, bolts: merge(bolts) };
}

/** The link, about its middle: two curved bars side by side, with the pins of the eccentric rods and the drag links outside. */
export function linkGeometry(): G {
  const K = l.LINK;
  const half = K.reach / LINK_R;
  const s = new THREE.Shape();
  s.absarc(0, 0, LINK_R + K.h, Math.PI / 2 - half, Math.PI / 2 + half, false);
  s.absarc(0, 0, LINK_R - K.h, Math.PI / 2 + half, Math.PI / 2 - half, true);
  s.closePath();
  const parts: G[] = [];
  for (const side of [-1, 1]) {
    const [z0, z1] = side > 0 ? [K.bar0, K.bar1] : [-K.bar1, -K.bar0];
    parts.push(plateZ(s.clone(), z0, z1, 0, 24).translate(0, -LINK_R, 0));
    for (const x of [-GEAR.pin, GEAR.pin]) parts.push(side > 0 ? pinZ(K.pinR, K.bar1 - 0.004, K.fork1 + 0.012, x, GEAR.drop) : pinZ(K.pinR, -K.fork1 - 0.012, -K.bar1 + 0.004, x, GEAR.drop));
    parts.push(side > 0 ? pinZ(K.pinR, K.bar1 - 0.004, K.drag1 + 0.012) : pinZ(K.pinR, -K.drag1 - 0.012, -K.bar1 + 0.004));
  }
  // the bars are held apart by bolts through their ends
  for (const e of [-1, 1]) {
    const a = e * (half - 0.0115);
    parts.push(pinZ(0.024, -K.bar1 - 0.014, K.bar1 + 0.014, LINK_R * Math.sin(a), LINK_R * Math.cos(a) - LINK_R, 14));
  }
  return merge(parts);
}
/** The block: a pin through the foot of the valve rod, with bronze slippers above and below each bar of the link. */
export function linkBlockGeometry(): { pin: G; slippers: G } {
  const K = l.LINK;
  const parts: G[] = [];
  for (const side of [-1, 1])
    for (const u of [-1, 1]) {
      const [z0, z1] = side > 0 ? [K.bar0 - 0.004, K.bar1 + 0.012] : [-K.bar1 - 0.012, -K.bar0 + 0.004];
      const s = new THREE.Shape();
      const R = LINK_R + u * (K.h + 0.0006);
      const a = 0.075 / LINK_R;
      const [r0, r1] = u > 0 ? [R, R + 0.03] : [R - 0.03, R];
      s.absarc(0, 0, r1, Math.PI / 2 - a, Math.PI / 2 + a, false);
      s.absarc(0, 0, r0, Math.PI / 2 + a, Math.PI / 2 - a, true);
      s.closePath();
      parts.push(plateZ(s, z0, z1, 0, 8).translate(0, -LINK_R, 0));
    }
  // cheeks between the bars tie the slippers to the pin
  for (const side of [-1, 1]) parts.push(block(-0.05, 0.05, -K.h - 0.028, K.h + 0.028, side > 0 ? 0.0468 : -0.0515, side > 0 ? 0.0515 : -0.0468));
  return { pin: pinZ(0.033, -0.0514, 0.0514), slippers: merge(parts) };
}
/** Two bars from the arm on the reverse shaft to the middle of the link, along +x. */
export function dragLinkGeometry(): G {
  const K = l.LINK;
  const parts: G[] = [];
  for (const [z0, z1] of [
    [K.drag0, K.drag1],
    [-K.drag1, -K.drag0],
  ])
    parts.push(eyeZ(0.058, K.pinR + 0.0008, z0, z1), eyeZ(0.058, K.pinR + 0.0008, z0, z1, DRAG, 0), block(0.045, DRAG - 0.045, -0.026, 0.026, z0 + 0.004, z1 - 0.004));
  return merge(parts);
}

/** The reverse shaft about its own axis: along it an arm for each link, hanging straight down in middle gear, and the lever the reversing engine works. */
export function reverseShaftGeometry(): G {
  const S = l.REVERSE;
  const K = l.LINK;
  const parts: G[] = [pinZ(S.r, S.z0, S.z1, 0, 0, 32)];
  for (const z of l.CHEST.z)
    for (const s of [-1, 1]) {
      const [z0, z1] = s > 0 ? [z + K.drag0 - 0.052, z + K.drag0 - 0.006] : [z - K.drag0 + 0.006, z - K.drag0 + 0.052];
      parts.push(eyeZ(0.115, S.r - 0.004, z0, z1));
      parts.push(plateZ(polygon([[-0.05, -0.09], [-0.036, -GEAR.arm + 0.07], [0.036, -GEAR.arm + 0.07], [0.05, -0.09]]), z0 + 0.004, z1 - 0.004));
      // a slot across the end of the arm, in which a screw moves the pin: that is how one cylinder is linked up by itself
      const slot = new THREE.Shape();
      const [h, w, r] = [0.075, 0.2, GEAR.arm];
      slot.absarc(0, 0, r + h, -Math.PI / 2 - w - 0.16, -Math.PI / 2 + w + 0.16, false);
      slot.absarc(0, 0, r - h, -Math.PI / 2 + w + 0.16, -Math.PI / 2 - w - 0.16, true);
      slot.closePath();
      const hole = new THREE.Path();
      hole.absarc(0, 0, r - K.pinR - 0.002, -Math.PI / 2 - w - 0.08, -Math.PI / 2 + w + 0.08, false);
      hole.absarc(0, 0, r + K.pinR + 0.002, -Math.PI / 2 + w + 0.08, -Math.PI / 2 - w - 0.08, true);
      hole.closePath();
      slot.holes.push(hole);
      parts.push(plateZ(slot, z0, z1, 0, 12));
    }
  const V = S.lever;
  const lever = [eyeZ(0.12, S.r - 0.004, -0.045, 0.045), eyeZ(0.062, 0.0335, -0.03, 0.03, V.length, 0), plateZ(polygon([[0.09, -0.055], [V.length - 0.045, -0.036], [V.length - 0.045, 0.036], [0.09, 0.055]]), -0.028, 0.028), pinZ(0.033, -0.09, 0.09, V.length, 0)];
  parts.push(merge(lever).rotateZ(V.angle).translate(0, 0, V.z));
  return merge(parts);
}
/** The pin that the screw moves in the slot of one arm. */
export function armPinGeometry(): { pin: G; screw: G } {
  const K = l.LINK;
  const parts: G[] = [];
  for (const s of [-1, 1]) parts.push(s > 0 ? pinZ(K.pinR, K.drag0 - 0.06, K.drag1 + 0.012) : pinZ(K.pinR, -K.drag1 - 0.012, -K.drag0 + 0.06));
  return { pin: merge(parts), screw: merge([cylinder(0.013, 0.34, 'x', 10), new THREE.TorusGeometry(0.055, 0.008, 8, 24).rotateY(Math.PI / 2).translate(0.17, 0, 0), cylinder(0.022, 0.02, 'x', 10).translate(0.17, 0, 0), block(0.16, 0.176, -0.055, 0.055, -0.006, 0.006)]) };
}

/** Long rod from the wheel of the reversing engine to the reverse shaft, one metre along +x between its pins, for stretching. */
export const reachRodLength = (): number => {
  const S = l.REVERSE;
  const [x, y] = [S.x + S.lever.length * Math.cos(S.lever.angle), S.y + S.lever.length * Math.sin(S.lever.angle)];
  return Math.hypot(S.wheel.x - x, S.wheel.y - y);
};
export function reachRodGeometry(): G {
  const L = reachRodLength();
  const parts: G[] = [cylinder(0.03, L - 0.28, 'x', 18).translate(L / 2, 0, 0)];
  for (const x of [0, L]) {
    const s = x ? -1 : 1;
    for (const z of [-1, 1]) parts.push(eyeZ(0.058, 0.0338, z > 0 ? 0.036 : -0.066, z > 0 ? 0.066 : -0.036, x, 0), block(Math.min(x + s * 0.05, x + s * 0.15), Math.max(x + s * 0.05, x + s * 0.15), -0.03, 0.03, z > 0 ? 0.036 : -0.066, z > 0 ? 0.066 : -0.036));
    parts.push(block(Math.min(x + s * 0.12, x + s * 0.17), Math.max(x + s * 0.12, x + s * 0.17), -0.036, 0.036, -0.0655, 0.0655));
  }
  return merge(parts);
}

// ───────────────────────────── the beams of the pumps ─────────────────────────────

/** The pair of beams about their pivot: the long arm along +x to the crosshead, the short one to the pumps. */
export function beamGeometry(): { beams: G; pins: G } {
  const B = l.BEAM;
  const parts: G[] = [];
  const s = new THREE.Shape();
  s.moveTo(-B.tail, -0.075);
  s.lineTo(-0.02, -0.19);
  s.lineTo(0.02, -0.19);
  s.lineTo(B.arm, -0.065);
  s.absarc(B.arm, 0, 0.065, -Math.PI / 2, Math.PI / 2, false);
  s.lineTo(0.02, 0.19);
  s.lineTo(-0.02, 0.19);
  s.lineTo(-B.tail, 0.075);
  s.absarc(-B.tail, 0, 0.075, Math.PI / 2, Math.PI * 1.5, false);
  s.closePath();
  for (const side of [-1, 1]) {
    const [z0, z1] = side > 0 ? [B.z0, B.z1] : [-B.z1, -B.z0];
    parts.push(plateZ(s.clone(), z0, z1, 0.004), eyeZ(0.13, 0.05, side > 0 ? z1 - 0.002 : z0 - 0.03, side > 0 ? z1 + 0.03 : z0 + 0.002));
  }
  // pins at both ends reach outward to the links; the one at the pumps goes right across
  const pins = [pinZ(0.04, -B.linkZ1 - 0.012, B.linkZ1 + 0.012, -B.tail, 0), pinZ(0.038, B.z0 + 0.004, B.linkZ1 + 0.012, B.arm, 0), pinZ(0.038, -B.linkZ1 - 0.012, -B.z0 - 0.004, B.arm, 0)];
  return { beams: merge(parts), pins: merge(pins) };
}
/** The shaft the beams rock on, and its brackets on the LP back column. */
export function beamPivotGeometry(): G {
  const B = l.BEAM;
  return merge([pinZ(0.06, -B.z1 - 0.05, B.z1 + 0.05), ...[-1, 1].map((s) => eyeZ(0.15, 0.0595, s > 0 ? 0.24 : -0.352, s > 0 ? 0.352 : -0.24))]).translate(B.x, B.y, l.CYL.z[2]);
}
/** A pair of links hanging from a pin at the origin to another at y = -length. */
export function hangerGeometry(length: number, z0: number, z1: number, r = 0.0385): G {
  const parts: G[] = [];
  for (const s of [-1, 1]) {
    const [a, b] = s > 0 ? [z0, z1] : [-z1, -z0];
    parts.push(eyeZ(0.072, r + 0.02, a, b), eyeZ(0.066, r + 0.0008, a, b, 0, -length), block(-0.03, 0.03, -length + 0.055, -0.06, a + 0.004, b - 0.004));
  }
  return merge(parts);
}
/** What the short arm of the beams moves: a bar across, with the rod of the air pump in its middle and a plunger for the bilge at each end. */
export function pumpRodsGeometry(): { rods: G; bucket: G } {
  const P = l.PUMP;
  const parts: G[] = [block(-0.07, 0.07, -0.07, 0.07, -P.bilge - 0.07, -l.BEAM.linkZ1 - 0.006), block(-0.07, 0.07, -0.07, 0.07, l.BEAM.linkZ1 + 0.006, P.bilge + 0.07), block(-0.07, 0.07, -0.075, 0.075, -l.BEAM.linkZ0 + 0.006, l.BEAM.linkZ0 - 0.006), pinZ(0.038, -P.bilge - 0.05, P.bilge + 0.05)];
  parts.push(cylinder(0.045, P.reach, 'y', 20).translate(0, -P.reach / 2, 0));
  for (const s of [-1, 1]) parts.push(cylinder(P.bilgeR - 0.012, 1.7, 'y', 20).translate(0, -0.885, s * (P.bilge + 0.012)));
  // Edwards' bucket: a plain cone without valves, which pushes the water up through ports in the wall
  const bucket = latheY(
    [
      [-P.reach - 0.13, 0],
      [-P.reach - 0.02, P.r - 0.03],
      [-P.reach - 0.02, P.r - 0.002],
      [-P.reach + 0.1, P.r - 0.002],
      [-P.reach + 0.1, 0],
    ],
    44,
  );
  return { rods: merge(parts), bucket };
}
