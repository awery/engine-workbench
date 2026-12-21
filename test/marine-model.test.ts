import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { openEdges, signedVolume } from '../src/core/geom';
import { DEG } from '../src/core/mathx';
import * as eng from '../src/engines/marine/model/engine';
import * as L from '../src/engines/marine/model/layout';
import * as mov from '../src/engines/marine/model/moving';
import * as plant from '../src/engines/marine/model/plant';
import { CRANK_R, CYL_Z, FIRE_ANGLE, N_CYL, PORT_HEIGHT, ROD, STROKE, V_CLEAR, pistonTravel } from '../src/engines/marine/params';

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
    const f = (n: number) => n.toFixed(2).padStart(6);
    console.log(`${name.padEnd(20)} ${String(tris).padStart(6)} tris ${ms.toFixed(0).padStart(5)} ms ${vol.toFixed(3).padStart(9)} m3  x[${f(b.min.x)},${f(b.max.x)}] y[${f(b.min.y)},${f(b.max.y)}] z[${f(b.min.z)},${f(b.max.z)}]`);
  }
  return g;
}

describe('marine model geometry', () => {
  it('builds the structure', () => {
    check('bedplate', eng.bedplateGeometry);
    check('girders', eng.girderGeometry);
    check('main bearings', eng.mainBearingGeometry);
    check('thrust housing', () => eng.thrustBearingGeometry().housing, true);
    check('thrust pads', () => eng.thrustBearingGeometry().pads);
    check('frame box', eng.frameBoxGeometry);
    check('plates', () => eng.transverseGeometry().plates);
    check('guides', () => eng.transverseGeometry().guides);
    check('chain case', eng.chainCaseGeometry);
    check('cylinder frame', eng.blockGeometry);
    check('stuffing box', eng.stuffingBoxGeometry, true);
    check('liner', eng.linerGeometry);
    check('jacket', eng.jacketGeometry, true);
    check('coolant', eng.jacketCoolantGeometry, true);
    check('cover', eng.coverGeometry);
    check('studs', eng.studsGeometry);
    check('fuel valve', () => eng.fuelValveGeometry(1), true);
    check('fuel valve', () => eng.fuelValveGeometry(-1), true);
    check('start valve', eng.startValveGeometry, true);
    check('valve housing', eng.valveHousingGeometry);
    check('actuator', eng.valveActuatorGeometry);
    check('exhaust branch', () => eng.exhaustBranchGeometry(0));
    check('cam box', eng.camBoxGeometry);
    check('fuel pump', eng.fuelPumpGeometry, true);
    check('exhaust pump', eng.exhaustPumpGeometry, true);
    check('fuel pipes', eng.fuelPipeGeometry);
    check('hydraulic pipe', eng.hydraulicPipeGeometry);
    check('fuel main', eng.fuelMainGeometry);
    check('start air', eng.startAirGeometry);
    check('distributor', eng.distributorGeometry, true);
    check('governor', eng.governorGeometry);
    check('water in', () => eng.waterRailGeometry().inlet);
    check('water out', () => eng.waterRailGeometry().outlet);
  });

  it('builds the moving parts', () => {
    check('crankshaft', mov.crankshaftGeometry);
    const t = mov.thrustShaftGeometry();
    check('thrust shaft', () => t.shaft, true);
    check('chain wheel', () => t.chainWheel);
    check('turning wheel', () => t.turningWheel);
    check('propeller shaft', mov.propellerShaftGeometry, true);
    const p = mov.propellerGeometry();
    check('propeller hub', () => p.hub, true);
    check('propeller blades', () => p.blades, true);
    check('connecting rod', mov.rodGeometry);
    const r = mov.runnerGeometry();
    check('piston', () => r.piston, true);
    check('rings', () => r.rings);
    check('piston rod', () => r.rod, true);
    check('crosshead', () => r.crosshead);
    check('shoes', () => r.shoes);
    check('exhaust valve', mov.exhaustValveGeometry, true);
    const c = mov.camshaftGeometry();
    check('camshaft', () => c.shaft);
    check('fuel cams', () => c.fuelCams);
    check('cam wheel', () => c.wheel);
    check('follower', () => mov.followerGeometry(0.5));
    check('rack shaft', mov.rackShaftGeometry);
    check('chain link', mov.chainLinkGeometry);
    check('blower wheel', mov.blowerWheelGeometry);
    check('turning pinion', mov.turningPinionGeometry);
  });

  it('builds the plant round the engine', () => {
    const s = plant.scavengeReceiverGeometry();
    check('scavenge receiver', () => s.drum);
    check('scavenge ducts', () => s.ducts);
    const e = plant.exhaustReceiverGeometry();
    check('exhaust receiver', () => e.drum);
    check('posts', () => e.posts);
    const t = plant.turboCasingGeometry();
    check('turbine casing', () => t.turbine);
    check('nozzles', () => t.nozzles);
    check('bearing housing', () => t.bearing, true);
    check('compressor', () => t.compressor);
    check('filter', () => t.filter, true);
    check('filter end', () => t.filterEnd, true);
    const r = plant.turboRotorGeometry();
    check('turbo shaft', () => r.shaft);
    check('turbine wheel', () => r.turbine);
    check('impeller', () => r.impeller);
    check('uptake', () => plant.uptakeGeometry().pipe);
    check('silencer', () => plant.uptakeGeometry().silencer, true);
    const c = plant.airCoolerGeometry();
    check('air cooler', () => c.casing);
    check('cooler core', () => c.core);
    check('cooler neck', () => c.neck);
    check('blower motors', plant.blowerMotorGeometry);
    check('tank top', plant.tankTopGeometry);
    check('stern bearing', plant.sternBearingGeometry);
    check('gallery', () => plant.galleryGeometry().deck);
    check('rails', () => plant.galleryGeometry().rails);
    check('air bottles', plant.airBottleGeometry);
    check('compressor', plant.compressorGeometry);
    check('air pipes', plant.airPipeGeometry);
    check('air valve', () => plant.airValveGeometry().body);
    check('hand wheel', () => plant.airValveGeometry().wheel);
    check('oil pump', () => plant.oilPumpGeometry().pump, true);
    check('oil pump motor', () => plant.oilPumpGeometry().motor, true);
    check('oil filter', plant.oilFilterGeometry, true);
    check('oil cooler', plant.oilCoolerGeometry);
    check('oil pipes', plant.oilPipeGeometry);
    check('fuel unit', plant.fuelUnitGeometry);
    check('fuel supply', plant.fuelSupplyGeometry);
    check('water cooler', plant.waterCoolerGeometry);
    check('preheater', plant.preheaterGeometry);
    check('water pipes', () => plant.waterPipeGeometry().hot);
    check('water pipes', () => plant.waterPipeGeometry().cold);
    check('turning gear', plant.turningGearGeometry);
  });
});

