import * as THREE from 'three';
import { boltCircle, circleHole, cylinder, inverted, merge, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import { GEAR } from '../linkgear';
import { VALVES } from '../params';
import { block, latheY, plateX, plateY, plateZ, polygon } from '../../shared/solids';
import { CHEST, CYL, EXHAUST_HALF, INLET, CONDENSER, LAGGING, OUTLET, PISTON_REACH, ROD_R, THROTTLE, outerR, valveIn, valveOut } from './layout';

/**
 * The three cylinders with their chests, covers, pistons and valves, and the
 * white casing round them.
 *
 * There are no steam pipes between the cylinders. Each casting carries the
 * chest of its own valve on its forward side, and wide ducts along its flanks
 * through which the steam it has used goes aft into the chest of the next.
 */

type G = THREE.BufferGeometry;
const V = CHEST.y;

/** One of the two ducts beside a cylinder, seen from above as (x, -z): from z0 to z1, between the cylinder and x1. */
function duct(side: number, k: number, x0: number, x1: number, z0: number, z1: number, gap: number): THREE.Shape {
  const zc = CYL.z[k];
  const r = outerR(k) + gap;
  const pts: [number, number][] = [
    [x1, z0],
    [x1, z1],
    [x0 * 0.55, z1],
  ];
  // round the back of the cylinder and forward along it
  const from = Math.asin(Math.min(1, (x0 * 0.55) / r));
  const to = Math.PI - Math.asin(Math.min(1, x0 / r));
  for (let i = 0; i <= 14; i++) {
    const a = from + ((to - from) * i) / 14;
    pts.push([r * Math.sin(a), zc + r * Math.cos(a)]);
  }
  pts.push([x0, z0]);
  return polygon(pts.map(([x, z]) => [side * x, -z]));
}
const DUCT_Y: [number, number] = [4.4, 5.0];
/** inner and outer flank, and the ends, of the ducts beside the HP and the MP cylinder */
const DUCTS = [
  { x0: 0.245, x1: 0.45, z0: -0.62, z1: 0.801 },
  { x0: 0.455, x1: 0.625, z0: 1.205, z1: 2.631 },
];
const ductCut = (k: number, grow = 0): G[] => {
  const d = DUCTS[k];
  return [1, -1].map((s) => plateY(duct(s, k, d.x0, d.x1, d.z0, d.z1 + grow, 0.0005), ...DUCT_Y));
};

/** Feet under a cylinder, by which it stands on its two columns. */
const feet = (k: number): G => block(-0.94, 0.94, CYL.foot, CYL.foot + 0.0995, CYL.z[k] - 0.27, CYL.z[k] + 0.27);
/** Holes for the piston rod's gland and the valve rod's. */
const rodHoles = (k: number): G[] => [cylinder(0.125, 0.4, 'y', 32).translate(0, 3.9, CYL.z[k]), cylinder(0.075, 0.4, 'y', 24).translate(0, 3.9, CHEST.z[k])];

/** The HP cylinder: the round chest of its piston valve stands before it, with the live steam round its middle. */
function hpCylinderGeometry(): G {
  const r = CYL.r[0];
  const ro = outerR(0);
  const z = CHEST.z[0];
  const t = CHEST.wall;
  const w = CHEST.inside[0];
  const a = CHEST.port[0];
  const p = VALVES[0].port;
  const d = DUCTS[0];
  const shell = union(
    cylinder(ro, CYL.top - CYL.foot, 'y', 56).translate(0, (CYL.top + CYL.foot) / 2, 0),
    cylinder(ro + 0.05, 0.05, 'y', 56).translate(0, CYL.top - 0.0251, 0),
    feet(0),
    block(-w - t, w + t, CYL.foot + 0.001, CYL.top - 0.0007, CHEST.front[0] - t, -0.56),
    ...[1, -1].map((s) => plateY(duct(s, 0, 0.1, d.x1 + t, -0.6, 0.764, -0.03), DUCT_Y[0] - t, DUCT_Y[1] + t)),
  );
  // the space round the valve chest takes the steam that comes out of its two ends
  const room = subtract(shell, block(-w, w, CHEST.bottom, CYL.top + 0.2, CHEST.front[0], -0.62), ...ductCut(0));
  const inner = union(
    room,
    cylinder(0.25, 1.0, 'y', 48).translate(0, V, z),
    cylinder(0.315, 0.53, 'y', 48).translate(0, V, z),
    block(-0.21, 0.21, CHEST.bottom - 0.02, CYL.top - 0.0013, -0.71, -0.2),
    cylinder(0.15, 0.5, 'z', 32).translate(0, V, -1.02),
    cylinder(0.24, 0.045, 'z', 36).translate(0, V, CHEST.front[0] - t - 0.022),
  );
  const way = (s: number): G => {
    const pts: [number, number][] = [
      [z + 0.14, a - 0.012],
      [z + 0.14, a + p + 0.012],
      [-0.44, 0.705],
      [-0.21, 0.705],
      [-0.21, 0.62],
      [-0.34, 0.62],
      [-0.58, a - 0.012],
    ];
    return plateX(polygon(pts.map(([q, y]) => [q, V + s * y - (s > 0 ? 0 : 0.055)])), -CHEST.half[0], CHEST.half[0]);
  };
  return subtract(
    inner,
    cylinder(r, 2, 'y', 56).translate(0, CYL.bottom + 1, 0),
    cylinder(0.1905, 1.2, 'y', 44).translate(0, V, z),
    // the belt of live steam, and the pipe that feeds it
    cylinder(0.28, 0.45, 'y', 48).translate(0, V, z),
    cylinder(0.11, 0.7, 'z', 32).translate(0, V, -1.18),
    // a ring round each port, and the way from it to the end of the cylinder
    ...[1, -1].map((s) => cylinder(0.225, p + 0.024, 'y', 48).translate(0, V + s * (a + p / 2), z)),
    way(1),
    way(-1),
    ...rodHoles(0),
  );
}

/** Ways for the steam from the ports in the face to the ends of the cylinder: 1 the top, -1 the bottom. */
function steamWay(k: number, s: number): G {
  const zf = CHEST.face[k];
  const a = CHEST.port[k];
  const p = VALVES[k].port;
  const wall = CYL.z[k] - outerR(k);
  const deep = CYL.z[k] - Math.sqrt(CYL.r[k] ** 2 - CHEST.half[k] ** 2) + 0.04;
  // heights above and below the middle of the valve at which the cylinder's ends begin
  const end = s > 0 ? CYL.cover - V : V - CYL.bottom;
  const pts: [number, number][] = [
    [zf - 0.02, a],
    [zf - 0.02, a + p],
    [zf + 0.05, a + p + 0.004],
    [wall - 0.02, end],
    [deep, end],
    [deep, end - 0.088],
    [wall + 0.02, end - 0.088],
    [zf + 0.1, a + 0.004],
    [zf + 0.05, a],
  ];
  return plateX(polygon(pts.map(([z, y]) => [z, V + s * y])), -CHEST.half[k], CHEST.half[k]);
}

/** The MP or the LP cylinder, with the box in front of it in which its flat valve slides. */
function slideCylinderGeometry(k: number): G {
  const ro = outerR(k);
  const zc = CYL.z[k];
  const zf = CHEST.face[k];
  const t = CHEST.wall;
  const w = CHEST.inside[k];
  const h = CHEST.half[k];
  const parts = [
    cylinder(ro, CYL.top - CYL.foot, 'y', 64).translate(0, (CYL.top + CYL.foot) / 2, zc),
    cylinder(ro + 0.04, 0.05, 'y', 64).translate(0, CYL.top - 0.0251, zc),
    feet(k),
    // the chest, and the body between its face and the cylinder
    block(-w - t, w + t, CYL.foot + 0.001, CYL.top - 0.0007, CHEST.front[k] - t, zf + 0.03),
    block(-h - 0.04, h + 0.04, CYL.foot + 0.002, CYL.top - 0.0013, zf - 0.01, zc - Math.sqrt(ro * ro - h * h) + 0.05),
  ];
  const cuts = [
    cylinder(CYL.r[k], 2, 'y', 64).translate(0, CYL.bottom + 1, zc),
    block(-w, w, CHEST.bottom, CYL.top + 0.2, CHEST.front[k], zf),
    steamWay(k, 1),
    steamWay(k, -1),
  ];
  if (k === 1) {
    const d = DUCTS[1];
    parts.push(
      block(-d.x1 - t, d.x1 + t, DUCT_Y[0] - t, DUCT_Y[1] + t, zf - 0.02, 1.7),
      ...[1, -1].map((s) => plateY(duct(s, 1, 0.2, d.x1 + t, 1.21, CHEST.front[2] - t - 0.001, -0.03), DUCT_Y[0] - t + 0.0004, DUCT_Y[1] + t - 0.0004)),
    );
    // the used steam: out of the middle of the face, and to both sides
    cuts.push(block(-0.5, 0.5, V - EXHAUST_HALF, V + EXHAUST_HALF, zf + 0.03, 1.372), block(-h, h, V - EXHAUST_HALF, V + EXHAUST_HALF, zf - 0.02, 1.3), ...ductCut(1), ...ductCut(0, 0.03));
  } else {
    // all of it goes to one side here, to the big opening at the back
    const corner = (grow: number, x: number): THREE.Shape => {
      const r = ro + (grow ? -0.03 : 0.0005);
      const pts: [number, number][] = [
        [-0.955 - grow, zf + 0.03 - grow],
        [-0.955 - grow, 3.86 + grow],
      ];
      const a0 = Math.asin(Math.min(1, 0.86 / r));
      const a1 = Math.asin(x / r);
      pts.push([-0.9, zc - r * Math.cos(a0) + 0.04]);
      for (let i = 0; i <= 10; i++) {
        const a = a0 + ((a1 - a0) * i) / 10;
        pts.push([-r * Math.sin(a), zc - r * Math.cos(a)]);
      }
      pts.push([-x, zf + 0.03 - grow]);
      return polygon(pts.map(([q, z]) => [q, -z]));
    };
    parts.push(plateY(corner(0.03, 0.5), 3.87, 4.86), cylinder(OUTLET.r + 0.035, 0.24, 'x', 48).translate(-0.94, OUTLET.y, OUTLET.z));
    cuts.push(
      block(-0.7, h, V - EXHAUST_HALF, V + EXHAUST_HALF, zf - 0.02, 3.215),
      plateY(corner(0, 0.67), 3.9, 4.83),
      cylinder(OUTLET.r - 0.03, 0.4, 'x', 48).translate(-0.98, OUTLET.y, OUTLET.z),
      ...ductCut(1, 0.03),
    );
  }
  return subtract(union(parts[0], ...parts.slice(1)), ...cuts, ...rodHoles(k));
}

export const cylinderGeometry = (k: number): G => (k === 0 ? hpCylinderGeometry() : slideCylinderGeometry(k));

/** The hard, bright surface each piston runs on; and for the HP valve, the rings between and beside its ports. */
export function linerGeometry(k: number): G {
  const ring = (r: number, t: number, y0: number, y1: number, z: number) =>
    latheY(
      [
        [y0, r - t],
        [y1, r - t],
        [y1, r],
        [y0, r],
        [y0, r - t],
      ],
      56,
    ).translate(0, 0, z);
  const parts = [ring(CYL.r[k] - 0.0004, 0.0024, CYL.bottom + 0.092, CYL.cover - 0.092, CYL.z[k])];
  if (k === 0) {
    const [a, p, z] = [CHEST.port[0], VALVES[0].port, CHEST.z[0]];
    for (const s of [1, -1])
      for (const [y0, y1] of [
        [0.225, a],
        [a + p, 0.5],
      ])
        parts.push(ring(0.19, 0.19 - CHEST.valveR, V + Math.min(s * y0, s * y1), V + Math.max(s * y0, s * y1), z));
  }
  return merge(parts);
}

/** Cover of a cylinder: a dished casting, with room under its boss for the nut on the piston. */
export function coverGeometry(k: number): G {
  const r = CYL.r[k] - 0.003;
  const ro = outerR(k) + 0.038;
  const y = CYL.cover;
  const body = latheY(
    [
      [y + 0.125, 0],
      [y + 0.125, 0.135],
      [y, 0.145],
      [y, r],
      [CYL.top, r],
      [CYL.top, ro],
      [CYL.top + 0.036, ro],
      [CYL.top + 0.036, r - 0.035],
      [y + 0.034, r - 0.05],
      [y + 0.034, 0.2],
      [y + 0.165, 0.19],
      [y + 0.165, 0],
    ],
    56,
  );
  const n = [16, 20, 32][k];
  return merge([body, boltCircle(n, ro - 0.024, 0.015, 0.03, CYL.top + 0.05).rotateZ(Math.PI / 2)]).translate(0, 0, CYL.z[k]);
}

/** Lids of the three valve chests, and the caps in which the upper ends of the flat valves' rods are guided. */
export function chestCoversGeometry(): G {
  const parts: G[] = [];
  for (const k of [0, 1, 2]) {
    const [w, z0, z1] = [CHEST.inside[k] + CHEST.wall, CHEST.front[k] - CHEST.wall, k === 0 ? -0.43 : CHEST.face[k] + 0.03];
    parts.push(k === 0 ? subtract(block(-w, w, CYL.top + 0.001, CYL.top + 0.035, z0, z1), cylinder(outerR(0) + 0.05, 0.3, 'y', 48).translate(0, CYL.top, 0)) : block(-w, w, CYL.top + 0.001, CYL.top + 0.035, z0, z1));
    for (const s of [1, -1]) for (let i = 0; i < 5; i++) parts.push(cylinder(0.014, 0.03, 'y', 6).translate(s * (w - 0.025), CYL.top + 0.049, z0 + 0.04 + ((z1 - z0 - (k === 0 ? 0.3 : 0.08)) * i) / 4));
    parts.push(
      latheY([
        [CYL.top + 0.034, 0.055],
        [CYL.top + 0.034, 0.11],
        [CYL.top + 0.065, 0.11],
        [CYL.top + 0.075, 0.072],
        [CYL.top + 0.41, 0.07],
        [CYL.top + 0.43, 0.05],
        [CYL.top + 0.43, 0],
        [CYL.top + 0.4, 0],
        [CYL.top + 0.4, 0.055],
        [CYL.top + 0.034, 0.055],
      ]).translate(0, 0, CHEST.z[k]),
    );
  }
  return merge(parts);
}

/** Glands under the cylinders and the chests: boxes of packing that let the rods through and hold the steam. */
export function glandsGeometry(): G {
  const parts: G[] = [];
  for (const k of [0, 1, 2]) {
    const b = ROD_R + 0.0015;
    parts.push(
      latheY([
        [CYL.bottom - 0.004, b],
        [CYL.bottom - 0.004, 0.1245],
        [CYL.foot - 0.0005, 0.1245],
        [CYL.foot - 0.0005, 0.215],
        [CYL.foot - 0.035, 0.215],
        [CYL.foot - 0.045, 0.15],
        [CYL.foot - 0.21, 0.145],
        [CYL.foot - 0.215, 0.185],
        [CYL.foot - 0.245, 0.185],
        [CYL.foot - 0.245, b],
        [CYL.bottom - 0.004, b],
      ]).translate(0, 0, CYL.z[k]),
      boltCircle(6, 0.185, 0.016, 0.03, CYL.foot - 0.05)
        .rotateZ(Math.PI / 2)
        .translate(0, 0, CYL.z[k]),
    );
    const c = CHEST.rod + 0.0012;
    parts.push(
      latheY([
        [CHEST.bottom - 0.004, c],
        [CHEST.bottom - 0.004, 0.0745],
        [CYL.foot - 0.0005, 0.0745],
        [CYL.foot - 0.0005, 0.13],
        [CYL.foot - 0.03, 0.13],
        [CYL.foot - 0.036, 0.09],
        [CYL.foot - 0.17, 0.086],
        [CYL.foot - 0.17, c],
        [CHEST.bottom - 0.004, c],
      ]).translate(0, 0, CHEST.z[k]),
    );
  }
  return merge(parts);
}

/** Spring-loaded valves on covers and chests: they let out water, or too much steam, before iron breaks. */
export function reliefValvesGeometry(): G {
  const one = (x: number, y: number, z: number) =>
    latheY(
      [
        [0, 0],
        [0, 0.055],
        [0.03, 0.055],
        [0.035, 0.036],
        [0.1, 0.036],
        [0.11, 0.05],
        [0.28, 0.05],
        [0.33, 0.026],
        [0.4, 0.022],
        [0.4, 0],
      ],
      20,
    ).translate(x, y, z);
  return merge([...RELIEF.map((p) => one(p.x, p.y, p.z))]);
}
export const RELIEF = [v3(0, CYL.cover + 0.164, CYL.z[0]), v3(0, CYL.cover + 0.164, CYL.z[1]), v3(0, CYL.cover + 0.164, CYL.z[2])];

/** Pistons, local to the crosshead pin: a hollow casting on the cone of the rod, held by a nut. */
export function pistonGeometry(k: number): { piston: G; rings: G; rod: G } {
  const r = CYL.r[k] - 0.0065;
  const h = CYL.piston / 2;
  const y = PISTON_REACH;
  const shell = latheY(
    [
      [y - h, ROD_R - 0.01],
      [y - h, r - 0.05],
      [y - h + 0.045, r],
      [y + h - 0.045, r],
      [y + h, r - 0.05],
      [y + h, ROD_R - 0.01],
      [y - h, ROD_R - 0.01],
    ],
    56,
  );
  const parts = [shell];
  if (r > 0.4) {
    const box = latheY(
      [
        [y - h + 0.04, 0.17],
        [y - h + 0.04, r - 0.085],
        [y + h - 0.04, r - 0.085],
        [y + h - 0.04, 0.17],
        [y - h + 0.04, 0.17],
      ],
      56,
    );
    parts.push(inverted(box));
  }
  const ring = (q: number) =>
    latheY(
      [
        [q - 0.016, r - 0.02],
        [q - 0.016, r + 0.002],
        [q + 0.016, r + 0.002],
        [q + 0.016, r - 0.02],
        [q - 0.016, r - 0.02],
      ],
      56,
    );
  const rod = merge([
    latheY(
      [
        [0.15, 0],
        [0.15, ROD_R],
        [y - h + 0.002, ROD_R],
        [y + h, ROD_R - 0.024],
        [y + h, 0],
      ],
      32,
    ),
    cylinder(0.112, 0.085, 'y', 6).translate(0, y + h + 0.0425, 0),
    cylinder(0.055, 0.022, 'y', 20).translate(0, y + h + 0.096, 0),
  ]);
  return { piston: merge(parts), rings: merge([ring(y - 0.04), ring(y + 0.04)]), rod };
}

/** Valves with their rods, local to the pin of the link block. */
export function valveGeometry(k: number): { valve: G; rod: G } {
  const y = V - GEAR.block;
  const [out, inn] = [valveOut(k), valveIn(k)];
  const rod = CHEST.rod;
  if (k === 0) {
    const r = CHEST.valveR - 0.0006;
    const head = (s: number): G => {
      const pts: [number, number][] = [
        [y + s * inn, rod - 0.004],
        [y + s * inn, 0.06],
        [y + s * inn, r],
        [y + s * out, r],
        [y + s * out, 0.13],
        [y + s * (out - 0.04), 0.075],
        [y + s * (out + 0.02), 0.07],
        [y + s * (out + 0.02), rod - 0.004],
      ];
      return latheY(closed(s > 0 ? pts : pts.reverse()), 48);
    };
    return { valve: merge([head(1), head(-1), latheY(closed([[y - inn - 0.001, rod - 0.004], [y - inn - 0.001, 0.066], [y + inn + 0.001, 0.066], [y + inn + 0.001, rod - 0.004]]), 32)]), rod: valveRod(y + out + 0.02, 0) };
  }
  // a flat box, hollow on the side of the face; at its back a ring slides on the wall of the chest and keeps the steam from pressing it on the face
  const face = CHEST.face[k] - CHEST.z[k];
  const w = CHEST.half[k];
  const box = block(-w - 0.032, w + 0.032, y - out, y + out, -0.078, face - 0.0004);
  const hollowed = subtract(
    box,
    plateX(
      polygon([
        [face + 0.02, y - inn],
        [face + 0.02, y + inn],
        [face - 0.035, y + inn],
        [face - 0.07, y + inn - 0.05],
        [face - 0.07, y - inn + 0.05],
        [face - 0.035, y - inn],
      ]),
      -w,
      w,
    ),
    cylinder(rod - 0.003, 1.2, 'y', 24).translate(0, y, 0),
  );
  const back = CHEST.front[k] - CHEST.z[k] + 0.0006;
  const ring = new THREE.Shape();
  ring.absarc(0, 0, k === 1 ? 0.18 : 0.21, 0, Math.PI * 2, false);
  ring.holes.push(circleHole(0, 0, k === 1 ? 0.145 : 0.172));
  return { valve: merge([hollowed, plateZ(ring, back, -0.0775).translate(0, y, 0)]), rod: valveRod(y + out, 1) };
}
const closed = (p: [number, number][]): [number, number][] => [...p, p[0]];

/** Rod of a valve from the eye at the link block up to its nut, and for the flat ones on into the guide on the lid. */
function valveRod(top: number, guide: number): G {
  const r = CHEST.rod;
  return merge([
    latheY(
      [
        [0.07, 0],
        [0.07, r],
        [top, r],
        [top, 0.075],
        [top + 0.05, 0.075],
        [top + 0.05, 0.032],
        [V - GEAR.block + (guide ? 0.98 : 0.62), 0.032],
        [V - GEAR.block + (guide ? 0.98 : 0.62), 0],
      ],
      24,
    ),
    // the eye round the pin of the block
    plateZ(eye(0.072, 0.0335), -0.046, 0.046),
    block(-0.055, 0.055, 0.055, 0.13, -0.046, 0.046),
  ]);
}
function eye(ro: number, ri: number): THREE.Shape {
  const s = new THREE.Shape();
  s.absarc(0, 0, ro, 0, Math.PI * 2, false);
  s.holes.push(circleHole(0, 0, ri));
  return s;
}

// ───────────────────────────── lagging ─────────────────────────────

/** The oval that goes round everything, seen from above as (x, -z). */
export function oval(r: number, z0 = LAGGING.z0, z1 = LAGGING.z1): THREE.Shape {
  const s = new THREE.Shape();
  s.absarc(0, -z0, r, 0, Math.PI, false);
  s.absarc(0, -z1, r, Math.PI, Math.PI * 2, false);
  s.closePath();
  return s;
}
export function laggingGeometry(): { side: G; top: G; rim: G } {
  const L = LAGGING;
  const wall = oval(L.r);
  wall.holes.push(new THREE.Path(oval(L.r - L.t).getPoints(40).reverse()));
  const side = subtract(plateY(wall, L.y0, L.y1, 0), cylinder(OUTLET.r + 0.012, 0.6, 'x', 48).translate(L.r * -1, OUTLET.y, OUTLET.z), cylinder(0.17, 0.5, 'z', 32).translate(0, V, L.z0 - L.r));
  const rim = oval(L.r + 0.022);
  rim.holes.push(new THREE.Path(oval(L.r + 0.0005).getPoints(40).reverse()));
  const top = oval(L.r + 0.022);
  // the caps over the valve rods and the relief valves stand up through it
  for (const z of CHEST.z) top.holes.push(circleHole(0, -z, 0.08));
  for (const p of RELIEF) top.holes.push(circleHole(p.x, -p.z, 0.066));
  return { side, top: plateY(top, L.y1 + 0.0004, L.y1 + 0.022), rim: plateY(rim, L.y1 - 0.13, L.y1) };
}

// ───────────────────────────── pipes ─────────────────────────────

/** From the LP cylinder to the condenser. */
export const exhaustPath = (): THREE.Vector3[] => [v3(-1.03, OUTLET.y, OUTLET.z), v3(-1.5, OUTLET.y, OUTLET.z), v3(-2.02, OUTLET.y - 0.12, OUTLET.z - 0.26), v3(CONDENSER.x, 3.55, INLET.z + 0.24), v3(CONDENSER.x, 2.9, INLET.z), v3(CONDENSER.x, 2.0, INLET.z)];
export function exhaustPipeGeometry(): G {
  const flange = cylinder(OUTLET.r + 0.06, 0.05, 'x', 40).translate(-1.085, OUTLET.y, OUTLET.z);
  const pipe = sweepPipe(exhaustPath(), INLET.r, INLET.r - 0.022, 44, 36);
  const foot = cylinder(INLET.r + 0.07, 0.05, 'y', 40).translate(CONDENSER.x, 2.2, INLET.z);
  const hole = (g: G, axis: 'x' | 'y', c: THREE.Vector3) => subtract(g, cylinder(INLET.r - 0.012, 0.3, axis, 40).translate(c.x, c.y, c.z));
  return merge([pipe, hole(flange, 'x', v3(-1.085, OUTLET.y, OUTLET.z)), hole(foot, 'y', v3(CONDENSER.x, 2.2, INLET.z))]);
}

/** The steam main: down from the deck above, through the stop valve to the throttle. */
export const mainPath = (): THREE.Vector3[] => [v3(0.95, 7.0, THROTTLE.z - 0.12), v3(0.95, 6.35, THROTTLE.z - 0.12), v3(0.93, 5.75, THROTTLE.z - 0.1), v3(0.72, 5.42, THROTTLE.z - 0.04), v3(0.35, 5.36, THROTTLE.z), v3(0.08, 5.32, THROTTLE.z), v3(0, 5.18, THROTTLE.z), v3(0, 5.02, THROTTLE.z)];
export function steamPipeGeometry(): G {
  const p = mainPath();
  return merge([
    sweepPipe(p, 0.125, 0.105, 60, 28),
    cylinder(0.2, 0.045, 'y', 32).translate(0, 5.03, THROTTLE.z),
    cylinder(0.2, 0.045, 'y', 32).translate(0.95, 6.98, THROTTLE.z - 0.12),
    cylinder(0.2, 0.05, 'y', 32).translate(0.95, 6.06, THROTTLE.z - 0.12),
  ]);
}
/** Stop valve in the main, and the throttle valve at the chest, each with its spindle. */
export function valvesGeometry(): { stop: G; stopWheel: G; throttle: G } {
  const T = THROTTLE;
  const bonnet = (x: number, y: number, z: number, axis: 'x' | 'z') => {
    const g = latheY(
      [
        [0, 0],
        [0, 0.17],
        [0.045, 0.17],
        [0.05, 0.1],
        [0.2, 0.075],
        [0.24, 0.045],
        [0.42, 0.024],
        [0.42, 0],
      ],
      28,
    );
    if (axis === 'x') g.rotateZ(-Math.PI / 2);
    else g.rotateX(-Math.PI / 2);
    return g.translate(x, y, z);
  };
  const stop = merge([new THREE.SphereGeometry(0.21, 32, 22).translate(0.95, 6.32, T.z - 0.12), bonnet(1.13, 6.32, T.z - 0.12, 'x')]);
  const wheel = merge([wheelGeometry(0.19, 0.016).rotateY(Math.PI / 2).translate(1.53, 6.32, T.z - 0.12)]);
  const throttle = merge([
    new THREE.SphereGeometry(0.235, 36, 24).scale(1, 1.15, 1).translate(0, T.y + 0.02, T.z),
    cylinder(0.14, 0.3, 'z', 32).translate(0, T.y, T.z + 0.18),
    // its flange a hair wider than the one of the chest it is let into: rims level with one another flicker
    cylinder(0.241, 0.045, 'z', 36).translate(0, T.y, T.z + 0.2725),
    cylinder(0.13, 0.22, 'y', 32).translate(0, T.y + 0.24, T.z),
    bonnet(0, T.y, T.z - 0.19, 'z'),
  ]);
  return { stop, stopWheel: wheel, throttle };
}
/** A hand wheel standing across z. */
export function wheelGeometry(r: number, t: number, spokes = 5): G {
  const parts: G[] = [new THREE.TorusGeometry(r, t, 12, 36), cylinder(t * 2.4, t * 3.2, 'z', 18)];
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2;
    parts.push(cylinder(t * 0.62, r, 'x', 8).translate(r / 2, 0, 0).rotateZ(a));
  }
  return merge(parts);
}

