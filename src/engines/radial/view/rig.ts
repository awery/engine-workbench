import * as THREE from 'three';
import { merge, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import type { BenchContext } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { type GasShared, type GasUniforms, makeGasMaterial } from '../../shared/cylinderGas';
import { FLOW, RigKit, makeForceArrow } from '../../shared/rigkit';
import * as acc from '../model/accessories';
import * as cc from '../model/crankcase';
import * as cyl from '../model/cylinder';
import * as ex from '../model/exhaust';
import * as lay from '../model/layout';
import * as mov from '../model/moving';
import * as prop from '../model/propeller';
import * as rear from '../model/rear';
import * as stand from '../model/stand';
import { DECK, EXHAUST, INTAKE, N_CYL, PROP_RADIUS, type ValveSpec } from '../params';
import { PART_TEXT } from '../partsInfo';
import type { RadialSim } from '../sim';

type TempFn = (s: RadialSim) => number;
type Kind = 'intake' | 'exhaust';

const K = 273.15;

function meanPipe(s: RadialSim): number {
  let t = 0;
  for (const c of s.cyl) t += c.Tpipe;
  return t / s.cyl.length;
}

/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: (s: RadialSim) => s.amb.T - K,
  oil: (s: RadialSim) => s.Toil - K,
  crankcase: (s: RadialSim) => 0.75 * s.Toil + 0.25 * s.amb.T - K,
  head: (i: number) => (s: RadialSim) => s.cyl[i].Th - K,
  barrel: (i: number) => (s: RadialSim) => s.amb.T + 0.7 * (s.cyl[i].Th - s.amb.T) - K,
  piston: (i: number) => (s: RadialSim) => s.cyl[i].Th + 0.25 * (s.cyl[i].Th - s.Toil) - K,
  intakeValve: (i: number) => (s: RadialSim) => s.Tman + 0.6 * (s.cyl[i].Th - s.Tman) - K,
  exhaustValve: (i: number) => (s: RadialSim) => 0.45 * s.cyl[i].Th + 0.55 * Math.max(s.cyl[i].Tegt, s.cyl[i].Th) - K,
  rockers: (i: number) => (s: RadialSim) => 0.5 * s.cyl[i].Th + 0.5 * s.Toil - K,
  /** the charge after the impeller */
  blower: (s: RadialSim) => s.Tman - K,
  carburettor: (s: RadialSim) => s.Tmix - K,
  exhaust: (s: RadialSim) => meanPipe(s) - K,
  tailpipe: (s: RadialSim) => s.amb.T + 0.75 * (meanPipe(s) - s.amb.T) - K,
  muff: (s: RadialSim) => s.amb.T + 0.4 * (meanPipe(s) - s.amb.T) - K,
  accessories: (s: RadialSim) => s.amb.T + 0.5 * (s.Toil - s.amb.T) - K,
} satisfies Record<string, TempFn | ((i: number) => TempFn)>;

export interface ValveRig {
  kind: Kind;
  spec: ValveSpec;
  valve: THREE.Mesh;
  spring: THREE.Mesh;
  retainer: THREE.Mesh;
  rocker: THREE.Mesh;
  pushrod: THREE.Mesh;
  tappet: THREE.Mesh;
}

export interface CylinderRig {
  index: number;
  group: THREE.Group;
  piston: THREE.Group;
  valves: ValveRig[];
  /** the charge the piston sweeps, stretched as it moves, and the dome above it */
  gas: THREE.Mesh;
  gasU: GasUniforms;
  /** one spark per plug: 0 the front plug, 1 the rear */
  sparks: THREE.Sprite[];
}

