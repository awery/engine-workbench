import { Mystery } from '../src/core/Mystery';
import { runChecklistHeadless } from '../src/core/script';
import type { EngineDefinition, EngineSim, GaugeSpec } from '../src/core/types';
import { ENGINES } from '../src/engines';
import { DelticSim } from '../src/engines/deltic/sim';
import { FlatFourSim } from '../src/engines/flat-four/sim';
import { InlineFourSim } from '../src/engines/inline-four/sim';
import { LibertySim } from '../src/engines/liberty/sim';
import { LocomotiveSim } from '../src/engines/locomotive/sim';
import { MarineSim } from '../src/engines/marine/sim';
import { OlympusSim } from '../src/engines/olympus/sim';
import { RadialSim } from '../src/engines/radial/sim';
import { RocketSim } from '../src/engines/rocket/sim';
import { SteamSim } from '../src/engines/steam/sim';
import { TgvSim } from '../src/engines/tgv/sim';
import { TurbofanSim } from '../src/engines/turbofan/sim';
import { TurbojetSim } from '../src/engines/turbojet/sim';
import { TurbopropSim } from '../src/engines/turboprop/sim';
import { V8Sim } from '../src/engines/v8/sim';
import { WankelSim } from '../src/engines/wankel/sim';

/**
 * What each fault does to the gauges of a running engine. Two twins of the same
 * engine run side by side, one of them gets the fault, and the gauges of the two
 * are compared. It decides which faults the bench may hide (`onGauges` in the
 * specs): `test/fault-gauges-*.test.ts` hold the specs to it, and
 * `scripts/faults.report.ts` prints the whole table.
 */

/** Something the engine is given to do, which an operator looking for a fault would try too. */
export interface Duty {
  name: string;
  /** procedures to run through first */
  lists?: string[];
  set?: Record<string, number>;
  /** simulated seconds to let it settle, with everything that is slow hurried along */
  settle?: number;
  /**
   * What is done with the controls while the gauges are watched, by the second: some
   * faults, such as a valve that sticks where it stands, show only when something is asked
   * of the engine. It starts from the duty before, and the engine goes back to that after it.
   */
  moves?: Record<number, Record<string, number>>;
}

interface Case {
  make: () => EngineSim;
  /** how the environment is hurried while the engine warms up */
  hurry?: Record<string, number>;
  duties: Duty[];
}

const HOLD_3500 = { dynoMode: 2, holdRpm: 3500, throttle: 1 };
const PEDAL: Duty = { name: 'pedal down and up', moves: { 3: { dynoMode: 2, holdRpm: 3500 }, 6: { throttle: 1 }, 25: { throttle: 0.1 }, 30: { throttle: 1 }, 50: { throttle: 0 } } };
const LEVER: Duty = { name: 'opened up and shut', moves: { 3: { throttle: 1 }, 35: { throttle: 0 } } };

