import type * as THREE from 'three';
import { Box3, CatmullRomCurve3, DoubleSide, Matrix4, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { describe, expect, test, vi } from 'vitest';
import { signedVolume } from '../src/core/geom';
import { DEG } from '../src/core/mathx';
import * as b from '../src/engines/steam/model/boiler';
import * as c from '../src/engines/steam/model/cylinders';
import * as f from '../src/engines/steam/model/frame';
import * as l from '../src/engines/steam/model/layout';
import * as r from '../src/engines/steam/model/running';
import { PHASE } from '../src/engines/steam/params';
import { CRANK, GEAR, LAP, PORT_WIDTH, ROD, ROD_INSIDE, VALVE_MID, crossheadAt, newPose, solveGear, valveAt } from '../src/engines/steam/valvegear';

/** The model as a mechanism: closed solids, and moving parts that miss the fixed ones. */

vi.setConfig({ testTimeout: 60_000 });

type G = THREE.BufferGeometry;
const all = (): Record<string, G> => {
  const out: Record<string, G> = {};
  const add = (name: string, g: G | Record<string, G>) => {
    if ('attributes' in g) out[name] = g as G;
    else for (const k in g) out[`${name}.${k}`] = (g as Record<string, G>)[k];
  };
  add('barrel', b.barrelGeometry());
  add('lagging', b.laggingGeometry());
  add('fireboxShell', b.fireboxShellGeometry());
  add('innerFirebox', b.innerFireboxGeometry());
  add('foundation', b.foundationGeometry());
  add('stays', b.staysGeometry());
  add('tubes', b.tubesGeometry());
  add('tubePlates', b.tubePlatesGeometry());
  add('grate', b.grateGeometry());
  add('arch', b.archGeometry());
  add('ashpan', b.ashpanGeometry());
  add('damper', b.damperGeometry());
  add('fireBed', b.fireBedGeometry());
  add('smokebox', b.smokeboxGeometry());
  add('smokeboxDoor', b.smokeboxDoorGeometry());
  add('rivets', b.smokeboxRivetsGeometry());
  add('blastPipe', b.blastPipeGeometry());
  add('kylchap', b.kylchapGeometry());
  add('chimney', b.chimneyGeometry());
  add('blower', b.blowerGeometry());
  add('header', b.headerGeometry());
  add('elements', b.elementsGeometry());
  add('dryPipe', b.dryPipeGeometry());
  add('regulator', b.regulatorGeometry());
  add('regulatorRod', b.regulatorRodGeometry());
  add('dome', b.domeGeometry());
  add('safetyValve', b.safetyValveGeometry());
  add('whistle', b.whistleGeometry());
  add('clack', b.clackGeometry(1));
  add('clackLeft', b.clackGeometry(-1));
  add('plugs', b.plugsGeometry());
  add('glass', b.glassGeometry());
  add('cylinderRight', c.outsideCylinderGeometry(1));
  add('cylinderLeft', c.outsideCylinderGeometry(-1));
  add('cylinderInside', c.insideCylinderGeometry());
  add('covers', c.coversGeometry());
  add('chestCovers', c.chestCoversGeometry());
  add('cocks', c.cocksGeometry(1));
  add('cocksInside', c.insideCocksGeometry());
  add('piston', c.pistonGeometry(l.PISTON_REACH));
  add('valve', c.valveGeometry(0.7, 0.75));
  add('steamPipes', c.steamPipesGeometry());
  add('exhaustPipes', c.exhaustPipesGeometry());
  add('longLever', c.longLeverGeometry());
  add('equalLever', c.equalLeverGeometry());
  add('leverPivot', c.leverPivotGeometry());
  for (const k of [0, 1, 2]) add(`axle${k}`, r.coupledAxleGeometry(k));
  add('bogieAxle', r.smallAxleGeometry('bogie'));
  add('carryingAxle', r.smallAxleGeometry('carrying'));
  add('couplingRods', r.couplingRodsGeometry());
  add('connectingRod', r.connectingRodGeometry());
  add('insideRod', r.insideRodGeometry());
  add('crossheadRight', r.crossheadGeometry(1));
  add('crossheadLeft', r.crossheadGeometry(-1));
  add('crossheadInside', r.crossheadGeometry(0));
  add('slideBars', r.slideBarsGeometry());
  add('eccentricRod', r.eccentricRodGeometry());
  add('radiusRod', r.radiusRodGeometry());
  add('die', r.dieGeometry(1));
  add('link', r.linkGeometry(1));
  add('linkLeft', r.linkGeometry(-1));
  add('combinationLever', r.combinationLeverGeometry(1));
  add('unionLink', r.unionLinkGeometry());
  add('spindleHead', r.spindleHeadGeometry());
  add('spindleGuide', r.spindleGuideGeometry(1));
  add('liftingArm', r.liftingArmGeometry());
  add('liftingBlock', r.liftingBlockGeometry(1));
  add('weighshaft', r.weighshaftGeometry());
  add('weighshaftBearings', r.weighshaftBearingsGeometry());
  add('motionBracket', r.motionBracketGeometry(1));
  add('motionBracketLeft', r.motionBracketGeometry(-1));
  add('brakes', r.brakeGeometry());
  add('springs', r.springsGeometry());
  add('sandPipes', r.sandPipesGeometry());
  add('bogie', r.bogieFrameGeometry());
  add('frames', f.framesGeometry());
  add('bufferBeam', f.bufferBeamGeometry());
  add('boards', f.boardsGeometry());
  add('lamps', f.lampsGeometry());
  add('handrails', f.handrailsGeometry());
  add('cab', f.cabGeometry());
  add('backhead', f.backheadGeometry());
  add('fireDoor', f.fireDoorGeometry(1));
  add('injectors', f.injectorsGeometry());
  add('roller', f.rollerGeometry());
  add('plantBrakes', f.plantBrakesGeometry());
  add('plant', f.plantGeometry());
  add('drawbar', f.drawbarGeometry());
  add('platform', f.platformGeometry());
  add('tank', f.tankGeometry());
  return out;
};
const parts = all();

/** Points of a mesh, thinned, in the coordinates of the locomotive. */
const pointsOf = (g: G, m = new Matrix4(), step = 1): Vector3[] => {
  const p = g.attributes.position;
  const out: Vector3[] = [];
  for (let i = 0; i < p.count; i += step) out.push(new Vector3().fromBufferAttribute(p, i).applyMatrix4(m));
  return out;
};
const boxOf = (g: G): Box3 => new Box3().setFromBufferAttribute(g.attributes.position as THREE.BufferAttribute);

describe('solids', () => {
  test('every part is made of finite numbers and faces outward', () => {
    let triangles = 0;
    for (const [name, g] of Object.entries(parts)) {
      const a = g.attributes.position.array as Float32Array;
      expect(a.length, name).toBeGreaterThan(0);
      for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) throw new Error(`${name}: position ${i} is not a number`);
      expect(signedVolume(g), name).toBeGreaterThan(0);
      triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
    }
    expect(triangles).toBeLessThan(900_000);
  });

  test('no part has a hole in its surface', () => {
    // the faces of a closed body, each as a vector as long as its area, add up to nothing
    const a = new Vector3();
    const p = new Vector3();
    const q = new Vector3();
    for (const [name, g] of Object.entries(parts)) {
      const pos = g.attributes.position as THREE.BufferAttribute;
      const at = (i: number) => (g.index ? g.index.getX(i) : i);
      const n = g.index ? g.index.count : pos.count;
      const sum = new Vector3();
      let area = 0;
      for (let i = 0; i < n; i += 3) {
        a.fromBufferAttribute(pos, at(i));
        p.fromBufferAttribute(pos, at(i + 1)).sub(a);
        q.fromBufferAttribute(pos, at(i + 2)).sub(a);
        p.cross(q);
        area += p.length();
        sum.add(p);
      }
      expect(sum.length() / area, name).toBeLessThan(1e-3);
    }
  });
});

