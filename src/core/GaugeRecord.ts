import type { EngineSim } from './types';

/**
 * What the gauges have shown over the last twenty minutes: a value of every one
 * of them four times a second, in simulated time. The oldest are written over.
 */
export class GaugeRecord {
  private readonly index = new Map<string, number>();
  private readonly times: Float64Array;
  private readonly values: Float32Array[];
  private readonly size: number;
  private head = 0;
  private filled = 0;

  /**
   * @param keys the outputs of the simulation to keep
   * @param step simulated seconds from one sample to the next
   * @param span how far back the record reaches, in simulated seconds
   */
  constructor(
    keys: string[],
    readonly step = 0.25,
    readonly span = 1200,
  ) {
    this.size = Math.ceil(span / step) + 1;
    this.times = new Float64Array(this.size);
    this.values = [...new Set(keys)].map((key, k) => {
      this.index.set(key, k);
      return new Float32Array(this.size);
    });
  }

  /** The time of the newest sample, or -1 while there is none. */
  get now(): number {
    return this.filled ? this.times[this.at(0)] : -1;
  }

  /** How far back the record reaches, in simulated seconds. */
  get age(): number {
    return this.filled ? this.now - this.times[this.at(this.filled - 1)] : 0;
  }

  /** Where the sample taken `back` samples before the newest one is kept. */
  private at(back: number): number {
    return (this.head - 1 - back + 2 * this.size) % this.size;
  }

  /** Take down what the gauges show, if it is time to. Call it as often as you like. */
  record(sim: EngineSim): void {
    // a reset puts the clock back: that is another run
    if (sim.time < this.now) this.clear();
    if (this.filled && sim.time - this.now < this.step) return;
    this.times[this.head] = sim.time;
    for (const [key, k] of this.index) this.values[k][this.head] = sim.outputs[key] ?? 0;
    this.head = (this.head + 1) % this.size;
    if (this.filled < this.size) this.filled++;
  }

  clear(): void {
    this.head = this.filled = 0;
  }

  /** How many samples back the first one is that was taken no later than `time`, or -1 if the record does not reach that far. */
  back(time: number): number {
    if (!this.filled || time < this.times[this.at(this.filled - 1)]) return -1;
    let lo = 0;
    let hi = this.filled - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.times[this.at(mid)] <= time) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }

  /** The value of a gauge at a moment, or NaN if the record does not reach that far. */
  valueAt(key: string, time: number): number {
    const k = this.index.get(key);
    const back = this.back(time);
    return k === undefined || back < 0 ? NaN : this.values[k][this.at(back)];
  }

  /**
   * Go through the samples of a gauge from `from` on, oldest first. The one before
   * `from` comes along, so that a line drawn through them reaches the edge.
   */
  each(key: string, from: number, visit: (time: number, value: number) => void): void {
    const k = this.index.get(key);
    if (k === undefined || !this.filled) return;
    const first = this.back(from);
    for (let back = first < 0 ? this.filled - 1 : first; back >= 0; back--) {
      const i = this.at(back);
      visit(this.times[i], this.values[k][i]);
    }
  }
}
