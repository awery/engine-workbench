import type * as THREE from 'three';
import { Box3, Matrix4, Vector3 } from 'three';
import { describe, expect, test, vi } from 'vitest';
import { signedVolume } from '../src/core/geom';
import { TAU } from '../src/core/mathx';
import * as g from '../src/engines/tgv/model/bogie';
import * as b from '../src/engines/tgv/model/body';
import * as e from '../src/engines/tgv/model/electrics';
import * as l from '../src/engines/tgv/model/layout';
import * as p from '../src/engines/tgv/model/plant';
import { PART_TEXT } from '../src/engines/tgv/partsInfo';
import { GEAR_PERIOD, TEETH, WHEEL_R } from '../src/engines/tgv/params';
import rig from '../src/engines/tgv/view/rig.ts?raw';

/** The model of the TGV as a machine: closed solids, true measures, and moving parts that miss the fixed ones. */

vi.setConfig({ testTimeout: 60_000 });

type G = THREE.BufferGeometry;
const all = (): Record<string, G> => {
  const out: Record<string, G> = {};
  const add = (name: string, x: G | Record<string, G>) => {
    if ('attributes' in x) out[name] = x as G;
    else for (const k in x) out[`${name}.${k}`] = (x as Record<string, G>)[k];
  };
  add('hull', b.hullGeometry());
  add('glass', b.glassGeometry());
  add('lampGlass', b.lampGlassGeometry());
  add('lampBox', b.lampBoxGeometry());
  add('lamp', b.lampGeometry(0, 1));
  add('noseTrim', b.noseTrimGeometry());
  add('plough', b.ploughGeometry());
  add('fairing', b.fairingGeometry());
  add('louvres', b.louvresGeometry());
  add('floor', b.floorGeometry());
  add('bulkheads', b.bulkheadsGeometry());
  add('cab', b.cabGeometry());
  add('driver', b.driverGeometry());
  add('wheelset', g.wheelsetGeometry());
  add('wheelMarks', g.wheelMarksGeometry());
  add('axleGear', g.axleGearGeometry());
  add('cups', g.cupsGeometry());
  add('tripodShaft', g.tripodShaftGeometry());
  add('axleCase', g.axleCaseGeometry());
  add('bodyCase', g.bodyCaseGeometry());
  add('motorFrame', g.motorFrameGeometry());
  add('poles', g.polesGeometry());
  add('fieldCoils', g.fieldCoilsGeometry());
  add('armature', g.armatureGeometry());
  add('winding', g.windingGeometry());
  add('commutator', g.commutatorGeometry());
  add('brushGear', g.brushesGeometry());
  add('bogieFrame', g.bogieFrameGeometry());
  add('axleBoxes', g.axleBoxesGeometry());
  add('springs', g.springsGeometry());
  add('dampers', g.dampersGeometry());
  add('brakeBlocks', g.brakeBlocksGeometry());
  add('pivot', g.pivotGeometry());
  add('bellows', g.bellowsGeometry());
  add('motorCables', g.motorCablesGeometry());
  add('insulators', e.insulatorsGeometry());
  add('roofLine', e.roofLineGeometry());
  add('hvBreaker', e.hvBreakerGeometry());
  add('blade', e.bladeGeometry());
  add('pantoBase', e.pantoBaseGeometry());
  add('pantoLower', e.pantoLowerGeometry());
  add('pantoUpper', e.pantoUpperGeometry());
  add('pan', e.panGeometry());
  add('tank', e.tankGeometry());
  add('core', e.coreGeometry());
  add('primary', e.primaryGeometry());
  add('secondary', e.secondaryGeometry());
  add('barrier', e.barrierGeometry());
  add('terminals', e.terminalsGeometry());
  add('cooler', e.coolerGeometry());
  add('fan', e.fanGeometry());
  for (const i of [0, 1]) {
    add(`rackFrame${i}`, e.rackFrameGeometry(i));
    add(`heatSinks${i}`, e.heatSinksGeometry(i));
    for (let k = 0; k < 4; k++) add(`cells${i}${k}`, e.cellsGeometry(i, k));
    add(`rackGear${i}`, e.rackGearGeometry(i));
    add(`coil${i}`, e.smoothingCoilGeometry(l.COILS[i]));
    add(`grid${i}`, e.gridGeometry(i));
    add(`blower${i}`, e.blowerGeometry(i));
  }
  add('gridFrame', e.gridFrameGeometry());
  add('common', e.commonGeometry());
  add('compressor', e.compressorGeometry());
  add('battery', e.batteryGeometry());
  add('cables', e.cablesGeometry());
  add('roller', p.rollerGeometry());
  add('plant', p.plantGeometry());
  add('drawbar', p.drawbarGeometry());
  add('catenary', p.catenaryGeometry());
  add('platform', p.platformGeometry());
  return out;
};
const parts = all();
/** how often a part stands in the model, where it is more than once */
const TIMES: [RegExp, number][] = [
  [/^(wheelset|wheelMarks|axleGear|cups|tripodShaft|axleCase|bodyCase|motorFrame|poles|fieldCoils|armature|winding|commutator|brushGear.*|bellows|motorCables|roller)$/, 4],
  [/^(bogieFrame|axleBoxes|springs|dampers|brakeBlocks|pivot|panto.*|pan\..*)$/, 2],
];
const pointsOf = (x: G, m = new Matrix4(), step = 1): Vector3[] => {
  const a = x.attributes.position;
  const out: Vector3[] = [];
  for (let i = 0; i < a.count; i += step) out.push(new Vector3().fromBufferAttribute(a, i).applyMatrix4(m));
  return out;
};
const boxOf = (x: G): Box3 => new Box3().setFromBufferAttribute(x.attributes.position as THREE.BufferAttribute);

