import * as THREE from 'three';
import { boltCircle, cylinder, extrude, merge, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import { PISTON_ROD } from '../params';
import { AXLE_Y, LAP } from '../valvegear';
import { BLAST } from './boiler';
import { BOILER, CYL, FRAME, INCLINE, INSIDE, INSIDE_Z, LEVERS, PORT, VALVE_Y, block, insideCylinderRoom, latheZ, onIncline, pinX, plateX, polygon } from './layout';

/**
 * Cylinders, steam chests, pistons and valves.
 *
 * Steam comes down to the middle of each chest and is let out of its ends:
 * the two heads of the valve have the hot steam between them, and the glands
 * at the ends of the chest only have to hold the exhaust.
 */

const c = CYL;
const rOut = c.r + c.wall;
const chestOut = 0.142;

/** The way from a port in the chest to the end of the cylinder, drawn as (z, y) about the middle of the cylinder; `end` -1 front, 1 back. */
const passage = (end: number): [number, number][] => [
  [end * PORT.in, VALVE_Y - AXLE_Y],
  [end * PORT.out, VALVE_Y - AXLE_Y],
  [end * PORT.out, 0.36],
  [end * 0.4245, 0.27],
  [end * 0.4245, 0.12],
  [end * 0.402, 0.12],
  [end * 0.385, 0.27],
  [end * PORT.in, 0.36],
];
const ordered = (p: [number, number][], end: number): [number, number][] => (end > 0 ? p : p.slice().reverse());

/** One outside cylinder in one piece with its steam chest, and the bracket that bolts it to the frame. */
export function outsideCylinderGeometry(side: number): THREE.BufferGeometry {
  const y = AXLE_Y;
  const vy = VALVE_Y;
  const flange = (r: number, z: number, t: number) => cylinder(r, t, 'z', 48).translate(0, 0, z);
  const body = union(
    cylinder(rOut, 2 * c.half, 'z', 48).translate(0, y, 0),
    flange(rOut + 0.026, -c.half + 0.018, 0.036).translate(0, y, 0),
    flange(rOut + 0.026, c.half - 0.018, 0.036).translate(0, y, 0),
    cylinder(chestOut, 2 * c.chest, 'z', 40).translate(0, vy, 0),
    flange(chestOut + 0.022, -c.chest + 0.0151, 0.03).translate(0, vy, 0),
    flange(chestOut + 0.022, c.chest - 0.0151, 0.03).translate(0, vy, 0),
    // the neck between them holds the ports
    block(-0.118, 0.118, y + 0.2, vy - 0.03, -0.4181, 0.4181),
    // boss for the steam pipe
    cylinder(0.125, 0.19, 'y', 28).translate(0, vy + 0.0951, 0),
    // foot against the frame
    block(side > 0 ? FRAME.x1 - c.x : 0.05, side > 0 ? -0.05 : c.x - FRAME.x1, y - 0.17, vy + 0.06, -0.33, 0.33),
  );
  const slot = (end: number) => plateX(polygon(ordered(passage(end), end)), -0.082, 0.082).translate(0, y, 0);
  return subtract(
    body,
    cylinder(c.r, 2 * c.half + 0.1, 'z', 48).translate(0, y, 0),
    cylinder(c.valveR, 2 * c.chest + 0.1, 'z', 40).translate(0, vy, 0),
    slot(-1),
    slot(1),
    cylinder(0.078, 0.3, 'y', 24).translate(0, vy + 0.17, 0),
  ).translate(side * c.x, 0, c.z);
}

/** The inside cylinder, tilted to look over the leading axle, with its chest level beside it. */
export function insideCylinderGeometry(): THREE.BufferGeometry {
  const mid = onIncline(INSIDE.s);
  const tilt = (g: THREE.BufferGeometry) => g.rotateX(INCLINE).translate(0, mid.y, mid.z);
  const vx = INSIDE.valveX;
  const way = (end: number) => {
    const e = onIncline(INSIDE.s - end * 0.404);
    return sweepRod([v3(vx - 0.02, VALVE_Y, INSIDE_Z + end * 0.3602), v3(vx - 0.14, VALVE_Y + 0.02, INSIDE_Z + end * 0.366), v3(0.2, e.y, e.z), v3(0.08, e.y, e.z)], 0.0225, 14, 14);
  };
  // the barrel ends inside its flanges: with ends level the union turns bits of the face over, and they flicker against the covers
  const body = union(
    tilt(cylinder(rOut, 2 * c.half - 0.03, 'z', 48)),
    tilt(cylinder(rOut + 0.024, 0.036, 'z', 48).translate(0, 0, -c.half + 0.018)),
    tilt(cylinder(rOut + 0.024, 0.036, 'z', 48).translate(0, 0, c.half - 0.018)),
    cylinder(chestOut - 0.004, 2 * c.chest, 'z', 40).translate(vx, VALVE_Y, INSIDE_Z),
    // bridge between them, and the webs that brace the two frames
    block(0.12, vx, VALVE_Y - 0.115, VALVE_Y + 0.125, INSIDE_Z - 0.417, INSIDE_Z + 0.417),
    block(vx, FRAME.x0, VALVE_Y - 0.1, VALVE_Y + 0.03, INSIDE_Z - 0.3, INSIDE_Z + 0.3),
    block(-FRAME.x0, -0.1, mid.y - 0.12, mid.y + 0.03, INSIDE_Z - 0.3, INSIDE_Z + 0.3),
  );
  return subtract(body, tilt(cylinder(c.r, 2 * c.half + 0.1, 'z', 48)), cylinder(c.valveR, 2 * c.chest + 0.1, 'z', 40).translate(vx, VALVE_Y, INSIDE_Z), way(-1), way(1), cylinder(0.07, 0.3, 'y', 24).translate(vx, VALVE_Y + 0.17, INSIDE_Z));
}

/**
 * The bright surface the piston and the valve run on, as thin sleeves between
 * the ports: about the middle of the cylinder, and about that of the chest.
 */
export function linersGeometry(): { cylinder: THREE.BufferGeometry; chest: THREE.BufferGeometry } {
  const sleeve = (r: number, z0: number, z1: number) =>
    latheZ(
      [
        [z0, r - 0.0026],
        [z1, r - 0.0026],
        [z1, r - 0.0004],
        [z0, r - 0.0004],
        [z0, r - 0.0026],
      ],
      48,
    );
  return { cylinder: sleeve(c.r, -0.384, 0.384), chest: merge([sleeve(c.valveR, -PORT.in, PORT.in), sleeve(c.valveR, -c.chest + 0.002, -PORT.out), sleeve(c.valveR, PORT.out, c.chest - 0.002)]) };
}

/** Front cover, and the back cover with the gland the piston rod runs in. Local to the middle of a cylinder. */
export function coversGeometry(): THREE.BufferGeometry {
  const h = c.half;
  const t = c.cover;
  const rod = PISTON_ROD / 2 + 0.0015;
  const r = rOut + 0.024;
  const front = latheZ(
    [
      [-h + 0.012, 0],
      [-h + 0.012, c.r - 0.002],
      [-h, c.r - 0.002],
      [-h, r],
      [-h - 0.03, r],
      [-h - t, r - 0.05],
      [-h - t - 0.012, 0],
    ],
    48,
  );
  const back = latheZ(
    [
      [h - 0.012, rod],
      [h - 0.012, c.r - 0.002],
      [h, c.r - 0.002],
      [h, r],
      [h + 0.03, r],
      [h + t, r - 0.05],
      [h + t, 0.095],
      [h + t + 0.075, 0.088],
      [h + t + 0.075, rod],
      [h - 0.012, rod],
    ],
    48,
  );
  const nuts = (x: number) => boltCircle(18, r - 0.02, 0.012, 0.022, x).rotateY(-Math.PI / 2);
  return merge([front, back, nuts(-h - 0.036), nuts(h + 0.036)]);
}
export function outsideCoversGeometry(side: number): THREE.BufferGeometry {
  return coversGeometry().translate(side * c.x, AXLE_Y, c.z);
}
export function insideCoversGeometry(): THREE.BufferGeometry {
  const mid = onIncline(INSIDE.s);
  return coversGeometry().rotateX(INCLINE).translate(0, mid.y, mid.z);
}
/** Lids of a steam chest, with glands for the spindle. Local to the middle of a chest. */
export function chestCoversGeometry(): THREE.BufferGeometry {
  const rod = 0.0215;
  const r = chestOut + 0.016;
  const lid = (e: number) =>
    latheZ(
      [
        [e * c.chest, rod],
        [e * c.chest, r],
        [e * (c.chest + 0.022), r],
        [e * (c.chest + 0.03), 0.062],
        [e * (c.chest + 0.085), 0.055],
        [e * (c.chest + 0.085), rod],
        [e * c.chest, rod],
      ],
      36,
    );
  const nuts = (x: number) => boltCircle(12, r - 0.016, 0.009, 0.016, x).rotateY(-Math.PI / 2);
  return merge([lid(-1), lid(1), nuts(-c.chest - 0.028), nuts(c.chest + 0.028)]);
}

/** Relief valves on the covers' sides and the cocks below, with their pipes to the front. */
export const COCK = { y: AXLE_Y - rOut - 0.03, z: 0.39 };
export function cocksGeometry(side: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const x = side * c.x;
  for (const e of [-1, 1]) {
    const z = c.z + e * COCK.z;
    parts.push(cylinder(0.02, 0.09, 'y', 12).translate(x, COCK.y + 0.012, z), cylinder(0.028, 0.045, 'x', 14).translate(x, COCK.y - 0.01, z));
    parts.push(sweepRod([v3(x, COCK.y - 0.03, z), v3(x, COCK.y - 0.1, z - 0.02), v3(x + side * e * 0.035, COCK.y - 0.14, z - 0.1), v3(x + side * e * 0.035, COCK.y - 0.15, c.z - 0.62)], 0.0115, 26, 10));
  }
  // the rod that opens them all
  parts.push(cylinder(0.009, 0.9, 'z', 8).translate(x + side * 0.05, COCK.y - 0.01, c.z));
  return merge(parts);
}
export function insideCocksGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const e of [-1, 1]) {
    const p = onIncline(INSIDE.s - e * COCK.z, -rOut - 0.02);
    parts.push(cylinder(0.02, 0.09, 'y', 12).translate(0, p.y, p.z), cylinder(0.028, 0.045, 'x', 14).translate(0, p.y - 0.025, p.z));
    parts.push(sweepRod([v3(0, p.y - 0.04, p.z), v3(0, p.y - 0.12, p.z - 0.02), v3(e * 0.04, 0.95, p.z - 0.12), v3(e * 0.04, 0.62, -5.0), v3(e * 0.04, 0.55, -5.2)], 0.0115, 30, 10));
  }
  return merge(parts);
}
/** where the drain pipes end: outside front and back, on a side; and those of the inside cylinder */
export const drainEnd = (side: number, end: number): THREE.Vector3 => (side === 0 ? v3(end * 0.04, 0.55, -5.2) : v3(side * (c.x + end * 0.035), COCK.y - 0.15, c.z - 0.62));

