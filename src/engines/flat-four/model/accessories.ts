import * as THREE from 'three';
import { box, cylinder, gear, latheX, merge, placed, rodBetween, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { CASE } from './crankcase';
import { GEARS, RING_GEAR } from './crank';

/**
 * Bolt-on accessories: magnetos, starter, alternator, oil filter and cooler,
 * fuel pump, propeller governor and the oil filler.
 */

const gearPos = (id: string) => {
  const g = GEARS.find((x) => x.id === id)!;
  return { x: g.x, y: g.y };
};

export const MAGNETO = {
  L: { ...gearPos('magL'), z: CASE.accZ1 },
  R: { ...gearPos('magR'), z: CASE.accZ1 },
  radius: 0.04,
  length: 0.085,
  capLength: 0.035,
};

/** Magneto with its mounting face at z = 0 and the body toward -Z. */
export function magnetoGeometry(): { body: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const { radius, length, capLength } = MAGNETO;
  const body = merge([
    latheX(
      [
        [0, 0],
        [0, radius + 0.008],
        [-0.008, radius + 0.008],
        [-0.012, radius],
        [-length, radius],
        [-length, 0],
      ],
      28,
    ).rotateY(-Math.PI / 2),
    // cooling ribs
    ...[0.03, 0.045, 0.06].map((z) => placed(cylinder(radius + 0.003, 0.004, 'z', 28), [0, 0, -z])),
    // nameplate boss
    placed(box(0.03, 0.006, 0.03), [0, radius, -0.05]),
  ]);
  const cap = latheX(
    [
      [-length, 0],
      [-length, radius - 0.002],
      [-length - capLength * 0.7, radius - 0.006],
      [-length - capLength, radius - 0.016],
      [-length - capLength, 0],
    ],
    28,
  ).rotateY(-Math.PI / 2);
  return { body, cap };
}

/** Where ignition lead number `i` (0..3) leaves the magneto cap, relative to the magneto origin. */
export function leadOutlet(i: number): THREE.Vector3 {
  const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
  return v3(0.016 * Math.cos(a), 0.016 * Math.sin(a), -MAGNETO.length - MAGNETO.capLength);
}

export const OIL_FILTER = { x: 0, y: 0.15, z: CASE.accZ1, radius: 0.04, length: 0.11 };

export function oilFilterGeometry(): { can: THREE.BufferGeometry; base: THREE.BufferGeometry } {
  const f = OIL_FILTER;
  const can = latheX(
    [
      [-0.018, 0],
      [-0.018, f.radius],
      [-f.length + 0.01, f.radius],
      [-f.length, f.radius - 0.012],
      [-f.length, 0.012],
      [-f.length - 0.006, 0.012],
      [-f.length - 0.006, 0],
    ],
    32,
  )
    .rotateY(-Math.PI / 2)
    .translate(f.x, f.y, f.z);
  const base = placed(cylinder(f.radius + 0.004, 0.018, 'z', 32), [f.x, f.y, f.z - 0.009]);
  return { can, base };
}

export const FUEL_PUMP = { x: 0.105, y: -0.07, z: CASE.accZ1 };

/** Engine-driven diaphragm fuel pump. */
export function fuelPumpGeometry(): THREE.BufferGeometry {
  const p = FUEL_PUMP;
  return merge([
    placed(cylinder(0.026, 0.03, 'z', 20), [p.x, p.y, p.z - 0.015]),
    placed(cylinder(0.034, 0.008, 'z', 20), [p.x, p.y, p.z - 0.032]),
    placed(new THREE.SphereGeometry(0.03, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2), [p.x, p.y, p.z - 0.036]),
    placed(cylinder(0.034, 0.002, 'z', 20), [p.x, p.y, p.z - 0.036]),
  ]);
}

export const STARTER = { x: 0.125, y: -0.125, z0: 0.176, z1: 0.262, radius: 0.038, pinionR: 0.0125, pinionRest: 0.2675, pinionEngaged: RING_GEAR.z };

export function starterGeometry(): THREE.BufferGeometry {
  const s = STARTER;
  const len = s.z1 - s.z0;
  return merge([
    placed(cylinder(s.radius, len, 'z', 28), [s.x, s.y, s.z0 + len / 2]),
    placed(cylinder(s.radius + 0.004, 0.012, 'z', 28), [s.x, s.y, s.z1 - 0.006]),
    placed(cylinder(s.radius + 0.004, 0.01, 'z', 28), [s.x, s.y, s.z0 + 0.005]),
    // solenoid piggy-backed on the motor
    placed(cylinder(0.017, 0.06, 'z', 18), [s.x + 0.036, s.y + 0.036, s.z0 + 0.04]),
    // bracket to the crankcase
    placed(box(0.05, 0.016, 0.03), [s.x - 0.03, s.y + 0.04, s.z0 + 0.012]),
    // shaft the pinion slides on
    rodBetween(v3(s.x, s.y, s.z1), v3(s.x, s.y, s.pinionEngaged + 0.01), 0.005, 10),
  ]);
}

/** Starter pinion, centred on the origin. */
export function pinionGeometry(): THREE.BufferGeometry {
  const teeth = Math.round((RING_GEAR.teeth * STARTER.pinionR) / RING_GEAR.radius);
  return gear(teeth, STARTER.pinionR, 0.012, 0.005);
}
export const PINION_TEETH = Math.round((RING_GEAR.teeth * STARTER.pinionR) / RING_GEAR.radius);

export const ALTERNATOR = { x: -0.195, y: -0.14, z0: 0.196, z1: 0.26, radius: 0.05, pulleyR: 0.03, pulleyZ: RING_GEAR.z - 0.012 };

export function alternatorGeometry(): { body: THREE.BufferGeometry; pulley: THREE.BufferGeometry } {
  const a = ALTERNATOR;
  const len = a.z1 - a.z0;
  const parts: THREE.BufferGeometry[] = [
    latheX(
      [
        [a.z0, 0],
        [a.z0, a.radius - 0.008],
        [a.z0 + 0.008, a.radius],
        [a.z1 - 0.008, a.radius],
        [a.z1, a.radius - 0.008],
        [a.z1, 0],
      ],
      28,
    )
      .rotateY(-Math.PI / 2)
      .translate(a.x, a.y, 0),
  ];
  // ventilation ribs
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    parts.push(placed(box(0.004, 0.006, len - 0.02), [a.x + (a.radius + 0.001) * Math.cos(ang), a.y + (a.radius + 0.001) * Math.sin(ang), a.z0 + len / 2], [0, 0, ang + Math.PI / 2]));
  }
  // adjusting arm up to the crankcase
  parts.push(rodBetween(v3(a.x + 0.02, a.y + 0.045, a.z0 + 0.02), v3(-0.12, -0.05, 0.172), 0.006, 8));
  const pulley = latheX(
    [
      [a.z1, 0],
      [a.z1, 0.012],
      [a.pulleyZ - 0.007, 0.012],
      [a.pulleyZ - 0.007, a.pulleyR + 0.004],
      [a.pulleyZ - 0.003, a.pulleyR - 0.002],
      [a.pulleyZ + 0.003, a.pulleyR - 0.002],
      [a.pulleyZ + 0.007, a.pulleyR + 0.004],
      [a.pulleyZ + 0.007, 0],
    ],
    24,
  )
    .rotateY(-Math.PI / 2)
    .translate(a.x, a.y, 0);
  return { body: merge(parts), pulley };
}

