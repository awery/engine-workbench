import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { curveThrough, openEdges, signedVolume } from '../src/core/geom';
import { A8_MAX, A8_MIN, A9, BUCKET, SIZING } from '../src/engines/olympus/cycle';
import { CAPTURE_AREA, RAMP_TRAVEL, WEDGE, rampSchedule, shockAngle } from '../src/engines/olympus/intake';
import * as m from '../src/engines/olympus/model';

const verbose = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.MODEL_VERBOSE;
const DEG = Math.PI / 180;

function check(name: string, g: THREE.BufferGeometry, watertight = false): void {
  g.computeBoundingBox();
  const b = g.boundingBox!;
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  expect(pos.count, name).toBeGreaterThan(3);
  for (const v of [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z]) expect(Number.isFinite(v), `${name} bounds`).toBe(true);
  for (let i = 0; i < nor.count; i += 7) expect(Number.isFinite(nor.getX(i) + nor.getY(i) + nor.getZ(i)), `${name} normal ${i}`).toBe(true);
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
/** Every corner of a geometry after it has been put in place. */
function corners(g: THREE.BufferGeometry, at: THREE.Matrix4 = new THREE.Matrix4()): THREE.Vector3[] {
  const pos = g.attributes.position;
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < pos.count; i++) out.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(at));
  return out;
}
const hinged = (x: number, y: number, z: number, angle: number) => new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationX(angle));

