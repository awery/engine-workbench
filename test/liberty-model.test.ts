import type * as THREE from 'three';
import { Box3, Color, Line3, Matrix4, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { describe, expect, test, vi } from 'vitest';
import type { Cutaway } from '../src/core/Cutaway';
import { signedVolume } from '../src/core/geom';
import { MaterialKit } from '../src/core/materials';
import type { BenchContext } from '../src/core/types';
import { GEAR, STROKE, crossheadAt, liftAt } from '../src/engines/liberty/linkgear';
import * as c from '../src/engines/liberty/model/cylinders';
import * as f from '../src/engines/liberty/model/frame';
import * as l from '../src/engines/liberty/model/layout';
import * as p from '../src/engines/liberty/model/plant';
import * as r from '../src/engines/liberty/model/running';
import { VALVES } from '../src/engines/liberty/params';
import { LibertySim } from '../src/engines/liberty/sim';
import { poseControls, poseMotion } from '../src/engines/liberty/view/pose';
import { buildRig } from '../src/engines/liberty/view/rig';

/** The model as a mechanism: closed solids, and moving parts that miss the fixed ones. */

vi.setConfig({ testTimeout: 60_000 });

type G = THREE.BufferGeometry;
const all = (): Record<string, G> => {
  const out: Record<string, G> = {};
  const add = (name: string, g: G | Record<string, G>) => {
    if ('attributes' in g) out[name] = g as G;
    else for (const k in g) out[`${name}.${k}`] = (g as Record<string, G>)[k];
  };
  for (const k of [0, 1, 2]) {
    add(`cylinder${k}`, c.cylinderGeometry(k));
    add(`liner${k}`, c.linerGeometry(k));
    add(`cover${k}`, c.coverGeometry(k));
    add(`piston${k}`, c.pistonGeometry(k));
    add(`valve${k}`, c.valveGeometry(k));
    add(`eccentrics${k}`, r.eccentricsGeometry(k));
    add(`crosshead${k}`, r.crossheadGeometry(k));
    add(`columnFront${k}`, f.columnGeometry(1, k));
    add(`columnBack${k}`, f.columnGeometry(-1, k));
    add(`guide${k}`, f.guideGeometry(k));
  }
  for (const k of [0, 1, 2, 3]) add(`chestSteam${k}`, c.chestSteamGeometry(k));
  add('chestCovers', c.chestCoversGeometry());
  add('glands', c.glandsGeometry());
  add('relief', c.reliefValvesGeometry());
  add('lagging', c.laggingGeometry());
  add('exhaustPipe', c.exhaustPipeGeometry());
  add('steamPipe', c.steamPipeGeometry());
  add('valves', c.valvesGeometry());
  add('bypass', c.bypassGeometry());
  add('drains', c.drainsGeometry());
  add('crankshaft', r.crankshaftGeometry());
  add('tailShaft', r.tailShaftGeometry());
  add('propeller', r.propellerGeometry());
  add('connectingRod', r.connectingRodGeometry());
  add('eccentricRodAhead', r.eccentricRodGeometry(1));
  add('eccentricRodAstern', r.eccentricRodGeometry(-1));
  add('link', r.linkGeometry());
  add('linkBlock', r.linkBlockGeometry());
  add('dragLink', r.dragLinkGeometry());
  add('reverseShaft', r.reverseShaftGeometry());
  add('armPin', r.armPinGeometry());
  add('reachRod', r.reachRodGeometry());
  add('beam', r.beamGeometry());
  add('beamPivot', r.beamPivotGeometry());
  add('hanger', r.hangerGeometry(l.BEAM.link, l.BEAM.linkZ0, l.BEAM.linkZ1));
  add('pumpRods', r.pumpRodsGeometry());
  add('bedplate', f.bedplateGeometry());
  add('bearings', f.mainBearingsGeometry());
  add('brackets', f.bracketsGeometry());
  add('reverseWheel', f.reverseWheelGeometry());
  add('reverseEngine', f.reverseEngineGeometry());
  add('turningEngine', f.turningEngineGeometry());
  add('thrustBlock', f.thrustBlockGeometry());
  add('stern', f.sternGeometry());
  add('doubleBottom', f.doubleBottomGeometry());
  add('platform', f.platformGeometry());
  add('condenser', p.condenserGeometry());
  add('condenserTubes', p.condenserTubesGeometry());
  add('condensate', p.condensateGeometry());
  add('airPump', p.airPumpGeometry());
  add('pumpPipes', p.pumpPipesGeometry());
  add('circulatingPump', p.circulatingPumpGeometry());
  add('seaPipes', p.seaPipesGeometry());
  add('throttleGear', p.throttleGearGeometry());
  add('reversingLever', p.reversingLeverGeometry());
  add('telegraph', p.telegraphGeometry());
  add('gaugeBoard', p.gaugeBoardGeometry());
  add('oilers', p.oilersGeometry());
  return out;
};
const parts = all();
const boxOf = (g: G): Box3 => new Box3().setFromBufferAttribute(g.attributes.position as THREE.BufferAttribute);

describe('solids', () => {
  test('every part is made of finite numbers and faces outward', () => {
    let triangles = 0;
    for (const [name, g] of Object.entries(parts)) {
      const a = g.attributes.position.array as Float32Array;
      expect(a.length, name).toBeGreaterThan(0);
      for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) throw new Error(`${name}: position ${i} is not a number`);
      expect.soft(signedVolume(g), name).toBeGreaterThan(0);
      triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
    }
    expect(triangles).toBeLessThan(700_000);
  });

  test('no part has a hole in its surface', () => {
    // the faces of a closed body, each as a vector as long as its area, add up to nothing
    const a = new Vector3();
    const q = new Vector3();
    const s = new Vector3();
    for (const [name, g] of Object.entries(parts)) {
      const pos = g.attributes.position as THREE.BufferAttribute;
      const at = (i: number) => (g.index ? g.index.getX(i) : i);
      const n = g.index ? g.index.count : pos.count;
      const sum = new Vector3();
      let area = 0;
      for (let i = 0; i < n; i += 3) {
        a.fromBufferAttribute(pos, at(i));
        q.fromBufferAttribute(pos, at(i + 1)).sub(a);
        s.fromBufferAttribute(pos, at(i + 2)).sub(a);
        q.cross(s);
        area += q.length();
        sum.add(q);
      }
      expect.soft(sum.length() / area, name).toBeLessThan(1e-3);
    }
  });
});

