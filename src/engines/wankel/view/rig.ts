import * as THREE from 'three';
import { box, sweepRod, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import type { BenchContext } from '../../../core/types';
import { formatValue } from '../../../core/units';
import type { GasShared } from '../../shared/cylinderGas';
import { Dynamometer } from '../../shared/dynamometer';
import { FLOW, RigKit } from '../../shared/rigkit';
import { pulleyZ } from '../../shared/solids';
import { makeSpark } from '../../shared/spark';
import * as cell from '../../shared/testCell';
import * as tm from '../../shared/turboModel';
import * as anc from '../model/ancillaries';
import * as hsg from '../model/housings';
import * as mov from '../model/moving';
import * as std from '../model/stand';
import { FLANKS, N_ROTORS, chamberName } from '../params';
import { PART_TEXT } from '../partsInfo';
import type { WankelSim } from '../sim';
import { type RotaryGas, makeRotaryGas } from './gas';

type TempFn = (s: WankelSim) => number;

const K = 273.15;
const mean = (s: WankelSim, key: 'Trot' | 'Thot' | 'Tcold'): number => (s.rot[0][key] + s.rot[1][key]) / 2;

/** What the view keeps track of that the simulation does not, for the thermal picture. */
export const viewHeat = { dyno: 0 };

/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: (s: WankelSim) => s.amb.T - K,
  coolant: (s: WankelSim) => s.Tcool - K,
  oil: (s: WankelSim) => s.Toil - K,
  hotSide: (r: number) => (s: WankelSim) => 0.6 * s.rot[r].Thot + 0.4 * s.Tcool - K,
  coolSide: (r: number) => (s: WankelSim) => 0.6 * s.rot[r].Tcold + 0.4 * s.Tcool - K,
  hotWall: (r: number) => (s: WankelSim) => s.rot[r].Thot - K,
  coolWall: (r: number) => (s: WankelSim) => s.rot[r].Tcold - K,
  side: (s: WankelSim) => 0.3 * mean(s, 'Thot') + 0.2 * mean(s, 'Tcold') + 0.5 * s.Tcool - K,
  rotor: (r: number) => (s: WankelSim) => s.rot[r].Trot - K,
  /** the seals run hotter than the rotor that carries them, by their friction */
  seal: (r: number) => (s: WankelSim) => s.rot[r].Trot + 0.004 * Math.abs(s.omega) * 9.55 - K,
  plug: (r: number) => (s: WankelSim) => s.rot[r].Thot + 0.25 * (s.rot[r].Thot - s.Tcool) - K,
  manifold: (s: WankelSim) => s.Tpipe - K,
  turbine: (s: WankelSim) => s.Tturbine - K,
  turboRotor: (s: WankelSim) => 0.75 * s.Tturbine + 0.25 * s.turbo.T2 - K,
  bearingHousing: (s: WankelSim) => s.Toil + 0.3 * Math.max(0, s.Tturbine - s.Toil) - K,
  compressor: (s: WankelSim) => s.amb.T + 0.75 * (s.turbo.T2 - s.amb.T) - K,
  hotPipe: (s: WankelSim) => s.turbo.T2 - K,
  intercooler: (s: WankelSim) => 0.5 * (s.turbo.T2 + s.Tb) - K,
  coldPipe: (s: WankelSim) => s.Tb - K,
  downPipe: (s: WankelSim) => s.amb.T + 0.9 * (s.Tdown - s.amb.T) - K,
  converter: (s: WankelSim) => s.amb.T + 0.8 * (s.Tdown - s.amb.T) - K,
  pipe: (s: WankelSim) => s.amb.T + 0.5 * (s.Tdown - s.amb.T) - K,
  silencer: (s: WankelSim) => s.amb.T + 0.28 * (s.Tdown - s.amb.T) - K,
  intake: (s: WankelSim) => 0.6 * s.Tman + 0.4 * (s.amb.T + 0.35 * (s.Tcool - s.amb.T)) - K,
  hotHose: (s: WankelSim) => s.amb.T + (0.2 + 0.8 * s.thermostat) * (s.Tcool - s.amb.T) - K,
  radiator: (s: WankelSim) => s.amb.T + s.thermostat * (0.75 - 0.25 * s.fanSpeed) * (s.Tcool - s.amb.T) - K,
  coldHose: (s: WankelSim) => s.amb.T + s.thermostat * (0.6 - 0.3 * s.fanSpeed) * (s.Tcool - s.amb.T) - K,
  oilCooler: (s: WankelSim) => s.amb.T + (s.faults.oilCooler ? 0.2 : 0.7) * (s.Toil - s.amb.T) - K,
  starter: (s: WankelSim) => s.amb.T - K + 25 * (s.starterOn ? 1 : 0),
  alternator: (s: WankelSim) => s.amb.T - K + (s.charging ? 30 : 0),
  dyno: (s: WankelSim) => s.amb.T - K + viewHeat.dyno,
} satisfies Record<string, TempFn | ((r: number) => TempFn)>;

