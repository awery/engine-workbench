import * as THREE from 'three';
import { box, cylinder, extrude, hollow, latheX, merge, placed, rodBetween, sweepPipe, sweepRod, v3 } from '../../core/geom';

/**
 * What stands round a car engine on the test bed in place of the car:
 * radiator and electric fan, expansion bottle, intercooler, air box, fuel
 * tank, battery and control unit. Every piece is given by where it stands and
 * how large it is; the front of the engine looks along +z.
 */

/** A radiator: `x` is half its width without the tanks at its sides, `t` its thickness. */
export interface Radiator {
  z: number;
  t: number;
  x: number;
  y0: number;
  y1: number;
  tank: number;
}

/** Its two hoses lead off toward the engine from the ends `inlet` and `outlet` of their stubs. */
export function radiatorGeometry(r: Radiator, inlet: THREE.Vector3, outlet: THREE.Vector3): { core: THREE.BufferGeometry; tanks: THREE.BufferGeometry } {
  const h = r.y1 - r.y0;
  const yc = (r.y0 + r.y1) / 2;
  const fins: THREE.BufferGeometry[] = [placed(box(2 * r.x, h, r.t * 0.7), [0, yc, r.z])];
  const n = 18;
  for (let i = 0; i < n; i++) fins.push(placed(box(2 * r.x, 0.005, r.t), [0, r.y0 + ((i + 0.5) * h) / n, r.z]));
  const tanks: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) tanks.push(placed(box(r.tank, h + 0.02, r.t + 0.014), [s * (r.x + r.tank / 2), yc, r.z]));
  tanks.push(rodBetween(v3(inlet.x, inlet.y, r.z), inlet, 0.018, 16));
  tanks.push(rodBetween(v3(outlet.x, outlet.y, r.z), outlet, 0.018, 16));
  return { core: merge(fins), tanks: merge(tanks) };
}

export function hoseGeometry(path: THREE.Vector3[]): THREE.BufferGeometry {
  return sweepPipe(path, 0.02, 0.0158, 48, 18);
}

export interface Fan {
  y: number;
  z: number;
  r: number;
  blades: number;
}

/** The electric fan behind the radiator: its shroud and motor stand still, the rotor turns. */
export function fanGeometry(f: Fan, r: Radiator): { shroud: THREE.BufferGeometry; rotor: THREE.BufferGeometry } {
  const ring = sweepPipe([v3(0, f.y, f.z - 0.03), v3(0, f.y, r.z - r.t / 2)], f.r + 0.014, f.r + 0.009, 1, 56);
  const motor = placed(cylinder(0.042, 0.046, 'z', 24), [0, f.y, f.z - 0.034]);
  const struts = [0, 1, 2].map((k) => {
    const a = (k / 3) * Math.PI * 2 + 0.5;
    return rodBetween(v3(0.04 * Math.cos(a), f.y + 0.04 * Math.sin(a), f.z - 0.04), v3((f.r + 0.01) * Math.cos(a), f.y + (f.r + 0.01) * Math.sin(a), f.z - 0.03), 0.006, 6);
  });
  const parts: THREE.BufferGeometry[] = [cylinder(0.046, 0.028, 'z', 28)];
  const s = new THREE.Shape();
  s.moveTo(0.042, -0.018);
  s.quadraticCurveTo(0.11, -0.046, f.r, -0.028);
  s.lineTo(f.r, 0.032);
  s.quadraticCurveTo(0.1, 0.028, 0.042, 0.02);
  s.closePath();
  const blade = extrude(s, 0.003, 0, 8).translate(0, 0, -0.0015);
  for (let k = 0; k < f.blades; k++) parts.push(blade.clone().rotateX(0.5).rotateZ((k / f.blades) * Math.PI * 2));
  return { shroud: merge([ring, motor, ...struts]), rotor: merge(parts) };
}

/** An upright bottle of radius `r`, its floor at `y0`. */
export interface Bottle {
  x: number;
  y0: number;
  h: number;
  z: number;
  r: number;
}

