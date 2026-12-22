import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { MaterialKit } from '../../core/materials';
import { TAU, approach, clamp, clamp01, smoothstep } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { formatValue } from '../../core/units';
import { FLOW, css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import { DESIGN } from './cycle';
import * as m from './model';
import type { TurbofanSim } from './sim';
import { TurbofanFlows } from './view/flows';
import { GasPath } from './view/gasPath';
import { TurbofanHud } from './view/hud';
import { type Rig, buildRig } from './view/rig';

/** Revolutions per second of each spool at 100 %. */
const FULL_LP = DESIGN.n1Rpm / 60;
const FULL_HP = DESIGN.n2Rpm / 60;
/**
 * Rows of blades turning hundreds of times a second cannot be shown on a 60 Hz
 * screen: the eye sees them stand still or run backwards. So each spool is
 * shown slowly, a little faster the faster it really goes, and the core a
 * little faster than the fan, as it really is.
 */
const STROBE_LIMIT = 0.12;
const lpCurve = (revs: number) => STROBE_LIMIT + 0.24 * Math.sqrt(clamp01((revs - STROBE_LIMIT) / (FULL_LP - STROBE_LIMIT)));
const hpCurve = (revs: number) => STROBE_LIMIT + 0.6 * Math.sqrt(clamp01((revs - STROBE_LIMIT) / (FULL_HP - STROBE_LIMIT)));
/** turns of the radial drive shaft per turn of the core */
const RADIAL_RATIO = 1.2;
const DEFAULT_FLOOR = -1.3;

/** A distance along the engine, in its metres, as a section plane's offset in the world. */
const d = (x: number) => +(x * m.SCALE).toFixed(4);

export class TurbofanView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'air', label: 'Air', color: css(FLOW.air), defaultOn: true },
    { id: 'gas', label: 'Combustion gas', color: css(FLOW.exhaust), defaultOn: true },
    { id: 'fuel', label: 'Fuel', color: css(FLOW.fuel), defaultOn: true },
    { id: 'oil', label: 'Oil', color: css(FLOW.oil), defaultOn: true },
    { id: 'bleed', label: 'Bleed and start air', color: css(FLOW.bleed), defaultOn: true },
    { id: 'spark', label: 'Electrical', color: css(FLOW.spark), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'quarter',
      label: 'Quarter cut',
      description: 'A quarter of the nacelle and casings taken away along the whole engine, as on a museum exhibit: the fan, the bypass duct round the slim core, and the two rotors, one inside the other.',
      planes: [
        { normal: [1, 0, 0], offset: 0 },
        { normal: [0, 1, 0], offset: 0 },
      ],
      wedge: true,
      range: [-0.4, 0.4],
      camera: { position: [2.6, 1.25, 1.75], target: [0, -0.02, -0.05] },
    },
    {
      id: 'long',
      label: 'Long section',
      description: 'Cut in half along the shafts, rotors and all: both streams from the intake to the nozzles in one picture, coloured by the temperature of the gas. Only a sixth of the air goes through the core.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.4, 0.4],
      camera: { position: [3.3, 0.35, -0.15], target: [0, -0.02, -0.15] },
    },
    {
      id: 'fan',
      label: 'Fan',
      description: 'Everything ahead of the fan disc taken away, looking aft: the twenty-four fan blades cut through near their leading edges, and behind them the splitter that parts the core stream from the bypass. Slide the plane back through the booster and the fan frame.',
      planes: [{ normal: [0, 0, 1], offset: d(1.075) }],
      cutInternals: true,
      cutFixtures: true,
      range: [d(0.3), d(1.4)],
      camera: { position: [1.05, 0.65, 2.05], target: [0, 0, 0.5] },
    },
    {
      id: 'core',
      label: 'Core compressor',
      description: 'Cut across the core compressor at its fourth stage: the slim core inside the wide bypass duct. Slide the plane to walk through the stages, each row shorter than the last.',
      planes: [{ normal: [0, 0, 1], offset: d(0.09) }],
      cutInternals: true,
      cutFixtures: true,
      range: [d(-0.3), d(0.45)],
      camera: { position: [0.85, 0.5, 1.5], target: [0, 0, 0.0] },
    },
    {
      id: 'combustor',
      label: 'Combustor',
      description: 'Everything behind the middle of the combustor removed, looking forward: the ring of twenty fuel nozzles and their flames inside the annular liner, and the air passing round it.',
      planes: [{ normal: [0, 0, -1], offset: d(0.45) }],
      cutInternals: true,
      cutFixtures: true,
      range: [d(0.3), d(0.64)],
      camera: { position: [-0.42, 0.3, -0.98], target: [0, 0, -0.25] },
    },
    {
      id: 'reverser',
      label: 'Thrust reverser',
      description: 'The near half of the nacelle cut away round the reverser, the rotors left whole. Pull the reverse lever with the engine at idle: the sleeve slides aft, the blocker doors swing across the bypass duct below the core and the fan air leaves forward through the cascades.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      range: [-0.4, 0.4],
      camera: { position: [1.3, -0.6, 0.95], target: [0, -0.3, -0.05] },
    },
  ];
  readonly cameraHome = { position: [2.65, 0.95, 2.75] as [number, number, number], target: [-0.15, -0.05, 0.05] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 1000];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showThrust = true;
  showHud = true;

  private lpStrobe = new Stroboscope(TAU, STROBE_LIMIT, lpCurve);
  private hpStrobe = new Stroboscope(TAU, STROBE_LIMIT, hpCurve);
  private gas: GasPath;
  private flows: TurbofanFlows;
  private panel: TurbofanHud;
  private hudTimer = 0;
  private scratch = new THREE.Vector3();
  private thrustLabel: CSS2DObject;
  private thrustText: HTMLElement;
  private litLevel = 0;
  private surgeLevel = 0;
  private jetCore = 0;
  private jetBypass = 0;
  private vbvShown = 1;
  private sparkLevel = [0, 0];
  private sparkSeen = [-1, -1];
  private lastTime = 0;

  static async create(ctx: BenchContext, sim: TurbofanSim): Promise<TurbofanView> {
    const kit = new MaterialKit(ctx.cutaway);
    const rig = await buildRig(ctx, kit, sim);
    return new TurbofanView(ctx, sim, kit, rig);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: TurbofanSim,
    private kit: MaterialKit,
    private rig: Rig,
  ) {
    this.root = rig.root;
    ctx.stage.setFloorHeight(m.FLOOR_Y * m.SCALE);
    this.gas = new GasPath(ctx.cutaway);
    rig.root.add(this.gas.group);
    this.flows = new TurbofanFlows(ctx.flows, sim);

    this.thrustText = document.createElement('div');
    this.thrustText.className = 'thrust-label';
    this.thrustLabel = new CSS2DObject(this.thrustText);
    this.thrustLabel.center.set(0.5, 1);
    rig.thrust.group.add(this.thrustLabel);

    this.panel = new TurbofanHud(sim);
    this.hud = this.panel.element;
    this.options = [
      {
        id: 'strobe',
        label: 'Stroboscope',
        hint: 'Show both spools turning slowly enough for the blades to be seen, the core a little faster than the fan. Off: they turn at their true speeds, which on a screen is a blur that seems to stand still or run backwards.',
        get: () => this.lpStrobe.enabled,
        set: (on) => (this.lpStrobe.enabled = this.hpStrobe.enabled = on),
      },
      {
        id: 'gas',
        label: 'Gas colouring',
        hint: 'Colour the air and gas inside the engine by temperature, where a cut or a glass casing lets it be seen.',
        get: () => this.gas.visible,
        set: (on) => (this.gas.visible = on),
      },
      {
        id: 'stations',
        label: 'Gas path display',
        hint: 'Show pressure and temperature at each station along both streams, the split of the thrust between the fan air and the core, and the spool-matching chart folded away beneath.',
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
    const shown = (s: Stroboscope) => Math.round((Math.abs(s.shownRevPerSec) * 60) / 10) * 10;
    return `Stroboscope: fan ${rpm(this.sim.omega1)} rpm shown at ${shown(lp)}, core ${rpm(this.sim.omega2)} rpm shown at ${shown(hp)}`;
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
      this.sparkSeen = [-1, -1];
    }
    this.lastTime = sim.time;

    // ── the two spools ──
    const t1 = this.lpStrobe.advance(sim.theta1 % TAU, sim.omega1, frame);
    const t2 = this.hpStrobe.advance(sim.theta2 % TAU, sim.omega2, frame);
    rig.lp.rotation.z = t1;
    rig.hp.rotation.z = t2;
    rig.radialDrive.rotation.y = -t2 * RADIAL_RATIO;

    // ── reverser and bleed valves ──
    const rev = clamp01(sim.reverser);
    rig.sleeve.position.z = -m.NACELLE.travel * rev;
    const b = m.BLOCKERS;
    const swing = b.stowed + (b.deployed - b.stowed) * smoothstep(0.08, 0.92, rev);
    for (const door of rig.blockers) door.rotation.x = swing;
    this.vbvShown = approach(this.vbvShown, clamp01(sim.vbv), dtLive, 0.15);
    for (const door of rig.vbvDoors) door.rotation.x = 0.6 * this.vbvShown;

    // ── igniters: a heavy spark about twice a second, the two plugs in turn ──
    for (let i = 0; i < 2; i++) {
      const beat = sim.igniting ? Math.floor(sim.time * 2.2 + i * 0.5) : -1;
      if (beat !== this.sparkSeen[i]) {
        if (beat >= 0 && this.sparkSeen[i] >= 0) this.sparkLevel[i] = 1;
        this.sparkSeen[i] = beat;
      }
      const lvl = this.sparkLevel[i];
      const sprite = rig.sparks[i];
      sprite.visible = lvl > 0.03;
      (sprite.material as THREE.SpriteMaterial).opacity = lvl;
      sprite.scale.setScalar(0.05 + 0.06 * lvl);
      this.sparkLevel[i] = lvl * Math.exp(-dt / 0.09);
    }

    // ── gas ──
    this.litLevel = approach(this.litLevel, sim.lit ? 1 : 0, dtLive, 0.18);
    this.surgeLevel = approach(this.surgeLevel, sim.hpcStallTimer > 0 || sim.boosterStallTimer > 0 ? 1 : 0, dtLive, 0.04);
    const thrust = sim.outputs.thrust ?? 0;
    this.jetCore = approach(this.jetCore, sim.lit ? 0.05 + 0.25 * clamp01(c.thrustCore / 25000) : 0, dtLive, 0.3);
    this.jetBypass = approach(this.jetBypass, (1 - rev) * clamp01(c.W18 / DESIGN.bypassFlow) * 0.16, dtLive, 0.3);
    const unburned = sim.lit ? 0 : clamp01(Math.max(sim.fuelFlow / 0.1, sim.pooled / 0.2));
    const ts = frame.paused ? 0 : frame.timeScale;
    const pace = ts >= 1 ? 1 : Math.max(0.05, Math.pow(ts, 0.55));
    this.gas.update({
      T2: sim.T2,
      T13: c.T13,
      T25: c.T25,
      T3: c.T3,
      T4: c.T4,
      T45: c.T45,
      T5: c.T5,
      T8: c.T8,
      T18: c.T18,
      P2: sim.P2,
      P13: c.P13,
      P25: c.P25,
      P3: c.P3,
      P45: c.P45,
      P5: c.P5,
      pAmb: sim.amb.p,
      lit: this.litLevel,
      mist: unburned,
      torch: clamp01(sim.torch),
      surge: Math.max(this.surgeLevel, clamp01(sim.surging) * 0.6),
      flowBypass: c.W13 / DESIGN.bypassFlow,
      flowCore: (c.W25 / DESIGN.coreFlow) * (1 - 2 * this.surgeLevel),
      jetBypass: this.jetBypass,
      jetCore: this.jetCore,
      coreChoked: c.coreChoked && sim.lit,
      dt: dtLive * pace,
    });

    this.updateThrust(frame.units, thrust);
    rig.kit.updateThermal(this.thermalRange);
    this.flows.update({ pace: live * pace, surge: this.surgeLevel });

    this.hudTimer -= dt;
    if (this.showHud && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.panel.update(frame.units);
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
    const base = (m.FAN.zLip + 0.06) * m.SCALE;
    const len = clamp((Math.abs(thrust) / 120000) * 0.5, 0.03, 0.55);
    // a reversed engine pushes aft: the arrow points back at the intake, its tip at the lip
    t.group.rotation.y = thrust < 0 ? Math.PI : 0;
    t.group.position.z = thrust < 0 ? base + len : base;
    // the arrow goes with the front of the cell: a cut that clears it takes the arrow away too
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
    const text = `${thrust < 0 ? 'Reverse thrust' : 'Thrust'} ${formatValue(Math.abs(thrust), 'force', units)}`;
    if (this.thrustText.textContent !== text) this.thrustText.textContent = text;
  }
}
