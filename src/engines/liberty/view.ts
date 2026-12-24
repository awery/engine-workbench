import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { MaterialKit } from '../../core/materials';
import { clamp, clamp01 } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { Clouds } from '../shared/clouds';
import { FLOW, css } from '../shared/rigkit';
import { RELIEF, drainEnd } from './model/cylinders';
import * as l from './model/layout';
import { ATM, type LibertySim } from './sim';
import { LibertyFlows } from './view/flows';
import { thrust as thrustText } from './view/format';
import { LibertyHud } from './view/hud';
import { poseControls, poseMotion, valvesAt } from './view/pose';
import { type Rig, buildRig } from './view/rig';
import { steamColor, steamCss } from './view/steamColor';

const DEFAULT_FLOOR = -1.3;

/** A place in the engine, in metres, as the offset of a section plane in the world. */
const X = (x: number) => +(x * l.SCALE).toFixed(4);
const Y = (y: number) => +(l.SHAFT_Y + y * l.SCALE).toFixed(4);
const Z = (z: number) => +(l.FORE + z * l.SCALE).toFixed(4);

/**
 * The triple-expansion engine, as it is seen on the bench. At 76 turns a
 * minute there is nothing to slow down for the eye: what moves is shown as it
 * moves.
 */
export class LibertyView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'steam', label: 'Live steam', color: steamCss(15e5), defaultOn: true },
    { id: 'work', label: 'Between the cylinders', color: steamCss(2.6e5), defaultOn: true },
    { id: 'exhaust', label: 'To the condenser', color: '#8070f2', defaultOn: true },
    { id: 'water', label: 'Condensate and feed', color: '#4fc3f0', defaultOn: true },
    { id: 'sea', label: 'Sea water', color: css(FLOW.coolant), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'opened',
      label: 'Cylinders opened',
      description: 'As a museum would do it: the near half of the three cylinders and of their lagging taken away, and all that moves left whole. The same steam pushes on three pistons, one after the other, and each has to be larger than the last.',
      planes: [
        { normal: [1, 0, 0], offset: 0 },
        { normal: [0, 1, 0], offset: Y(3.62) },
      ],
      wedge: true,
      range: [X(-0.8), X(0.8)],
      camera: { position: [2.35, 1.02, 0.72], target: [0, 0.32, -0.16] },
    },
    {
      id: 'long',
      label: 'Long section',
      description: 'Cut in half along the shaft, as in the builders’ drawing: pistons, valves and cranks above one another, with the front columns gone.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [X(-1.6), X(1.6)],
      camera: { position: [2.75, 0.36, 0.0], target: [0, 0.17, 0.0] },
    },
    {
      id: 'ports',
      label: 'Valves and ports',
      description: 'The cylinders from close by, cut through the middle. The high pressure valve is a piston that lets the steam in between its two ends; the other two are flat boxes: steam in past their outer edges, out through the hollow underneath.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      range: [X(-0.6), X(0.6)],
      camera: { position: [1.55, 0.56, -0.24], target: [0, 0.5, -0.24] },
    },
    {
      id: 'above',
      label: 'From above',
      description: 'Everything above the middle of the valves lifted off. The steam goes from the first cylinder round both its sides to the chest of the second, from there to the chest of the third, and leaves on the far side for the condenser.',
      planes: [{ normal: [0, 1, 0], offset: Y(l.CHEST.y) }],
      cutInternals: true,
      cutFixtures: true,
      range: [Y(0.2), Y(5.6)],
      camera: { position: [0.72, 1.9, 0.26], target: [-0.1, 0.42, -0.2] },
    },
    {
      id: 'gear',
      label: 'Valve gear',
      description: 'Everything aft of the low pressure valve taken away. Two eccentrics, one set for ahead and one for astern, rock the ends of a curved link. Whichever end stands under the valve rod drives the valve; shifting the link reverses the engine.',
      planes: [{ normal: [0, 0, 1], offset: Z(3.06) }],
      cutInternals: true,
      cutFixtures: true,
      range: [Z(-0.72), Z(4.6)],
      camera: { position: [0.62, 0.16, 1.3], target: [-0.05, -0.02, Z(2.89)] },
    },
    {
      id: 'across',
      label: 'Across the big cylinder',
      description: 'The section through the low pressure cylinder, seen from aft: piston, crosshead in its guide, connecting rod and crank in one line, and at the back the beam that works the air pump of the condenser.',
      planes: [{ normal: [0, 0, 1], offset: Z(l.CYL.z[2]) }],
      cutInternals: true,
      cutFixtures: true,
      range: [Z(-1.1), Z(6.9)],
      camera: { position: [0.35, 0.42, 2.5], target: [-0.17, 0.14, Z(4.19)] },
    },
    {
      id: 'condenser',
      label: 'Condenser',
      description: 'From the back of the engine. Steam falls on hundreds of cold tubes and shrinks to water: that is where the vacuum comes from. The sea goes through the lower tubes and comes back through the upper ones; the two never touch.',
      planes: [{ normal: [-1, 0, 0], offset: -X(l.CONDENSER.x) }],
      cutInternals: true,
      cutFixtures: true,
      range: [-X(l.CONDENSER.x + 0.7), -X(l.CONDENSER.x - 0.72)],
      camera: { position: [-2.3, 0.22, -0.1], target: [-0.4, -0.02, -0.18] },
    },
  ];
  readonly cameraHome = { position: [2.35, 0.95, -2.0] as [number, number, number], target: [-0.06, 0.0, 0.02] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 240];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showThrust = true;
  showHud = true;
  showSteam = true;

  private clouds = new Clouds();
  private flows: LibertyFlows;
  private panel: LibertyHud;
  private label: CSS2DObject;
  private labelText: HTMLElement;
  private hudTimer = 0;
  private lastTime = 0;
  private lastTheta = 0;
  /** angles of the turning engine and of the circulating pump, as shown */
  private worm = 0;
  private pump = 0;
  private valves = [0, 0, 0];
  private drainPuff = 0;
  private reliefPuff = [0, 0, 0];
  private a = new THREE.Vector3();
  private v = new THREE.Vector3();

  static async create(ctx: BenchContext, sim: LibertySim): Promise<LibertyView> {
    const kit = new MaterialKit(ctx.cutaway);
    const rig = await buildRig(ctx, kit, sim);
    return new LibertyView(ctx, sim, kit, rig);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: LibertySim,
    private kit: MaterialKit,
    private rig: Rig,
  ) {
    this.root = rig.root;
    ctx.stage.setFloorHeight(l.FLOOR_Y);
    rig.root.add(this.clouds.object);
    this.flows = new LibertyFlows(ctx.flows, sim);

    this.labelText = document.createElement('div');
    this.labelText.className = 'thrust-label';
    this.label = new CSS2DObject(this.labelText);
    this.label.center.set(0.5, 1);
    rig.thrust.group.add(this.label);

    this.panel = new LibertyHud(sim);
    this.hud = this.panel.element;
    this.options = [
      {
        id: 'steam',
        label: 'Steam in the cylinders',
        hint: 'Tint the steam in a section by its pressure: orange from the boilers, rose half way, violet in the vacuum.',
        get: () => this.showSteam,
        set: (on) => (this.showSteam = on),
      },
      {
        id: 'clouds',
        label: 'Steam clouds',
        hint: 'Show what blows out of the drains and the relief valves.',
        get: () => this.clouds.object.visible,
        set: (on) => (this.clouds.object.visible = on),
      },
      {
        id: 'display',
        label: 'Steam display',
        hint: 'Show pressures and temperatures from stage to stage, the work of each cylinder, and the indicator diagrams folded away beneath.',
        get: () => this.showHud,
        set: (on) => {
          this.showHud = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'thrust',
        label: 'Thrust arrow',
        hint: 'Draw the push of the propeller as an arrow at the thrust block, where it reaches the ship.',
        get: () => this.showThrust,
        set: (on) => (this.showThrust = on),
      },
    ];
    this.lastTime = sim.time;
    this.lastTheta = sim.theta;
    this.update({ dtReal: 0, timeScale: 1, paused: true, units: 'metric' });
  }

  setThermalView(on: boolean): void {
    this.rig.kit.setThermalView(on);
  }

  update(frame: FrameInfo): void {
    const { sim, rig } = this;
    const dt = frame.dtReal;
    const ts = frame.paused ? 0 : frame.timeScale;
    // what moves by itself, such as clouds, slows down less than the machine does
    const pace = ts >= 1 ? 1 : ts > 0 ? Math.max(0.05, Math.pow(ts, 0.55)) : 0;
    if (sim.time < this.lastTime) {
      // a reset puts the clock back
      this.clouds.clear();
      this.lastTheta = sim.theta;
      this.lastTime = sim.time;
    }
    const passed = sim.time - this.lastTime;
    this.lastTime = sim.time;
    if (sim.inputs.turning > 0.5) this.worm += sim.theta - this.lastTheta;
    this.lastTheta = sim.theta;
    this.pump += 11 * sim.circFlow * passed;

    poseMotion(rig, sim, sim.theta);
    poseControls(rig, sim, Math.max(dt, passed), { turning: this.worm, pump: this.pump });
    valvesAt(sim, sim.theta, this.valves);
    this.fill();
    this.makeClouds(dt * pace);
    this.clouds.update(dt * pace, this.ctx.stage.lightness);
    this.updateThrust(frame.units);
    rig.kit.updateThermal(this.thermalRange);
    this.flows.update({ pace: frame.paused ? 0 : pace, valves: this.valves });

    this.hudTimer -= dt;
    if (this.showHud && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.panel.update(frame.units, sim.theta);
    }
  }

  /** The steam in the cylinders, the chests and the condenser: how far it reaches, and its colour by pressure. */
  private fill(): void {
    const { rig, sim } = this;
    const C = l.CYL;
    const tint = (m: THREE.MeshBasicMaterial, p: number, k: number, most = 0.62) => {
      steamColor(p, m.color);
      // air is not coloured: an engine that has not been warmed through looks empty
      const steam = k < 3 ? sim.cyl[k].purged : clamp01(sim.steamFlow / 0.3);
      m.opacity = this.showSteam ? 0.03 + steam * (0.2 + (most - 0.2) * Math.pow(clamp01(p / 15e5), 0.4)) : 0;
      m.visible = this.showSteam;
    };
    for (let k = 0; k < 3; k++) {
      const middle = rig.cyl[k].piston.position.y + l.PISTON_REACH;
      const [top, bottom] = rig.steam[k];
      const lay = (m: THREE.Mesh, y0: number, y1: number) => {
        m.position.y = y0;
        m.scale.y = Math.max(0.001, y1 - y0);
      };
      lay(top.mesh, middle + C.piston / 2 + 0.004, C.cover - 0.004);
      lay(bottom.mesh, C.bottom + 0.004, middle - C.piston / 2 - 0.004);
      tint(top.mat, sim.cyl[k].top.p, k);
      tint(bottom.mat, sim.cyl[k].bottom.p, k);
      tint(rig.chests[k], sim.chest[k].p, k);
    }
    tint(rig.chests[3], sim.condP, 3, 0.7);
    tint(rig.condSteam, sim.condP, 3, 0.55);
  }

  /** Steam in the open air. */
  private makeClouds(dt: number): void {
    const { sim, clouds, a, v } = this;
    if (dt <= 0 || !clouds.object.visible) return;
    // ── drains: a jet into the bilge from each cylinder as long as there is pressure in it ──
    if (sim.inputs.drains > 0.5) this.drainPuff += dt * 26;
    while (this.drainPuff > 1) {
      this.drainPuff -= 1;
      for (let k = 0; k < 3; k++) {
        const c = sim.cyl[k];
        const p = clamp01((Math.max(c.top.p, c.bottom.p) - ATM) / 7e5) * c.purged;
        if (p < 0.015) continue;
        const e = drainEnd(k);
        const s = Math.sqrt(p);
        clouds.add({ at: a.copy(l.toWorld(e.x, e.y, e.z)), v: v.set(0.65 + 0.75 * s, -0.12 * s, 0.05), size: 0.018, grow: 0.13 + 0.2 * s, life: 0.9 + 0.5 * s, tone: 0, alpha: 0.18 + 0.5 * s, spread: 0.004, drag: 3, rise: 0.12 });
      }
    }
    // ── relief valves on the covers ──
    for (let k = 0; k < 3; k++) {
      const hard = clamp01(sim.relief[k]);
      this.reliefPuff[k] = hard > 0.03 ? this.reliefPuff[k] + dt * 90 * Math.sqrt(hard) : 0;
      while (this.reliefPuff[k] > 1) {
        this.reliefPuff[k] -= 1;
        const p = RELIEF[k];
        clouds.add({ at: a.copy(l.toWorld(p.x, p.y + 0.12, p.z)), v: v.set(0, 0.7 + 1.1 * hard, 0), size: 0.022, grow: 0.22 + 0.16 * hard, life: 0.75, tone: 0, alpha: 0.35 + 0.35 * hard, spread: 0.006, drag: 2.6, rise: 0.05 });
      }
    }
  }

  private updateThrust(units: UnitSystem): void {
    const t = this.rig.thrust;
    const thrust = this.sim.thrust;
    const len = clamp((Math.abs(thrust) / 330e3) * 0.3, 0.03, 0.36);
    t.group.position.copy(l.toWorld(0, 0.86, l.THRUST.z));
    t.group.rotation.y = thrust < 0 ? 0 : Math.PI;
    const cut = this.ctx.cutaway;
    const away = cut.cuts('casing') && cut.isRemoved(this.a.copy(l.toWorld(0, 0.5, l.THRUST.z)));
    const show = this.showThrust && Math.abs(thrust) > 2e3 && !away;
    t.group.visible = show;
    this.labelText.style.display = show ? '' : 'none';
    if (!show) return;
    t.shaft.scale.z = len;
    t.head.position.z = len;
    t.material.color.copy(this.ctx.stage.ink);
    this.label.position.set(0, 0.035, len / 2);
    const text = `Thrust ${thrustText(thrust, units)}${thrust < 0 ? ' astern' : ''}`;
    if (this.labelText.textContent !== text) this.labelText.textContent = text;
  }

  dispose(): void {
    this.ctx.stage.setFloorHeight(DEFAULT_FLOOR);
    this.clouds.dispose();
    this.kit.dispose();
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    this.labelText.remove();
    this.hud.remove();
  }
}
