import * as THREE from 'three';
import { merge, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import type { BenchContext, UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { figureGeometry } from '../../shared/figure';
import { ForceArrow } from '../../shared/forceArrow';
import { RigKit } from '../../shared/rigkit';
import { satT } from '../../shared/steamTable';
import * as b from '../model/boiler';
import * as c from '../model/cylinders';
import * as f from '../model/frame';
import * as l from '../model/layout';
import * as r from '../model/running';
import { CYL_NAMES } from '../params';
import { PART_TEXT } from '../partsInfo';
import type { SteamSim } from '../sim';
import { AXLE_Y, GEAR, cutoffAt } from '../valvegear';
import { mass, pressure, vacuum } from './format';

type TempFn = (s: SteamSim) => number;

const oat = (s: SteamSim) => s.inputs.oat;
const water = (s: SteamSim) => satT(s.boilerP);
const mix = (a: TempFn, w: number, z: TempFn): TempFn => (s) => a(s) + w * (z(s) - a(s));
const flame = (s: SteamSim) => s.flameT;
const box = (s: SteamSim) => s.smokeboxT;
const bed = (s: SteamSim) => s.bedT;
const chestT: TempFn = (s) => (s.chest.p > 1.6e5 ? s.outputs.steamTemp : oat(s) + 0.6 * (s.cyl[0].wall - oat(s)));
/** Temperatures of the parts in deg C, for the thermal view and for the glow of what is hot. */
export const temps = {
  oat,
  water,
  lagging: mix(oat, 0.14, water),
  /** copper between fire and water: as cool as the water, as long as there is water */
  copper: (s: SteamSim) => water(s) + (s.plugGone ? 0.25 : 0.045) * Math.max(0, s.flameT - water(s)),
  tubes: mix(water, 0.03, flame),
  brick: mix(oat, 0.78, flame),
  grate: mix(oat, 0.42, bed),
  ashpan: mix(oat, 0.13, bed),
  bed,
  door: mix(oat, 0.24, flame),
  smokebox: mix(oat, 0.62, box),
  smokeParts: mix(oat, 0.86, box),
  blast: mix(box, 0.45, () => 110),
  elements: (s: SteamSim) => 0.7 * s.outputs.steamTemp + 0.3 * (0.6 * s.smokeboxT + 0.4 * s.flameT),
  steamPipe: chestT,
  cyl0: (s: SteamSim) => s.cyl[0].wall,
  cyl1: (s: SteamSim) => s.cyl[1].wall,
  cyl2: (s: SteamSim) => s.cyl[2].wall,
  rods: (s: SteamSim) => oat(s) + 0.35 * (s.bigEndT - oat(s)) * 0.5,
  bigEnd: (s: SteamSim) => s.bigEndT,
  plantBrake: (s: SteamSim) => oat(s) + 45 * Math.min(1, Math.max(0, s.outputs.drawbarPower ?? 0) / 1.5e6),
} satisfies Record<string, TempFn>;

/** A rod drawn one metre long along +Z, that is stretched between two points every frame. */
const unitZ = v3(0, 0, 1);
const span = v3();
export function stretch(mesh: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3): void {
  span.copy(to).sub(from);
  const len = Math.max(1e-6, span.length());
  mesh.position.copy(from);
  mesh.quaternion.setFromUnitVectors(unitZ, span.divideScalar(len));
  mesh.scale.set(1, 1, len);
}

/** What moves on one outside engine. */
export interface SideRig {
  side: number;
  coupling: THREE.Group;
  rod: THREE.Group;
  crosshead: THREE.Group;
  eccRod: THREE.Group;
  link: THREE.Group;
  die: THREE.Group;
  radius: THREE.Group;
  lever: THREE.Group;
  union: THREE.Group;
  head: THREE.Group;
  arm: THREE.Group;
  block: THREE.Group;
}

export interface Rig {
  root: THREE.Group;
  /** the locomotive, in metres, rail at y = 0 */
  model: THREE.Group;
  kit: RigKit<SteamSim>;
  axles: THREE.Group[];
  rollers: THREE.Group[];
  sides: SideRig[];
  insideRod: THREE.Group;
  insideCrosshead: THREE.Group;
  /** pistons and valves in the order right, inside, left; the inside piston moves along the tilted line of its cylinder */
  pistons: THREE.Group[];
  valves: THREE.Group[];
  /** steam in the cylinders: front and back end of each */
  steam: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }[][];
  chests: { live: THREE.Mesh[]; liveMat: THREE.MeshBasicMaterial; exhaust: THREE.Mesh[]; exhaustMat: THREE.MeshBasicMaterial };
  longLever: THREE.Group;
  equalLever: THREE.Group;
  leverLinks: THREE.Object3D[];
  weighshaft: THREE.Group;
  reachRod: THREE.Group;
  reverser: THREE.Group;
  regulator: THREE.Group;
  regulatorHandle: THREE.Group;
  brakeHandle: THREE.Group;
  brakeBlocks: THREE.Group;
  fireDoors: THREE.Group[];
  damper: THREE.Group;
  safety: THREE.Group;
  needle: THREE.Group;
  glass: THREE.Group[];
  /** tubes, flues and superheater elements, of which only the rows in sight are drawn */
  bundle: { tubes: THREE.BufferGeometry[]; elements: THREE.BufferGeometry };
  fireBed: THREE.Mesh;
  bedMat: THREE.MeshPhysicalMaterial;
  plugMat: THREE.MeshPhysicalMaterial;
  pull: ForceArrow;
}

function label(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export const GREEN = 0x3f7a30;

export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: SteamSim): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'steam-locomotive';
  const model = new THREE.Group();
  model.scale.setScalar(l.SCALE);
  model.position.y = l.RAIL_Y;
  root.add(model);
  const kit = new RigKit<SteamSim>(ctx, materials, sim, model, PART_TEXT, temps.oat);
  const { M, mesh, part, tag, liveTemp } = kit;
  const o = () => sim.outputs;
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const group = (x = 0, y = 0, z = 0, parent: THREE.Object3D = model): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };
  const cream = 0xcdbf9e;
  const iron = 0xb4584a;
  const T = temps;

  // ───────────────────────────── boiler ─────────────────────────────
  await ctx.progress('Rolling the boiler plates');
  const plate = M('barrelSteel', 'casing', T.water, { color: 0x5d5a57, roughness: 0.6 });
  const boilerLive = { live: (u: UnitSystem) => `${formatValue(o().boilerP, 'pressure', u)}, ${formatValue(water(sim), 'temperature', u)}` };
  part(mesh(b.barrelGeometry(), plate), 'barrel', 'barrel', boilerLive);
  part(mesh(b.fireboxShellGeometry(), plate), 'fireboxShell', 'fireboxShell', boilerLive);
  part(mesh(b.foundationGeometry(), M('steel', 'casing', T.water, { roughness: 0.5 })), 'foundation');
  const paint = M('paintGrey', 'casing', T.lagging, { color: GREEN, metalness: 0.12, roughness: 0.32, clearcoat: 0.85, cut: cream });
  const lag = b.laggingGeometry();
  part(mesh(lag.barrel, paint), 'lagging', 'lagging', { live: liveTemp('Outside', T.lagging) });
  part(mesh(lag.firebox, paint), 'lagging', 'lagging', { live: liveTemp('Outside', T.lagging) });
  part(mesh(lag.bands, M('paintBlack', 'casing', T.lagging, { roughness: 0.3 })), 'lagging');

  await ctx.progress('Riveting the copper firebox');
  part(mesh(b.innerFireboxGeometry(), M('copper', 'casing', T.copper, { color: 0xb0603e, roughness: 0.5, cut: 0xd8793f })), 'innerFirebox', 'innerFirebox', { live: liveTemp('Metal', T.copper) });
  const stays = b.staysGeometry();
  part(mesh(stays.side, M('copper', 'casing', T.copper, { color: 0xb0603e, cut: 0xd8793f })), 'sideStays');
  part(mesh(stays.crown, M('steel', 'casing', T.water, { roughness: 0.5 })), 'crownStays');
  const plugMat = M('bronze', 'casing', T.copper);
  part(mesh(b.plugsGeometry(), plugMat), 'plugs', 'plugs', { live: () => (sim.plugGone ? 'Melted' : 'Covered by water') });

  await ctx.progress('Expanding 164 tubes into their plates');
  const tubes = b.tubesGeometry();
  const tubeLive = { live: (u: UnitSystem) => `Gas ${formatValue(sim.tubeT, 'temperature', u)} in, ${formatValue(sim.smokeboxT, 'temperature', u)} out` };
  part(mesh(tubes.small, M('steel', 'casing', T.tubes, { color: 0x8b8f95, roughness: 0.45 })), 'tubes', 'tubes', tubeLive);
  part(mesh(tubes.flues, M('steel', 'casing', T.tubes, { color: 0x9a9ea5, roughness: 0.42 })), 'flues', 'flues', tubeLive);
  const plates = b.tubePlatesGeometry();
  part(mesh(plates.front, M('steel', 'casing', T.tubes, { color: 0x7b7f86, roughness: 0.55 })), 'tubePlates');
  part(mesh(plates.back, M('copper', 'casing', T.copper, { color: 0xb0603e, roughness: 0.5, cut: 0xd8793f })), 'tubePlates');

  // ───────────────────────────── fire ─────────────────────────────
  await ctx.progress('Laying the fire');
  part(mesh(b.grateGeometry(), M('darkSteel', 'casing', T.grate, { roughness: 0.75 }, true)), 'grate', 'grate', { live: () => `${Math.round(sim.ash)} kg of ash and clinker on it` });
  part(mesh(b.archGeometry(), M('ceramic', 'casing', T.brick, { color: 0xa9805c, roughness: 0.95, cut: 0xd0a070 }, true)), 'arch', 'arch', { live: liveTemp('Brick', T.brick) });
  part(mesh(b.ashpanGeometry(), M('darkSteel', 'casing', T.ashpan, { color: 0x33312f, roughness: 0.8 })), 'ashpan');
  const damper = group(0, b.DAMPER.y, b.DAMPER.z);
  part(mesh(b.damperGeometry(), M('darkSteel', 'internal', T.ashpan, { color: 0x4a4744, roughness: 0.7 }), damper), 'damper', 'damper', { live: () => `Open ${pct(sim.damper)}` });
  const bedMat = M('blackOxide', 'casing', T.bed, { color: 0x15110e, roughness: 1, metalness: 0, cut: 0xe0641c }, false);
  const fireBed = mesh(b.fireBedGeometry(), bedMat, model, false);
  {
    const [z0, z1] = l.FIREBOX.box;
    fireBed.position.set(0, (l.FIREBOX.grateY[0] + l.FIREBOX.grateY[1]) / 2, (z0 + z1) / 2);
    fireBed.rotation.x = -Math.atan2(l.FIREBOX.grateY[1] - l.FIREBOX.grateY[0], z1 - z0);
  }
  part(fireBed, 'fireBed', 'fireBed', { live: (u) => `${mass(o().coal, u)} on the grate, ${formatValue(sim.bedT, 'temperature', u)}, burning ${formatValue(sim.burn, 'fuelMassFlow', u)}` });

  // ───────────────────────────── smokebox ─────────────────────────────
  await ctx.progress('Fitting the smokebox');
  const soot = M('paintBlack', 'casing', T.smokebox, { color: 0x1d1d1e, roughness: 0.62, clearcoat: 0.1 });
  const smokeLive = { live: (u: UnitSystem) => `Vacuum ${vacuum(o().draught, u)}, gas ${formatValue(sim.smokeboxT, 'temperature', u)}` };
  const sb = b.smokeboxGeometry();
  part(mesh(sb.shell, soot), 'smokebox', 'smokebox', smokeLive);
  part(mesh(sb.saddle, M('paintBlack', 'casing', T.smokebox, { roughness: 0.6, cut: iron })), 'saddle');
  part(mesh(b.smokeboxRivetsGeometry(), soot), 'smokebox');
  const front = group(b.DOOR_HINGE.x, l.BOILER.y, b.DOOR_HINGE.z);
  const door = b.smokeboxDoorGeometry();
  part(mesh(door.door, soot, front), 'smokeboxDoor');
  part(mesh(door.steel, M('steel', 'casing', T.smokebox, { roughness: 0.34 }), front), 'smokeboxDoor');
  part(mesh(b.blastPipeGeometry(), M('castAluminium', 'casing', T.blast, { color: 0x6b6865, metalness: 0.6, roughness: 0.7, cut: iron })), 'blastPipe', 'blastPipe', { live: (u) => `${formatValue(sim.blastFlow, 'massFlow', u)} of steam, ${pressure(o().exhaustP, u)}` });
  part(mesh(b.kylchapGeometry(), M('stainless', 'casing', T.smokeParts, { color: 0x8a8279, roughness: 0.5 })), 'kylchap', 'kylchap', smokeLive);
  const chimney = b.chimneyGeometry();
  part(mesh(chimney.throat, M('stainless', 'casing', T.smokeParts, { color: 0x77716a, roughness: 0.55, cut: iron })), 'chimney', 'chimney', smokeLive);
  part(mesh(chimney.outer, M('paintBlack', 'casing', T.smokebox, { roughness: 0.4, cut: iron })), 'chimney', 'chimney', smokeLive);
  part(mesh(b.blowerGeometry(), M('copper', 'casing', T.smokeParts)), 'blower', 'blower', { live: () => (sim.inputs.blower > 0.02 ? `On, ${pct(sim.inputs.blower)}` : 'Off') });

  // ───────────────────────────── steam ─────────────────────────────
  await ctx.progress('Bending the superheater elements');
  const hot = { live: (u: UnitSystem) => `Steam ${formatValue(o().steamTemp, 'temperature', u)}, ${formatValue(o().steam, 'massFlow', u)}` };
  part(mesh(b.headerGeometry(), M('castAluminium', 'casing', T.steamPipe, { color: 0x77736e, metalness: 0.6, roughness: 0.65, cut: iron })), 'header', 'header', hot);
  const elements = b.elementsGeometry();
  part(mesh(elements, M('stainless', 'casing', T.elements, { color: 0xb59a78, roughness: 0.4 })), 'elements', 'elements', hot);
  part(mesh(b.dryPipeGeometry(), M('copper', 'casing', T.water, { roughness: 0.4 })), 'dryPipe', 'dryPipe', { live: (u) => `${formatValue(o().steam, 'massFlow', u)}` });
  const regLive = { live: () => (sim.inputs.regulator < 0.02 ? 'Shut' : `Open ${pct(sim.inputs.regulator)}`) };
  const regulator = group(0, b.REGULATOR.y + 0.02, b.REGULATOR.z);
  part(mesh(b.regulatorGeometry(), M('bronze', 'internal', T.water), regulator), 'regulator', 'regulator', regLive);
  part(mesh(b.regulatorRodGeometry(), M('steel', 'internal', T.water)), 'regulator', 'regulator', regLive);
  const dome = b.domeGeometry();
  part(mesh(dome.shell, plate), 'dome');
  part(mesh(dome.cover, paint), 'dome');
  const sv = b.safetyValveGeometry();
  const svLive = { live: () => (sim.popped > 0.05 ? 'Blowing off' : 'Shut') };
  part(mesh(sv.body, M('brass', 'casing', T.water)), 'safetyValves', 'safetyValves', svLive);
  const safety = group();
  part(mesh(sv.valve, M('steel', 'internal', T.water), safety), 'safetyValves', 'safetyValves', svLive);
  part(mesh(b.whistleGeometry().translate(b.WHISTLE.x, b.WHISTLE.y, b.WHISTLE.z), M('brass', 'casing', T.water)), 'whistle');
  part(mesh(c.steamPipesGeometry(), M('steel', 'casing', T.steamPipe, { color: 0x86827c, roughness: 0.5 })), 'steamPipes', 'steamPipes', { live: (u) => `${formatValue(o().chestP, 'pressure', u)}, ${formatValue(o().steamTemp, 'temperature', u)}` });
  part(mesh(c.exhaustPipesGeometry(), M('steel', 'casing', T.blast, { color: 0x6f6c69, roughness: 0.6 })), 'exhaustPipes', 'exhaustPipes', { live: (u) => pressure(o().exhaustP, u) });

  // ───────────────────────────── cylinders ─────────────────────────────
  await ctx.progress('Boring the cylinders');
  const powers = ['powerR', 'powerM', 'powerL'];
  const cylT = [T.cyl0, T.cyl1, T.cyl2];
  const pistons: THREE.Group[] = [];
  const valves: THREE.Group[] = [];
  const steam: Rig['steam'] = [];
  const liveMat = steamMaterial(ctx);
  const exhaustMat = steamMaterial(ctx);
  const chests: Rig['chests'] = { live: [], liveMat, exhaust: [], exhaustMat };
  const tilted = group(0, AXLE_Y, 0);
  tilted.rotation.x = l.INCLINE;
  // polished every day: they shine whichever way they face, so they are given a little of the look of paint
  const bright = M('steel', 'internal', T.rods, { color: 0xc9cdd2, roughness: 0.3, metalness: 0.62 });
  for (const k of [0, 1, 2]) {
    const side = r.sideOf(k);
    const key = k === 1 ? 'cylinderInside' : 'cylinder';
    const live = (u: UnitSystem) => {
      const cyl = sim.cyl[k];
      const wet = cyl.front.water + cyl.back.water;
      return `${formatValue(o()[powers[k]], 'power', u)}, wall ${formatValue(cyl.wall, 'temperature', u)}${wet > 0.4 ? `, ${wet.toFixed(1)} kg of water in it` : ''}`;
    };
    const name = k === 1 ? undefined : `${CYL_NAMES[k]}-hand cylinder`;
    const chest = { name: k === 1 ? 'Inside steam chest' : `${CYL_NAMES[k]}-hand steam chest`, live: (u: UnitSystem) => pressure(o().chestP, u) };
    // painted outside, bored bright: the paint is what is seen
    const cast = M('paintGrey', 'casing', cylT[k], { color: k === 1 ? 0x3a3c3f : GREEN, metalness: 0.15, roughness: 0.45, clearcoat: k === 1 ? 0 : 0.6, cut: iron });
    part(mesh(k === 1 ? c.insideCylinderGeometry() : c.outsideCylinderGeometry(side), cast), key, `cylinder${k}`, { name, live });
    const bore = M('steel', 'casing', cylT[k], { color: 0x9da1a6, roughness: 0.3, cut: iron });
    const sleeve = c.linersGeometry();
    const inside = l.onIncline(l.INSIDE.s);
    part(mesh(k === 1 ? sleeve.cylinder.rotateX(l.INCLINE).translate(0, inside.y, inside.z) : sleeve.cylinder.translate(side * l.CYL.x, AXLE_Y, l.CYL.z), bore), key, `cylinder${k}`, { name, live });
    part(mesh(sleeve.chest.translate(k === 1 ? l.INSIDE.valveX : side * l.CYL.x, l.VALVE_Y, k === 1 ? l.INSIDE_Z : l.CYL.z), M('steel', 'casing', cylT[k], { color: 0x9da1a6, roughness: 0.3, cut: iron })), 'steamChest', `chest${k}`, chest);
    const cover = M('steel', 'casing', cylT[k], { color: 0x8d9197, roughness: 0.38 });
    part(mesh(k === 1 ? c.insideCoversGeometry() : c.outsideCoversGeometry(side), cover), 'covers');
    const vx = k === 1 ? l.INSIDE.valveX : side * l.CYL.x;
    const vz = k === 1 ? l.INSIDE_Z : l.CYL.z;
    part(mesh(c.chestCoversGeometry().translate(vx, l.VALVE_Y, vz), M('steel', 'casing', cylT[k], { color: 0x8d9197, roughness: 0.38 })), 'steamChest', `chest${k}`, chest);
    part(mesh(k === 1 ? c.insideCocksGeometry() : c.cocksGeometry(side), M('brass', 'casing', cylT[k], { roughness: 0.45 })), 'cocks', 'cocks', { live: () => (sim.outputs.cocksOpen > 0.5 ? 'Open' : 'Shut') });

    const reach = k === 1 ? l.INSIDE.reach : l.PISTON_REACH;
    const pg = c.pistonGeometry(reach);
    const piston = k === 1 ? group(0, 0, 0, tilted) : group(side * l.CYL.x, AXLE_Y, 0);
    const pLive = {
      live: (u: UnitSystem) => `${formatValue(sim.cyl[k].front.p - 101325, 'pressure', u)} in front, ${formatValue(sim.cyl[k].back.p - 101325, 'pressure', u)} behind`,
    };
    part(mesh(pg.piston, M('castAluminium', 'internal', cylT[k], { color: 0x8f9094, roughness: 0.5, cut: iron }), piston), 'piston', `piston${k}`, pLive);
    part(mesh(pg.rings, M('darkSteel', 'internal', cylT[k]), piston), 'piston', `piston${k}`, pLive);
    part(mesh(pg.rod, bright, piston), 'pistonRod');
    pistons.push(piston);

    const vg = c.valveGeometry(k === 1 ? 5.6 + l.INSIDE_Z : l.CYL.z - (l.LEVERS.z + 0.14), k === 1 ? 0.62 : l.VALVE_REACH - 0.07);
    const valve = group(vx, l.VALVE_Y, vz);
    const vLive = { live: () => `Cut-off ${pct(cutoffAt(sim.die))}${Math.abs(sim.die) < 0.02 ? ', middle gear' : sim.die < 0 ? ', reverse' : ', forward'}` };
    part(mesh(vg.heads, M('steel', 'internal', T.steamPipe, { color: 0xb2b0ab, roughness: 0.36 }), valve), 'valve', `valve${k}`, vLive);
    part(mesh(vg.rings, M('darkSteel', 'internal', T.steamPipe), valve), 'valve', `valve${k}`, vLive);
    part(mesh(vg.spindle, bright, valve), 'valve', `valve${k}`, vLive);
    valves.push(valve);

    // steam as seen in a section: a tint that goes with its pressure
    const ends: Rig['steam'][number] = [];
    for (let e = 0; e < 2; e++) {
      const mat = steamMaterial(ctx);
      const drum = new THREE.Mesh(c.steamDrumGeometry(), mat);
      drum.renderOrder = 3;
      (k === 1 ? tilted : model).add(drum);
      if (k !== 1) drum.position.set(side * l.CYL.x, AXLE_Y, 0);
      ends.push({ mesh: drum, mat });
    }
    steam.push(ends);
    const inner = l.PORT.in - 0.0413;
    const mid = new THREE.Mesh(c.chestSteamGeometry(1).scale(1, 1, 2 * inner - 0.004), liveMat);
    mid.renderOrder = 3;
    valve.add(mid);
    chests.live.push(mid);
    for (const e of [-1, 1]) {
      const m = new THREE.Mesh(c.chestSteamGeometry(1), exhaustMat);
      m.renderOrder = 3;
      m.position.set(vx, l.VALVE_Y, vz);
      m.userData.end = e;
      model.add(m);
      chests.exhaust.push(m);
    }
  }

  // ───────────────────────────── wheels ─────────────────────────────
  await ctx.progress('Turning the wheels');
  const wheelMat = M('paintGrey', 'internal', T.oat, { color: GREEN, metalness: 0.12, roughness: 0.38, clearcoat: 0.6, cut: 0x8a4a3a });
  const tyreMat = M('steel', 'internal', T.oat, { color: 0xa8adb3, roughness: 0.3 });
  const crankMat = M('steel', 'internal', T.bigEnd, { color: 0xa4a9b0, roughness: 0.32 });
  const wheelLive = {
    live: (u: UnitSystem) => `${formatValue(Math.abs(o().wheelRpm), 'rpm', u)}${sim.slipping ? ', slipping' : ''}`,
  };
  const axles = l.AXLES.map((z, k) => {
    const g = group(0, AXLE_Y, z);
    const w = r.coupledAxleGeometry(k);
    const key = k === 1 ? 'drivingAxle' : 'coupledAxles';
    part(mesh(w.body, wheelMat, g), key, key, wheelLive);
    part(mesh(w.steel, k === 1 ? crankMat : tyreMat, g), key, key, wheelLive);
    return g;
  });
  // the wheels that do not drive have no rollers: they stand still on their rails, however fast the engine runs
  const bogieGeo = r.smallAxleGeometry('bogie');
  for (const z of l.BOGIE.z) {
    const g = group(0, l.BOGIE.r, z);
    part(mesh(bogieGeo.body, wheelMat, g), 'bogie');
    part(mesh(bogieGeo.steel, tyreMat, g), 'bogie');
  }
  part(mesh(r.bogieFrameGeometry(), M('paintBlack', 'casing', T.oat, { roughness: 0.55 })), 'bogie');
  const carryGeo = r.smallAxleGeometry('carrying');
  const carrying = group(0, l.CARRYING.r, l.CARRYING.z);
  part(mesh(carryGeo.body, wheelMat, carrying), 'carryingAxle');
  part(mesh(carryGeo.steel, tyreMat, carrying), 'carryingAxle');

  // ───────────────────────────── rods and valve gear ─────────────────────────────
  await ctx.progress('Forging the rods');
  const bronze = M('bronze', 'internal', T.rods);
  const gearMat = M('steel', 'internal', T.rods, { color: 0xb6bbc1, roughness: 0.34, metalness: 0.62 });
  const black = M('paintBlack', 'internal', T.oat, { roughness: 0.5 });
  const cr = r.couplingRodsGeometry();
  const rodGeo = r.connectingRodGeometry();
  const bars = r.slideBarsGeometry();
  const thrustLive = {
    live: (u: UnitSystem) => `Pull at the rail ${formatValue(Math.abs(o().effort), 'force', u)}`,
  };
  const sides: SideRig[] = [1, -1].map((side) => {
    const P = l.PLANE;
    const coupling = group(side * P.coupling.x, AXLE_Y, 0);
    part(mesh(cr.rods, bright, coupling), 'couplingRods');
    part(mesh(cr.bushes, bronze, coupling), 'couplingRods');
    const rod = group(side * P.main.x);
    part(mesh(rodGeo.rod, bright, rod), 'connectingRod', 'connectingRod', thrustLive);
    part(mesh(rodGeo.bushes, bronze, rod), 'connectingRod', 'connectingRod', thrustLive);
    const crosshead = group(side * l.CYL.x, AXLE_Y, 0);
    const ch = r.crossheadGeometry(side);
    part(mesh(ch.body, gearMat, crosshead), 'crosshead');
    part(mesh(ch.slipper, bronze, crosshead), 'crosshead');
    part(mesh(ch.pin, bright, crosshead), 'crosshead');
    part(mesh(bars.clone().translate(side * l.CYL.x, AXLE_Y, l.CYL.z), gearMat), 'slideBars');
    part(mesh(r.motionBracketGeometry(side), black), 'motionBracket');
    part(mesh(r.spindleGuideGeometry(side), gearMat), 'motionBracket');

    const vLive = { live: () => `Set for ${pct(cutoffAt(sim.die))} cut-off${sim.die < -0.02 ? ', reverse' : ''}` };
    const eccRod = group(side * P.rods.x);
    part(mesh(r.eccentricRodGeometry(), gearMat, eccRod), 'returnCrank');
    const link = group(0, GEAR.link.y, GEAR.link.z);
    part(mesh(r.linkGeometry(side), gearMat, link), 'link', 'link', vLive);
    const die = group(side * P.gear.x);
    part(mesh(r.dieGeometry(side), bronze, die), 'radiusRod', 'radiusRod', vLive);
    const radius = group(side * P.rods.x);
    part(mesh(r.radiusRodGeometry(), gearMat, radius), 'radiusRod', 'radiusRod', vLive);
    const lever = group();
    part(mesh(r.combinationLeverGeometry(side), gearMat, lever), 'combinationLever');
    const union = group(side * P.rods.x);
    part(mesh(r.unionLinkGeometry(), gearMat, union), 'unionLink');
    const head = group(side * l.CYL.x, l.VALVE_Y, 0);
    part(mesh(r.spindleHeadGeometry(), gearMat, head), 'combinationLever');
    const arm = group(side * P.lift.x, l.WEIGHSHAFT.y, l.WEIGHSHAFT.z);
    part(mesh(r.liftingArmGeometry(), gearMat, arm), 'weighshaft', 'weighshaft', vLive);
    const blk = group(side * P.lift.x);
    part(mesh(r.liftingBlockGeometry(side), bronze, blk), 'weighshaft', 'weighshaft', vLive);
    return { side, coupling, rod, crosshead, eccRod, link, die, radius, lever, union, head, arm, block: blk };
  });
  const weighshaft = group(0, l.WEIGHSHAFT.y, l.WEIGHSHAFT.z);
  part(mesh(r.weighshaftGeometry(), gearMat, weighshaft), 'weighshaft');
  part(mesh(r.weighshaftBearingsGeometry(), black), 'weighshaft');
  const reachRod = group(l.WEIGHSHAFT.reachX);
  // it runs along the outside of the boiler, and goes with the side of it that is cut away
  part(mesh(r.reachRodGeometry(REACH_LENGTH), M('steel', 'casing', T.rods, { color: 0xb6bbc1, roughness: 0.34, metalness: 0.62 }), reachRod), 'reachRod');

  const insideRod = group();
  const ig = r.insideRodGeometry();
  const hotLive = { live: liveTemp('Big end', T.bigEnd) };
  part(mesh(ig.rod, bright, insideRod), 'insideRod', 'insideRod', hotLive);
  part(mesh(ig.brasses, M('bronze', 'internal', T.bigEnd), insideRod), 'insideRod', 'insideRod', hotLive);
  const insideCrosshead = group(0, 0, 0, tilted);
  const ich = r.crossheadGeometry(0);
  part(mesh(ich.body, gearMat, insideCrosshead), 'crosshead');
  part(mesh(ich.slipper, bronze, insideCrosshead), 'crosshead');
  part(mesh(ich.pin, bright, insideCrosshead), 'crosshead');
  part(mesh(bars.clone().translate(0, 0, -l.INSIDE.s), gearMat, tilted), 'slideBars');

  const leverLive = { live: () => (sim.faults.conjugated ? 'Pins worn: the inside valve overruns its travel' : `Inside valve ${(sim.cyl[1].valve * 1000).toFixed(0)} mm from its middle`) };
  const longLever = group(l.LEVERS.pivot, c.LEVER_Y.long, l.LEVERS.z);
  part(mesh(c.longLeverGeometry(), gearMat, longLever), 'conjugated', 'conjugated', leverLive);
  const equalLever = group(l.LEVERS.equal, c.LEVER_Y.equal, l.LEVERS.z);
  part(mesh(c.equalLeverGeometry(), gearMat, equalLever), 'conjugated', 'conjugated', leverLive);
  part(mesh(c.leverPivotGeometry(), black), 'conjugated');
  const linkGeo = c.unitLinkGeometry(0.017);
  const leverLinks = [0, 1, 2].map(() => {
    const m = mesh(linkGeo, bright);
    part(m, 'conjugated');
    return m;
  });

  // ───────────────────────────── frame ─────────────────────────────
  await ctx.progress('Setting up the frames');
  const frameMat = M('paintBlack', 'casing', T.oat, { color: 0x232527, roughness: 0.5, clearcoat: 0.2 });
  part(mesh(f.framesGeometry(), frameMat), 'frames');
  const beam = f.bufferBeamGeometry();
  part(mesh(beam.beam, M('paintRed', 'casing', T.oat)), 'bufferBeam');
  part(mesh(beam.buffers, frameMat), 'bufferBeam');
  part(mesh(beam.steel, M('steel', 'casing', T.oat, { roughness: 0.36 })), 'bufferBeam');
  const boards = f.boardsGeometry();
  part(mesh(boards.boards, M('paintBlack', 'casing', T.oat, { roughness: 0.6 })), 'boards');
  part(mesh(boards.splashers, paint), 'boards');
  part(mesh(f.handrailsGeometry(), M('steel', 'casing', T.lagging, { roughness: 0.3 })), 'handrails');
  const lamps = f.lampsGeometry();
  part(mesh(lamps.body, M('paintWhite', 'casing', T.oat)), 'lamps');
  part(mesh(lamps.lens, M('ceramic', 'casing', T.oat, { emissive: 0xffe2a8, emissiveIntensity: 0.9 })), 'lamps');
  const brakes = r.brakeGeometry();
  const brakeLive = { live: () => (sim.inputs.brake < 0.02 ? 'Off' : `On, ${pct(sim.inputs.brake)}`) };
  const brakeBlocks = group();
  part(mesh(brakes.blocks, M('castAluminium', 'internal', T.oat, { color: 0x5b5654, metalness: 0.5, roughness: 0.8, cut: iron }), brakeBlocks), 'brakes', 'brakes', brakeLive);
  part(mesh(brakes.hangers, black, brakeBlocks), 'brakes', 'brakes', brakeLive);
  const springs = r.springsGeometry();
  part(mesh(springs.springs, black), 'springs');
  part(mesh(springs.boxes, M('bronze', 'internal', T.rods, { roughness: 0.5 })), 'springs');
  part(mesh(r.sandPipesGeometry(), M('copper', 'internal', T.oat)), 'sanding', 'sanding', { live: () => (sim.inputs.sand > 0.5 ? 'On' : 'Off') });

  // ───────────────────────────── feed ─────────────────────────────
  const inj = f.injectorsGeometry();
  part(mesh(inj.bodies, M('brass', 'casing', T.oat)), 'injector', 'injector', { live: (u) => `${formatValue(o().feed, 'massFlow', u)} into the boiler${sim.injectorOn ? ', live steam injector on' : ''}${sim.exhaustInjectorOn ? ', exhaust injector on' : ''}` });
  part(mesh(inj.pipes, M('copper', 'casing', T.oat, { roughness: 0.42 })), 'feedPipes', 'feedPipes', { live: (u) => formatValue(o().feed, 'massFlow', u) });
  part(mesh(inj.steam, M('copper', 'casing', T.oat, { color: 0xa86848, roughness: 0.42 })), 'injector');
  part(mesh(merge([b.clackGeometry(1), b.clackGeometry(-1)]), M('brass', 'casing', T.water)), 'clack');

  // ───────────────────────────── cab ─────────────────────────────
  await ctx.progress('Fitting the cab');
  const cab = f.cabGeometry();
  part(mesh(cab.sheets, paint), 'cab');
  part(mesh(cab.roof, M('paintBlack', 'casing', T.oat, { roughness: 0.6 })), 'cab');
  part(mesh(cab.floor, M('paintYellow', 'casing', T.oat, { color: 0x7a5a38, roughness: 0.8 })), 'cab');
  const bh = f.backheadGeometry();
  part(mesh(bh.brass, M('brass', 'casing', T.water)), 'gauges', 'gauges', { live: (u) => formatValue(o().boilerP, 'pressure', u) });
  part(mesh(bh.steel, M('darkSteel', 'casing', T.lagging)), 'reverser');
  part(mesh(bh.dial, M('paintWhite', 'casing', T.lagging)), 'gauges', 'gauges', { live: (u) => formatValue(o().boilerP, 'pressure', u) });
  const needle = group(f.CAB_GAUGE.x, f.CAB_GAUGE.y, l.FIREBOX.shell[1] + 0.091);
  part(mesh(f.needleGeometry(f.CAB_GAUGE.r), M('paintBlack', 'internal', T.lagging), needle), 'gauges');
  const glassGeo = b.glassGeometry();
  const glassLive = { live: () => (o().level < 0 ? 'No water in sight' : o().level > 1 ? 'Full to the top' : `${pct(o().level)} of the glass`) };
  part(mesh(glassGeo.fittings, M('brass', 'casing', T.water)), 'glass', 'glass', glassLive);
  part(mesh(glassGeo.tube, M('ceramic', 'casing', T.water, { color: 0xdfeef2, roughness: 0.05, opacity: 0.35 })), 'glass', 'glass', glassLive);
  const glassWater = M('plastic', 'casing', T.water, { color: 0x2f86b8, roughness: 0.2, emissive: 0x123a55 });
  const glass = [-1, 1].map((s) => {
    const g = group(s * l.GLASS.x, l.GLASS.y0 - 0.01, l.GLASS.z + 0.09);
    part(mesh(glassGeo.water, glassWater, g), 'glass', 'glass', glassLive);
    return g;
  });
  const doorMat = M('darkSteel', 'casing', T.door, { roughness: 0.6 }, true);
  const fireDoors = [-1, 1].map((s) => {
    const g = group();
    part(mesh(f.fireDoorGeometry(s), doorMat, g), 'fireDoor', 'fireDoor', { live: () => (sim.door < 0.02 ? 'Shut' : `Open ${pct(sim.door)}`) });
    return g;
  });
  const regulatorHandle = group(0.15, 3.66, l.FIREBOX.shell[1] + 0.13);
  part(mesh(f.regulatorHandleGeometry(), bright, regulatorHandle), 'regulatorHandle', 'regulatorHandle', regLive);
  const reverser = group(f.REVERSER.x, f.REVERSER.y, f.REVERSER.z + 0.27);
  part(mesh(f.reverserHandleGeometry(), bright, reverser), 'reverser', 'reverser', { live: () => `Set to ${pct(Math.abs(sim.inputs.cutoff))}${sim.inputs.cutoff < 0 ? ' in reverse' : ''}` });
  const brakeHandle = group(f.BRAKE_HANDLE.x, f.BRAKE_HANDLE.y, f.BRAKE_HANDLE.z);
  part(mesh(f.brakeLeverGeometry(), M('brass', 'internal', T.oat), brakeHandle), 'brakeHandle', 'brakeHandle', brakeLive);

  // ── what is written on her ──
  const brassPlate = label(1024, 104, (g, w, h) => {
    g.fillStyle = '#a3823a';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#17150f';
    g.fillRect(7, 7, w - 14, h - 14);
    g.fillStyle = '#e4c878';
    g.font = `700 ${h * 0.66}px "Gill Sans", "Trebuchet MS", "Segoe UI", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('FLYING SCOTSMAN', w / 2, h * 0.54, w * 0.93);
  });
  const number = label(512, 168, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.font = `700 ${h * 0.88}px "Gill Sans", "Trebuchet MS", "Segoe UI", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#7a1f16';
    g.fillText('4472', w / 2 + 6, h * 0.55, w * 0.95);
    g.fillStyle = '#e9c566';
    g.fillText('4472', w / 2, h * 0.52, w * 0.95);
  });
  const decal = (tex: THREE.Texture, p: { x: number; y: number; z: number; w: number; h: number }, s: number, see: boolean): THREE.Mesh => {
    const mat = materials.own(new THREE.MeshStandardMaterial({ map: tex, transparent: see, roughness: 0.45, metalness: 0.1, side: THREE.FrontSide }));
    ctx.cutaway.register(mat, 'casing');
    const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), mat);
    m.position.set(s * p.x, p.y, p.z);
    m.rotation.y = (s * Math.PI) / 2;
    model.add(m);
    return m;
  };
  for (const picture of [brassPlate, number]) materials.own(picture);
  for (const s of [1, -1]) {
    part(decal(brassPlate, f.NAMEPLATE, s, false), 'nameplate');
    decal(number, f.CAB_NUMBER, s, true);
  }

  // ───────────────────────────── testing plant ─────────────────────────────
  await ctx.progress('Setting it on the testing plant');
  const rollerGeo = f.rollerGeometry();
  const rollerMat = M('steel', 'fixture', T.oat, { color: 0x6f757d, roughness: 0.42 });
  const rollers = l.AXLES.map((z) => {
    const g = group(0, -f.ROLLER.r, z);
    part(mesh(rollerGeo, rollerMat, g), 'rollers', 'rollers', { live: (u) => formatValue(sim.outputs.speed, 'landSpeed', u) });
    return g;
  });
  const stand = M('standSteel', 'fixture');
  part(mesh(f.plantBrakesGeometry(), M('paintBlue', 'fixture', T.plantBrake, { color: 0x355a7c })), 'plantBrakes', 'plantBrakes', { live: (u) => `${formatValue(Math.max(0, o().drawbarPower ?? 0), 'power', u)} turned into heat` });
  const plant = f.plantGeometry();
  part(mesh(plant.bearings, M('paintBlue', 'fixture', T.oat, { color: 0x355a7c })), 'rollers');
  part(mesh(plant.girders, stand), 'girders');
  part(mesh(plant.rails, M('steel', 'fixture', T.oat, { roughness: 0.4 })), 'girders');
  const db = f.drawbarGeometry();
  const pullLive = { live: (u: UnitSystem) => `Pull ${formatValue(o().drawbar, 'force', u)}` };
  part(mesh(db.bar, M('steel', 'fixture')), 'drawbar', 'drawbar', pullLive);
  part(mesh(db.cell, M('paintYellow', 'fixture')), 'drawbar', 'drawbar', pullLive);
  part(mesh(db.post, stand), 'drawbar', 'drawbar', pullLive);
  const pf = f.platformGeometry();
  part(mesh(pf.deck, M('paintYellow', 'fixture', T.oat, { color: 0x7a5a38, roughness: 0.8 })), 'platform');
  part(mesh(pf.frame, stand), 'platform');
  part(mesh(pf.bin, M('paintGrey', 'fixture', T.oat, { color: 0x5b656e })), 'platform');
  part(mesh(pf.coal, M('blackOxide', 'fixture', T.oat, { color: 0x17171a, roughness: 0.45, metalness: 0.1, flatShading: true })), 'coal', 'coal', { live: (u) => `${mass(o().coalUsed, u)} used` });
  const tank = f.tankGeometry();
  const tankLive = { live: (u: UnitSystem) => `${mass(o().waterUsed, u)} used` };
  part(mesh(tank.tank, M('paintGrey', 'fixture', T.oat, { color: 0x6b7a86 })), 'tank', 'tank', tankLive);
  part(mesh(tank.pipes, M('copper', 'fixture')), 'tank', 'tank', tankLive);

  const fig = figureGeometry();
  const overalls = M('rubber', 'fixture', T.oat, { color: 0x34465e, roughness: 0.9 });
  const cap = M('plastic', 'fixture', T.oat, { color: 0x15171a, roughness: 0.8 });
  for (const [x, y, z, turn] of [
    [0.86, l.CAB.floor, 6.95, Math.PI + 0.25],
    [-0.2, l.CAB.floor, 8.12, Math.PI + 0.2],
  ]) {
    const g = group(x, y, z);
    g.rotation.y = turn;
    part(mesh(fig.body, overalls, g), 'figure');
    part(mesh(fig.helmet, cap, g), 'figure');
  }

  // ───────────────────────────── name tags ─────────────────────────────
  tag(v3(0.9, 3.3, -0.4), 'barrel', 'barrel', 'Boiler');
  tag(v3(1.16, 2.95, 4.9), 'fireboxShell', 'fireboxShell', 'Firebox');
  tag(v3(0.6, 1.5, 5.4), 'grate');
  tag(v3(0.98, 1.0, 5.2), 'ashpan');
  tag(v3(0, 4.03, l.BOILER.dome.z), 'dome');
  tag(v3(0, 4.06, 4.6), 'safetyValves');
  tag(v3(0.24, 4.22, 5.5), 'whistle');
  tag(v3(0.93, 2.85, -5.3), 'smokebox');
  // these go with the smokebox when it is lifted off, and stay when it is cut in half
  tag(v3(-0.02, 3.7, -6.2), 'smokeboxDoor', 'smokeboxDoor', undefined, true);
  tag(v3(-0.02, 4.04, -4.74), 'chimney', 'chimney', undefined, true);
  tag(v3(-0.02, 2.2, -4.58), 'blastPipe', 'blastPipe', undefined, true);
  tag(v3(-0.02, 2.7, -4.98), 'kylchap', 'kylchap', 'Kylchap petticoats', true);
  tag(v3(-0.02, 1.9, -4.92), 'exhaustPipes', 'exhaustPipes', undefined, true);
  tag(v3(0, 3.68, -3.3), 'header');
  tag(v3(0.5, 2.62, -0.9), 'tubes', 'tubes', 'Tubes');
  tag(v3(0, 3.6, -1.5), 'dryPipe');
  tag(v3(0, 3.05, -3.25), 'elements');
  tag(v3(1.12, 2.5, -4.3), 'steamPipes', 'steamPipes', 'Steam pipe', true);
  tag(v3(1.33, 1.0, l.CYL.z), 'cylinder', 'cylinder0', 'Right-hand cylinder', true);
  tag(v3(-1.33, 1.0, l.CYL.z), 'cylinder', 'cylinder2', 'Left-hand cylinder', true);
  // a little below the middle of the chests, where the cut that opens them from above goes
  tag(v3(l.CYL.x, l.VALVE_Y - 0.06, l.CYL.z - 0.5), 'steamChest', 'chest0', 'Right-hand steam chest', true);
  tag(v3(-l.CYL.x, l.VALVE_Y - 0.06, l.CYL.z - 0.5), 'steamChest', 'chest2', 'Left-hand steam chest', true);
  tag(v3(l.INSIDE.valveX - 0.04, l.VALVE_Y - 0.06, l.INSIDE_Z - 0.45), 'steamChest', 'chest1', 'Inside steam chest', true);
  tag(v3(0, 1.58, l.INSIDE_Z), 'cylinderInside', 'cylinder1');
  tag(v3(0, 1.68, l.LEVERS.z), 'conjugated');
  tag(v3(1.12, 1.2, -2.9), 'slideBars');
  tag(v3(1.22, 1.98, -2.12), 'link');
  tag(v3(1.28, 2.16, -1.1), 'weighshaft', 'weighshaft', 'Weighshaft');
  tag(v3(1.28, 1.98, 2.6), 'reachRod');
  tag(v3(0.95, 2.14, l.AXLES[1]), 'drivingAxle', 'drivingAxle', 'Driving wheels');
  tag(v3(0.98, 0.86, 1.1), 'couplingRods', 'couplingRods', 'Coupling rod');
  tag(v3(0.86, 1.05, (l.BOGIE.z[0] + l.BOGIE.z[1]) / 2), 'bogie');
  tag(v3(0.86, 1.2, l.CARRYING.z), 'carryingAxle');
  tag(v3(1.14, 0.62, 6.3), 'injector');
  tag(v3(1.05, 3.1, -1.62), 'clack');
  tag(v3(l.CAB.side + 0.01, 3.2, 6.6), 'cab');
  tag(v3(0, 1.75, -7.3), 'bufferBeam');
  tag(v3(0, 0.05, l.AXLES[2] + 0.6), 'rollers');
  tag(v3(-1.85, 0.05, l.AXLES[1]), 'plantBrakes');
  tag(v3(0, 1.6, 9.2), 'drawbar', 'drawbar', 'Drawbar, weighing cell');
  tag(v3(1.2, 0.72, 8.8), 'tank');
  tag(v3(0, 2.9, 9.1), 'coal');
  tag(v3(0.86, 3.68, 6.95), 'figure', 'figure', '1.75 m');

  const pull = new ForceArrow(ctx, [0.5, 0]);
  pull.group.position.copy(l.toWorld(0, l.DRAWBAR.y, l.DRAWBAR.z));
  root.add(pull.group);

  return {
    root,
    model,
    kit,
    axles,
    rollers,
    sides,
    insideRod,
    insideCrosshead,
    pistons,
    valves,
    steam,
    chests,
    longLever,
    equalLever,
    leverLinks,
    weighshaft,
    reachRod,
    reverser,
    regulator,
    regulatorHandle,
    brakeHandle,
    brakeBlocks,
    fireDoors,
    damper,
    safety,
    needle,
    glass,
    bundle: { tubes: [tubes.small, tubes.flues], elements },
    fireBed,
    bedMat,
    plugMat,
    pull,
  };
}

/** from the weighshaft's arm, upright, to the screw in the cab */
export const REACH_LENGTH = f.REVERSER.z - 0.3 - l.WEIGHSHAFT.z;

/** A tint for steam, that can be seen through and is cut away with the casings. */
function steamMaterial(ctx: BenchContext): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
  ctx.cutaway.register(m, 'fluid');
  return m;
}
