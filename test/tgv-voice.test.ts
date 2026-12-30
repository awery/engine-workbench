import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { level, note, onAudioThread } from './listen';

/** The horn of the TGV, measured instead of heard: two single notes, one after the other, that carry over the train at full speed. */

let fresh: Awaited<ReturnType<typeof onAudioThread>>;

describe('the horn of the TGV', () => {
  beforeAll(async () => {
    // @ts-expect-error a script of the audio thread, without types
    fresh = await onAudioThread(() => import('../src/engines/tgv/audio/tgv-processor.js'));
  });
  afterAll(() => vi.unstubAllGlobals());

  test('plays 660 Hz, then 370 Hz, each a single note with its overtones', () => {
    const { send, listen } = fresh();
    send({ hornHigh: 1 });
    listen(0.2);
    const high = listen(0.4);
    send({ hornHigh: 0, hornLow: 1 });
    listen(0.3);
    const low = listen(0.4);
    for (const [heard, own, other] of [[high, 660, 370], [low, 370, 660]] as const) {
      expect(note(heard, own)).toBeGreaterThan(0.2);
      expect(note(heard, 2 * own)).toBeGreaterThan(0.2 * note(heard, own));
      // of the other trumpet no more than an echo, and no third or fifth to make a chord
      expect(note(heard, other)).toBeLessThan(0.25 * note(heard, own));
      expect(note(heard, 1.26 * own)).toBeLessThan(0.05 * note(heard, own));
      expect(note(heard, 1.5 * own)).toBeLessThan(0.05 * note(heard, own));
    }
  });

  test('drowns the train at full speed, and then falls silent', () => {
    const { send, listen } = fresh();
    const running = { hum: 1, load: 0.6, angle: 0.4, revs: 26, speed: 0.9, strain: 0.9, blower: 0.6 };
    send(running);
    listen(0.5);
    const train = level(listen(0.5));
    send({ ...running, hornHigh: 1 });
    listen(0.2);
    expect(level(listen(0.4))).toBeGreaterThan(2 * train);

    const alone = fresh();
    alone.send({ hornLow: 1 });
    alone.listen(0.6);
    alone.send({ hornLow: 0 });
    alone.listen(3.4);
    expect(level(alone.listen(0.2))).toBeLessThan(1e-4);
  });
});
