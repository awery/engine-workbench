import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { openEdges, signedVolume } from '../src/core/geom';
import * as m from '../src/engines/turbofan/model';

const verbose = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.MODEL_VERBOSE;

function check(name: string, g: THREE.BufferGeometry, watertight = false): void {
  g.computeBoundingBox();
  const b = g.boundingBox!;
  const pos = g.attributes.position;
  expect(pos.count, name).toBeGreaterThan(3);
  for (const v of [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z]) expect(Number.isFinite(v), `${name} bounds`).toBe(true);
  const vol = signedVolume(g);
  expect(vol, `${name} must be a closed solid facing outward`).toBeGreaterThan(0);
  if (watertight) expect(openEdges(g), `${name} must be watertight`).toBe(0);
  if (verbose) {
    const tris = (g.index ? g.index.count : pos.count) / 3;
    const f = (n: number) => n.toFixed(3).padStart(7);
    console.log(`${name.padEnd(24)} ${String(tris).padStart(6)} tris  ${(vol * 1e6).toFixed(1).padStart(10)} cm3  x[${f(b.min.x)},${f(b.max.x)}] y[${f(b.min.y)},${f(b.max.y)}] z[${f(b.min.z)},${f(b.max.z)}]`);
  }
}

function checkAll(prefix: string, o: Record<string, THREE.BufferGeometry>): void {
  for (const [k, g] of Object.entries(o)) check(`${prefix}.${k}`, g);
}