/** Expansion bottle: where the coolant goes when it swells with heat, and where its level can be seen. */
export function bottleGeometry(b: Bottle, r: Radiator): { shell: THREE.BufferGeometry; cap: THREE.BufferGeometry; pipe: THREE.BufferGeometry } {
  const shell = sweepPipe([v3(b.x, b.y0, b.z), v3(b.x, b.y0 + b.h, b.z)], b.r, b.r - 0.003, 1, 32);
  const floor = placed(cylinder(b.r, 0.003, 'y', 32), [b.x, b.y0 - 0.0015, b.z]);
  // its underside a hair above the lid's: level with one another they would flicker
  const cap = placed(cylinder(0.022, 0.016, 'y', 16), [b.x, b.y0 + b.h + 0.0085, b.z]);
  const lid = placed(cylinder(b.r, 0.003, 'y', 32), [b.x, b.y0 + b.h + 0.0015, b.z]);
  const pipe = sweepRod([v3(r.x + r.tank / 2, r.y1 + 0.006, r.z), v3(r.x + 0.03, r.y1 + 0.03, r.z - 0.05), v3(b.x - 0.02, b.y0 + b.h + 0.03, b.z + 0.03), v3(b.x, b.y0 + b.h + 0.006, b.z)], 0.0045, 30, 8);
  return { shell: merge([shell, floor, lid]), cap, pipe };
}

/** Coolant in the expansion bottle: a unit-height column to be scaled to the level. */
export function bottleCoolantGeometry(b: Bottle): THREE.BufferGeometry {
  return cylinder(b.r - 0.004, 1, 'y', 28).translate(b.x, 0.5, b.z);
}

/** The intercooler in front: a core of flat tubes and fins between two end tanks. */
export function intercoolerGeometry(c: Radiator): { core: THREE.BufferGeometry; tanks: THREE.BufferGeometry } {
  const h = c.y1 - c.y0;
  const yc = (c.y0 + c.y1) / 2;
  const fins: THREE.BufferGeometry[] = [placed(box(2 * c.x, h, c.t * 0.7), [0, yc, c.z])];
  const n = 12;
  for (let i = 0; i < n; i++) fins.push(placed(box(2 * c.x, 0.006, c.t), [0, c.y0 + ((i + 0.5) * h) / n, c.z]));
  const tanks = [1, -1].map((s) => placed(box(c.tank, h + 0.02, c.t + 0.012), [s * (c.x + c.tank / 2), yc, c.z]));
  return { core: merge(fins), tanks: merge(tanks) };
}

/** An air box by its corners; the hose to the engine leaves through its floor at `outZ`. */
export interface AirBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
  outZ: number;
}

/** Air box with the filter element inside and a snorkel that takes its air from the front. */
export function airBoxGeometry(b: AirBox): { shell: THREE.BufferGeometry; element: THREE.BufferGeometry } {
  const cx = (b.x0 + b.x1) / 2;
  const cy = (b.y0 + b.y1) / 2;
  const cz = (b.z0 + b.z1) / 2;
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const d = b.z1 - b.z0;
  const outer = placed(box(w, h, d), [cx, cy, cz]);
  const inner = placed(box(w - 0.008, h - 0.008, d - 0.008), [cx, cy, cz]);
  const snorkel = sweepPipe([v3(cx - 0.03, cy, b.z1 - 0.002), v3(cx - 0.03, cy, b.z1 + 0.08)], 0.035, 0.031, 1, 24);
  const outlet = sweepPipe([v3(cx, b.y0 + 0.002, b.outZ), v3(cx, b.y0 - 0.012, b.outZ)], 0.037, 0.033, 1, 24);
  // a pleated paper panel lying across the box: the air comes in above it and leaves below
  const pleats: THREE.BufferGeometry[] = [];
  const n = 14;
  for (let i = 0; i < n; i++) pleats.push(placed(box(w - 0.02, 0.03, (d - 0.02) / n - 0.002), [cx, cy - 0.005, b.z0 + 0.01 + ((i + 0.5) * (d - 0.02)) / n]));
  return { shell: merge([hollow(outer, inner), snorkel, outlet]), element: merge(pleats) };
}

