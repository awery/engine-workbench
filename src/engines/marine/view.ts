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
import { CYL_Z, FUEL_CAM, KNOT, N_CYL, exhaustLift, fuelCamLift, pistonTravel } from './params';
import { BINS, type MarineSim } from './sim';
import { MarineFlows, START_AIR_COLOR, WAKE_COLOR } from './view/flows';
import { MarineHud } from './view/hud';
import { type Rig, buildRig } from './view/rig';

const AIR = new THREE.Color(0x3b8fe8);
/** Where the bench's floor is for the other engines. */
const DEFAULT_FLOOR = -1.3;
const S = L.SCALE;
/** a length of the engine, as the bench sees it */
const d = (metres: number) => +(metres * S).toFixed(4);

export class MarineView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'air', label: 'Scavenge air', color: css(FLOW.air), defaultOn: true },
    { id: 'fuel', label: 'Fuel', color: css(FLOW.fuel), defaultOn: true },
    { id: 'exhaust', label: 'Exhaust gas', color: css(FLOW.exhaust), defaultOn: true },
    { id: 'start', label: 'Starting air', color: css(START_AIR_COLOR), defaultOn: true },
    { id: 'oil', label: 'Oil', color: css(FLOW.oil), defaultOn: true },
    { id: 'coolant', label: 'Jacket water', color: css(FLOW.coolant), defaultOn: true },
    { id: 'wake', label: 'Water at the propeller', color: css(WAKE_COLOR), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'quarter',
      label: 'Quarter cut',
      description:
        'The forward corner on the camshaft side sawn out. One face is a cross section through unit 3; the other runs along the middle of the engine through units 1 and 2, whose pistons, piston rods, crossheads and connecting rods stand in the open from the cylinder cover down to the crankshaft.',
      planes: [
        { normal: [0, 0, 1], offset: d(CYL_Z[2]) },
        { normal: [1, 0, 0], offset: 0 },
      ],
      wedge: true,
      cutFixtures: true,
      range: [d(-2.6), d(2.6)],
      camera: { position: [2.25, 1.0, 2.15], target: [-0.02, 0.48, 0.1] },
    },
    {
      id: 'cross',
      label: 'Cross section',
      description:
        'Cut across the engine through unit 1, seen from forward. From the bottom: crank in the bedplate, connecting rod, crosshead between its guides, piston rod through the stuffing box, piston, liner with its ring of ports, cover and exhaust valve. On one side the camshaft with its pumps, on the other the two receivers. Slide the plane to walk through the engine.',
      planes: [{ normal: [0, 0, 1], offset: d(CYL_Z[0]) }],
      cutFixtures: true,
      range: [d(-2.6), d(2.6)],
      camera: { position: [0.55, 0.62, 2.85], target: [-0.03, 0.5, 0.33] },
    },
    {
      id: 'chamber',
      label: 'Cover and exhaust valve',
      description:
        'The same cut, seen from close by. The valve hangs in the middle of the cover on a long spindle; on the spindle sits the piston of the air spring that closes it, and on top the oil cylinder that opens it. The two fuel valves lean in from either side, and spray toward each other across the cylinder as the piston arrives.',
      planes: [{ normal: [0, 0, 1], offset: d(CYL_Z[0]) }],
      cutFixtures: true,
      range: [d(-2.6), d(2.6)],
      camera: { position: [0.3, 1.12, 1.0], target: [0.0, 1.08, 0.33] },
    },
    {
      id: 'ports',
      label: 'Scavenge ports',
      description:
        'Everything above the middle of the ports lifted off, pistons and all, looking down into the six scavenge boxes. Each liner stands in its own room, open on one side to the scavenge air receiver. When a piston is above the cut its ports are covered and only the piston rod shows; when it comes down past them the room empties into the cylinder.',
      planes: [{ normal: [0, 1, 0], offset: d(4.665) }],
      cutInternals: true,
      cutFixtures: true,
      range: [d(4.3), d(7.0)],
      camera: { position: [0.95, 1.9, 1.15], target: [-0.08, 0.68, 0.02] },
    },
    {
      id: 'long',
      label: 'Long section',
      description:
        'Cut in half along the crankshaft, moving parts and all: six cranks at sixty degrees, seven main bearings, the thrust collar in its bearing, the turning wheel, and above each crank a crosshead, a piston rod and a piston, each at a different point of the same two-metre stroke.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [d(-1.2), d(1.6)],
      camera: { position: [2.9, 0.72, -0.25], target: [0, 0.5, -0.3] },
    },
    {
      id: 'bare',
      label: 'Running gear',
      description:
        'The camshaft side of the engine taken away and the moving parts left whole. Follow one unit from the top: the piston pushes straight down on its rod, the crosshead turns that push into the swing of the connecting rod, and the crank turns it into the turning of the shaft, which carries it aft to the propeller.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutFixtures: true,
      range: [d(-1.2), d(1.6)],
      camera: { position: [2.55, 0.95, 1.3], target: [0, 0.42, -0.15] },
    },
    {
      id: 'turbo',
      label: 'Turbocharger and air cooler',
      description:
        'The aft end of the exhaust side opened up. Exhaust leaves the upper receiver through the turbine and goes up to the funnel. On the same shaft the compressor draws air through the filter and sends it down through the cooler; underneath, the two auxiliary blowers stand in the mouth of the scavenge air receiver.',
      planes: [
        { normal: [-1, 0, 0], offset: d(1.65) },
        { normal: [0, 0, -1], offset: d(2.6) },
      ],
      wedge: true,
      range: [d(1.2), d(2.2)],
      camera: { position: [-2.05, 1.2, -1.75], target: [-0.25, 0.92, -0.52] },
    },
    {
      id: 'chain',
      label: 'Chain drive',
      description:
        'The shafting, the turbocharger and the back of the chain case taken away: a roller chain from the crankshaft up to the camshaft, on wheels of the same size, so that the cams turn once for every turn of the crank. In a two-stroke every turn is a whole cycle.',
      planes: [{ normal: [0, 0, -1], offset: d(2.99) }],
      cutFixtures: true,
      range: [d(2.7), d(3.4)],
      camera: { position: [1.0, 0.72, -2.3], target: [0.08, 0.36, -0.44] },
    },
  ];
  readonly cameraHome = { position: [3.4, 1.3, 1.5] as [number, number, number], target: [0, 0.48, -0.33] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 500];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showThrust = true;
  showHud = true;

  // at sea speed the crankshaft turns twice a second, which the eye follows easily: only a faster clock needs the stroboscope
  private strobe = new Stroboscope(TAU, 2.5);
  private flows: MarineFlows;
  private panel: MarineHud;
  private hudTimer = 0;
  private bins = new Array<number>(N_CYL).fill(0);
  private beta = new Array<number>(N_CYL).fill(0);
  private turboAngle = 0;
  private blowerAngle = 0;
  private pinionPos: number;
  private thrustLabel: CSS2DObject;
  private thrustText: HTMLElement;
  private scratch = new THREE.Vector3();
  private link = new THREE.Object3D();
  private chainA = { x: 0, y: 0, angle: 0 };
  private chainB = { x: 0, y: 0, angle: 0 };

  static async create(ctx: BenchContext, sim: MarineSim): Promise<MarineView> {
    const kit = new MaterialKit(ctx.cutaway);
    const shared = makeGasShared();
    const rig = await buildRig(ctx, kit, sim, shared);
    return new MarineView(ctx, sim, kit, rig, shared);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: MarineSim,
    private kit: MaterialKit,
    private rig: Rig,
    private gasShared: GasShared,
  ) {
    this.root = rig.root;
    ctx.stage.setFloorHeight(L.Y.floor * S);
    this.flows = new MarineFlows(ctx.flows, sim);
    this.pinionPos = sim.outputs.turningGear > 0.5 || sim.inputs.turningGear > 0.5 ? 1 : 0;

    this.thrustText = document.createElement('div');
    this.thrustText.className = 'thrust-label';
    this.thrustLabel = new CSS2DObject(this.thrustText);
    this.thrustLabel.center.set(0.5, 1);
    rig.thrust.group.add(this.thrustLabel);

    this.panel = new MarineHud(sim);
    this.hud = this.panel.element;
    this.options = [
      {
        id: 'strobe',
        label: 'Stroboscope',
        hint: 'With the clock speeded up, show the motion slowed down so the strokes can be followed. At true speed this engine needs none: it turns twice a second at most.',
        get: () => this.strobe.enabled,
        set: (on) => (this.strobe.enabled = on),
      },
      {
        id: 'cycle',
        label: 'Cylinder and manoeuvring display',
        hint: 'Show the six units in the order they fire, the speed, fuel index, scavenge and starting air, and the indicator card.',
        get: () => this.showHud,
        set: (on) => {
          this.showHud = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'thrust',
        label: 'Thrust arrow',
        hint: 'Draw at the propeller the push it gives the ship, with the speed of the ship.',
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
    const turning = Math.abs(sim.omega) > 0.25;

    const th = this.strobe.advance(sim.theta, sim.omega, frame);

    // ── crankshaft and propeller, camshaft, and the chain between them ──
    rig.rotor.rotation.z = -th;
    rig.camshaft.rotation.z = -th;
    // to run astern the fuel cams are turned back on the shaft, so that their other flank does the lifting
    const turned = (FUEL_CAM.reverse * (1 - sim.camPos)) / 2;
    rig.fuelCams.rotation.z = -turned * DEG;
    const pitch = L.CHAIN_PITCH;
    const travel = (th / TAU) * L.CHAIN.teeth * pitch;
    const a = this.chainA;
    const b = this.chainB;
    const link = this.link;
    for (let k = 0; k < L.CHAIN.links; k++) {
      L.chainAt(k * pitch + travel, a);
      L.chainAt((k + 1) * pitch + travel, b);
      link.position.set(a.x, a.y, 0);
      link.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
      link.updateMatrix();
      rig.chain.setMatrixAt(k, link.matrix);
    }
    rig.chain.instanceMatrix.needsUpdate = true;
    // the governor's hand on the fuel
    rig.rack.rotation.z = (clamp01(sim.index) - 0.5) * L.RACK.travel;

    // ── what turns too fast to follow is shown slowly, faster the harder it works ──
    const tn = clamp01(sim.turbo.rpm / 14000);
    this.turboAngle = (this.turboAngle + dtLive * pace * TAU * (tn > 0.004 ? 0.25 + 2.4 * tn : 0)) % TAU;
    rig.turbo.rotation.z = this.turboAngle;
    this.blowerAngle = (this.blowerAngle + dtLive * pace * TAU * 2.2 * clamp01(sim.blowerSpeed)) % TAU;
    rig.blowers[0].rotation.z = this.blowerAngle;
    rig.blowers[1].rotation.z = -this.blowerAngle;

    // ── turning gear ──
    this.pinionPos = approach(this.pinionPos, sim.outputs.turningGear > 0.5 ? 1 : 0, dtLive, 0.25);
    rig.pinion.position.z = L.TURNING_GEAR.rest + (L.Z.wheel - L.TURNING_GEAR.rest) * this.pinionPos;
    rig.pinion.rotation.z = meshAngle(-th, L.WHEEL.teeth, L.TURNING_GEAR.teeth, L.TURNING_GEAR.angle);

    // ── cylinders ──
    const cut = this.ctx.cutaway;
    const pa = cut.planes[0];
    const pb = cut.planes[1];
    this.gasShared.uPlaneA.value.set(pa.normal.x, pa.normal.y, pa.normal.z, pa.constant);
    this.gasShared.uPlaneB.value.set(pb.normal.x, pb.normal.y, pb.normal.z, pb.constant);
    this.gasShared.uCut.value = !cut.active ? 0 : cut.wedge ? 2 : 1;
    this.gasShared.uTime.value += dtLive;

    const ahead = sim.dirCam > 0;
    for (const c of rig.cylinders) {
      const i = c.index;
      const state = sim.cyl[i];
      const angle = L.crankAngle(th, i);
      // degrees past top dead centre: as the crankshaft turns ahead, and as the cams are set
      const aDeg = (((angle / DEG) % 360) + 360) % 360;
      const bDeg = ahead ? aDeg : (360 - aDeg) % 360;
      this.beta[i] = bDeg;
      const bin = Math.min(BINS - 1, Math.floor((bDeg * BINS) / 360));
      this.bins[i] = bin;

      // piston, piston rod and crosshead go straight up and down; the connecting rod swings between crosshead and crank
      const crown = L.Y.tdc - pistonTravel(angle);
      c.runner.position.y = crown;
      const [px, py] = L.pinAt(angle);
      c.rod.position.x = px;
      c.rod.position.y = py;
      c.rod.rotation.z = Math.atan2(L.crossheadAt(angle) - py, -px);

      // the exhaust cam is fixed on its shaft; the fuel cam may have been turned on it
      const lift = exhaustLift(aDeg);
      c.valve.position.y = L.VALVE.y - lift;
      c.exhaustFollower.position.y = mov.FOLLOWER_Y + L.CAM.exhaustLift * mov.exhaustCamLift(aDeg);
      c.fuelFollower.position.y = mov.FOLLOWER_Y + L.CAM.fuelLift * fuelCamLift(aDeg + turned);

      // the charge, from the recorded trace of this cylinder at the angle shown
      let p = turning ? state.trP[bin] : state.p;
      let T = turning ? state.trT[bin] : state.T;
      if (!(p > 0)) {
        p = sim.amb.p;
        T = sim.amb.T;
      }
      const u = c.gasU;
      // kept just clear of the crown and of the cover, so the surfaces do not fight
      c.gas.position.x = crown + 0.0005;
      c.gas.scale.x = Math.max(1e-4, L.Y.face - crown - 0.0005);
      c.dish.position.x = crown + 0.0004;
      // air only, warming as it is compressed, until the fuel arrives
      u.uFresh.value.copy(AIR).multiplyScalar(0.8 + 0.5 * clamp01((T - 300) / 700));
      burnedGasColor(T, u.uBurned.value);
      u.uResidual.value = clamp01(state.trBurned[bin] * 1.8);
      // the jets: how far they have got since the fuel valves opened, and how hard they burn
      const since = (bDeg - (360 - sim.soiDeg) + 720) % 360;
      const firing = turning && since < 80;
      u.uReach.value = firing ? 0.12 + 0.75 * clamp01(since / 12) : 0;
      u.uSpray.value = firing && state.trSpray[bin] > 0 ? 1 : 0;
      // the trace is fuel burned per radian of crank, kg
      u.uFlame.value = firing ? clamp01(Math.sqrt(Math.max(0, state.trHeat[bin]) / 0.09)) : 0;
      const rho = p / (287 * T);
      u.uAlpha.value = clamp(0.28 + 0.4 * clamp01(rho / 40) + 0.25 * clamp01((T - 900) / 1100), 0.25, 0.95);
    }

    this.updateThrust(frame.units);
    rig.kit.updateThermal(this.thermalRange);
    this.flows.update({ bins: this.bins, beta: this.beta, pace: live * pace });

    this.hudTimer -= dt;
    if (this.showHud && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.panel.update(frame.units, this.beta, this.bins);
    }
  }

  dispose(): void {
    this.ctx.stage.setFloorHeight(DEFAULT_FLOOR);
    this.kit.dispose();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.rig.chain.dispose();
    this.thrustText.remove();
    this.hud.remove();
  }

  /** The push of the propeller on the ship, drawn where it is made, with what it has got out of the ship so far. */
  private updateThrust(units: UnitSystem): void {
    const sim = this.sim;
    const t = this.rig.thrust;
    const thrust = sim.thrust;
    const cut = this.ctx.cutaway;
    const cutAway = cut.cuts('fixture') && cut.isRemoved(t.group.getWorldPosition(this.scratch));
    const show = this.showThrust && Math.abs(thrust) > 5e3 && !cutAway;
    t.group.visible = show;
    this.thrustText.style.display = show ? '' : 'none';
    if (!show) return;
    const len = clamp((Math.abs(thrust) / 1e6) * 0.42, 0.04, 0.55);
    t.shaft.scale.z = len;
    t.head.position.z = len;
    // ahead, the propeller pushes the ship forward
    t.group.rotation.y = thrust < 0 ? Math.PI : 0;
    if (thrust < 0) t.material.color.set(this.ctx.stage.lightness > 0.5 ? 0xa86400 : 0xfbb315);
    else t.material.color.copy(this.ctx.stage.ink);
    this.thrustLabel.position.set(0, 0.05, len / 2);
    const force = units === 'metric' ? `${(Math.abs(thrust) / 1e3).toFixed(0)} kN` : formatValue(Math.abs(thrust), 'force', units);
    const knots = sim.shipV / KNOT;
    const text = `${thrust < 0 ? 'Astern' : 'Thrust'} ${force} · ${Math.abs(knots).toFixed(1)} kn${knots < -0.05 ? ' astern' : ''}`;
    if (this.thrustText.textContent !== text) this.thrustText.textContent = text;
  }
}
