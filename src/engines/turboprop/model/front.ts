import * as THREE from 'three';
import { box, coilSpring, cylinder, extrude, gear, merge, placed, rodBetween, subtract, v3 } from '../../../core/geom';
import { latheZ, polar } from '../../shared/blading';
import { chordFraction } from '../../shared/propeller';
import { type BladeShape, propellerBlade } from '../../shared/propellerModel';
import { PROPELLER } from '../sim';
import { PITCH } from '../spec';
import { GEARS, PROP, PT_SHAFT, RGB, TAU, pitchR } from './layout';
import { sheet } from './core';

/**
 * The front of the engine: the reduction gearbox, with the torque meter in
 * its first stage, the governors on its casing, and the propeller.
 */

// ───────────────────────────── reduction gearbox ─────────────────────────────

/** Outer line of the gearbox casing, rear to front. */
const RGB_LINE: [number, number][] = [
  [RGB.z0, 0.255],
  [RGB.z0 + 0.014, 0.255],
  [RGB.z0 + 0.014, 0.236],
  [0.46, 0.236],
  [0.52, 0.19],
  [0.64, 0.182],
  [0.69, 0.15],
  [0.725, 0.105],
  [RGB.z1, 0.075],
];

export function rgbCaseGeometry(): THREE.BufferGeometry {
  const shell = sheet(RGB_LINE, -0.008, 96);
  // a web between the stages carries the bearing of the first carrier
  const web = latheZ([
    [0.47, 0.06],
    [0.478, 0.06],
    [0.478, 0.2],
    [0.47, 0.205],
  ]);
  return merge([shell, web]);
}

const g1 = GEARS.stage1;
const g2 = GEARS.stage2;
export const STAGE = {
  s1: { sunR: pitchR(g1.sun, g1.module), planetR: pitchR(g1.planet, g1.module), ringR: pitchR(g1.ring, g1.module) },
  s2: { sunR: pitchR(g2.sun, g2.module), planetR: pitchR(g2.planet, g2.module), ringR: pitchR(g2.ring, g2.module) },
};

/** A ring gear: teeth on the inside, extruded along Z and centred on z = 0. */
export function ringGearGeometry(teeth: number, module: number, width: number, outer: number): THREE.BufferGeometry {
  const rp = (teeth * module) / 2;
  const ra = rp - module * 0.9;
  const rf = rp + module * 1.1;
  const s = new THREE.Shape();
  s.absarc(0, 0, outer, 0, TAU, false);
  const hole = new THREE.Path();
  const step = TAU / teeth;
  for (let i = 0; i < teeth; i++) {
    // a gap centred on angle a + step/2; the teeth point inward between the gaps
    const a = i * step;
    const pts: [number, number][] = [
      [ra, a - step * 0.2],
      [ra, a + step * 0.2],
      [rf, a + step * 0.33],
      [rf, a + step * 0.67],
    ];
    pts.forEach(([r, ang], k) => {
      const x = r * Math.cos(ang);
      const y = r * Math.sin(ang);
      if (i === 0 && k === 0) hole.moveTo(x, y);
      else hole.lineTo(x, y);
    });
  }
  hole.closePath();
  s.holes.push(hole);
  return extrude(s, width, 0, 6).translate(0, 0, -width / 2);
}

