import * as THREE from 'three';
import { box, cylinder, merge, placed, rodBetween, subtract, v3 } from '../../../core/geom';
import { PHASE } from '../params';
import { AXLE_Y, CRANK, ECC_ROD, GEAR, RADIUS_ROD, ROD, ROD_INSIDE, UNION, slotAt } from '../valvegear';
import { AXLES, BOGIE, CARRYING, CYL, FRAME, INCLINE, PLANE, WEIGHSHAFT, WHEEL, block, eyeX, latheZ, pinX, plateX, polygon, rodX } from './layout';

/**
 * Wheels, axles, rods and the valve gear. Everything that turns is drawn
 * about its own axis with the crank of the right-hand side pointing forward;
 * everything that swings, about the pin it swings on.
 */

const P = PLANE;
/** Solid of revolution about an axis across the locomotive; profile as [x, radius]. */
const latheAcross = (profile: [number, number][], segments = 64): THREE.BufferGeometry => latheZ(profile, segments).rotateY(Math.PI / 2);

/** Turn a thing drawn with its crank forward by an angle of the crank. */
const turned = (g: THREE.BufferGeometry, a: number): THREE.BufferGeometry => g.rotateX(-a);

export const sideOf = (k: number): number => (k === 0 ? 1 : k === 2 ? -1 : 0);
/** Angle of a crank behind that of the right-hand side, as the wheels see it: the inside one is turned back by the slope of its cylinder. */
export const crankAngle = (k: number): number => PHASE[k] - (k === 1 ? INCLINE : 0);

function wheel(side: number, o: { r: number; x0: number; x1: number; spokes: number; hub: number; hubOut: number; crank?: number; weight?: number }): { body: THREE.BufferGeometry; tyre: THREE.BufferGeometry } {
  const { r, x0, x1, hub, hubOut } = o;
  const m = (x: number) => side * x;
  const rim = r - 0.075;
  const tyre = latheAcross(
    [
      [m(x0), rim],
      [m(x0), r + 0.012],
      [m(x0 + 0.01), r + 0.028],
      [m(x0 + 0.024), r + 0.026],
      [m(x0 + 0.038), r + 0.002],
      [m(x1), r - 0.004],
      [m(x1), rim],
      [m(x0), rim],
    ],
    96,
  );
  const mid = (x0 + x1) / 2;
  const parts: THREE.BufferGeometry[] = [
    latheAcross(
      [
        [m(mid - 0.055), rim - 0.055],
        [m(mid - 0.055), rim + 0.0005],
        [m(mid + 0.055), rim + 0.0005],
        [m(mid + 0.055), rim - 0.055],
        [m(mid - 0.055), rim - 0.055],
      ],
      96,
    ),
    latheAcross(
      [
        [m(x0 - 0.005), 0.05],
        [m(x0 - 0.005), hub],
        [m(hubOut - 0.012), hub],
        [m(hubOut), hub - 0.014],
        [m(hubOut), 0.05],
        [m(x0 - 0.005), 0.05],
      ],
      36,
    ),
  ];
  for (let i = 0; i < o.spokes; i++) {
    const a = ((i + 0.5) / o.spokes) * Math.PI * 2;
    const g = new THREE.CylinderGeometry(0.021, 0.031, rim - 0.05 - hub + 0.03, 9).scale(1.55, 1, 1).translate(m(mid), (rim - 0.05 + hub) / 2, 0);
    parts.push(g.rotateX(a));
  }
  if (o.crank !== undefined) {
    // boss for the crank pin
    parts.push(pinX(0.125, side > 0 ? x0 + 0.02 : -hubOut, side > 0 ? hubOut : -x0 - 0.02, 0, -o.crank, 28));
    parts.push(block(Math.min(m(mid - 0.04), m(hubOut - 0.006)), Math.max(m(mid - 0.04), m(hubOut - 0.006)), -0.115, 0.115, -o.crank, 0));
  }
  if (o.weight) {
    // the balance weight: a crescent in the rim opposite the crank
    const s = new THREE.Shape();
    const a = o.weight;
    const ro = rim - 0.05;
    s.absarc(0, 0, ro, -a, a, false);
    s.quadraticCurveTo(ro * Math.cos(a) * 0.92, 0, ro * Math.cos(a), -ro * Math.sin(a));
    s.closePath();
    const g = plateX(s, -0.042, 0.042, 0.006, 24);
    parts.push(g.translate(m(mid), 0, 0));
  }
  return { body: merge(parts), tyre };
}

