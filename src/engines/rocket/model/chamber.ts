import * as THREE from 'three';
import { box, crisp, cylinder, latheX, merge, signedVolume } from '../../../core/geom';
import {
  DOME,
  FUEL_INLET_Y,
  INJECTOR,
  R_CHAMBER,
  R_EXIT,
  TAU,
  WALL,
  WALL_TOTAL,
  Y,
  Y_EXIT,
  chamberContour,
  extensionContour,
  radiusAt,
} from './layout';

/**
 * The thrust chamber: injector, oxygen dome, the copper liner with its
 * cooling channels, the closeout over them, the manifolds the fuel enters and
 * leaves by, the gimbal, and the bolted-on vacuum extension.
 */

/** Solid of revolution about the engine (Y) axis. Profile points are [y, radius]. */
export const latheY = (profile: [number, number][], segments = 96): THREE.BufferGeometry => latheX(profile, segments).rotateZ(Math.PI / 2);

/** A ring in a horizontal plane, of round section: for manifolds and bands. */
export const ringY = (y: number, r: number, tube: number, radial = 16, tubular = 96): THREE.BufferGeometry =>
  new THREE.TorusGeometry(r, tube, radial, tubular).rotateX(Math.PI / 2).translate(0, y, 0);

/** Points on the angle a about the Y axis, measured from +X toward -Z. */
const at = (r: number, a: number, y: number, out: number[]) => out.push(r * Math.cos(a), y, -r * Math.sin(a));

/** Flip every triangle of a geometry if its volume comes out negative, so its faces point outward. */
function outward(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (signedVolume(g) >= 0) return g;
  const idx = g.index!.array as Uint32Array;
  for (let i = 0; i < idx.length; i += 3) {
    const t = idx[i + 1];
    idx[i + 1] = idx[i + 2];
    idx[i + 2] = t;
  }
  return g;
}

