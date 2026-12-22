import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { meshAngle } from '../../core/geom';
import { MaterialKit } from '../../core/materials';
import { DEG, TAU, approach, clamp, clamp01 } from '../../core/mathx';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { formatValue } from '../../core/units';
import { bladeTwist } from '../shared/propeller';
import { type GasShared, burnedGasColor, makeGasShared } from '../shared/cylinderGas';
import { FLOW, css } from '../shared/rigkit';
import { Stroboscope } from '../shared/strobe';
import * as acc from './model/accessories';
import * as lay from './model/layout';
import * as mov from './model/moving';
import * as rear from './model/rear';
import * as stand from './model/stand';
import { COMPRESSION_HEIGHT, CYL_ANGLE, DECK, FIRING_ORDER, N_CYL, PROP_RADIUS, camRingAngle, cycleAngleDeg, makeRodState, plugOfMagneto, rodKinematics, strokeOf, valveLift } from './params';
import { BINS, type RadialSim } from './sim';
import { FLOW_COLORS, RadialFlows } from './view/flows';
import { type Rig, buildRig } from './view/rig';

const FOUR_PI = 4 * Math.PI;
const AIR = new THREE.Color(0x3b8fe8);
const FUEL = new THREE.Color(FLOW.fuel);
const DEFAULT_FLOOR = -1.3;
const STROKE_LABEL = { intake: 'Intake', compression: 'Compression', power: 'Power', exhaust: 'Exhaust' } as const;
/** the blade angle the simulation quotes is at the 42-inch station; the blade is modelled flat at 75 % */
const STATION_TWIST = bladeTwist(1.0668 / PROP_RADIUS);
/** where each cylinder stands, as a clock face seen from the cockpit */
const CLOCK = ['top', 'upper right', 'right', 'lower right', 'bottom right', 'bottom left', 'lower left', 'left', 'upper left'];

interface CycleRow {
  row: HTMLElement;
  cursor: HTMLElement;
  name: HTMLElement;
  pressure: HTMLElement;
}

// the fixed points of the valve gear, in the cylinder frame
const KINDS = ['intake', 'exhaust'] as const;
const GEAR = {
  intake: valveGear('intake'),
  exhaust: valveGear('exhaust'),
};
function valveGear(kind: 'intake' | 'exhaust') {
  const spec = kind === 'intake' ? lay.INTAKE : lay.EXHAUST;
  const pivot = lay.rockerPivot(spec);
  const cup = lay.rockerCup(spec, kind).sub(pivot);
  return {
    head: lay.valveHead(spec),
    dir: lay.valveDir(spec),
    pivot,
    cup,
    seat: lay.tappetSeat(kind),
    tappetAt: lay.tappetSeat(kind).addScaledVector(lay.tappetDir(kind), -lay.CAM.tappetLength),
    tappetDir: lay.tappetDir(kind),
  };
}
const X_AXIS = new THREE.Vector3(1, 0, 0);