export function gearTrainGeometry(): Record<'sun1' | 'planet1' | 'ring1' | 'carrier1' | 'sun2' | 'planet2' | 'ring2' | 'carrier2', THREE.BufferGeometry> {
  const s1 = STAGE.s1;
  const s2 = STAGE.s2;
  const orbit1 = s1.sunR + s1.planetR;
  const orbit2 = s2.sunR + s2.planetR;
  const pins = (orbit: number, z: number, len: number) => merge(Array.from({ length: 3 }, (_, i) => placed(cylinder(0.008, len, 'z', 12), [orbit * Math.cos((i / 3) * TAU), orbit * Math.sin((i / 3) * TAU), z])));
  // the first carrier turns the second sun through a short quill
  const carrier1 = merge([
    latheZ([
      [RGB.stage1Z + g1.width / 2 + 0.002, 0.022],
      [RGB.stage1Z + g1.width / 2 + 0.002, orbit1 + 0.016],
      [RGB.stage1Z + g1.width / 2 + 0.012, orbit1 + 0.016],
      [RGB.stage1Z + g1.width / 2 + 0.012, 0.035],
      // a hair short of the second sun: faces that touch flicker in a section
      [RGB.stage2Z - g2.width / 2 - 0.0002, 0.035],
      [RGB.stage2Z - g2.width / 2 - 0.0002, 0.022],
    ]),
    // the pins end a hair inside the plate: faces level with one another flicker
    pins(orbit1, RGB.stage1Z + 0.00585, g1.width + 0.0117),
  ]);
  const carrier2 = merge([
    latheZ([
      [RGB.stage2Z + g2.width / 2 + 0.002, 0.03],
      [RGB.stage2Z + g2.width / 2 + 0.002, orbit2 + 0.02],
      [RGB.stage2Z + g2.width / 2 + 0.014, orbit2 + 0.02],
      [RGB.stage2Z + g2.width / 2 + 0.03, 0.05],
      [PROP.flangeZ, 0.05],
      [PROP.flangeZ, 0.1],
      // and here of the hub
      [PROP.flangeZ + 0.0138, 0.1],
      [PROP.flangeZ + 0.0138, 0.03],
    ]),
    pins(orbit2, RGB.stage2Z + 0.008, g2.width + 0.014),
  ]);
  return {
    sun1: gear(g1.sun, s1.sunR, g1.width, 0.012).translate(0, 0, RGB.stage1Z),
    planet1: gear(g1.planet, s1.planetR, g1.width - 0.002, 0.009),
    ring1: ringGearGeometry(g1.ring, g1.module, g1.width, s1.ringR + 0.014).translate(0, 0, RGB.stage1Z),
    carrier1,
    sun2: gear(g2.sun, s2.sunR, g2.width, 0.02).translate(0, 0, RGB.stage2Z),
    planet2: gear(g2.planet, s2.planetR, g2.width - 0.002, 0.009),
    ring2: ringGearGeometry(g2.ring, g2.module, g2.width, s2.ringR + 0.016).translate(0, 0, RGB.stage2Z),
    carrier2,
  };
}

/** Where the planets of each stage sit round the sun. */
export const ORBIT = { s1: STAGE.s1.sunR + STAGE.s1.planetR, s2: STAGE.s2.sunR + STAGE.s2.planetR };

/**
 * The torque meter: the first-stage ring gear is held by helical splines, so
 * the reaction to the torque pushes it forward against a piston. The piston
 * lets oil into its chamber until the pressure balances the push, and that
 * pressure is the torque reading.
 */
export function torqueMeterGeometry(): { chamber: THREE.BufferGeometry; transmitter: THREE.BufferGeometry } {
  const z = RGB.stage1Z - g1.width / 2 - 0.004;
  const chamber = merge([
    latheZ([
      [z - 0.022, STAGE.s1.ringR + 0.004],
      [z, STAGE.s1.ringR + 0.004],
      [z, 0.15],
      [z - 0.022, 0.15],
    ]),
    // the helical splines on the ring's rim
    ...Array.from({ length: 18 }, (_, i) => placed(box(0.006, 0.008, g1.width + 0.01), [(STAGE.s1.ringR + 0.018) * Math.cos((i / 18) * TAU), (STAGE.s1.ringR + 0.018) * Math.sin((i / 18) * TAU), RGB.stage1Z], [0, 0.35, (i / 18) * TAU])),
  ]);
  const transmitter = merge([placed(cylinder(0.026, 0.06, 'x', 20), [0.262, 0.04, 0.39]), placed(box(0.04, 0.03, 0.03), [0.304, 0.04, 0.39])]);
  return { chamber, transmitter };
}

/** The chip detector: a magnet on a plug at the bottom of the gearbox. */
export const CHIP = { y: -0.236, z: 0.43 };
export function chipDetectorGeometry(): THREE.BufferGeometry {
  return merge([placed(cylinder(0.012, 0.03, 'y', 6), [0, CHIP.y - 0.012, CHIP.z]), placed(cylinder(0.008, 0.02, 'y', 12), [0, CHIP.y + 0.01, CHIP.z]), placed(cylinder(0.004, 0.03, 'z', 8), [0, CHIP.y - 0.03, CHIP.z + 0.015])]);
}

