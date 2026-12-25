import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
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
  type Processor = { port: { onmessage: (e: { data: unknown }) => void }; process(inputs: unknown[], outputs: Float32Array[][]): boolean };
  const files = import.meta.glob<string>('../src/engines/*/audio/*.js', { query: '?raw', import: 'default', eager: true });

  test('is found', () => expect(Object.keys(files)).toHaveLength(14));

  for (const [path, source] of Object.entries(files))
    test(`runs until it is told to stop: ${path.split('/').pop()}`, () => {
      let Made: (new () => Processor) | null = null;
      class Base {
        port = { onmessage: null, postMessage: () => {} };
      }
      new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'currentTime', source)(Base, (_: string, c: new () => Processor) => (Made = c), 48000, 0);
      const processor = new Made!();
      const block = (): boolean => processor.process([], [[new Float32Array(128), new Float32Array(128)]]);
      expect(block()).toBe(true);
      processor.port.onmessage({ data: { p: { gain: 0 }, flush: true } });
      expect(block(), 'silent, but still there').toBe(true);
      processor.port.onmessage({ data: { stop: true } });
      expect(block()).toBe(false);
    });
});
