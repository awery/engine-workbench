import * as THREE from 'three';
import { box, crisp, cylinder, hollow, latheX, merge, sweepPipe, v3 } from '../../../core/geom';
import { type RowSpec, bearingGeometry, bladeRow } from '../../shared/blading';
import { latheY } from './chamber';
import { GG, TP } from './layout';

/**
 * The turbopump and the gas generator. The shaft stands upright beside the
 * chamber: the oxygen pump on top, drawing straight down from its tank, the
 * fuel pump under it, then the turbine, which the gas generator beside it
 * drives. The rotor is built about its own axis, at the origin, so that it
 * can be turned as a whole; everything else is placed on the stand.
 */

/** Move a part built on the turbopump's axis to where the turbopump stands. */
const onAxis = (g: THREE.BufferGeometry) => g.translate(TP.x, 0, TP.z);
/** A blade row is built along Z; stand it up along Y. */
const upright = (s: RowSpec) => bladeRow(s).rotateX(-Math.PI / 2);
/** A torus in a horizontal plane, made hollow so a section shows its passage. */
const volute = (y: number, r: number, tube: number, wall = 0.008) =>
  hollow(new THREE.TorusGeometry(r, tube, 18, 96).rotateX(Math.PI / 2), new THREE.TorusGeometry(r, tube - wall, 18, 96).rotateX(Math.PI / 2)).translate(0, y, 0);

export const SHAFT_R = 0.024;
const BEARINGS = [0.052, -0.195];

/** The parts that stand still. */
export function casingGeometry(): {
  loxPump: THREE.BufferGeometry;
  fuelPump: THREE.BufferGeometry;
  housings: THREE.BufferGeometry;
  turbine: THREE.BufferGeometry;
  manifold: THREE.BufferGeometry;
  exhaust: THREE.BufferGeometry;
  nozzles: THREE.BufferGeometry;
} {
  const loxPump = merge([
    crisp(
      latheY(
        [
          [TP.inletTop, 0.112],
          [TP.inletTop, 0.078],
          [0.25, 0.078],
          [0.235, 0.14],
          [0.125, 0.14],
          [0.105, 0.054],
          [0.0805, 0.054],
          [0.0805, 0.12],
          [0.11, 0.155],
          [0.245, 0.155],
          [0.29, 0.098],
          [TP.inletTop - 0.025, 0.098],
          [TP.inletTop - 0.025, 0.112],
        ],
        72,
      ),
      0.5,
    ),
    volute(TP.loxImpeller, TP.loxVolute.r, TP.loxVolute.tube),
  ]);
  const fuelPump = merge([
    crisp(
      latheY(
        [
          [0.0245, 0.054],
          [0.0245, 0.1],
          [0.0, 0.14],
          [-0.12, 0.14],
          [-0.15, 0.1],
          [-0.15, 0.054],
          [-0.13, 0.054],
          [-0.115, 0.128],
          [-0.012, 0.128],
          [0.004, 0.054],
        ],
        72,
      ),
      0.5,
    ),
    volute(TP.fuelImpeller, TP.fuelVolute.r, TP.fuelVolute.tube),
  ]);
  // the seal housing between the pumps keeps oxygen and kerosene apart; the bearing housing above the turbine
  const housings = merge([
    latheY([[0.0795, 0.054], [0.0795, 0.088], [0.0255, 0.088], [0.0255, 0.054]], 64),
    latheY([[-0.1505, 0.054], [-0.1505, 0.092], [-0.2395, 0.092], [-0.2395, 0.054]], 64),
  ]);
  const turbine = crisp(
    latheY(
      [
        [-0.2405, 0.054],
        [-0.2405, 0.16],
        [-0.265, 0.192],
        [-0.385, 0.192],
        [-0.385, 0.18],
        [-0.272, 0.18],
        [-0.256, 0.054],
      ],
      96,
    ),
    0.5,
  );
  const manifold = volute(TP.nozzles, TP.turbineManifold.r, TP.turbineManifold.tube);
  // the collector under the turbine narrows into the exhaust duct, which runs down past the nozzle
  const d = GG.duct;
  const collector = latheY(
    [
      [-0.3855, 0.18],
      [-0.3855, 0.196],
      [-0.47, d.r + 0.015],
      [-0.5, d.r + 0.015],
      [-0.5, d.r],
      [-0.47, d.r],
    ],
    64,
  );
  const dx = d.x - TP.x;
  const duct = sweepPipe([v3(0, -0.4995, 0), v3(0, -0.6, 0), v3(dx * 0.6, -0.78, 0), v3(dx, -0.98, 0), v3(dx, d.bottom + 0.1, 0)], d.r + 0.015, d.r, 48, 24);
  const flare = latheY([[d.bottom + 0.0995, d.r], [d.bottom + 0.0995, d.r + 0.015], [d.bottom, d.r + 0.05], [d.bottom, d.r + 0.036]], 48).translate(dx, 0, 0);
  const exhaust = merge([collector, duct, flare]);
  // the ring of nozzles that turns the gas onto the blades
  const nozzles = upright({ count: 23, z: TP.nozzles, rInner: 0.13, rOuter: 0.1795, chord: [0.034, 0.034], thickness: 0.12, camber: 0.08, stagger: [1.05, 1.05], sections: 3 });
  const bearingOuter = BEARINGS.map((y) => bearingGeometry({ z: y, rShaft: SHAFT_R, rHousing: 0.0535, width: 0.03, elements: 11, balls: true }).outer.rotateX(-Math.PI / 2));
  return {
    loxPump: onAxis(loxPump),
    fuelPump: onAxis(fuelPump),
    housings: onAxis(merge([housings, ...bearingOuter])),
    turbine: onAxis(turbine),
    manifold: onAxis(manifold),
    exhaust: onAxis(exhaust),
    nozzles: onAxis(nozzles),
  };
}

