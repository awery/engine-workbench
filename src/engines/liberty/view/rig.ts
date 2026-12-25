import * as THREE from 'three';
import { v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import { clamp01 } from '../../../core/mathx';
import type { BenchContext, UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { figureGeometry } from '../../shared/figure';
import { ForceArrow } from '../../shared/forceArrow';
import { RigKit } from '../../shared/rigkit';
import { satT } from '../../shared/steamTable';
import * as c from '../model/cylinders';
import * as f from '../model/frame';
import * as l from '../model/layout';
import * as pl from '../model/plant';
import * as r from '../model/running';
import { CYL_NAMES, CYL_SHORT, TELEGRAPH, TELEGRAPH_STOP } from '../params';
import { PART_TEXT } from '../partsInfo';
import { ATM, type LibertySim } from '../sim';
import { gauge, power, thrust as thrustText } from './format';

type TempFn = (s: LibertySim) => number;

const oat = (s: LibertySim) => s.inputs.oat;
const mix = (a: TempFn, w: number, z: TempFn): TempFn => (s) => a(s) + w * (z(s) - a(s));
/** Metal round a chest: as hot as the steam in it, once the engine is warm. */
const chest = (k: number): TempFn => (s) => (s.chest[k].p > 0.3e5 && s.cyl[k].purged > 0.5 ? 0.5 * satT(s.chest[k].p) + 0.5 * s.cyl[k].wall : s.cyl[k].wall);
const main: TempFn = (s) => (s.inputs.stopValve > 0.5 ? s.steamTemp : oat(s) + 0.3 * (s.steamTemp - oat(s)));
/** Temperatures of the parts in deg C, for the thermal view. */
export const temps = {
  oat,
  sea: (s: LibertySim) => s.inputs.sea,
  main: (s: LibertySim) => s.steamTemp,
  behindStop: main,
  cyl0: (s: LibertySim) => s.cyl[0].wall,
  cyl1: (s: LibertySim) => s.cyl[1].wall,
  cyl2: (s: LibertySim) => s.cyl[2].wall,
  chest0: chest(0),
  chest1: chest(1),
  chest2: chest(2),
  lagging: mix(oat, 0.12, (s) => s.cyl[1].wall),
  exhaust: (s: LibertySim) => s.condT,
  condenser: mix(oat, 0.75, (s) => s.condT),
  tubes: (s: LibertySim) => s.tubeT,
  boxes: (s: LibertySim) => s.inputs.sea + (s.tubeT - s.inputs.sea),
  hotwell: (s: LibertySim) => s.outputs.hotwell,
  pin0: (s: LibertySim) => s.bearing[0],
  pin1: (s: LibertySim) => s.bearing[1],
  pin2: (s: LibertySim) => s.bearing[2],
  mains: (s: LibertySim) => s.bearing[3],
  guides: (s: LibertySim) => s.bearing[4],
  shaft: mix(oat, 0.6, (s) => s.bearing[3]),
  rods: mix(oat, 0.4, (s) => s.bearing[4]),
} satisfies Record<string, TempFn>;

/** What moves at one cylinder. */
export interface CylRig {
  piston: THREE.Group;
  crosshead: THREE.Group;
  rod: THREE.Group;
  valve: THREE.Group;
  eccentrics: THREE.Group;
  ahead: THREE.Group;
  astern: THREE.Group;
  link: THREE.Group;
  block: THREE.Group;
  drag: THREE.Group;
  armPin: THREE.Group;
}
export interface Rig {
  root: THREE.Group;
  /** the engine, in metres, shaft at y = 0 */
  model: THREE.Group;
  kit: RigKit<LibertySim>;
  /** everything that goes round with the shaft */
  turning: THREE.Group[];
  cyl: CylRig[];
  reverseShaft: THREE.Group;
  reverseWheel: THREE.Group;
  reverseWorm: THREE.Group[];
  reachRod: THREE.Group;
  beam: THREE.Group;
  beamLinks: THREE.Group;
  pumpLinks: THREE.Group;
  pumpRods: THREE.Group;
  turningWorm: THREE.Group;
  turningWormScrew: THREE.Group;
  turningFly: THREE.Group;
  circWheel: THREE.Group;
  throttleWheel: THREE.Group;
  stopWheel: THREE.Group;
  reversingLever: THREE.Group;
  pointer: THREE.Group;
  handle: THREE.Group;
  needles: THREE.Group[];
  /** steam in the cylinders: upper and lower end of each */
  steam: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }[][];
  /** in the chests: HP, the two receivers, and the way to the condenser */
  chests: THREE.MeshBasicMaterial[];
  condSteam: THREE.MeshBasicMaterial;
  /** iron of the bearing that can run dry */
  thrust: ForceArrow;
}

/** A tint for steam, that can be seen through and is cut away with the casings. */
function steamMaterial(ctx: BenchContext): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
  ctx.cutaway.register(m, 'fluid');
  return m;
}

function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const FACE = '"Gill Sans", "Trebuchet MS", "Segoe UI", sans-serif';

