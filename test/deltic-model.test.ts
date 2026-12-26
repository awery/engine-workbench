import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { openEdges, signedVolume, v3 } from '../src/core/geom';
import { DEG } from '../src/core/mathx';
import * as eng from '../src/engines/deltic/model/engine';
import * as L from '../src/engines/deltic/model/layout';
import * as mov from '../src/engines/deltic/model/moving';
import * as plant from '../src/engines/deltic/model/plant';
import {
  BANK,
  COMPRESSION_HEIGHT,
  CRANK_DIR,
  CRANK_R,
  CROWN_IDC,
  EXHAUST,
  EXHAUST_CRANK,
  FIRE_ANGLE,
  INJECTION_ADVANCE,
  INLET,
  INLET_CRANK,
  N_CYL,
  ROD,
  ROW,
  ROW_Z,
  STROKE,
  cycleAngleDeg,
  exhaustTravel,
  inletTravel,
  pinAngle,
} from '../src/engines/deltic/params';
import { pinMismatch } from '../src/engines/deltic/view/hud';
import { figureGeometry } from '../src/engines/shared/figure';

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

/** Where the two pistons of a cylinder have their pins, in the engine's frame. */
function pistonPins(cyl: number, theta: number): [exhaust: THREE.Vector3, inlet: THREE.Vector3] {
  const a = cycleAngleDeg(theta, cyl) * DEG;
  const at = (x: number) => L.cylToEngine(cyl, v3(x, 0, 0));
  const half = 0.6;
  return [at(-half + CROWN_IDC - exhaustTravel(a) - COMPRESSION_HEIGHT), at(half - CROWN_IDC + inletTravel(a) + COMPRESSION_HEIGHT)];
}
const crankPin = (crank: number, row: number, theta: number): THREE.Vector3 => {
  const a = pinAngle(crank, row, theta);
  return L.crankPoint(crank, ROW_Z[row]).add(v3(CRANK_R * Math.cos(a), CRANK_R * Math.sin(a), 0));
};