export const CASES: Record<string, Case> = {
  'flat-four': { make: () => new FlatFourSim(), hurry: { warmup: 30 }, duties: [{ name: 'idle', settle: 30 }, LEVER, { name: 'full throttle', set: { throttle: 1, airspeed: 50 }, settle: 30 }] },
  'radial-nine': { make: () => new RadialSim(), hurry: { warmup: 30 }, duties: [{ name: 'idle', settle: 30 }, LEVER, { name: 'climb', set: { throttle: 0.8, airspeed: 50 }, settle: 30 }] },
  'v8-crossplane': { make: () => new V8Sim(), hurry: { warmup: 30 }, duties: [{ name: 'idle', settle: 30 }, PEDAL, { name: 'full pedal', set: HOLD_3500, settle: 20 }] },
  'inline-four-car': { make: () => new InlineFourSim(), hurry: { warmup: 30 }, duties: [{ name: 'idle', settle: 30 }, PEDAL, { name: 'full pedal', set: HOLD_3500, settle: 20 }] },
  'wankel-rotary': { make: () => new WankelSim(), hurry: { warmup: 30 }, duties: [{ name: 'idle', settle: 30 }, PEDAL, { name: 'full pedal', set: HOLD_3500, settle: 20 }] },
  'locomotive-diesel': { make: () => new LocomotiveSim(), hurry: { warmup: 30 }, duties: [{ name: 'idle', settle: 30 }, { name: 'up and down the notches', moves: { 3: { engineRun: 1, genField: 1, throttle: 8 }, 35: { genField: 0 }, 40: { throttle: 0 } } }, { name: 'notch 8', set: { engineRun: 1, genField: 1, throttle: 8 }, settle: 40 }] },
  'napier-deltic': { make: () => new DelticSim(), hurry: { warmup: 30 }, duties: [{ name: 'idle', settle: 30 }, { name: 'opened up and shut', moves: { 3: { genField: 1, handle: 100 }, 35: { genField: 0 }, 40: { handle: 0 } } }, { name: 'full power', set: { genField: 1, handle: 100 }, settle: 40 }] },
  'steam-locomotive': { make: () => new SteamSim(), duties: [{ name: 'under way', settle: 20 }, { name: 'express', lists: ['express'], settle: 20 }] },
  'tgv-sud-est': { make: () => new TgvSim(), duties: [{ name: 'under way', settle: 10 }, { name: 'express', lists: ['express'], settle: 20 }] },
  turbojet: { make: () => new TurbojetSim(), duties: [{ name: 'idle', settle: 30 }, LEVER, { name: 'full speed', set: { throttle: 1 }, settle: 40 }] },
  turbofan: { make: () => new TurbofanSim(), duties: [{ name: 'idle', settle: 30 }, LEVER, { name: 'take-off', set: { throttle: 1 }, settle: 40 }] },
  turboprop: { make: () => new TurbopropSim(), duties: [{ name: 'idle', settle: 30 }, { name: 'opened up and shut', moves: { 3: { propLever: 1, condition: 2 }, 10: { power: 0.7 }, 40: { power: 0 } } }, { name: 'high power', set: { propLever: 1, condition: 2, power: 0.7, airspeed: 60 }, settle: 40 }] },
  olympus: { make: () => new OlympusSim(), duties: [{ name: 'idle', settle: 30 }, { name: 'opened up, with reheat, and shut', moves: { 3: { throttle: 1 }, 20: { reheat: 1 }, 40: { reheat: 0 }, 45: { throttle: 0 } } }, { name: 'take-off', set: { throttle: 1, reheat: 1 }, settle: 30 }, { name: 'Mach 2', lists: ['takeoff', 'climb'], settle: 20 }] },
  'marine-two-stroke': { make: () => new MarineSim(), duties: [{ name: 'dead slow', settle: 30 }, { name: 'sea speed', lists: ['seaSpeed'], settle: 30 }] },
  'triple-expansion': { make: () => new LibertySim(), duties: [{ name: 'under way', settle: 20 }, { name: 'full away', set: { telegraph: 7, throttle: 1 }, settle: 60 }] },
  'liquid-rocket': { make: () => new RocketSim(), duties: [{ name: 'full thrust', settle: 3 }, { name: 'throttled', moves: { 5: { throttle: 0.6 }, 25: { throttle: 1 } } }] },
};

/** A copy that goes its own way from here on. Random numbers alone are still drawn from one hat. */
export function twin<T>(value: T, seen = new Map<object, object>()): T {
  if (typeof value !== 'object' || value === null) return value;
  const known = seen.get(value);
  if (known) return known as T;
  if (ArrayBuffer.isView(value)) {
    const copy = (value as unknown as Float64Array).slice();
    seen.set(value, copy);
    return copy as T;
  }
  if (value instanceof Map) {
    const copy = new Map();
    seen.set(value, copy);
    for (const [k, v] of value) copy.set(twin(k, seen), twin(v, seen));
    return copy as T;
  }
  if (value instanceof Set) {
    const copy = new Set();
    seen.set(value, copy);
    for (const v of value) copy.add(twin(v, seen));
    return copy as T;
  }
  const copy = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
  seen.set(value, copy);
  for (const k of Object.keys(value)) copy[k] = twin((value as Record<string, unknown>)[k], seen);
  if (Array.isArray(value)) copy.length = value.length;
  return copy as T;
}

const DT = 0.025;
/** seconds over which two needles are compared */
const WINDOW = 5;
const SAMPLE = 0.25;

