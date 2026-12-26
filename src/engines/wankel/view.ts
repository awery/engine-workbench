import * as THREE from 'three';
import { meshAngle } from '../../core/geom';
import { MaterialKit } from '../../core/materials';
import { DEG, TAU, approach, clamp01, wrapSigned } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, ViewOption } from '../../core/types';
import { type GasShared, makeGasShared, updateGasShared } from '../shared/cylinderGas';
import { PetrolCharge } from '../shared/petrolCharge';
import { FLOW, css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import * as anc from './model/ancillaries';
import * as hsg from './model/housings';
import * as mov from './model/moving';
import * as std from './model/stand';
import { CYCLE_RAD, FLANKS, N_CH, N_ROTORS, PLUG, cycleDeg, journalAngle, rotorCentre } from './params';
import { BINS, INJ_ANGLE, OIL_CAPACITY, type WankelSim } from './sim';
import { WankelFlows } from './view/flows';
import { flameSpread } from './view/gas';
import { WankelHud } from './view/hud';
import { type Rig, buildRig, viewHeat } from './view/rig';

const COOLING_AIR = 0x9fd0ff;
const TANK_LITRES = 60;
/** Turbocharger speeds are far beyond what the eye can follow: shown at up to this many turns a second. */
const TURBO_SHOWN = 3.2;
const INJ_BIN = Math.floor((INJ_ANGLE / 1080) * BINS);

export class WankelView implements EngineView {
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
      id: 'rotor',
      label: 'Rotor and chambers',
      description:
        'The front housing taken off. The rotor rolls round in its housing, a third as fast as the shaft, and keeps all three corners on the wall. Each of its three flanks shuts in a chamber, and each chamber is on another stroke: fresh charge comes in at the upper left, is squeezed against the spark plugs on the right, burns, and leaves at the lower left.',
      planes: [{ normal: [0, 0, 1], offset: hsg.ROTOR_Z[0] + 0.037 }],
      cutFixtures: true,
      range: [-0.15, 0.24],
      camera: { position: [0.05, 0.05, 0.86], target: [-0.01, 0.005, 0.1] },
    },
    {
      id: 'cross',
      label: 'Cross section',
      description:
        'Cut across the middle of the front rotor housing, rotor and all: the lobe of the shaft in the middle of the rotor, off its own axis; the hollows in the rotor where oil is thrown about to cool it; the tub in each flank through which the flame passes the waist of the housing; the two spark plugs on the right, and the exhaust port at the lower left.',
      planes: [{ normal: [0, 0, 1], offset: hsg.ROTOR_Z[0] }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.15, 0.24],
      camera: { position: [0.03, 0.06, 0.82], target: [-0.02, 0.005, 0.06] },
    },
    {
      id: 'quarter',
      label: 'Quarter cut',
      description:
        'The right half of the front sawn off, as on a museum exhibit. One face cuts across the front rotor housing and shows the rotor in it, with its two plugs; the other runs lengthwise through the front housing. Move the cut back to uncover the rear rotor as well: it stands half a turn away from the front one.',
      planes: [
        { normal: [0, 0, 1], offset: 0.045 },
        { normal: [1, 0, 0], offset: 0.0 },
      ],
      wedge: true,
      cutFixtures: true,
      range: [-0.15, 0.24],
      camera: { position: [0.72, 0.5, 0.78], target: [0.0, 0.02, 0.03] },
    },
    {
      id: 'long',
      label: 'Long section',
      description:
        'Cut in half along the shaft, moving parts and all: the five housings held together like a sandwich, the two rotors on their lobes, one up and one down, each with its gear on the outside rolling round a fixed one, the balance weight and the oil pump in front, and the flywheel and the dynamometer behind.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.1, 0.12],
      camera: { position: [1.2, 0.3, 0.2], target: [0, -0.01, 0.1] },
    },
    {
      id: 'ports',
      label: 'Side intake port',
      description:
        'Cut through the housing between the two rotors, looking back at the rear one. The intake port is the window at the upper left: there is no valve in it. The flank of the rotor behind uncovers it and covers it again, and its shape is what sets the timing.',
      planes: [{ normal: [0, 0, 1], offset: -0.012 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.15, 0.24],
      camera: { position: [-0.2, 0.2, 0.74], target: [-0.12, 0.02, -0.02] },
    },
    {
      id: 'gears',
      label: 'Rotor gear',
      description:
        'Cut through the gears of the front rotor. The small one is bolted to the housing and never turns; the rotor’s own, with half as many teeth again, rolls round it. That is what holds the rotor to one turn for every three of the shaft.',
      planes: [{ normal: [0, 0, 1], offset: hsg.ROTOR_Z[0] + 0.029 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.15, 0.24],
      camera: { position: [0.02, 0.03, 0.52], target: [0.0, 0.0, 0.09] },
    },
    {
      id: 'turbo',
      label: 'Turbocharger',
      description: 'The turbocharger cut open along its shaft, from the side: the exhaust of both rotors enters the turbine at the back, and the compressor in front draws its air from the hose and sends it to the intercooler.',
      planes: [{ normal: [-1, 0, 0], offset: -anc.TURBO.x }],
      cutFixtures: true,
      range: [0.05, 0.4],
      camera: { position: [-0.95, 0.27, 0.42], target: [anc.TURBO.x + 0.02, anc.TURBO.y + 0.04, -0.04] },
    },
  ];
  readonly cameraHome = { position: [1.55, 0.78, 0.42] as [number, number, number], target: [-0.02, -0.03, -0.03] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 900];
  readonly hud: HTMLElement;
  readonly options: ViewOption[];

  showForce = true;
  showHud = true;

  private strobe = new Stroboscope(CYCLE_RAD);
  private flows: WankelFlows;
  private panel: WankelHud;
  private hudTimer = 0;
  private charge = new PetrolCharge({ cylinders: N_CH, cycle: 1080, reach: [1], spark: [0.02, 0.028] });
  private injectLevel = new Array<number>(N_ROTORS).fill(0);
  /** where each plug was over the flank when it lit the charge that is burning, rad from the middle of the flank */
  private litAt = Array.from({ length: N_CH }, () => [0, 0]);
  private lastTheta = 0;
  private lastTime = 0;
  private pumpAngle = 0;
  private altAngle = 0;
  private oilPumpAngle = 0;
  /** how far the oil pump's chain has run, m */
  private chainPos = 0;
  private fanAngle = 0;
  private turboAngle = 0;
  private pinionPos = 0;
  private linkMatrix = new THREE.Matrix4();
  private linkPoint = { x: 0, y: 0, a: 0 };

  static async create(ctx: BenchContext, sim: WankelSim): Promise<WankelView> {
    const kit = new MaterialKit(ctx.cutaway);
    const shared = makeGasShared();
    const rig = await buildRig(ctx, kit, sim, shared);
    return new WankelView(ctx, sim, kit, rig, shared);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: WankelSim,
    private kit: MaterialKit,
    private rig: Rig,
    private gasShared: GasShared,
  ) {
    this.root = rig.root;
    // this engine stands on a low test bed, not on the tall stand the bench's floor is set for
    ctx.stage.setFloorHeight(std.FLOOR_Y);
    this.flows = new WankelFlows(ctx.flows, sim);
    this.panel = new WankelHud(sim);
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
        label: 'Chamber display',
        hint: 'Show the stroke and pressure of each of the six chambers, the pressure through the cycle with the port timing, and the compression and seals.',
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
      this.injectLevel.fill(0);
      viewHeat.dyno = 0;
    }
    this.lastTime = sim.time;
    this.charge.begin(sim.time);

    const th = this.strobe.advance(sim.theta, sim.omega, frame);
    const turned = wrapSigned(th - this.lastTheta, CYCLE_RAD);
    this.lastTheta = th;

    // ── the shaft, the oil pump's chain, the belt and what it drives ──
    rig.shaft.rotation.z = -th;
    const chain = mov.PUMP_CHAIN;
    const pitch = chain.loop.length / chain.loop.links;
    // the pump's angle is kept apart: its teeth do not come round with the cycle of the engine
    this.oilPumpAngle = (this.oilPumpAngle + turned * chain.ratio) % TAU;
    rig.oilPumpWheel.rotation.z = -this.oilPumpAngle;
    this.chainPos = (this.chainPos + turned * chain.r) % chain.loop.length;
    const lp = this.linkPoint;
    const lm = this.linkMatrix;
    for (let i = 0; i < chain.loop.links; i++) {
      chain.loop.point(i * pitch + this.chainPos, lp);
      lm.makeRotationZ(lp.a);
      lm.setPosition(lp.x, lp.y, 0);
      rig.chain.setMatrixAt(i, lm);
    }
    rig.chain.instanceMatrix.needsUpdate = true;
    this.pumpAngle = (this.pumpAngle + (turned * mov.PULLEY.r) / anc.WATER_PUMP.pulleyR) % TAU;
    this.altAngle = (this.altAngle + (turned * mov.PULLEY.r) / anc.ALTERNATOR.pulleyR) % TAU;
    rig.pumpPulley.rotation.z = -this.pumpAngle;
    rig.altPulley.rotation.z = -this.altAngle;
    // the fan turns far too fast to follow: shown slowly, faster the harder it works
    this.fanAngle = (this.fanAngle + dtLive * pace * TAU * 1.4 * clamp01(sim.fanSpeed)) % TAU;
    rig.fan.rotation.z = -this.fanAngle;

    // ── turbocharger ──
    this.turboAngle = (this.turboAngle + dtLive * pace * TAU * TURBO_SHOWN * clamp01(sim.turbo.rpm / 140000)) % TAU;
    rig.turboRotor.rotation.z = -this.turboAngle;
    const wg = 0.85 * clamp01(sim.wastegate);
    rig.wastegate.rotation.x = wg;
    rig.wgLever.rotation.x = wg;
    const arm = 0.022;
    rig.wgRod.position.set(0, arm * (1 - Math.cos(wg)), -arm * Math.sin(wg));

    // ── the rotors, their seals and the gas round them ──
    updateGasShared(this.gasShared, this.ctx.cutaway, dtLive);
    for (const r of rig.rotors) {
      const q = r.index;
      const journal = journalAngle(th, q);
      const [x, y] = rotorCentre(journal);
      const turn = journal / 3;
      r.group.position.x = x;
      r.group.position.y = y;
      r.group.rotation.z = -turn;
      r.seals.forEach((s, k) => {
        s.whole.visible = !sim.rot[q].broken[k];
        s.broken.visible = sim.rot[q].broken[k];
      });
      r.gas.place(x, y, turn);
      for (let k = 0; k < FLANKS; k++) {
        const i = FLANKS * q + k;
        const c = sim.ch[i];
        const ca = cycleDeg(th, i);
        const look = r.gas.looks[k];
        this.charge.draw(i, ca, c, sim.amb, look, r.sparks[k], dt, (bin) => {
          if (bin === INJ_BIN && sim.fuelFlow > 1e-6) this.injectLevel[q] = 1;
        });
        // the plugs stand still while the flank moves past them: what they lit has gone along with it
        const lit = this.litAt[i];
        const bin = this.charge.bins[i];
        if (c.trFlame[bin] < 0.03 || c.trFlame[bin] > 0.99) {
          const from = (ca > 540 ? ca - 1080 : ca) / 3;
          lit[0] = PLUG.leading - (90 + from) * DEG;
          lit[1] = PLUG.trailing - (90 + from) * DEG;
        }
        const reach = look.uFlameR.value;
        r.gas.flame(k, flameSpread(lit[0], reach.x), flameSpread(lit[1], reach.y));
      }
      r.gas.commit();
    }
    const injecting = this.injectLevel.map((l) => (l > 0.05 ? l : 0));
    for (let q = 0; q < N_ROTORS; q++) this.injectLevel[q] *= Math.exp(-dt / 0.09);

    // ── throttle, starter, fluids ──
    rig.throttle.rotation.x = 0.06 + 1.45 * clamp01(sim.plate);
    this.pinionPos = approach(this.pinionPos, sim.starterOn ? 1 : 0, dtLive, 0.05);
    rig.pinion.position.z = anc.STARTER.pinionRest + (anc.STARTER.pinionEngaged - anc.STARTER.pinionRest) * this.pinionPos;
    if (this.pinionPos > 0.5) rig.pinion.rotation.z = meshAngle(-th, mov.FLYWHEEL.teeth, anc.PINION_TEETH, anc.STARTER.dir);

    // a litre or so of the oil is up in the engine and the cooler while it runs
    const inPan = sim.oilQty - 1.1 * clamp01(sim.oilPressure / 3e5);
    const oilH = hsg.OIL_POOL.full * clamp01(inPan / OIL_CAPACITY);
    rig.oil.scale.y = Math.max(1e-4, oilH);
    rig.oil.visible = oilH > 1e-3;
    const fuelH = std.TANK_FUEL.fullHeight * clamp01(sim.tank / TANK_LITRES);
    rig.tankFuel.scale.y = Math.max(1e-4, fuelH);
    rig.tankFuel.visible = fuelH > 1e-3;
    // the coolant swells into the bottle as it warms
    const swell = clamp01((sim.Tcool - 288) / 90);
    const bottleH = anc.BOTTLE.h * clamp01(sim.coolantLevel) * (0.3 + 0.4 * swell);
    rig.bottleCoolant.scale.y = Math.max(1e-4, bottleH);
    rig.bottleCoolant.visible = bottleH > 1e-3;

    // ── dynamometer ──
    const absorbed = Math.max(0, sim.dynoTorqueF * sim.omega);
    viewHeat.dyno = approach(viewHeat.dyno, 75 * clamp01(absorbed / 150e3), dtLive * frame.timeScale, 25);
    rig.dyno.update(frame.units, this.showForce, sim.dynoTorqueF, sim.dynoTorqueF * sim.omega);

    rig.kit.updateThermal(this.thermalRange);
    this.flows.update({ bins: this.charge.bins, inject: injecting, pace: live * pace });

    this.hudTimer -= dt;
    if (this.showHud && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.panel.update(frame.units, th, this.charge.bins);
    }
  }

  dispose(): void {
    this.ctx.stage.setFloorHeight();
    this.kit.dispose();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    for (const r of this.rig.rotors) (r.gas.mesh.material as THREE.Material).dispose();
    this.rig.dyno.dispose();
    this.hud.remove();
  }
}
