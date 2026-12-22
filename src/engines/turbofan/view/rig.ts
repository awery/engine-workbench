import * as THREE from 'three';
import { merge, v3 } from '../../../core/geom';
import type { MaterialKit } from '../../../core/materials';
import { smoothstep } from '../../../core/mathx';
import type { BenchContext, UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { RigKit, makeForceArrow } from '../../shared/rigkit';
import * as m from '../model';
import { PART_TEXT } from '../partsInfo';
import type { TurbofanSim } from '../sim';

type TempFn = (s: TurbofanSim) => number;

const K = 273.15;
/** Temperatures of the parts in deg C, for the thermal view and for the glow of hot metal. */
export const temps = {
  ambient: (s: TurbofanSim) => s.amb.T - K,
  inlet: (s: TurbofanSim) => s.T2 - K,
  fan: (s: TurbofanSim) => 0.5 * (s.T2 + s.cycle.T13) - K,
  fanCase: (s: TurbofanSim) => s.TfanCase - K,
  bypass: (s: TurbofanSim) => 0.5 * (s.TfanCase + s.cycle.T13) - K,
  booster: (s: TurbofanSim) => 0.3 * s.TfanCase + 0.7 * s.cycle.T25 - K,
  hpcCase: (s: TurbofanSim) => s.ThpcCase - K,
  hpcFront: (s: TurbofanSim) => 0.5 * (s.ThpcCase + s.TfanCase) - K,
  hpDrum: (s: TurbofanSim) => 0.6 * s.ThpcCase + 0.4 * s.Tdisc - K,
  combustorCase: (s: TurbofanSim) => s.ThpcCase + 0.06 * (s.Tliner - s.ThpcCase) - K,
  liner: (s: TurbofanSim) => s.Tliner - K,
  nozzles: (s: TurbofanSim) => 0.7 * s.ThpcCase + 0.3 * s.Tliner - K,
  ngv: (s: TurbofanSim) => s.Tblade + 0.08 * (s.Tblade - s.amb.T) - K,
  hptBlades: (s: TurbofanSim) => s.Tblade - K,
  disc: (s: TurbofanSim) => s.Tdisc - K,
  lpt: (s: TurbofanSim) => s.Tlpt - K,
  lptDrum: (s: TurbofanSim) => 0.75 * s.Tlpt + 0.25 * s.Tdisc - K,
  lpShaft: (s: TurbofanSim) => 0.5 * (s.Toil + 0.5 * (s.Tdisc + s.ThpcCase)) - K,
  nozzle: (s: TurbofanSim) => s.Tnozzle - K,
  /** the core cowl's outside, washed by the bypass stream */
  coreCowl: (s: TurbofanSim) => s.TfanCase + 0.3 * (s.Tnozzle - s.TfanCase) - K,
  probes: (s: TurbofanSim) => s.Tegt - K,
  oil: (s: TurbofanSim) => s.Toil - K,
  gearbox: (s: TurbofanSim) => s.amb.T + 0.7 * (s.Toil - s.amb.T) - K,
  hotBearing: (s: TurbofanSim) => s.Toil + 0.12 * (s.Tdisc - s.Toil) - K,
  bleedAir: (s: TurbofanSim) => (s.ductPressure > 2e4 ? s.amb.T + 0.6 * (s.cycle.T3 - s.amb.T) : s.amb.T) - K,
} satisfies Record<string, TempFn>;

export interface Rig {
  root: THREE.Group;
  /** the engine itself, drawn at its scale */
  model: THREE.Group;
  kit: RigKit<TurbofanSim>;
  /** the fan, the booster, the low-pressure shaft and turbine: turn about the engine axis */
  lp: THREE.Group;
  /** the core compressor, its shaft and the high-pressure turbine */
  hp: THREE.Group;
  /** the shaft down to the gearbox: turns about its own axis */
  radialDrive: THREE.Group;
  /** the reverser's translating sleeve, and the blocker doors it carries */
  sleeve: THREE.Group;
  blockers: THREE.Group[];
  /** the variable bleed valve doors, each in a hinge group */
  vbvDoors: THREE.Group[];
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

/** A hinge round the engine axis: the outer group turns to the angle, the inner one swings about its own X axis. */
function hinge(parent: THREE.Object3D, pos: THREE.Vector3, angle: number): { outer: THREE.Group; inner: THREE.Group } {
  const outer = new THREE.Group();
  outer.position.copy(pos);
  outer.rotation.z = angle;
  const inner = new THREE.Group();
  outer.add(inner);
  parent.add(outer);
  return { outer, inner };
}

/** What is holding the fuel flow where it is, in the words of the engine control. */
export const LIMIT_TEXT: Record<string, string> = {
  start: 'start schedule',
  n1: 'governing fan speed',
  idle: 'holding idle',
  dec: 'on the deceleration limit',
  acc: 'held back by the acceleration schedule',
  max: 'at the speed limit',
  starved: 'short of fuel',
  off: '',
};

/** Build the whole engine and its test cell. Slow steps report progress so the page can show it. */
export async function buildRig(ctx: BenchContext, materials: MaterialKit, sim: TurbofanSim): Promise<Rig> {
  const root = new THREE.Group();
  root.name = 'turbofan';
  const model = new THREE.Group();
  model.scale.setScalar(m.SCALE);
  root.add(model);
  const kit = new RigKit<TurbofanSim>(ctx, materials, sim, model, PART_TEXT, temps.ambient);
  const { M, mesh, part, tag, liveTemp } = kit;
  const pct = (x: number) => `${(x * 100).toFixed(0)} %`;
  const g = () => sim.cycle;

  // ───────────────────────────── nacelle and fan case ─────────────────────────────
  await ctx.progress('Hanging the nacelle');
  const paint = M('paintWhite', 'casing', temps.fanCase, { color: 0xd9dadb, roughness: 0.4 });
  part(mesh(m.inletCowlGeometry(), paint), 'inletCowl', 'inletCowl', { live: (u) => `${formatValue(g().W2, 'massFlow', u, 0)} of air` });
  part(mesh(m.fanCowlGeometry(), paint), 'fanCowl');
  part(mesh(m.latchGeometry(), M('steel', 'casing')), 'latches');
  part(mesh(m.fanCaseGeometry(), M('castAluminium', 'casing', temps.fanCase, { color: 0x9da2a8 })), 'fanCase', 'fanCase', { live: liveTemp('Case', temps.fanCase) });
  // the pylon belongs with the thrust frame: the cuts through the engine leave it whole
  part(mesh(m.pylonGeometry(), M('paintGrey', 'fixture', temps.ambient, { color: 0xb9bcbf })), 'pylon');
  part(mesh(m.bifurcationGeometry(), M('paintGrey', 'casing', temps.bypass, { color: 0xb2b6ba })), 'bifurcation');

  // ───────────────────────────── low-pressure rotor ─────────────────────────────
  await ctx.progress('Fitting the fan');
  const lp = new THREE.Group();
  model.add(lp);
  part(mesh(m.spinnerGeometry(), M('paintBlack', 'internal', temps.inlet, { color: 0x24272b }), lp), 'spinner');
  part(mesh(m.spinnerStripeGeometry(), M('paintWhite', 'internal', temps.inlet), lp), 'spinner');
  part(mesh(m.bladeRow(m.FAN_BLADES), M('machinedAluminium', 'internal', temps.fan, { color: 0xa9adb3, roughness: 0.32 }), lp), 'fan', 'fan', {
    live: (u) => `${formatValue(sim.outputs.rpm1, 'rpm', u)} (N1 ${pct(sim.n1)}), pressure ratio ${g().PRfan.toFixed(2)}`,
  });
  part(mesh(m.fanDiscGeometry(), M('steel', 'internal', temps.fan, { color: 0x9aa0a7, roughness: 0.34 }), lp), 'fanDisc');
  const boosterRotors: THREE.BufferGeometry[] = [];
  const boosterStators: THREE.BufferGeometry[] = [];
  for (let k = 0; k < m.BOOSTER.stages; k++) boosterRotors.push(m.bladeRow(m.boosterRotor(k)));
  for (let k = 0; k <= m.BOOSTER.stages; k++) boosterStators.push(m.bladeRow(m.boosterStator(k)));
  part(mesh(merge(boosterRotors), M('machinedAluminium', 'internal', temps.booster, { color: 0xbfc3c8, roughness: 0.3 }), lp), 'booster', 'booster', {
    live: () => `Pressure ratio ${g().PRbooster.toFixed(2)}, stall margin ${pct(sim.outputs.boosterMargin ?? 0)}`,
  });
  part(mesh(m.lpShaftGeometry(), M('steel', 'internal', temps.lpShaft, { roughness: 0.3 }), lp), 'lpShaft', 'lpShaft', { live: (u) => `${formatValue(sim.outputs.rpm1, 'rpm', u)}` });

  await ctx.progress('Blading the low-pressure turbine');
  const lptBlades: THREE.BufferGeometry[] = [];
  const lptNozzles: THREE.BufferGeometry[] = [];
  for (let k = 0; k < m.LPT.stages; k++) {
    lptBlades.push(m.bladeRow(m.lptBlade(k)));
    lptNozzles.push(m.bladeRow(m.lptNozzle(k)));
  }
  part(mesh(merge(lptBlades), M('stainless', 'internal', temps.lpt, { color: 0x968f86, roughness: 0.38 }, true), lp), 'lptBlades', 'lptBlades', {
    live: (u) => `${formatValue(g().powerLpt, 'power', u)} to the fan and booster`,
  });
  part(mesh(m.lptDrumGeometry(), M('stainless', 'internal', temps.lptDrum, { color: 0x8c877f, roughness: 0.42 }, true), lp), 'lptDrum');

  // ───────────────────────────── high-pressure rotor ─────────────────────────────
  await ctx.progress('Blading the core compressor');
  const hp = new THREE.Group();
  model.add(hp);
  part(mesh(m.hpDrumGeometry(), M('steel', 'internal', temps.hpDrum, { color: 0x969ca3, roughness: 0.36 }), hp), 'hpRotor', 'hpRotor', {
    live: (u) => `${formatValue(sim.outputs.rpm2, 'rpm', u)} (N2 ${pct(sim.n2)})`,
  });
  const hpcRotors: THREE.BufferGeometry[] = [];
  const hpcStators: THREE.BufferGeometry[] = [];
  const vsvRows: THREE.BufferGeometry[] = [m.bladeRow(m.HPC_IGV)];
  for (let k = 0; k < m.HPC.stages; k++) {
    hpcRotors.push(m.bladeRow(m.hpcRotor(k)));
    (k < m.VSV_ROWS ? vsvRows : hpcStators).push(m.bladeRow(m.hpcStator(k)));
  }
  part(mesh(merge(hpcRotors), M('steel', 'internal', temps.hpDrum, { color: 0xb3b8be, roughness: 0.3 }), hp), 'hpcBlades', 'hpcBlades', {
    live: () => `Pressure ratio ${g().PRhpc.toFixed(1)}, surge margin ${pct(sim.outputs.hpcMargin ?? 0)}`,
  });
  part(mesh(m.bevelGearGeometry(), M('darkSteel', 'internal', temps.gearbox), hp), 'radialDrive');

  await ctx.progress('Fitting the high-pressure turbine');
  part(mesh(m.bladeRow(m.HPT_BLADES), M('stainless', 'internal', temps.hptBlades, { color: 0x9a938a, roughness: 0.36 }, true), hp), 'hptBlades', 'hptBlades', {
    live: (u) => `${formatValue(temps.hptBlades(sim), 'temperature', u)}${sim.turbineDamage > 0.02 ? `, ${pct(sim.turbineDamage)} of their life burned away` : ''}`,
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
  bearing('fan', 'fanBearings', lp, false);
  bearing('fanRoller', 'fanBearings', lp, false);
  bearing('hpBall', 'coreBearings', hp, false);
  bearing('hpRoller', 'coreBearings', hp, true);
  bearing('lptRoller', 'rearBearing', lp, true);

  // ───────────────────────────── stationary blading and casings ─────────────────────────────
  await ctx.progress('Closing the core casings');
  part(mesh(m.bladeRow(m.OGV), M('castAluminium', 'casing', temps.bypass, { color: 0xa6aaaf })), 'ogv');
  part(mesh(merge([m.bladeRow(m.FAN_STRUTS), m.bladeRow(m.CORE_STRUTS)]), M('castAluminium', 'casing', temps.bypass, { color: 0x9a9ea4 })), 'fanStruts');
  part(mesh(m.bypassInnerWallGeometry(), M('castAluminium', 'casing', temps.bypass, { color: 0xa4a8ad, roughness: 0.5 })), 'bypassDuct', 'bypassDuct', {
    live: (u) => `${formatValue(g().W13, 'massFlow', u, 0)} round the core, bypass ratio ${(sim.outputs.bpr ?? 0).toFixed(1)}`,
  });
  part(mesh(merge(boosterStators), M('steel', 'casing', temps.booster, { color: 0x949aa1, roughness: 0.4 })), 'boosterVanes');
  part(mesh(m.coreCasingGeometry(), M('stainless', 'casing', temps.combustorCase, { color: 0xa09d97, roughness: 0.42 })), 'coreCasing', 'coreCasing', {
    live: (u) => `Delivery ${formatValue(g().P3, 'pressure', u)} at ${formatValue(g().T3 - K, 'temperature', u)}`,
  });
  part(mesh(m.hpcRibsGeometry(), M('stainless', 'casing', temps.hpcCase, { color: 0x99968f })), 'hpcRibs');
  part(mesh(merge(hpcStators), M('steel', 'casing', temps.hpcCase, { color: 0x8f959d, roughness: 0.4 })), 'hpcStators');
  part(mesh(merge(vsvRows), M('steel', 'casing', temps.hpcFront, { color: 0x99a0a8, roughness: 0.38 })), 'vsv', 'vsv', { live: () => vsvText(sim) });
  const vsvLinks = m.vsvRingsGeometry();
  part(mesh(vsvLinks.rings, M('steel', 'casing', temps.hpcFront, { roughness: 0.34 })), 'vsv');
  part(mesh(vsvLinks.levers, M('steel', 'casing', temps.hpcFront, { roughness: 0.34 })), 'vsv');
  part(mesh(m.innerCasingsGeometry(), M('stainless', 'casing', temps.hpDrum, { color: 0x8f8d88, roughness: 0.46 })), 'innerCasings');

  // the variable bleed valve doors, each on its hinge
  const vbvMat = M('castAluminium', 'casing', temps.booster, { color: 0x8e949a });
  const vbvGeo = m.vbvDoorGeometry();
  const vbvDoors: THREE.Group[] = [];
  for (let i = 0; i < m.VBV.count; i++) {
    const a = m.vbvAngle(i);
    const h = hinge(model, m.polar(m.VBV.r, a, m.VBV.z), a - Math.PI / 2);
    part(mesh(vbvGeo, vbvMat, h.inner), 'vbv', 'vbv', { live: (u) => (sim.vbv > 0.02 ? `Open ${pct(sim.vbv)}, ${formatValue(g().Wvbv, 'massFlow', u, 1)} dumped` : 'Closed') });
    vbvDoors.push(h.inner);
  }

  await ctx.progress('Drilling the combustor liner');
  part(mesh(m.linerGeometry(), M('stainless', 'casing', temps.liner, { color: 0x8a847b, roughness: 0.5, cut: 0xe2a13a }, true)), 'liner', 'liner', { live: liveTemp('Metal', temps.liner) });
  const nozzles = m.fuelNozzlesGeometry();
  part(mesh(nozzles.stems, M('steel', 'casing', temps.nozzles, { roughness: 0.4 })), 'fuelNozzles', 'fuelNozzles', { live: (u) => `${formatValue(sim.fuelFlow, 'fuelMassFlow', u)} between twenty` });
  part(mesh(nozzles.tips, M('brass', 'internal', temps.nozzles, { roughness: 0.36 })), 'fuelNozzles');
  part(mesh(m.manifoldGeometry(), M('steel', 'casing', temps.combustorCase, { color: 0xb1b5ba, roughness: 0.34 })), 'manifold');
  const ign = m.igniterGeometry();
  part(mesh(ign.body, M('steel', 'internal', temps.combustorCase, { roughness: 0.34 })), 'igniters', 'igniters', { live: () => (sim.igniting ? 'Sparking' : 'Off') });
  part(mesh(ign.insulator, M('ceramic', 'internal', temps.combustorCase)), 'igniters');

  await ctx.progress('Fitting the turbines');
  part(mesh(m.bladeRow(m.HPT_NGV), M('stainless', 'casing', temps.ngv, { color: 0x938c83, roughness: 0.4 }, true)), 'hptNgv', 'hptNgv', { live: liveTemp('Gas', (s) => s.cycle.T4 - K) });
  part(mesh(merge(lptNozzles), M('stainless', 'casing', temps.lpt, { color: 0x8f8880, roughness: 0.42 }, true)), 'lptNozzles');
  part(mesh(m.bladeRow(m.REAR_STRUTS), M('stainless', 'casing', temps.nozzle, { color: 0x8a857d }, true)), 'rearFrame');
  part(mesh(m.plugGeometry(), M('stainless', 'casing', temps.nozzle, { color: 0x8a857d, roughness: 0.46 }, true)), 'plug');
  part(mesh(m.coreCowlGeometry(), M('paintGrey', 'casing', temps.coreCowl, { color: 0x8d9094, roughness: 0.5 })), 'coreCowl', 'coreCowl', {
    live: (u) => `Core jet ${formatValue(g().V8, 'velocity', u)} at ${formatValue(g().T8 - K, 'temperature', u)}`,
  });
  const egt = m.egtProbesGeometry();
  part(mesh(egt.probes, M('steel', 'internal', temps.probes, { roughness: 0.32 })), 'egtProbes', 'egtProbes', { live: liveTemp('EGT', temps.probes) });
  part(mesh(egt.harness, M('copper', 'casing', temps.lpt, { roughness: 0.5 })), 'egtProbes');
  part(mesh(m.clearanceManifoldGeometry(), M('machinedAluminium', 'casing', temps.coreCowl, { roughness: 0.4 })), 'clearanceControl');

  // ───────────────────────────── reverser ─────────────────────────────
  await ctx.progress('Rigging the thrust reverser');
  part(mesh(m.cascadeGeometry(), M('darkSteel', 'casing', temps.fanCase, { color: 0x4c5056 })), 'cascades');
  const sleeve = new THREE.Group();
  model.add(sleeve);
  part(mesh(m.sleeveGeometry(), paint, sleeve), 'sleeve', 'sleeve', { live: () => reverserText(sim) });
  const blockerGeo = m.blockerDoorGeometry();
  const blockerMat = M('castAluminium', 'casing', temps.bypass, { color: 0x9ca1a6 });
  const blockers: THREE.Group[] = [];
  const b = m.BLOCKERS;
  for (const a of m.blockerAngles()) {
    // local +y points in toward the axis: the doors swing inward across the duct
    const h = hinge(sleeve, m.polar(b.hingeR, a, b.hingeZ), a + Math.PI / 2);
    h.inner.rotation.x = b.stowed;
    part(mesh(blockerGeo, blockerMat, h.inner), 'blockerDoors');
    blockers.push(h.inner);
  }
  const act = m.reverserActuatorGeometry();
  part(mesh(act.cylinders, M('steel', 'casing', temps.fanCase, { roughness: 0.32 })), 'reverserActuators');
  part(mesh(act.rods, M('chrome', 'casing', temps.fanCase), sleeve), 'reverserActuators');

  // ───────────────────────────── accessories ─────────────────────────────
  await ctx.progress('Hanging the accessories');
  part(mesh(m.gearboxGeometry(), M('castAluminium', 'casing', temps.gearbox, { color: 0x92969b })), 'gearbox');
  part(mesh(m.transferGearboxGeometry(), M('castAluminium', 'casing', temps.gearbox, { color: 0x8b9095 })), 'transferGearbox');
  const radialDrive = new THREE.Group();
  radialDrive.position.set(0, 0, m.RADIAL_DRIVE.z);
  model.add(radialDrive);
  part(mesh(m.radialShaftGeometry(), M('darkSteel', 'internal', temps.gearbox), radialDrive), 'radialDrive');
  const starter = m.starterGeometry();
  part(mesh(starter.body, M('castAluminium', 'casing', temps.gearbox, { color: 0x858a90 })), 'starter', 'starter', { live: (u) => starterText(sim, u) });
  part(mesh(starter.inlet, M('stainless', 'casing', temps.bleedAir, { roughness: 0.4 })), 'startDuct');
  part(mesh(m.generatorGeometry(), M('paintGrey', 'casing', temps.gearbox, { color: 0x6b737b })), 'generator', 'generator', {
    live: (u) => (sim.outputs.amps > 1 ? `${formatValue(sim.outputs.volts, 'voltage', u, 1)} on the bus` : sim.inputs.generator > 0.5 ? 'Waiting for the engine to run' : 'Off'),
  });
  part(mesh(m.oilPumpGeometry(), M('machinedAluminium', 'casing', temps.oil, { roughness: 0.44 })), 'oilPump', 'oilPump', { live: (u) => formatValue(sim.oilPressure, 'pressure', u) });
  const fuelPump = m.fuelPumpGeometry();
  part(mesh(fuelPump.pump, M('machinedAluminium', 'casing', temps.gearbox, { roughness: 0.44 })), 'fuelPump', 'fuelPump', { live: (u) => `Inlet ${formatValue(sim.fuelPressure, 'pressure', u)}` });
  part(mesh(fuelPump.fmu, M('castAluminium', 'casing', temps.gearbox, { color: 0xa9adb2, roughness: 0.52 })), 'fmu', 'fmu', {
    live: (u) => `${formatValue(sim.fuelFlow, 'fuelMassFlow', u)}${LIMIT_TEXT[sim.fuelLimit] ? `, ${LIMIT_TEXT[sim.fuelLimit]}` : ''}`,
  });
  const oilTank = m.oilTankGeometry();
  part(mesh(oilTank.tank, M('machinedAluminium', 'casing', temps.oil, { color: 0xa8acb0 })), 'oilTank', 'oilTank', {
    live: (u) => `${formatValue(sim.oilQty, 'volume', u, 1)} at ${formatValue(sim.Toil - K, 'temperature', u)}`,
  });
  part(mesh(oilTank.cap, M('paintYellow', 'casing', temps.oil)), 'oilTank');
  const eec = m.eecGeometry();
  part(mesh(eec.box, M('castAluminium', 'casing', temps.fanCase, { color: 0x7b8289, roughness: 0.6 })), 'eec', 'eec', {
    live: () => (sim.eecPowered ? `Powered${LIMIT_TEXT[sim.fuelLimit] ? `: ${LIMIT_TEXT[sim.fuelLimit]}` : ''}` : 'Unpowered'),
  });
  part(mesh(eec.plugs, M('brass', 'casing')), 'eec');
  part(mesh(m.exciterGeometry(), M('paintGrey', 'casing', temps.fanCase, { color: 0x5d646b })), 'exciter', 'exciter', { live: () => (sim.igniting ? 'Firing' : 'Off') });
  part(mesh(merge(m.igniterLeadPaths().map((p) => m.pipe(p, 0.005))), M('stainless', 'casing', temps.fanCase, { color: 0xb6b2a8, roughness: 0.5 })), 'ignitionLeads');

  await ctx.progress('Plumbing the fuel, oil and air');
  const bleed = m.bleedValveGeometry();
  part(mesh(bleed, M('stainless', 'casing', temps.hpcCase, { roughness: 0.4 })), 'bleedValve', 'bleedValve', {
    live: (u) => (g().Wbleed > 0.02 ? `${formatValue(g().Wbleed, 'massFlow', u, 2)} to the aircraft` : 'Closed'),
  });
  part(mesh(m.pipe(m.bleedDuctPath(), 0.04), M('stainless', 'casing', temps.bleedAir, { color: 0xb0aca4, roughness: 0.4 })), 'bleedDuct', 'bleedDuct', {
    live: (u) => `${formatValue(sim.ductPressure, 'pressure', u)} gauge`,
  });
  part(mesh(m.pipe(m.startDuctPath(), 0.03), M('stainless', 'casing', temps.bleedAir, { color: 0xb0aca4, roughness: 0.4 })), 'startDuct');
  const sv = m.startValveGeometry();
  part(mesh(sv.body, M('stainless', 'casing', temps.bleedAir, { roughness: 0.38 })), 'startValve', 'startValve', { live: () => (sim.startValveOpen ? 'Open' : 'Shut') });
  part(mesh(sv.actuator, M('paintBlack', 'casing')), 'startValve');
  const fuel = m.fuelPaths();
  part(mesh(merge([m.pipe(fuel.supply, 0.012), m.pipe(fuel.pumpToFmu, 0.01), m.pipe(fuel.toManifold, 0.008)]), M('machinedAluminium', 'casing', temps.ambient, { roughness: 0.38 })), 'fuelLine');
  const oil = m.oilPaths();
  part(mesh(merge([oil.tankToPump, oil.toForward, oil.toAft].map((p) => m.pipe(p, 0.006))), M('copper', 'casing', temps.oil, { color: 0xc48a5a })), 'oilLine');
  part(mesh(merge([oil.scavenge, oil.toTank].map((p) => m.pipe(p, 0.007))), M('steel', 'casing', temps.oil, { color: 0xb6babf, roughness: 0.36 })), 'oilLine');

  // ───────────────────────────── test cell ─────────────────────────────
  await ctx.progress('Hanging the engine in the test cell');
  const frame = m.thrustFrameGeometry();
  part(mesh(frame.frame, M('standSteel', 'fixture')), 'thrustFrame');
  part(mesh(frame.flexures, M('steel', 'fixture')), 'thrustFrame');
  part(mesh(frame.loadCell, M('paintYellow', 'fixture', temps.ambient, { color: 0xc9981a })), 'loadCell', 'loadCell', { live: (u) => loadCellText(sim, u) });
  part(mesh(frame.ceiling, M('standSteel', 'fixture', temps.ambient, { color: 0x454b52 })), 'cellRoof');
  const air = m.airMainGeometry();
  const mainLive = { live: () => (sim.inputs.apuBleed > 0.5 ? 'Valve open, supplying air' : 'Valve shut') };
  part(mesh(air.main, M('steel', 'fixture', temps.ambient, { color: 0x8f969c, roughness: 0.45 })), 'airMain', 'airMain', mainLive);
  part(mesh(air.clamps, M('standSteel', 'fixture', temps.ambient, { color: 0x454b52 })), 'airMain', 'airMain', mainLive);
  part(mesh(air.valve, M('steel', 'fixture', temps.ambient, { color: 0x6f767c })), 'airMain', 'airMain', mainLive);
  part(mesh(air.actuator, M('paintYellow', 'fixture', temps.ambient, { color: 0xd3a21f })), 'airMain', 'airMain', mainLive);
  part(mesh(m.pipe(m.airHosePath(), 0.05), M('rubber', 'fixture', temps.ambient, { color: 0x2b2d30, cut: 0x2b2d30 })), 'airHose');
  part(mesh(m.pipe(m.harnessPath(), 0.012), M('paintBlack', 'fixture', temps.ambient, { color: 0x202326, roughness: 0.7, cut: 0x202326 })), 'harness');

  // ───────────────────────────── effects ─────────────────────────────
  const sparkTex = sparkTexture();
  const sparks = m.IGNITER.angles.map((a) => {
    const mat = new THREE.SpriteMaterial({ map: sparkTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, opacity: 0, toneMapped: false });
    const s = new THREE.Sprite(mat);
    s.position.copy(m.polar(m.IGNITER.rTip - 0.006, a, m.IGNITER.z));
    s.scale.setScalar(0.1);
    s.renderOrder = 5;
    s.visible = false;
    model.add(s);
    return s;
  });

  // the thrust arrow is drawn at full size in front of the intake
  const thrust = makeForceArrow();
  thrust.group.position.set(0, 0, (m.FAN.zLip + 0.06) * m.SCALE);
  root.add(thrust.group);

  // name tags for the main parts
  const top = m.NACELLE.rMax + 0.08;
  tag(v3(0, top, 1.3), 'inletCowl', 'inletCowl', 'Intake');
  tag(v3(0, 0.62, m.FAN.z), 'fan');
  tag(v3(-0.55, 0.33, 0.7), 'booster');
  tag(v3(0, 0.34, 0.0), 'hpcBlades', 'hpcBlades', 'Core compressor');
  tag(v3(0, 0.4, -0.45), 'liner', 'liner', 'Combustor');
  tag(v3(0, 0.36, m.HPT.rotorZ), 'hptBlades', 'hptBlades', 'HP turbine');
  tag(v3(0, 0.5, -0.95), 'lptBlades', 'lptBlades', 'LP turbine');
  tag(v3(0, -0.6, -0.3), 'bypassDuct', 'bypassDuct', 'Bypass duct');
  tag(v3(0, top - 0.02, 0.0), 'sleeve', 'sleeve', 'Thrust reverser');
  tag(v3(0, -0.14, -1.6), 'plug');
  tag(v3(0.3, -top - 0.04, 0.6), 'gearbox');
  tag(m.polar(1.0, m.EEC.a, 0.58), 'eec', 'eec', 'Engine control');
  tag(v3(m.AIR_MAIN.x - 0.18, m.AIR_MAIN.yValve + 0.12, m.AIR_MAIN.zDrop), 'airMain', 'airMain', 'Start air');
  tag(v3(0, m.FRAME.y + 0.22, m.FRAME.z1 + 0.4), 'loadCell');

  return { root, model, kit, lp, hp, radialDrive, sleeve, blockers, vbvDoors, sparks, thrust };
}

/** The variable stator vanes close down at low corrected core speed and open fully toward take-off. */
export function vsvOpening(sim: TurbofanSim): number {
  return smoothstep(0.62, 0.95, sim.n2Corrected);
}

function vsvText(sim: TurbofanSim): string {
  const x = vsvOpening(sim);
  return x < 0.05 ? 'Closed down for low speed' : x > 0.95 ? 'Fully open' : `${(x * 100).toFixed(0)} % open`;
}

function reverserText(sim: TurbofanSim): string {
  const r = sim.reverser;
  if (r < 0.02) return 'Stowed and locked';
  if (r > 0.98) return 'Deployed';
  return `${(r * 100).toFixed(0)} % of its travel`;
}

function starterText(sim: TurbofanSim, u: UnitSystem): string {
  if (sim.starterFailed) return 'Failed';
  if (sim.starterEngaged) return `Turning the core on ${formatValue(sim.ductPressure, 'pressure', u)} of air`;
  return 'Clutch free';
}

function loadCellText(sim: TurbofanSim, u: UnitSystem): string {
  const t = sim.outputs.thrust ?? 0;
  if (Math.abs(t) < 200) return 'No load';
  return `${formatValue(Math.abs(t), 'force', u)} ${t > 0 ? 'forward' : 'reverse'}`;
}
