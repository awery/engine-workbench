import * as THREE from 'three';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { MaterialKit } from '../src/core/materials';
import type { BenchContext, EngineDefinition, EngineInstance, EngineSim } from '../src/core/types';
import { Workbench } from '../src/core/Workbench';
import { RigKit } from '../src/engines/shared/rigkit';

/**
 * Putting engines on the bench and taking them off it again, with a stand-in
 * for the 3D stage: nothing here needs a graphics card.
 */

vi.mock('../src/core/Stage', () => ({
  DEFAULT_BACKDROP: '#12161b',
  Stage: class {
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera();
    renderer = { domElement: { addEventListener() {}, height: 600 } };
    onResolution = (): void => {};
    settle(): void {}
    jumpTo(): void {}
    render(): void {}
  },
}));

/** Draws the next frame, as the browser would. */
let nextFrame: (now: number) => void = () => {};
beforeAll(() => vi.stubGlobal('requestAnimationFrame', (fn: (now: number) => void) => ((nextFrame = fn), 1)));
afterAll(() => vi.unstubAllGlobals());

const sim = (): EngineSim => ({ inputs: {}, outputs: {}, faults: {}, time: 0, setInput() {}, trigger() {}, setFault() {}, step() {}, drainEvents: () => [], reset() {} });

interface Made {
  disposed: boolean;
  material: THREE.MeshPhysicalMaterial;
}

/** An engine of one part, which puts something into each of the services of the bench. */
function engine(id: string, made: Made[] = [], create?: EngineDefinition['create']): EngineDefinition {
  const build = async (ctx: BenchContext): Promise<EngineInstance> => {
    const root = new THREE.Group();
    const kit = new MaterialKit(ctx.cutaway);
    const rig = new RigKit<EngineSim>(ctx, kit, sim(), root, { block: { name: `Block of ${id}`, system: 'Test', description: '' } }, () => 300);
    const material = rig.M('steel');
    ctx.flows.addPath({ group: id, points: [new THREE.Vector3(), new THREE.Vector3(1, 0, 0)], count: 4 });
    await ctx.progress('Casting the block');
    rig.part(rig.mesh(new THREE.BoxGeometry(), material), 'block', id);
    await ctx.progress('Fitting it');
    const it: Made = { disposed: false, material };
    made.push(it);
    return {
      sim: rig.sim,
      view: {
        root,
        flowGroups: [],
        cutPresets: [],
        options: [],
        cameraHome: { position: [1, 1, 1], target: [0, 0, 0] },
        thermalRange: [0, 800],
        setThermalView: (on) => rig.setThermalView(on),
        update: () => rig.updateThermal([0, 800]),
        dispose: () => void (it.disposed = true),
      },
    };
  };
  return { id, name: id, category: 'automotive', fuel: 'petrol', summary: '', specs: [], status: 'available', create: create ?? build };
}

describe('the workbench', () => {
  let bench: Workbench;
  let events: string[];
  beforeEach(() => {
    bench = new Workbench({} as HTMLElement);
    events = [];
    bench.on('loading', (d) => events.push(`loading ${d.id}`));
    bench.on('loaded', () => events.push(`loaded ${bench.definition!.id}`));
    bench.on('failed', (d) => events.push(`failed ${d.id}`));
  });
  const flowGroups = (): string[] => bench.flows.paths.map((p) => p.group);

  test('puts an engine on in place of another', async () => {
    const made: Made[] = [];
    await bench.load(engine('a', made));
    await bench.load(engine('b', made));
    expect(events).toEqual(['loading a', 'loaded a', 'loading b', 'loaded b']);
    expect(made.map((m) => m.disposed)).toEqual([true, false]);
    expect(flowGroups()).toEqual(['b']);
    expect(bench.parts.get('a')).toBeUndefined();
  });

  test('keeps nothing of an engine that was still being put together when another was picked', async () => {
    const first = bench.load(engine('a'));
    await new Promise((r) => setTimeout(r, 5));
    expect(flowGroups(), 'the first has begun').toEqual(['a']);
    const second = bench.load(engine('b'));
    await Promise.all([first, second]);
    expect(events).toEqual(['loading a', 'loading b', 'loaded b']);
    expect(bench.definition?.id).toBe('b');
    expect(flowGroups()).toEqual(['b']);
    expect(bench.parts.get('a')).toBeUndefined();
    expect(bench.parts.get('b')?.name).toBe('Block of b');
  });

  test('puts on the last of several picked in a hurry, and never builds two at once', async () => {
    let building = 0;
    const slow = (id: string): EngineDefinition => {
      const inner = engine(id).create!;
      return engine(id, [], async (ctx) => {
        expect(building++, id).toBe(0);
        try {
          return await inner(ctx);
        } finally {
          building--;
        }
      });
    };
    await Promise.all(['a', 'b', 'c', 'd'].map((id) => bench.load(slow(id))));
    expect(events.filter((e) => e.startsWith('loaded'))).toEqual(['loaded d']);
    expect(flowGroups()).toEqual(['d']);
  });

  test('says so when an engine cannot be loaded, and takes the next one', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await bench.load(engine('a'));
    await bench.load(engine('gone', [], () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))));
    expect(events.slice(-2)).toEqual(['loading gone', 'failed gone']);
    expect(bench.instance).toBeNull();
    expect(flowGroups()).toEqual([]);
    expect(quiet).toHaveBeenCalledOnce();
    quiet.mockRestore();
    await bench.load(engine('b'));
    expect(events.at(-1)).toBe('loaded b');
  });

  test('gives the selected part its own colours back after the temperature view', async () => {
    const made: Made[] = [];
    await bench.load(engine('a', made));
    const { material } = made[0];
    const before = material.emissive.clone();
    const intensity = material.emissiveIntensity;
    const frame = (): void => nextFrame(performance.now());
    bench.select(bench.parts.get('a')!);
    frame();
    expect(material.emissive.equals(before), 'highlighted').toBe(false);
    bench.setThermal(true);
    frame();
    bench.setThermal(false);
    frame();
    bench.select(null);
    frame();
    expect(material.emissive.getHex()).toBe(before.getHex());
    expect(material.emissiveIntensity).toBe(intensity);
  });
});
