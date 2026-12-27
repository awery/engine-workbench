import type { EngineSim, FaultSpec } from './types';

/**
 * A fault the bench hides. It picks one of those the gauges can give away, waits
 * until the engine has been running for a while, and puts it in without a word.
 * The operator names it from the gauges.
 *
 * - `waiting`: nothing is wrong yet
 * - `hidden`: the fault is in
 * - `over`: it has been named, or given away
 */
export type MysteryState = 'waiting' | 'hidden' | 'over';

/** How long the engine runs well before the fault comes, in simulated seconds. */
const SOONEST = 10;
const LATEST = 40;

export class Mystery {
  state: MysteryState = 'waiting';
  /** the faults it may be */
  readonly suspects: FaultSpec[];
  /** those that have been named and were not it */
  readonly cleared = new Set<string>();
  /** it was named, not given away */
  found = false;
  /** simulated time at which the fault came, and at which it was named; -1 before */
  setInAt = -1;
  overAt = -1;

  private readonly culprit: FaultSpec;
  /** simulated seconds the engine still has to run before the fault comes */
  private due = 0;
  private last: number;

  /**
   * @param running tells whether the engine runs
   * @param notAgain the fault hidden last time, which is not hidden twice in a row
   * @param random a number from 0 to 1
   */
  constructor(
    private readonly sim: EngineSim,
    faults: FaultSpec[],
    private readonly running: (sim: EngineSim) => boolean,
    notAgain?: string,
    private readonly random: () => number = Math.random,
  ) {
    this.suspects = Mystery.candidates(faults);
    if (!this.suspects.length) throw new Error('None of the faults shows on the gauges');
    const others = this.suspects.filter((f) => f.id !== notAgain);
    const from = others.length ? others : this.suspects;
    this.culprit = from[Math.min(from.length - 1, Math.floor(this.random() * from.length))];
    this.last = sim.time;
    this.wait();
  }

  /** The faults that can be hidden: those that show on the gauges of a running engine. */
  static candidates(faults: FaultSpec[] = []): FaultSpec[] {
    return faults.filter((f) => f.onGauges);
  }

  /** What it was. Nobody is told before it is over. */
  get answer(): FaultSpec | null {
    return this.state === 'over' ? this.culprit : null;
  }

  /** Simulated seconds from the fault to its name, or -1 if it had no time to show. */
  get took(): number {
    return this.setInAt >= 0 && this.overAt >= 0 ? this.overAt - this.setInAt : -1;
  }

  private wait(): void {
    this.state = 'waiting';
    this.setInAt = -1;
    this.due = SOONEST + (LATEST - SOONEST) * this.random();
  }

  /** Called after every step of the simulation. */
  tick(): void {
    const t = this.sim.time;
    const dt = t - this.last;
    this.last = t;
    if (this.state === 'over') return;
    if (dt < 0) {
      // the bench was reset, which mended the engine: the same fault comes again once it runs
      this.wait();
      return;
    }
    if (this.state !== 'waiting' || !this.running(this.sim)) return;
    this.due -= dt;
    if (this.due > 0) return;
    this.sim.setFault(this.culprit.id, true);
    this.state = 'hidden';
    this.setInAt = t;
  }

  /** Name the fault. While nothing is wrong yet, no name is right or wrong. */
  guess(id: string): 'right' | 'wrong' | 'too soon' {
    if (this.state === 'waiting') return 'too soon';
    if (id !== this.culprit.id) {
      this.cleared.add(id);
      return 'wrong';
    }
    this.found = true;
    this.finish();
    return 'right';
  }

  /** Have the answer given. */
  giveUp(): void {
    if (this.state !== 'over') this.finish();
  }

  private finish(): void {
    this.state = 'over';
    this.overAt = this.sim.time;
  }
}
