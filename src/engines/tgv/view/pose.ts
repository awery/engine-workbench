import { TAU } from '../../../core/mathx';
import { motorAngle, shaftAngle } from '../model/bogie';
import { PANTO_UP, pantoPose } from '../model/electrics';
import * as l from '../model/layout';
import type { TgvSim } from '../sim';
import type { Rig } from './rig';

/** Wheels, gears and armatures for the angle that is shown, one for each bogie. */
export function poseWheels(rig: Rig, theta: number[]): void {
  rig.axles.forEach((a, n) => {
    // the drive of every second axle is turned round, and with it the sense in which it turns
    const t = a.turn * theta[n < 2 ? 0 : 1];
    a.wheels.rotation.x = -t;
    a.shaft.rotation.x = shaftAngle(t) % TAU;
    a.motor.rotation.x = motorAngle(t) % TAU;
  });
}

/** Everything on the roof and on the desk that moves. */
export function poseControls(rig: Rig, sim: TgvSim, shake: number): void {
  rig.pantos.forEach((p, i) => {
    const h = l.PANTO.folded + (PANTO_UP - l.PANTO.folded) * sim.rise[i] - (sim.rise[i] === 1 ? shake : 0);
    const q = pantoPose(h);
    p.lower.rotation.x = -q.lower;
    p.upper.position.set(0, q.knee.y, q.knee.z);
    p.upper.rotation.x = -q.upper;
    p.pan.position.y = h;
  });
  // the blade lies in its jaw, or stands up out of it
  const open = sim.outputs.breaker > 0.5 && sim.supply === 'ac' ? 0 : 0.7;
  rig.blade.rotation.x += (open - rig.blade.rotation.x) * 0.35;
  rig.handwheel.rotation.y = -4.2 * sim.inputs.traction;
}
