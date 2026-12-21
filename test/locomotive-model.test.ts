import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { openEdges, signedVolume } from '../src/core/geom';
import * as eng from '../src/engines/locomotive/model/engine';
import * as L from '../src/engines/locomotive/model/layout';
import * as mov from '../src/engines/locomotive/model/moving';
import * as plant from '../src/engines/locomotive/model/plant';
import { figureGeometry } from '../src/engines/shared/figure';
import { BANK_AXIS, CRANK_R, DECK, EXHAUST, FIRE_ANGLE, INTAKE, N_CYL, PIN_PHASE, ROD, ROW, cycleAngleDeg, pinAngle, pistonTravel, COMPRESSION_HEIGHT, BANK } from '../src/engines/locomotive/params';
import { DEG } from '../src/core/mathx';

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
    console.log(`${name.padEnd(18)} ${String(tris).padStart(6)} tris ${ms.toFixed(0).padStart(5)} ms ${(vol * 1e3).toFixed(2).padStart(9)} L  x[${f(b.min.x)},${f(b.max.x)}] y[${f(b.min.y)},${f(b.max.y)}] z[${f(b.min.z)},${f(b.max.z)}]`);
  }
  return g;
}

describe('locomotive model geometry', () => {
  it('builds the frame and the fixed parts', () => {
    check('frame', eng.frameGeometry);
    check('bulkheads', eng.bulkheadGeometry);
    check('main bearings', eng.mainBearingGeometry);
    check('pan', eng.panGeometry);
    check('gear case', eng.gearCaseGeometry);
    check('front cover', eng.frontCoverGeometry);
    check('liner', eng.linerGeometry, true);
    check('jacket', eng.jacketGeometry, true);
    check('coolant', eng.jacketCoolantGeometry, true);
    check('head', eng.headGeometry);
    check('studs', eng.studsGeometry);
    check('cover walls', () => eng.coverGeometry().walls);
    check('cover lid', () => eng.coverGeometry().lid);
    check('guides', eng.valveGuideGeometry);
    check('rocker shaft', eng.rockerShaftGeometry);
    check('injector', eng.injectorGeometry, true);
    check('pump', eng.pumpGeometry, true);
    check('fuel pipe', eng.fuelPipeGeometry);
    check('fuel header', eng.fuelHeaderGeometry);
    check('water in', () => eng.waterRailGeometry().inlet);
    check('water out', () => eng.waterRailGeometry().outlet);
    check('air manifold', eng.airManifoldGeometry);
    check('exhaust manifold', eng.exhaustManifoldGeometry);
    const t = eng.turboCasingGeometry();
    check('turbine casing', () => t.turbine);
    check('nozzles', () => t.nozzles);
    check('bearing housing', () => t.bearing, true);
    check('compressor', () => t.compressor);
    check('filter', () => t.filter, true);
    check('stack', () => eng.stackGeometry().pipe);
    check('silencer', () => eng.stackGeometry().silencer, true);
    const ic = eng.intercoolerGeometry();
    check('intercooler', () => ic.casing);
    check('core', () => ic.core);
    check('governor', () => eng.governorGeometry().body);
    check('links', () => eng.governorGeometry().links);
    check('water pump', eng.waterPumpGeometry, true);
    check('oil pump', eng.oilPumpGeometry);
    check('oil suction', () => eng.oilSuctionGeometry().pipe);
    check('oil gallery', eng.oilGalleryGeometry);
  });

  it('builds the moving parts', () => {
    check('crankshaft', mov.crankshaftGeometry);
    check('damper', mov.damperGeometry, true);
    check('flywheel', () => mov.flywheelGeometry().disc, true);
    check('ring gear', () => mov.flywheelGeometry().ring);
    check('rod', mov.rodGeometry);
    check('piston', mov.pistonGeometry, true);
    check('rings', mov.ringsGeometry);
    check('valve', () => mov.valveGeometry(INTAKE), true);
    check('rocker', mov.rockerGeometry);
    check('push rod', mov.pushRodGeometry, true);
    check('lifter', mov.lifterGeometry);
    check('camshaft A', () => mov.camshaftGeometry(0));
    check('camshaft B', () => mov.camshaftGeometry(1));
    check('cam gear', () => mov.timingGearGeometry('cam'));
    check('idler', () => mov.timingGearGeometry('idler'));
    check('rack shaft', () => mov.rackShaftGeometry(0));
    const r = mov.turboRotorGeometry();
    check('turbine wheel', () => r.turbine);
    check('impeller', () => r.impeller);
    const a = mov.alternatorRotorGeometry();
    check('rotor', () => a.rotor, true);
    check('poles', () => a.poles);
    check('fan', () => mov.fanGeometry(0.4));
    expect(mov.PUSHROD_LENGTH).toBeGreaterThan(0.5);
  });

  it('builds the plant', () => {
    check('skid', plant.skidGeometry);
    const alt = plant.alternatorGeometry();
    check('alternator', () => alt.shell, true);
    check('windings', () => alt.windings, true);
    check('exciter', () => alt.exciter, true);
    check('starters', plant.starterGeometry);
    check('battery', () => plant.batteryGeometry().case);
    const lb = plant.loadBankGeometry();
    check('load bank', () => lb.cabinet);
    check('grids', () => lb.grids);
    const rad = plant.radiatorGeometry();
    check('radiator', () => rad.core);
    check('shrouds', () => rad.shrouds);
    const w = plant.waterPipeGeometry();
    check('hot pipes', () => w.hot);
    check('cold pipes', () => w.cold);
    check('oil cooler', plant.oilCoolerGeometry, true);
    check('oil filter', plant.oilFilterGeometry, true);
    check('oil pipes', plant.oilPipeGeometry);
    check('tank', () => plant.tankGeometry().shell);
    check('fuel lines', plant.fuelLineGeometry);
    check('figure', () => figureGeometry().body);
  });

  it('puts each piston at the top of its bore when its cylinder fires', () => {
    for (let i = 0; i < N_CYL; i++) {
      const th = FIRE_ANGLE[i] * DEG;
      expect(Math.cos((cycleAngleDeg(th, i) * DEG) / 2)).toBeCloseTo(Math.sign(Math.cos((cycleAngleDeg(th, i) * DEG) / 2)), 6);
      // the crank pin points up this cylinder's bank
      const a = pinAngle(ROW[i], th);
      expect(Math.cos(a - BANK_AXIS[BANK[i]])).toBeCloseTo(1, 6);
      expect(pistonTravel(0)).toBeCloseTo(0, 9);
    }
    expect(PIN_PHASE.length).toBe(6);
    expect(DECK).toBeCloseTo(CRANK_R + ROD + COMPRESSION_HEIGHT, 9);
    // each cam lobe is under its follower half-way through the valve's opening
    for (const spec of [INTAKE, EXHAUST, L.PUMP_CAM]) {
      const i = 7;
      const th = (FIRE_ANGLE[i] + L.lobePeak(spec)) * DEG;
      const dir = L.lobeAngle(i, spec) + L.camAngle(th);
      expect(Math.cos(dir - BANK_AXIS[BANK[i]])).toBeCloseTo(1, 6);
    }
    // the gears reach from the crankshaft to the camshafts
    const reach = L.GEARS.crank.r + 2 * L.GEARS.idler.r + L.GEARS.cam.r;
    expect(reach).toBeCloseTo(Math.hypot(L.CAM_AT[0].x, L.CAM_AT[0].y), 6);
  });
});