describe('solids', () => {
  test('every part is made of finite numbers and faces outward', () => {
    let triangles = 0;
    for (const [name, x] of Object.entries(parts)) {
      const a = x.attributes.position.array as Float32Array;
      expect(a.length, name).toBeGreaterThan(0);
      for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) throw new Error(`${name}: position ${i} is not a number`);
      expect(signedVolume(x), name).toBeGreaterThan(0);
      triangles += ((x.index ? x.index.count : x.attributes.position.count) / 3) * (TIMES.find(([r]) => r.test(name))?.[1] ?? 1);
    }
    if ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE) {
      const list = Object.entries(parts).map(([n, x]) => [n, (x.index ? x.index.count : x.attributes.position.count) / 3] as [string, number]);
      console.log('triangles', Math.round(triangles), list.sort((x, y) => y[1] - x[1]).slice(0, 14).map(([n, c]) => `${n} ${c}`).join(', '));
    }
    expect(triangles).toBeLessThan(600_000);
  });

  test('no part has a hole in its surface', () => {
    // the faces of a closed body, each as a vector as long as its area, add up to nothing
    const a = new Vector3();
    const q = new Vector3();
    const r = new Vector3();
    for (const [name, x] of Object.entries(parts)) {
      const pos = x.attributes.position as THREE.BufferAttribute;
      const at = (i: number) => (x.index ? x.index.getX(i) : i);
      const n = x.index ? x.index.count : pos.count;
      const sum = new Vector3();
      let area = 0;
      for (let i = 0; i < n; i += 3) {
        a.fromBufferAttribute(pos, at(i));
        q.fromBufferAttribute(pos, at(i + 1)).sub(a);
        r.fromBufferAttribute(pos, at(i + 2)).sub(a);
        q.cross(r);
        sum.add(q);
        area += q.length();
      }
      expect(sum.length() / area, name).toBeLessThan(2e-4);
    }
  });
});

