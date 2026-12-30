import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { signedVolume } from '../src/core/geom';
import * as acc from '../src/engines/flat-four/model/accessories';
import * as crank from '../src/engines/flat-four/model/crank';
import * as cc from '../src/engines/flat-four/model/crankcase';
import * as cyl from '../src/engines/flat-four/model/cylinder';
import * as ex from '../src/engines/flat-four/model/exhaust';
import * as ind from '../src/engines/flat-four/model/induction';
import * as prop from '../src/engines/flat-four/model/propeller';
import * as stand from '../src/engines/flat-four/model/stand';
import { EXHAUST, INTAKE } from '../src/engines/flat-four/params';

const verbose = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.MODEL_VERBOSE;

function check(name: string, g: THREE.BufferGeometry, closed = true): void {
  g.computeBoundingBox();
  const b = g.boundingBox!;
  const pos = g.attributes.position;
  expect(pos.count, name).toBeGreaterThan(3);
  for (const v of [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z]) expect(Number.isFinite(v), `${name} bounds`).toBe(true);
  const vol = signedVolume(g);
  if (closed) expect(vol, `${name} must be a closed solid facing outward`).toBeGreaterThan(0);
  if (verbose) {
    const tris = (g.index ? g.index.count : pos.count) / 3;
    const f = (n: number) => n.toFixed(3).padStart(7);
    console.log(`${name.padEnd(22)} ${String(tris).padStart(6)} tris  ${(vol * 1e6).toFixed(1).padStart(9)} cm3  x[${f(b.min.x)},${f(b.max.x)}] y[${f(b.min.y)},${f(b.max.y)}] z[${f(b.min.z)},${f(b.max.z)}]`);
  }
}