/** A coupled axle with its two wheels: `k` 0 leading, 1 driving, 2 trailing. */
export function coupledAxleGeometry(k: number): { body: THREE.BufferGeometry; steel: THREE.BufferGeometry } {
  const body: THREE.BufferGeometry[] = [];
  const steel: THREE.BufferGeometry[] = [];
  const driving = k === 1;
  for (const side of [1, -1]) {
    const a = side > 0 ? 0 : PHASE[2];
    const w = wheel(side, { r: WHEEL.r, x0: WHEEL.x0, x1: WHEEL.x1, spokes: 20, hub: 0.17, hubOut: WHEEL.hub, crank: CRANK, weight: driving ? 0.62 : 0.42 });
    body.push(turned(w.body, a));
    steel.push(turned(w.tyre, a));
    // crank pin: through the coupling rod, on the driving wheels through the connecting rod too
    const end = driving ? P.main.x + P.main.h + 0.012 : P.coupling.x + P.coupling.h + 0.03;
    const pin = [pinX(driving ? 0.072 : 0.058, side > 0 ? WHEEL.hub - 0.02 : -end, side > 0 ? end : -WHEEL.hub + 0.02, 0, -CRANK, 24)];
    if (driving) {
      // the return crank: a small arm on the end of the pin, that carries the pin for the valve gear
      const e = RETURN;
      const arm = new THREE.Shape();
      const dz = e.z + CRANK;
      const L = Math.hypot(dz, e.y);
      const q = Math.atan2(e.y, dz);
      arm.absarc(0, 0, 0.085, Math.PI / 2, -Math.PI / 2, false);
      arm.lineTo(L, -0.05);
      arm.absarc(L, 0, 0.05, -Math.PI / 2, Math.PI / 2, false);
      arm.closePath();
      const x = P.returnCrank;
      const g = plateX(arm, -x.h, x.h, 0.005).rotateX(-q).translate(side * x.x, 0, -CRANK);
      const px1 = P.rods.x + P.rods.h + 0.02;
      pin.push(g, pinX(0.03, side > 0 ? x.x : -px1, side > 0 ? px1 : -x.x, e.y, e.z, 20));
    } else pin.push(pinX(0.078, side > 0 ? end - 0.02 : -end, side > 0 ? end : -end + 0.02, 0, -CRANK, 6));
    for (const g of pin) steel.push(turned(g, a));
  }
  if (!driving) steel.push(pinX(0.108, -WHEEL.x0 - 0.03, WHEEL.x0 + 0.03, 0, 0, 32));
  else {
    // the crank of the inside cylinder, forged with the axle
    const w0 = 0.092;
    const w1 = 0.205;
    steel.push(pinX(0.112, w0, WHEEL.x0 + 0.03, 0, 0, 32), pinX(0.112, -WHEEL.x0 - 0.03, -w0, 0, 0, 32));
    const web = new THREE.Shape();
    web.absarc(0, 0, 0.17, -Math.PI / 2, Math.PI / 2, false);
    web.lineTo(-CRANK, 0.15);
    web.absarc(-CRANK, 0, 0.15, Math.PI / 2, (3 * Math.PI) / 2, false);
    web.closePath();
    const crank = merge([plateX(web, w0, w1, 0.008), plateX(web, -w1, -w0, 0.008), pinX(0.1, -w0 - 0.01, w0 + 0.01, 0, -CRANK, 32)]);
    steel.push(turned(crank, crankAngle(1)));
  }
  return { body: merge(body), steel: merge(steel) };
}
/** Pin of the return crank when the main crank points forward, from the middle of the axle (see eccAt in valvegear.ts). */
const RETURN = (() => {
  const z = GEAR.link.z;
  const y = GEAR.link.y - GEAR.foot - AXLE_Y;
  const L = Math.hypot(z, y);
  // a quarter turn before the line from the axle to the foot of the link
  return { z: (y / L) * GEAR.ecc, y: (-z / L) * GEAR.ecc };
})();