describe('size', () => {
  test('it has the measures of an A3', () => {
    const length = boxOf(parts['drawbar.bar']).min.z; // drag box
    expect(length).toBeLessThan(7.5);
    expect(boxOf(parts['bufferBeam.steel']).min.z).toBeCloseTo(-7.76, 1);
    expect(boxOf(parts['chimney.outer']).max.y).toBeCloseTo(3.99, 2);
    expect(boxOf(parts['cab.roof']).max.y).toBeLessThan(4.0);
    const w = boxOf(parts['axle1.steel']);
    expect(w.max.y - w.min.y).toBeGreaterThan(2.03);
    expect(w.max.y - w.min.y).toBeLessThan(2.11);
    // within the British loading gauge: 9 ft at the platforms
    for (const n of ['cab.sheets', 'boards.boards', 'covers', 'lagging.firebox']) expect(boxOf(parts[n]).max.x, n).toBeLessThan(1.372);
    // 164 tubes, of which 43 large
    expect(b.TUBES.flues.length).toBe(43);
    expect(b.TUBES.small.length).toBe(121);
    // tubes 19 ft long
    expect(l.BOILER.tubePlateBack - l.BOILER.tubePlateFront).toBeCloseTo(5.79, 2);
  });

  test('the heating surface is that of the drawings', () => {
    const L = l.BOILER.tubePlateBack - l.BOILER.tubePlateFront;
    const tubes = [...b.TUBES.flues, ...b.TUBES.small].reduce((s, t) => s + 2 * Math.PI * t.r * L, 0);
    // 2,477 sq ft of flues and tubes; the grate 41.25 sq ft
    expect(tubes).toBeGreaterThan(0.9 * 230);
    expect(tubes).toBeLessThan(1.1 * 230);
    const [z0, z1] = l.FIREBOX.box;
    expect(2 * l.FIREBOX.halfBox * (z1 - z0)).toBeGreaterThan(3.6);
    expect(2 * l.FIREBOX.halfBox * (z1 - z0)).toBeLessThan(4.0);
  });

  test('no tube touches another, and all are in the plate', () => {
    const t = [...b.TUBES.flues, ...b.TUBES.small];
    const ch = l.FIREBOX.chamber;
    for (let i = 0; i < t.length; i++) {
      expect(Math.hypot(t[i].x, t[i].y - ch.y) + t[i].r).toBeLessThan(ch.r - 0.01);
      expect(t[i].y + t[i].r).toBeLessThan(l.FIREBOX.crown - 0.02);
      for (let j = 0; j < i; j++) expect(Math.hypot(t[i].x - t[j].x, t[i].y - t[j].y), `${i} ${j}`).toBeGreaterThan(t[i].r + t[j].r + 0.008);
    }
  });
});

