import * as THREE from 'three';
import { box, circleHole, cylinder, extrude, latheX, merge, placed, rodBetween, v3 } from '../../core/geom';
import { clamp } from '../../core/mathx';
import type { UnitSystem } from '../../core/types';
import { formatValue } from '../../core/units';
import { ForceArrow } from './forceArrow';
import type { RigKit } from './rigkit';

/**
 * The dynamometer the car engines are loaded with: an electric brake in a
 * housing that is hung in bearings, so that it is free to turn, and that only
 * a torque arm holds still. What the arm presses on the load cell with is the
 * torque of the engine.
 */

/** Its housing reaches from z0 to z1 along the shaft and has radius r; the arm is measured from the shaft to the load cell. */
export interface Dyno {
  z0: number;
  z1: number;
  r: number;
  arm: number;
}

/** The two rails of the test bed: how far from the middle, how wide, and how high their upper face is. */
export interface Bed {
  x: number;
  w: number;
  top: number;
}

const middle = (d: Dyno): number => (d.z0 + d.z1) / 2;

export function dynoHousingGeometry(d: Dyno): { housing: THREE.BufferGeometry; coils: THREE.BufferGeometry; arm: THREE.BufferGeometry } {
  const housing = latheX(
    [
      [d.z0, 0.04],
      [d.z0, d.r],
      [d.z1, d.r],
      [d.z1, 0.04],
      [d.z1 - 0.04, 0.04],
      [d.z1 - 0.04, d.r - 0.03],
      [d.z0 + 0.04, d.r - 0.03],
      [d.z0 + 0.04, 0.04],
    ],
    56,
  ).rotateY(-Math.PI / 2);
  const trunnions = [d.z0 - 0.03, d.z1 + 0.03].map((z) =>
    latheX(
      [
        [z - 0.03, 0.04],
        [z - 0.03, 0.065],
        [z + 0.03, 0.065],
        [z + 0.03, 0.04],
      ],
      32,
    ).rotateY(-Math.PI / 2),
  );
  const fins = Array.from({ length: 9 }, (_, k) =>
    latheX(
      [
        [d.z0 + 0.05 + k * 0.03, d.r - 0.001],
        [d.z0 + 0.05 + k * 0.03, d.r + 0.012],
        [d.z0 + 0.058 + k * 0.03, d.r + 0.012],
        [d.z0 + 0.058 + k * 0.03, d.r - 0.001],
      ],
      56,
    ).rotateY(-Math.PI / 2),
  );
  // the field coils either side of the rotor
  const coil = (z: number) =>
    latheX(
      [
        [z - 0.022, 0.085],
        [z - 0.022, d.r - 0.04],
        [z + 0.022, d.r - 0.04],
        [z + 0.022, 0.085],
      ],
      48,
    ).rotateY(-Math.PI / 2);
  const zc = middle(d);
  const arm = merge([placed(box(d.arm - d.r + 0.03, 0.035, 0.05), [(d.arm + d.r - 0.03) / 2, 0, zc]), placed(cylinder(0.016, 0.06, 'z', 12), [d.arm, 0, zc])]);
  return { housing: merge([housing, ...trunnions, ...fins]), coils: merge([coil(d.z0 + 0.075), coil(d.z1 - 0.075)]), arm };
}

/** The pedestals that carry the housing's bearings. */
export function dynoCradleGeometry(d: Dyno, bed: Bed): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const top = 0.09;
  s.moveTo(-0.24, bed.top);
  s.lineTo(0.24, bed.top);
  s.lineTo(0.1, top);
  s.lineTo(-0.1, top);
  s.closePath();
  s.holes.push(circleHole(0, 0, 0.066));
  const plate = extrude(s, 0.03, 0, 28).translate(0, 0, -0.015);
  const base = placed(box(2 * bed.x - bed.w, 0.012, 0.5), [0, bed.top + 0.006, middle(d)]);
  return merge([plate.clone().translate(0, 0, d.z0 - 0.03), plate.clone().translate(0, 0, d.z1 + 0.03), base]);
}