/** The bypass: a thin pipe from before the throttle, along the front, to the chests of the MP and the LP cylinder. */
export const bypassPath = (k: number): THREE.Vector3[] => {
  const z = CHEST.z[k] - 0.1;
  const x = LAGGING.r + 0.1;
  const start = [v3(0.13, THROTTLE.y + 0.3, THROTTLE.z), v3(0.55, THROTTLE.y + 0.28, THROTTLE.z + 0.02), v3(0.95, 4.86, THROTTLE.z + 0.35), v3(x, 4.72, -0.4)];
  // it ends a hair inside the chest, not level with the wall
  return [...start, v3(x, 4.7, 0.4), v3(x, 4.7, z - 0.16), v3(x - 0.03, 4.7, z - 0.03), v3(x - 0.16, 4.7, z), v3(CHEST.inside[k] - 0.001, 4.7, z)];
};
export function bypassGeometry(): { pipes: G; valve: G } {
  const x = LAGGING.r + 0.1;
  return {
    // as far as the MP chest there is one pipe for both: the thinner branch begins inside it, where it turns off
    pipes: merge([sweepRod(bypassPath(2), 0.028, 90, 12), sweepRod(bypassPath(1).slice(5), 0.022, 24, 12)]),
    valve: merge([new THREE.SphereGeometry(0.062, 20, 14).translate(x, 4.7, 0.15), cylinder(0.02, 0.2, 'x', 12).translate(x + 0.12, 4.7, 0.15), wheelGeometry(0.08, 0.009).rotateY(Math.PI / 2).translate(x + 0.22, 4.7, 0.15)]),
  };
}

