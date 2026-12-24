import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { TAU, clamp01 } from '../../../core/mathx';
import { FLOW } from '../../shared/rigkit';
import { conducting } from '../circuit';
import * as e from '../model/electrics';
import * as l from '../model/layout';
import type { TgvSim } from '../sim';

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
  /** place in the wave of the supply as it is shown, 0..1 */
  phase: number;
}

/** Colours: what comes from the wire, what the motors get, what they make when braking, and what the battery gives. */
export const COLOR = { wire: 0xb39cff, motor: 0xffc04a, brake: 0xff6a3a, battery: 0x5fd38d };

const S = l.SCALE;
const W = (p: THREE.Vector3): THREE.Vector3 => l.toWorld(p.x, p.y, p.z);
const all = (pts: THREE.Vector3[]): THREE.Vector3[] => pts.map(W);
const at = (x: number, y: number, z: number) => l.toWorld(x, y, z);

/**
 * The current as moving lights. Under 25 kV what comes from the wire swings to
 * and fro on the spot, and only behind the thyristors does it go one way. In
 * slow motion that swing is the true one, fifty times a second; otherwise it
 * is shown slowly enough to be seen.
 */
export class TgvFlows {
  private roof: FlowPath[] = [];
  private windings: FlowPath[] = [];
  private secondary: FlowPath[] = [];
  private earth: FlowPath[] = [];
  private dcRoof: FlowPath[] = [];
  private dcRack: FlowPath[] = [];
  private bridge: FlowPath[][] = [];
  private motors: FlowPath[][] = [];
  private fields: FlowPath[][] = [];
  private grids: FlowPath[] = [];
  private excitation: FlowPath[] = [];
  private air: FlowPath[][] = [];
  private gridAir: FlowPath[][] = [];
  private oil: FlowPath[] = [];

  constructor(
    flows: FlowSystem,
    private sim: TgvSim,
  ) {
    const path = (group: string, points: THREE.Vector3[], color: number, count: number, size = 0.011, radius = 0.012, extra: { fadeIn?: number; fadeOut?: number; straight?: boolean; taper?: [number, number] } = {}) =>
      flows.addPath({ group, points, radius: radius * S, count, size, colors: [color, color], fadeIn: extra.fadeIn ?? 0.03, fadeOut: extra.fadeOut ?? 0.03, straight: extra.straight, taper: extra.taper });

    // ── from the wire: both pantographs, the roof, the windings ──
    const arms = (i: number) => {
      const q = l.PANTOS[i];
      const pose = e.pantoPose(e.PANTO_UP);
      return [at(0.0, l.WIRE_Y, q.z - q.knee * 2.2), at(0, l.WIRE_Y, q.z + q.knee * (l.PANTO.head - 0.25)), at(0.1, l.PANTO.base + e.PANTO_UP, q.z + q.knee * l.PANTO.head), at(0.07, l.PANTO.base + pose.knee.y, q.z + q.knee * pose.knee.z), at(0, l.PANTO.base, q.z)];
    };
    this.roof.push(path('wire', arms(0), COLOR.wire, 60, 0.012, 0.02));
    this.roof.push(path('wire', all(e.HV_PATH), COLOR.wire, 90, 0.012, 0.02));
    for (const z of l.TRAFO.limbs) {
      // round the limb with the winding, seen as a spiral of light
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 64; k++) {
        const a = (k / 64) * 4 * TAU;
        pts.push(at(0.59 * Math.cos(a), l.TRAFO.limbY[1] - ((l.TRAFO.limbY[1] - l.TRAFO.limbY[0]) * k) / 64, z + 0.59 * Math.sin(a)));
      }
      this.windings.push(path('wire', pts, COLOR.wire, 150, 0.009, 0.008));
    }
    for (const i of [0, 1]) this.secondary.push(path('wire', all(e.secondaryPath(i)), COLOR.wire, 80, 0.013, 0.02));
    this.earth.push(path('wire', all(e.EARTH_PATH), COLOR.wire, 50, 0.01, 0.015));