/** Drive belt round the crankshaft pulley and the alternator pulley. */
export function beltGeometry(): THREE.BufferGeometry {
  const a = ALTERNATOR;
  const R1 = 0.141;
  const R2 = a.pulleyR;
  const d = Math.hypot(a.x, a.y);
  const base = Math.atan2(a.y, a.x);
  // open belt: tangent points are offset by this angle on both pulleys
  const off = Math.acos((R1 - R2) / d);
  const pts: THREE.Vector3[] = [];
  const n = 40;
  for (let i = 0; i <= n; i++) {
    const t = base + off + ((2 * Math.PI - 2 * off) * i) / n;
    pts.push(v3(R1 * Math.cos(t), R1 * Math.sin(t), a.pulleyZ));
  }
  const m = 14;
  for (let i = 0; i <= m; i++) {
    const t = base - off + (2 * off * i) / m;
    pts.push(v3(a.x + R2 * Math.cos(t), a.y + R2 * Math.sin(t), a.pulleyZ));
  }
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.5);
  const g = new THREE.TubeGeometry(curve, 160, 0.0045, 6, true);
  return g.scale(1, 1, 1);
}

export const GOVERNOR = { x: 0.082, y: 0.03, z: 0.21 };

/** Propeller governor on the side of the nose. */
export function governorGeometry(): THREE.BufferGeometry {
  const g = GOVERNOR;
  return merge([
    placed(cylinder(0.022, 0.05, 'x', 20), [g.x, g.y, g.z]),
    placed(cylinder(0.027, 0.008, 'x', 20), [g.x - 0.022, g.y, g.z]),
    placed(cylinder(0.014, 0.018, 'x', 14), [g.x + 0.032, g.y, g.z]),
    // control arm
    placed(box(0.004, 0.034, 0.008), [g.x + 0.036, g.y + 0.014, g.z]),
  ]);
}

