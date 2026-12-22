import * as THREE from 'three';
import { box, merge, sweepRod, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import type { BenchContext } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { type GasShared, type GasUniforms, makeGasMaterial } from '../../shared/cylinderGas';
import { FLOW, RigKit, makeForceArrow } from '../../shared/rigkit';
import * as anc from '../model/ancillaries';
import * as blk from '../model/block';
import * as ind from '../model/induction';
import * as lay from '../model/layout';
import * as mov from '../model/moving';
import * as std from '../model/stand';
import * as tur from '../model/turbo';
import { CYL_Z, DECK, EXHAUST, INTAKE, N_CYL, type ValveSpec } from '../params';
import { PART_TEXT } from '../partsInfo';
import type { InlineFourSim } from '../sim';

type TempFn = (s: InlineFourSim) => number;

const K = 273.15;
const meanTh = (s: InlineFourSim): number => (s.cyl[0].Th + s.cyl[1].Th + s.cyl[2].Th + s.cyl[3].Th) / 4;

/** What the view keeps track of that the simulation does not, for the thermal picture. */
export const viewHeat = { dyno: 0 };

/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: (s: InlineFourSim) => s.amb.T - K,
  coolant: (s: InlineFourSim) => s.Tcool - K,
  oil: (s: InlineFourSim) => s.Toil - K,
  block: (s: InlineFourSim) => 0.85 * s.Tcool + 0.15 * s.Toil - K,
  head: (s: InlineFourSim) => 0.45 * meanTh(s) + 0.55 * s.Tcool - K,
  cover: (s: InlineFourSim) => 0.55 * s.Tcool + 0.45 * s.Toil - K,
  chamber: (i: number) => (s: InlineFourSim) => s.cyl[i].Th - K,
  piston: (i: number) => (s: InlineFourSim) => s.cyl[i].Th + 0.3 * (s.cyl[i].Th - s.Tcool) - K,
  intakeValve: (i: number) => (s: InlineFourSim) => s.Tman + 0.6 * (s.cyl[i].Th - s.Tman) - K,
  exhaustValve: (i: number) => (s: InlineFourSim) => 0.5 * s.cyl[i].Th + 0.5 * Math.max(s.cyl[i].Tport, s.cyl[i].Th) + 0.3 * (s.Tegt - s.cyl[i].Th) - K,
  manifold: (s: InlineFourSim) => s.Tpipe - K,
  turbine: (s: InlineFourSim) => s.Tturbine - K,
  rotor: (s: InlineFourSim) => 0.75 * s.Tturbine + 0.25 * s.turbo.T2 - K,
  bearingHousing: (s: InlineFourSim) => s.Toil + 0.3 * Math.max(0, s.Tturbine - s.Toil) - K,
  compressor: (s: InlineFourSim) => s.amb.T + 0.75 * (s.turbo.T2 - s.amb.T) - K,
  hotPipe: (s: InlineFourSim) => s.turbo.T2 - K,
  intercooler: (s: InlineFourSim) => 0.5 * (s.turbo.T2 + s.Tb) - K,
  coldPipe: (s: InlineFourSim) => s.Tb - K,
  downPipe: (s: InlineFourSim) => s.amb.T + 0.9 * (s.Tdown - s.amb.T) - K,
  converter: (s: InlineFourSim) => s.amb.T + 0.8 * (s.Tdown - s.amb.T) - K,
  pipe: (s: InlineFourSim) => s.amb.T + 0.5 * (s.Tdown - s.amb.T) - K,
  silencer: (s: InlineFourSim) => s.amb.T + 0.28 * (s.Tdown - s.amb.T) - K,
  intake: (s: InlineFourSim) => 0.6 * s.Tman + 0.4 * (s.amb.T + 0.35 * (s.Tcool - s.amb.T)) - K,
  hotHose: (s: InlineFourSim) => s.amb.T + (0.2 + 0.8 * s.thermostat) * (s.Tcool - s.amb.T) - K,
  radiator: (s: InlineFourSim) => s.amb.T + s.thermostat * (0.75 - 0.25 * s.fanSpeed) * (s.Tcool - s.amb.T) - K,
  coldHose: (s: InlineFourSim) => s.amb.T + s.thermostat * (0.6 - 0.3 * s.fanSpeed) * (s.Tcool - s.amb.T) - K,
  starter: (s: InlineFourSim) => s.amb.T - K + 80 * s.starterHeat,
  alternator: (s: InlineFourSim) => s.amb.T - K + (s.charging ? 30 : 0),
  clutch: (s: InlineFourSim) => s.clutchT - K,
  dyno: (s: InlineFourSim) => s.amb.T - K + viewHeat.dyno,
} satisfies Record<string, TempFn | ((i: number) => TempFn)>;

export interface ValveRig {
  kind: 'intake' | 'exhaust';
  spec: ValveSpec;
  /** offset of this valve along the crankshaft, in the cylinder frame */
  z: number;
  valve: THREE.Mesh;
  spring: THREE.Mesh;
  retainer: THREE.Mesh;
  bucket: THREE.Mesh;
}

export interface CylinderRig {
  index: number;
  group: THREE.Group;
  piston: THREE.Group;
  rod: THREE.Mesh;
  valves: ValveRig[];
  /** the gas between piston and head, stretched as the piston moves */
  gas: THREE.Mesh;
  gasU: GasUniforms;
  spark: THREE.Sprite;
}

