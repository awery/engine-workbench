import * as THREE from 'three';
import { cylinder, latheX, merge, placed, rodBetween, subtract, union, v3 } from '../../../core/geom';
import { CYL_ANGLE, N_CYL } from '../params';
import { BARREL, CAM, CAM_DRIVE, CASE, NOSE, cylToEngine, tappetDir, tappetSeat } from './layout';
import { CRANK, reductionGearCentre } from './moving';

/**
 * The crankcase: the main section the cylinders stand on and the nose section
 * with the cam ring and tappets. The supercharger and accessory sections
 * behind are in `rear.ts`.
 */

/** A body of revolution about Z, from [z, r] pairs. */
export function latheZ(profile: [number, number][], segments = 64): THREE.BufferGeometry {
  return latheX(profile, segments).rotateY(-Math.PI / 2);
}

/** A cylinder along cylinder k's axis, from radius r0 to r1, in engine coordinates. */
function alongCylinder(k: number, r0: number, r1: number, radius: number, radial = 32): THREE.BufferGeometry {
  return rodBetween(cylToEngine(k, v3(r0, 0, 0)), cylToEngine(k, v3(r1, 0, 0)), radius, radial);
}

/** Main section: a drum with a raised pad for each cylinder, hollow for the crank and rods. */
export function mainCaseGeometry(): THREE.BufferGeometry {
  const c = CASE;
  const drumR = 0.228;
  let body = latheZ(
    [
      [c.z0, 0.07],
      [c.z0, drumR - 0.008],
      [c.z0 + 0.008, drumR],
      [c.z1 - 0.008, drumR],
      [c.z1, drumR - 0.008],
      [c.z1, 0.07],
    ],
    90,
  );
  // neighbouring pads overlap, every third one does not: three groups, one boolean each
  const thirds = (make: (k: number) => THREE.BufferGeometry) => [0, 1, 2].map((j) => merge([j, j + 3, j + 6].map(make)));
  body = union(body, ...thirds((k) => alongCylinder(k, 0.19, c.apothem, BARREL.flangeR + 0.004, 48)));
  const cutters: THREE.BufferGeometry[] = [];
  // the cavity, the main bearing bores through the end walls, and the pads trimmed to the drum's width
  cutters.push(
    merge([
      cylinder(c.cavityR, 2 * c.cavityZ, 'z', 90),
      placed(cylinder(0.4, 0.1, 'z', 48), [0, 0, c.z1 + 0.05]),
      placed(cylinder(0.4, 0.1, 'z', 48), [0, 0, c.z0 - 0.05]),
    ]),
  );
  body = subtract(body, ...cutters, cylinder(CRANK.journalR + 0.017, 2 * c.z1 + 0.02, 'z', 48));
  return subtract(body, ...thirds((k) => alongCylinder(k, 0.18, c.apothem + 0.01, BARREL.outer + 0.0022, 48)));
}

/** Ring of through-bolts that hold the two halves of the main section together, between the cylinders. */
export function caseBoltsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < N_CYL; k++) {
    const a = CYL_ANGLE[k] + Math.PI / N_CYL;
    const r = 0.214;
    const x = -r * Math.sin(a);
    const y = r * Math.cos(a);
    parts.push(placed(cylinder(0.0075, 2 * CASE.z1 + 0.02, 'z', 6), [x, y, 0]));
  }
  return merge(parts);
}

/**
 * Nose section: a cone from the main section to the thrust bearing, with a
 * band in the middle where the tappet guides stand round the cam ring.
 */
export function noseGeometry(): THREE.BufferGeometry {
  const n = NOSE;
  const wall = 0.008;
  let body = latheZ(
    [
      // outside, back to front
      [n.z0, 0.212],
      [n.z0 + 0.012, 0.212],
      [n.z0 + 0.016, n.bandR],
      [n.bandZ1, n.bandR],
      [n.coneZ, n.coneR],
      [n.coneZ + 0.01, n.noseR],
      [n.noseZ1, n.noseR],
      // inside, front to back
      [n.noseZ1, CRANK.shaftR + 0.012],
      [n.noseZ1 - 0.012, CRANK.shaftR + 0.012],
      [n.noseZ1 - 0.012, n.noseR - wall],
      [n.coneZ + 0.004, n.noseR - wall],
      [n.coneZ - 0.004, n.coneR - wall],
      [n.bandZ1 - 0.004, n.bandR - 0.026],
      [n.z0 + 0.02, n.bandR - 0.026],
      [n.z0 + 0.008, 0.2],
      [n.z0, 0.2],
    ],
    90,
  );
  const bosses: THREE.BufferGeometry[] = [];
  const bores: THREE.BufferGeometry[] = [];
  for (let k = 0; k < N_CYL; k++) {
    for (const kind of ['intake', 'exhaust'] as const) {
      const dir = tappetDir(kind);
      const seat = tappetSeat(kind);
      // the guide stops short of the lobes of the other track
      const a = cylToEngine(k, seat.clone().addScaledVector(dir, -0.038));
      const b = cylToEngine(k, seat.clone().addScaledVector(dir, 0.018));
      bosses.push(rodBetween(a, b, CAM.tappetR + 0.0065, 20));
      bores.push(rodBetween(cylToEngine(k, seat.clone().addScaledVector(dir, -0.06)), cylToEngine(k, seat.clone().addScaledVector(dir, 0.03)), CAM.tappetR + 0.0004, 16));
    }
  }
  // the guides stand clear of one another: one boolean for all the bosses and one for all the bores
  return subtract(union(body, merge(bosses)), merge(bores));
}

/** The fixed stud the cam reduction gear turns on, from the main section's front wall. */
export function camGearStudGeometry(): THREE.BufferGeometry {
  const c = reductionGearCentre();
  const z0 = CASE.z1 - 0.004;
  const z1 = CAM_DRIVE.pinionZ + 0.01;
  return merge([placed(cylinder(0.0068, z1 - z0, 'z', 16), [c.x, c.y, (z0 + z1) / 2]), placed(cylinder(0.016, 0.012, 'z', 24), [c.x, c.y, z0 + 0.006])]);
}
