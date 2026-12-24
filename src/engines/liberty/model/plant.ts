import * as THREE from 'three';
import { boltCircle, circleHole, cylinder, merge, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import { block, latheY, latheZ, plateX, plateZ, polygon } from '../../shared/solids';
import { wheelGeometry } from './cylinders';
import * as l from './layout';

/**
 * What the engine cannot run without: the condenser behind it, the pump that
 * sends the sea through its tubes, the air pump on the LP crosshead; and the
 * place it is worked from.
 */

type G = THREE.BufferGeometry;
const C = l.CONDENSER;

// ───────────────────────────── condenser ─────────────────────────────

/** Places of the tubes in the condenser, as (x, y) about its axis: two nests, one above the other. */
export const TUBE_R = 0.0135;
export const TUBES: { x: number; y: number }[] = (() => {
  const out: { x: number; y: number }[] = [];
  const pitch = 0.066;
  for (let j = -8; j <= 8; j++)
    for (let i = -10; i <= 10; i++) {
      const x = (i + (j & 1 ? 0.5 : 0)) * pitch;
      const y = j * pitch * 0.87 - 0.01;
      // free above for the steam to spread, and below for the water to gather; a lane between the nests
      if (Math.hypot(x, y) > C.r - 0.07 || y > 0.42 || y < -0.5 || Math.abs(y + 0.01) < 0.03) continue;
      out.push({ x, y });
    }
  return out;
})();

/** Shell of the condenser with its inlet, and the two water boxes at its ends. */
export function condenserGeometry(): { shell: G; plates: G; boxes: G; bolts: G } {
  const { r, t, z0, z1, head } = C;
  const shell = subtract(
    union(
      latheZ([[z0, r - t], [z0, r + 0.055], [z0 + 0.04, r + 0.055], [z0 + 0.04, r], [z1 - 0.04, r], [z1 - 0.04, r + 0.055], [z1, r + 0.055], [z1, r - t], [z0, r - t]], 64).translate(C.x, C.y, 0),
      cylinder(l.INLET.r, 0.4, 'y', 40).translate(C.x, C.y + 0.62, l.INLET.z),
      cylinder(l.INLET.r + 0.07, 0.05, 'y', 40).translate(C.x, 2.149, l.INLET.z),
      cylinder(0.13, 0.3, 'y', 24).translate(C.x, C.y - r - 0.06, 2.55),
    ),
    cylinder(r - t, z1 - z0 + 0.2, 'z', 64).translate(C.x, C.y, (z0 + z1) / 2),
    cylinder(l.INLET.r - 0.022, 0.9, 'y', 40).translate(C.x, C.y + 0.9, l.INLET.z),
    cylinder(0.105, 0.5, 'y', 24).translate(C.x, C.y - r - 0.06, 2.55),
  );
  const s = new THREE.Shape();
  s.absarc(0, 0, r + 0.054, 0, Math.PI * 2, false);
  for (const p of TUBES) s.holes.push(circleHole(p.x, p.y, TUBE_R + 0.0004));
  const plate = plateZ(s, 0, 0.032, 0, 5);
  const plates = merge([plate.clone().translate(C.x, C.y, z0 - 0.0325), plate.translate(C.x, C.y, z1 + 0.0005)]);
  // the boxes: the sea comes in below at the forward end, turns at the after end, and goes out above
  const box = (a: number, b: number): G =>
    latheZ(
      [
        [a, r - t],
        [a, r + 0.054],
        [a + (b > a ? 0.045 : -0.045), r + 0.054],
        [a + (b > a ? 0.045 : -0.045), r],
        [a + (b - a) * 0.6, r],
        [b, 0.32],
        [b, 0],
        [b - (b > a ? 0.03 : -0.03), 0],
        [b - (b > a ? 0.03 : -0.03), 0.31],
        [a + (b - a) * 0.56, r - t],
        [a, r - t],
      ],
      56,
    ).translate(C.x, C.y, 0);
  const fore = z0 - 0.0335;
  const aft = z1 + 0.0335;
  const wall = block(C.x - r + t, C.x + r - t, C.y - 0.012, C.y + 0.012, fore - head * 0.5, fore - 0.0005);
  const nozzle = (y: number) => subtract(cylinder(0.17, 0.3, 'x', 28).translate(C.x - r - 0.04, y, fore - head * 0.32), cylinder(0.145, 0.6, 'x', 28).translate(C.x - r - 0.04, y, fore - head * 0.32));
  const boxes = merge([facingOut(box(fore, fore - head)), facingOut(box(aft, aft + head * 0.8)), wall, nozzle(C.y - 0.3), nozzle(C.y + 0.3)]);
  const bolts = merge([z0 - 0.0335 - 0.055, z1 + 0.0335 + 0.055].map((z) => boltCircle(28, r + 0.028, 0.016, 0.03, z).rotateY(-Math.PI / 2).translate(C.x, C.y, 0)));
  return { shell, plates, boxes, bolts };
}
/** A lathe profile written from the far end faces inward: turn it round. */
function facingOut(g: G): G {
  const p = g.attributes.position;
  const idx = g.index!;
  const [a, b, c] = [v3(), v3(), v3()];
  let v = 0;
  for (let i = 0; i < idx.count; i += 3) {
    a.fromBufferAttribute(p, idx.getX(i));
    b.fromBufferAttribute(p, idx.getX(i + 1));
    c.fromBufferAttribute(p, idx.getX(i + 2));
    v += a.dot(b.cross(c));
  }
  if (v >= 0) return g;
  const e = idx.array;
  for (let i = 0; i < e.length; i += 3) [e[i + 1], e[i + 2]] = [e[i + 2], e[i + 1]];
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}
export function condenserTubesGeometry(): G {
  return merge(TUBES.map((p) => cylinder(TUBE_R, C.z1 - C.z0 + 0.07, 'z', 7).translate(C.x + p.x, C.y + p.y, (C.z0 + C.z1) / 2)));
}
/** Water in the bottom of the shell, and the steam over it. */
export function condensateGeometry(): G {
  const r = C.r - C.t - 0.004;
  const h = -r + l.HOTWELL;
  const a = Math.asin(h / r);
  const s = new THREE.Shape();
  s.absarc(0, 0, r, Math.PI - a, Math.PI * 2 + a, false);
  s.closePath();
  return plateZ(s, C.z0 + 0.003, C.z1 - 0.003, 0, 24).translate(C.x, C.y, 0);
}
export const condenserSteamGeometry = (): G => merge([cylinder(C.r - C.t - 0.005, C.z1 - C.z0 - 0.006, 'z', 48).translate(C.x, C.y, (C.z0 + C.z1) / 2)]);

// ───────────────────────────── air pump ─────────────────────────────

/** Edwards' air pump behind the LP column, a bilge pump on either side of it, and the hot well on top. */
export function airPumpGeometry(): { body: G; ram: G; valves: G } {
  const P = l.PUMP;
  const at = (g: G) => g.translate(P.x, 0, P.z);
  const barrel = latheY(
    [
      [P.bottom, 0],
      [P.bottom, P.r + 0.11],
      [P.bottom + 0.28, P.r + 0.11],
      [P.bottom + 0.34, P.r + 0.03],
      [P.top - 0.3, P.r + 0.03],
      [P.top - 0.3, 0],
    ],
    48,
  );
  const body = subtract(
    union(
      barrel,
      // the hot well: the water stands over the valves and keeps them tight
      block(-0.42, 0.42, P.top - 0.32, P.top + 0.1, -0.395, 0.395),
      block(-0.42, 0.44, l.BED.bottom + 0.0005, P.bottom + 0.05, -0.6, 0.6),
      ...[-1, 1].map((s) => cylinder(P.bilgeR + 0.03, 0.86, 'y', 24).translate(0, -0.18, s * (P.bilge + 0.012))),
      ...[-1, 1].map((s) => cylinder(P.bilgeR + 0.055, 0.04, 'y', 24).translate(0, 0.231, s * (P.bilge + 0.012))),
    ),
    cylinder(P.r, P.top - 0.42 - (P.bottom + 0.05), 'y', 48).translate(0, (P.bottom + 0.05 + P.top - 0.42) / 2, 0),
    // the wide bottom, from which the cone splashes the water up through ports in the wall
    latheY([[P.bottom + 0.05, 0], [P.bottom + 0.05, P.r + 0.075], [P.bottom + 0.25, P.r + 0.075], [P.bottom + 0.25, 0]], 40),
    block(-0.39, 0.39, P.top - 0.38, P.top + 0.07, -0.365, 0.365),
    // the opening that the plate with the valves lies in
    cylinder(P.r + 0.022, 0.06, 'y', 48).translate(0, P.top - 0.396, 0),
    cylinder(0.05, 0.6, 'y', 20).translate(0, P.top, 0),
    ...[-1, 1].map((s) => cylinder(P.bilgeR, 0.9, 'y', 24).translate(0, -0.12, s * (P.bilge + 0.012))),
  );
  const plate = new THREE.Shape();
  plate.absarc(0, 0, P.r + 0.02, 0, Math.PI * 2, false);
  plate.holes.push(circleHole(0, 0, 0.0465));
  const seat = plateZ(plate, 0, 0.03, 0, 24).rotateX(-Math.PI / 2).translate(0, P.top - 0.4105, 0);
  const valves: G[] = [seat];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    valves.push(cylinder(0.058, 0.014, 'y', 20).translate(0.19 * Math.cos(a), P.top - 0.373, 0.19 * Math.sin(a)), cylinder(0.02, 0.05, 'y', 12).translate(0.19 * Math.cos(a), P.top - 0.342, 0.19 * Math.sin(a)));
  }
  const ram = merge([latheY([[P.top + 0.1005, 0.0462], [P.top + 0.1005, 0.085], [P.top + 0.16, 0.085], [P.top + 0.16, 0.0462], [P.top + 0.1005, 0.0462]], 24), cylinder(0.12, 0.22, 'y', 28).translate(0.24, P.top + 0.21, 0.2), new THREE.SphereGeometry(0.12, 24, 12).translate(0.24, P.top + 0.32, 0.2)]);
  return { body: at(body), ram: at(ram), valves: at(merge(valves)) };
}
/** From the bottom of the condenser to the air pump, and from the hot well back to the boilers' feed pump. */
export const condensatePath = (): THREE.Vector3[] => [v3(C.x, C.y - C.r - 0.2, 2.55), v3(C.x, 0.12, 2.55), v3(C.x + 0.03, -0.32, 2.64), v3(C.x + 0.32, -0.56, 3.0), v3(l.PUMP.x + 0.46, -0.62, 3.5), v3(l.PUMP.x + 0.46, -0.62, l.PUMP.z - 0.3), v3(l.PUMP.x + 0.38, -0.62, l.PUMP.z - 0.06)];
export const feedPath = (): THREE.Vector3[] => [v3(l.PUMP.x - 0.4, l.PUMP.top - 0.1, l.PUMP.z + 0.1), v3(l.PUMP.x - 0.52, l.PUMP.top - 0.1, l.PUMP.z + 0.1), v3(l.PUMP.x - 0.64, l.PUMP.top - 0.28, l.PUMP.z + 0.1), v3(l.PUMP.x - 0.64, -0.6, l.PUMP.z + 0.1), v3(l.PUMP.x - 0.64, -0.8, l.PUMP.z + 0.35), v3(l.PUMP.x - 0.64, -0.82, 6.9)];
export function pumpPipesGeometry(): G {
  return merge([sweepPipe(condensatePath(), 0.095, 0.08, 40, 20), sweepPipe(feedPath(), 0.05, 0.04, 50, 16), cylinder(0.17, 0.035, 'y', 24).translate(C.x, C.y - C.r - 0.2275, 2.55)]);
}