/** The propeller governor sits on top of the gearbox, with the beta valve and the power turbine governor in it. */
export const GOVERNOR = { x: 0, y0: 0.18, y1: 0.28, z: 0.6, r: 0.042 };
export function governorGeometry(): { body: THREE.BufferGeometry; lever: THREE.BufferGeometry } {
  const g = GOVERNOR;
  const body = merge([placed(cylinder(g.r, g.y1 - g.y0, 'y', 28), [g.x, (g.y0 + g.y1) / 2, g.z]), placed(cylinder(g.r + 0.012, 0.012, 'y', 28), [g.x, g.y0 + 0.006, g.z]), placed(box(0.05, 0.04, 0.06), [g.x, g.y1 - 0.03, g.z - 0.05])]);
  const lever = merge([placed(box(0.006, 0.012, 0.07), [0, 0, 0.03]), placed(cylinder(0.009, 0.012, 'x', 12), [0, 0, 0])]);
  return { body, lever };
}
export const GOVERNOR_LEVER = { x: GOVERNOR.r + 0.006, y: GOVERNOR.y1 - 0.02, z: GOVERNOR.z + 0.01 };

/** A second, hydraulic governor that dumps the oil from the propeller hub if the first one fails and the propeller runs away. */
export const OVERSPEED = { y: 0.05, z: 0.56 };
export function overspeedGovernorGeometry(): THREE.BufferGeometry {
  return merge([placed(cylinder(0.032, 0.07, 'x', 24), [-0.215, OVERSPEED.y, OVERSPEED.z]), placed(cylinder(0.04, 0.01, 'x', 24), [-0.182, OVERSPEED.y, OVERSPEED.z])]);
}

/** The reversing lever and the carbon block that rides on the beta ring and tells the beta valve where the blades are. */
export function betaLinkageGeometry(): THREE.BufferGeometry {
  // the block stands a hair out of the ring when the blades are feathered: faces level with one another flicker
  return merge([rodBetween(v3(0, 0.26, GOVERNOR.z + 0.05), v3(0, 0.2, 0.7), 0.005, 8), rodBetween(v3(0, 0.2, 0.7), v3(0, 0.138, PROP.flangeZ + 0.004), 0.005, 8), placed(box(0.02, 0.016, 0.016), [0, 0.13, PROP.flangeZ + 0.0043])]);
}

// ───────────────────────────── propeller ─────────────────────────────

export const BLADES = PROPELLER.blades;
export const PROP_RADIUS = PROPELLER.radius;
const BLADE: BladeShape = {
  radius: PROP_RADIUS,
  camber: 0.035,
  // a quarter wider than the standard planform
  chord: (x) => chordFraction(Math.max(x, 0.26)) * PROP_RADIUS * 1.25,
  thickness: (x) => 0.16 - 0.1 * x,
  shank: { width: 0.085, thickness: 0.98, from: 0.13, to: 0.26 },
  axis: { at: 0.38, shank: 0.12 },
  twistFrom: 0.18,
};

/** One blade between two radial fractions: a round shank in the hub, blending into the twisted aerofoil. */
export const bladeGeometry = (from = 0.1, to = 1, stations = 36): THREE.BufferGeometry => propellerBlade(BLADE, from, to, stations);

/** The hub: a barrel on the shaft flange with a socket for each blade. */
export function hubGeometry(): THREE.BufferGeometry {
  const z = PROP.bladeZ;
  const parts = [
    latheZ(
      [
        [PROP.flangeZ + 0.014, 0.04],
        [PROP.flangeZ + 0.014, 0.1],
        [z - 0.06, PROP.hubR],
        [z + 0.06, PROP.hubR],
        [z + 0.075, 0.09],
        [z + 0.075, 0.04],
      ],
      64,
    ),
  ];
  for (let b = 0; b < BLADES; b++) {
    const a = Math.PI / 2 + (b / BLADES) * TAU;
    parts.push(rodBetween(polar(PROP.hubR - 0.02, a, z), polar(PROP.hubR + 0.035, a, z), 0.06, 32));
  }
  return merge(parts);
}

