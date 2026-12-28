import { approach } from '../../core/mathx';

/**
 * A simulation's account of the heat of its fuel. Joules are booked under a
 * name as they pass, some at every step and some once per cycle; `settle`
 * turns them into watts, with the pulses of the cylinders evened out.
 *
 * Every flow is counted for itself, none as "whatever is left over", so that
 * the sum of them can be held against the heat in the fuel.
 */
export class HeatTally<K extends string> {
  /** W, evened out */
  readonly watts: Record<K, number>;
  private joules: Record<K, number>;

  constructor(
    private names: readonly K[],
    /** s */
    private lag = 0.6,
  ) {
    const none = () => Object.fromEntries(names.map((n) => [n, 0])) as Record<K, number>;
    this.watts = none();
    this.joules = none();
  }

  add(name: K, joules: number): void {
    this.joules[name] += joules;
  }

  /** Close the account of the last `dt` seconds. */
  settle(dt: number): void {
    if (dt <= 0) return;
    for (const n of this.names) {
      this.watts[n] = approach(this.watts[n], this.joules[n] / dt, dt, this.lag);
      this.joules[n] = 0;
    }
  }

  reset(): void {
    for (const n of this.names) this.watts[n] = this.joules[n] = 0;
  }
}
