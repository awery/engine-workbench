import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { v3 } from '../../core/geom';
import { MaterialKit } from '../../core/materials';
import { TAU, approach, clamp, clamp01 } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { formatValue } from '../../core/units';
import { FLOW, css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import { DESIGN, SIZING, flameTemp, temperatureRatio } from './cycle';
import { DEFLECTOR_Y, GG, R_EXIT, R_EXT, R_THROAT, SCALE, Y, Y_EXIT, Y_EXT_EXIT } from './model/layout';
import { CHILL_OUT } from './model/plumbing';
import type { RocketSim } from './sim';
import { INERT_COLOR, OXYGEN_COLOR, RocketFlows } from './view/flows';
import { RocketHud } from './view/hud';
import { Fire, Puffs } from './view/plume';
import { type Rig, buildRig } from './view/rig';

/** Where the bench's floor is for the other engines. */
const DEFAULT_FLOOR = -1.3;
const S = SCALE;
/** a length of the installation, as the bench sees it */
const d = (metres: number) => +(metres * S).toFixed(4);
const FROST = new THREE.Color(0xeef3f8);
const OPEN = new THREE.Color(0x2fbf5a);

export class RocketView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'oxygen', label: 'Liquid oxygen', color: css(OXYGEN_COLOR), defaultOn: true },
    { id: 'fuel', label: 'Kerosene', color: css(FLOW.fuel), defaultOn: true },
    { id: 'gas', label: 'Hot gas', color: css(FLOW.exhaust), defaultOn: true },
    { id: 'inert', label: 'Helium and nitrogen', color: css(INERT_COLOR), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'section',
      label: 'Section',
      description:
        'Cut in half through the chamber and the turbopump. On the left the thrust chamber: oxygen dome, injector plate with its baffles, the chamber narrowing to the throat and opening into the bell, its copper wall lined with cooling channels. On the right the turbopump on one shaft: inducer and oxygen impeller on top, fuel impeller, the bearing, then the turbine disc with the gas generator firing into its manifold. Slide the plane to walk through.',
      planes: [{ normal: [0, 0, 1], offset: 0 }],
      cutInternals: true,
      range: [d(-0.7), d(0.7)],
      camera: { position: [0.32, -0.12, 1.75], target: [0.2, -0.3, 0] },
    },
    {
      id: 'quarter',
      label: 'Quarter cut',
      description:
        'A quarter of the thrust chamber sawn out, everything else whole. The section shows the wall in three layers: the copper liner the flame touches, the ring of channels the kerosene runs up through, and the steel jacket that holds the pressure. The fuel comes in at the manifold near the exit and leaves at the top for the injector.',
      planes: [
        { normal: [0, 0, 1], offset: 0 },
        { normal: [-1, 0, 0], offset: 0 },
      ],
      wedge: true,
      range: [d(-0.5), d(0.5)],
      camera: { position: [-1.05, 0.05, 1.25], target: [0.02, -0.33, 0] },
    },
    {
      id: 'injector',
      label: 'Injector face',
      description:
        'Everything below the plane taken away, looking up into the chamber at the injector: rings of holes for the oxygen and the fuel, split by the baffles that stop the flame from settling into a ring of sound. Round it, the cooling channels in section. Slide the plane down through the throat and the bell.',
      planes: [{ normal: [0, -1, 0], offset: d(-(Y.injector - 0.12)) }],
      cutInternals: true,
      range: [d(-Y.injector + 0.01), d(-Y_EXT_EXIT)],
      camera: { position: [0.5, -1.15, 0.62], target: [0.02, -0.12, 0] },
    },
    {
      id: 'turbopump',
      label: 'Turbopump',
      description:
        'The turbopump and the gas generator cut through the shaft, close up. Liquid oxygen comes straight down into the inducer, the oxygen impeller throws it out into its volute, the fuel impeller below does the same with the kerosene. Under the bearing, the gas generator burns a little of both, rich, and its gas goes round the manifold, through the nozzles and the turbine blades, and down the exhaust duct.',
      planes: [{ normal: [0, 0, 1], offset: 0 }],
      cutInternals: true,
      range: [d(-0.3), d(0.3)],
      camera: { position: [0.42, 0.02, 0.78], target: [0.3, -0.03, 0] },
    },
  ];
  readonly cameraHome = { position: [1.75, 0.1, 3.15] as [number, number, number], target: [0.1, -0.62, 0] as [number, number, number] };
  // the scale starts at freezing like the other engines': the liquid-oxygen side is colder than it reaches and shows in its darkest blue
  readonly thermalRange: [number, number] = [0, 1000];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showThrust = true;
  showHud = true;
  showPlume = true;

  private strobe = new Stroboscope(TAU, 1.6);
  private flows: RocketFlows;
  private panel: RocketHud;
  private fire: Fire;
  private vapour: Puffs;
  private fog: Puffs;
  private flames: Puffs;
  private smoke: Puffs;
  private cloud: Puffs;
  private splash: Puffs;
  private hudTimer = 0;
  private time = 0;
  private litShown = 0;
  private ggShown = 0;
  private thermalOn = false;
  private thrustLabel: CSS2DObject;
  private thrustText: HTMLElement;
  private scratch = new THREE.Vector3();
  private eye = new THREE.Vector3();
  private lean = new THREE.Vector2();
  private rnd = 1;

  static async create(ctx: BenchContext, sim: RocketSim): Promise<RocketView> {
    const kit = new MaterialKit(ctx.cutaway);
    const rig = await buildRig(ctx, kit, sim);
    return new RocketView(ctx, sim, kit, rig);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: RocketSim,
    private kit: MaterialKit,
    private rig: Rig,
  ) {
    this.root = rig.root;
    ctx.stage.setFloorHeight(Y.floor * S);
    this.flows = new RocketFlows(ctx.flows, sim);

    // the fire: the plume hangs from the nozzle exit; the gas inside the chamber is part of the engine
    this.fire = new Fire(ctx.cutaway, rig.contour, (exitY) => exitY - DEFLECTOR_Y, v3(GG.duct.x, GG.duct.bottom, 0));
    rig.model.add(this.fire.group);
    rig.engine.add(this.fire.chamberGas, this.fire.ggGas);

    const rand = () => this.random();
    // oxygen boiling off at the chill-down bleed: a white cloud that sinks, being colder than the air
    this.vapour = new Puffs(70, 0xf2f6fa, false, (o) => {
      o.pos.copy(CHILL_OUT).add(v3(0, -0.05, 0));
      o.vel.set((rand() - 0.5) * 0.3, -0.35 - 0.3 * rand(), 0.25 + 0.3 * rand());
      o.size = 0.25 + 0.2 * rand();
      o.life = 2.5 + 1.5 * rand();
    });
    // oxygen poured through an unlit chamber: fog falling from the nozzle
    this.fog = new Puffs(90, 0xe8eef5, false, (o) => {
      const exit = this.exitY();
      const a = rand() * TAU;
      const r = this.exitR() * 0.7 * Math.sqrt(rand());
      o.pos.set(r * Math.cos(a), exit - 0.1, r * Math.sin(a));
      o.vel.set((rand() - 0.5) * 0.6, -1.2 - 1.2 * rand(), (rand() - 0.5) * 0.6);
      o.size = 0.6 + 0.5 * rand();
      o.life = 2 + rand();
    });
    // flames round the engine when something has burned through or is on fire
    this.flames = new Puffs(80, 0xff8a2a, true, (o) => {
      const at = this.sim.burnThrough ? Y.throat : -0.2 - 0.6 * rand();
      const a = rand() * TAU;
      const r = this.sim.burnThrough ? R_THROAT + 0.05 : 0.25 + 0.3 * rand();
      o.pos.set(r * Math.cos(a), at, r * Math.sin(a));
      o.vel.set(Math.cos(a) * (this.sim.burnThrough ? 3 : 0.3), 0.6 + 0.8 * rand(), Math.sin(a) * (this.sim.burnThrough ? 3 : 0.3));
      o.size = 0.25 + 0.3 * rand();
      o.life = 0.5 + 0.6 * rand();
    });
    this.smoke = new Puffs(80, 0x2b2826, false, (o) => {
      const a = rand() * TAU;
      o.pos.set(0.4 * Math.cos(a), -0.4 - 0.4 * rand(), 0.4 * Math.sin(a));
      o.vel.set((rand() - 0.5) * 0.3, 0.8 + 0.6 * rand(), (rand() - 0.5) * 0.3);
      o.size = 0.6 + 0.5 * rand();
      o.life = 3 + 2 * rand();
    });
    // what comes off the flame deflector at sea level: the exhaust turned away behind the stand, cooled into rolling smoke
    this.cloud = new Puffs(140, 0x5e5953, false, (o) => {
      o.pos.set((rand() - 0.5) * 2.4, DEFLECTOR_Y + 0.3 + rand() * 0.5, -2.2 - rand() * 0.6);
      o.vel.set((rand() - 0.5) * 2, 0.4 + 0.8 * rand(), -4 - 3 * rand());
      o.size = 0.9 + 0.8 * rand();
      o.life = 2 + 1.2 * rand();
    });
    // at sea level the jet strikes the deflector and is turned away along it, still burning
    this.splash = new Puffs(90, 0xff9a3c, true, (o) => {
      o.pos.set((rand() - 0.5) * 0.9, DEFLECTOR_Y + 0.15 + 0.2 * rand(), -0.2 - 0.4 * rand());
      o.vel.set((rand() - 0.5) * 2.5, 0.3 * rand(), -6 - 4 * rand());
      o.size = 0.6 + 0.5 * rand();
      o.life = 0.3 + 0.25 * rand();
    });
    for (const p of this.puffs()) rig.model.add(p.group);

    this.thrustText = document.createElement('div');
    this.thrustText.className = 'thrust-label';
    this.thrustLabel = new CSS2DObject(this.thrustText);
    this.thrustLabel.center.set(0, 0.5);
    rig.thrust.group.add(this.thrustLabel);

    this.panel = new RocketHud(sim);
    this.hud = this.panel.element;
    this.options = [
      {
        id: 'strobe',
        label: 'Stroboscope',
        hint: 'Show the turbopump turning slowly enough to see. It runs at thirty thousand turns a minute, five hundred a second.',
        get: () => this.strobe.enabled,
        set: (on) => (this.strobe.enabled = on),
      },
      {
        id: 'plume',
        label: 'Exhaust plume',
        hint: 'Draw the flame leaving the nozzle. Switch it off to look at the nozzle itself while the engine runs.',
        get: () => this.showPlume,
        set: (on) => (this.showPlume = on),
      },
      {
        id: 'cycle',
        label: 'Propellant and nozzle display',
        hint: 'Show pressure and temperature from the run tanks to the nozzle exit, and the pressure along the nozzle wall against the air outside.',
        get: () => this.showHud,
        set: (on) => {
          this.showHud = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'thrust',
        label: 'Thrust arrow',
        hint: 'Draw the push of the engine on the stand, where it acts: at the gimbal, up into the thrust beam.',
        get: () => this.showThrust,
        set: (on) => (this.showThrust = on),
      },
    ];
    this.strobe.angle = sim.theta;
    this.update({ dtReal: 0, timeScale: 1, paused: true, units: 'metric' });
  }

  statusText(): string {
    return this.strobe.statusText(this.sim.omega);
  }

  setThermalView(on: boolean): void {
    this.thermalOn = on;
    this.rig.kit.setThermalView(on);
  }

  private random(): number {
    // xorshift: the puffs need not be reproducible, only cheap
    let x = this.rnd;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rnd = x >>> 0 || 1;
    return this.rnd / 4294967296;
  }

  private exitY(): number {
    return this.sim.extension ? Y_EXT_EXIT : Y_EXIT;
  }
  private puffs(): Puffs[] {
    return [this.vapour, this.fog, this.flames, this.smoke, this.cloud, this.splash];
  }

  private exitR(): number {
    return this.sim.extension ? R_EXT : R_EXIT;
  }

  update(frame: FrameInfo): void {
    const sim = this.sim;
    const rig = this.rig;
    const dt = frame.dtReal;
    const live = frame.paused ? 0 : 1;
    const ts = frame.paused ? 0 : frame.timeScale;
    const dtSim = dt * ts;
    const pace = ts >= 1 ? 1 : Math.max(0.05, Math.pow(ts, 0.55));
    this.time += dtSim;

    // ── the turbopump's rotor ──
    rig.rotor.rotation.y = this.strobe.advance(sim.theta, sim.omega, frame);

    // ── the engine shakes with its vibration, and a separated nozzle wags ──
    const shake = live * (0.0008 * Math.min(30, sim.vibration) + 0.004 * sim.instability);
    rig.engine.position.set((this.random() - 0.5) * shake, (this.random() - 0.5) * shake * 0.5, (this.random() - 0.5) * shake);
    const wag = live * Math.min(0.012, sim.sideLoad / 4e6);
    rig.engine.rotation.set(wag * Math.sin(sim.sideAngle), 0, wag * Math.cos(sim.sideAngle));

    // ── the vacuum extension, valves, cartridges and frost ──
    for (const e of rig.extension) e.visible = sim.extension;
    if (!this.thermalOn) {
      const act = rig.actuators;
      const glow = (m: THREE.MeshPhysicalMaterial, v: number) => {
        m.emissive.copy(OPEN).multiplyScalar(clamp01(v) * 0.9);
        m.emissiveIntensity = 1;
      };
      glow(act.mov, sim.vMov);
      glow(act.mfv, sim.vMfv);
      glow(act.gglox, sim.vGGo);
      glow(act.ggfuel, sim.vGGf);
      glow(act.chill, sim.vChill);
      glow(act.spin, sim.vSpin);
      rig.cartridges.main.color.set(sim.cartridgeMain ? 0xe0b12a : 0x3a3835);
      rig.cartridges.gg.color.set(sim.cartridgeGG ? 0xe0b12a : 0x3a3835);
      // below about minus forty the moisture of the air freezes on the metal; deep cold makes it thick
      for (const f of rig.frost) {
        const t = f.temp(sim);
        f.mat.color.copy(f.mat.userData.baseColor as THREE.Color).lerp(FROST, clamp01((-40 - t) / 110) * 0.85);
      }
    }

    // ── the fire ──
    this.litShown = approach(this.litShown, sim.lit ? 1 : 0, dt, sim.lit ? 0.08 : 0.25);
    this.ggShown = approach(this.ggShown, sim.ggLit ? 1 : 0, dt, 0.1);
    const [mo, , mgo, mgf] = sim.m;
    const nz = sim.nozzle;
    const exitY = this.exitY();
    const exitR = this.exitR();
    const flowing = sim.lit && sim.pc > sim.pa * 1.3;
    const Tc = flameTemp(sim.mr || DESIGN.mr);
    const air = sim.pa / 101325;
    // the jet leaves where the flow leaves the wall: at the exit, or further up a separated bell
    const jetR = flowing ? Math.min(exitR, R_THROAT * Math.sqrt(nz.epsFlow)) : exitR;
    const power = flowing ? clamp01(sim.thrust / 9e5) * this.litShown : 0;
    const lox = !sim.lit && sim.fillO >= 1 && mo > 1;
    this.lean.set(Math.cos(sim.sideAngle), Math.sin(sim.sideAngle)).multiplyScalar(Math.min(0.08, sim.sideLoad / 2e6));
    // kerosene burned rich leaves soot; the richer, the more
    const soot = clamp01(0.35 + (2.6 - (sim.mr || 2.4)) * 0.9 + (sim.mainstage ? 0 : 0.25));
    const flicker = 1 + 0.35 * sim.chug * Math.sin(this.time * TAU * 9) + 0.6 * sim.instability * Math.sin(this.time * TAU * 31) + Math.min(1.2, sim.spike / 30e5);
    const wg = mgo + mgf;
    this.eye.copy(this.ctx.stage.camera.position);
    rig.model.worldToLocal(this.eye);
    this.fire.update({
      eye: this.eye,
      time: this.time,
      exitY,
      exitR,
      jetR,
      pRatio: sim.pa > 1 ? nz.pe / sim.pa : 1e4,
      exitMach: Math.max(1, nz.me),
      exitT: Tc * temperatureRatio(Math.max(1, nz.me)),
      power: this.showPlume ? power : 0,
      soot,
      air,
      green: this.showPlume ? clamp01(sim.greenExit * 1.5) : 0,
      mist: this.showPlume && lox ? clamp01(mo / 60) * Math.min(1, air * 3) : 0,
      lean: this.lean,
      flicker,
      chamberT: Tc,
      lit: this.litShown,
      chamberMist: lox ? clamp01(mo / 40) : 0,
      chamberGreen: clamp01(sim.green * 1.5),
      ggFlow: this.showPlume ? clamp01(wg / SIZING.wgg) * (sim.ggLit ? 1 : 0.4) + (sim.wSpin > 0.05 && !sim.ggLit ? 0.15 : 0) : 0,
      ggHot: this.ggShown,
      ggGreen: clamp01(sim.greenGG * 1.5),
      ggT: sim.Tgg,
      ggLit: this.ggShown,
    });

    // the puffs move in true time, slowed with the clock
    const dtp = dt * live * pace;
    this.vapour.update(dtp, sim.wChill > 0.2 ? 14 + 20 * clamp01(sim.wChill / 8) : 0, clamp01(0.2 + sim.wChill / 6) * (sim.Tpump < 150 ? 0.6 : 1));
    this.fog.update(dtp, lox && this.showPlume ? 12 + 30 * clamp01(mo / 80) : 0, 0.55 * Math.min(1, air * 2));
    this.flames.update(dtp, sim.fire > 0.05 ? 40 * sim.fire : 0, Math.min(1, sim.fire));
    this.smoke.update(dtp, sim.fire > 0.05 || sim.wrecked ? 10 : 0, 0.5);
    const struck = this.showPlume && power > 0.05 && air > 0.3 ? power * Math.min(1, air) : 0;
    this.cloud.update(dtp, 40 * struck, 0.3 * Math.min(1, air));
    this.splash.update(dtp, 150 * struck, 0.45 * struck);

    this.updateThrust(frame.units);
    rig.kit.updateThermal(this.thermalRange);
    this.flows.update({ pace: live * pace });

    this.hudTimer -= dt;
    if (this.showHud && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.panel.update(frame.units);
    }
  }

  dispose(): void {
    this.ctx.stage.setFloorHeight(DEFAULT_FLOOR);
    this.kit.dispose();
    this.fire.dispose();
    for (const p of this.puffs()) p.dispose();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.thrustText.remove();
    this.hud.remove();
  }

  /** The push of the engine on the stand, drawn where it acts, with the specific impulse it is getting. */
  private updateThrust(units: UnitSystem): void {
    const sim = this.sim;
    const t = this.rig.thrust;
    const thrust = sim.thrust;
    const cut = this.ctx.cutaway;
    const cutAway = cut.cuts('fixture') && cut.isRemoved(t.group.getWorldPosition(this.scratch));
    const show = this.showThrust && thrust > 5e3 && !cutAway;
    t.group.visible = show;
    this.thrustText.style.display = show ? '' : 'none';
    if (!show) return;
    const len = clamp((thrust / 1e6) * 0.55, 0.04, 0.65);
    t.shaft.scale.z = len;
    t.head.position.z = len;
    t.material.color.copy(this.ctx.stage.ink);
    this.thrustLabel.position.set(0.03, 0, len * 0.6);
    const force = units === 'metric' ? `${(thrust / 1e3).toFixed(0)} kN` : formatValue(thrust, 'force', units);
    const text = `Thrust ${force} · Isp ${sim.isp.toFixed(0)} s`;
    if (this.thrustText.textContent !== text) this.thrustText.textContent = text;
  }
}