/** Where the air enters: in front of the snorkel. */
export function snorkelMouth(b: Omit<AirBox, 'outZ'>): THREE.Vector3 {
  return v3((b.x0 + b.x1) / 2 - 0.03, (b.y0 + b.y1) / 2, b.z1 + 0.08);
}

/** A fuel tank standing on legs, given by its middle and its size. */
export interface Tank {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  wall: number;
}

/** Where the fuel in a tank begins, and how high it stands when the tank is full. */
export const tankFuelLevel = (t: Tank) => ({ floor: t.y - t.h / 2 + t.wall, fullHeight: t.h - 2 * t.wall - 0.02 });

export function tankGeometry(t: Tank, floorY: number): { shell: THREE.BufferGeometry; cap: THREE.BufferGeometry; pump: THREE.BufferGeometry; frame: THREE.BufferGeometry } {
  const outer = placed(box(t.w, t.h, t.d), [t.x, t.y, t.z]);
  const inner = placed(box(t.w - 2 * t.wall, t.h - 2 * t.wall, t.d - 2 * t.wall), [t.x, t.y, t.z]);
  const top = t.y + t.h / 2;
  const cap = placed(cylinder(0.03, 0.018, 'y', 20), [t.x + 0.06, top + 0.009, t.z + 0.14]);
  // the electric lift pump stands in the fuel, which keeps it cool
  const pump = merge([placed(cylinder(0.022, 0.2, 'y', 18), [t.x - 0.05, t.y - 0.05, t.z - 0.12]), placed(cylinder(0.04, 0.01, 'y', 20), [t.x - 0.05, top + 0.005, t.z - 0.12]), placed(cylinder(0.03, 0.02, 'y', 16), [t.x - 0.05, tankFuelLevel(t).floor + 0.012, t.z - 0.12])]);
  // a hair below the tank: faces that lie on one another flicker
  const legs: THREE.BufferGeometry[] = [placed(box(t.w + 0.02, 0.01, t.d + 0.02), [t.x, t.y - t.h / 2 - 0.0055, t.z])];
  const bottom = t.y - t.h / 2 - 0.01;
  for (const sx of [1, -1]) for (const sz of [1, -1]) legs.push(placed(box(0.03, bottom - floorY, 0.03), [t.x + sx * (t.w / 2 - 0.015), (bottom + floorY) / 2, t.z + sz * (t.d / 2 - 0.015)]));
  return { shell: hollow(outer, inner), cap, pump, frame: merge(legs) };
}

/** Fuel in the tank: a unit-height block to be scaled to the level. */
export function tankFuelGeometry(t: Tank): THREE.BufferGeometry {
  return box(t.w - 2 * t.wall - 0.002, 1, t.d - 2 * t.wall - 0.002).translate(t.x, 0.5, t.z);
}

export interface Box {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
}

/** A battery, given by its middle and its size, on a tray hung off the bed's rail on the -x side. */
export function batteryGeometry(b: Box, floorY: number): { case: THREE.BufferGeometry; posts: THREE.BufferGeometry; tray: THREE.BufferGeometry } {
  const body = placed(box(b.w, b.h, b.d), [b.x, b.y, b.z]);
  const lid = placed(box(b.w + 0.006, 0.02, b.d + 0.006), [b.x, b.y + b.h / 2 - 0.012, b.z]);
  const posts = merge([-1, 1].map((s) => placed(cylinder(0.009, 0.02, 'y', 12), [b.x + 0.04, b.y + b.h / 2 + 0.01, b.z + s * 0.09])));
  // a tray hung off the bed's rail, with a leg at the outer corners
  const bottom = b.y - b.h / 2;
  const tray: THREE.BufferGeometry[] = [placed(box(b.w + 0.03, 0.01, b.d + 0.02), [b.x - 0.005, bottom - 0.005, b.z])];
  for (const s of [1, -1]) tray.push(placed(box(0.025, bottom - 0.01 - floorY, 0.025), [b.x - b.w / 2 - 0.0075, (bottom - 0.01 + floorY) / 2, b.z + s * (b.d / 2 - 0.0025)]));
  return { case: merge([body, lid]), posts, tray: merge(tray) };
}

