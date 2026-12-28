import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

/**
 * The sound of the locomotive, measured instead of heard: the whistle carries
 * over the engine and is more than a bare tone, the rods of a sound engine do
 * not ring at speed, and those of a bent one do.
 */

const RATE = 48000;

interface Processor {
  port: { onmessage: (e: { data: unknown }) => void };
  process(inputs: unknown[], outputs: Float32Array[][]): boolean;
}

let Made: new () => Processor;
let voice: Processor;
let clock = 0;

const send = (p: Record<string, number>): void => voice.port.onmessage({ data: { p: { gain: 1, ...p } } });
function listen(seconds: number): Float32Array {
  const heard = new Float32Array(Math.round((seconds * RATE) / 128) * 128);
  for (let i = 0; i < heard.length; i += 128) {
    vi.stubGlobal('currentTime', clock);
    voice.process([], [[heard.subarray(i, i + 128), new Float32Array(128)]]);
    clock += 128 / RATE;
  }
  return heard;
}
const level = (x: Float32Array): number => Math.sqrt(x.reduce((s, y) => s + y * y, 0) / x.length);
/** Strength of one note in a stretch of sound. */
function note(x: Float32Array, hz: number): number {
  let c = 0;
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const w = (1 - Math.cos((2 * Math.PI * i) / x.length)) * x[i];
    c += w * Math.cos((2 * Math.PI * hz * i) / RATE);
    s += w * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return (2 * Math.hypot(c, s)) / x.length;
}
/** The loudest moment of a note, looked for 20 ms at a time. */
function ring(x: Float32Array, hz: number): number {
  let most = 0;
  for (let i = 0; i + 960 <= x.length; i += 240) most = Math.max(most, note(x.subarray(i, i + 960), hz));
  return most;
}

describe('the sound of the steam locomotive', () => {
  beforeAll(async () => {
    vi.stubGlobal('AudioWorkletProcessor', class { port = { onmessage: null, postMessage: () => {} }; });
    vi.stubGlobal('registerProcessor', (_: string, c: new () => Processor) => (Made = c));
    vi.stubGlobal('sampleRate', RATE);
    vi.stubGlobal('currentTime', 0);
    // @ts-expect-error a script of the audio thread, without types
    await import('../src/engines/steam/audio/steam-processor.js');
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    voice = new Made();
    clock = 0;
  });

  test('the whistle drowns the engine, with its overtones and an echo', () => {
    send({ rpm: 260, steam: 1, train: 0.7, draught: 0.6 });
    listen(0.5);
    const running = level(listen(1));

    voice = new Made();
    send({ whistle: 1 });
    listen(0.4);
    const blown = listen(1);
    expect(level(blown)).toBeGreaterThan(2 * running);
    // 20 ms at a time, as its note wavers
    expect(ring(blown, 2400)).toBeGreaterThan(0.1 * ring(blown, 800));
    expect(ring(blown, 4000)).toBeGreaterThan(0.05 * ring(blown, 800));

    send({ whistle: 0 });
    listen(0.4);
    const echo = level(listen(0.2));
    expect(echo).toBeGreaterThan(0.002);
    expect(echo).toBeLessThan(0.1 * level(blown));
    listen(3);
    expect(level(listen(0.2)), 'and then it is quiet').toBeLessThan(1e-4);
  });

  test('at speed the rods clank only if something is bent', () => {
    const coasting = { rpm: 260, coast: 1, train: 0.7 };
    send(coasting);
    listen(0.5);
    const healthy = ring(listen(1), 905);
    send({ ...coasting, loose: 0.5 });
    listen(0.5);
    const bent = ring(listen(1), 905);
    expect(healthy).toBeLessThan(0.01);
    expect(bent).toBeGreaterThan(8 * healthy);
  });
});
