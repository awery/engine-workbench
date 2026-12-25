import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { openEdges, signedVolume } from '../src/core/geom';
import * as anc from '../src/engines/v8/model/ancillaries';
import * as blk from '../src/engines/v8/model/block';
import * as exh from '../src/engines/v8/model/exhaust';
import * as ind from '../src/engines/v8/model/induction';
import * as lay from '../src/engines/v8/model/layout';
import * as mov from '../src/engines/v8/model/moving';
import * as std from '../src/engines/v8/model/stand';
import { COMPRESSION_RATIO, DECK, PISTON_AREA, V_CLEAR, V_DISP } from '../src/engines/v8/params';
import { dynoCradleGeometry, dynoHousingGeometry } from '../src/engines/shared/dynamometer';

vi.setConfig({ testTimeout: 120_000 });
const verbose = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.MODEL_VERBOSE;

function check(name: string, make: () => THREE.BufferGeometry, watertight = false): THREE.BufferGeometry {
  const t0 = performance.now();
  const g = make();
  const ms = performance.now() - t0;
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
    console.log(`${name.padEnd(18)} ${String(tris).padStart(6)} tris ${ms.toFixed(0).padStart(5)} ms ${(vol * 1e6).toFixed(1).padStart(9)} cm3  x[${f(b.min.x)},${f(b.max.x)}] y[${f(b.min.y)},${f(b.max.y)}] z[${f(b.min.z)},${f(b.max.z)}]`);
  }
  return g;
}

