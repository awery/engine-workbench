import * as THREE from 'three';
import { merge, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import type { BenchContext } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { FLOW, RigKit, makeForceArrow } from '../../shared/rigkit';
import * as m from '../model';
import { PART_TEXT } from '../partsInfo';
import type { TurbojetSim } from '../sim';

type TempFn = (s: TurbojetSim) => number;

const K = 273.15;
/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: (s: TurbojetSim) => s.amb.T - K,
  inlet: (s: TurbojetSim) => s.T2 - K,
  compressorCasing: (s: TurbojetSim) => 0.5 * (s.amb.T + s.Tcasing) - K,
  drum: (s: TurbojetSim) => s.Tdrum - K,
  stators: (s: TurbojetSim) => 0.5 * (s.Tdrum + s.Tcasing) - K,
  casing: (s: TurbojetSim) => s.Tcasing - K,
  liner: (s: TurbojetSim) => s.Tliner - K,
  burners: (s: TurbojetSim) => 0.6 * s.Tcasing + 0.4 * s.Tliner - K,
  ngv: (s: TurbojetSim) => s.Tblade + 0.08 * (s.Tblade - s.amb.T) - K,
  blades: (s: TurbojetSim) => s.Tblade - K,
  disc: (s: TurbojetSim) => s.Tdisc - K,
  shaft: (s: TurbojetSim) => 0.5 * (s.Tdrum + s.Tdisc) - K,
  pipe: (s: TurbojetSim) => s.Tpipe - K,
  /** the outside of the jet pipe, which the air of the test cell keeps a little cooler than the gas side */
  pipeSkin: (s: TurbojetSim) => s.amb.T + 0.88 * (s.Tpipe - s.amb.T) - K,
  cone: (s: TurbojetSim) => 0.5 * (s.Tpipe + s.Tdisc) - K,
  probes: (s: TurbojetSim) => s.Tegt - K,
  oil: (s: TurbojetSim) => s.Toil - K,
  gearbox: (s: TurbojetSim) => s.amb.T + 0.7 * (s.Toil - s.amb.T) - K,
  hotBearing: (s: TurbojetSim) => s.Toil + 0.12 * (s.Tdisc - s.Toil) - K,
} satisfies Record<string, TempFn>;

export interface Rig {
  root: THREE.Group;
  kit: RigKit<TurbojetSim>;
  /** everything on the shaft: turns about the engine axis */
  rotor: THREE.Group;
  /** the shaft down to the gearbox: turns about its own axis */
  radialDrive: THREE.Group;
  bleedCap: THREE.Mesh;
  hpLever: THREE.Mesh;
  fcuLever: THREE.Mesh;
  tankFuel: THREE.Mesh;
  /** flashes at the tips of the two igniter plugs */
  sparks: THREE.Sprite[];
  thrust: ReturnType<typeof makeForceArrow>;
}

function sparkTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.2, 'rgba(215,225,255,0.9)');
  grad.addColorStop(0.5, 'rgba(150,160,255,0.25)');
  grad.addColorStop(1, 'rgba(120,120,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Build the whole engine. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: TurbojetSim): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'turbojet';
  const kit = new RigKit<TurbojetSim>(ctx, materials, sim, root, PART_TEXT, temps.ambient);
  const { M, mesh, part, tag, liveTemp } = kit;
  const pct = (x: number) => `${(x * 100).toFixed(0)} %`;

  // ───────────────────────────── intake ─────────────────────────────
  await ctx.progress('Spinning the intake casing');
  const intakeMat = M('machinedAluminium', 'casing', temps.inlet, { roughness: 0.42 });
  part(mesh(m.intakeGeometry(), intakeMat), 'intake', 'intake', { live: (u) => `${formatValue(sim.cycle.W2, 'massFlow', u, 1)} of air` });
  part(mesh(m.noseGeometry(), M('machinedAluminium', 'casing', temps.inlet, { color: 0xc3c6ca, roughness: 0.3 })), 'nose');
  part(mesh(m.bladeRow(m.FRONT_STRUTS), M('castAluminium', 'casing', temps.inlet)), 'frontStruts');
  part(mesh(m.bladeRow(m.IGV), M('steel', 'casing', temps.inlet, { roughness: 0.38 })), 'igv');

  // ───────────────────────────── rotor ─────────────────────────────
  await ctx.progress('Blading the compressor');
  const rotor = new THREE.Group();
  root.add(rotor);
  const drumMat = M('steel', 'internal', temps.drum, { color: 0x9da2a9, roughness: 0.36 });
  part(mesh(m.drumGeometry(), drumMat, rotor), 'drum', 'drum', { live: (u) => `${formatValue(sim.outputs.rpm, 'rpm', u)} (${pct(sim.n)})` });
  const rotorGeos: THREE.BufferGeometry[] = [];
  const statorGeos: THREE.BufferGeometry[] = [];
  for (let k = 0; k < m.COMP.stages; k++) {
    rotorGeos.push(m.bladeRow(m.rotorRow(k)));
    statorGeos.push(m.bladeRow(m.statorRow(k)));
  }
  part(mesh(merge(rotorGeos), M('machinedAluminium', 'internal', temps.drum, { color: 0xc4c8cd, roughness: 0.3 }), rotor), 'rotorBlades', 'rotorBlades', {
    live: () => `Pressure ratio ${sim.cycle.PR.toFixed(2)}`,
  });
  part(mesh(merge(statorGeos), M('steel', 'casing', temps.stators, { color: 0x8f959d, roughness: 0.4 })), 'statorVanes');
  part(mesh(m.shaftGeometry(), M('steel', 'internal', temps.shaft, { roughness: 0.34 }), rotor), 'shaft');

  await ctx.progress('Fitting the turbine');
  part(mesh(m.turbineDiscGeometry(), M('stainless', 'internal', temps.disc, { color: 0x8d8a85, roughness: 0.4 }, true), rotor), 'turbineDisc', 'turbineDisc', { live: liveTemp('Disc', temps.disc) });
  part(mesh(m.bladeRow(m.TURBINE_BLADES), M('stainless', 'internal', temps.blades, { color: 0x9a938a, roughness: 0.36 }, true), rotor), 'turbineBlades', 'turbineBlades', {
    live: (u) => `${formatValue(temps.blades(sim), 'temperature', u)}${sim.turbineDamage > 0.02 ? `, ${pct(sim.turbineDamage)} of their life burned away` : ''}`,
  });
  part(mesh(m.bevelGearGeometry(), M('darkSteel', 'internal', temps.gearbox), rotor), 'radialDrive');

  // bearings: the inner race and the rolling elements turn, the outer race sits in its housing
  const raceMat = M('steel', 'internal', temps.oil, { roughness: 0.22 });
  const hotRaceMat = M('steel', 'internal', temps.hotBearing, { roughness: 0.22 });
  for (const key of ['front', 'centre', 'rear'] as const) {
    const b = m.bearingGeometry(m.BEARING_SPECS[key]);
    const mat = key === 'front' ? raceMat : hotRaceMat;
    const id = `${key}Bearing`;
    part(mesh(b.inner, mat, rotor), id);
    part(mesh(b.elements, mat, rotor), id);
    part(mesh(b.outer, mat), id);
  }

  // ───────────────────────────── casings ─────────────────────────────
  await ctx.progress('Closing the compressor casing');
  part(mesh(m.compressorCasingGeometry(), M('castAluminium', 'casing', temps.compressorCasing, { color: 0xa2a6ab })), 'compressorCasing', 'compressorCasing', {
    live: (u) => `Delivery ${formatValue(sim.cycle.P3, 'pressure', u)} at ${formatValue(sim.cycle.T3 - K, 'temperature', u)}`,
  });
  const bleed = m.bleedValveGeometry();
  const bleedMat = M('machinedAluminium', 'casing', temps.compressorCasing, { roughness: 0.4 });
  part(mesh(bleed.body, bleedMat), 'bleedValve', 'bleedValve', { live: () => (sim.bleedOpen ? 'Open' : 'Closed') });
  part(mesh(bleed.actuator, M('paintBlack', 'casing', temps.compressorCasing)), 'bleedValve');
  const bleedCap = mesh(bleed.cap, M('steel', 'internal', temps.compressorCasing, { roughness: 0.3 }));
  bleedCap.position.set(0, m.BLEED.y1, m.BLEED.z);
  part(bleedCap, 'bleedValve');

  await ctx.progress('Building the combustion chamber');
  const mainMat = M('stainless', 'casing', temps.casing, { color: 0x9c9a95, roughness: 0.44 });
  part(mesh(m.mainCasingGeometry(), mainMat), 'mainCasing', 'mainCasing', { live: liveTemp('Casing', temps.casing) });
  part(mesh(m.bladeRow(m.DIFFUSER_STRUTS), M('stainless', 'casing', temps.casing)), 'diffuser');
  part(mesh(m.innerCasingGeometry(), M('stainless', 'casing', temps.casing, { color: 0x8f8d88, roughness: 0.48 })), 'innerCasing');
  part(mesh(m.trunnionGeometry(), M('steel', 'casing', temps.casing, { roughness: 0.4 })), 'trunnions');
  await ctx.progress('Drilling the flame tube');
  part(mesh(m.flameTubeGeometry(), M('stainless', 'casing', temps.liner, { color: 0x8a847b, roughness: 0.5, cut: 0xe2a13a }, true)), 'flameTube', 'flameTube', { live: liveTemp('Metal', temps.liner) });
  const burners = m.burnersGeometry();
  part(mesh(burners.arms, M('steel', 'casing', temps.burners, { roughness: 0.4 })), 'burners');
  part(mesh(burners.nozzles, M('brass', 'internal', temps.burners, { roughness: 0.36 })), 'burners');
  part(mesh(m.manifoldGeometry(), M('steel', 'casing', temps.ambient, { color: 0xb1b5ba, roughness: 0.34 })), 'manifold');
  const ign = m.igniterGeometry();
  part(mesh(ign.body, M('steel', 'internal', temps.casing, { roughness: 0.34 })), 'igniters');
  part(mesh(ign.insulator, M('ceramic', 'internal', temps.casing)), 'igniters');
  part(mesh(m.ignitionUnitGeometry(), M('paintBlack', 'casing', temps.ambient, { color: 0x23262b })), 'ignitionUnit');
  const leads = m.igniterLeadPaths();
  part(mesh(merge(leads.map((p) => m.pipe(p, 0.005))), M('paintBlue', 'casing', temps.ambient, { color: 0x2c4f86, roughness: 0.6, cut: 0x2c4f86 })), 'ignitionLeads');

  await ctx.progress('Fitting the nozzle guide vanes');
  part(mesh(m.bladeRow(m.NGV), M('stainless', 'casing', temps.ngv, { color: 0x938c83, roughness: 0.4 }, true)), 'ngv', 'ngv', { live: liveTemp('Gas', (s) => s.cycle.T4 - K) });

  // ───────────────────────────── exhaust ─────────────────────────────
  await ctx.progress('Rolling the jet pipe');
  part(mesh(m.exhaustCasingGeometry(), M('stainless', 'casing', temps.pipeSkin, { color: 0x8f8a82, roughness: 0.46 }, true)), 'jetPipe', 'jetPipe', {
    live: (u) => `Jet ${formatValue(sim.cycle.V8, 'velocity', u)} at ${formatValue(sim.cycle.T8 - K, 'temperature', u)}`,
  });
  part(mesh(m.exhaustConeGeometry(), M('stainless', 'casing', temps.cone, { color: 0x8a857d, roughness: 0.46 }, true)), 'exhaustCone');
  part(mesh(m.bladeRow(m.EXHAUST_STRUTS), M('stainless', 'casing', temps.pipe, { color: 0x8a857d }, true)), 'exhaustStruts');
  const egt = m.egtProbesGeometry();
  const probeMat = M('steel', 'internal', temps.probes, { roughness: 0.32 });
  part(mesh(egt.probes, probeMat), 'egtProbes', 'egtProbes', { live: liveTemp('EGT', temps.probes) });
  part(mesh(egt.harness, M('copper', 'casing', temps.pipe, { roughness: 0.5 })), 'egtProbes');

  // ───────────────────────────── accessories ─────────────────────────────
  await ctx.progress('Hanging the accessories');
  part(mesh(m.gearboxGeometry(), M('castAluminium', 'casing', temps.gearbox, { color: 0x92969b })), 'gearbox');
  const radialDrive = new THREE.Group();
  radialDrive.position.set(0, 0, m.DRIVE.z);
  root.add(radialDrive);
  part(mesh(m.driveShaftGeometry().translate(0, 0, -m.DRIVE.z), M('darkSteel', 'internal', temps.gearbox), radialDrive), 'radialDrive');
  const starter = m.starterGeometry();
  part(mesh(starter.body, M('paintBlack', 'casing', temps.ambient, { color: 0x202327 })), 'starter', 'starter', {
    live: (u) => (sim.starterOn ? `Motoring: ${formatValue(Math.abs(sim.battAmps), 'current', u)}` : sim.outputs.amps > 1 ? 'Generating' : 'At rest'),
  });
  part(mesh(starter.band, M('steel', 'casing')), 'starter');
  part(mesh(starter.terminal, M('brass', 'casing')), 'starter');
  part(mesh(m.fuelPumpGeometry(), M('machinedAluminium', 'casing', temps.ambient, { roughness: 0.44 })), 'fuelPump', 'fuelPump', { live: (u) => formatValue(sim.fuelPressure, 'pressure', u) });
  part(mesh(m.fcuGeometry(), M('castAluminium', 'casing', temps.ambient, { color: 0xa9adb2, roughness: 0.52 })), 'fcu', 'fcu', {
    live: (u) => `${formatValue(sim.fuelFlow, 'fuelMassFlow', u)}${LIMIT_TEXT[sim.fuelLimit] ? `, ${LIMIT_TEXT[sim.fuelLimit]}` : ''}`,
  });
  const fcuLever = mesh(m.fcuLeverGeometry(), M('steel', 'internal'));
  fcuLever.position.set(m.FCU_LEVER.x, m.FCU_LEVER.y, m.FCU_LEVER.z);
  part(fcuLever, 'fcuLever');
  const cock = m.hpCockGeometry();
  part(mesh(cock.body, M('brass', 'casing')), 'hpCock', 'hpCock', { live: () => (sim.inputs.hpCock > 0.5 ? 'Open' : 'Shut') });
  const hpLever = mesh(cock.lever, M('paintRed', 'internal'));
  hpLever.position.set(m.HP_COCK.x, m.HP_COCK.y + 0.027, m.HP_COCK.z);
  part(hpLever, 'hpCock');
  part(mesh(m.oilPumpGeometry(), M('machinedAluminium', 'casing', temps.oil, { roughness: 0.44 })), 'oilPump', 'oilPump', { live: (u) => formatValue(sim.oilPressure, 'pressure', u) });
  part(mesh(m.tachoGeometry(), M('paintBlack', 'casing')), 'tacho');
  const oilTank = m.oilTankGeometry();
  part(mesh(oilTank.tank, M('paintGrey', 'casing', temps.oil, { color: 0x77828c })), 'oilTank', 'oilTank', {
    live: (u) => `${formatValue(sim.oilQty, 'volume', u, 1)} at ${formatValue(sim.Toil - K, 'temperature', u)}`,
  });
  part(mesh(oilTank.cap, M('paintYellow', 'casing', temps.oil)), 'oilTank');
  part(mesh(oilTank.straps, M('steel', 'casing')), 'oilTank');
  part(mesh(m.oilCoolerGeometry(), M('machinedAluminium', 'casing', temps.oil, { roughness: 0.5 })), 'oilCooler');

  await ctx.progress('Plumbing the fuel and oil');
  const fuel = m.fuelPaths();
  const fuelLineMat = M('machinedAluminium', 'casing', temps.ambient, { roughness: 0.38 });
  // the long line from the tank belongs to the stand; the rest is engine plumbing
  part(mesh(m.pipe(fuel.tankToPump, 0.009), M('machinedAluminium', 'fixture', temps.ambient, { roughness: 0.38 })), 'fuelLine');
  part(mesh(merge([m.pipe(fuel.fcuToCooler), m.pipe(fuel.coolerToCock), m.pipe(fuel.cockToManifold)]), fuelLineMat), 'fuelLine');
  part(mesh(m.pipe(fuel.sense, 0.004), M('copper', 'casing')), 'senseLine');
  const oil = m.oilPaths();
  part(mesh(merge([oil.tankToPump, oil.toFront, oil.pumpToCooler, oil.toCentre, oil.toRear].map((p) => m.pipe(p, 0.0045))), M('copper', 'casing', temps.oil, { color: 0xc48a5a })), 'oilLine');
  part(mesh(merge([oil.scavengeFront, oil.scavengeRear, oil.toTank].map((p) => m.pipe(p, 0.005))), M('steel', 'casing', temps.oil, { color: 0xb6babf, roughness: 0.36 })), 'oilLine');

  // ───────────────────────────── test stand ─────────────────────────────
  await ctx.progress('Rolling in the test stand');
  const stand = m.standGeometry();
  part(mesh(stand.frame, M('standSteel', 'fixture')), 'stand');
  part(mesh(stand.blocks, M('paintYellow', 'fixture', temps.ambient, { color: 0xc9981a })), 'trunnions');
  part(mesh(stand.links, M('steel', 'fixture')), 'standLinks');
  const tank = m.tankGeometry();
  part(mesh(tank.shell, materials.custom({ color: 0xdfe7ea, metalness: 0, roughness: 0.25, opacity: 0.32, cut: 0x9fb3bb }, 'fixture'), root, false), 'tank', 'tank', {
    live: (u) => `${formatValue(Math.max(0, sim.tank), 'volume', u, 0)} of kerosene`,
  });
  part(mesh(tank.feet, M('standSteel', 'fixture')), 'tank');
  part(mesh(tank.cap, M('paintRed', 'fixture')), 'tank');
  part(mesh(tank.pump, M('paintBlue', 'fixture')), 'tankPump', 'tankPump', { live: () => (sim.inputs.lpPump > 0.5 && sim.busVolts > 10 && !sim.faults.lpPump ? 'Running' : 'Stopped') });
  const tankFuel = mesh(m.tankFuelGeometry(), materials.custom({ color: FLOW.fuel, metalness: 0, roughness: 0.1, opacity: 0.5, cut: FLOW.fuel }, 'fixture'), root, false);
  tankFuel.position.set(m.TANK.x, m.TANK_FUEL.floor, m.TANK.z);
  part(tankFuel, 'fuel');
  const battery = m.batteryGeometry();
  part(mesh(battery.case, M('plastic', 'fixture', temps.ambient, { color: 0x1b2430 })), 'battery', 'battery', {
    live: (u) => `${formatValue(sim.soc, 'percent', u)} charged, ${formatValue(sim.busVolts, 'voltage', u, 1)}`,
  });
  part(mesh(battery.posts, M('brass', 'fixture')), 'battery');
  part(mesh(battery.cart, M('standSteel', 'fixture')), 'battery');
  part(mesh(m.pipe(m.starterCablePath(), 0.008), M('paintRed', 'fixture', temps.ambient, { color: 0x8f1d18, roughness: 0.6, cut: 0x8f1d18 })), 'starterCable');

  // ───────────────────────────── effects ─────────────────────────────
  const sparkTex = sparkTexture();
  const sparks = m.IGNITER.angles.map((a) => {
    const mat = new THREE.SpriteMaterial({ map: sparkTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, opacity: 0, toneMapped: false });
    const s = new THREE.Sprite(mat);
    s.position.copy(m.polar(m.IGNITER.rTip - 0.004, a, m.IGNITER.z));
    s.scale.setScalar(0.06);
    s.renderOrder = 5;
    s.visible = false;
    root.add(s);
    return s;
  });

  const thrust = makeForceArrow();
  thrust.group.position.set(0, 0, m.INTAKE.noseZ + 0.03);
  root.add(thrust.group);

  // name tags for the main parts
  tag(v3(0, 0.36, 0.84), 'intake');
  tag(v3(0, 0.3, 0.44), 'compressorCasing', 'compressorCasing', 'Compressor');
  tag(v3(0, 0.37, m.BLEED.z - 0.06), 'bleedValve');
  tag(v3(0, 0.33, -0.06), 'mainCasing', 'mainCasing', 'Combustion chamber');
  tag(v3(0, 0.25, -0.2), 'flameTube');
  tag(v3(0, 0.3, m.TURBINE.rotorZ), 'turbineBlades', 'turbineBlades', 'Turbine');
  tag(v3(0, 0.27, -0.85), 'jetPipe');
  tag(v3(0, -0.05, -0.72), 'exhaustCone');
  tag(v3(0, 0.37, m.IGNITION_UNIT.z), 'ignitionUnit', 'ignitionUnit', 'Ignition unit');
  tag(v3(0, 0.06, 0.4), 'drum');
  tag(v3(0, 0.07, -0.2), 'shaft');
  tag(v3(0, m.GEARBOX.y - 0.09, 0.74), 'gearbox');
  tag(v3(m.STARTER.x - 0.07, m.STARTER.y + 0.02, 0.55), 'starter');
  tag(v3(m.FCU.x + 0.08, m.FCU.y - 0.07, 0.53), 'fcu');
  tag(v3(m.HP_COCK.x + 0.05, m.HP_COCK.y - 0.04, m.HP_COCK.z), 'hpCock');
  tag(v3(m.OIL_TANK.x - 0.07, m.OIL_TANK.y + 0.12, 0.34), 'oilTank');
  tag(v3(m.TANK.x, m.TANK.y0 + m.TANK.h + 0.12, m.TANK.z), 'tank');
  tag(v3(m.BATTERY.x, m.BATTERY.y0 + m.BATTERY.h + 0.12, m.BATTERY.z), 'battery');

  return { root, kit, rotor, radialDrive, bleedCap, hpLever, fcuLever, tankFuel, sparks, thrust };
}

/** What is holding the fuel flow where it is, in the words of the fuel control unit. */
const LIMIT_TEXT: Record<string, string> = {
  gov: 'governing',
  acc: 'held back by the acceleration control',
  dec: 'on the deceleration stop',
  direct: 'direct, no safeguards',
  starved: 'short of fuel',
  off: '',
};