/** Drain cocks under the cylinders and their pipes, which lead down the front columns to the bilge. */
const drainZ = (k: number): number => CYL.z[k] + (k === 0 ? -0.56 : 0.42);
export const drainEnd = (k: number): THREE.Vector3 => v3(1.86, -0.55, drainZ(k));
export function drainsGeometry(): { pipes: G; cocks: G } {
  const pipes: G[] = [];
  const cocks: G[] = [];
  for (const k of [0, 1, 2]) {
    const z = drainZ(k);
    const from = v3(CYL.r[k] * 0.55, CYL.foot + 0.03, CYL.z[k] + CYL.r[k] * (k === 0 ? -0.5 : 0.5));
    const e = drainEnd(k);
    pipes.push(sweepRod([from, v3(from.x, 3.62, from.z), k < 2 ? v3(0.37, 3.52, (from.z + 2 * z) / 3) : v3(from.x + 0.12, 3.52, from.z), v3(0.75, 3.46, z), v3(1.0, 3.3, z), v3(1.2, 2.3, z), v3(1.62, 0.55, z), v3(1.86, 0.1, z), e], 0.02, 60, 10));
    cocks.push(block(from.x - 0.035, from.x + 0.035, 3.66, 3.76, from.z - 0.03, from.z + 0.03), cylinder(0.012, 0.16, 'x', 8).translate(from.x + 0.08, 3.71, from.z));
  }
  return { pipes: merge(pipes), cocks: merge(cocks) };
}