describe('fits', () => {
  test('the boiler clears the wheels, the running boards and the levers under the smokebox', () => {
    for (const z of l.AXLES) {
      const rr = l.shellRadius(z) + l.BOILER.lagging;
      const y = l.BOILER.y - Math.sqrt(rr * rr - l.WHEEL.x0 ** 2);
      expect(y).toBeGreaterThan(1.016 + l.WHEEL.flange + 0.02);
    }
    expect(boxOf(parts['axle2.steel']).max.z + l.AXLES[2]).toBeLessThan(l.FIREBOX.shell[0] - 0.6);
    expect(l.BOILER.y - l.BOILER.smokebox.r).toBeGreaterThan(l.BOARD.front + 0.15);
  });

  test('water stands round every part of the inner firebox', () => {
    const outer = l.BOILER.rBack - l.BOILER.plate;
    for (const p of pointsOf(parts.innerFirebox, undefined, 3)) {
      if (p.z > l.FIREBOX.shell[0]) continue;
      expect(Math.hypot(p.x, p.y - l.BOILER.y)).toBeLessThan(outer - 0.06);
    }
    // the plugs in the crown come dry just below the bottom of the glass
    expect(l.waterY(-0.3)).toBeCloseTo(l.FIREBOX.crown, 1);
    expect(l.waterY(1)).toBeLessThan(l.DRY_LIMIT);
  });

  test('pistons stop short of the covers', () => {
    const h = l.CYL.piston / 2;
    expect(l.CYL.z).toBeCloseTo(-(ROD + l.PISTON_REACH), 6);
    expect(CRANK + h).toBeLessThan(l.CYL.half - 0.005);
    // and the clearance is no more than the simulation has
    expect(l.CYL.half - CRANK - h).toBeLessThan(0.056);
  });

  test('nothing reaches into the inside cylinder, where the piston runs', () => {
    const mid = l.onIncline(l.INSIDE.s);
    for (const name of ['exhaustPipes', 'blastPipe', 'smokebox.saddle', 'smokebox.shell', 'steamPipes']) {
      let nearest = Infinity;
      for (const p of pointsOf(parts[name])) {
        p.sub(new Vector3(0, mid.y, mid.z)).applyAxisAngle(new Vector3(1, 0, 0), -l.INCLINE);
        if (Math.abs(p.z) < l.CYL.half + l.CYL.cover) nearest = Math.min(nearest, Math.hypot(p.x, p.y));
      }
      expect(nearest, name).toBeGreaterThan(l.CYL.r + l.CYL.wall);
    }
  });

  test('used steam has an open way from the chests to both blast nozzles', () => {
    const mids = (l.BOILER.chimney.z[0] + l.BOILER.chimney.z[1]) / 2;
    const metal = [parts.exhaustPipes, parts.blastPipe].map((g) => new Mesh(g, new MeshBasicMaterial({ side: DoubleSide })));
    const hits = (from: Vector3, to: Vector3): number => new Raycaster(from, to.clone().sub(from).normalize(), 0, from.distanceTo(to)).intersectObjects(metal).length;
    for (const k of [0, 1, 2]) {
      for (const end of [-1, 1]) {
        const way = new CatmullRomCurve3(c.exhaustPath(k, end), false, 'centripetal').getPoints(40);
        for (let i = 1; i < way.length; i++) expect(hits(way[i - 1], way[i]), `pipe ${k} ${end} at ${i}`).toBe(0);
      }
    }
    for (const z of l.BOILER.chimney.z) {
      const way = [new Vector3(0, 1.94, mids), new Vector3(0, b.BLAST.base + 0.12, mids + (z - mids) * 0.42), new Vector3(0, b.BLAST.nozzle - 0.1, z), new Vector3(0, b.BLAST.nozzle + 0.02, z)];
      for (let i = 1; i < way.length; i++) expect(hits(way[i - 1], way[i]), `nozzle ${z} at ${i}`).toBe(0);
    }
  });

  test('what the valve uncovers is what the simulation lets in', () => {
    expect(l.PORT.out - l.PORT.in).toBeCloseTo(PORT_WIDTH, 6);
    const v = boxOf(parts['valve.heads']);
    // inner edge of the front head, standing in the middle, covers the port by the lap
    const p = pointsOf(parts['valve.heads']).filter((q) => q.z < 0 && Math.hypot(q.x, q.y) > 0.09);
    const inner = Math.max(...p.map((q) => q.z));
    expect(-l.PORT.in - inner).toBeCloseTo(-LAP, 5);
    expect(v.min.z).toBeCloseTo(-l.PORT.out, 5);
    expect(v.max.z + 0.076).toBeLessThan(l.CYL.chest);
  });

  test('the spindle meets the combination lever: the valve stands in the middle of its chest on average', () => {
    expect(l.VALVE_REACH).toBeCloseTo(VALVE_MID - l.CYL.z, 6);
    expect(l.VALVE_REACH).toBeGreaterThan(l.CYL.chest + 0.15);
  });
});

