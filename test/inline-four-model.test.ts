import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { openEdges, signedVolume } from '../src/core/geom';
import * as anc from '../src/engines/inline-four/model/ancillaries';
import * as blk from '../src/engines/inline-four/model/block';
import * as ind from '../src/engines/inline-four/model/induction';
import * as lay from '../src/engines/inline-four/model/layout';
import * as mov from '../src/engines/inline-four/model/moving';
import * as std from '../src/engines/inline-four/model/stand';
import * as tur from '../src/engines/inline-four/model/turbo';
import { CAM_X, CAM_Y, COMPRESSION_RATIO, DECK, EXHAUST, INTAKE, PHASER_RANGE, V_CLEAR, V_DISP, valveLift } from '../src/engines/inline-four/params';
import { dynoCradleGeometry, dynoHousingGeometry, loadCellGeometry } from '../src/engines/shared/dynamometer';
import { pulleyZ } from '../src/engines/shared/solids';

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

describe('inline-four model geometry', () => {
  it('gives the chamber the volume the compression ratio asks for', () => {
    const cap = lay.chamberGeometry(lay.RB, DECK);
    const v = signedVolume(cap);
    expect(v).toBeGreaterThan(0.985 * V_CLEAR);
    expect(v).toBeLessThan(1.01 * V_CLEAR);
    expect((V_DISP + v) / v).toBeCloseTo(COMPRESSION_RATIO, 0);
    expect(openEdges(cap)).toBe(0);
    // the plug's electrodes are in the gas, under the roof
    expect(lay.PLUG.tip.y).toBeLessThan(lay.roofY(0) - 0.002);
    if (verbose) console.log('chamber wall', (lay.CHAMBER_WALL * 1e3).toFixed(2), 'mm; chamber', (v * 1e6).toFixed(1), 'cm3; cams', lay.CAM_AXIS.intake.toArray().map((n) => n.toFixed(4)), lay.CAM_AXIS.exhaust.toArray().map((n) => n.toFixed(4)), 'chain links', mov.CHAIN.links);
  });

  it('keeps the valves clear of the piston, even with the intake camshaft fully advanced', () => {
    // the lowest point of each valve's face, at every crank angle near top dead centre
    for (const v of [INTAKE, EXHAUST]) {
      for (const adv of [0, PHASER_RANGE]) {
        for (let ca = 300; ca <= 420; ca += 2) {
          const lift = valveLift(v, ca, v === INTAKE ? adv : 0);
          const d = lay.stemDir(v);
          const n = lay.stemNormal(v);
          const head = lay.valveHead(v);
          // the outer edge of the face is its lowest point
          const edgeY = head.y - lift * d.y + (v.dia / 2) * n.y;
          const travel = ca < 360 ? 360 - ca : ca - 360;
          // piston crown height: DECK at top dead centre
          const s = Math.sin((travel * Math.PI) / 180);
          const crown = DECK - (0.045 * (1 - Math.cos((travel * Math.PI) / 180)) + 0.144 - Math.sqrt(0.144 * 0.144 - 0.045 * 0.045 * s * s));
          expect(edgeY - crown, `${v === INTAKE ? 'intake' : 'exhaust'} at ${ca} deg, advance ${adv}`).toBeGreaterThan(0.0008);
        }
      }
    }
  });

  it('builds the castings', () => {
    check('block', blk.blockGeometry);
    check('pan', blk.panGeometry);
    check('head', blk.headGeometry);
    check('cam caps', blk.camCapsGeometry);
    check('cam cover', blk.camCoverGeometry);
    check('front cover', blk.frontCoverGeometry);
    check('gasket', blk.headGasketGeometry, true);
    check('coils', () => blk.coilsGeometry().bodies);
    check('plug', () => blk.sparkPlugGeometry().shell);
    check('oil pump', () => blk.oilPumpGeometry().body);
    check('pickup', () => blk.oilPumpGeometry().pickup);
    check('jacket coolant', blk.jacketCoolantGeometry);
  });

  it('builds the moving parts', () => {
    check('crankshaft', mov.crankshaftGeometry);
    check('rod', mov.rodGeometry);
    check('piston', mov.pistonGeometry);
    check('rings', mov.ringsGeometry);
    check('intake camshaft', () => mov.camshaftGeometry(INTAKE));
    check('exhaust camshaft', () => mov.camshaftGeometry(EXHAUST));
    check('bucket', mov.bucketGeometry, true);
    check('valve', () => mov.valveGeometry(INTAKE), true);
    check('guides', mov.valveGuidesGeometry);
    check('seats', mov.valveSeatsGeometry);
    check('damper', mov.damperGeometry, true);
    check('flywheel', mov.flywheelGeometry);
    check('clutch cover', mov.clutchCoverGeometry);
    check('clutch disc', mov.clutchDiscGeometry);
    check('release bearing', mov.releaseBearingGeometry, true);
    check('cam sprocket', mov.camSprocketGeometry);
    check('phaser housing', mov.phaserHousingGeometry);
    check('phaser rotor', mov.phaserRotorGeometry);
    check('chain link', mov.chainLinkGeometry);
    check('chain guides', mov.chainGuidesGeometry);
  });

  it('runs the chain in a closed loop round the three sprockets, the way the crankshaft turns', () => {
    const p = { x: 0, y: 0, a: 0 };
    const q = { x: 0, y: 0, a: 0 };
    const n = 400;
    for (let i = 0; i < n; i++) {
      mov.chainPoint((i / n) * mov.CHAIN.length, p);
      mov.chainPoint(((i + 1) / n) * mov.CHAIN.length, q);
      const step = Math.hypot(q.x - p.x, q.y - p.y);
      expect(step).toBeLessThan((1.02 * mov.CHAIN.length) / n);
      expect(step).toBeGreaterThan((0.97 * mov.CHAIN.length) / n);
      const along = (q.x - p.x) * Math.cos(p.a) + (q.y - p.y) * Math.sin(p.a);
      expect(along).toBeGreaterThan(0.95 * step);
    }
    // clockwise from the front: at the bottom of the crank sprocket the chain runs toward -X
    mov.chainPoint(0.001, p);
    expect(Math.cos(p.a)).toBeLessThan(-0.9);
  });

  it('puts the camshafts where the parameters say', () => {
    expect(Math.abs(lay.CAM_AXIS.intake.x - CAM_X.intake)).toBeLessThan(0.001);
    expect(Math.abs(lay.CAM_AXIS.exhaust.x - CAM_X.exhaust)).toBeLessThan(0.001);
    expect(Math.abs(lay.CAM_AXIS.intake.y - CAM_Y)).toBeLessThan(0.001);
    expect(Math.abs(lay.CAM_AXIS.exhaust.y - CAM_Y)).toBeLessThan(0.001);
  });

  it('builds the induction and the fuel system', () => {
    check('intake manifold', ind.manifoldGeometry);
    check('throttle body', ind.throttleBodyGeometry);
    check('throttle plate', ind.throttlePlateGeometry);
    check('air box', () => ind.airBoxGeometry().shell);
    check('air element', () => ind.airBoxGeometry().element);
    check('inlet hose', () => ind.inletHoseGeometry().hose);
    check('air meter', () => ind.inletHoseGeometry().meter);
    check('intercooler', () => ind.intercoolerGeometry().core);
    check('cooler tanks', () => ind.intercoolerGeometry().tanks);
    check('hot pipe', () => ind.chargePipeGeometry(ind.hotPipePath()));
    check('cold pipe', () => ind.chargePipeGeometry(ind.coldPipePath()));
    check('rail', ind.railGeometry);
    check('injector', () => ind.injectorGeometry(0));
    check('hp pump', () => ind.hpPumpGeometry().body);
    check('pump carrier', () => ind.hpPumpGeometry().carrier);
    check('plunger', ind.plungerGeometry);
    check('hp line', ind.hpLineGeometry);
  });

  it('builds the turbocharger and the exhaust', () => {
    check('exhaust manifold', tur.manifoldGeometry);
    check('turbine housing', tur.turbineHousingGeometry);
    check('compressor hsg', tur.compressorHousingGeometry);
    check('bearing housing', tur.bearingHousingGeometry);
    check('turbo rotor', tur.rotorGeometry);
    check('wastegate flap', tur.wastegateFlapGeometry);
    check('wg actuator', () => tur.wastegateActuatorGeometry().can);
    check('wg rod', () => tur.wastegateActuatorGeometry().rod);
    check('wg lever', tur.wastegateLeverGeometry);
    check('diverter', tur.diverterBodyGeometry);
    check('diverter poppet', tur.diverterPoppetGeometry);
    const ex = tur.exhaustGeometry();
    check('down pipe', () => ex.downPipe);
    check('converter', () => ex.converter);
    check('brick', () => ex.brick);
    check('tail pipe', () => ex.pipe);
    check('silencer', () => ex.silencer);
    check('lambda sensor', tur.lambdaSensorGeometry);
  });

  it('builds the cooling system and the ancillaries', () => {
    check('water pump', () => anc.waterPumpGeometry().body);
    check('pump housing', () => anc.waterPumpGeometry().housing);
    check('pulley', () => pulleyZ(0.034, 0.02, 0.008));
    check('radiator', () => anc.radiatorGeometry().core);
    check('radiator tanks', () => anc.radiatorGeometry().tanks);
    check('upper hose', () => anc.hoseGeometry(anc.upperHosePath()));
    check('lower hose', () => anc.hoseGeometry(anc.lowerHosePath()));
    check('fan shroud', () => anc.fanGeometry().shroud);
    check('fan', () => anc.fanGeometry().rotor);
    check('bottle', () => anc.bottleGeometry().shell);
    check('bottle coolant', anc.bottleCoolantGeometry);
    check('alternator', () => anc.alternatorGeometry().body);
    check('alt bracket', () => anc.alternatorGeometry().bracket);
    check('belt', anc.beltGeometry);
    check('starter', anc.starterGeometry);
    check('pinion', anc.pinionGeometry);
    check('oil filter', () => anc.oilFilterGeometry().can);
    check('filter base', () => anc.oilFilterGeometry().base);
  });

  it('builds the test bed', () => {
    check('bed', std.bedGeometry);
    check('mount struts', () => std.mountGeometry().struts);
    check('mount rubbers', () => std.mountGeometry().rubbers);
    check('clutch frame', () => std.clutchFrameGeometry().frame);
    check('quill', () => std.clutchFrameGeometry().quill);
    check('fork', std.forkGeometry);
    check('clutch cable', std.clutchCableGeometry);
    check('dyno housing', () => dynoHousingGeometry(std.DYNO).housing);
    check('dyno coils', () => dynoHousingGeometry(std.DYNO).coils);
    check('torque arm', () => dynoHousingGeometry(std.DYNO).arm);
    check('dyno cradle', () => dynoCradleGeometry(std.DYNO, std.BED));
    check('load link', () => loadCellGeometry(std.DYNO, std.BED).link);
    check('load cell', () => loadCellGeometry(std.DYNO, std.BED).cell);
    check('dyno rotor', std.dynoRotorGeometry);
    check('drive shaft', () => std.driveShaftGeometry().shaft);
    check('couplings', () => std.driveShaftGeometry().couplings);
    check('shaft guard', std.shaftGuardGeometry);
    check('tank', () => std.tankGeometry().shell);
    check('tank pump', () => std.tankGeometry().pump);
    check('tank frame', () => std.tankGeometry().frame);
    check('tank fuel', std.tankFuelGeometry);
    check('fuel line', std.fuelLineGeometry);
    check('battery', () => std.batteryGeometry().case);
    check('battery tray', () => std.batteryGeometry().tray);
    check('ecu', () => std.ecuGeometry().box);
    check('loom', std.loomGeometry);
    for (const [k, path] of Object.entries(std.cablePaths())) for (const p of path) expect(Number.isFinite(p.x + p.y + p.z), k).toBe(true);
    // the engine stands clear of the bed
    expect(blk.PAN.deep).toBeGreaterThan(std.BED.top + 0.05);
  });
});