function indexed(pos: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/** The liner's stations: the gas-side contour, with the liner carried up round the injector plate. */
export function linerStations(): [number, number][] {
  return [[Y.domeBase - 0.0005, R_CHAMBER], ...chamberContour()];
}

/**
 * The copper liner: smooth inside, and on the outside a ring of lands with
 * the cooling channels milled between them, following the contour from the
 * injector to the exit. One closed solid.
 */
export function linerGeometry(stations = linerStations()): THREE.BufferGeometry {
  const N = WALL.count;
  const pitch = TAU / N;
  const landA = pitch * WALL.land;
  const pos: number[] = [];
  const idx: number[] = [];
  const perRing = 6 * N;
  // each ring: for every channel, four points on the castellated outside, then two on the smooth inside
  for (const [y, r] of stations) {
    const rg = r + WALL.hot;
    const rl = rg + WALL.channel;
    for (let k = 0; k < N; k++) {
      const a = k * pitch;
      at(rl, a, y, pos);
      at(rl, a + landA, y, pos);
      at(rg, a + landA, y, pos);
      at(rg, a + pitch, y, pos);
      at(r, a, y, pos);
      at(r, a + landA, y, pos);
    }
  }
  const v = (ring: number, k: number, j: number) => ring * perRing + ((k + N) % N) * 6 + j;
  const S = stations.length;
  for (let i = 0; i < S - 1; i++) {
    for (let k = 0; k < N; k++) {
      // the outside, round the castellation: land top, channel side, channel floor, next land's side
      const outer = [v(i, k, 0), v(i, k, 1), v(i, k, 2), v(i, k, 3), v(i, k + 1, 0)];
      const outerB = [v(i + 1, k, 0), v(i + 1, k, 1), v(i + 1, k, 2), v(i + 1, k, 3), v(i + 1, k + 1, 0)];
      for (let j = 0; j < 4; j++) idx.push(outer[j], outerB[j], outer[j + 1], outer[j + 1], outerB[j], outerB[j + 1]);
      const inner = [v(i, k, 4), v(i, k, 5), v(i, k + 1, 4)];
      const innerB = [v(i + 1, k, 4), v(i + 1, k, 5), v(i + 1, k + 1, 4)];
      for (let j = 0; j < 2; j++) idx.push(inner[j], inner[j + 1], innerB[j], inner[j + 1], innerB[j + 1], innerB[j]);
    }
  }
  // the two end faces: between the smooth inside and the castellated outside
  const cap = (i: number, up: boolean) => {
    for (let k = 0; k < N; k++) {
      const I0 = v(i, k, 4);
      const I1 = v(i, k, 5);
      const I2 = v(i, k + 1, 4);
      const O0 = v(i, k, 0);
      const O1 = v(i, k, 1);
      const O2 = v(i, k, 2);
      const O3 = v(i, k, 3);
      const O4 = v(i, k + 1, 0);
      const tris = [
        [I0, O0, O1],
        [I0, O1, I1],
        [I1, O1, O2],
        [I1, O2, O3],
        [I1, O3, I2],
        [I2, O3, O4],
      ];
      for (const [a, b, c] of tris) up ? idx.push(a, b, c) : idx.push(a, c, b);
    }
  };
  cap(0, true);
  cap(S - 1, false);
  return crisp(outward(indexed(pos, idx)), 0.5);
}

/** The kerosene in the cooling channels: one thin solid in each channel, kept clear of the copper by a hair. */
export function coolantGeometry(stations = linerStations()): THREE.BufferGeometry {
  const N = WALL.count;
  const pitch = TAU / N;
  const landA = pitch * WALL.land;
  const parts: THREE.BufferGeometry[] = [];
  const e = 0.0004;
  for (let k = 0; k < N; k++) {
    const pos: number[] = [];
    const idx: number[] = [];
    for (const [y, r] of stations) {
      const rg = r + WALL.hot + e;
      const rt = r + WALL.hot + WALL.channel + WALL.gap - e;
      const a0 = k * pitch + landA + e / rg;
      const a1 = (k + 1) * pitch - e / rg;
      at(rg, a0, y, pos);
      at(rt, a0, y, pos);
      at(rt, a1, y, pos);
      at(rg, a1, y, pos);
    }
    const S = stations.length;
    for (let i = 0; i < S - 1; i++) {
      for (let j = 0; j < 4; j++) {
        const a = i * 4 + j;
        const b = i * 4 + ((j + 1) % 4);
        idx.push(a, a + 4, b, b, a + 4, b + 4);
      }
    }
    idx.push(0, 1, 2, 0, 2, 3);
    const last = (S - 1) * 4;
    idx.push(last, last + 2, last + 1, last, last + 3, last + 2);
    parts.push(outward(indexed(pos, idx)));
  }
  return merge(parts);
}

/** The closeout: a smooth shell over the lands, from the top of the chamber to the exit. */
export function closeoutGeometry(stations = linerStations()): THREE.BufferGeometry {
  const r0 = WALL.hot + WALL.channel + WALL.gap;
  const inside = stations.map(([y, r]) => [y, r + r0] as [number, number]);
  const outside = stations.map(([y, r]) => [y, r + r0 + WALL.closeout] as [number, number]).reverse();
  return crisp(latheY([...inside, ...outside], 120), 0.5);
}

/** The hot gas inside the chamber and the bell, a hair inside the copper. */
export function gasGeometry(contour = chamberContour()): THREE.BufferGeometry {
  const prof: [number, number][] = [[Y.injector - 0.001, 0]];
  for (const [y, r] of contour) prof.push([Math.max(y, Y_EXIT + 0.001), r - 0.0015]);
  prof.push([Y_EXIT + 0.001, 0]);
  return latheY(prof, 72);
}

/** The bands round the bell that stiffen it against the side loads of a separating flow. */
export function hatbandGeometry(contour = chamberContour()): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const y of [Y.throat - 0.34, Y.throat - 0.66, Y.throat - 0.95]) {
    const r = (yy: number) => radiusAt(contour, yy) + WALL_TOTAL + 0.0008;
    const h = 0.018;
    parts.push(
      latheY(
        [
          [y + h, r(y + h)],
          [y + h, r(y + h) + 0.012],
          [y - h, r(y - h) + 0.012],
          [y - h, r(y - h)],
        ],
        96,
      ),
    );
  }
  return merge(parts);
}

/** The fuel manifolds: one round the bell near the exit where the kerosene goes in, one at the top where it comes out to the injector. */
export function manifoldGeometry(contour = chamberContour()): { inlet: THREE.BufferGeometry; outlet: THREE.BufferGeometry } {
  const rIn = radiusAt(contour, FUEL_INLET_Y) + WALL_TOTAL + 0.042;
  const inlet = ringY(FUEL_INLET_Y, rIn, 0.04, 16, 120);
  const outlet = ringY(Y.domeBase - 0.04, R_CHAMBER + WALL_TOTAL + 0.034, 0.033, 16, 96);
  return { inlet, outlet };
}

/** The manifold rings' radii, for the pipes and flows that join them. */
export const INLET_RING = () => radiusAt(chamberContour(), FUEL_INLET_Y) + WALL_TOTAL + 0.042;
export const OUTLET_RING = R_CHAMBER + WALL_TOTAL + 0.034;

/**
 * The injector plate: concentric rings of oxygen and fuel holes, shown as
 * grooves in the face, and the baffles that stand out from the face to keep
 * the chamber from ringing.
 */
