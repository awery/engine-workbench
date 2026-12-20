import * as THREE from 'three';
import type { MaterialKit, MatParams, PresetName } from '../../../core/materials';
import type { CutKind } from '../../../core/Cutaway';
import type { BenchContext, UnitSystem } from '../../../core/types';
import { box, latheX, merge, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import { formatValue } from '../../../core/units';
import { CAM_Y, CYL_Z, EXHAUST, INTAKE, PROP_RADIUS, ROOF, SIDE, plugOfMagneto, type ValveSpec } from '../params';
import type { FlatFourSim } from '../sim';
import * as acc from '../model/accessories';
import * as crank from '../model/crank';
import * as cc from '../model/crankcase';
import * as cyl from '../model/cylinder';
import * as ex from '../model/exhaust';
import * as ind from '../model/induction';
import * as prop from '../model/propeller';
import * as stand from '../model/stand';
import { PART_TEXT } from '../partsInfo';
import { FLOW_COLORS } from './colors';
import { type GasShared, type GasUniforms, makeGasMaterial } from '../../shared/cylinderGas';

/** Temperature of a part in deg C, read from the simulation. */
export type TempFn = (s: FlatFourSim) => number;

export interface ThermalBinding {
  mat: THREE.MeshPhysicalMaterial;
  temp: TempFn;
  metalness: number;
  roughness: number;
  /** glows when hot in the normal view too */
  glows: boolean;
}

export interface ValveRig {
  kind: 'intake' | 'exhaust';
  spec: ValveSpec;
  valve: THREE.Mesh;
  spring: THREE.Mesh;
  retainer: THREE.Mesh;
  rocker: THREE.Mesh;
  pushrod: THREE.Mesh;
  tappet: THREE.Mesh;
  /** z of the push rod in the cylinder frame */
  zRod: number;
}

export interface CylinderRig {
  index: number;
  group: THREE.Group;
  piston: THREE.Group;
  rod: THREE.Mesh;
  valves: ValveRig[];
  gas: THREE.Mesh;
  gasU: GasUniforms;
  /** spark flashes, top plug then bottom plug */
  sparks: THREE.Sprite[];
  /** plug electrodes in the cylinder frame, top then bottom */
  plugTips: THREE.Vector3[];
  /** outer ends of the plugs in engine coordinates */
  plugTerminals: THREE.Vector3[];
}

export interface Rig {
  root: THREE.Group;
  cylinders: CylinderRig[];
  /** everything bolted to the crankshaft: turns with the crank angle */
  rotor: THREE.Group;
  camPivot: THREE.Group;
  gears: Map<string, THREE.Object3D>;
  blades: THREE.Group[];
  propDisc: THREE.Mesh;
  throttle: THREE.Group;
  float: THREE.Mesh;
  bowlFuel: THREE.Mesh;
  hotDoor: THREE.Group;
  coldDoor: THREE.Group;
  oilSides: THREE.Mesh;
  oilTop: THREE.Mesh;
  tankFuel: THREE.Mesh;
  valveHandle: THREE.Mesh;
  primerKnob: THREE.Mesh;
  pinion: THREE.Group;
  /** layers of carburettor ice, thinnest first */
  ice: THREE.Mesh[];
  thrust: { group: THREE.Group; shaft: THREE.Mesh; head: THREE.Mesh; material: THREE.MeshBasicMaterial };
  thermal: ThermalBinding[];
  /** centre lines of the eight ignition leads: [cylinder][plug] */
  leadPaths: THREE.Vector3[][][];
  /** engine coordinates of a point given in a cylinder's frame */
  toEngine(cylinder: number, p: THREE.Vector3): THREE.Vector3;
}

const K = 273.15;
export const temps = {
  ambient: (s: FlatFourSim) => s.amb.T - K,
  oil: (s: FlatFourSim) => s.Toil - K,
  head: (i: number) => (s: FlatFourSim) => s.cyl[i].Th - K,
  barrel: (i: number) => (s: FlatFourSim) => 0.7 * s.cyl[i].Th + 0.3 * s.Toil - K,
  piston: (i: number) => (s: FlatFourSim) => s.cyl[i].Th + 0.25 * (s.cyl[i].Th - s.amb.T) - K,
  cover: (i: number) => (s: FlatFourSim) => 0.55 * s.cyl[i].Th + 0.45 * s.Toil - K,
  exhaustValve: (i: number) => (s: FlatFourSim) => 0.5 * s.cyl[i].Th + 0.5 * Math.max(s.cyl[i].Tpipe, s.cyl[i].Th) + 0.35 * (s.cyl[i].Tegt - s.cyl[i].Th) - K,
  stack: (i: number) => (s: FlatFourSim) => s.cyl[i].Tpipe - K,
  muffler: (s: FlatFourSim) => s.amb.T + 0.62 * ((s.cyl[0].Tpipe + s.cyl[1].Tpipe + s.cyl[2].Tpipe + s.cyl[3].Tpipe) / 4 - s.amb.T) - K,
  tailpipe: (s: FlatFourSim) => s.amb.T + 0.45 * ((s.cyl[0].Tpipe + s.cyl[1].Tpipe + s.cyl[2].Tpipe + s.cyl[3].Tpipe) / 4 - s.amb.T) - K,
  crankcase: (s: FlatFourSim) => s.amb.T + 0.85 * (s.Toil - s.amb.T) - K,
  cooler: (s: FlatFourSim) => s.amb.T + 0.6 * (s.Toil - s.amb.T) - K,
  carb: (s: FlatFourSim) => s.Tventuri - K,
  airbox: (s: FlatFourSim) => s.TcarbIn - K,
  intake: (s: FlatFourSim) => s.Tman - K,
  shroud: (s: FlatFourSim) => s.amb.T + 0.3 * ((s.cyl[0].Tpipe + s.cyl[3].Tpipe) / 2 - s.amb.T) - K,
};

function sparkTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(210,220,255,0.9)');
  grad.addColorStop(0.45, 'rgba(140,150,255,0.25)');
  grad.addColorStop(1, 'rgba(120,120,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  // a few rays
  g.strokeStyle = 'rgba(255,255,255,0.55)';
  g.lineWidth = 1.2;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    g.beginPath();
    g.moveTo(32, 32);
    g.lineTo(32 + Math.cos(a) * 26, 32 + Math.sin(a) * 26);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function discTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 14, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.2, 'rgba(255,255,255,0.5)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.8)');
  grad.addColorStop(0.93, 'rgba(255,230,160,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Build the whole engine. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, kit: MaterialKit, sim: FlatFourSim, shared: GasShared): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'flat-four';
  const thermal: ThermalBinding[] = [];
  const { parts } = ctx;

  const M = (preset: PresetName, kind: CutKind = 'casing', temp: TempFn = temps.ambient, overrides: Partial<MatParams> = {}, glows = false): THREE.MeshPhysicalMaterial => {
    const mat = kit.make(preset, kind, overrides);
    thermal.push({ mat, temp, metalness: mat.metalness, roughness: mat.roughness, glows });
    return mat;
  };
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = root, shadow = true): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = shadow;
    m.receiveShadow = shadow;
    parent.add(m);
    return m;
  };
  const part = (object: THREE.Object3D, key: string, id: string = key, extra: { name?: string; live?: (u: UnitSystem) => string } = {}): void => {
    const text = PART_TEXT[key];
    parts.add(object, { id, name: extra.name ?? text.name, system: text.system, description: text.description, live: extra.live });
  };
  const liveTemp = (label: string, fn: TempFn) => (u: UnitSystem) => `${label} ${formatValue(fn(sim), 'temperature', u)}`;

  // ───────────────────────────── crankcase and sump ─────────────────────────────
  await ctx.progress('Casting the crankcase');
  const caseMat = M('castAluminium', 'casing', temps.crankcase);
  part(mesh(cc.crankcaseGeometry(), caseMat), 'crankcase', 'crankcase', { live: liveTemp('Oil', temps.oil) });
  const sumpMat = M('castAluminium', 'casing', temps.oil);
  part(mesh(cc.sumpGeometry(), sumpMat), 'sump', 'sump', { live: (u) => `${formatValue(sim.oilQty, 'volume', u, 1)} of oil at ${formatValue(sim.Toil - K, 'temperature', u)}` });
  part(mesh(cc.plenumGeometry(), M('castAluminium', 'casing', temps.oil)), 'plenum');
  part(mesh(cc.accessoryCaseGeometry(), M('castAluminium', 'casing', temps.crankcase, { color: 0x8f9499 })), 'accessoryCase');

  // oil: two pools beside the plenum and, when the level is high enough, a layer over it
  const oilMat = kit.custom({ color: 0xb07c12, metalness: 0, roughness: 0.15, opacity: 0.82, cut: 0xb07c12 }, 'fluid');
  const sumpZ = (cc.CASE.sumpZ0 + cc.CASE.sumpZ1) / 2;
  const poolW = cc.OIL_BOX.width / 2 - cc.PLENUM.x - 0.001;
  const poolX = cc.PLENUM.x + 0.001 + poolW / 2;
  const oilSides = mesh(merge([box(poolW, 1, cc.OIL_BOX.depth).translate(poolX, 0.5, sumpZ), box(poolW, 1, cc.OIL_BOX.depth).translate(-poolX, 0.5, sumpZ)]), oilMat, root, false);
  oilSides.position.y = cc.OIL_BOX.floor;
  const oilTop = mesh(box(cc.PLENUM.x * 2 + 0.002, 1, cc.OIL_BOX.depth).translate(0, 0.5, sumpZ), oilMat, root, false);
  oilTop.position.y = cc.PLENUM.y1 + 0.0005;
  part(oilSides, 'oil');
  part(oilTop, 'oil');

  // ───────────────────────────── rotating assembly ─────────────────────────────
  await ctx.progress('Forging the crankshaft');
  const rotor = new THREE.Group();
  root.add(rotor);
  part(mesh(crank.crankshaftGeometry(), M('steel', 'internal', temps.oil), rotor), 'crankshaft');
  part(mesh(crank.ringGearGeometry(), M('darkSteel', 'fixture'), rotor).translateZ(crank.RING_GEAR.z), 'ringGear');

  const camPivot = new THREE.Group();
  camPivot.position.set(0, CAM_Y, 0);
  root.add(camPivot);
  const camMesh = mesh(crank.camshaftGeometry(), M('steel', 'internal', temps.oil), camPivot);
  camMesh.position.y = -CAM_Y;
  part(camMesh, 'camshaft');

  const gears = new Map<string, THREE.Object3D>();
  const gearMatA = M('darkSteel', 'internal', temps.oil);
  const gearMatB = M('bronze', 'internal', temps.oil);
  const gearMatC = M('steel', 'internal', temps.oil);
  for (const spec of crank.GEARS) {
    const mat = spec.id === 'crank' || spec.id === 'cam' ? gearMatC : spec.id.startsWith('pump') ? gearMatB : gearMatA;
    const parent = spec.id === 'crank' ? rotor : root;
    const g = mesh(crank.gearGeometry(spec), mat, parent);
    g.position.set(spec.x, spec.y, cc.CASE.gearZ);
    gears.set(spec.id, g);
    part(g, spec.id.startsWith('pump') ? 'oilPump' : 'timingGears');
  }

  // ───────────────────────────── cylinders ─────────────────────────────
  await ctx.progress('Machining the cylinders');
  const barrelGeo = cyl.barrelGeometry();
  await ctx.progress('Casting the cylinder heads');
  const headGeo = cyl.headGeometry();
  await ctx.progress('Assembling the valve train');
  const coverGeo = cyl.rockerCoverGeometry();
  const pistonGeo = cyl.pistonGeometry();
  const ringsGeo = cyl.ringsGeometry();
  const pinGeo = cyl.pistonPinGeometry();
  const rodGeo = crank.rodGeometry();
  const valveGeo = { intake: cyl.valveGeometry(INTAKE, cyl.CYL.stemRadius), exhaust: cyl.valveGeometry(EXHAUST, cyl.CYL.stemRadius) };
  const guideGeo = merge([cyl.valveGuideGeometry(INTAKE.z, cyl.CYL.stemRadius), cyl.valveGuideGeometry(EXHAUST.z, cyl.CYL.stemRadius)]);
  const seatGeo = merge([cyl.valveSeatGeometry(INTAKE), cyl.valveSeatGeometry(EXHAUST)]);
  const springGeo = cyl.valveSpringGeometry();
  const retainerGeo = cyl.retainerGeometry(cyl.CYL.stemRadius);
  const rockerGeo = cyl.rockerGeometry();
  const shaftGeo = cyl.rockerShaftGeometry();
  const plugs = [cyl.sparkPlugGeometry(1), cyl.sparkPlugGeometry(-1)];
  const plugShellGeo = merge(plugs.map((p) => p.shell));
  const plugInsGeo = merge(plugs.map((p) => p.insulator));
  const rodZ = (v: ValveSpec) => Math.sign(v.z) * cyl.CYL.pushrodZ;
  const tubeGeo = merge([INTAKE, EXHAUST].map((v) => cyl.shroudTubeGeometry(v3(0.1, CAM_Y, rodZ(v)), v3(cyl.CYL.boxX0 - 0.001, 0.0918, Math.sign(v.z) * 0.0345))));
  const drainGeo = sweepPipe([v3(0.35, -0.047, 0.05), v3(0.345, -0.09, 0.07), v3(0.3, -0.118, 0.075), v3(0.2, -0.112, 0.07), v3(0.14, -0.09, 0.055), v3(0.122, -0.072, 0.045)], 0.005, 0.0038, 36, 10);
  const tappetGeo = crank.tappetGeometry();
  const socketX0 = crank.CAM.baseR + crank.TAPPET.length - 0.006;
  const pushrodLength = Math.hypot(cyl.CYL.rockerSocketX - socketX0, cyl.CYL.rockerSocketY - CAM_Y);
  const pushrodGeo = crank.pushRodGeometry(pushrodLength);
  const gasGeo = cyl.gasGeometry();
  const sparkTex = sparkTexture();

  const ringMat = M('darkSteel', 'internal', temps.oil);
  const pinMat = M('steel', 'internal', temps.oil);
  const rodMat = M('steel', 'internal', temps.oil, { color: 0xb4b8be, roughness: 0.4 });
  const springMat = M('darkSteel', 'internal', temps.oil);
  const rockerMat = M('steel', 'internal', temps.oil, { roughness: 0.38 });
  const pushrodMat = M('machinedAluminium', 'internal', temps.oil);
  const tappetMat = M('steel', 'internal', temps.oil);
  const tubeMat = M('machinedAluminium', 'casing', temps.crankcase);
  const drainMat = M('steel', 'casing', temps.oil);
  const insulatorMat = M('ceramic', 'internal');

  const cylinders: CylinderRig[] = [];
  for (let i = 0; i < 4; i++) {
    const n = i + 1;
    const group = new THREE.Group();
    group.position.set(0, 0, CYL_Z[i]);
    group.rotation.y = SIDE[i] > 0 ? 0 : Math.PI;
    root.add(group);

    const headTemp = temps.head(i);
    part(mesh(barrelGeo, M('barrelSteel', 'casing', temps.barrel(i)), group), 'barrel', 'barrel', { live: liveTemp('Head', headTemp) });
    const head = mesh(headGeo, M('castAluminium', 'casing', headTemp, { color: 0xa6a9ad }), group);
    part(head, 'head', `head${n}`, { name: `Cylinder head ${n}`, live: liveTemp('CHT', headTemp) });
    part(mesh(coverGeo, M('paintGrey', 'casing', temps.cover(i)), group), 'rockerCover');
    mesh(guideGeo, M('bronze', 'casing', headTemp), group);
    mesh(seatGeo, M('darkSteel', 'casing', headTemp), group);
    mesh(shaftGeo, pinMat, group);
    part(mesh(tubeGeo, tubeMat, group), 'pushrod');
    part(mesh(drainGeo, drainMat, group), 'drainTube');
    const plugMat = M('steel', 'internal', headTemp, { color: 0xaeb2b8, roughness: 0.35 });
    part(mesh(plugShellGeo, plugMat, group), 'sparkPlug');
    part(mesh(plugInsGeo, insulatorMat, group), 'sparkPlug');

    const piston = new THREE.Group();
    group.add(piston);
    mesh(pistonGeo, M('pistonAluminium', 'internal', temps.piston(i)), piston);
    mesh(ringsGeo, ringMat, piston);
    mesh(pinGeo, pinMat, piston);
    part(piston, 'piston', 'piston', { live: (u) => `Cylinder ${n}: ${formatValue(sim.cyl[i].p, 'pressure', u, 1)}` });

    const rod = mesh(rodGeo, rodMat, group);
    part(rod, 'rod');

    const valves: ValveRig[] = [];
    for (const kind of ['intake', 'exhaust'] as const) {
      const spec = kind === 'intake' ? INTAKE : EXHAUST;
      const mat =
        kind === 'intake'
          ? M('steel', 'internal', (s) => s.amb.T + 0.8 * (s.cyl[i].Th - s.amb.T) - K, { color: 0xb9bdc3, roughness: 0.35 })
          : M('stainless', 'internal', temps.exhaustValve(i), { color: 0x8d8780 }, true);
      const valve = mesh(valveGeo[kind], mat, group);
      valve.position.set(ROOF, 0, spec.z);
      part(valve, kind === 'intake' ? 'intakeValve' : 'exhaustValve');
      const spring = mesh(springGeo, springMat, group);
      spring.position.set(cyl.CYL.springSeat, 0, spec.z);
      part(spring, 'valveSpring');
      const retainer = mesh(retainerGeo, pinMat, group);
      retainer.position.set(0, 0, spec.z);
      const rocker = mesh(rockerGeo, rockerMat, group);
      rocker.position.set(cyl.CYL.rockerPivotX, cyl.CYL.rockerPivotY, Math.sign(spec.z) * 0.0345);
      part(rocker, 'rocker');
      const zRod = rodZ(spec);
      const pushrod = mesh(pushrodGeo, pushrodMat, group);
      pushrod.position.set(socketX0, CAM_Y, zRod);
      part(pushrod, 'pushrod');
      const tappet = mesh(tappetGeo, tappetMat, group);
      tappet.position.set(crank.CAM.baseR, CAM_Y, zRod);
      part(tappet, 'tappet');
      valves.push({ kind, spec, valve, spring, retainer, rocker, pushrod, tappet, zRod });
    }

    // the charge
    const { material: gasMat, uniforms: gasU } = makeGasMaterial(shared);
    ctx.cutaway.register(gasMat, 'fluid');
    const gas = new THREE.Mesh(gasGeo, gasMat);
    gas.renderOrder = 2;
    group.add(gas);
    gasU.uPlugA.value.copy(plugs[0].tip);
    gasU.uPlugB.value.copy(plugs[1].tip);

    const sparks = plugs.map((p) => {
      const sm = new THREE.SpriteMaterial({ map: sparkTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, opacity: 0, toneMapped: false });
      const s = new THREE.Sprite(sm);
      s.position.copy(p.tip);
      s.scale.setScalar(0.05);
      s.renderOrder = 5;
      s.visible = false;
      group.add(s);
      return s;
    });

    cylinders.push({ index: i, group, piston, rod, valves, gas, gasU, sparks, plugTips: plugs.map((p) => p.tip.clone()), plugTerminals: [] });
  }
  root.updateMatrixWorld(true);
  for (const c of cylinders) {
    c.gasU.uToCyl.value.copy(c.group.matrixWorld).invert();
    c.plugTerminals = plugs.map((p) => p.terminal.clone().applyMatrix4(c.group.matrixWorld));
  }
  const toEngine = (i: number, p: THREE.Vector3) => p.clone().applyMatrix4(cylinders[i].group.matrixWorld);

  // ───────────────────────────── induction ─────────────────────────────
  await ctx.progress('Fitting the induction system');
  const carbMat = M('castAluminium', 'casing', temps.carb, { color: 0xaab0b6, roughness: 0.5 });
  part(mesh(ind.carbBodyGeometry(), carbMat), 'carburettor', 'carburettor', { live: liveTemp('Venturi', temps.carb) });
  part(mesh(ind.riserGeometry(), carbMat), 'carburettor');
  part(mesh(ind.floatBowlGeometry(), M('castAluminium', 'casing', temps.carb, { color: 0xa3a9af, roughness: 0.5 })), 'floatBowl');
  const fuelMat = kit.custom({ color: FLOW_COLORS.fuel, metalness: 0, roughness: 0.1, opacity: 0.7, cut: FLOW_COLORS.fuel }, 'fluid');
  const bowlFuel = mesh(ind.bowlFuelGeometry(), fuelMat, root, false);
  bowlFuel.position.y = ind.BOWL_FUEL.floor;
  part(bowlFuel, 'fuel');
  const float = mesh(ind.floatGeometry(), M('brass', 'internal', temps.carb));
  float.position.set(ind.BOWL_FUEL.x + 0.006, ind.BOWL_FUEL.floor, ind.BOWL_FUEL.z);
  part(float, 'floatBowl');
  part(mesh(ind.nozzleGeometry(), M('brass', 'internal', temps.carb)), 'carburettor');
  const throttle = new THREE.Group();
  throttle.position.set(0, ind.CARB.throttleY, ind.CARB.z);
  root.add(throttle);
  const brass = M('brass', 'internal', temps.carb);
  mesh(ind.throttlePlateGeometry(), brass, throttle);
  mesh(ind.leverArmGeometry(), M('steel', 'internal'), throttle).position.set(0.04, 0, 0);
  part(throttle, 'throttle');

  // ice that can build up in the venturi and round the throttle plate: three layers, shown as it grows
  const iceMat = kit.custom({ color: 0xeaf6ff, metalness: 0, roughness: 0.35, cut: 0xcfe8f7, emissive: 0x6f8fa8, emissiveIntensity: 0.35 }, 'internal');
  const ice: THREE.Mesh[] = [0.22, 0.42, 0.62].map((f) => {
    const r0 = ind.CARB.throatR;
    const r1 = ind.CARB.boreR;
    const g = latheX(
      [
        [ind.CARB.venturiY - 0.012, r0 + 0.003],
        [ind.CARB.venturiY, r0 - 0.0002],
        [ind.CARB.venturiY + 0.012, r0 + 0.004],
        [ind.CARB.throttleY - 0.004, r1 - 0.0004],
        [ind.CARB.throttleY + 0.01, r1 - 0.0004],
        [ind.CARB.throttleY + 0.01, r1 * (1 - f * 0.5)],
        [ind.CARB.throttleY - 0.004, r1 * (1 - f * 0.75)],
        [ind.CARB.venturiY + 0.012, r0 * (1 - f * 0.8)],
        [ind.CARB.venturiY, r0 * (1 - f)],
        [ind.CARB.venturiY - 0.012, r0 * (1 - f * 0.6)],
      ],
      28,
    )
      .rotateZ(Math.PI / 2)
      .translate(0, 0, ind.CARB.z);
    const m = mesh(g, iceMat, root, false);
    m.visible = false;
    parts.add(m, { id: 'carbIce', name: 'Carburettor ice', system: 'Induction', description: 'Air cools by 15 to 20 degrees as it speeds up through the venturi and as the fuel evaporates. In damp air that is enough to freeze the moisture onto the walls, even on a mild day. The ice narrows the passage and slowly strangles the engine. Carburettor heat melts it.' });
    return m;
  });

  const airboxMat = M('paintBlack', 'casing', temps.airbox);
  part(mesh(ind.airBoxGeometry(), airboxMat), 'airBox');
  const filter = ind.airFilterGeometry();
  part(mesh(filter.frame, airboxMat), 'airFilter');
  part(mesh(filter.element, M('filterPaper', 'casing')), 'airFilter');
  const doorH = ind.AIRBOX.y1 - ind.AIRBOX.y0 - 0.01;
  const doorMat = M('machinedAluminium', 'internal', temps.airbox);
  const makeDoor = (z: number): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(0, ind.AIRBOX.y0 + 0.005, z);
    mesh(ind.airDoorGeometry(doorH), doorMat, g);
    root.add(g);
    part(g, 'carbHeat');
    return g;
  };
  const hotDoor = makeDoor(ind.AIRBOX.z0 + 0.008);
  const coldDoor = makeDoor(ind.AIRBOX.z1 - 0.008);
  for (let i = 0; i < 4; i++) part(mesh(ind.intakePipeGeometry(i), M('machinedAluminium', 'casing', temps.intake, { roughness: 0.42 })), 'intakePipe');

  // ───────────────────────────── exhaust ─────────────────────────────
  await ctx.progress('Welding the exhaust');
  const probeMat = M('brass', 'internal');
  for (let i = 0; i < 4; i++) {
    const n = i + 1;
    const stack = mesh(ex.stackGeometry(i), M('stainless', 'casing', temps.stack(i), {}, true));
    part(stack, 'exhaustStack', `stack${n}`, { name: `Exhaust stack ${n}`, live: (u) => `EGT ${formatValue(sim.cyl[i].Tegt - K, 'temperature', u)}` });
    part(mesh(ex.egtProbeGeometry(i), probeMat), 'exhaustStack', `stack${n}`);
  }
  part(mesh(ex.mufflerGeometry(), M('stainless', 'casing', temps.muffler, { color: 0x8f8a82 }, true)), 'muffler');
  part(mesh(ex.tailpipeGeometry(), M('stainless', 'casing', temps.tailpipe, { color: 0x8a857e })), 'tailpipe');
  part(mesh(ex.heatShroudGeometry(), M('machinedAluminium', 'casing', temps.shroud, { roughness: 0.45 })), 'carbHeat');
  part(mesh(ex.hotAirDuctGeometry(), M('rubber', 'casing', temps.shroud, { color: 0x7a3320, roughness: 0.7 })), 'carbHeat');

  // ───────────────────────────── accessories ─────────────────────────────
  await ctx.progress('Bolting on the accessories');
  const mag = acc.magnetoGeometry();
  const magBody = M('blackOxide', 'casing', temps.crankcase, { color: 0x26282c });
  const magCap = M('plastic', 'casing', temps.crankcase, { color: 0x3a2d28 });
  for (const side of ['L', 'R'] as const) {
    const m = acc.MAGNETO[side];
    const g = new THREE.Group();
    g.position.set(m.x, m.y, m.z);
    mesh(mag.body, magBody, g);
    mesh(mag.cap, magCap, g);
    root.add(g);
    part(g, side === 'L' ? 'magnetoL' : 'magnetoR');
  }
  // ignition leads: each magneto fires one plug in every cylinder
  const leadPaths: THREE.Vector3[][][] = [[], [], [], []];
  const leadGeos: THREE.BufferGeometry[] = [];
  for (const side of ['L', 'R'] as const) {
    const m = acc.MAGNETO[side];
    for (let i = 0; i < 4; i++) {
      const plug = plugOfMagneto(side, i);
      const start = acc.leadOutlet(i).add(v3(m.x, m.y, m.z));
      const terminal = cylinders[i].plugTerminals[plug];
      const s = SIDE[i];
      const up = plug === 0 ? 1 : -1;
      const outward = terminal.clone().sub(toEngine(i, plugs[plug].tip)).normalize();
      const path = [
        start,
        start.clone().add(v3(Math.sign(m.x) * 0.012, up * 0.02, -0.035)),
        v3(s * 0.2, up * 0.19, -0.3),
        v3(s * 0.335, up * 0.2, CYL_Z[i] - 0.07),
        terminal.clone().addScaledVector(outward, 0.035).add(v3(0, 0, -0.012)),
        terminal.clone(),
      ];
      leadPaths[i][plug] = path;
      leadGeos.push(sweepRod(path, 0.0032, 56, 6));
      // the connector on the plug
      leadGeos.push(sweepRod([terminal.clone().addScaledVector(outward, -0.004), terminal.clone().addScaledVector(outward, 0.016)], 0.0062, 1, 8));
    }
  }
  part(mesh(merge(leadGeos), M('paintBlue', 'casing', temps.ambient, { color: 0x2c4f86, roughness: 0.6, cut: 0x2c4f86 })), 'ignitionLeads');

  const oilFilter = acc.oilFilterGeometry();
  part(mesh(oilFilter.can, M('paintWhite', 'casing', temps.oil, { color: 0xd9d4c8 })), 'oilFilter');
  part(mesh(oilFilter.base, M('castAluminium', 'casing', temps.oil)), 'oilFilter');
  part(mesh(acc.fuelPumpGeometry(), M('machinedAluminium', 'casing', temps.crankcase, { roughness: 0.45 })), 'fuelPump');
  part(mesh(acc.starterGeometry(), M('paintBlack', 'casing', (s) => s.amb.T - K + 80 * s.starterHeat)), 'starter');
  const pinion = new THREE.Group();
  pinion.position.set(acc.STARTER.x, acc.STARTER.y, acc.STARTER.pinionRest);
  mesh(acc.pinionGeometry(), M('brass', 'internal'), pinion);
  root.add(pinion);
  part(pinion, 'starter');
  const alt = acc.alternatorGeometry();
  part(mesh(alt.body, M('machinedAluminium', 'casing', temps.ambient, { roughness: 0.5 })), 'alternator');
  part(mesh(alt.pulley, M('steel', 'internal')), 'alternator');
  part(mesh(acc.beltGeometry(), M('rubber', 'fixture')), 'alternator');
  part(mesh(acc.governorGeometry(), M('machinedAluminium', 'casing', temps.crankcase)), 'governor');
  const cooler = acc.oilCoolerGeometry();
  part(mesh(cooler.core, M('machinedAluminium', 'casing', temps.cooler, { roughness: 0.5 })), 'oilCooler');
  part(mesh(cooler.tanks, M('paintBlack', 'casing', temps.cooler)), 'oilCooler');
  const hoseMat = M('rubber', 'casing', temps.cooler, { color: 0x1d1d20 });
  for (const p of acc.coolerHosePaths()) part(mesh(acc.hoseGeometry(p), hoseMat), 'oilCooler');
  const filler = acc.oilFillerGeometry();
  part(mesh(filler.tube, M('paintBlack', 'casing', temps.crankcase)), 'oilFiller');
  part(mesh(filler.cap, M('paintYellow', 'casing', temps.crankcase)), 'oilFiller');

  // ───────────────────────────── propeller ─────────────────────────────
  // The propeller and the starter ring gear count as fixtures: they stay whole
  // in a cut unless the preset clears everything in front of its plane.
  await ctx.progress('Balancing the propeller');
  part(mesh(prop.hubGeometry(), M('machinedAluminium', 'fixture', temps.ambient, { roughness: 0.4 }), rotor), 'propHub');
  part(mesh(prop.spinnerGeometry(), M('chrome', 'casing', temps.ambient, { color: 0xc9ccd0, roughness: 0.18, cut: 0xc9483a }), rotor), 'spinner');
  const bladeGeo = prop.bladeGeometry(0.1, 0.9);
  const tipGeo = prop.bladeGeometry(0.9, 1, 8);
  const bladeMat = M('paintBlack', 'fixture', temps.ambient, { color: 0x24272b, roughness: 0.45 });
  const tipMat = M('paintYellow', 'fixture', temps.ambient, { color: 0xe7b416 });
  const blades: THREE.Group[] = [];
  for (let b = 0; b < 2; b++) {
    const arm = new THREE.Group();
    arm.position.z = prop.BLADE_Z;
    arm.rotation.z = b * Math.PI;
    rotor.add(arm);
    const blade = new THREE.Group();
    arm.add(blade);
    mesh(bladeGeo, bladeMat, blade);
    mesh(tipGeo, tipMat, blade);
    part(blade, 'blade', 'blade', { live: (u) => `Pitch ${formatValue(sim.pitch, 'angle', u, 1)}, angle of attack ${formatValue(sim.prop.alpha, 'angle', u, 1)}` });
    blades.push(blade);
  }
  // the blur of the turning blades
  const propDisc = new THREE.Mesh(
    new THREE.CircleGeometry(PROP_RADIUS, 72),
    new THREE.MeshBasicMaterial({ map: discTexture(), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, color: 0xdfe6ee }),
  );
  propDisc.position.z = prop.BLADE_Z;
  propDisc.renderOrder = 3;
  ctx.cutaway.register(propDisc.material, 'fixture');
  root.add(propDisc);

  // thrust arrow in front of the spinner
  const thrustMat = new THREE.MeshBasicMaterial({ color: 0xefefef, transparent: true, opacity: 0.92, depthTest: false });
  const thrustGroup = new THREE.Group();
  thrustGroup.position.set(0, 0, prop.HUB.spinnerEnd + 0.03);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 16).rotateX(Math.PI / 2).translate(0, 0, 0.5), thrustMat);
  const arrowHead = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.09, 20).rotateX(Math.PI / 2).translate(0, 0, 0.045), thrustMat);
  shaft.renderOrder = arrowHead.renderOrder = 6;
  thrustGroup.add(shaft, arrowHead);
  thrustGroup.visible = false;
  root.add(thrustGroup);

  // ───────────────────────────── test stand ─────────────────────────────
  await ctx.progress('Rolling in the test stand');
  part(mesh(stand.firewallGeometry(), M('stainless', 'fixture', temps.ambient, { color: 0x7d8186, roughness: 0.55 })), 'firewall');
  const mount = stand.engineMountGeometry();
  part(mesh(mount.tubes, M('paintWhite', 'fixture', temps.ambient, { color: 0xb9bdc0 })), 'engineMount');
  part(mesh(mount.bushes, M('rubber', 'fixture')), 'engineMount');
  part(mesh(stand.standFrameGeometry(), M('standSteel', 'fixture')), 'stand');
  const tank = stand.tankGeometry();
  part(mesh(tank.shell, kit.custom({ color: 0xdfe7ea, metalness: 0, roughness: 0.25, opacity: 0.32, cut: 0x9fb3bb }, 'fixture'), root, false), 'tank', 'tank', {
    live: (u) => `${formatValue(Math.max(0, sim.tank), 'volume', u, 1)} of fuel`,
  });
  part(mesh(tank.cap, M('paintRed', 'fixture')), 'tank');
  const tankFuel = mesh(stand.tankFuelGeometry(), kit.custom({ color: FLOW_COLORS.fuel, metalness: 0, roughness: 0.1, opacity: 0.7, cut: FLOW_COLORS.fuel }, 'fixture'), root, false);
  tankFuel.position.y = stand.TANK_FUEL.floor;
  part(tankFuel, 'fuel');
  const fv = stand.fuelValveGeometry();
  part(mesh(fv.body, M('brass', 'fixture')), 'fuelValve');
  const valveHandle = mesh(fv.handle, M('paintRed', 'fixture'));
  valveHandle.position.set(stand.FUEL_VALVE.x, stand.FUEL_VALVE.y, stand.FUEL_VALVE.z + 0.038);
  part(valveHandle, 'fuelValve');
  const strainer = stand.strainerGeometry();
  part(mesh(strainer.head, M('machinedAluminium', 'fixture')), 'strainer');
  part(mesh(strainer.bowl, kit.custom({ color: 0xbfe9dc, metalness: 0, roughness: 0.1, opacity: 0.55, cut: 0x8fc7b6 }, 'fixture'), root, false), 'strainer');
  part(mesh(stand.boostPumpGeometry(), M('paintBlue', 'fixture')), 'boostPump');
  const primer = stand.primerGeometry();
  part(mesh(primer.body, M('brass', 'fixture')), 'primer');
  const primerKnob = mesh(primer.knob, M('plastic', 'fixture', temps.ambient, { color: 0x111214 }));
  primerKnob.position.set(stand.PRIMER.x, stand.PRIMER.y, stand.PRIMER.z + 0.02);
  part(primerKnob, 'primer');
  const lineMat = M('machinedAluminium', 'fixture', temps.ambient, { roughness: 0.38 });
  const fuelPaths = stand.fuelPaths();
  for (const key of ['tankToValve', 'valveToStrainer', 'strainerToBoost', 'boostToPump', 'pumpToCarb'] as const) part(mesh(stand.lineGeometry(fuelPaths[key]), lineMat), 'fuelLine');
  const copper = M('copper', 'fixture');
  part(mesh(stand.lineGeometry(fuelPaths.strainerToPrimer, 0.003), copper), 'primer');
  part(mesh(stand.lineGeometry(fuelPaths.primerToTee, 0.003), copper), 'primer');
  for (const c of stand.PRIMED_CYLINDERS) part(mesh(stand.lineGeometry(stand.primerLinePath(c), 0.0028), copper), 'primer');
  const batt = stand.batteryGeometry();
  part(mesh(batt.case, M('plastic', 'fixture', temps.ambient, { color: 0x1b2430 })), 'battery', 'battery', {
    live: (u) => `${formatValue(sim.soc, 'percent', u)} charged`,
  });
  part(mesh(batt.posts, M('brass', 'fixture')), 'battery');
  part(mesh(stand.contactorGeometry(), M('blackOxide', 'fixture')), 'contactor');
  const cableMat = M('paintRed', 'casing', temps.ambient, { color: 0x8f1d18, roughness: 0.6, cut: 0x8f1d18 });
  for (const p of stand.starterCablePaths()) part(mesh(stand.cableGeometry(p), cableMat), 'starterCable');

  // name tags for the main parts
  const tag = (pos: THREE.Vector3, key: string, id: string = key, text?: string) => parts.addLabel(root, pos, text ?? PART_TEXT[key].name, id);
  tag(v3(0, 0.2, 0.06), 'crankcase');
  tag(v3(0, -0.2, 0.14), 'sump');
  tag(toEngine(1, v3(0.3, 0.13, 0)), 'head', 'head2', 'Cylinder head');
  tag(toEngine(1, v3(0.19, 0.1, 0)), 'barrel');
  tag(toEngine(3, v3(0.42, 0.06, 0)), 'rockerCover');
  tag(v3(0, 0.03, 0.02), 'crankshaft');
  tag(v3(0, CAM_Y + 0.03, -0.06), 'camshaft');
  tag(v3(0.06, 0.12, cc.CASE.gearZ), 'timingGears');
  tag(v3(0.08, -0.27, 0.02), 'carburettor');
  tag(v3(0, -0.34, 0.2), 'airFilter');
  tag(v3(-0.25, -0.35, -0.225), 'muffler');
  tag(v3(acc.MAGNETO.L.x, acc.MAGNETO.L.y + 0.05, -0.34), 'magnetoL');
  tag(v3(acc.MAGNETO.R.x, acc.MAGNETO.R.y + 0.05, -0.34), 'magnetoR');
  tag(v3(0, 0.2, -0.33), 'oilFilter');
  tag(v3(acc.COOLER.x, acc.COOLER.y + 0.08, acc.COOLER.z), 'oilCooler');
  tag(v3(acc.STARTER.x + 0.03, acc.STARTER.y - 0.05, 0.22), 'starter');
  tag(v3(acc.ALTERNATOR.x, acc.ALTERNATOR.y - 0.06, 0.23), 'alternator');
  tag(v3(acc.GOVERNOR.x + 0.04, acc.GOVERNOR.y + 0.04, acc.GOVERNOR.z), 'governor');
  tag(v3(0, 0.55, prop.BLADE_Z), 'blade');
  tag(v3(stand.TANK.x, stand.TANK.y + 0.2, stand.TANK.z), 'tank');
  tag(v3(stand.BATTERY.x, stand.BATTERY.y + 0.12, stand.BATTERY.z), 'battery');
  tag(v3(stand.BOOST_PUMP.x + 0.05, stand.BOOST_PUMP.y, stand.BOOST_PUMP.z), 'boostPump');
  tag(v3(stand.STRAINER.x + 0.05, stand.STRAINER.y, stand.STRAINER.z), 'strainer');

  return {
    root,
    cylinders,
    rotor,
    camPivot,
    gears,
    blades,
    propDisc,
    throttle,
    float,
    bowlFuel,
    hotDoor,
    coldDoor,
    oilSides,
    oilTop,
    tankFuel,
    valveHandle,
    primerKnob,
    pinion,
    ice,
    thrust: { group: thrustGroup, shaft, head: arrowHead, material: thrustMat },
    thermal,
    leadPaths,
    toEngine,
  };
}
