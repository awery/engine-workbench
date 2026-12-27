import * as THREE from 'three';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { MaterialKit } from '../src/core/materials';
import type { BenchContext, Checklist, CutPreset, EngineDefinition, EngineInstance, EngineSim, FaultSpec, SimMessage } from '../src/core/types';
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
    asPlaced = true;
    stood: unknown = null;
    settle(): void {}
    resize(): void {}
    flyTo(): void {}
    jumpTo(position: number[], target: number[]): void {
      this.asPlaced = true;
      this.stood = { position, target };
    }
    viewpoint(): unknown {
      return this.stood;
    }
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

  describe('hiding a fault', () => {
    /** An engine that runs from the start, talks about what is wrong with it, and has two faults to hide and one not to. */
    const talker = (): { def: EngineDefinition; faults: Record<string, boolean>; step: (seconds: number) => void } => {
      const faults: Record<string, boolean> = {};
      let said: SimMessage[] = [];
      const own = {
        ...sim(),
        faults,
        setFault: (id: string, on: boolean) => void (faults[id] = on),
        step(dt: number) {
          own.time += dt;
          said.push({ text: Object.keys(faults).find((f) => faults[f]) ?? 'all is well', level: 'info', kind: 'message' });
        },
        drainEvents: () => said.splice(0),
        reset() {
          own.time = 0;
          for (const f of Object.keys(faults)) faults[f] = false;
          said = [];
        },
      };
      const def = engine('talker', [], async (ctx) => ({ ...(await engine('talker').create!(ctx)), sim: own }));
      const fault = (id: string, onGauges: boolean): FaultSpec => ({ id, label: id, description: '', symptoms: '', onGauges });
      def.faults = [fault('leak', true), fault('clog', true), fault('squeak', false)];
      def.quick = { start: '', running: () => true };
      return { def, faults, step: (seconds) => { for (let k = 0; k < seconds * 10; k++) nextFrame((clock += 100)); } };
    };
    let clock = 0;
    let heard: string[];
    beforeEach(() => {
      clock = performance.now();
      heard = [];
      bench.on('message', (m) => heard.push(m.text));
    });
    const active = (faults: Record<string, boolean>): string[] => Object.keys(faults).filter((f) => faults[f]);

    test('says nothing of it until it is named', async () => {
      const { def, faults, step } = talker();
      await bench.load(def);
      bench.setFault('squeak', true);
      bench.startMystery();
      expect(active(faults), 'mended first').toEqual([]);
      step(5);
      expect(bench.mystery?.state).toBe('waiting');
      expect(new Set(heard)).toEqual(new Set(['all is well']));
      while (bench.mystery?.state === 'waiting') step(1);
      const [hidden] = active(faults);
      expect(['leak', 'clog']).toContain(hidden);
      heard.length = 0;
      step(20);
      expect(heard).toEqual([]);
      expect(bench.mystery?.answer).toBeNull();
      expect(bench.guess(hidden === 'leak' ? 'clog' : 'leak')).toBe('wrong');
      expect(bench.secretive).toBe(true);
      expect(bench.guess(hidden)).toBe('right');
      expect(bench.secretive).toBe(false);
      step(1);
      expect(new Set(heard)).toEqual(new Set([hidden]));
      bench.endMystery(true);
      expect(active(faults)).toEqual([]);
      expect(bench.mystery).toBeNull();
    });

    test('runs no procedure that puts in a fault of its own meanwhile', async () => {
      const { def, faults, step } = talker();
      const list: Checklist = { id: 'x', title: '', description: '', setsFault: true, steps: [{ text: '', done: () => !!faults.leak, auto: () => void (faults.leak = true) }] };
      await bench.load(def);
      bench.startMystery();
      await bench.runChecklist(list);
      expect(active(faults)).toEqual([]);
      expect(bench.script.checklist).toBeNull();
      bench.endMystery();
      const run = bench.runChecklist(list);
      expect(bench.script.checklist).toBe(list);
      expect(active(faults)).toEqual(['leak']);
      for (let k = 0; k < 10; k++) {
        step(1);
        await Promise.resolve();
      }
      await run;
    });

    test('starts anew after a reset, and ends when another engine comes in', async () => {
      const { def, faults, step } = talker();
      await bench.load(def);
      bench.startMystery();
      while (bench.mystery?.state === 'waiting') step(1);
      const [hidden] = active(faults);
      bench.reset();
      expect(active(faults)).toEqual([]);
      step(1);
      expect(active(faults), 'it takes its time again').toEqual([]);
      while (!active(faults).length) step(1);
      expect(active(faults)).toEqual([hidden]);
      await bench.load(engine('b'));
      expect(bench.mystery).toBeNull();
      expect(bench.secretive).toBe(false);
    });
  });

  describe('how the engine is looked at', () => {
    const cuts = (): EngineDefinition => {
      const cut = (id: string, offset: number): CutPreset => ({ id, label: id, description: '', planes: [{ normal: [1, 0, 0], offset }], range: [offset - 0.1, offset + 0.3] });
      return engine('a', [], async (ctx) => {
        const it = await engine('a').create!(ctx);
        return { ...it, view: { ...it.view, cutPresets: [cut('quarter', 0), cut('long', 0.5)] } };
      });
    };

    test('is nothing to speak of as the engine comes', async () => {
      await bench.load(cuts());
      expect(bench.look()).toEqual({});
    });

    test('comes back as it was given', async () => {
      await bench.load(cuts());
      const camera = { position: [1, 2, 3] as [number, number, number], target: [0, 1, 0] as [number, number, number] };
      for (const look of [{ cut: 'long' }, { cut: null }, { cut: null, camera }, { cut: 'long', moved: 0.25, camera }]) {
        bench.lookAs(look);
        const { moved, ...rest } = bench.look();
        expect(rest).toEqual({ cut: look.cut, ...('camera' in look ? { camera } : {}) });
        expect(moved ?? 0).toBeCloseTo('moved' in look ? look.moved! : 0, 9);
      }
    });

    test('keeps to what the engine has', async () => {
      await bench.load(cuts());
      bench.lookAs({ cut: 'nowhere', moved: 9 });
      expect(bench.cut?.id).toBe('quarter');
      expect(bench.look().moved).toBeCloseTo(0.3, 9);
    });
  });
});