export interface Rig {
  root: THREE.Group;
  kit: RigKit<RadialSim>;
  cylinders: CylinderRig[];
  /** the crankshaft and its cam drive gear */
  rotor: THREE.Group;
  /** the master rod and its knuckle pins, on the crank pin */
  master: THREE.Group;
  /** link rods by cylinder (index 0 unused) */
  links: THREE.Mesh[];
  camRing: THREE.Group;
  reductionGear: THREE.Group;
  /** the impeller with its sleeve and pinion, and the compound gear that drives it */
  impeller: THREE.Group;
  intermediate: THREE.Group;
  starterJaw: THREE.Group;
  throttle: THREE.Group;
  bowlFuel: THREE.Mesh;
  /** ice in the carburettor, thin to thick */
  ice: THREE.Mesh[];
  heatFlap: THREE.Group;
  /** the blades with their counterweights, turned about their own axes for pitch */
  blades: THREE.Group[];
  propDisc: THREE.Mesh;
  thrust: ReturnType<typeof makeForceArrow>;
  tankFuel: THREE.Mesh;
  valveHandle: THREE.Group;
  primerKnob: THREE.Mesh;
  wobbleHandle: THREE.Group;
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

/** The blur of the turning blades: faint near the hub, brightest toward the painted tips. */
function discTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.12, 'rgba(255,255,255,0.35)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.8)');
  grad.addColorStop(0.94, 'rgba(255,230,160,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Build the engine. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: RadialSim, shared: GasShared): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'radial-nine';
  const kit = new RigKit<RadialSim>(ctx, materials, sim, root, PART_TEXT, temps.ambient);
  const { M, mesh, part, tag, liveTemp } = kit;

  // ───────────────────────────── crankcase ─────────────────────────────
  await ctx.progress('Machining the crankcase');
  const caseMat = M('paintGrey', 'casing', temps.crankcase, { color: 0x6f7880 });
  part(mesh(cc.mainCaseGeometry(), caseMat), 'mainCase', 'mainCase', { live: liveTemp('Oil', temps.oil) });
  part(mesh(cc.caseBoltsGeometry(), M('darkSteel', 'casing', temps.crankcase)), 'caseBolts');
  await ctx.progress('Casting the nose section');
  part(mesh(cc.noseGeometry(), M('paintGrey', 'casing', temps.crankcase, { color: 0x6f7880 })), 'nose');
  await ctx.progress('Casting the supercharger section');
  part(mesh(rear.blowerCaseGeometry(), M('paintGrey', 'casing', temps.blower, { color: 0x666e76 })), 'blowerCase', 'blowerCase', {
    live: (u) => `${formatValue(sim.pMan, 'pressure', u, 1)} in the collector ring, ${formatValue(temps.blower(sim), 'temperature', u)}`,
  });
  part(mesh(rear.accessoryCaseGeometry(), M('paintGrey', 'casing', temps.crankcase, { color: 0x666e76 })), 'accessoryCase');
  part(mesh(rear.studGeometry(), M('steel', 'internal', temps.oil)), 'impellerDrive');
  part(mesh(cc.camGearStudGeometry(), M('steel', 'casing', temps.oil)), 'camDrive');
  part(mesh(mov.mainBearingsGeometry(), M('bronze', 'casing', temps.oil)), 'mainBearing');

  // ───────────────────────────── crank, rods, cam ─────────────────────────────
  await ctx.progress('Forging the crankshaft and the rods');
  const rotor = new THREE.Group();
  root.add(rotor);
  part(mesh(mov.crankshaftGeometry(), M('steel', 'internal', temps.oil), rotor), 'crankshaft');
  const gearMat = M('darkSteel', 'internal', temps.oil, { roughness: 0.36 });
  part(mesh(mov.crankGearGeometry(), gearMat, rotor), 'camDrive');

  const rodMat = M('steel', 'internal', temps.oil, { color: 0xb4b8be, roughness: 0.4 });
  const master = new THREE.Group();
  root.add(master);
  part(mesh(mov.masterRodGeometry(), rodMat, master), 'masterRod');
  part(mesh(mov.knucklePinsGeometry(), M('steel', 'internal', temps.oil, { color: 0xcfd3d8, roughness: 0.25 }), master), 'knucklePin');
  const linkGeo = mov.linkRodGeometry();
  const links: THREE.Mesh[] = [];
  for (let k = 0; k < N_CYL; k++) {
    const link = mesh(linkGeo, rodMat);
    link.visible = k > 0;
    if (k > 0) part(link, 'linkRod', `linkRod${k + 1}`, { name: `Link rod, cylinder ${k + 1}` });
    links.push(link);
  }

  const camRing = new THREE.Group();
  root.add(camRing);
  part(mesh(mov.camRingGeometry(), M('steel', 'internal', temps.oil, { roughness: 0.33 }), camRing), 'camRing');
  const reductionGear = new THREE.Group();
  reductionGear.position.copy(mov.reductionGearCentre());
  root.add(reductionGear);
  part(mesh(mov.reductionGearGeometry(), gearMat, reductionGear), 'camDrive');

  // ── impeller and its drive, starter jaws ──
  part(mesh(rear.crankDriveGearGeometry(), gearMat, rotor), 'impellerDrive');
  const impeller = new THREE.Group();
  root.add(impeller);
  part(mesh(rear.impellerGeometry(), M('machinedAluminium', 'internal', temps.blower, { roughness: 0.3 }), impeller), 'impeller', 'impeller', {
    live: (u) => `${formatValue(Math.abs(sim.omega) * 9.5493 * 10, 'rpm', u)}, pressure ratio ${sim.blowerRatio.toFixed(2)}`,
  });
  part(mesh(rear.impellerPinionGeometry(), gearMat, impeller), 'impellerDrive');
  const intermediate = new THREE.Group();
  intermediate.position.copy(rear.studCentre());
  root.add(intermediate);
  part(mesh(rear.intermediateGearGeometry(), gearMat, intermediate), 'impellerDrive');
  part(mesh(acc.crankJawGeometry(), M('steel', 'internal', temps.oil), rotor), 'starter');
  const starterJaw = new THREE.Group();
  starterJaw.position.z = acc.STARTER.jawRest;
  root.add(starterJaw);
  part(mesh(acc.starterJawGeometry(), M('steel', 'internal', temps.accessories), starterJaw), 'starter');

  // ───────────────────────────── cylinders ─────────────────────────────
  await ctx.progress('Casting the cylinder heads');
  const headGeo = merge([cyl.headGeometry(), cyl.portFlangesGeometry()]);
  await ctx.progress('Turning the barrels and the pistons');
  const barrelGeo = cyl.barrelGeometry();
  const nutsGeo = cyl.flangeNutsGeometry();
  const coversGeo = cyl.rockerCoversGeometry();
  const shaftsGeo = cyl.rockerShaftsGeometry();
  const seats = [cyl.seatAndGuide(INTAKE), cyl.seatAndGuide(EXHAUST)];
  const seatGeo = merge(seats.map((s) => s.seat));
  const guideGeo = merge(seats.map((s) => s.guide));
  const tubeGeo = merge([cyl.pushRodTubeGeometry('intake'), cyl.pushRodTubeGeometry('exhaust')]);
  const plug = cyl.sparkPlugGeometry();
  const pistonGeo = mov.pistonGeometry();
  const ringsGeo = mov.pistonRingsGeometry();
  const pinGeo = mov.pistonPinGeometry();
  const valveGeo = { intake: cyl.valveGeometry(INTAKE), exhaust: cyl.valveGeometry(EXHAUST) };
  const springGeo = cyl.valveSpringGeometry();
  const retainerGeo = cyl.retainerGeometry();
  const rockerGeo = { intake: cyl.rockerGeometry('intake'), exhaust: cyl.rockerGeometry('exhaust') };
  const pushrodGeo = { intake: cyl.pushRodGeometry('intake'), exhaust: cyl.pushRodGeometry('exhaust') };
  const tappetGeo = cyl.tappetGeometry();
  const sweptGeo = mov.sweptGasGeometry(lay.RB - 0.0007);
  const capGeo = cyl.domeGasGeometry(0.0004, DECK + 0.0004);
  const sparkTex = sparkTexture();

  const nutMat = M('darkSteel', 'casing', temps.crankcase);
  const tubeMat = M('machinedAluminium', 'casing', temps.crankcase, { roughness: 0.42 });
  const ringMat = M('darkSteel', 'internal', temps.oil);
  const pinMat = M('steel', 'internal', temps.oil);
  const springMat = M('darkSteel', 'internal', temps.oil);
  const pushrodMat = M('steel', 'internal', temps.oil, { color: 0x9aa0a8, roughness: 0.35 });
  const tappetMat = M('steel', 'internal', temps.oil, { color: 0xb0b5bc });
  const insulatorMat = M('ceramic', 'internal');

  const cylinders: CylinderRig[] = [];
  for (let i = 0; i < N_CYL; i++) {
    const n = i + 1;
    const group = new THREE.Group();
    group.quaternion.copy(lay.cylQuaternion(i));
    root.add(group);
    const head = temps.head(i);

    part(mesh(barrelGeo, M('paintBlack', 'casing', temps.barrel(i), { color: 0x24272b, roughness: 0.55 }), group), 'barrel', `barrel${n}`, {
      name: `Cylinder ${n} barrel`,
      live: (u) => `${formatValue(sim.cyl[i].oil * 1000, 'smallVolume', u)} of oil lying in the chamber`,
    });
    part(mesh(nutsGeo, nutMat, group), 'flangeNuts');
    part(mesh(headGeo, M('castAluminium', 'casing', head, { color: 0xa8abaf }), group), 'head', `head${n}`, {
      name: `Cylinder ${n} head`,
      live: liveTemp('Metal', head),
    });
    part(mesh(coversGeo, M('castAluminium', 'casing', temps.rockers(i), { color: 0xb3b6ba, roughness: 0.5 }), group), 'rockerCover');
    part(mesh(seatGeo, M('darkSteel', 'casing', head), group), 'valveSeat');
    part(mesh(guideGeo, M('bronze', 'casing', head), group), 'valveSeat');
    part(mesh(tubeGeo, tubeMat, group), 'pushrodTube');
    part(mesh(shaftsGeo, M('steel', 'internal', temps.rockers(i)), group), 'rockerShaft');

    const plugMat = M('steel', 'internal', head, { color: 0xaeb2b8, roughness: 0.35 });
    for (let k = 0; k < 2; k++) {
      const { at, q } = cyl.plugPlacement(k);
      const shell = mesh(plug.shell, plugMat, group);
      const ins = mesh(plug.insulator, insulatorMat, group);
      for (const m of [shell, ins]) {
        m.position.copy(at);
        m.quaternion.copy(q);
        part(m, 'sparkPlug');
      }
    }

    const piston = new THREE.Group();
    group.add(piston);
    mesh(pistonGeo, M('pistonAluminium', 'internal', temps.piston(i)), piston);
    mesh(ringsGeo, ringMat, piston);
    mesh(pinGeo, pinMat, piston);
    part(piston, 'piston', `piston${n}`, { name: `Cylinder ${n} piston`, live: (u) => `${formatValue(sim.cyl[i].p, 'pressure', u, 1)} above the crown` });

    const valves: ValveRig[] = [];
    for (const kind of ['intake', 'exhaust'] as const) {
      const spec = kind === 'intake' ? INTAKE : EXHAUST;
      const q = cyl.valveQuaternion(spec);
      const mat =
        kind === 'intake'
          ? M('steel', 'internal', temps.intakeValve(i), { color: 0xb9bdc3, roughness: 0.35 })
          : M('stainless', 'internal', temps.exhaustValve(i), { color: 0x8d8780 }, true);
      const valve = mesh(valveGeo[kind], mat, group);
      valve.quaternion.copy(q);
      part(valve, kind === 'intake' ? 'intakeValve' : 'exhaustValve');
      const spring = mesh(springGeo, springMat, group);
      spring.quaternion.copy(q);
      spring.position.copy(lay.onValveAxis(spec, lay.VALVE.springSeat));
      part(spring, 'valveSpring');
      const retainer = mesh(retainerGeo, pinMat, group);
      retainer.quaternion.copy(q);
      part(retainer, 'valveSpring');
      const rocker = mesh(rockerGeo[kind], M('steel', 'internal', temps.rockers(i), { roughness: 0.38 }), group);
      rocker.position.copy(lay.rockerPivot(spec));
      part(rocker, 'rocker');
      const pushrod = mesh(pushrodGeo[kind], pushrodMat, group);
      part(pushrod, 'pushrod');
      const tappet = mesh(tappetGeo, tappetMat, group);
      tappet.rotation.z = lay.TAPPET_ANGLE[kind];
      part(tappet, 'tappet');
      valves.push({ kind, spec, valve, spring, retainer, rocker, pushrod, tappet });
    }

    // the charge: the part the piston sweeps, and the dome in the head
    const { material: gasMat, uniforms: gasU } = makeGasMaterial(shared);
    ctx.cutaway.register(gasMat, 'fluid');
    const gas = new THREE.Mesh(sweptGeo, gasMat);
    const cap = new THREE.Mesh(capGeo, gasMat);
    gas.renderOrder = cap.renderOrder = 2;
    group.add(gas, cap);
    gasU.uPlugA.value.copy(lay.PLUG[0].tip);
    gasU.uPlugB.value.copy(lay.PLUG[1].tip);

    const sparks: THREE.Sprite[] = [];
    for (let k = 0; k < 2; k++) {
      const sm = new THREE.SpriteMaterial({ map: sparkTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, opacity: 0, toneMapped: false });
      const spark = new THREE.Sprite(sm);
      spark.position.copy(lay.PLUG[k].tip);
      spark.scale.setScalar(0.05);
      spark.renderOrder = 5;
      spark.visible = false;
      group.add(spark);
      sparks.push(spark);
    }

    cylinders.push({ index: i, group, piston, valves, gas, gasU, sparks });
  }
  root.updateMatrixWorld(true);
  for (const c of cylinders) c.gasU.uToCyl.value.copy(c.group.matrixWorld).invert();

  // ───────────────────────────── induction ─────────────────────────────
  await ctx.progress('Bending the intake pipes');
  part(mesh(rear.intakePipesGeometry(), M('paintBlack', 'casing', temps.blower, { color: 0x2b2e33, roughness: 0.5 })), 'intakePipe');
  const carb = rear.carburettorGeometry();
  const carbMat = M('castAluminium', 'casing', temps.carburettor, { color: 0xb2b4b0 });
  part(mesh(carb.body, carbMat), 'carburettor', 'carburettor', {
    live: (u) => `Air ${formatValue(sim.airFlow, 'massFlow', u)}, venturi ${formatValue(sim.Tventuri - K, 'temperature', u)}`,
  });
  part(mesh(carb.flanges, M('castAluminium', 'casing', temps.carburettor)), 'carburettor');
  const throttle = new THREE.Group();
  throttle.position.set(0, rear.CARB.throttleY, rear.CARB.z);
  root.add(throttle);
  part(mesh(rear.throttleGeometry(), M('brass', 'internal', temps.carburettor), throttle), 'throttle');
  const fuelMat = materials.custom({ color: FLOW.fuel, metalness: 0, roughness: 0.1, opacity: 0.7, cut: FLOW.fuel }, 'fluid');
  const bowlFuel = mesh(rear.bowlFuelGeometry(), fuelMat, root, false);
  bowlFuel.position.y = rear.BOWL_FUEL.floor;
  part(bowlFuel, 'carburettor', 'floatChamber', { name: 'Fuel in the float chamber' });
  const iceMat = materials.custom({ color: 0xeaf6ff, metalness: 0, roughness: 0.35, cut: 0xcfe8f7, emissive: 0x6f8fa8, emissiveIntensity: 0.35 }, 'internal');
  const ice = [0.2, 0.55, 1].map((lvl) => {
    const m = mesh(rear.iceGeometry(lvl), iceMat, root, false);
    m.visible = false;
    part(m, 'carburettor', 'carbIce', { name: 'Ice in the carburettor', live: () => `${Math.round(sim.carbIce * 100)} % blocked` });
    return m;
  });
  part(mesh(rear.airBoxGeometry(), M('paintGrey', 'casing', temps.carburettor, { color: 0x7a8087 })), 'airBox');
  const heatFlap = new THREE.Group();
  heatFlap.position.set(0, rear.AIRBOX.y1 + 0.006, rear.AIRBOX.hingeZ);
  root.add(heatFlap);
  part(mesh(rear.heatFlapGeometry(), M('stainless', 'internal', temps.carburettor), heatFlap), 'heatValve');

  // ───────────────────────────── exhaust ─────────────────────────────
  await ctx.progress('Welding the exhaust collector');
  const exhMat = M('stainless', 'casing', temps.exhaust, { color: 0x8f8a84, roughness: 0.5 }, true);
  part(mesh(ex.collectorGeometry(), exhMat), 'collector', 'collector', { live: liveTemp('Metal', temps.exhaust) });
  part(mesh(ex.tailpipeGeometry(), M('stainless', 'casing', temps.tailpipe, { color: 0x8f8a84, roughness: 0.5 }, true)), 'tailpipe');
  part(mesh(ex.muffGeometry(), M('stainless', 'casing', temps.muff, { color: 0xa09a92, roughness: 0.45 })), 'heatMuff');

  // ───────────────────────────── accessories and ignition ─────────────────────────────
  await ctx.progress('Timing the magnetos');
  const magMat = M('paintBlack', 'casing', temps.accessories, { color: 0x1f2227 });
  const capMat = M('plastic', 'casing', temps.accessories, { color: 0x5b3b2a, roughness: 0.4 });
  for (const side of ['L', 'R'] as const) {
    const mg = acc.magnetoGeometry(side);
    const key = side === 'L' ? 'magnetoL' : 'magnetoR';
    const live = () => {
      const sw = sim.inputs.ignition;
      const on = side === 'L' ? sw === 2 || sw === 3 : sw === 1 || sw === 3;
      const dead = side === 'L' ? sim.faults.magLeft : sim.faults.magRight;
      return dead ? 'Dead' : on ? 'Switched on' : 'Grounded (off)';
    };
    part(mesh(mg.body, magMat), key, key, { live });
    part(mesh(mg.cap, capMat), key, key, { live });
  }
  const harnessMat = M('steel', 'casing', temps.accessories, { color: 0x9aa0a6, roughness: 0.45 });
  part(mesh(acc.harnessRingGeometry(), harnessMat), 'harness');
  part(mesh(acc.magnetoLeadsGeometry(), harnessMat), 'harness');
  part(mesh(acc.leadsGeometry(), M('steel', 'casing', temps.accessories, { color: 0xb5b9be, roughness: 0.4 })), 'plugLead');
  part(mesh(acc.starterGeometry(), M('paintBlack', 'casing', temps.accessories, { color: 0x2a2c30 })), 'starter', 'starter', {
    live: (u) => (sim.starterOn ? `Cranking, ${formatValue(Math.abs(sim.battAmps), 'current', u)}` : 'Idle'),
  });
  part(mesh(acc.generatorGeometry(), M('paintBlack', 'casing', temps.accessories, { color: 0x24262a })), 'generator', 'generator', {
    live: () => (sim.generatorOn ? 'Charging' : 'Not charging'),
  });
  part(mesh(acc.fuelPumpGeometry(), M('castAluminium', 'casing', temps.accessories)), 'fuelPump', 'fuelPump', { live: (u) => `${formatValue(sim.fuelPressure, 'pressure', u, 1)} delivered` });
  part(mesh(acc.oilPumpGeometry(), M('castAluminium', 'casing', temps.oil)), 'oilPump', 'oilPump', { live: (u) => `${formatValue(sim.oilPressure, 'pressure', u, 1)} delivered` });

  // ───────────────────────────── propeller ─────────────────────────────
  // The propeller counts as a fixture: it stays whole in a cut unless the preset clears everything in front of its plane.
  await ctx.progress('Balancing the propeller');
  part(mesh(prop.hubGeometry(), M('steel', 'fixture', temps.ambient, { color: 0x8d939a, roughness: 0.4 }), rotor), 'propHub');
  const bladeGeo = prop.bladeGeometry(0.075, 0.94);
  const tipGeo = prop.bladeGeometry(0.94, 1, 6);
  const cwGeo = prop.counterweightGeometry();
  const bladeMat = M('machinedAluminium', 'fixture', temps.ambient, { color: 0xb7bbbf, roughness: 0.42 });
  const tipMat = M('paintYellow', 'fixture', temps.ambient, { color: 0xe7b416 });
  const cwMat = M('steel', 'fixture', temps.ambient, { color: 0x7f858c, roughness: 0.45 });
  const blades: THREE.Group[] = [];
  for (let b = 0; b < 2; b++) {
    const arm = new THREE.Group();
    arm.position.z = prop.BLADE_Z;
    arm.rotation.z = b * Math.PI;
    rotor.add(arm);
    const blade = new THREE.Group();
    arm.add(blade);
    mesh(bladeGeo, bladeMat, blade);
    mesh(tipGeo, tipMat, blade);
    part(blade, 'blade', 'blade', { live: (u) => `Pitch ${formatValue(sim.pitch, 'angle', u, 1)}, angle of attack ${formatValue(sim.prop.alpha, 'angle', u, 1)}` });
    part(mesh(cwGeo, cwMat, blade), 'counterweight');
    blades.push(blade);
  }
  const propDisc = new THREE.Mesh(
    new THREE.CircleGeometry(PROP_RADIUS, 96),
    new THREE.MeshBasicMaterial({ map: discTexture(), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, color: 0xdfe6ee }),
  );
  propDisc.position.z = prop.BLADE_Z;
  propDisc.renderOrder = 3;
  ctx.cutaway.register(propDisc.material, 'fixture');
  root.add(propDisc);
  const thrust = makeForceArrow();
  thrust.group.position.set(0, 0, prop.HUB.cylinderZ1 + 0.05);
  root.add(thrust.group);

  // ───────────────────────────── test stand ─────────────────────────────
  await ctx.progress('Rolling in the test stand');
  part(mesh(stand.firewallGeometry(), M('stainless', 'fixture', temps.ambient, { color: 0x7d8186, roughness: 0.55 })), 'firewall');
  const mount = stand.mountGeometry();
  part(mesh(mount.ring, M('paintWhite', 'fixture', temps.ambient, { color: 0xb9bdc0 })), 'engineMount');
  part(mesh(mount.bushes, M('rubber', 'fixture')), 'mountRing');
  part(mesh(stand.standFrameGeometry(), M('standSteel', 'fixture')), 'stand');
  const tank = stand.tankGeometry();
  part(mesh(tank.shell, materials.custom({ color: 0xdfe7ea, metalness: 0, roughness: 0.25, opacity: 0.3, cut: 0x9fb3bb }, 'fixture'), root, false), 'tank', 'tank', {
    live: (u) => `${formatValue(Math.max(0, sim.tank), 'volume', u)} of fuel`,
  });
  part(mesh(tank.cap, M('paintRed', 'fixture')), 'tank');
  const tankFuel = mesh(stand.tankFuelGeometry(), materials.custom({ color: FLOW.fuel, metalness: 0, roughness: 0.1, opacity: 0.6, cut: FLOW.fuel }, 'fixture'), root, false);
  tankFuel.position.y = stand.TANK_FUEL.floor;
  part(tankFuel, 'fuel');
  const fv = stand.fuelValveGeometry();
  part(mesh(fv.body, M('brass', 'fixture')), 'fuelValve');
  const valveHandle = new THREE.Group();
  valveHandle.position.set(stand.FUEL_VALVE.x, stand.FUEL_VALVE.y, stand.FUEL_VALVE.z - 0.038);
  root.add(valveHandle);
  part(mesh(fv.handle, M('paintRed', 'fixture'), valveHandle), 'fuelValve');
  const strainer = stand.strainerGeometry();
  part(mesh(strainer.head, M('machinedAluminium', 'fixture')), 'strainer');
  part(mesh(strainer.bowl, materials.custom({ color: 0xbfe9dc, metalness: 0, roughness: 0.1, opacity: 0.55, cut: 0x8fc7b6 }, 'fixture'), root, false), 'strainer');
  const wobble = stand.wobblePumpGeometry();
  part(mesh(wobble.body, M('castAluminium', 'fixture')), 'wobblePump', 'wobblePump', { live: (u) => `${formatValue(sim.wobblePressure, 'pressure', u, 1)} in the line` });
  const wobbleHandle = new THREE.Group();
  wobbleHandle.position.copy(stand.WOBBLE_PIVOT);
  root.add(wobbleHandle);
  part(mesh(wobble.handle, M('paintBlack', 'fixture'), wobbleHandle), 'wobblePump');
  const primer = stand.primerGeometry();
  part(mesh(primer.body, M('brass', 'fixture')), 'primer');
  const primerKnob = mesh(primer.knob, M('plastic', 'fixture', temps.ambient, { color: 0x111214 }));
  primerKnob.position.set(stand.PRIMER.x, stand.PRIMER.y, stand.PRIMER.z - 0.02);
  part(primerKnob, 'primer');
  part(mesh(stand.primerNozzleGeometry(), M('brass', 'casing', temps.blower)), 'primer');
  const lineMat = M('machinedAluminium', 'fixture', temps.ambient, { roughness: 0.38 });
  const copper = M('copper', 'fixture');
  const fp = stand.fuelPaths();
  for (const key of ['tankToValve', 'valveToStrainer', 'strainerToWobble', 'wobbleToPump', 'pumpToCarb'] as const) part(mesh(stand.lineGeometry(fp[key]), lineMat), 'fuelLine');
  part(mesh(stand.lineGeometry(fp.strainerToPrimer, 0.003), copper), 'primer');
  part(mesh(stand.lineGeometry(fp.primerToNozzle, 0.003), copper), 'primer');
  const ot = stand.oilTankGeometry();
  part(mesh(ot.shell, M('paintBlack', 'fixture', temps.oil, { color: 0x2c2f34 })), 'oilTank', 'oilTank', {
    live: (u) => `${formatValue(sim.oilQty, 'volume', u, 1)}, ${formatValue(temps.oil(sim), 'temperature', u)}`,
  });
  part(mesh(ot.cap, M('paintYellow', 'fixture')), 'oilTank');
  const oilLineMat = M('rubber', 'fixture', temps.oil, { color: 0x232120, roughness: 0.7 });
  const op = stand.oilPaths();
  part(mesh(stand.lineGeometry(op.feed, 0.008), oilLineMat), 'oilLine');
  part(mesh(stand.lineGeometry(op.back, 0.008), oilLineMat), 'oilLine');
  const batt = stand.batteryGeometry();
  part(mesh(batt.case, M('plastic', 'fixture', temps.ambient, { color: 0x1b2430 })), 'battery', 'battery', {
    live: (u) => `${formatValue(sim.soc, 'percent', u)} charged, ${formatValue(sim.busVolts, 'voltage', u)}`,
  });
  part(mesh(batt.posts, M('brass', 'fixture')), 'battery');
  part(mesh(stand.contactorGeometry(), M('blackOxide', 'fixture')), 'contactor');
  part(mesh(stand.boosterCoilGeometry(), M('paintBlack', 'fixture', temps.ambient, { color: 0x30343a })), 'boosterCoil', 'boosterCoil', {
    live: () => (sim.boosterBurnt ? 'Burnt out' : sim.boosterOn ? 'Buzzing' : 'Off'),
  });
  const cables = stand.cablePaths();
  const cableMat = M('paintRed', 'fixture', temps.ambient, { color: 0x8f1d18, roughness: 0.6, cut: 0x8f1d18 });
  part(mesh(stand.cableGeometry(cables.battery), cableMat), 'starterCable');
  part(mesh(stand.cableGeometry(cables.starter), cableMat), 'starterCable');
  part(mesh(stand.cableGeometry(cables.booster, 0.004), M('plastic', 'fixture', temps.ambient, { color: 0x202226 })), 'boosterCoil');

  // ───────────────────────────── name tags ─────────────────────────────
  const E = (k: number, x: number, y: number, z = 0) => lay.cylToEngine(k, v3(x, y, z));
  tag(E(0, 0.6, 0, 0.12), 'head', 'head1', 'Cylinder head');
  tag(E(2, 0.31, 0.11, 0), 'barrel', 'barrel3', 'Cylinder barrel');
  tag(v3(0, -0.12, lay.NOSE.noseZ1 + 0.01), 'nose');
  tag(E(7, lay.CASE.apothem - 0.02, -0.12, lay.CASE.z1), 'mainCase');
  tag(v3(0.2, 0.2, (rear.BLOWER.z0 + rear.BLOWER.z1) / 2), 'blowerCase');
  tag(v3(0.02, 0.06, 0.25), 'crankshaft');
  tag(v3(acc.MAGNETO.L.x + 0.03, acc.MAGNETO.L.y + 0.08, -0.42), 'magnetoL');
  tag(v3(acc.MAGNETO.R.x - 0.03, acc.MAGNETO.R.y + 0.08, -0.42), 'magnetoR');
  tag(v3(0, -0.02, acc.STARTER.z1 - 0.02), 'starter');
  tag(v3(0.09, rear.CARB.bottom + 0.02, rear.CARB.z), 'carburettor');
  tag(E(4, ex.COLLECTOR.r + 0.04, 0.12, ex.COLLECTOR.z), 'collector');
  tag(E(1, 0.33, 0, rear.BLOWER.outletZ - 0.02), 'intakePipe');
  tag(v3(0, 0.66, prop.BLADE_Z), 'blade');
  tag(v3(0, -0.11, prop.HUB.cylinderZ1 + 0.02), 'propHub');
  tag(v3(stand.TANK.x, stand.TANK.y + 0.26, stand.TANK.z), 'tank');
  tag(v3(stand.OIL_TANK.x, stand.OIL_TANK.y + 0.17, stand.OIL_TANK.z), 'oilTank');

  return {
    root,
    kit,
    cylinders,
    rotor,
    master,
    links,
    camRing,
    reductionGear,
    impeller,
    intermediate,
    starterJaw,
    throttle,
    bowlFuel,
    ice,
    heatFlap,
    blades,
    propDisc,
    thrust,
    tankFuel,
    valveHandle,
    primerKnob,
    wobbleHandle,
  };
}