/** A pair of small wheels on their axle. */
export function smallAxleGeometry(which: 'bogie' | 'carrying'): { body: THREE.BufferGeometry; steel: THREE.BufferGeometry } {
  const o = which === 'bogie' ? BOGIE : CARRYING;
  const a = wheel(1, { r: o.r, x0: o.x0, x1: o.x1, spokes: which === 'bogie' ? 10 : 12, hub: 0.115, hubOut: 0.85 });
  const b = wheel(-1, { r: o.r, x0: o.x0, x1: o.x1, spokes: which === 'bogie' ? 10 : 12, hub: 0.115, hubOut: 0.85 });
  return { body: merge([a.body, b.body]), steel: merge([a.tyre, b.tyre, pinX(0.08, -0.7, 0.7, 0, 0, 28), pinX(0.05, 0.69, 0.862), pinX(0.05, -0.862, -0.69)]) };
}

// ───────────────────────────── rods ─────────────────────────────

/** The coupling rods of one side, in two lengths with a knuckle behind the driving pin. Origin at the driving pin. */
export function couplingRodsGeometry(): { rods: THREE.BufferGeometry; bushes: THREE.BufferGeometry } {
  const L = -AXLES[0];
  const h = P.coupling.h;
  const front = rodX({ length: L, rA: 0.118, rB: 0.13, bore: 0.075, boreB: 0.088, hA: 0.062, hB: 0.066, half: h, flange: 0.019 }).translate(0, 0, -L);
  const K = 0.24;
  const back = rodX({ length: L - K, rA: 0.075, rB: 0.118, bore: 0.03, boreB: 0.075, hA: 0.06, hB: 0.062, half: h * 0.95, flange: 0.019 }).translate(0, 0, K);
  const tongue = [block(-h, -h * 0.45, -0.06, 0.06, 0.1, K), block(h * 0.45, h, -0.06, 0.06, 0.1, K)];
  return {
    rods: merge([front, back, ...tongue, pinX(0.0295, -h - 0.012, h + 0.012, 0, K)]),
    bushes: merge([eyeX(0.0752, 0.06, -h - 0.004, h + 0.004, 0, -L), eyeX(0.0882, 0.0735, -h - 0.004, h + 0.004), eyeX(0.0752, 0.06, -h - 0.004, h + 0.004, 0, L)]),
  };
}

/** Outside connecting rod: from the crosshead's pin at the origin to the crank pin at the end of +z. */
export function connectingRodGeometry(): { rod: THREE.BufferGeometry; bushes: THREE.BufferGeometry } {
  const h = P.main.h;
  return {
    rod: rodX({ length: ROD, rA: 0.085, rB: 0.145, bore: 0.058, boreB: 0.092, hA: 0.062, hB: 0.085, half: h, flange: 0.021 }),
    bushes: merge([eyeX(0.0582, 0.0465, -h, h), eyeX(0.0922, 0.0735, -h - 0.003, h + 0.003, 0, ROD)]),
  };
}
/** The inside one: its big end is split, held by a strap, as it has to go round the crank of the axle. */
export function insideRodGeometry(): { rod: THREE.BufferGeometry; brasses: THREE.BufferGeometry } {
  const L = ROD_INSIDE;
  const h = 0.078;
  const body = rodX({ length: L - 0.2, rA: 0.085, rB: 0.02, bore: 0.058, boreB: 0.004, hA: 0.06, hB: 0.085, half: 0.036, flange: 0.021 });
  const strap = new THREE.Shape();
  strap.moveTo(-0.24, -0.165);
  strap.lineTo(0.09, -0.165);
  strap.bezierCurveTo(0.2, -0.165, 0.2, 0.165, 0.09, 0.165);
  strap.lineTo(-0.24, 0.165);
  strap.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.124, 0, Math.PI * 2, true);
  strap.holes.push(hole);
  const cotter = cylinder(0.018, 0.4, 'y', 12).translate(0, 0, -0.185);
  return { rod: merge([body, plateX(strap, -h, h, 0.006, 20).translate(0, 0, L), cotter.translate(0, 0, L)]), brasses: merge([eyeX(0.1242, 0.1015, -h - 0.006, h + 0.006, 0, L), eyeX(0.0582, 0.0465, -0.036, 0.036)]) };
}

