import { describe, expect, test, vi } from 'vitest';
import { GaugeRecord } from '../src/core/GaugeRecord';
import { Mystery } from '../src/core/Mystery';
import type { EngineSim, FaultSpec } from '../src/core/types';
import { AVAILABLE } from './faultGauges';

/**
 * The fault the bench hides, and the record of the gauges it is found with.
 */

vi.setConfig({ testTimeout: 60_000 });

/** An engine in which nothing happens but the passing of time. */
function clock(): EngineSim & { time: number } {
  return {
    inputs: {},
    outputs: { running: 0, rpm: 0 },
    faults: { a: false, b: false, c: false },
    time: 0,
    setInput() {},
    trigger() {},
    setFault(id, on) {
      this.faults[id] = on;
    },
    step(dt) {
      this.time += dt;
      this.outputs.rpm = 100 * this.time;
    },
    drainEvents: () => [],
    reset() {
      this.time = 0;
      for (const id in this.faults) this.faults[id] = false;
    },
  };
}

const fault = (id: string, onGauges = true): FaultSpec => ({ id, label: id, description: '', symptoms: '', onGauges });
const FAULTS = [fault('a'), fault('b', false), fault('c')];
const running = (s: EngineSim) => s.outputs.running > 0.5;
const go = (sim: EngineSim, m: Mystery, seconds: number) => {
  for (let k = 0; k < seconds * 10; k++) {
    sim.step(0.1);
    m.tick();
  }
};
const active = (sim: EngineSim) => Object.keys(sim.faults).filter((id) => sim.faults[id]);

describe('a hidden fault', () => {
  test('is one of those that show on the gauges, and not the same twice in a row', () => {
    for (let k = 0; k < 20; k++) {
      const sim = clock();
      sim.outputs.running = 1;
      const m = new Mystery(sim, FAULTS, running, 'a', () => k / 20);
      expect(m.suspects.map((f) => f.id)).toEqual(['a', 'c']);
      go(sim, m, 45);
      expect(active(sim)).toEqual(['c']);
    }
    // unless there is no other
    expect(new Mystery(clock(), [fault('a')], running, 'a').suspects).toHaveLength(1);
  });

  test('waits until the engine has been running for a while', () => {
    const sim = clock();
    const m = new Mystery(sim, FAULTS, running, undefined, () => 0.5);
    go(sim, m, 100);
    expect(m.state).toBe('waiting');
    sim.outputs.running = 1;
    go(sim, m, 9);
    expect(active(sim)).toEqual([]);
    expect(m.guess('c')).toBe('too soon');
    expect(m.cleared.size).toBe(0);
    go(sim, m, 31);
    expect(m.state).toBe('hidden');
    expect(active(sim)).toEqual(['c']);
  });

  test('is not told before it is over', () => {
    const sim = clock();
    sim.outputs.running = 1;
    const m = new Mystery(sim, FAULTS, running, undefined, () => 0);
    go(sim, m, 20);
    expect(m.answer).toBeNull();
    expect(m.guess('c')).toBe('wrong');
    expect(m.answer).toBeNull();
    expect([...m.cleared]).toEqual(['c']);
    go(sim, m, 5);
    expect(m.guess('a')).toBe('right');
    expect(m.answer?.id).toBe('a');
    expect(m.found).toBe(true);
    // 10 s after the engine started to run; named 25 s after that start
    expect(m.took).toBeCloseTo(15, 0);
    // it stays in the engine
    expect(active(sim)).toEqual(['a']);
  });

  test('comes back after a reset, which mends the engine', () => {
    const sim = clock();
    sim.outputs.running = 1;
    const m = new Mystery(sim, FAULTS, running, undefined, () => 0.9);
    go(sim, m, 45);
    m.guess('a');
    sim.reset();
    go(sim, m, 1);
    expect(m.state).toBe('waiting');
    expect(active(sim)).toEqual([]);
    expect([...m.cleared]).toEqual(['a']);
    go(sim, m, 45);
    expect(active(sim)).toEqual(['c']);
  });

  test('given up before it came, was never in the engine', () => {
    const sim = clock();
    const m = new Mystery(sim, FAULTS, running, undefined, () => 0);
    go(sim, m, 5);
    m.giveUp();
    expect(m.answer?.id).toBe('a');
    expect(m.found).toBe(false);
    expect(m.took).toBe(-1);
    expect(active(sim)).toEqual([]);
  });
});

describe('the record of the gauges', () => {
  test('keeps what they showed, four times a second', () => {
    const sim = clock();
    const r = new GaugeRecord(['rpm']);
    for (let k = 0; k < 1000; k++) {
      sim.step(0.01);
      r.record(sim);
    }
    expect(r.now).toBeCloseTo(10, 0);
    expect(r.age).toBeGreaterThan(9.5);
    expect(r.valueAt('rpm', 5)).toBeGreaterThan(470);
    expect(r.valueAt('rpm', 5)).toBeLessThanOrEqual(500);
    let seen = 0;
    r.each('rpm', 8, () => seen++);
    expect(seen).toBeGreaterThanOrEqual(8);
    expect(seen).toBeLessThanOrEqual(10);
    expect(r.valueAt('nothing', 5)).toBeNaN();
  });

  test('writes over the oldest, and says where it ends', () => {
    const sim = clock();
    const r = new GaugeRecord(['rpm'], 1, 20);
    for (let k = 0; k < 100; k++) {
      sim.step(1);
      r.record(sim);
    }
    expect(r.age).toBe(20);
    expect(r.valueAt('rpm', 90)).toBe(9000);
    expect(r.valueAt('rpm', 70)).toBeNaN();
    const times: number[] = [];
    r.each('rpm', 0, (t) => times.push(t));
    expect(times).toEqual(Array.from({ length: 21 }, (_, k) => 80 + k));
  });

  test('starts anew when the bench is reset', () => {
    const sim = clock();
    const r = new GaugeRecord(['rpm'], 1, 20);
    for (let k = 0; k < 10; k++) {
      sim.step(1);
      r.record(sim);
    }
    sim.reset();
    sim.step(1);
    r.record(sim);
    expect(r.age).toBe(0);
    expect(r.valueAt('rpm', 1)).toBe(100);
  });
});

describe('the faults the bench may hide', () => {
  test('there are at least three to choose from for every engine', () => {
    for (const def of AVAILABLE) expect(Mystery.candidates(def.faults).length, def.id).toBeGreaterThanOrEqual(3);
  });

  test('a procedure that puts a fault in says so, and no other', () => {
    for (const def of AVAILABLE) {
      for (const list of def.checklists ?? []) {
        const puts = list.steps.some((s) => /setFault\([^)]*(true|!0)/.test(String(s.auto)));
        expect(!!list.setsFault, `${def.id}: ${list.title}`).toBe(puts);
      }
    }
  });
});