/** The control unit in its finned case, on a post that stands on the bed's rail on the +x side. */
export function ecuGeometry(e: Box, bed: { x: number; top: number }): { box: THREE.BufferGeometry; post: THREE.BufferGeometry } {
  const body = placed(box(e.w, e.h, e.d), [e.x, e.y, e.z]);
  const ribs = Array.from({ length: 7 }, (_, k) => placed(box(0.008, e.h - 0.02, 0.006), [e.x + e.w / 2 + 0.004, e.y, e.z - e.d / 2 + 0.025 + k * 0.025]));
  const plug = placed(box(0.02, 0.05, 0.09), [e.x - e.w / 2 - 0.01, e.y + 0.02, e.z]);
  const post = placed(box(0.03, e.y - e.h / 2 - bed.top, 0.03), [bed.x, (e.y - e.h / 2 + bed.top) / 2, e.z]);
  const shelf = placed(box(0.11, 0.008, e.d), [e.x - 0.03, e.y - e.h / 2 - 0.004, e.z]);
  return { box: merge([body, ...ribs, plug]), post: merge([post, shelf]) };
}

// ───────────────────────────── exhaust ─────────────────────────────

/** A can lying along z in the exhaust. */
export interface Can {
  x: number;
  y: number;
  z0: number;
  z1: number;
  r: number;
}

/** The exhaust from the turbine back past the dynamometer: flange at `outlet`, down pipe, catalytic converter, silencer. */
export interface ExhaustSystem {
  outlet: THREE.Vector3;
  down: THREE.Vector3[];
  cat: Can;
  silencer: Can;
}

/** From the converter back past the dynamometer to the silencer: straight out of the neck of the one, and straight into the other. */
export function tailPipePath({ cat: c, silencer: s }: ExhaustSystem): THREE.Vector3[] {
  return [v3(c.x, c.y, c.z1 + 0.002), v3(c.x, c.y, c.z1 - 0.022), v3(c.x - 0.008, c.y + 0.024, c.z1 - 0.085), v3(c.x - 0.03, c.y + 0.03, c.z1 - 0.16), v3(s.x, s.y, s.z0 + 0.12), v3(s.x, s.y, s.z0 - 0.004)];
}

/** Where the exhaust leaves the tail pipe. */
export const tailEnd = ({ silencer: s }: ExhaustSystem): THREE.Vector3 => v3(s.x + 0.02, s.y - 0.02, s.z1 - 0.12);

export function exhaustGeometry(e: ExhaustSystem): { downPipe: THREE.BufferGeometry; converter: THREE.BufferGeometry; brick: THREE.BufferGeometry; pipe: THREE.BufferGeometry; silencer: THREE.BufferGeometry } {
  const { cat: c, silencer: s, outlet: o } = e;
  const downPipe = merge([sweepPipe(e.down, 0.031, 0.027, 48, 18), sweepPipe([o, o.clone().add(v3(0, 0, -0.008))], 0.042, 0.027, 1, 24)]);
  const converter = latheX(
    [
      [c.z0 + 0.004, 0.025],
      [c.z0 + 0.004, 0.031],
      [c.z0 - 0.04, c.r],
      [c.z1 + 0.04, c.r],
      [c.z1 - 0.004, 0.031],
      [c.z1 - 0.004, 0.025],
      [c.z1 + 0.04, c.r - 0.003],
      [c.z0 - 0.04, c.r - 0.003],
    ],
    36,
  )
    .rotateY(-Math.PI / 2)
    .translate(c.x, c.y, 0);
  const brick = placed(cylinder(c.r - 0.004, Math.abs(c.z1 - c.z0) - 0.1, 'z', 36), [c.x, c.y, (c.z0 + c.z1) / 2]);
  const pipe = merge([sweepPipe(tailPipePath(e), 0.026, 0.022, 56, 16), sweepPipe([v3(s.x + 0.02, s.y - 0.02, s.z1 + 0.004), v3(s.x + 0.02, s.y - 0.02, s.z1 - 0.12)], 0.026, 0.022, 1, 16)]);
  const silencer = merge([placed(cylinder(s.r, Math.abs(s.z1 - s.z0), 'z', 36), [s.x, s.y, (s.z0 + s.z1) / 2])]);
  return { downPipe, converter, brick, pipe, silencer };
}

