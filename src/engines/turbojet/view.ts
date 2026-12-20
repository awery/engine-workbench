import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { MaterialKit } from '../../core/materials';
import { TAU, approach, clamp, clamp01 } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { formatValue } from '../../core/units';
import { FLOW, css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import { DESIGN } from './cycle';
import * as m from './model';
import type { TurbojetSim } from './sim';
import { TurbojetFlows } from './view/flows';
import { GasPath } from './view/gasPath';
import { TurbojetHud } from './view/hud';
import { type Rig, buildRig } from './view/rig';

/** Revolutions per second at 100 % rpm. */
const FULL_SPEED = DESIGN.rpm / 60;
/**
 * A rotor with fifty blades in a row cannot be shown turning faster than half
 * a turn a second on a 60 Hz screen: beyond that the eye sees the blades stand
 * still or run backwards. So the rotor is shown slowly, a little faster the
 * faster it really goes.
 */
const STROBE_LIMIT = 0.12;
const strobeCurve = (revs: number) => STROBE_LIMIT + 0.36 * Math.sqrt(clamp01((revs - STROBE_LIMIT) / (FULL_SPEED - STROBE_LIMIT)));

export class TurbojetView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'air', label: 'Air', color: css(FLOW.air), defaultOn: true },
    { id: 'gas', label: 'Combustion gas', color: css(FLOW.exhaust), defaultOn: true },
    { id: 'fuel', label: 'Fuel', color: css(FLOW.fuel), defaultOn: true },
    { id: 'oil', label: 'Oil', color: css(FLOW.oil), defaultOn: true },
    { id: 'bleed', label: 'Bleed air', color: css(FLOW.bleed), defaultOn: true },
    { id: 'spark', label: 'Electrical', color: css(FLOW.spark), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'quarter',
      label: 'Quarter cut',
      description: 'A quarter of the casings taken away along the whole engine, as on a museum exhibit. The rotor stays whole: compressor, shaft and turbine in one piece.',
      planes: [
        { normal: [1, 0, 0], offset: 0 },
        { normal: [0, 1, 0], offset: 0 },
      ],
      wedge: true,
      range: [-0.3, 0.3],
      camera: { position: [2.3, 1.15, 1.42], target: [0, -0.02, -0.02] },
    },
    {
      id: 'long',
      label: 'Long section',
      description: 'Cut in half along the shaft, rotor and all: the gas path from intake to nozzle in one picture, coloured by the temperature of the gas.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.3, 0.3],
      camera: { position: [2.9, 0.3, -0.1], target: [0, -0.02, -0.1] },
    },
    {
      id: 'compressor',
      label: 'Compressor stage',
      description: 'Cut across the compressor just ahead of the fourth row of rotor blades. Slide the plane to walk through the stages: rotor, stator, rotor, each row a little shorter than the last.',
      planes: [{ normal: [0, 0, 1], offset: 0.417 }],
      cutInternals: true,
      cutFixtures: true,
      range: [0.1, 0.66],
      camera: { position: [1.05, 0.5, 1.55], target: [0.04, 0, 0.32] },
    },
    {
      id: 'combustor',
      label: 'Combustion chamber',
      description: 'Everything behind the middle of the flame tube removed, looking forward: the ring of twelve burners and their flames, the air passing outside the flame tube, and the shaft in its tunnel.',
      planes: [{ normal: [0, 0, -1], offset: 0.15 }],
      cutInternals: true,
      cutFixtures: true,
      range: [0, 0.38],
      camera: { position: [-0.7, 0.42, -1.75], target: [0, 0, -0.1] },
    },
    {
      id: 'turbine',
      label: 'Turbine',
      description: 'Everything ahead of the turbine removed: the ring of nozzle guide vanes that aims the gas, and behind it the turbine blades it drives.',
      planes: [{ normal: [0, 0, 1], offset: -0.384 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.5, -0.2],
      camera: { position: [0.8, 0.45, 1.05], target: [0, 0, -0.45] },
    },
  ];
  readonly cameraHome = { position: [2.3, 0.95, 2.35] as [number, number, number], target: [0, -0.05, -0.12] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 900];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showThrust = true;
  showHud = true;

  private strobe = new Stroboscope(TAU, STROBE_LIMIT, strobeCurve);
  private gas: GasPath;
  private flows: TurbojetFlows;
  private panel: TurbojetHud;
  private hudTimer = 0;
  private scratch = new THREE.Vector3();
  private thrustLabel: CSS2DObject;
  private thrustText: HTMLElement;
  private bleedPos = 1;
  private cockPos = 0;
  private litLevel = 0;
  private surgeLevel = 0;
  private jetLevel = 0;
  private sparkLevel = [0, 0];
  private sparkSeen = [-1, -1];
  private lastTime = 0;

  static async create(ctx: BenchContext, sim: TurbojetSim): Promise<TurbojetView> {
    const kit = new MaterialKit(ctx.cutaway);
    const rig = await buildRig(ctx, kit, sim);
    return new TurbojetView(ctx, sim, kit, rig);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: TurbojetSim,
    private kit: MaterialKit,
    private rig: Rig,
  ) {
    this.root = rig.root;
    this.gas = new GasPath(ctx.cutaway);
    rig.root.add(this.gas.group);
    this.flows = new TurbojetFlows(ctx.flows, sim);

    this.thrustText = document.createElement('div');
    this.thrustText.className = 'thrust-label';
    this.thrustLabel = new CSS2DObject(this.thrustText);
    this.thrustLabel.center.set(0.5, 1);
    rig.thrust.group.add(this.thrustLabel);

    this.panel = new TurbojetHud(sim);
    this.hud = this.panel.element;
    this.options = [
      {
        id: 'strobe',
        label: 'Stroboscope',
        hint: 'Show the rotor turning slowly enough for the blades to be seen. Off: it turns at its true speed, which on a screen is a blur that seems to stand still or run backwards.',
        get: () => this.strobe.enabled,
        set: (on) => (this.strobe.enabled = on),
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
        hint: 'Show pressure and temperature at each station along the engine, with the compressor map folded away beneath.',
        get: () => this.showHud,
        set: (on) => {
          this.showHud = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'thrust',
        label: 'Thrust arrow',
        hint: 'Draw the thrust as an arrow at the nose.',
        get: () => this.showThrust,
        set: (on) => (this.showThrust = on),
      },
    ];
    this.strobe.angle = sim.theta % TAU;
    this.lastTime = sim.time;
    this.update({ dtReal: 0, timeScale: 1, paused: true, units: 'metric' });
  }

  statusText(): string {
    return this.strobe.statusText(this.sim.omega);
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

    // ── rotor ──
    const theta = this.strobe.advance(sim.theta % TAU, sim.omega, frame);
    rig.rotor.rotation.z = theta;
    rig.radialDrive.rotation.y = -theta;

    // ── valves and levers ──
    this.bleedPos = approach(this.bleedPos, sim.bleedOpen ? 1 : 0, dtLive, 0.07);
    rig.bleedCap.position.y = m.BLEED.y1 + m.BLEED.lift * this.bleedPos;
    this.cockPos = approach(this.cockPos, sim.inputs.hpCock > 0.5 ? 1 : 0, dt, 0.08);
    rig.hpLever.rotation.y = ((1 - this.cockPos) * Math.PI) / 2;
    rig.fcuLever.rotation.x = 0.45 - 0.9 * clamp01(sim.inputs.throttle);
    const fuelH = m.TANK_FUEL.fullHeight * clamp01(sim.tank / 600);
    rig.tankFuel.scale.y = Math.max(1e-4, fuelH);
    rig.tankFuel.visible = fuelH > 1e-3;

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
      sprite.scale.setScalar(0.04 + 0.05 * lvl);
      this.sparkLevel[i] = lvl * Math.exp(-dt / 0.09);
    }

    // ── gas ──
    this.litLevel = approach(this.litLevel, sim.lit ? 1 : 0, dtLive, 0.18);
    this.surgeLevel = approach(this.surgeLevel, sim.surgeTimer > 0 ? 1 : 0, dtLive, 0.04);
    const thrust = sim.outputs.thrust ?? 0;
    this.jetLevel = approach(this.jetLevel, sim.lit ? 0.05 + 0.3 * clamp01(thrust / 15000) : 0, dtLive, 0.3);
    const unburned = sim.lit ? 0 : clamp01(Math.max(sim.fuelFlow / 0.04, sim.pooled / 0.05));
    const ts = frame.paused ? 0 : frame.timeScale;
    const pace = ts >= 1 ? 1 : Math.max(0.05, Math.pow(ts, 0.55));
    this.gas.update({
      T2: sim.T2,
      T3: c.T3,
      T4: c.T4,
      T5: c.T5,
      T8: c.T8,
      P2: sim.P2,
      P3: c.P3,
      P5: c.P5,
      pAmb: sim.amb.p,
      lit: this.litLevel,
      mist: unburned,
      torch: clamp01(sim.torch),
      surge: Math.max(this.surgeLevel, clamp01(sim.surging) * 0.6),
      flow: (c.W2 / DESIGN.flow) * (1 - 2 * this.surgeLevel),
      jet: this.jetLevel,
      choked: c.choked && sim.lit,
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
    // the arrow goes with the nose: a cut that clears the front of the bench takes it away too
    const cut = this.ctx.cutaway;
    const cutAway = cut.cuts('fixture') && cut.isRemoved(t.group.getWorldPosition(this.scratch));
    const show = this.showThrust && Math.abs(thrust) > 40 && !cutAway;
    t.group.visible = show;
    this.thrustText.style.display = show ? '' : 'none';
    if (!show) return;
    const len = clamp((Math.abs(thrust) / 15000) * 0.3, 0.03, 0.4);
    t.shaft.scale.z = len;
    t.head.position.z = len;
    // a windmilling engine in flight is a brake: the arrow points aft
    t.group.rotation.y = thrust < 0 ? Math.PI : 0;
    if (thrust < 0) t.material.color.set(this.ctx.stage.lightness > 0.5 ? 0xa86400 : 0xfbb315);
    else t.material.color.copy(this.ctx.stage.ink);
    // the figure rides above the middle of the arrow, so that it stays in view when the tip does not
    this.thrustLabel.position.set(0, 0.05, len / 2);
    const text = `${thrust < 0 ? 'Drag' : 'Thrust'} ${formatValue(Math.abs(thrust), 'force', units)}`;
    if (this.thrustText.textContent !== text) this.thrustText.textContent = text;
  }
}