/** The rotor, about the origin: shaft, inducer, the two impellers, the turbine disc and blades, the turning half of the bearings. */
export function rotorGeometry(): {
  shaft: THREE.BufferGeometry;
  loxImpeller: THREE.BufferGeometry;
  fuelImpeller: THREE.BufferGeometry;
  disc: THREE.BufferGeometry;
  blades: THREE.BufferGeometry;
  bearings: THREE.BufferGeometry;
} {
  const shaft = merge([
    latheY([[0.345, 0], [0.345, 0.012], [0.33, SHAFT_R], [-0.37, SHAFT_R], [-0.38, 0]], 32),
  ]);
  const impeller = (y: number, rOut: number, vanes: number, h: number) =>
    merge([
      // hub and back shroud
      crisp(latheY([[y + h, 0], [y + h, SHAFT_R + 0.008], [y - h + 0.006, rOut - 0.004], [y - h, rOut], [y - h - 0.008, rOut], [y - h - 0.008, 0]], 64), 0.6),
      upright({ count: vanes, z: y - 0.004, rInner: SHAFT_R + 0.006, rOuter: rOut - 0.003, chord: [2 * h - 0.004, 0.012], thickness: 0.14, camber: -0.18, stagger: [0.2, 1.2], sections: 5 }),
    ]);
  const inducer = upright({ count: 3, z: 0.3, rInner: SHAFT_R - 0.002, rOuter: 0.073, chord: [0.075, 0.075], thickness: 0.05, camber: 0.04, stagger: [1.15, 1.32], sections: 4 });
  const loxImpeller = merge([impeller(TP.loxImpeller, 0.125, 7, 0.035), inducer]);
  const fuelImpeller = impeller(TP.fuelImpeller, 0.118, 6, 0.032);
  const ty = TP.turbine;
  const disc = crisp(latheY([[ty + 0.028, SHAFT_R - 0.002], [ty + 0.028, 0.06], [ty + 0.016, 0.128], [ty - 0.016, 0.128], [ty - 0.03, 0.06], [ty - 0.03, SHAFT_R - 0.002]], 72), 0.6);
  const blades = upright({ count: TP.rotorBlades, z: ty, rInner: 0.126, rOuter: 0.172, chord: [0.028, 0.028], thickness: 0.2, camber: 0.16, stagger: [0, 0], sections: 3 });
  const bearings = merge(
    BEARINGS.flatMap((y) => {
      const b = bearingGeometry({ z: y, rShaft: SHAFT_R, rHousing: 0.0535, width: 0.03, elements: 11, balls: true });
      return [b.inner.rotateX(-Math.PI / 2), b.elements.rotateX(-Math.PI / 2)];
    }),
  );
  return { shaft, loxImpeller, fuelImpeller, disc, blades, bearings };
}