// ───────────────────────────── steam, as it is shown in a section ─────────────────────────────

/** Steam in a cylinder: a drum one metre high from y = 0, stretched to fit. */
export const steamDrumGeometry = (k: number): G => new THREE.CylinderGeometry(CYL.r[k] - 0.0085, CYL.r[k] - 0.0085, 1, 56).translate(0, 0.5, 0);
/** What stands in the chests: the live steam round the HP valve, then each receiver with the ducts that lead to it, and the way to the condenser. */
export function chestSteamGeometry(k: number): G {
  const g = 0.006;
  const inside = (i: number) => block(-CHEST.inside[i] + g, CHEST.inside[i] - g, CHEST.bottom + g, CYL.top - g, CHEST.front[i] + g, CHEST.face[i] - g);
  if (k === 0) return merge([latheY(closed([[V - 0.219, 0.06], [V - 0.219, 0.274], [V + 0.219, 0.274], [V + 0.219, 0.06]]), 40).translate(0, 0, CHEST.z[0]), cylinder(0.104, 0.2, 'z', 24).translate(0, V, -1.24)]);
  const flank = (i: number) => {
    const d = DUCTS[i];
    return [1, -1].map((s) => plateY(duct(s, i, d.x0 + g, d.x1 - g, d.z0 + g, d.z1 - g, g), DUCT_Y[0] + g, DUCT_Y[1] - g));
  };
  if (k === 1) {
    const ends = [1, -1].map((s) => {
      const [y0, y1] = s > 0 ? [V + 0.51, CYL.top - g] : [CHEST.bottom + g, V - 0.51];
      return block(-CHEST.inside[0] + g, CHEST.inside[0] - g, y0, y1, CHEST.front[0] + g, -0.72);
    });
    return merge([inside(1), ...flank(0), ...ends, ...[1, -1].map((s) => block(s > 0 ? 0.32 : -CHEST.inside[0] + g, s > 0 ? CHEST.inside[0] - g : -0.32, V - 0.5, V + 0.5, CHEST.front[0] + g, -0.63))]);
  }
  if (k === 2) return merge([inside(2), ...flank(1), block(-0.44, 0.44, V - EXHAUST_HALF + g, V + EXHAUST_HALF - g, CHEST.face[1] + 0.004, 1.366)]);
  return merge([block(-0.69, CHEST.half[2] - g, V - EXHAUST_HALF + g, V + EXHAUST_HALF - g, CHEST.face[2] + 0.004, 3.21), cylinder(OUTLET.r - 0.036, 0.2, 'x', 40).translate(-0.99, OUTLET.y, OUTLET.z)]);
}
