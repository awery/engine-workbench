import * as THREE from 'three';
import { boltCircle, box, merge, sweepRod, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import type { BenchContext } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { type GasShared, type GasUniforms, makeGasMaterial } from '../../shared/cylinderGas';
import { FLOW, RigKit, makeForceArrow } from '../../shared/rigkit';
import * as anc from '../model/ancillaries';
import * as blk from '../model/block';
import * as exh from '../model/exhaust';
import * as ind from '../model/induction';
import * as lay from '../model/layout';
import * as mov from '../model/moving';
import * as std from '../model/stand';
import { BANK, CAM_Y, CYL_Z, DECK, EXHAUST, INTAKE, N_CYL, VALVE_TILT, type ValveSpec } from '../params';
import { PART_TEXT } from '../partsInfo';
import type { V8Sim } from '../sim';

type TempFn = (s: V8Sim) => number;

const K = 273.15;
const mean = (s: V8Sim, bank: number, f: (i: number) => number): number => {
  let t = 0;
  for (let k = 0; k < 4; k++) t += f(lay.cylAt(bank, k));
  return t / 4;
};

/** What the view keeps track of that the simulation does not, for the thermal picture. */
export const viewHeat = { dyno: 0 };

/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: (s: V8Sim) => s.amb.T - K,
  coolant: (s: V8Sim) => s.Tcool - K,
  oil: (s: V8Sim) => s.Toil - K,
  block: (s: V8Sim) => 0.85 * s.Tcool + 0.15 * s.Toil - K,
  head: (bank: number) => (s: V8Sim) => 0.45 * mean(s, bank, (i) => s.cyl[i].Th) + 0.55 * s.Tcool - K,
  cover: (s: V8Sim) => 0.55 * s.Tcool + 0.45 * s.Toil - K,
  chamber: (i: number) => (s: V8Sim) => s.cyl[i].Th - K,
  piston: (i: number) => (s: V8Sim) => s.cyl[i].Th + 0.3 * (s.cyl[i].Th - s.Tcool) - K,
  intakeValve: (i: number) => (s: V8Sim) => s.Tman + 0.6 * (s.cyl[i].Th - s.Tman) - K,
  exhaustValve: (i: number) => (s: V8Sim) => 0.5 * s.cyl[i].Th + 0.5 * Math.max(s.cyl[i].Tport, s.cyl[i].Th) + 0.3 * (s.Tegt[BANK[i]] - s.cyl[i].Th) - K,
  manifold: (bank: number) => (s: V8Sim) => s.Tpipe[bank] - K,
  converter: (bank: number) => (s: V8Sim) => s.amb.T + 0.75 * (s.Tpipe[bank] - s.amb.T) - K,
  pipe: (bank: number) => (s: V8Sim) => s.amb.T + 0.55 * (s.Tpipe[bank] - s.amb.T) - K,
  silencer: (bank: number) => (s: V8Sim) => s.amb.T + 0.3 * (s.Tpipe[bank] - s.amb.T) - K,
  intake: (s: V8Sim) => 0.6 * s.Tman + 0.4 * (s.amb.T + 0.35 * (s.Tcool - s.amb.T)) - K,
  hotHose: (s: V8Sim) => s.amb.T + (0.2 + 0.8 * s.thermostat) * (s.Tcool - s.amb.T) - K,
  radiator: (s: V8Sim) => s.amb.T + s.thermostat * (0.75 - 0.25 * s.fanSpeed) * (s.Tcool - s.amb.T) - K,
  coldHose: (s: V8Sim) => s.amb.T + s.thermostat * (0.6 - 0.3 * s.fanSpeed) * (s.Tcool - s.amb.T) - K,
  starter: (s: V8Sim) => s.amb.T - K + 80 * s.starterHeat,
  alternator: (s: V8Sim) => s.amb.T - K + (s.charging ? 30 : 0),
  dyno: (s: V8Sim) => s.amb.T - K + viewHeat.dyno,
} satisfies Record<string, TempFn | ((i: number) => TempFn)>;