// ───────────────────────────── what moves in them ─────────────────────────────

/** Piston with its rings and rod. Origin in the middle of the piston; the rod runs back to the crosshead. */
export function pistonGeometry(reach: number): { piston: THREE.BufferGeometry; rings: THREE.BufferGeometry; rod: THREE.BufferGeometry } {
  const h = c.piston / 2;
  const r = c.r - 0.002;
  const piston = latheZ(
    [
      [-h, 0],
      [-h, 0.075],
      [-h + 0.028, 0.085],
      [-h + 0.028, r - 0.035],
      [-h, r - 0.018],
      [-h, r],
      [h, r],
      [h, r - 0.018],
      [h - 0.028, r - 0.035],
      [h - 0.028, 0.085],
      [h, 0.075],
      [h, 0],
    ],
    48,
  );
  // a hair proud of the piston, and short of the back of the sleeve they run in: faces level with one another flicker
  const ro = c.r - 0.0012;
  const ring = (z: number) =>
    latheZ(
      [
        [z - 0.007, r - 0.004],
        [z + 0.007, r - 0.004],
        [z + 0.007, ro],
        [z - 0.007, ro],
        [z - 0.007, r - 0.004],
      ],
      48,
    );
  // the rod stops short of the crosshead's pin, in the socket of the crosshead
  return { piston, rings: merge([ring(-0.042), ring(-0.01), ring(0.042)]), rod: merge([cylinder(PISTON_ROD / 2, reach - 0.13 - h, 'z', 24).translate(0, 0, h + (reach - 0.13 - h) / 2), cylinder(0.045, 0.034, 'z', 6).translate(0, 0, -h - 0.017)]) };
}

