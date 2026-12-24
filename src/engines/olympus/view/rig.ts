import * as THREE from 'three';
import { merge, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import type { BenchContext, UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { figureGeometry } from '../../shared/figure';
import { RigKit, makeForceArrow } from '../../shared/rigkit';
import { BUCKET } from '../cycle';
import * as m from '../model';
import { PART_TEXT } from '../partsInfo';
import type { OlympusSim } from '../sim';

type TempFn = (s: OlympusSim) => number;

const K = 273.15;
/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: (s: OlympusSim) => s.amb.T - K,
  intake: (s: OlympusSim) => s.Tintake - K,
  inlet: (s: OlympusSim) => s.T2 - K,
  lpcFront: (s: OlympusSim) => 0.7 * s.Tintake + 0.3 * s.TlpcCase - K,
  lpcCase: (s: OlympusSim) => 0.3 * s.Tintake + 0.7 * s.TlpcCase - K,
  lpcRear: (s: OlympusSim) => s.TlpcCase - K,
  hpcCase: (s: OlympusSim) => 0.35 * s.TlpcCase + 0.65 * s.ThpcCase - K,
  hpDrum: (s: OlympusSim) => 0.6 * s.ThpcCase + 0.4 * s.Tdisc - K,
  combustorCase: (s: OlympusSim) => s.ThpcCase + 0.05 * (s.Tliner - s.ThpcCase) - K,
  liner: (s: OlympusSim) => s.Tliner - K,
  /** the vaporising tubes stand in the flame and are cooled by what flows through them */
  burners: (s: OlympusSim) => 0.3 * s.ThpcCase + 0.7 * s.Tliner - K,
  ngv: (s: OlympusSim) => s.Tblade + 0.08 * (s.Tblade - s.amb.T) - K,
  hptBlades: (s: OlympusSim) => s.Tblade - K,
  disc: (s: OlympusSim) => s.Tdisc - K,
  lpt: (s: OlympusSim) => 0.55 * s.Tblade + 0.45 * s.Tpipe - K,
  lptDisc: (s: OlympusSim) => 0.7 * s.Tdisc + 0.3 * s.Tpipe - K,
  turbineCase: (s: OlympusSim) => 0.3 * s.ThpcCase + 0.7 * s.Tpipe - K,
  lpShaft: (s: OlympusSim) => 0.5 * (s.Toil + 0.5 * (s.Tdisc + s.ThpcCase)) - K,
  jetPipe: (s: OlympusSim) => s.Tpipe - K,
  /** metal standing in the exhaust just ahead of the reheat flame */
  reheat: (s: OlympusSim) => s.Tpipe + 0.35 * s.reheatGlow * 500 - K,
  petals: (s: OlympusSim) => s.Tnozzle - K,
  jacks: (s: OlympusSim) => 0.5 * (s.Tnozzle + s.Tsecondary) - K,
  secondary: (s: OlympusSim) => s.Tsecondary - K,
  probes: (s: OlympusSim) => s.Tegt - K,
  oil: (s: OlympusSim) => s.Toil - K,
  gearbox: (s: OlympusSim) => s.amb.T + 0.7 * (s.Toil - s.amb.T) - K,
  hotBearing: (s: OlympusSim) => s.Toil + 0.12 * (s.Tdisc - s.Toil) - K,
  startAir: (s: OlympusSim) => s.amb.T + (s.airPressure > 2e4 ? 110 : 0) - K,
  bleedAir: (s: OlympusSim) => (s.bleedFlow > 0.02 ? s.amb.T + 0.8 * (s.cycle.T3 - s.amb.T) : s.amb.T) - K,
} satisfies Record<string, TempFn>;

/** A rod drawn one metre long along +Z, that is stretched between two points every frame. */
export interface Link {
  mesh: THREE.Object3D;
  from: THREE.Vector3;
}
const unitZ = v3(0, 0, 1);
const span = v3();
/** Lay a unit-length rod from its fixed end to `to`, both in the frame of its parent. */
export function stretch(l: Link, to: THREE.Vector3): void {
  span.copy(to).sub(l.from);
  const len = span.length();
  l.mesh.position.copy(l.from);
  l.mesh.quaternion.setFromUnitVectors(unitZ, span.divideScalar(len));
  l.mesh.scale.set(1, 1, len);
}

export interface Rig {
  root: THREE.Group;
  /** the engine itself, drawn at its scale */
  model: THREE.Group;
  kit: RigKit<OlympusSim>;
  /** the low-pressure rotor and the high-pressure rotor: turn about the engine axis */
  lp: THREE.Group;
  hp: THREE.Group;
  /** the shaft down to the gearbox: turns about its own axis */
  radialDrive: THREE.Group;
  frontRamp: THREE.Group;
  rearRamp: THREE.Group;
  rampLinks: Link[];
  spillDoor: THREE.Group;
  vane: THREE.Group;
  /** the petals of the primary nozzle, each in a hinge group: local +Y points in toward the axis */
  petals: THREE.Group[];
  jackRods: THREE.Group;
  /** the upper and the lower bucket, and their screw jacks */
  buckets: THREE.Group[];
  bucketLinks: { link: Link; crank: THREE.Vector3 }[];
  /** flashes at the tips of the two igniter plugs and of the reheat igniter */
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

/** What is holding the fuel flow where it is, in the words of the engine control. */
export const LIMIT_TEXT: Record<string, string> = {
  n2: 'governing N2',
  idle: 'holding idle',
  n1: 'at the N1 limit',
  egt: 'at the temperature limit',
  acc: 'held back by the acceleration schedule',
  dec: 'on the deceleration limit',
  start: 'start schedule',
  debow: 'held for the shafts to straighten',
  starved: 'short of fuel',
  off: '',
};

/** Build the intake, the engine, its nozzles and the stand. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: OlympusSim): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'olympus';
  const model = new THREE.Group();
  model.scale.setScalar(m.SCALE);
  root.add(model);
  const kit = new RigKit<OlympusSim>(ctx, materials, sim, model, PART_TEXT, temps.ambient);
  const { M, mesh, part, tag, liveTemp } = kit;
  const pct = (x: number) => `${(x * 100).toFixed(0)} %`;
  const c = () => sim.cycle;
  const group = (parent: THREE.Object3D, pos: THREE.Vector3, turnZ = 0): THREE.Group => {
    const outer = new THREE.Group();
    outer.position.copy(pos);
    outer.rotation.z = turnZ;
    const inner = new THREE.Group();
    outer.add(inner);
    parent.add(outer);
    return inner;
  };

  // ───────────────────────────── intake ─────────────────────────────
  await ctx.progress('Riveting the intake');
  const skin = M('paintWhite', 'casing', temps.intake, { color: 0xd8dadb, roughness: 0.42 });
  const bare = M('machinedAluminium', 'casing', temps.intake, { color: 0xb4b8bc, roughness: 0.42 });
  part(mesh(m.intakeWallsGeometry(), skin), 'intakeWalls', 'intakeWalls', { live: () => shockText(sim) });
  part(mesh(m.wedgeGeometry(), skin), 'wedge', 'wedge', { live: () => shockText(sim) });
  part(mesh(m.lipGeometry(), bare), 'lip');
  // matt inside, or the light on its turning walls would pass for a shock wave
  part(mesh(m.transitionGeometry(), M('machinedAluminium', 'casing', temps.intake, { color: 0xa9aeb3, metalness: 0.55, roughness: 0.72 })), 'transition', 'transition', {
    live: (u) => `${formatValue(c().W2, 'massFlow', u, 0)} at ${formatValue(sim.P2, 'pressure', u)} and ${formatValue(sim.T2 - K, 'temperature', u)}`,
  });
  const rampLive = { live: () => (sim.ramp < 0.1 ? 'Up' : `Lowered ${sim.ramp.toFixed(1)}°`) };
  const rampMat = M('machinedAluminium', 'casing', temps.intake, { color: 0x9fb0c4, roughness: 0.38 });
  const frontRamp = group(model, v3(0, m.ROOF.yHinge, m.ROOF.zHinge));
  part(mesh(m.frontRampGeometry(), rampMat, frontRamp), 'frontRamp', 'frontRamp', rampLive);
  const rearRamp = group(model, v3(0, m.ROOF.yRear, m.ROOF.zRear));
  part(mesh(m.rearRampGeometry(), rampMat, rearRamp), 'rearRamp', 'rearRamp', rampLive);
  part(mesh(m.rampDriveGeometry(), M('darkSteel', 'internal', temps.intake)), 'rampJacks', 'rampJacks', rampLive);
  const rodMat = M('chrome', 'internal', temps.intake);
  const unitRod = (r: number) => new THREE.CylinderGeometry(r, r, 1, 14).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  const rampLinks: Link[] = [-1, 1].map((s) => {
    const rod = mesh(unitRod(0.014), rodMat);
    part(rod, 'rampJacks');
    return { mesh: rod, from: v3(s * m.RAMP_JACK.x, m.RAMP_JACK.yTop, m.RAMP_JACK.zTop) };
  });
  const doorLive = { live: () => (sim.door < 0.01 ? 'Shut' : `Open ${pct(sim.door)}`) };
  const spillDoor = group(model, v3(0, m.FLOOR.yDoor, m.FLOOR.zDoor));
  part(mesh(m.spillDoorGeometry(), M('machinedAluminium', 'casing', temps.intake, { color: 0xc0a98a, roughness: 0.42 }), spillDoor), 'spillDoor', 'spillDoor', doorLive);
  const vane = group(spillDoor, m.VANE_HINGE);
  part(mesh(m.vaneGeometry(), M('machinedAluminium', 'casing', temps.intake, { color: 0x9fc0ab, roughness: 0.42 }), vane), 'vane', 'vane', { live: () => (sim.intake.vane < 0.02 ? 'Blown shut' : 'Sucked open') });

  // ───────────────────────────── low-pressure rotor ─────────────────────────────
  await ctx.progress('Blading the low-pressure compressor');
  const lp = new THREE.Group();
  model.add(lp);
  const lpBlades: THREE.BufferGeometry[] = [];
  const lpVanes: THREE.BufferGeometry[] = [];
  const hpBlades: THREE.BufferGeometry[] = [];
  const hpVanes: THREE.BufferGeometry[] = [];
  for (let k = 0; k < m.LPC.stages; k++) {
    lpBlades.push(m.bladeRow(m.lpcRotor(k)));
    lpVanes.push(m.bladeRow(m.lpcStator(k)));
    hpBlades.push(m.bladeRow(m.hpcRotor(k)));
    hpVanes.push(m.bladeRow(m.hpcStator(k)));
  }
  part(mesh(merge(lpBlades), M('machinedAluminium', 'internal', temps.lpcCase, { color: 0xadb1b7, roughness: 0.3 }), lp), 'lpcBlades', 'lpcBlades', {
    live: (u) => `${formatValue(sim.outputs.rpm1, 'rpm', u)} (N1 ${(sim.n1 * 100).toFixed(1)} %), pressure ratio ${c().PRlpc.toFixed(2)}, surge margin ${pct(sim.outputs.lpcMargin ?? 0)}`,
  });
  part(mesh(m.lpDrumGeometry(), M('steel', 'internal', temps.lpcCase, { color: 0x959ba2, roughness: 0.36 }), lp), 'lpDrum', 'lpDrum', { live: (u) => formatValue(sim.outputs.rpm1, 'rpm', u) });
  part(mesh(m.lpShaftGeometry(), M('steel', 'internal', temps.lpShaft, { roughness: 0.28 }), lp), 'lpShaft', 'lpShaft', { live: (u) => `${formatValue(c().powerLpt, 'power', u)} at ${formatValue(sim.outputs.rpm1, 'rpm', u)}` });
  part(mesh(m.bladeRow(m.LPT_BLADES), M('stainless', 'internal', temps.lpt, { color: 0x968f86, roughness: 0.38 }, true), lp), 'lptBlades', 'lptBlades', { live: (u) => `${formatValue(c().powerLpt, 'power', u)} to the low-pressure compressor` });
  part(mesh(m.lptDiscGeometry(), M('stainless', 'internal', temps.lptDisc, { color: 0x8c877f, roughness: 0.42 }, true), lp), 'lptDisc');

  // ───────────────────────────── high-pressure rotor ─────────────────────────────
  await ctx.progress('Blading the high-pressure compressor');
  const hp = new THREE.Group();
  model.add(hp);
  part(mesh(merge(hpBlades), M('steel', 'internal', temps.hpDrum, { color: 0xb3b8be, roughness: 0.3 }), hp), 'hpcBlades', 'hpcBlades', {
    live: () => `Pressure ratio ${c().PRhpc.toFixed(2)}, surge margin ${pct(sim.outputs.hpcMargin ?? 0)}`,
  });
  part(mesh(m.hpRotorGeometry(), M('steel', 'internal', temps.hpDrum, { color: 0x969ca3, roughness: 0.36 }), hp), 'hpRotor', 'hpRotor', {
    live: (u) => `${formatValue(sim.outputs.rpm2, 'rpm', u)} (N2 ${(sim.n2 * 100).toFixed(1)} %)${sim.bow > 0.15 && !sim.running ? ', shafts bowed' : ''}`,
  });
  part(mesh(m.bevelGearGeometry(), M('darkSteel', 'internal', temps.gearbox), hp), 'radialDrive');
  part(mesh(m.bladeRow(m.HPT_BLADES), M('stainless', 'internal', temps.hptBlades, { color: 0x9a938a, roughness: 0.36 }, true), hp), 'hptBlades', 'hptBlades', {
    live: (u) => `${formatValue(temps.hptBlades(sim), 'temperature', u)}, ${formatValue(c().powerHpt, 'power', u)}${sim.turbineDamage > 0.02 ? `, ${pct(sim.turbineDamage)} of their life burned away` : ''}`,
  });

  // bearings: the inner race and the rolling elements turn with their shaft, the outer race sits in its housing
  const raceMat = M('steel', 'internal', temps.oil, { roughness: 0.22 });
  const hotRaceMat = M('steel', 'internal', temps.hotBearing, { roughness: 0.22 });
  const bearing = (key: keyof typeof m.BEARINGS, id: string, shaft: THREE.Group, hot: boolean) => {
    const b = m.bearingGeometry(m.BEARINGS[key]);
    const mat = hot ? hotRaceMat : raceMat;
    part(mesh(b.inner, mat, shaft), id);
    part(mesh(b.elements, mat, shaft), id);
    part(mesh(b.outer, mat), id);
  };
  bearing('front', 'frontBearing', lp, false);
  bearing('mid', 'coreBearings', lp, false);
  bearing('hpFront', 'coreBearings', hp, false);
  bearing('hpRear', 'coreBearings', hp, true);
  bearing('rear', 'rearBearing', lp, true);

  // ───────────────────────────── stationary blading and casings ─────────────────────────────
  await ctx.progress('Closing the compressor casings');
  const titanium = M('stainless', 'casing', temps.lpcCase, { color: 0xa3a19c, roughness: 0.44 });
  part(mesh(m.noseBulletGeometry(), M('machinedAluminium', 'casing', temps.inlet, { color: 0xa2a6ab })), 'noseBullet');
  part(mesh(m.bladeRow(m.INLET_STRUTS), M('machinedAluminium', 'casing', temps.inlet, { color: 0x9da1a6 })), 'inletStruts');
  part(mesh(m.lpCaseGeometry(), titanium), 'lpcCase', 'lpcCase', { live: liveTemp('Case', temps.lpcCase) });
  part(mesh(merge(lpVanes), M('steel', 'casing', temps.lpcCase, { color: 0x949aa1, roughness: 0.4 })), 'lpcVanes');
  part(mesh(m.midCaseGeometry(), M('castAluminium', 'casing', temps.lpcRear, { color: 0x969a9e })), 'midCase', 'midCase', { live: (u) => `${formatValue(c().P25, 'pressure', u)} at ${formatValue(c().T25 - K, 'temperature', u)}` });
  part(mesh(m.bladeRow(m.MID_STRUTS), M('castAluminium', 'casing', temps.lpcRear, { color: 0x92969b })), 'midCase');
  part(mesh(m.hpCaseGeometry(), M('stainless', 'casing', temps.hpcCase, { color: 0x9b968e, roughness: 0.42 })), 'hpcCase', 'hpcCase', { live: liveTemp('Case', temps.hpcCase) });
  part(mesh(merge(hpVanes), M('steel', 'casing', temps.hpcCase, { color: 0x8f959d, roughness: 0.4 })), 'hpcVanes');

  await ctx.progress('Drilling the combustion chamber');
  part(mesh(m.combustorCaseGeometry(), M('stainless', 'casing', temps.combustorCase, { color: 0x9a948b, roughness: 0.42 })), 'combustorCase', 'combustorCase', {
    live: (u) => `${formatValue(c().P3, 'pressure', u)} at ${formatValue(c().T3 - K, 'temperature', u)}`,
  });
  part(mesh(m.linerGeometry(), M('stainless', 'casing', temps.liner, { color: 0x8a847b, roughness: 0.5, cut: 0xe2a13a }, true)), 'liner', 'liner', { live: liveTemp('Metal', temps.liner) });
  const burners = m.burnersGeometry();
  part(mesh(burners.feeds, M('steel', 'casing', temps.combustorCase, { roughness: 0.4 })), 'burners', 'burners', { live: (u) => `${formatValue(sim.fuelFlow, 'fuelMassFlow', u)} between sixteen` });
  part(mesh(burners.tubes, M('stainless', 'internal', temps.burners, { color: 0x857a6c, roughness: 0.5 }, true)), 'burners', 'burners', { live: liveTemp('Metal', temps.burners) });
  part(mesh(m.manifoldGeometry(), M('steel', 'casing', temps.combustorCase, { color: 0xb1b5ba, roughness: 0.34 })), 'manifold');
  const ign = m.igniterGeometry();
  const ignLive = { live: () => (sim.igniting ? 'Sparking' : 'Off') };
  part(mesh(ign.body, M('steel', 'internal', temps.combustorCase, { roughness: 0.34 })), 'igniters', 'igniters', ignLive);
  part(mesh(ign.insulator, M('ceramic', 'internal', temps.combustorCase)), 'igniters', 'igniters', ignLive);

  await ctx.progress('Fitting the turbines');
  part(mesh(m.bladeRow(m.HPT_NGV), M('stainless', 'casing', temps.ngv, { color: 0x938c83, roughness: 0.4 }, true)), 'hptNgv', 'hptNgv', { live: liveTemp('Gas', (s) => s.cycle.T4 - K) });
  part(mesh(m.bladeRow(m.LPT_NGV), M('stainless', 'casing', temps.lpt, { color: 0x8f8880, roughness: 0.42 }, true)), 'lptNozzles', 'lptNozzles', { live: liveTemp('Gas', (s) => s.cycle.T45 - K) });
  part(mesh(m.turbineCaseGeometry(), M('stainless', 'casing', temps.turbineCase, { color: 0x8f877c, roughness: 0.44 }, true)), 'turbineCase');
  part(mesh(m.bladeRow(m.REAR_STRUTS), M('stainless', 'casing', temps.jetPipe, { color: 0x8a857d }, true)), 'rearFrame');
  part(mesh(m.exhaustConeGeometry(), M('stainless', 'casing', temps.jetPipe, { color: 0x8a857d, roughness: 0.46 }, true)), 'exhaustCone');
  const egt = m.egtProbesGeometry();
  part(mesh(egt.probes, M('steel', 'internal', temps.probes, { roughness: 0.32 })), 'egtProbes', 'egtProbes', { live: liveTemp('EGT', temps.probes) });
  part(mesh(egt.harness, M('copper', 'casing', temps.turbineCase, { roughness: 0.5 })), 'egtProbes');

  // ───────────────────────────── jet pipe, reheat and nozzles ─────────────────────────────
  await ctx.progress('Bolting on the jet pipe and the reheat');
  const pipeGeo = m.jetPipeGeometry();
  part(mesh(pipeGeo.pipe, M('stainless', 'casing', temps.jetPipe, { color: 0x958a7c, roughness: 0.42 }, true)), 'jetPipe', 'jetPipe', { live: (u) => `Gas ${formatValue(c().T7 - K, 'temperature', u)}, ${formatValue(c().P7, 'pressure', u)}` });
  part(mesh(pipeGeo.lining, M('stainless', 'casing', temps.petals, { color: 0x877d70, roughness: 0.5 }, true)), 'jetLining');
  const reheatLive = { live: (u: UnitSystem) => reheatText(sim, u) };
  part(mesh(m.sprayRingGeometry(), M('stainless', 'internal', temps.reheat, { color: 0x948b7e, roughness: 0.4 }, true)), 'sprayRing', 'sprayRing', reheatLive);
  part(mesh(m.flameHolderGeometry(), M('stainless', 'internal', temps.reheat, { color: 0x80776b, roughness: 0.5 }, true)), 'flameHolder', 'flameHolder', reheatLive);
  part(mesh(m.reheatIgniterGeometry(), M('steel', 'internal', temps.jetPipe)), 'reheatIgniter', 'reheatIgniter', reheatLive);

  const petalLive = { live: () => `Throat ${pct(sim.outputs.area ?? 1)} of its take-off area` };
  const driven = M('stainless', 'casing', temps.petals, { color: 0x8e8478, roughness: 0.4 }, true);
  const covers = M('stainless', 'casing', temps.petals, { color: 0x776f65, roughness: 0.46 }, true);
  const geoDriven = m.petalGeometry(true);
  const geoCover = m.petalGeometry(false);
  const petals: THREE.Group[] = [];
  for (let i = 0; i < m.PRIMARY.petals; i++) {
    const a = m.petalAngleAt(i);
    // local +y points in toward the axis
    const h = group(model, m.polar(m.PRIMARY.rHinge, a, m.PRIMARY.zHinge), a + Math.PI / 2);
    part(mesh(i % 2 ? geoCover : geoDriven, i % 2 ? covers : driven, h), 'petals', 'petals', petalLive);
    petals.push(h);
  }
  part(mesh(m.jackBodiesGeometry(), M('steel', 'casing', temps.jacks, { color: 0x9298a0, roughness: 0.36 })), 'jacks', 'jacks', petalLive);
  const jackRods = new THREE.Group();
  model.add(jackRods);
  part(mesh(m.jackRodsGeometry(), M('chrome', 'casing', temps.jacks), jackRods), 'jacks', 'jacks', petalLive);

  await ctx.progress('Hanging the buckets');
  const nozzleSkin = M('stainless', 'casing', temps.secondary, { color: 0xb2aea6, roughness: 0.36 });
  part(mesh(m.secondaryFrontGeometry(), nozzleSkin), 'secondaryRing', 'secondaryRing', { live: (u) => `Jet leaves at ${formatValue(c().V9, 'velocity', u)}, Mach ${c().M9.toFixed(1)}` });
  part(mesh(m.sideWallsGeometry(), nozzleSkin), 'sideWalls');
  const bucketMat = M('stainless', 'casing', temps.secondary, { color: 0xa39d92, roughness: 0.34 });
  const pivotMat = M('steel', 'casing', temps.secondary, { roughness: 0.3 });
  const bucketLive = { live: () => bucketText(sim) };
  const bucketGeo = m.bucketGeometry();
  const pivotGeo = m.bucketPivotsGeometry();
  const jackMat = M('chrome', 'casing', temps.secondary);
  const buckets: THREE.Group[] = [];
  const bucketLinks: Rig['bucketLinks'] = [];
  for (const side of [0, 1]) {
    // the lower bucket is the upper one turned half round the engine
    const half = new THREE.Group();
    half.rotation.z = side * Math.PI;
    model.add(half);
    const b = group(half, v3(0, m.SECONDARY.yPivot, m.SECONDARY.zPivot));
    part(mesh(bucketGeo, bucketMat, b), 'buckets', 'buckets', bucketLive);
    part(mesh(pivotGeo, pivotMat, b), 'bucketJacks', 'bucketJacks', bucketLive);
    buckets.push(b);
    for (const s of [-1, 1]) {
      const rod = mesh(unitRod(0.013), jackMat, half);
      part(rod, 'bucketJacks', 'bucketJacks', bucketLive);
      bucketLinks.push({ link: { mesh: rod, from: v3(s * m.BUCKET_JACK.x, m.BUCKET_JACK.y, m.BUCKET_JACK.z) }, crank: v3(s * m.CRANK.x, 0, 0) });
    }
  }
  part(mesh(m.bucketDriveGeometry(), M('steel', 'casing', temps.jacks, { color: 0x8a9098, roughness: 0.4 })), 'bucketJacks', 'bucketJacks', bucketLive);

  // ───────────────────────────── accessories ─────────────────────────────
  await ctx.progress('Hanging the accessories');
  part(mesh(m.gearboxGeometry(), M('castAluminium', 'casing', temps.gearbox, { color: 0x92969b })), 'gearbox');
  const radialDrive = new THREE.Group();
  radialDrive.position.set(0, 0, m.RADIAL_DRIVE.z);
  model.add(radialDrive);
  part(mesh(m.radialShaftGeometry(), M('darkSteel', 'internal', temps.gearbox), radialDrive), 'radialDrive');
  const starter = m.starterGeometry();
  part(mesh(starter.body, M('castAluminium', 'casing', temps.gearbox, { color: 0x858a90 })), 'starter', 'starter', { live: (u) => starterText(sim, u) });
  part(mesh(starter.inlet, M('stainless', 'casing', temps.startAir, { roughness: 0.4 })), 'startDuct', 'startDuct', { live: () => (sim.startValveOpen ? 'Start valve open' : 'Start valve shut') });
  part(mesh(m.generatorGeometry(), M('paintGrey', 'casing', temps.gearbox, { color: 0x6b737b })), 'generator', 'generator', {
    live: (u) => (sim.outputs.amps > 1 ? `${formatValue(sim.outputs.volts, 'voltage', u, 1)} on the bus` : sim.inputs.generator > 0.5 ? 'Waiting for the engine to run' : 'Off'),
  });
  part(mesh(m.oilPumpGeometry(), M('machinedAluminium', 'casing', temps.oil, { roughness: 0.44 })), 'oilPump', 'oilPump', { live: (u) => formatValue(sim.oilPressure, 'pressure', u) });
  const fuelPump = m.fuelPumpGeometry();
  part(mesh(fuelPump.pump, M('machinedAluminium', 'casing', temps.gearbox, { roughness: 0.44 })), 'fuelPump', 'fuelPump', { live: (u) => `Inlet ${formatValue(sim.fuelPressure, 'pressure', u)}` });
  part(mesh(fuelPump.fcu, M('castAluminium', 'casing', temps.gearbox, { color: 0xa9adb2, roughness: 0.52 })), 'fcu', 'fcu', {
    live: (u) => `${formatValue(sim.fuelFlow, 'fuelMassFlow', u)}${LIMIT_TEXT[sim.fuelLimit] ? `, ${LIMIT_TEXT[sim.fuelLimit]}` : ''}`,
  });
  part(mesh(m.reheatPumpGeometry(), M('castAluminium', 'casing', temps.gearbox, { color: 0x9da1a5 })), 'reheatPump', 'reheatPump', reheatLive);
  const oilTank = m.oilTankGeometry();
  const tankLive = { live: (u: UnitSystem) => `${formatValue(sim.oilQty, 'volume', u, 1)} at ${formatValue(sim.Toil - K, 'temperature', u)}` };
  part(mesh(oilTank.tank, M('machinedAluminium', 'casing', temps.oil, { color: 0xa8acb0 })), 'oilTank', 'oilTank', tankLive);
  part(mesh(oilTank.cap, M('paintYellow', 'casing', temps.oil)), 'oilTank', 'oilTank', tankLive);
  part(mesh(m.oilCoolerGeometry(), M('machinedAluminium', 'casing', temps.oil, { color: 0xb3a88f })), 'oilCooler', 'oilCooler', { live: liveTemp('Oil', temps.oil) });
  const eec = m.eecGeometry();
  const eecLive = { live: () => (sim.busVolts > 10 || sim.n2 > 0.4 ? `Governing${LIMIT_TEXT[sim.fuelLimit] ? `: ${LIMIT_TEXT[sim.fuelLimit]}` : ''}` : 'Unpowered') };
  part(mesh(eec.boxes, M('castAluminium', 'casing', temps.lpcFront, { color: 0x7b8289, roughness: 0.6 })), 'eec', 'eec', eecLive);
  part(mesh(eec.plugs, M('brass', 'casing')), 'eec', 'eec', eecLive);
  part(mesh(m.exciterGeometry(), M('paintGrey', 'casing', temps.gearbox, { color: 0x5d646b })), 'exciter', 'exciter', { live: () => (sim.igniting ? 'Firing' : 'Off') });
  part(mesh(merge(m.igniterLeadPaths().map((p) => m.pipe(p, 0.007))), M('stainless', 'casing', temps.gearbox, { color: 0xb6b2a8, roughness: 0.5 })), 'ignitionLeads');

  await ctx.progress('Plumbing the fuel, oil and air');
  part(mesh(m.bleedValveGeometry(), M('stainless', 'casing', temps.hpcCase, { roughness: 0.4 })), 'bleedValve', 'bleedValve', { live: (u) => (sim.bleedFlow > 0.02 ? `${formatValue(sim.bleedFlow, 'massFlow', u, 1)} to the cabin` : 'Shut') });
  part(mesh(m.pipe(m.bleedDuctPath(), 0.045), M('stainless', 'casing', temps.bleedAir, { color: 0xb0aca4, roughness: 0.4 })), 'bleedDuct');
  const f = m.fuelPaths();
  part(mesh(merge([m.pipe(f.supply, 0.018), m.pipe(f.pumpToCooler, 0.013), m.pipe(f.coolerToFcu, 0.013), m.pipe(f.toManifold, 0.012), m.pipe(f.toReheat, 0.012), m.pipe(f.reheatRing, 0.011)]), M('machinedAluminium', 'casing', temps.ambient, { roughness: 0.38 })), 'fuelLine');
  const o = m.oilPaths();
  part(mesh(merge([o.tankToPump, o.toFront, o.toMiddle, o.toRear].map((p) => m.pipe(p, 0.009))), M('copper', 'casing', temps.oil, { color: 0xc48a5a })), 'oilLine');
  part(mesh(merge([o.scavenge, o.toTank].map((p) => m.pipe(p, 0.011))), M('steel', 'casing', temps.oil, { color: 0xb6babf, roughness: 0.36 })), 'oilLine');

  // ───────────────────────────── the stand ─────────────────────────────
  await ctx.progress('Lowering the engine on to its stand');
  const stand = m.standGeometry();
  part(mesh(stand.cradle, M('paintYellow', 'fixture', temps.ambient, { color: 0xb8862a, roughness: 0.55 })), 'stand');
  part(mesh(stand.plates, M('steel', 'fixture', temps.ambient, { color: 0x7d848c })), 'stand');
  part(mesh(stand.block, M('standSteel', 'fixture')), 'stand');
  part(mesh(stand.loadCell, M('steel', 'fixture', temps.ambient, { color: 0xc9ccd0 })), 'loadCell', 'loadCell', { live: (u) => loadCellText(sim, u) });
  const cart = m.airCartGeometry();
  const cartLive = { live: (u: UnitSystem) => (sim.inputs.startAir > 0.5 ? `Running, ${formatValue(sim.airPressure, 'pressure', u)} in the hose` : 'Off') };
  part(mesh(cart.body, M('paintYellow', 'fixture', temps.ambient, { color: 0xc99a2c })), 'airCart', 'airCart', cartLive);
  part(mesh(cart.trim, M('standSteel', 'fixture')), 'airCart', 'airCart', cartLive);
  part(mesh(cart.wheels, M('rubber', 'fixture')), 'airCart', 'airCart', cartLive);
  part(mesh(m.pipe(m.airHosePath(), 0.055), M('rubber', 'fixture', temps.ambient, { color: 0x2b2d30, cut: 0x2b2d30 })), 'airHose');
  part(mesh(m.pipe(m.harnessPath(), 0.014), M('paintBlack', 'fixture', temps.ambient, { color: 0x202326, roughness: 0.7, cut: 0x202326 })), 'harness');
  const person = new THREE.Group();
  person.position.copy(m.FIGURE_AT);
  person.rotation.y = 2.4;
  model.add(person);
  const figure = figureGeometry();
  mesh(figure.body, M('paintBlue', 'fixture', temps.ambient, { color: 0x3a4a5e, roughness: 0.8, clearcoat: 0 }), person);
  mesh(figure.helmet, M('paintWhite', 'fixture'), person);
  part(person, 'figure');

  // ───────────────────────────── effects ─────────────────────────────
  const sparkTex = sparkTexture();
  const spark = (at: THREE.Vector3) => {
    const mat = new THREE.SpriteMaterial({ map: sparkTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, opacity: 0, toneMapped: false });
    const s = new THREE.Sprite(mat);
    s.position.copy(at);
    s.renderOrder = 5;
    s.visible = false;
    model.add(s);
    return s;
  };
  const sparks = [...m.IGNITER.angles.map((a) => spark(m.polar(m.IGNITER.rTip - 0.008, a, m.IGNITER.z))), spark(m.polar(0.42, (78 * Math.PI) / 180, m.REHEAT.zIgniter))];

  // the thrust arrow is drawn at full size ahead of the intake
  const thrust = makeForceArrow();
  thrust.group.position.set(0, 0, (m.ROOF.z0 + 0.1) * m.SCALE);
  root.add(thrust.group);

  // name tags for the main parts
  tag(v3(0, 0.8, 4.75), 'wedge', 'wedge', 'Intake');
  tag(v3(0, 0.78, 3.7), 'frontRamp', 'frontRamp', 'Movable ramps');
  tag(v3(0, -0.8, 3.05), 'spillDoor');
  tag(v3(0, 0.74, 1.25), 'lpcBlades', 'lpcBlades', 'LP compressor');
  tag(v3(0, 0.6, 0.15), 'hpcBlades', 'hpcBlades', 'HP compressor');
  tag(v3(0, 0.68, -0.62), 'liner', 'liner', 'Combustion chamber');
  tag(v3(0, 0.62, -1.12), 'hptBlades', 'hptBlades', 'Turbines');
  tag(v3(0, 0.72, -2.4), 'flameHolder', 'flameHolder', 'Reheat');
  tag(v3(0, -0.72, -3.85), 'petals', 'petals', 'Primary nozzle');
  tag(v3(0, 0.82, -4.95), 'buckets', 'buckets', 'Secondary nozzle, buckets');
  tag(v3(0.3, -0.95, 0.55), 'gearbox');
  tag(m.polar(0.82, 184 * (Math.PI / 180), 1.35), 'eec');
  tag(v3(m.CART.x, m.FLOOR_Y + 1.2, m.CART.z), 'airCart');
  tag(v3(0, m.STAND.yBeam + 0.2, m.STAND.zCell - 0.1), 'loadCell');
  tag(m.FIGURE_AT.clone().add(v3(0, 1.88, 0)), 'figure', 'figure', '1.75 m');

  return { root, model, kit, lp, hp, radialDrive, frontRamp, rearRamp, rampLinks, spillDoor, vane, petals, jackRods, buckets, bucketLinks, sparks, thrust };
}

function shockText(sim: OlympusSim): string {
  const s = sim.intake;
  if (sim.buzz > 0.1) return 'Surging: the shocks are being thrown out of the mouth';
  if (sim.mach < 1.02) return 'No shocks: slower than sound';
  if (s.beta <= 0) return `One shock stands ahead of the mouth at Mach ${sim.mach.toFixed(2)}`;
  return `Shock from the wedge at ${s.beta.toFixed(0)}°: Mach ${sim.mach.toFixed(2)} to ${s.M1.toFixed(2)}; last shock at ${s.M2.toFixed(2)}`;
}

function reheatText(sim: OlympusSim, u: UnitSystem): string {
  if (sim.reheatLit) return `Alight: ${formatValue(sim.reheatFuel, 'fuelMassFlow', u)}, gas at ${formatValue(sim.cycle.T7 - K, 'temperature', u)}`;
  if (sim.reheatCancelled) return 'Failed to light, fuel shut off';
  if (sim.reheatFuel > 0.05) return 'Fuel on, lighting';
  return sim.inputs.reheat > 0.5 ? 'Waiting for N1' : 'Off';
}

function bucketText(sim: OlympusSim): string {
  const b = sim.buckets;
  if (b < 1) return 'At 0°, forming the widening nozzle';
  if (b > BUCKET.reverse - 1) return `At ${b.toFixed(0)}°, reversing the jet`;
  if (Math.abs(b - BUCKET.takeoff) < 0.5) return `At ${b.toFixed(0)}°, set for take-off and approach`;
  return `At ${b.toFixed(0)}°`;
}

function starterText(sim: OlympusSim, u: UnitSystem): string {
  if (sim.starterEngaged) return `Turning the high-pressure rotor on ${formatValue(sim.airPressure, 'pressure', u)} of air`;
  return 'Clutch free';
}

function loadCellText(sim: OlympusSim, u: UnitSystem): string {
  const t = sim.outputs.thrust ?? 0;
  if (Math.abs(t) < 200) return 'No load';
  return `${formatValue(Math.abs(t), 'force', u)} ${t > 0 ? 'forward' : 'backward'}`;
}
