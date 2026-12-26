import * as THREE from 'three';
import { DEG } from '../../../core/mathx';
import { v3 } from '../../../core/geom';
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
import { BANK, CRANK_NAMES, CRANK_POS, EXHAUST_CRANK, FIRE_ANGLE, INLET_CRANK, N_CYL, ROW, ROW_Z, cylName } from '../params';
import { PART_TEXT } from '../partsInfo';
import { type DelticSim, HEADER } from '../sim';

type TempFn = (s: DelticSim) => number;

const K = 273.15;
/** section colour of steel, for the painted parts that are made of it */
const STEEL_CUT = 0xd9862f;
/** the light grey-green of the engine, and the dark green of the machines round it */
const ENGINE = 0x8b9a90;
const GREEN = 0x2f4d3d;

/** What the view keeps track of that the simulation does not, for the thermal picture. */
export const viewHeat = { generator: 0 };

/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: (s: DelticSim) => s.amb.T - K,
  coolant: (s: DelticSim) => s.Tcool - K,
  oil: (s: DelticSim) => s.Toil - K,
  block: (s: DelticSim) => 0.75 * s.Tcool + 0.25 * s.Toil - K,
  crankcase: (s: DelticSim) => 0.85 * s.Toil + 0.15 * s.amb.T - K,
  liner: (i: number) => (s: DelticSim) => 0.45 * s.cyl[i].Th + 0.55 * s.Tcool - K,
  exhaustPiston: (i: number) => (s: DelticSim) => s.cyl[i].Th + 0.4 * (s.cyl[i].Th - s.Tcool) - K,
  inletPiston: (i: number) => (s: DelticSim) => s.cyl[i].Th + 0.1 * (s.cyl[i].Th - s.Tcool) - K,
  chest: (s: DelticSim) => s.Tchest - K,
  blower: (s: DelticSim) => s.amb.T + 0.8 * (s.Tblower - s.amb.T) - K,
  manifold: (s: DelticSim) => s.Tpipe - K,
  pipe: (s: DelticSim) => 0.5 * (s.Tpipe + s.Tdrum) - K,
  drum: (s: DelticSim) => s.Tdrum - K,
  stack: (s: DelticSim) => s.amb.T + 0.8 * (s.Tdrum - s.amb.T) + 160 * s.fire - K,
  /** thin and open to the air: they are soon cool */
  drain: (s: DelticSim) => s.amb.T + 0.25 * (s.Tdrum - s.amb.T) - K,
  radiator: (s: DelticSim) => s.amb.T + s.thermostat * (0.8 - 0.25 * s.fanSpeed) * (s.Tcool - s.amb.T) - K,
  radiatorOut: (s: DelticSim) => s.amb.T + s.thermostat * (0.65 - 0.3 * s.fanSpeed) * (s.Tcool - s.amb.T) - K,
  oilCooler: (s: DelticSim) => 0.5 * (s.Toil + s.Tcool) - K,
  grid: (s: DelticSim) => s.Tgrid - K,
  gridCabinet: (s: DelticSim) => s.amb.T + 0.12 * (s.Tgrid - s.amb.T) - K,
  generator: (s: DelticSim) => s.amb.T - K + viewHeat.generator + 60 * s.starterHeat,
  motor: (s: DelticSim) => s.amb.T + 0.6 * (s.Tmotor - s.amb.T) - K,
} satisfies Record<string, TempFn | ((i: number) => TempFn)>;

export interface CylinderRig {
  index: number;
  group: THREE.Group;
  exhaustPiston: THREE.Group;
  inletPiston: THREE.Group;
  /** the two rods stand in the engine's frame, not the cylinder's */
  fork: THREE.Mesh;
  blade: THREE.Mesh;
  tappet: THREE.Mesh;
  /** the gas between the crowns, stretched as the pistons move */
  gas: THREE.Mesh;
  gasU: DieselGasUniforms;
}

export interface Rig {
  /** what the bench is given: drawn at the bench's own scale */
  root: THREE.Group;
  /** everything in true metres, shrunk to fit */
  model: THREE.Group;
  kit: RigKit<DelticSim>;
  cylinders: CylinderRig[];
  /** each crankshaft with its gear */
  cranks: THREE.Group[];
  /** output gear, coupling and armature */
  output: THREE.Group;
  upperIdlers: THREE.Mesh[];
  lowerIdlers: THREE.Mesh[];
  cams: THREE.Group[];
  racks: THREE.Mesh[];
  blower: THREE.Group;
  /** the two halves of each shaft that drives it: at the gears, and at the blower */
  drive: { gears: THREE.Mesh; blower: THREE.Mesh }[];
  /** the piece of the fan's shaft in the gear case, the shaft itself, and the fan with its hub */
  fanStub: THREE.Mesh;
  cardan: THREE.Mesh;
  fan: THREE.Group;
  gridFan: THREE.Group;
  axle: THREE.Group;
  pinion: THREE.Mesh;
  oil: THREE.Mesh;
  drumOil: THREE.Mesh;
  water: THREE.Mesh;
  tankFuel: THREE.Mesh;
  /** where the read-out of the electrical output hangs: over the resistors, and over the driven axle */
  readout: THREE.Object3D;
  trainReadout: THREE.Object3D;
}

