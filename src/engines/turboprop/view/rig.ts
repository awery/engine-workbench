import * as THREE from 'three';
import { merge, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import type { BenchContext, UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { polar } from '../../shared/blading';
import { FLOW, RigKit, makeForceArrow } from '../../shared/rigkit';
import * as core from '../model/core';
import * as front from '../model/front';
import * as lay from '../model/layout';
import * as rear from '../model/rear';
import { PART_TEXT } from '../partsInfo';
import type { TurbopropSim } from '../sim';
import { NP_MAX } from '../spec';

type TempFn = (s: TurbopropSim) => number;

const K = 273.15;
/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: (s: TurbopropSim) => s.amb.T - K,
  inlet: (s: TurbopropSim) => s.T2 - K,
  compressor: (s: TurbopropSim) => s.Tcompressor - K,
  impeller: (s: TurbopropSim) => 0.3 * s.Tcompressor + 0.7 * s.Tcase - K,
  caseRear: (s: TurbopropSim) => 0.5 * (s.Tcompressor + s.Tcase) - K,
  casing: (s: TurbopropSim) => s.Tcase - K,
  liner: (s: TurbopropSim) => s.Tliner - K,
  nozzles: (s: TurbopropSim) => 0.75 * s.Tcase + 0.25 * s.Tliner - K,
  ctVanes: (s: TurbopropSim) => s.Tblade + 0.06 * (s.Tblade - s.amb.T) - K,
  ctBlades: (s: TurbopropSim) => s.Tblade - K,
  ctDisc: (s: TurbopropSim) => s.Tdisc - K,
  ptBlades: (s: TurbopropSim) => s.Tpt - K,
  ptDisc: (s: TurbopropSim) => s.Toil + 0.6 * (s.Tpt - s.Toil) - K,
  shroud: (s: TurbopropSim) => 0.5 * (s.Tblade + s.Tpt) - K,
  probes: (s: TurbopropSim) => s.Titt - K,
  exhaust: (s: TurbopropSim) => s.Texhaust - K,
  /** the outside of the stacks, which the air round them keeps a little cooler than the gas side */
  stackSkin: (s: TurbopropSim) => s.amb.T + 0.9 * (s.Texhaust - s.amb.T) - K,
  oil: (s: TurbopropSim) => s.Toil - K,
  gearbox: (s: TurbopropSim) => s.amb.T + 0.85 * (s.Toil - s.amb.T) - K,
  hotBearing: (s: TurbopropSim) => s.Toil + 0.15 * (s.Tdisc - s.Toil) - K,
  ptShaft: (s: TurbopropSim) => s.Toil + 0.25 * (s.Tpt - s.Toil) - K,
} satisfies Record<string, TempFn>;

export interface Rig {
  root: THREE.Group;
  kit: RigKit<TurbopropSim>;
  /** everything on the gas generator shaft */
  ggRotor: THREE.Group;
  /** the power turbine and its shaft */
  ptRotor: THREE.Group;
  /** gears of the reduction gearbox, each turning about its own centre */
  sun1: THREE.Object3D;
  planets1: THREE.Object3D[];
  carrier1: THREE.Object3D;
  sun2: THREE.Object3D;
  planets2: THREE.Object3D[];
  /** the propeller shaft, hub, spinner and blades */
  propRotor: THREE.Group;
  blades: THREE.Group[];
  servoPiston: THREE.Object3D;
  servoSpring: THREE.Object3D;
  betaRing: THREE.Object3D;
  propDisc: THREE.Mesh;
  bleedCap: THREE.Object3D;
  fcuArm: THREE.Object3D;
  cutoffArm: THREE.Object3D;
  governorLever: THREE.Object3D;
  tankFuel: THREE.Mesh;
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

/** The blur of the turning blades: faint near the hub, brightest toward the tips. */
function discTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.16, 'rgba(255,255,255,0.3)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.75)');
  grad.addColorStop(0.93, 'rgba(255,255,255,0.95)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** What is holding the fuel flow where it is, in the words of the fuel control unit. */
const LIMIT_TEXT: Record<string, string> = {
  ng: 'governing the gas generator speed',
  np: 'cut back by the power turbine governor',
  acc: 'held back by the acceleration schedule',
  dec: 'on the deceleration schedule',
  min: 'on the minimum flow stop',
  starved: 'short of fuel',
  off: 'cut off',
};

const PITCH_TEXT: Record<string, string> = {
  governor: 'governing',
  beta: 'beta: blade angle from the power lever',
  feather: 'feathering',
  overspeed: 'overspeed governor dumping oil',
  spring: 'no oil pressure: the spring drives it toward feather',
  stop: 'on the flight idle stop, too little power to govern',
};

/** Build the whole engine. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: TurbopropSim): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'turboprop';
  const kit = new RigKit<TurbopropSim>(ctx, materials, sim, root, PART_TEXT, temps.ambient);
  const { M, mesh, part, tag, liveTemp } = kit;
  const pct = (x: number) => `${(x * 100).toFixed(1)} %`;

  // ───────────────────────────── intake ─────────────────────────────
  await ctx.progress('Casting the inlet case');
  part(mesh(core.inletCaseGeometry(), M('castAluminium', 'casing', temps.inlet, { color: 0x9a9fa5 })), 'inletCase', 'inletCase', { live: (u) => `${formatValue(sim.cycle.W2, 'massFlow', u, 2)} of air` });
  const screen = core.screenGeometry();
  part(mesh(screen.mesh, materials.custom({ color: 0x9aa3ab, metalness: 0.6, roughness: 0.5, opacity: 0.35, cut: 0x9aa3ab }, 'casing'), root, false), 'screen');
  part(mesh(screen.frame, M('steel', 'casing', temps.inlet, { roughness: 0.42 })), 'screen');

  // ───────────────────────────── gas generator rotor ─────────────────────────────
  await ctx.progress('Blading the compressor');
  const ggRotor = new THREE.Group();
  root.add(ggRotor);
  const bladeMat = M('machinedAluminium', 'internal', temps.compressor, { color: 0xc4c8cd, roughness: 0.3 });
  part(mesh(core.axialDrumGeometry(), M('steel', 'internal', temps.compressor, { color: 0x9da2a9, roughness: 0.36 }), ggRotor), 'axialBlades', 'axialBlades', {
    live: (u) => `${formatValue(sim.outputs.ngRpm ?? 0, 'rpm', u)} (${pct(sim.n)} Ng)`,
  });
  part(mesh(merge([0, 1, 2].map((k) => core.bladeRow(core.axRotorRow(k)))), bladeMat, ggRotor), 'axialBlades');
  part(mesh(merge([0, 1, 2].map((k) => core.bladeRow(core.axStatorRow(k)))), M('steel', 'casing', temps.compressor, { color: 0x8f959d, roughness: 0.4 })), 'axialStators');
  await ctx.progress('Machining the impeller');
  const impMat = M('machinedAluminium', 'internal', temps.impeller, { color: 0xb9bcc0, roughness: 0.26 });
  part(mesh(core.impellerDiscGeometry(), impMat, ggRotor), 'impeller', 'impeller', { live: () => `Pressure ratio ${sim.cycle.PR.toFixed(2)}` });
  part(mesh(core.impellerVanesGeometry(), impMat, ggRotor), 'impeller');
  part(mesh(core.ggShaftGeometry(), M('steel', 'internal', temps.compressor, { roughness: 0.34 }), ggRotor), 'ggShaft');
  part(mesh(core.ctDiscGeometry(), M('stainless', 'internal', temps.ctDisc, { color: 0x8d8a85, roughness: 0.4 }, true), ggRotor), 'ctRotor', 'ctRotor', { live: liveTemp('Disc', temps.ctDisc) });
  part(mesh(core.bladeRow(core.CT_BLADES), M('stainless', 'internal', temps.ctBlades, { color: 0x9a938a, roughness: 0.36 }, true), ggRotor), 'ctRotor', 'ctRotor', {
    live: (u) => `Blades ${formatValue(temps.ctBlades(sim), 'temperature', u)}${sim.turbineDamage > 0.02 ? `, ${(sim.turbineDamage * 100).toFixed(0)} % of their life burned away` : ''}`,
  });

  // ───────────────────────────── power turbine ─────────────────────────────
  await ctx.progress('Fitting the turbines');
  const ptRotor = new THREE.Group();
  root.add(ptRotor);
  part(mesh(core.ptDiscGeometry(), M('stainless', 'internal', temps.ptDisc, { color: 0x8f8b86, roughness: 0.4 }), ptRotor), 'ptRotor', 'ptRotor', {
    live: (u) => `${formatValue(sim.npt * 30000, 'rpm', u)} (${pct(sim.npt)} Np)`,
  });
  part(mesh(core.bladeRow(core.PT_BLADES), M('stainless', 'internal', temps.ptBlades, { color: 0x9b958d, roughness: 0.36 }, true), ptRotor), 'ptRotor');
  part(mesh(core.ptShaftGeometry(), M('steel', 'internal', temps.ptShaft, { roughness: 0.34 }), ptRotor), 'ptShaft');

  // bearings: the inner race and the rolling elements turn, the outer race sits in its housing
  const coolRace = M('steel', 'internal', temps.oil, { roughness: 0.22 });
  const hotRace = M('steel', 'internal', temps.hotBearing, { roughness: 0.22 });
  for (const key of ['no1', 'no2', 'no3', 'no4'] as const) {
    const b = core.bearingGeometry(core.BEARING_SPECS[key]);
    const mat = key === 'no1' || key === 'no4' ? coolRace : hotRace;
    const id = `${key}Bearing`;
    const turns = key === 'no1' || key === 'no2' ? ggRotor : ptRotor;
    part(mesh(b.inner, mat, turns), id);
    part(mesh(b.elements, mat, turns), id);
    part(mesh(b.outer, mat), id);
  }
  part(mesh(core.bearingHousingsGeometry(), M('steel', 'casing', temps.gearbox, { color: 0x8f949a, roughness: 0.42 })), 'ggCase');

  // ───────────────────────────── casings ─────────────────────────────
  await ctx.progress('Closing the compressor case');
  part(mesh(core.compressorCaseGeometry(), M('castAluminium', 'casing', temps.compressor, { color: 0xa2a6ab })), 'compressorCase', 'compressorCase', {
    live: (u) => `Delivery ${formatValue(sim.cycle.P3, 'pressure', u)} at ${formatValue(sim.cycle.T3 - K, 'temperature', u)}`,
  });
  part(mesh(core.diffuserVanesGeometry(), M('steel', 'casing', temps.caseRear, { color: 0x92979c })), 'diffuser');
  part(mesh(core.diffuserCoverGeometry(), M('steel', 'casing', temps.caseRear, { color: 0x8c9196, roughness: 0.45 })), 'diffuser');
  part(mesh(core.ggCaseGeometry(), M('stainless', 'casing', temps.casing, { color: 0x9c9a95, roughness: 0.44 })), 'ggCase', 'ggCase', { live: liveTemp('Case', temps.casing) });
  const bleed = rear.bleedValveGeometry();
  part(mesh(bleed.body, M('machinedAluminium', 'casing', temps.casing, { roughness: 0.4 })), 'bleedValve', 'bleedValve', { live: () => (sim.bleedOpen ? 'Open' : 'Closed') });
  const bleedCap = mesh(bleed.cap, M('steel', 'internal', temps.casing, { roughness: 0.3 }));
  bleedCap.position.copy(polar(rear.BLEED.r1, rear.BLEED.angle, rear.BLEED.z));
  bleedCap.rotation.z = rear.BLEED.angle - Math.PI / 2;
  part(bleedCap, 'bleedValve');

  await ctx.progress('Rolling the flame tube');
  part(mesh(core.flameTubeGeometry(), M('stainless', 'casing', temps.liner, { color: 0x8a847b, roughness: 0.5, cut: 0xe2a13a }, true)), 'flameTube', 'flameTube', { live: liveTemp('Metal', temps.liner) });
  const nozzles = core.fuelNozzlesGeometry();
  part(mesh(nozzles.stems, M('steel', 'casing', temps.nozzles, { roughness: 0.4 })), 'fuelNozzles');
  part(mesh(nozzles.tips, M('brass', 'internal', temps.nozzles, { roughness: 0.36 })), 'fuelNozzles');
  part(mesh(nozzles.manifold, M('steel', 'casing', temps.ambient, { color: 0xb1b5ba, roughness: 0.34 })), 'manifold');
  const ign = core.igniterGeometry();
  part(mesh(ign.body, M('steel', 'internal', temps.casing, { roughness: 0.34 })), 'igniters');
  part(mesh(ign.insulator, M('ceramic', 'internal', temps.casing)), 'igniters');
  part(mesh(rear.exciterGeometry(), M('paintBlack', 'casing', temps.ambient, { color: 0x23262b })), 'exciter');
  part(mesh(merge(rear.igniterLeadPaths().map((p) => rear.pipe(p, 0.005))), M('paintBlue', 'casing', temps.ambient, { color: 0x2c4f86, roughness: 0.6, cut: 0x2c4f86 })), 'ignitionLeads');

  part(mesh(core.bladeRow(core.CT_NGV), M('stainless', 'casing', temps.ctVanes, { color: 0x938c83, roughness: 0.4 }, true)), 'ctVanes', 'ctVanes', { live: liveTemp('Gas', (s) => s.cycle.T4 - K) });
  part(mesh(core.bladeRow(core.PT_NGV), M('stainless', 'casing', temps.ptBlades, { color: 0x968f86, roughness: 0.4 }, true)), 'ptVanes', 'ptVanes', { live: liveTemp('Gas', (s) => s.cycle.T45 - K) });
  part(mesh(core.turbineShroudGeometry(), M('stainless', 'casing', temps.shroud, { color: 0x8e8981, roughness: 0.46 }, true)), 'turbineShroud');
  const itt = core.ittProbesGeometry();
  part(mesh(itt.probes, M('steel', 'internal', temps.probes, { roughness: 0.32 })), 'ittProbes', 'ittProbes', { live: liveTemp('ITT', temps.probes) });
  part(mesh(itt.harness, M('copper', 'casing', temps.casing, { roughness: 0.5 })), 'ittProbes');

  // ───────────────────────────── exhaust ─────────────────────────────
  await ctx.progress('Welding the exhaust stacks');
  const exhaustMat = M('stainless', 'casing', temps.exhaust, { color: 0x8f8a82, roughness: 0.46 }, true);
  part(mesh(core.exhaustDuctGeometry(), exhaustMat), 'exhaustDuct', 'exhaustDuct', { live: liveTemp('Gas', (s) => s.cycle.T5 - K) });
  const stackMat = M('stainless', 'casing', temps.stackSkin, { color: 0x8a857d, roughness: 0.5 }, true);
  for (const side of [1, -1] as const) {
    part(mesh(core.stackGeometry(side), stackMat), 'stacks', 'stacks', {
      live: (u) => `${formatValue(sim.cycle.V8, 'velocity', u)} at ${formatValue(sim.cycle.T8 - K, 'temperature', u)}`,
    });
  }
  part(mesh(core.bladeRow(core.EXHAUST_STRUTS), exhaustMat), 'exhaustStruts');
  part(mesh(core.rgbAdapterGeometry(), M('castAluminium', 'casing', temps.gearbox, { color: 0x9a9ea3 })), 'rgbCase');

  // ───────────────────────────── reduction gearbox ─────────────────────────────
  await ctx.progress('Assembling the reduction gearbox');
  part(mesh(front.rgbCaseGeometry(), M('castAluminium', 'casing', temps.gearbox, { color: 0x9a9ea3 })), 'rgbCase', 'rgbCase', {
    live: (u) => `Oil ${formatValue(sim.Toil - K, 'temperature', u)}${sim.gearDamage > 0.05 ? `, gear teeth worn ${(sim.gearDamage * 100).toFixed(0)} %` : ''}`,
  });
  const gt = front.gearTrainGeometry();
  const gearMat = M('darkSteel', 'internal', temps.gearbox, { roughness: 0.34 });
  const ringMat = M('steel', 'internal', temps.gearbox, { color: 0x8e9399, roughness: 0.38 });
  const sun1 = part(mesh(gt.sun1, gearMat), 'sun1');
  part(mesh(gt.ring1, ringMat), 'ring1');
  // the planets of the second stage have an odd number of teeth: the ring is set half a tooth round so they mesh
  part(mesh(gt.ring2, ringMat), 'ring2').rotation.z = Math.PI / lay.GEARS.stage2.ring;
  const carrier1 = part(mesh(gt.carrier1, M('steel', 'internal', temps.gearbox, { roughness: 0.36 })), 'carrier1');
  const sun2 = part(mesh(gt.sun2, gearMat), 'sun2');
  const planets1: THREE.Object3D[] = [];
  const planets2: THREE.Object3D[] = [];
  for (let i = 0; i < lay.GEARS.stage1.planets; i++) planets1.push(part(mesh(gt.planet1, gearMat), 'planets1'));
  for (let i = 0; i < lay.GEARS.stage2.planets; i++) planets2.push(part(mesh(gt.planet2, gearMat), 'planets2'));
  for (const p of planets1) p.position.z = lay.RGB.stage1Z;
  for (const p of planets2) p.position.z = lay.RGB.stage2Z;
  const tq = front.torqueMeterGeometry();
  const torqueLive = (u: UnitSystem) => `${formatValue(sim.outputs.torque ?? 0, 'torque', u)} at the propeller`;
  part(mesh(tq.chamber, M('steel', 'internal', temps.gearbox, { color: 0xa0a5ab, roughness: 0.35 })), 'torqueMeter', 'torqueMeter', { live: torqueLive });
  part(mesh(tq.transmitter, M('paintBlack', 'casing', temps.gearbox, { color: 0x2a2d31 })), 'torqueMeter', 'torqueMeter', { live: torqueLive });
  part(mesh(front.chipDetectorGeometry(), M('brass', 'casing', temps.gearbox)), 'chipDetector', 'chipDetector', { live: () => (sim.outputs.chip > 0.5 ? 'Steel particles bridging the gap: CHIP light on' : 'Clean') });
  const gov = front.governorGeometry();
  part(mesh(gov.body, M('castAluminium', 'casing', temps.gearbox, { color: 0xa5a9ae })), 'governor', 'governor', {
    live: (u) => `Set to ${sim.outputs.npRef > 0 ? formatValue(sim.outputs.npRef, 'rpm', u) : 'feather'}; ${PITCH_TEXT[sim.pitchMode] ?? sim.pitchMode}`,
  });
  const governorLever = mesh(gov.lever, M('steel', 'internal'));
  governorLever.position.set(front.GOVERNOR_LEVER.x, front.GOVERNOR_LEVER.y, front.GOVERNOR_LEVER.z);
  part(governorLever, 'governorLever');
  part(mesh(front.overspeedGovernorGeometry(), M('castAluminium', 'casing', temps.gearbox, { color: 0x9ea2a7 })), 'overspeedGovernor');
  part(mesh(front.betaLinkageGeometry(), M('steel', 'casing', temps.gearbox, { roughness: 0.4 })), 'betaLinkage');

  // ───────────────────────────── propeller ─────────────────────────────
  // The propeller counts as a fixture: it stays whole in a cut unless the preset clears everything in front of its plane.
  await ctx.progress('Balancing the propeller');
  const propRotor = new THREE.Group();
  root.add(propRotor);
  part(mesh(gt.carrier2, M('steel', 'internal', temps.gearbox, { roughness: 0.34 }), propRotor), 'carrier2', 'carrier2', { live: (u) => formatValue(sim.np, 'rpm', u) });
  part(mesh(front.flangeBoltsGeometry(), M('darkSteel', 'fixture', temps.ambient), propRotor), 'hub');
  part(mesh(front.hubGeometry(), M('steel', 'fixture', temps.ambient, { color: 0x8d939a, roughness: 0.4 }), propRotor), 'hub', 'hub', { live: (u) => `${formatValue(sim.np, 'rpm', u)}, oil to the hub ${(sim.hubOil * 100).toFixed(0)} %` });
  const servo = front.servoGeometry();
  part(mesh(servo.cylinder, M('steel', 'fixture', temps.ambient, { color: 0x9aa0a6, roughness: 0.36 }), propRotor), 'servo');
  const servoPiston = part(mesh(servo.piston, M('machinedAluminium', 'fixture', temps.ambient, { roughness: 0.3 }), propRotor), 'servo');
  const servoSpring = part(mesh(servo.spring, M('steel', 'fixture', temps.ambient, { color: 0x6f757c, roughness: 0.4 }), propRotor), 'servo');
  part(mesh(front.spinnerGeometry(), M('paintBlack', 'fixture', temps.ambient, { color: 0x2b2d31, roughness: 0.38 }), propRotor), 'spinner');
  const betaRing = part(mesh(front.betaRingGeometry(), M('brass', 'fixture', temps.ambient, { roughness: 0.35 }), propRotor), 'betaRing');
  const bladeGeo = front.bladeGeometry(0.1, 0.93);
  const tipGeo = front.bladeGeometry(0.93, 1, 6);
  const bladeMatP = M('paintBlack', 'fixture', temps.ambient, { color: 0x24262a, roughness: 0.55 });
  const tipMat = M('paintYellow', 'fixture', temps.ambient, { color: 0xe7b416 });
  const blades: THREE.Group[] = [];
  for (let b = 0; b < front.BLADES; b++) {
    const arm = new THREE.Group();
    arm.position.z = lay.PROP.bladeZ;
    arm.rotation.z = (b / front.BLADES) * lay.TAU;
    propRotor.add(arm);
    const blade = new THREE.Group();
    arm.add(blade);
    mesh(bladeGeo, bladeMatP, blade);
    mesh(tipGeo, tipMat, blade);
    part(blade, 'blade', 'blade', { live: (u) => `Blade angle ${formatValue(sim.pitch, 'angle', u, 1)}, angle of attack ${formatValue(sim.prop.alpha, 'angle', u, 1)}` });
    blades.push(blade);
  }
  const propDisc = new THREE.Mesh(
    new THREE.CircleGeometry(front.PROP_RADIUS, 96),
    new THREE.MeshBasicMaterial({ map: discTexture(), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, color: 0xdfe6ee }),
  );
  propDisc.position.z = lay.PROP.bladeZ;
  propDisc.renderOrder = 3;
  ctx.cutaway.register(propDisc.material, 'fixture');
  root.add(propDisc);

  // ───────────────────────────── accessories ─────────────────────────────
  await ctx.progress('Hanging the accessories');
  part(mesh(rear.agbGeometry(), M('castAluminium', 'casing', temps.gearbox, { color: 0x92969b })), 'agb');
  const st = rear.starterGeometry();
  part(mesh(st.body, M('paintBlack', 'casing', temps.ambient, { color: 0x202327 })), 'starter', 'starter', {
    live: (u) => (sim.starterOn ? `Motoring: ${formatValue(Math.abs(sim.battAmps), 'current', u)}` : (sim.outputs.amps ?? 0) > 1 ? `Generating: ${formatValue(sim.outputs.amps, 'current', u)} into the battery` : 'At rest'),
  });
  part(mesh(st.band, M('steel', 'casing')), 'starter');
  part(mesh(st.terminal, M('brass', 'casing')), 'starter');
  part(mesh(rear.fuelPumpGeometry(), M('machinedAluminium', 'casing', temps.gearbox, { roughness: 0.44 })), 'fuelPump', 'fuelPump', { live: (u) => formatValue(sim.fuelPressure, 'pressure', u) });
  part(mesh(rear.fcuGeometry(), M('castAluminium', 'casing', temps.ambient, { color: 0xa9adb2, roughness: 0.52 })), 'fcu', 'fcu', {
    live: (u) => `${formatValue(sim.fuelFlow, 'fuelMassFlow', u)}${LIMIT_TEXT[sim.fuelLimit] ? `, ${LIMIT_TEXT[sim.fuelLimit]}` : ''}`,
  });
  const fcuArm = mesh(rear.leverGeometry(rear.FCU_ARM.length), M('steel', 'internal'));
  fcuArm.position.set(rear.FCU_ARM.x, rear.FCU_ARM.y, rear.FCU_ARM.z);
  part(fcuArm, 'fcuLever');
  const cutoffArm = mesh(rear.leverGeometry(rear.CUTOFF_ARM.length), M('paintRed', 'internal'));
  cutoffArm.position.set(rear.CUTOFF_ARM.x, rear.CUTOFF_ARM.y, rear.CUTOFF_ARM.z);
  part(cutoffArm, 'cutoffArm');
  part(mesh(rear.tachoGeometry(), M('paintBlack', 'casing')), 'tacho');
  const filler = rear.oilFillerGeometry();
  part(mesh(filler.neck, M('castAluminium', 'casing', temps.oil)), 'oilTank', 'oilTank', {
    live: (u) => `${formatValue(sim.oilQty, 'volume', u, 1)} at ${formatValue(sim.Toil - K, 'temperature', u)}`,
  });
  part(mesh(filler.cap, M('paintYellow', 'casing', temps.oil)), 'oilTank');
  part(mesh(rear.oilFilterGeometry(), M('machinedAluminium', 'casing', temps.oil, { roughness: 0.4 })), 'oilFilter');
  const cooler = rear.oilCoolerGeometry();
  part(mesh(cooler.core, M('copper', 'casing', temps.oil, { color: 0xa87650, roughness: 0.55 })), 'oilCooler', 'oilCooler', { live: liveTemp('Oil', temps.oil) });
  part(mesh(cooler.tanks, M('machinedAluminium', 'casing', temps.oil)), 'oilCooler');
  part(mesh(cooler.brackets, M('steel', 'casing')), 'oilCooler');

  await ctx.progress('Plumbing the fuel and oil');
  const fuel = rear.fuelPaths();
  part(mesh(rear.pipe(fuel.tankToPump, 0.009), M('machinedAluminium', 'fixture', temps.ambient, { roughness: 0.38 })), 'fuelLine');
  part(mesh(rear.pipe(fuel.fcuToManifold, 0.006), M('machinedAluminium', 'casing', temps.ambient, { roughness: 0.38 })), 'fuelLine');
  part(mesh(rear.pipe(fuel.p3, 0.0035), M('copper', 'casing')), 'p3Line');
  part(mesh(rear.pipe(fuel.py, 0.0035), M('steel', 'casing', temps.ambient, { color: 0xb5b9be })), 'pyLine', 'pyLine', { live: () => (sim.faults.pyLeak ? 'Leaking at a union' : 'Tight') });
  const oil = rear.oilPaths();
  part(mesh(merge([oil.feedForward, oil.feedNo2, oil.toCooler].map((p) => rear.pipe(p, 0.0045))), M('copper', 'casing', temps.oil, { color: 0xc48a5a })), 'oilLine');
  part(mesh(merge([oil.fromCooler, oil.scavenge].map((p) => rear.pipe(p, 0.005))), M('steel', 'casing', temps.oil, { color: 0xb6babf, roughness: 0.36 })), 'oilLine');

  // ───────────────────────────── test stand ─────────────────────────────
  await ctx.progress('Rolling in the test stand');
  const mount = rear.mountGeometry();
  part(mesh(mount.ring, M('paintWhite', 'fixture', temps.ambient, { color: 0xb9bdc0 })), 'mount');
  part(mesh(mount.isolators, M('rubber', 'fixture')), 'mount');
  part(mesh(rear.standGeometry(), M('standSteel', 'fixture')), 'stand');
  const tank = rear.tankGeometry();
  part(mesh(tank.shell, materials.custom({ color: 0xdfe7ea, metalness: 0, roughness: 0.25, opacity: 0.32, cut: 0x9fb3bb }, 'fixture'), root, false), 'tank', 'tank', {
    live: (u) => `${formatValue(Math.max(0, sim.tank), 'volume', u, 0)} of fuel`,
  });
  part(mesh(tank.feet, M('standSteel', 'fixture')), 'tank');
  part(mesh(tank.cap, M('paintRed', 'fixture')), 'tank');
  part(mesh(tank.pump, M('paintBlue', 'fixture')), 'tankPump', 'tankPump', { live: () => (sim.inputs.boostPump > 0.5 && sim.busVolts > 10 ? 'Running' : 'Stopped') });
  const tankFuel = mesh(rear.tankFuelGeometry(), materials.custom({ color: FLOW.fuel, metalness: 0, roughness: 0.1, opacity: 0.5, cut: FLOW.fuel }, 'fixture'), root, false);
  tankFuel.position.set(rear.TANK.x, rear.TANK_FUEL.floor, rear.TANK.z);
  part(tankFuel, 'fuel');
  const battery = rear.batteryGeometry();
  part(mesh(battery.case, M('plastic', 'fixture', temps.ambient, { color: 0x1b2430 })), 'battery', 'battery', {
    live: (u) => `${formatValue(sim.soc, 'percent', u)} charged, ${formatValue(sim.busVolts, 'voltage', u, 1)}`,
  });
  part(mesh(battery.posts, M('brass', 'fixture')), 'battery');
  part(mesh(battery.cart, M('standSteel', 'fixture')), 'battery');
  part(mesh(rear.pipe(rear.starterCablePath(), 0.008), M('paintRed', 'fixture', temps.ambient, { color: 0x8f1d18, roughness: 0.6, cut: 0x8f1d18 })), 'starterCable');

  // ───────────────────────────── effects ─────────────────────────────
  const sparkTex = sparkTexture();
  const sparks = core.IGNITER.angles.map((a) => {
    const mat = new THREE.SpriteMaterial({ map: sparkTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, opacity: 0, toneMapped: false });
    const s = new THREE.Sprite(mat);
    s.position.set((core.IGNITER.rTip - 0.004) * Math.cos(a), (core.IGNITER.rTip - 0.004) * Math.sin(a), core.IGNITER.z);
    s.scale.setScalar(0.05);
    s.renderOrder = 5;
    s.visible = false;
    root.add(s);
    return s;
  });

  const thrust = makeForceArrow();
  thrust.group.position.set(0, 0, lay.PROP.spinnerTip + 0.04);
  root.add(thrust.group);

  // name tags for the main parts
  tag(v3(0, 0.3, -0.63), 'screen');
  tag(v3(0, 0.2, -0.44), 'compressorCase', 'compressorCase', 'Compressor');
  tag(v3(0, 0.33, -0.14), 'ggCase', 'ggCase', 'Combustion section');
  tag(v3(0, 0.3, 0.19), 'exhaustDuct');
  tag(v3(0.46, 0.08, 0.06), 'stacks');
  tag(v3(0, 0.33, 0.52), 'rgbCase');
  tag(v3(0, 0.37, front.GOVERNOR.z), 'governor');
  tag(v3(0, 0.25, -0.92), 'agb');
  tag(v3(rear.STARTER.x - 0.05, rear.STARTER.y + 0.11, -1.0), 'starter');
  tag(v3(rear.FCU.x + 0.1, rear.FCU.y - 0.08, -0.98), 'fcu');
  tag(v3(0, 0.07, -0.43), 'axialBlades', 'axialBlades', 'Compressor rotor');
  tag(v3(0, 0.2, -0.05), 'flameTube');
  tag(v3(0, 0.08, -0.05), 'ptRotor', 'ptRotor', 'Turbines');
  tag(v3(0, rear.OIL_COOLER.y - 0.1, 0.3), 'oilCooler');
  tag(v3(0, 0.95, lay.PROP.bladeZ), 'blade', 'blade', 'Propeller');
  tag(v3(rear.TANK.x, rear.TANK.y0 + rear.TANK.h + 0.12, rear.TANK.z), 'tank');
  tag(v3(rear.BATTERY.x, rear.BATTERY.y0 + rear.BATTERY.h + 0.12, rear.BATTERY.z), 'battery');

  return {
    root,
    kit,
    ggRotor,
    ptRotor,
    sun1,
    planets1,
    carrier1,
    sun2,
    planets2,
    propRotor,
    blades,
    servoPiston,
    servoSpring,
    betaRing,
    propDisc,
    bleedCap,
    fcuArm,
    cutoffArm,
    governorLever,
    tankFuel,
    sparks,
    thrust,
  };
}

export { NP_MAX };
