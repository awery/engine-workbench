import type { MessageLevel, SimEvent } from '../../core/types';

/**
 * What every simulation does the same way: taking the settings of its
 * controls, and telling the bench what happens. Messages are for the operator,
 * signals for the sound and the effects.
 */
export abstract class SimBase {
  abstract readonly inputs: Record<string, number>;
  time = 0;
  /** how long the same message is held back before it may be shown again, s */
  protected messageGap = 10;
  /** signals beyond this many are dropped, when nobody comes to fetch them */
  protected maxEvents = 4000;
  protected events: SimEvent[] = [];
  private messageTimes = new Map<string, number>();

  setInput(id: string, value: number): void {
    if (id in this.inputs) this.inputs[id] = value;
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /** Part of a reset: nothing has been said yet. */
  protected clearEvents(): void {
    this.events = [];
    this.messageTimes.clear();
  }

  /** Tell the operator something. Messages with the same key (or the same text) are held back as a group. */
  protected msg(level: MessageLevel, text: string, key = text, gap = this.messageGap): void {
    const last = this.messageTimes.get(key);
    if (last !== undefined && this.time - last < gap) return;
    this.messageTimes.set(key, this.time);
    this.events.push({ kind: 'message', level, text, key });
  }

  /** Something to be heard or seen at this very moment. */
  protected signal(kind: string, extra: Record<string, number> = {}): void {
    if (this.events.length > this.maxEvents) return;
    this.events.push({ kind, t: this.time, ...extra });
  }
}