/** The pool in the round bottom of the drum, drawn for a depth of one centimetre: wider by the root of what it is made deeper by, it keeps to the wall. */
function drumPool(): THREE.BufferGeometry {
  const r = L.DRUM.r - L.DRUM.wall;
  const depth = 0.01;
  const half = Math.sqrt((2 * r * depth) / 1.08);
  const s = new THREE.Shape();
  const n = 16;
  for (let k = 0; k <= n; k++) {
    const x = half * (-1 + (2 * k) / n);
    const y = (1.08 * x * x) / (2 * r);
    if (k) s.lineTo(x, y);
    else s.moveTo(x, y);
  }
  s.closePath();
  const len = 2 * L.DRUM.z - 0.08;
  return new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false }).translate(0, 0, -len / 2);
}
/** Depth of the pool for a quantity of oil in litres, m. */
export function poolDepth(litres: number): number {
  // the segment of a circle holds 4/3 x half width x depth, and the half width goes with the root of the depth
  const r = L.DRUM.r - L.DRUM.wall;
  const area = Math.max(0, litres) / 1000 / (2 * L.DRUM.z - 0.08);
  return Math.pow((area * 0.75) / Math.sqrt((2 * r) / 1.08), 2 / 3);
}
export const POOL_UNIT = 0.01;

