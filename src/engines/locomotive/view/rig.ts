import * as THREE from 'three';
import { box, merge, meshAngle, sweepRod, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import type { BenchContext } from '../../../core/types';
import { formatValue } from '../../../core/units';
import type { GasShared } from '../../shared/cylinderGas';
import { type DieselGasUniforms, makeDieselGasMaterial } from '../../shared/dieselGas';
import { figureGeometry } from '../../shared/figure';
import { FLOW, RigKit } from '../../shared/rigkit';
import * as eng from '../model/engine';
import * as L from '../model/layout';
import * as mov from '../model/moving';
import * as plt from '../model/plant';
import { BANK, CYL_Z, EXHAUST, INTAKE, N_CYL, type ValveSpec, cylName } from '../params';
import { PART_TEXT } from '../partsInfo';
import type { LocomotiveSim } from '../sim';

type TempFn = (s: LocomotiveSim) => number;

const K = 273.15;
/** section colour of steel and iron, for the painted parts */
const STEEL_CUT = 0xd9862f;
const PAINT = 0x566b7d;

/** What the view keeps track of that the simulation does not, for the thermal picture. */
export const viewHeat = { alternator: 0 };

/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: (s: LocomotiveSim) => s.amb.T - K,
  coolant: (s: LocomotiveSim) => s.Tcool - K,
  coldWater: (s: LocomotiveSim) => s.Tcool - 5 - K,
  oil: (s: LocomotiveSim) => s.Toil - K,
  frame: (s: LocomotiveSim) => 0.55 * s.Tcool + 0.45 * s.Toil - K,
  cover: (s: LocomotiveSim) => 0.5 * s.Tcool + 0.5 * s.Toil - K,
  liner: (i: number) => (s: LocomotiveSim) => 0.3 * s.cyl[i].Th + 0.7 * s.Tcool - K,
  head: (i: number) => (s: LocomotiveSim) => 0.45 * s.cyl[i].Th + 0.55 * s.Tcool - K,
  piston: (i: number) => (s: LocomotiveSim) => s.cyl[i].Th + 0.3 * (s.cyl[i].Th - s.Tcool) - K,
  intakeValve: (i: number) => (s: LocomotiveSim) => s.Tman + 0.6 * (s.cyl[i].Th - s.Tman) - K,
  exhaustValve: (i: number) => (s: LocomotiveSim) => 0.5 * s.cyl[i].Th + 0.5 * Math.max(s.cyl[i].egt, s.cyl[i].Th) - K,
  branch: (i: number) => (s: LocomotiveSim) => s.amb.T + 0.78 * (Math.max(s.cyl[i].egt, s.Tcool) - s.amb.T) - K,
  manifold: (s: LocomotiveSim) => s.Tpipe - K,
  turbine: (s: LocomotiveSim) => s.Tturbine - K,
  turbineWheel: (s: LocomotiveSim) => 0.5 * (Math.max(s.Tegt, s.Tturbine) + s.Tturbine) - K,
  turboBearing: (s: LocomotiveSim) => 0.5 * s.Toil + 0.25 * s.Tturbine + 0.25 * s.turbo.T2 - K,
  compressor: (s: LocomotiveSim) => s.amb.T + 0.75 * (s.turbo.T2 - s.amb.T) - K,
  intercooler: (s: LocomotiveSim) => 0.5 * (s.Tman + s.Tcool) - K,
  chargeAir: (s: LocomotiveSim) => s.Tman - K,
  stack: (s: LocomotiveSim) => s.amb.T + 0.6 * (s.Tturbine - s.amb.T) - K,
  silencer: (s: LocomotiveSim) => s.amb.T + 0.35 * (s.Tturbine - s.amb.T) - K,
  radiator: (s: LocomotiveSim) => s.amb.T + s.thermostat * (0.75 - 0.25 * s.fanSpeed) * (s.Tcool - s.amb.T) - K,
  radiatorOut: (s: LocomotiveSim) => s.amb.T + s.thermostat * (0.6 - 0.3 * s.fanSpeed) * (s.Tcool - s.amb.T) - K,
  oilCooler: (s: LocomotiveSim) => 0.5 * (s.Toil + s.Tcool) - K,
  grid: (s: LocomotiveSim) => s.Tgrid - K,
  gridCabinet: (s: LocomotiveSim) => s.amb.T + 0.12 * (s.Tgrid - s.amb.T) - K,
  alternator: (s: LocomotiveSim) => s.amb.T - K + viewHeat.alternator,
  starter: (s: LocomotiveSim) => s.amb.T - K + 90 * s.starterHeat,
} satisfies Record<string, TempFn | ((i: number) => TempFn)>;

/** Where the moving parts of the valve gear stand with the valves shut, in the cylinder frame. */
export const GEAR = {
  /** face of a valve */
  valveX: L.HEAD_FACE + 0.0004,
  /** underside of the bridge across a pair of stems */
  bridgeX: L.BRIDGE.x + 0.0008,
  /** foot of the valve springs */
  springX: L.BRIDGE.x - 0.008 - L.VALVE.springLength,
  rockerX: L.ROCKER.pivotX + 0.001,
  /** centre of a follower's roller on the base circle of its cam */
  followerX: L.CAM.x + L.CAM.baseR + L.CAM.rollerR,
  /** foot of a push rod */
  rodX: L.CAM.x + L.CAM.baseR + L.CAM.rollerR + L.LIFTER.seat,
};

