import * as THREE from 'three';
import { box, crisp, cylinder, extrude, merge, rodBetween, v3 } from '../../../core/geom';
import { latheY } from './chamber';
import { DEFLECTOR, STAND, Y } from './layout';
import { TANK_BOTTOM } from './plumbing';

/**
 * The vertical test stand: four columns, a deck carrying the run tanks, the
 * thrust beam the engine hangs from with its load cells, the helium bottles
 * on the pad, and the flame deflector that turns the exhaust away.
 */

const deckTop = Y.deck + STAND.deckThickness;
const colTop = STAND.top;

export function frameGeometry(): { steel: THREE.BufferGeometry; deck: THREE.BufferGeometry; rails: THREE.BufferGeometry } {
  const c = STAND.column;
  const parts: THREE.BufferGeometry[] = [];
  for (const p of STAND.columns) parts.push(box(c, colTop - Y.floor - 0.003, c).translate(p.x, (colTop + Y.floor + 0.003) / 2, p.z));
  // main beams along X under the deck, cross beams along Z on the column heads
  const b = STAND.beam;
  const yb = Y.deck - 0.0005 - b.h / 2;
  for (const s of [-1, 1]) parts.push(box(4.12, b.h, b.w).translate(0, yb, s * STAND.beamZ));
  for (const s of [-1, 1]) parts.push(box(b.w, b.h, 3.16).translate(s * 1.9, yb, 0));
  // braces on the back and the two sides; the front is left open to see the engine
  const brace = (a: THREE.Vector3, z: THREE.Vector3) => parts.push(rodBetween(a, z, 0.035, 10));
  const tiers = [Y.floor + 0.4, -3.2, Y.deck - b.h - 0.2];
  for (let t = 0; t < tiers.length - 1; t++) {
    const y0 = tiers[t];
    const y1 = tiers[t + 1];
    brace(v3(-1.9, y0, -1.5), v3(1.9, y1, -1.5));
    brace(v3(1.9, y0, -1.5), v3(-1.9, y1, -1.5));
    for (const s of [-1, 1]) {
      brace(v3(s * 1.9, y0, -1.5), v3(s * 1.9, y1, 1.5));
      brace(v3(s * 1.9, y0, 1.5), v3(s * 1.9, y1, -1.5));
    }
  }
  const steel = merge(parts);

  // the deck plate, with an opening over the engine for the feed lines
  const outline = new THREE.Shape();
  outline.moveTo(-2.06, 2.55);
  outline.lineTo(2.06, 2.55);
  outline.lineTo(2.06, -1.38);
  outline.lineTo(-2.06, -1.38);
  outline.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-0.45, 0.55);
  hole.lineTo(-0.45, -0.55);
  hole.lineTo(1.45, -0.55);
  hole.lineTo(1.45, 0.55);
  hole.closePath();
  outline.holes.push(hole);
  // the shape's y is -z on the stand; extruded upward
  const deck = extrude(outline, STAND.deckThickness, 0, 4).rotateX(-Math.PI / 2).translate(0, Y.deck, 0);

  // a handrail round the open edges of the deck
  const rails: THREE.BufferGeometry[] = [];
  const front = 1.33;
  const corners = [v3(-2.0, 0, -2.5), v3(-2.0, 0, front), v3(2.0, 0, front), v3(2.0, 0, -2.5)];
  for (let i = 0; i < corners.length - 1; i++) {
    const a = corners[i];
    const z = corners[i + 1];
    const n = Math.max(2, Math.round(a.distanceTo(z) / 1.1));
    for (let k = 0; k <= n; k++) {
      const p = a.clone().lerp(z, k / n);
      if (i > 0 && k === 0) continue;
      rails.push(cylinder(0.022, 1.05, 'y', 10).translate(p.x, deckTop + 0.5255, p.z));
    }
    for (const h of [0.5, 1.03]) rails.push(rodBetween(v3(a.x, deckTop + h, a.z), v3(z.x, deckTop + h, z.z), 0.02, 10));
  }
  return { steel, deck, rails: merge(rails) };
}

/** The thrust beam the gimbal hangs from, and the two load cells that weigh its push against the main beams. */
export function thrustBeamGeometry(): { beam: THREE.BufferGeometry; cells: THREE.BufferGeometry } {
  const top = Y.deck - STAND.beam.h - 0.001;
  const beam = box(0.18, top - 0.08 - Y.adapter - 0.001, 1.66).translate(0, (top - 0.08 + Y.adapter + 0.001) / 2, 0);
  const cells: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    cells.push(cylinder(0.05, 0.078, 'y', 24).translate(0, top - 0.0395, s * STAND.beamZ));
    cells.push(cylinder(0.062, 0.012, 'y', 24).translate(0, top - 0.0795 + 0.006 + 0.0005, s * STAND.beamZ));
  }
  return { beam, cells: merge(cells) };
}

