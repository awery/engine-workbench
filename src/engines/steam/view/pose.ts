import * as THREE from 'three';
import { DEG, TAU, clamp01, lerp } from '../../../core/mathx';
import * as c from '../model/cylinders';
import * as l from '../model/layout';
import { PHASE } from '../params';
import type { SteamSim } from '../sim';
import { AXLE_Y, CRANK, FULL_GEAR, RADIUS_ROD, ROD_INSIDE, crossheadAt, newPose, solveGear, valveAt } from '../valvegear';
import { REACH_LENGTH, type Rig, stretch } from './rig';

/**
 * Puts every rod where it belongs for an angle of the driving wheels. The
 * same linkage that moves the valves of the simulation is solved here for the
 * angle that is shown, which with the stroboscope on is not always the true one.
 */

interface P2 {
  z: number;
  y: number;
}
const from = new THREE.Vector3();
const to = new THREE.Vector3();
const pose = newPose();

/** Set a thing drawn along +z on one pin, pointing at another; both given as (z, y). */
function aim(g: THREE.Object3D, a: P2, b: P2): void {
  g.position.z = a.z;
  g.position.y = a.y;
  g.rotation.x = Math.atan2(-(b.y - a.y), b.z - a.z);
}

/** How far each valve stands forward of its middle, m, for an angle of the wheels: right, inside, left. */
export function valvesAt(sim: SteamSim, theta: number, out: number[]): number[] {
  const r = valveAt(theta + PHASE[0], sim.die);
  const left = valveAt(theta + PHASE[2], sim.die);
  const beat = Math.abs(sim.wheelV) / l.WHEEL.r / 40;
  out[0] = r;
  out[1] = -(r + left) * (1 + (sim.faults.conjugated ? 0.42 : 0.07) * beat * beat);
  out[2] = left;
  return out;
}

const valves = [0, 0, 0];

export function poseMotion(rig: Rig, sim: SteamSim, theta: number): void {
  // ── wheels ──
  for (const a of rig.axles) a.rotation.x = -theta;

  // ── each outside engine ──
  let shaft = 0;
  for (const s of rig.sides) {
    const th = theta + (s.side > 0 ? PHASE[0] : PHASE[2]);
    solveGear(th, sim.die, pose);
    s.coupling.position.z = pose.pin.z;
    s.coupling.position.y = pose.pin.y;
    s.crosshead.position.z = pose.crosshead;
    aim(s.rod, { z: pose.crosshead, y: AXLE_Y }, pose.pin);
    aim(s.eccRod, pose.ecc, pose.foot);
    // drawn from the crank to the link: that way round it points forward
    s.link.rotation.x = pose.rock;
    s.die.position.z = pose.die.z;
    s.die.position.y = pose.die.y;
    s.die.rotation.x = pose.rock;
    aim(s.radius, pose.top, pose.die);
    s.lever.position.set(0, pose.valve.y, pose.valve.z);
    s.lever.rotation.x = Math.atan2(pose.top.z - pose.valve.z, pose.top.y - pose.valve.y);
    aim(s.union, pose.arm, pose.low);
    s.head.position.z = pose.valve.z;
    // the arm of the weighshaft reaches the tail of the radius rod where their ways cross
    const W = l.WEIGHSHAFT;
    const dz = (pose.die.z - pose.top.z) / RADIUS_ROD;
    const dy = (pose.die.y - pose.top.y) / RADIUS_ROD;
    const oz = pose.die.z - W.z;
    const oy = pose.die.y - W.y;
    const b = oz * dz + oy * dy;
    const q = oz * oz + oy * oy - W.arm * W.arm;
    const t = -b - Math.sqrt(Math.max(0, b * b - q));
    const end = { z: pose.die.z + dz * t, y: pose.die.y + dy * t };
    // drawn pointing forward
    s.arm.rotation.x = Math.atan2(end.y - W.y, -(end.z - W.z));
    s.block.position.z = end.z;
    s.block.position.y = end.y;
    s.block.rotation.x = Math.atan2(-dy, dz);
    shaft += s.arm.rotation.x / 2;
  }
  rig.weighshaft.rotation.x = shaft - ARM_REST;
  {
    const W = l.WEIGHSHAFT;
    const a = rig.weighshaft.rotation.x;
    const top = { z: W.z + W.reach * Math.sin(a), y: W.y + W.reach * Math.cos(a) };
    const cab = { z: 0, y: 2.2 };
    cab.z = top.z + Math.sqrt(REACH_LENGTH * REACH_LENGTH - (cab.y - top.y) ** 2);
    aim(rig.reachRod, top, cab);
  }

  // ── the inside engine ──
  const ti = theta + PHASE[1];
  const s = crossheadAt(ti, ROD_INSIDE);
  rig.insideCrosshead.position.z = -s;
  const w = ti - l.INCLINE;
  aim(rig.insideRod, l.onIncline(s), { z: -CRANK * Math.cos(w), y: AXLE_Y - CRANK * Math.sin(w) });

  // ── pistons and valves ──
  rig.pistons[0].position.z = -crossheadAt(theta + PHASE[0]) - l.PISTON_REACH;
  rig.pistons[1].position.z = -s - l.INSIDE.reach;
  rig.pistons[2].position.z = -crossheadAt(theta + PHASE[2]) - l.PISTON_REACH;
  valvesAt(sim, theta, valves);
  rig.valves[0].position.z = l.CYL.z - valves[0];
  rig.valves[1].position.z = l.INSIDE_Z - valves[1];
  rig.valves[2].position.z = l.CYL.z - valves[2];

  // ── the two levers ──
  const L = l.LEVERS;
  const plain = [valveAt(theta + PHASE[0], sim.die), 0, valveAt(theta + PHASE[2], sim.die)];
  rig.longLever.rotation.y = Math.asin(plain[0] / (L.right - L.pivot));
  const hung = L.z + plain[0] / 2;
  rig.equalLever.position.z = hung;
  rig.equalLever.rotation.y = Math.asin((-plain[2] - plain[0] / 2) / (L.equal - L.left));
  const pins: [number, number, number, number][] = [
    [L.right, c.LEVER_Y.long, L.z - plain[0], rig.valves[0].position.z - (l.CYL.z - (l.LEVERS.z + 0.14))],
    [L.inside, c.LEVER_Y.equal, hung + (plain[2] + plain[0] / 2) * -1, rig.valves[1].position.z - (5.6 + l.INSIDE_Z)],
    [L.left, c.LEVER_Y.equal, hung + (-plain[2] - plain[0] / 2), rig.valves[2].position.z - (l.CYL.z - (l.LEVERS.z + 0.14))],
  ];
  pins.forEach(([x, y, zPin, zEnd], i) => stretch(rig.leverLinks[i], from.set(x, y, zPin), to.set(x, l.VALVE_Y, zEnd + 0.02)));
}