describe('flat-four model geometry', () => {
  it('builds the cylinder assembly', () => {
    check('barrel', cyl.barrelGeometry());
    check('head', cyl.headGeometry());
    check('rockerCover', cyl.rockerCoverGeometry());
    check('piston', cyl.pistonGeometry());
    check('rings', cyl.ringsGeometry());
    check('pistonPin', cyl.pistonPinGeometry());
    check('intakeValve', cyl.valveGeometry(INTAKE, cyl.CYL.stemRadius));
    check('exhaustValve', cyl.valveGeometry(EXHAUST, cyl.CYL.stemRadius));
    check('guide', cyl.valveGuideGeometry(INTAKE.z, cyl.CYL.stemRadius));
    check('seat', cyl.valveSeatGeometry(INTAKE));
    check('spring', cyl.valveSpringGeometry());
    check('retainer', cyl.retainerGeometry(cyl.CYL.stemRadius));
    check('rocker', cyl.rockerGeometry());
    check('rockerShaft', cyl.rockerShaftGeometry());
    const plug = cyl.sparkPlugGeometry(1);
    for (const [k, g] of Object.entries(plug)) if (g instanceof THREE.BufferGeometry) check(`plug.${k}`, g);
    check('shroudTube', cyl.shroudTubeGeometry(new THREE.Vector3(0.13, 0.1, 0), new THREE.Vector3(0.33, 0.09, 0)));
    check('gas', cyl.gasGeometry());
  }, 60000);

  it('builds the crankcase, sump and housings', () => {
    check('crankcase', cc.crankcaseGeometry());
    check('sump', cc.sumpGeometry());
    check('oil', cc.oilGeometry());
    check('plenum', cc.plenumGeometry());
    check('accessoryCase', cc.accessoryCaseGeometry());
  }, 60000);

  it('builds the rotating parts', () => {
    check('crankshaft', crank.crankshaftGeometry());
    check('rod', crank.rodGeometry());
    check('camshaft', crank.camshaftGeometry());
    check('tappet', crank.tappetGeometry());
    check('pushRod', crank.pushRodGeometry(0.25));
    for (const g of crank.GEARS) check(`gear.${g.id}`, crank.gearGeometry(g));
    check('ringGear', crank.ringGearGeometry());
  }, 60000);

  it('has every two gears mesh as driver and driven, or stand clear of one another', () => {
    const G = crank.GEARS;
    // the tips of the teeth stand 0.9 modules outside the pitch circle, see gear()
    const tip = (g: crank.GearSpec) => g.radius * (1 + 1.8 / g.teeth);
    for (const [i, a] of G.entries()) {
      for (const b of G.slice(i + 1)) {
        const apart = Math.hypot(a.x - b.x, a.y - b.y);
        const pair = `${a.id} and ${b.id}`;
        if (a.drivenBy === b.id || b.drivenBy === a.id) expect(Math.abs(apart - a.radius - b.radius), `${pair} mesh`).toBeLessThan(0.0001);
        else expect(apart - tip(a) - tip(b), `${pair} stand clear`).toBeGreaterThan(0.002);
      }
    }
  });

  it('builds induction and exhaust', () => {
    check('carbBody', ind.carbBodyGeometry());
    check('floatBowl', ind.floatBowlGeometry());
    check('bowlFuel', ind.bowlFuelGeometry());
    check('float', ind.floatGeometry());
    check('nozzle', ind.nozzleGeometry());
    check('throttlePlate', ind.throttlePlateGeometry());
    check('leverArm', ind.leverArmGeometry());
    check('airBox', ind.airBoxGeometry());
    const filter = ind.airFilterGeometry();
    check('filterFrame', filter.frame);
    check('filterElement', filter.element);
    check('airDoor', ind.airDoorGeometry(0.05));
    check('riser', ind.riserGeometry());
    for (let i = 0; i < 4; i++) {
      check(`intakePipe${i + 1}`, ind.intakePipeGeometry(i));
      check(`stack${i + 1}`, ex.stackGeometry(i));
      check(`egtProbe${i + 1}`, ex.egtProbeGeometry(i));
    }
    check('muffler', ex.mufflerGeometry());
    check('tailpipe', ex.tailpipeGeometry());
    check('heatShroud', ex.heatShroudGeometry());
    check('hotAirDuct', ex.hotAirDuctGeometry());
  }, 60000);

  it('builds accessories, propeller and stand', () => {
    const mag = acc.magnetoGeometry();
    check('magBody', mag.body);
    check('magCap', mag.cap);
    const filter = acc.oilFilterGeometry();
    check('oilFilterCan', filter.can);
    check('oilFilterBase', filter.base);
    check('fuelPump', acc.fuelPumpGeometry(), false);
    check('starter', acc.starterGeometry());
    check('pinion', acc.pinionGeometry());
    const alt = acc.alternatorGeometry();
    check('altBody', alt.body);
    check('altPulley', alt.pulley);
    check('belt', acc.beltGeometry(), false);
    check('governor', acc.governorGeometry());
    const cooler = acc.oilCoolerGeometry();
    check('coolerCore', cooler.core);
    check('coolerTanks', cooler.tanks);
    for (const p of acc.coolerHosePaths()) check('hose', acc.hoseGeometry(p));
    const filler = acc.oilFillerGeometry();
    check('fillerTube', filler.tube);
    check('fillerCap', filler.cap);

    check('blade', prop.bladeGeometry());
    check('hub', prop.hubGeometry());
    check('spinner', prop.spinnerGeometry());

    check('firewall', stand.firewallGeometry());
    const mount = stand.engineMountGeometry();
    check('mountTubes', mount.tubes);
    check('mountBushes', mount.bushes);
    check('standFrame', stand.standFrameGeometry());
    const tank = stand.tankGeometry();
    check('tankShell', tank.shell);
    check('tankCap', tank.cap);
    check('tankFuel', stand.tankFuelGeometry());
    const valve = stand.fuelValveGeometry();
    check('valveBody', valve.body);
    check('valveHandle', valve.handle);
    const strainer = stand.strainerGeometry();
    check('strainerHead', strainer.head);
    check('strainerBowl', strainer.bowl);
    check('boostPump', stand.boostPumpGeometry());
    const primer = stand.primerGeometry();
    check('primerBody', primer.body);
    check('primerKnob', primer.knob);
    for (const [k, p] of Object.entries(stand.fuelPaths())) check(`line.${k}`, stand.lineGeometry(p));
    for (const c of stand.PRIMED_CYLINDERS) check(`primerLine${c + 1}`, stand.lineGeometry(stand.primerLinePath(c), 0.0028));
    const batt = stand.batteryGeometry();
    check('battery', batt.case);
    check('batteryPosts', batt.posts);
    check('contactor', stand.contactorGeometry());
    for (const p of stand.starterCablePaths()) check('cable', stand.cableGeometry(p));
  }, 60000);
});
