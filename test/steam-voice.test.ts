import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { level, onAudioThread, ring } from './listen';

/**
 * The sound of the locomotive, measured instead of heard: the whistle carries
 * over the engine and is more than a bare tone, the rods of a sound engine do
 * not ring at speed, and those of a bent one do.
 */

let fresh: Awaited<ReturnType<typeof onAudioThread>>;
let send: ReturnType<typeof fresh>['send'];
let listen: ReturnType<typeof fresh>['listen'];

describe('the sound of the steam locomotive', () => {
  beforeAll(async () => {
    // @ts-expect-error a script of the audio thread, without types
    fresh = await onAudioThread(() => import('../src/engines/steam/audio/steam-processor.js'));
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    ({ send, listen } = fresh());
  });

  test('the whistle drowns the engine, with its overtones and an echo', () => {
    send({ rpm: 260, steam: 1, train: 0.7, draught: 0.6 });
    listen(0.5);
    const running = level(listen(1));

    ({ send, listen } = fresh());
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
