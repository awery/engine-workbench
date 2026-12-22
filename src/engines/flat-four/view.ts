import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { meshAngle } from '../../core/geom';
import { MaterialKit } from '../../core/materials';
import { DEG, TAU, approach, clamp, clamp01 } from '../../core/mathx';
import { incandescence, thermalColor, thermalPosition } from '../../core/thermal';
import type { BenchContext, CutPreset, EngineView, FlowGroupSpec, FrameInfo, UnitSystem, ViewOption } from '../../core/types';
import { formatValue } from '../../core/units';
import * as acc from './model/accessories';
import * as crank from './model/crank';
import * as cc from './model/crankcase';
import { CYL } from './model/cylinder';
import * as ind from './model/induction';
import * as stand from './model/stand';
import { CAM_Y, CRANK_R, DECK, PIN_PHASE, ROCKER_RATIO, ROD, ROOF, SIDE, cycleAngleDeg, pistonTravel, plugOfMagneto, strokeOf, valveLift } from './params';
import { BINS, type FlatFourSim } from './sim';
import { FLOW_COLORS, css } from './view/colors';
import { FlatFourFlows } from './view/flows';
import { burnedGasColor, makeGasShared } from '../shared/cylinderGas';
import { type Rig, buildRig } from './view/rig';

const FOUR_PI = 4 * Math.PI;
const AIR = new THREE.Color(0x3b8fe8);
const FUEL = new THREE.Color(FLOW_COLORS.fuel);
const tmp = new THREE.Color();
const STROKE_LABEL = { intake: 'Intake', compression: 'Compression', power: 'Power', exhaust: 'Exhaust' } as const;

/** Signed shortest difference a - b on a circle of the given size. */
function wrapSigned(d: number, period: number): number {
  d %= period;
  if (d > period / 2) d -= period;
  else if (d < -period / 2) d += period;
  return d;
}