// ───────────────────────────── the bed ─────────────────────────────

/** Two rails along z, `x` from the middle and `w` wide, their upper face at `top`. */
export interface Rails {
  x: number;
  w: number;
  top: number;
  z0: number;
  z1: number;
}

/** The frame everything stands on, its legs, cross members, and the posts under what stands in front of the engine. */
export function bedGeometry(b: Rails, floorY: number, o: { cross: number[]; posts: { x: number; z: number; top: number }[]; legs: number[]; bottle: Bottle; radiator: Radiator }): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const yc = b.top - b.w / 2;
  const len = b.z1 - b.z0;
  const zc = (b.z0 + b.z1) / 2;
  for (const s of [1, -1]) {
    parts.push(placed(box(b.w, b.w, len), [s * b.x, yc, zc]));
    for (const z of o.legs) {
      parts.push(placed(box(b.w, b.top - b.w - floorY, b.w), [s * b.x, (b.top - b.w + floorY) / 2, z]));
      parts.push(placed(cylinder(0.05, 0.014, 'y', 16), [s * b.x, floorY + 0.007, z]));
    }
  }
  for (const z of o.cross) parts.push(placed(box(2 * b.x - b.w, b.w, b.w), [0, yc, z]));
  for (const s of [1, -1]) for (const p of o.posts) parts.push(placed(box(0.026, p.top - b.top, 0.026), [s * p.x, (p.top + b.top) / 2, p.z]));
  const { radiator: r, bottle: q } = o;
  parts.push(rodBetween(v3(r.x + 0.03, q.y0 - 0.004, r.z - 0.02), v3(q.x, q.y0 - 0.004, q.z), 0.007, 6));
  return merge(parts);
}

/** The engine's feet: from each point given on its side a strut down to the bed, on a rubber block. */
export function mountGeometry(mounts: [number, number, number][], bed: { top: number }): { struts: THREE.BufferGeometry; rubbers: THREE.BufferGeometry } {
  const struts: THREE.BufferGeometry[] = [];
  const rubbers: THREE.BufferGeometry[] = [];
  for (const [x, y, z] of mounts) {
    const s = Math.sign(x);
    const foot = v3(s * 0.3, bed.top, z);
    const head = v3(x + s * 0.038, y, z);
    struts.push(rodBetween(foot, head, 0.015, 10));
    struts.push(placed(box(0.09, 0.012, 0.08), [s * 0.3, bed.top + 0.006, z]));
    struts.push(placed(box(0.012, 0.06, 0.06), [x + s * 0.006, y, z]));
    rubbers.push(placed(cylinder(0.024, 0.028, 'x', 16), [x + s * 0.025, y, z]));
  }
  return { struts: merge(struts), rubbers: merge(rubbers) };
}

/** Hoop over the spinning shaft. */
export function shaftGuardGeometry(zc: number, bed: { top: number }): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = Math.PI * (i / 16);
    pts.push(v3(0.12 * Math.cos(a), 0.12 * Math.sin(a), zc));
  }
  const foot = bed.top + 0.0005;
  const hoop = [v3(0.12, foot, zc), ...pts, v3(-0.12, foot, zc)];
  return merge([-0.09, 0.09].map((dz) => sweepRod(hoop.map((p) => v3(p.x, p.y, p.z + dz)), 0.006, 60, 8)));
}
