import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { MaterialKit } from '../../core/materials';
import { TAU, approach, clamp, clamp01 } from '../../core/mathx';
import { incandescence } from '../../core/thermal';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { formatValue } from '../../core/units';
import { FLOW, css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import { WHISTLE, showLayers } from './model/boiler';
import { drainEnd } from './model/cylinders';
import * as l from './model/layout';
import { GRATE, PHASE, WHEEL_R } from './params';
import { ATM, BINS, type SteamSim } from './sim';
import { cutoffAt } from './valvegear';
import { Clouds } from './view/clouds';
import { SteamFlows, USED } from './view/flows';
import { SteamHud } from './view/hud';
import { Interior } from './view/interior';
import { levelY, poseControls, poseMotion, valvesAt } from './view/pose';
import { type Rig, buildRig } from './view/rig';

/**
 * At 100 miles an hour the wheels turn seven times a second, and the rods are
 * no more than a blur. They are shown true to life up to a slow walking pace
 * and from there faster only little by little.
 */
const STROBE_LIMIT = 0.7;
const shownRevs = (revs: number) => STROBE_LIMIT + 0.42 * Math.log(1 + (revs - STROBE_LIMIT) / STROBE_LIMIT);
const DEFAULT_FLOOR = -1.3;
/** coal lying loose, kg/m3 */
const LOOSE = 720;

/** A height above the rail, and a place along the locomotive, as the offset of a section plane in the world. */
const up = (y: number) => +(l.RAIL_Y + y * l.SCALE).toFixed(4);
const at = (d: number) => +(d * l.SCALE).toFixed(4);

const LIVE = new THREE.Color(1.0, 0.36, 0.04);
const SPENT = new THREE.Color(USED);

export class SteamView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'air', label: 'Air', color: css(FLOW.air), defaultOn: true },
    { id: 'gas', label: 'Fire gas', color: css(FLOW.exhaust), defaultOn: true },
    { id: 'steam', label: 'Live steam', color: '#ffc46e', defaultOn: true },
    { id: 'exhaust', label: 'Exhaust steam', color: css(USED), defaultOn: true },
    { id: 'water', label: 'Feed water', color: css(FLOW.coolant), defaultOn: true },
    { id: 'sand', label: 'Sand', color: '#d8b478', defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'boiler',
      label: 'Boiler opened',
      description: 'As museums do it: the near side of the boiler, the firebox, the smokebox and the cab taken away above the running board, and everything that moves left whole beneath it.',
      planes: [
        { normal: [1, 0, 0], offset: 0 },
        { normal: [0, 1, 0], offset: up(2.02) },
      ],
      wedge: true,
      range: [-0.18, 0.18],
      camera: { position: [3.75, 1.35, -0.55], target: [0, 0.27, 0.22] },
    },
    {
      id: 'long',
      label: 'Long section',
      description: 'Cut in half from the buffers to the cab. Follow the heat from the fire through the tubes to the chimney, and the steam from the dome through the superheater to the inside cylinder and the cranked axle.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.27, 0.27],
      camera: { position: [4.3, 0.62, 0.22], target: [0, 0.29, 0.22] },
    },
    {
      id: 'firebox',
      label: 'Firebox',
      description: 'The section along the middle, near the fire: coal on the sloping grate, the brick arch the flames have to go round, the tubes they go off through, and water all round the copper box, held to the outer one by hundreds of stays.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutFixtures: true,
      range: [-0.24, 0.24],
      camera: { position: [1.75, 0.52, 1.2], target: [0, 0.28, 1.26] },
    },
    {
      id: 'tubes',
      label: 'Across the firebox',
      description: 'Everything behind the front of the firebox removed, looking forward: 121 small tubes, and over them 43 large ones with the superheater in them, all in one copper plate. Slide the plane back into the fire.',
      planes: [{ normal: [0, 0, 1], offset: at(4.02) }],
      cutInternals: true,
      cutFixtures: true,
      range: [at(-3.0), at(5.8)],
      camera: { position: [0.62, 0.55, 2.35], target: [-0.12, 0.17, 0.85] },
    },
    {
      id: 'smokebox',
      label: 'Smokebox',
      description: 'Where the engine blows its own fire. The exhaust of all three cylinders comes up the blast pipe, leaves by two nozzles and carries the gas out of the smokebox with it. That is the vacuum that draws air through the grate.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      range: [-0.2, 0.2],
      camera: { position: [1.6, 0.42, -0.98], target: [0, 0.29, -0.86] },
    },
    {
      id: 'cylinder',
      label: 'Right-hand cylinder',
      description: 'Cut through the middle of the cylinder with its piston, and of the steam chest over it with the valve. Orange is steam at work, violet is steam on its way out. Move the cut-off and watch how long the port stays open.',
      planes: [{ normal: [1, 0, 0], offset: at(l.CYL.x) }],
      range: [at(l.CYL.x - 0.22), at(l.CYL.x + 0.22)],
      camera: { position: [1.45, 0.16, -0.82], target: [0.22, -0.03, -0.72] },
    },
    {
      id: 'inside',
      label: 'Inside cylinder',
      description: 'The third cylinder, hidden between the frames: it lies higher and slopes down to the crank in the middle of the driving axle. Its big end is the bearing nobody can see while running.',
      // just beside the middle: the outside rods go, the inside rod stays whole
      planes: [{ normal: [1, 0, 0], offset: at(0.09) }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.14, 0.2],
      camera: { position: [1.7, 0.1, -0.5], target: [0, 0.02, -0.5] },
    },
    {
      id: 'levers',
      label: 'Gresley’s levers',
      description: 'Smokebox and running board lifted off, and the steam chests opened from above. The inside valve has no gear of its own: two levers in front add up the movements of the outside valves and turn the sum round, and that is just what it needs.',
      planes: [
        { normal: [0, 1, 0], offset: up(l.VALVE_Y) },
        { normal: [0, 0, -1], offset: -at(-3.75) },
      ],
      wedge: true,
      range: [up(1.38), up(1.95)],
      camera: { position: [0.5, 0.66, -2.12], target: [-0.06, 0.02, -1.08] },
    },
  ];
  readonly cameraHome = { position: [3.3, 0.95, -2.35] as [number, number, number], target: [0, 0.2, 0.14] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 1000];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showPull = true;
  showHud = true;

  private strobe = new Stroboscope(TAU, STROBE_LIMIT, shownRevs);
  private interior: Interior;
  private clouds = new Clouds();
  private flows: SteamFlows;
  private panel: SteamHud;
  private pullLabel: CSS2DObject;
  private pullText: HTMLElement;
  private thermalOn = false;
  private hudTimer = 0;
  private lastTime = 0;
  private lastDistance = 0;
  /** angle of the wheels that only roll along, as shown */
  private rolled = 0;
  private valves = [0, 0, 0];
  private valvesBefore = [0, 0, 0];
  private level = 0;
  private bed = 0.2;
  private plume = 0;
  private safetyPuff = 0;
  private whistlePuff = 0;
  private cockPuff = 0;
  private flamePuff = 0;
  private beats = 0;
  private a = new THREE.Vector3();
  private v = new THREE.Vector3();

  static async create(ctx: BenchContext, sim: SteamSim): Promise<SteamView> {
    const kit = new MaterialKit(ctx.cutaway);
    const rig = await buildRig(ctx, kit, sim);
    return new SteamView(ctx, sim, kit, rig);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: SteamSim,
    private kit: MaterialKit,
    private rig: Rig,
  ) {
    this.root = rig.root;
    ctx.stage.setFloorHeight(l.FLOOR_Y);
    this.interior = new Interior(ctx.cutaway);
    rig.root.add(this.interior.group, this.clouds.object);
    this.flows = new SteamFlows(ctx.flows, sim);

    this.pullText = document.createElement('div');
    this.pullText.className = 'thrust-label';
    this.pullLabel = new CSS2DObject(this.pullText);
    this.pullLabel.center.set(0.5, 1);
    rig.pull.group.add(this.pullLabel);

    this.panel = new SteamHud(sim);
    this.hud = this.panel.element;
    this.options = [
      {
        id: 'strobe',
        label: 'Stroboscope',
        hint: 'Show the wheels and rods turning slowly enough to be followed. Off: they turn at their true speed, up to seven times a second.',
        get: () => this.strobe.enabled,
        set: (on) => (this.strobe.enabled = on),
      },
      {
        id: 'inside',
        label: 'Water, fire and gas',
        hint: 'Show what fills the boiler, the firebox and the smokebox, where a cut or a glass casing lets it be seen.',
        get: () => this.interior.visible,
        set: (on) => (this.interior.visible = on),
      },
      {
        id: 'clouds',
        label: 'Steam and smoke',
        hint: 'Show what comes out of the chimney, the safety valves and the cylinder cocks.',
        get: () => this.clouds.object.visible,
        set: (on) => (this.clouds.object.visible = on),
      },
      {
        id: 'display',
        label: 'Heat display',
        hint: 'Show pressures and temperatures on the way of the heat, where it ends up, and the indicator diagram folded away beneath.',
        get: () => this.showHud,
        set: (on) => {
          this.showHud = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'pull',
        label: 'Pull arrow',
        hint: 'Draw the pull on the drawbar as an arrow behind the engine.',
        get: () => this.showPull,
        set: (on) => (this.showPull = on),
      },
    ];
    this.strobe.angle = ((sim.theta % TAU) + TAU) % TAU;
    this.level = levelY(sim);
    this.lastTime = sim.time;
    this.lastDistance = sim.distance;
    valvesAt(sim, this.strobe.angle, this.valvesBefore);
    this.update({ dtReal: 0, timeScale: 1, paused: true, units: 'metric' });
  }

  statusText(): string {
    const s = this.strobe;
    if (!s.strobing) return '';
    const real = Math.round(this.sim.outputs.wheelRpm);
    const shown = Math.round(Math.abs(s.shownRevPerSec) * 60);
    return real - shown < 3 ? '' : `Stroboscope: wheels at ${real} rpm shown at ${shown}`;
  }

  setThermalView(on: boolean): void {
    this.rig.kit.setThermalView(on);
    this.thermalOn = on;
  }

  update(frame: FrameInfo): void {
    const { sim, rig } = this;
    const dt = frame.dtReal;
    const live = frame.paused ? 0 : 1;
    const ts = frame.paused ? 0 : frame.timeScale;
    // what moves by itself, such as flames and clouds, slows down less than the machine does
    const pace = ts >= 1 ? 1 : ts > 0 ? Math.max(0.05, Math.pow(ts, 0.55)) : 0;
    if (sim.time < this.lastTime) {
      // a reset puts the clock back
      this.clouds.clear();
      this.level = levelY(sim);
      this.lastDistance = sim.distance;
    }
    const passed = sim.time - this.lastTime;
    this.lastTime = sim.time;

    // ── wheels and rods ──
    const omega = sim.wheelV / WHEEL_R;
    const theta = this.strobe.advance(((sim.theta % TAU) + TAU) % TAU, omega, frame);
    poseMotion(rig, sim, theta);
    poseControls(rig, sim, Math.max(dt, passed));
    // rollers and carrying wheels go with the train, also when the driving wheels slip
    const run = sim.distance - this.lastDistance;
    this.lastDistance = sim.distance;
    this.rolled += this.strobe.strobing && Math.abs(sim.wheelV) > 0.1 ? this.strobe.shownRevPerSec * TAU * WHEEL_R * dt * (sim.v / sim.wheelV) : run;
    for (const r of rig.rollers) r.rotation.x = (this.rolled / 0.7) % TAU;
    for (const b of rig.bogie) b.rotation.x = -(this.rolled / l.BOGIE.r) % TAU;
    rig.carrying.rotation.x = -(this.rolled / l.CARRYING.r) % TAU;

    valvesAt(sim, theta, this.valves);
    this.fillCylinders(theta);

    // ── fire and water ──
    const still = passed <= 0 && dt <= 0;
    this.level = still ? levelY(sim) : approach(this.level, levelY(sim), Math.max(dt, passed), 0.4);
    const want = clamp((sim.coal + sim.green) / (LOOSE * GRATE) + 0.02, 0.03, 0.55);
    this.bed = still ? want : approach(this.bed, want, Math.max(dt, passed), 0.4);
    rig.fireBed.scale.y = this.bed;
    if (!this.thermalOn) {
      // embers between the lumps: the more air comes through, the brighter
      incandescence(sim.bedT, rig.bedMat.emissive);
      const fresh = clamp01(sim.green / 45);
      rig.bedMat.emissiveIntensity = (0.9 + 1.5 * clamp01(sim.burn / 0.4)) * (1 - 0.7 * fresh);
    }
    const boiling = clamp01(Math.max(0, sim.heatBoiler) / 7e6);
    this.interior.update({
      waterY: this.level + 0.05 * sim.priming,
      boil: clamp01(0.12 + 0.6 * boiling + 0.5 * sim.popped + 0.4 * sim.priming) * clamp01((sim.boilerP - 1.05 * ATM) / 1e5),
      bed: this.bed,
      flameT: sim.flameT,
      tubeT: sim.tubeT,
      smokeboxT: sim.smokeboxT,
      burn: clamp01(sim.burn / 0.5),
      smoke: clamp01(sim.smoke),
      jet: clamp01(sim.steamFlow / 3),
      blower: clamp01(sim.inputs.blower) * clamp01((sim.boilerP - ATM) / 5e5),
      steam: clamp01(sim.steamFlow / 2),
      pale: this.ctx.stage.lightness,
      dt: dt * pace,
    });

    this.makeClouds(dt * pace);
    this.clouds.update(dt * pace, this.ctx.stage.lightness);
    this.updatePull(frame.units);
    this.drawTubes();
    rig.kit.updateThermal(this.thermalRange);
    this.flows.update({ pace: live * pace, valves: this.valves });
    this.valves.forEach((x, i) => (this.valvesBefore[i] = x));

    this.hudTimer -= dt;
    if (this.showHud && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.panel.update(frame.units, theta, cutoffAt(sim.die));
    }
  }

  /** Pressure in one end of a cylinder at the angle that is shown, Pa above the atmosphere. */
  private pressureAt(k: number, end: number, theta: number): number {
    const c = this.sim.cyl[k];
    if (!this.strobe.strobing) return (end ? c.back.p : c.front.p) - ATM;
    // with the stroboscope on, what the indicator recorded at this angle of the crank in the last turn
    const turn = (theta + PHASE[k]) / TAU;
    const bin = Math.floor((((turn % 1) + 1) % 1) * BINS) % BINS;
    return (end ? c.trBack : c.trFront)[bin] - ATM;
  }

  /** The steam in the cylinders and the chests: how far it reaches, and its colour by pressure. */
  private fillCylinders(theta: number): void {
    const { rig, sim } = this;
    const C = l.CYL;
    // next to nothing to be seen where no steam goes through
    const faint = 0.05 + 0.27 * clamp01(sim.steamFlow / 0.4);
    const tint = (m: THREE.MeshBasicMaterial, p: number) => {
      const x = clamp01(p / 14e5);
      m.color.copy(SPENT).lerp(LIVE, Math.pow(x, 0.45));
      m.opacity = faint + (0.78 - faint) * Math.sqrt(x);
    };
    for (let k = 0; k < 3; k++) {
      const mid = k === 1 ? -l.INSIDE.s : C.z;
      const piston = rig.pistons[k].position.z;
      const [front, back] = rig.steam[k];
      const lay = (m: THREE.Mesh, z0: number, z1: number) => {
        m.position.z = z0;
        m.scale.z = Math.max(0.001, z1 - z0);
      };
      lay(front.mesh, mid - C.half + 0.004, piston - C.piston / 2 - 0.002);
      lay(back.mesh, piston + C.piston / 2 + 0.002, mid + C.half - 0.004);
      tint(front.mat, this.pressureAt(k, 0, theta));
      tint(back.mat, this.pressureAt(k, 1, theta));
      // round the ends of the valve
      const vz = k === 1 ? l.INSIDE_Z : C.z;
      for (const [i, e] of [-1, 1].entries()) {
        const inner = l.PORT.out + 0.004 - e * this.valves[k];
        const outer = C.chest - 0.02;
        const m = rig.chests.exhaust[k * 2 + i];
        m.scale.z = Math.max(0.001, outer - inner);
        m.position.z = vz + (e * (outer + inner)) / 2;
      }
    }
    tint(rig.chests.liveMat, sim.outputs.chestP);
    tint(rig.chests.exhaustMat, sim.outputs.exhaustP);
  }

  /**
   * There are 164 tubes with 172 thinner ones in them, and drawing them all
   * takes longer than all the rest together. In a closed boiler nobody sees
   * them, and in a section along the engine the water hides all but the first
   * few rows behind the cut.
   */
  private drawTubes(): void {
    const cut = this.ctx.cutaway;
    const B = l.BOILER;
    // from which distance to the right of the middle to which on the left
    let from = -2;
    let to = -2;
    let ends = false;
    if (!cut.active) {
      if (cut.ghost < 0.999) from = 2;
    } else {
      for (const p of cut.preset?.planes ?? []) {
        const i = cut.preset!.planes.indexOf(p);
        const place = (cut.planes[i].constant * Math.sign(p.normal[0] + p.normal[1] + p.normal[2])) / l.SCALE;
        if (p.normal[0] > 0.5 && this.interior.visible && !this.thermalOn) from = Math.max(from, place + 0.1);
        else if (p.normal[0] !== 0) [from, to] = [2, -2];
        else if (p.normal[2] !== 0) {
          // across the engine: everything if the cut goes through the barrel, and the ends of the elements if it opens the smokebox
          if (place > B.tubePlateFront) [from, to] = [2, -2];
          else ends = true;
        }
      }
      if (from > -2 && from < 2) to = from - 0.36;
    }
    for (const g of this.rig.bundle.tubes) showLayers(g, from, to);
    // the elements end in the smokebox, where they can be seen from the front to the back
    const box = ends || (cut.active && from > -2);
    showLayers(this.rig.bundle.elements, box ? 2 : from, box ? -2 : to);
  }

  /** Steam and smoke in the open air. */
  private makeClouds(dt: number): void {
    const { sim, clouds, a, v } = this;
    if (dt <= 0 || !clouds.object.visible) return;
    const cold = clamp01((32 - sim.inputs.oat) / 40);
    const steam = clamp01(sim.steamFlow / 3);
    const chimney = l.BOILER.chimney;
    const smoke = clamp01(sim.smoke);
    const puff = (z: number, strength: number, first: boolean) => {
      const tone = clamp01(0.12 + smoke * (1.15 - 0.35 * steam));
      clouds.add({
        at: a.copy(l.toWorld(0, chimney.top + 0.05, z)),
        v: v.set(0, 0.35 + 1.25 * strength, 0.05 + 0.1 * strength),
        size: 0.075,
        grow: 0.22 + 0.26 * strength,
        life: 0.85 + 0.75 * strength,
        tone,
        alpha: (first ? 0.62 : 0.34) * (0.35 + 0.65 * strength) * (0.45 + 0.55 * Math.max(cold, smoke)),
        spread: 0.012,
        drag: 2.1,
        rise: 0.09,
      });
    };

    // ── six beats to a turn: a puff whenever a valve opens an end of its cylinder to the exhaust ──
    if (sim.steamFlow > 0.04)
      for (let k = 0; k < 3; k++) {
        const was = this.valvesBefore[k];
        const is = this.valves[k];
        if (was === 0 || (was > 0) === (is > 0) || Math.abs(was - is) < 1e-6) continue;
        const z = chimney.z[this.beats++ % 2];
        for (let n = 0; n < 4; n++) puff(z, 0.25 + 0.75 * steam, true);
      }
    // between the beats: the gas of the fire, more of it to be seen the blacker it is
    const gas = clamp01(sim.gasFlow / 4);
    this.plume += dt * (6 + 26 * gas) * (gas > 0.01 ? 1 : 0);
    while (this.plume > 1) {
      this.plume -= 1;
      if (smoke > 0.04 || sim.inputs.blower > 0.05 || steam > 0.03) puff(chimney.z[this.beats++ % 2], 0.12 + 0.5 * gas, false);
    }

    // ── safety valves ──
    const pop = clamp01(sim.popped);
    this.safetyPuff += dt * 110 * Math.sqrt(pop);
    while (this.safetyPuff > 1) {
      this.safetyPuff -= 1;
      const z = l.BOILER.safety[this.beats++ % 2];
      clouds.add({ at: a.copy(l.toWorld(0, 4.03, z)), v: v.set(0, 1.5 + 1.1 * pop, 0.1), size: 0.03, grow: 0.3 + 0.12 * pop, life: 0.95, tone: 0, alpha: 0.4 + 0.25 * pop, spread: 0.006, drag: 2.4, rise: 0.06 });
    }

    // ── whistle ──
    if (sim.whistle > 0) this.whistlePuff += dt * 42;
    while (this.whistlePuff > 1) {
      this.whistlePuff -= 1;
      const turn = this.beats++ * 2.4;
      clouds.add({ at: a.copy(l.toWorld(WHISTLE.x, WHISTLE.y + 0.13, WHISTLE.z)), v: v.set(0.5 * Math.cos(turn), 0.35, 0.5 * Math.sin(turn)), size: 0.02, grow: 0.16, life: 0.6, tone: 0, alpha: 0.5, spread: 0.004, drag: 3, rise: 0.1 });
    }

    // ── cylinder cocks: a jet from each end as long as there is pressure in it ──
    if (sim.outputs.cocksOpen > 0.5) this.cockPuff += dt * 32;
    while (this.cockPuff > 1) {
      this.cockPuff -= 1;
      for (let k = 0; k < 3; k++) {
        const side = k === 0 ? 1 : k === 2 ? -1 : 0;
        for (const e of [0, 1]) {
          const p = clamp01(this.pressureAt(k, e, this.strobe.angle) / 8e5);
          if (p < 0.03) continue;
          const d = drainEnd(side, e ? 1 : -1);
          clouds.add({ at: a.copy(l.toWorld(d.x, d.y, d.z)), v: v.set(side * (0.35 + 0.9 * p), -0.02, -1.35 * Math.sqrt(p)), size: 0.03, grow: 0.16 + 0.26 * Math.sqrt(p), life: 0.75 + 0.4 * p, tone: 0, alpha: 0.7 * Math.sqrt(p), spread: 0.004, drag: 2.9, rise: 0.07 });
        }
      }
    }

    // ── flames out of the fire hole ──
    const blow = clamp01(sim.blowback);
    this.flamePuff += dt * 90 * blow;
    while (this.flamePuff > 1) {
      this.flamePuff -= 1;
      clouds.add({ at: a.copy(l.toWorld(0, l.FIREBOX.door.y, 5.98)), v: v.set(0, 0.2, 1.3), size: 0.06, grow: 0.2, life: 0.4, tone: this.beats++ % 4 ? 2 : 1, alpha: 0.75, spread: 0.018, drag: 3.4, rise: 0.4 });
    }
  }

  private updatePull(units: UnitSystem): void {
    const t = this.rig.pull;
    const pull = this.sim.outputs.drawbar ?? 0;
    const len = clamp((Math.abs(pull) / 140e3) * 0.36, 0.03, 0.42);
    // the engine pulls the post of the plant forward, or pushes it back
    const from = l.toWorld(0, l.DRAWBAR.y, l.DRAWBAR.post - 0.12);
    t.group.position.copy(from);
    if (pull < 0) t.group.position.z -= len;
    t.group.rotation.y = pull < 0 ? 0 : Math.PI;
    const cut = this.ctx.cutaway;
    const cutAway = cut.cuts('fixture') && cut.isRemoved(this.a.copy(t.group.position));
    const show = this.showPull && Math.abs(pull) > 500 && !cutAway;
    t.group.visible = show;
    this.pullText.style.display = show ? '' : 'none';
    if (!show) return;
    t.shaft.scale.z = len;
    t.head.position.z = len;
    t.material.color.copy(this.ctx.stage.ink);
    this.pullLabel.position.set(0, -0.045, len / 2);
    this.pullLabel.center.set(0.5, 0);
    const text = `${pull < 0 ? 'Push' : 'Pull'} ${formatValue(Math.abs(pull), 'force', units)}`;
    if (this.pullText.textContent !== text) this.pullText.textContent = text;
  }

  dispose(): void {
    this.ctx.stage.setFloorHeight(DEFAULT_FLOOR);
    this.interior.dispose();
    this.clouds.dispose();
    this.kit.dispose();
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    this.pullText.remove();
    this.hud.remove();
  }
}