/** heights of the bars the crosshead slides between, from the line of the cylinder */
export const BARS = { low: 0.155, slot: [0.193, 0.284] as [number, number], top: 0.35, wide: 0.1, from: 0.505, to: 2.42 };

/** Crosshead of an outside engine, with the arm that drives the foot of the combination lever; or the inside one without. Origin at its pin. */
export function crossheadGeometry(side: number): { body: THREE.BufferGeometry; slipper: THREE.BufferGeometry; pin: THREE.BufferGeometry } {
  const b = BARS;
  const body: THREE.BufferGeometry[] = [
    // two cheeks either side of the rod's small end
    ...[1, -1].map((s) =>
      plateX(
        polygon([
          [-0.15, -0.06],
          [-0.06, -0.095],
          [0.07, -0.095],
          [0.11, -0.04],
          [0.11, 0.13],
          [-0.15, 0.13],
        ]),
        s > 0 ? 0.041 : -0.066,
        s > 0 ? 0.066 : -0.041,
      ),
    ),
    block(-0.066, 0.066, 0.1, b.low - 0.004, -0.17, 0.13),
    block(-0.046, 0.046, b.low - 0.004, b.slot[0] + 0.004, -0.17, 0.13),
    // socket of the piston rod
    latheZ(
      [
        [-0.27, 0],
        [-0.27, 0.062],
        [-0.16, 0.07],
        [-0.095, 0.062],
        [-0.095, 0],
      ],
      28,
    ),
  ];
  const x0 = P.gear.x - P.gear.h - CYL.x;
  const x1 = P.gear.x + P.gear.h - CYL.x;
  if (side) {
    const a = GEAR.arm;
    const arm = plateX(
      polygon([
        [-0.07, 0.06],
        [0.05, 0.06],
        [a.z + 0.032, a.y - 0.03],
        [a.z - 0.032, a.y - 0.03],
      ]),
      side > 0 ? x0 : -x1,
      side > 0 ? x1 : -x0,
    );
    const u = P.rods.x + P.rods.h - CYL.x + 0.012;
    body.push(arm, pinX(0.02, side > 0 ? x0 : -u, side > 0 ? u : -x0, a.y, a.z, 16));
  }
  const long = side ? x0 + 0.005 : 0.07;
  return {
    body: merge(body),
    slipper: block(-b.wide + 0.004, b.wide - 0.004, b.slot[0] + 0.0025, b.slot[1] - 0.0025, -0.2, 0.2),
    pin: pinX(0.045, side < 0 ? -long : -0.07, side > 0 ? long : 0.07, 0, 0, 24),
  };
}

/** Slide bars: one broad above and two narrow below. Lying along the line of the cylinder, with the origin in its middle. */
export function slideBarsGeometry(): THREE.BufferGeometry {
  const b = BARS;
  const top = plateX(
    polygon([
      [b.from, b.slot[1]],
      [b.to, b.slot[1]],
      [b.to, b.top - 0.02],
      [(b.from + b.to) / 2, b.top + 0.018],
      [b.from, b.top - 0.02],
    ]),
    -b.wide,
    b.wide,
  );
  const low = (x0: number, x1: number) => block(x0, x1, b.low, b.slot[0], b.from, b.to);
  const ends = [b.from + 0.03, b.to - 0.03].flatMap((z) => [-1, 1].map((s) => block(s > 0 ? b.wide - 0.022 : -b.wide, s > 0 ? b.wide : -b.wide + 0.022, b.slot[0], b.slot[1], z - 0.03, z + 0.03)));
  // the foot by which they are bolted to the cylinder cover
  const foot = block(-0.075, 0.075, b.low, b.top - 0.02, CYL.half + CYL.cover - 0.012, b.from + 0.002);
  return merge([top, low(0.052, b.wide), low(-b.wide, -0.052), ...ends, foot]);
}