    // ── direct current from the old wire ──
    this.dcRoof.push(path('motor', arms(1), COLOR.motor, 70, 0.013, 0.025), path('motor', all(e.DC_DOWN), COLOR.motor, 60, 0.013, 0.02));
    for (const i of [0, 1]) this.dcRack.push(path('motor', all(e.dcPath(i)), COLOR.motor, i ? 130 : 60, 0.013, 0.02));

    // ── through the cells of the rack, down to the coil and the motors ──
    for (const i of [0, 1]) {
      const z = (l.RACKS[i].z0 + l.RACKS[i].z1) / 2;
      const s = i ? -1 : 1;
      this.bridge.push(l.RACK.rows.map((y) => path('motor', [at(0.44, y + 0.01, z + s * 0.68), at(0.44, y + 0.01, z), at(0.44, y + 0.01, z - s * 0.68)], COLOR.motor, 46, 0.013, 0.03, { straight: true })));
      this.motors.push(
        [0, 1].flatMap((m) => [path('motor', all(e.motorPath(i, m)), COLOR.motor, 90, 0.0115, 0.015), path('motor', all(e.armaturePath(i, m)), COLOR.motor, 46, 0.01, 0.012)]),
      );
      this.fields.push([0, 1].map((m) => path('motor', all(e.fieldPath(i, m)), COLOR.motor, 36, 0.009, 0.008, { straight: true, fadeIn: 0.005, fadeOut: 0.005 })));
      this.grids.push(path('brake', all(e.gridPath(i)), COLOR.brake, i ? 260 : 190, 0.012, 0.015));
      this.excitation.push(path('battery', all(e.excitationPath(i)), COLOR.battery, i ? 60 : 190, 0.009, 0.01));
    }

