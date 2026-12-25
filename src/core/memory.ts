import type { EngineSim } from './types';

/**
 * What the steps of a procedure have to remember having seen: that the speed
 * dropped when a magneto was switched off, or since when the engine has been
 * running steadily. It belongs to one simulation, and to one time through a
 * procedure: `forget` clears it when a run starts, when another procedure is
 * picked and when the bench is reset.
 */

interface Entry {
  /** simulation time at which it was last looked at */
  time: number;
  seen: object;
}

const memories = new WeakMap<EngineSim, Map<() => object, Entry>>();

/**
 * Make the memory an engine's procedures share.
 * @param fresh what it holds when nothing has been seen yet
 * @returns looks up the memory that goes with a simulation
 */
export function checkMemory<T extends object>(fresh: () => T): (sim: EngineSim) => T {
  return (sim) => {
    let kept = memories.get(sim);
    if (!kept) memories.set(sim, (kept = new Map()));
    let entry = kept.get(fresh);
    // the clock has gone back: the simulation was reset without anyone calling `forget`
    if (!entry || sim.time < entry.time) kept.set(fresh, (entry = { time: sim.time, seen: fresh() }));
    entry.time = sim.time;
    return entry.seen as T;
  };
}

/** The entries of a memory that hold a time, or -1 while there is none. */
type Times<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T] & string;

/** The two questions a step asks of what it remembers. */
export interface Watch<T> {
  /** True once `test` has held without a break for `seconds` of simulated time. */
  held(sim: EngineSim, key: Extract<Times<T>, `${string}Since`>, test: boolean, seconds: number): boolean;
  /** True once `test` has been true at any moment since the memory was cleared. */
  once(sim: EngineSim, key: Times<T>, test: boolean): boolean;
}

/** Ask them of a memory made by `checkMemory`, in which every time starts out as -1. */
export function watch<T extends object>(memory: (sim: EngineSim) => T): Watch<T> {
  const times = memory as (sim: EngineSim) => Record<string, number>;
  return {
    held(sim, key, test, seconds) {
      const m = times(sim);
      if (!test) {
        m[key] = -1;
        return false;
      }
      if (m[key] < 0) m[key] = sim.time;
      return sim.time - m[key] >= seconds;
    },
    once(sim, key, test) {
      const m = times(sim);
      if (test && m[key] < 0) m[key] = sim.time;
      return m[key] >= 0;
    },
  };
}

/** Start afresh: nothing has been seen yet on this simulation. */
export function forget(sim: EngineSim): void {
  memories.delete(sim);
}