// ───────────────────────────── valve gear ─────────────────────────────

/** Eccentric rod: from the pin of the return crank at the origin to the foot of the link at +z. */
export const eccentricRodGeometry = (): THREE.BufferGeometry => rodX({ length: ECC_ROD, rA: 0.062, rB: 0.042, bore: 0.0305, boreB: 0.0205, hA: 0.03, hB: 0.026, half: P.rods.h, flange: 0.009 });
/** Radius rod: from the top of the combination lever at the origin, through the die, to its tail in the lifting arm. */
export const RADIUS_TAIL = 0.72;
export function radiusRodGeometry(): THREE.BufferGeometry {
  const h = P.rods.h;
  const R = RADIUS_ROD;
  return merge([
    rodX({ length: R, rA: 0.038, rB: 0.05, bore: 0.0185, boreB: 0.0205, hA: 0.024, hB: 0.027, half: h, flange: 0.009 }),
    block(-h * 0.85, h * 0.85, -0.021, 0.021, R + 0.04, R + RADIUS_TAIL),
  ]);
}
/** The die: a block that slides in the slot of the link, on a pin of the radius rod. Origin at the pin. */
export function dieGeometry(side: number): THREE.BufferGeometry {
  const g = P.gear;
  const out = P.rods.x + P.rods.h + 0.008 - g.x;
  return merge([block(-g.h - 0.004, g.h + 0.004, -0.045, 0.045, -0.0275, 0.0275), pinX(0.02, side > 0 ? 0 : -out, side > 0 ? out : 0, 0, 0, 16)]);
}
/** The expansion link: a curved slot that rocks about its trunnion. Origin at the trunnion. */
export function linkGeometry(side: number): THREE.BufferGeometry {
  const T = GEAR.link;
  const p = { z: 0, y: 0 };
  const edge = (from: number, to: number, w: number): [number, number][] => {
    const out: [number, number][] = [];
    const n = 16;
    for (let i = 0; i <= n; i++) {
      const o = from + ((to - from) * i) / n;
      slotAt(o, p);
      out.push([p.z - T.z + w, o]);
    }
    return out;
  };
  const s = polygon([...edge(-0.285, 0.285, 0.062), ...edge(0.285, -0.285, -0.062)]);
  s.holes.push(new THREE.Path([...edge(-0.25, 0.25, -0.0285), ...edge(0.25, -0.25, 0.0285)].map(([a, b]) => new THREE.Vector2(a, b))));
  const g = P.gear;
  const x0 = side > 0 ? g.x - g.h : -g.x - g.h;
  const link = plateX(s, x0, x0 + 2 * g.h);
  // the foot, a little cranked, with the pin of the eccentric rod
  const foot = plateX(
    polygon([
      [-0.05, -0.27],
      [0.05, -0.27],
      [0.034, -GEAR.foot - 0.032],
      [-0.034, -GEAR.foot - 0.032],
    ]),
    x0,
    x0 + 2 * g.h,
  );
  // the trunnion is on the inner side, on a plate that bridges the slot, so that the die can pass
  const inX = g.x - g.h;
  const m = (a: number, b: number): [number, number] => (side > 0 ? [a, b] : [-b, -a]);
  const out = P.rods.x + P.rods.h + 0.012;
  return merge([
    link,
    foot,
    pinX(0.02, ...m(inX, out), -GEAR.foot, 0, 16),
    block(...m(inX - 0.014, inX - 0.0005), -0.07, 0.07, -0.075, 0.075),
    ...[-0.0455, 0.0455].map((z) => block(...m(inX - 0.002, inX + 0.0005), -0.07, 0.07, z - 0.014, z + 0.014)),
    pinX(0.036, ...m(1.03, inX - 0.004), 0, 0, 24),
  ]);
}