describe('V8 model geometry', () => {
  it('gives the chamber the volume the compression ratio asks for', () => {
    const cap = lay.chamberGeometry(lay.RB, DECK);
    const v = signedVolume(cap);
    expect(v).toBeGreaterThan(0.985 * V_CLEAR);
    expect(v).toBeLessThan(1.005 * V_CLEAR);
    expect((V_DISP + v) / v).toBeCloseTo(COMPRESSION_RATIO, 0);
    expect(openEdges(cap)).toBe(0);
    // the valves fit inside the wedge, and the plug's electrodes are in the gas
    expect(lay.QUENCH_Y).toBeGreaterThan(lay.VALVE_Y + 0.0266);
    expect(lay.PLUG.tip.x).toBeLessThan(lay.roofX(lay.PLUG.tip.y) - 0.002);
    expect(lay.PLUG.tip.x).toBeGreaterThan(lay.D0);
    if (verbose) console.log('quench line', lay.QUENCH_Y.toFixed(4), 'chamber cm3', (v * 1e6).toFixed(1), 'piston area', PISTON_AREA.toFixed(5), 'push rod', lay.PUSHROD_LENGTH.toFixed(4), 'lifter angle', ((lay.LIFTER_ANGLE * 180) / Math.PI).toFixed(2));
  });

  it('builds the castings', () => {
    check('block', blk.blockGeometry);
    check('pan', blk.panGeometry);
    check('head', blk.headGeometry);
    check('valve cover', blk.valveCoverGeometry);
    check('front cover', blk.frontCoverGeometry);
    check('valley cover', blk.valleyCoverGeometry, true);
    check('gasket', blk.headGasketGeometry, true);
    check('coils', () => blk.coilsGeometry().bodies);
    check('plug', () => blk.sparkPlugGeometry().shell);
    check('oil pump', () => blk.oilPumpGeometry().body);
    check('pickup', () => blk.oilPumpGeometry().pickup);
  });

  it('builds the moving parts', () => {
    check('crankshaft', mov.crankshaftGeometry);
    check('rod', mov.rodGeometry);
    check('piston', mov.pistonGeometry);
    check('rings', mov.ringsGeometry);
    check('camshaft', mov.camshaftGeometry);
    check('lifter', mov.lifterGeometry);
    check('push rod', mov.pushRodGeometry, true);
    check('rocker', mov.rockerGeometry);
    check('valve', () => mov.valveGeometry({ open: 0, close: 1, lift: 0.01, dia: 0.05, z: 0 }), true);
    check('guides', mov.valveGuidesGeometry);
    check('seats', mov.valveSeatsGeometry);
    check('damper', mov.damperGeometry, true);
    check('flywheel', mov.flywheelGeometry);
    check('cam sprocket', mov.camSprocketGeometry);
    check('chain link', mov.chainLinkGeometry);
  });

  it('builds the induction and the exhaust', () => {
    check('intake manifold', ind.manifoldGeometry);
    check('throttle body', ind.throttleBodyGeometry);
    check('duct', () => ind.ductGeometry().duct, true);
    check('air box', () => ind.airBoxGeometry().shell);
    check('fuel rails', ind.fuelRailGeometry);
    check('injector', () => ind.injectorGeometry(0));
    for (const bank of [0, 1]) {
      check(`exhaust manifold ${bank}`, () => exh.manifoldGeometry(bank));
      const p = exh.pipeGeometry(bank);
      check(`pipe ${bank}`, () => p.pipe);
      check(`converter ${bank}`, () => p.converter, true);
      check(`silencer ${bank}`, () => p.silencer, true);
      check(`sensor ${bank}`, () => exh.lambdaSensorGeometry(bank));
    }
  });

  it('builds the ancillaries and the test bed', () => {
    check('water pump', () => anc.waterPumpGeometry().body);
    check('thermostat', () => anc.waterPumpGeometry().housing);
    check('radiator', () => anc.radiatorGeometry().core);
    check('tanks', () => anc.radiatorGeometry().tanks);
    check('upper hose', () => anc.hoseGeometry(anc.upperHosePath()), true);
    check('lower hose', () => anc.hoseGeometry(anc.lowerHosePath()), true);
    check('fan shroud', () => anc.fanGeometry().shroud);
    check('fan rotor', () => anc.fanGeometry().rotor);
    check('bottle', () => anc.bottleGeometry().shell);
    check('alternator', () => anc.alternatorGeometry().body);
    check('belt', anc.beltGeometry, true);
    check('starter', anc.starterGeometry);
    check('pinion', anc.pinionGeometry);
    check('oil filter', () => anc.oilFilterGeometry().can, true);
    check('bed', std.bedGeometry);
    check('mounts', () => std.mountGeometry().struts);
    check('dyno housing', () => dynoHousingGeometry(std.DYNO).housing);
    check('dyno coils', () => dynoHousingGeometry(std.DYNO).coils);
    check('dyno cradle', () => dynoCradleGeometry(std.DYNO, std.BED));
    check('dyno rotor', std.dynoRotorGeometry);
    check('drive shaft', () => std.driveShaftGeometry().shaft);
    check('guard', std.shaftGuardGeometry);
    check('tank', () => std.tankGeometry().shell);
    check('fuel line', std.fuelLineGeometry, true);
    check('battery', () => std.batteryGeometry().case);
    check('ecu', () => std.ecuGeometry().box);
    check('loom', std.loomGeometry, true);
  });

  it('runs the chain in a closed loop round both sprockets', () => {
    const p = { x: 0, y: 0, a: 0 };
    const q = { x: 0, y: 0, a: 0 };
    const n = 400;
    for (let i = 0; i < n; i++) {
      mov.chainPoint((i / n) * mov.CHAIN.length, p);
      mov.chainPoint(((i + 1) / n) * mov.CHAIN.length, q);
      const step = Math.hypot(q.x - p.x, q.y - p.y);
      expect(step).toBeLessThan((1.02 * mov.CHAIN.length) / n);
      expect(step).toBeGreaterThan((0.98 * mov.CHAIN.length) / n);
      // the direction given is the direction of travel
      const along = (q.x - p.x) * Math.cos(p.a) + (q.y - p.y) * Math.sin(p.a);
      expect(along).toBeGreaterThan(0.95 * step);
    }
  });
});