// ───────────────────────────── circulating pump ─────────────────────────────

export const CIRC = { x: -2.35, y: -0.42, z: -1.95, r: 0.42 };
/** The circulating pump: a centrifugal pump with a small steam engine of its own. */
export function circulatingPumpGeometry(): { casing: G; engine: G; wheel: G } {
  const P = CIRC;
  const at = (g: G) => g.translate(P.x, P.y, P.z);
  // a snail shell: rings of growing size round the wheel
  const volute: THREE.Vector3[] = [];
  for (let i = 0; i <= 28; i++) {
    const a = -Math.PI / 2 - (i / 28) * Math.PI * 1.9;
    volute.push(v3(0, P.r * (0.86 + 0.14 * (i / 28)) * Math.sin(a), P.r * (0.86 + 0.14 * (i / 28)) * Math.cos(a)));
  }
  const casing = merge([sweepRod(volute, (t) => 0.075 + 0.085 * t, 56, 18), cylinder(P.r * 0.8, 0.16, 'x', 40), cylinder(0.2, 0.3, 'x', 28).translate(-0.16, 0, 0), block(-0.16, 0.16, l.BED.bottom - P.y + 0.0004, -0.3, -0.4, 0.4)]);
  const engine = merge([
    block(0.36, 0.86, l.BED.bottom - P.y + 0.0005, -0.36, -0.3, 0.3),
    ...[-0.2, 0.2].map((z) => block(0.52, 0.7, -0.37, 0.62, z - 0.045, z + 0.045)),
    cylinder(0.15, 0.36, 'y', 32).translate(0.61, 0.8, 0),
    cylinder(0.175, 0.03, 'y', 32).translate(0.61, 0.995, 0),
    cylinder(0.175, 0.03, 'y', 32).translate(0.61, 0.6, 0),
    cylinder(0.07, 0.3, 'y', 20).translate(0.61, 0.8, 0.22),
  ]);
  const wheel = merge([cylinder(0.045, 0.75, 'x', 20).translate(0.4, 0, 0), wheelGeometry(0.29, 0.032, 5).rotateY(Math.PI / 2).translate(0.94, 0, 0), cylinder(0.03, 0.09, 'x', 14).translate(0.61, 0.09, 0), block(0.55, 0.58, -0.09, 0.13, -0.045, 0.045), block(0.64, 0.67, -0.09, 0.13, -0.045, 0.045)]);
  return { casing: at(casing), engine: at(engine), wheel };
}
/** Sea water: in through the ship's side, through the pump, to the lower half of the forward box, out of the upper half and over the side. */
export const seaPath = (): { suction: THREE.Vector3[]; delivery: THREE.Vector3[]; out: THREE.Vector3[] } => {
  const x = C.x - C.r - 0.16;
  const z = C.z0 - 0.0335 - C.head * 0.32;
  return {
    suction: [v3(-3.25, -0.42, -2.6), v3(-3.0, -0.42, -2.6), v3(-2.86, -0.42, -2.45), v3(-2.84, -0.42, -2.1), v3(-2.75, -0.42, -1.95), v3(CIRC.x - 0.3, -0.42, CIRC.z)],
    delivery: [v3(CIRC.x, CIRC.y - 0.32, CIRC.z + 0.26), v3(CIRC.x - 0.05, CIRC.y - 0.1, CIRC.z + 0.52), v3(CIRC.x - 0.3, 0.1, CIRC.z + 0.72), v3(x - 0.18, 0.62, z - 0.2), v3(x - 0.2, C.y - 0.38, z - 0.04), v3(x - 0.1, C.y - 0.3, z), v3(x + 0.02, C.y - 0.3, z)],
    out: [v3(x + 0.02, C.y + 0.3, z), v3(x - 0.12, C.y + 0.3, z), v3(x - 0.22, C.y + 0.42, z), v3(x - 0.24, 2.3, z - 0.1), v3(x - 0.26, 2.5, z - 0.3), v3(x - 0.3, 2.55, z - 0.8), v3(-3.45, 2.5, z - 1.0)],
  };
};
export function seaPipesGeometry(): G {
  const s = seaPath();
  return merge([sweepPipe(s.suction, 0.17, 0.15, 36, 22), sweepPipe(s.delivery, 0.165, 0.145, 48, 22), sweepPipe(s.out, 0.165, 0.145, 48, 22)]);
}