export function injectorGeometry(): { plate: THREE.BufferGeometry; baffles: THREE.BufferGeometry } {
  const rP = R_CHAMBER - 0.0006;
  const prof: [number, number][] = [[INJECTOR.top - 0.0005, 0], [INJECTOR.top - 0.0005, rP], [INJECTOR.face, rP]];
  // grooves from the outside in
  const n = INJECTOR.rings;
  for (let i = 0; i < n; i++) {
    const rc = rP - 0.025 - i * ((rP - 0.05) / n);
    prof.push([INJECTOR.face, rc + 0.005], [INJECTOR.face + 0.004, rc + 0.003], [INJECTOR.face + 0.004, rc - 0.003], [INJECTOR.face, rc - 0.005]);
  }
  prof.push([INJECTOR.face, 0]);
  const plate = crisp(latheY(prof, 96), 0.5);
  const parts: THREE.BufferGeometry[] = [];
  const d = INJECTOR.baffleDepth;
  const hubR = 0.07;
  parts.push(latheY([[INJECTOR.face + 0.001, hubR], [INJECTOR.face + 0.001, hubR + 0.012], [INJECTOR.face - d, hubR + 0.012], [INJECTOR.face - d, hubR]], 48));
  for (let k = 0; k < INJECTOR.baffles; k++) {
    const len = rP - 0.004 - (hubR + 0.012);
    const b = box(len, d + 0.001, 0.012).translate(hubR + 0.012 + len / 2 - 0.0005, INJECTOR.face - d / 2 + 0.0005, 0);
    parts.push(b.rotateY((k / INJECTOR.baffles) * TAU + 0.3));
  }
  return { plate, baffles: merge(parts) };
}

/** The oxygen dome over the injector, a hollow cap, and the liquid oxygen in it. */
export function domeGeometry(): { dome: THREE.BufferGeometry; lox: THREE.BufferGeometry } {
  const b = Y.domeBase + 0.0005;
  const rO = DOME.r;
  const rI = R_CHAMBER - 0.012;
  const dome = crisp(
    latheY(
      [
        [DOME.top, 0],
        [DOME.top, 0.09],
        [DOME.top - 0.016, 0.17],
        [DOME.top - 0.045, 0.232],
        [DOME.top - 0.075, rO],
        [b, rO],
        [b, rI],
        [b + 0.04, rI],
        [DOME.top - 0.045 - DOME.wall, 0.19],
        [DOME.top - 0.018 - DOME.wall, 0.12],
        [DOME.top - DOME.wall, 0],
      ],
      96,
    ),
    0.45,
  );
  const e = 0.0008;
  const lox = latheY(
    [
      [DOME.top - DOME.wall - e, 0],
      [DOME.top - 0.018 - DOME.wall - e, 0.12 - e],
      [DOME.top - 0.045 - DOME.wall - e, 0.19 - e],
      [b + 0.04, rI - e],
      [b + e, rI - e],
      [b + e, 0],
    ],
    72,
  );
  return { dome, lox };
}

/** The gimbal: a block on the dome, the cross pin, and the adapter that carries the thrust into the stand. */
export function gimbalGeometry(): { lower: THREE.BufferGeometry; pin: THREE.BufferGeometry; upper: THREE.BufferGeometry } {
  const lower = merge([cylinder(0.085, 0.03, 'y', 40).translate(0, DOME.top + 0.0155, 0), box(0.1, 0.07, 0.16).translate(0, DOME.top + 0.066, 0)]);
  const pin = cylinder(0.026, 0.24, 'x', 24).translate(0, Y.gimbal + 0.07, 0);
  const upper = merge([
    box(0.06, 0.12, 0.16).translate(-0.085, Y.gimbal + 0.0895, 0),
    box(0.06, 0.12, 0.16).translate(0.085, Y.gimbal + 0.0895, 0),
    box(0.26, 0.05, 0.22).translate(0, Y.adapter - 0.025, 0),
  ]);
  return { lower, pin, upper };
}

/** The radiation-cooled vacuum extension and its flange and stiffeners. */
export function extensionGeometry(): { skirt: THREE.BufferGeometry; rings: THREE.BufferGeometry } {
  const c = extensionContour();
  const t = 0.007;
  const top = Y_EXIT - 0.0008;
  const inside = c.map(([y, r], i) => [i === 0 ? top : y, r] as [number, number]);
  const outside = c.map(([y, r], i) => [i === 0 ? top : y, r + t] as [number, number]).reverse();
  const skirt = crisp(latheY([...inside, ...outside], 120), 0.5);
  const parts: THREE.BufferGeometry[] = [];
  // the flange that bolts to the end of the bell
  parts.push(latheY([[top - 0.0008, R_EXIT + t + 0.0006], [top - 0.0008, R_EXIT + WALL_TOTAL + 0.02], [top - 0.03, R_EXIT + WALL_TOTAL + 0.02], [top - 0.03, radiusAt(c, top - 0.03) + t + 0.0006]], 120));
  for (const f of [0.35, 0.68, 0.995]) {
    const y = Y_EXIT - f * Y.extension;
    const r = radiusAt(c, y) + t + 0.0006;
    parts.push(latheY([[y + 0.014, radiusAt(c, y + 0.014) + t + 0.0006], [y + 0.014, r + 0.014], [y - 0.014, r + 0.014], [y - 0.014, radiusAt(c, y - 0.014) + t + 0.0006]], 120));
  }
  return { skirt, rings: merge(parts) };
}
