import { describe, expect, test } from 'vitest';
import { heatContent } from '../src/engines/shared/gasdyn';
import { heatShares } from '../src/engines/shared/heatPanel';
import { HeatTally } from '../src/engines/shared/heatTally';

/**
 * The arithmetic behind "Where the heat of the … goes". Whether an engine's own
 * account balances is tested with that engine.
 */

const ROWS = [{ kind: 'useful' }, { kind: 'lost' }, { kind: 'exhaust' }, { kind: 'unburned' }] as const;
const total = (shares: number[]) => shares.reduce((a, b) => a + b, 0);

describe('shares of the heat', () => {
  test('the useful share is that of the heat in the fuel, and the rest is divided in proportion', () => {
    // 100 in the fuel, of which only 95 were found again
    const s = heatShares(ROWS, [40, 11, 33, 11], 100);
    expect(s[0]).toBeCloseTo(0.4, 9);
    expect(s[2] / s[1]).toBeCloseTo(3, 9);
    expect(total(s)).toBeCloseTo(1, 9);
  });

  test('held against its own sum, every flow has its plain share', () => {
    expect(heatShares(ROWS, [10, 20, 60, 10], 100)).toEqual([0.1, 0.2, 0.6, 0.1].map((x) => expect.closeTo(x, 9)));
  });

  test('nothing useful, nothing burned, nothing at all', () => {
    expect(heatShares(ROWS, [0, 20, 60, 0], 80)).toEqual([0, 0.25, 0.75, 0].map((x) => expect.closeTo(x, 9)));
    // running down with the fuel just cut off: more work than there is heat
    expect(heatShares(ROWS, [50, 0, 10, 0], 20)[0]).toBe(1);
    expect(heatShares(ROWS, [0, 0, 0, 0], 0)).toEqual([0, 0, 0, 0]);
  });
});

describe('the account of a simulation', () => {
  test('pulses come out as a steady flow, and a reset forgets them', () => {
    const heat = new HeatTally(['walls', 'exhaust']);
    for (let k = 0; k < 2000; k++) {
      heat.add('walls', 5);
      if (k % 10 === 0) heat.add('exhaust', 400);
      heat.settle(0.01);
    }
    expect(heat.watts.walls).toBeCloseTo(500, 3);
    expect(Math.abs(heat.watts.exhaust / 4000 - 1)).toBeLessThan(0.1);
    heat.add('walls', 5);
    heat.reset();
    heat.settle(0.01);
    expect(heat.watts).toEqual({ walls: 0, exhaust: 0 });
  });

  test('the heat in a gas is its specific heat, added up', () => {
    expect(heatContent(300, 300, 0)).toBe(0);
    // air takes about 1 kJ/kg for each degree, hot burned gas a good deal more
    expect(heatContent(310, 300, 0) / 10).toBeGreaterThan(990);
    expect(heatContent(310, 300, 0) / 10).toBeLessThan(1030);
    expect(heatContent(1300, 300, 1) / 1000).toBeGreaterThan(1130);
    expect(heatContent(1300, 300, 1) / 1000).toBeLessThan(1250);
    expect(heatContent(900, 300, 0.4)).toBeCloseTo(heatContent(900, 600, 0.4) + heatContent(600, 300, 0.4), 3);
  });
});