/**
 * The servo cylinder in front of the hub. Oil from the governor pushes its
 * piston forward and the blades toward fine pitch and reverse; the spring
 * inside and the counterweights on the blades push them back toward feather.
 */
export const SERVO = { z0: PROP.bladeZ + 0.07, z1: PROP.bladeZ + 0.13, r: 0.085 };
export function servoGeometry(): { cylinder: THREE.BufferGeometry; piston: THREE.BufferGeometry; spring: THREE.BufferGeometry } {
  const s = SERVO;
  const cyl = latheZ(
    [
      [s.z0, 0.03],
      [s.z0, s.r],
      [s.z1, s.r],
      [s.z1 + 0.008, s.r - 0.012],
      [s.z1 + 0.008, 0.03],
      [s.z1 - 0.004, 0.03],
      [s.z1 - 0.004, s.r - 0.006],
      [s.z0 + 0.006, s.r - 0.006],
      [s.z0 + 0.006, 0.03],
    ],
    56,
  );
  // the piston, at z = 0 when the blades are feathered; the view slides it along
  const piston = merge([latheZ([[-0.006, 0.02], [-0.006, s.r - 0.007], [0.006, s.r - 0.007], [0.006, 0.02]], 56), placed(cylinder(0.018, 0.09, 'z', 16), [0, 0, -0.045])]);
  const spring = coilSpring(0.055, 0.005, 6, 1).rotateY(-Math.PI / 2);
  return { cylinder: cyl, piston, spring };
}
/** Travel of the servo piston from feather to full reverse, m. */
export const SERVO_TRAVEL = 0.034;
/** Where the piston stands when the blades are feathered. */
export const SERVO_REST = SERVO.z0 + 0.013;
export const servoFraction = (pitch: number): number => THREE.MathUtils.clamp((PITCH.feather - pitch) / (PITCH.feather - PITCH.reverse), 0, 1);

/** The spinner, with openings for the blade roots. */
export function spinnerGeometry(): THREE.BufferGeometry {
  const n = 16;
  const at = (t: number, inset: number): [number, number] => [PROP.spinnerZ0 + (PROP.spinnerTip - PROP.spinnerZ0) * t - inset, Math.max(0.0005, PROP.spinnerR * Math.sqrt(Math.max(0, 1 - Math.pow(t, 1.6))) - inset)];
  const outer: [number, number][] = [];
  for (let i = 0; i <= n; i++) outer.push(at(i / n, 0));
  const inner: [number, number][] = [];
  for (let i = n - 1; i >= 0; i--) inner.push(at(i / n, 0.004));
  const shell = latheZ([...outer, ...inner], 64);
  const holes: THREE.BufferGeometry[] = [];
  for (let b = 0; b < BLADES; b++) {
    const a = Math.PI / 2 + (b / BLADES) * TAU;
    holes.push(rodBetween(polar(0.12, a, PROP.bladeZ), polar(0.3, a, PROP.bladeZ), 0.066, 28));
  }
  return subtract(shell, merge(holes));
}

/** The beta ring behind the hub: it moves fore and aft with the blade angle. */
export function betaRingGeometry(): THREE.BufferGeometry {
  return merge([
    latheZ([
      [-0.006, 0.108],
      [0.006, 0.108],
      [0.006, 0.126],
      [-0.006, 0.126],
    ]),
    ...Array.from({ length: 3 }, (_, i) => placed(cylinder(0.005, 0.11, 'z', 8), [0.117 * Math.cos((i / 3) * TAU + 0.5), 0.117 * Math.sin((i / 3) * TAU + 0.5), 0.055])),
  ]);
}
export const BETA_RING = { z: PROP.flangeZ + 0.006, travel: 0.02 };

/** Bolts round the propeller flange. */
export function flangeBoltsGeometry(): THREE.BufferGeometry {
  return merge(Array.from({ length: 8 }, (_, i) => placed(cylinder(0.008, 0.03, 'z', 6), [0.08 * Math.cos((i / 8) * TAU), 0.08 * Math.sin((i / 8) * TAU), PROP.flangeZ + 0.01])));
}

export { PT_SHAFT, extrude };