/** The gas generator: a small combustion chamber across the turbine's inlet manifold, its injector head, and the gas in it. */
export function gasGeneratorGeometry(): { body: THREE.BufferGeometry; head: THREE.BufferGeometry; gas: THREE.BufferGeometry } {
  const { x0, x1, r } = GG;
  const body = latheX([[x0, r - 0.016], [x0, r], [x1 - 0.035, r], [x1 - 0.035, r - 0.016]], 48);
  const head = crisp(latheX([[x1 - 0.0345, 0], [x1 - 0.0345, r + 0.012], [x1 - 0.008, r + 0.012], [x1 + 0.012, r - 0.01], [x1 + 0.026, 0]], 48), 0.6);
  const gas = latheX([[x0 - 0.02, 0], [x0 - 0.02, r - 0.0165], [x1 - 0.0355, r - 0.0165], [x1 - 0.0355, 0]], 32);
  return { body: body.translate(0, GG.y, 0), head: head.translate(0, GG.y, 0), gas: gas.translate(0, GG.y, 0) };
}

/** A valve on a line: the body round the line, flanges either side, the actuator on top. */
export function valveGeometry(at: THREE.Vector3, along: THREE.Vector3, up: THREE.Vector3, r: number): { body: THREE.BufferGeometry; actuator: THREE.BufferGeometry } {
  const a = along.clone().normalize();
  const u = up.clone().sub(a.clone().multiplyScalar(up.dot(a))).normalize();
  const w = new THREE.Vector3().crossVectors(a, u);
  // build along +X with the actuator up +Y, then turn into place
  const body = merge([
    new THREE.SphereGeometry(r, 24, 16).scale(1.1, 1, 1),
    cylinder(r * 0.78, r * 3.2, 'x', 24),
    cylinder(r * 1.02, r * 0.22, 'x', 24).translate(-r * 1.5, 0, 0),
    cylinder(r * 1.02, r * 0.22, 'x', 24).translate(r * 1.5, 0, 0),
    cylinder(r * 0.42, r * 0.7, 'y', 16).translate(0, r * 1.15, 0),
  ]);
  const actuator = merge([box(r * 1.5, r * 1.1, r * 1.2).translate(0, r * 2.05, 0), cylinder(r * 0.5, r * 1.4, 'z', 16).translate(0, r * 2.05, r * 1.25)]);
  const m = new THREE.Matrix4().makeBasis(a, u, w).setPosition(at);
  return { body: body.applyMatrix4(m), actuator: actuator.applyMatrix4(m) };
}

/** An igniter cartridge: a small canister of igniter fluid on a stub off the fuel line. */
export function cartridgeGeometry(at: THREE.Vector3, r: number, h: number): { can: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const can = cylinder(r, h, 'y', 24).translate(at.x, at.y + h / 2, at.z);
  const cap = merge([cylinder(r * 1.12, h * 0.14, 'y', 24).translate(at.x, at.y + h + h * 0.07 + 0.0005, at.z), cylinder(r * 0.35, h * 0.5, 'y', 12).translate(at.x, at.y - h * 0.25 + 0.0005, at.z)]);
  return { can, cap };
}