/** The whole engine as the view puts it together, without a screen to draw on. */
async function assemble() {
  const nothing = (): void => {};
  const pen = new Proxy({} as Record<string, unknown>, {
    get: (_, k) => (k === 'measureText' ? () => ({ width: 10 }) : String(k).endsWith('Gradient') ? () => ({ addColorStop: nothing }) : nothing),
    set: () => true,
  });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => pen, style: {}, setAttribute: nothing, width: 1, height: 1 }) });
  const sim = new LibertySim();
  const names = new Map<THREE.Object3D, string>();
  const cutaway = { register: nothing, planes: [] } as unknown as Cutaway;
  const ctx = {
    cutaway,
    progress: async () => {},
    parts: { add: (o: THREE.Object3D, info: { id: string }) => names.set(o, info.id), addLabel: nothing },
    stage: { ink: new Color() },
  } as unknown as BenchContext;
  const kit = new MaterialKit(cutaway);
  const rig = await buildRig(ctx, kit, sim);
  vi.unstubAllGlobals();
  const meshes: { part: string; mesh: THREE.Mesh; bvh: MeshBVH; box: Box3 }[] = [];
  rig.model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    // steam and water are drawn in plain colours: they are no obstacle
    if (!mesh.isMesh || (mesh.material as THREE.Material).type === 'MeshBasicMaterial') return;
    let owner: THREE.Object3D | null = mesh;
    while (owner && !names.has(owner)) owner = owner.parent;
    mesh.geometry.computeBoundingBox();
    const bvh = new MeshBVH(mesh.geometry);
    (mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = bvh;
    meshes.push({ part: owner ? names.get(owner)! : '', mesh, bvh, box: new Box3() });
  });
  return { sim, rig, kit, meshes };
}
let assembled: ReturnType<typeof assemble> | undefined;