/** the arms of the weighshaft in middle gear: then the arm for the reach rod stands upright */
const ARM_REST = (() => {
  solveGear(Math.PI / 2, 0, pose);
  return Math.asin((pose.die.y - l.WEIGHSHAFT.y) / l.WEIGHSHAFT.arm);
})();

/** Controls, gauges and all that shows a state rather than an angle. */
export function poseControls(rig: Rig, sim: SteamSim, dt: number): void {
  const inp = sim.inputs;
  const reg = clamp01(inp.regulator);
  rig.regulator.position.y = 0.02 + 3.72 + 0.075 * Math.sqrt(reg);
  rig.regulatorHandle.rotation.z = -0.5 + 1.0 * reg;
  rig.reverser.rotation.z = -(inp.cutoff / FULL_GEAR) * 7 * TAU;
  rig.brakeHandle.rotation.y = -0.9 + 1.8 * clamp01(inp.brake);
  rig.brakeBlocks.position.z = lerp(-0.008, 0.0045, clamp01(inp.brake * 4));
  rig.damper.rotation.x = -1.05 * sim.damper;
  const gap = 0.225 * clamp01(sim.door);
  rig.fireDoors[0].position.x = -gap;
  rig.fireDoors[1].position.x = gap;
  const lift = 0.014 * clamp01(sim.popped);
  rig.safety.position.y += (lift - rig.safety.position.y) * Math.min(1, dt * 14);
  // the dial goes round three quarters of a turn from nothing to 20 bar
  rig.needle.rotation.z = (135 - 270 * clamp01(sim.outputs.boilerP / 20e5)) * DEG;
  const show = clamp01((sim.outputs.level + 0.04) / 1.08);
  for (const g of rig.glass) g.scale.y = Math.max(0.001, 0.25 * show);
}

/** Water level, height above the rail. */
export const levelY = (sim: SteamSim): number => l.waterY(sim.outputs.level);