export interface RotorRig {
  index: number;
  /** the rotor with everything on it; drawn about its own centre */
  group: THREE.Group;
  /** the seal at each corner: whole, and with a piece broken off */
  seals: { whole: THREE.Mesh; broken: THREE.Mesh }[];
  gas: RotaryGas;
  /** a spark at the leading and at the trailing plug, for each chamber */
  sparks: THREE.Sprite[][];
}

export interface Rig {
  root: THREE.Group;
  kit: RigKit<WankelSim>;
  rotors: RotorRig[];
  /** everything on the eccentric shaft, from the pulley to the dynamometer's rotor */
  shaft: THREE.Group;
  chain: THREE.InstancedMesh;
  oilPumpWheel: THREE.Mesh;
  throttle: THREE.Group;
  turboRotor: THREE.Group;
  wastegate: THREE.Group;
  wgLever: THREE.Group;
  wgRod: THREE.Mesh;
  pumpPulley: THREE.Mesh;
  altPulley: THREE.Mesh;
  fan: THREE.Group;
  pinion: THREE.Group;
  oil: THREE.Mesh;
  tankFuel: THREE.Mesh;
  bottleCoolant: THREE.Mesh;
  /** the force on the dynamometer's torque arm */
  dyno: Dynamometer<WankelSim>;
}