describe('deltic model geometry', () => {
  it('builds the engine', () => {
    check('blocks', eng.blocksGeometry);
    check('liner', eng.linerGeometry);
    check('coolant', eng.coolantGeometry, true);
    const c = eng.crankcaseGeometry();
    check('upper cases', () => c.upper);
    check('lower case', () => c.lower);
    check('bulkheads', eng.bulkheadGeometry);
    check('main bearings', eng.mainBearingGeometry);
    check('bolts', eng.boltsGeometry);
    check('gear case', eng.gearCaseGeometry);
    check('trunks', eng.trunkGeometry);
    check('delivery', eng.deliveryGeometry);
    const b = eng.blowerGeometry();
    check('blower casing', () => b.casing);
    check('blower screen', () => b.screen);
    check('blower gearbox', () => b.gearbox);
    check('filter', () => b.filter, true);
    check('filter ends', () => b.ends, true);
    check('shaft tubes', eng.shaftTubeGeometry);
    check('manifolds', eng.manifoldGeometry);
    check('exhaust pipes', eng.exhaustPipeGeometry);
    check('drum', eng.drumGeometry);
    check('drains', eng.drainGeometry);
    check('stack', eng.stackGeometry);
    check('cam boxes', eng.camBoxGeometry);
    check('pumps', eng.pumpsGeometry);
    check('injectors', eng.injectorGeometry);
    check('fuel pipes', eng.fuelPipeGeometry);
    check('fuel headers', eng.fuelHeaderGeometry);
    check('governor', () => eng.governorGeometry().body);
    check('links', () => eng.governorGeometry().links);
    check('oil pumps', () => eng.pumpClusterGeometry().oil);
    check('water pumps', () => eng.pumpClusterGeometry().water);
    check('feet', eng.feetGeometry);
    check('oil pool', eng.oilPoolGeometry);
  });

  it('builds the moving parts', () => {
    for (const k of [0, 1, 2]) check(`crankshaft ${k}`, () => mov.crankshaftGeometry(k));
    for (const k of ['crank', 'output', 'upper', 'lower'] as const) check(`gear ${k}`, () => mov.phasingGearGeometry(k));
    check('output shaft', mov.outputShaftGeometry, true);
    check('blade rod', mov.bladeRodGeometry);
    check('fork rod', mov.forkRodGeometry);
    check('piston', mov.pistonGeometry, true);
    check('rings', mov.ringsGeometry);
    check('gas', mov.gasGeometry);
    for (const k of [0, 1, 2]) check(`camshaft ${k}`, () => mov.camshaftGeometry(k));
    check('tappet', mov.tappetGeometry);
    check('rack', mov.rackGeometry);
    const w = mov.blowerWheelGeometry();
    check('blower wheel', () => w.wheel);
    check('blower shaft', () => w.shaft);
    check('drive shaft', () => mov.blowerShaftGeometry().gears);
    check('drive shaft, far half', () => mov.blowerShaftGeometry().blower);
    const a = mov.armatureGeometry();
    check('armature', () => a.iron);
    check('winding', () => a.copper);
    check('armature shaft', () => a.shaft);
    check('fan', () => mov.fanGeometry(0.4));
    check('cardan stub', mov.cardanStubGeometry);
    check('cardan', () => mov.cardanShaftGeometry(1));
    const s = mov.wheelsetGeometry();
    check('wheels', () => s.wheels);
    check('axle', () => s.axle);
    check('axle gear', () => s.gear);
    check('pinion', mov.motorPinionGeometry);
  });

  it('builds the plant', () => {
    check('skid', plant.skidGeometry);
    const g = plant.generatorGeometry();
    check('generator', () => g.shell);
    check('poles', () => g.poles);
    check('coils', () => g.coils);
    check('brushes', () => g.brushes);
    check('terminals', () => g.terminals, true);
    check('bus', () => plant.cableGeometry(plant.busPaths()));
    check('motor cables', () => plant.cableGeometry(plant.motorCablePaths()));
    check('starter cables', () => plant.cableGeometry(plant.starterCablePaths()));
    const lb = plant.loadBankGeometry();
    check('load bank', () => lb.cabinet);
    check('grids', () => lb.grids);
    check('fan ring', () => lb.shroud);
    check('battery', () => plant.batteryGeometry().case);
    check('cells', () => plant.batteryGeometry().cells);
    const rad = plant.radiatorGeometry();
    check('radiator', () => rad.core);
    check('radiator tanks', () => rad.tanks);
    check('radiator stand', () => rad.stand);
    check('shroud', () => rad.shroud);
    check('header tank', () => rad.header);
    check('header water', plant.headerWaterGeometry);
    const w = plant.waterPipeGeometry();
    check('hot pipes', () => w.hot);
    check('cold pipes', () => w.cold);
    check('thermostat', () => w.thermostat);
    check('oil cooler', plant.oilCoolerGeometry);
    check('oil filter', plant.oilFilterGeometry);
    check('oil pipes', plant.oilPipeGeometry);
    const t = plant.tankGeometry();
    check('tank', () => t.shell);
    check('tank feet', () => t.feet);
    check('transfer pump', () => t.pump);
    check('tank fuel', plant.tankFuelGeometry);
    check('fuel lines', plant.fuelLineGeometry);
    const tr = plant.trackGeometry();
    check('rails', () => tr.rails);
    check('trestles', () => tr.trestles);
    check('motor', () => tr.motor);
    check('figure', () => figureGeometry().body);
  });

  it('joins every piston to its crank pin by a rod of the same length, all the way round', () => {
    for (let cyl = 0; cyl < N_CYL; cyl++) {
      for (let deg = 0; deg < 360; deg += 15) {
        const th = deg * DEG;
        const [ex, inl] = pistonPins(cyl, th);
        expect(ex.distanceTo(crankPin(EXHAUST_CRANK[BANK[cyl]], ROW[cyl], th))).toBeCloseTo(ROD, 6);
        expect(inl.distanceTo(crankPin(INLET_CRANK[BANK[cyl]], ROW[cyl], th))).toBeCloseTo(ROD, 6);
      }
    }
  });

  it('cuts the ports where the pistons uncover them', () => {
    const crownE = (deg: number) => -0.6 + CROWN_IDC - exhaustTravel(deg * DEG);
    const crownI = (deg: number) => 0.6 - CROWN_IDC + inletTravel(deg * DEG);
    expect(crownE(EXHAUST.open)).toBeCloseTo(L.PORTS.exhaust[1], 6);
    expect(crownE(EXHAUST.close)).toBeCloseTo(L.PORTS.exhaust[1], 6);
    expect(crownI(INLET.open)).toBeCloseTo(L.PORTS.inlet[0], 6);
    expect(crownI(INLET.close)).toBeCloseTo(L.PORTS.inlet[0], 6);
    // the ports lie inside the belts round the liner, and inside the liner
    for (const [port, belt] of [
      [L.PORTS.exhaust, L.BELT.exhaust],
      [L.PORTS.inlet, L.BELT.air],
    ]) {
      expect(port[0]).toBeGreaterThan(belt[0]);
      expect(port[1]).toBeLessThan(belt[1]);
    }
    // the skirt of each piston still covers its ports when it stands at the inner dead centre
    expect(mov.PISTON.length).toBeGreaterThan(STROKE + 0.02);
    // and does not run into the crank webs or their counterweights at the outer one
    expect(CROWN_IDC - STROKE - mov.PISTON.length).toBeGreaterThan(L.WEB.counterR + 0.003);
  });

  it('keeps the crankshafts clear of what stands round them', () => {
    const LN = L.LINER;
    expect(0.6 - LN.half).toBeGreaterThan(L.WEB.counterR + 0.01);
    expect(CRANK_R + L.WEB.tip).toBeLessThan(0.6 - LN.half - 0.01);
    expect(L.WEB.counterR).toBeLessThan(L.CASE_R - L.CASE.wall - 0.02);
    // the thin wall in the inner corner
    expect(CRANK_R + 0.064).toBeLessThan(L.CASE.face - 0.014);
    // webs and pin fit between two bulkheads
    const gap = L.MAIN_Z[0] - L.MAIN_Z[1] - L.BULKHEAD;
    expect(L.PIN.length + 2 * L.WEB.thick).toBeLessThan(gap);
  });

  it('lets the rods swing clear of the liners and the block', () => {
    const at = v3(0, 0, 0);
    for (const [rod, notch] of [
      [mov.forkRodGeometry(), L.NOTCH.fork],
      [mov.bladeRodGeometry(), L.NOTCH.blade],
    ] as const) {
      const p = rod.attributes.position;
      const corners = rod.index ? Array.from(rod.index.array) : Array.from({ length: p.count }, (_, k) => k);
      // points all over it, three millimetres apart
      const points: THREE.Vector3[] = [];
      const [a, b, c] = [v3(0, 0, 0), v3(0, 0, 0), v3(0, 0, 0)];
      for (let t = 0; t < corners.length; t += 3) {
        [a, b, c].forEach((q, k) => q.fromBufferAttribute(p, corners[t + k]));
        const n = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / 0.003));
        for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) points.push(a.clone().addScaledVector(b, i / n).addScaledVector(a, -i / n).addScaledVector(c, j / n).addScaledVector(a, -j / n));
      }
      let reach = 0;
      let outside = 0;
      for (let deg = 0; deg < 360; deg += 6) {
        // the crankshaft at the origin and the cylinder toward +x
        const y = CRANK_R * Math.sin(deg * DEG);
        const lean = -Math.asin(y / ROD);
        for (const q of points) {
          at.copy(q).applyAxisAngle(v3(0, 0, 1), lean);
          at.x += CRANK_R * Math.cos(deg * DEG);
          at.y += y;
          const r = Math.hypot(at.y, at.z);
          const inLiner = at.x - (0.6 - L.LINER.half);
          const inBlock = at.x - (0.6 - L.BLOCK.half);
          if (inLiner > 0 && r > L.RB) {
            reach = Math.max(reach, inLiner);
            if (Math.abs(at.z) > notch.half - 0.001 || inLiner > notch.liner - 0.001) outside++;
          }
          if (inBlock > 0 && r > L.LINER.r && (Math.abs(at.z) > notch.half - 0.001 || inBlock > notch.block - 0.001 || Math.abs(at.y) > notch.r - 0.001)) outside++;
        }
      }
      expect(outside).toBe(0);
      // the notch is no deeper than it has to be
      expect(notch.liner - reach).toBeLessThan(0.006);
    }
  });

  it('meshes the phasing gears', () => {
    const G = L.GEARS;
    const mid = v3(0, 0, G.z);
    const crank = (k: number) => L.crankPoint(k, G.z);
    for (const k of [0, 1]) {
      expect(mid.distanceTo(L.UPPER_IDLER[k])).toBeCloseTo(G.output.r + G.upper.r, 3);
      expect(crank(k).distanceTo(L.UPPER_IDLER[k])).toBeCloseTo(G.crank.r + G.upper.r, 3);
    }
    expect(mid.distanceTo(L.LOWER_IDLER[1])).toBeCloseTo(G.output.r + G.lower.r, 3);
    expect(L.LOWER_IDLER[0].distanceTo(L.LOWER_IDLER[1])).toBeCloseTo(2 * G.lower.r, 3);
    expect(crank(2).distanceTo(L.LOWER_IDLER[0])).toBeCloseTo(G.crank.r + G.lower.r, 3);
    // the train turns the two upper crankshafts one way and the lower one the other, all at the speed of the output
    const a = L.gearAngles(0);
    const b = L.gearAngles(0.5);
    for (const k of [0, 1, 2]) expect(b.crank[k] - a.crank[k]).toBeCloseTo(-CRANK_DIR[k] * 0.5, 9);
    expect(b.output - a.output).toBeCloseTo(-0.5, 9);
  });

  it('draws a triangle that closes, as built and with all three crankshafts turning alike', () => {
    // the two pistons that share a crank pin have to agree on where it stands
    for (let deg = 0; deg < 360; deg += 30) {
      expect(pinMismatch(false, deg)).toBeLessThan(1e-9);
      expect(pinMismatch(true, deg)).toBeLessThan(1e-9);
    }
  });

  it('keeps the pipes at the free end clear of the blower and of each other', () => {
    const gap = (a: THREE.Vector3[], ra: number, b: THREE.Vector3[], rb: number): number => {
      const dense = (p: THREE.Vector3[]) => p.slice(1).flatMap((q, k) => Array.from({ length: 12 }, (_, i) => p[k].clone().lerp(q, i / 12)));
      const [da, db] = [dense(a), dense(b)];
      return Math.min(...da.map((p) => Math.min(...db.map((q) => p.distanceTo(q))))) - ra - rb;
    };
    const hot = plant.hotWaterPaths().slice(0, 3);
    const cold = plant.coldWaterPaths().slice(1, 3);
    const fuel = plant.fuelLinePaths();
    for (const h of hot) {
      for (const c of cold) expect(gap(h, 0.028, c, 0.026)).toBeGreaterThan(0.01);
      for (const f of fuel) expect(gap(h, 0.028, f, 0.01)).toBeGreaterThan(0.005);
    }
    for (const c of cold) for (const f of fuel) expect(gap(c, 0.026, f, 0.01)).toBeGreaterThan(0.01);
    const B = L.BLOWER;
    for (const c of cold) for (const p of c) if (p.z > B.z0 - B.scroll) expect(Math.hypot(p.x, p.y) - 0.026).toBeGreaterThan(B.scrollR + B.scroll);
  });

  it('has each cam under its pump when the fuel goes in', () => {
    const C = L.CAM;
    for (const cyl of [0, 5, 8, 13, 17]) {
      const bank = BANK[cyl];
      const g = mov.camshaftGeometry(bank);
      const deg = FIRE_ANGLE[cyl] + mov.PUMP_PEAK;
      g.rotateZ(-deg * DEG);
      // the highest point of the cam, close to its plane
      const p = g.attributes.position;
      let top = 0;
      for (let i = 0; i < p.count; i++) if (Math.abs(p.getZ(i) - ROW_Z[ROW[cyl]]) < C.width / 2 + 1e-4 && Math.abs(p.getX(i)) < 0.004) top = Math.max(top, p.getY(i));
      expect(top).toBeCloseTo(C.baseR + C.lift, 3);
    }
    expect(mov.tappetLift(mov.PUMP_PEAK)).toBeCloseTo(C.lift, 9);
    expect(mov.tappetLift(180)).toBe(0);
    // the plunger is on its way up when the injection begins
    expect(mov.tappetLift(-INJECTION_ADVANCE + 4)).toBeGreaterThan(mov.tappetLift(-INJECTION_ADVANCE));
  });
});
