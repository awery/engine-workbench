import * as THREE from 'three';
import { meshAngle } from '../../core/geom';
import { MaterialKit } from '../../core/materials';
import { DEG, TAU, approach, clamp, clamp01, lerp } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { formatValue } from '../../core/units';
import { burnedGasColor, type GasShared, makeGasShared, updateGasShared } from '../shared/cylinderGas';
import { Figures } from '../shared/forceArrow';
import { FLOW, css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import * as L from './model/layout';
import * as mov from './model/moving';
import { BANK, COMPRESSION_HEIGHT, CRANK_DIR, CRANK_POS, CRANK_R, CROWN_IDC, EXHAUST_CRANK, INJECTION_ADVANCE, INLET_CRANK, N_CYL, RATED_POWER, ROW, ROW_Z, cycleAngleDeg, exhaustTravel, inletTravel, pinAngle } from './params';
import { BINS, type DelticSim, HEADER, TANK_CAPACITY } from './sim';
import { DelticFlows } from './view/flows';
import { DelticHud } from './view/hud';
import { POOL_UNIT, type Rig, buildRig, poolDepth, viewHeat } from './view/rig';

const AIR = new THREE.Color(0x3b8fe8);
const COOLING_AIR = 0x9fd0ff;
const S = L.SCALE;
/** a length of the engine, as the bench sees it */
const d = (metres: number) => +(metres * S).toFixed(4);
/** the train's axle turns no faster than this on the screen, rad/s */
const AXLE_LIMIT = 9;

export class DelticView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'air', label: 'Scavenge air', color: css(FLOW.air), defaultOn: true },
    { id: 'fuel', label: 'Fuel', color: css(FLOW.fuel), defaultOn: true },
    { id: 'exhaust', label: 'Exhaust gas', color: css(FLOW.exhaust), defaultOn: true },
    { id: 'oil', label: 'Oil', color: css(FLOW.oil), defaultOn: true },
    { id: 'coolant', label: 'Cooling water', color: css(FLOW.coolant), defaultOn: true },
    { id: 'cooling', label: 'Cooling air', color: css(COOLING_AIR), defaultOn: true },
    { id: 'spark', label: 'Electrical', color: css(FLOW.spark), defaultOn: true },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'cross',
      label: 'The triangle',
      description:
        'Cut across the engine through the first cylinder of each bank, seen from the blower. Three tubes, six pistons, a crankshaft in each corner. In each tube the pistons meet in the middle, where the fuel goes in; one uncovers the exhaust ports, the other the inlet ports. Watch the lowest crankshaft: it turns the other way. Slide the plane to walk through the engine.',
      planes: [{ normal: [0, 0, 1], offset: d(ROW_Z[0]) }],
      cutFixtures: true,
      range: [-0.34, 0.6],
      camera: { position: [0.04, 0.17, 1.84], target: [-0.24, 0.0, 0.32] },
    },
    {
      id: 'quarter',
      label: 'Quarter cut',
      description:
        'The right side sawn out from the blower as far as the third row of cylinders. One face is a cross section through that row, the other runs along the middle of the engine, through the collector drum and the hollow inside the triangle with its air trunks.',
      planes: [
        { normal: [0, 0, 1], offset: d(ROW_Z[2]) },
        { normal: [1, 0, 0], offset: 0 },
      ],
      wedge: true,
      cutFixtures: true,
      range: [-0.34, 0.55],
      camera: { position: [1.25, 0.8, 1.47], target: [-0.15, 0.08, 0.27] },
    },
    {
      id: 'bank',
      label: 'The upper bank',
      description:
        'Everything above the middle of the upper bank taken away, and the six cylinders seen from above, side by side. The exhaust pistons are on the left, the inlet pistons on the right; at any moment no two cylinders stand alike, for the six throws of a crankshaft are 60 degrees apart.',
      planes: [{ normal: [0, 1, 0], offset: d(L.OUT) }],
      cutFixtures: true,
      range: [-0.46, 0.7],
      camera: { position: [0.45, 1.82, 0.71], target: [-0.17, 0.14, 0.13] },
    },
    {
      id: 'long',
      label: 'Long section',
      description:
        'Cut in half along the middle, from the air filter to the commutator: the lower crankshaft in its seven bearings with the sump below, the six cylinders of the upper bank cut across where the fuel goes in, the collector drum with its stack, and on the right the phasing gears and the main generator behind them.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutFixtures: true,
      cutInternals: true,
      range: [-0.35, 0.42],
      camera: { position: [2.19, 0.44, 0.21], target: [-0.03, 0.13, 0.09] },
    },
    {
      id: 'gears',
      label: 'Phasing gears',
      description:
        'The generator and the back of the gear case taken away. From the big gear in the middle, which drives the generator, there is one gear to each of the upper crankshafts and two to the lower one: the extra gear is what turns that crankshaft backwards. Seen from the generator, clockwise looks anticlockwise.',
      planes: [{ normal: [0, 0, -1], offset: d(-(L.GEARCASE.z0 + L.GEARCASE.wall + 0.004)) }],
      cutFixtures: true,
      range: [0.33, 0.46],
      camera: { position: [0.68, 0.28, -1.66], target: [0.21, -0.01, -0.32] },
    },
    {
      id: 'blower',
      label: 'The blower',
      description:
        'The blower end opened up. The wheel has vanes on both sides and draws air through the filter in front and through the ring of screens behind. It throws the air into the round casing, and three pipes take it back into the trunks inside the triangle. Two thin shafts, one in each upper corner, bring the drive from the other end of the engine.',
      planes: [
        { normal: [1, 0, 0], offset: 0 },
        { normal: [0, 1, 0], offset: d(L.BLOWER_SHAFT.at[0].y) },
      ],
      wedge: true,
      cutFixtures: true,
      range: [-0.1, 0.1],
      camera: { position: [0.85, 0.6, 1.2], target: [-0.1, 0.07, 0.54] },
    },
  ];
  readonly cameraHome = { position: [1.59, 0.94, 2.15] as [number, number, number], target: [-0.28, 0.06, 0.1] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 450];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showOutput = true;
  showHud = true;

  private strobe = new Stroboscope(TAU);
  private flows: DelticFlows;
  private panel: DelticHud;
  private hudTimer = 0;
  private bins = new Array<number>(N_CYL).fill(0);
  private lastTime = 0;
  private blowerAngle = 0;
  private fanAngle = 0;
  private gridFanAngle = 0;
  private axleAngle = 0;
  /** how far the broken halves of a blower shaft have come apart, 0..1 */
  private apart = 0;
  private output: Figures;
  private trainOutput: Figures;
  private scratch = new THREE.Vector3();

  static async create(ctx: BenchContext, sim: DelticSim): Promise<DelticView> {
    const kit = new MaterialKit(ctx.cutaway);
    const shared = makeGasShared();
    const rig = await buildRig(ctx, kit, sim, shared);
    return new DelticView(ctx, sim, kit, rig, shared);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: DelticSim,
    private kit: MaterialKit,
    private rig: Rig,
    private gasShared: GasShared,
  ) {
    this.root = rig.root;
    ctx.stage.setFloorHeight(L.FLOOR * S);
    this.flows = new DelticFlows(ctx.flows, sim);
    this.output = new Figures(rig.readout, [0.5, 1]);
    this.trainOutput = new Figures(rig.trainReadout, [0.5, 1]);
    this.panel = new DelticHud(sim);
    this.hud = this.panel.element;
    this.options = [
      {
        id: 'strobe',
        label: 'Stroboscope',
        hint: 'At speed, show the motion slowed down so the pistons can be followed. Off: the parts move at their true speed.',
        get: () => this.strobe.enabled,
        set: (on) => (this.strobe.enabled = on),
      },
      {
        id: 'cycle',
        label: 'Cylinder display',
        hint: 'Show the pressure in the eighteen cylinders in the order they fire, and the displays of the triangle and the ports.',
        get: () => this.showHud,
        set: (on) => {
          this.showHud = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'output',
        label: 'Output read-out',
        hint: 'Show what the main generator delivers, over the resistors or over the driven axle, whichever takes it.',
        get: () => this.showOutput,
        set: (on) => (this.showOutput = on),
      },
    ];
    this.strobe.angle = sim.theta;
    this.lastTime = sim.time;
    viewHeat.generator = 0;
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
    if (sim.time < this.lastTime) viewHeat.generator = 0;
    this.lastTime = sim.time;
    const turning = Math.abs(sim.omega) > 1.5;

    const th = this.strobe.advance(sim.theta, sim.omega, frame);

    // ── three crankshafts and the gears that keep them in step ──
    const gears = L.gearAngles(th);
    rig.cranks.forEach((g, k) => (g.rotation.z = -CRANK_DIR[k] * th));
    rig.output.rotation.z = gears.output;
    rig.upperIdlers.forEach((m, k) => (m.rotation.z = gears.upper[k]));
    rig.lowerIdlers.forEach((m, k) => (m.rotation.z = gears.lower[k]));
    for (const g of rig.cams) g.rotation.z = -th;
    // the governor's hand on the fuel: the three racks slide together
    for (const r of rig.racks) r.position.z = (clamp01(sim.rack) - 0.5) * L.RACK.travel;

    // ── the blower turns far too fast to follow: it is shown slowly, faster the harder it works ──
    const bn = clamp01(sim.blowerW / 900);
    this.blowerAngle = (this.blowerAngle + dtLive * pace * TAU * (bn > 0.004 ? 0.25 + 2.2 * bn : 0)) % TAU;
    rig.blower.rotation.z = -this.blowerAngle;
    this.apart = approach(this.apart, sim.faults.blower ? 1 : 0, dtLive, 0.1);
    rig.drive.forEach((shaft, k) => {
      shaft.gears.rotation.z = gears.upper[k];
      shaft.blower.rotation.z = sim.faults.blower ? this.blowerAngle : gears.upper[k];
      shaft.gears.position.z = -0.018 * this.apart;
      shaft.blower.position.z = 0.018 * this.apart;
    });
    rig.fanStub.rotation.z = -th;
    if (sim.faults.fan) this.fanAngle = (this.fanAngle + dtLive * pace * TAU * 1.5 * clamp01(sim.fanSpeed)) % TAU;
    else this.fanAngle = th;
    rig.fan.rotation.z = -this.fanAngle;
    // the shaft's own axis points the other way along the engine
    rig.cardan.rotation.z = this.fanAngle;
    const onTrain = (sim.outputs.onTrain ?? 0) > 0.5;
    const load = clamp01(sim.loadPower / RATED_POWER);
    this.gridFanAngle = (this.gridFanAngle + dtLive * pace * TAU * 1.6 * (onTrain ? 0 : clamp01(load / 0.08))) % TAU;
    rig.gridFan.rotation.y = this.gridFanAngle;

    // ── the axle of the train ──
    const w = ((onTrain ? sim.v : 0) / L.WHEELS.r) * ts;
    this.axleAngle = (this.axleAngle + dtLive * AXLE_LIMIT * Math.tanh(w / AXLE_LIMIT)) % TAU;
    rig.axle.rotation.z = -this.axleAngle;
    rig.pinion.rotation.z = meshAngle(-this.axleAngle, L.MOTOR_GEAR.wheel.teeth, L.MOTOR_GEAR.pinion.teeth, Math.PI);

    // ── cylinders ──
    updateGasShared(this.gasShared, this.ctx.cutaway, dtLive);
    for (const c of rig.cylinders) {
      const i = c.index;
      const state = sim.cyl[i];
      const bank = BANK[i];
      const ca = cycleAngleDeg(th, i);
      const crownE = -0.6 + CROWN_IDC - exhaustTravel(ca * DEG);
      const crownI = 0.6 - CROWN_IDC + inletTravel(ca * DEG);
      c.exhaustPiston.position.x = crownE;
      c.inletPiston.position.x = crownI;
      this.placeRod(c.fork, EXHAUST_CRANK[bank], i, crownE - COMPRESSION_HEIGHT, th);
      this.placeRod(c.blade, INLET_CRANK[bank], i, crownI + COMPRESSION_HEIGHT, th);
      c.tappet.position.y = L.CAM.y + L.CAM.baseR + 0.0004 + mov.tappetLift(ca);

      // the charge, from the recorded trace of this cylinder at the angle shown
      const bin = Math.min(BINS - 1, Math.floor((ca / 360) * BINS));
      this.bins[i] = bin;
      let p = turning ? state.trP[bin] : state.p;
      let T = turning ? state.trT[bin] : state.T;
      if (!(p > 0)) {
        p = sim.amb.p;
        T = sim.amb.T;
      }
      const u = c.gasU;
      // kept just clear of the two crowns, so the surfaces do not fight
      c.gas.position.x = crownE + 0.0004;
      c.gas.scale.x = Math.max(1e-4, crownI - crownE - 0.0008);
      u.uFresh.value.copy(AIR).multiplyScalar(0.8 + 0.5 * clamp01((T - 300) / 700));
      burnedGasColor(T, u.uBurned.value);
      u.uResidual.value = clamp01(state.trBurned[bin] * 1.8);
      // the jets: how far they have got since the nozzle opened, and how hard they burn. From the side of the bore they have its whole width to cross.
      const since = (ca + INJECTION_ADVANCE) % 360;
      const firing = turning && since < 90;
      u.uReach.value = firing ? 0.3 + 1.55 * clamp01(since / 16) : 0;
      u.uSpray.value = firing && state.trSpray[bin] > 0 ? 1 : 0;
      // the trace is fuel burned per radian of crank, kg
      u.uFlame.value = firing ? clamp01(Math.sqrt(Math.max(0, state.trHeat[bin]) / 9e-4)) : 0;
      const rho = p / (287 * T);
      u.uAlpha.value = clamp(0.28 + 0.4 * clamp01(rho / 30) + 0.25 * clamp01((T - 900) / 1100), 0.25, 0.95);
    }

    // ── oil, water and fuel ──
    // a third of the oil is up in the engine while it runs
    const sump = L.OIL_POOL.height * lerp(1, 0.66, clamp01(sim.oilPressure / 4e5));
    rig.oil.scale.y = sump;
    const pool = poolDepth(sim.drumOil) / POOL_UNIT;
    rig.drumOil.visible = pool > 0.12;
    rig.drumOil.scale.set(Math.sqrt(Math.max(1e-3, pool)), Math.max(1e-3, pool), 1);
    const T = L.HEADER_TANK;
    const level = 0.86 * (T.y1 - T.y0 - 2 * T.wall) * clamp01(sim.water / HEADER);
    rig.water.scale.y = Math.max(1e-4, level);
    rig.water.visible = level > 2e-3;
    const fuelH = L.TANK_FUEL.fullHeight * clamp01(sim.tank / TANK_CAPACITY);
    rig.tankFuel.scale.y = Math.max(1e-4, fuelH);
    rig.tankFuel.visible = fuelH > 1e-3;

    viewHeat.generator = approach(viewHeat.generator, 60 * load, dtLive * frame.timeScale, 40);
    this.updateOutput(frame.units, onTrain);

    rig.kit.updateThermal(this.thermalRange);
    this.flows.update({ bins: this.bins, pace: live * pace });

    this.hudTimer -= dt;
    if (this.showHud && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.panel.update(frame.units, th, this.bins);
    }
  }

  dispose(): void {
    this.ctx.stage.setFloorHeight();
    this.kit.dispose();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.output.dispose();
    this.trainOutput.dispose();
    this.hud.remove();
  }

  /** A rod, from its crank pin to the pin of a piston that stands at `x` along the cylinder. */
  private placeRod(rod: THREE.Mesh, crank: number, cyl: number, x: number, theta: number): void {
    const a = pinAngle(crank, ROW[cyl], theta);
    const px = CRANK_POS[crank][0] + CRANK_R * Math.cos(a);
    const py = CRANK_POS[crank][1] + CRANK_R * Math.sin(a);
    const pin = this.scratch.set(x, 0, 0).applyQuaternion(this.rig.cylinders[cyl].group.quaternion).add(this.rig.cylinders[cyl].group.position);
    rod.position.x = px;
    rod.position.y = py;
    rod.rotation.z = Math.atan2(pin.y - py, pin.x - px);
  }

  /** What the generator is delivering, shown where it ends up: over the resistors, or over the axle it turns. */
  private updateOutput(units: UnitSystem, onTrain: boolean): void {
    const sim = this.sim;
    const cut = this.ctx.cutaway;
    const shown = (figures: Figures, at: THREE.Object3D, wanted: boolean): boolean => {
      const where = at.getWorldPosition(this.scratch);
      const show = this.showOutput && wanted && !(cut.cuts('fixture') && cut.isRemoved(where));
      figures.object.visible = show;
      return show;
    };
    const electric = () => `${formatValue(sim.loadPower, 'power', units)} · ${formatValue(sim.genVolts, 'voltage', units, 0)} · ${formatValue(sim.genAmps, 'current', units, 0)}`;
    if (shown(this.output, this.rig.readout, !onTrain && sim.loadPower > 5e3)) this.output.text = electric();
    if (shown(this.trainOutput, this.rig.trainReadout, onTrain)) this.trainOutput.text = `${formatValue(sim.v, 'landSpeed', units, 0)} · ${units === 'imperial' ? formatValue(sim.pull, 'force', units, 0) : `${(sim.pull / 1000).toFixed(0)} kN`}`;
  }
}