/** Combination lever. Origin at the pin of the valve; the radius rod holds it above, the union link below. */
export function combinationLeverGeometry(side: number): THREE.BufferGeometry {
  const { a, b } = GEAR;
  const g = P.gear;
  const x0 = side > 0 ? g.x - g.h : -g.x - g.h;
  const plate = plateX(
    polygon([
      [-0.03, -b - 0.03],
      [0.03, -b - 0.03],
      [0.05, -0.1],
      [0.05, 0.02],
      [0.034, a + 0.034],
      [-0.034, a + 0.034],
      [-0.05, 0.02],
      [-0.05, -0.1],
    ]),
    x0,
    x0 + 2 * g.h,
  );
  const out = P.rods.x + P.rods.h + 0.01;
  const m = (p: number, q: number): [number, number] => (side > 0 ? [p, q] : [-q, -p]);
  return merge([plate, pinX(0.0182, ...m(g.x, out), a, 0, 16), pinX(0.0182, ...m(g.x, out), -b, 0, 16), pinX(0.03, ...m(CYL.x + 0.02, g.x + g.h + 0.01), 0, 0, 18)]);
}
/** Union link: from the arm of the crosshead at the origin to the foot of the lever at +z. */
export const unionLinkGeometry = (): THREE.BufferGeometry => rodX({ length: UNION, rA: 0.034, rB: 0.034, bore: 0.0205, boreB: 0.0185, hA: 0.02, hB: 0.02, half: P.rods.h });
/** Small crosshead on the end of the valve spindle, sliding in a guide on the chest cover. Origin at the pin. */
export const spindleHeadGeometry = (): THREE.BufferGeometry => merge([block(-0.045, 0.045, -0.04, 0.04, -0.07, 0.07), cylinder(0.034, 0.05, 'z', 16).translate(0, 0, -0.09)]);
export function spindleGuideGeometry(side: number): THREE.BufferGeometry {
  const z0 = CYL.z + CYL.chest + 0.02;
  const y = GEAR.valveY;
  const x = side * CYL.x;
  return merge([block(x - 0.046, x + 0.046, y + 0.0415, y + 0.062, z0, GEAR.leverZ + 0.2), block(x - 0.046, x + 0.046, y - 0.062, y - 0.0415, z0, GEAR.leverZ + 0.2)]);
}

/** Lifting arm on the weighshaft: from the shaft at the origin forward (-z) to the block that carries the tail of the radius rod. */
export function liftingArmGeometry(): THREE.BufferGeometry {
  const L = WEIGHSHAFT.arm;
  const h = P.lift.h;
  const arm = rodX({ length: L, rA: 0.07, rB: 0.045, bore: 0.04, boreB: 0.018, hA: 0.045, hB: 0.028, half: h });
  return arm.rotateY(Math.PI);
}
export const liftingBlockGeometry = (side: number): THREE.BufferGeometry => {
  const d = P.rods.x - P.lift.x; // from the arm in to the rod
  const x = side * d;
  const h = P.rods.h;
  return merge([block(x - h - 0.004, x + h + 0.004, 0.0225, 0.04, -0.05, 0.05), block(x - h - 0.004, x + h + 0.004, -0.04, -0.0225, -0.05, 0.05), pinX(0.0175, side > 0 ? d + h + 0.004 : -P.lift.h - 0.012, side > 0 ? P.lift.h + 0.012 : -d - h - 0.004, 0, 0, 14), block(side > 0 ? d + h + 0.001 : -d - h - 0.008, side > 0 ? d + h + 0.008 : -d - h - 0.001, -0.04, 0.04, -0.05, 0.05)]);
};
/** The weighshaft across the locomotive, with the upright arm for the reach rod. Origin on its axis. */
export function weighshaftGeometry(): THREE.BufferGeometry {
  const w = WEIGHSHAFT;
  const xe = w.reachX + 0.014;
  return merge([pinX(0.0398, -P.lift.x - 0.03, xe, 0, 0, 24), rodX({ length: w.reach, rA: 0.066, rB: 0.034, bore: 0.03, boreB: 0.014, hA: 0.04, hB: 0.022, half: 0.012 }).rotateX(-Math.PI / 2).translate(w.reachX, 0, 0)]);
}