/** The face of the telegraph: ahead on the forward side, astern on the after one. */
const telegraphFace = (): THREE.Texture =>
  canvas(512, 512, (g) => {
    g.translate(256, 256);
    g.fillStyle = '#efe9d8';
    g.beginPath();
    g.arc(0, 0, 254, 0, 7);
    g.fill();
    const step = (38 * Math.PI) / 180;
    TELEGRAPH.forEach((t, i) => {
      const a = (i - TELEGRAPH_STOP) * step;
      g.save();
      g.rotate(a);
      g.fillStyle = i === TELEGRAPH_STOP ? '#b03024' : i > TELEGRAPH_STOP ? '#e2d9bf' : '#d3c7a6';
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, 246, -Math.PI / 2 - step / 2, -Math.PI / 2 + step / 2);
      g.closePath();
      g.fill();
      g.strokeStyle = '#2a2418';
      g.lineWidth = 3;
      g.stroke();
      g.fillStyle = i === TELEGRAPH_STOP ? '#fff6e6' : '#1d1a12';
      g.textAlign = 'center';
      g.font = `700 38px ${FACE}`;
      const words = t.label.toUpperCase().split(' ');
      words.forEach((w, n) => g.fillText(w, 0, -196 + n * 38, 126));
      g.restore();
    });
    g.fillStyle = '#efe9d8';
    g.beginPath();
    g.arc(0, 0, 96, 0, 7);
    g.fill();
    g.stroke();
    g.fillStyle = '#1d1a12';
    g.textAlign = 'center';
    g.font = `700 25px ${FACE}`;
    g.fillText('ASTERN', -46, 56, 88);
    g.fillText('AHEAD', 50, 56, 84);
  });
/** Face of a gauge with a scale of so many parts; `zero` where nothing is shown, for a scale that reads both ways. */
const dialFace = (name: string, unit: string, marks: string[]): THREE.Texture =>
  canvas(256, 256, (g) => {
    g.translate(128, 128);
    g.fillStyle = '#f3f0e6';
    g.beginPath();
    g.arc(0, 0, 127, 0, 7);
    g.fill();
    g.fillStyle = g.strokeStyle = '#1b1b1b';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const n = marks.length - 1;
    for (let i = 0; i <= n * 5; i++) {
      const a = ((135 + (270 * i) / (n * 5)) * Math.PI) / 180;
      const big = i % 5 === 0;
      g.lineWidth = big ? 5 : 2;
      g.beginPath();
      g.moveTo(Math.cos(a) * (big ? 98 : 106), Math.sin(a) * (big ? 98 : 106));
      g.lineTo(Math.cos(a) * 117, Math.sin(a) * 117);
      g.stroke();
      if (big) {
        g.font = `600 23px ${FACE}`;
        g.fillText(marks[i / 5], Math.cos(a) * 78, Math.sin(a) * 78);
      }
    }
    g.font = `700 25px ${FACE}`;
    g.fillText(name, 0, 62);
    g.font = `500 18px ${FACE}`;
    g.fillText(unit, 0, 88);
  });

