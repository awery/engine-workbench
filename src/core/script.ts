import { forget } from './memory';
import type { Checklist, EngineSim, ScriptApi } from './types';

/**
 * Automatic runs of a checklist. Kept free of anything to do with the screen,
 * so procedures can be run against a bare simulation in tests.
 */

/** Thrown inside a checklist run when it is stopped part-way. */
export class Cancelled extends Error {}

/** Carries out the automatic steps of a checklist, in simulated time. */
export class ScriptRunner implements ScriptApi {
  private waits: { due: number; test?: () => boolean; resolve: (ok: boolean) => void; reject: (e: Error) => void }[] = [];
  private ramps: { id: string; from: number; to: number; t0: number; t1: number; resolve: () => void; reject: (e: Error) => void }[] = [];
  private cancelled = false;
  /** called on every tick; lets a step notice things while it is being carried out */
  watch: (() => void) | null = null;

  constructor(
    readonly sim: EngineSim,
    private changed: () => void = () => {},
  ) {}

  set(id: string, value: number, rampSeconds = 0): Promise<void> {
    if (this.cancelled) return Promise.reject(new Cancelled());
    if (rampSeconds <= 0 || this.sim.inputs[id] === value) {
      this.sim.setInput(id, value);
      this.changed();
      // a hand needs a moment to get from one control to the next
      return this.wait(0.3);
    }
    return new Promise<void>((resolve, reject) => {
      this.ramps.push({ id, from: this.sim.inputs[id] ?? 0, to: value, t0: this.sim.time, t1: this.sim.time + rampSeconds, resolve, reject });
    });
  }

  trigger(id: string): void {
    if (this.cancelled) return;
    this.sim.trigger(id);
    this.changed();
  }

  wait(seconds: number): Promise<void> {
    if (this.cancelled) return Promise.reject(new Cancelled());
    return new Promise<void>((resolve, reject) => this.waits.push({ due: this.sim.time + seconds, resolve: () => resolve(), reject }));
  }

  until(test: () => boolean, timeoutSeconds: number): Promise<boolean> {
    if (this.cancelled) return Promise.reject(new Cancelled());
    return new Promise<boolean>((resolve, reject) => this.waits.push({ due: this.sim.time + timeoutSeconds, test, resolve, reject }));
  }

  /** Called after every simulation step. */
  tick(): void {
    const t = this.sim.time;
    this.watch?.();
    for (let k = this.ramps.length - 1; k >= 0; k--) {
      const r = this.ramps[k];
      const f = Math.min(1, (t - r.t0) / (r.t1 - r.t0));
      this.sim.setInput(r.id, r.from + (r.to - r.from) * f);
      this.changed();
      if (f >= 1) {
        this.ramps.splice(k, 1);
        r.resolve();
      }
    }
    for (let k = this.waits.length - 1; k >= 0; k--) {
      const w = this.waits[k];
      if (w.test && w.test()) {
        this.waits.splice(k, 1);
        w.resolve(true);
      } else if (t >= w.due) {
        this.waits.splice(k, 1);
        w.resolve(!w.test);
      }
    }
  }

  cancel(): void {
    this.cancelled = true;
    const err = new Cancelled();
    for (const w of this.waits.splice(0)) w.reject(err);
    for (const r of this.ramps.splice(0)) r.reject(err);
  }
}

/** How long an automatic run waits for a step to take effect, in simulated seconds. */
export const STEP_TIMEOUT = 25;

/**
 * Work through a checklist with a runner whose `tick` is being called as the
 * simulation advances. Returns the index of the step that failed to complete,
 * or -1 if the whole list went through. Rejects with `Cancelled` if stopped.
 */
export async function runSteps(runner: ScriptRunner, list: Checklist, onStep: (index: number) => void = () => {}): Promise<number> {
  const sim = runner.sim;
  // what an earlier run has seen does not count for this one
  forget(sim);
  for (let k = 0; k < list.steps.length; k++) {
    const step = list.steps[k];
    onStep(k);
    if (!step.done(sim)) {
      // Keep checking while the step is carried out: some steps are satisfied
      // by something seen on the way (a magneto drop), not by the final state.
      runner.watch = () => void step.done(sim);
      try {
        if (step.auto) await step.auto(runner);
        if (!(await runner.until(() => step.done(sim), STEP_TIMEOUT))) return k;
      } finally {
        runner.watch = null;
      }
    }
    await runner.wait(0.4);
  }
  return -1;
}

/**
 * Run a checklist against a simulation with no bench round it, stepping the
 * simulation as fast as it will go. Returns what `runSteps` returns.
 */
export async function runChecklistHeadless(sim: EngineSim, list: Checklist, dt = 0.01): Promise<number> {
  const runner = new ScriptRunner(sim);
  let finished = false;
  const job = runSteps(runner, list).finally(() => (finished = true));
  // promises settle between steps, so the script keeps pace with the simulation
  let guard = 0;
  while (!finished && guard++ < 2_000_000) {
    sim.step(dt);
    sim.drainEvents();
    runner.tick();
    for (let k = 0; k < 6; k++) await Promise.resolve();
  }
  return job;
}
