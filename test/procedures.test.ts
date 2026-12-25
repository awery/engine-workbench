import { describe, expect, test, vi } from 'vitest';
import { checkMemory, forget, watch } from '../src/core/memory';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist, EngineSim } from '../src/core/types';
import { checklists as inlineFour } from '../src/engines/inline-four/checklists';
import { InlineFourSim } from '../src/engines/inline-four/sim';
import { checklists as marine } from '../src/engines/marine/checklists';
import { MarineSim } from '../src/engines/marine/sim';
import { checklists as turbojet } from '../src/engines/turbojet/checklists';
import { TurbojetSim } from '../src/engines/turbojet/sim';
import { checklists as v8 } from '../src/engines/v8/checklists';
import { V8Sim } from '../src/engines/v8/sim';

/**
 * What the procedures of every engine have in common: the steps remember what
 * they have seen, and forget it again, so that a procedure can be run as often
 * as one likes.
 */

vi.setConfig({ testTimeout: 60_000 });

/** A simulation in which nothing happens but the passing of time. */
function clock(): EngineSim & { time: number } {
  return {
    inputs: { lever: 0 },
    outputs: {},
    faults: {},
    time: 0,
    setInput(id, value) {
      this.inputs[id] = value;
    },
    trigger() {},
    setFault() {},
    step(dt) {
      this.time += dt;
    },
    drainEvents: () => [],
    reset() {
      this.time = 0;
    },
  };
}

describe('the memory of a procedure', () => {
  test('is kept from one look to the next, for each simulation by itself', () => {
    const memory = checkMemory(() => ({ seen: false }));
    const a = clock();
    const b = clock();
    memory(a).seen = true;
    a.step(5);
    expect(memory(a).seen).toBe(true);
    expect(memory(b).seen).toBe(false);
  });

  test('is gone once told to forget, however late it is looked at', () => {
    const memory = checkMemory(() => ({ seen: false }));
    const sim = clock();
    sim.step(50);
    memory(sim).seen = true;
    sim.reset();
    forget(sim);
    // past the time at which it was last looked at before the reset
    sim.step(60);
    expect(memory(sim).seen).toBe(false);
  });

  test('is gone when the clock has gone back, even if nobody said so', () => {
    const memory = checkMemory(() => ({ seen: false }));
    const sim = clock();
    sim.step(50);
    memory(sim).seen = true;
    sim.reset();
    expect(memory(sim).seen).toBe(false);
  });

  test('starts empty with every run', async () => {
    const memory = checkMemory(() => ({ pulled: false }));
    let pulls = 0;
    const list: Checklist = {
      id: 'pull',
      title: 'Pull',
      description: '',
      steps: [
        {
          text: 'Pull the lever',
          done: (s) => {
            if (s.inputs.lever > 0.5) memory(s).pulled = true;
            return memory(s).pulled;
          },
          auto: async (api) => {
            pulls++;
            await api.set('lever', 1);
          },
        },
        { text: 'Let go of it', done: (s) => s.inputs.lever < 0.5, auto: (api) => api.set('lever', 0) },
      ],
    };
    const sim = clock();
    for (let run = 1; run <= 3; run++) {
      expect(await runChecklistHeadless(sim, list)).toBe(-1);
      expect(pulls).toBe(run);
    }
  });

  test('tells how long something has held, and starts counting again when it stops', () => {
    const { held } = watch(checkMemory(() => ({ steadySince: -1 })));
    const sim = clock();
    expect(held(sim, 'steadySince', true, 3)).toBe(false);
    sim.step(2);
    expect(held(sim, 'steadySince', true, 3)).toBe(false);
    sim.step(1);
    expect(held(sim, 'steadySince', true, 3)).toBe(true);
    expect(held(sim, 'steadySince', false, 3)).toBe(false);
    sim.step(5);
    expect(held(sim, 'steadySince', true, 3)).toBe(false);
  });

  test('tells whether something has happened at all', () => {
    const { once } = watch(checkMemory(() => ({ slipped: -1 })));
    const sim = clock();
    expect(once(sim, 'slipped', false)).toBe(false);
    expect(once(sim, 'slipped', true)).toBe(true);
    sim.step(9);
    expect(once(sim, 'slipped', false)).toBe(true);
    forget(sim);
    expect(once(sim, 'slipped', false)).toBe(false);
  });
});

describe('a procedure run a second time does it all again', () => {
  const twice = async (sim: EngineSim, lists: Checklist[], id: string, dt = 0.01): Promise<[number, number]> => {
    const list = (k: string): Checklist => lists.find((c) => c.id === k)!;
    expect(await runChecklistHeadless(sim, list('start'), dt), 'start').toBe(-1);
    const t0 = sim.time;
    expect(await runChecklistHeadless(sim, list(id), dt), 'first run').toBe(-1);
    const t1 = sim.time;
    expect(await runChecklistHeadless(sim, list(id), dt), 'second run').toBe(-1);
    return [t1 - t0, sim.time - t1];
  };

  test('turbojet: it surges again', async () => {
    const sim = new TurbojetSim();
    const list = turbojet.find((c) => c.id === 'surge')!;
    expect(await runChecklistHeadless(sim, turbojet.find((c) => c.id === 'start')!)).toBe(-1);
    expect(await runChecklistHeadless(sim, list)).toBe(-1);
    const once = sim.outputs.surges;
    expect(once).toBeGreaterThan(0);
    expect(await runChecklistHeadless(sim, list)).toBe(-1);
    expect(sim.outputs.surges).toBeGreaterThan(once);
  });

  test('V8: the dead cylinder is found again', async () => {
    const [, second] = await twice(new V8Sim(), v8, 'misfire');
    expect(second).toBeGreaterThan(4);
  });

  test('inline four: the idle stumbles again with the cam advanced', async () => {
    const [, second] = await twice(new InlineFourSim(), inlineFour, 'cam');
    expect(second).toBeGreaterThan(20);
  });

  test('marine diesel: astern again, and up to sea speed with the ship already there', async () => {
    const [, second] = await twice(new MarineSim(), marine, 'astern', 0.02);
    expect(second).toBeGreaterThan(15);
    await twice(new MarineSim(), marine, 'seaSpeed', 0.02);
  });
});