// ───────────────────────────── the place it is worked from ─────────────────────────────

/** middle of the throttle's hand wheel, of the reversing lever, the telegraph's dial and the board of gauges */
export const PLACES = {
  throttle: v3(1.98, 1.02, -0.36),
  lever: v3(1.72, 0.92, 0.18),
  telegraph: v3(2.2, 0.98, 1.62),
  gauges: v3(1.4, 2.32, 0.95),
};
/** Rod from the throttle's hand wheel up the front column to the valve, and the brackets that carry it. */
export function throttleGearGeometry(): { rods: G; wheel: G } {
  const p = PLACES.throttle;
  const top = v3(0.45, l.THROTTLE.y - 0.02, l.THROTTLE.z - 0.55);
  const foot = v3(1.62, 1.06, -0.6);
  return {
    rods: merge([sweepRod([foot, v3(1.42, 2.4, -1.0), top], 0.021, 24, 12), cylinder(0.05, 0.08, 'y', 14).translate(foot.x, foot.y, foot.z), block(top.x - 0.5, top.x + 0.03, top.y - 0.028, top.y + 0.028, top.z - 0.028, top.z + 0.028), sweepRod([v3(foot.x, foot.y - 0.02, foot.z), v3(p.x - 0.16, p.y, p.z - 0.06), v3(p.x, p.y, p.z)], 0.022, 14, 12), block(1.36, p.x - 0.05, p.y - 0.18, p.y - 0.12, -0.34, -0.26), block(p.x - 0.12, p.x - 0.05, p.y - 0.18, p.y + 0.05, -0.41, -0.26)]),
    wheel: wheelGeometry(0.27, 0.019, 6).rotateY(Math.PI / 2),
  };
}
/** The lever that sets the reversing engine going, about its pin. */
export function reversingLeverGeometry(): { stand: G; lever: G } {
  const p = PLACES.lever;
  return { stand: merge([block(1.36, p.x + 0.04, p.y - 0.07, p.y + 0.03, p.z - 0.1, p.z - 0.035), plateX(quadrant(0.34, 0.03), p.x + 0.0, p.x + 0.022).translate(0, p.y, p.z)]), lever: merge([cylinder(0.05, 0.07, 'x', 20), block(-0.012, 0.012, 0.02, 0.46, -0.02, 0.02), cylinder(0.026, 0.15, 'y', 14).translate(0, 0.5, 0)]) };
}
const quadrant = (r: number, w: number): THREE.Shape => {
  const s = new THREE.Shape();
  s.absarc(0, 0, r + w, Math.PI / 2 - 0.85, Math.PI / 2 + 0.85, false);
  s.absarc(0, 0, r - w, Math.PI / 2 + 0.85, Math.PI / 2 - 0.85, true);
  s.closePath();
  return s;
};
/** The bridge's telegraph: a brass drum on a pillar, about the middle of its dial, which looks to starboard, where the engineer stands. */
export function telegraphGeometry(): { pillar: G; drum: G; pointer: G; handle: G } {
  const y0 = l.STATION.y - PLACES.telegraph.y;
  return {
    pillar: latheY([[y0 + 0.0004, 0], [y0 + 0.0004, 0.16], [y0 + 0.03, 0.16], [y0 + 0.06, 0.07], [-0.3, 0.048], [-0.18, 0.062], [-0.17, 0]], 32),
    drum: merge([cylinder(0.2, 0.13, 'x', 44), new THREE.TorusGeometry(0.2, 0.014, 12, 44).rotateY(Math.PI / 2).translate(-0.065, 0, 0), new THREE.TorusGeometry(0.2, 0.014, 12, 44).rotateY(Math.PI / 2).translate(0.065, 0, 0)]),
    pointer: merge([plateX(polygon([[-0.02, -0.03], [0.02, -0.03], [0.006, 0.145], [-0.006, 0.145]]), 0.073, 0.079), cylinder(0.022, 0.02, 'x', 16).translate(0.077, 0, 0)]),
    handle: merge([cylinder(0.03, 0.03, 'x', 18).translate(0.094, 0, 0), block(0.088, 0.1, 0, 0.27, -0.012, 0.012), cylinder(0.018, 0.09, 'x', 14).translate(0.12, 0.27, 0)]),
  };
}
/** The dials: boiler, HP chest, MP and LP receivers, vacuum. Middle of each, and its radius. */
export const DIALS = [-0.52, -0.26, 0, 0.26, 0.52].map((z) => v3(PLACES.gauges.x + 0.034, PLACES.gauges.y, PLACES.gauges.z + z));
export const DIAL_R = 0.105;
export function gaugeBoardGeometry(): { board: G; rims: G } {
  const p = PLACES.gauges;
  return {
    board: merge([block(p.x - 0.02, p.x, p.y - 0.17, p.y + 0.17, p.z - 0.68, p.z + 0.68), block(1.05, p.x - 0.019, p.y - 0.03, p.y + 0.03, p.z - 0.62, p.z - 0.56), block(1.05, p.x - 0.019, p.y - 0.03, p.y + 0.03, p.z + 0.56, p.z + 0.62), block(1.02, 1.08, p.y - 0.035, p.y + 0.035, 0.2, 1.72)]),
    rims: merge(DIALS.map((d) => latheZ([[0, DIAL_R - 0.012], [0, DIAL_R + 0.012], [0.034, DIAL_R + 0.012], [0.042, DIAL_R], [0.034, DIAL_R - 0.012], [0, DIAL_R - 0.012]], 32).rotateY(Math.PI / 2).translate(p.x + 0.0004, d.y, d.z))),
  };
}
/** Oil boxes on the front of the cylinders' feet, and the pipes that lead down from them. */
export function oilersGeometry(): { boxes: G; pipes: G } {
  const boxes: G[] = [];
  const pipes: G[] = [];
  for (const z of l.CYL.z) {
    const x = 0.66;
    const q = z - 0.4;
    boxes.push(block(x - 0.07, x + 0.07, 3.46, 3.6, q - 0.08, q + 0.08), block(x - 0.075, x + 0.075, 3.6, 3.615, q - 0.085, q + 0.085), block(x - 0.02, x + 0.02, 3.6, l.CYL.foot + 0.05, q - 0.06, q - 0.04), block(x - 0.02, x + 0.02, l.CYL.foot - 0.03, l.CYL.foot + 0.05, q - 0.06, z - 0.2));
    for (const i of [-1, 0, 1]) pipes.push(sweepRod([v3(x - 0.04 + i * 0.03, 3.47, q + i * 0.05), v3(x - 0.02 + i * 0.03, 3.3, q + i * 0.05), v3(0.62 + i * 0.04, 2.9, z - 0.33 + i * 0.02), v3(0.72 + i * 0.05, 1.3, z - 0.36), v3(0.9 + i * 0.04, 0.5, z - 0.4 - i * 0.02)], 0.0075, 30, 6));
  }
  return { boxes: merge(boxes), pipes: merge(pipes) };
}
