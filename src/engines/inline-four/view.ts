import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { meshAngle } from '../../core/geom';
import { MaterialKit } from '../../core/materials';
import { DEG, TAU, approach, clamp, clamp01 } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { formatValue } from '../../core/units';
import { type GasShared, burnedGasColor, makeGasShared } from '../shared/cylinderGas';
import { FLOW, css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import * as anc from './model/ancillaries';
import * as blk from './model/block';
import * as ind from './model/induction';
import * as lay from './model/layout';
import * as mov from './model/moving';
import * as std from './model/stand';
import * as tur from './model/turbo';
import { CRANK_R, CYL_Z, DECK, INTAKE, N_CYL, ROD, cycleAngleDeg, pistonTravel, valveLift } from './params';
import { BINS, OIL_CAPACITY, type InlineFourSim } from './sim';
import { InlineFourFlows } from './view/flows';
import { InlineFourHud } from './view/hud';
import { type Rig, buildRig, viewHeat } from './view/rig';

const FOUR_PI = 4 * Math.PI;
const AIR = new THREE.Color(0x3b8fe8);
const FUEL = new THREE.Color(FLOW.fuel);
const COOLING_AIR = 0x9fd0ff;
/** Where the bench's floor is for the other engines. */
const DEFAULT_FLOOR = -1.3;
const TANK_LITRES = 55;
/** top of the dynamometer's torque arm */
const ARM_TOP = 0.02;
/** Turbocharger speeds are far beyond what the eye can follow: shown at up to this many turns a second. */
const TURBO_SHOWN = 3.2;

/** Signed shortest difference on a circle of the given size. */
function wrapSigned(d: number, period: number): number {
  d %= period;
  if (d > period / 2) d -= period;
  else if (d < -period / 2) d += period;
  return d;
}

export class InlineFourView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'air', label: 'Induction air', color: css(FLOW.air), defaultOn: true },
    { id: 'fuel', label: 'Fuel', color: css(FLOW.fuel), defaultOn: true },
    { id: 'exhaust', label: 'Exhaust gas', color: css(FLOW.exhaust), defaultOn: true },
    { id: 'oil', label: 'Oil', color: css(FLOW.oil), defaultOn: true },
    { id: 'coolant', label: 'Coolant', color: css(FLOW.coolant), defaultOn: true },
    { id: 'cooling', label: 'Cooling air', color: css(COOLING_AIR), defaultOn: true },
    { id: 'spark', label: 'Electrical', color: css(FLOW.spark), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'quarter',
      label: 'Quarter cut',
      description:
        'The front corner on the intake side sawn out, as on a museum exhibit. One face is a section along the middle of the engine, through all four bores; the other crosses cylinder 2 through one pair of its valves: the intake valve on the right, the exhaust valve on the left, each under its own camshaft, with the injector between the intake ports.',
      planes: [
        { normal: [0, 0, 1], offset: CYL_Z[1] + INTAKE.z },
        { normal: [1, 0, 0], offset: 0 },
      ],
      wedge: true,
      cutFixtures: true,
      range: [-0.22, 0.3],
      camera: { position: [1.08, 0.86, 1.22], target: [0.02, 0.12, -0.04] },
    },
    {
      id: 'cross',
      label: 'Cross section',
      description:
        'Cut across the engine through the valves of cylinder 1, seen from the front: the piston on its rod and crank pin, the two camshafts pressing straight down on their tappets, the intake port fed by the manifold on the right and the exhaust port leading on the left to the turbocharger. Slide the plane back to walk through the engine.',
      planes: [{ normal: [0, 0, 1], offset: CYL_Z[0] + INTAKE.z }],
      cutFixtures: true,
      range: [-0.22, 0.3],
      camera: { position: [0.1, 0.32, 1.12], target: [0, 0.15, 0.1] },
    },
    {
      id: 'long',
      label: 'Long section',
      description:
        'Cut in half along the crankshaft, moving parts and all: the four pistons, two up and two down, the five main bearings, the chain to the camshafts, the oil in the sump, and behind the flywheel the clutch, the shaft and the dynamometer.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.1, 0.25],
      camera: { position: [1.62, 0.4, 0.2], target: [0, 0.06, -0.18] },
    },
    {
      id: 'turbo',
      label: 'Turbocharger',
      description:
        'The turbocharger cut open along its shaft, from the exhaust side: the turbine wheel in its spiral housing at the back, the wastegate flap beside it, the shaft in its bearings, and the compressor wheel in front drawing air from the hose above.',
      planes: [{ normal: [-1, 0, 0], offset: -ind.TURBO.x }],
      cutFixtures: true,
      range: [0.05, 0.4],
      camera: { position: [-0.98, 0.5, 0.58], target: [ind.TURBO.x + 0.02, ind.TURBO.y, 0.0] },
    },
    {
      id: 'timing',
      label: 'Timing drive',
      description: 'The timing cover, pulleys and belt removed: the chain that turns both camshafts at half the speed of the crankshaft, and the phaser on the intake camshaft that can turn it ahead of its sprocket.',
      planes: [{ normal: [0, 0, 1], offset: mov.CHAIN.z + 0.006 }],
      cutFixtures: true,
      range: [0.1, 0.3],
      camera: { position: [-0.18, 0.32, 0.92], target: [0, 0.18, 0.2] },
    },
  ];
  readonly cameraHome = { position: [1.5, 0.95, 1.85] as [number, number, number], target: [-0.1, 0.0, -0.08] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 900];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showForce = true;
  showHud = true;

  private strobe = new Stroboscope(FOUR_PI);
  private flows: InlineFourFlows;
  private panel: InlineFourHud;
  private hudTimer = 0;
  private bins = new Array<number>(N_CYL).fill(0);
  private prevBins = new Array<number>(N_CYL).fill(-1);
  private sparkLevel = new Array<number>(N_CYL).fill(0);
  private knockLevel = new Array<number>(N_CYL).fill(0);
  private injectLevel = new Array<number>(N_CYL).fill(0);
  private lastTheta = 0;
  private lastTime = 0;
  private pumpAngle = 0;
  private altAngle = 0;
  private fanAngle = 0;
  private turboAngle = 0;
  private pinionPos = 0;
  private release = 0;
  private forceLabel: CSS2DObject;
  private forceText: HTMLElement;
  private scratch = new THREE.Vector3();
  private linkMatrix = new THREE.Matrix4();
  private linkPoint = { x: 0, y: 0, a: 0 };

  static async create(ctx: BenchContext, sim: InlineFourSim): Promise<InlineFourView> {
    const kit = new MaterialKit(ctx.cutaway);
    const shared = makeGasShared();
    const rig = await buildRig(ctx, kit, sim, shared);
    return new InlineFourView(ctx, sim, kit, rig, shared);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: InlineFourSim,
    private kit: MaterialKit,
    private rig: Rig,
    private gasShared: GasShared,
  ) {
    this.root = rig.root;
    // this engine stands on a low test bed, not on the tall stand the bench's floor is set for
    ctx.stage.setFloorHeight(std.FLOOR_Y);
    this.flows = new InlineFourFlows(ctx.flows, sim);

    this.forceText = document.createElement('div');
    this.forceText.className = 'thrust-label';
    this.forceLabel = new CSS2DObject(this.forceText);
    this.forceLabel.center.set(0.5, 1);
    rig.force.group.add(this.forceLabel);

    this.panel = new InlineFourHud(sim);
    this.hud = this.panel.element;
    this.options = [
      {
        id: 'strobe',
        label: 'Stroboscope',
        hint: 'At speed, show the motion slowed down so the strokes can be followed. Off: the parts move at their true speed.',
        get: () => this.strobe.enabled,
        set: (on) => (this.strobe.enabled = on),
      },
      {
        id: 'cycle',
        label: 'Turbocharger display',
        hint: 'Show the stroke of each cylinder in firing order, the compressor map with the operating point moving across it, the control unit’s maps and the exhaust pulses arriving at the turbine.',
        get: () => this.showHud,
        set: (on) => {
          this.showHud = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'force',
        label: 'Torque arrow',
        hint: "Draw the force on the dynamometer's torque arm as an arrow, with the torque and power it stands for.",
        get: () => this.showForce,
        set: (on) => (this.showForce = on),
      },
    ];
    this.strobe.angle = sim.theta;
    this.lastTheta = sim.theta;
    this.lastTime = sim.time;
    viewHeat.dyno = 0;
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
    const dt = frame.dtReal;
    const live = frame.paused ? 0 : 1;
    const dtLive = dt * live;
    const ts = frame.paused ? 0 : frame.timeScale;
    const pace = ts >= 1 ? 1 : Math.max(0.05, Math.pow(ts, 0.55));
    // a reset puts the clock back: start the displays afresh
    if (sim.time < this.lastTime) {
      this.prevBins.fill(-1);
      this.injectLevel.fill(0);
      viewHeat.dyno = 0;
    }
    this.lastTime = sim.time;

    const th = this.strobe.advance(sim.theta, sim.omega, frame);
    const turned = wrapSigned(th - this.lastTheta, FOUR_PI);
    this.lastTheta = th;

    // ── crankshaft, clutch, camshafts and the chain ──
    rig.rotor.rotation.z = -th;
    // the driven side keeps its true angle to the crankshaft: fixed while the clutch grips, sliding round while it slips
    rig.driven.rotation.z = -(th + wrapSigned(sim.phiD - sim.theta, TAU));
    const cam = mov.camAngle(th);
    rig.exhaustCam.rotation.z = cam;
    rig.intakeDrive.rotation.z = cam;
    rig.intakeCam.rotation.z = mov.camAngle(th + sim.camPhase * DEG);
    const pitch = mov.CHAIN.length / mov.CHAIN.links;
    const lp = this.linkPoint;
    const lm = this.linkMatrix;
    for (let i = 0; i < mov.CHAIN.links; i++) {
      mov.chainPoint(i * pitch + mov.SPROCKET.crankR * th, lp);
      lm.makeRotationZ(lp.a);
      lm.setPosition(lp.x, lp.y, 0);
      rig.chain.setMatrixAt(i, lm);
    }
    rig.chain.instanceMatrix.needsUpdate = true;
    rig.plunger.position.y = lay.CAM_AXIS.exhaust.y + mov.PUMP_LOBE.baseR + mov.pumpLift(cam);

    // ── the belt and what it drives ──
    this.pumpAngle = (this.pumpAngle + (turned * mov.PULLEY.r) / anc.WATER_PUMP.pulleyR) % TAU;
    this.altAngle = (this.altAngle + (turned * mov.PULLEY.r) / anc.ALTERNATOR.pulleyR) % TAU;
    rig.pumpPulley.rotation.z = -this.pumpAngle;
    rig.altPulley.rotation.z = -this.altAngle;
    // the fan turns far too fast to follow: shown slowly, faster the harder it works
    this.fanAngle = (this.fanAngle + dtLive * pace * TAU * 1.4 * clamp01(sim.fanSpeed)) % TAU;
    rig.fan.rotation.z = -this.fanAngle;

    // ── turbocharger ──
    this.turboAngle = (this.turboAngle + dtLive * pace * TAU * TURBO_SHOWN * clamp01(sim.turbo.rpm / 200000)) % TAU;
    rig.turboRotor.rotation.z = -this.turboAngle;
    const wg = 0.85 * clamp01(sim.wastegate);
    rig.wastegate.rotation.x = wg;
    rig.wgLever.rotation.x = wg;
    const arm = 0.022;
    rig.wgRod.position.set(0, arm * (1 - Math.cos(wg)), -arm * Math.sin(wg));
    rig.diverter.position.x = tur.DIVERTER.x + tur.DIVERTER.travel * clamp01(sim.diverter);

    // ── cylinders ──
    const cut = this.ctx.cutaway;
    const pa = cut.planes[0];
    const pb = cut.planes[1];
    this.gasShared.uPlaneA.value.set(pa.normal.x, pa.normal.y, pa.normal.z, pa.constant);
    this.gasShared.uPlaneB.value.set(pb.normal.x, pb.normal.y, pb.normal.z, pb.constant);
    this.gasShared.uCut.value = !cut.active ? 0 : cut.wedge ? 2 : 1;
    this.gasShared.uTime.value += dtLive;

    for (const c of rig.cylinders) {
      const i = c.index;
      const state = sim.cyl[i];
      const ca = cycleAngleDeg(th, i);
      const crown = DECK - pistonTravel(ca * DEG);
      c.piston.position.y = crown;

      const a = mov.pinAngle(i, th);
      const px = CRANK_R * Math.cos(a);
      const py = CRANK_R * Math.sin(a);
      c.rod.position.set(px, py, 0);
      c.rod.rotation.z = Math.asin(clamp(px / ROD, -1, 1));

      for (const v of c.valves) {
        const lift = valveLift(v.spec, ca, v.kind === 'intake' ? sim.camPhase : 0);
        const d = lay.stemDir(v.spec);
        const head = lay.valveHead(v.spec, v.z);
        v.valve.position.set(head.x - lift * d.x, head.y - lift * d.y, v.z);
        v.spring.scale.x = 1 - lift / lay.VALVE.springLength;
        const r = lay.VALVE.seat + lay.VALVE.springLength - lift;
        v.retainer.position.set(head.x + r * d.x, head.y + r * d.y, v.z);
        const b = lay.BUCKET.top - lift;
        v.bucket.position.set(head.x + b * d.x, head.y + b * d.y, v.z);
      }

      // the charge, from the recorded trace of this cylinder at the angle shown
      const bin = Math.min(BINS - 1, Math.floor(ca / 2));
      this.bins[i] = bin;
      let p = state.trP[bin];
      let T = state.trT[bin];
      if (!(p > 0)) {
        p = sim.amb.p;
        T = sim.amb.T;
      }
      const flame = state.trFlame[bin];
      const burned = state.trBurned[bin];
      const phi = state.trPhi[bin];
      const burning = flame > 0.002 && flame < 0.998;
      const u = c.gasU;
      // kept just clear of the crown, so the surfaces do not fight; it meets the roof in the head at the gasket
      c.gas.position.y = crown + 0.0004;
      c.gas.scale.y = Math.max(1e-4, DECK - crown);
      u.uFresh.value.copy(AIR).lerp(FUEL, clamp01(phi / 1.5) * 0.72);
      // warm the colour of the unburned charge a little as compression heats it
      u.uFresh.value.multiplyScalar(0.8 + 0.5 * clamp01((T - 300) / 500));
      burnedGasColor(burning ? Math.max(T, 2350) : T, u.uBurned.value);
      u.uResidual.value = burning ? clamp01((burned - flame) / (1 - flame)) : clamp01(burned);
      if (burning) {
        // one plug in the middle of the roof: the flame spreads out from the centre to the walls
        u.uFlameR.value.set(0.068 * Math.pow(flame, 0.42), -1);
        u.uGlow.value = Math.pow(Math.sin(Math.PI * flame), 0.35);
      } else {
        u.uFlameR.value.set(-1, -1);
        u.uGlow.value = 0;
      }
      const rho = p / (287 * T);
      u.uAlpha.value = clamp(0.3 + 0.45 * clamp01(rho / 11) + 0.3 * clamp01((T - 900) / 1300) * clamp01(burned * 2), 0.25, 0.95);

      // sparks, injections and detonation: look at every trace bin passed since the last frame
      const prev = this.prevBins[i];
      let steps = prev < 0 ? 1 : (bin - prev + BINS) % BINS;
      if (steps > BINS / 2) steps = 1; // turning backwards
      if (steps > 60) steps = 60;
      for (let k = 0; k < steps; k++) {
        const b = (bin - k + BINS) % BINS;
        if (state.trSpark[b]) this.sparkLevel[i] = 1;
        if (state.trKnock[b]) this.knockLevel[i] = 1;
        if (state.trInject[b]) this.injectLevel[i] = 1;
      }
      this.prevBins[i] = bin;
      const lvl = this.sparkLevel[i];
      c.spark.visible = lvl > 0.03;
      (c.spark.material as THREE.SpriteMaterial).opacity = lvl;
      c.spark.scale.setScalar(0.025 + 0.03 * lvl);
      this.sparkLevel[i] = lvl * Math.exp(-dt / 0.07);
      u.uKnock.value = this.knockLevel[i];
      this.knockLevel[i] *= Math.exp(-dt / 0.12);
    }
    const injecting = this.injectLevel.map((l) => (l > 0.05 ? l : 0));
    for (let i = 0; i < N_CYL; i++) this.injectLevel[i] *= Math.exp(-dt / 0.09);

    // ── throttle, starter, clutch, fluids ──
    rig.throttle.rotation.x = 0.06 + 1.45 * clamp01(sim.plate);
    this.pinionPos = approach(this.pinionPos, sim.starterOn ? 1 : 0, dtLive, 0.05);
    rig.pinion.position.z = anc.STARTER.pinionRest + (anc.STARTER.pinionEngaged - anc.STARTER.pinionRest) * this.pinionPos;
    if (this.pinionPos > 0.5) rig.pinion.rotation.z = meshAngle(-th, mov.FLYWHEEL.teeth, anc.PINION_TEETH, anc.STARTER.dir);
    this.release = approach(this.release, clamp01(sim.inputs.clutch ?? 0), dtLive, 0.06);
    rig.releaseBearing.position.z = mov.CLUTCH.releaseZ + mov.CLUTCH.releaseTravel * this.release;
    rig.fork.rotation.x = std.FORK.swing * this.release;

    // a litre or so of the oil is up in the engine while it runs
    const inPan = sim.oilQty - 0.9 * clamp01(sim.oilPressure / 3e5);
    const oilH = blk.OIL_POOL.fullHeight * clamp01(inPan / OIL_CAPACITY);
    rig.oil.scale.y = Math.max(1e-4, oilH);
    rig.oil.visible = oilH > 1e-3;
    const fuelH = std.TANK_FUEL.fullHeight * clamp01(sim.tank / TANK_LITRES);
    rig.tankFuel.scale.y = Math.max(1e-4, fuelH);
    rig.tankFuel.visible = fuelH > 1e-3;
    // the coolant swells into the bottle as it warms
    const level = clamp01(sim.coolantLevel);
    const swell = clamp01((sim.Tcool - 288) / 90);
    const bottleH = anc.BOTTLE.h * level * (0.3 + 0.4 * swell);
    rig.bottleCoolant.scale.y = Math.max(1e-4, bottleH);
    rig.bottleCoolant.visible = bottleH > 1e-3;

    // ── dynamometer ──
    const absorbed = Math.max(0, sim.dynoTorqueF * sim.omegaD);
    viewHeat.dyno = approach(viewHeat.dyno, 75 * clamp01(absorbed / 180e3), dtLive * frame.timeScale, 25);
    this.updateForce(frame.units, sim.dynoTorqueF, sim.dynoTorqueF * sim.omegaD);

    rig.kit.updateThermal(this.thermalRange);

    let crankDeg = (th / DEG) % 720;
    if (crankDeg < 0) crankDeg += 720;
    this.flows.update({ bins: this.bins, crankBin: Math.min(BINS - 1, Math.floor(crankDeg / 2)), inject: injecting, pace: live * pace });

    this.hudTimer -= dt;
    if (this.showHud && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.panel.update(frame.units, th, this.bins);
    }
  }

  dispose(): void {
    this.ctx.stage.setFloorHeight(DEFAULT_FLOOR);
    this.kit.dispose();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.forceText.remove();
    this.hud.remove();
  }

  /**
   * The force on the torque arm. A dynamometer that is absorbing power is
   * dragged round with the engine, and its arm presses down on the load cell;
   * one that is driving the engine lifts its arm instead.
   */
  private updateForce(units: UnitSystem, torque: number, power: number): void {
    const f = this.rig.force;
    // the arrow goes with the dynamometer: a cut that takes that away takes the arrow too
    const cut = this.ctx.cutaway;
    const cutAway = cut.cuts('fixture') && cut.isRemoved(this.scratch.set(std.DYNO.arm, 0, (std.DYNO.z0 + std.DYNO.z1) / 2));
    const show = this.showForce && Math.abs(torque) > 3 && !cutAway;
    f.group.visible = show;
    this.forceText.style.display = show ? '' : 'none';
    if (!show) return;
    const force = Math.abs(torque) / std.DYNO.arm;
    const len = clamp((force / 900) * 0.2, 0.02, 0.24);
    f.shaft.scale.z = len;
    f.head.position.z = len;
    const down = torque > 0;
    // pressing down: the arrow stands on the arm with its point on it; lifting: it rises from the arm
    f.group.rotation.x = down ? Math.PI / 2 : -Math.PI / 2;
    f.group.position.y = down ? ARM_TOP + len + 0.09 : ARM_TOP;
    if (down) f.material.color.copy(this.ctx.stage.ink);
    else f.material.color.set(this.ctx.stage.lightness > 0.5 ? 0xa86400 : 0xfbb315);
    // the figures ride at the tail of the arrow, clear of the arm
    this.forceLabel.position.set(0, 0, down ? -0.02 : len + 0.11);
    const text = down
      ? `${formatValue(torque, 'torque', units)} · ${formatValue(Math.max(0, power), 'power', units)}`
      : `Driving the engine: ${formatValue(-torque, 'torque', units)}`;
    if (this.forceText.textContent !== text) this.forceText.textContent = text;
  }
}