export interface ValveRig {
  kind: 'intake' | 'exhaust';
  spec: ValveSpec;
  /** the two valves of the pair */
  valves: THREE.Mesh;
  /** the bridge across their stems, with the two spring retainers */
  bridge: THREE.Mesh;
  springs: THREE.Mesh;
  rocker: THREE.Mesh;
  pushrod: THREE.Mesh;
  lifter: THREE.Mesh;
}

export interface CylinderRig {
  index: number;
  group: THREE.Group;
  piston: THREE.Group;
  /** stands in the engine's frame, not the cylinder's */
  rod: THREE.Mesh;
  valves: ValveRig[];
  pumpTappet: THREE.Mesh;
  /** the gas the piston sweeps, stretched as the piston moves */
  gas: THREE.Mesh;
  gasU: DieselGasUniforms;
}

export interface Rig {
  /** what the bench is given: drawn at the bench's own scale */
  root: THREE.Group;
  /** everything in true metres, shrunk to fit */
  model: THREE.Group;
  kit: RigKit<LocomotiveSim>;
  cylinders: CylinderRig[];
  /** everything on the crankshaft, from the damper to the alternator's rotor */
  rotor: THREE.Group;
  cams: THREE.Group[];
  idlers: THREE.Mesh[];
  /** direction from the crankshaft to each idler, rad */
  idlerDir: number[];
  racks: THREE.Group[];
  turbo: THREE.Group;
  fans: THREE.Group[];
  gridFan: THREE.Group;
  pinions: THREE.Group[];
  oil: THREE.Mesh;
  tankFuel: THREE.Mesh;
  /** where the read-out of the electrical output hangs, over the resistors */
  output: THREE.Object3D;
}

