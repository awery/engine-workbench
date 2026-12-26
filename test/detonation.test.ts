import * as THREE from 'three';
import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist, EngineSim, FrameInfo, SimEvent } from '../src/core/types';
import { checklists as flatFourLists } from '../src/engines/flat-four/checklists';
import { cycleAngleDeg as flatFourCycle } from '../src/engines/flat-four/params';
import { FlatFourSim } from '../src/engines/flat-four/sim';
import { checklists as inlineFourLists } from '../src/engines/inline-four/checklists';
import { cycleAngleDeg as inlineFourCycle } from '../src/engines/inline-four/params';
import { InlineFourSim } from '../src/engines/inline-four/sim';
import { checklists as radialLists } from '../src/engines/radial/checklists';
import { cycleAngleDeg as radialCycle } from '../src/engines/radial/params';
import { RadialSim } from '../src/engines/radial/sim';
import { PetrolCharge, type ChargeLook, type ChargeTrace } from '../src/engines/shared/petrolCharge';
import { Stroboscope } from '../src/engines/shared/strobe';
import { checklists as v8Lists } from '../src/engines/v8/checklists';
import { cycleAngleDeg as v8Cycle } from '../src/engines/v8/params';
import { V8Sim } from '../src/engines/v8/sim';
import { checklists as wankelLists } from '../src/engines/wankel/checklists';
import { cycleDeg as wankelCycle } from '../src/engines/wankel/params';
import { WankelSim } from '../src/engines/wankel/sim';

/**
 * What the petrol engines show of their sparks and of detonation. In slow
 * motion the view follows the crank, and every one of them has to be seen, in
 * the cylinder where it happened.
 */

vi.setConfig({ testTimeout: 90_000 });

type Petrol = EngineSim & { theta: number; omega: number; amb: { p: number; T: number } };

interface Case {
  make: () => Petrol;
  lists: Checklist[];
  /** one for each cylinder, or for each chamber */
  traces: (sim: Petrol) => ChargeTrace[];
  cycle: (theta: number, i: number) => number;
  /** deg of shaft angle */
  length: number;
  /** chambers that a knock is told of together */
  together: number;
  load: Record<string, number>;
}

const cylinders = (sim: Petrol) => (sim as unknown as { cyl: ChargeTrace[] }).cyl;
const four = { traces: cylinders, length: 720, together: 1 };
/** at a held speed, with more spark advance than the fuel stands */
const forced = { holdRpm: 2500, dynoMode: 2, throttle: 1, sparkTrim: 15 };

const CASES: Record<string, Case> = {
  'flat four': { ...four, make: () => new FlatFourSim(), lists: flatFourLists, cycle: flatFourCycle, load: { throttle: 1 } },
  radial: { ...four, make: () => new RadialSim(), lists: radialLists, cycle: radialCycle, load: { throttle: 1 } },
  V8: { ...four, make: () => new V8Sim(), lists: v8Lists, cycle: v8Cycle, load: forced },
  'inline four': { ...four, make: () => new InlineFourSim(), lists: inlineFourLists, cycle: inlineFourCycle, load: forced },
  Wankel: { make: () => new WankelSim(), lists: wankelLists, traces: (sim) => (sim as WankelSim).ch, cycle: wankelCycle, length: 1080, together: 3, load: { ...forced, holdRpm: 4000 } },
};

const look = (): ChargeLook => ({
  uFresh: { value: new THREE.Color() },
  uBurned: { value: new THREE.Color() },
  uResidual: { value: 0 },
  uFlameR: { value: new THREE.Vector2() },
  uGlow: { value: 0 },
  uKnock: { value: 0 },
  uAlpha: { value: 0 },
});

const knocksIn = (events: SimEvent[]): number[] => events.filter((e) => e.kind === 'knock').map((e) => Number('cyl' in e ? e.cyl : (e as { rotor?: number }).rotor));

/** Draw the charge frame by frame, as the view does, and count what was heard and what was seen. */
function watch(sim: Petrol, c: Case, timeScale: number, seconds: number) {
  const traces = c.traces(sim);
  const charge = new PetrolCharge({ cylinders: traces.length, cycle: c.length, reach: [0.1], spark: [0.03, 0.03] });
  const strobe = new Stroboscope((c.length * Math.PI) / 180);
  const frame: FrameInfo = { dtReal: 1 / 60, timeScale, paused: false, units: 'metric' };
  const looks = traces.map(look);
  const plugs = traces.map(() => [new THREE.Sprite(new THREE.SpriteMaterial()), new THREE.Sprite(new THREE.SpriteMaterial())]);
  const counts = () => new Array<number>(traces.length / c.together).fill(0);
  const heard = counts();
  const seen = counts();
  const sparks = traces.map(() => 0);
  const before = traces.map(() => ({ knock: 1, spark: 1 }));
  let turned = 0;
  for (let f = 0; f < seconds * 60; f++) {
    sim.step(timeScale / 60);
    for (const i of knocksIn(sim.drainEvents())) heard[i]++;
    turned += (sim.omega * timeScale) / 60;
    const theta = strobe.advance(sim.theta, sim.omega, frame);
    charge.begin(sim.time);
    traces.forEach((trace, i) => {
      charge.draw(i, c.cycle(theta, i), trace, sim.amb, looks[i], plugs[i], frame.dtReal);
      const now = { knock: looks[i].uKnock.value, spark: plugs[i][0].material.opacity };
      if (now.knock === 1 && before[i].knock < 1) seen[Math.floor(i / c.together)]++;
      if (now.spark === 1 && before[i].spark < 1) sparks[i]++;
      before[i] = now;
    });
  }
  return { heard, seen, sparks, cycles: (turned * 180) / Math.PI / c.length };
}

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

describe('sparks and detonation are seen', () => {
  test.each(Object.entries(CASES))('%s', async (_, c) => {
    const sim = c.make();
    sim.setInput('warmup', 30);
    expect(await runChecklistHeadless(sim, c.lists.find((l) => l.id === 'start')!)).toBe(-1);
    for (const [k, v] of Object.entries(c.load)) sim.setInput(k, v);
    sim.setFault('lowOctane', true);
    let knocks = 0;
    for (let t = 0; t < 40 && knocks < 10; t += 0.01) {
      sim.step(0.01);
      knocks += knocksIn(sim.drainEvents()).length;
    }
    expect(knocks, 'it knocks').toBeGreaterThan(9);

    // at a hundredth of the speed the view follows the crank: what is on the way when it begins or ends may be missed
    const slow = watch(sim, c, 0.01, 90);
    expect(sum(slow.heard), 'it still knocks').toBeGreaterThan(5);
    slow.heard.forEach((n, i) => expect(Math.abs(slow.seen[i] - n), `knocks seen in ${i}: ${slow.seen[i]} of ${n}`).toBeLessThanOrEqual(1));
    slow.sparks.forEach((n, i) => expect(Math.abs(n - slow.cycles), `sparks seen in ${i}: ${n} in ${slow.cycles.toFixed(1)} cycles`).toBeLessThan(3));

    // at full speed it is drawn as under a stroboscope, a few of the cycles only
    const fast = watch(sim, c, 1, 20);
    const drawn = Math.min(...fast.sparks);
    expect(drawn).toBeGreaterThan(20);
    expect(sum(fast.seen) / fast.seen.length, 'knocks seen').toBeGreaterThan(0.2 * drawn);
  });
});