/** Bracket on each side, from the frame round in front of the leading wheel and back outside it: it holds the link and the ends of the slide bars. */
export function motionBracketGeometry(side: number): THREE.BufferGeometry {
  const T = GEAR.link;
  const m = (p: number, q: number): [number, number] => (side > 0 ? [p, q] : [-q, -p]);
  const z1 = CYL.z + BARS.to;
  const y0 = AXLE_Y + BARS.top - 0.02;
  const girder = polygon([
    [-3.4, 1.48],
    [T.z - 0.16, 1.5],
    [T.z - 0.02, 1.56],
    [T.z + 0.1, 1.6],
    [T.z + 0.1, 1.72],
    [T.z - 0.06, 1.8],
    [-3.4, 1.9],
  ]);
  const hole = (z: number, r: number) => {
    const p = new THREE.Path();
    p.absarc(z, 1.69, r, 0, Math.PI * 2, true);
    return p;
  };
  girder.holes.push(hole(-3.12, 0.085), hole(-2.82, 0.08), hole(-2.54, 0.075));
  return merge([
    plateX(girder, ...m(1.004, 1.034)),
    // across in front of the wheel
    block(...m(FRAME.x1, 1.034), 1.48, 1.9, -3.42, -3.39),
    // boss of the trunnion
    eyeX(0.075, 0.037, ...m(1.028, 1.096), T.y, T.z),
    // hanger of the slide bars
    block(...m(CYL.x - 0.075, CYL.x + 0.03), y0, 1.52, z1 - 0.055, z1 - 0.02),
  ]);
}

/** Bearings of the weighshaft on the frames. */
export function weighshaftBearingsGeometry(): THREE.BufferGeometry {
  const w = WEIGHSHAFT;
  // a hair thinner than the frame plates they are let into: sides level with one another flicker
  const [x0, x1] = [FRAME.x0 + 0.001, FRAME.x1 - 0.001];
  return merge([1, -1].flatMap((s) => [eyeX(0.072, 0.0405, s > 0 ? 0.6 : -0.68, s > 0 ? 0.68 : -0.6, w.y, w.z), block(s > 0 ? x0 : -x1, s > 0 ? x1 : -x0, 1.4, w.y - 0.05, w.z - 0.075, w.z + 0.075)]));
}

/** Slide bars of the inside engine and the plate between the frames they are fixed to. */
export function insideBarsGeometry(): THREE.BufferGeometry {
  return slideBarsGeometry();
}

/** A round rod with an eye at each end, for the reach rod. Along +z from the origin. */
export function reachRodGeometry(length: number): THREE.BufferGeometry {
  return merge([cylinder(0.019, length - 0.06, 'z', 14).translate(0, 0, length / 2), eyeX(0.034, 0.0142, -0.016, 0.016), eyeX(0.034, 0.0142, -0.016, 0.016, 0, length)]);
}

// ───────────────────────────── brakes, springs, sand ─────────────────────────────

/** Brake blocks in front of the coupled wheels. Drawn in place, just off the tread; they move back to touch it. */
export function brakeGeometry(): { blocks: THREE.BufferGeometry; hangers: THREE.BufferGeometry } {
  const blocks: THREE.BufferGeometry[] = [];
  const hangers: THREE.BufferGeometry[] = [];
  for (const z of AXLES)
    for (const s of [1, -1]) {
      const shape = new THREE.Shape();
      const r = WHEEL.r + 0.006;
      const a = 0.17;
      shape.absarc(0, 0, r, Math.PI - a, Math.PI + a, false);
      shape.absarc(0, 0, r + 0.042, Math.PI + a, Math.PI - a, true);
      shape.closePath();
      blocks.push(plateX(shape, s > 0 ? 0.725 : -0.815, s > 0 ? 0.815 : -0.725).translate(0, AXLE_Y, z));
      const zb = z - WHEEL.r - 0.03;
      hangers.push(block(s > 0 ? 0.662 : -0.676, s > 0 ? 0.676 : -0.662, 0.78, 1.45, zb - 0.022, zb + 0.022), pinX(0.016, s > 0 ? 0.64 : -0.76, s > 0 ? 0.76 : -0.64, AXLE_Y, zb, 12));
    }
  for (const z of AXLES) hangers.push(pinX(0.026, -0.68, 0.68, 0.8, z - WHEEL.r - 0.03, 14));
  hangers.push(block(-0.03, 0.03, 0.785, 0.815, AXLES[0] - WHEEL.r - 0.03, 3.3));
  return { blocks: merge(blocks), hangers: merge(hangers) };
}