export function run(sim: EngineSim, seconds: number, onSample?: () => void, messages?: Set<string>): void {
  const n = Math.round(seconds / DT);
  const each = Math.round(SAMPLE / DT);
  for (let k = 1; k <= n; k++) {
    sim.step(DT);
    for (const e of sim.drainEvents()) if (messages && e.kind === 'message') messages.add((e as { text: string }).text);
    if (onSample && k % each === 0) onSample();
  }
}

const keysOf = (g: GaugeSpec): string[] => (typeof g.source === 'string' ? [g.source] : g.source);

interface Needle {
  gauge: GaugeSpec;
  key: string;
}

export function needles(def: EngineDefinition): Needle[] {
  return (def.gauges ?? []).flatMap((gauge) => keysOf(gauge).map((key) => ({ gauge, key })));
}

/** What the gauges showed over a while: for each needle its place on the scale, 0 to 1, one sample after another. */
interface Reading {
  tracks: Float32Array[];
  lamps: Set<string>;
  messages: Set<string>;
  sim: EngineSim;
}

export function read(def: EngineDefinition, sim: EngineSim, seconds: number, moves: Duty['moves'] = {}): Reading {
  const list = needles(def);
  const n = Math.floor(seconds / (Math.round(SAMPLE / DT) * DT));
  const tracks = list.map(() => new Float32Array(n));
  const lamps = new Set<string>();
  const messages = new Set<string>();
  let k = 0;
  run(
    sim,
    seconds,
    () => {
      if (k < n) list.forEach(({ gauge, key }, j) => (tracks[j][k] = Math.min(1, Math.max(0, ((sim.outputs[key] ?? 0) - gauge.min) / (gauge.max - gauge.min)))));
      for (const a of def.annunciators ?? []) if (a.active(sim.outputs, sim)) lamps.add(a.label);
      k++;
      for (const [id, v] of Object.entries(moves[k * SAMPLE] ?? {})) sim.setInput(id, v);
    },
    messages,
  );
  return { tracks, lamps, messages, sim };
}

/**
 * How far a needle has to stand from where it would be to be noticed, as a share of
 * its scale: an eighth, which is thirty degrees on a dial.
 */
export const NOTICEABLE = 0.125;

export interface Shift {
  label: string;
  /**
   * how far apart the needles of the twins stood, as a share of the scale, over the worst few seconds,
   * less what the needle of the healthy one swings by itself
   */
  by: number;
  /** when they first stood a tenth of the scale apart, seconds after the fault, or -1 */
  after: number;
}

/** The reading of the healthy twin, and how far each of its needles stands off with nothing wrong, as a share of the scale. */
export interface Standard extends Reading {
  own: number[];
}

/**
 * Read the healthy twin. A pump that cuts in and out moves a needle by itself, and a fault
 * may only have shifted the moment it does: the same engine is read again after it has run
 * for a little longer, and what stands apart then is not put down to a fault.
 */
export function standard(def: EngineDefinition, sim: EngineSim, seconds: number, moves: Duty['moves'] = {}): Standard {
  const healthy = read(def, twin(sim), seconds, moves);
  const own = healthy.tracks.map(() => 0);
  for (const longer of [4, 11]) {
    const other = twin(sim);
    run(other, longer);
    const { tracks } = read(def, other, seconds, moves);
    tracks.forEach((x, j) => (own[j] = Math.max(own[j], ...apart(x, healthy.tracks[j]))));
  }
  return { ...healthy, own };
}

/** How far apart two needles stood, over the last few seconds before each sample. */
function apart(x: Float32Array, y: Float32Array): Float32Array {
  const w = Math.round(WINDOW / SAMPLE);
  let sum = 0;
  return x.map((v, k) => {
    sum += (v - y[k]) ** 2;
    if (k >= w) sum -= (x[k - w] - y[k - w]) ** 2;
    return Math.sqrt(Math.max(0, sum) / w);
  });
}

/** How far each needle of one twin stood from the other's, the healthy one, the furthest first. */
export function shifts(def: EngineDefinition, a: Reading, healthy: Standard): Shift[] {
  return needles(def)
    .map(({ gauge, key }, j) => {
      const off = apart(a.tracks[j], healthy.tracks[j]).map((x) => x - healthy.own[j]);
      const first = off.findIndex((x) => x > 0.1);
      return { label: typeof gauge.source === 'string' ? gauge.label : `${gauge.label} ${key}`, by: Math.max(0, ...off), after: first < 0 ? -1 : (first + 1) * SAMPLE };
    })
    .sort((p, q) => q.by - p.by);
}

