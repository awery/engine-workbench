import * as THREE from 'three';
import { merge, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import { clamp01 } from '../../../core/mathx';
import type { BenchContext, UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import type { GasShared } from '../../shared/cylinderGas';
import { type DieselGasUniforms, makeDieselGasMaterial } from '../../shared/dieselGas';
import { figureGeometry } from '../../shared/figure';
import { ForceArrow } from '../../shared/forceArrow';
import { FLOW, RigKit } from '../../shared/rigkit';
import * as eng from '../model/engine';
import * as L from '../model/layout';
import * as mov from '../model/moving';
import * as plt from '../model/plant';
import { CYL_Z, FIRE_CYL, N_CYL, RATED_POWER } from '../params';
import { PART_TEXT } from '../partsInfo';
import type { MarineSim } from '../sim';

type TempFn = (s: MarineSim) => number;

const K = 273.15;
/** section colour of steel and iron, for the painted parts */
const STEEL_CUT = 0xd9862f;
/** the grey-green these engines are painted */
const PAINT = 0x7b9488;

/** How far the metal round a combustion space is above its cooling water, K. */
const rise = (s: MarineSim, i: number): number => Math.max(0, s.cyl[i].Th - s.Tcool);

/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: (s: MarineSim) => s.amb.T - K,
  sea: (s: MarineSim) => s.inputs.sea,
  coolant: (s: MarineSim) => s.Tcool - K,
  /** the water as it comes back from the cooler */
  coldWater: (s: MarineSim) => s.Tcool - K - 8 * clamp01(s.power / RATED_POWER),
  oil: (s: MarineSim) => s.Toil - K,
  crankcase: (s: MarineSim) => s.amb.T + 0.7 * (s.Toil - s.amb.T) - K,
  scavAir: (s: MarineSim) => s.Tman - K,
  block: (s: MarineSim) => 0.6 * s.Tman + 0.4 * s.Tcool - K + 45 * s.fire,
  // the simulation keeps one temperature for the metal round each combustion space, as the gas and the water see it on
  // average; the faces the fire plays on run hotter than that, the piston crown hottest of all
  liner: (i: number) => (s: MarineSim) => s.Tcool + 1.2 * rise(s, i) - K + (i === FIRE_CYL ? 60 * s.fire : 0),
  cover: (i: number) => (s: MarineSim) => s.Tcool + 2.2 * rise(s, i) - K,
  piston: (i: number) => (s: MarineSim) => s.Tcool + 5 * rise(s, i) - K,
  valve: (i: number) => (s: MarineSim) => Math.max(s.cyl[i].egt, s.Tcool) + 1.2 * rise(s, i) - K,
  housing: (i: number) => (s: MarineSim) => 0.5 * s.Tcool + 0.5 * Math.max(s.cyl[i].egt, s.Tcool) - K,
  branch: (i: number) => (s: MarineSim) => s.amb.T + 0.8 * (Math.max(s.cyl[i].egt, s.amb.T) - s.amb.T) - K,
  receiver: (s: MarineSim) => s.Tpipe - K,
  turbine: (s: MarineSim) => s.Tturbine - K,
  turbineWheel: (s: MarineSim) => 0.5 * (Math.max(s.Tegt, s.Tturbine) + s.Tturbine) - K,
  turboBearing: (s: MarineSim) => 0.5 * s.Toil + 0.25 * s.Tturbine + 0.25 * s.turbo.T2 - K,
  compressor: (s: MarineSim) => s.amb.T + 0.75 * (s.turbo.T2 - s.amb.T) - K,
  cooler: (s: MarineSim) => 0.5 * (s.turbo.T2 + s.Tman) - K,
  uptake: (s: MarineSim) => s.amb.T + 0.6 * (s.Tturbine - s.amb.T) - K,
  silencer: (s: MarineSim) => s.amb.T + 0.35 * (s.Tturbine - s.amb.T) - K,
  preheater: (s: MarineSim) => s.Tcool - K + (s.heaterOn ? 12 : 0),
  blowerMotor: (s: MarineSim) => s.amb.T - K + 25 * s.blowerSpeed,
  airCompressor: (s: MarineSim) => s.amb.T - K + (s.compressorOn ? 45 : 0),
} satisfies Record<string, TempFn | ((i: number) => TempFn)>;

/** How far the two kinds of cam follower rise into the foot of their pumps. */
const FOLLOWER = { fuel: 0.5, exhaust: 0.36 };

export interface CylinderRig {
  index: number;
  /** piston, piston rod and crosshead: its height is that of the piston crown */
  runner: THREE.Group;
  rod: THREE.Mesh;
  valve: THREE.Mesh;
  fuelFollower: THREE.Mesh;
  exhaustFollower: THREE.Mesh;
  /** the gas the piston sweeps, stretched as the piston moves, and the gas in the dish of its crown */
  gas: THREE.Mesh;
  dish: THREE.Mesh;
  gasU: DieselGasUniforms;
}

export interface Rig {
  /** what the bench is given: drawn at the bench's own scale */
  root: THREE.Group;
  /** everything in true metres, shrunk to fit */
  model: THREE.Group;
  kit: RigKit<MarineSim>;
  cylinders: CylinderRig[];
  /** everything that turns with the crankshaft, from its forward end to the propeller */
  rotor: THREE.Group;
  camshaft: THREE.Group;
  /** the six fuel cams, which can be turned on the camshaft */
  fuelCams: THREE.Group;
  chain: THREE.InstancedMesh;
  rack: THREE.Group;
  turbo: THREE.Group;
  blowers: THREE.Group[];
  pinion: THREE.Group;
  thrust: ForceArrow;
}

/** Build the whole engine and the piece of engine room it stands in. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: MarineSim, shared: GasShared): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'marine-two-stroke';
  const model = new THREE.Group();
  model.scale.setScalar(L.SCALE);
  root.add(model);
  const kit = new RigKit<MarineSim>(ctx, materials, sim, model, PART_TEXT, temps.ambient);
  const { M, mesh, part, tag, liveTemp } = kit;
  const painted = (color = PAINT) => ({ color, cut: STEEL_CUT });
  const pct = (x: number) => `${(x * 100).toFixed(0)} %`;
  const gauge = (pa: number, u: UnitSystem, decimals = 1) => formatValue(pa, 'pressure', u, decimals);
  const rpm = () => Math.round(Math.abs(sim.rpmShown));
  const thrustText = (u: UnitSystem) => {
    const t = Math.abs(sim.thrust);
    if (t < 2e3) return 'No thrust';
    return `${u === 'metric' ? `${(t / 1e3).toFixed(0)} kN` : formatValue(t, 'force', u)} ${sim.thrust > 0 ? 'ahead' : 'astern'}`;
  };

  // ───────────────────────────── bedplate and frame box ─────────────────────────────
  await ctx.progress('Laying the bedplate');
  part(mesh(eng.bedplateGeometry(), M('paintGrey', 'casing', temps.crankcase, painted())), 'bedplate', 'bedplate', { live: liveTemp('Oil', temps.oil) });
  part(mesh(eng.girderGeometry(), M('paintGrey', 'casing', temps.crankcase, painted(0x6a8277))), 'bedplate');
  part(mesh(eng.mainBearingGeometry(), M('machinedAluminium', 'casing', temps.oil, { color: 0xc9c8c0, roughness: 0.4 })), 'mainBearing', 'mainBearing', {
    live: (u) => (sim.oilPressure > 2e4 ? `Oil at ${gauge(sim.oilPressure, u)}` : 'No oil pressure'),
  });
  const thrustBearing = eng.thrustBearingGeometry();
  part(mesh(thrustBearing.housing, M('paintGrey', 'casing', temps.crankcase, painted(0x6a8277))), 'thrustBearing', 'thrustBearing', { live: thrustText });
  part(mesh(thrustBearing.pads, M('bronze', 'casing', temps.oil)), 'thrustBearing');
  part(mesh(eng.frameBoxGeometry(), M('paintGrey', 'casing', temps.crankcase, painted())), 'frameBox');
  const across = eng.transverseGeometry();
  part(mesh(across.plates, M('paintGrey', 'casing', temps.crankcase, painted(0x6a8277))), 'frameBox');
  part(mesh(across.guides, M('steel', 'casing', temps.oil, { color: 0x9aa0a6, roughness: 0.4, cut: STEEL_CUT })), 'guide');
  part(mesh(eng.chainCaseGeometry(), M('paintGrey', 'casing', temps.crankcase, painted())), 'chainCase');

  // ───────────────────────────── crankshaft, shafting and propeller ─────────────────────────────
  await ctx.progress('Lowering the crankshaft into its bearings');
  const rotor = new THREE.Group();
  model.add(rotor);
  part(mesh(mov.crankshaftGeometry(), M('steel', 'internal', temps.oil, { roughness: 0.36 }), rotor), 'crankshaft', 'crankshaft', { live: () => `${rpm()} rpm` });
  const aft = mov.thrustShaftGeometry();
  const shaftMat = M('steel', 'fixture', temps.ambient, { roughness: 0.34 });
  part(mesh(aft.shaft, shaftMat, rotor), 'thrustShaft', 'thrustShaft', { live: thrustText });
  const wheelMat = M('darkSteel', 'internal', temps.oil, { color: 0x666b72 });
  const chainWheel = mesh(aft.chainWheel, wheelMat, rotor);
  chainWheel.rotation.z = L.chainWheelPhase('crank');
  part(chainWheel, 'chain');
  part(mesh(aft.turningWheel, M('darkSteel', 'fixture', temps.ambient, { color: 0x4d5158 }), rotor), 'turningWheel');
  part(mesh(mov.propellerShaftGeometry(), shaftMat, rotor), 'propellerShaft');
  const prop = mov.propellerGeometry();
  const propMat = M('bronze', 'fixture', temps.sea, { color: 0xb08a4a, roughness: 0.38 });
  const propLive = { live: (u: UnitSystem) => `${rpm()} rpm, ${thrustText(u).toLowerCase()}` };
  part(mesh(prop.hub, propMat, rotor), 'propeller', 'propeller', propLive);
  part(mesh(prop.blades, propMat, rotor), 'propeller', 'propeller', propLive);
  part(mesh(plt.sternBearingGeometry(), M('standSteel', 'fixture')), 'sternBearing');

  // ───────────────────────────── cylinder frame and what every cylinder has ─────────────────────────────
  await ctx.progress('Casting the cylinder frame');
  part(mesh(eng.blockGeometry(), M('paintGrey', 'casing', temps.block, painted())), 'cylinderFrame', 'cylinderFrame', {
    live: (u) => (sim.fire > 0.3 ? `Unit ${FIRE_CYL + 1}: scavenge box on fire` : `Scavenge air at ${formatValue(sim.Tman - K, 'temperature', u)}`),
  });
  const all = eng.perCylinder;
  part(mesh(all(eng.stuffingBoxGeometry), M('bronze', 'casing', temps.oil)), 'stuffingBox');
  part(mesh(all(eng.jacketGeometry), M('paintGrey', 'casing', temps.coolant, painted(0x5f8296))), 'jacket', 'jacket', { live: liveTemp('Water', temps.coolant) });
  const coolantMat = materials.custom({ color: FLOW.coolant, metalness: 0, roughness: 0.2, opacity: 0.55, cut: FLOW.coolant }, 'fluid');
  part(mesh(all(eng.jacketCoolantGeometry), coolantMat, model, false), 'coolant');
  part(mesh(all(eng.studsGeometry), M('darkSteel', 'casing', temps.coolant)), 'studs');
  part(mesh(all(() => merge([eng.fuelValveGeometry(1), eng.fuelValveGeometry(-1)])), M('steel', 'internal', temps.coolant, { color: 0xb3b8be, roughness: 0.34 })), 'fuelValve', 'fuelValve', {
    live: () => (sim.fuelOn && sim.index > 0.01 ? `Open ${sim.soiDeg.toFixed(0)}° before top dead centre` : 'Shut'),
  });
  part(mesh(all(eng.startValveGeometry), M('brass', 'casing', temps.coolant)), 'startValve', 'startValve', { live: () => (sim.airOn ? 'Air on' : 'Shut') });
  part(mesh(all(eng.valveActuatorGeometry), M('castAluminium', 'casing', temps.oil, { color: 0x8b9197, cut: STEEL_CUT })), 'valveActuator');

  // ───────────────────────────── camshaft side ─────────────────────────────
  await ctx.progress('Timing the camshaft');
  part(mesh(eng.camBoxGeometry(), M('paintGrey', 'casing', temps.oil, painted(0x6a8277))), 'camBox');
  const pumpLive = { live: () => (sim.fuelOn ? `Fuel index ${pct(sim.index)}` : 'No fuel') };
  part(mesh(all(eng.fuelPumpGeometry), M('steel', 'casing', temps.oil, { color: 0x8f959c, roughness: 0.45, cut: STEEL_CUT })), 'fuelPump', 'fuelPump', pumpLive);
  part(mesh(all(eng.exhaustPumpGeometry), M('steel', 'casing', temps.oil, { color: 0x7f868d, roughness: 0.45, cut: STEEL_CUT })), 'exhaustPump');
  part(mesh(all(eng.fuelPipeGeometry), M('steel', 'internal', temps.ambient, { color: 0xc3c7cc, roughness: 0.3 })), 'fuelPipe');
  part(mesh(all(eng.hydraulicPipeGeometry), M('steel', 'internal', temps.oil, { color: 0x9a8a5c, roughness: 0.4 })), 'hydraulicPipe');
  part(mesh(eng.fuelMainGeometry(), M('steel', 'casing', temps.ambient, { color: 0x9ea4aa })), 'fuelMain', 'fuelMain', { live: (u) => gauge(sim.fuelPressure, u) });
  part(mesh(eng.governorGeometry(), M('paintGrey', 'casing', temps.oil, painted(0x3f6b57))), 'governor', 'governor', {
    live: () => {
      if (sim.tripOverspeed) return 'Overspeed shut-down';
      if (sim.tripOil) return 'Oil pressure shut-down';
      if (!sim.fuelOn) return 'No fuel';
      const held = sim.limitedBy === 1 ? ', held by the torque limiter' : sim.limitedBy === 2 ? ', held by the scavenge air limiter' : '';
      return `Holding ${Math.round(sim.speedRef)} rpm: index ${pct(sim.index)}${held}`;
    },
  });
  part(mesh(eng.distributorGeometry(), M('castAluminium', 'casing', temps.ambient, { color: 0x8b9197, cut: STEEL_CUT })), 'distributor', 'distributor', {
    live: () => (Math.abs(sim.camPos) < 1 ? 'Going over' : sim.camPos > 0 ? 'Set for ahead' : 'Set for astern'),
  });
  part(mesh(eng.startAirGeometry(), M('steel', 'casing', temps.ambient, { color: 0xb9b08f })), 'startAirMain', 'startAirMain', { live: () => (sim.airOn ? 'Air on' : 'No air') });
  const rails = eng.waterRailGeometry();
  part(mesh(rails.inlet, M('paintGrey', 'casing', temps.coldWater, painted(0x4d6a80))), 'waterRailIn', 'waterRailIn', { live: liveTemp('Water', temps.coldWater) });
  part(mesh(rails.outlet, M('paintGrey', 'casing', temps.coolant, painted(0x4d6a80))), 'waterRailOut', 'waterRailOut', { live: liveTemp('Water', temps.coolant) });

  const camshaft = new THREE.Group();
  camshaft.position.set(L.CAM.x, L.CAM.y, 0);
  model.add(camshaft);
  const cams = mov.camshaftGeometry();
  const camMat = M('steel', 'internal', temps.oil, { roughness: 0.34 });
  part(mesh(cams.shaft, camMat, camshaft), 'camshaft');
  const camWheel = mesh(cams.wheel, wheelMat, camshaft);
  camWheel.rotation.z = L.chainWheelPhase('cam');
  part(camWheel, 'chain');
  const fuelCams = new THREE.Group();
  camshaft.add(fuelCams);
  mesh(cams.fuelCams, M('steel', 'internal', temps.oil, { color: 0xc9b98a, roughness: 0.34 }), fuelCams);
  part(fuelCams, 'fuelCam', 'fuelCam', { live: () => (Math.abs(sim.camPos) < 1 ? 'Turning over' : sim.camPos > 0 ? 'Set for ahead' : 'Set for astern') });

  const chain = new THREE.InstancedMesh(mov.chainLinkGeometry(), M('darkSteel', 'internal', temps.oil, { color: 0x5b6068 }), L.CHAIN.links);
  chain.castShadow = true;
  chain.frustumCulled = false;
  chain.position.z = L.Z.chain;
  model.add(chain);
  part(chain, 'chain');

  const rack = new THREE.Group();
  rack.position.set(L.RACK.x, L.RACK.y, 0);
  model.add(rack);
  mesh(mov.rackShaftGeometry(), M('steel', 'internal', temps.ambient, { color: 0xb9bdc3, roughness: 0.32 }), rack);
  part(rack, 'rackShaft', 'rackShaft', { live: () => `${pct(sim.index)} of full fuel, limit ${pct(sim.indexLimit)}` });

  // ───────────────────────────── cylinders ─────────────────────────────
  await ctx.progress('Fitting six pistons and their crossheads');
  const linerGeo = eng.linerGeometry();
  const coverGeo = eng.coverGeometry();
  const housingGeo = eng.valveHousingGeometry();
  const runnerGeo = mov.runnerGeometry();
  const rodGeo = mov.rodGeometry();
  const valveGeo = mov.exhaustValveGeometry();
  const fuelFollowerGeo = mov.followerGeometry(FOLLOWER.fuel);
  const exhaustFollowerGeo = mov.followerGeometry(FOLLOWER.exhaust);
  const sweptGeo = mov.sweptGasGeometry();
  const coverGasGeo = mov.coverGasGeometry();
  const dishGeo = mov.dishGasGeometry();

  const ringMat = M('darkSteel', 'internal', temps.oil);
  const pistonRodMat = M('steel', 'internal', temps.oil, { color: 0xc0c4c9, roughness: 0.25 });
  const crossheadMat = M('steel', 'internal', temps.oil, { color: 0x9aa0a8, roughness: 0.4 });
  const shoeMat = M('machinedAluminium', 'internal', temps.oil, { color: 0xc9c8c0, roughness: 0.4 });
  const rodMat = M('steel', 'internal', temps.oil, { color: 0xb4b8be, roughness: 0.4 });
  const followerMat = M('steel', 'internal', temps.oil, { color: 0x9aa0a8 });

  const cylinders: CylinderRig[] = [];
  for (let i = 0; i < N_CYL; i++) {
    const unit = `Unit ${i + 1}`;
    const z = CYL_Z[i];
    const state = sim.cyl[i];

    const liner = mesh(linerGeo, M('barrelSteel', 'casing', temps.liner(i), { color: 0x6c7178 }));
    liner.position.z = z;
    part(liner, 'liner', `liner${i}`, { name: `Cylinder liner ${i + 1}`, live: liveTemp('Wall', temps.liner(i)) });
    const cover = mesh(coverGeo, M('steel', 'casing', temps.cover(i), { color: 0x7d838a, roughness: 0.5, cut: STEEL_CUT }));
    cover.position.z = z;
    part(cover, 'cover', `cover${i}`, { name: `Cylinder cover ${i + 1}`, live: liveTemp('Metal', temps.cover(i)) });
    const housing = mesh(housingGeo, M('castAluminium', 'casing', temps.housing(i), { color: 0x80858b, metalness: 0.8, roughness: 0.55, cut: STEEL_CUT }));
    housing.position.z = z;
    part(housing, 'valveHousing', `valveHousing${i}`, { live: (u) => `${unit}: gas ${formatValue(state.egt - K, 'temperature', u)}` });
    part(mesh(eng.exhaustBranchGeometry(i), M('stainless', 'casing', temps.branch(i), { color: 0x9b968d, roughness: 0.5 }, true)), 'exhaustBranch', `exhaustBranch${i}`, {
      name: `Exhaust branch ${i + 1}`,
      live: (u) => `Gas ${formatValue(state.egt - K, 'temperature', u)}`,
    });

    const runner = new THREE.Group();
    runner.position.set(0, L.Y.tdc, z);
    model.add(runner);
    const crown = mesh(runnerGeo.piston, M('steel', 'internal', temps.piston(i), { color: 0x92979d, roughness: 0.45 }, true), runner);
    const pistonLive = { name: `Piston ${i + 1}`, live: (u: UnitSystem) => gauge(state.p, u) };
    part(crown, 'piston', `piston${i}`, pistonLive);
    part(mesh(runnerGeo.rings, ringMat, runner), 'piston', `piston${i}`, pistonLive);
    part(mesh(runnerGeo.rod, pistonRodMat, runner), 'pistonRod');
    part(mesh(runnerGeo.crosshead, crossheadMat, runner), 'crosshead');
    part(mesh(runnerGeo.shoes, shoeMat, runner), 'crosshead');
    const rod = mesh(rodGeo, rodMat);
    rod.position.z = z;
    part(rod, 'rod');

    const valve = mesh(valveGeo, M('stainless', 'internal', temps.valve(i), { color: 0x8d8780 }, true));
    valve.position.set(0, L.VALVE.y, z);
    part(valve, 'exhaustValve', `exhaustValve${i}`, { name: `Exhaust valve ${i + 1}`, live: liveTemp('Head', temps.valve(i)) });
    const fuelFollower = mesh(fuelFollowerGeo, followerMat);
    fuelFollower.position.set(L.CAM.x, mov.FOLLOWER_Y, z + L.FUEL_PUMP.dz);
    part(fuelFollower, 'follower');
    const exhaustFollower = mesh(exhaustFollowerGeo, followerMat);
    exhaustFollower.position.set(L.CAM.x, mov.FOLLOWER_Y, z + L.EXH_PUMP.dz);
    part(exhaustFollower, 'follower');

    // the charge, in a frame that has +X up the cylinder: what the piston sweeps, what lies under the cover, and what lies in the crown
    const frame = new THREE.Group();
    frame.position.set(0, 0, z);
    frame.rotation.z = Math.PI / 2;
    model.add(frame);
    const { material: gasMat, uniforms: gasU } = makeDieselGasMaterial(shared, L.RB, 2, 0.25);
    ctx.cutaway.register(gasMat, 'fluid');
    const gas = new THREE.Mesh(sweptGeo, gasMat);
    const under = new THREE.Mesh(coverGasGeo, gasMat);
    const dish = new THREE.Mesh(dishGeo, gasMat);
    gas.renderOrder = under.renderOrder = dish.renderOrder = 2;
    under.position.x = L.Y.face;
    frame.add(gas, under, dish);
    // two nozzles at opposite sides, spraying toward the middle
    gasU.uRing.value = L.FUEL_VALVE.tipR / L.RB;
    gasU.uNozzle.value.set(L.FUEL_VALVE.tipY - 0.012, 0, 0);
    root.updateMatrixWorld(true);
    gasU.uToCyl.value.copy(frame.matrixWorld).invert();

    cylinders.push({ index: i, runner, rod, valve, fuelFollower, exhaustFollower, gas, dish, gasU });
  }

  // ───────────────────────────── scavenge air and exhaust ─────────────────────────────
  await ctx.progress('Mounting the receivers and the turbocharger');
  const scav = plt.scavengeReceiverGeometry();
  const scavLive = { live: (u: UnitSystem) => `${gauge(Math.max(0, sim.pMan - sim.amb.p), u, 2)}, ${formatValue(sim.Tman - K, 'temperature', u)}` };
  const scavMat = M('paintGrey', 'casing', temps.scavAir, painted(0x6f8ea3));
  part(mesh(scav.drum, scavMat), 'scavengeReceiver', 'scavengeReceiver', scavLive);
  part(mesh(scav.ducts, scavMat), 'scavengeReceiver', 'scavengeReceiver', scavLive);
  const exh = plt.exhaustReceiverGeometry();
  part(mesh(exh.drum, M('stainless', 'casing', temps.receiver, { color: 0xa39e95, roughness: 0.5 }, true)), 'exhaustReceiver', 'exhaustReceiver', {
    live: (u) => `Gas ${formatValue(sim.Tegt - K, 'temperature', u)}`,
  });
  part(mesh(exh.posts, M('paintGrey', 'casing', temps.ambient, painted(0x6a8277))), 'exhaustReceiver');
  const tc = plt.turboCasingGeometry();
  part(mesh(tc.turbine, M('barrelSteel', 'casing', temps.turbine, { color: 0x5d5853 }, true)), 'turbine', 'turbine', { live: (u) => `Gas in at ${formatValue(sim.Tegt - K, 'temperature', u)}` });
  part(mesh(tc.nozzles, M('stainless', 'casing', temps.turbineWheel, { color: 0x8a8279 }, true)), 'turbine');
  const bearingMat = M('castAluminium', 'casing', temps.turboBearing, { color: 0x80858b, cut: STEEL_CUT });
  part(mesh(tc.bearing, bearingMat), 'turboBearing');
  part(mesh(tc.foot, M('paintGrey', 'casing', temps.ambient, painted(0x6a8277))), 'turboBearing');
  part(mesh(tc.compressor, M('castAluminium', 'casing', temps.compressor)), 'compressor', 'compressor', { live: (u) => `Air out at ${formatValue(sim.turbo.T2 - K, 'temperature', u)}` });
  part(mesh(tc.filter, M('filterPaper', 'casing', temps.ambient, { color: 0xb9ad8c })), 'airFilter');
  part(mesh(tc.filterEnd, M('paintBlack', 'casing', temps.ambient, { cut: STEEL_CUT })), 'airFilter');
  const turbo = new THREE.Group();
  turbo.position.set(L.TURBO.x, L.TURBO.y, 0);
  model.add(turbo);
  const tr = plt.turboRotorGeometry();
  // a fixture as far as the cuts go: only a cut that takes the fixtures takes the rotor
  mesh(tr.shaft, M('steel', 'fixture', temps.turboBearing), turbo);
  mesh(tr.turbine, M('stainless', 'fixture', temps.turbineWheel, { color: 0x8a8279 }, true), turbo);
  mesh(tr.impeller, M('machinedAluminium', 'fixture', temps.compressor), turbo);
  part(turbo, 'turboRotor', 'turboRotor', { live: () => `${(Math.round(sim.turbo.rpm / 100) * 100).toLocaleString('en-US')} rpm` });
  const uptake = plt.uptakeGeometry();
  const smoke = () => (sim.white > 0.15 ? 'White smoke: unburned fuel' : sim.smoke > 0.3 ? 'Black smoke: more fuel than air' : sim.smoke > 0.08 ? 'A light haze' : sim.running ? 'Clean' : 'Nothing');
  part(mesh(uptake.pipe, M('stainless', 'casing', temps.uptake, { color: 0x7d7872 })), 'uptake', 'uptake', { live: smoke });
  part(mesh(uptake.silencer, M('paintBlack', 'casing', temps.silencer, { roughness: 0.6, cut: STEEL_CUT })), 'uptake', 'uptake', { live: smoke });
  const cooler = plt.airCoolerGeometry();
  const coolerLive = { live: (u: UnitSystem) => `Air in ${formatValue(sim.turbo.T2 - K, 'temperature', u)}, out ${formatValue(sim.Tman - K, 'temperature', u)}` };
  part(mesh(cooler.casing, M('paintGrey', 'casing', temps.cooler, painted(0x6f8ea3))), 'airCooler', 'airCooler', coolerLive);
  part(mesh(cooler.core, M('copper', 'fixture', temps.cooler)), 'airCooler', 'airCooler', coolerLive);
  part(mesh(cooler.neck, M('castAluminium', 'casing', temps.compressor)), 'airCooler', 'airCooler', coolerLive);
  const blowerLive = { live: () => (sim.blowerSpeed > 0.05 ? 'Running' : sim.faults.blowers ? 'Failed' : 'Stopped') };
  part(mesh(plt.blowerMotorGeometry(), M('paintGrey', 'fixture', temps.blowerMotor, painted(0x3f6b8a))), 'blower', 'blower', blowerLive);
  const blowers: THREE.Group[] = [];
  const blowerMat = M('machinedAluminium', 'fixture', temps.scavAir);
  for (const side of [-1, 1]) {
    const g = new THREE.Group();
    g.position.set(L.SCAV.x + side * L.BLOWER.dx, L.SCAV.y, L.BLOWER.z);
    mesh(mov.blowerWheelGeometry(), blowerMat, g);
    model.add(g);
    part(g, 'blower', 'blower', blowerLive);
    blowers.push(g);
  }

  // ───────────────────────────── the engine room round it ─────────────────────────────
  await ctx.progress('Fitting out the engine room');
  part(mesh(plt.tankTopGeometry(), M('standSteel', 'fixture', temps.ambient, { color: 0x4a5058, roughness: 0.8 })), 'tankTop');
  const gallery = plt.galleryGeometry();
  part(mesh(gallery.deck, M('standSteel', 'fixture', temps.ambient, { color: 0x596068 })), 'gallery');
  part(mesh(gallery.rails, M('paintYellow', 'fixture')), 'gallery');

  // starting air
  const startAir = (u: UnitSystem) => gauge(Math.max(0, sim.pStart - sim.amb.p), u);
  part(mesh(plt.airBottleGeometry(), M('paintGrey', 'fixture', temps.ambient, painted(0xa9b0b3))), 'airBottle', 'airBottle', { live: startAir });
  part(mesh(plt.compressorGeometry(), M('paintGrey', 'fixture', temps.airCompressor, painted(0x3f6b57))), 'airCompressor', 'airCompressor', { live: () => (sim.compressorOn ? 'Running' : 'Stopped') });
  part(mesh(plt.airPipeGeometry(), M('steel', 'fixture', temps.ambient, { color: 0xb9b08f })), 'airPipe', 'airPipe', { live: startAir });
  const airValve = plt.airValveGeometry();
  const valveLive = { live: () => (sim.inputs.airValve > 0.5 ? 'Open' : 'Shut') };
  part(mesh(airValve.body, M('bronze', 'fixture')), 'airValve', 'airValve', valveLive);
  part(mesh(airValve.wheel, M('paintRed', 'fixture')), 'airValve', 'airValve', valveLive);
  const gearLive = { live: () => (sim.outputs.turningGear > 0.5 ? 'Engaged: the engine cannot be started' : 'Out') };
  part(mesh(plt.turningGearGeometry(), M('paintGrey', 'fixture', temps.ambient, painted(0x3f6b8a))), 'turningGear', 'turningGear', gearLive);
  const pinion = new THREE.Group();
  pinion.position.copy(L.turningPinionAt()).setZ(L.TURNING_GEAR.rest);
  mesh(mov.turningPinionGeometry(), M('brass', 'fixture'), pinion);
  model.add(pinion);
  part(pinion, 'turningGear', 'turningGear', gearLive);

  // oil
  const oilPump = plt.oilPumpGeometry();
  const oilLive = { live: (u: UnitSystem) => (sim.oilPressure > 2e4 ? `Running: ${gauge(sim.oilPressure, u)}` : 'Off') };
  part(mesh(oilPump.pump, M('paintGrey', 'fixture', temps.oil, painted(0x8c7a3a))), 'oilPump', 'oilPump', oilLive);
  part(mesh(oilPump.motor, M('paintGrey', 'fixture', temps.ambient, painted(0x3f6b8a))), 'oilPump', 'oilPump', oilLive);
  part(mesh(plt.oilFilterGeometry(), M('paintGrey', 'fixture', temps.oil, painted(0x8c7a3a))), 'oilFilter');
  part(mesh(plt.oilCoolerGeometry(), M('paintGrey', 'fixture', temps.oil, painted(0x8c7a3a))), 'oilCooler', 'oilCooler', {
    live: (u) => `Oil at ${formatValue(sim.Toil - K, 'temperature', u)}, ${pct(sim.oilValve)} of it through the cooler`,
  });
  part(mesh(plt.oilPipeGeometry(), M('steel', 'fixture', temps.oil, { color: 0x9a8a5c })), 'oilPipe');

  // fuel
  part(mesh(plt.fuelUnitGeometry(), M('paintGrey', 'fixture', temps.ambient, painted(0x4f6f5d))), 'fuelUnit', 'fuelUnit', {
    live: (u) => (sim.inputs.fuelPump > 0.5 ? `Running: ${gauge(sim.fuelPressure, u)}` : 'Off'),
  });
  part(mesh(plt.fuelSupplyGeometry(), M('steel', 'fixture', temps.ambient, { color: 0xb0b5bb, roughness: 0.38 })), 'fuelSupply');

  // jacket water
  const waterPump = plt.waterPumpGeometry();
  const waterLive = { live: (u: UnitSystem) => (sim.waterPressure > 2e4 ? `Running: ${gauge(sim.waterPressure, u)}` : sim.faults.waterPump ? 'Failed' : 'Off') };
  part(mesh(waterPump.pump, M('paintGrey', 'fixture', temps.coldWater, painted(0x4d6a80))), 'waterPump', 'waterPump', waterLive);
  part(mesh(waterPump.motor, M('paintGrey', 'fixture', temps.ambient, painted(0x3f6b8a))), 'waterPump', 'waterPump', waterLive);
  part(mesh(plt.waterCoolerGeometry(), M('stainless', 'fixture', temps.coldWater, { color: 0x9aa3ab, roughness: 0.45 })), 'waterCooler', 'waterCooler', {
    live: () => `${pct(sim.waterValve)} of the water through the cooler`,
  });
  part(mesh(plt.preheaterGeometry(), M('paintGrey', 'fixture', temps.preheater, painted(0x9a5a3a))), 'preheater', 'preheater', { live: () => (sim.heaterOn ? 'Heating' : sim.inputs.preheat > 0.5 ? 'On, warm enough' : 'Off') });
  const water = plt.waterPipeGeometry();
  part(mesh(water.hot, M('paintGrey', 'fixture', temps.coolant, painted(0x4d6a80))), 'waterPipe');
  part(mesh(water.cold, M('paintGrey', 'fixture', temps.coldWater, painted(0x4d6a80))), 'waterPipe');

  // two engineers to measure it all against
  const figure = figureGeometry();
  const overalls = M('plastic', 'fixture', temps.ambient, { color: 0x3d5a80, roughness: 0.8 });
  const helmet = M('paintYellow', 'fixture');
  for (const f of L.FIGURES) {
    const who = new THREE.Group();
    who.position.copy(f.at);
    who.rotation.y = f.turn;
    model.add(who);
    mesh(figure.body, overalls, who);
    mesh(figure.helmet, helmet, who);
    part(who, 'figure');
  }

  // the push of the propeller, drawn at the bench's own scale
  const thrust = new ForceArrow(ctx);
  thrust.group.position.set(0, (L.PROP.hubR + 0.3) * L.SCALE, L.Z.prop * L.SCALE);
  root.add(thrust.group);

  // ───────────────────────────── name tags ─────────────────────────────
  const T = L.TURBO;
  const C = L.COOLER;
  const top = L.Y.tankTop;
  tag(v3(L.BED.half + 0.01, -0.6, 1.5), 'bedplate');
  tag(v3(1.12, 2.0, -0.2), 'frameBox');
  tag(v3(L.BLOCK.half + 0.01, 5.2, -1.76), 'cylinderFrame');
  tag(v3(0.42, L.Y.coverTop + 0.02, CYL_Z[3] + 0.3), 'cover', `cover3`, 'Cylinder cover');
  tag(v3(0.28, 7.6, CYL_Z[2]), 'valveHousing', 'valveHousing2', 'Exhaust valve');
  tag(v3(0, L.ACTUATOR.cap + 0.05, CYL_Z[4]), 'valveActuator');
  tag(v3(L.CAM.x, L.FUEL_PUMP.top + 0.03, CYL_Z[1] + L.FUEL_PUMP.dz), 'fuelPump');
  tag(v3(L.CAM_BOX.x1 + 0.01, 4.45, 0.9), 'camBox');
  tag(v3(1.9, 3.8, L.Z.chain), 'chainCase');
  tag(v3(L.RACK.x + 0.12, 5.66, L.Z.aft - 0.2), 'governor');
  tag(v3(L.CAM.x, L.CAM.y + L.DISTRIBUTOR.r + 0.03, L.DISTRIBUTOR.z1), 'distributor');
  tag(v3(L.SCAV.x, L.SCAV.y + L.SCAV.r + 0.02, 1.3), 'scavengeReceiver');
  tag(v3(L.EXH.x, L.EXH.y + L.EXH.r + 0.02, 0.5), 'exhaustReceiver');
  tag(v3(T.x + 0.32, T.y + 0.36, plt.UPTAKE_Z + 0.3), 'turbine');
  tag(v3(T.x + 0.36, T.y + 0.4, plt.COMPRESSOR_Z), 'compressor');
  tag(v3(T.x, T.y + 0.47, plt.FILTER_Z + 0.2), 'airFilter');
  tag(v3(T.x, plt.UPTAKE_TOP - 0.25, plt.UPTAKE_Z), 'uptake');
  tag(v3(C.x1 + 0.01, 6.3, (C.z0 + C.z1) / 2), 'airCooler');
  tag(v3(L.SCAV.x, L.SCAV.y + 0.3, L.BLOWER.motor[0]), 'blower');
  tag(v3(0, L.THRUST.r + 0.03, L.Z.thrust), 'thrustBearing');
  tag(v3(0, L.WHEEL.r + 0.04, L.Z.wheel), 'turningWheel');
  tag(L.turningPinionAt().add(v3(0, 0.25, L.TURNING_GEAR.rest - 0.6)), 'turningGear');
  tag(v3(0, 0.45, L.Z.stern), 'sternBearing');
  tag(v3(0, L.PROP.r + 0.05, L.Z.prop), 'propeller');
  tag(v3(L.BOTTLE.x, plt.BOTTLE_TOP + 0.15, L.BOTTLE.z[0]), 'airBottle');
  tag(v3(L.COMPRESSOR.x, top + 1.25, L.COMPRESSOR.z + 0.3), 'airCompressor');
  tag(L.AIR_VALVE.clone().add(v3(0, 0.42, 0)), 'airValve');
  tag(v3(L.OIL_PUMP.x, top + 1.6, L.OIL_PUMP.z), 'oilPump');
  tag(v3(L.OIL_COOLER.x, L.OIL_COOLER.y + L.OIL_COOLER.r + 0.05, (L.OIL_COOLER.z0 + L.OIL_COOLER.z1) / 2), 'oilCooler');
  tag(v3(L.FUEL_UNIT.x, top + 1.05, L.FUEL_UNIT.z), 'fuelUnit');
  tag(v3(L.WATER_PUMP.x, top + 1.6, L.WATER_PUMP.z), 'waterPump');
  tag(v3(L.WATER_COOLER.x, top + 1.4, L.WATER_COOLER.z), 'waterCooler');
  tag(v3(L.PREHEATER.x, L.PREHEATER.y + L.PREHEATER.r + 0.05, (L.PREHEATER.z0 + L.PREHEATER.z1) / 2), 'preheater');
  tag(L.FIGURES[0].at.clone().add(v3(0, 1.86, 0)), 'figure', 'figure', '1.75 m');

  return { root, model, kit, cylinders, rotor, camshaft, fuelCams, chain, rack, turbo, blowers, pinion, thrust };
}
