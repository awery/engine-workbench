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

/** Start afresh: nothing has been seen yet on this simulation. */
export function forget(sim: EngineSim): void {
  memories.delete(sim);
}
