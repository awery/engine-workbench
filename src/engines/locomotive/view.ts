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
import * as L from './model/layout';
import * as mov from './model/moving';
import { BANK, COMPRESSION_HEIGHT, CRANK_R, CYL_Z, DECK, N_CYL, RATED_POWER, ROW, cycleAngleDeg, pinAngle, pistonTravel, valveLift } from './params';
import { BINS, type LocomotiveSim, OIL_CAPACITY, TANK_CAPACITY } from './sim';
import { LocomotiveFlows } from './view/flows';
import { LocomotiveHud } from './view/hud';
import { GEAR, type Rig, buildRig, viewHeat } from './view/rig';

const FOUR_PI = 4 * Math.PI;
const AIR = new THREE.Color(0x3b8fe8);
const COOLING_AIR = 0x9fd0ff;
/** Where the bench's floor is for the other engines. */
const DEFAULT_FLOOR = -1.3;
const S = L.SCALE;
/** a length of the engine, as the bench sees it */
const d = (metres: number) => +(metres * S).toFixed(4);

// where the section planes of the presets stand, in true metres along the engine
const CUT = {
  /** through the injector of A1, the cylinder at the free end */
  injector: CYL_Z[0],
  /** through the exhaust valves of A1 */
  valves: CYL_Z[0] - L.VALVE.dz,
  /** through the injector of A3 */
  quarter: CYL_Z[2],
  /** just inside the outer wall of the gear case */
  gears: L.GEAR_CASE.z0 + L.GEAR_CASE.wall + 0.004,
  /** between the last cylinders and the turbocharger */
  freeEnd: 1.345,
};