export interface Rig {
  root: THREE.Group;
  kit: RigKit<InlineFourSim>;
  cylinders: CylinderRig[];
  /** everything on the crankshaft, from the pulley to the clutch cover */
  rotor: THREE.Group;
  /** the driven side of the clutch: disc, shaft and the dynamometer's rotor */
  driven: THREE.Group;
  /** the intake camshaft with the phaser's vanes, and its sprocket with the phaser's housing */
  intakeCam: THREE.Group;
  intakeDrive: THREE.Group;
  exhaustCam: THREE.Group;
  chain: THREE.InstancedMesh;
  plunger: THREE.Mesh;
  throttle: THREE.Group;
  turboRotor: THREE.Group;
  wastegate: THREE.Group;
  wgLever: THREE.Group;
  wgRod: THREE.Mesh;
  diverter: THREE.Group;
  pumpPulley: THREE.Mesh;
  altPulley: THREE.Mesh;
  fan: THREE.Group;
  pinion: THREE.Group;
  releaseBearing: THREE.Mesh;
  fork: THREE.Group;
  oil: THREE.Mesh;
  tankFuel: THREE.Mesh;
  bottleCoolant: THREE.Mesh;
  /** the force on the dynamometer's torque arm */
  force: ReturnType<typeof makeForceArrow>;
}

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