describe('mechanism', () => {
  /** Parts that are fitted into each other: pins in their eyes, sheaves on their shaft, rods in their glands. */
  const FITTED = new Set(['crankshaft+eccentrics', 'crosshead+pistonRod', 'connectingRod+crosshead', 'crankshaft+tailShaft', 'airPump+beam', 'brackets+reverseShaft', 'chestCovers+valveRod']);
  /** Machines whose own small parts stand on their own spindles. */
  const OWN = new Set(['beam', 'circulatingPump', 'reversingEngine', 'turningEngine', 'reversingLever', 'stopValve', 'telegraph', 'throttleGear']);

  test.each([0, 1, 2, 3])('the moving parts miss each other and the fixed ones, quarter %i of the turn', async (quarter) => {
    const { sim, rig, meshes } = await (assembled ??= assemble());
    const pose = (a: number) => {
      poseMotion(rig, sim, a);
      poseControls(rig, sim, 0, { turning: a, pump: a });
      rig.root.updateMatrixWorld(true);
    };
    // whatever changes place between two poses moves
    sim.gear = 1;
    pose(0.3);
    const first = meshes.map((m) => m.mesh.matrixWorld.clone());
    sim.gear = -0.6;
    pose(2.1);
    const moves = meshes.map((m, i) => !m.mesh.matrixWorld.equals(first[i]));
    expect(moves.filter(Boolean).length).toBeGreaterThan(50);
    expect(moves.filter((m) => !m).length).toBeGreaterThan(40);

    const hits = new Set<string>();
    const line = new Line3();
    const into = new Matrix4();
    for (const gear of [1, 0.5, -1])
      for (let i = 0; i < 3; i++) {
        sim.gear = gear;
        pose(((quarter + (i + 0.13) / 3) / 4) * Math.PI * 2);
        for (const m of meshes) m.box.copy(m.mesh.geometry.boundingBox!).applyMatrix4(m.mesh.matrixWorld);
        for (let a = 0; a < meshes.length; a++)
          for (let b = a + 1; b < meshes.length; b++) {
            const A = meshes[a];
            const B = meshes[b];
            if ((!moves[a] && !moves[b]) || A.mesh.parent === B.mesh.parent || !A.box.intersectsBox(B.box)) continue;
            const pair = [A.part, B.part].sort().join('+');
            if (FITTED.has(pair) || (A.part === B.part && OWN.has(A.part)) || hits.has(pair)) continue;
            into.copy(A.mesh.matrixWorld).invert().multiply(B.mesh.matrixWorld);
            if (A.bvh.bvhcast(B.bvh, into, { intersectsTriangles: (p, q) => p.intersectsTriangle(q, line, true) })) hits.add(pair);
          }
      }
    expect([...hits]).toEqual([]);
  });

  test('the pictures on the plates and dials are released with the materials', async () => {
    const { rig, kit } = await (assembled ??= assemble());
    const pictures = new Set<THREE.Texture>();
    rig.root.traverse((o) => {
      const map = ((o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined)?.map;
      if (map) pictures.add(map);
    });
    expect(pictures.size, 'the telegraph and five gauges').toBe(6);
    const released = new Set<THREE.Texture>();
    for (const t of pictures) t.addEventListener('dispose', () => released.add(t));
    kit.dispose();
    expect(released.size).toBe(6);
  });

  test('the pistons come close to the covers and never touch them', () => {
    expect(crossheadAt(0) - crossheadAt(Math.PI)).toBeCloseTo(STROKE, 6);
    for (const k of [0, 1, 2]) {
      const piston = boxOf(parts[`piston${k}.piston`]);
      const above = l.CYL.cover - (crossheadAt(0) + piston.max.y);
      const below = crossheadAt(Math.PI) + piston.min.y - l.CYL.bottom;
      for (const gap of [above, below]) {
        expect(gap, `cylinder ${k}`).toBeGreaterThan(0.005);
        expect(gap, `cylinder ${k}`).toBeLessThan(0.05);
      }
      // the nut on the rod goes into the hollow of the cover
      const nut = l.CYL.cover + 0.125 - (crossheadAt(0) + boxOf(parts[`piston${k}.rod`]).max.y);
      expect(nut, `nut ${k}`).toBeGreaterThan(0.005);
      // and nothing is wider than the bore
      for (const name of ['piston', 'rings']) expect(boxOf(parts[`piston${k}.${name}`]).max.x, name).toBeLessThan(l.CYL.r[k]);
    }
  });

  test('the valves are cut to the laps the simulation counts with', () => {
    for (const k of [0, 1, 2]) {
      const V = VALVES[k];
      const middle = l.CHEST.y - GEAR.block;
      const valve = boxOf(parts[`valve${k}.valve`]);
      const edge = valve.max.y - middle - (k === 0 ? 0.02 : 0);
      const far = l.CHEST.port[k] + V.port;
      expect(edge - far, `valve ${k}`).toBeCloseTo(V.type === 'out' ? V.lap : V.exhaustLap, 4);
      // the travel opens the port and never carries the valve into the ends of its chest
      let most = 0;
      let least = 0;
      for (let i = 0; i < 72; i++) {
        const lift = liftAt((i / 72) * 2 * Math.PI, 1, V.type);
        most = Math.max(most, lift);
        least = Math.min(least, lift);
      }
      expect(most, `valve ${k}`).toBeGreaterThan(V.lap + 0.6 * V.port);
      expect(-least, `valve ${k}`).toBeGreaterThan(V.lap + 0.6 * V.port);
      expect(middle + GEAR.block + valve.max.y - middle + most, `valve ${k}`).toBeLessThan(l.CYL.top);
      expect(middle + GEAR.block + valve.min.y - middle + least, `valve ${k}`).toBeGreaterThan(l.CHEST.bottom);
    }
  });
});