/** Leaf springs hung under the axleboxes, and the axleboxes in the frames. */
export function springsGeometry(): { springs: THREE.BufferGeometry; boxes: THREE.BufferGeometry } {
  const springs: THREE.BufferGeometry[] = [];
  const boxes: THREE.BufferGeometry[] = [];
  const x = (FRAME.x0 + FRAME.x1) / 2;
  for (const z of AXLES)
    for (const s of [1, -1]) {
      for (let i = 0; i < 8; i++) {
        const half = 0.52 - i * 0.058;
        const leaf = new THREE.BoxGeometry(0.1, 0.011, 2 * half, 1, 1, 10);
        const pos = leaf.attributes.position;
        for (let k = 0; k < pos.count; k++) pos.setY(k, pos.getY(k) + 0.32 * pos.getZ(k) ** 2);
        leaf.computeVertexNormals();
        springs.push(leaf.translate(s * (x - 0.09), 0.6 - i * 0.012, z));
      }
      springs.push(box(0.12, 0.13, 0.09).translate(s * (x - 0.09), 0.565, z));
      springs.push(rodBetween(v3(s * (x - 0.09), 0.62, z), v3(s * (x - 0.09), 0.86, z), 0.022, 12));
      for (const e of [-1, 1]) springs.push(rodBetween(v3(s * (x - 0.09), 0.67, z + e * 0.5), v3(s * (x - 0.09), 0.86, z + e * 0.5), 0.015, 10));
      boxes.push(subtract(block(s > 0 ? 0.52 : -0.675, s > 0 ? 0.675 : -0.52, AXLE_Y - 0.17, AXLE_Y + 0.17, z - 0.158, z + 0.158), pinX(0.1095, -0.8, 0.8, AXLE_Y, z, 32)));
    }
  return { springs: merge(springs), boxes: merge(boxes) };
}

/** Pipes that lay sand in front of the leading and the driving wheels. */
export const sandEnd = (s: number, k: number): THREE.Vector3 => v3(s * 0.75, 0.16, AXLES[k] - 0.62);
export function sandPipesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [1, -1])
    for (const k of [0, 1]) {
      const e = sandEnd(s, k);
      const z = AXLES[k] - WHEEL.r - 0.075;
      parts.push(rodBetween(v3(s * 0.7, 1.5, z), v3(s * 0.7, 0.5, z), 0.014, 10), rodBetween(v3(s * 0.7, 0.5, z), e, 0.014, 10), placed(new THREE.SphereGeometry(0.0145, 10, 8), [s * 0.7, 0.5, z]));
    }
  return merge(parts);
}

// ───────────────────────────── bogie ─────────────────────────────

export function bogieFrameGeometry(): THREE.BufferGeometry {
  const [a, b] = BOGIE.z;
  const mid = (a + b) / 2;
  const y = BOGIE.r;
  const side = polygon([
    [a - 0.62, y + 0.1],
    [a - 0.14, y - 0.12],
    [a + 0.14, y - 0.12],
    [mid - 0.4, y + 0.06],
    [mid + 0.4, y + 0.06],
    [b - 0.14, y - 0.12],
    [b + 0.14, y - 0.12],
    [b + 0.45, y + 0.1],
    [b + 0.45, y + 0.26],
    [a - 0.62, y + 0.26],
  ]);
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) {
    parts.push(plateX(side, s > 0 ? 0.55 : -0.58, s > 0 ? 0.58 : -0.55));
    for (const z of BOGIE.z) parts.push(eyeX(0.13, 0.0815, s > 0 ? 0.48 : -0.62, s > 0 ? 0.62 : -0.48, y, z));
  }
  parts.push(block(-0.55, 0.55, y + 0.08, y + 0.24, mid - 0.28, mid + 0.28), cylinder(0.16, 0.2, 'y', 28).translate(0, y + 0.32, mid));
  return merge(parts);
}