describe('Olympus model geometry', () => {
  it('builds the intake', () => {
    check('side walls', m.intakeWallsGeometry(), true);
    check('wedge', m.wedgeGeometry(), true);
    check('front ramp', m.frontRampGeometry());
    check('rear ramp', m.rearRampGeometry());
    check('ramp drive', m.rampDriveGeometry());
    check('lip', m.lipGeometry(), true);
    check('spill door', m.spillDoorGeometry());
    check('vane', m.vaneGeometry(), true);
    check('transition', m.transitionGeometry(), true);
  });

  it('builds the blading', () => {
    for (const [name, s] of Object.entries({ inlet: m.INLET_STRUTS, mid: m.MID_STRUTS, rear: m.REAR_STRUTS, ngv: m.HPT_NGV, hpt: m.HPT_BLADES, lpn: m.LPT_NGV, lpt: m.LPT_BLADES })) check(name, m.bladeRow(s));
    for (let k = 0; k < m.LPC.stages; k++) {
      check(`lpc rotor ${k + 1}`, m.bladeRow(m.lpcRotor(k)));
      check(`lpc stator ${k + 1}`, m.bladeRow(m.lpcStator(k)));
      check(`hpc rotor ${k + 1}`, m.bladeRow(m.hpcRotor(k)));
      check(`hpc stator ${k + 1}`, m.bladeRow(m.hpcStator(k)));
    }
    check('one blade', m.bladeGeometry(m.lpcRotor(0)), true);
  });

  it('builds the rotors', () => {
    check('lp drum', m.lpDrumGeometry(), true);
    check('lp shaft', m.lpShaftGeometry(), true);
    check('lpt disc', m.lptDiscGeometry(), true);
    check('hp rotor', m.hpRotorGeometry(), true);
    check('bevel gear', m.bevelGearGeometry(), true);
    check('radial shaft', m.radialShaftGeometry());
    for (const [k, b] of Object.entries(m.BEARINGS)) checkAll(`bearing ${k}`, m.bearingGeometry(b));
  });

  it('builds the casings, the combustion chamber and the reheat', () => {
    check('nose bullet', m.noseBulletGeometry(), true);
    check('lp case', m.lpCaseGeometry(), true);
    check('mid case', m.midCaseGeometry(), true);
    check('hp case', m.hpCaseGeometry(), true);
    check('combustor case', m.combustorCaseGeometry(), true);
    check('turbine case', m.turbineCaseGeometry(), true);
    check('exhaust cone', m.exhaustConeGeometry(), true);
    checkAll('jet pipe', m.jetPipeGeometry());
    check('liner', m.linerGeometry()); // cut with CSG, which leaves T-junctions
    checkAll('burners', m.burnersGeometry());
    check('manifold', m.manifoldGeometry());
    checkAll('igniters', m.igniterGeometry());
    checkAll('egt', m.egtProbesGeometry());
    check('spray ring', m.sprayRingGeometry());
    check('flame holder', m.flameHolderGeometry());
    check('reheat igniter', m.reheatIgniterGeometry());
  }, 60000);

  it('builds the nozzles', () => {
    check('driven petal', m.petalGeometry(true));
    check('cover petal', m.petalGeometry(false));
    check('jacks', m.jackBodiesGeometry());
    check('jack rods', m.jackRodsGeometry());
    check('secondary front', m.secondaryFrontGeometry(), true);
    check('side walls', m.sideWallsGeometry(), true);
    check('bucket', m.bucketGeometry(), true);
    check('bucket pivots', m.bucketPivotsGeometry());
    check('bucket drive', m.bucketDriveGeometry());
  });

  it('builds the accessories and the stand', () => {
    check('gearbox', m.gearboxGeometry());
    checkAll('starter', m.starterGeometry());
    check('generator', m.generatorGeometry());
    check('oil pump', m.oilPumpGeometry());
    checkAll('fuel pump', m.fuelPumpGeometry());
    check('reheat pump', m.reheatPumpGeometry());
    checkAll('oil tank', m.oilTankGeometry());
    check('oil cooler', m.oilCoolerGeometry());
    checkAll('eec', m.eecGeometry());
    check('exciter', m.exciterGeometry());
    check('bleed valve', m.bleedValveGeometry());
    check('bleed duct', m.pipe(m.bleedDuctPath(), 0.045));
    m.igniterLeadPaths().forEach((p, i) => check(`igniter lead ${i}`, m.pipe(p, 0.006)));
    for (const [k, p] of Object.entries(m.fuelPaths())) check(`fuel pipe ${k}`, m.pipe(p));
    for (const [k, p] of Object.entries(m.oilPaths())) check(`oil pipe ${k}`, m.pipe(p, 0.008));
    checkAll('stand', m.standGeometry());
    checkAll('cart', m.airCartGeometry());
    check('air hose', m.pipe(m.airHosePath(), 0.055));
    check('harness', m.pipe(m.harnessPath(), 0.014));
  });

  it('builds the gas volumes', () => {
    check('gas body', m.gasBodyGeometry(), true);
    check('plume', m.plumeGeometry(), true);
  });

  it('is the size of the real engine', () => {
    // 4.04 m from the engine's face to the flange of the jet pipe, 1.21 m across
    expect(m.FACE.z - m.REAR_FLANGE.z).toBeCloseTo(4.04, 2);
    expect(2 * m.FACE.r).toBeCloseTo(1.21, 2);
    expect(m.LPC.stages + m.HPC.stages).toBe(14);
    expect(m.LINER.burners).toBe(16);
    expect(m.PRIMARY.petals).toBe(36);
    expect(m.JACKS.count).toBe(18);
  });

  it('puts the wedge’s shock on the lip at Mach 2', () => {
    const beta = shockAngle(2.02, WEDGE)!;
    const drop = m.ROOF.y0 - m.FLOOR.yLip;
    const z = m.ROOF.z0 - drop / Math.tan(beta * DEG);
    // just ahead of the lip: were it inside, the shock would strike the floor
    expect(z - m.FLOOR.zLip).toBeGreaterThan(-0.005);
    expect(z - m.FLOOR.zLip).toBeLessThan(0.05);
    expect(drop * 2 * m.DUCT_HALF).toBeCloseTo(CAPTURE_AREA, 2);
  });

  it('moves the ramps without letting them strike anything', () => {
    for (let deg = 0; deg <= RAMP_TRAVEL; deg += 0.5) {
      const front = corners(m.frontRampGeometry(), hinged(0, m.ROOF.yHinge, m.ROOF.zHinge, -(WEDGE + deg) * DEG));
      const rear = corners(m.rearRampGeometry(), hinged(0, m.ROOF.yRear, m.ROOF.zRear, m.rearRampAngle(deg)));
      const end = m.rampEnd(deg);
      // the end of the plate is where the drawing says it is, and the gap between the two ramps stays open
      expect(Math.min(...front.map((p) => p.z))).toBeGreaterThan(end.z - 0.006);
      expect(Math.min(...front.map((p) => p.y))).toBeCloseTo(end.y, 3);
      expect(Math.min(...front.map((p) => p.z)) - Math.max(...rear.map((p) => p.z)), `gap at ${deg}°`).toBeGreaterThan(0.05);
      // under the roof's skin, over the lip
      for (const p of [...front, ...rear]) expect(p.y).toBeLessThan(0.69);
      expect(end.y - m.FLOOR.yLip).toBeGreaterThan(0.6);
    }
    // the throat closes by about a quarter from ramps up to ramps down, as the simulation has it
    const throat = (deg: number) => (m.rampEnd(deg).y - m.FLOOR.yLip) * 2 * m.DUCT_HALF;
    expect(throat(RAMP_TRAVEL) / throat(0)).toBeGreaterThan(0.7);
    expect(throat(RAMP_TRAVEL) / throat(0)).toBeLessThan(0.85);
    expect(rampSchedule(2.02)).toBeLessThan(RAMP_TRAVEL);
  });

  it('opens the spill door downward and the vane inward, clear of the floor', () => {
    const f = m.FLOOR;
    for (const open of [0, 0.3, 1]) {
      const door = corners(m.spillDoorGeometry(), hinged(0, f.yDoor, f.zDoor, -(f.doorRest + open * f.doorSwing)));
      for (const p of door) expect(p.y).toBeLessThan(f.yDoor + 0.002);
      if (open === 0) {
        expect(Math.min(...door.map((p) => p.z))).toBeGreaterThan(f.zEnd + 0.012);
        // flush with the floor behind it
        const back = Math.max(...door.filter((p) => p.z < f.zEnd + 0.06).map((p) => p.y));
        expect(Math.abs(back - f.yEnd)).toBeLessThan(0.02);
      } else expect(Math.min(...door.map((p) => p.y))).toBeLessThan(f.yEnd - 0.05);
      // it stays above the beams of the stand's cradle
      for (const p of door) expect(p.y).toBeGreaterThan(m.STAND.yBeam + m.STAND.beam / 2);
    }
  });

  it('keeps the rotors clear of everything that stands still', () => {
    const rows: m.RowSpec[] = [m.INLET_STRUTS];
    for (let k = 0; k < m.LPC.stages; k++) rows.push(m.lpcRotor(k), m.lpcStator(k));
    rows.push(m.MID_STRUTS);
    for (let k = 0; k < m.HPC.stages; k++) rows.push(m.hpcRotor(k), m.hpcStator(k));
    rows.push(m.HPT_NGV, m.HPT_BLADES, m.LPT_NGV, m.LPT_BLADES, m.REAR_STRUTS);
    const boxOf = (s: m.RowSpec) => {
      const g = m.bladeGeometry(s);
      g.computeBoundingBox();
      return g.boundingBox!;
    };
    for (let i = 1; i < rows.length; i++) {
      const room = boxOf(rows[i - 1]).min.z - boxOf(rows[i]).max.z;
      expect(room, `rows at ${rows[i - 1].z.toFixed(3)} and ${rows[i].z.toFixed(3)}`).toBeGreaterThan(0.0015);
    }
    const rotors: [string, m.RowSpec][] = [['hpt', m.HPT_BLADES], ['lpt', m.LPT_BLADES]];
    for (let k = 0; k < m.LPC.stages; k++) rotors.push([`lpc ${k + 1}`, m.lpcRotor(k)], [`hpc ${k + 1}`, m.hpcRotor(k)]);
    for (const [name, s] of rotors) {
      const b = boxOf(s);
      for (const z of [b.min.z, s.z, b.max.z]) expect(m.outerR(z) - s.rOuter, `${name} tip clearance at ${z.toFixed(3)}`).toBeGreaterThan(0.0005);
    }
    // the stators' inner ends stay outside the drum
    for (let k = 0; k < m.LPC.stages; k++) for (const s of [m.lpcStator(k), m.hpcStator(k)]) expect(s.rInner - m.innerR(s.z), `stator at ${s.z.toFixed(3)}`).toBeGreaterThan(0);
    // the stream is open from end to end, and the shafts pass inside one another
    for (let z = m.FACE.z; z > m.PRIMARY.zHinge; z -= 0.02) expect(m.outerR(z) - m.innerR(z), `stream at ${z.toFixed(2)}`).toBeGreaterThan(0.05);
    expect(m.HP_SHAFT.bore - m.LP_SHAFT.r).toBeGreaterThan(0.02);
    // the liner fits inside its casing, and everything it holds inside the liner
    for (const [z, r] of m.linerProfile().outer) if (z > -0.9) expect(m.outerR(z) - r, `liner at ${z}`).toBeGreaterThan(0.02);
    expect(m.LINER.rMid + m.VAPORISER.r).toBeLessThan(m.LINER.rOuter);
  });

  it('closes the primary nozzle to the areas the control asks for', () => {
    for (const x of [A8_MIN, 1, A8_MAX]) {
      const a8 = x * SIZING.a8;
      const a = m.petalAngle(a8);
      const petal = corners(m.petalGeometry(true), hinged(0, 0, m.PRIMARY.zHinge, a));
      // local +Y points toward the axis: the tip's inner face stands at the throat's radius
      const tip = Math.max(...petal.map((p) => p.y));
      expect(m.PRIMARY.rHinge - tip).toBeCloseTo(m.primaryRadius(a8), 2);
    }
    // the covering petals close the gaps at the widest setting, and the driven ones do not touch at the narrowest
    const pitch = (r: number) => 2 * r * Math.tan(Math.PI / m.JACKS.count);
    const width = (driven: boolean) => {
      const tip = corners(m.petalGeometry(driven)).filter((p) => p.z < -m.PRIMARY.length + 0.001);
      return Math.max(...tip.map((p) => p.x)) - Math.min(...tip.map((p) => p.x));
    };
    expect(width(true) + width(false)).toBeGreaterThan(pitch(m.primaryRadius(A8_MAX * SIZING.a8)) - 0.003);
    expect(width(true)).toBeLessThan(pitch(m.primaryRadius(A8_MIN * SIZING.a8)));
    expect(m.jackTravel(A8_MIN * SIZING.a8)).toBeCloseTo(1);
    // everything of it fits inside the secondary nozzle's ring
    for (const p of corners(m.petalGeometry(false), hinged(0, 0, m.PRIMARY.zHinge, m.petalAngle(A8_MAX * SIZING.a8)))) expect(m.PRIMARY.rHinge - p.y).toBeLessThan(0.67);
    expect(m.primaryExitZ(A8_MAX * SIZING.a8)).toBeGreaterThan(m.SECONDARY.zFront);
  });

  it('swings the buckets from cruise to reverse', () => {
    const s = m.SECONDARY;
    const g = m.bucketGeometry();
    for (const deg of [BUCKET.cruise, BUCKET.takeoff, 45, BUCKET.reverse]) {
      const p = corners(g, hinged(0, s.yPivot, s.zPivot, -deg * DEG));
      // the two never cross the middle, and pass between the side walls
      expect(Math.min(...p.map((q) => q.y)), `at ${deg}°`).toBeGreaterThan(-0.003);
      expect(Math.max(...p.map((q) => Math.abs(q.x)))).toBeLessThan(s.xWall - 0.004);
      // they stay behind the fixed ring
      expect(Math.max(...p.map((q) => q.z))).toBeLessThan(s.zFront);
      if (deg === BUCKET.reverse) {
        // closed edge to edge across the jet, their front edges out in the open
        expect(Math.min(...p.map((q) => q.y))).toBeLessThan(0.03);
        expect(Math.max(...p.map((q) => q.y))).toBeGreaterThan(1);
      }
    }
    // the widening nozzle ends at the area the thrust is worked out with
    expect(Math.PI * s.rExit ** 2).toBeCloseTo(A9, 2);
  });

  it('runs the pipes and hangs the accessories outside the casings', () => {
    const skin = (z: number) => (z > m.FACE.z ? 0.7 : z > m.PRIMARY.zHinge ? m.outerR(z) + 0.011 : 0.8);
    const f = m.fuelPaths();
    const o = m.oilPaths();
    // each path with the radius of its pipe; the shares of it at either end that may enter a fitting or a strut
    const paths: [string, THREE.Vector3[], number, number, number][] = [
      ['fuel supply', f.supply, 0.012, 0, 0],
      ['pump to cooler', f.pumpToCooler, 0.01, 0, 0],
      ['cooler to control', f.coolerToFcu, 0.01, 0, 0],
      ['to the manifold', f.toManifold, 0.01, 0, 0],
      ['to the reheat', f.toReheat, 0.01, 0, 0],
      ['reheat ring', f.reheatRing, 0.01, 0, 0],
      ['oil to pump', o.tankToPump, 0.008, 0, 0],
      ['oil to front', o.toFront, 0.008, 0, 0.3],
      ['oil to tank', o.toTank, 0.008, 0, 0],
      ['bleed duct', m.bleedDuctPath(), 0.045, 0.12, 0],
      ...m.igniterLeadPaths().map((p, i): [string, THREE.Vector3[], number, number, number] => [`igniter lead ${i}`, p, 0.006, 0, 0]),
    ];
    for (const [name, pts, r, head, tail] of paths) {
      const curve = curveThrough(pts);
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        if (t < head || t > 1 - tail) continue;
        const p = curve.getPointAt(t);
        expect(Math.hypot(p.x, p.y) - r, `${name} at ${t.toFixed(2)} (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)})`).toBeGreaterThan(skin(p.z) - 0.004);
      }
    }
    for (const [name, g] of Object.entries({ generator: m.generatorGeometry(), starter: m.starterGeometry().body, 'oil pump': m.oilPumpGeometry(), 'fuel pump': m.fuelPumpGeometry().pump, 'fuel control': m.fuelPumpGeometry().fcu, tank: m.oilTankGeometry().cap }))
      for (const p of corners(g)) expect(Math.hypot(p.x, p.y), `${name} at z ${p.z.toFixed(2)}`).toBeGreaterThan(skin(p.z));
    // nothing hangs into the cradle under it
    const under = m.STAND.yBeam + m.STAND.beam / 2;
    for (const [name, g] of Object.entries({ generator: m.generatorGeometry(), starter: m.starterGeometry().body, 'fuel control': m.fuelPumpGeometry().fcu, 'reheat pump': m.reheatPumpGeometry() })) for (const p of corners(g)) expect(p.y, name).toBeGreaterThan(under);
  });

  it('carries the air hose clear of the stand', () => {
    const s = m.STAND;
    const curve = curveThrough(m.airHosePath());
    const r = 0.055;
    const inBox = (p: THREE.Vector3, c: [number, number, number], half: [number, number, number]) => Math.abs(p.x - c[0]) < half[0] + r && Math.abs(p.y - c[1]) < half[1] + r && Math.abs(p.z - c[2]) < half[2] + r;
    for (let i = 0; i <= 120; i++) {
      const p = curve.getPointAt(i / 120);
      expect(p.y, 'above the floor').toBeGreaterThan(m.FLOOR_Y + r - 0.002);
      expect(inBox(p, [-s.x, s.yBeam, -0.5], [s.beam / 2, s.beam / 2, 4]), `beam at ${i}`).toBe(false);
      for (const z of [0.6, -1.7]) expect(inBox(p, [-s.x, (s.yBeam + m.FLOOR_Y) / 2, z], [0.13, 0.36, 0.08]), `plate at ${i}`).toBe(false);
      for (const z of [1.0, -1.32]) expect(inBox(p, [0, s.yBeam, z], [s.x, 0.052, 0.052]), `cross beam at ${i}`).toBe(false);
    }
  });
});