export class RadialView implements EngineView {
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
      id: 'front',
      label: 'Front section',
      description:
        'Cut through the plane of the cylinders and seen from the front: all nine pistons on the one crank pin, the master rod to cylinder 1 at the top and the eight link rods hinged on its flange. Each charge burns from two plugs, one in the front of its head and one in the back. Slide the plane forward to the cam ring and the tappets, or back into the supercharger section.',
      planes: [{ normal: [0, 0, 1], offset: 0 }],
      range: [-0.25, 0.34],
      camera: { position: [0.32, 0.22, 1.95], target: [0, 0, 0] },
    },
    {
      id: 'quarter',
      label: 'Quarter cut',
      description:
        'The front right quarter sawn out, as on a museum exhibit. The top cylinder is cut both ways: across its chamber, and lengthwise, through its two valves, their rockers and the ports. Below, the crankshaft runs forward through the nose past the cam ring.',
      planes: [
        { normal: [0, 0, 1], offset: 0 },
        { normal: [1, 0, 0], offset: 0 },
      ],
      wedge: true,
      range: [-0.1, 0.34],
      camera: { position: [1.15, 0.72, 1.25], target: [0, 0.12, 0] },
    },
    {
      id: 'long',
      label: 'Long section',
      description:
        'Cut in half along the crankshaft, moving parts, propeller and stand and all, seen from the side: the single crank throw with its counterweights, the master rod, the cam ring and its reduction gear in the nose, the impeller behind, the carburettor below it, and the top cylinder cut through both its valves. Slide the plane sideways to cut the other cylinders.',
      planes: [{ normal: [1, 0, 0], offset: 0 }],
      cutInternals: true,
      cutFixtures: true,
      range: [-0.3, 0.3],
      camera: { position: [1.85, 0.25, 0.35], target: [0, 0, 0.02] },
    },
    {
      id: 'blower',
      label: 'Supercharger',
      description:
        'The back of the engine sawn off through the supercharger section and seen from behind. The impeller, turning at ten times crank speed, flings the mixture through the curved vanes of the diffuser into the ring round them, which feeds the nine intake pipes. Slide the plane back to the impeller\'s gears and the accessories.',
      planes: [{ normal: [0, 0, -1], offset: 0.141 }],
      cutInternals: true,
      cutFixtures: true,
      range: [0.1, 0.36],
      camera: { position: [-0.42, 0.34, -1.15], target: [0, 0, -0.16] },
    },
    {
      id: 'cam',
      label: 'Cam ring',
      description:
        'The front of the nose taken off: the cam ring with its two tracks of four lobes, turning at one eighth of crank speed against the crankshaft, and the eighteen tappets standing round it in their guides.',
      planes: [{ normal: [0, 0, 1], offset: 0.19 }],
      cutInternals: true,
      range: [0.1, 0.34],
      camera: { position: [0.12, 0.16, 0.98], target: [0, 0.01, 0.15] },
    },
  ];
  readonly cameraHome = { position: [1.55, 0.7, 1.95] as [number, number, number], target: [0, -0.02, 0] as [number, number, number] };
  readonly thermalRange: [number, number] = [0, 800];
  readonly options: ViewOption[];
  readonly hud: HTMLElement;

  showThrust = true;
  showCycle = true;

  private strobe = new Stroboscope(FOUR_PI);
  private flows: RadialFlows;
  private rows: CycleRow[] = [];
  private hudTimer = 0;
  private bins = new Array<number>(N_CYL).fill(0);
  private live = Array.from({ length: N_CYL }, () => [false, false]);
  private primerSeen = 0;
  private primerT = 1;
  private wobbleSeen = 0;
  private wobbleT = 1;
  private flapPos = 0;
  private handlePos = 1;
  private jawPos = 0;
  private thrustLabel: CSS2DObject;
  private thrustText: HTMLElement;
  private rods = makeRodState();
  private prevBins = new Array<number>(N_CYL).fill(-1);
  private sparkLevel = Array.from({ length: N_CYL }, () => [0, 0]);
  private knockLevel = new Array<number>(N_CYL).fill(0);
  private lastTime = 0;
  private cupNow = new THREE.Vector3();
  private seatNow = new THREE.Vector3();
  private dirNow = new THREE.Vector3();

  static async create(ctx: BenchContext, sim: RadialSim): Promise<RadialView> {
    const kit = new MaterialKit(ctx.cutaway);
    const shared = makeGasShared();
    const rig = await buildRig(ctx, kit, sim, shared);
    return new RadialView(ctx, sim, kit, rig, shared);
  }

  private constructor(
    private ctx: BenchContext,
    private sim: RadialSim,
    private kit: MaterialKit,
    private rig: Rig,
    private gasShared: GasShared,
  ) {
    this.root = rig.root;
    this.flows = new RadialFlows(ctx.flows, sim);
    // the propeller reaches 1.3 m below the shaft: the floor goes lower
    ctx.stage.setFloorHeight(stand.FLOOR_Y);

    this.thrustText = document.createElement('div');
    this.thrustText.className = 'thrust-label';
    this.thrustLabel = new CSS2DObject(this.thrustText);
    this.thrustLabel.center.set(0.5, 1.4);
    rig.thrust.group.add(this.thrustLabel);

    this.hud = this.buildHud();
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
        label: 'Stroke display',
        hint: 'Show which stroke each cylinder is on, with its gas pressure, in the order they fire.',
        get: () => this.showCycle,
        set: (on) => {
          this.showCycle = on;
          this.hud.hidden = !on;
        },
      },
      {
        id: 'thrust',
        label: 'Thrust arrow',
        hint: 'Draw the propeller thrust as an arrow in front of the hub.',
        get: () => this.showThrust,
        set: (on) => (this.showThrust = on),
      },
    ];
    this.strobe.angle = sim.theta;
    this.primerSeen = sim.primerPushes;
    this.wobbleSeen = sim.wobbleCount;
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
    const dt = frame.dtReal;
    const live = frame.paused ? 0 : 1;
    // a reset puts the clock back: start the displays afresh
    if (sim.time < this.lastTime) this.prevBins.fill(-1);
    this.lastTime = sim.time;

    const th = this.strobe.advance(sim.theta, sim.omega, frame);

    // ── crank, master rod, link rods ──
    rig.rotor.rotation.z = th;
    const r = rodKinematics(th, this.rods);
    rig.master.position.set(r.pin.x, r.pin.y, 0);
    rig.master.rotation.z = Math.PI / 2 + r.masterAngle;
    for (let k = 1; k < N_CYL; k++) {
      const link = rig.links[k];
      link.position.set(r.knuckle[k].x, r.knuckle[k].y, 0);
      link.rotation.z = CYL_ANGLE[k] + Math.PI / 2 + r.rodAngle[k];
    }

    // ── cam ring and its drive ──
    rig.camRing.rotation.z = camRingAngle(th);
    rig.reductionGear.rotation.z = meshAngle(th, lay.CAM_DRIVE.crankTeeth, lay.CAM_DRIVE.gearTeeth, mov.reductionGearDir());

    // ── impeller and its gears: ten times crank speed ──
    const d = rear.IMP_DRIVE;
    const mid = meshAngle(th, d.crankTeeth, d.smallTeeth, rear.STUD_DIR);
    rig.intermediate.rotation.z = mid;
    rig.impeller.rotation.z = meshAngle(mid, d.bigTeeth, d.pinionTeeth, rear.STUD_DIR + Math.PI);

    // ── which plugs are being fired ──
    const sw = sim.inputs.ignition;
    const magL = (sw === 2 || sw === 3) && !sim.faults.magLeft;
    const magR = (sw === 1 || sw === 3 || !!sim.faults.hotMag) && !sim.faults.magRight;
    for (let i = 0; i < N_CYL; i++) {
      for (let plug = 0; plug < 2; plug++) {
        const byL = plugOfMagneto('L') === plug;
        this.live[i][plug] = (byL ? magL : magR) && sim.cyl[i].foul[plug] < 1;
      }
    }

    // ── cylinders ──
    const cut = this.ctx.cutaway;
    const pa = cut.planes[0];
    const pb = cut.planes[1];
    this.gasShared.uPlaneA.value.set(pa.normal.x, pa.normal.y, pa.normal.z, pa.constant);
    this.gasShared.uPlaneB.value.set(pb.normal.x, pb.normal.y, pb.normal.z, pb.constant);
    this.gasShared.uCut.value = !cut.active ? 0 : cut.wedge ? 2 : 1;
    this.gasShared.uTime.value += dt * live;

    for (const c of rig.cylinders) {
      const i = c.index;
      const state = sim.cyl[i];
      const ca = cycleAngleDeg(th, i);
      c.piston.position.x = r.s[i];
      const crownX = r.s[i] + COMPRESSION_HEIGHT;

      for (const v of c.valves) {
        const g = GEAR[v.kind];
        const lift = valveLift(v.spec, ca);
        v.valve.position.copy(g.head).addScaledVector(g.dir, -lift);
        v.spring.scale.x = 1 - lift / lay.VALVE.springLength;
        v.retainer.position.copy(lay.onValveAxis(v.spec, lay.VALVE.springSeat + lay.VALVE.springLength - lift));
        const turn = lay.rockerTurn(v.spec, lift);
        v.rocker.rotation.y = turn;
        const tl = lift / lay.CAM.ratio;
        v.tappet.position.copy(g.tappetAt).addScaledVector(g.tappetDir, tl);
        // the push rod stands in its tappet and reaches for the rocker's cup, wherever that has swung to
        const cos = Math.cos(turn);
        const sin = Math.sin(turn);
        this.cupNow.set(g.pivot.x + g.cup.x * cos + g.cup.z * sin, g.pivot.y + g.cup.y, g.pivot.z - g.cup.x * sin + g.cup.z * cos);
        this.seatNow.copy(g.seat).addScaledVector(g.tappetDir, tl);
        this.dirNow.subVectors(this.cupNow, this.seatNow).normalize();
        v.pushrod.position.copy(this.seatNow);
        v.pushrod.quaternion.setFromUnitVectors(X_AXIS, this.dirNow);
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
      // kept just clear of the crown and of the dome above, so the surfaces do not fight
      c.gas.position.x = crownX + 0.0004;
      c.gas.scale.x = Math.max(1e-4, DECK - crownX - 0.0004);
      u.uFresh.value.copy(AIR).lerp(FUEL, clamp01(phi / 1.5) * 0.72);
      // warm the colour of the unburned charge a little as compression heats it
      u.uFresh.value.multiplyScalar(0.8 + 0.5 * clamp01((T - 300) / 500));
      burnedGasColor(burning ? Math.max(T, 2350) : T, u.uBurned.value);
      u.uResidual.value = burning ? clamp01((burned - flame) / (1 - flame)) : clamp01(burned);
      if (burning) {
        // which plugs started this flame? look back along the trace for the sparks
        let mask = 0;
        for (let k = 0; k < 70 && mask !== 3; k++) mask |= state.trSpark[(bin - k + BINS) % BINS];
        if (mask === 0) mask = 3;
        // from both sides the flames meet in the middle; from one, the flame has the whole bore to cross
        const reach = (mask === 3 ? 0.09 : 0.14) * Math.pow(flame, 0.42);
        u.uFlameR.value.set(mask & 1 ? reach : -1, mask & 2 ? reach : -1);
        u.uGlow.value = Math.pow(Math.sin(Math.PI * flame), 0.35);
      } else {
        u.uFlameR.value.set(-1, -1);
        u.uGlow.value = 0;
      }
      const rho = p / (287 * T);
      u.uAlpha.value = clamp(0.3 + 0.45 * clamp01(rho / 11) + 0.3 * clamp01((T - 900) / 1300) * clamp01(burned * 2), 0.25, 0.95);

      // sparks and detonation: look at every trace bin passed since the last frame
      const prev = this.prevBins[i];
      let steps = prev < 0 ? 1 : (bin - prev + BINS) % BINS;
      if (steps > BINS / 2) steps = 1; // turning backwards
      if (steps > 60) steps = 60;
      for (let k = 0; k < steps; k++) {
        const b = (bin - k + BINS) % BINS;
        const bits = state.trSpark[b];
        if (bits & 1) this.sparkLevel[i][0] = 1;
        if (bits & 2) this.sparkLevel[i][1] = 1;
        if (state.trKnock[b]) this.knockLevel[i] = 1;
      }
      this.prevBins[i] = bin;
      for (let k = 0; k < 2; k++) {
        const lvl = this.sparkLevel[i][k];
        const sprite = c.sparks[k];
        sprite.visible = lvl > 0.03;
        (sprite.material as THREE.SpriteMaterial).opacity = lvl;
        sprite.scale.setScalar(0.035 + 0.04 * lvl);
        this.sparkLevel[i][k] = lvl * Math.exp(-dt / 0.07);
      }
      u.uKnock.value = this.knockLevel[i];
      this.knockLevel[i] *= Math.exp(-dt / 0.12);
    }

    // ── carburettor and air box ──
    rig.throttle.rotation.x = -(0.1 + 1.37 * clamp01(sim.inputs.throttle));
    const bowlH = rear.BOWL_FUEL.fullHeight * clamp01(sim.bowl);
    rig.bowlFuel.scale.y = Math.max(1e-4, bowlH);
    rig.bowlFuel.visible = bowlH > 5e-4;
    const ice = sim.carbIce;
    rig.ice[0].visible = ice > 0.06 && ice <= 0.3;
    rig.ice[1].visible = ice > 0.3 && ice <= 0.6;
    rig.ice[2].visible = ice > 0.6;
    this.flapPos = approach(this.flapPos, clamp01(sim.inputs.carbHeat), dt, 0.12);
    rig.heatFlap.rotation.x = this.flapPos * 1.42;

    // ── starter: its jaw moves forward into the crankshaft's and turns with it ──
    this.jawPos = approach(this.jawPos, sim.starterOn ? 1 : 0, dt * live, 0.06);
    rig.starterJaw.position.z = acc.STARTER.jawRest + (acc.STARTER.jawEngaged - acc.STARTER.jawRest) * this.jawPos;
    if (this.jawPos > 0.5) rig.starterJaw.rotation.z = th;

    // ── fuel system on the stand ──
    const fuelH = stand.TANK_FUEL.fullHeight * clamp01(sim.tank / 200);
    rig.tankFuel.scale.y = Math.max(1e-4, fuelH);
    rig.tankFuel.visible = fuelH > 1e-3;
    this.handlePos = approach(this.handlePos, sim.inputs.fuelValve > 0.5 ? 0 : 1, dt, 0.08);
    rig.valveHandle.rotation.z = (this.handlePos * Math.PI) / 2;
    if (sim.primerPushes !== this.primerSeen) {
      if (sim.primerPushes > this.primerSeen) this.primerT = 0;
      this.primerSeen = sim.primerPushes;
    }
    if (this.primerT < 1) this.primerT = Math.min(1, this.primerT + (dt * live) / 1.1);
    rig.primerKnob.position.z = stand.PRIMER.z - 0.02 - 0.035 * Math.sin(Math.PI * Math.min(1, this.primerT * 1.6));
    if (sim.wobbleCount !== this.wobbleSeen) {
      if (sim.wobbleCount > this.wobbleSeen) this.wobbleT = 0;
      this.wobbleSeen = sim.wobbleCount;
    }
    if (this.wobbleT < 1) this.wobbleT = Math.min(1, this.wobbleT + (dt * live) / 0.7);
    rig.wobbleHandle.rotation.z = 0.55 * Math.sin(2 * Math.PI * this.wobbleT);

    // ── propeller ──
    const beta = sim.pitch * DEG - STATION_TWIST;
    for (const b of rig.blades) b.rotation.y = beta;
    const trueRevs = (Math.abs(sim.omega) / TAU) * (frame.paused ? 0 : frame.timeScale);
    const disc = rig.propDisc.material as THREE.MeshBasicMaterial;
    disc.opacity = 0.13 * clamp01((trueRevs - 4) / 22);
    rig.propDisc.visible = trueRevs > 4;
    // a pale blur against a dark backdrop, a dark one against a pale backdrop
    disc.color.copy(this.ctx.stage.ink);
    this.updateThrust(frame.units);

    rig.kit.updateThermal(this.thermalRange);

    // ── flows ──
    const ts = frame.timeScale;
    this.flows.update({ bins: this.bins, pace: ts >= 1 ? 1 : Math.max(0.05, Math.pow(ts, 0.55)), primer: sim.primerSprayed ? this.primerT : 1, live: this.live, magnetos: [magL, magR] });

    this.hudTimer -= dt;
    if (this.showCycle && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.updateHud(th, frame.units);
    }
  }

  dispose(): void {
    this.kit.dispose();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    (this.rig.propDisc.material as THREE.MeshBasicMaterial).map?.dispose();
    this.thrustText.remove();
    this.hud.remove();
    this.ctx.stage.setFloorHeight(DEFAULT_FLOOR);
  }

  // ───────────────────────────── internals ─────────────────────────────

  private updateThrust(units: UnitSystem): void {
    const t = this.rig.thrust;
    const thrust = this.sim.prop.thrust;
    const show = this.showThrust && Math.abs(thrust) > 15;
    t.group.visible = show;
    this.thrustText.style.display = show ? '' : 'none';
    if (!show) return;
    const len = clamp((Math.abs(thrust) / 1000) * 0.07, 0.02, 0.8);
    t.shaft.scale.z = len;
    t.head.position.z = len;
    // thrust the wrong way round (a windmilling propeller) points aft
    t.group.rotation.y = thrust < 0 ? Math.PI : 0;
    if (thrust < 0) t.material.color.set(this.ctx.stage.lightness > 0.5 ? 0xa86400 : 0xfbb315);
    else t.material.color.copy(this.ctx.stage.ink);
    this.thrustLabel.position.set(0, 0, len + 0.09);
    const text = `${thrust < 0 ? 'Drag' : 'Thrust'} ${formatValue(Math.abs(thrust), 'force', units)}`;
    if (this.thrustText.textContent !== text) this.thrustText.textContent = text;
  }

  private buildHud(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'cycle-hud radial-hud';
    const title = document.createElement('div');
    title.className = 'cycle-title';
    title.textContent = 'Four-stroke cycle, in firing order';
    el.append(title);
    for (const i of FIRING_ORDER) {
      const row = document.createElement('div');
      row.className = 'cycle-row';
      const num = document.createElement('span');
      num.className = 'cycle-num';
      num.textContent = String(i + 1);
      num.title = `Cylinder ${i + 1}, ${CLOCK[i]} seen from the cockpit`;
      const bar = document.createElement('span');
      bar.className = 'cycle-bar';
      for (const st of ['intake', 'compression', 'power', 'exhaust']) {
        const seg = document.createElement('i');
        seg.className = `cycle-seg ${st}`;
        bar.append(seg);
      }
      const cursor = document.createElement('b');
      cursor.className = 'cycle-cursor';
      bar.append(cursor);
      const name = document.createElement('span');
      name.className = 'cycle-name';
      const pressure = document.createElement('span');
      pressure.className = 'cycle-p';
      row.append(num, bar, name, pressure);
      el.append(row);
      this.rows[i] = { row, cursor, name, pressure };
    }
    const legend = document.createElement('div');
    legend.className = 'cycle-legend';
    for (const st of ['intake', 'compression', 'power', 'exhaust'] as const) {
      const item = document.createElement('span');
      item.className = `cycle-key ${st}`;
      item.textContent = STROKE_LABEL[st];
      legend.append(item);
    }
    el.append(legend);
    return el;
  }

  private updateHud(th: number, units: UnitSystem): void {
    for (let i = 0; i < N_CYL; i++) {
      const r = this.rows[i];
      const ca = cycleAngleDeg(th, i);
      const stroke = strokeOf(ca);
      // the bar runs intake, compression, power, exhaust
      const pos = ((ca + 360) % 720) / 720;
      r.cursor.style.left = `${(pos * 100).toFixed(1)}%`;
      if (r.row.dataset.stroke !== stroke) {
        r.row.dataset.stroke = stroke;
        r.name.textContent = STROKE_LABEL[stroke];
      }
      const c = this.sim.cyl[i];
      const p = c.trP[this.bins[i]] > 0 ? c.trP[this.bins[i]] : this.sim.amb.p;
      const text = formatValue(p, 'pressure', units, 1);
      if (r.pressure.textContent !== text) r.pressure.textContent = text;
    }
  }
}