export interface ValveRig {
  kind: 'intake' | 'exhaust';
  spec: ValveSpec;
  valve: THREE.Mesh;
  spring: THREE.Mesh;
  retainer: THREE.Mesh;
  rocker: THREE.Mesh;
  pushrod: THREE.Mesh;
  lifter: THREE.Mesh;
  /** position of the push rod along the bank, in the cylinder frame */
  zRod: number;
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
  kit: RigKit<V8Sim>;
  cylinders: CylinderRig[];
  /** everything on the crankshaft, from the pulley to the dynamometer's rotor */
  rotor: THREE.Group;
  cam: THREE.Group;
  chain: THREE.InstancedMesh;
  throttle: THREE.Group;
  pumpPulley: THREE.Mesh;
  altPulley: THREE.Mesh;
  belt: THREE.Mesh;
  fan: THREE.Group;
  pinion: THREE.Group;
  oil: THREE.Mesh;
  tankFuel: THREE.Mesh;
  bottleCoolant: THREE.Mesh;
  /** the force on the dynamometer's torque arm */
  force: ReturnType<typeof makeForceArrow>;
  /** centre lines of the eight plug leads, in engine coordinates */
  leadPaths: THREE.Vector3[][];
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
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: V8Sim, shared: GasShared): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'v8-crossplane';
  const kit = new RigKit<V8Sim>(ctx, materials, sim, root, PART_TEXT, temps.ambient);
  const { M, mesh, part, tag, liveTemp } = kit;
  const bankName = (b: number) => (b === 0 ? 'left' : 'right');

  // ───────────────────────────── block and pan ─────────────────────────────
  await ctx.progress('Casting the cylinder block');
  const blockMat = M('castAluminium', 'casing', temps.block);
  part(mesh(blk.blockGeometry(), blockMat), 'block', 'block', { live: liveTemp('Coolant', temps.coolant) });
  part(mesh(blk.panGeometry(), M('castAluminium', 'casing', temps.oil, { color: 0x8a8f95 })), 'pan', 'pan', {
    live: (u) => `${formatValue(sim.oilQty, 'volume', u, 1)} of oil at ${formatValue(sim.Toil - K, 'temperature', u)}`,
  });
  part(mesh(blk.valleyCoverGeometry(), M('machinedAluminium', 'casing', temps.block, { roughness: 0.5 })), 'valleyCover');
  part(mesh(blk.frontCoverGeometry(), M('castAluminium', 'casing', temps.oil, { color: 0xa3a7ab })), 'frontCover');
  part(mesh(mov.mainBearingGeometry(), M('bronze', 'casing', temps.oil)), 'mainBearing');

  const coolantMat = materials.custom({ color: FLOW.coolant, metalness: 0, roughness: 0.2, opacity: 0.55, cut: FLOW.coolant }, 'fluid');
  const jackets = merge(Array.from({ length: N_CYL }, (_, i) => blk.jacketCoolantGeometry(i)));
  part(mesh(jackets, coolantMat, root, false), 'coolant');

  const oilMat = materials.custom({ color: 0xb07c12, metalness: 0, roughness: 0.15, opacity: 0.82, cut: 0xb07c12 }, 'fluid');
  const pool = blk.OIL_POOL;
  const oil = mesh(box(pool.width - 0.002, 1, pool.z1 - pool.z0 - 0.002).translate(0, 0.5, (pool.z0 + pool.z1) / 2), oilMat, root, false);
  oil.position.y = pool.floor;
  part(oil, 'oil');
  const pump = blk.oilPumpGeometry();
  part(mesh(pump.body, M('castAluminium', 'internal', temps.oil, { color: 0xaab0b6 })), 'oilPump');
  part(mesh(merge([pump.pickup, blk.strainerGeometry()]), M('steel', 'internal', temps.oil)), 'oilPickup');

  // ───────────────────────────── rotating assembly ─────────────────────────────
  await ctx.progress('Forging the crankshaft');
  const rotor = new THREE.Group();
  root.add(rotor);
  part(mesh(mov.crankshaftGeometry(), M('steel', 'internal', temps.oil), rotor), 'crankshaft');
  const sprocketMat = M('darkSteel', 'internal', temps.oil);
  part(mesh(mov.crankSprocketGeometry(), sprocketMat, rotor).translateZ(mov.CHAIN.z), 'timingChain');
  part(mesh(mov.damperGeometry(), M('darkSteel', 'fixture', temps.ambient, { roughness: 0.5 }), rotor), 'damper');
  part(mesh(mov.flywheelGeometry(), M('darkSteel', 'fixture'), rotor).translateZ(mov.FLYWHEEL.z), 'flywheel');
  const shaft = std.driveShaftGeometry();
  part(mesh(shaft.shaft, M('steel', 'fixture'), rotor), 'driveShaft');
  part(mesh(shaft.couplings, M('rubber', 'fixture'), rotor), 'driveShaft');
  part(mesh(std.dynoRotorGeometry(), M('barrelSteel', 'fixture', temps.dyno), rotor).translateZ((std.DYNO.z0 + std.DYNO.z1) / 2), 'dynoRotor');

  const cam = new THREE.Group();
  cam.position.set(0, CAM_Y, 0);
  root.add(cam);
  part(mesh(mov.camshaftGeometry(), M('steel', 'internal', temps.oil), cam), 'camshaft');
  part(mesh(mov.camSprocketGeometry(), sprocketMat, cam).translateZ(mov.CHAIN.z), 'timingChain');
  const chain = new THREE.InstancedMesh(mov.chainLinkGeometry(), M('steel', 'internal', temps.oil, { color: 0x8d9299 }), mov.CHAIN.links);
  chain.position.z = mov.CHAIN.z;
  chain.frustumCulled = false;
  chain.castShadow = true;
  root.add(chain);
  part(chain, 'timingChain');

  // ───────────────────────────── heads ─────────────────────────────
  await ctx.progress('Casting the cylinder heads');
  const headGeo = blk.headGeometry();
  const coverGeo = blk.valveCoverGeometry();
  const gasketGeo = blk.headGasketGeometry();
  const coils = blk.coilsGeometry();
  const gasketMat = M('darkSteel', 'casing', temps.block);
  const coilMat = M('plastic', 'casing', temps.cover, { color: 0x24272b });
  for (const bank of [0, 1]) {
    const g = new THREE.Group();
    g.position.set(0, 0, lay.BANK_Z[bank]);
    g.quaternion.copy(lay.bankQuaternion(bank));
    root.add(g);
    const n = bank + 1;
    part(mesh(headGeo, M('castAluminium', 'casing', temps.head(bank), { color: 0xa6a9ad }), g), 'head', `head${n}`, {
      name: `Cylinder head, ${bankName(bank)} bank`,
      live: liveTemp('Metal', temps.head(bank)),
    });
    part(mesh(gasketGeo, gasketMat, g), 'headGasket');
    part(mesh(coverGeo, M('paintGrey', 'casing', temps.cover), g), 'valveCover');
    part(mesh(coils.bodies, coilMat, g), 'coil');
    part(mesh(coils.outlets, coilMat, g), 'coil');
  }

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
  const rockerGeo = mov.rockerGeometry();
  const pushrodGeo = mov.pushRodGeometry();
  const lifterGeo = mov.lifterGeometry();
  const plug = blk.sparkPlugGeometry();
  const leadLocal = blk.plugLeadPath();
  const leadGeo = merge([sweepRod(leadLocal, 0.0034, 30, 8), sweepRod([plug.terminal.clone().addScaledVector(lay.PLUG.dir, -0.006), plug.terminal.clone().addScaledVector(lay.PLUG.dir, 0.016)], 0.0062, 1, 8)]);
  const sweptGeo = mov.sweptGasGeometry(lay.RB - 0.0007);
  const capGeo = lay.chamberGeometry(lay.RB - 0.0007, DECK + 0.0004, 0.0004, false);
  const sparkTex = sparkTexture();

  const ringMat = M('darkSteel', 'internal', temps.oil);
  const pinMat = M('steel', 'internal', temps.oil);
  const rodMat = M('steel', 'internal', temps.oil, { color: 0xb4b8be, roughness: 0.4 });
  const springMat = M('darkSteel', 'internal', temps.oil);
  const rockerMat = M('steel', 'internal', temps.oil, { roughness: 0.38 });
  const pushrodMat = M('machinedAluminium', 'internal', temps.oil);
  const lifterMat = M('steel', 'internal', temps.oil, { color: 0x9aa0a8 });
  const insulatorMat = M('ceramic', 'internal');
  const leadMat = M('paintBlue', 'casing', temps.ambient, { color: 0x2c4f86, roughness: 0.6, cut: 0x2c4f86 });

  const cylinders: CylinderRig[] = [];
  const leadPaths: THREE.Vector3[][] = [];
  for (let i = 0; i < N_CYL; i++) {
    const n = i + 1;
    const group = new THREE.Group();
    group.position.set(0, 0, CYL_Z[i]);
    group.quaternion.copy(lay.bankQuaternion(BANK[i]));
    root.add(group);

    const chamber = temps.chamber(i);
    mesh(guideGeo, M('bronze', 'casing', chamber), group);
    mesh(seatGeo, M('darkSteel', 'casing', chamber), group);
    const plugMat = M('steel', 'internal', chamber, { color: 0xaeb2b8, roughness: 0.35 });
    part(mesh(plug.shell, plugMat, group), 'sparkPlug');
    part(mesh(plug.insulator, insulatorMat, group), 'sparkPlug');
    part(mesh(leadGeo, leadMat, group), 'plugLead');
    leadPaths.push(leadLocal.map((p) => lay.cylToEngine(i, p)));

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
      const mat = kind === 'intake' ? M('steel', 'internal', temps.intakeValve(i), { color: 0xb9bdc3, roughness: 0.35 }) : M('stainless', 'internal', temps.exhaustValve(i), { color: 0x8d8780 }, true);
      const valve = mesh(valveGeo[kind], mat, group);
      valve.rotation.z = VALVE_TILT;
      valve.position.copy(lay.valveHead(spec));
      part(valve, kind === 'intake' ? 'intakeValve' : 'exhaustValve');
      const spring = mesh(springGeo, springMat, group);
      spring.rotation.z = VALVE_TILT;
      spring.position.copy(lay.onValveAxes(lay.VALVE.seat, 0, spec.z));
      part(spring, 'valveSpring');
      const retainer = mesh(retainerGeo, pinMat, group);
      retainer.rotation.z = VALVE_TILT;
      const zRod = lay.rodZ(spec);
      const rocker = mesh(rockerGeo, rockerMat, group);
      rocker.position.set(lay.ROCKER_PIVOT.x, lay.ROCKER_PIVOT.y, (spec.z + zRod) / 2);
      part(rocker, 'rocker');
      const pushrod = mesh(pushrodGeo, pushrodMat, group);
      part(pushrod, 'pushrod');
      const lifter = mesh(lifterGeo, lifterMat, group);
      lifter.rotation.z = lay.LIFTER_ANGLE;
      part(lifter, 'lifter');
      valves.push({ kind, spec, valve, spring, retainer, rocker, pushrod, lifter, zRod });
    }

    // the charge: one surface in two pieces, the part the piston sweeps and the wedge in the head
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
  part(mesh(ind.throttleBodyGeometry(), M('castAluminium', 'casing', temps.intake, { color: 0xaab0b6, roughness: 0.5 })), 'throttle');
  const throttle = new THREE.Group();
  throttle.position.set(0, ind.THROTTLE.y, (ind.THROTTLE.z0 + ind.THROTTLE.z1) / 2);
  root.add(throttle);
  mesh(ind.throttlePlateGeometry(), M('brass', 'internal', temps.intake), throttle);
  part(throttle, 'throttle', 'throttle', { live: () => `${(sim.plate * 100).toFixed(0)} % open` });
  const duct = ind.ductGeometry();
  part(mesh(duct.duct, M('rubber', 'fixture', temps.ambient, { color: 0x202225 })), 'airDuct');
  part(mesh(duct.meter, M('plastic', 'fixture')), 'airMeter', 'airMeter', { live: (u) => `${formatValue(Math.max(0, sim.airFlow), 'gramFlow', u)} of air` });
  const airBox = ind.airBoxGeometry();
  part(mesh(airBox.shell, M('plastic', 'fixture', temps.ambient, { color: 0x26292d })), 'airBox');
  part(mesh(airBox.element, M('filterPaper', 'fixture')), 'airFilter');

  part(mesh(ind.fuelRailGeometry(), M('machinedAluminium', 'casing', temps.intake, { roughness: 0.4 })), 'fuelRail', 'fuelRail', {
    live: (u) => `${formatValue(sim.fuelPressure, 'pressure', u, 1)}`,
  });
  const injectorMat = M('plastic', 'casing', temps.intake, { color: 0x1d4f3f });
  for (let i = 0; i < N_CYL; i++) part(mesh(ind.injectorGeometry(i), injectorMat), 'injector');

  // ───────────────────────────── exhaust ─────────────────────────────
  await ctx.progress('Welding the exhaust manifolds');
  for (const bank of [0, 1]) {
    const n = bank + 1;
    part(mesh(exh.manifoldGeometry(bank), M('stainless', 'casing', temps.manifold(bank), {}, true)), 'exhaustManifold', `exhaustManifold${n}`, {
      name: `Exhaust manifold, ${bankName(bank)} bank`,
      live: (u) => `Gas ${formatValue(sim.Tegt[bank] - K, 'temperature', u)}`,
    });
    part(mesh(exh.lambdaSensorGeometry(bank), M('steel', 'casing', temps.manifold(bank))), 'lambdaSensor', `lambdaSensor${n}`, {
      live: () => (sim.running ? `Lambda ${(1 / Math.max(0.05, sim.phiSensed[bank])).toFixed(2)}` : 'Engine stopped'),
    });
    const p = exh.pipeGeometry(bank);
    part(mesh(p.pipe, M('stainless', 'fixture', temps.pipe(bank), { color: 0x8a857e })), 'exhaustPipe');
    part(mesh(p.converter, M('stainless', 'fixture', temps.converter(bank), { color: 0x9a948a }, true)), 'converter');
    part(mesh(p.brick, M('ceramic', 'fixture', temps.converter(bank), { color: 0xcfc6b0 }, true)), 'converter');
    part(mesh(p.silencer, M('stainless', 'fixture', temps.silencer(bank), { color: 0x8f8a82 })), 'silencer');
  }

  // ───────────────────────────── cooling ─────────────────────────────
  await ctx.progress('Plumbing the cooling system');
  const wp = anc.waterPumpGeometry();
  part(mesh(wp.body, M('castAluminium', 'casing', temps.coolant, { color: 0xa9adb2 })), 'waterPump');
  part(mesh(wp.housing, M('castAluminium', 'casing', temps.coolant, { color: 0xb3b7bb })), 'thermostat', 'thermostat', {
    live: () => (sim.thermostat > 0.98 ? 'Fully open' : sim.thermostat < 0.02 ? 'Shut' : `${(sim.thermostat * 100).toFixed(0)} % open`),
  });
  const pulleyMat = M('darkSteel', 'fixture', temps.ambient, { roughness: 0.5 });
  const withBolts = (r: number, z: number) => boltCircle(3, r, 0.005, 0.006, z).rotateY(-Math.PI / 2);
  const pumpPulley = mesh(merge([anc.pulleyGeometry(anc.WATER_PUMP.pulleyR, mov.PULLEY.w, 0.012), withBolts(0.028, mov.PULLEY.w / 2 + 0.002)]), pulleyMat);
  pumpPulley.position.set(0, anc.WATER_PUMP.y, mov.PULLEY.z);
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
  const altPulley = mesh(merge([anc.pulleyGeometry(anc.ALTERNATOR.pulleyR, mov.PULLEY.w, 0.008), withBolts(0.014, mov.PULLEY.w / 2 + 0.002)]), pulleyMat);
  altPulley.position.set(anc.ALTERNATOR.x, anc.ALTERNATOR.y, mov.PULLEY.z);
  part(altPulley, 'alternator');
  const belt = mesh(anc.beltGeometry(), M('rubber', 'fixture'));
  part(belt, 'belt');
  part(mesh(anc.starterGeometry(), M('paintBlack', 'casing', temps.starter)), 'starter');
  const pinion = new THREE.Group();
  pinion.position.set(anc.STARTER.x, anc.STARTER.y, anc.STARTER.pinionRest);
  mesh(anc.pinionGeometry(), M('brass', 'internal'), pinion);
  root.add(pinion);
  part(pinion, 'starter');
  const filter = anc.oilFilterGeometry();
  part(mesh(filter.can, M('paintBlue', 'casing', temps.oil)), 'oilFilter');
  part(mesh(filter.base, M('castAluminium', 'casing', temps.oil)), 'oilFilter');

  // ───────────────────────────── test bed ─────────────────────────────
  await ctx.progress('Coupling the dynamometer');
  part(mesh(std.bedGeometry(), M('standSteel', 'fixture')), 'bed');
  const mounts = std.mountGeometry();
  part(mesh(mounts.struts, M('standSteel', 'fixture', temps.ambient, { color: 0x4a5058 })), 'mount');
  part(mesh(mounts.rubbers, M('rubber', 'fixture')), 'mount');
  const dyno = std.dynoHousingGeometry();
  part(mesh(dyno.housing, M('paintBlue', 'fixture', temps.dyno)), 'dyno', 'dyno', {
    live: (u) => `Absorbing ${formatValue(Math.max(0, sim.dynoTorque * sim.omega), 'power', u)}`,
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
  const E = (cyl: number, x: number, y: number, z = 0) => lay.cylToEngine(cyl, v3(x, y, z));
  tag(v3(0.15, 0.04, 0.26), 'block');
  tag(v3(0, blk.PAN.deep + 0.03, -0.26), 'pan');
  tag(E(0, lay.D0 + 0.05, -0.075, 0.07), 'head', 'head1', 'Cylinder head');
  tag(lay.toEngine(1, lay.onValveAxes(lay.VALVE.seat + blk.COVER.height + 0.045, 0.06, -0.1)), 'valveCover');
  tag(lay.toEngine(0, lay.onValveAxes(lay.VALVE.seat + blk.COVER.height + 0.04, blk.COIL.n, 0.18)), 'coil');
  tag(v3(0, 0.03, 0.02), 'crankshaft');
  tag(v3(0, CAM_Y + 0.02, -0.12), 'camshaft');
  tag(v3(0, 0.215, blk.FRONT_COVER.z1), 'timingChain');
  tag(v3(0, ind.PLENUM.y1 + 0.01, -0.05), 'manifold');
  tag(v3(0, ind.THROTTLE.y + 0.06, ind.THROTTLE.z1), 'throttle');
  tag(v3((ind.AIRBOX.x0 + ind.AIRBOX.x1) / 2, ind.AIRBOX.y1 + 0.01, ind.AIRBOX.z1), 'airBox');
  tag(v3(ind.RAIL.x, ind.RAIL.y + 0.015, -0.12), 'fuelRail');
  tag(exh.collectorCentre(0).add(v3(0.04, 0, 0.02)), 'exhaustManifold', 'exhaustManifold1', 'Exhaust manifold');
  tag(v3(-exh.PIPE.x, exh.PIPE.y + 0.07, (exh.PIPE.catZ[0] + exh.PIPE.catZ[1]) / 2), 'converter');
  tag(v3(exh.PIPE.x, exh.PIPE.y + 0.09, (exh.PIPE.silencerZ[0] + exh.PIPE.silencerZ[1]) / 2), 'silencer');
  tag(v3(0, anc.WATER_PUMP.y + 0.02, mov.PULLEY.z + 0.02), 'waterPump');
  tag(v3(0.2, anc.RADIATOR.y1 + 0.02, anc.RADIATOR.z), 'radiator');
  tag(v3(0, anc.FAN.y, anc.FAN.z - 0.07), 'fan');
  tag(v3(anc.BOTTLE.x, anc.BOTTLE.y0 + anc.BOTTLE.h + 0.03, anc.BOTTLE.z), 'bottle');
  tag(v3(anc.ALTERNATOR.x + 0.02, anc.ALTERNATOR.y + 0.07, anc.ALTERNATOR.z1), 'alternator');
  tag(v3(anc.STARTER.x - 0.04, anc.STARTER.y - 0.05, -0.16), 'starter');
  tag(v3(anc.OIL_FILTER.x, blk.PAN.shallow - 0.11, anc.OIL_FILTER.z), 'oilFilter');
  tag(v3(0, 0.17, mov.FLYWHEEL.z), 'flywheel');
  tag(v3(0, std.DYNO.r + 0.02, (std.DYNO.z0 + std.DYNO.z1) / 2), 'dyno');
  tag(v3(std.DYNO.arm + 0.03, -0.12, (std.DYNO.z0 + std.DYNO.z1) / 2), 'loadCell');
  tag(v3(std.TANK.x, std.TANK.y + std.TANK.h / 2 + 0.04, std.TANK.z), 'tank');
  tag(v3(std.BATTERY.x, std.BATTERY.y + std.BATTERY.h / 2 + 0.04, std.BATTERY.z), 'battery');
  tag(v3(std.ECU.x, std.ECU.y + std.ECU.h / 2 + 0.02, std.ECU.z), 'ecu');

  return { root, kit, cylinders, rotor, cam, chain, throttle, pumpPulley, altPulley, belt, fan, pinion, oil, tankFuel, bottleCoolant, force, leadPaths };
}