interface CycleRow {
  row: HTMLElement;
  cursor: HTMLElement;
  name: HTMLElement;
  pressure: HTMLElement;
}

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

  /** crank angle being shown, rad, 0..4pi */
  viewTheta = 0;
  /** slow the motion shown when the engine turns too fast for the eye */
  stroboscope = true;
  showThrust = true;
  showCycle = true;

  private strobing = false;
  /** while easing back onto the true angle: how far the drawing still is from it, rad */
  private viewLag: number | null = null;
  private shownRevPerSec = 0;
  private thermalOn = false;
  private gasShared = makeGasShared();
  private flows: FlatFourFlows;
  private rows: CycleRow[] = [];
  private hudTimer = 0;
  private prevBins = [-1, -1, -1, -1];
  private sparkLevel = [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0],
  ];
  private knockLevel = [0, 0, 0, 0];
  private live: boolean[][] = [
    [false, false],
    [false, false],
    [false, false],
    [false, false],
  ];
  private bins = [0, 0, 0, 0];
  private primerSeen = 0;
  private primerT = 1;
  private doorPos = 0;
  private handlePos = 1;
  private pinionPos = 0;
  private thrustLabel: CSS2DObject;
  private thrustText: HTMLElement;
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
    shared: ReturnType<typeof makeGasShared>,
  ) {
    this.gasShared = shared;
    this.root = rig.root;
    this.flows = new FlatFourFlows(ctx.flows, rig, sim);
    this.socketX0 = crank.CAM.baseR + crank.TAPPET.length - 0.006;
    this.pushrodTilt = Math.atan2(CYL.rockerSocketY - CAM_Y, CYL.rockerSocketX - this.socketX0);

    // thrust read-out that rides on the arrow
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
        hint: 'At speed, show the motion slowed down so the four strokes can be followed. Off: the parts move at their true speed.',
        get: () => this.stroboscope,
        set: (on) => (this.stroboscope = on),
      },
      {
        id: 'cycle',
        label: 'Stroke display',
        hint: 'Show which stroke each cylinder is on, with its gas pressure.',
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
    this.viewTheta = sim.theta;
    this.update({ dtReal: 0, timeScale: 1, paused: true, units: 'metric' });
  }

  statusText(): string {
    if (!this.strobing) return '';
    const real = Math.abs(this.sim.omega) * 9.5493;
    const shown = Math.abs(this.shownRevPerSec) * 60;
    return `Stroboscope: ${Math.round(real / 10) * 10} rpm shown at ${Math.round(shown / 10) * 10} rpm`;
  }

  setThermalView(on: boolean): void {
    if (this.thermalOn === on) return;
    this.thermalOn = on;
    if (!on) {
      for (const b of this.rig.thermal) {
        const m = b.mat;
        m.color.copy(m.userData.baseColor as THREE.Color);
        m.emissive.copy(m.userData.baseEmissive as THREE.Color);
        m.emissiveIntensity = m.userData.baseEmissiveIntensity as number;
        m.metalness = b.metalness;
        m.roughness = b.roughness;
      }
    }
  }

  update(frame: FrameInfo): void {
    const sim = this.sim;
    const rig = this.rig;
    const dt = frame.dtReal;
    const live = frame.paused ? 0 : 1;

    this.advanceViewAngle(frame);
    const th = this.viewTheta;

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
      // kept just clear of the crown and the roof, so the surfaces do not fight
      c.gas.position.x = crownX + 0.0005;
      c.gas.scale.x = Math.max(0.001, ROOF - crownX - 0.001);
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
        const reach = (mask === 3 ? 0.1 : 0.15) * Math.pow(flame, 0.42);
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
    (rig.propDisc.material as THREE.MeshBasicMaterial).opacity = 0.13 * clamp01((trueRevs - 4) / 22);
    rig.propDisc.visible = trueRevs > 4;
    // a pale blur against a dark backdrop, a dark one against a pale backdrop
    (rig.propDisc.material as THREE.MeshBasicMaterial).color.copy(this.ctx.stage.ink);
    this.updateThrust(frame.units);

    // ── temperatures ──
    if (this.thermalOn) {
      const [lo, hi] = this.thermalRange;
      for (const b of rig.thermal) {
        thermalColor(thermalPosition(b.temp(sim), lo, hi), tmp);
        b.mat.color.copy(tmp);
        b.mat.emissive.copy(tmp).multiplyScalar(0.5);
        b.mat.emissiveIntensity = 1;
        b.mat.metalness = 0;
        b.mat.roughness = 0.9;
      }
    } else {
      for (const b of rig.thermal) {
        if (!b.glows) continue;
        incandescence(b.temp(sim), b.mat.emissive);
        b.mat.emissiveIntensity = 1.6;
      }
    }

    // ── flows ──
    const ts = frame.timeScale;
    this.flows.update({ bins: this.bins, pace: ts >= 1 ? 1 : Math.max(0.05, Math.pow(ts, 0.55)), primer: sim.primerSprayed ? this.primerT : 1, live: this.live });

    this.hudTimer -= dt;
    if (this.showCycle && (this.hudTimer <= 0 || frame.paused)) {
      this.hudTimer = 0.05;
      this.updateHud(frame.units);
    }
  }

  dispose(): void {
    this.kit.dispose();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.thrustText.remove();
    this.hud.remove();
  }

  // ───────────────────────────── internals ─────────────────────────────

  /**
   * Decide which crank angle to draw. Slow enough, the view follows the
   * simulation exactly. Too fast for the eye (and for a 60 Hz screen), it
   * free-runs at a comfortable speed instead, like a stroboscope, and each
   * cylinder shows what the simulation recorded at that angle on its last cycle.
   */
  private advanceViewAngle(frame: FrameInfo): void {
    const sim = this.sim;
    const ts = frame.paused ? 0 : frame.timeScale;
    const revs = (sim.omega / TAU) * ts; // rev/s as it would appear on screen
    const limit = this.stroboscope ? 1.6 : Infinity;
    if (Math.abs(revs) <= limit) {
      // the difference is carried from frame to frame: measured afresh it would include the crank's own motion, and never die away
      let err = this.strobing ? (this.viewLag ?? wrapSigned(this.viewTheta - sim.theta, FOUR_PI)) : 0;
      if (this.strobing && Math.abs(err) > 0.03 && frame.dtReal > 0) {
        // ease back onto the true angle
        err *= Math.exp(-frame.dtReal / 0.1);
        this.viewLag = err;
      } else {
        err = 0;
        this.strobing = false;
        this.viewLag = null;
      }
      this.viewTheta = (((sim.theta + err) % FOUR_PI) + FOUR_PI) % FOUR_PI;
      this.shownRevPerSec = revs;
    } else {
      this.strobing = true;
      this.viewLag = null;
      const a = Math.abs(revs);
      const shown = (limit + 0.9 * Math.log(1 + (a - limit) / limit)) * Math.sign(revs);
      this.shownRevPerSec = shown;
      this.viewTheta = (((this.viewTheta + shown * TAU * frame.dtReal) % FOUR_PI) + FOUR_PI) % FOUR_PI;
    }
  }

  private updateThrust(units: UnitSystem): void {
    const t = this.rig.thrust;
    const thrust = this.sim.prop.thrust;
    const show = this.showThrust && Math.abs(thrust) > 15;
    t.group.visible = show;
    this.thrustText.style.display = show ? '' : 'none';
    if (!show) return;
    const len = clamp((Math.abs(thrust) / 1000) * 0.1, 0.02, 0.7);
    t.shaft.scale.z = len;
    t.head.position.z = len;
    // thrust the wrong way round (a windmilling or reversed propeller) points aft
    t.group.rotation.y = thrust < 0 ? Math.PI : 0;
    if (thrust < 0) t.material.color.set(this.ctx.stage.lightness > 0.5 ? 0xa86400 : 0xfbb315);
    else t.material.color.copy(this.ctx.stage.ink);
    this.thrustLabel.position.set(0, 0, len + 0.09);
    const text = `${thrust < 0 ? 'Drag' : 'Thrust'} ${formatValue(Math.abs(thrust), 'force', units)}`;
    if (this.thrustText.textContent !== text) this.thrustText.textContent = text;
  }

  private buildHud(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'cycle-hud';
    const title = document.createElement('div');
    title.className = 'cycle-title';
    title.textContent = 'Four-stroke cycle';
    el.append(title);
    for (let i = 0; i < 4; i++) {
      const row = document.createElement('div');
      row.className = 'cycle-row';
      const num = document.createElement('span');
      num.className = 'cycle-num';
      num.textContent = String(i + 1);
      num.title = `Cylinder ${i + 1} (${SIDE[i] > 0 ? 'left' : 'right'} bank)`;
      const bar = document.createElement('span');
      bar.className = 'cycle-bar';
      for (const s of ['intake', 'compression', 'power', 'exhaust']) {
        const seg = document.createElement('i');
        seg.className = `cycle-seg ${s}`;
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
      this.rows.push({ row, cursor, name, pressure });
    }
    const legend = document.createElement('div');
    legend.className = 'cycle-legend';
    for (const s of ['intake', 'compression', 'power', 'exhaust'] as const) {
      const item = document.createElement('span');
      item.className = `cycle-key ${s}`;
      item.textContent = STROKE_LABEL[s];
      legend.append(item);
    }
    el.append(legend);
    return el;
  }

  private updateHud(units: UnitSystem): void {
    for (let i = 0; i < 4; i++) {
      const r = this.rows[i];
      const ca = cycleAngleDeg(this.viewTheta, i);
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
