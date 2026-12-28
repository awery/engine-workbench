import * as THREE from 'three';
import { meshAngle } from '../../core/geom';
import { MaterialKit } from '../../core/materials';
import { DEG, TAU, approach, clamp, clamp01 } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { formatValue } from '../../core/units';
import * as acc from './model/accessories';
import * as crank from './model/crank';
import * as cc from './model/crankcase';
import { CYL } from './model/cylinder';
import * as ind from './model/induction';
import * as stand from './model/stand';
import { CAM_Y, CRANK_R, DECK, PIN_PHASE, ROCKER_RATIO, ROD, ROOF, SIDE, cycleAngleDeg, pistonTravel, plugOfMagneto, valveLift } from './params';
import { type FlatFourSim } from './sim';
import { FLOW_COLORS, FlatFourFlows } from './view/flows';
import { type GasShared, makeGasShared, updateGasShared } from '../shared/cylinderGas';
import { HeatPanel, type HeatRow } from '../shared/heatPanel';
import { div } from '../shared/hudDom';
import { HudFit, STROBE_LABEL } from '../shared/hudFit';
import { PetrolCharge } from '../shared/petrolCharge';
import { css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import { StrokeTable } from '../shared/strokeTable';
import { type Rig, buildRig } from './view/rig';

const FOUR_PI = 4 * Math.PI;

const HEAT: HeatRow[] = [
  { kind: 'useful', label: 'Propeller shaft', hint: 'Work that reaches the propeller. It is best with the mixture leaned a little.' },
  { kind: 'lost', label: 'Friction', hint: 'Piston rings, bearings, cams and pumps. At idle it takes about as much as the propeller does.' },
  { kind: 'cooling', label: 'Fins and oil', hint: 'Heat that the gas gives to the cylinder walls. The air between the fins takes most of it, the oil the rest.' },
  { kind: 'exhaust', label: 'Exhaust gas', hint: 'Heat still in the gas as it leaves the cylinders. The cabin and carburettor heaters borrow a little of it.' },
  { kind: 'unburned', label: 'Not burned', hint: 'With a rich mixture there is more fuel than air to burn it, and the rest leaves half burned. Pull the mixture lever back and this bar shrinks. At full power the waste is wanted: it keeps the cylinders cool.' },
];

export class FlatFourView implements EngineView {
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[] = [
    { id: 'air', label: 'Induction air', color: css(FLOW_COLORS.air), defaultOn: true },
    { id: 'fuel', label: 'Fuel', color: css(FLOW_COLORS.fuel), defaultOn: true },
    { id: 'exhaust', label: 'Exhaust gas', color: css(FLOW_COLORS.exhaust), defaultOn: true },
    { id: 'oil', label: 'Oil', color: css(FLOW_COLORS.oil), defaultOn: true },
    { id: 'spark', label: 'Ignition', color: css(FLOW_COLORS.spark), defaultOn: true },
    { id: 'wash', label: 'Propeller slipstream', color: css(FLOW_COLORS.wash), defaultOn: true },
    { id: 'cooling', label: 'Cooling air', color: css(FLOW_COLORS.cooling), defaultOn: false },
  ];
  readonly cutPresets: CutPreset[] = [
    {
      id: 'quarter',
      label: 'Quarter cut',
      description: 'A wedge taken out of the upper left of the engine, as on a museum exhibit. The right bank stays whole for comparison.',
      planes: [
        { normal: [1, 0, 0], offset: -0.03 },
        { normal: [0, 1, 0], offset: 0 },
      ],
      wedge: true,
      range: [-0.13, 0.3],
      camera: { position: [1.05, 0.9, 0.95], target: [0.08, -0.03, 0] },
    },
    {
      id: 'plan',
      label: 'Plan section',
      description: 'Cut level with the crankshaft and seen from above: both banks with their pistons, valves and ports, and the four crank throws.',
      planes: [{ normal: [0, 1, 0], offset: 0 }],
      range: [-0.12, 0.2],
      camera: { position: [0.3, 1.45, 0.5], target: [0, 0, 0] },
    },
    {
      id: 'cross',
      label: 'Cross section',
      description: 'Cut across the engine through the intake valve of cylinder 1: cam, tappet, push rod, rocker, valve and port in one plane.',
      planes: [{ normal: [0, 0, 1], offset: 0.153 }],
      cutFixtures: true,
      range: [-0.2, 0.3],
      camera: { position: [-0.66, 0.46, 1.02], target: [-0.16, 0, 0.1] },
    },
    {
      id: 'long',
      label: 'Long section',
      description: 'Cut along the crankshaft: crank, camshaft, sump, plenum and carburettor in side view. Slide the plane outward to slice through the left cylinders.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      range: [-0.1, 0.42],
      camera: { position: [1.5, 0.28, 0.25], target: [0, -0.06, -0.02] },
    },
    {
      id: 'gears',
      label: 'Gear train',
      description: 'The rear cover and accessories removed: the timing gears, the magneto drives and the oil pump.',
      planes: [{ normal: [0, 0, -1], offset: 0.207 }],
      cutFixtures: true,
      range: [0.1, 0.3],
      camera: { position: [-0.42, 0.32, -0.9], target: [0, 0.04, -0.2] },
    },
  ];
  readonly cameraHome = { position: [1.6, 0.75, 2.0] as [number, number, number], target: [0, -0.06, 0.05] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 800];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showThrust = true;
  showCycle = true;

  private strobe = new Stroboscope(FOUR_PI);
  private flows: FlatFourFlows;
  private strokes!: StrokeTable;
  private heat!: HeatPanel;
  private fit!: HudFit;
  private hudTimer = 0;
  private live: boolean[][] = [
    [false, false],
    [false, false],
    [false, false],
    [false, false],
  ];
  private charge = new PetrolCharge({ cylinders: 4, reach: [0.15, 0.1], spark: [0.035, 0.04] });
  private primerSeen = 0;
  private primerT = 1;
  private doorPos = 0;
  private handlePos = 1;
  private pinionPos = 0;
  private gearAngle = new Map<string, number>();
  private pushrodTilt: number;
  private socketX0: number;

  static async create(ctx: BenchContext, sim: FlatFourSim): Promise<FlatFourView> {
    const kit = new MaterialKit(ctx.cutaway);
    const shared = makeGasShared();
    const rig = await buildRig(ctx, kit, sim, shared);
    return new FlatFourView(ctx, sim, kit, rig, shared);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: FlatFourSim,
    private kit: MaterialKit,
    private rig: Rig,
    private gasShared: GasShared,
  ) {
    this.root = rig.root;
    this.flows = new FlatFourFlows(ctx.flows, rig, sim);
    this.socketX0 = crank.CAM.baseR + crank.TAPPET.length - 0.006;
    this.pushrodTilt = Math.atan2(CYL.rockerSocketY - CAM_Y, CYL.rockerSocketX - this.socketX0);

    this.hud = this.buildHud();
    this.options = [
      {
        id: 'strobe',
        label: 'Stroboscope',
        hint: 'At speed, show the motion slowed down so the four strokes can be followed. Off: the parts move at their true speed.',
        get: () => this.strobe.enabled,
        set: (on) => (this.strobe.enabled = on),
      },
      {
        id: 'cycle',
        label: 'Stroke display',
        hint: 'Show which stroke each cylinder is on, with its gas pressure, and where the heat of the petrol goes.',
        get: () => this.showCycle,
        set: (on) => {
          this.showCycle = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'thrust',
        label: 'Thrust arrow',
        hint: 'Draw the propeller thrust as an arrow at the hub.',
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

    const th = this.strobe.advance(sim.theta, sim.omega, frame);

    // ── rotating parts ──
    rig.rotor.rotation.z = th;
    rig.camPivot.rotation.z = crank.camAngle(th);
    this.gearAngle.set('crank', th);
    for (const g of crank.GEARS) {
      if (!g.drivenBy) continue;
      const driver = crank.GEARS.find((x) => x.id === g.drivenBy)!;
      const a = meshAngle(this.gearAngle.get(driver.id) ?? 0, driver.teeth, g.teeth, Math.atan2(g.y - driver.y, g.x - driver.x));
      this.gearAngle.set(g.id, a);
      rig.gears.get(g.id)!.rotation.z = a;
    }

    // ── which plugs are being fired ──
    const sw = sim.inputs.ignition;
    const magL = (sw === 2 || sw === 3 || sw === 4) && !sim.faults.magLeft;
    const magR = (sw === 1 || sw === 3) && !sim.faults.magRight;
    for (let i = 0; i < 4; i++) {
      for (let plug = 0; plug < 2; plug++) {
        const byL = plugOfMagneto('L', i) === plug;
        this.live[i][plug] = (byL ? magL : magR) && sim.cyl[i].foul[plug] < 1;
      }
    }

    // ── cylinders ──
    this.charge.begin(sim.time);
    updateGasShared(this.gasShared, this.ctx.cutaway, dt * live);

    for (const c of rig.cylinders) {
      const i = c.index;
      const state = sim.cyl[i];
      const ca = cycleAngleDeg(th, i);
      const crownX = DECK - pistonTravel(ca * DEG);
      c.piston.position.x = crownX;

      const a = th + PIN_PHASE[i];
      const alpha = SIDE[i] > 0 ? a : Math.PI - a;
      const px = CRANK_R * Math.cos(alpha);
      const py = CRANK_R * Math.sin(alpha);
      c.rod.position.set(px, py, 0);
      c.rod.rotation.z = Math.atan2(-py, Math.sqrt(ROD * ROD - py * py));

      for (const v of c.valves) {
        let lift = valveLift(v.spec, ca);
        if (i === 1 && v.kind === 'exhaust' && sim.faults.stuckValve) lift = Math.max(lift, 0.004);
        v.valve.position.x = ROOF - lift;
        const retainerX = ROOF + CYL.valveLength - 0.009 - lift;
        v.retainer.position.x = retainerX;
        v.spring.scale.x = (retainerX - 0.002 - CYL.springSeat) / CYL.springLength;
        v.rocker.rotation.z = -lift / CYL.rockerPivotY;
        const tl = lift / ROCKER_RATIO;
        v.tappet.position.x = crank.CAM.baseR + tl;
        v.pushrod.position.x = this.socketX0 + tl;
        v.pushrod.rotation.z = this.pushrodTilt;
      }

      // kept just clear of the crown and the roof, so the surfaces do not fight
      c.gas.position.x = crownX + 0.0005;
      c.gas.scale.x = Math.max(0.001, ROOF - crownX - 0.001);
      this.charge.draw(i, ca, state, sim.amb, c.gasU, c.sparks, dt);
    }

    // ── carburettor, air box, fluids ──
    rig.throttle.rotation.x = -(0.1 + 1.37 * clamp01(sim.inputs.throttle));
    const bowlH = ind.BOWL_FUEL.fullHeight * clamp01(sim.bowl);
    rig.bowlFuel.scale.y = Math.max(1e-4, bowlH);
    rig.bowlFuel.visible = bowlH > 5e-4;
    rig.float.position.y = ind.BOWL_FUEL.floor + Math.max(0.011, bowlH - 0.004);
    this.doorPos = approach(this.doorPos, clamp01(sim.inputs.carbHeat), dt, 0.12);
    rig.hotDoor.rotation.x = Math.PI + (this.doorPos * Math.PI) / 2;
    rig.coldDoor.rotation.x = Math.PI / 2 + (this.doorPos * Math.PI) / 2;
    const iceLevel = sim.carbIce;
    rig.ice[0].visible = iceLevel > 0.06 && iceLevel <= 0.3;
    rig.ice[1].visible = iceLevel > 0.3 && iceLevel <= 0.6;
    rig.ice[2].visible = iceLevel > 0.6;

    const oilH = cc.OIL_BOX.fullHeight * clamp01(sim.oilQty / 7.5);
    rig.oilSides.scale.y = Math.max(1e-4, oilH);
    const over = cc.OIL_BOX.floor + oilH - cc.PLENUM.y1;
    rig.oilTop.visible = over > 5e-4;
    rig.oilTop.scale.y = Math.max(1e-4, over);
    const fuelH = stand.TANK_FUEL.fullHeight * clamp01(sim.tank / 40);
    rig.tankFuel.scale.y = Math.max(1e-4, fuelH);
    rig.tankFuel.visible = fuelH > 1e-3;

    this.handlePos = approach(this.handlePos, sim.inputs.fuelValve > 0.5 ? 0 : 1, dt, 0.08);
    rig.valveHandle.rotation.z = (this.handlePos * Math.PI) / 2;
    if (sim.primerPushes !== this.primerSeen) {
      if (sim.primerPushes > this.primerSeen) this.primerT = 0;
      this.primerSeen = sim.primerPushes;
    }
    if (this.primerT < 1) this.primerT = Math.min(1, this.primerT + (dt * live) / 1.1);
    rig.primerKnob.position.z = stand.PRIMER.z + 0.02 + 0.035 * Math.sin(Math.PI * Math.min(1, this.primerT * 1.6));

    // ── starter ──
    this.pinionPos = approach(this.pinionPos, sim.starterOn ? 1 : 0, dt * live, 0.05);
    rig.pinion.position.z = acc.STARTER.pinionRest + (acc.STARTER.pinionEngaged - acc.STARTER.pinionRest) * this.pinionPos;
    if (this.pinionPos > 0.5) rig.pinion.rotation.z = meshAngle(th, crank.RING_GEAR.teeth, acc.PINION_TEETH, Math.atan2(acc.STARTER.y, acc.STARTER.x));

    // ── propeller ──
    for (const b of rig.blades) b.rotation.y = sim.pitch * DEG;
    const trueRevs = (Math.abs(sim.omega) / TAU) * (frame.paused ? 0 : frame.timeScale);
    rig.propDisc.update(trueRevs, this.ctx.stage.ink);
    this.updateThrust(frame.units);

    rig.kit.updateThermal(this.thermalRange);

    // ── flows ──
    const ts = frame.timeScale;
    this.flows.update({ bins: this.charge.bins, pace: ts >= 1 ? 1 : Math.max(0.05, Math.pow(ts, 0.55)), primer: sim.primerSprayed ? this.primerT : 1, live: this.live });

    this.hudTimer -= dt;
    if (this.showCycle && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.strokes.update(frame.units, this.sim, this.charge.bins, (cyl) => cycleAngleDeg(th, cyl));
      this.fit.update(false);
      const q = sim.heat.watts;
      this.heat.update(sim.time, [q.shaft, q.friction, q.walls, q.exhaust, q.unburned], q.fuel);
    }
  }

  dispose(): void {
    this.kit.dispose();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.rig.propDisc.dispose();
    this.rig.thrust.dispose();
    this.hud.remove();
  }

  // ───────────────────────────── internals ─────────────────────────────

  private updateThrust(units: UnitSystem): void {
    const thrust = this.sim.prop.thrust;
    const length = clamp((Math.abs(thrust) / 1000) * 0.1, 0.02, 0.7);
    // thrust the wrong way round (a windmilling or reversed propeller) points aft
    this.rig.thrust.group.rotation.y = thrust < 0 ? Math.PI : 0;
    this.rig.thrust.update({
      shown: this.showThrust && Math.abs(thrust) > 15,
      length,
      against: thrust < 0,
      figuresAt: [0, 0, length + 0.09],
      text: () => `${thrust < 0 ? 'Drag' : 'Thrust'} ${formatValue(Math.abs(thrust), 'force', units)}`,
    });
  }

  private buildHud(): HTMLElement {
    const root = div('cycle-hud');
    this.strokes = new StrokeTable(root, {
      title: 'Four-stroke cycle',
      order: [0, 1, 2, 3],
      label: (cyl) => String(cyl + 1),
      hint: (cyl) => `Cylinder ${cyl + 1} (${SIDE[cyl] > 0 ? 'left' : 'right'} bank)`,
    });
    this.heat = new HeatPanel(root, 'petrol', HEAT, 4e3);
    this.fit = new HudFit(root, ['hud-tight'], STROBE_LABEL, this.heat);
    return root;
  }
}