export const COOLER = { x: -0.18, y: 0.21, z: -0.436, w: 0.15, h: 0.13, d: 0.055 };

export function oilCoolerGeometry(): { core: THREE.BufferGeometry; tanks: THREE.BufferGeometry } {
  const c = COOLER;
  const fins: THREE.BufferGeometry[] = [];
  const n = 22;
  for (let i = 0; i < n; i++) {
    fins.push(placed(box(0.0016, c.h - 0.004, c.d - 0.004), [c.x - c.w / 2 + 0.02 + (i / (n - 1)) * (c.w - 0.04), c.y, c.z]));
  }
  for (let j = 0; j < 5; j++) {
    fins.push(placed(box(c.w - 0.036, 0.005, c.d - 0.012), [c.x, c.y - c.h / 2 + 0.015 + (j / 4) * (c.h - 0.03), c.z]));
  }
  const tanks = merge([
    placed(box(0.018, c.h, c.d), [c.x - c.w / 2 + 0.009, c.y, c.z]),
    placed(box(0.018, c.h, c.d), [c.x + c.w / 2 - 0.009, c.y, c.z]),
  ]);
  return { core: merge(fins), tanks };
}

/** Oil hoses between the accessory housing and the cooler: [to the cooler, back from it]. */
export function coolerHosePaths(): [THREE.Vector3[], THREE.Vector3[]] {
  const c = COOLER;
  const out = [v3(-0.05, 0.19, CASE.accZ1 + 0.01), v3(-0.06, 0.21, CASE.accZ1 - 0.04), v3(-0.13, 0.2, c.z + 0.02), v3(c.x + c.w / 2 - 0.009, c.y + 0.03, c.z + 0.028)];
  const back = [v3(c.x - c.w / 2 + 0.009, c.y - 0.03, c.z + 0.028), v3(c.x - c.w / 2 + 0.02, c.y - 0.08, c.z + 0.07), v3(-0.14, 0.0, CASE.accZ1 - 0.03), v3(-0.1, -0.02, CASE.accZ1 + 0.008)];
  return [out, back];
}

export function hoseGeometry(path: THREE.Vector3[], radius = 0.008): THREE.BufferGeometry {
  const hose = sweepRod(path, radius, 36, 10);
  // fittings at both ends
  const a = sweepRod([path[0], path[0].clone().lerp(path[1], 0.18)], radius + 0.003, 2, 6);
  const n = path.length;
  const b = sweepRod([path[n - 1].clone().lerp(path[n - 2], 0.18), path[n - 1]], radius + 0.003, 2, 6);
  return merge([hose, a, b]);
}

/** Oil filler tube with dipstick, on top of the crankcase. */
export function oilFillerGeometry(): { tube: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const a = v3(-0.085, 0.142, 0.06);
  const b = v3(-0.118, 0.262, 0.06);
  const dir = b.clone().sub(a).normalize();
  return {
    tube: sweepPipe([a, b], 0.015, 0.0125, 1, 18),
    cap: merge([rodBetween(b, b.clone().addScaledVector(dir, 0.014), 0.02, 16), rodBetween(b.clone().addScaledVector(dir, 0.014), b.clone().addScaledVector(dir, 0.022), 0.008, 10)]),
  };
}
