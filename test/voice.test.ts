import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AudioBus } from '../src/core/AudioBus';
import type { FrameInfo } from '../src/core/types';
import { WorkletVoice } from '../src/engines/shared/worklet';

/**
 * The sound of the engines, as far as it can be checked without hearing it:
 * what is sent to the audio thread and when, and that every synthesiser goes
 * away with its engine.
 */

interface Message {
  flush?: boolean;
  stop?: boolean;
  ev?: number[][];
}

/** Stands in for the sound output of the browser. */
class FakeBus {
  context: { currentTime: number; audioWorklet: { addModule: () => Promise<void> } } | null = { currentTime: 1, audioWorklet: { addModule: () => Promise.resolve() } };
  output = {};
  audible = true;
  private listeners = new Set<() => void>();
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  setAudible(on: boolean): void {
    this.audible = on;
    for (const fn of this.listeners) fn();
  }
}

let sent: Message[] = [];
let connected = false;
class FakeNode {
  port = { postMessage: (m: Message) => void sent.push(m) };
  connect(): void {
    connected = true;
  }
  disconnect(): void {
    connected = false;
  }
}

const frame: FrameInfo = { dtReal: 1 / 60, timeScale: 1, paused: false, units: 'metric' };

async function voiceOn(bus: FakeBus): Promise<WorkletVoice> {
  const voice = new WorkletVoice(bus as unknown as AudioBus, 'processor.js', 'engine');
  await new Promise((r) => setTimeout(r));
  return voice;
}

describe('the voice of an engine', () => {
  beforeEach(() => {
    sent = [];
    connected = false;
    vi.stubGlobal('AudioWorkletNode', FakeNode);
  });
  afterEach(() => vi.unstubAllGlobals());

  test('is silent while muted, and picks up at the present afterwards', async () => {
    const bus = new FakeBus();
    const voice = await voiceOn(bus);
    expect(connected).toBe(true);
    expect(voice.ready).toBe(true);
    voice.sync(10, frame);
    expect(voice.at(10)).toBeCloseTo(1.09);

    // muted, the audio clock stands still while the engine runs on
    bus.setAudible(false);
    expect(voice.ready).toBe(false);
    expect(sent, 'what was still waiting to be heard is dropped').toEqual([{ flush: true }]);

    bus.setAudible(true);
    expect(voice.ready).toBe(true);
    voice.sync(40, frame);
    expect(voice.at(40)).toBeCloseTo(1.09);
  });

  test('tells its synthesiser to stop when the engine leaves the bench', async () => {
    const voice = await voiceOn(new FakeBus());
    voice.dispose();
    expect(sent).toEqual([{ stop: true }]);
    expect(connected).toBe(false);
    expect(voice.ready).toBe(false);
  });
});

describe('every synthesiser', () => {
  interface Processor {
    port: { onmessage: (e: { data: unknown }) => void };
    process(inputs: unknown[], outputs: Float32Array[][]): boolean;
    start(ev: number[], offset: number): void;
    now: Record<string, number>;
    target: Record<string, number>;
  }
  const RATE = 48000;
  let made: (new () => Processor) | null = null;
  const files = import.meta.glob('../src/engines/*/audio/*.js');

  // the audio thread, as a processor sees it
  beforeAll(() => {
    vi.stubGlobal(
      'AudioWorkletProcessor',
      class {
        port = { onmessage: null, postMessage: () => {} };
      },
    );
    vi.stubGlobal('registerProcessor', (_: string, c: new () => Processor) => (made = c));
    vi.stubGlobal('sampleRate', RATE);
    vi.stubGlobal('currentTime', 0);
  });
  afterAll(() => vi.unstubAllGlobals());

  test('is found', () => expect(Object.keys(files)).toHaveLength(14));

  describe.each(Object.entries(files).map(([path, load]) => [path.split('/').pop()!, load] as const))('%s', (_, load) => {
    let processor: Processor;
    let clock = 0;
    const send = (data: unknown): void => processor.port.onmessage({ data });
    const block = () => {
      const out = [new Float32Array(128), new Float32Array(128)];
      vi.stubGlobal('currentTime', clock);
      const on = processor.process([], [out]);
      clock += 128 / RATE;
      return { on, out, peak: Math.max(...out.map((side) => side.reduce((m, y) => Math.max(m, Math.abs(y)), 0))), sound: out.every((side) => side.every(Number.isFinite)) };
    };
    const play = (blocks: number) => Array.from({ length: blocks }, block);

    beforeEach(async () => {
      made = null;
      vi.resetModules();
      await load();
      processor = new made!();
      clock = 0;
    });

    test('runs until it is told to stop', () => {
      expect(block().on).toBe(true);
      send({ p: { gain: 0 }, flush: true });
      expect(block().on, 'silent, but still there').toBe(true);
      send({ stop: true });
      expect(block().on).toBe(false);
    });

    test('starts every event at its moment, the earliest first', () => {
      const started: number[] = [];
      const start = processor.start;
      processor.start = (ev, offset) => {
        started.push(clock + offset / RATE);
        start.call(processor, ev, offset);
      };
      send({ ev: [[0, 0.0532, 1, 1, 1, 0.2]] });
      send({ ev: [[1, 0.0211, 1, 1, 1, 0.2]] });
      play(40);
      expect(started).toHaveLength(2);
      expect(started[0]).toBeCloseTo(0.0211, 4);
      expect(started[1]).toBeCloseTo(0.0532, 4);
      // what is still to come is dropped when the sound is switched off
      send({ ev: [[0, clock + 0.05, 1, 1, 1, 0.2]] });
      send({ flush: true });
      play(40);
      expect(started).toHaveLength(2);
    });

    test('is heard, and never too loud', () => {
      send({ p: { ...Object.fromEntries(Object.keys(processor.target).map((k) => [k, 1])), rpm: 900 } });
      send({ ev: [0, 1, 2, 3, 4, 5].map((type) => [type, 0.1 + type * 0.02, 1, 1, 1, 0.2]) });
      const loudest = Math.max(...play(200).map((b) => b.peak));
      expect(loudest).toBeGreaterThan(0.05);
      expect(loudest).toBeLessThanOrEqual(1);
    });

    test('finds its way back from a bad number', () => {
      send({ p: { gain: 1, rpm: 900, n: 0.6, speed: 0.5 } });
      play(50);
      // a figure that is not a number is never taken over from the engine
      send({ p: { gain: Number.NaN } });
      expect(processor.target.gain).toBe(1);
      processor.now.gain = Number.NaN;
      const after = play(200);
      expect(after.every((b) => b.sound)).toBe(true);
      expect(after[0].peak, 'one silent moment').toBe(0);
      expect(processor.now.gain).toBeGreaterThan(0.99);
    });
  });
});