/** A vertical tank: a cylinder with hemispherical ends, standing on four legs. */
function tank(x: number, z: number, r: number, h: number): { shell: THREE.BufferGeometry; legs: THREE.BufferGeometry; bands: THREE.BufferGeometry } {
  const prof: [number, number][] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    prof.push([TANK_BOTTOM + r - r * Math.cos(a), r * Math.sin(a)]);
  }
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    prof.push([TANK_BOTTOM + h - r + r * Math.sin(a), r * Math.cos(a)]);
  }
  const shell = crisp(latheY(prof, 72).translate(x, 0, z), 0.6);
  const legs: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    const foot = v3(x + 0.82 * r * Math.cos(a), deckTop + 0.0005, z + 0.82 * r * Math.sin(a));
    const knee = v3(x + 0.7 * r * Math.cos(a), TANK_BOTTOM + r * (1 - Math.cos(Math.asin(0.7))) + 0.02, z + 0.7 * r * Math.sin(a));
    legs.push(rodBetween(foot, knee, 0.05, 12));
    legs.push(cylinder(0.11, 0.02, 'y', 16).translate(foot.x, deckTop + 0.0105, foot.z));
  }
  const bands: THREE.BufferGeometry[] = [];
  for (const f of [0.32, 0.68]) {
    const y = TANK_BOTTOM + r + (h - 2 * r) * f;
    bands.push(latheY([[y + 0.03, r + 0.0006], [y + 0.03, r + 0.02], [y - 0.03, r + 0.02], [y - 0.03, r + 0.0006]], 72).translate(x, 0, z));
  }
  return { shell, legs: merge(legs), bands: merge(bands) };
}

export function tanksGeometry(): { lox: ReturnType<typeof tank>; fuel: ReturnType<typeof tank> } {
  const L = STAND.loxTank;
  const F = STAND.fuelTank;
  return { lox: tank(L.x, L.z, L.r, L.h), fuel: tank(F.x, F.z, F.r, F.h) };
}

/** The helium bank on the pad: a rack of tall bottles with their header. */
export function heliumGeometry(): { bottles: THREE.BufferGeometry; rack: THREE.BufferGeometry } {
  const H = STAND.helium;
  const bottles: THREE.BufferGeometry[] = [];
  const rack: THREE.BufferGeometry[] = [];
  const spots: THREE.Vector3[] = [];
  for (let k = 0; k < H.count; k++) spots.push(v3(H.x + (k % 3) * 0.46 - 0.46, Y.floor, H.z + Math.floor(k / 3) * 0.46 - 0.23));
  for (const p of spots) {
    const r = H.r;
    const prof: [number, number][] = [[Y.floor + 0.002, 0]];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * (Math.PI / 2);
      prof.push([Y.floor + 0.002 + r - r * Math.cos(a), r * Math.sin(a)]);
    }
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * (Math.PI / 2);
      prof.push([Y.floor + H.h - r + r * Math.sin(a), r * Math.cos(a) * 0.999 + 0.0001]);
    }
    prof.push([Y.floor + H.h + 0.05, 0.03], [Y.floor + H.h + 0.05, 0]);
    bottles.push(latheY(prof, 32).translate(p.x, 0, p.z));
  }
  // a frame round the bottles and the header along their tops
  const x0 = H.x - 0.72;
  const x1 = H.x + 0.72;
  const z0 = H.z - 0.48;
  const z1 = H.z + 0.48;
  for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) rack.push(box(0.06, 1.6, 0.06).translate(x, Y.floor + 0.802, z));
  for (const y of [0.5, 1.6]) {
    rack.push(box(x1 - x0 + 0.06, 0.05, 0.05).translate(H.x, Y.floor + y, z0));
    rack.push(box(x1 - x0 + 0.06, 0.05, 0.05).translate(H.x, Y.floor + y, z1));
    rack.push(box(0.05, 0.05, z1 - z0 - 0.06).translate(x0, Y.floor + y, H.z));
    rack.push(box(0.05, 0.05, z1 - z0 - 0.06).translate(x1, Y.floor + y, H.z));
  }
  rack.push(rodBetween(v3(H.x - 0.58, Y.floor + H.h + 0.08, H.z), v3(H.x + 0.58, Y.floor + H.h + 0.08, H.z), 0.025, 12));
  for (const p of spots) rack.push(rodBetween(v3(p.x, Y.floor + H.h + 0.04, p.z), v3(p.x, Y.floor + H.h + 0.08, H.z), 0.012, 8));
  return { bottles: merge(bottles), rack: merge(rack) };
}

/**
 * The flame deflector: a curved steel ramp under the engine that turns the
 * exhaust through a right angle and sends it out behind the stand, between
 * two low concrete walls.
 */
export function deflectorGeometry(): { ramp: THREE.BufferGeometry; walls: THREE.BufferGeometry } {
  const D = DEFLECTOR;
  const floor = Y.floor + 0.002;
  const a0 = 0.12;
  const shape = new THREE.Shape();
  // the profile in the stand's (z, y), drawn with x = -z so that it extrudes the right way round
  const pt = (a: number) => [-(D.cz + D.r * Math.sin(a)), D.cy - D.r * Math.cos(a)] as const;
  const lip = pt(D.aTop);
  shape.moveTo(lip[0], floor);
  shape.lineTo(lip[0], lip[1]);
  const steps = 40;
  for (let i = 1; i <= steps; i++) {
    const [x, y] = pt(D.aTop + ((a0 - D.aTop) * i) / steps);
    shape.lineTo(x, y);
  }
  shape.lineTo(pt(a0)[0], floor);
  shape.closePath();
  const ramp = extrude(shape, 2 * D.halfWidth, 0, 4)
    .rotateY(Math.PI / 2)
    .translate(-D.halfWidth, 0, 0);
  const walls: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) walls.push(box(0.3, 1.2, 4.6).translate(s * (D.halfWidth + 0.1505), floor + 0.6, -1.6));
  return { ramp: crisp(ramp, 0.3), walls: merge(walls) };
}
