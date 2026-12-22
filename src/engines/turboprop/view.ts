import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { meshAngle } from '../../core/geom';
import { MaterialKit } from '../../core/materials';
import { DEG, TAU, approach, clamp, clamp01 } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { formatValue } from '../../core/units';
import { polar } from '../shared/blading';
import { css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import { DESIGN, OMEGA_PROP } from './cycle';
import * as front from './model/front';
import * as lay from './model/layout';
import * as rear from './model/rear';
import type { TurbopropSim } from './sim';
import { FLOW_COLORS, TurbopropFlows } from './view/flows';
import { GasPath } from './view/gasPath';
import { TurbopropHud } from './view/hud';
import { type Rig, buildRig } from './view/rig';

const DEFAULT_FLOOR = -1.3;
/** Revolutions per second of the gas generator and the power turbine at 100 %. */
const NG_FULL = DESIGN.ngRpm / 60;
const NPT_FULL = DESIGN.ptRpm / 60;
const PROP_FULL = OMEGA_PROP / TAU;
/**
 * A rotor with forty blades in a row cannot be shown turning faster than half
 * a turn a second on a 60 Hz screen: beyond that the eye sees the blades stand
 * still or run backwards. So the turbines are shown slowly, a little faster
 * the faster they really go. The four-bladed propeller can be shown faster.
 */
const ROTOR_LIMIT = 0.12;
const rotorCurve = (full: number) => (revs: number) => ROTOR_LIMIT + 0.36 * Math.sqrt(clamp01((revs - ROTOR_LIMIT) / (full - ROTOR_LIMIT)));
const PROP_LIMIT = 0.9;
const propCurve = (revs: number) => PROP_LIMIT + 0.9 * Math.sqrt(clamp01((revs - PROP_LIMIT) / (PROP_FULL - PROP_LIMIT)));

const G1 = lay.GEARS.stage1;
const G2 = lay.GEARS.stage2;
/** turns of each gear for one turn of the propeller */
const RATIO2 = 1 + G2.ring / G2.sun;
const RATIO1 = RATIO2 * (1 + G1.ring / G1.sun);

export class TurbopropView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'air', label: 'Air', color: css(FLOW_COLORS.air), defaultOn: true },
    { id: 'gas', label: 'Combustion gas', color: css(FLOW_COLORS.exhaust), defaultOn: true },
    { id: 'fuel', label: 'Fuel', color: css(FLOW_COLORS.fuel), defaultOn: true },
    { id: 'oil', label: 'Oil', color: css(FLOW_COLORS.oil), defaultOn: true },
    { id: 'bleed', label: 'Bleed air', color: css(FLOW_COLORS.bleed), defaultOn: true },
    { id: 'spark', label: 'Electrical', color: css(FLOW_COLORS.spark), defaultOn: true },
    { id: 'wash', label: 'Propeller slipstream', color: css(FLOW_COLORS.wash), defaultOn: false },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'quarter',
      label: 'Quarter cut',
      description:
        'A quarter of the casings taken away along the whole engine. The air comes in through the screen at the back and runs forward; the gas runs back inside the flame tube, turns, and runs forward again through the two turbines to the stacks behind the gearbox. The rotors stay whole.',
      planes: [
        { normal: [1, 0, 0], offset: 0 },
        { normal: [0, 1, 0], offset: 0 },
      ],
      wedge: true,
      range: [-0.3, 0.3],
      camera: { position: [2.2, 1.25, 0.9], target: [0, -0.04, -0.18] },
    },
    {
      id: 'long',
      label: 'Long section',
      description:
        'Cut in half along the shafts, everything included: the whole gas path in one picture, coloured by temperature. Follow it from the screen at the back: forward through the compressor, forward outside the flame tube, back inside it, round the exit duct, forward through the compressor turbine and the power turbine, out to the stacks.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.3, 0.3],
      camera: { position: [2.1, 0.2, -0.18], target: [0, -0.02, -0.18] },
    },
    {
      id: 'stacks',
      label: 'Exhaust stacks',
      description: 'Cut level with the shafts and seen from above: the power turbine, the exhaust duct round its shaft housing, and the two stacks that turn the gas back along the nacelle. The gas leaves them sideways and a little aft, so it adds some thrust.',
      planes: [{ normal: [0, 1, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.25, 0.25],
      camera: { position: [0.25, 1.75, 0.35], target: [0, 0, 0.05] },
    },
    {
      id: 'combustor',
      label: 'Combustion section',
      description:
        'Everything ahead of the ITT probes removed, looking back into the engine: the ring of flame inside the flame tube, the compressed air in the case outside it and in the gap inside it, and in the middle the gas coming forward out of the compressor turbine. Slide the plane forward to the power turbine, or back to the compressor turbine and the exit duct.',
      planes: [{ normal: [0, 0, 1], offset: -0.09 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.28, 0.06],
      camera: { position: [0.55, 0.42, 1.05], target: [0, 0, -0.12] },
    },
    {
      id: 'compressor',
      label: 'Impeller',
      description: 'Everything behind the impeller removed, looking forward: its vanes and splitter vanes, which take the air in near the shaft and fling it outward, and the ring of diffuser vanes round them. Slide the plane back through the three axial stages.',
      planes: [{ normal: [0, 0, -1], offset: 0.302 }],
      cutInternals: true,
      cutFixtures: true,
      range: [0.2, 0.62],
      camera: { position: [-0.45, 0.32, -1.05], target: [0, 0, -0.32] },
    },
    {
      id: 'gearbox',
      label: 'Reduction gearbox',
      description:
        'The gearbox cut across at its second stage, seen from the front: the sun gear in the middle, three planets round it in the fixed ring gear, and the carrier that takes them round and turns the propeller. Slide the plane back to the first stage, which is smaller and turns four times as fast.',
      planes: [{ normal: [0, 0, 1], offset: 0.575 }],
      cutInternals: true,
      cutFixtures: true,
      range: [0.32, 0.72],
      camera: { position: [0.3, 0.3, 1.25], target: [0, 0, 0.5] },
    },
    {
      id: 'hub',
      label: 'Propeller hub',
      description:
        'A quarter of the spinner and the hub taken away: the servo piston that sets the blade angle, the spring that pushes the blades toward feather, and the beta ring behind the hub that moves with the blades. Pull the power lever back into beta and reverse, or the propeller lever into feather, and watch the piston travel.',
      planes: [
        { normal: [1, 0, 0], offset: 0 },
        { normal: [0, 1, 0], offset: 0 },
      ],
      wedge: true,
      cutInternals: true,
      cutFixtures: true,
      range: [-0.2, 0.2],
      camera: { position: [0.75, 0.55, 1.45], target: [0, 0, 0.86] },
    },
  ];
  readonly cameraHome = { position: [3.4, 1.35, 3.1] as [number, number, number], target: [0, -0.2, -0.05] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 1000];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showThrust = true;
  showHud = true;

  private ggStrobe = new Stroboscope(TAU, ROTOR_LIMIT, rotorCurve(NG_FULL));
  private ptStrobe = new Stroboscope(TAU, ROTOR_LIMIT, rotorCurve(NPT_FULL));
  private propStrobe = new Stroboscope(TAU, PROP_LIMIT, propCurve);
  private gas: GasPath;
  private flows: TurbopropFlows;
  private panel: TurbopropHud;
  private hudTimer = 0;
  private scratch = new THREE.Vector3();
  private thrustLabel: CSS2DObject;
  private thrustText: HTMLElement;
  private bleedPos = 1;
  private litLevel = 0;
  private surgeLevel = 0;
  private jetLevel = 0;
  private sparkLevel = [0, 0];
  private sparkSeen = [-1, -1];
  private lastTime = 0;

  static async create(ctx: BenchContext, sim: TurbopropSim): Promise<TurbopropView> {
    const kit = new MaterialKit(ctx.cutaway);
    const rig = await buildRig(ctx, kit, sim);
    return new TurbopropView(ctx, sim, kit, rig);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: TurbopropSim,
    private kit: MaterialKit,
    private rig: Rig,
  ) {
    this.root = rig.root;
    ctx.stage.setFloorHeight(rear.FLOOR_Y);
    this.gas = new GasPath(ctx.cutaway);
    rig.root.add(this.gas.group);
    this.flows = new TurbopropFlows(ctx.flows, sim);

    this.thrustText = document.createElement('div');
    this.thrustText.className = 'thrust-label';
    this.thrustLabel = new CSS2DObject(this.thrustText);
    this.thrustLabel.center.set(0.5, 1);
    rig.thrust.group.add(this.thrustLabel);

    this.panel = new TurbopropHud(sim);
    this.hud = this.panel.element;
    const strobes = [this.ggStrobe, this.ptStrobe, this.propStrobe];
    this.options = [
      {
        id: 'strobe',
        label: 'Stroboscope',
        hint: 'Show the gas generator, the power turbine and the propeller turning slowly enough for their blades to be seen, each at its own pace. Off: they turn at their true speeds, which on a screen is a blur that seems to stand still or run backwards.',
        get: () => this.ggStrobe.enabled,
        set: (on) => {
          for (const s of strobes) s.enabled = on;
        },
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
        label: 'Limits display',
        hint: 'Show torque, ITT and gas generator speed against their limits, the gas at each station, and the propeller panel folded away beneath.',
        get: () => this.showHud,
        set: (on) => {
          this.showHud = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'thrust',
        label: 'Thrust arrow',
        hint: 'Draw the thrust of the propeller and the stacks as an arrow at the spinner.',
        get: () => this.showThrust,
        set: (on) => (this.showThrust = on),
      },
    ];
    this.ggStrobe.angle = sim.thetaG % TAU;
    this.ptStrobe.angle = sim.thetaPT % TAU;
    this.propStrobe.angle = sim.thetaP % TAU;
    this.lastTime = sim.time;
    this.update({ dtReal: 0, timeScale: 1, paused: true, units: 'metric' });
  }

  statusText(): string {
    const s = this.sim;
    const parts: string[] = [];
    const say = (strobe: Stroboscope, omega: number, name: string) => {
      if (!strobe.strobing) return;
      const real = Math.abs(omega) * 9.5493;
      const shown = Math.abs(strobe.shownRevPerSec) * 60;
      parts.push(`${name} ${Math.round(real / 10) * 10} rpm shown at ${Math.round(shown)} rpm`);
    };
    say(this.ggStrobe, s.omegaG, 'gas generator');
    say(this.propStrobe, s.omegaP, 'propeller');
    return parts.length ? `Stroboscope: ${parts.join('; ')}` : '';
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
    if (sim.time < this.lastTime) this.sparkSeen = [-1, -1];
    this.lastTime = sim.time;

    // ── the two rotors and the gear train ──
    rig.ggRotor.rotation.z = this.ggStrobe.advance(sim.thetaG % TAU, sim.omegaG, frame);
    rig.ptRotor.rotation.z = this.ptStrobe.advance(sim.thetaPT % TAU, sim.omegaP * DESIGN.gear, frame);
    const th = this.propStrobe.advance(sim.thetaP % TAU, sim.omegaP, frame);
    rig.propRotor.rotation.z = th;
    const c1 = th * RATIO2;
    const s1 = th * RATIO1;
    rig.carrier1.rotation.z = c1;
    rig.sun2.rotation.z = c1;
    rig.sun1.rotation.z = s1;
    for (let i = 0; i < rig.planets1.length; i++) {
      const psi = c1 + (i / rig.planets1.length) * TAU;
      const p = rig.planets1[i];
      p.position.set(front.ORBIT.s1 * Math.cos(psi), front.ORBIT.s1 * Math.sin(psi), lay.RGB.stage1Z);
      p.rotation.z = meshAngle(s1, G1.sun, G1.planet, psi);
    }
    for (let i = 0; i < rig.planets2.length; i++) {
      const psi = th + (i / rig.planets2.length) * TAU;
      const p = rig.planets2[i];
      p.position.set(front.ORBIT.s2 * Math.cos(psi), front.ORBIT.s2 * Math.sin(psi), lay.RGB.stage2Z);
      p.rotation.z = meshAngle(c1, G2.sun, G2.planet, psi);
    }

    // ── propeller: blade angle, servo piston, beta ring, and the blur of the blades ──
    const pitch = sim.pitch;
    for (const b of rig.blades) b.rotation.y = pitch * DEG;
    const servo = front.servoFraction(pitch);
    const piston = front.SERVO_REST + front.SERVO_TRAVEL * servo;
    rig.servoPiston.position.z = piston;
    rig.servoSpring.position.z = piston + 0.006;
    rig.servoSpring.scale.z = Math.max(0.005, front.SERVO.z1 - 0.004 - piston - 0.006);
    rig.betaRing.position.z = front.BETA_RING.z - front.BETA_RING.travel * servo;
    const trueRevs = (Math.abs(sim.omegaP) / TAU) * (frame.paused ? 0 : frame.timeScale);
    const disc = rig.propDisc.material as THREE.MeshBasicMaterial;
    disc.opacity = 0.12 * clamp01((trueRevs - 4) / 20);
    rig.propDisc.visible = trueRevs > 4;
    // a pale blur against a dark backdrop, a dark one against a pale backdrop
    disc.color.copy(this.ctx.stage.ink);

    // ── valves and levers ──
    this.bleedPos = approach(this.bleedPos, sim.bleedOpen ? 1 : 0, dtLive, 0.07);
    rig.bleedCap.position.copy(polar(rear.BLEED.r1 + rear.BLEED.lift * this.bleedPos, rear.BLEED.angle, rear.BLEED.z));
    rig.fcuArm.rotation.x = 0.55 - 0.8 * clamp((sim.inputs.power + 1) / 2, 0, 1);
    rig.cutoffArm.rotation.x = 0.5 - 0.5 * clamp(sim.inputs.condition, 0, 2);
    rig.governorLever.rotation.x = 0.6 - 1.0 * clamp01(sim.inputs.propLever);
    const fuelH = rear.TANK_FUEL.fullHeight * clamp01(sim.tank / 380);
    rig.tankFuel.scale.y = Math.max(1e-4, fuelH);
    rig.tankFuel.visible = fuelH > 1e-3;

    // ── igniters: a heavy spark several times a second, the two plugs in turn ──
    for (let i = 0; i < 2; i++) {
      const beat = sim.igniting ? Math.floor(sim.time * 3 + i * 0.5) : -1;
      if (beat !== this.sparkSeen[i]) {
        if (beat >= 0 && this.sparkSeen[i] >= 0) this.sparkLevel[i] = clamp01(0.4 + sim.busVolts / 26);
        this.sparkSeen[i] = beat;
      }
      const lvl = this.sparkLevel[i];
      const sprite = rig.sparks[i];
      sprite.visible = lvl > 0.03;
      (sprite.material as THREE.SpriteMaterial).opacity = lvl;
      sprite.scale.setScalar(0.035 + 0.045 * lvl);
      this.sparkLevel[i] = lvl * Math.exp(-dt / 0.09);
    }

    // ── gas ──
    this.litLevel = approach(this.litLevel, sim.lit ? 1 : 0, dtLive, 0.18);
    this.surgeLevel = approach(this.surgeLevel, sim.surgeTimer > 0 ? 1 : 0, dtLive, 0.04);
    this.jetLevel = approach(this.jetLevel, sim.lit ? 0.05 + 0.25 * clamp01(c.W4 / DESIGN.flow) : 0, dtLive, 0.3);
    const unburned = sim.lit ? 0 : clamp01(Math.max(sim.fuelFlow / 0.012, sim.pooled / 0.03));
    const ts = frame.paused ? 0 : frame.timeScale;
    const pace = ts >= 1 ? 1 : Math.max(0.05, Math.pow(ts, 0.55));
    this.gas.update({
      T2: sim.T2,
      T3: c.T3,
      T4: c.T4,
      T45: c.T45,
      T5: c.T5,
      T8: c.T8,
      P2: sim.P2,
      P3: c.P3,
      P45: c.P45,
      P5: c.P5,
      lit: this.litLevel,
      mist: unburned,
      torch: clamp01(sim.torch),
      surge: Math.max(this.surgeLevel, clamp01(sim.surging) * 0.6),
      flow: (c.W2 / DESIGN.flow) * (1 - 2 * this.surgeLevel),
      jet: this.jetLevel,
      dt: dtLive * pace,
    });

    this.updateThrust(frame.units, sim.outputs.thrust ?? 0);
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
    (this.rig.propDisc.material as THREE.MeshBasicMaterial).map?.dispose();
    (this.rig.propDisc.material as THREE.Material).dispose();
    this.thrustText.remove();
    this.hud.remove();
    this.ctx.stage.setFloorHeight(DEFAULT_FLOOR);
  }

  private updateThrust(units: UnitSystem, thrust: number): void {
    const t = this.rig.thrust;
    // the arrow goes with the spinner: a cut that clears the front of the bench takes it away too
    const cut = this.ctx.cutaway;
    const cutAway = cut.cuts('fixture') && cut.isRemoved(t.group.getWorldPosition(this.scratch));
    const show = this.showThrust && Math.abs(thrust) > 60 && !cutAway;
    t.group.visible = show;
    this.thrustText.style.display = show ? '' : 'none';
    if (!show) return;
    const len = clamp((Math.abs(thrust) / 18000) * 0.6, 0.04, 0.7);
    t.shaft.scale.z = len;
    t.head.position.z = len;
    // reverse thrust, or a windmilling propeller in flight, pushes back: the arrow points aft
    t.group.rotation.y = thrust < 0 ? Math.PI : 0;
    if (thrust < 0) t.material.color.set(this.ctx.stage.lightness > 0.5 ? 0xa86400 : 0xfbb315);
    else t.material.color.copy(this.ctx.stage.ink);
    // the figure rides above the middle of the arrow, so that it stays in view when the tip does not
    this.thrustLabel.position.set(0, 0.06, len / 2);
    const word = thrust >= 0 ? 'Thrust' : this.sim.outputs.reverse > 0.5 ? 'Reverse thrust' : 'Drag';
    const text = `${word} ${formatValue(Math.abs(thrust), 'force', units)}`;
    if (this.thrustText.textContent !== text) this.thrustText.textContent = text;
  }
}
