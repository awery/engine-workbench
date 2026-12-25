import { describe, expect, it } from 'vitest';
import type { MessageLevel } from '../src/core/types';
import { SimBase } from '../src/engines/shared/simBase';

class Sim extends SimBase {
  readonly inputs: Record<string, number> = { throttle: 0 };
  protected override maxEvents = 5;
  say(text: string, key?: string, level: MessageLevel = 'info'): void {
    this.msg(level, text, key);
  }
  fire(): void {
    this.signal('fire', { cyl: 2 });
  }
  reset(): void {
    this.time = 0;
    this.clearEvents();
  }
}

const texts = (sim: Sim) => sim.drainEvents().map((e) => ('text' in e ? e.text : e.kind));

describe('what every simulation tells the bench', () => {
  it('takes the settings of its own controls and of no others', () => {
    const sim = new Sim();
    sim.setInput('throttle', 0.4);
    sim.setInput('regulator', 1);
    expect(sim.inputs).toEqual({ throttle: 0.4 });
  });

  it('holds a message back until its time has passed, together with those of the same key', () => {
    const sim = new Sim();
    sim.say('Oil pressure is low');
    sim.say('Oil pressure is low');
    sim.say('Cylinder 1 is knocking', 'knock');
    sim.say('Cylinder 3 is knocking', 'knock');
    expect(texts(sim)).toEqual(['Oil pressure is low', 'Cylinder 1 is knocking']);
    sim.time = 9.9;
    sim.say('Oil pressure is low');
    expect(texts(sim)).toEqual([]);
    sim.time = 10;
    sim.say('Oil pressure is low');
    sim.say('Cylinder 3 is knocking', 'knock');
    expect(texts(sim)).toEqual(['Oil pressure is low', 'Cylinder 3 is knocking']);
  });

  it('says it again after a reset, and forgets what nobody had fetched', () => {
    const sim = new Sim();
    sim.say('Oil pressure is low');
    sim.reset();
    expect(texts(sim)).toEqual([]);
    sim.say('Oil pressure is low');
    expect(texts(sim)).toEqual(['Oil pressure is low']);
  });

  it('stamps its signals with the time, and stops piling them up when nobody fetches them', () => {
    const sim = new Sim();
    sim.time = 1.5;
    sim.fire();
    expect(sim.drainEvents()).toEqual([{ kind: 'fire', t: 1.5, cyl: 2 }]);
    for (let i = 0; i < 50; i++) sim.fire();
    expect(sim.drainEvents().length).toBeLessThanOrEqual(6);
    sim.fire();
    expect(sim.drainEvents()).toHaveLength(1);
  });
});