/** Build the whole engine and its test bed. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: LocomotiveSim, shared: GasShared): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'locomotive-diesel';
  const model = new THREE.Group();
  model.scale.setScalar(L.SCALE);
  root.add(model);
  const kit = new RigKit<LocomotiveSim>(ctx, materials, sim, model, PART_TEXT, temps.ambient);
  const { M, mesh, part, tag, liveTemp } = kit;
  const painted = (color = PAINT) => ({ color, cut: STEEL_CUT });
  const pct = (x: number) => `${(x * 100).toFixed(0)} %`;

  // ───────────────────────────── frame and sump ─────────────────────────────
  await ctx.progress('Welding the frame');
  part(mesh(eng.frameGeometry(), M('paintGrey', 'casing', temps.frame, painted())), 'frame', 'frame', { live: liveTemp('Water', temps.coolant) });
  part(mesh(eng.bulkheadGeometry(), M('paintGrey', 'casing', temps.frame, painted(0x4b5d6c))), 'frame');
  part(mesh(eng.mainBearingGeometry(), M('bronze', 'casing', temps.oil)), 'mainBearing');
  part(mesh(eng.panGeometry(), M('paintGrey', 'casing', temps.oil, painted(0x414f5c))), 'pan', 'pan', {
    live: (u) => `${formatValue(sim.oilQty, 'volume', u)} of oil at ${formatValue(sim.Toil - K, 'temperature', u)}`,
  });
  part(mesh(eng.gearCaseGeometry(), M('paintGrey', 'casing', temps.oil, painted())), 'gearCase');
  part(mesh(eng.frontCoverGeometry(), M('paintGrey', 'casing', temps.oil, painted())), 'frontCover');

  const oilMat = materials.custom({ color: 0x8a5d10, metalness: 0, roughness: 0.15, opacity: 0.85, cut: 0x8a5d10 }, 'fluid');
  const P = L.PAN;
  const oil = mesh(box(2 * (P.half - P.wall) - 0.004, 1, P.z1 - P.z0 - 2 * P.wall - 0.004).translate(0, 0.5, (P.z0 + P.z1) / 2), oilMat, model, false);
  oil.position.y = L.OIL_POOL.floor + 0.0005;
  part(oil, 'oil');
  part(mesh(eng.oilPumpGeometry(), M('castAluminium', 'casing', temps.oil, { color: 0x858c93, cut: STEEL_CUT })), 'oilPump', 'oilPump', {
    live: (u) => (sim.prelube ? `Pre-lubricating: ${formatValue(sim.oilPressure, 'pressure', u, 1)}` : formatValue(sim.oilPressure, 'pressure', u, 1)),
  });
  const suction = eng.oilSuctionGeometry();
  part(mesh(merge([suction.pipe, suction.strainer]), M('steel', 'internal', temps.oil, { color: 0x8d9299 })), 'oilPickup');
  part(mesh(eng.oilGalleryGeometry(), M('steel', 'internal', temps.oil, { color: 0x9a8a5c })), 'oilGallery');

  // ───────────────────────────── rotating assembly ─────────────────────────────
  await ctx.progress('Forging the crankshaft');
  const rotor = new THREE.Group();
  model.add(rotor);
  part(mesh(mov.crankshaftGeometry(), M('steel', 'internal', temps.oil), rotor), 'crankshaft');
  const gearMat = M('darkSteel', 'internal', temps.oil, { color: 0x666b72 });
  part(mesh(mov.timingGearGeometry('crank'), gearMat, rotor).translateZ(L.GEARS.z), 'gearTrain');
  part(mesh(mov.damperGeometry(), M('darkSteel', 'fixture', temps.ambient, { roughness: 0.5 }), rotor), 'damper');
  const fly = mov.flywheelGeometry();
  const flyMat = M('darkSteel', 'fixture', temps.ambient, { color: 0x474b52 });
  part(mesh(fly.disc, flyMat, rotor), 'flywheel');
  part(mesh(fly.ring, flyMat, rotor), 'flywheel');
  const ar = mov.alternatorRotorGeometry();
  const rotorLive = { live: () => (sim.loadPower > 1e3 ? `Field at ${pct(sim.regulator)}` : 'No field') };
  part(mesh(ar.rotor, M('barrelSteel', 'fixture', temps.alternator), rotor), 'alternatorRotor', 'alternatorRotor', rotorLive);
  part(mesh(ar.poles, M('copper', 'fixture', temps.alternator), rotor), 'alternatorRotor', 'alternatorRotor', rotorLive);
  part(mesh(ar.shaft, M('steel', 'fixture'), rotor), 'alternatorRotor');

  const cams: THREE.Group[] = [];
  const idlers: THREE.Mesh[] = [];
  const idlerDir: number[] = [];
  const camMat = M('steel', 'internal', temps.oil, { roughness: 0.34 });
  for (const b of [0, 1]) {
    const at = L.CAM_AT[b];
    const dir = Math.atan2(at.y, at.x);
    const g = new THREE.Group();
    g.position.copy(at);
    model.add(g);
    part(mesh(mov.camshaftGeometry(b), camMat, g), 'camshaft');
    // the wheel is keyed to its shaft where its teeth fall into those of the idler
    const wheel = mesh(mov.timingGearGeometry('cam'), gearMat, g);
    wheel.position.z = L.GEARS.z;
    wheel.rotation.z = meshAngle(meshAngle(0, L.GEARS.crank.teeth, L.GEARS.idler.teeth, dir), L.GEARS.idler.teeth, L.GEARS.cam.teeth, dir) - L.camAngle(0);
    part(wheel, 'gearTrain');
    cams.push(g);
    const idler = mesh(mov.timingGearGeometry('idler'), gearMat);
    idler.position.copy(L.idlerAt(b)).setZ(L.GEARS.z);
    part(idler, 'gearTrain');
    idlers.push(idler);
    idlerDir.push(dir);
  }

  // ───────────────────────────── what every cylinder has, twelve times over ─────────────────────────────
  await ctx.progress('Machining twelve cylinder heads');
  const all = eng.perCylinder;
  part(mesh(all(eng.jacketGeometry), M('paintGrey', 'casing', temps.coolant, painted(0x62798c))), 'jacket', 'jacket', { live: liveTemp('Water', temps.coolant) });
  const coolantMat = materials.custom({ color: FLOW.coolant, metalness: 0, roughness: 0.2, opacity: 0.55, cut: FLOW.coolant }, 'fluid');
  part(mesh(all(eng.jacketCoolantGeometry), coolantMat, model, false), 'coolant');
  part(mesh(all(eng.studsGeometry), M('darkSteel', 'casing', temps.coolant)), 'studs');
  const cover = eng.coverGeometry();
  part(mesh(all(() => merge([cover.walls, cover.lid])), M('castAluminium', 'casing', temps.cover, { color: 0xa6aaae })), 'rockerCover');
  mesh(all(eng.valveGuideGeometry), M('bronze', 'casing', temps.cover));
  part(mesh(all(eng.rockerShaftGeometry), M('steel', 'internal', temps.oil, { color: 0x8f949b })), 'rocker');
  part(mesh(all(eng.injectorGeometry), M('steel', 'internal', temps.coolant, { color: 0xb3b8be, roughness: 0.34 })), 'injector', 'injector', {
    live: () => (sim.rack > 0.01 && sim.running ? `Opens ${sim.soiDeg.toFixed(0)}° before top dead centre` : 'Shut'),
  });
  part(mesh(all(eng.pumpGeometry), M('steel', 'casing', temps.frame, { color: 0x8f959c, roughness: 0.45 })), 'injectionPump', 'injectionPump', { live: () => `Rack at ${pct(sim.rack)}` });
  part(mesh(all(eng.fuelPipeGeometry), M('steel', 'internal', temps.ambient, { color: 0xc3c7cc, roughness: 0.3 })), 'fuelPipe');

  // ───────────────────────────── cylinders ─────────────────────────────
  await ctx.progress('Fitting pistons and valve gear');
  const headGeo = eng.headGeometry();
  const linerGeo = eng.linerGeometry();
  const pistonGeo = mov.pistonGeometry();
  const ringsGeo = mov.ringsGeometry();
  const pinGeo = mov.pistonPinGeometry();
  const rodGeo = mov.rodGeometry();
  const pair = (g: THREE.BufferGeometry) => merge([g.clone().translate(0, -L.VALVE.dy, 0), g.clone().translate(0, L.VALVE.dy, 0)]);
  const valveGeo = { intake: pair(mov.valveGeometry(INTAKE)), exhaust: pair(mov.valveGeometry(EXHAUST)) };
  const bridgeGeo = merge([mov.bridgeGeometry(), pair(mov.retainerGeometry().translate(-0.0082, 0, 0))]);
  const springGeo = pair(mov.valveSpringGeometry());
  const rockerGeo = mov.rockerGeometry();
  const pushrodGeo = mov.pushRodGeometry();
  const lifterGeo = mov.lifterGeometry();
  const tappetGeo = mov.pumpTappetGeometry();
  const sweptGeo = mov.sweptGasGeometry();
  const bowlGeo = mov.bowlGasGeometry();

  const ringMat = M('darkSteel', 'internal', temps.oil);
  const pinMat = M('steel', 'internal', temps.oil);
  const rodMat = M('steel', 'internal', temps.oil, { color: 0xb4b8be, roughness: 0.4 });
  const bridgeMat = M('steel', 'internal', temps.oil, { color: 0x9aa0a8, roughness: 0.4 });
  const springMat = M('darkSteel', 'internal', temps.oil);
  const rockerMat = M('steel', 'internal', temps.oil, { roughness: 0.38 });
  const pushrodMat = M('steel', 'internal', temps.oil, { color: 0xc0c4c9 });
  const lifterMat = M('steel', 'internal', temps.oil, { color: 0x9aa0a8 });

  const cylinders: CylinderRig[] = [];
  for (let i = 0; i < N_CYL; i++) {
    const name = cylName(i);
    const group = new THREE.Group();
    group.position.set(0, 0, CYL_Z[i]);
    group.quaternion.copy(L.bankQuaternion(BANK[i]));
    model.add(group);

    part(mesh(linerGeo, M('barrelSteel', 'casing', temps.liner(i), { color: 0x6c7178 }), group), 'liner', `liner${i}`, { live: liveTemp(`${name}: wall`, temps.liner(i)) });
    part(mesh(headGeo, M('castAluminium', 'casing', temps.head(i), { color: 0x787d83, metalness: 0.8, roughness: 0.6, cut: STEEL_CUT }), group), 'head', `head${i}`, {
      name: `Cylinder head ${name}`,
      live: liveTemp('Metal', temps.head(i)),
    });

    const piston = new THREE.Group();
    group.add(piston);
    mesh(pistonGeo, M('steel', 'internal', temps.piston(i), { color: 0x92979d, roughness: 0.45 }), piston);
    mesh(ringsGeo, ringMat, piston);
    mesh(pinGeo, pinMat, piston);
    part(piston, 'piston', 'piston', { live: (u) => `${name}: ${formatValue(sim.cyl[i].p, 'pressure', u, 1)}` });
    const rod = mesh(rodGeo, rodMat, model);
    rod.position.z = CYL_Z[i];
    part(rod, 'rod');

    const valves: ValveRig[] = [];
    for (const kind of ['intake', 'exhaust'] as const) {
      const spec = kind === 'intake' ? INTAKE : EXHAUST;
      const z = L.valveZ(spec);
      const mat = kind === 'intake' ? M('steel', 'internal', temps.intakeValve(i), { color: 0xb9bdc3, roughness: 0.35 }) : M('stainless', 'internal', temps.exhaustValve(i), { color: 0x8d8780 }, true);
      const pairMesh = mesh(valveGeo[kind], mat, group);
      pairMesh.position.set(GEAR.valveX, 0, z);
      part(pairMesh, kind === 'intake' ? 'intakeValve' : 'exhaustValve');
      const bridge = mesh(bridgeGeo, bridgeMat, group);
      bridge.position.set(GEAR.bridgeX, 0, z);
      part(bridge, 'bridge');
      const springs = mesh(springGeo, springMat, group);
      springs.position.set(GEAR.springX, 0, z);
      part(springs, 'valveSpring');
      const rocker = mesh(rockerGeo, rockerMat, group);
      rocker.position.set(GEAR.rockerX, L.ROCKER.pivotY, z);
      part(rocker, 'rocker');
      const pushrod = mesh(pushrodGeo, pushrodMat, group);
      pushrod.position.set(GEAR.rodX, L.CAM.y, z);
      part(pushrod, 'pushrod');
      const lifter = mesh(lifterGeo, lifterMat, group);
      lifter.position.set(GEAR.followerX, L.CAM.y, z);
      part(lifter, 'lifter');
      valves.push({ kind, spec, valves: pairMesh, bridge, springs, rocker, pushrod, lifter });
    }
    const pumpTappet = mesh(tappetGeo, lifterMat, group);
    pumpTappet.position.set(GEAR.followerX, L.CAM.y, 0);
    part(pumpTappet, 'lifter');

    // the charge: what the piston sweeps, and what lies in the bowl of its crown
    const { material: gasMat, uniforms: gasU } = makeDieselGasMaterial(shared, L.RB, 8, 0.3);
    ctx.cutaway.register(gasMat, 'fluid');
    const gas = new THREE.Mesh(sweptGeo, gasMat);
    const bowl = new THREE.Mesh(bowlGeo, gasMat);
    gas.renderOrder = bowl.renderOrder = 2;
    group.add(gas);
    piston.add(bowl);
    gasU.uNozzle.value.set(L.INJECTOR.tip, 0, 0);

    cylinders.push({ index: i, group, piston, rod, valves, pumpTappet, gas, gasU });
  }
  root.updateMatrixWorld(true);
  for (const c of cylinders) c.gasU.uToCyl.value.copy(c.group.matrixWorld).invert();

  // ───────────────────────────── fuel and water along the banks ─────────────────────────────
  await ctx.progress('Piping fuel, water and air');
  part(mesh(eng.fuelHeaderGeometry(), M('steel', 'casing', temps.ambient, { color: 0x9ea4aa })), 'fuelHeader', 'fuelHeader', { live: (u) => formatValue(sim.fuelPressure, 'pressure', u, 1) });
  const gov = eng.governorGeometry();
  part(mesh(gov.body, M('paintGrey', 'casing', temps.oil, painted(0x3f6b57))), 'governor', 'governor', {
    live: () => (sim.tripOverspeed ? 'Overspeed trip' : sim.tripOil ? 'Low oil pressure shutdown' : `Holding ${Math.round(sim.speedRef)} rpm: racks at ${pct(sim.rack)}`),
  });
  part(mesh(gov.links, M('steel', 'casing', temps.ambient, { color: 0xb0b5bb })), 'governor');
  const racks: THREE.Group[] = [];
  const rackMat = M('steel', 'internal', temps.ambient, { color: 0xb9bdc3, roughness: 0.32 });
  for (const b of [0, 1]) {
    const g = new THREE.Group();
    g.position.copy(L.bankPoint(b, L.RACK.x, L.RACK.y));
    model.add(g);
    mesh(mov.rackShaftGeometry(b), rackMat, g);
    part(g, 'rackShaft', 'rackShaft', { live: () => `${pct(sim.rack)} of full fuel, limit ${pct(sim.rackLimit)}` });
    racks.push(g);
  }
  const rails = eng.waterRailGeometry();
  part(mesh(rails.inlet, M('paintGrey', 'casing', temps.coldWater, painted(0x4d6a80))), 'waterRailIn');
  part(mesh(rails.outlet, M('paintGrey', 'casing', temps.coolant, painted(0x4d6a80))), 'waterRailOut', 'waterRailOut', { live: liveTemp('Water', temps.coolant) });
  part(mesh(eng.waterPumpGeometry(), M('castAluminium', 'casing', temps.coldWater, { color: 0x8b9298, cut: STEEL_CUT })), 'waterPump');

  // ───────────────────────────── charge air and exhaust ─────────────────────────────
  await ctx.progress('Mounting the turbocharger');
  part(mesh(eng.airManifoldGeometry(), M('castAluminium', 'casing', temps.chargeAir, { color: 0x9da2a8 })), 'airManifold', 'airManifold', {
    live: (u) => `${formatValue(Math.max(0, sim.pMan - sim.amb.p), 'pressure', u, 2)} of boost, ${formatValue(sim.Tman - K, 'temperature', u)}`,
  });
  part(mesh(eng.exhaustManifoldGeometry(false), M('stainless', 'casing', temps.manifold, {}, true)), 'exhaustManifold', 'exhaustManifold', {
    live: (u) => `Gas ${formatValue(sim.Tegt - K, 'temperature', u)}`,
  });
  for (let i = 0; i < N_CYL; i++) {
    part(mesh(eng.exhaustBranchGeometry(i), M('stainless', 'casing', temps.branch(i), {}, true)), 'exhaustManifold', `exhaustBranch${i}`, {
      name: `Exhaust elbow ${cylName(i)}`,
      live: (u) => `Gas ${formatValue(sim.cyl[i].egt - K, 'temperature', u)}`,
    });
  }
  const tc = eng.turboCasingGeometry();
  part(mesh(tc.turbine, M('barrelSteel', 'casing', temps.turbine, { color: 0x5d5853 }, true)), 'turbine', 'turbine', { live: (u) => `Gas in at ${formatValue(sim.Tegt - K, 'temperature', u)}` });
  part(mesh(tc.nozzles, M('stainless', 'casing', temps.turbineWheel, { color: 0x8a8279 }, true)), 'turbine');
  part(mesh(tc.bearing, M('castAluminium', 'casing', temps.turboBearing, { color: 0x80858b, cut: STEEL_CUT })), 'turboBearing');
  part(mesh(tc.compressor, M('castAluminium', 'casing', temps.compressor)), 'compressor', 'compressor', {
    live: (u) => `Air out at ${formatValue(sim.turbo.T2 - K, 'temperature', u)}`,
  });
  part(mesh(tc.filter, M('filterPaper', 'casing', temps.ambient, { color: 0xb9ad8c })), 'airFilter');
  part(mesh(tc.filterEnd, M('paintBlack', 'casing', temps.ambient, { cut: STEEL_CUT })), 'airFilter');
  const turbo = new THREE.Group();
  turbo.position.set(0, L.TURBO.y, 0);
  model.add(turbo);
  const tr = mov.turboRotorGeometry();
  // a fixture as far as the cuts go: a section across the engine takes the rotor with it, and only the turbocharger's own cut leaves it whole
  mesh(tr.shaft, M('steel', 'fixture', temps.turboBearing), turbo);
  mesh(tr.turbine, M('stainless', 'fixture', temps.turbineWheel, { color: 0x8a8279 }, true), turbo);
  mesh(tr.impeller, M('machinedAluminium', 'fixture', temps.compressor), turbo);
  part(turbo, 'turboRotor', 'turboRotor', { live: () => `${(Math.round(sim.turbo.rpm / 100) * 100).toLocaleString('en-US')} rpm` });
  const stack = eng.stackGeometry();
  part(mesh(stack.pipe, M('stainless', 'casing', temps.stack, { color: 0x7d7872 })), 'stack');
  part(mesh(stack.silencer, M('paintBlack', 'casing', temps.silencer, { roughness: 0.6, cut: STEEL_CUT })), 'stack', 'stack', {
    live: () => (sim.white > 0.15 ? 'White smoke: unburned fuel' : sim.smoke > 0.3 ? 'Black smoke: more fuel than air' : sim.smoke > 0.08 ? 'A light haze' : sim.running ? 'Clean' : 'Nothing'),
  });
  const ic = eng.intercoolerGeometry();
  part(mesh(ic.casing, M('castAluminium', 'casing', temps.intercooler, { color: 0x959ba1 })), 'intercooler', 'intercooler', {
    live: (u) => `Air in ${formatValue(sim.turbo.T2 - K, 'temperature', u)}, out ${formatValue(sim.Tman - K, 'temperature', u)}`,
  });
  part(mesh(ic.core, M('copper', 'fixture', temps.intercooler)), 'intercooler');
  part(mesh(ic.neck, M('castAluminium', 'casing', temps.compressor)), 'intercooler');

  // ───────────────────────────── alternator and starting ─────────────────────────────
  await ctx.progress('Coupling the alternator');
  part(mesh(plt.skidGeometry(), M('standSteel', 'fixture')), 'skid');
  const alt = plt.alternatorGeometry();
  part(mesh(alt.shell, M('paintGrey', 'casing', temps.alternator, { color: 0x4d6257, cut: STEEL_CUT })), 'alternator', 'alternator', {
    live: (u) => (sim.loadPower > 1e3 ? `${formatValue(sim.loadPower, 'power', u)} at ${formatValue(sim.altVolts, 'voltage', u, 0)}` : 'No load'),
  });
  part(mesh(alt.windings, M('copper', 'casing', temps.alternator)), 'alternator');
  part(mesh(alt.exciter, M('paintGrey', 'casing', temps.ambient, painted(0x7a828a))), 'exciter', 'exciter', { live: () => `Load regulator at ${pct(sim.regulator)}` });
  part(mesh(alt.terminals, M('paintGrey', 'fixture', temps.ambient, painted(0x7a828a))), 'terminals');
  part(mesh(alt.feet, M('standSteel', 'fixture')), 'alternator');
  part(mesh(merge(plt.busPaths().map((p) => sweepRod(p, 0.024, 40, 10))), M('rubber', 'fixture', temps.ambient, { color: 0xb5571d, roughness: 0.6, cut: 0xb5571d })), 'busCable', 'busCable', {
    live: (u) => formatValue(sim.altAmps, 'current', u, 0),
  });
  part(mesh(plt.starterGeometry(), M('paintBlack', 'fixture', temps.starter, { cut: STEEL_CUT })), 'starter', 'starter', {
    live: (u) => (sim.starterOn ? `Cranking: ${formatValue(-sim.amps, 'current', u, 0)}` : 'At rest'),
  });
  const pinions: THREE.Group[] = [];
  const pinionMat = M('brass', 'fixture');
  for (const side of [-1, 1]) {
    const g = new THREE.Group();
    g.position.copy(L.starterAt(side)).setZ(L.STARTER.rest);
    mesh(mov.starterPinionGeometry(), pinionMat, g);
    model.add(g);
    part(g, 'starter');
    pinions.push(g);
  }
  const batt = plt.batteryGeometry();
  part(mesh(batt.case, M('plastic', 'fixture', temps.ambient, { color: 0x1b2430 })), 'battery', 'battery', {
    live: (u) => `${formatValue(sim.soc, 'percent', u)} charged, ${formatValue(sim.volts, 'voltage', u, 0)}`,
  });
  part(mesh(batt.cells, M('brass', 'fixture')), 'battery');
  part(mesh(merge(plt.starterCablePaths().map((p) => sweepRod(p, 0.02, 60, 8))), M('paintRed', 'fixture', temps.ambient, { color: 0x8f1d18, roughness: 0.6, cut: 0x8f1d18 })), 'cable');

  // ───────────────────────────── resistors and radiators ─────────────────────────────
  await ctx.progress('Setting up the resistors and the radiators');
  const bank = plt.loadBankGeometry();
  const K_ = L.LOAD_BANK;
  const kx = (K_.x0 + K_.x1) / 2;
  const kz = (K_.z0 + K_.z1) / 2;
  part(mesh(bank.cabinet, M('standSteel', 'fixture', temps.gridCabinet)), 'loadBank', 'loadBank', { live: (u) => `Turning ${formatValue(sim.loadPower, 'power', u)} into heat` });
  part(mesh(bank.grids, M('stainless', 'fixture', temps.grid, { color: 0x7f7a74, roughness: 0.55 }, true)), 'grid', 'grid', { live: liveTemp('Ribbon', temps.grid) });
  part(mesh(bank.shroud, M('paintYellow', 'fixture', temps.gridCabinet)), 'gridFan');
  const fanMat = M('paintBlack', 'fixture', temps.ambient, { color: 0x2b2e33 });
  const gridFan = new THREE.Group();
  gridFan.position.set(kx, K_.y1 + 0.1, kz);
  model.add(gridFan);
  mesh(mov.fanGeometry(K_.fanR, 6), fanMat, gridFan);
  part(gridFan, 'gridFan');

  const R = L.RADIATOR;
  const rx = (R.x0 + R.x1) / 2;
  const rad = plt.radiatorGeometry();
  part(mesh(rad.core, M('machinedAluminium', 'fixture', temps.radiator, { color: 0x6c7076, roughness: 0.6 })), 'radiator', 'radiator', { live: liveTemp('Water in', temps.coolant) });
  part(mesh(rad.tanks, M('paintBlack', 'fixture', temps.radiator)), 'radiator');
  part(mesh(rad.stand, M('standSteel', 'fixture')), 'radiator');
  part(mesh(rad.shrouds, M('paintGrey', 'fixture', temps.ambient, painted(0x8a9299))), 'radiatorFan');
  const fans: THREE.Group[] = [];
  L.FAN_Z.forEach((z, k) => {
    const g = new THREE.Group();
    g.position.set(rx, R.fanY, z);
    model.add(g);
    mesh(mov.fanGeometry(R.fanR, 8), fanMat, g);
    part(g, 'radiatorFan', `radiatorFan${k}`, { live: () => (sim.fanSpeed * 2 - k > 0.05 ? 'Running' : sim.faults.fan ? 'Failed' : 'Off') });
    fans.push(g);
  });
  const water = plt.waterPipeGeometry();
  part(mesh(water.hot, M('paintGrey', 'fixture', temps.coolant, painted(0x4d6a80))), 'waterPipe');
  part(mesh(water.cold, M('paintGrey', 'fixture', temps.radiatorOut, painted(0x4d6a80))), 'waterPipe');
  part(mesh(water.thermostat, M('bronze', 'fixture', temps.coolant)), 'thermostat', 'thermostat', {
    live: () => (sim.thermostat > 0.98 ? 'Fully open' : sim.thermostat < 0.02 ? 'Shut: the water goes straight back to the pump' : `${pct(sim.thermostat)} open`),
  });

  // ───────────────────────────── oil and fuel outside the engine ─────────────────────────────
  part(mesh(plt.oilCoolerGeometry(), M('paintGrey', 'fixture', temps.oilCooler, painted(0x8c7a3a))), 'oilCooler', 'oilCooler', { live: liveTemp('Oil', temps.oil) });
  part(mesh(plt.oilFilterGeometry(), M('paintGrey', 'fixture', temps.oil, painted(0x8c7a3a))), 'oilFilter');
  part(mesh(plt.oilPipeGeometry(), M('steel', 'fixture', temps.oil, { color: 0x9a8a5c })), 'oilPipe');
  const tank = plt.tankGeometry();
  part(mesh(tank.shell, M('paintGrey', 'fixture', temps.ambient, { color: 0x454d55, cut: STEEL_CUT })), 'tank', 'tank', { live: (u) => `${formatValue(Math.max(0, sim.tank), 'volume', u)} of fuel` });
  part(mesh(tank.cap, M('paintRed', 'fixture')), 'tank');
  part(mesh(tank.feet, M('standSteel', 'fixture')), 'tank');
  part(mesh(tank.pump, M('steel', 'fixture', temps.ambient, { color: 0x8f959c })), 'transferPump', 'transferPump', {
    live: (u) => (sim.pumpOn ? `Running: ${formatValue(sim.fuelPressure, 'pressure', u, 1)}` : 'Off'),
  });
  const tankFuel = mesh(plt.tankFuelGeometry(), materials.custom({ color: FLOW.fuel, metalness: 0, roughness: 0.1, opacity: 0.6, cut: FLOW.fuel }, 'fixture'), model, false);
  tankFuel.position.y = L.TANK_FUEL.floor;
  part(tankFuel, 'fuel');
  part(mesh(plt.fuelLineGeometry(), M('steel', 'fixture', temps.ambient, { color: 0xb0b5bb, roughness: 0.38 })), 'fuelLine');

  // someone to measure it all against
  const figure = figureGeometry();
  const who = new THREE.Group();
  who.position.copy(L.FIGURE);
  who.rotation.y = -Math.PI / 2;
  model.add(who);
  mesh(figure.body, M('plastic', 'fixture', temps.ambient, { color: 0x3d5a80, roughness: 0.8 }), who);
  mesh(figure.helmet, M('paintYellow', 'fixture'), who);
  part(who, 'figure');

  const output = new THREE.Object3D();
  output.position.set(kx, K_.y1 + 0.5, kz);
  model.add(output);

  // ───────────────────────────── name tags ─────────────────────────────
  const E = (cyl: number, x: number, y: number, z = 0) => L.cylToEngine(cyl, v3(x, y, z));
  const T = L.TURBO;
  const A = L.ALTERNATOR;
  tag(v3(L.FRAME.wallX + 0.01, -0.12, 0.63), 'frame');
  tag(v3(L.PAN.half, -0.62, -0.4), 'pan');
  tag(E(1, L.HEAD.x0 + 0.1, 0.04, 0.19), 'head', 'head1', 'Cylinder head');
  tag(E(3, L.COVER.x1 + 0.02, -0.06, 0), 'rockerCover');
  tag(E(2, L.PUMP.top + 0.03, L.PUMP.y - 0.04, 0), 'injectionPump');
  tag(v3(0, 0.2, 1.5), 'damper');
  tag(v3(0, L.GEARS.cam.r + 0.3, L.GEAR_CASE.z0), 'gearCase');
  tag(v3(0, L.AIR_MANIFOLD.y, L.AIR_MANIFOLD.z0 - 0.03), 'airManifold');
  tag(v3(0, L.EXH_MANIFOLD.y + L.EXH_MANIFOLD.r + 0.03, -0.6), 'exhaustManifold');
  tag(v3(0.2, T.y + T.casingR, T.collector[1]), 'turbine');
  tag(v3(0.25, T.y + T.voluteR - 0.05, T.volute[1]), 'compressor');
  tag(v3(0, T.y + T.filterR + 0.03, T.filter[1] - 0.1), 'airFilter');
  tag(v3(0.2, L.STACK.drumTop - 0.1, T.stackZ + 0.2), 'stack');
  tag(v3(L.INTERCOOLER.x + 0.01, 0.72, 1.95), 'intercooler');
  tag(v3(L.GOVERNOR.x, L.GOVERNOR.y + L.GOVERNOR.h / 2 + 0.1, L.GOVERNOR.z), 'governor');
  tag(v3(L.WATER_PUMP.x, L.WATER_PUMP.y, L.WATER_PUMP.z1 + 0.08), 'waterPump');
  tag(v3(L.OIL_PUMP.x, L.OIL_PUMP.y, L.OIL_PUMP.z1 + 0.06), 'oilPump');
  tag(v3(L.OIL_COOLER.x + L.OIL_COOLER.r, L.OIL_COOLER.y + 0.04, 0.65), 'oilCooler');
  tag(v3(L.OIL_FILTER.x + 0.05, L.OIL_FILTER.y1 + 0.02, L.OIL_FILTER.z), 'oilFilter');
  tag(v3(0.3, A.r - 0.06, (A.z0 + A.z1) / 2 + 0.25), 'alternator');
  tag(v3(0, 0.3, A.exciter), 'exciter');
  tag(v3(0, L.FLYWHEEL.ringR + 0.03, L.FLYWHEEL.z), 'flywheel');
  tag(L.starterAt(1).add(v3(0.1, 0.02, -1.2)), 'starter');
  tag(v3(kx, K_.y1 + 0.24, kz), 'loadBank');
  tag(v3(rx, R.top + 0.04, (R.z0 + R.z1) / 2), 'radiator');
  tag(L.THERMOSTAT.clone().add(v3(0, 0.12, 0)), 'thermostat');
  tag(v3((L.TANK.x0 + L.TANK.x1) / 2, L.TANK.y1 + 0.04, 0.9), 'tank');
  tag(L.TRANSFER_PUMP.clone().add(v3(0, 0.1, 0.3)), 'transferPump');
  tag(v3((L.BATTERY.x0 + L.BATTERY.x1) / 2, L.BATTERY.y1 + 0.05, (L.BATTERY.z0 + L.BATTERY.z1) / 2), 'battery');
  tag(L.FIGURE.clone().add(v3(0, 1.86, 0)), 'figure', 'figure', '1.75 m');

  return { root, model, kit, cylinders, rotor, cams, idlers, idlerDir, racks, turbo, fans, gridFan, pinions, oil, tankFuel, output };
}