    // ── air and oil ──
    for (const i of [0, 1]) {
      this.air.push([0, 1].map((m) => path('air', all(e.airPath(i, m)), FLOW.air, 80, 0.011, 0.06, { fadeIn: 0.1, fadeOut: 0.12 })));
      this.gridAir.push([1, -1].flatMap((s) => [0, 1, 2, 3].map((k) => path('air', all(e.gridAirPath(i, s, k)), FLOW.air, 26, 0.012, 0.12, { fadeIn: 0.1, fadeOut: 0.35, taper: [1, 1.8] }))));
    }
    const T = l.TRAFO;
    for (const p of e.OIL_PATHS) this.oil.push(path('oil', all(p), FLOW.oil, 40, 0.011, 0.02));
    // up along the hot windings, over, and down the wall of the tank
    for (const z of T.limbs)
      for (const a of [0.4, -0.5])
        this.oil.push(path('oil', [at(0.63 * Math.cos(a) + 0.04, 0.84, z + 0.63 * Math.sin(a)), at(0.63 * Math.cos(a), 1.5, z + 0.63 * Math.sin(a)), at(0.63 * Math.cos(a), 2.25, z + 0.63 * Math.sin(a)), at(0.6, 2.38, z + 0.5), at(0.62, 2.38, T.z1 - 0.2)], FLOW.oil, 34, 0.01, 0.04, { fadeIn: 0.12, fadeOut: 0.1 }));
  }

  update(f: FlowFrame): void {
    const sim = this.sim;
    const pace = f.pace;
    const run = (paths: FlowPath[], speed: number, amount: number) => {
      for (const p of paths) {
        p.speed = speed * pace;
        p.density = amount > 0 ? 0.25 + 0.75 * clamp01(amount) : 0;
        p.alpha = 0.4 + 0.6 * clamp01(amount * 2);
      }
    };
    const ac = sim.contact && sim.supply === 'ac' && sim.outputs.breaker > 0.5;
    const dc = sim.contact && sim.supply === 'dc' && sim.outputs.breaker > 0.5;
    const swing = Math.sin(f.phase * TAU);

    // ── what comes from the wire swings; the sum over all bogies is nearly a sine, one bogie's comes in pieces ──
    const line = ac ? clamp01(sim.lineI / 400) : 0;
    run(this.roof, 0.42 * swing, line);
    run(this.windings, 0.34 * swing, line);
    run(this.earth, -0.3 * swing, line);
    const blocks = sim.blocks;
    this.secondary.forEach((p, i) => {
      const b = blocks[i];
      const on = ac && b.amps > 5 ? conducting(f.phase, b.angle, i === 0 && sim.faults.thyristor) : 0;
      const way = on === 1 ? 1 : on === 2 ? -1 : 0;
      run([p], 0.5 * way, ac ? clamp01(b.amps / 700) : 0);
      if (!on) p.alpha *= 0.45;
    });
    run(this.dcRoof, 0.5, dc ? clamp01(sim.lineI / 2500) : 0);

    const braking = sim.mode === 'brake';
    for (const i of [0, 1]) {
      const b = blocks[i];
      const amount = b.amps > 3 ? clamp01(b.amps / 700) : 0;
      const speed = amount > 0 ? 0.12 + 0.36 * amount : 0;
      // the lit row is the one that conducts
      const lit = this.rows(i, f.phase);
      this.bridge[i].forEach((p, row) => {
        run([p], 0.55, !braking && lit[row] ? Math.max(0.2, amount) : 0);
      });
      run([this.dcRack[i]], speed, dc && !braking ? amount : 0);
      // pulling, the current comes down to the motor; braking, it is the motor that sends it, up into the roof
      run(this.motors[i], braking ? -speed : speed, amount);
      const color = braking ? COLOR.brake : COLOR.motor;
      for (const p of this.motors[i]) for (const c of p.colors) c.set(color);
      const field = clamp01(b.fieldAmps / 500);
      run(this.fields[i], field > 0.01 ? 0.05 + 0.3 * field : 0, b.fieldAmps > 3 ? field : 0);
      for (const p of this.fields[i]) for (const c of p.colors) c.set(braking ? COLOR.battery : COLOR.motor);
      run([this.grids[i]], speed * 1.5, braking ? amount : 0);
      run([this.excitation[i]], 0.35, braking && b.fieldAmps > 3 ? field : 0);
      const blow = i === 0 && sim.faults.blower ? 0 : sim.blower;
      run(this.air[i], 0.15 + 0.6 * blow, blow > 0.05 ? blow : 0);
      const wind = i === 0 && sim.faults.grid ? 0.12 : sim.blower;
      run(this.gridAir[i], 0.12 + 0.5 * wind, b.gridT > sim.inputs.oat + 25 ? wind : 0);
      // it leaves the resistors hotter than it came
      const hot = clamp01((b.gridT - 60) / 450);
      for (const p of this.gridAir[i]) p.colors[p.colors.length - 1].set(FLOW.air).lerp(new THREE.Color(FLOW.exhaust), hot);
    }
    run(this.oil, 0.22, ac && !sim.faults.oilPump ? 0.8 : 0);
  }

  /** Which rows of cells of a rack conduct at a moment: two of thyristors, two of diodes. */
  rows(i: number, phase: number): [boolean, boolean, boolean, boolean] {
    const sim = this.sim;
    const b = sim.blocks[i];
    if (b.amps < 3 || sim.mode === 'brake') return [false, false, false, false];
    if (sim.supply === 'dc') {
      // six pulses in the time of one wave would be a flicker: the eye gets one
      const on = phase < b.duty;
      return [on, on, !on, !on];
    }
    const c = conducting(phase, b.angle, i === 0 && sim.faults.thyristor);
    return c === 1 ? [true, false, false, true] : c === 2 ? [false, true, true, false] : [false, false, true, true];
  }
}
