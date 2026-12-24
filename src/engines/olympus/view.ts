import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { MaterialKit } from '../../core/materials';
import { TAU, approach, clamp, clamp01 } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { formatValue } from '../../core/units';
import { FLOW, css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import { BUCKET, DESIGN } from './cycle';
import { WEDGE } from './intake';
import * as m from './model';
import type { OlympusSim } from './sim';
import { OlympusFlows } from './view/flows';
import { GasPath } from './view/gasPath';
import { OlympusHud } from './view/hud';
import { type Rig, buildRig, stretch } from './view/rig';

/** Revolutions per second of each spool at 100 %. */
const FULL_LP = DESIGN.n1Rpm / 60;
const FULL_HP = DESIGN.n2Rpm / 60;
/**
 * Rows of blades turning a hundred times a second cannot be shown on a 60 Hz
 * screen: the eye sees them stand still or run backwards. So each spool is
 * shown slowly, a little faster the faster it really goes, and the inner one
 * slower than the outer, as it really is.
 */
const STROBE_LIMIT = 0.12;
const lpCurve = (revs: number) => STROBE_LIMIT + 0.3 * Math.sqrt(clamp01((revs - STROBE_LIMIT) / (FULL_LP - STROBE_LIMIT)));
const hpCurve = (revs: number) => STROBE_LIMIT + 0.55 * Math.sqrt(clamp01((revs - STROBE_LIMIT) / (FULL_HP - STROBE_LIMIT)));
/** turns of the drive shaft to the gearbox per turn of the high-pressure rotor */
const RADIAL_RATIO = 1.2;
const DEFAULT_FLOOR = -1.3;
const DEG = Math.PI / 180;

/** A distance along the engine, in its metres, as a section plane's offset in the world. */
const d = (x: number) => +(x * m.SCALE).toFixed(4);

export class OlympusView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'air', label: 'Air', color: css(FLOW.air), defaultOn: true },
    { id: 'gas', label: 'Combustion gas', color: css(FLOW.exhaust), defaultOn: true },
    { id: 'fuel', label: 'Fuel', color: css(FLOW.fuel), defaultOn: true },
    { id: 'oil', label: 'Oil', color: css(FLOW.oil), defaultOn: true },
    { id: 'bleed', label: 'Cabin and start air', color: css(FLOW.bleed), defaultOn: true },
    { id: 'spark', label: 'Electrical', color: css(FLOW.spark), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'quarter',
      label: 'Quarter cut',
      description: 'A quarter of every casing taken away from the mouth of the intake to the buckets, the rotors left whole: seven rows of blades on one shaft, seven on the other, one turbine for each.',
      planes: [
        { normal: [1, 0, 0], offset: 0 },
        { normal: [0, 1, 0], offset: 0 },
      ],
      wedge: true,
      range: [-0.25, 0.25],
      camera: { position: [2.95, 1.45, 1.95], target: [0, 0.06, 0.2] },
    },
    {
      id: 'long',
      label: 'Long section',
      description: 'Cut in half along the shafts: the whole way of the air in one picture, coloured by temperature. Two thirds of this length is not engine but what brings the air to it and takes the jet away.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.25, 0.25],
      camera: { position: [3.95, 0.42, 0.12], target: [0, 0.17, 0.12] },
    },
    {
      id: 'intake',
      label: 'Intake',
      description: 'The near side wall taken away. Fly at Mach 2 and the shock waves show as bright lines: one from the edge of the wedge to the lip, a fan of weak ones from the ramp, and the last one across the throat. Close the throttle and watch the spill door.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      range: [d(-0.55), d(0.62)],
      camera: { position: [1.95, 0.3, 1.62], target: [0, 0.1, 1.45] },
    },
    {
      id: 'compressors',
      label: 'Compressors',
      description: 'The low-pressure compressor on the left, the high-pressure one on the right, cut through with their drums and discs. The blades shorten as the air is squeezed into less room.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.2, 0.2],
      camera: { position: [1.05, 0.16, 0.3], target: [0, 0.02, 0.27] },
    },
    {
      id: 'combustor',
      label: 'Combustion chamber',
      description: 'Everything behind the middle of the chamber removed, looking forward: sixteen vaporising burners in one ring of flame, and the cooler air passing round it. Slide the plane forward to see the T-shaped tubes themselves.',
      planes: [{ normal: [0, 0, -1], offset: d(0.52) }],
      cutInternals: true,
      cutFixtures: true,
      range: [d(0.3), d(0.95)],
      camera: { position: [-0.32, 0.24, -0.95], target: [0, 0, -0.15] },
    },
    {
      id: 'reheat',
      label: 'Reheat and nozzles',
      description: 'The near half cut away behind the turbines: the spray ring and the flame holder on the tail of the cone, the petals of the primary nozzle, and the two buckets of the secondary. Light the reheat, or close the throttle and pull the reverse lever.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      range: [d(-0.55), d(0.7)],
      camera: { position: [1.75, 0.22, -1.35], target: [0, 0, -1.22] },
    },
  ];
  readonly cameraHome = { position: [2.95, 0.98, 2.95] as [number, number, number], target: [-0.1, 0.0, 0.32] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 1000];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showThrust = true;
  showHud = true;

  private lpStrobe = new Stroboscope(TAU, STROBE_LIMIT, lpCurve);
  private hpStrobe = new Stroboscope(TAU, STROBE_LIMIT, hpCurve);
  private gas: GasPath;
  private flows: OlympusFlows;
  private panel: OlympusHud;
  private hudTimer = 0;
  private scratch = new THREE.Vector3();
  private thrustLabel: CSS2DObject;
  private thrustText: HTMLElement;
  private litLevel = 0;
  private surgeLevel = 0;
  private jet = 0;
  private vaneShown = 1;
  private a8Shown = 0;
  private sparkLevel = [0, 0, 0];
  private sparkSeen = [-1, -1, -1];
  private lastTime = 0;

  static async create(ctx: BenchContext, sim: OlympusSim): Promise<OlympusView> {
    const kit = new MaterialKit(ctx.cutaway);
    const rig = await buildRig(ctx, kit, sim);
    return new OlympusView(ctx, sim, kit, rig);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: OlympusSim,
    private kit: MaterialKit,
    private rig: Rig,
  ) {
    this.root = rig.root;
    ctx.stage.setFloorHeight(m.FLOOR_Y * m.SCALE);
    this.gas = new GasPath(ctx.cutaway);
    rig.root.add(this.gas.group);
    this.flows = new OlympusFlows(ctx.flows, sim);

    this.thrustText = document.createElement('div');
    this.thrustText.className = 'thrust-label';
    this.thrustLabel = new CSS2DObject(this.thrustText);
    this.thrustLabel.center.set(0.5, 1);
    rig.thrust.group.add(this.thrustLabel);

    this.panel = new OlympusHud(sim);
    this.hud = this.panel.element;
    this.options = [
      {
        id: 'strobe',
        label: 'Stroboscope',
        hint: 'Show both shafts turning slowly enough for the blades to be seen, the high-pressure one a little faster than the other. Off: they turn at their true speeds, which on a screen is a blur that seems to stand still or run backwards.',
        get: () => this.lpStrobe.enabled,
        set: (on) => (this.lpStrobe.enabled = this.hpStrobe.enabled = on),
      },
      {
        id: 'gas',
        label: 'Gas and shock waves',
        hint: 'Colour the air and gas inside the engine by temperature, where a cut or a glass casing lets it be seen, and draw the shock waves in the intake.',
        get: () => this.gas.visible,
        set: (on) => (this.gas.visible = on),
      },
      {
        id: 'stations',
        label: 'Gas path display',
        hint: 'Show pressure and temperature at each station, the parts of the machine the thrust acts on, and what the ramps gain, folded away beneath.',
        get: () => this.showHud,
        set: (on) => {
          this.showHud = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'thrust',
        label: 'Thrust arrow',
        hint: 'Draw the thrust as an arrow ahead of the intake.',
        get: () => this.showThrust,
        set: (on) => (this.showThrust = on),
      },
    ];
    this.lpStrobe.angle = sim.theta1 % TAU;
    this.hpStrobe.angle = sim.theta2 % TAU;
    this.lastTime = sim.time;
    this.update({ dtReal: 0, timeScale: 1, paused: true, units: 'metric' });
  }

  statusText(): string {
    const lp = this.lpStrobe;
    const hp = this.hpStrobe;
    if (!lp.strobing && !hp.strobing) return '';
    const rpm = (w: number) => Math.round((Math.abs(w) * 9.5493) / 10) * 10;
    const shown = (s: Stroboscope) => Math.round(Math.abs(s.shownRevPerSec) * 60);
    return `Stroboscope: low-pressure shaft ${rpm(this.sim.omega1)} rpm shown at ${shown(lp)}, high-pressure ${rpm(this.sim.omega2)} rpm shown at ${shown(hp)}`;
  }

  setThermalView(on: boolean): void {
    this.rig.kit.setThermalView(on);
  }

  update(frame: FrameInfo): void {
    const sim = this.sim;
    const rig = this.rig;
    const c = sim.cycle;
    const dt = frame.dtReal;
    const live = frame.paused ? 0 : 1;
    const dtLive = dt * live;
    // a reset puts the clock back: start the displays afresh
    if (sim.time < this.lastTime) {
      this.panel.clearTrail();
      this.sparkSeen = [-1, -1, -1];
      this.a8Shown = 0;
    }
    this.lastTime = sim.time;

    // ── the two shafts ──
    const t1 = this.lpStrobe.advance(sim.theta1 % TAU, sim.omega1, frame);
    const t2 = this.hpStrobe.advance(sim.theta2 % TAU, sim.omega2, frame);
    rig.lp.rotation.z = t1;
    rig.hp.rotation.z = t2;
    rig.radialDrive.rotation.y = -t2 * RADIAL_RATIO;

    this.poseIntake(dtLive);
    const reverse = clamp01((sim.buckets - BUCKET.takeoff) / (BUCKET.reverse - BUCKET.takeoff));
    this.poseNozzles();
    this.flashIgniters(dt);

    // ── gas ──
    this.litLevel = approach(this.litLevel, sim.lit ? 1 : 0, dtLive, 0.18);
    this.surgeLevel = approach(this.surgeLevel, sim.hpcStallTimer > 0 || sim.lpcStallTimer > 0 ? 1 : 0, dtLive, 0.04);
    const thrust = sim.outputs.thrust ?? 0;
    this.jet = approach(this.jet, sim.lit ? 0.05 + 0.2 * clamp01(c.gross / 140e3) : 0, dtLive, 0.3);
    const unburned = sim.lit ? 0 : clamp01(Math.max(sim.fuelFlow / 0.2, sim.pooled / 0.4));
    const ts = frame.paused ? 0 : frame.timeScale;
    const pace = ts >= 1 ? 1 : Math.max(0.05, Math.pow(ts, 0.55));
    const reheat = clamp01(sim.reheatGlow);
    this.gas.update({
      mach: sim.mach,
      beta: sim.intake.beta,
      M1: sim.intake.M1,
      M2: sim.intake.M2,
      ramp: sim.ramp,
      buzz: clamp01(sim.buzz),
      Tamb: sim.amb.T,
      T2: sim.T2,
      T25: c.T25,
      T3: c.T3,
      T4: c.T4,
      T45: c.T45,
      T5: c.T5,
      T7: c.T7,
      T8: c.T8,
      T9: c.T9,
      Tcool: sim.T2 + 0.08 * (c.T5 - sim.T2),
      P2: sim.P2,
      P25: c.P25,
      P3: c.P3,
      P45: c.P45,
      P5: c.P5,
      pAmb: sim.amb.p,
      a8: this.a8Shown,
      buckets: sim.buckets,
      reverse,
      under: (0.54 * c.P7) / Math.max(1, sim.amb.p),
      lit: this.litLevel,
      mist: unburned,
      torch: clamp01(sim.torch),
      surge: Math.max(this.surgeLevel, clamp01(sim.surging) * 0.6),
      reheat,
      flow: (c.W2 / DESIGN.flow) * (1 - 2 * this.surgeLevel),
      jet: this.jet,
      dt: dtLive * pace,
    });

    this.updateThrust(frame.units, thrust);
    rig.kit.updateThermal(this.thermalRange);
    this.flows.update({ pace: live * pace, surge: this.surgeLevel, reverse });

    this.hudTimer -= dt;
    if (this.showHud && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.panel.update(frame.units);
    }
  }

  /** The ramps, their jacks, the spill door and the vane in it. */
  private poseIntake(dt: number): void {
    const { sim, rig } = this;
    const a = (WEDGE + sim.ramp) * DEG;
    rig.frontRamp.rotation.x = -a;
    rig.rearRamp.rotation.x = m.rearRampAngle(sim.ramp);
    const j = m.RAMP_JACK;
    for (const link of rig.rampLinks) {
      // the grip on the back of the front ramp, turned with it
      const y = m.ROOF.yHinge + j.up * Math.cos(a) + j.along * Math.sin(a);
      const z = m.ROOF.zHinge + j.along * Math.cos(a) - j.up * Math.sin(a);
      stretch(link, this.scratch.set(link.from.x, y, z));
    }
    rig.spillDoor.rotation.x = -(m.FLOOR.doorRest + m.FLOOR.doorSwing * clamp01(sim.door));
    // the vane swings freely, and flutters a little while the engine draws hard on it
    const draw = clamp01(sim.cycle.W2 / 60);
    this.vaneShown = approach(this.vaneShown, clamp01(sim.intake.vane) * draw, dt, 0.25);
    rig.vane.rotation.x = 0.55 * this.vaneShown;
  }

  /** The petals with their jacks, the buckets with theirs. */
  private poseNozzles(): void {
    const { sim, rig } = this;
    this.a8Shown = sim.a8;
    const petal = m.petalAngle(sim.a8);
    for (const p of rig.petals) p.rotation.x = petal;
    rig.jackRods.position.z = -m.JACKS.stroke * m.jackTravel(sim.a8);
    const t = sim.buckets * DEG;
    for (const b of rig.buckets) b.rotation.x = -t;
    const pin = m.CRANK.angle + t;
    for (const { link, crank } of rig.bucketLinks) stretch(link, this.scratch.set(crank.x, m.SECONDARY.yPivot + m.CRANK.r * Math.sin(pin), m.SECONDARY.zPivot + m.CRANK.r * Math.cos(pin)));
  }

  /** The igniters: a heavy spark about twice a second, the two plugs in turn; the reheat's while it is being lit. */
  private flashIgniters(dt: number): void {
    const { sim, rig } = this;
    const lighting = sim.reheatFuel > 0.05 && !sim.reheatLit && !sim.faults.reheatIgniter;
    for (let i = 0; i < 3; i++) {
      const on = i < 2 ? sim.igniting : lighting;
      const beat = on ? Math.floor(sim.time * (i < 2 ? 2.2 : 6) + i * 0.5) : -1;
      if (beat !== this.sparkSeen[i]) {
        if (beat >= 0 && this.sparkSeen[i] >= 0) this.sparkLevel[i] = 1;
        this.sparkSeen[i] = beat;
      }
      const lvl = this.sparkLevel[i];
      const sprite = rig.sparks[i];
      sprite.visible = lvl > 0.03;
      (sprite.material as THREE.SpriteMaterial).opacity = lvl;
      sprite.scale.setScalar(0.09 + 0.1 * lvl);
      this.sparkLevel[i] = lvl * Math.exp(-dt / 0.09);
    }
  }

  dispose(): void {
    this.ctx.stage.setFloorHeight(DEFAULT_FLOOR);
    this.gas.dispose();
    this.kit.dispose();
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    this.thrustText.remove();
    this.hud.remove();
  }

  private updateThrust(units: UnitSystem, thrust: number): void {
    const t = this.rig.thrust;
    const base = (m.ROOF.z0 + 0.1) * m.SCALE;
    const len = clamp((Math.abs(thrust) / 170000) * 0.5, 0.03, 0.55);
    // a reversed engine pushes aft: the arrow points back at the intake, its tip at the lip
    t.group.rotation.y = thrust < 0 ? Math.PI : 0;
    t.group.position.z = thrust < 0 ? base + len : base;
    // the arrow goes with the front of the stand: a cut that clears it takes the arrow away too
    const cut = this.ctx.cutaway;
    const cutAway = cut.cuts('fixture') && cut.isRemoved(t.group.getWorldPosition(this.scratch));
    const show = this.showThrust && Math.abs(thrust) > 400 && !cutAway;
    t.group.visible = show;
    this.thrustText.style.display = show ? '' : 'none';
    if (!show) return;
    t.shaft.scale.z = len;
    t.head.position.z = len;
    if (thrust < 0) t.material.color.set(this.ctx.stage.lightness > 0.5 ? 0xa86400 : 0xfbb315);
    else t.material.color.copy(this.ctx.stage.ink);
    // the figure rides above the middle of the arrow, so that it stays in view when the tip does not
    this.thrustLabel.position.set(0, 0.05, len / 2);
    const text = `${thrust < 0 ? 'Backward' : 'Thrust'} ${formatValue(Math.abs(thrust), 'force', units)}`;
    if (this.thrustText.textContent !== text) this.thrustText.textContent = text;
  }
}
