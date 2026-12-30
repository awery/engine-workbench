import { vi } from 'vitest';

/** Runs a sound synthesiser without a browser, and measures what it makes. */

export const RATE = 48000;

interface Processor {
  port: { onmessage: (e: { data: unknown }) => void };
  process(inputs: unknown[], outputs: Float32Array[][]): boolean;
}

/** Stands in for the audio thread and loads a synthesiser into it. Returns what makes a fresh voice. */
export async function onAudioThread(load: () => Promise<unknown>) {
  let Made!: new () => Processor;
  vi.stubGlobal('AudioWorkletProcessor', class { port = { onmessage: null, postMessage: () => {} }; });
  vi.stubGlobal('registerProcessor', (_: string, c: new () => Processor) => (Made = c));
  vi.stubGlobal('sampleRate', RATE);
  vi.stubGlobal('currentTime', 0);
  await load();
  return () => {
    const voice = new Made();
    let clock = 0;
    return {
      send: (p: Record<string, number>): void => voice.port.onmessage({ data: { p: { gain: 1, ...p } } }),
      listen(seconds: number): Float32Array {
        const heard = new Float32Array(Math.round((seconds * RATE) / 128) * 128);
        for (let i = 0; i < heard.length; i += 128) {
          vi.stubGlobal('currentTime', clock);
          voice.process([], [[heard.subarray(i, i + 128), new Float32Array(128)]]);
          clock += 128 / RATE;
        }
        return heard;
      },
    };
  };
}

export const level = (x: Float32Array): number => Math.sqrt(x.reduce((s, y) => s + y * y, 0) / x.length);

/** Strength of one note in a stretch of sound. */
export function note(x: Float32Array, hz: number): number {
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
export function ring(x: Float32Array, hz: number): number {
  let most = 0;
  for (let i = 0; i + 960 <= x.length; i += 240) most = Math.max(most, note(x.subarray(i, i + 960), hz));
  return most;
}
