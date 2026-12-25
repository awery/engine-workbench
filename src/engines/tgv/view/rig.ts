import * as THREE from 'three';
import { merge } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import type { BenchContext, UnitSystem } from '../../../core/types';
import { ForceArrow } from '../../shared/forceArrow';
import { RigKit } from '../../shared/rigkit';
import * as g from '../model/bogie';
import * as b from '../model/body';
import * as e from '../model/electrics';
import * as l from '../model/layout';
import * as p from '../model/plant';
import { PART_TEXT } from '../partsInfo';
import type { TgvSim } from '../sim';
import { amps, heat, power, volts } from './format';
import { liveryTexture, liveryUv } from './livery';

type TempFn = (s: TgvSim) => number;
const oat = (s: TgvSim) => s.inputs.oat;
const mix = (a: TempFn, w: number, z: TempFn): TempFn => (s) => a(s) + w * (z(s) - a(s));
const cell = (i: number): TempFn => (s) => oat(s) + (s.mode === 'drive' ? 0.045 * s.blocks[i].amps : 0);
/** Temperatures of the parts in deg C, for the thermal view. */
export const temps = {
  oat,
  cab: () => 21,
  motor: (i: number): TempFn => (s) => s.blocks[i].motorT,
  frame: (i: number): TempFn => mix(oat, 0.55, (s) => s.blocks[i].motorT),
  grid: (i: number): TempFn => (s) => s.blocks[i].gridT,
  tank: mix(oat, 0.8, (s) => s.trafoT),
  winding: (s: TgvSim) => s.trafoT,
  cell,
  fins: (i: number): TempFn => mix(oat, 0.6, cell(i)),
  gears: mix(oat, 0.25, (s) => 15 + 0.9 * Math.abs(s.v)),
  wheels: mix(oat, 0.5, (s) => s.discT),
};

/** What turns with one axle, all in the frame of that axle. */
export interface AxleRig {
  turn: number;
  wheels: THREE.Group;
  shaft: THREE.Group;
  motor: THREE.Group;
}
export interface PantoRig {
  lower: THREE.Group;
  upper: THREE.Group;
  pan: THREE.Group;
  arc: THREE.Sprite;
}
export interface Rig {
  root: THREE.Group;
  kit: RigKit<TgvSim>;
  axles: AxleRig[];
  rollers: THREE.Group[];
  pantos: PantoRig[];
  blade: THREE.Group;
  handwheel: THREE.Group;
  fans: THREE.Group[];
  /** cells of each rack: two rows of thyristors, two of diodes */
  cells: THREE.MeshPhysicalMaterial[][];
  lampMats: THREE.MeshPhysicalMaterial[];
  hullMat: THREE.MeshPhysicalMaterial;
  livery: THREE.Texture;
  /** sparks at the brushes of the first motor */
  sparks: THREE.Sprite[];
  sparkMat: THREE.SpriteMaterial;
  arcMat: THREE.SpriteMaterial;
  /** the light round an arc, white in the middle and blue at the edge */
  flash: THREE.Texture;
  pull: ForceArrow;
}

function flashTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.08, 'rgba(240,246,255,1)');
  grad.addColorStop(0.2, 'rgba(150,190,255,0.55)');
  grad.addColorStop(0.5, 'rgba(90,130,255,0.13)');
  grad.addColorStop(1, 'rgba(70,100,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  // a few fine rays
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    const far = 18 + 36 * Math.abs(Math.sin(i * 5.1));
    const ray = g.createLinearGradient(64, 64, 64 + Math.cos(a) * far, 64 + Math.sin(a) * far);
    ray.addColorStop(0, 'rgba(235,242,255,0.7)');
    ray.addColorStop(1, 'rgba(160,190,255,0)');
    g.strokeStyle = ray;
    g.lineWidth = 0.9;
    g.beginPath();
    g.moveTo(64, 64);
    g.lineTo(64 + Math.cos(a) * far, 64 + Math.sin(a) * far);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Let the browser breathe between the larger pieces of work. */
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

export async function buildRig(ctx: BenchContext, matKit: MaterialKit, sim: TgvSim): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'tgv';
  const car = new THREE.Group();
  car.scale.setScalar(l.SCALE);
  car.position.y = l.RAIL_Y;
  root.add(car);
  const kit = new RigKit<TgvSim>(ctx, matKit, sim, root, PART_TEXT, oat);
  const { M, mesh, part } = kit;
  /** a mesh that is a part */
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, key: string, parent: THREE.Object3D = car, extra: { name?: string; live?: (u: UnitSystem) => string } = {}, shadow = true) => part(mesh(geo, mat, parent, shadow), key, key, extra) as THREE.Mesh;
  const tag = (x: number, y: number, z: number, key: string, text?: string) => kit.tag(l.toWorld(x, y, z), key, key, text);
  const group = (x = 0, y = 0, z = 0, parent: THREE.Object3D = car) => {
    const o = new THREE.Group();
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  };

  // ───────────────────────────── body ─────────────────────────────
  const livery = liveryTexture();
  const hullMat = M('paintWhite', 'casing', oat, { color: 0xffffff, cut: 0xb9481f, metalness: 0.12, roughness: 0.36, clearcoat: 0.55 });
  hullMat.map = livery;
  put(liveryUv(b.hullGeometry()), hullMat, 'hull');
  await pause();
  const trim = M('plastic', 'casing', oat, { color: 0x101214 });
  put(b.noseTrimGeometry(), trim, 'nose');
  put(b.ploughGeometry(), M('paintGrey', 'casing', oat, { color: 0x4a5056, metalness: 0.4 }), 'plough');
  put(b.glassGeometry(), M('chrome', 'casing', oat, { color: 0x0d1316, metalness: 0.1, roughness: 0.05, clearcoat: 1, opacity: 0.55, cut: 0x203038 }), 'windows', car, {}, false);
  put(b.lampBoxGeometry(), M('plastic', 'casing', oat, { color: 0x17191b }), 'lamps');
  put(b.lampGlassGeometry(), M('chrome', 'casing', oat, { color: 0x20282c, metalness: 0.1, roughness: 0.04, clearcoat: 1, opacity: 0.28, cut: 0x203038 }), 'lamps', car, {}, false);
  const lampMats = [0, 1].map((k) => {
    const m = M('chrome', 'casing', oat, { color: 0xcfd6da, roughness: 0.2, metalness: 0.4 });
    put(merge([b.lampGeometry(k, 1), b.lampGeometry(k, -1)]), m, 'lamps');
    return m;
  });
  const roofGrey = M('paintGrey', 'casing', oat, { color: 0xa0a5a7, roughness: 0.5 });
  put(b.fairingGeometry(), roofGrey, 'fairing');
  put(b.louvresGeometry(), M('paintBlack', 'casing', oat, { color: 0x202325, clearcoat: 0 }), 'fairing');
  put(b.floorGeometry(), M('paintGrey', 'casing', oat, { color: 0x6c7378, clearcoat: 0 }), 'floor');
  put(b.bulkheadsGeometry(), M('paintGrey', 'casing', oat, { color: 0x9aa093, clearcoat: 0, roughness: 0.7 }), 'floor');
  tag(1.1, 3.5, 7.9, 'hull', 'TGV Sud-Est, power car');
  tag(0, 1.15, l.FRONT, 'nose');
  tag(0.98, 3.05, l.FRONT + 2.9, 'windows');
  tag(0.7, 0.35, l.FRONT + 0.95, 'plough');
  tag(0.63, 1.58, l.FRONT + 0.4, 'lamps');
  tag(0, 4.08, -5.4, 'fairing');

  const cab = b.cabGeometry();
  put(cab.desk, M('plastic', 'internal', temps.cab, { color: 0x4b5157 }), 'desk');
  put(cab.dials, M('ceramic', 'internal', temps.cab, { color: 0xdfe6df, emissive: 0xb7c7a0, emissiveIntensity: 0.12 }), 'desk');
  put(cab.seat, M('plastic', 'internal', temps.cab, { color: 0x4a2f22, roughness: 0.8 }), 'driver');
  put(b.driverGeometry(), M('plastic', 'internal', () => 33, { color: 0x31435c, roughness: 0.85 }), 'driver');
  const handwheel = group(b.HANDWHEEL.x, b.HANDWHEEL.y, b.HANDWHEEL.z);
  put(cab.wheel, M('blackOxide', 'internal', temps.cab), 'desk', handwheel);
  tag(0, 3.0, l.FRONT + 3.6, 'driver');
  tag(0.5, 2.38, l.FRONT + 2.8, 'desk');
  await pause();

  // ───────────────────────────── roof ─────────────────────────────
  put(e.insulatorsGeometry(), M('ceramic', 'internal', oat, { color: 0x7a3b22, roughness: 0.18, clearcoat: 0.8 }), 'insulators');
  const hot = M('copper', 'internal', oat);
  put(e.roofLineGeometry(), hot, 'roofLine', car, { live: () => (sim.contact && sim.supply === 'ac' ? volts(sim.lineV) : 'dead') });
  const breakerLive = () => (sim.outputs.breaker > 0.5 ? `closed, ${amps(sim.lineI)}` : 'open');
  put(e.hvBreakerGeometry(), M('paintGrey', 'internal', oat), 'hvBreaker', car, { live: breakerLive });
  const blade = group(e.BLADE.x, e.BLADE.y, e.BLADE.z);
  put(e.bladeGeometry(), M('brass', 'internal', oat), 'hvBreaker', blade, { live: breakerLive });
  tag(0, 4.25, l.HV_BREAKER.z, 'hvBreaker');
  tag(0, 3.9, 8.4, 'roofLine');
  tag(0.1, 3.72, 4.75, 'insulators');

  const flash = flashTexture();
  const glare = () => new THREE.SpriteMaterial({ map: flash, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const arcMat = glare();
  const frameRed = M('paintRed', 'internal', oat, { color: 0x8e2a1e });
  const pantos = l.PANTOS.map((q, i): PantoRig => {
    const key = i ? 'pantoDc' : 'pantoAc';
    const foot = group(0, l.PANTO.base, q.z);
    if (q.knee < 0) foot.rotation.y = Math.PI;
    const live = { live: () => (sim.rise[i] === 1 ? `at the wire, ${volts(sim.lineV)}` : sim.rise[i] > 0 ? 'moving' : 'down') };
    put(e.pantoBaseGeometry(), M('paintGrey', 'internal', oat, { color: 0x596067 }), key, foot, live);
    const lower = group(0, 0, 0, foot);
    put(e.pantoLowerGeometry(), frameRed, key, lower, live);
    const upper = group(0, 0, 0, foot);
    put(e.pantoUpperGeometry(), M('machinedAluminium', 'internal', oat), key, upper, live);
    const pan = group(0, 0, l.PANTO.head, foot);
    const { frame, strips } = e.panGeometry();
    put(frame, M('steel', 'internal', oat), key, pan, live);
    put(strips, M('blackOxide', 'internal', oat, { roughness: 0.9 }), key, pan, live);
    const arc = new THREE.Sprite(arcMat);
    arc.position.y = e.PAN_TOP;
    arc.visible = false;
    pan.add(arc);
    tag(0.1, 4.5, q.z + q.knee * 0.6, key);
    return { lower, upper, pan, arc };
  });

  // ───────────────────────────── transformer ─────────────────────────────
  const T = l.TRAFO;
  const oilLive = kit.liveTemp('oil', (s) => s.trafoT);
  put(e.tankGeometry(), M('paintGrey', 'casing', temps.tank, { color: 0x7f8b86, cut: 0xb06a2c }), 'tank', car, { live: oilLive });
  put(e.coreGeometry(), M('darkSteel', 'internal', temps.tank, { color: 0x50555c, roughness: 0.5 }), 'core');
  put(e.primaryGeometry(), M('copper', 'internal', temps.winding, { color: 0xb9672f }), 'primary', car, { live: () => (sim.outputs.breaker > 0.5 && sim.supply === 'ac' ? `${volts(sim.lineV)}, ${amps(sim.lineI / 2)} in each power car` : 'dead') });
  put(e.secondaryGeometry(), M('copper', 'internal', temps.winding, { color: 0xd99055 }), 'secondary', car, { live: () => (sim.secondary > 1 ? volts(sim.secondary) : 'dead') });
  put(e.barrierGeometry(), M('ceramic', 'internal', temps.tank, { color: 0xb79a66, roughness: 0.8 }), 'barrier');
  const terminals = e.terminalsGeometry();
  const porcelain = M('ceramic', 'internal', oat, { color: 0x7a3b22, roughness: 0.18, clearcoat: 0.8 });
  put(terminals.posts, porcelain, 'terminals');
  put(terminals.bushing, porcelain, 'bushing');
  put(terminals.caps, M('copper', 'internal', oat), 'terminals');
  tag(0.98, 1.5, 1.5, 'tank');
  tag(0.2, 2.3, -0.1, 'core');
  tag(0.57, 1.55, T.limbs[0], 'primary');
  tag(0.36, 1.05, T.limbs[1], 'secondary');
  tag(l.BUSHING.x, 3.2, l.BUSHING.z, 'bushing');
  const cooler = e.coolerGeometry();
  put(cooler.core, M('machinedAluminium', 'internal', temps.tank), 'cooler', car, { live: oilLive });
  put(cooler.frame, M('paintGrey', 'internal', oat, { color: 0x5b6469 }), 'cooler', car, { live: oilLive });
  put(cooler.pipes, M('paintYellow', 'internal', temps.tank, { color: 0xa98a34 }), 'cooler', car, { live: oilLive });
  const coolerFan = group(e.COOLER_FAN.x, e.COOLER_FAN.y, e.COOLER_FAN.z);
  put(e.fanGeometry(), M('castAluminium', 'internal', oat), 'cooler', coolerFan, { live: oilLive });
  tag(0.6, 2.75, e.COOLER_FAN.z, 'cooler');
  await pause();

  // ───────────────────────────── racks ─────────────────────────────
  const steelRack = M('paintGrey', 'internal', oat, { color: 0x8c948f });
  const copperBar = M('copper', 'internal', oat);
  const canMat = M('castAluminium', 'internal', oat, { color: 0xb4b8b6 });
  const boxMat = M('paintBlue', 'internal', oat, { color: 0x3f5a72 });
  const cells = l.RACKS.map((rack, i) => {
    const z = (rack.z0 + rack.z1) / 2;
    const live = {
      live: () => {
        const k = sim.blocks[i];
        if (sim.mode === 'brake') return 'idle: the motors are braking';
        if (k.amps < 1) return 'blocking';
        return sim.supply === 'ac' ? `${amps(2 * k.amps)}, fired at ${((k.angle * 180) / Math.PI).toFixed(0)}°` : `${amps(2 * k.amps)}, on ${(k.duty * 100).toFixed(0)} % of the time`;
      },
    };
    put(e.rackFrameGeometry(i), steelRack, 'rack');
    put(e.heatSinksGeometry(i), M('machinedAluminium', 'internal', temps.fins(i)), 'heatSinks');
    const mats = l.RACK.rows.map((_, row) => {
      const m = M('ceramic', 'internal', temps.cell(i), { color: row < 2 ? 0xf0ece2 : 0xc9d4d8 });
      put(e.cellsGeometry(i, row), m, row < 2 ? 'thyristors' : 'diodes', car, live);
      return m;
    });
    const gear = e.rackGearGeometry(i);
    put(gear.gate, boxMat, 'gate');
    put(gear.boxes, boxMat, 'contactors');
    put(gear.copper, copperBar, 'cables');
    put(gear.cans, canMat, 'capacitors');
    const s = i ? 1 : 0;
    if (!s) {
      tag(0.5, l.RACK.rows[0], z, 'thyristors');
      tag(0.5, l.RACK.rows[2], z, 'diodes');
      tag(0.44, 1.7, z, 'contactors');
    }
    tag(0.3, l.RACK.y1 + 0.08, z, 'rack', i ? 'Traction rack, bogie 2' : 'Traction rack, bogie 1');
    const coil = e.smoothingCoilGeometry(l.COILS[i]);
    const coilLive = { live: () => (sim.blocks[i].amps > 1 ? amps(2 * sim.blocks[i].amps) : 'no current') };
    put(coil.coil, M('machinedAluminium', 'internal', temps.fins(i), { color: 0xc4b79a }), 'coil', car, coilLive);
    put(coil.frame, M('ceramic', 'internal', oat, { color: 0x8a6a45, roughness: 0.8 }), 'coil', car, coilLive);
    tag(0.6, 1.0, l.COILS[i], 'coil');
    return mats;
  });
  const common = e.commonGeometry();
  put(common.cans, canMat, 'common');
  put(common.frame, steelRack, 'common');
  put(common.breaker, M('paintBlack', 'internal', oat, { color: 0x34383c }), 'common');
  tag(0.4, 2.9, (l.COMMON.z0 + l.COMMON.z1) / 2, 'common');
  const cables = e.cablesGeometry();
  put(cables.power, M('rubber', 'internal', oat, { color: 0x24262a }), 'cables');
  put(cables.bars, M('copper', 'internal', oat, { color: 0xb8703f }), 'cables');
  await pause();

  // ── brake resistors ──
  for (const i of [0, 1]) put(e.gridGeometry(i), M('stainless', 'internal', temps.grid(i), { color: 0x8d8378 }, true), 'resistors', car, { live: () => `${heat(sim.blocks[i].gridT, 'metric')}${sim.mode === 'brake' ? `, ${amps(2 * sim.blocks[i].amps)}` : ''}` }, false);
  put(e.gridFrameGeometry(), M('ceramic', 'internal', oat, { color: 0xd9d2c0 }), 'resistors');
  tag(0.6, 3.9, -6.6, 'resistors');

  // ── blowers, compressor, battery ──
  const fans: THREE.Group[] = [];
  for (const i of [0, 1]) {
    const bl = e.blowerGeometry(i);
    put(bl.housing, M('paintBlue', 'internal', oat, { color: 0x5f7f8f }), 'blower');
    put(bl.motor, M('paintGrey', 'internal', oat, { color: 0x6b7276 }), 'blower');
    put(bl.duct, M('castAluminium', 'internal', oat, { color: 0xa8adb0 }), 'duct');
    const f = group(0.3, 2.06, l.BLOWERS[i]);
    put(e.fanGeometry(0.33, 12), M('castAluminium', 'internal', oat), 'blower', f);
    fans.push(f);
    tag(0.4, 2.5, l.BLOWERS[i], 'blower');
  }
  fans.push(coolerFan);
  const comp = e.compressorGeometry();
  const airLive = { live: () => `${(sim.air).toFixed(1)} bar` };
  put(comp.body, M('paintGrey', 'internal', oat, { color: 0x4f6b5d }), 'compressor', car, airLive);
  put(comp.tanks, M('paintBlack', 'internal', oat, { color: 0x3a4047 }), 'compressor', car, airLive);
  tag(0.4, 2.15, l.COMPRESSOR.z + 0.2, 'compressor');
  const bat = e.batteryGeometry();
  const batLive = { live: () => (sim.batteryV > 1 ? `${sim.batteryV.toFixed(0)} V` : 'switched off') };
  put(bat.cells, M('plastic', 'internal', oat, { color: 0xb9bfae }), 'battery', car, batLive);
  put(bat.caps, M('brass', 'internal', oat), 'battery', car, batLive);
  put(bat.box, M('paintGrey', 'internal', oat, { color: 0x6b7276 }), 'charger');
  tag(0.3, 1.78, l.BATTERY.z0 + 0.4, 'battery');
  tag(0.4, 2.7, l.BATTERY.z0 + 0.6, 'charger');
  await pause();

  // ───────────────────────────── bogies ─────────────────────────────
  const once = {
    frame: g.bogieFrameGeometry(),
    boxes: g.axleBoxesGeometry(),
    springs: g.springsGeometry(),
    dampers: g.dampersGeometry(),
    blocks: g.brakeBlocksGeometry(),
    pivot: g.pivotGeometry(),
    wheels: g.wheelsetGeometry(),
    marks: g.wheelMarksGeometry(),
    axleGear: g.axleGearGeometry(),
    cups: g.cupsGeometry(),
    tripod: g.tripodShaftGeometry(),
    axleCase: g.axleCaseGeometry(),
    bodyCase: g.bodyCaseGeometry(),
    motor: g.motorFrameGeometry(),
    poles: g.polesGeometry(),
    coils: g.fieldCoilsGeometry(),
    armature: g.armatureGeometry(),
    winding: g.windingGeometry(),
    commutator: g.commutatorGeometry(),
    brushes: g.brushesGeometry(),
    bellows: g.bellowsGeometry(),
    leads: g.motorCablesGeometry(),
    roller: p.rollerGeometry(),
  };
  const bogieGrey = M('paintGrey', 'casing', oat, { color: 0x5a6168, cut: 0xc77a2a });
  const boxSteel = M('darkSteel', 'casing', oat);
  const springMat = M('paintBlack', 'casing', oat, { color: 0x24272a });
  const damperMat = M('paintYellow', 'casing', oat, { color: 0x9a7a1e });
  const blockMat = M('blackOxide', 'casing', temps.wheels);
  const pivotMat = M('paintGrey', 'casing', oat, { color: 0x858c86 });
  const wheelMat = M('steel', 'internal', temps.wheels, { color: 0x858b92, roughness: 0.42 });
  const markMat = M('paintWhite', 'internal', temps.wheels, { color: 0xd8c46a });
  const gearMat = M('steel', 'internal', temps.gears, { color: 0xaab0b8 });
  const cupMat = M('barrelSteel', 'internal', temps.gears, { color: 0x7f8791 });
  const tripodMat = M('chrome', 'internal', temps.gears, { color: 0xc9d0d6, roughness: 0.22 });
  const axleCaseMat = M('castAluminium', 'casing', temps.gears, { color: 0x8c9196 });
  const bodyCaseMat = M('paintBlue', 'casing', temps.gears, { color: 0x4a6076 });
  const holderMat = M('brass', 'internal', oat);
  const brushMat = M('blackOxide', 'internal', oat, { color: 0x0f1012, roughness: 0.95 });
  const bellowsMat = M('rubber', 'casing', oat, { color: 0x3a3d42 });
  const leadMat = M('rubber', 'internal', oat, { color: 0x24262a });
  const rollerMat = M('steel', 'fixture', oat, { color: 0x7b828a });
  const sparkMat = glare();
  const sparks: THREE.Sprite[] = [];

  l.BOGIES.forEach((z) => {
    const f = group(0, 0, z);
    put(once.frame, bogieGrey, 'bogieFrame', f);
    put(once.boxes, boxSteel, 'axleBoxes', f);
    put(once.springs, springMat, 'springs', f);
    put(once.dampers, damperMat, 'dampers', f);
    put(once.blocks, blockMat, 'brakeBlocks', f, { live: kit.liveTemp('wheels', temps.wheels) });
    put(once.pivot, pivotMat, 'pivot', f);
    tag(1.0, 0.7, z + 0.75, 'bogieFrame');
    tag(1.0, 1.05, z, 'springs');
    tag(1.15, 0.84, z - 0.4, 'dampers');
  });
  tag(1.1, 0.46, l.AXLES[2].z, 'axleBoxes');
  tag(0.8, 0.55, l.AXLES[3].z + 0.5, 'brakeBlocks');
  tag(0, 0.9, 7, 'pivot');

  const rollers: THREE.Group[] = [];
  const axles = l.AXLES.map((a, n): AxleRig => {
    const i = a.bogie < 0 ? 0 : 1;
    const f = group(0, 0, a.z);
    if (a.turn < 0) f.rotation.y = Math.PI;
    const D = l.DRIVE;
    const at = (q: [number, number]) => group(0, q[1], q[0], f);
    const motorLive = {
      live: (u: UnitSystem) => {
        const k = sim.blocks[i];
        const what = sim.mode === 'brake' ? 'braking' : 'pulling';
        return k.amps < 1 ? `no current, ${heat(k.motorT, u)}` : `${what}: ${volts(k.volts)}, ${amps(k.amps)}, ${power(Math.abs(k.force * sim.v) / 2, u)}, ${heat(k.motorT, u)}`;
      },
    };
    const wheels = at(D.axle);
    put(once.wheels, wheelMat, 'wheelset', wheels);
    put(once.marks, markMat, 'wheelset', wheels, {}, false);
    put(once.axleGear, gearMat, 'gears', wheels);
    const shaft = at(D.shaft);
    put(once.cups, cupMat, 'gears', shaft);
    put(once.tripod, tripodMat, 'tripod', shaft);
    put(once.axleCase, axleCaseMat, 'axleCase', f);
    put(once.bodyCase, bodyCaseMat, 'bodyCase', f);
    const still = at(D.motor);
    const motorT = temps.motor(i);
    put(once.motor, M('paintGrey', 'casing', temps.frame(i), { color: 0x77818a, cut: 0xc77a2a }), 'motorFrame', still, motorLive);
    put(once.poles, M('darkSteel', 'casing', motorT, { color: 0x5b6068 }), 'poles', still);
    put(once.coils, M('copper', 'casing', motorT, { color: 0xc06a35 }), 'fieldCoils', still, { live: () => (sim.blocks[i].fieldAmps > 1 ? `${amps(sim.blocks[i].fieldAmps)}${sim.mode === 'brake' ? ' from the battery' : ''}` : 'no current') });
    put(once.brushes.holders, holderMat, 'brushes', still);
    put(once.brushes.brushes, brushMat, 'brushes', still);
    put(once.bellows, bellowsMat, 'bellows', still);
    put(once.leads, leadMat, 'cables', still);
    const motor = at(D.motor);
    put(once.armature, M('steel', 'internal', motorT, { color: 0x80868e, roughness: 0.45 }), 'armature', motor, motorLive);
    put(once.winding, M('copper', 'internal', motorT, { color: 0xc77743 }), 'armature', motor, motorLive);
    put(once.commutator, M('copper', 'internal', motorT, { color: 0xd18a52, roughness: 0.25 }), 'commutator', motor, { live: (u) => `${Math.round(sim.outputs.motorRpm)} rpm, ${heat(motorT(sim), u)}` });
    if (n === 1)
      for (let k = 0; k < 4; k++) {
        const s = new THREE.Sprite(sparkMat);
        const t = (k / 4) * Math.PI * 2;
        // at the open end of the commutator, just past the brush
        s.position.set(g.COMMUTATOR[0] - 0.02, (g.BRUSH.r + 0.02) * Math.cos(t + 0.12), (g.BRUSH.r + 0.02) * Math.sin(t + 0.12));
        s.visible = false;
        still.add(s);
        sparks.push(s);
      }
    const roller = group(0, -l.ROLLER.r, a.z);
    put(once.roller, rollerMat, 'rollers', roller);
    rollers.push(roller);
    if (n === 1 || n === 2) tag(a.turn * 0.1, D.motor[1] + 0.34, a.z + a.turn * D.motor[0], 'motorFrame');
    if (n === 1) {
      tag(a.turn * D.bodyX, 1.1, a.z + a.turn * 0.45, 'bodyCase');
      tag(a.turn * D.axleX, 0.3, a.z, 'axleCase');
      tag(a.turn * g.BRUSH.x, 1.05, a.z + a.turn * D.motor[0], 'commutator');
      tag(a.turn * 0.05, D.shaft[1], a.z + a.turn * D.shaft[0], 'tripod');
      tag(a.turn * 0.2, D.motor[1] - 0.25, a.z + a.turn * D.motor[0], 'fieldCoils');
    }
    if (n === 2) tag(0.8, 0.2, a.z, 'wheelset');
    return { turn: a.turn, wheels, shaft, motor };
  });
  await pause();

  // ───────────────────────────── plant ─────────────────────────────
  const plant = p.plantGeometry();
  put(plant.iron, M('standSteel', 'fixture'), 'plant');
  put(plant.machines, M('paintBlue', 'fixture', oat, { color: 0x3b5266 }), 'machines', car, { live: (u) => `${power(Math.max(0, (sim.blocks[0].force + sim.blocks[1].force) * sim.v), u)} from this car` });
  put(p.drawbarGeometry(), M('paintYellow', 'fixture'), 'drawbar');
  const wires = p.catenaryGeometry();
  const wireLive = { live: () => (sim.inputs.wire < 0.5 ? 'dead' : sim.inputs.wire > 1.5 ? '1500 V, direct' : '25,000 V, 50 times a second to and fro') };
  put(wires.wire, M('copper', 'fixture', oat, { color: 0xa9724e }), 'catenary', car, wireLive, false);
  put(wires.masts, M('paintGrey', 'fixture', oat, { color: 0x79828a }), 'catenary', car, wireLive);
  put(wires.insulators, M('ceramic', 'fixture', oat, { color: 0x7a3b22, roughness: 0.2 }), 'catenary', car, wireLive);
  put(p.platformGeometry(), M('standSteel', 'fixture'), 'plant');
  const someone = b.bystander();
  const stand = group(p.PLATFORM.x, p.PLATFORM.y, p.PLATFORM.z);
  stand.rotation.y = -Math.PI / 2;
  put(someone.body, M('plastic', 'fixture', () => 30, { color: 0x4a5f78, roughness: 0.8 }), 'figure', stand);
  put(someone.helmet, M('plastic', 'fixture', () => 30, { color: 0xe4a11b, roughness: 0.5 }), 'figure', stand);
  tag(1.2, -0.7, l.AXLES[1].z, 'rollers');
  tag(-1.9, -0.7, l.AXLES[2].z, 'machines');
  tag(0, l.WIRE_Y, 1.2, 'catenary');
  tag(0, 1.15, 11, 'drawbar');
  tag(p.PLATFORM.x, 1.8, p.PLATFORM.z, 'figure');

  const pull = new ForceArrow(ctx, [0.5, 0]);
  root.add(pull.group);
  return { root, kit, axles, rollers, pantos, blade, handwheel, fans, cells, lampMats, hullMat, livery, sparks, sparkMat, arcMat, flash, pull };
}