/**
 * Watch an engine with a fault beside the reading of its healthy twin, until one needle
 * stands noticeably off. Returns when that was, in seconds after the fault, or -1.
 */
export function noticed(def: EngineDefinition, ill: EngineSim, healthy: Standard, moves: Duty['moves'] = {}): number {
  const w = Math.round(WINDOW / SAMPLE);
  const length = healthy.tracks[0].length;
  const past = healthy.tracks.map(() => new Float32Array(length));
  const sums = new Float64Array(past.length);
  const list = needles(def);
  for (let k = 0; k < length; k++) {
    run(ill, SAMPLE);
    for (const [id, v] of Object.entries(moves[(k + 1) * SAMPLE] ?? {})) ill.setInput(id, v);
    for (const [j, { gauge, key }] of list.entries()) {
      const v = Math.min(1, Math.max(0, ((ill.outputs[key] ?? 0) - gauge.min) / (gauge.max - gauge.min)));
      past[j][k] = (v - healthy.tracks[j][k]) ** 2;
      sums[j] += past[j][k] - (k >= w ? past[j][k - w] : 0);
      if (Math.sqrt(Math.max(0, sums[j]) / w) - healthy.own[j] >= NOTICEABLE) return (k + 1) * SAMPLE;
    }
  }
  return -1;
}

/** Start an engine and take it from duty to duty, until the visitor says `false`. The visitor works on twins, and leaves the engine as it is. */
export async function onDuty(def: EngineDefinition, visit: (duty: Duty, sim: EngineSim) => void | false): Promise<void> {
  const c = CASES[def.id];
  const sim = c.make();
  const list = (id: string) => def.checklists!.find((l) => l.id === id)!;
  const failed = await runChecklistHeadless(sim, list(def.quick!.start), DT);
  if (failed >= 0) throw new Error(`${def.id} did not start`);
  for (const duty of c.duties) {
    if (duty.moves) {
      if (visit(duty, sim) === false) return;
      continue;
    }
    for (const id of duty.lists ?? []) {
      const at = await runChecklistHeadless(sim, list(id), DT);
      if (at >= 0) throw new Error(`${def.id}: "${id}" stopped at step ${at}`);
    }
    for (const [id, v] of Object.entries(duty.set ?? {})) {
      const from = sim.inputs[id];
      // a lever is moved, not thrown
      for (let k = 1; k <= 10; k++) {
        sim.setInput(id, id === 'dynoMode' ? v : from + ((v - from) * k) / 10);
        run(sim, 0.2);
      }
    }
    const usual = Object.fromEntries(Object.keys(c.hurry ?? {}).map((k) => [k, sim.inputs[k]]));
    for (const [id, v] of Object.entries(c.hurry ?? {})) sim.setInput(id, v);
    run(sim, duty.settle ?? 0);
    for (const [id, v] of Object.entries(usual)) sim.setInput(id, v);
    if (!def.quick!.running(sim)) throw new Error(`${def.id} does not run at "${duty.name}"`);
    if (visit(duty, sim) === false) return;
  }
}

/** Seconds over which a fault has to show itself. */
export const PATIENCE = 60;

/** The faults marked `onGauges` that no needle gives away, whatever the engine is given to do. */
export async function unnoticed(def: EngineDefinition): Promise<string[]> {
  let left = Mystery.candidates(def.faults).map((f) => f.id);
  const look = (duty: Duty, sim: EngineSim): void | false => {
    if (left.length) {
      const healthy = standard(def, sim, PATIENCE, duty.moves);
      left = left.filter((id) => {
        const ill = twin(sim);
        ill.setFault(id, true);
        return noticed(def, ill, healthy, duty.moves) < 0;
      });
    }
    if (!left.length) return false;
  };
  // standing at idle shows the least and takes as long as the rest: it comes last
  let idle: (() => void) | null = null;
  await onDuty(def, (duty, sim) => {
    if (idle || !CASES[def.id].duties.some((d) => d.moves)) return look(duty, sim);
    const kept = twin(sim);
    idle = () => void look(duty, kept);
  });
  (idle as (() => void) | null)?.();
  return left;
}

export const AVAILABLE = ENGINES.filter((e) => e.status === 'available');