/** The load cell between the torque arm and the bed: the one place the engine's torque is felt, and so where it is measured. */
export function loadCellGeometry(d: Dyno, bed: Bed): { link: THREE.BufferGeometry; cell: THREE.BufferGeometry } {
  const zc = middle(d);
  // the plate under the cell ends a hair below the top of the rail: level with it, the two would flicker
  const link = merge([rodBetween(v3(d.arm, -0.02, zc), v3(d.arm, bed.top + 0.012, zc), 0.007, 8), placed(box(0.09, 0.012, 0.09), [d.arm, bed.top + 0.006, zc]), placed(box(d.arm - bed.x + 0.06, 0.02, 0.06), [(d.arm + bed.x) / 2, bed.top - 0.0103, zc])]);
  const cell = placed(box(0.05, 0.07, 0.03), [d.arm, (bed.top - 0.02) / 2, zc]);
  return { link, cell };
}

/** Upper face of the torque arm, where the force arrow stands. */
const ARM_TOP = 0.02;

/** The dynamometer as it stands on the bed, with the arrow that shows the force on its load cell. */
export class Dynamometer<S> {
  private arrow: ForceArrow;

  /**
   * @param o.temp temperature of the brake, deg C
   * @param o.torque what it takes from the engine, N·m; negative while it drives it
   * @param o.power the same in W
   * @param o.fullForce force at which the arrow is 20 cm long, N
   */
  constructor(
    { M, mesh, part, ctx, root, sim }: RigKit<S>,
    private dyno: Dyno,
    bed: Bed,
    private o: { temp: (sim: S) => number; torque: (sim: S) => number; power: (sim: S) => number; fullForce: number },
  ) {
    const body = dynoHousingGeometry(dyno);
    part(mesh(body.housing, M('paintBlue', 'fixture', o.temp)), 'dyno', 'dyno', { live: (u) => `Absorbing ${formatValue(Math.max(0, o.power(sim)), 'power', u)}` });
    part(mesh(body.coils, M('copper', 'fixture', o.temp)), 'dyno');
    part(mesh(body.arm, M('paintYellow', 'fixture')), 'loadCell');
    part(mesh(dynoCradleGeometry(dyno, bed), M('standSteel', 'fixture')), 'dyno');
    const cell = loadCellGeometry(dyno, bed);
    part(mesh(cell.link, M('steel', 'fixture')), 'loadCell');
    part(mesh(cell.cell, M('machinedAluminium', 'fixture')), 'loadCell', 'loadCell', { live: (u) => `${formatValue(Math.abs(o.torque(sim)) / dyno.arm, 'force', u)} on the arm` });

    // the arrow goes with the dynamometer: a cut that takes that away takes the arrow too
    const foot = v3(dyno.arm, 0, middle(dyno));
    this.arrow = new ForceArrow(ctx, [0.5, 1], { kind: 'fixture', at: foot });
    this.arrow.group.position.copy(foot);
    root.add(this.arrow.group);
  }

  /**
   * Show the force on the torque arm. A dynamometer that is absorbing power is
   * dragged round with the engine, and its arm presses down on the load cell;
   * one that is driving the engine lifts its arm instead.
   */
  update(units: UnitSystem, wanted: boolean, torque: number, power: number): void {
    const force = Math.abs(torque) / this.dyno.arm;
    const length = clamp((force / this.o.fullForce) * 0.2, 0.02, 0.24);
    const down = torque > 0;
    // pressing down: the arrow stands on the arm with its point on it; lifting: it rises from the arm
    this.arrow.group.rotation.x = down ? Math.PI / 2 : -Math.PI / 2;
    this.arrow.group.position.y = down ? ARM_TOP + length + 0.09 : ARM_TOP;
    this.arrow.update({
      shown: wanted && Math.abs(torque) > 3,
      length,
      against: !down,
      // the figures ride at the tail of the arrow, clear of the arm
      figuresAt: [0, 0, down ? -0.02 : length + 0.11],
      text: () => (down ? `${formatValue(torque, 'torque', units)} · ${formatValue(Math.max(0, power), 'power', units)}` : `Driving the engine: ${formatValue(-torque, 'torque', units)}`),
    });
  }

  dispose(): void {
    this.arrow.dispose();
  }
}
