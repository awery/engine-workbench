import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { openEdges, signedVolume } from '../src/core/geom';
import * as acc from '../src/engines/radial/model/accessories';
import * as cc from '../src/engines/radial/model/crankcase';
import * as cyl from '../src/engines/radial/model/cylinder';
import * as ex from '../src/engines/radial/model/exhaust';
import * as lay from '../src/engines/radial/model/layout';
import * as mov from '../src/engines/radial/model/moving';
import * as prop from '../src/engines/radial/model/propeller';
import * as rear from '../src/engines/radial/model/rear';
import * as stand from '../src/engines/radial/model/stand';
import { CYL_ANGLE, DECK, EXHAUST, INTAKE, N_CYL, PROP_RADIUS, V_CLEAR, camRingAngle, cycleAngleDeg, valveLift } from '../src/engines/radial/params';
import { chordFraction } from '../src/engines/shared/propeller';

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

describe('radial model geometry', () => {
  it('gives the dome the clearance volume', () => {
    const v = (Math.PI * lay.DOME.h * (3 * lay.RB * lay.RB + lay.DOME.h * lay.DOME.h)) / 6;
    expect(v / V_CLEAR).toBeCloseTo(1, 4);
  });

  it('turns the cam ring so that its lobes lift each tappet as its valve opens', () => {
    for (let deg = 0; deg < 720; deg += 7) {
      const th = (deg * Math.PI) / 180;
      const ring = camRingAngle(th);
      for (let k = 0; k < N_CYL; k++) {
        const ca = cycleAngleDeg(th, k);
        for (const [kind, v] of [
          ['intake', INTAKE],
          ['exhaust', EXHAUST],
        ] as const) {
          // the tappet stands at the cylinder's angle plus its own offset; the ring has turned under it
          const psi = CYL_ANGLE[k] + lay.TAPPET_ANGLE[kind] - ring;
          const lift = (mov.camRadius(v, kind, psi) - lay.CAM.baseR) * lay.CAM.ratio;
          expect(lift, `cylinder ${k + 1} ${kind} at ${deg} deg`).toBeCloseTo(valveLift(v, ca), 5);
        }
      }
    }
  });

  it('builds the crankcase', () => {
    check('main case', cc.mainCaseGeometry);
    check('case bolts', cc.caseBoltsGeometry);
    check('nose', cc.noseGeometry);
    check('cam gear stud', cc.camGearStudGeometry);
  });

  it('builds a cylinder', () => {
    check('barrel', cyl.barrelGeometry);
    check('flange nuts', cyl.flangeNutsGeometry);
    check('head', cyl.headGeometry);
    check('rocker covers', cyl.rockerCoversGeometry);
    check('rocker shafts', cyl.rockerShaftsGeometry);
    check('port flanges', cyl.portFlangesGeometry);
    for (const v of [INTAKE, EXHAUST]) {
      check('valve', () => cyl.valveGeometry(v));
      const sg = cyl.seatAndGuide(v);
      check('seat', () => sg.seat);
      check('guide', () => sg.guide);
    }
    check('spring', cyl.valveSpringGeometry);
    check('retainer', cyl.retainerGeometry);
    for (const k of ['intake', 'exhaust'] as const) {
      check(`rocker ${k}`, () => cyl.rockerGeometry(k));
      check(`push rod ${k}`, () => cyl.pushRodGeometry(k));
      check(`rod tube ${k}`, () => cyl.pushRodTubeGeometry(k));
    }
    check('tappet', cyl.tappetGeometry);
    const plug = cyl.sparkPlugGeometry();
    check('plug shell', () => plug.shell);
    check('plug insulator', () => plug.insulator);
    check('dome gas', () => cyl.domeGasGeometry(0.0004, DECK + 0.0004));
  });

  it('builds the moving parts', () => {
    check('crankshaft', mov.crankshaftGeometry);
    check('main bearings', mov.mainBearingsGeometry);
    check('master rod', mov.masterRodGeometry);
    check('knuckle pins', mov.knucklePinsGeometry);
    check('link rod', mov.linkRodGeometry);
    check('piston', mov.pistonGeometry);
    check('rings', mov.pistonRingsGeometry);
    check('piston pin', mov.pistonPinGeometry);
    check('swept gas', () => mov.sweptGasGeometry(lay.RB - 0.0007));
    check('cam ring', mov.camRingGeometry);
    check('crank gear', mov.crankGearGeometry);
    check('reduction gear', mov.reductionGearGeometry);
  });

  it('builds the supercharger and accessory sections', () => {
    check('blower case', rear.blowerCaseGeometry);
    check('impeller', rear.impellerGeometry);
    check('impeller pinion', rear.impellerPinionGeometry);
    check('crank drive gear', rear.crankDriveGearGeometry);
    check('intermediate gear', rear.intermediateGearGeometry);
    check('stud', rear.studGeometry);
    check('accessory case', rear.accessoryCaseGeometry);
    check('intake pipes', rear.intakePipesGeometry);
    const carb = rear.carburettorGeometry();
    check('carb body', () => carb.body);
    check('carb flanges', () => carb.flanges);
    check('throttle', rear.throttleGeometry);
    check('bowl fuel', rear.bowlFuelGeometry);
    check('air box', rear.airBoxGeometry);
    check('heat flap', rear.heatFlapGeometry);
  });

  it('builds the accessories and the ignition harness', () => {
    for (const s of ['L', 'R'] as const) {
      const m = acc.magnetoGeometry(s);
      check(`magneto ${s}`, () => m.body);
      check(`magneto cap ${s}`, () => m.cap);
    }
    check('starter', acc.starterGeometry);
    check('starter jaw', acc.starterJawGeometry);
    check('crank jaw', acc.crankJawGeometry);
    check('generator', acc.generatorGeometry);
    check('fuel pump', acc.fuelPumpGeometry);
    check('oil pump', acc.oilPumpGeometry);
    check('harness ring', acc.harnessRingGeometry);
    check('leads', acc.leadsGeometry);
    check('magneto leads', acc.magnetoLeadsGeometry);
  });

  it('gives the propeller blade the standard outline', () => {
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    for (const x of [0.3, 0.45, 0.6, 0.75, 0.9, 0.97]) {
      // the section at this station: the points that lie at the start of a piece of blade
      const pos = prop.bladeGeometry(x, x + 0.01, 1).attributes.position;
      const ring = Array.from({ length: pos.count }, (_, i) => i).filter((i) => Math.abs(pos.getY(i) - x * PROP_RADIUS) < 1e-6);
      let chord = 0;
      for (const i of ring) for (const j of ring) chord = Math.max(chord, a.fromBufferAttribute(pos, i).distanceTo(b.fromBufferAttribute(pos, j)));
      expect(chord / PROP_RADIUS, `at ${x} of the radius`).toBeCloseTo(chordFraction(x), 2);
    }
  });

  it('builds the exhaust, the propeller and the stand', () => {
    check('collector', ex.collectorGeometry);
    check('tail pipe', ex.tailpipeGeometry);
    check('muff', ex.muffGeometry);
    check('blade', () => prop.bladeGeometry());
    check('hub', prop.hubGeometry);
    check('counterweight', prop.counterweightGeometry);
    check('firewall', stand.firewallGeometry);
    const m = stand.mountGeometry();
    check('mount ring', () => m.ring);
    check('mount bushes', () => m.bushes);
    check('stand frame', stand.standFrameGeometry);
    const tank = stand.tankGeometry();
    check('tank', () => tank.shell);
    check('oil tank', () => stand.oilTankGeometry().shell);
    check('wobble pump', () => stand.wobblePumpGeometry().body);
    check('wobble handle', () => stand.wobblePumpGeometry().handle);
    check('primer nozzle', stand.primerNozzleGeometry);
    check('battery', () => stand.batteryGeometry().case);
    check('booster coil', stand.boosterCoilGeometry);
    for (const [name, path] of Object.entries(stand.fuelPaths())) check(name, () => stand.lineGeometry(path));
    for (const [name, path] of Object.entries(stand.oilPaths())) check(`oil ${name}`, () => stand.lineGeometry(path));
    for (const [name, path] of Object.entries(stand.cablePaths())) check(`cable ${name}`, () => stand.cableGeometry(path));
  });
});
