import type * as THREE from 'three';
import { DEG, TAU, clamp, clamp01 } from '../../../core/mathx';
import { CRANK, GEAR, SWING, crossheadAt, newPose, solveGear } from '../linkgear';
import * as l from '../model/layout';
import { reachRodLength } from '../model/running';
import { BOILER_P, PHASE, PSI, TELEGRAPH_STOP, VALVES } from '../params';
import type { LibertySim } from '../sim';
import { ATM } from '../sim';
import type { Rig } from './rig';

/**
 * Puts every rod where it belongs for an angle of the crankshaft. The same
 * linkage that moves the valves of the simulation is solved here for the
 * angle that is shown, which with the stroboscope on is not always the true
 * one.
 */

const poses = PHASE.map(() => newPose());
const REACH = reachRodLength();

/** Turn a thing that hangs down from its first pin so that it points at its second. */
const hang = (g: THREE.Object3D, x: number, y: number, tx: number, ty: number): void => {
  g.position.x = x;
  g.position.y = y;
  g.rotation.z = Math.atan2(tx - x, y - ty);
};
/** The same for one drawn along +x. */
const reach = (g: THREE.Object3D, x: number, y: number, tx: number, ty: number): void => {
  g.position.x = x;
  g.position.y = y;
  g.rotation.z = Math.atan2(ty - y, tx - x);
};
/** Where a circle about (ax, ay) meets one about (bx, by): angle at a, on the side given. */
const meet = (ax: number, ay: number, ra: number, bx: number, by: number, rb: number, side: number): number => {
  const d = Math.hypot(bx - ax, by - ay);
  return Math.atan2(by - ay, bx - ax) + side * Math.acos(clamp((ra * ra + d * d - rb * rb) / (2 * ra * d), -1, 1));
};

/** How far each valve stands from its middle, m up, at the angle that is shown. */
export function valvesAt(sim: LibertySim, theta: number, out: number[]): number[] {
  for (let k = 0; k < 3; k++) out[k] = sim.valveLift(k, theta);
  return out;
}

export function poseMotion(rig: Rig, sim: LibertySim, theta: number): void {
  for (const g of rig.turning) g.rotation.z = -theta;
  for (let k = 0; k < 3; k++) {
    const r = rig.cyl[k];
    const a = theta + PHASE[k];
    const late = sim.slip(k);
    r.eccentrics.rotation.z = -(theta - late);
    const y = crossheadAt(a);
    r.crosshead.position.y = y;
    r.piston.position.y = y;
    hang(r.rod, 0, y, CRANK * Math.sin(a), CRANK * Math.cos(a));

    const p = solveGear(a - late, sim.gearOf(k), VALVES[k].type, poses[k]);
    // these two stand on their first pin and point up
    r.ahead.position.set(p.ahead.x, p.ahead.y, r.ahead.position.z);
    r.ahead.rotation.z = Math.atan2(p.ahead.x - p.pinA.x, p.pinA.y - p.ahead.y);
    r.astern.position.set(p.astern.x, p.astern.y, r.astern.position.z);
    r.astern.rotation.z = Math.atan2(p.astern.x - p.pinB.x, p.pinB.y - p.astern.y);
    r.link.position.x = p.mid.x;
    r.link.position.y = p.mid.y;
    r.link.rotation.z = p.lean;
    r.block.position.y = p.block.y;
    r.block.rotation.z = p.blockLean;
    r.valve.position.y = p.block.y;
    reach(r.drag, p.arm.x, p.arm.y, p.mid.x, p.mid.y);
    r.armPin.position.x = p.arm.x;
    r.armPin.position.y = p.arm.y;
    r.armPin.rotation.z = Math.atan2(p.arm.x - GEAR.shaft.x, GEAR.shaft.y - p.arm.y);
  }

  // ── reversing gear ──
  const S = l.REVERSE;
  const swing = -clamp(sim.gear, -1, 1) * SWING;
  rig.reverseShaft.rotation.z = swing;
  const ex = S.x + S.lever.length * Math.cos(S.lever.angle + swing);
  const ey = S.y + S.lever.length * Math.sin(S.lever.angle + swing);
  const turn = meet(S.wheel.x, S.wheel.y, S.wheel.crank, ex, ey, REACH, 1);
  rig.reverseWheel.rotation.z = turn;
  reach(rig.reachRod, ex, ey, S.wheel.x + S.wheel.crank * Math.cos(turn), S.wheel.y + S.wheel.crank * Math.sin(turn));
  for (const g of rig.reverseWorm) g.rotation.y = turn * 56;

  // ── the beams of the pumps ──
  const B = l.BEAM;
  const y = crossheadAt(theta + PHASE[2]);
  const beam = meet(B.x, B.y, B.arm, 0, y, B.link, -1);
  rig.beam.rotation.z = beam;
  hang(rig.beamLinks, 0, y, B.x + B.arm * Math.cos(beam), B.y + B.arm * Math.sin(beam));
  const qx = B.x - B.tail * Math.cos(beam);
  const qy = B.y - B.tail * Math.sin(beam);
  const py = qy - Math.sqrt(l.PUMP.link ** 2 - (qx - l.PUMP.x) ** 2);
  hang(rig.pumpLinks, qx, qy, l.PUMP.x, py);
  rig.pumpRods.position.y = py;
}

/** Controls, gauges and all that shows a state rather than an angle. */
export function poseControls(rig: Rig, sim: LibertySim, dt: number, shown: { turning: number; pump: number }): void {
  const inp = sim.inputs;
  const o = sim.outputs;
  rig.throttleWheel.rotation.x = -clamp01(inp.throttle) * 4 * TAU;
  rig.stopWheel.rotation.x = -clamp01(inp.stopValve) * 1.5 * TAU;
  rig.reversingLever.rotation.x = -0.72 * clamp(inp.gear, -1, 1);
  const step = 38 * DEG;
  const at = -(inp.telegraph - TELEGRAPH_STOP) * step;
  rig.pointer.rotation.x += (at - rig.pointer.rotation.x) * Math.min(1, dt * 9);
  // the engineer's answer follows once the engine does what is asked
  const answer = sim.unanswered > 0.6 ? rig.handle.rotation.x : at;
  rig.handle.rotation.x += (answer - rig.handle.rotation.x) * Math.min(1, dt * 6);
  const dial = (i: number, x: number) => {
    const want = (135 - 270 * clamp01(x)) * DEG;
    rig.needles[i].rotation.x += (want - rig.needles[i].rotation.x) * (dt > 0 ? Math.min(1, dt * 12) : 1);
  };
  dial(0, o.boilerP / (300 * PSI));
  dial(1, o.chestP / (300 * PSI));
  dial(2, o.receiver1 / (150 * PSI));
  // this one has a vacuum on the left half of its scale and a pressure on the right
  dial(3, o.receiver2 < 0 ? 0.5 * (1 + o.receiver2 / ATM) : 0.5 + (0.5 * o.receiver2) / (45 * PSI));
  dial(4, o.vacuum / (30 * 3386.39));

  const inGear = inp.turning > 0.5 ? 0 : 0.075;
  rig.turningWorm.position.x += (inGear - rig.turningWorm.position.x) * Math.min(1, dt * 5);
  rig.turningWormScrew.rotation.y = shown.turning * l.TURNING.teeth;
  rig.turningFly.rotation.z = shown.turning * l.TURNING.teeth * 3;
  rig.circWheel.rotation.x = shown.pump;
}