/** The piston valve: two heads on a spindle. Origin in its middle; `front` and `back` are how far the spindle reaches. */
export function valveGeometry(front: number, back: number): { heads: THREE.BufferGeometry; rings: THREE.BufferGeometry; spindle: THREE.BufferGeometry } {
  const inner = PORT.in - LAP;
  const outer = PORT.out;
  const r = c.valveR - 0.0012;
  const heads: THREE.BufferGeometry[] = [];
  const rings: THREE.BufferGeometry[] = [];
  for (const e of [-1, 1]) {
    heads.push(
      latheZ(
        [
          [e * inner, 0.03],
          [e * inner, r],
          [e * outer, r],
          [e * outer, r - 0.02],
          [e * (outer - 0.03), r - 0.026],
          [e * (outer - 0.03), 0.045],
          [e * outer, 0.04],
          [e * outer, 0.0205],
          [e * (inner - 0.02), 0.0205],
          [e * (inner - 0.02), 0.03],
          [e * inner, 0.03],
        ],
        40,
      ),
    );
    for (const z of [inner + 0.006, inner + 0.024, outer - 0.024, outer - 0.006])
      rings.push(
        latheZ(
          [
            [e * z - 0.0035, r - 0.002],
            [e * z + 0.0035, r - 0.002],
            [e * z + 0.0035, c.valveR - 0.0003],
            [e * z - 0.0035, c.valveR - 0.0003],
            [e * z - 0.0035, r - 0.002],
          ],
          40,
        ),
      );
  }
  return { heads: merge(heads), rings: merge(rings), spindle: cylinder(0.02, front + back, 'z', 18).translate(0, 0, (back - front) / 2) };
}