describe('turbofan model geometry', () => {
  it('builds the blading', () => {
    check('fan blade', m.bladeGeometry(m.FAN_BLADES), true);
    check('fan', m.bladeRow(m.FAN_BLADES));
    check('ogv', m.bladeRow(m.OGV));
    check('fan struts', m.bladeRow(m.FAN_STRUTS));
    check('core struts', m.bladeRow(m.CORE_STRUTS));
    check('rear struts', m.bladeRow(m.REAR_STRUTS));
    for (let k = 0; k < m.BOOSTER.stages; k++) check(`booster rotor ${k + 1}`, m.bladeRow(m.boosterRotor(k)));
    for (let k = 0; k <= m.BOOSTER.stages; k++) check(`booster stator ${k + 1}`, m.bladeRow(m.boosterStator(k)));
    check('igv', m.bladeRow(m.HPC_IGV));
    for (let k = 0; k < m.HPC.stages; k++) {
      check(`hpc rotor ${k + 1}`, m.bladeRow(m.hpcRotor(k)));
      check(`hpc stator ${k + 1}`, m.bladeRow(m.hpcStator(k)));
    }
    check('hpt ngv', m.bladeRow(m.HPT_NGV));
    check('hpt blades', m.bladeRow(m.HPT_BLADES));
    for (let k = 0; k < m.LPT.stages; k++) {
      check(`lpt nozzle ${k + 1}`, m.bladeRow(m.lptNozzle(k)));
      check(`lpt blade ${k + 1}`, m.bladeRow(m.lptBlade(k)));
    }
  });

  it('builds the two rotors', () => {
    check('spinner', m.spinnerGeometry(), true);
    check('fan disc', m.fanDiscGeometry());
    check('lp shaft', m.lpShaftGeometry(), true);
    check('lpt drum', m.lptDrumGeometry());
    check('hp drum', m.hpDrumGeometry());
    check('bevel gear', m.bevelGearGeometry(), true);
    check('radial shaft', m.radialShaftGeometry());
    for (const [k, b] of Object.entries(m.BEARINGS)) checkAll(`bearing ${k}`, m.bearingGeometry(b));
  });

  it('keeps the hot end of the core inside its cowl', () => {
    // the outline of the cowl as [z, r] to [z, r]: every facet round it repeats the same few lines
    const cowl = m.coreCowlGeometry();
    const flat = cowl.index ? cowl.toNonIndexed() : cowl;
    const pos = flat.attributes.position;
    const outline = new Map<string, [number, number, number, number]>();
    for (let i = 0; i < pos.count; i++) {
      const j = i % 3 === 2 ? i - 2 : i + 1;
      const line = [i, j].flatMap((k) => [pos.getZ(k), Math.hypot(pos.getX(k), pos.getY(k))]) as [number, number, number, number];
      if (Math.abs(line[0] - line[2]) > 1e-6) outline.set(line.map((v) => v.toFixed(5)).join(), line);
    }
    /** The inside and the outside radius of the cowl at a station. */
    const walls = (z: number): [number, number] => {
      const r = [...outline.values()].filter(([z0, , z1]) => (z0 - z) * (z1 - z) <= 0).map(([z0, r0, z1, r1]) => r0 + ((r1 - r0) * (z - z0)) / (z1 - z0));
      return [Math.min(...r), Math.max(...r)];
    };
    for (let z = m.BYPASS_EXIT.z - 0.005; z > m.CORE_EXIT.z; z -= 0.01) {
      const [inside, outside] = walls(z);
      expect(outside - inside, `thickness of the cowl at ${z.toFixed(3)}`).toBeGreaterThan(0.004);
      // behind the turbine case the cowl is itself the wall of the core stream
      expect(inside - m.coreOuterR(z), `cowl and core stream at ${z.toFixed(3)}`).toBeGreaterThan(-0.0005);
    }
    for (const [name, g] of Object.entries({ casing: m.coreCasingGeometry(), 'rear struts': m.bladeRow(m.REAR_STRUTS), 'cooling ring': m.clearanceManifoldGeometry(), 'egt harness': m.egtProbesGeometry().harness })) {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const z = p.getZ(i);
        if (z > m.BYPASS_EXIT.z - 0.001) continue;
        expect(walls(z)[0] - Math.hypot(p.getX(i), p.getY(i)), `${name} under the cowl at ${z.toFixed(3)}`).toBeGreaterThan(0.001);
      }
    }
  });

  it('builds the casings and the nacelle', () => {
    check('core casing', m.coreCasingGeometry(), true);
    check('hpc ribs', m.hpcRibsGeometry());
    checkAll('vsv', m.vsvRingsGeometry());
    check('vbv door', m.vbvDoorGeometry(), true);
    check('fan case', m.fanCaseGeometry(), true);
    check('bypass inner wall', m.bypassInnerWallGeometry(), true);
    check('core cowl', m.coreCowlGeometry(), true);
    check('plug', m.plugGeometry(), true);
    check('inner casings', m.innerCasingsGeometry());
    check('inlet cowl', m.inletCowlGeometry(), true);
    check('fan cowl', m.fanCowlGeometry(), true);
    check('sleeve', m.sleeveGeometry(), true);
    check('cascades', m.cascadeGeometry());
    check('blocker door', m.blockerDoorGeometry());
    checkAll('reverser actuators', m.reverserActuatorGeometry());
    check('pylon', m.pylonGeometry());
    check('bifurcation', m.bifurcationGeometry());
    check('latches', m.latchGeometry());
  });

  it('builds the combustor and the turbines', () => {
    check('liner', m.linerGeometry()); // cut with CSG, which leaves T-junctions
    checkAll('fuel nozzles', m.fuelNozzlesGeometry());
    check('manifold', m.manifoldGeometry());
    checkAll('igniters', m.igniterGeometry());
    checkAll('egt', m.egtProbesGeometry());
    check('clearance manifold', m.clearanceManifoldGeometry());
  }, 60000);

  it('builds the accessories and the test cell', () => {
    check('gearbox', m.gearboxGeometry());
    check('transfer gearbox', m.transferGearboxGeometry());
    checkAll('starter', m.starterGeometry());
    check('generator', m.generatorGeometry());
    check('oil pump', m.oilPumpGeometry());
    checkAll('fuel pump', m.fuelPumpGeometry());
    checkAll('oil tank', m.oilTankGeometry());
    checkAll('eec', m.eecGeometry());
    check('exciter', m.exciterGeometry());
    m.igniterLeadPaths().forEach((p, i) => check(`igniter lead ${i}`, m.pipe(p, 0.005)));
    check('bleed valve', m.bleedValveGeometry());
    check('bleed duct', m.pipe(m.bleedDuctPath(), 0.04));
    check('start duct', m.pipe(m.startDuctPath(), 0.03));
    checkAll('start valve', m.startValveGeometry());
    for (const [k, p] of Object.entries(m.fuelPaths())) check(`fuel pipe ${k}`, m.pipe(p));
    for (const [k, p] of Object.entries(m.oilPaths())) check(`oil pipe ${k}`, m.pipe(p, 0.006));
    checkAll('thrust frame', m.thrustFrameGeometry());
    checkAll('air main', m.airMainGeometry());
    check('air hose', m.pipe(m.airHosePath(), 0.05));
    check('harness', m.pipe(m.harnessPath(), 0.012));
  });

  it('runs the start air clear of the thrust frame and the nacelle', () => {
    // the frame's beams and flexures on the left, where the main and its hose run
    const f = m.FRAME;
    const b = f.beam;
    const solids: [string, [number, number, number], [number, number, number]][] = [
      ['side beam', [-f.x - b / 2, f.y - b / 2, f.z0], [-f.x + b / 2, f.y + b / 2, f.z1]],
      ...[f.z0 + b / 2, -0.4, 0.45, f.z1 - b / 2].map((z): [string, [number, number, number], [number, number, number]] => [
        `cross beam at ${z}`,
        [-f.x - b / 2, f.y - b * 0.4, z - b * 0.4],
        [f.x + b / 2, f.y + b * 0.4, z + b * 0.4],
      ]),
      ...[f.z0 + 0.2, f.z1 - 0.2].map((z): [string, [number, number, number], [number, number, number]] => [`flexure at ${z}`, [-f.x - 0.06, f.y + b / 2, z - 0.006], [-f.x + 0.06, f.ceiling, z + 0.006]]),
      ['mounting plate', [-0.15, f.y - b / 2 - 0.045, -0.9], [0.15, f.y - b / 2 + 0.005, 0.6]],
      ['roof girder', [-f.x - 0.08, f.ceiling, -1.8], [-f.x + 0.08, f.ceiling + 0.22, 1.6]],
    ];
    const pieces: [string, THREE.BufferGeometry][] = [
      ['main', m.pipe(m.airMainPath(), m.AIR_MAIN.r)],
      ['hose', m.pipe(m.airHosePath(), 0.05)],
      ...Object.entries(m.airMainGeometry()).filter(([k]) => k !== 'clamps'),
    ];
    for (const [name, g] of pieces) {
      const pos = g.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
        // the last few centimetres of the hose enter the pylon at its port
        if (z > m.PYLON_PORT.z - 0.03 && x > m.PYLON_PORT.x - 0.08 && name === 'hose') continue;
        for (const [what, lo, hi] of solids) {
          const inside = x > lo[0] && x < hi[0] && y > lo[1] && y < hi[1] && z > lo[2] && z < hi[2];
          expect(inside, `${name} vertex ${i} (${x.toFixed(3)}, ${y.toFixed(3)}, ${z.toFixed(3)}) inside the ${what}`).toBe(false);
        }
        expect(Math.hypot(x, y), `${name} vertex ${i} inside the nacelle`).toBeGreaterThan(m.NACELLE.rMax);
      }
    }
  });

  it('builds the gas volumes', () => {
    check('bypass body', m.bypassBodyGeometry(), true);
    check('core body', m.coreBodyGeometry(), true);
    check('bypass plume', m.bypassPlumeGeometry(), true);
    check('core plume', m.corePlumeGeometry(), true);
  });

  it('keeps the rotors clear of everything that stands still', () => {
    // every row stays inside its stream, with tip clearance for the rotors
    const inStream = (name: string, s: m.RowSpec, rotor: boolean, inner: (z: number) => number, outer: (z: number) => number) => {
      const zs = [s.z - s.chord[1] / 2, s.z, s.z + s.chord[1] / 2];
      for (const z of zs) {
        if (rotor) expect(outer(z) - s.rOuter, `${name} tip clearance at ${z.toFixed(3)}`).toBeGreaterThan(0.0005);
        else expect(s.rInner, `${name} inner end`).toBeGreaterThan(inner(z) - 0.02);
      }
    };
    inStream('fan', m.FAN_BLADES, true, m.bypassInnerR, m.bypassOuterR);
    for (let k = 0; k < m.BOOSTER.stages; k++) inStream(`booster ${k}`, m.boosterRotor(k), true, m.coreInnerR, m.coreOuterR);
    for (let k = 0; k < m.HPC.stages; k++) inStream(`hpc ${k}`, m.hpcRotor(k), true, m.coreInnerR, m.coreOuterR);
    inStream('hpt', m.HPT_BLADES, true, m.coreInnerR, m.coreOuterR);
    for (let k = 0; k < m.LPT.stages; k++) inStream(`lpt ${k}`, m.lptBlade(k), true, m.coreInnerR, m.coreOuterR);
    // rows along each spool do not run into each other
    const rows: m.RowSpec[] = [m.HPC_IGV];
    for (let k = 0; k < m.HPC.stages; k++) rows.push(m.hpcRotor(k), m.hpcStator(k));
    rows.push(m.HPT_NGV, m.HPT_BLADES);
    for (let k = 0; k < m.LPT.stages; k++) rows.push(m.lptNozzle(k), m.lptBlade(k));
    const extent = (s: m.RowSpec) => {
      const g = m.bladeGeometry(s);
      g.computeBoundingBox();
      return g.boundingBox!;
    };
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1];
      const b = rows[i];
      const room = extent(a).min.z - extent(b).max.z;
      expect(room, `rows at ${a.z.toFixed(3)} and ${b.z.toFixed(3)}`).toBeGreaterThan(0.0005);
    }
    // the bypass duct is open all the way, and the core stream too
    for (let z = m.SPLITTER.z; z > m.BYPASS_EXIT.z; z -= 0.05) expect(m.bypassOuterR(z) - m.bypassInnerR(z), `bypass at ${z.toFixed(2)}`).toBeGreaterThan(0.15);
    for (let z = m.SPLITTER.z; z > m.CORE_EXIT.z; z -= 0.02) expect(m.coreOuterR(z) - m.coreInnerR(z), `core at ${z.toFixed(2)}`).toBeGreaterThan(0.025);
    // the core lies inside the bypass duct's inner wall
    for (let z = m.SPLITTER.z - 0.05; z > m.BYPASS_EXIT.z; z -= 0.05) expect(m.bypassInnerR(z) - m.coreOuterR(z), `walls at ${z.toFixed(2)}`).toBeGreaterThan(0.02);
    // the blocker doors reach across the duct when deployed
    const b = m.BLOCKERS;
    const zHinge = b.hingeZ - m.NACELLE.travel;
    const reach = b.hingeR - b.length * Math.sin(b.deployed);
    expect(reach - m.bypassInnerR(zHinge - b.length * Math.cos(b.deployed))).toBeLessThan(0.03);
  });
});
