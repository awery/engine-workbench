import * as THREE from 'three';
import { merge, rodBetween, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import type { BenchContext, UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { figureGeometry } from '../../shared/figure';
import { ForceArrow } from '../../shared/forceArrow';
import { FLOW, RigKit } from '../../shared/rigkit';
import * as ch from '../model/chamber';
import { CHILL, FIGURES, GG, MFV, MOV, SCALE, STAND, TP, Y, Y_EXIT, chamberContour, radiusAt } from '../model/layout';
import { CARTRIDGE_GG, CARTRIDGE_MAIN, GG_CONTROL, GG_FUEL_VALVE, GG_LOX_VALVE, PATHS, PIPE_R, SPIN_VALVE, STRUTS, TANK_BOTTOM } from '../model/plumbing';
import * as st from '../model/stand';
import * as tp from '../model/turbopump';
import { PART_TEXT } from '../partsInfo';
import type { RocketSim } from '../sim';

type TempFn = (s: RocketSim) => number;

const K = 273.15;
const FUEL_T = 290;
/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: () => 15,
  lox: (s: RocketSim) => s.Tlox - K,
  loxPump: (s: RocketSim) => s.Tpump - K,
  dome: (s: RocketSim) => s.Tdome - K,
  feed: (s: RocketSim) => s.Tfeed - K,
  injector: (s: RocketSim) => 0.6 * s.Tdome + 0.4 * s.Tcool - K,
  liner: (s: RocketSim) => s.Twall - K,
  coolant: (s: RocketSim) => s.Tcool - K,
  closeout: (s: RocketSim) => FUEL_T + 0.7 * (s.Tcool - FUEL_T) - K,
  fuel: () => FUEL_T - K,
  extension: (s: RocketSim) => s.Text - K,
  gg: (s: RocketSim) => 0.35 * K + 0.65 * s.Tgg - K,
  ggHead: (s: RocketSim) => 0.5 * (s.Tdome + FUEL_T) - K,
  nozzles: (s: RocketSim) => s.Tblade + 20 - K,
  blades: (s: RocketSim) => s.Tblade - K,
  disc: (s: RocketSim) => 0.7 * s.Tblade + 0.3 * FUEL_T - K,
  turbineCase: (s: RocketSim) => 0.75 * s.Tte + 0.25 * FUEL_T - K,
  // the duct's wall runs well below the gas inside it: the air outside cools it
  duct: (s: RocketSim) => FUEL_T + 0.8 * (s.Tte - FUEL_T) - K,
  housings: (s: RocketSim) => 0.5 * (s.Tpump + FUEL_T) - K,
  loxTank: (s: RocketSim) => 0.3 * s.Tlox + 0.7 * 288 - K,
} satisfies Record<string, TempFn>;

export interface Rig {
  root: THREE.Group;
  /** the whole installation at full size, scaled down to fit the bench */
  model: THREE.Group;
  /** everything that hangs from the gimbal, shaken by the engine's vibration */
  engine: THREE.Group;
  kit: RigKit<RocketSim>;
  /** the turbopump rotor: turns about the turbopump's own vertical axis */
  rotor: THREE.Group;
  /** the vacuum extension, shown when it is fitted */
  extension: THREE.Object3D[];
  /** valve actuators, which light up when their valve is open */
  actuators: Record<'mov' | 'mfv' | 'gglox' | 'ggfuel' | 'chill' | 'spin', THREE.MeshPhysicalMaterial>;
  /** the igniter cartridges' caps: bright while loaded, dark once fired */
  cartridges: { main: THREE.MeshPhysicalMaterial; gg: THREE.MeshPhysicalMaterial };
  thrust: ForceArrow;
  /** the parts liquid oxygen runs through, which frost over when they are cold, with their temperatures */
  frost: { mat: THREE.MeshPhysicalMaterial; temp: TempFn }[];
  /** gas-side radius of the chamber and bell at a height */
  contour: (y: number) => number;
}

const pipe = (path: THREE.Vector3[], r: number) => sweepPipe(path, r, r * 0.8, Math.max(24, path.length * 14), 14);
const rod = (path: THREE.Vector3[], r: number) => sweepRod(path, r, Math.max(16, path.length * 10), 8);

/** Build the engine and its stand. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: RocketSim): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'liquid-rocket';
  const model = new THREE.Group();
  model.scale.setScalar(SCALE);
  root.add(model);
  const engine = new THREE.Group();
  model.add(engine);
  const kit = new RigKit<RocketSim>(ctx, materials, sim, model, PART_TEXT, temps.ambient);
  const { M, part, tag, liveTemp } = kit;
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = engine, shadow = true) => kit.mesh(g, m, parent, shadow);
  const p = (x: number, u: UnitSystem, d = 1) => formatValue(x, 'pressure', u, d);
  const T = (x: number, u: UnitSystem) => formatValue(x, 'temperature', u);
  const pct = (x: number) => `${(x * 100).toFixed(0)} %`;
  const open = (x: number) => (x > 0.98 ? 'Open' : x < 0.02 ? 'Shut' : `${pct(x)} open`);
  const contour = chamberContour();
  const rAt = (y: number) => radiusAt(contour, y);
  const frost: Rig['frost'] = [];
  const frosty = (mat: THREE.MeshPhysicalMaterial, temp: TempFn) => {
    frost.push({ mat, temp });
    return mat;
  };

  // ───────────────────────────── thrust chamber ─────────────────────────────
  await ctx.progress('Milling the cooling channels');
  const stations = ch.linerStations();
  part(mesh(ch.linerGeometry(stations), M('copper', 'casing', temps.liner, { color: 0xb8714a, roughness: 0.42 }, true)), 'liner', 'liner', {
    live: (u) => `Hot wall at the throat ${T(sim.outputs.wallTemp, u)}`,
  });
  part(mesh(ch.coolantGeometry(stations), materials.custom({ color: 0x2a9d78, metalness: 0, roughness: 0.35, cut: FLOW.fuel }, 'casing')), 'coolant', 'coolant', {
    live: (u) => (sim.outputs.fillF > 0.05 ? `${formatValue(sim.m[1], 'massFlow', u)}, out at ${T(sim.outputs.coolantTemp, u)}` : 'Empty'),
  });
  await ctx.progress('Closing out the chamber');
  part(mesh(ch.closeoutGeometry(stations), M('stainless', 'casing', temps.closeout, { color: 0x8e8a83, roughness: 0.46 })), 'closeout', 'closeout', { live: liveTemp('Closeout', temps.closeout) });
  part(mesh(ch.hatbandGeometry(contour), M('steel', 'casing', temps.closeout, { roughness: 0.4 })), 'hatbands');
  const manifolds = ch.manifoldGeometry(contour);
  part(mesh(manifolds.inlet, M('stainless', 'casing', temps.fuel, { color: 0x9a968e })), 'inletManifold');
  part(mesh(manifolds.outlet, M('stainless', 'casing', temps.coolant, { color: 0x9a968e })), 'outletManifold');
  const inj = ch.injectorGeometry();
  part(mesh(inj.plate, M('steel', 'casing', temps.injector, { roughness: 0.38 })), 'injector', 'injector', {
    live: (u) => (sim.outputs.pInjO > 2e5 ? `Oxygen ${p(sim.outputs.pInjO, u)}, fuel ${p(sim.outputs.pInjF, u)}` : 'No flow'),
  });
  part(mesh(inj.baffles, M('copper', 'casing', temps.injector, { roughness: 0.45 })), 'baffles');
  const dome = ch.domeGeometry();
  part(mesh(dome.dome, frosty(M('stainless', 'casing', temps.dome, { color: 0xa19d96, roughness: 0.4 }), temps.dome)), 'dome', 'dome', { live: liveTemp('Dome', temps.dome) });
  const loxInDome = mesh(dome.lox, materials.custom({ color: 0x9ccdf5, metalness: 0, roughness: 0.2, cut: 0x7cc0ff }, 'casing'));
  part(loxInDome, 'loxInDome');
  const gim = ch.gimbalGeometry();
  const gimbalMat = M('darkSteel', 'casing', temps.ambient);
  part(mesh(gim.lower, gimbalMat), 'gimbal');
  part(mesh(gim.pin, M('chrome', 'casing')), 'gimbal');
  part(mesh(gim.upper, gimbalMat), 'gimbal');
  const ext = ch.extensionGeometry();
  const extMat = M('darkSteel', 'casing', temps.extension, { color: 0x3a3740, roughness: 0.55, metalness: 0.7 }, true);
  const extension = [mesh(ext.skirt, extMat), mesh(ext.rings, M('darkSteel', 'casing', temps.extension, { color: 0x45424a, roughness: 0.5 }, true))];
  for (const e of extension) part(e, 'extension', 'extension', { live: liveTemp('Skirt', temps.extension) });

  // ───────────────────────────── turbopump ─────────────────────────────
  await ctx.progress('Assembling the turbopump');
  const cas = tp.casingGeometry();
  part(mesh(cas.loxPump, frosty(M('castAluminium', 'casing', temps.loxPump, { color: 0xa9adb2 }), temps.loxPump)), 'loxPump', 'loxPump', {
    live: (u) => `${p(sim.outputs.pOutO, u)} out, suction margin ${pct(Math.max(0, Math.min(9.99, sim.outputs.npsp)))}`,
  });
  part(mesh(cas.fuelPump, M('castAluminium', 'casing', temps.fuel, { color: 0x9da1a6 })), 'fuelPump', 'fuelPump', { live: (u) => `${p(sim.outputs.pOutF, u)} out` });
  part(mesh(cas.housings, M('steel', 'casing', temps.housings, { roughness: 0.4 })), 'pumpHousings');
  part(mesh(cas.turbine, M('stainless', 'casing', temps.turbineCase, { color: 0x938d84 }, true)), 'turbineHousing', 'turbineHousing', { live: liveTemp('Gas leaving', (s) => s.Tte - K) });
  part(mesh(cas.manifold, M('stainless', 'casing', temps.gg, { color: 0x938d84 }, true)), 'turbineManifold');
  part(mesh(cas.nozzles, M('stainless', 'casing', temps.nozzles, { color: 0x8f877d }, true)), 'turbineNozzles');
  part(mesh(cas.exhaust, M('stainless', 'casing', temps.duct, { color: 0x6f6a63, roughness: 0.6 }, true)), 'exhaustDuct', 'exhaustDuct', { live: liveTemp('Gas', (s) => s.Tte - K) });

  const rotor = new THREE.Group();
  rotor.position.set(TP.x, 0, TP.z);
  engine.add(rotor);
  const rot = tp.rotorGeometry();
  part(mesh(rot.shaft, M('steel', 'internal', temps.housings, { roughness: 0.3 }), rotor), 'shaft', 'shaft', {
    live: (u) => `${formatValue(sim.outputs.rpm, 'rpm', u)} (${pct(sim.n)})`,
  });
  part(mesh(rot.loxImpeller, M('machinedAluminium', 'internal', temps.loxPump, { color: 0xc3c6ca }), rotor), 'loxImpeller');
  part(mesh(rot.fuelImpeller, M('machinedAluminium', 'internal', temps.fuel, { color: 0xbcc0c4 }), rotor), 'fuelImpeller');
  part(mesh(rot.disc, M('stainless', 'internal', temps.disc, { color: 0x8d8a85 }, true), rotor), 'turbineDisc');
  part(mesh(rot.blades, M('stainless', 'internal', temps.blades, { color: 0x9a938a, roughness: 0.36 }, true), rotor), 'turbineBlades', 'turbineBlades', {
    live: (u) => `${T(temps.blades(sim), u)}${sim.turbineDamage > 0.02 ? `, ${pct(sim.turbineDamage)} of their life burned away` : ''}`,
  });
  part(mesh(rot.bearings, M('steel', 'internal', temps.housings, { roughness: 0.22 }), rotor), 'bearings', 'bearings', {
    live: () => (sim.bearingWear > 0.02 ? `Worn ${pct(sim.bearingWear)}` : 'Running smoothly'),
  });

  // ───────────────────────────── gas generator ─────────────────────────────
  await ctx.progress('Fitting the gas generator');
  const gg = tp.gasGeneratorGeometry();
  part(mesh(gg.body, M('stainless', 'casing', temps.gg, { color: 0x8f877d }, true)), 'gasGenerator', 'gasGenerator', {
    live: (u) => (sim.ggLit ? `${p(sim.pGG, u)}, ${T(sim.outputs.ggTemp, u)}, mixture ${sim.mrGG.toFixed(2)}` : 'Not lit'),
  });
  part(mesh(gg.head, M('steel', 'casing', temps.ggHead, { roughness: 0.38 })), 'ggHead');
  const valveMat = (preset: 'steel' | 'stainless', temp: TempFn) => M(preset, 'casing', temp, { roughness: 0.38 });
  const actuatorMat = () => M('paintBlue', 'casing', temps.ambient, { color: 0x2c4f86 });
  const actuators = {
    mov: actuatorMat(),
    mfv: actuatorMat(),
    gglox: actuatorMat(),
    ggfuel: actuatorMat(),
    chill: actuatorMat(),
    spin: actuatorMat(),
  };
  const valve = (at: THREE.Vector3, along: THREE.Vector3, r: number, key: string, act: THREE.MeshPhysicalMaterial, temp: TempFn, live?: (u: UnitSystem) => string, parent: THREE.Object3D = engine) => {
    const g = tp.valveGeometry(at, along, v3(0, 1, 0), r);
    part(mesh(g.body, valveMat('stainless', temp), parent), key, key, { live });
    part(mesh(g.actuator, act, parent), key, key, { live });
  };
  const dir = (path: THREE.Vector3[], at: THREE.Vector3) => {
    let k = 0;
    let best = Infinity;
    for (let i = 0; i < path.length; i++) {
      const d = path[i].distanceToSquared(at);
      if (d < best) {
        best = d;
        k = i;
      }
    }
    return path[Math.min(path.length - 1, k + 1)].clone().sub(path[Math.max(0, k - 1)]);
  };
  valve(MOV, dir(PATHS.loxMain, MOV), 0.07, 'mov', actuators.mov, temps.dome, () => open(sim.vMov));
  valve(MFV, dir(PATHS.fuelMain, MFV), 0.058, 'mfv', actuators.mfv, temps.fuel, () => open(sim.vMfv));
  const ctl = tp.valveGeometry(GG_CONTROL, v3(0, 0, 1), v3(0, 1, 0), 0.05);
  part(mesh(ctl.body, valveMat('steel', temps.ggHead)), 'ggControl', 'ggControl', { live: () => `${pct(sim.vGGc)} open` });
  part(mesh(ctl.actuator, M('paintBlack', 'casing')), 'ggControl', 'ggControl', { live: () => `${pct(sim.vGGc)} open` });
  valve(GG_LOX_VALVE, dir(PATHS.ggLox, GG_LOX_VALVE), 0.03, 'ggLoxValve', actuators.gglox, temps.dome, () => open(sim.vGGo));
  valve(GG_FUEL_VALVE, dir(PATHS.ggFuel, GG_FUEL_VALVE), 0.03, 'ggFuelValve', actuators.ggfuel, temps.fuel, () => open(sim.vGGf));
  valve(CHILL, dir(PATHS.chill, CHILL), 0.028, 'chillValve', actuators.chill, temps.loxPump, (u) => (sim.wChill > 0.2 ? `Open: ${formatValue(sim.wChill, 'massFlow', u)} overboard` : 'Shut'));

  // igniter cartridges, whose caps turn dark once fired
  const cartridges = { main: M('paintYellow', 'casing', temps.fuel, { color: 0xe0b12a }), gg: M('paintYellow', 'casing', temps.fuel, { color: 0xe0b12a }) };
  const cm = tp.cartridgeGeometry(CARTRIDGE_MAIN, 0.032, 0.13);
  const cartLive = (which: 'main' | 'gg') => () => ((which === 'main' ? sim.cartridgeMain : sim.cartridgeGG) ? 'Loaded' : 'Fired: the stand must fit a new one');
  part(mesh(cm.can, M('steel', 'casing', temps.fuel)), 'cartridgeMain', 'cartridgeMain', { live: cartLive('main') });
  part(mesh(cm.cap, cartridges.main), 'cartridgeMain', 'cartridgeMain', { live: cartLive('main') });
  const cg = tp.cartridgeGeometry(CARTRIDGE_GG, 0.022, 0.09);
  part(mesh(cg.can, M('steel', 'casing', temps.fuel)), 'cartridgeGG', 'cartridgeGG', { live: cartLive('gg') });
  part(mesh(cg.cap, cartridges.gg), 'cartridgeGG', 'cartridgeGG', { live: cartLive('gg') });

  // ───────────────────────────── lines ─────────────────────────────
  await ctx.progress('Plumbing the propellant lines');
  part(mesh(pipe(PATHS.loxMain, PIPE_R.loxMain), frosty(M('stainless', 'casing', temps.dome, { color: 0xa7a39c }), temps.dome)), 'loxMain');
  part(mesh(pipe(PATHS.fuelMain, PIPE_R.fuelMain), M('stainless', 'casing', temps.fuel, { color: 0xa7a39c })), 'fuelMain');
  part(mesh(merge([rod(PATHS.ggLox, PIPE_R.gg), rod(PATHS.ggFuel, PIPE_R.gg)]), M('stainless', 'casing', temps.ggHead, { color: 0xb1ada6 })), 'ggLines');
  part(mesh(rod(PATHS.chill, PIPE_R.chill), M('stainless', 'casing', temps.loxPump, { color: 0xb1ada6 })), 'chillLine');
  part(mesh(rod(PATHS.spin, PIPE_R.spin), M('copper', 'casing', temps.ambient, { color: 0xb98a5c })), 'spinLine');
  part(mesh(rod(PATHS.purge, PIPE_R.purge), M('copper', 'casing', temps.ambient, { color: 0xb98a5c })), 'purgeLine');
  part(mesh(merge(STRUTS.map(([a, b]) => rodBetween(a, b, 0.016, 12))), M('steel', 'casing', temps.ambient, { roughness: 0.4 })), 'struts');
  // the lines from the stand belong to the stand
  part(mesh(pipe(PATHS.loxFeed, PIPE_R.loxFeed), frosty(M('paintGrey', 'fixture', temps.feed, { color: 0x7d8790, roughness: 0.6 }), temps.feed), model), 'loxFeed', 'loxFeed', {
    live: (u) => (sim.Tfeed < 150 ? `Frosted, ${T(sim.Tfeed - K, u)}` : 'Warm'),
  });
  part(mesh(pipe(PATHS.fuelFeed, PIPE_R.fuelFeed), M('paintGrey', 'fixture', temps.fuel, { color: 0x6f7b86 }), model), 'fuelFeed');
  valve(SPIN_VALVE, dir(PATHS.spin, SPIN_VALVE), 0.03, 'spinValve', actuators.spin, temps.ambient, (u) => (sim.wSpin > 0.01 ? `Open: ${formatValue(sim.wSpin, 'massFlow', u, 2)} of helium` : 'Shut'), model);

  // ───────────────────────────── test stand ─────────────────────────────
  await ctx.progress('Raising the test stand');
  const frame = st.frameGeometry();
  part(mesh(frame.steel, M('standSteel', 'fixture'), model), 'stand');
  part(mesh(frame.deck, M('standSteel', 'fixture', temps.ambient, { color: 0x3d444c, roughness: 0.7 }), model), 'deck');
  part(mesh(frame.rails, M('paintYellow', 'fixture', temps.ambient, { color: 0xc9981a }), model), 'rails');
  const tb = st.thrustBeamGeometry();
  part(mesh(tb.beam, M('standSteel', 'fixture', temps.ambient, { color: 0x454c55 }), model), 'thrustBeam');
  part(mesh(tb.cells, M('paintBlue', 'fixture', temps.ambient, { color: 0x3a6aa8 }), model), 'loadCells', 'loadCells', {
    live: (u) => `${formatValue(Math.max(0, sim.thrust), 'force', u)} between them`,
  });
  const tanks = st.tanksGeometry();
  part(mesh(tanks.lox.shell, M('paintWhite', 'fixture', temps.loxTank, { color: 0xe8e9e6 }), model), 'loxTank', 'loxTank', {
    live: (u) => `${formatValue(sim.outputs.loxQty, 'volume', u)} at ${p(sim.pTankO, u, 2)}`,
  });
  part(mesh(tanks.fuel.shell, M('paintGrey', 'fixture', temps.ambient, { color: 0x7a8794 }), model), 'fuelTank', 'fuelTank', {
    live: (u) => `${formatValue(sim.outputs.fuelQty, 'volume', u)} at ${p(sim.pTankF, u, 2)}`,
  });
  const legMat = M('standSteel', 'fixture');
  for (const t of [tanks.lox, tanks.fuel]) {
    part(mesh(t.legs, legMat, model), t === tanks.lox ? 'loxTank' : 'fuelTank');
    part(mesh(t.bands, M('steel', 'fixture', temps.ambient, { roughness: 0.45 }), model), t === tanks.lox ? 'loxTank' : 'fuelTank');
  }
  const he = st.heliumGeometry();
  part(mesh(he.bottles, M('paintGrey', 'fixture', temps.ambient, { color: 0x8a6d3b }), model), 'helium', 'helium', { live: (u) => p(sim.pHe, u, 0) });
  part(mesh(he.rack, M('standSteel', 'fixture'), model), 'helium');
  part(mesh(merge([rod(PATHS.press, PIPE_R.press), rod(PATHS.pressFuel, PIPE_R.press)]), M('copper', 'fixture', temps.ambient, { color: 0xb98a5c }), model), 'pressLine');
  const defl = st.deflectorGeometry();
  part(mesh(defl.ramp, M('darkSteel', 'fixture', temps.ambient, { color: 0x4a4744, roughness: 0.75, metalness: 0.5 }), model), 'deflector');
  part(mesh(defl.walls, M('paintGrey', 'fixture', temps.ambient, { color: 0x8c8a85, metalness: 0, roughness: 0.95 }), model), 'walls');

  // people to measure it all against
  const figure = figureGeometry();
  const overalls = M('plastic', 'fixture', temps.ambient, { color: 0x3d5a80, roughness: 0.8 });
  const helmet = M('paintYellow', 'fixture');
  for (const f of FIGURES) {
    const who = new THREE.Group();
    who.position.copy(f.at);
    who.rotation.y = f.turn;
    model.add(who);
    mesh(figure.body, overalls, who);
    mesh(figure.helmet, helmet, who);
    part(who, 'figure');
  }

  // the push of the engine on the stand, drawn upward from the thrust beam
  const thrust = new ForceArrow(ctx, [0, 0.5]);
  thrust.group.position.set(0, (Y.adapter + 0.02) * SCALE, 0);
  thrust.group.rotation.x = -Math.PI / 2;
  root.add(thrust.group);

  // ───────────────────────────── name tags ─────────────────────────────
  tag(v3(-0.36, -0.03, 0), 'dome');
  tag(v3(-0.34, -0.34, 0), 'liner', 'liner', 'Combustion chamber');
  tag(v3(-0.3, Y.throat, 0), 'liner', 'liner', 'Throat');
  tag(v3(-rAt(Y_EXIT + 0.5) - 0.14, Y_EXIT + 0.5, 0), 'closeout', 'closeout', 'Nozzle');
  tag(v3(TP.x + 0.3, TP.loxImpeller + 0.08, 0), 'loxPump');
  tag(v3(TP.x + 0.28, TP.fuelImpeller - 0.02, 0.1), 'fuelPump');
  tag(v3(TP.x + 0.05, TP.turbine - 0.12, 0.25), 'turbineHousing', 'turbineHousing', 'Turbine');
  tag(v3(GG.x1 + 0.05, GG.y + 0.1, 0), 'gasGenerator');
  tag(v3(GG.duct.x + 0.22, -1.3, 0), 'exhaustDuct');
  tag(v3(MOV.x, MOV.y + 0.2, MOV.z + 0.05), 'mov');
  tag(v3(MFV.x - 0.05, MFV.y - 0.1, MFV.z - 0.1), 'mfv');
  tag(v3(STAND.loxTank.x, TANK_BOTTOM + STAND.loxTank.h + 0.3, STAND.loxTank.z), 'loxTank');
  tag(v3(STAND.fuelTank.x, TANK_BOTTOM + STAND.fuelTank.h + 0.3, STAND.fuelTank.z), 'fuelTank');
  tag(v3(STAND.helium.x, Y.floor + STAND.helium.h + 0.4, STAND.helium.z), 'helium');
  tag(v3(0, Y.floor + 1.4, -1.6), 'deflector');
  tag(v3(0, STAND.top + 0.25, STAND.beamZ), 'loadCells');
  tag(FIGURES[0].at.clone().add(v3(0, 1.86, 0)), 'figure', 'figure', '1.75 m');

  return { root, model, engine, kit, rotor, extension, actuators, cartridges, thrust, frost, contour: rAt };
}
