import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { MaterialKit } from '../../core/materials';
import { TAU, approach, clamp, clamp01 } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { FLOW, css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import { AC_HZ } from './circuit';
import * as l from './model/layout';
import { GEAR_PERIOD, WHEEL_R } from './params';
import type { TgvSim } from './sim';
import { COLOR, TgvFlows } from './view/flows';
import { force } from './view/format';
import { TgvHud } from './view/hud';
import { poseControls, poseWheels } from './view/pose';
import { type Rig, buildRig } from './view/rig';

/**
 * At 260 km/h the wheels turn 25 times a second and the motors 48 times. They
 * are shown true to life up to a slow roll, and from there faster only little
 * by little.
 */
const STROBE_LIMIT = 0.5;
const shownRevs = (revs: number) => STROBE_LIMIT + 0.17 * Math.log(1 + (revs - STROBE_LIMIT) / STROBE_LIMIT);
/** waves of the supply shown in a second when the true fifty are too many */
const SHOWN_HZ = 0.7;
const DEFAULT_FLOOR = -1.3;

/** A height above the rail, and a place along the train or across it, as the offset of a section plane in the world. */
const up = (y: number) => +(l.RAIL_Y + y * l.SCALE).toFixed(4);
const at = (d: number) => +(d * l.SCALE).toFixed(4);

const LIT = new THREE.Color(0xffa826);
const LIT_DIODE = new THREE.Color(0x4ad0ff);
const WHITE_LAMP = new THREE.Color(0xfff0d0);
const RED_LAMP = new THREE.Color(0xff1a10);

export class TgvView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'wire', label: 'Alternating current', color: css(COLOR.wire), defaultOn: true },
    { id: 'motor', label: 'Motor current', color: css(COLOR.motor), defaultOn: true },
    { id: 'brake', label: 'Braking current', color: css(COLOR.brake), defaultOn: true },
    { id: 'battery', label: 'Field from battery', color: css(COLOR.battery), defaultOn: true },
    { id: 'air', label: 'Cooling air', color: css(FLOW.air), defaultOn: true },
    { id: 'oil', label: 'Transformer oil', color: css(FLOW.oil), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'opened',
      label: 'Opened behind the cab',
      description: 'The near side taken away behind the cab: racks of thyristors and diodes over each bogie, the transformer in the middle, and the motors hanging between the wheels. Follow the light from the wire to the motors.',
      planes: [
        { normal: [1, 0, 0], offset: 0 },
        { normal: [0, 0, 1], offset: at(l.CAB.back + 0.1) },
      ],
      wedge: true,
      range: [at(-1.3), at(1.42)],
      camera: { position: [3.85, 0.85, -2.65], target: [0.26, -0.1, 0.02] },
    },
    {
      id: 'long',
      label: 'Long section',
      description: 'Cut in half from nose to tail. The heavy things sit low and in the middle, between two light bogies.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [at(-1.3), at(1.42)],
      camera: { position: [5.5, 0.3, 0.58], target: [0, -0.02, 0.58] },
    },
    {
      id: 'rack',
      label: 'Thyristors',
      description: 'The bridge of the leading bogie. Two rows of thyristors take turns with the half waves; below them the diodes. A row lights up while it conducts. Give traction and watch the thyristors stay on for longer as the train gathers speed. In slow motion the turns are the true ones.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      range: [at(-1.3), at(1.42)],
      camera: { position: [0.86, 0.08, -1.5], target: [0, -0.02, -1.13] },
    },
    {
      id: 'transformer',
      label: 'Transformer',
      description: 'The tank opened: an iron core with two limbs, and on each of them the winding of the wire outside and the thick one of the motors inside. Violet is alternating current, which swings on the spot; that is all it has to do to carry six thousand kilowatts.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      range: [at(-0.95), at(1.0)],
      camera: { position: [1.35, 0.32, 0.25], target: [0, -0.12, 0.02] },
    },
    {
      id: 'motor',
      label: 'Across a motor',
      description: 'Everything behind a line through the third motor removed, looking forward. The motor hangs from the floor. Its shaft drives the axle through two pairs of gears with the sliding shaft in between, half hidden behind.',
      planes: [{ normal: [0, 0, 1], offset: at(l.AXLES[2].z + l.DRIVE.motor[0]) }],
      cutFixtures: true,
      range: [at(l.AXLES[2].z - 0.55), at(l.AXLES[2].z + 1.1)],
      camera: { position: [0.36, 0.02, 1.66], target: [-0.08, -0.25, 1.0] },
    },
    {
      id: 'bogie',
      label: 'Bogie from above',
      description: 'The body and everything above the middle of the motors lifted off. Each motor turns a sliding shaft with a joint at either end, and that the gears on the axle. The bogie swings under the car, the motors do not swing with it.',
      planes: [{ normal: [0, 1, 0], offset: up(l.DRIVE.motor[1]) }],
      range: [up(0.5), up(1.25)],
      camera: { position: [0.62, 0.62, -0.72], target: [0.02, -0.3, -1.19] },
    },
    {
      id: 'resistors',
      label: 'Brake resistors',
      description: 'The raised roof opened from above. When the motors brake, their current runs through these ribbons, and at full brake from high speed they glow.',
      planes: [{ normal: [0, 1, 0], offset: up(3.9) }],
      range: [up(3.4), up(4.06)],
      camera: { position: [0.85, 0.98, -1.7], target: [0, 0.2, -0.95] },
    },
    {
      id: 'cab',
      label: 'Cab',
      description: 'The driver sits in the middle, in front of a desk with a handwheel, behind a nose that is there to be hit.',
      planes: [{ normal: [1, 0, 0], offset: at(0.32) }],
      range: [at(-1.0), at(1.42)],
      camera: { position: [1.12, 0.4, -1.7], target: [0, -0.04, -1.42] },
    },
  ];
  readonly cameraHome = { position: [3.5, 0.72, -3.4] as [number, number, number], target: [0.38, -0.1, 0.02] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 500];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showPull = true;
  showHud = true;

  private strobes = [0, 1].map(() => new Stroboscope(TAU * GEAR_PERIOD, STROBE_LIMIT, shownRevs));
  private wave = new Stroboscope(TAU, SHOWN_HZ, () => SHOWN_HZ);
  private flows: TgvFlows;
  private panel: TgvHud;
  private pullLabel: CSS2DObject;
  private pullText: HTMLElement;
  private thermalOn = false;
  private hudTimer = 0;
  private lastTime = 0;
  private lastDistance = 0;
  private rolled = 0;
  private fanTurn = 0;
  private shake = 0;
  private flicker = 1;
  /** how brightly each row of cells glows, so that a flash can be seen */
  private glow = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  private a = new THREE.Vector3();

  static async create(ctx: BenchContext, sim: TgvSim): Promise<TgvView> {
    const kit = new MaterialKit(ctx.cutaway);
    const rig = await buildRig(ctx, kit, sim);
    return new TgvView(ctx, sim, kit, rig);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: TgvSim,
    private kit: MaterialKit,
    private rig: Rig,
  ) {
    this.root = rig.root;
    ctx.stage.setFloorHeight(l.FLOOR_Y);
    this.flows = new TgvFlows(ctx.flows, sim);

    this.pullText = document.createElement('div');
    this.pullText.className = 'thrust-label';
    this.pullLabel = new CSS2DObject(this.pullText);
    this.pullLabel.center.set(0.5, 0);
    rig.pull.group.add(this.pullLabel);

    this.panel = new TgvHud(sim);
    this.hud = this.panel.element;
    this.options = [
      {
        id: 'strobe',
        label: 'Stroboscope',
        hint: 'Show the wheels, gears and motors turning slowly enough to be followed. Off: they turn at their true speed, up to 48 times a second.',
        get: () => this.strobes[0].enabled,
        set: (on) => this.strobes.forEach((s) => (s.enabled = on)),
      },
      {
        id: 'display',
        label: 'Current display',
        hint: 'Show volts and amperes from the wire to the motors, where the power goes, and the charts folded away beneath.',
        get: () => this.showHud,
        set: (on) => {
          this.showHud = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'pull',
        label: 'Pull arrow',
        hint: 'Draw the pull of this power car on its drawbar as an arrow behind it.',
        get: () => this.showPull,
        set: (on) => (this.showPull = on),
      },
    ];
    this.strobes.forEach((s, i) => (s.angle = this.trueAngle(i)));
    this.lastTime = sim.time;
    this.lastDistance = sim.distance;
    this.update({ dtReal: 0, timeScale: 1, paused: true, units: 'metric' });
  }

  private trueAngle(i: number): number {
    const P = TAU * GEAR_PERIOD;
    return ((this.sim.theta[i] % P) + P) % P;
  }

  statusText(): string {
    const s = this.strobes[0];
    if (!s.strobing) return '';
    const real = Math.round(this.sim.outputs.wheelRpm);
    const shown = Math.round(Math.abs(s.shownRevPerSec) * 60);
    return real - shown < 3 ? '' : `Stroboscope: wheels at ${real} rpm shown at ${shown}`;
  }

  setThermalView(on: boolean): void {
    this.rig.kit.setThermalView(on);
    this.thermalOn = on;
    // the paint would tint the colours of the temperatures
    this.rig.hullMat.map = on ? null : this.rig.livery;
    this.rig.hullMat.needsUpdate = true;
  }

  update(frame: FrameInfo): void {
    const { sim, rig } = this;
    const dt = frame.dtReal;
    const ts = frame.paused ? 0 : frame.timeScale;
    // what moves by itself slows down less than the machine does
    const pace = ts >= 1 ? 1 : ts > 0 ? Math.max(0.05, Math.pow(ts, 0.55)) : 0;
    if (sim.time < this.lastTime) this.lastDistance = sim.distance;
    const passed = sim.time - this.lastTime;
    this.lastTime = sim.time;

    // ── wheels, gears, motors ──
    const theta = this.strobes.map((s, i) => s.advance(this.trueAngle(i), sim.blocks[i].wheelV / WHEEL_R, frame));
    poseWheels(rig, theta);
    // the rollers go with the train, also when the wheels slip
    const run = (sim.distance - this.lastDistance) / Math.max(1, sim.inputs.haste);
    this.lastDistance = sim.distance;
    const s = this.strobes[0];
    const wheelV = sim.blocks[0].wheelV;
    this.rolled += s.strobing && Math.abs(wheelV) > 0.1 ? s.shownRevPerSec * TAU * WHEEL_R * dt * (sim.v / wheelV) : run;
    for (const r of rig.rollers) r.rotation.x = (this.rolled / l.ROLLER.r) % TAU;

    // ── fans, pantographs, desk ──
    this.fanTurn += dt * pace * 9 * sim.blower;
    rig.fans.forEach((f, i) => {
      const still = (i === 0 && sim.faults.blower) || (i === 2 && !(sim.outputs.breaker > 0.5 && sim.supply === 'ac'));
      if (!still) f.rotation.x = i === 2 ? this.fanTurn * 0.8 : this.fanTurn;
    });
    // at speed the pan follows the wave it makes in the wire; with a fault it leaves it
    const v = Math.abs(sim.v);
    const wild = sim.faults.bounce ? 0.05 * clamp01(v / 60) : 0;
    this.shake = approach(this.shake, sim.arc > 0.3 && wild ? wild : 0.004 * clamp01(v / 70) * (1 + Math.sin(sim.time * 21)), Math.max(1e-4, passed), 0.03);
    poseControls(rig, sim, this.shake);

    // ── sparks ──
    if (passed > 0) {
      this.flicker = 0.55 + 0.45 * Math.random();
      rig.arcMat.rotation = rig.sparkMat.rotation = TAU * Math.random();
    }
    const flicker = this.flicker;
    rig.arcMat.opacity = clamp01(1.4 * sim.arc) * flicker;
    rig.pantos.forEach((p, i) => {
      p.arc.visible = sim.arc > 0.02 && sim.rise[i] > 0.6;
      p.arc.scale.setScalar(0.5 + 1.7 * sim.arc * flicker);
    });
    rig.sparkMat.opacity = clamp01(sim.sparks) * flicker;
    rig.sparks.forEach((m, i) => {
      m.visible = sim.sparks > 0.03;
      m.scale.setScalar(0.07 + 0.32 * sim.sparks * (0.5 + 0.5 * Math.abs(Math.sin(flicker * 97 + i * 2.1))));
    });

    // ── lamps: white in front, red when it runs the other way ──
    const lit = sim.alive ? 1 : 0;
    const back = sim.inputs.reverser < 0;
    if (!this.thermalOn)
      rig.lampMats.forEach((m) => {
        m.emissive.copy(back ? RED_LAMP : WHITE_LAMP);
        m.emissiveIntensity = lit * (back ? 1.6 : 2.6);
      });

    // ── the cells that conduct ──
    const phase = this.wave.advance(sim.phase * TAU, AC_HZ * TAU, frame) / TAU;
    rig.kit.updateThermal(this.thermalRange);
    if (!this.thermalOn)
      rig.cells.forEach((rows, i) => {
        const on = this.flows.rows(i, phase);
        rows.forEach((m, row) => {
          const g = (this.glow[i][row] = on[row] ? 1 : approach(this.glow[i][row], 0, dt, 0.06));
          m.emissive.copy(row < 2 ? LIT : LIT_DIODE);
          m.emissiveIntensity = 1.7 * g;
        });
      });

    this.updatePull(frame.units);
    this.flows.update({ pace, phase });
    this.hudTimer -= dt;
    if (this.showHud && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.panel.update(frame.units, phase);
    }
  }

  private updatePull(units: UnitSystem): void {
    const t = this.rig.pull;
    // forward is away from the post
    const pull = (this.sim.outputs.drawbar ?? 0) * (this.sim.inputs.reverser < 0 ? -1 : 1);
    const len = clamp((Math.abs(pull) / 70e3) * 0.34, 0.03, 0.4);
    t.group.position.copy(l.toWorld(0, l.DRAWBAR.y + 0.75, l.DRAWBAR.post));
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
    const text = `${pull < 0 ? 'Push' : 'Pull'} of this car ${force(Math.abs(pull), units)}`;
    if (this.pullText.textContent !== text) this.pullText.textContent = text;
  }

  dispose(): void {
    this.ctx.stage.setFloorHeight(DEFAULT_FLOOR);
    this.kit.dispose();
    this.rig.livery.dispose();
    this.rig.flash.dispose();
    this.rig.arcMat.dispose();
    this.rig.sparkMat.dispose();
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    this.pullText.remove();
    this.hud.remove();
  }
}