/** Build the whole engine and its test bed. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: DelticSim, shared: GasShared): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'napier-deltic';
  const model = new THREE.Group();
  model.scale.setScalar(L.SCALE);
  root.add(model);
  const kit = new RigKit<DelticSim>(ctx, materials, sim, model, PART_TEXT, temps.ambient);
  const { M, mesh, part, tag, liveTemp } = kit;
  const painted = (color = ENGINE) => ({ color, cut: STEEL_CUT });
  const pct = (x: number) => `${(x * 100).toFixed(0)} %`;
  const group = (x = 0, y = 0, z = 0): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    model.add(g);
    return g;
  };

  // ───────────────────────────── the triangle ─────────────────────────────
  await ctx.progress('Casting three cylinder blocks');
  part(mesh(eng.blocksGeometry(), M('paintGrey', 'casing', temps.block, { color: ENGINE })), 'block', 'block', { live: liveTemp('Water', temps.coolant) });
  const cases = eng.crankcaseGeometry();
  const caseMat = M('paintGrey', 'casing', temps.crankcase, { color: 0x77867d });
  part(mesh(cases.upper, caseMat), 'upperCase');
  part(mesh(cases.lower, caseMat), 'lowerCase', 'lowerCase', { live: liveTemp('Oil', temps.oil) });
  part(mesh(eng.bulkheadGeometry(), M('castAluminium', 'casing', temps.crankcase, { color: 0x8a9088 })), 'upperCase');
  part(mesh(eng.mainBearingGeometry(), M('bronze', 'casing', temps.oil)), 'mainBearing', 'mainBearing', { live: (u) => `Oil at ${formatValue(sim.oilPressure, 'pressure', u, 1)}` });
  part(mesh(eng.boltsGeometry(), M('darkSteel', 'casing', temps.crankcase)), 'bolts');
  part(mesh(eng.gearCaseGeometry(), M('paintGrey', 'casing', temps.oil, { color: 0x77867d })), 'gearCase');
  part(mesh(eng.feetGeometry(), M('standSteel', 'fixture', temps.crankcase)), 'skid');
  const coolantMat = materials.custom({ color: FLOW.coolant, metalness: 0, roughness: 0.2, opacity: 0.55, cut: FLOW.coolant }, 'fluid');
  part(mesh(eng.coolantGeometry(), coolantMat, model, false), 'coolant', 'coolant', { live: liveTemp('Water', temps.coolant) });

  const oilMat = materials.custom({ color: 0x8a5d10, metalness: 0, roughness: 0.15, opacity: 0.85, cut: 0x8a5d10 }, 'fluid');
  const oil = mesh(eng.oilPoolGeometry(), oilMat, model, false);
  oil.position.y = L.OIL_POOL.floor;
  part(oil, 'oil', 'oil', { live: liveTemp('Oil', temps.oil) });

  // ───────────────────────────── crankshafts and gears ─────────────────────────────
  await ctx.progress('Forging three crankshafts');
  const crankMat = M('steel', 'internal', temps.oil);
  const gearMat = M('darkSteel', 'internal', temps.oil, { color: 0x72777e });
  const keyed = L.gearAngles(0);
  const crankGear = mov.phasingGearGeometry('crank');
  const cranks = CRANK_POS.map(([x, y], k) => {
    const g = group(x, y);
    part(mesh(mov.crankshaftGeometry(k), crankMat, g), k === 2 ? 'lowerCrankshaft' : 'crankshaft', `crankshaft${k}`, {
      name: k === 2 ? 'Lower crankshaft (CA)' : `Upper crankshaft (${CRANK_NAMES[k]})`,
      live: () => `${Math.round(Math.abs(sim.omega) * 9.5493)} rpm, ${k === 2 ? 'anticlockwise' : 'clockwise'}`,
    });
    // keyed to its shaft where its teeth fall into those of the idler
    const wheel = mesh(crankGear, gearMat, g);
    wheel.position.z = L.GEARS.z;
    wheel.rotation.z = keyed.crank[k];
    part(wheel, 'crankGear');
    return g;
  });
  const idlerMat = M('steel', 'internal', temps.oil, { color: 0x8d8676, roughness: 0.4 });
  const idlers = (kind: 'upper' | 'lower', at: THREE.Vector3[]) => {
    const geo = mov.phasingGearGeometry(kind);
    return at.map((p) => {
      const m = mesh(geo, idlerMat);
      m.position.copy(p);
      part(m, kind === 'upper' ? 'upperIdler' : 'lowerIdler');
      return m;
    });
  };
  const upperIdlers = idlers('upper', L.UPPER_IDLER);
  const lowerIdlers = idlers('lower', L.LOWER_IDLER);
  const output = group();
  const outGear = mesh(mov.phasingGearGeometry('output'), gearMat, output);
  outGear.position.z = L.GEARS.z;
  part(outGear, 'outputGear', 'outputGear', { live: (u) => formatValue(sim.power, 'power', u) });
  part(mesh(mov.outputShaftGeometry(), crankMat, output), 'outputShaft', 'outputShaft', { live: (u) => formatValue(sim.power, 'power', u) });

  // ───────────────────────────── cylinders ─────────────────────────────
  await ctx.progress('Fitting thirty-six pistons');
  const linerGeo = eng.linerGeometry();
  const pistonGeo = mov.pistonGeometry();
  const ringsGeo = mov.ringsGeometry();
  const forkGeo = mov.forkRodGeometry();
  const bladeGeo = mov.bladeRodGeometry();
  const gasGeo = mov.gasGeometry();
  const tappetGeo = mov.tappetGeometry();
  const ringMat = M('darkSteel', 'internal', temps.oil);
  const forkMat = M('steel', 'internal', temps.oil, { color: 0xb8a898, roughness: 0.4 });
  const bladeMat = M('steel', 'internal', temps.oil, { color: 0xa3b0bd, roughness: 0.4 });
  const tappetMat = M('steel', 'internal', temps.oil, { color: 0x9aa0a8 });
  const cylinders: CylinderRig[] = [];
  for (let i = 0; i < N_CYL; i++) {
    const name = cylName(i);
    const g = group();
    L.bankMatrix(BANK[i], ROW_Z[ROW[i]]).decompose(g.position, g.quaternion, new THREE.Vector3());
    part(mesh(linerGeo, M('barrelSteel', 'casing', temps.liner(i), { color: 0x6c7178 }), g), 'liner', `liner${i}`, { name: `Cylinder liner ${name}`, live: liveTemp('Wall', temps.liner(i)) });

    const live = (u: Parameters<typeof formatValue>[2]) => `${name}, fires at ${FIRE_ANGLE[i]}°: ${formatValue(sim.cyl[i].p, 'pressure', u, 1)}`;
    const exhaustPiston = new THREE.Group();
    g.add(exhaustPiston);
    mesh(pistonGeo, M('steel', 'internal', temps.exhaustPiston(i), { color: 0xb08d74, roughness: 0.45 }), exhaustPiston);
    mesh(ringsGeo, ringMat, exhaustPiston);
    part(exhaustPiston, 'exhaustPiston', 'exhaustPiston', { live });
    const inletPiston = new THREE.Group();
    inletPiston.rotation.z = L.HALF_TURN;
    g.add(inletPiston);
    mesh(pistonGeo, M('steel', 'internal', temps.inletPiston(i), { color: 0x8fa3b8, roughness: 0.45 }), inletPiston);
    mesh(ringsGeo, ringMat, inletPiston);
    part(inletPiston, 'inletPiston', 'inletPiston', { live });

    const fork = mesh(forkGeo, forkMat);
    const blade = mesh(bladeGeo, bladeMat);
    fork.position.z = blade.position.z = ROW_Z[ROW[i]];
    part(fork, 'forkRod');
    part(blade, 'bladeRod');

    const tappet = mesh(tappetGeo, tappetMat, g);
    tappet.position.set(L.CAM.x, L.CAM.y + L.CAM.baseR + 0.0004, 0);
    part(tappet, 'tappet');

    // the injector sprays from the side of the bore across the space between the crowns
    const { material: gasMat, uniforms: gasU } = makeDieselGasMaterial(shared, L.RB, 10, 0);
    ctx.cutaway.register(gasMat, 'fluid');
    const gas = new THREE.Mesh(gasGeo, gasMat);
    gas.renderOrder = 2;
    g.add(gas);
    gasU.uNozzle.value.set(0, L.RB, 0);
    cylinders.push({ index: i, group: g, exhaustPiston, inletPiston, fork, blade, tappet, gas, gasU });
  }
  root.updateMatrixWorld(true);
  for (const c of cylinders) c.gasU.uToCyl.value.copy(c.group.matrixWorld).invert();

  // ───────────────────────────── injection ─────────────────────────────
  await ctx.progress('Setting eighteen injection pumps');
  part(mesh(eng.camBoxGeometry(), M('castAluminium', 'casing', temps.block, { color: 0xa3a7a6 })), 'camBox');
  const camMat = M('steel', 'internal', temps.oil, { roughness: 0.34 });
  const cams = [0, 1, 2].map((bank) => {
    const at = L.bankPoint(bank, L.CAM.x, L.CAM.y);
    const g = group(at.x, at.y);
    part(mesh(mov.camshaftGeometry(bank), camMat, g), 'camshaft');
    return g;
  });
  part(mesh(eng.pumpsGeometry(), M('steel', 'casing', temps.block, { color: 0x8f959c, roughness: 0.45 })), 'injectionPump', 'injectionPump', { live: () => `Rack at ${pct(sim.rack)}` });
  part(mesh(eng.fuelPipeGeometry(), M('steel', 'internal', temps.ambient, { color: 0xc3c7cc, roughness: 0.3 })), 'fuelPipe');
  part(mesh(eng.injectorGeometry(), M('steel', 'internal', temps.coolant, { color: 0xb3b8be, roughness: 0.34 })), 'injector');
  part(mesh(eng.fuelHeaderGeometry(), M('steel', 'casing', temps.ambient, { color: 0x9ea4aa })), 'fuelHeader', 'fuelHeader', { live: (u) => formatValue(sim.fuelPressure, 'pressure', u, 1) });
  const rackGeo = mov.rackGeometry();
  const rackMat = M('brass', 'internal', temps.ambient, { roughness: 0.36 });
  const racks = [0, 1, 2].map((bank) => {
    const g = group();
    L.bankMatrix(bank).decompose(g.position, g.quaternion, new THREE.Vector3());
    const m = mesh(rackGeo, rackMat, g);
    part(m, 'rack', 'rack', { live: () => `${pct(sim.rack)} of full fuel` });
    return m;
  });
  const gov = eng.governorGeometry();
  part(mesh(gov.body, M('paintGrey', 'casing', temps.oil, painted(GREEN))), 'governor', 'governor', {
    live: () => (sim.tripOverspeed ? 'Overspeed trip' : sim.tripOil ? 'Low oil pressure shutdown' : sim.tripWater ? 'Low water shutdown' : `Holding ${Math.round(sim.speedRef)} rpm: racks at ${pct(sim.rack)}`),
  });
  part(mesh(gov.links, M('steel', 'casing', temps.ambient, { color: 0xb0b5bb })), 'governor');

  // ───────────────────────────── air ─────────────────────────────
  await ctx.progress('Mounting the blower');
  part(mesh(eng.trunkGeometry(), M('castAluminium', 'casing', temps.chest, { color: 0x9da9b3 })), 'trunk', 'trunk', {
    live: (u) => `${formatValue(Math.max(0, sim.pChest - sim.amb.p), 'pressure', u, 2)} above outside, ${formatValue(sim.Tchest - K, 'temperature', u)}`,
  });
  const airMat = M('castAluminium', 'casing', temps.blower, { color: 0xa9adb1 });
  part(mesh(eng.deliveryGeometry(), airMat), 'delivery');
  const bl = eng.blowerGeometry();
  part(mesh(bl.casing, airMat), 'blowerCasing', 'blowerCasing', { live: (u) => `Air out at ${formatValue(sim.Tblower - K, 'temperature', u)}` });
  part(mesh(bl.screen, M('steel', 'casing', temps.ambient, { color: 0x7e858b })), 'blowerScreen');
  part(mesh(bl.gearbox, M('castAluminium', 'casing', temps.oil, { color: 0x8a9095 })), 'blowerGearbox');
  part(mesh(bl.filter, M('filterPaper', 'casing', temps.ambient, { color: 0xb9ad8c })), 'airFilter', 'airFilter', { live: (u) => formatValue(sim.airFlow, 'massFlow', u, 2) });
  part(mesh(bl.ends, M('paintGrey', 'casing', temps.ambient, painted(GREEN))), 'airFilter');
  part(mesh(eng.shaftTubeGeometry(), M('steel', 'casing', temps.oil, { color: 0x888e95 })), 'blowerShaft');
  const wheel = mov.blowerWheelGeometry();
  const blower = group();
  mesh(wheel.wheel, M('machinedAluminium', 'fixture', temps.blower), blower);
  mesh(wheel.shaft, M('steel', 'fixture', temps.oil), blower);
  part(blower, 'blowerWheel', 'blowerWheel', { live: () => `${(Math.round((sim.blowerW * 9.5493) / 10) * 10).toLocaleString('en-US')} rpm` });
  const shaftMat = M('steel', 'internal', temps.oil, { color: 0xc0c4c9 });
  const halves = mov.blowerShaftGeometry();
  const drive = L.BLOWER_SHAFT.at.map((p) => {
    const half = (g: THREE.BufferGeometry) => {
      const m = mesh(g, shaftMat);
      m.position.set(p.x, p.y, 0);
      part(m, 'blowerShaft', 'blowerShaft', { live: () => (sim.faults.blower ? 'Broken' : 'Turning with the gears') });
      return m;
    };
    return { gears: half(halves.gears), blower: half(halves.blower) };
  });

  // ───────────────────────────── exhaust ─────────────────────────────
  await ctx.progress('Rolling the collector drum');
  part(mesh(eng.manifoldGeometry(), M('stainless', 'casing', temps.manifold, { color: 0x8f8a80 }, true)), 'manifold', 'manifold', { live: (u) => `Gas ${formatValue(sim.Tegt - K, 'temperature', u)}` });
  part(mesh(eng.exhaustPipeGeometry(), M('stainless', 'casing', temps.pipe, { color: 0x857b70 }, true)), 'exhaustPipe', 'exhaustPipe', { live: (u) => `Gas ${formatValue(sim.Tegt - K, 'temperature', u)}` });
  const litres = (u: Parameters<typeof formatValue>[2]) => `${formatValue(sim.drumOil, 'volume', u, 1)} of oil in it`;
  part(mesh(eng.drumGeometry(), M('barrelSteel', 'casing', temps.drum, { color: 0x6b625a }, true)), 'drum', 'drum', { live: (u) => (sim.fire > 0.05 ? 'On fire inside' : litres(u)) });
  part(mesh(eng.stackGeometry(), M('barrelSteel', 'casing', temps.stack, { color: 0x575049 }, true)), 'stack', 'stack', {
    live: () => (sim.fire > 0.05 ? 'Flames' : sim.blue > 0.3 ? 'Blue smoke: lubricating oil' : sim.white > 0.2 ? 'White smoke: steam or unburned fuel' : sim.smoke > 0.3 ? 'Black smoke: more fuel than air' : sim.running ? 'Nearly clean' : 'Nothing'),
  });
  part(mesh(eng.drainGeometry(), M('steel', 'fixture', temps.drain, { color: 0x7d7468 })), 'drain', 'drain', { live: () => (sim.faults.drains ? 'Blocked' : 'Open') });
  const drumOil = mesh(drumPool(), materials.custom({ color: 0x5a3c0c, metalness: 0, roughness: 0.1, opacity: 0.92, cut: 0x7a5210 }, 'fluid'), model, false);
  drumOil.position.set(0, L.DRUM.y - L.DRUM.r + L.DRUM.wall + 0.0004, 0);
  part(drumOil, 'drumOil', 'drumOil', { live: (u) => formatValue(sim.drumOil, 'volume', u, 1) });

  // ───────────────────────────── oil and water ─────────────────────────────
  await ctx.progress('Piping oil, water and fuel');
  const pumps = eng.pumpClusterGeometry();
  part(mesh(pumps.oil, M('castAluminium', 'casing', temps.oil, { color: 0x858c93 })), 'oilPump', 'oilPump', {
    live: (u) => (sim.prelube ? `Priming: ${formatValue(sim.oilPressure, 'pressure', u, 1)}` : formatValue(sim.oilPressure, 'pressure', u, 1)),
  });
  const waterPaint = painted(0x4d6a80);
  part(mesh(pumps.water, M('paintGrey', 'casing', temps.radiatorOut, waterPaint)), 'waterPump');
  part(mesh(plt.oilCoolerGeometry(), M('paintGrey', 'fixture', temps.oilCooler, painted(0x8c7a3a))), 'oilCooler', 'oilCooler', { live: liveTemp('Oil', temps.oil) });
  part(mesh(plt.oilFilterGeometry(), M('paintGrey', 'fixture', temps.oil, painted(0x8c7a3a))), 'oilFilter');
  part(mesh(plt.oilPipeGeometry(), M('steel', 'fixture', temps.oil, { color: 0x9a8a5c })), 'oilPipe');
  const water = plt.waterPipeGeometry();
  part(mesh(water.hot, M('paintGrey', 'fixture', temps.coolant, waterPaint)), 'waterPipe');
  part(mesh(water.cold, M('paintGrey', 'fixture', temps.radiatorOut, waterPaint)), 'waterPipe');
  part(mesh(water.thermostat, M('bronze', 'fixture', temps.coolant)), 'thermostat', 'thermostat', {
    live: () => (sim.thermostat > 0.98 ? 'Fully open' : sim.thermostat < 0.02 ? 'Shut: the water goes straight back to the pumps' : `${pct(sim.thermostat)} open`),
  });
  const rad = plt.radiatorGeometry();
  part(mesh(rad.core, M('machinedAluminium', 'fixture', temps.radiator, { color: 0x6c7076, roughness: 0.6 })), 'radiator', 'radiator', { live: liveTemp('Water in', temps.coolant) });
  part(mesh(rad.tanks, M('paintBlack', 'fixture', temps.radiator)), 'radiator');
  part(mesh(rad.stand, M('standSteel', 'fixture')), 'radiator');
  part(mesh(rad.shroud, M('paintGrey', 'fixture', temps.ambient, painted(0x8a9299))), 'radiatorFan');
  const waterLive = { live: (u: Parameters<typeof formatValue>[2]) => `${formatValue(sim.water, 'volume', u, 0)} of ${formatValue(HEADER, 'volume', u, 0)}` };
  part(mesh(rad.header, M('paintGrey', 'casing', temps.coolant, waterPaint)), 'headerTank', 'headerTank', waterLive);
  const headerWater = mesh(plt.headerWaterGeometry(), coolantMat, model, false);
  headerWater.position.y = L.HEADER_TANK.y0 + L.HEADER_TANK.wall + 0.001;
  part(headerWater, 'water', 'water', waterLive);

  const fanMat = M('paintBlack', 'fixture', temps.ambient, { color: 0x2b2e33 });
  const hub = L.RADIATOR.hub;
  const fan = group(hub.x, hub.y, hub.z);
  mesh(mov.fanGeometry(L.RADIATOR.fanR), fanMat, fan);
  part(fan, 'radiatorFan', 'radiatorFan', { live: () => (sim.faults.fan ? 'Its shaft is broken' : sim.fanSpeed > 0.05 ? `Turning at ${pct(sim.fanSpeed)}` : 'At rest') });
  const cardanLive = { live: () => (sim.faults.fan ? 'Broken' : 'Turning with the engine') };
  const cardanMat = M('steel', 'fixture', temps.ambient, { color: 0x9aa0a6, roughness: 0.4 });
  const C = L.CARDAN;
  const stubGeo = mov.cardanStubGeometry();
  // drawn going off toward -Z, as it does into the fan; the one at the engine goes the other way
  const near = mesh(stubGeo.clone().rotateY(Math.PI), cardanMat);
  near.position.copy(C.from);
  part(near, 'cardan', 'cardan', cardanLive);
  const far = mesh(stubGeo, cardanMat, fan);
  far.position.copy(C.to).sub(hub);
  part(far, 'cardan', 'cardan', cardanLive);
  const across = C.to.clone().sub(C.from);
  const tilt = group(C.from.x, C.from.y, C.from.z);
  tilt.quaternion.setFromUnitVectors(v3(0, 0, 1), across.clone().normalize());
  const cardan = mesh(mov.cardanShaftGeometry(across.length()), cardanMat, tilt);
  part(cardan, 'cardan', 'cardan', cardanLive);

  // ───────────────────────────── fuel ─────────────────────────────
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

  // ───────────────────────────── generator, load and battery ─────────────────────────────
  await ctx.progress('Coupling the main generator');
  part(mesh(plt.skidGeometry(), M('standSteel', 'fixture')), 'skid');
  const gen = plt.generatorGeometry();
  const genLive = {
    live: (u: Parameters<typeof formatValue>[2]) =>
      sim.starterOn ? `Cranking the engine: ${formatValue(-sim.amps, 'current', u, 0)}` : sim.loadPower > 1e3 ? `${formatValue(sim.loadPower, 'power', u)} at ${formatValue(sim.genVolts, 'voltage', u, 0)}` : 'No load',
  };
  part(mesh(gen.shell, M('paintGrey', 'casing', temps.generator, painted(GREEN))), 'generator', 'generator', genLive);
  part(mesh(gen.poles, M('darkSteel', 'casing', temps.generator)), 'poles', 'poles', { live: () => `Field at ${pct(sim.excited ? sim.regulator : 0)}` });
  part(mesh(gen.coils, M('copper', 'casing', temps.generator)), 'poles');
  part(mesh(gen.brushes, M('brass', 'casing', temps.generator)), 'brushes');
  part(mesh(gen.terminals, M('paintGrey', 'fixture', temps.ambient, painted(0x7a828a))), 'terminals');
  const arm = mov.armatureGeometry();
  part(mesh(arm.iron, M('barrelSteel', 'fixture', temps.generator), output), 'armature', 'armature', genLive);
  part(mesh(arm.copper, M('copper', 'fixture', temps.generator), output), 'armature', 'armature', genLive);
  part(mesh(arm.shaft, M('steel', 'fixture', temps.generator), output), 'outputShaft');
  const cable = (paths: THREE.Vector3[][], color: number) => mesh(plt.cableGeometry(paths), M('rubber', 'fixture', temps.ambient, { color, roughness: 0.6, cut: color }));
  const onTrain = () => (sim.outputs.onTrain ?? 0) > 0.5;
  part(cable(plt.busPaths(), 0xb5571d), 'busCable', 'busCable', { live: (u) => (onTrain() ? 'Switched off' : formatValue(sim.genAmps, 'current', u, 0)) });
  part(cable(plt.motorCablePaths(), 0x2f5f9e), 'motorCable', 'motorCable', { live: (u) => (onTrain() ? formatValue(sim.genAmps, 'current', u, 0) : 'Switched off') });
  part(cable(plt.starterCablePaths(), 0x8f1d18), 'cable');
  const batt = plt.batteryGeometry();
  part(mesh(batt.case, M('plastic', 'fixture', temps.ambient, { color: 0x1b2430 })), 'battery', 'battery', { live: (u) => `${formatValue(sim.soc, 'percent', u)} charged, ${formatValue(sim.volts, 'voltage', u, 0)}` });
  part(mesh(batt.cells, M('brass', 'fixture')), 'battery');

  const bank = plt.loadBankGeometry();
  const B = L.LOAD_BANK;
  const kx = (B.x0 + B.x1) / 2;
  const kz = (B.z0 + B.z1) / 2;
  part(mesh(bank.cabinet, M('standSteel', 'fixture', temps.gridCabinet)), 'loadBank', 'loadBank', { live: (u) => (onTrain() ? 'Not in use: the train has the current' : `Turning ${formatValue(sim.loadPower, 'power', u)} into heat`) });
  part(mesh(bank.grids, M('stainless', 'fixture', temps.grid, { color: 0x7f7a74, roughness: 0.55 }, true)), 'grid', 'grid', { live: liveTemp('Ribbon', temps.grid) });
  part(mesh(bank.shroud, M('paintYellow', 'fixture', temps.gridCabinet)), 'gridFan');
  const gridFan = group(kx, B.y1 + 0.08, kz);
  mesh(mov.fanGeometry(B.fanR, 6).rotateX(90 * DEG), fanMat, gridFan);
  part(gridFan, 'gridFan');

  // ───────────────────────────── one axle of the train ─────────────────────────────
  const track = plt.trackGeometry();
  part(mesh(track.rails, M('steel', 'fixture', temps.ambient, { color: 0x86796c, roughness: 0.45 })), 'rails');
  part(mesh(track.trestles, M('standSteel', 'fixture')), 'rails');
  part(mesh(track.motor, M('paintGrey', 'fixture', temps.motor, painted(0x4b5258))), 'motor', 'motor', { live: liveTemp('Winding', (s) => s.Tmotor - K) });
  const W = L.WHEELS;
  const ws = mov.wheelsetGeometry();
  const axle = group(W.x, W.y);
  mesh(ws.wheels, M('steel', 'fixture', temps.ambient, { color: 0x8b8f94, roughness: 0.36 }), axle);
  mesh(ws.axle, M('steel', 'fixture'), axle);
  part(axle, 'wheelset', 'wheelset', { live: (u) => (onTrain() ? `Train at ${formatValue(sim.v, 'landSpeed', u, 0)}` : 'At rest: the load bank is in use') });
  part(mesh(ws.gear, M('darkSteel', 'fixture', temps.motor, { color: 0x72777e }), axle), 'motorGear');
  const pinion = mesh(mov.motorPinionGeometry(), M('steel', 'fixture', temps.motor));
  pinion.position.set(L.MOTOR.x, W.y, L.MOTOR_GEAR.z);
  part(pinion, 'motorGear');

  // someone to measure it all against
  const figure = figureGeometry();
  const who = group(L.FIGURE.x, L.FIGURE.y, L.FIGURE.z);
  who.rotation.y = -Math.PI * 0.72;
  mesh(figure.body, M('plastic', 'fixture', temps.ambient, { color: 0x3d5a80, roughness: 0.8 }), who);
  mesh(figure.helmet, M('paintYellow', 'fixture'), who);
  part(who, 'figure');

  const hang = (x: number, y: number, z: number) => {
    const at = new THREE.Object3D();
    at.position.set(x, y, z);
    model.add(at);
    return at;
  };
  const readout = hang(B.x0 - 0.05, B.y1 + 0.42, kz);
  const trainReadout = hang(W.x, W.y + W.r + 0.3, 0);

  // ───────────────────────────── name tags ─────────────────────────────
  const E = (cyl: number, x: number, y: number, z = 0) => L.cylToEngine(cyl, v3(x, y, z));
  const bankTag = (b: number, x: number, z: number, text: string) => tag(L.bankPoint(b, x, L.BLOCK.y + 0.02, z), 'block', 'block', text);
  bankTag(0, 0.29, 0.15, 'Bank A');
  bankTag(1, 0.27, -0.2, 'Bank B');
  bankTag(2, -0.3, 0.15, 'Bank C');
  tag(L.crankPoint(0, 0.6).add(v3(-0.12, L.CASE_R * 0.86, 0)), 'crankshaft', 'crankshaft0', 'Crankshaft AB');
  tag(L.crankPoint(1, 0.6).add(v3(0.12, L.CASE_R * 0.86, 0)), 'crankshaft', 'crankshaft1', 'Crankshaft BC');
  tag(L.crankPoint(2, 0.3).add(v3(L.CASE_R, -0.02, 0)), 'lowerCrankshaft', 'crankshaft2', 'Crankshaft CA');
  tag(v3(0.2, -0.95, 0.72), 'lowerCase', 'lowerCase', 'Sump');
  tag(v3(0.45, 0.5, L.GEARCASE.z0 + 0.1), 'gearCase');
  tag(E(13, L.CAM.x, L.PUMP.y1 + 0.03), 'injectionPump');
  tag(E(8, L.CAM.x, L.PUMP.y1 + 0.05), 'injectionPump');
  tag(L.bankPoint(2, -0.17, L.MANIFOLD.y1, 0.5), 'manifold');
  tag(v3(0, L.DRUM.y + L.DRUM.r + 0.02, 0.4), 'drum');
  tag(v3(0.05, L.STACK.top - 0.12, L.STACK.z + L.STACK.r), 'stack');
  tag(v3(0.93, 0.42, L.LONG_PIPE_Z[2]), 'exhaustPipe');
  tag(v3(0, L.BLOWER.scrollR + L.BLOWER.scroll, 1.17), 'blowerCasing', 'blowerCasing', 'Blower');
  tag(v3(0, L.BLOWER.filterR - 0.05, L.BLOWER.filter[1]), 'airFilter');
  tag(L.deliveryPath(0)[2].clone().add(v3(-0.03, 0.03, 0)), 'delivery');
  tag(v3(L.GOVERNOR.x, L.GOVERNOR.y0 + L.GOVERNOR.h + 0.03, L.GOVERNOR.z), 'governor');
  tag(v3(0, L.crankPoint(2).y + 0.03, L.PUMPS.water.z1 + 0.05), 'waterPump');
  tag(v3(0.16, L.crankPoint(2).y - 0.08, 0.95), 'oilPump');
  tag(v3(L.OIL_COOLER.x + 0.05, L.OIL_COOLER.y + 0.06, 0.6), 'oilCooler');
  tag(v3(L.OIL_FILTER.x + 0.05, L.OIL_FILTER.y1 + 0.02, L.OIL_FILTER.z), 'oilFilter');
  tag(v3(0.25, L.GENERATOR.r * 0.86, L.GENERATOR.z0 + 0.6), 'generator');
  tag(v3(0, L.GENERATOR.box.y + 0.09, L.GENERATOR.box.z), 'terminals');
  tag(v3(kx, B.y1 + 0.2, kz), 'loadBank');
  tag(v3(W.x + 0.2, W.y + W.r - 0.06, W.z[0] + 0.09), 'wheelset');
  tag(v3(L.MOTOR.x, W.y + L.MOTOR.r + 0.02, 0.1), 'motor');
  tag(v3(L.RADIATOR.x0 + 0.2, L.RADIATOR.y1 - 0.03, L.RADIATOR.z1 + 0.03), 'radiator');
  tag(v3(-1.15, L.HEADER_TANK.y1 + 0.03, L.HEADER_TANK.z1), 'headerTank');
  tag(C.from.clone().lerp(C.to, 0.5).add(v3(0, 0.05, 0)), 'cardan');
  tag(L.THERMOSTAT.clone().add(v3(0, 0.14, 0)), 'thermostat');
  tag(v3((L.TANK.x0 + L.TANK.x1) / 2, L.TANK.y1 + 0.04, 0.4), 'tank');
  tag(L.TRANSFER_PUMP.clone().add(v3(0, 0.12, 0.28)), 'transferPump');
  tag(v3((L.BATTERY.x0 + L.BATTERY.x1) / 2, L.BATTERY.y1 + 0.05, (L.BATTERY.z0 + L.BATTERY.z1) / 2), 'battery');
  tag(L.FIGURE.clone().add(v3(0, 1.86, 0)), 'figure', 'figure', '1.75 m');

  return {
    root, model, kit, cylinders, cranks, output, upperIdlers, lowerIdlers, cams, racks, blower, drive, fanStub: near, cardan, fan, gridFan, axle, pinion,
    oil, drumOil, water: headerWater, tankFuel, readout, trainReadout,
  };
}

export { EXHAUST_CRANK, INLET_CRANK };