/** Build the whole engine and its test bed. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: InlineFourSim, shared: GasShared): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'inline-four-car';
  const kit = new RigKit<InlineFourSim>(ctx, materials, sim, root, PART_TEXT, temps.ambient);
  const { M, mesh, part, tag, liveTemp } = kit;

  // ───────────────────────────── block and pan ─────────────────────────────
  await ctx.progress('Casting the cylinder block');
  part(mesh(blk.blockGeometry(), M('castAluminium', 'casing', temps.block)), 'block', 'block', { live: liveTemp('Coolant', temps.coolant) });
  part(mesh(blk.panGeometry(), M('castAluminium', 'casing', temps.oil, { color: 0x8a8f95 })), 'pan', 'pan', {
    live: (u) => `${formatValue(sim.oilQty, 'volume', u, 1)} of oil at ${formatValue(sim.Toil - K, 'temperature', u)}`,
  });
  part(mesh(blk.frontCoverGeometry(), M('castAluminium', 'casing', temps.oil, { color: 0xa3a7ab })), 'frontCover');
  part(mesh(blk.mainBearingGeometry(), M('bronze', 'casing', temps.oil)), 'mainBearing');

  const coolantMat = materials.custom({ color: FLOW.coolant, metalness: 0, roughness: 0.2, opacity: 0.55, cut: FLOW.coolant }, 'fluid');
  part(mesh(blk.jacketCoolantGeometry(), coolantMat, root, false), 'coolant');

  const oilMat = materials.custom({ color: 0xb07c12, metalness: 0, roughness: 0.15, opacity: 0.82, cut: 0xb07c12 }, 'fluid');
  const pool = blk.OIL_POOL;
  const oil = mesh(box(pool.width - 0.002, 1, pool.z1 - pool.z0 - 0.002).translate(0, 0.5, (pool.z0 + pool.z1) / 2), oilMat, root, false);
  oil.position.y = pool.floor;
  part(oil, 'oil');
  const pump = blk.oilPumpGeometry();
  part(mesh(pump.body, M('castAluminium', 'internal', temps.oil, { color: 0xaab0b6 })), 'oilPump');
  part(mesh(merge([pump.pickup, blk.strainerGeometry()]), M('steel', 'internal', temps.oil)), 'oilPickup');

  // ───────────────────────────── crankshaft and clutch ─────────────────────────────
  await ctx.progress('Forging the crankshaft');
  const rotor = new THREE.Group();
  root.add(rotor);
  part(mesh(mov.crankshaftGeometry(), M('steel', 'internal', temps.oil), rotor), 'crankshaft');
  // the timing drive is cut like the casings, so that a section across the engine is not hidden behind it
  const sprocketMat = M('darkSteel', 'casing', temps.oil);
  part(mesh(mov.crankSprocketGeometry(), sprocketMat, rotor).translateZ(mov.CHAIN.z), 'timingChain');
  part(mesh(mov.damperGeometry(), M('darkSteel', 'fixture', temps.ambient, { roughness: 0.5 }), rotor), 'damper');
  part(mesh(mov.flywheelGeometry(), M('darkSteel', 'fixture', temps.clutch), rotor).translateZ(mov.FLYWHEEL.z), 'flywheel');
  part(mesh(mov.clutchCoverGeometry(), M('steel', 'fixture', temps.clutch, { color: 0x9aa0a6, roughness: 0.45 }), rotor), 'clutchCover');

  const driven = new THREE.Group();
  root.add(driven);
  part(mesh(mov.clutchDiscGeometry(), M('bronze', 'fixture', temps.clutch, { color: 0x7d6a55, roughness: 0.8 }), driven), 'clutchDisc', 'clutchDisc', {
    live: (u) => `${formatValue(sim.clutchT - K, 'temperature', u)}`,
  });
  const shaft = std.driveShaftGeometry();
  part(mesh(shaft.shaft, M('steel', 'fixture'), driven), 'driveShaft');
  part(mesh(shaft.couplings, M('rubber', 'fixture'), driven), 'driveShaft');
  part(mesh(std.dynoRotorGeometry(), M('barrelSteel', 'fixture', temps.dyno), driven), 'dynoRotor');

  // ───────────────────────────── head and valve gear ─────────────────────────────
  await ctx.progress('Casting the cylinder head');
  const headMat = M('castAluminium', 'casing', temps.head, { color: 0xa6a9ad });
  part(mesh(blk.headGeometry(), headMat), 'head', 'head', { live: liveTemp('Metal', temps.head) });
  part(mesh(blk.headGasketGeometry(), M('darkSteel', 'casing', temps.block)), 'headGasket');
  part(mesh(blk.camCapsGeometry(), M('castAluminium', 'internal', temps.cover, { color: 0xb0b4b8 })), 'head');
  part(mesh(blk.camCoverGeometry(), M('paintBlack', 'casing', temps.cover, { roughness: 0.55 })), 'camCover');
  const coils = blk.coilsGeometry();
  const coilMat = M('plastic', 'casing', temps.cover, { color: 0x24272b });
  part(mesh(coils.bodies, coilMat), 'coil');
  part(mesh(coils.boots, M('rubber', 'casing', temps.cover, { color: 0x3a2a24 })), 'coil');
  part(mesh(mov.chainGuidesGeometry(), M('plastic', 'casing', temps.oil, { color: 0x3b3027 })), 'timingChain');

  const camMat = M('steel', 'internal', temps.oil);
  const intakeCam = new THREE.Group();
  intakeCam.position.set(lay.CAM_AXIS.intake.x, lay.CAM_AXIS.intake.y, 0);
  root.add(intakeCam);
  part(mesh(mov.camshaftGeometry(INTAKE), camMat, intakeCam), 'intakeCam');
  part(mesh(mov.phaserRotorGeometry(), M('steel', 'internal', temps.oil, { color: 0xb7bcc2 }), intakeCam).translateZ(mov.CHAIN.z), 'phaser', 'phaser', {
    live: () => `${sim.camPhase.toFixed(0)}° advanced`,
  });
  const intakeDrive = new THREE.Group();
  intakeDrive.position.copy(intakeCam.position);
  root.add(intakeDrive);
  part(mesh(mov.phaserHousingGeometry(), sprocketMat, intakeDrive).translateZ(mov.CHAIN.z), 'phaser', 'phaser', {
    live: () => `${sim.camPhase.toFixed(0)}° advanced`,
  });
  const exhaustCam = new THREE.Group();
  exhaustCam.position.set(lay.CAM_AXIS.exhaust.x, lay.CAM_AXIS.exhaust.y, 0);
  root.add(exhaustCam);
  part(mesh(mov.camshaftGeometry(EXHAUST), camMat, exhaustCam), 'exhaustCam');
  part(mesh(mov.camSprocketGeometry(), sprocketMat, exhaustCam).translateZ(mov.CHAIN.z), 'timingChain');
  const chain = new THREE.InstancedMesh(mov.chainLinkGeometry(), M('steel', 'casing', temps.oil, { color: 0x8d9299 }), mov.CHAIN.links);
  chain.position.z = mov.CHAIN.z;
  chain.frustumCulled = false;
  chain.castShadow = true;
  root.add(chain);
  part(chain, 'timingChain');

  // ───────────────────────────── cylinders ─────────────────────────────
  await ctx.progress('Assembling pistons and valve gear');
  const pistonGeo = mov.pistonGeometry();
  const ringsGeo = mov.ringsGeometry();
  const pinGeo = mov.pistonPinGeometry();
  const rodGeo = mov.rodGeometry();
  const valveGeo = { intake: mov.valveGeometry(INTAKE), exhaust: mov.valveGeometry(EXHAUST) };
  const guideGeo = mov.valveGuidesGeometry();
  const seatGeo = mov.valveSeatsGeometry();
  const springGeo = mov.valveSpringGeometry();
  const retainerGeo = mov.retainerGeometry();
  const bucketGeo = mov.bucketGeometry();
  const plug = blk.sparkPlugGeometry();
  const sweptGeo = mov.sweptGasGeometry(lay.RB - 0.0007);
  const capGeo = lay.chamberGeometry(lay.RB - 0.0007, DECK + 0.0004, 0.0004, false);
  const sparkTex = sparkTexture();

  const ringMat = M('darkSteel', 'internal', temps.oil);
  const pinMat = M('steel', 'internal', temps.oil);
  const rodMat = M('steel', 'internal', temps.oil, { color: 0xb4b8be, roughness: 0.4 });
  const springMat = M('darkSteel', 'internal', temps.oil);
  const bucketMat = M('steel', 'internal', temps.oil, { color: 0xa9aeb5, roughness: 0.3 });
  const insulatorMat = M('ceramic', 'internal');

  const cylinders: CylinderRig[] = [];
  for (let i = 0; i < N_CYL; i++) {
    const n = i + 1;
    const group = new THREE.Group();
    group.position.set(0, 0, CYL_Z[i]);
    root.add(group);

    const chamber = temps.chamber(i);
    mesh(guideGeo, M('bronze', 'casing', chamber), group);
    mesh(seatGeo, M('darkSteel', 'casing', chamber), group);
    const plugMat = M('steel', 'internal', chamber, { color: 0xaeb2b8, roughness: 0.35 });
    part(mesh(plug.shell, plugMat, group), 'sparkPlug');
    part(mesh(plug.insulator, insulatorMat, group), 'sparkPlug');

    const piston = new THREE.Group();
    group.add(piston);
    mesh(pistonGeo, M('pistonAluminium', 'internal', temps.piston(i)), piston);
    mesh(ringsGeo, ringMat, piston);
    mesh(pinGeo, pinMat, piston);
    part(piston, 'piston', 'piston', { live: (u) => `Cylinder ${n}: ${formatValue(sim.cyl[i].p, 'pressure', u, 1)}` });
    const rod = mesh(rodGeo, rodMat, group);
    part(rod, 'rod');

    const valves: ValveRig[] = [];
    const intakeMat = M('steel', 'internal', temps.intakeValve(i), { color: 0xb9bdc3, roughness: 0.35 });
    const exhaustMat = M('stainless', 'internal', temps.exhaustValve(i), { color: 0x8d8780 }, true);
    for (const kind of ['intake', 'exhaust'] as const) {
      const spec = kind === 'intake' ? INTAKE : EXHAUST;
      const angle = lay.stemAngle(spec);
      for (const k of lay.PAIR) {
        const z = k * spec.z;
        const valve = mesh(valveGeo[kind], kind === 'intake' ? intakeMat : exhaustMat, group);
        valve.rotation.z = angle;
        part(valve, kind === 'intake' ? 'intakeValve' : 'exhaustValve');
        const spring = mesh(springGeo, springMat, group);
        spring.rotation.z = angle;
        spring.position.copy(lay.onStem(spec, lay.VALVE.seat, 0, z));
        part(spring, 'valveSpring');
        const retainer = mesh(retainerGeo, pinMat, group);
        retainer.rotation.z = angle;
        part(retainer, 'valveSpring');
        const bucket = mesh(bucketGeo, bucketMat, group);
        bucket.rotation.z = angle;
        part(bucket, 'bucket');
        valves.push({ kind, spec, z, valve, spring, retainer, bucket });
      }
    }

    // the charge: one surface in two pieces, the part the piston sweeps and the roof in the head
    const { material: gasMat, uniforms: gasU } = makeGasMaterial(shared);
    ctx.cutaway.register(gasMat, 'fluid');
    const gas = new THREE.Mesh(sweptGeo, gasMat);
    const cap = new THREE.Mesh(capGeo, gasMat);
    gas.renderOrder = cap.renderOrder = 2;
    group.add(gas, cap);
    gasU.uPlugA.value.copy(lay.PLUG.tip);
    gasU.uPlugB.value.copy(lay.PLUG.tip);

    const sm = new THREE.SpriteMaterial({ map: sparkTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, opacity: 0, toneMapped: false });
    const spark = new THREE.Sprite(sm);
    spark.position.copy(lay.PLUG.tip);
    spark.scale.setScalar(0.05);
    spark.renderOrder = 5;
    spark.visible = false;
    group.add(spark);

    cylinders.push({ index: i, group, piston, rod, valves, gas, gasU, spark });
  }
  root.updateMatrixWorld(true);
  for (const c of cylinders) c.gasU.uToCyl.value.copy(c.group.matrixWorld).invert();

  // ───────────────────────────── induction and fuel ─────────────────────────────
  await ctx.progress('Moulding the intake manifold');
  part(mesh(ind.manifoldGeometry(), M('plastic', 'casing', temps.intake, { color: 0x34383d, roughness: 0.5 })), 'manifold', 'manifold', {
    live: (u) => `${formatValue(sim.pMan, 'manifoldPressure', u)} absolute`,
  });
  part(mesh(ind.throttleBodyGeometry(), M('castAluminium', 'casing', temps.coldPipe, { color: 0xaab0b6, roughness: 0.5 })), 'throttle');
  const throttle = new THREE.Group();
  throttle.position.set(ind.THROTTLE.x, ind.THROTTLE.y, (ind.THROTTLE.z0 + ind.THROTTLE.z1) / 2);
  root.add(throttle);
  mesh(ind.throttlePlateGeometry(), M('brass', 'internal', temps.coldPipe), throttle);
  part(throttle, 'throttle', 'throttle', { live: () => `${(sim.plate * 100).toFixed(0)} % open` });
  const airBox = ind.airBoxGeometry();
  part(mesh(airBox.shell, M('plastic', 'fixture', temps.ambient, { color: 0x26292d })), 'airBox');
  part(mesh(airBox.element, M('filterPaper', 'fixture')), 'airFilter');
  const hose = ind.inletHoseGeometry();
  part(mesh(hose.hose, M('rubber', 'fixture', temps.ambient, { color: 0x202225 })), 'inletHose');
  part(mesh(hose.meter, M('plastic', 'fixture')), 'airMeter', 'airMeter', { live: (u) => `${formatValue(Math.max(0, sim.airFlow), 'gramFlow', u)} of air` });
  const cooler = ind.intercoolerGeometry();
  part(mesh(cooler.core, M('machinedAluminium', 'fixture', temps.intercooler, { color: 0x5f6369, roughness: 0.6 })), 'intercooler', 'intercooler', {
    live: (u) => `${formatValue(sim.turbo.T2 - K, 'temperature', u)} in, ${formatValue(sim.Tb - K, 'temperature', u)} out`,
  });
  part(mesh(cooler.tanks, M('castAluminium', 'fixture', temps.intercooler, { color: 0x9da2a8 })), 'intercooler');
  part(mesh(ind.chargePipeGeometry(ind.hotPipePath()), M('machinedAluminium', 'fixture', temps.hotPipe, { roughness: 0.45 })), 'chargePipe', 'hotPipe', {
    name: 'Charge-air pipe, hot side',
    live: (u) => `${formatValue(sim.pBoost, 'manifoldPressure', u)} at ${formatValue(sim.turbo.T2 - K, 'temperature', u)}`,
  });
  part(mesh(ind.chargePipeGeometry(ind.coldPipePath()), M('machinedAluminium', 'fixture', temps.coldPipe, { roughness: 0.45 })), 'chargePipe', 'coldPipe', {
    name: 'Charge-air pipe, cool side',
    live: (u) => `${formatValue(sim.pBoost, 'manifoldPressure', u)} at ${formatValue(sim.Tb - K, 'temperature', u)}`,
  });

  part(mesh(ind.railGeometry(), M('stainless', 'casing', temps.head, { roughness: 0.35 })), 'rail', 'rail', {
    live: (u) => `${formatValue(sim.railPressure, 'pressure', u, 0)}`,
  });
  const injectorMat = M('stainless', 'casing', temps.head, { color: 0x6f747a });
  for (let i = 0; i < N_CYL; i++) part(mesh(ind.injectorGeometry(i), injectorMat), 'injector');
  const hp = ind.hpPumpGeometry();
  part(mesh(hp.body, M('machinedAluminium', 'casing', temps.cover, { roughness: 0.4 })), 'hpPump', 'hpPump', {
    live: (u) => `${formatValue(sim.lpPressure, 'pressure', u, 1)} in, ${formatValue(sim.railPressure, 'pressure', u, 0)} out`,
  });
  part(mesh(hp.carrier, M('castAluminium', 'casing', temps.cover, { color: 0xa9adb2 })), 'hpPump');
  const plunger = mesh(ind.plungerGeometry(), M('steel', 'internal', temps.oil));
  plunger.position.set(ind.HP_PUMP.x, lay.CAM_AXIS.exhaust.y + mov.PUMP_LOBE.baseR, ind.HP_PUMP.z);
  part(plunger, 'hpPump');
  part(mesh(ind.hpLineGeometry(), M('stainless', 'casing', temps.cover, { roughness: 0.35 })), 'hpLine');

  // ───────────────────────────── turbocharger and exhaust ─────────────────────────────
  await ctx.progress('Fitting the turbocharger');
  part(mesh(tur.manifoldGeometry(), M('barrelSteel', 'casing', temps.manifold, { color: 0x6d6863, roughness: 0.75 }, true)), 'exhaustManifold', 'exhaustManifold', {
    live: (u) => `Gas ${formatValue(sim.Tegt - K, 'temperature', u)}, ${formatValue(sim.pEx, 'pressure', u, 2)}`,
  });
  const turbo = new THREE.Group();
  turbo.position.set(ind.TURBO.x, ind.TURBO.y, 0);
  root.add(turbo);
  part(mesh(tur.turbineHousingGeometry(), M('barrelSteel', 'casing', temps.turbine, { color: 0x5e5a57, roughness: 0.8 }, true), turbo), 'turbine', 'turbine', {
    live: (u) => `${formatValue(sim.Tegt - K, 'temperature', u)} in, ${formatValue(sim.Tdown - K, 'temperature', u)} out`,
  });
  part(mesh(tur.compressorHousingGeometry(), M('castAluminium', 'casing', temps.compressor, { color: 0xb4b8bc }), turbo), 'compressor', 'compressor', {
    live: (u) => (sim.turbo.surging ? 'Surging' : `Pressure ratio ${(sim.pBoost / Math.max(1, sim.amb.p - sim.filterDrop)).toFixed(2)}`),
  });
  part(mesh(tur.bearingHousingGeometry(), M('castAluminium', 'casing', temps.bearingHousing, { color: 0x8c9095 }), turbo), 'bearingHousing');
  const turboRotor = new THREE.Group();
  turbo.add(turboRotor);
  mesh(tur.rotorGeometry(), M('stainless', 'internal', temps.rotor, { color: 0xb8b4ad, roughness: 0.35 }), turboRotor);
  part(turboRotor, 'turboRotor', 'turboRotor', { live: (u) => `${formatValue(sim.turbo.rpm, 'rpm', u)}` });

  const wastegate = new THREE.Group();
  const wg = tur.WASTEGATE;
  wastegate.position.set(wg.x, wg.y, wg.z + 0.0035);
  turbo.add(wastegate);
  mesh(tur.wastegateFlapGeometry().translate(0, 0, -0.0035), M('stainless', 'internal', temps.turbine, { color: 0x7a746d }), wastegate);
  part(wastegate, 'wastegate', 'wastegate', { live: () => `${(sim.wastegate * 100).toFixed(0)} % open` });
  const wgLever = new THREE.Group();
  wgLever.position.set(tur.WG_LEVER.x, tur.WG_LEVER.y, tur.WG_LEVER.z);
  turbo.add(wgLever);
  mesh(tur.wastegateLeverGeometry(), M('steel', 'casing', temps.turbine), wgLever);
  part(wgLever, 'wastegate');
  const act = tur.wastegateActuatorGeometry();
  part(mesh(act.can, M('paintBlack', 'casing', temps.compressor, { roughness: 0.5 }), turbo), 'wastegateActuator');
  const wgRod = mesh(act.rod, M('steel', 'casing', temps.compressor), turbo);
  part(wgRod, 'wastegateActuator');
  part(mesh(tur.diverterBodyGeometry(), M('castAluminium', 'casing', temps.compressor, { color: 0x9a9fa5 }), turbo), 'diverter');
  const diverter = new THREE.Group();
  diverter.position.set(tur.DIVERTER.x, tur.DIVERTER.y, tur.DIVERTER.z);
  turbo.add(diverter);
  mesh(tur.diverterPoppetGeometry(), M('brass', 'internal', temps.compressor), diverter);
  part(diverter, 'diverter', 'diverter', { live: (u) => (sim.diverter > 0.05 ? `Open, ${formatValue(sim.recircFlow, 'gramFlow', u)} round again` : 'Shut') });

  part(mesh(sweepRod(tur.oilFeedPath(), 0.0032, 40, 8), M('steel', 'casing', temps.bearingHousing, { roughness: 0.4 })), 'bearingHousing');
  part(mesh(sweepRod(tur.oilDrainPath(), 0.0075, 30, 12), M('rubber', 'casing', temps.oil)), 'bearingHousing');

  const ex = tur.exhaustGeometry();
  part(mesh(ex.downPipe, M('stainless', 'fixture', temps.downPipe, { color: 0x8a857e }, true)), 'downPipe');
  part(mesh(ex.converter, M('stainless', 'fixture', temps.converter, { color: 0x9a948a }, true)), 'converter');
  part(mesh(ex.brick, M('ceramic', 'fixture', temps.converter, { color: 0xcfc6b0 }, true)), 'converter');
  part(mesh(ex.pipe, M('stainless', 'fixture', temps.pipe, { color: 0x8a857e })), 'exhaustPipe');
  part(mesh(ex.silencer, M('stainless', 'fixture', temps.silencer, { color: 0x8f8a82 })), 'silencer');
  part(mesh(tur.lambdaSensorGeometry(), M('steel', 'casing', temps.downPipe)), 'lambdaSensor', 'lambdaSensor', {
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
  const pumpPulley = mesh(anc.pulleyGeometry(anc.WATER_PUMP.pulleyR, mov.PULLEY.w, 0.012), pulleyMat);
  pumpPulley.position.set(anc.WATER_PUMP.x, anc.WATER_PUMP.y, mov.PULLEY.z);
  part(pumpPulley, 'waterPump');
  const rad = anc.radiatorGeometry();
  part(mesh(rad.core, M('machinedAluminium', 'fixture', temps.radiator, { color: 0x6c7076, roughness: 0.6 })), 'radiator');
  part(mesh(rad.tanks, M('plastic', 'fixture', temps.radiator, { color: 0x1f2124 })), 'radiator');
  part(mesh(anc.hoseGeometry(anc.upperHosePath()), M('rubber', 'fixture', temps.hotHose)), 'hose');
  part(mesh(anc.hoseGeometry(anc.lowerHosePath()), M('rubber', 'fixture', temps.coldHose)), 'hose');
  const fanGeo = anc.fanGeometry();
  part(mesh(fanGeo.shroud, M('plastic', 'fixture', temps.ambient, { color: 0x1c1e21 })), 'fan');
  const fan = new THREE.Group();
  fan.position.set(0, anc.FAN.y, anc.FAN.z);
  root.add(fan);
  mesh(fanGeo.rotor, M('plastic', 'fixture', temps.ambient, { color: 0x2b2e33 }), fan);
  part(fan, 'fan', 'fan', { live: () => (sim.fanSpeed > 0.02 ? `Running at ${(sim.fanSpeed * 100).toFixed(0)} %` : 'Off') });
  const bottle = anc.bottleGeometry();
  part(mesh(bottle.shell, materials.custom({ color: 0xe8eef0, metalness: 0, roughness: 0.3, opacity: 0.32, cut: 0xa9bcc4 }, 'fixture'), root, false), 'bottle', 'bottle', {
    live: () => `${(sim.coolantLevel * 100).toFixed(0)} % of the coolant left`,
  });
  part(mesh(bottle.cap, M('plastic', 'fixture', temps.ambient, { color: 0x15161a })), 'bottle');
  part(mesh(bottle.pipe, M('rubber', 'fixture')), 'bottle');
  const bottleCoolant = mesh(anc.bottleCoolantGeometry(), materials.custom({ color: FLOW.coolant, metalness: 0, roughness: 0.15, opacity: 0.7, cut: FLOW.coolant }, 'fixture'), root, false);
  bottleCoolant.position.y = anc.BOTTLE.y0 + 0.002;
  part(bottleCoolant, 'coolant');

  // ───────────────────────────── belt drive, starter, oil filter ─────────────────────────────
  await ctx.progress('Bolting on the ancillaries');
  const alt = anc.alternatorGeometry();
  part(mesh(alt.body, M('machinedAluminium', 'casing', temps.alternator, { roughness: 0.5 })), 'alternator', 'alternator', {
    live: (u) => (sim.charging ? `Charging, ${formatValue(sim.busVolts, 'voltage', u, 1)}` : 'Not charging'),
  });
  part(mesh(alt.bracket, M('steel', 'casing')), 'alternator');
  const altPulley = mesh(anc.pulleyGeometry(anc.ALTERNATOR.pulleyR, mov.PULLEY.w, 0.008), pulleyMat);
  altPulley.position.set(anc.ALTERNATOR.x, anc.ALTERNATOR.y, mov.PULLEY.z);
  part(altPulley, 'alternator');
  part(mesh(anc.beltGeometry(), M('rubber', 'fixture')), 'belt');
  part(mesh(anc.starterGeometry(), M('paintBlack', 'casing', temps.starter)), 'starter');
  const pinion = new THREE.Group();
  pinion.position.set(anc.STARTER.x, anc.STARTER.y, anc.STARTER.pinionRest);
  mesh(anc.pinionGeometry(), M('brass', 'internal'), pinion);
  root.add(pinion);
  part(pinion, 'starter');
  const filter = anc.oilFilterGeometry();
  part(mesh(filter.can, M('paintBlue', 'casing', temps.oil)), 'oilFilter');
  part(mesh(filter.base, M('castAluminium', 'casing', temps.oil)), 'oilFilter');

  // ───────────────────────────── clutch release ─────────────────────────────
  const frame = std.clutchFrameGeometry();
  part(mesh(frame.frame, M('standSteel', 'fixture', temps.ambient, { color: 0x4a5058 })), 'clutchFrame');
  part(mesh(frame.quill, M('steel', 'fixture')), 'releaseBearing');
  const releaseBearing = mesh(mov.releaseBearingGeometry(), M('steel', 'fixture', temps.clutch, { color: 0xb0b5bb, roughness: 0.3 }));
  releaseBearing.position.z = mov.CLUTCH.releaseZ;
  part(releaseBearing, 'releaseBearing');
  const fork = new THREE.Group();
  fork.position.set(std.FORK.x, std.FORK.y, std.FORK.z);
  root.add(fork);
  mesh(std.forkGeometry(), M('steel', 'fixture', temps.ambient, { color: 0x6b7178 }), fork);
  part(fork, 'fork', 'fork', { live: () => (sim.inputs.clutch > 0.02 ? `Pedal ${(sim.inputs.clutch * 100).toFixed(0)} % down` : 'Pedal up: clutch engaged') });
  part(mesh(std.clutchCableGeometry(), M('rubber', 'fixture')), 'clutchCable');

  // ───────────────────────────── test bed ─────────────────────────────
  await ctx.progress('Coupling the dynamometer');
  part(mesh(std.bedGeometry(), M('standSteel', 'fixture')), 'bed');
  const mounts = std.mountGeometry();
  part(mesh(mounts.struts, M('standSteel', 'fixture', temps.ambient, { color: 0x4a5058 })), 'mount');
  part(mesh(mounts.rubbers, M('rubber', 'fixture')), 'mount');
  const dyno = std.dynoHousingGeometry();
  part(mesh(dyno.housing, M('paintBlue', 'fixture', temps.dyno)), 'dyno', 'dyno', {
    live: (u) => `Absorbing ${formatValue(Math.max(0, sim.dynoTorque * sim.omegaD), 'power', u)}`,
  });
  part(mesh(dyno.coils, M('copper', 'fixture', temps.dyno)), 'dyno');
  part(mesh(dyno.arm, M('paintYellow', 'fixture')), 'loadCell');
  part(mesh(std.dynoCradleGeometry(), M('standSteel', 'fixture')), 'dyno');
  const cell = std.loadCellGeometry();
  part(mesh(cell.link, M('steel', 'fixture')), 'loadCell');
  part(mesh(cell.cell, M('machinedAluminium', 'fixture')), 'loadCell', 'loadCell', {
    live: (u) => `${formatValue(Math.abs(sim.dynoTorque) / std.DYNO.arm, 'force', u)} on the arm`,
  });
  part(mesh(std.shaftGuardGeometry(), M('paintYellow', 'fixture')), 'guard');

  const tank = std.tankGeometry();
  part(mesh(tank.shell, materials.custom({ color: 0xdfe7ea, metalness: 0, roughness: 0.25, opacity: 0.32, cut: 0x9fb3bb }, 'fixture'), root, false), 'tank', 'tank', {
    live: (u) => `${formatValue(Math.max(0, sim.tank), 'volume', u, 1)} of fuel`,
  });
  part(mesh(tank.cap, M('paintRed', 'fixture')), 'tank');
  part(mesh(tank.pump, M('steel', 'fixture')), 'fuelPump', 'fuelPump', { live: () => (sim.pumpOn ? 'Running' : 'Off') });
  part(mesh(tank.frame, M('standSteel', 'fixture')), 'bed');
  const tankFuel = mesh(std.tankFuelGeometry(), materials.custom({ color: FLOW.fuel, metalness: 0, roughness: 0.1, opacity: 0.6, cut: FLOW.fuel }, 'fixture'), root, false);
  tankFuel.position.y = std.TANK_FUEL.floor;
  part(tankFuel, 'fuel');
  part(mesh(std.fuelLineGeometry(), M('machinedAluminium', 'fixture', temps.ambient, { roughness: 0.38 })), 'fuelLine');

  const batt = std.batteryGeometry();
  part(mesh(batt.case, M('plastic', 'fixture', temps.ambient, { color: 0x1b2430 })), 'battery', 'battery', { live: (u) => `${formatValue(sim.soc, 'percent', u)} charged` });
  part(mesh(batt.posts, M('brass', 'fixture')), 'battery');
  part(mesh(batt.tray, M('standSteel', 'fixture')), 'bed');
  const cables = std.cablePaths();
  part(mesh(sweepRod(cables.positive, 0.007, 60, 8), M('paintRed', 'fixture', temps.ambient, { color: 0x8f1d18, roughness: 0.6, cut: 0x8f1d18 })), 'cable');
  part(mesh(sweepRod(cables.earth, 0.007, 40, 8), M('rubber', 'fixture')), 'cable');
  const ecu = std.ecuGeometry();
  part(mesh(ecu.box, M('machinedAluminium', 'fixture', temps.ambient, { roughness: 0.45 })), 'ecu', 'ecu', {
    live: () => (!sim.ecuOn ? 'No power' : sim.milCode ? `Fault code ${sim.milCode}` : sim.closedLoop ? 'Closed loop' : 'Open loop'),
  });
  part(mesh(ecu.post, M('standSteel', 'fixture')), 'bed');
  part(mesh(std.loomGeometry(), M('rubber', 'fixture', temps.ambient, { color: 0x1c1c20 })), 'loom');

  // the force on the torque arm
  const force = makeForceArrow();
  force.group.position.set(std.DYNO.arm, 0, (std.DYNO.z0 + std.DYNO.z1) / 2);
  root.add(force.group);

  // ───────────────────────────── name tags ─────────────────────────────
  const T = ind.TURBO;
  tag(v3(0.1, 0.1, -0.12), 'block');
  tag(v3(0, blk.PAN.deep + 0.02, -0.15), 'pan');
  tag(v3(0.06, lay.HEAD.top - 0.005, -0.2), 'head');
  tag(v3(0, blk.COVER.y0 + blk.COVER.height + 0.005, -0.12), 'camCover');
  tag(v3(0.03, blk.COIL.top, CYL_Z[1]), 'coil');
  tag(v3(0, 0.03, 0.02), 'crankshaft');
  tag(v3(lay.CAM_AXIS.intake.x, lay.CAM_AXIS.intake.y + 0.025, -0.05), 'intakeCam');
  tag(v3(lay.CAM_AXIS.exhaust.x, lay.CAM_AXIS.exhaust.y + 0.025, 0.05), 'exhaustCam');
  tag(v3(0, 0.2, blk.FRONT_COVER.z1), 'timingChain');
  tag(v3((ind.PLENUM.x0 + ind.PLENUM.x1) / 2, ind.PLENUM.y1 + 0.01, -0.05), 'manifold');
  tag(v3(ind.THROTTLE.x, ind.THROTTLE.y + 0.05, ind.THROTTLE.z1), 'throttle');
  tag(v3((ind.AIRBOX.x0 + ind.AIRBOX.x1) / 2, ind.AIRBOX.y1 + 0.01, ind.AIRBOX.z1), 'airBox');
  tag(v3(ind.INTERCOOLER.x - 0.06, ind.INTERCOOLER.y1 + 0.01, ind.INTERCOOLER.z), 'intercooler');
  tag(v3(T.x - 0.06, T.y + 0.02, T.zT - 0.03), 'turbine');
  tag(v3(T.x - 0.06, T.y + 0.02, T.zC + 0.03), 'compressor');
  tag(v3(lay.RAIL.x, lay.RAIL.y + 0.015, -0.12), 'rail');
  tag(v3(ind.HP_PUMP.x, ind.HP_PUMP.y1 + 0.01, ind.HP_PUMP.z), 'hpPump');
  tag(v3(-0.12, lay.PORT_FLANGE.exhaust.y + 0.03, 0.12), 'exhaustManifold');
  tag(v3(tur.CAT.x, tur.CAT.y + 0.07, (tur.CAT.z0 + tur.CAT.z1) / 2), 'converter');
  tag(v3(tur.SILENCER.x, tur.SILENCER.y + 0.09, (tur.SILENCER.z0 + tur.SILENCER.z1) / 2), 'silencer');
  tag(v3(anc.WATER_PUMP.x, anc.WATER_PUMP.y + 0.04, mov.PULLEY.z + 0.02), 'waterPump');
  tag(v3(0.2, anc.RADIATOR.y1 + 0.02, anc.RADIATOR.z), 'radiator');
  tag(v3(0, anc.FAN.y, anc.FAN.z - 0.07), 'fan');
  tag(v3(anc.BOTTLE.x, anc.BOTTLE.y0 + anc.BOTTLE.h + 0.03, anc.BOTTLE.z), 'bottle');
  tag(v3(anc.ALTERNATOR.x + 0.02, anc.ALTERNATOR.y + 0.07, anc.ALTERNATOR.z1), 'alternator');
  tag(v3(anc.STARTER.x + 0.03, anc.STARTER.y - 0.05, -0.14), 'starter');
  tag(v3(anc.OIL_FILTER.x + anc.OIL_FILTER.length, anc.OIL_FILTER.y - 0.04, anc.OIL_FILTER.z), 'oilFilter');
  tag(v3(0, 0.185, mov.FLYWHEEL.z), 'flywheel');
  tag(v3(0.1, -0.14, mov.CLUTCH.coverZ1), 'clutchCover');
  tag(v3(0, std.DYNO.r + 0.02, (std.DYNO.z0 + std.DYNO.z1) / 2), 'dyno');
  tag(v3(std.DYNO.arm + 0.03, -0.12, (std.DYNO.z0 + std.DYNO.z1) / 2), 'loadCell');
  tag(v3(std.TANK.x, std.TANK.y + std.TANK.h / 2 + 0.04, std.TANK.z), 'tank');
  tag(v3(std.BATTERY.x, std.BATTERY.y + std.BATTERY.h / 2 + 0.04, std.BATTERY.z), 'battery');
  tag(v3(std.ECU.x, std.ECU.y + std.ECU.h / 2 + 0.02, std.ECU.z), 'ecu');

  return {
    root,
    kit,
    cylinders,
    rotor,
    driven,
    intakeCam,
    intakeDrive,
    exhaustCam,
    chain,
    plunger,
    throttle,
    turboRotor,
    wastegate,
    wgLever,
    wgRod,
    diverter,
    pumpPulley,
    altPulley,
    fan,
    pinion,
    releaseBearing,
    fork,
    oil,
    tankFuel,
    bottleCoolant,
    force,
  };
}