export class LocomotiveView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'air', label: 'Charge air', color: css(FLOW.air), defaultOn: true },
    { id: 'fuel', label: 'Fuel', color: css(FLOW.fuel), defaultOn: true },
    { id: 'exhaust', label: 'Exhaust gas', color: css(FLOW.exhaust), defaultOn: true },
    { id: 'oil', label: 'Oil', color: css(FLOW.oil), defaultOn: true },
    { id: 'coolant', label: 'Cooling water', color: css(FLOW.coolant), defaultOn: true },
    { id: 'cooling', label: 'Cooling air', color: css(COOLING_AIR), defaultOn: true },
    { id: 'spark', label: 'Electrical', color: css(FLOW.spark), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'quarter',
      label: 'Quarter cut',
      description:
        'The corner at the free end of the A bank sawn out. One face is a cross section through cylinder A3, the other a section along the middle of the engine through the manifolds and the turbocharger; in the corner between them the pistons and valve gear of A1 and A2 stand in the open.',
      planes: [
        { normal: [0, 0, 1], offset: d(CUT.quarter) },
        { normal: [1, 0, 0], offset: 0 },
      ],
      wedge: true,
      cutFixtures: true,
      range: [-0.4, 0.42],
      camera: { position: [1.5, 0.92, 1.3], target: [0, 0.14, 0.14] },
    },
    {
      id: 'cross',
      label: 'Cross section',
      description:
        'Cut across the engine through the injector of cylinder A1, seen from the free end: two cylinders in a narrow V on one crank pin, the bowl in the piston where the fuel burns, and at the outside of the bank the camshaft with the injection pump standing over it. Slide the plane to walk through the engine.',
      planes: [{ normal: [0, 0, 1], offset: d(CUT.injector) }],
      cutFixtures: true,
      range: [-0.4, 0.42],
      camera: { position: [0.2, 0.3, 1.5], target: [-0.1, 0.12, 0.32] },
    },
    {
      id: 'valves',
      label: 'Valve gear',
      description:
        'The same cut moved 55 mm, to pass through the two exhaust valves of A1: cam, follower, push rod, rocker, and the bridge that lets one rocker open a pair of valves. The exhaust port leads up and inward to the manifold over the V.',
      planes: [{ normal: [0, 0, 1], offset: d(CUT.valves) }],
      cutFixtures: true,
      range: [-0.4, 0.42],
      camera: { position: [0.55, 0.5, 0.95], target: [0.06, 0.26, 0.3] },
    },
    {
      id: 'long',
      label: 'Long section',
      description:
        'Cut in half along the crankshaft, moving parts and all: seven main bearings and six crank pins, the air manifold in the V with the exhaust manifold over it, the turbocharger on the same line, and at the other end the alternator with its rotor on the crankshaft.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.2, 0.3],
      camera: { position: [1.9, 0.42, 0.1], target: [0, 0.1, 0.02] },
    },
    {
      id: 'bare',
      label: 'A bank laid bare',
      description:
        'The frame, cylinders and heads of the A bank taken away and the moving parts left standing: six pistons on their rods, each sharing a crank pin with the piston opposite, and beside every cylinder two push rods and the plunger of a fuel pump, all worked from one camshaft.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutFixtures: true,
      range: [-0.2, 0.3],
      camera: { position: [1.75, 0.62, 0.95], target: [0.05, 0.1, 0] },
    },
    {
      id: 'turbo',
      label: 'Turbocharger',
      description:
        'The free end opened up. Exhaust comes along the manifold, through the ring of fixed blades and the turbine wheel, and up the stack. On the same shaft the compressor draws air through the filter and delivers it downward, through the intercooler, into the manifold in the V.',
      planes: [
        { normal: [1, 0, 0], offset: 0 },
        { normal: [0, 0, 1], offset: d(CUT.freeEnd) },
      ],
      wedge: true,
      range: [-0.12, 0.12],
      camera: { position: [1.18, 0.74, 1.0], target: [0, 0.36, 0.58] },
    },
    {
      id: 'gears',
      label: 'Timing gears',
      description:
        'The alternator, the flywheel and the back of the gear case taken away: the gear on the crankshaft turns each camshaft through an idler. The camshaft wheels have twice its teeth, so the cams turn once for every two turns of the crank.',
      planes: [{ normal: [0, 0, -1], offset: d(-CUT.gears) }],
      cutFixtures: true,
      range: [0.38, 0.47],
      camera: { position: [0.55, 0.42, -1.7], target: [0, 0.08, -0.42] },
    },
  ];
  readonly cameraHome = { position: [2.05, 1.2, 2.15] as [number, number, number], target: [-0.05, 0.13, -0.05] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 650];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showOutput = true;
  showHud = true;

  private strobe = new Stroboscope(FOUR_PI);
  private flows: LocomotiveFlows;
  private panel: LocomotiveHud;
  private hudTimer = 0;
  private bins = new Array<number>(N_CYL).fill(0);
  private lastTime = 0;
  private turboAngle = 0;
  private fanAngle = [0, 0];
  private gridFanAngle = 0;
  private pinionPos = 0;
  private pinionDir: number[];
  private outputLabel: CSS2DObject;
  private outputText: HTMLElement;
  private scratch = new THREE.Vector3();

  static async create(ctx: BenchContext, sim: LocomotiveSim): Promise<LocomotiveView> {
    const kit = new MaterialKit(ctx.cutaway);
    const shared = makeGasShared();
    const rig = await buildRig(ctx, kit, sim, shared);
    return new LocomotiveView(ctx, sim, kit, rig, shared);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: LocomotiveSim,
    private kit: MaterialKit,
    private rig: Rig,
    private gasShared: GasShared,
  ) {
    this.root = rig.root;
    ctx.stage.setFloorHeight(L.FLOOR * S);
    this.flows = new LocomotiveFlows(ctx.flows, sim);
    this.pinionDir = [-1, 1].map((side) => {
      const at = L.starterAt(side);
      return Math.atan2(at.y, at.x);
    });

    this.outputText = document.createElement('div');
    this.outputText.className = 'thrust-label';
    this.outputLabel = new CSS2DObject(this.outputText);
    this.outputLabel.center.set(0.5, 1);
    rig.output.add(this.outputLabel);

    this.panel = new LocomotiveHud(sim);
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
        label: 'Cylinder and governor display',
        hint: 'Show the twelve cylinders in the order they fire, and what the governor is doing with the fuel.',
        get: () => this.showHud,
        set: (on) => {
          this.showHud = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'output',
        label: 'Output read-out',
        hint: 'Show over the resistors the electrical power the alternator is delivering.',
        get: () => this.showOutput,
        set: (on) => (this.showOutput = on),
      },
    ];
    this.strobe.angle = sim.theta;
    this.lastTime = sim.time;
    viewHeat.alternator = 0;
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
    // a reset puts the clock back
    if (sim.time < this.lastTime) viewHeat.alternator = 0;
    this.lastTime = sim.time;
    const turning = Math.abs(sim.omega) > 1.5;

    const th = this.strobe.advance(sim.theta, sim.omega, frame);

    // ── crankshaft, the two camshafts and the gears between them ──
    rig.rotor.rotation.z = -th;
    for (const b of [0, 1]) {
      rig.cams[b].rotation.z = L.camAngle(th);
      rig.idlers[b].rotation.z = meshAngle(-th, L.GEARS.crank.teeth, L.GEARS.idler.teeth, rig.idlerDir[b]);
    }
    // the governor's hand on the fuel: both control shafts swing together
    const swing = (clamp01(sim.rack) - 0.5) * L.RACK.travel;
    rig.racks[0].rotation.z = swing;
    rig.racks[1].rotation.z = -swing;

    // ── what turns far too fast to follow is shown slowly, faster the harder it works ──
    const tn = clamp01(sim.turbo.rpm / 24000);
    this.turboAngle = (this.turboAngle + dtLive * pace * TAU * (tn > 0.004 ? 0.25 + 2.4 * tn : 0)) % TAU;
    rig.turbo.rotation.z = -this.turboAngle;
    for (let k = 0; k < 2; k++) {
      this.fanAngle[k] = (this.fanAngle[k] + dtLive * pace * TAU * 1.5 * clamp01(sim.fanSpeed * 2 - k)) % TAU;
      rig.fans[k].rotation.y = this.fanAngle[k];
    }
    const load = clamp01(sim.loadPower / RATED_POWER);
    this.gridFanAngle = (this.gridFanAngle + dtLive * pace * TAU * 1.6 * clamp01(load / 0.08)) % TAU;
    rig.gridFan.rotation.y = this.gridFanAngle;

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
      const crownX = DECK - pistonTravel(ca * DEG);
      c.piston.position.x = crownX;

      // the rod, from the crank pin to the piston pin
      const a = pinAngle(ROW[i], th);
      const px = CRANK_R * Math.cos(a);
      const py = CRANK_R * Math.sin(a);
      const axis = L.AXIS[BANK[i]];
      const wrist = crownX - COMPRESSION_HEIGHT;
      c.rod.position.x = px;
      c.rod.position.y = py;
      c.rod.rotation.z = Math.atan2(axis.y * wrist - py, axis.x * wrist - px);

      for (const v of c.valves) {
        const lift = valveLift(v.spec, ca);
        v.valves.position.x = GEAR.valveX - lift;
        v.bridge.position.x = GEAR.bridgeX - lift;
        v.springs.scale.x = 1 - lift / L.VALVE.springLength;
        // the rocker turns about its shaft: the valve end goes down as the push rod comes up
        v.rocker.rotation.z = lift / L.ROCKER.armValve;
        const up = lift * L.ROCKER_RATIO;
        v.lifter.position.x = GEAR.followerX + up;
        v.pushrod.position.x = GEAR.rodX + up;
      }
      c.pumpTappet.position.x = GEAR.followerX + mov.tappetLift(L.PUMP_CAM, ca);

      // the charge, from the recorded trace of this cylinder at the angle shown
      const bin = Math.min(BINS - 1, Math.floor(ca / 2));
      this.bins[i] = bin;
      let p = turning ? state.trP[bin] : state.p;
      let T = turning ? state.trT[bin] : state.T;
      if (!(p > 0)) {
        p = sim.amb.p;
        T = sim.amb.T;
      }
      const u = c.gasU;
      // kept just clear of the crown and of the head, so the surfaces do not fight
      c.gas.position.x = crownX + 0.0005;
      c.gas.scale.x = Math.max(1e-4, L.HEAD_FACE - crownX - 0.0009);
      // air only, warming as it is compressed, until the fuel arrives
      u.uFresh.value.copy(AIR).multiplyScalar(0.8 + 0.5 * clamp01((T - 300) / 700));
      burnedGasColor(T, u.uBurned.value);
      u.uResidual.value = clamp01(state.trBurned[bin] * 1.8);
      // the jets: how far they have got since the nozzle opened, and how hard they burn
      const since = (ca - (720 - sim.soiDeg) + 720) % 720;
      const firing = turning && since < 150;
      u.uReach.value = firing ? 0.2 + 0.85 * clamp01(since / 16) : 0;
      u.uSpray.value = firing && state.trSpray[bin] > 0 ? 1 : 0;
      // the trace is fuel burned per radian of crank, kg
      u.uFlame.value = firing ? clamp01(Math.sqrt(Math.max(0, state.trHeat[bin]) / 4e-3)) : 0;
      const rho = p / (287 * T);
      u.uAlpha.value = clamp(0.28 + 0.4 * clamp01(rho / 30) + 0.25 * clamp01((T - 900) / 1100), 0.25, 0.95);
    }

    // ── starting motors ──
    this.pinionPos = approach(this.pinionPos, sim.starterOn ? 1 : 0, dtLive, 0.08);
    rig.pinions.forEach((pinion, k) => {
      pinion.position.z = L.STARTER.rest + (L.STARTER.engaged - L.STARTER.rest) * this.pinionPos;
      if (this.pinionPos > 0.5) pinion.rotation.z = meshAngle(-th, L.FLYWHEEL.teeth, L.STARTER.teeth, this.pinionDir[k]);
    });

    // ── oil and fuel ──
    // some sixty litres of the oil are up in the engine while it runs
    const inPan = sim.oilQty - 60 * clamp01(sim.oilPressure / 4e5);
    const oilH = L.OIL_POOL.fullHeight * clamp01(inPan / OIL_CAPACITY);
    rig.oil.scale.y = Math.max(1e-4, oilH);
    rig.oil.visible = oilH > 1e-3;
    const fuelH = L.TANK_FUEL.fullHeight * clamp01(sim.tank / TANK_CAPACITY);
    rig.tankFuel.scale.y = Math.max(1e-4, fuelH);
    rig.tankFuel.visible = fuelH > 1e-3;

    viewHeat.alternator = approach(viewHeat.alternator, 55 * load, dtLive * frame.timeScale, 40);
    this.updateOutput(frame.units);

    rig.kit.updateThermal(this.thermalRange);
    this.flows.update({ bins: this.bins, pace: live * pace });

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
    this.outputText.remove();
    this.hud.remove();
  }

  /** What the alternator is delivering, shown where it ends up: as heat, over the resistors. */
  private updateOutput(units: UnitSystem): void {
    const sim = this.sim;
    const cut = this.ctx.cutaway;
    const at = this.rig.output.getWorldPosition(this.scratch);
    const cutAway = cut.cuts('fixture') && cut.isRemoved(at);
    const show = this.showOutput && sim.loadPower > 5e3 && !cutAway;
    // hide the object, not the element: the label renderer sets the element's display itself on every frame
    this.outputLabel.visible = show;
    if (!show) return;
    const text = `${formatValue(sim.loadPower, 'power', units)} · ${formatValue(sim.altVolts, 'voltage', units, 0)} · ${formatValue(sim.altAmps, 'current', units, 0)}`;
    if (this.outputText.textContent !== text) this.outputText.textContent = text;
  }
}