/** Build the whole engine and its test bed. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: WankelSim, shared: GasShared): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'wankel-rotary';
  const kit = new RigKit<WankelSim>(ctx, materials, sim, root, PART_TEXT, temps.ambient);
  const { M, mesh, part, tag, liveTemp } = kit;
  const rotorName = (r: number): string => (r === 0 ? 'front' : 'rear');

  // ───────────────────────────── housings ─────────────────────────────
  await ctx.progress('Casting the rotor housings');
  for (let r = 0; r < N_ROTORS; r++) {
    const body = hsg.rotorHousingGeometry(r);
    const wall = hsg.linerGeometry(r);
    const live = (u: Parameters<typeof formatValue>[2]) => `Hot side ${formatValue(sim.rot[r].Thot - K, 'temperature', u)}, intake side ${formatValue(sim.rot[r].Tcold - K, 'temperature', u)}`;
    const id = `rotorHousing${r}`;
    const name = `Rotor housing, ${rotorName(r)}`;
    part(mesh(body.hot, M('castAluminium', 'casing', temps.hotSide(r))), 'rotorHousing', id, { name, live });
    part(mesh(body.cool, M('castAluminium', 'casing', temps.coolSide(r))), 'rotorHousing', id, { name, live });
    part(mesh(wall.hot, M('chrome', 'casing', temps.hotWall(r), { roughness: 0.22 })), 'liner', `liner${r}`, { live });
    part(mesh(wall.cool, M('chrome', 'casing', temps.coolWall(r), { roughness: 0.22 })), 'liner', `liner${r}`, { live });
  }
  await ctx.progress('Casting the side housings');
  const iron = { color: 0x7b7f84, roughness: 0.55 };
  part(mesh(hsg.sideHousingGeometry('front'), M('darkSteel', 'casing', temps.side, iron)), 'sideHousing', 'sideHousing', { live: liveTemp('Coolant', temps.coolant) });
  part(mesh(hsg.sideHousingGeometry('mid'), M('darkSteel', 'casing', temps.side, iron)), 'midHousing');
  part(mesh(hsg.sideHousingGeometry('rear'), M('darkSteel', 'casing', temps.side, iron)), 'sideHousing', 'sideHousing');
  part(mesh(hsg.tensionBoltsGeometry(), M('steel', 'casing', temps.side)), 'tensionBolt');
  part(mesh(hsg.frontCoverGeometry(), M('castAluminium', 'casing', temps.oil, { color: 0xa3a7ab })), 'frontCover');
  part(mesh(hsg.panGeometry(), M('paintBlack', 'casing', temps.oil, { roughness: 0.6 })), 'pan', 'pan', {
    live: (u) => `${formatValue(sim.oilQty, 'volume', u, 1)} of oil at ${formatValue(sim.Toil - K, 'temperature', u)}`,
  });

  const coolantMat = materials.custom({ color: FLOW.coolant, metalness: 0, roughness: 0.2, opacity: 0.55, cut: FLOW.coolant }, 'fluid');
  part(mesh(hsg.coolantGeometry(), coolantMat, root, false), 'coolant');
  const pool = hsg.OIL_POOL;
  const oil = mesh(box(2 * pool.x, 1, pool.z1 - pool.z0).translate(0, 0.5, (pool.z0 + pool.z1) / 2), materials.custom({ color: 0xb07c12, metalness: 0, roughness: 0.15, opacity: 0.82, cut: 0xb07c12 }, 'fluid'), root, false);
  oil.position.y = pool.floor;
  part(oil, 'oil');

  // ───────────────────────────── the shaft ─────────────────────────────
  await ctx.progress('Forging the eccentric shaft');
  const shaft = new THREE.Group();
  root.add(shaft);
  part(mesh(mov.shaftGeometry(), M('steel', 'internal', temps.oil), shaft), 'shaft');
  part(mesh(mov.frontWeightGeometry(), M('darkSteel', 'fixture', temps.oil, { roughness: 0.6 }), shaft), 'balance');
  part(mesh(mov.shaftSprocketGeometry(), M('darkSteel', 'fixture', temps.oil), shaft), 'oilPump');
  part(mesh(mov.pulleyGeometry(), M('darkSteel', 'fixture', temps.ambient, { roughness: 0.5 }), shaft), 'pulley');
  part(mesh(mov.flywheelGeometry(), M('darkSteel', 'fixture', temps.ambient), shaft), 'flywheel');
  const drive = std.driveShaftGeometry();
  part(mesh(drive.shaft, M('steel', 'fixture'), shaft), 'driveShaft');
  part(mesh(drive.couplings, M('rubber', 'fixture'), shaft), 'driveShaft');
  part(mesh(drive.rotor, M('barrelSteel', 'fixture', temps.dyno), shaft), 'dynoRotor');

  // ───────────────────────────── the rotors ─────────────────────────────
  await ctx.progress('Assembling the rotors');
  const gearMat = M('steel', 'casing', temps.oil, { color: 0xa7acb3, roughness: 0.35 });
  const bearingMat = M('bronze', 'casing', temps.oil);
  const plugMat = [0, 1].map((r) => M('steel', 'internal', temps.plug(r), { color: 0xaeb2b8, roughness: 0.35 }));
  const insulatorMat = M('ceramic', 'internal');
  const rotors: RotorRig[] = [];
  for (let r = 0; r < N_ROTORS; r++) {
    const side = r === 0 ? 1 : -1;
    const fixed = mov.fixedGearGeometry(r);
    part(mesh(fixed.gear, gearMat), 'fixedGear');
    part(mesh(fixed.bearing, bearingMat), 'mainBearing');

    const group = new THREE.Group();
    group.position.z = hsg.ROTOR_Z[r];
    root.add(group);
    const faces = [0, 1, 2].map((k) => 3 * r + k);
    part(mesh(mov.rotorGeometry(side), M('barrelSteel', 'internal', temps.rotor(r), { color: 0x8e8a84, roughness: 0.5 }), group), 'rotor', `rotor${r}`, {
      name: `Rotor, ${rotorName(r)}`,
      live: (u) => faces.map((i) => `${chamberName(i)}: ${formatValue(sim.ch[i].p, 'pressure', u, 1)}`).join('  '),
    });
    part(mesh(mov.ringGearGeometry(side), M('steel', 'internal', temps.oil, { color: 0xb7bcc3, roughness: 0.3 }), group), 'ringGear');
    part(mesh(mov.rotorBearingGeometry(side), M('bronze', 'internal', temps.oil), group), 'rotorBearing');
    part(mesh(mov.sideSealsGeometry(), M('steel', 'internal', temps.rotor(r), { color: 0xc6cad0, roughness: 0.3 }), group), 'sideSeal');
    const sealMat = M('steel', 'internal', temps.seal(r), { color: 0xd2d5da, roughness: 0.25 });
    const seals = Array.from({ length: FLANKS }, (_, k) => {
      const live = (): string => (sim.rot[r].broken[k] ? 'Broken' : sim.rot[r].wear[k] < 0.02 ? 'As new' : `${Math.round(sim.rot[r].wear[k] * 100)} % worn`);
      const whole = mesh(mov.apexSealGeometry(k), sealMat, group);
      const broken = mesh(mov.apexSealGeometry(k, 0.58), sealMat, group);
      broken.visible = false;
      for (const m of [whole, broken]) part(m, 'apexSeal', `apexSeal${r}${k}`, { live });
      return { whole, broken };
    });

    const gas = makeRotaryGas(hsg.gasGeometry(r), shared, hsg.ROTOR_Z[r]);
    ctx.cutaway.register(gas.mesh.material as THREE.Material, 'fluid');
    root.add(gas.mesh);

    for (const kind of ['leading', 'trailing'] as const) {
      const plug = hsg.plugGeometry(kind, r);
      const key = kind === 'leading' ? 'leadingPlug' : 'trailingPlug';
      part(mesh(plug.shell, plugMat[r]), key);
      part(mesh(plug.insulator, insulatorMat), key);
    }
    const sparks = Array.from({ length: FLANKS }, () => (['leading', 'trailing'] as const).map((kind) => makeSpark('plug', hsg.plugPoint(kind, 0.001, r), root)));
    rotors.push({ index: r, group, seals, gas, sparks });
  }

  // ───────────────────────────── lubrication ─────────────────────────────
  const pump = mov.oilPumpGeometry();
  part(mesh(pump.body, M('castAluminium', 'casing', temps.oil, { color: 0xaab0b6 })), 'oilPump', 'oilPump', { live: (u) => `${formatValue(sim.oilPressure, 'pressure', u, 1)}` });
  const oilPumpWheel = mesh(pump.wheel, M('darkSteel', 'casing', temps.oil));
  oilPumpWheel.position.set(mov.OIL_PUMP.x, mov.OIL_PUMP.y, 0);
  part(oilPumpWheel, 'oilPump');
  const chain = new THREE.InstancedMesh(mov.pumpLinkGeometry(), M('steel', 'casing', temps.oil, { color: 0x8d9299 }), mov.PUMP_CHAIN.loop.links);
  chain.position.z = mov.PUMP_CHAIN.z;
  chain.frustumCulled = false;
  chain.castShadow = true;
  root.add(chain);
  part(chain, 'oilPump');
  const inlet = v3(mov.OIL_PUMP.x, mov.OIL_PUMP.y, (mov.OIL_PUMP.z0 + mov.OIL_PUMP.z1) / 2);
  const pickupMat = M('steel', 'internal', temps.oil);
  part(mesh(hsg.strainerGeometry(inlet), pickupMat), 'oilPickup');
  part(mesh(sweepRod(hsg.pickupPath(inlet).slice(0, 4), 0.0085, 40, 12), pickupMat), 'oilPickup');
  const filter = anc.oilFilterGeometry();
  part(mesh(filter.can, M('paintBlue', 'casing', temps.oil)), 'oilFilter');
  part(mesh(filter.base, M('castAluminium', 'casing', temps.oil)), 'oilFilter');
  const oilCooler = cell.intercoolerGeometry(anc.OIL_COOLER);
  const coolerLive = (u: Parameters<typeof formatValue>[2]) => (sim.faults.oilCooler ? 'Blocked' : `Oil at ${formatValue(sim.Toil - K, 'temperature', u)}`);
  part(mesh(oilCooler.core, M('machinedAluminium', 'fixture', temps.oilCooler, { color: 0x4f5358, roughness: 0.6 })), 'oilCooler', 'oilCooler', { live: coolerLive });
  part(mesh(oilCooler.tanks, M('castAluminium', 'fixture', temps.oilCooler, { color: 0x9da2a8 })), 'oilCooler', 'oilCooler', { live: coolerLive });
  const oilHoses = anc.oilHosePaths();
  const oilHoseMat = M('rubber', 'fixture', temps.oil, { color: 0x2a2621 });
  for (const p of [oilHoses.out, oilHoses.back]) part(mesh(sweepRod(p, 0.0095, 60, 12), oilHoseMat), 'oilHose');
  part(mesh(anc.meteringPumpGeometry(), M('machinedAluminium', 'casing', temps.oil, { roughness: 0.4 })), 'meteringPump', 'meteringPump', {
    live: () => (sim.faults.oilMetering ? 'Not delivering' : `Oil film on the seals ${Math.round(Math.min(sim.rot[0].film, sim.rot[1].film) * 100)} %`),
  });
  const lineMat = M('copper', 'fixture', temps.oil);
  for (let r = 0; r < N_ROTORS; r++) {
    part(mesh(sweepRod(anc.meteringLinePath(r), 0.0022, 60, 8), lineMat), 'meteringLine');
    part(mesh(anc.meteringNozzleGeometry(r), M('brass', 'casing', temps.side)), 'meteringLine');
  }

  // ───────────────────────────── induction and fuel ─────────────────────────────
  await ctx.progress('Casting the intake manifold');
  part(mesh(anc.intakeManifoldGeometry(), M('castAluminium', 'casing', temps.intake, { color: 0xb2b6ba, roughness: 0.55 })), 'manifold', 'manifold', {
    live: (u) => `${formatValue(sim.pMan, 'manifoldPressure', u)} absolute`,
  });
  part(mesh(anc.throttleBodyGeometry(), M('castAluminium', 'casing', temps.coldPipe, { color: 0x9da2a8, roughness: 0.5 })), 'throttle');
  const throttle = new THREE.Group();
  throttle.position.set(anc.THROTTLE.x, anc.THROTTLE.y, (anc.THROTTLE.z0 + anc.THROTTLE.z1) / 2);
  root.add(throttle);
  mesh(anc.throttlePlateGeometry(), M('brass', 'internal', temps.coldPipe), throttle);
  part(throttle, 'throttle', 'throttle', { live: () => `${(sim.plate * 100).toFixed(0)} % open` });
  const airBox = cell.airBoxGeometry(anc.AIRBOX);
  part(mesh(airBox.shell, M('plastic', 'fixture', temps.ambient, { color: 0x26292d })), 'airBox');
  part(mesh(airBox.element, M('filterPaper', 'fixture')), 'airFilter');
  const hose = anc.inletHoseGeometry();
  part(mesh(hose.hose, M('rubber', 'fixture', temps.ambient, { color: 0x202225 })), 'inletHose');
  part(mesh(hose.meter, M('plastic', 'fixture')), 'airMeter', 'airMeter', { live: (u) => `${formatValue(Math.max(0, sim.airFlow), 'gramFlow', u)} of air` });
  const cooler = cell.intercoolerGeometry(anc.INTERCOOLER);
  part(mesh(cooler.core, M('machinedAluminium', 'fixture', temps.intercooler, { color: 0x5f6369, roughness: 0.6 })), 'intercooler', 'intercooler', {
    live: (u) => `${formatValue(sim.turbo.T2 - K, 'temperature', u)} in, ${formatValue(sim.Tb - K, 'temperature', u)} out`,
  });
  part(mesh(cooler.tanks, M('castAluminium', 'fixture', temps.intercooler, { color: 0x9da2a8 })), 'intercooler');
  part(mesh(anc.chargePipeGeometry(anc.hotPipePath()), M('machinedAluminium', 'fixture', temps.hotPipe, { roughness: 0.45 })), 'chargePipe', 'hotPipe', {
    name: 'Charge-air pipe, hot side',
    live: (u) => `${formatValue(sim.pBoost, 'manifoldPressure', u)} at ${formatValue(sim.turbo.T2 - K, 'temperature', u)}`,
  });
  part(mesh(anc.chargePipeGeometry(anc.coldPipePath()), M('machinedAluminium', 'fixture', temps.coldPipe, { roughness: 0.45 })), 'chargePipe', 'coldPipe', {
    name: 'Charge-air pipe, cool side',
    live: (u) => `${formatValue(sim.pBoost, 'manifoldPressure', u)} at ${formatValue(sim.Tb - K, 'temperature', u)}`,
  });
  const rail = anc.railGeometry();
  part(mesh(rail.rail, M('machinedAluminium', 'casing', temps.intake, { roughness: 0.35 })), 'rail', 'rail', { live: (u) => `${formatValue(sim.fuelPressure, 'pressure', u, 1)}` });
  part(mesh(rail.injectors, M('plastic', 'casing', temps.intake, { color: 0x3f6b4a })), 'injector');

  // ───────────────────────────── turbocharger and exhaust ─────────────────────────────
  await ctx.progress('Fitting the turbocharger');
  part(mesh(anc.exhaustManifoldGeometry(), M('barrelSteel', 'casing', temps.manifold, { color: 0x6d6863, roughness: 0.75 }, true)), 'exhaustManifold', 'exhaustManifold', {
    live: (u) => `Gas ${formatValue(sim.Tegt - K, 'temperature', u)}, ${formatValue(sim.pEx, 'pressure', u, 2)}`,
  });
  const T = anc.TURBO;
  const turbo = new THREE.Group();
  turbo.position.set(T.x, T.y, 0);
  // it lies on its side, so that its inlet faces the ports
  turbo.rotation.z = -Math.PI / 2;
  root.add(turbo);
  part(mesh(tm.turbineHousingGeometry(T), M('barrelSteel', 'casing', temps.turbine, { color: 0x5e5a57, roughness: 0.8 }, true), turbo), 'turbine', 'turbine', {
    live: (u) => `${formatValue(sim.Tegt - K, 'temperature', u)} in, ${formatValue(sim.Tdown - K, 'temperature', u)} out`,
  });
  part(mesh(tm.compressorHousingGeometry(T), M('castAluminium', 'casing', temps.compressor, { color: 0xb4b8bc }), turbo), 'compressor', 'compressor', {
    live: () => (sim.turbo.surging ? 'Surging' : `Pressure ratio ${(sim.pBoost / Math.max(1, sim.amb.p)).toFixed(2)}`),
  });
  part(mesh(tm.bearingHousingGeometry(T), M('castAluminium', 'casing', temps.bearingHousing, { color: 0x8c9095 }), turbo), 'bearingHousing');
  const turboRotor = new THREE.Group();
  turbo.add(turboRotor);
  mesh(tm.rotorGeometry(T), M('stainless', 'internal', temps.turboRotor, { color: 0xb8b4ad, roughness: 0.35 }), turboRotor);
  part(turboRotor, 'turboRotor', 'turboRotor', { live: (u) => `${formatValue(sim.turbo.rpm, 'rpm', u)}` });
  const wastegate = new THREE.Group();
  const wg = tm.wastegatePlace(T);
  wastegate.position.set(wg.x, wg.y, wg.z + 0.0035);
  turbo.add(wastegate);
  mesh(tm.wastegateFlapGeometry().translate(0, 0, -0.0035), M('stainless', 'internal', temps.turbine, { color: 0x7a746d }), wastegate);
  part(wastegate, 'wastegate', 'wastegate', { live: () => (sim.faults.wastegate ? 'Stuck shut' : `${(sim.wastegate * 100).toFixed(0)} % open`) });
  const wgLever = new THREE.Group();
  const lever = tm.leverPlace(T);
  wgLever.position.set(lever.x, lever.y, lever.z);
  turbo.add(wgLever);
  mesh(tm.wastegateLeverGeometry(), M('steel', 'casing', temps.turbine), wgLever);
  part(wgLever, 'wastegate');
  const act = tm.wastegateActuatorGeometry(T);
  part(mesh(act.can, M('paintBlack', 'casing', temps.compressor, { roughness: 0.5 }), turbo), 'wastegateActuator');
  const wgRod = mesh(act.rod, M('steel', 'casing', temps.compressor), turbo);
  part(wgRod, 'wastegateActuator');
  part(mesh(sweepRod(anc.turboFeedPath(), 0.0032, 40, 8), M('steel', 'casing', temps.bearingHousing, { roughness: 0.4 })), 'bearingHousing');
  part(mesh(sweepRod(anc.turboDrainPath(), 0.0075, 30, 12), M('rubber', 'casing', temps.oil)), 'bearingHousing');

  const ex = cell.exhaustGeometry(anc.EXHAUST);
  part(mesh(ex.downPipe, M('stainless', 'fixture', temps.downPipe, { color: 0x8a857e }, true)), 'downPipe');
  part(mesh(ex.converter, M('stainless', 'fixture', temps.converter, { color: 0x9a948a }, true)), 'converter');
  part(mesh(ex.brick, M('ceramic', 'fixture', temps.converter, { color: 0xcfc6b0 }, true)), 'converter');
  part(mesh(ex.pipe, M('stainless', 'fixture', temps.pipe, { color: 0x8a857e })), 'exhaustPipe');
  part(mesh(ex.silencer, M('stainless', 'fixture', temps.silencer, { color: 0x8f8a82 })), 'silencer', 'silencer', {
    live: () => (sim.smokeWater > 0.15 ? 'White smoke' : sim.smokeOil > 0.25 ? 'Blue smoke' : 'No smoke'),
  });
  part(mesh(anc.lambdaSensorGeometry(), M('steel', 'casing', temps.downPipe)), 'lambdaSensor', 'lambdaSensor', {
    live: () => (sim.running ? `Lambda ${(1 / Math.max(0.05, sim.phiSensed)).toFixed(2)}` : 'Engine stopped'),
  });

  // ───────────────────────────── cooling ─────────────────────────────
  await ctx.progress('Plumbing the cooling system');
  const wp = anc.waterPumpGeometry();
  part(mesh(wp.body, M('castAluminium', 'casing', temps.coolant, { color: 0xa9adb2 })), 'waterPump');
  part(mesh(wp.housing, M('castAluminium', 'casing', temps.coolant, { color: 0xb3b7bb })), 'thermostat', 'thermostat', {
    live: () => (sim.thermostat > 0.98 ? 'Fully open' : sim.thermostat < 0.02 ? 'Shut' : `${(sim.thermostat * 100).toFixed(0)} % open`),
  });
  const pulleyMat = M('darkSteel', 'fixture', temps.ambient, { roughness: 0.5 });
  const pumpPulley = mesh(pulleyZ(anc.WATER_PUMP.pulleyR, mov.PULLEY.w, 0.012), pulleyMat);
  pumpPulley.position.set(anc.WATER_PUMP.x, anc.WATER_PUMP.y, mov.PULLEY.z);
  part(pumpPulley, 'waterPump');
  const rad = cell.radiatorGeometry(anc.RADIATOR, anc.RAD_INLET, anc.RAD_OUTLET);
  part(mesh(rad.core, M('machinedAluminium', 'fixture', temps.radiator, { color: 0x6c7076, roughness: 0.6 })), 'radiator');
  part(mesh(rad.tanks, M('plastic', 'fixture', temps.radiator, { color: 0x1f2124 })), 'radiator');
  part(mesh(cell.hoseGeometry(anc.upperHosePath()), M('rubber', 'fixture', temps.hotHose)), 'hose');
  part(mesh(cell.hoseGeometry(anc.lowerHosePath()), M('rubber', 'fixture', temps.coldHose)), 'hose');
  const fanGeo = cell.fanGeometry(anc.FAN, anc.RADIATOR);
  part(mesh(fanGeo.shroud, M('plastic', 'fixture', temps.ambient, { color: 0x1c1e21 })), 'fan');
  const fan = new THREE.Group();
  fan.position.set(0, anc.FAN.y, anc.FAN.z);
  root.add(fan);
  mesh(fanGeo.rotor, M('plastic', 'fixture', temps.ambient, { color: 0x2b2e33 }), fan);
  part(fan, 'fan', 'fan', { live: () => (sim.fanSpeed > 0.02 ? `Running at ${(sim.fanSpeed * 100).toFixed(0)} %` : 'Off') });
  const bottle = cell.bottleGeometry(anc.BOTTLE, anc.RADIATOR);
  part(mesh(bottle.shell, materials.custom({ color: 0xe8eef0, metalness: 0, roughness: 0.3, opacity: 0.32, cut: 0xa9bcc4 }, 'fixture'), root, false), 'bottle', 'bottle', {
    live: () => `${(sim.coolantLevel * 100).toFixed(0)} % of the coolant left`,
  });
  part(mesh(bottle.cap, M('plastic', 'fixture', temps.ambient, { color: 0x15161a })), 'bottle');
  part(mesh(bottle.pipe, M('rubber', 'fixture')), 'bottle');
  const bottleCoolant = mesh(cell.bottleCoolantGeometry(anc.BOTTLE), materials.custom({ color: FLOW.coolant, metalness: 0, roughness: 0.15, opacity: 0.7, cut: FLOW.coolant }, 'fixture'), root, false);
  bottleCoolant.position.y = anc.BOTTLE.y0 + 0.002;
  part(bottleCoolant, 'coolant');

  // ───────────────────────────── belt drive, starter, ignition ─────────────────────────────
  await ctx.progress('Bolting on the ancillaries');
  const alt = anc.alternatorGeometry();
  part(mesh(alt.body, M('machinedAluminium', 'casing', temps.alternator, { roughness: 0.5 })), 'alternator', 'alternator', {
    live: (u) => (sim.charging ? `Charging, ${formatValue(sim.busVolts, 'voltage', u, 1)}` : 'Not charging'),
  });
  part(mesh(alt.bracket, M('steel', 'casing')), 'alternator');
  const altPulley = mesh(pulleyZ(anc.ALTERNATOR.pulleyR, mov.PULLEY.w, 0.008), pulleyMat);
  altPulley.position.set(anc.ALTERNATOR.x, anc.ALTERNATOR.y, mov.PULLEY.z);
  part(altPulley, 'alternator');
  part(mesh(anc.beltGeometry(), M('rubber', 'fixture')), 'belt');
  part(mesh(anc.starterGeometry(), M('paintBlack', 'casing', temps.starter)), 'starter');
  const pinion = new THREE.Group();
  pinion.position.set(anc.STARTER.x, anc.STARTER.y, anc.STARTER.pinionRest);
  mesh(anc.pinionGeometry(), M('brass', 'internal'), pinion);
  root.add(pinion);
  part(pinion, 'starter');
  part(mesh(anc.rearPlateGeometry(), M('steel', 'casing', temps.side, { color: 0x6b7077, roughness: 0.55 })), 'rearPlate');
  const coils = anc.coilsGeometry();
  part(mesh(coils.bodies, M('plastic', 'casing', temps.ambient, { color: 0x24272b })), 'coil');
  part(mesh(coils.rail, M('steel', 'casing')), 'coil');
  const leads = anc.leadsGeometry();
  part(mesh(leads.leads, M('rubber', 'casing', temps.ambient, { color: 0x7a2320, cut: 0x7a2320 })), 'lead');
  part(mesh(leads.caps, M('rubber', 'casing', temps.side, { color: 0x3a2a24 })), 'lead');

  // ───────────────────────────── test bed ─────────────────────────────
  await ctx.progress('Coupling the dynamometer');
  part(mesh(std.bedGeometry(), M('standSteel', 'fixture')), 'bed');
  const mounts = std.mountGeometry();
  part(mesh(mounts.struts, M('standSteel', 'fixture', temps.ambient, { color: 0x4a5058 })), 'mount');
  part(mesh(mounts.rubbers, M('rubber', 'fixture')), 'mount');
  const dyno = new Dynamometer(kit, std.DYNO, std.BED, { temp: temps.dyno, torque: (s) => s.dynoTorque, power: (s) => s.dynoTorque * s.omega, fullForce: 600 });
  part(mesh(std.shaftGuardGeometry(), M('paintYellow', 'fixture')), 'guard');

  const tank = cell.tankGeometry(std.TANK, std.FLOOR_Y);
  part(mesh(tank.shell, materials.custom({ color: 0xdfe7ea, metalness: 0, roughness: 0.25, opacity: 0.32, cut: 0x9fb3bb }, 'fixture'), root, false), 'tank', 'tank', {
    live: (u) => `${formatValue(Math.max(0, sim.tank), 'volume', u, 1)} of fuel`,
  });
  part(mesh(tank.cap, M('paintRed', 'fixture')), 'tank');
  part(mesh(tank.pump, M('steel', 'fixture')), 'fuelPump', 'fuelPump', { live: () => (sim.pumpOn ? 'Running' : 'Off') });
  part(mesh(tank.frame, M('standSteel', 'fixture')), 'bed');
  const tankFuel = mesh(cell.tankFuelGeometry(std.TANK), materials.custom({ color: FLOW.fuel, metalness: 0, roughness: 0.1, opacity: 0.6, cut: FLOW.fuel }, 'fixture'), root, false);
  tankFuel.position.y = std.TANK_FUEL.floor;
  part(tankFuel, 'fuel');
  part(mesh(std.fuelLineGeometry(), M('machinedAluminium', 'fixture', temps.ambient, { roughness: 0.38 })), 'fuelLine');
  const batt = cell.batteryGeometry(std.BATTERY, std.FLOOR_Y);
  part(mesh(batt.case, M('plastic', 'fixture', temps.ambient, { color: 0x1b2430 })), 'battery', 'battery', { live: (u) => `${formatValue(sim.soc, 'percent', u)} charged` });
  part(mesh(batt.posts, M('brass', 'fixture')), 'battery');
  part(mesh(batt.tray, M('standSteel', 'fixture')), 'bed');
  const cables = std.cablePaths();
  part(mesh(sweepRod(cables.positive, 0.007, 60, 8), M('paintRed', 'fixture', temps.ambient, { color: 0x8f1d18, roughness: 0.6, cut: 0x8f1d18 })), 'cable');
  part(mesh(sweepRod(cables.earth, 0.007, 40, 8), M('rubber', 'fixture')), 'cable');
  const ecu = cell.ecuGeometry(std.ECU, std.BED);
  part(mesh(ecu.box, M('machinedAluminium', 'fixture', temps.ambient, { roughness: 0.45 })), 'ecu', 'ecu', {
    live: () => (!sim.ecuOn ? 'No power' : sim.milCode ? `Fault code ${sim.milCode}` : sim.clearFlood ? 'Fuel cut to clear the engine' : sim.closedLoop ? 'Closed loop' : 'Open loop'),
  });
  part(mesh(ecu.post, M('standSteel', 'fixture')), 'bed');
  part(mesh(std.loomGeometry(), M('rubber', 'fixture', temps.ambient, { color: 0x1c1c20 })), 'loom');

  // ───────────────────────────── name tags ─────────────────────────────
  const at = (p: THREE.Vector3, x: number, y: number, z = 0): THREE.Vector3 => p.clone().add(v3(x, y, z));
  tag(v3(0.085, 0.13, hsg.ROTOR_Z[0]), 'rotorHousing', 'rotorHousing0');
  tag(v3(0.0, hsg.PAN.y - 0.01, 0), 'pan');
  tag(v3(0.06, -0.13, 0), 'midHousing');
  tag(v3(0.05, 0.05, hsg.ROTOR_Z[0] + 0.045), 'rotor', 'rotor0');
  tag(v3(-0.02, 0, 0), 'shaft');
  tag(v3(0, -0.03, hsg.ROTOR_Z[0] + 0.04), 'fixedGear');
  tag(at(hsg.plugPoint('leading', 0.06, 0), 0, -0.01), 'leadingPlug');
  tag(at(hsg.plugPoint('trailing', 0.06, 0), 0, 0.012), 'trailingPlug');
  tag(v3(anc.COILS.x + 0.02, anc.COILS.y - 0.035, 0), 'coil');
  tag(v3((anc.PLENUM.x0 + anc.PLENUM.x1) / 2, anc.PLENUM.y1 + 0.01, -0.05), 'manifold');
  tag(v3(anc.THROTTLE.x, anc.THROTTLE.y + 0.05, anc.THROTTLE.z1), 'throttle');
  tag(v3(anc.RAIL.x, anc.RAIL.y + 0.02, -0.1), 'rail');
  tag(v3((anc.AIRBOX.x0 + anc.AIRBOX.x1) / 2, anc.AIRBOX.y1 + 0.01, anc.AIRBOX.z1), 'airBox');
  tag(v3(anc.INTERCOOLER.x - 0.06, anc.INTERCOOLER.y1 + 0.01, anc.INTERCOOLER.z), 'intercooler');
  tag(v3(T.x - 0.06, T.y, T.zT - 0.03), 'turbine');
  tag(v3(T.x - 0.06, T.y, T.zC + 0.03), 'compressor');
  tag(v3(-0.15, -0.075, 0.09), 'exhaustManifold');
  tag(v3(anc.CAT.x, anc.CAT.y + 0.07, (anc.CAT.z0 + anc.CAT.z1) / 2), 'converter');
  tag(v3(anc.SILENCER.x, anc.SILENCER.y + 0.09, (anc.SILENCER.z0 + anc.SILENCER.z1) / 2), 'silencer');
  tag(v3(anc.WATER_PUMP.x, anc.WATER_PUMP.y + 0.05, mov.PULLEY.z), 'waterPump');
  tag(v3(0.2, anc.RADIATOR.y1 + 0.02, anc.RADIATOR.z), 'radiator');
  tag(v3(anc.OIL_COOLER.x, anc.OIL_COOLER.y0 - 0.01, anc.OIL_COOLER.z), 'oilCooler');
  tag(v3(0, anc.FAN.y, anc.FAN.z - 0.07), 'fan');
  tag(v3(anc.BOTTLE.x, anc.BOTTLE.y0 + anc.BOTTLE.h + 0.03, anc.BOTTLE.z), 'bottle');
  tag(v3(anc.ALTERNATOR.x + 0.02, anc.ALTERNATOR.y + 0.07, anc.ALTERNATOR.z1), 'alternator');
  tag(v3(anc.STARTER.x + 0.03, anc.STARTER.y + 0.05, -0.1), 'starter');
  tag(v3(anc.OIL_FILTER.x, anc.OIL_FILTER.y + anc.OIL_FILTER.length + 0.015, anc.OIL_FILTER.z), 'oilFilter');
  tag(v3(anc.METERING.x + 0.04, anc.METERING.y, anc.METERING.z), 'meteringPump');
  tag(v3(0, 0.185, mov.FLYWHEEL.z), 'flywheel');
  tag(v3(0, std.DYNO.r + 0.02, (std.DYNO.z0 + std.DYNO.z1) / 2), 'dyno');
  tag(v3(std.DYNO.arm + 0.03, -0.12, (std.DYNO.z0 + std.DYNO.z1) / 2), 'loadCell');
  tag(v3(std.TANK.x, std.TANK.y + std.TANK.h / 2 + 0.04, std.TANK.z), 'tank');
  tag(v3(std.BATTERY.x, std.BATTERY.y + std.BATTERY.h / 2 + 0.04, std.BATTERY.z), 'battery');
  tag(v3(std.ECU.x, std.ECU.y + std.ECU.h / 2 + 0.02, std.ECU.z), 'ecu');

  return { root, kit, rotors, shaft, chain, oilPumpWheel, throttle, turboRotor, wastegate, wgLever, wgRod, pumpPulley, altPulley, fan, pinion, oil, tankFuel, bottleCoolant, dyno };
}