/** Steam in one end of a cylinder: a drum one metre long to be stretched between piston and cover. */
export const steamDrumGeometry = (): THREE.BufferGeometry => cylinder(c.r - 0.0035, 1, 'z', 40).translate(0, 0, 0.5);
/** Steam in a chest: between the heads, and a ring at each end for the exhaust. */
export const chestSteamGeometry = (length: number): THREE.BufferGeometry =>
  latheZ(
    [
      [-length / 2, 0.0215],
      [length / 2, 0.0215],
      [length / 2, c.valveR - 0.003],
      [-length / 2, c.valveR - 0.003],
      [-length / 2, 0.0215],
    ],
    36,
  );

// ───────────────────────────── pipes between smokebox and cylinders ─────────────────────────────

const MIDS = (BOILER.chimney.z[0] + BOILER.chimney.z[1]) / 2;

/** Main steam pipes from the hot side of the header, down through the smokebox and out to each chest. */
export const steamPipePath = (k: number): THREE.Vector3[] => {
  if (k === 1) return [v3(0.3, 3.4, -3.47), v3(0.44, 3.1, -3.62), v3(0.58, 2.65, -3.95), v3(0.52, 2.24, -4.25), v3(INSIDE.valveX, 1.9, INSIDE_Z), v3(INSIDE.valveX, VALVE_Y + 0.12, INSIDE_Z)];
  const s = k === 0 ? 1 : -1;
  return [v3(s * 0.54, 3.42, -3.47), v3(s * 0.72, 3.15, -3.65), v3(s * 0.79, 2.75, -4.1), v3(s * 0.86, 2.36, -4.6), v3(s * c.x, 2.02, c.z), v3(s * c.x, VALVE_Y + 0.18, c.z)];
};
export function steamPipesGeometry(): THREE.BufferGeometry {
  return merge([0, 1, 2].map((k) => sweepPipe(steamPipePath(k), k === 1 ? 0.074 : 0.079, k === 1 ? 0.065 : 0.07, 40, 20)));
}