describe('measures', () => {
  test('length, width and height are those of the train', () => {
    const hull = boxOf(parts.hull);
    expect(hull.max.z - hull.min.z).toBeGreaterThan(21.9);
    expect(hull.max.z - hull.min.z).toBeLessThan(22.4);
    expect(hull.max.x - hull.min.x).toBeCloseTo(2.814, 2);
    // 4.10 m over everything that does not move
    expect(boxOf(parts.fairing).max.y).toBeGreaterThan(3.95);
    expect(boxOf(parts.fairing).max.y).toBeLessThan(4.11);
    expect(boxOf(parts.plough).min.y).toBeGreaterThan(0.12);
  });
  test('wheelbase 3.0 m, bogies 14.0 m apart, wheels of 920 mm on the gauge', () => {
    expect(l.AXLES[1].z - l.AXLES[0].z).toBeCloseTo(3, 6);
    expect(l.BOGIES[1] - l.BOGIES[0]).toBe(14);
    expect(WHEEL_R).toBe(0.46);
    // back to back of the wheels, 1360 mm
    expect(2 * l.WHEEL.x0).toBeCloseTo(1.36, 3);
  });
  test('gears: the shafts are as far apart as the teeth need', () => {
    const D = l.DRIVE;
    const d = (x: number[], y: number[]) => Math.hypot(x[0] - y[0], x[1] - y[1]);
    expect(l.GEARS.motor + l.GEARS.body).toBeCloseTo(d(D.motor, D.shaft), 9);
    expect(l.GEARS.pinion + l.GEARS.axle).toBeCloseTo(d(D.shaft, D.axle), 9);
    // the same size of tooth on both wheels of a pair
    expect(l.GEARS.motor / TEETH.motor).toBeCloseTo(l.GEARS.body / TEETH.body, 9);
    expect(l.GEARS.pinion / TEETH.pinion).toBeCloseTo(l.GEARS.axle / TEETH.axle, 9);
  });
  test('teeth stand in gaps, and everything is back in its place after the period of the lamp', () => {
    // where the wheels touch, a tooth of one has to be half a step away from a tooth of the other
    const D = l.DRIVE;
    const pairs = [
      { a: (t: number) => -t, na: TEETH.axle, pa: D.axle, b: g.shaftAngle, nb: TEETH.pinion, pb: D.shaft },
      { a: g.shaftAngle, na: TEETH.body, pa: D.shaft, b: g.motorAngle, nb: TEETH.motor, pb: D.motor },
    ];
    for (const q of pairs)
      for (const t of [0, 0.37, 1.9, 5.2]) {
        const dir = Math.atan2(q.pb[1] - q.pa[1], -(q.pb[0] - q.pa[0]));
        const ta = ((dir - q.a(t)) * q.na) / TAU;
        const tb = ((dir + Math.PI - q.b(t)) * q.nb) / TAU;
        // both wheels turn against each other, so the phases add up
        const f = (((ta + tb) % 1) + 1) % 1;
        expect(Math.abs(f - 0.5), `at ${t}`).toBeLessThan(1e-6);
      }
    const turns = (g.motorAngle(TAU * GEAR_PERIOD) - g.motorAngle(0)) / TAU;
    expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-6);
  });
  test('the motor turns 1.934 times for each turn of the wheels', () => {
    expect(Math.abs((g.motorAngle(1) - g.motorAngle(0)) / 1)).toBeCloseTo(1.934, 2);
  });
});

describe('room', () => {
  const place = (a: { z: number; turn: number }, y = 0, z = 0): Matrix4 => {
    const m = new Matrix4().makeTranslation(0, y, z);
    if (a.turn < 0) m.premultiply(new Matrix4().makeRotationY(Math.PI));
    return m.premultiply(new Matrix4().makeTranslation(0, 0, a.z));
  };

  test('motors hang clear of the axles, the wheels, the frame and the ground', () => {
    const D = l.DRIVE;
    for (const a of l.AXLES) {
      const pts = pointsOf(parts.motorFrame, place(a, D.motor[1], D.motor[0]));
      for (const q of pts) {
        expect(Math.hypot(q.z - a.z, q.y - WHEEL_R)).toBeGreaterThan(0.12);
        expect(Math.abs(q.x)).toBeLessThan(l.WHEEL.x0 - 0.05);
        // the tubes of the bogie frame reach 0.33 m from its middle
        expect(Math.abs(q.z - a.bogie)).toBeGreaterThan(0.33);
        expect(q.y).toBeGreaterThan(0.4);
      }
    }
  });
  test('the case of the upper gears misses the axle, and that of the lower ones the motor', () => {
    const D = l.DRIVE;
    for (const q of pointsOf(parts.bodyCase)) expect(Math.hypot(q.z, q.y - WHEEL_R)).toBeGreaterThan(0.11);
    for (const q of pointsOf(parts.axleCase)) if (q.x > l.MOTOR.x0 && q.x < l.MOTOR.x1) expect(Math.hypot(q.z - D.motor[0], q.y - D.motor[1])).toBeGreaterThan(l.MOTOR.r);
    expect(boxOf(parts.axleCase).min.y).toBeGreaterThan(0.08);
  });
  test('the armature turns free between its poles, and the shaft in its joints', () => {
    const inPoles = Math.min(...pointsOf(parts.poles).map((q) => Math.hypot(q.y, q.z)));
    const out = Math.max(...pointsOf(parts.armature).filter((q) => q.x < l.MOTOR.x1 - 0.05).map((q) => Math.hypot(q.y, q.z)));
    const copper = Math.max(...pointsOf(parts.winding).map((q) => Math.hypot(q.y, q.z)));
    expect(inPoles - out).toBeGreaterThan(0.002);
    expect(inPoles - copper).toBeGreaterThan(0.002);
    const holders = Math.min(...pointsOf(parts['brushGear.holders']).map((q) => Math.hypot(q.y, q.z)));
    const commutator = Math.max(...pointsOf(parts.commutator).map((q) => Math.hypot(q.y, q.z)));
    expect(holders).toBeGreaterThan(commutator + 0.01);
    // brushes touch
    expect(Math.min(...pointsOf(parts['brushGear.brushes']).map((q) => Math.hypot(q.y, q.z))) - commutator).toBeLessThan(0.002);
    const spider = Math.max(...pointsOf(parts.tripodShaft).map((q) => Math.hypot(q.y, q.z)));
    expect(spider).toBeLessThan(0.088);
    expect(spider).toBeGreaterThan(0.06);
  });
  test('wheels stand on the rollers, their flanges inside them', () => {
    const wheel = pointsOf(parts.wheelset);
    const tread = wheel.filter((q) => Math.abs(q.x) > l.ROLLER.x0 && Math.abs(q.x) < l.WHEEL.x1 + 1e-6);
    expect(Math.max(...tread.map((q) => Math.hypot(q.y, q.z)))).toBeLessThan(WHEEL_R + 1e-6);
    const flange = wheel.filter((q) => Math.hypot(q.y, q.z) > WHEEL_R + 0.02);
    expect(Math.max(...flange.map((q) => Math.abs(q.x)))).toBeLessThan(l.ROLLER.x0);
    expect(boxOf(parts.roller).max.y).toBeCloseTo(l.ROLLER.r, 3);
  });
  test('the apparatus stays inside the skin', () => {
    const inside = Object.entries(parts).filter(([n]) => /^(tank|core|primary|secondary|cooler\.(core|frame)|rack|heatSinks|cells|coil|blower|common|compressor|battery|driver|cab\.(desk|seat|dials))/.test(n));
    expect(inside.length).toBeGreaterThan(30);
    for (const [name, x] of inside)
      for (const q of pointsOf(x, undefined, 3)) {
        const w = b.halfWidth(q.z - l.FRONT, q.y);
        expect(Math.abs(q.x), `${name} at ${q.toArray().map((c) => c.toFixed(2))}`).toBeLessThan(w - 0.02);
      }
  });
  test('the resistors stand free in the raised roof', () => {
    const roof = boxOf(parts.fairing);
    for (const i of [0, 1]) {
      const q = boxOf(parts[`grid${i}`]);
      expect(q.max.y).toBeLessThan(roof.max.y - 0.08);
      expect(q.min.y).toBeGreaterThan(3.6);
      expect(q.max.x).toBeLessThan(0.8);
    }
  });
});