describe('motion', () => {
  const pose = newPose();
  const turn = (fn: (deg: number) => void, step = 10) => {
    for (let a = 0; a < 360; a += step) fn(a);
  };

  test('the coupling rods stay between wheels and connecting rods, and above the rail', () => {
    const g = boxOf(parts['couplingRods.rods']);
    expect(l.PLANE.coupling.x + g.min.x).toBeGreaterThan(l.WHEEL.hub);
    expect(l.PLANE.coupling.x + g.max.x).toBeLessThan(l.PLANE.main.x - l.PLANE.main.h);
    expect(1.016 - CRANK + g.min.y).toBeGreaterThan(0.3);
  });

  test('the inside rod clears the leading axle, its own crank turns between the frames', () => {
    const axle = { z: l.AXLES[0], y: 1.016, r: 0.108 };
    const pts = pointsOf(parts['insideRod.rod'], undefined, 5);
    let least = 9;
    turn((deg) => {
      const a = deg * DEG;
      const cross = l.onIncline(crossheadAt(a, ROD_INSIDE));
      // the pin is a crank's length from the axle, turned back by the slope of the cylinder
      const w = a - l.INCLINE;
      const pin = { z: -CRANK * Math.cos(w), y: 1.016 - CRANK * Math.sin(w) };
      expect(Math.hypot(pin.z - cross.z, pin.y - cross.y)).toBeCloseTo(ROD_INSIDE, 4);
      const phi = Math.atan2(-(pin.y - cross.y), pin.z - cross.z);
      const m = new Matrix4().makeRotationX(phi).setPosition(0, cross.y, cross.z);
      for (const p of pts) {
        const q = p.clone().applyMatrix4(m);
        least = Math.min(least, Math.hypot(q.z - axle.z, q.y - axle.y) - axle.r);
      }
    });
    expect(least).toBeGreaterThan(0.012);
    expect(boxOf(parts['insideRod.rod']).max.x).toBeLessThan(0.092);
  });

  test('the outside gear keeps clear of rods, wheels and brackets', () => {
    const arm = l.WEIGHSHAFT;
    for (const s of [-1, -0.5, 0, 0.5, 1])
      turn((deg) => {
        solveGear(deg * DEG, s, pose);
        // the tail of the radius rod reaches the lifting arm, and does not strike the weighshaft
        const dz = pose.die.z - pose.top.z;
        const dy = pose.die.y - pose.top.y;
        const L = Math.hypot(dz, dy);
        const tail = { z: pose.die.z + (dz / L) * (r.RADIUS_TAIL + 0.02), y: pose.die.y + (dy / L) * (r.RADIUS_TAIL + 0.02) };
        expect(Math.hypot(tail.z - arm.z, tail.y - arm.y) - 0.021).toBeGreaterThan(0.04);
        // the link stays under the running board
        expect(pose.die.y + 0.05).toBeLessThan(l.BOARD.y - 0.02);
        // foot of the combination lever clears the ground equipment, its middle stays on the spindle
        expect(pose.low.y).toBeGreaterThan(0.6);
        expect(pose.valve.y).toBeCloseTo(GEAR.valveY, 6);
      });
  });

  test('the crosshead stays on its bars and between cylinder and link', () => {
    const [front, back] = [-(ROD + CRANK), -(ROD - CRANK)];
    const bars = r.BARS;
    expect(front - 0.2).toBeGreaterThan(l.CYL.z + bars.from);
    expect(back + 0.2).toBeLessThan(l.CYL.z + bars.to);
    // the combination lever swings between the gland of the cylinder and the crosshead
    // (its foot goes in under the cover's edge)
    const flange = { r: l.CYL.r + l.CYL.wall + 0.024, z: l.CYL.z + l.CYL.half + 0.03 };
    const nuts = { r: l.CYL.r + l.CYL.wall + 0.016, z: l.CYL.z + l.CYL.half + 0.047 };
    const side = l.PLANE.gear.x - l.PLANE.gear.h - l.CYL.x;
    turn((deg) => {
      for (const s of [-1, 0, 1]) {
        solveGear(deg * DEG, s, pose);
        for (let k = 0; k <= 30; k++) {
          const z = pose.low.z + ((pose.top.z - pose.low.z) * k) / 30 - 0.03 - 0.02 * Math.min(1, k / 26);
          const y = pose.low.y + ((pose.top.y - pose.low.y) * k) / 30 + (k ? 0 : 0.03);
          const d = Math.hypot(side, y - 1.016);
          for (const f of [flange, nuts]) if (d < f.r) expect(z, `${deg} deg, point ${k}`).toBeGreaterThan(f.z + 0.002);
        }
      }
    });
  });

  test('the cylinders stand between the wheels of the bogie', () => {
    const wheel = l.BOGIE.r + 0.028;
    const R = l.CYL.r + l.CYL.wall + 0.026;
    // the part of the flange that reaches in as far as the wheel
    const off = l.CYL.x - l.BOGIE.x1;
    for (const [z, face] of [
      [l.BOGIE.z[0], l.CYL.z - l.CYL.half - 0.05],
      [l.BOGIE.z[1], l.CYL.z + l.CYL.half + 0.05],
    ])
      for (let y = 1.016 - Math.sqrt(R * R - off * off); y < l.BOGIE.r + wheel; y += 0.01) {
        const reach = Math.sqrt(wheel * wheel - (y - l.BOGIE.r) ** 2);
        expect(Math.abs(face - z)).toBeGreaterThan(reach + 0.02);
      }
    expect(l.CYL.z - l.CYL.chest - 0.085).toBeGreaterThan(l.LEVERS.z + 0.076 + 0.05);
  });

  test('the levers in front give the inside valve its motion', () => {
    const L = l.LEVERS;
    // twice as long on one side of the pin as on the other; equal arms on the other lever
    expect((L.right - L.pivot) / (L.pivot - L.equal)).toBeCloseTo(2, 6);
    expect(L.inside - L.equal).toBeCloseTo(L.equal - L.left, 6);
    turn((deg) => {
      const vR = valveAt(deg * DEG + PHASE[0], 1);
      const vL = valveAt(deg * DEG + PHASE[2], 1);
      const mid = -vR / 2;
      const inside = 2 * mid - vL;
      expect(inside).toBeCloseTo(-(vR + vL), 9);
      // no lever leans more than a few degrees
      expect(Math.abs(vR) / (L.right - L.pivot)).toBeLessThan(0.1);
    });
  });
});