describe('marine model kinematics', () => {
  it('the running gear fits: stroke, rod and crosshead', () => {
    expect(L.crossheadAt(0)).toBeCloseTo(CRANK_R + ROD, 9);
    expect(L.crossheadAt(Math.PI)).toBeCloseTo(ROD - CRANK_R, 9);
    for (let d = 0; d < 360; d += 5) {
      const a = d * DEG;
      const [px, py] = L.pinAt(a);
      // the rod keeps its length
      expect(Math.hypot(px, L.crossheadAt(a) - py)).toBeCloseTo(ROD, 9);
      // and the piston is where the simulation says
      expect(L.PIN_TDC - L.crossheadAt(a)).toBeCloseTo(pistonTravel(a), 9);
    }
  });

  it('each crank is at the top when its cylinder is at top dead centre', () => {
    for (let i = 0; i < N_CYL; i++) {
      const theta = FIRE_ANGLE[i] * DEG;
      // a part on the crankshaft is drawn turned by -theta
      const world = L.pinPhase(i) - theta;
      expect(Math.cos(world)).toBeCloseTo(0, 9);
      expect(Math.sin(world)).toBeCloseTo(1, 9);
      const [px, py] = L.pinAt(L.crankAngle(theta + 0.3, i));
      expect(px).toBeCloseTo(CRANK_R * Math.cos(L.pinPhase(i) - theta - 0.3), 9);
      expect(py).toBeCloseTo(CRANK_R * Math.sin(L.pinPhase(i) - theta - 0.3), 9);
    }
  });

  it('nothing collides at the ends of the stroke', () => {
    // piston at bottom dead centre clears the stuffing box, and its crown uncovers the ports
    const crownBdc = L.Y.tdc - STROKE;
    expect(crownBdc - L.PISTON.height).toBeGreaterThan(L.STUFFING.y1);
    expect(crownBdc).toBeCloseTo(L.PORTS.y0, 9);
    expect(L.PORTS.y1 - L.PORTS.y0).toBeCloseTo(PORT_HEIGHT, 9);
    // the crosshead stays below the cylinder frame and between the ends of its guides
    const top = L.PIN_TDC + L.CROSSHEAD.foot;
    expect(top).toBeLessThan(L.STUFFING.y0);
    expect(L.PIN_TDC + L.CROSSHEAD.shoeHalf).toBeLessThan(L.GUIDE.y1);
    expect(L.crossheadAt(Math.PI) - L.CROSSHEAD.shoeHalf).toBeGreaterThan(L.GUIDE.y0);
    // the crank and the big end stay inside the bedplate
    expect(CRANK_R + L.BIG_END.r).toBeLessThan(L.BED.inner);
    expect(-(CRANK_R + L.BIG_END.r)).toBeGreaterThan(L.BED.floorTop);
    // the exhaust valve, fully open, stays clear of the piston where the piston is then
    expect(L.VALVE.y - 0.085).toBeGreaterThan(L.Y.tdc - pistonTravel(110 * DEG));
    // the air spring's piston stays inside its cylinder
    expect(L.VALVE.y + L.VALVE.pistonY - 0.085).toBeGreaterThan(L.ACTUATOR.y0);
    expect(L.VALVE.y + L.VALVE.pistonY + 0.04).toBeLessThan(L.ACTUATOR.airTop - 0.03);
  });

  it('the space above the piston at top dead centre is the clearance volume', () => {
    const C = L.COVER;
    const h = C.seatY - L.Y.face;
    const dome = ((Math.PI * h) / 3) * (L.RB * L.RB + L.RB * C.domeR + C.domeR * C.domeR);
    const gap = Math.PI * L.RB * L.RB * (L.Y.face - L.Y.tdc);
    const dish = (Math.PI * L.PISTON.dish * (0.12 * 0.12 + 0.12 * 0.21 + 0.21 * 0.21)) / 3;
    const total = dome + gap + dish;
    if (verbose) console.log(`clearance: drawn ${(total * 1e3).toFixed(1)} L, simulated ${(V_CLEAR * 1e3).toFixed(1)} L`);
    expect(Math.abs(total - V_CLEAR) / V_CLEAR).toBeLessThan(0.15);
  });

  it('the chain runs round both wheels and closes on itself', () => {
    const p = { x: 0, y: 0, angle: 0 };
    const q = { x: 0, y: 0, angle: 0 };
    const n = 2000;
    for (let k = 0; k < n; k++) {
      const s = (k / n) * L.CHAIN_LENGTH;
      L.chainAt(s, p);
      L.chainAt(s + L.CHAIN_LENGTH / n, q);
      // it moves the way it points, and by the distance asked
      const step = Math.hypot(q.x - p.x, q.y - p.y);
      expect(step).toBeGreaterThan((0.98 * L.CHAIN_LENGTH) / n);
      expect(step).toBeLessThan((1.02 * L.CHAIN_LENGTH) / n);
      expect(Math.cos(p.angle) * (q.x - p.x) + Math.sin(p.angle) * (q.y - p.y)).toBeGreaterThan(0.9 * step);
      // never inside a wheel
      expect(Math.hypot(p.x, p.y)).toBeGreaterThan(L.CHAIN.r - 1e-6);
      expect(Math.hypot(p.x - L.CAM.x, p.y - L.CAM.y)).toBeGreaterThan(L.CHAIN.r - 1e-6);
    }
    // ahead, the crankshaft wheel turns clockwise seen from forward: its camshaft side goes down
    L.chainAt(2 * L.CHAIN_SPAN + Math.PI * L.CHAIN.r - 0.5, p);
    expect(p.x).toBeGreaterThan(0);
    expect(Math.sin(p.angle)).toBeLessThan(0);
  });

  it('the propeller is a screw that drives forward when it turns ahead', () => {
    const g = mov.propellerGeometry().blades;
    const pos = g.attributes.position;
    // along a blade's surface, further round (anticlockwise from forward) means further forward
    let up = 0;
    let n = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const r = Math.hypot(x, y);
      if (r < 1.5 || x < 0 || Math.abs(y) > x) continue;
      const th = Math.atan2(y, x);
      up += th * (pos.getZ(i) - L.Z.prop);
      n++;
    }
    expect(n).toBeGreaterThan(50);
    expect(up).toBeGreaterThan(0);
    g.computeBoundingBox();
    expect(Math.max(g.boundingBox!.max.x, g.boundingBox!.max.y)).toBeCloseTo(L.PROP.r, 1);
    expect(g.boundingBox!.min.y).toBeGreaterThan(L.Y.floor);
  });

  it('every cylinder stands over its crank', () => {
    for (let i = 0; i < N_CYL; i++) expect(Math.abs(CYL_Z[i] - (L.MAIN_Z[i] + L.MAIN_Z[i + 1]) / 2)).toBeLessThan(1e-9);
  });

  it('the gas drawn in a cylinder stays inside the bore', () => {
    // these are surfaces in the cylinder's own frame, +X along its axis: the swept column, the cone under the cover, the dish in the crown
    for (const [name, make] of [
      ['swept', mov.sweptGasGeometry],
      ['cover', mov.coverGasGeometry],
      ['dish', mov.dishGasGeometry],
    ] as const) {
      const g = make();
      const pos = g.attributes.position;
      expect(pos.count, name).toBeGreaterThan(20);
      let r = 0;
      for (let i = 0; i < pos.count; i++) r = Math.max(r, Math.hypot(pos.getY(i), pos.getZ(i)));
      expect(r, name).toBeLessThan(L.RB);
      expect(r, name).toBeGreaterThan(0.15);
    }
    // the column is one unit long, to be stretched from the crown to the cover
    const swept = mov.sweptGasGeometry();
    swept.computeBoundingBox();
    expect(swept.boundingBox!.min.x).toBeCloseTo(0, 6);
    expect(swept.boundingBox!.max.x).toBeCloseTo(1, 6);
  });

  it('the wheel of the chain drive sits on the crankshaft, inside the chain case', () => {
    const crank = mov.crankshaftGeometry();
    crank.computeBoundingBox();
    expect(crank.boundingBox!.min.z).toBeLessThan(L.Z.chain - L.CHAIN.width / 2);
    expect(crank.boundingBox!.min.z).toBeGreaterThan(L.Z.caseAft);
    const shaft = mov.thrustShaftGeometry().shaft;
    shaft.computeBoundingBox();
    expect(shaft.boundingBox!.max.z).toBeLessThan(L.Z.caseAft);
  });
});