export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: LibertySim): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'triple-expansion';
  const model = new THREE.Group();
  model.scale.setScalar(l.SCALE);
  model.position.set(0, l.SHAFT_Y, l.FORE);
  root.add(model);
  const kit = new RigKit<LibertySim>(ctx, materials, sim, model, PART_TEXT, temps.oat);
  const { M, mesh, part, tag, liveTemp } = kit;
  const o = () => sim.outputs;
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const group = (x = 0, y = 0, z = 0, parent: THREE.Object3D = model): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };
  const T = temps;
  const cylT = [T.cyl0, T.cyl1, T.cyl2];
  const chestT = [T.chest0, T.chest1, T.chest2];
  const pinT = [T.pin0, T.pin1, T.pin2];
  /** cut cast iron */
  const iron = 0xb4584a;
  const PAINT = 0x66757a;

  // ───────────────────────────── cylinders ─────────────────────────────
  await ctx.progress('Casting the cylinders');
  const cyl: CylRig[] = [];
  const steam: Rig['steam'] = [];
  const powers = ['powerHP', 'powerMP', 'powerLP'];
  // polished every day: they shine whichever way they face, so they are given a little of the look of paint
  const bright = M('steel', 'internal', T.rods, { color: 0xc9cdd2, roughness: 0.3, metalness: 0.62 });
  const gearMat = M('steel', 'internal', T.rods, { color: 0xb3b8be, roughness: 0.36, metalness: 0.62 });
  const nutMat = M('darkSteel', 'internal', T.rods, { color: 0x50555b, roughness: 0.45 });
  const coverMat = M('steel', 'casing', T.lagging, { color: 0x80848a, roughness: 0.42, cut: iron });
  const cylKeys = ['cylinderHP', 'cylinderMP', 'cylinderLP'];
  for (const k of [0, 1, 2]) {
    if (k) await ctx.progress(`Boring the ${CYL_NAMES[k].toLowerCase()} cylinder`);
    const z = l.CYL.z[k];
    const live = (u: UnitSystem) => {
      const s = sim.cyl[k];
      const wet = s.top.water + s.bottom.water;
      return `${power(o()[powers[k]], u)}, iron at ${formatValue(s.wall, 'temperature', u)}${wet > 0.6 ? `, ${wet.toFixed(1)} kg of water in it` : ''}`;
    };
    const cast = M('castAluminium', 'casing', cylT[k], { color: 0x6e6a66, metalness: 0.45, roughness: 0.75, cut: iron });
    part(mesh(c.cylinderGeometry(k), cast), cylKeys[k], `cylinder${k}`, { live });
    part(mesh(c.linerGeometry(k), M('steel', 'casing', cylT[k], { color: 0x9da1a6, roughness: 0.3, cut: iron })), cylKeys[k], `cylinder${k}`, { live });
    part(mesh(c.coverGeometry(k), coverMat), 'covers');

    const piston = group(0, 0, z);
    const pg = c.pistonGeometry(k);
    const pLive = { live: (u: UnitSystem) => `${gauge(sim.cyl[k].top.p - ATM, u)} above, ${gauge(sim.cyl[k].bottom.p - ATM, u)} below` };
    part(mesh(pg.piston, M('castAluminium', 'internal', cylT[k], { color: 0x8f9094, roughness: 0.5, cut: iron }), piston), 'piston', `piston${k}`, { name: `${CYL_SHORT[k]} piston`, ...pLive });
    part(mesh(pg.rings, M('darkSteel', 'internal', cylT[k]), piston), 'piston', `piston${k}`, { name: `${CYL_SHORT[k]} piston`, ...pLive });
    part(mesh(pg.rod, bright, piston), 'pistonRod');

    const crosshead = group(0, 0, z);
    const ch = r.crossheadGeometry(k);
    part(mesh(ch.body, gearMat, crosshead), 'crosshead');
    part(mesh(ch.shoe, M('steel', 'internal', T.guides, { color: 0x9a9da1, roughness: 0.45, metalness: 0.6 }), crosshead), 'crosshead');
    part(mesh(ch.metal, M('bronze', 'internal', T.guides), crosshead), 'crosshead', 'crosshead', { live: liveTemp('Guides', T.guides) });

    const rod = group(0, 0, z);
    const rg = r.connectingRodGeometry();
    part(mesh(rg.rod, bright, rod), 'connectingRod');
    part(mesh(rg.brasses, M('bronze', 'internal', pinT[k], {}, true), rod), 'bigEnd', `bigEnd${k}`, { name: `${CYL_SHORT[k]} crank pin bearing`, live: liveTemp('Bearing', pinT[k]) });
    part(mesh(rg.bolts, nutMat, rod), 'connectingRod');

    // ── valve and link gear ──
    const vz = l.CHEST.z[k];
    const valve = group(0, 0, vz);
    const vg = c.valveGeometry(k);
    const vKey = k === 0 ? 'valvePiston' : 'valveSlide';
    const vLive = { live: () => `${(sim.cyl[k].valve * 1000).toFixed(0)} mm from its middle` };
    part(mesh(vg.valve, M('steel', 'internal', chestT[k], { color: 0xa9a49a, roughness: 0.4, cut: iron }), valve), vKey, `valve${k}`, { name: k === 0 ? undefined : `${CYL_SHORT[k]} slide valve`, ...vLive });
    part(mesh(vg.rod, bright, valve), 'valveRod');
    const eccentrics = group();
    part(mesh(r.eccentricsGeometry(k), M('castAluminium', 'internal', T.shaft, { color: 0x85888c, roughness: 0.5, cut: iron }), eccentrics), 'eccentrics');
    const strapMat = M('bronze', 'internal', T.mains, { color: 0x9c8350, roughness: 0.45 });
    const eccRod = (way: number): THREE.Group => {
      const g = group(0, 0, vz);
      const e = r.eccentricRodGeometry(way);
      const id = way > 0 ? 'eccentricRodAhead' : 'eccentricRodAstern';
      const name = way > 0 ? 'Eccentric rod, ahead' : 'Eccentric rod, astern';
      part(mesh(e.rod, gearMat, g), 'eccentricRods', id, { name });
      part(mesh(e.strap, strapMat, g), 'eccentricRods', id, { name });
      part(mesh(e.bolts, nutMat, g), 'eccentricRods', id, { name });
      return g;
    };
    const ahead = eccRod(1);
    const astern = eccRod(-1);
    const gLive = { live: () => `Gear ${Math.abs(sim.gear) < 0.04 ? 'in the middle' : `${pct(Math.abs(sim.gearOf(k)))} ${sim.gear > 0 ? 'ahead' : 'astern'}`}` };
    const link = group(0, 0, vz);
    part(mesh(r.linkGeometry(), gearMat, link), 'link', 'link', gLive);
    const block = group(0, 0, vz);
    const bg = r.linkBlockGeometry();
    part(mesh(bg.pin, bright, block), 'link', 'link', gLive);
    part(mesh(bg.slippers, M('bronze', 'internal', T.rods), block), 'link', 'link', gLive);
    const drag = group(0, 0, vz);
    part(mesh(r.dragLinkGeometry(), gearMat, drag), 'dragLinks', 'dragLinks', gLive);
    const armPin = group(0, 0, vz);
    const ap = r.armPinGeometry();
    part(mesh(ap.pin, bright, armPin), 'reverseShaft', 'reverseShaft', gLive);
    part(mesh(ap.screw, M('brass', 'internal', T.oat), armPin), 'reverseShaft', 'reverseShaft', gLive);
    cyl.push({ piston, crosshead, rod, valve, eccentrics, ahead, astern, link, block, drag, armPin });

    // steam as seen in a section: a tint that goes with its pressure
    const ends: Rig['steam'][number] = [];
    for (let e = 0; e < 2; e++) {
      const mat = steamMaterial(ctx);
      const drum = new THREE.Mesh(c.steamDrumGeometry(k), mat);
      drum.renderOrder = 3;
      drum.position.set(0, l.CYL.bottom, z);
      model.add(drum);
      ends.push({ mesh: drum, mat });
    }
    steam.push(ends);
  }
  const chests: THREE.MeshBasicMaterial[] = [];
  for (const k of [0, 1, 2, 3]) {
    const mat = steamMaterial(ctx);
    const m = new THREE.Mesh(c.chestSteamGeometry(k), mat);
    m.renderOrder = 3;
    model.add(m);
    chests.push(mat);
  }

  await ctx.progress('Lagging them');
  part(mesh(c.chestCoversGeometry(), coverMat), 'chestCovers');
  part(mesh(c.glandsGeometry(), M('bronze', 'casing', T.cyl1, { color: 0x9a7f4c, roughness: 0.45 })), 'glands');
  const reliefMat = M('brass', 'casing', T.cyl1);
  part(mesh(c.reliefValvesGeometry(), reliefMat), 'relief', 'relief', { live: () => (Math.max(...sim.relief) > 0.05 ? 'Blowing' : 'Shut') });
  const lag = c.laggingGeometry();
  part(mesh(lag.side, M('paintWhite', 'casing', T.lagging, { color: 0xd9d4c6, roughness: 0.55, clearcoat: 0.15, cut: 0xe8dcae })), 'lagging', 'lagging', { live: liveTemp('Outside', T.lagging) });
  part(mesh(lag.top, M('darkSteel', 'casing', T.lagging, { color: 0x4d5257, roughness: 0.6 })), 'lagging');
  part(mesh(lag.rim, M('paintBlack', 'casing', T.lagging, { color: 0x5a4632, roughness: 0.4 })), 'lagging');

  // ───────────────────────────── steam ─────────────────────────────
  await ctx.progress('Laying the steam pipes');
  const pipeMat = M('paintWhite', 'casing', T.main, { color: 0xc9c2b0, roughness: 0.6, clearcoat: 0.1 });
  part(mesh(c.steamPipeGeometry(), pipeMat), 'steamPipe', 'steamPipe', { live: (u) => `${formatValue(o().boilerP, 'pressure', u, 1)}, ${formatValue(o().steam, 'massFlow', u)}` });
  const vv = c.valvesGeometry();
  const valveMat = M('paintGrey', 'casing', T.behindStop, { color: 0x7b6a55, roughness: 0.5, cut: iron });
  const stopLive = { live: () => (sim.inputs.stopValve > 0.5 ? 'Open' : 'Shut') };
  part(mesh(vv.stop, valveMat), 'stopValve', 'stopValve', stopLive);
  const stopWheel = group(0, 6.32, l.THROTTLE.z - 0.12);
  part(mesh(vv.stopWheel.translate(0, -6.32, -(l.THROTTLE.z - 0.12)), M('paintRed', 'casing', T.oat), stopWheel), 'stopValve', 'stopValve', stopLive);
  const thLive = { live: (u: UnitSystem) => `${sim.inputs.throttle < 0.015 ? 'Shut' : `Open ${pct(sim.inputs.throttle)}`}, ${gauge(o().chestP, u)} behind it` };
  part(mesh(vv.throttle, valveMat), 'throttle', 'throttle', thLive);
  const by = c.bypassGeometry();
  const byLive = { live: () => (sim.inputs.bypass < 0.02 ? 'Shut' : `Open ${pct(sim.inputs.bypass)}`) };
  part(mesh(by.pipes, M('copper', 'casing', T.main)), 'bypass', 'bypass', byLive);
  part(mesh(by.valve, M('brass', 'casing', T.main)), 'bypass', 'bypass', byLive);
  const dr = c.drainsGeometry();
  const drLive = { live: () => (sim.inputs.drains > 0.5 ? 'Open' : 'Shut') };
  part(mesh(dr.pipes, M('copper', 'casing', T.cyl0, { roughness: 0.45 })), 'drains', 'drains', drLive);
  part(mesh(dr.cocks, M('brass', 'casing', T.cyl0)), 'drains', 'drains', drLive);
  part(mesh(c.exhaustPipeGeometry(), M('paintWhite', 'casing', T.exhaust, { color: 0xbdb7a6, roughness: 0.6, cut: iron })), 'exhaustPipe', 'exhaustPipe', { live: (u) => `${gauge(-o().vacuum, u)}, ${formatValue(sim.condT, 'temperature', u)}` });

  // ───────────────────────────── shaft ─────────────────────────────
  await ctx.progress('Shrinking the crankshaft together');
  const shaft = group();
  const cs = r.crankshaftGeometry();
  const rpmLive = { live: (u: UnitSystem) => `${formatValue(Math.abs(o().rpm), 'rpm', u, 1)}${o().rpm < -0.5 ? ' astern' : ''}` };
  part(mesh(cs.shaft, M('steel', 'internal', T.shaft, { color: 0xb4b8bd, roughness: 0.33, metalness: 0.7 }), shaft), 'crankshaft', 'crankshaft', rpmLive);
  part(mesh(cs.wheel, M('castAluminium', 'internal', T.oat, { color: 0x6b3b33, metalness: 0.3, roughness: 0.6, cut: iron }), shaft), 'turningWheel');
  part(mesh(cs.bolts, nutMat, shaft), 'crankshaft');
  const tail = group();
  part(mesh(r.tailShaftGeometry(), M('steel', 'internal', T.oat, { color: 0xa9adb3, roughness: 0.36, metalness: 0.7 }), tail), 'tailShaft', 'tailShaft', { live: (u) => `${power(sim.shaftPower, u)} going through it` });
  const pg = r.propellerGeometry();
  const bronze = M('bronze', 'fixture', T.sea, { color: 0xb8924e, roughness: 0.34 });
  const propLive = { live: (u: UnitSystem) => `${thrustText(sim.thrust, u)}${sim.immersion < 0.97 ? `, ${pct(1 - sim.immersion)} out of the water` : ''}` };
  part(mesh(pg.hub, bronze, tail), 'propeller', 'propeller', propLive);
  part(mesh(pg.blades, bronze, tail), 'propeller', 'propeller', propLive);
  const turning = [shaft, tail];

  // ───────────────────────────── reversing gear and pumps ─────────────────────────────
  await ctx.progress('Setting the valve gear');
  const S = l.REVERSE;
  const gLive = { live: () => (Math.abs(sim.gear) < 0.04 ? 'In the middle' : `${pct(Math.abs(sim.gear))} ${sim.gear > 0 ? 'ahead' : 'astern'}`) };
  const reverseShaft = group(S.x, S.y, 0);
  part(mesh(r.reverseShaftGeometry(), gearMat, reverseShaft), 'reverseShaft', 'reverseShaft', gLive);
  const reachRod = group(0, 0, S.lever.z);
  part(mesh(r.reachRodGeometry(), gearMat, reachRod), 'reversingEngine', 'reversingEngine', gLive);
  const reverseWheel = group(S.wheel.x, S.wheel.y, S.lever.z - 0.055);
  part(mesh(f.reverseWheelGeometry(), M('bronze', 'casing', T.oat, { color: 0x8f7a4a, roughness: 0.45 }), reverseWheel), 'reversingEngine', 'reversingEngine', gLive);
  const re = f.reverseEngineGeometry();
  const paint = M('paintGrey', 'casing', T.oat, { color: PAINT, metalness: 0.2, roughness: 0.55, clearcoat: 0.25, cut: iron });
  part(mesh(re.frame, paint), 'reversingEngine', 'reversingEngine', gLive);
  const wx = S.wheel.x + S.wheel.r + 0.045;
  const reverseWorm = [re.worm, re.hand].map((g, i) => {
    const h = group(wx, 0, S.lever.z - 0.055);
    part(mesh(g.translate(-wx, 0, -(S.lever.z - 0.055)), i ? M('paintRed', 'casing', T.oat) : M('steel', 'casing', T.oat), h), 'reversingEngine', 'reversingEngine', gLive);
    return h;
  });

  const beam = group(l.BEAM.x, l.BEAM.y, l.CYL.z[2]);
  const bm = r.beamGeometry();
  part(mesh(bm.beams, gearMat, beam), 'beam');
  part(mesh(bm.pins, bright, beam), 'beam');
  part(mesh(r.beamPivotGeometry(), gearMat), 'beam');
  const beamLinks = group(0, 0, l.CYL.z[2]);
  part(mesh(r.hangerGeometry(l.BEAM.link, l.BEAM.linkZ0, l.BEAM.linkZ1), gearMat, beamLinks), 'beam');
  const pumpLinks = group(0, 0, l.CYL.z[2]);
  part(mesh(r.hangerGeometry(l.PUMP.link, l.BEAM.linkZ0, l.BEAM.linkZ1), gearMat, pumpLinks), 'beam');
  const pumpRods = group(l.PUMP.x, 0, l.PUMP.z);
  const pr = r.pumpRodsGeometry();
  part(mesh(pr.rods, bright, pumpRods), 'airPump');
  part(mesh(pr.bucket, M('bronze', 'internal', T.hotwell), pumpRods), 'airPump');

  // ───────────────────────────── frame ─────────────────────────────
  await ctx.progress('Standing it on its columns');
  part(mesh(f.bedplateGeometry(), paint), 'bedplate');
  const mb = f.mainBearingsGeometry();
  const mbLive = { live: liveTemp('Warmest', T.mains) };
  part(mesh(mb.caps, paint), 'mainBearings', 'mainBearings', mbLive);
  part(mesh(mb.shells, M('steel', 'casing', T.mains)), 'mainBearings', 'mainBearings', mbLive);
  part(mesh(mb.metal, M('ceramic', 'casing', T.mains, { color: 0xd3d6da, cut: 0xe9ebee })), 'mainBearings', 'mainBearings', mbLive);
  part(mesh(mb.bolts, M('darkSteel', 'casing', T.mains)), 'mainBearings', 'mainBearings', mbLive);
  for (const k of [0, 1, 2]) {
    for (const s of [1, -1]) part(mesh(f.columnGeometry(s, k), paint), 'columns');
    const g = f.guideGeometry(k);
    const gl = { live: liveTemp('Guide', T.guides) };
    part(mesh(g.plate, M('steel', 'casing', T.guides, { color: 0xb0b4b9, roughness: 0.32, cut: iron })), 'guide', 'guide', gl);
    part(mesh(g.bars, M('steel', 'casing', T.guides, { color: 0x969ba1, roughness: 0.4 })), 'guide', 'guide', gl);
    part(mesh(g.bolts, M('darkSteel', 'casing', T.guides)), 'guide', 'guide', gl);
  }
  part(mesh(f.bracketsGeometry(), M('paintGrey', 'casing', T.oat, { color: 0x59666b, metalness: 0.2, roughness: 0.55, cut: iron })), 'brackets');

  const te = f.turningEngineGeometry();
  const teLive = { live: () => (sim.inputs.turning > 0.5 ? 'In gear, turning the engine' : 'Swung out of the wheel') };
  part(mesh(te.base, paint), 'turningEngine', 'turningEngine', teLive);
  const turningWorm = group();
  const twx = l.TURNING.r + l.TURNING.worm;
  const turningWormScrew = group(twx, 0, l.TURNING.z, turningWorm);
  part(mesh(te.worm.translate(-twx, 0, -l.TURNING.z), M('steel', 'casing', T.oat, { roughness: 0.4 }), turningWormScrew), 'turningEngine', 'turningEngine', teLive);
  const turningFly = group(1.36, 0.46, l.BED.z1 + 0.13);
  part(mesh(te.fly.translate(-1.36, -0.46, -(l.BED.z1 + 0.13)), M('paintRed', 'casing', T.oat, { color: 0x8a3a2f }), turningFly), 'turningEngine', 'turningEngine', teLive);

  // ───────────────────────────── ship ─────────────────────────────
  await ctx.progress('Bolting it into the ship');
  const tb = f.thrustBlockGeometry();
  const tbLive = { live: (u: UnitSystem) => `${thrustText(sim.thrust, u)} ${sim.thrust < 0 ? 'astern' : 'ahead'}` };
  part(mesh(tb.housing, paint), 'thrustBlock', 'thrustBlock', tbLive);
  part(mesh(tb.shoes, M('bronze', 'casing', T.shaft)), 'thrustBlock', 'thrustBlock', tbLive);
  part(mesh(tb.bolts, M('darkSteel', 'casing')), 'thrustBlock', 'thrustBlock', tbLive);
  const st = f.sternGeometry();
  part(mesh(st.tube, M('castAluminium', 'casing', T.sea, { color: 0x6a4a40, metalness: 0.3, roughness: 0.7, cut: iron })), 'stern');
  part(mesh(st.wood, M('paintYellow', 'casing', T.sea, { color: 0x6b4a2a, roughness: 0.8, cut: 0xb98a52 })), 'stern');
  const db = f.doubleBottomGeometry();
  part(mesh(db.top, M('standSteel', 'fixture', T.oat, { color: 0x3a4148 })), 'doubleBottom');
  part(mesh(db.frames, M('standSteel', 'fixture', T.sea, { color: 0x4a332d })), 'doubleBottom');
  const pf = f.platformGeometry();
  part(mesh(pf.plates, M('standSteel', 'fixture', T.oat, { color: 0x4b5259, roughness: 0.6 })), 'platform');
  part(mesh(pf.frame, M('standSteel', 'fixture')), 'platform');

  // ───────────────────────────── condenser ─────────────────────────────
  await ctx.progress('Tubing the condenser');
  const cg = pl.condenserGeometry();
  const green = M('paintGrey', 'casing', T.condenser, { color: 0x4e6b60, metalness: 0.15, roughness: 0.55, clearcoat: 0.25, cut: iron });
  const cLive = { live: (u: UnitSystem) => `${gauge(-o().vacuum, u)}, ${formatValue(sim.condT, 'temperature', u)}, ${formatValue(Math.max(0, sim.condensing), 'massFlow', u)} of water made` };
  part(mesh(cg.shell, green), 'condenser', 'condenser', cLive);
  part(mesh(cg.plates, M('brass', 'casing', T.tubes, { roughness: 0.45 })), 'condenserTubes');
  const boxMat = M('paintGrey', 'casing', T.boxes, { color: 0x3f5a68, metalness: 0.15, roughness: 0.55, clearcoat: 0.25, cut: iron });
  const seaLive = { live: (u: UnitSystem) => (sim.circFlow < 0.03 ? 'Standing still' : `${formatValue(sim.inputs.sea, 'temperature', u)} in, ${formatValue(o().seaOut, 'temperature', u)} out`) };
  part(mesh(cg.boxes, boxMat), 'waterBoxes', 'waterBoxes', seaLive);
  part(mesh(cg.bolts, M('darkSteel', 'casing')), 'waterBoxes', 'waterBoxes', seaLive);
  part(mesh(pl.condenserTubesGeometry(), M('brass', 'casing', T.tubes, { color: 0xc7a25a, roughness: 0.34 }), model, false), 'condenserTubes', 'condenserTubes', seaLive);
  const condSteam = steamMaterial(ctx);
  const cs1 = new THREE.Mesh(pl.condenserSteamGeometry(), condSteam);
  cs1.renderOrder = 3;
  model.add(cs1);
  const wet = new THREE.MeshBasicMaterial({ color: 0x3aa0d8, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
  ctx.cutaway.register(wet, 'fluid');
  const pool = new THREE.Mesh(pl.condensateGeometry(), wet);
  pool.renderOrder = 4;
  model.add(pool);

  const ag = pl.airPumpGeometry();
  const aLive = { live: () => (sim.faults.airPump ? 'Its valves leak: it hardly draws' : Math.abs(sim.outputs.rpm) < 1 ? 'Stands still with the engine' : `${Math.abs(sim.outputs.rpm).toFixed(0)} strokes a minute`) };
  part(mesh(ag.body, green), 'airPump', 'airPump', aLive);
  part(mesh(ag.ram, M('copper', 'casing', T.hotwell)), 'airPump', 'airPump', aLive);
  part(mesh(ag.valves, M('bronze', 'casing', T.hotwell)), 'airPump', 'airPump', aLive);
  part(mesh(pl.pumpPipesGeometry(), M('copper', 'casing', T.hotwell, { roughness: 0.45 })), 'pumpPipes', 'pumpPipes', { live: (u) => `${formatValue(o().feed, 'massFlow', u)} to the boilers, ${formatValue(o().hotwell, 'temperature', u)}` });
  const cp = pl.circulatingPumpGeometry();
  const cpLive = { live: () => (sim.circFlow < 0.03 ? 'Stopped' : sim.faults.weed ? 'Running, but the sea inlet is choked' : 'Running') };
  part(mesh(cp.casing, boxMat), 'circulatingPump', 'circulatingPump', cpLive);
  part(mesh(cp.engine, paint), 'circulatingPump', 'circulatingPump', cpLive);
  const circWheel = group(pl.CIRC.x, pl.CIRC.y, pl.CIRC.z);
  part(mesh(cp.wheel, M('steel', 'casing', T.oat, { color: 0x9aa0a7 }), circWheel), 'circulatingPump', 'circulatingPump', cpLive);
  part(mesh(pl.seaPipesGeometry(), boxMat), 'seaPipes', 'seaPipes', seaLive);

  // ───────────────────────────── the place it is worked from ─────────────────────────────
  await ctx.progress('Fitting out the starting platform');
  const tg = pl.throttleGearGeometry();
  part(mesh(tg.rods, M('steel', 'casing', T.oat, { roughness: 0.36 })), 'throttleGear', 'throttleGear', thLive);
  const p = pl.PLACES;
  const throttleWheel = group(p.throttle.x, p.throttle.y, p.throttle.z);
  part(mesh(tg.wheel, M('paintRed', 'casing', T.oat), throttleWheel), 'throttleGear', 'throttleGear', thLive);
  const rl = pl.reversingLeverGeometry();
  part(mesh(rl.stand, M('brass', 'casing', T.oat, { roughness: 0.4 })), 'reversingLever', 'reversingLever', gLive);
  const reversingLever = group(p.lever.x + 0.05, p.lever.y, p.lever.z);
  part(mesh(rl.lever, bright, reversingLever), 'reversingLever', 'reversingLever', gLive);
  const tl = pl.telegraphGeometry();
  const tLive = { live: () => `${TELEGRAPH[Math.round(sim.inputs.telegraph)].label}${Math.round(sim.inputs.telegraph) === TELEGRAPH_STOP ? '' : sim.outputs.order < 0 ? ' astern' : ' ahead'}` };
  const brass = M('brass', 'casing', T.oat);
  const stand = group(p.telegraph.x, p.telegraph.y, p.telegraph.z);
  part(mesh(tl.pillar, brass, stand), 'telegraph', 'telegraph', tLive);
  part(mesh(tl.drum, brass, stand), 'telegraph', 'telegraph', tLive);
  const pointer = group(0, 0, 0, stand);
  part(mesh(tl.pointer, M('paintBlack', 'internal', T.oat), pointer), 'telegraph', 'telegraph', tLive);
  const handle = group(0, 0, 0, stand);
  part(mesh(tl.handle, bright, handle), 'telegraph', 'telegraph', tLive);
  const face = (tex: THREE.Texture, radius: number, parent: THREE.Object3D, x: number, y: number, z: number): THREE.Mesh => {
    const mat = materials.own(new THREE.MeshStandardMaterial({ map: materials.own(tex), roughness: 0.55, metalness: 0 }));
    ctx.cutaway.register(mat, 'casing');
    const m = new THREE.Mesh(new THREE.CircleGeometry(radius, 40), mat);
    m.position.set(x, y, z);
    m.rotation.y = Math.PI / 2;
    parent.add(m);
    return m;
  };
  part(face(telegraphFace(), 0.192, stand, 0.0665, 0, 0), 'telegraph', 'telegraph', tLive);

  const gb = pl.gaugeBoardGeometry();
  part(mesh(gb.board, M('paintGrey', 'casing', T.oat, { color: 0x2f3438, roughness: 0.6 })), 'gauges');
  part(mesh(gb.rims, brass), 'gauges');
  const needleMat = M('paintBlack', 'internal', T.oat, { color: 0xa02018 });
  const NAMES: [string, string, string[]][] = [
    ['BOILER', 'psi', ['0', '100', '200', '300']],
    ['H.P.', 'psi', ['0', '100', '200', '300']],
    ['M.P.', 'psi', ['0', '50', '100', '150']],
    ['L.P.', 'vac / psi', ['30', '20', '10', '0', '15', '30', '45']],
    ['VACUUM', 'inches', ['0', '10', '20', '30']],
  ];
  const needles = pl.DIALS.map((d, i) => {
    part(face(dialFace(...NAMES[i]), pl.DIAL_R - 0.006, model, p.gauges.x + 0.012, d.y, d.z), 'gauges');
    const g = group(p.gauges.x + 0.026, d.y, d.z);
    const s = new THREE.Shape();
    s.moveTo(-0.006, -0.025);
    s.lineTo(0.006, -0.025);
    s.lineTo(0.0015, 0.078);
    s.lineTo(-0.0015, 0.078);
    s.closePath();
    mesh(new THREE.ExtrudeGeometry(s, { depth: 0.003, bevelEnabled: false }).rotateY(Math.PI / 2), needleMat, g, false);
    return g;
  });
  const ol = pl.oilersGeometry();
  const oLive = { live: () => `Oil left on the driest bearing: ${pct(clamp01(o().oilLeft))}` };
  part(mesh(ol.boxes, brass), 'oilers', 'oilers', oLive);
  part(mesh(ol.pipes, M('copper', 'casing', T.oat)), 'oilers', 'oilers', oLive);

  const fig = figureGeometry();
  const overalls = M('rubber', 'fixture', T.oat, { color: 0x3d5470, roughness: 0.9 });
  const cap = M('plastic', 'fixture', T.oat, { color: 0x15171a, roughness: 0.8 });
  for (const [x, z, turn] of [
    [2.5, 0.12, -Math.PI / 2],
    [2.62, 2.2, -Math.PI / 2 - 0.5],
  ]) {
    const g = group(x, l.STATION.y, z);
    g.rotation.y = turn;
    part(mesh(fig.body, overalls, g), 'figure');
    part(mesh(fig.helmet, cap, g), 'figure');
  }

  // ───────────────────────────── name tags ─────────────────────────────
  const Z = l.CYL.z;
  tag(v3(0.75, 5.66, Z[0]), 'cylinderHP', 'cylinder0', 'HP cylinder');
  tag(v3(0.8, 5.66, Z[1]), 'cylinderMP', 'cylinder1', 'MP cylinder');
  tag(v3(0.9, 5.66, Z[2]), 'cylinderLP', 'cylinder2', 'LP cylinder');
  tag(v3(0, 6.02, Z[1]), 'relief', 'relief', 'Relief valve');
  tag(v3(0.55, 7.02, -1.75), 'steamPipe');
  tag(v3(1.5, 6.55, l.THROTTLE.z - 0.12), 'stopValve');
  tag(v3(0.2, 5.0, -2.0), 'throttle');
  tag(v3(1.36, 4.74, 1.9), 'bypass');
  tag(v3(1.25, 2.3, Z[2] + 0.42), 'drains', 'drains', 'Drain pipe');
  tag(v3(-1.9, 4.72, 3.2), 'exhaustPipe');
  tag(v3(0.2, 2.9, Z[1]), 'crosshead');
  tag(v3(0.2, 1.7, Z[0]), 'connectingRod');
  tag(v3(0.1, 3.72, Z[2]), 'pistonRod');
  tag(v3(0.35, 2.95, l.CHEST.z[2]), 'link');
  tag(v3(0.3, 1.5, l.CHEST.z[2]), 'eccentricRods', 'eccentricRodAhead');
  tag(v3(0.35, 0.4, l.CHEST.z[0]), 'eccentrics');
  tag(v3(0, 3.5, l.CHEST.z[0]), 'valveRod');
  tag(v3(-1.2, 3.45, 1.2), 'reverseShaft');
  tag(v3(l.REVERSE.wheel.x + 0.1, 2.05, l.REVERSE.lever.z), 'reversingEngine');
  tag(v3(0.75, 0.55, 2.9), 'crankshaft');
  tag(v3(0, l.TURNING.r + 0.05, l.TURNING.z), 'turningWheel');
  tag(v3(1.3, 0.95, 4.95), 'turningEngine');
  tag(v3(1.3, 1.75, Z[2]), 'columns', 'columns', 'Column');
  tag(v3(1.75, -0.35, 3.6), 'bedplate');
  tag(v3(-2.28, 2.2, 0.9), 'condenser');
  tag(v3(-2.3, 2.17, l.CONDENSER.z0 - 0.2), 'waterBoxes', 'waterBoxes', 'Water box');
  tag(v3(l.PUMP.x, 1.16, l.PUMP.z), 'airPump');
  tag(v3(-1.42, 2.2, l.CYL.z[2] - 0.4), 'beam');
  tag(v3(-2.35, 0.62, -1.95), 'circulatingPump');
  tag(v3(-3.3, 2.75, -1.6), 'seaPipes');
  tag(v3(0, 0.62, l.THRUST.z), 'thrustBlock');
  tag(v3(0, 0.4, l.STERN.z0 + 0.3), 'stern');
  tag(v3(0, l.PROP.r + 0.05, l.PROP.z), 'propeller');
  tag(v3(l.TANK_TOP.x + 0.02, -1.9, 1.5), 'doubleBottom');
  tag(v3(2.0, 1.35, -0.4), 'throttleGear');
  tag(v3(1.78, 1.52, 0.18), 'reversingLever');
  tag(v3(2.2, 1.3, 1.62), 'telegraph');
  tag(v3(1.3, 2.52, 0.96), 'gauges');
  tag(v3(2.5, 1.55, 0.12), 'figure', 'figure', '1.75 m');

  const thrust = new ForceArrow(ctx, [0.5, 1], { kind: 'casing', at: l.toWorld(0, 0.5, l.THRUST.z) });
  root.add(thrust.group);

  return { root, model, kit, turning, cyl, reverseShaft, reverseWheel, reverseWorm, reachRod, beam, beamLinks, pumpLinks, pumpRods, turningWorm, turningWormScrew, turningFly, circWheel, throttleWheel, stopWheel, reversingLever, pointer, handle, needles, steam, chests, condSteam, thrust };
}