/** Exhaust pipes from the two ends of a chest to the foot of the blast pipe. */
export const exhaustPath = (k: number, end: number): THREE.Vector3[] => {
  const foot = v3(0, BLAST.base + 0.02, MIDS);
  if (k === 1) return [v3(INSIDE.valveX - 0.04, VALVE_Y + 0.1, INSIDE_Z + end * 0.47), v3(INSIDE.valveX - 0.08, 1.77, INSIDE_Z + end * 0.44), v3(0.2, 1.9, MIDS + end * 0.1), foot];
  const s = k === 0 ? 1 : -1;
  return [v3(s * (c.x - 0.07), VALVE_Y + 0.06, c.z + end * 0.47), v3(s * 0.8, 1.72, c.z + end * 0.45), v3(s * 0.42, 1.9, MIDS + end * 0.26), v3(s * 0.12, 1.9, MIDS + end * 0.06), foot];
};
/**
 * The pipes run into one another and into a round chamber under the blast pipe. There is
 * little room for it between the inside cylinder and the smokebox: it stands on the
 * cylinder, whose wall is its floor.
 */
export function exhaustPipesGeometry(): THREE.BufferGeometry {
  const ways = [0, 1, 2].flatMap((k) => [-1, 1].map((e) => exhaustPath(k, e).slice(0, -1)));
  const top = BLAST.base - 0.001;
  const chamber = (r: number, y0: number, y1: number) => cylinder(r, y1 - y0, 'y', 32).translate(0, (y0 + y1) / 2, MIDS);
  // the hollow begins a little before each pipe and goes on a little further, so that it is open at both ends
  const beyond = (a: THREE.Vector3, b: THREE.Vector3) => a.clone().add(a.clone().sub(b).setLength(0.02));
  const hollow = (p: THREE.Vector3[]) => sweepRod([beyond(p[0], p[1]), ...p, beyond(p[p.length - 1], p[p.length - 2])], 0.053, 14, 14);
  return subtract(union(chamber(0.19, 1.7, top), ...ways.map((p) => sweepRod(p, 0.062, 14, 14))), chamber(0.165, 1.6, top + 0.1), ...ways.map(hollow), insideCylinderRoom());
}

// ───────────────────────────── the levers in front ─────────────────────────────

/** The long lever, twice as long on the right of its pin as on the left. Origin at the fixed pin, seen from above. */
export function longLeverGeometry(): THREE.BufferGeometry {
  const L = LEVERS;
  return leverGeometry(L.equal - L.pivot, L.right - L.pivot, 0.055, 0.045);
}
/** The equal lever. Origin at the pin it hangs from on the long one. */
export function equalLeverGeometry(): THREE.BufferGeometry {
  const L = LEVERS;
  return leverGeometry(L.left - L.equal, L.inside - L.equal, 0.05, 0.036);
}
/** A lever lying level: eyes at its ends and at the origin, deepest at the pin. */
function leverGeometry(x0: number, x1: number, deep: number, half: number): THREE.BufferGeometry {
  const h = 0.024;
  const s = polygon([
    [x0, -deep * 0.55],
    [0, -deep],
    [x1, -deep * 0.55],
    [x1, deep * 0.55],
    [0, deep],
    [x0, deep * 0.55],
  ]);
  const plate = extrude(s, 2 * h, 0.004).rotateX(-Math.PI / 2).translate(0, -h, 0);
  return merge([plate, cylinder(0.062, 0.1, 'y', 20), cylinder(half, 0.075, 'y', 18).translate(x0, 0, 0), cylinder(half, 0.075, 'y', 18).translate(x1, 0, 0)]);
}
/** height of each lever: the equal one lies on top of the long one's end */
export const LEVER_Y = { long: LEVERS.y, equal: LEVERS.y + 0.09 };
/** The fixed pin of the long lever, on a stretcher between the frames. */
export function leverPivotGeometry(): THREE.BufferGeometry {
  const { pivot, z, y } = LEVERS;
  return merge([cylinder(0.03, 0.26, 'y', 18).translate(pivot, y - 0.02, z), block(-FRAME.x0, FRAME.x0, y - 0.2, y - 0.12, z - 0.09, z + 0.09), cylinder(0.075, 0.06, 'y', 20).translate(pivot, y - 0.1, z)]);
}
/** Link from the front of a spindle to the end of its lever, one metre long to be stretched. */
export const unitLinkGeometry = (r: number): THREE.BufferGeometry => cylinder(r, 1, 'z', 12).translate(0, 0, 0.5);
export const linkEyeGeometry = (): THREE.BufferGeometry => merge([cylinder(0.032, 0.07, 'y', 16), pinX(0.012, -0.03, 0.03)]);