describe('names', () => {
  test('every part that is explained stands in the model, and every part in the model is explained', () => {
    // tags only place a name: a part has to be put there with its geometry
    const placed = rig
      .split('\n')
      .filter((line) => !/^\s*(if \(.*\) )?tag\(/.test(line))
      .join('\n');
    for (const key of Object.keys(PART_TEXT)) expect(placed.includes(`'${key}'`), key).toBe(true);
    for (const [, key] of rig.matchAll(/\btag\([^;]*'(\w+)'\)/g)) expect(PART_TEXT, key).toHaveProperty(key);
  });
});

describe('pantographs', () => {
  test('from folded to the wire, and the arms keep their length', () => {
    for (let k = 0; k <= 10; k++) {
      const h = l.PANTO.folded + ((e.PANTO_UP - l.PANTO.folded) * k) / 10;
      const q = e.pantoPose(h);
      const end = { z: q.knee.z + l.PANTO.upper * Math.cos(q.upper), y: q.knee.y + l.PANTO.upper * Math.sin(q.upper) };
      expect(end.z).toBeCloseTo(l.PANTO.head, 6);
      expect(end.y).toBeCloseTo(h, 6);
      expect(q.knee.z).toBeGreaterThan(0.4);
      expect(q.knee.y).toBeGreaterThan(-0.06);
    }
    // the strips come to rest against the wire
    expect(l.PANTO.base + e.PANTO_UP + e.PAN_TOP).toBeCloseTo(l.WIRE_Y, 9);
  });
  test('folded they stay under 4.3 m and clear of each other and of the raised roof', () => {
    const [a, c] = l.PANTOS;
    expect(l.PANTO.base + l.PANTO.folded + e.PAN_TOP).toBeLessThan(4.3);
    const q = e.pantoPose(l.PANTO.folded);
    const reach = Math.max(q.knee.z, -l.PANTO.head) + 0.2;
    expect(a.z + a.knee * reach - (c.z + c.knee * reach)).toBeGreaterThan(0.5);
    expect(c.z - 0.24 - 0.14 - l.FAIRING.z1).toBeGreaterThan(0.1);
  });
});
