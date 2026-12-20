import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { openEdges, signedVolume } from '../src/core/geom';
import * as m from '../src/engines/turbojet/model';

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
    console.log(`${name.padEnd(22)} ${String(tris).padStart(6)} tris  ${(vol * 1e6).toFixed(1).padStart(9)} cm3  x[${f(b.min.x)},${f(b.max.x)}] y[${f(b.min.y)},${f(b.max.y)}] z[${f(b.min.z)},${f(b.max.z)}]`);
  }
}

function checkAll(prefix: string, o: Record<string, THREE.BufferGeometry>): void {
  for (const [k, g] of Object.entries(o)) check(`${prefix}.${k}`, g);
}

describe('turbojet model geometry', () => {
  it('makes blades that are closed and face outward everywhere', () => {
    // an uncambered blade is all but convex (the twist bends its sides a little), so every face must look away from its middle
    for (const spec of [m.rotorRow(0), m.statorRow(3), m.NGV, m.TURBINE_BLADES, m.FRONT_STRUTS]) {
      const g = m.bladeGeometry({ ...spec, camber: 0 }).toNonIndexed();
      expect(openEdges(g)).toBe(0);
      const pos = g.attributes.position;
      const c = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) c.add(new THREE.Vector3().fromBufferAttribute(pos, i));
      c.multiplyScalar(1 / pos.count);
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const d = new THREE.Vector3();
      for (let i = 0; i < pos.count; i += 3) {
        a.fromBufferAttribute(pos, i);
        b.fromBufferAttribute(pos, i + 1);
        d.fromBufferAttribute(pos, i + 2);
        const mid = a.clone().add(b).add(d).multiplyScalar(1 / 3).sub(c);
        const n = b.clone().sub(a).cross(d.clone().sub(a));
        if (n.length() < 1e-12) continue;
        expect(n.normalize().dot(mid.normalize()), `triangle ${i / 3}`).toBeGreaterThan(-0.2);
      }
    }
    check('rotor blade', m.bladeGeometry(m.rotorRow(2)), true);
    check('turbine blade', m.bladeGeometry(m.TURBINE_BLADES), true);
  });

  it('builds the blading', () => {
    for (let k = 0; k < m.COMP.stages; k++) {
      check(`rotor row ${k + 1}`, m.bladeRow(m.rotorRow(k)));
      check(`stator row ${k + 1}`, m.bladeRow(m.statorRow(k)));
    }
    check('igv', m.bladeRow(m.IGV));
    check('ngv', m.bladeRow(m.NGV));
    check('turbine blades', m.bladeRow(m.TURBINE_BLADES));
    check('front struts', m.bladeRow(m.FRONT_STRUTS));
    check('diffuser struts', m.bladeRow(m.DIFFUSER_STRUTS));
    check('exhaust struts', m.bladeRow(m.EXHAUST_STRUTS));
  });

  it('builds the rotor', () => {
    check('drum', m.drumGeometry());
    check('shaft', m.shaftGeometry(), true);
    check('turbine disc', m.turbineDiscGeometry(), true);
    check('bevel gear', m.bevelGearGeometry(), true);
    checkAll('front bearing', m.bearingGeometry(m.BEARING_SPECS.front));
    checkAll('rear bearing', m.bearingGeometry(m.BEARING_SPECS.rear));
    check('drive shaft', m.driveShaftGeometry());
  });

  it('builds the casings', () => {
    check('intake', m.intakeGeometry(), true);
    check('nose', m.noseGeometry(), true);
    check('compressor casing', m.compressorCasingGeometry(), true);
    check('main casing', m.mainCasingGeometry(), true);
    check('inner casing', m.innerCasingGeometry());
    check('exhaust casing', m.exhaustCasingGeometry(), true);
    check('exhaust cone', m.exhaustConeGeometry(), true);
    checkAll('egt', m.egtProbesGeometry());
  });

  it('builds the combustion chamber', () => {
    check('flame tube', m.flameTubeGeometry()); // cut with CSG, which leaves T-junctions
    checkAll('burners', m.burnersGeometry());
    check('manifold', m.manifoldGeometry());
    checkAll('igniters', m.igniterGeometry());
    check('ignition unit', m.ignitionUnitGeometry());
  }, 60000);

  it('builds the accessories and the stand', () => {
    check('gearbox', m.gearboxGeometry());
    checkAll('starter', m.starterGeometry());
    check('fuel pump', m.fuelPumpGeometry());
    check('fcu', m.fcuGeometry());
    check('fcu lever', m.fcuLeverGeometry());
    checkAll('hp cock', m.hpCockGeometry());
    check('oil pump', m.oilPumpGeometry());
    check('tacho', m.tachoGeometry());
    checkAll('oil tank', m.oilTankGeometry());
    check('oil cooler', m.oilCoolerGeometry());
    checkAll('bleed valve', m.bleedValveGeometry());
    for (const [k, p] of Object.entries(m.fuelPaths())) check(`fuel pipe ${k}`, m.pipe(p));
    for (const [k, p] of Object.entries(m.oilPaths())) check(`oil pipe ${k}`, m.pipe(p, 0.004));
    check('trunnions', m.trunnionGeometry());
    checkAll('stand', m.standGeometry());
    checkAll('tank', m.tankGeometry());
    check('tank fuel', m.tankFuelGeometry());
    checkAll('battery', m.batteryGeometry());
    check('starter cable', m.pipe(m.starterCablePath(), 0.008));
  });

  it('builds the gas volume', () => {
    check('gas path', m.gasPathGeometry(), true);
    check('plume', m.plumeGeometry(), true);
  });

  it('keeps the rotor clear of everything that stands still', () => {
    // tip clearance of every compressor row, and the blades stay between hub and casing
    for (let k = 0; k < m.COMP.stages; k++) {
      const r = m.rotorRow(k);
      expect(m.tipR(r.z) - r.rOuter).toBeGreaterThan(0.001);
      expect(r.rInner).toBeLessThan(m.hubR(r.z));
      const s = m.statorRow(k);
      expect(s.rInner - m.hubR(s.z)).toBeGreaterThan(0.001);
      expect(s.rOuter).toBeGreaterThan(m.tipR(s.z));
      // rows do not run into each other
      expect(r.z - s.z).toBeGreaterThan((r.chord[0] + s.chord[1]) / 2 - 0.008);
    }
    expect(m.outerWallR(m.TURBINE.rotorZ) - m.TURBINE_BLADES.rOuter).toBeGreaterThan(0.001);
    // the flame tube sits between the casing walls
    for (const z of [-0.02, -0.15, -0.3, -0.35, -0.38]) {
      expect(m.outerWallR(z)).toBeGreaterThan(m.LINER.rOuter - (z < -0.3 ? 0.03 : 0) + 0.003);
      expect(m.innerWallR(z)).toBeLessThan(m.LINER.rInner + (z < -0.3 ? 0.035 : 0) - 0.003);
    }
  });
});
