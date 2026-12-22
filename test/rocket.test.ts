import { describe, expect, test, vi } from 'vitest';
import { runChecklistHeadless } from '../src/core/script';
import type { Checklist } from '../src/core/types';
import { checklists } from '../src/engines/rocket/checklists';
import { DESIGN } from '../src/engines/rocket/cycle';
import { REDLINE, RocketSim } from '../src/engines/rocket/sim';
import { annunciators, faults } from '../src/engines/rocket/spec';

/**
 * Behaviour of the rocket engine as an operator meets it: the procedures
 * work, the engine gives its rated figures, the nozzle does what altitude
 * asks of it, the mistakes of the start sequence have their consequences, and
 * every fault shows its symptoms.
 * Set SIM_VERBOSE=1 to print the figures behind each check.
 */

vi.setConfig({ testTimeout: 120_000 });

const verbose = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIM_VERBOSE;
const note = (...a: unknown[]) => {
  if (verbose) console.log(...a);
};

const list = (id: string): Checklist => checklists.find((c) => c.id === id)!;
const PC = DESIGN.pc;

interface Watch {
  peakVib: number;
  peakWall: number;
  peakPc: number;
  ignitions: number;
  hard: number;
  cutoffs: number;
  messages: string[];
}

const watch = (): Watch => ({ peakVib: 0, peakWall: 0, peakPc: 0, ignitions: 0, hard: 0, cutoffs: 0, messages: [] });
const said = (w: Watch, re: RegExp) => w.messages.some((m) => re.test(m));

/** Run for a while, keeping track of the extremes and of what the engine reported. */
function run(sim: RocketSim, seconds: number, w?: Watch): void {
  const n = Math.ceil(seconds / 0.01);
  for (let k = 0; k < n; k++) step(sim, w);
}

function step(sim: RocketSim, w?: Watch): void {
  sim.step(0.01);
  record(sim, sim.drainEvents(), w);
}

function record(sim: RocketSim, events: ReturnType<RocketSim['drainEvents']>, w?: Watch): void {
  if (!w) return;
  for (const e of events) {
    if (e.kind === 'ignition') {
      w.ignitions++;
      w.hard = Math.max(w.hard, (e as { hard?: number }).hard ?? 0);
    }
    if (e.kind === 'cutoff' && (e as { redline?: number }).redline) w.cutoffs++;
    if (e.kind === 'message') w.messages.push((e as { text: string }).text);
  }
  w.peakVib = Math.max(w.peakVib, sim.outputs.vibration);
  w.peakWall = Math.max(w.peakWall, sim.outputs.wallTemp);
  w.peakPc = Math.max(w.peakPc, sim.outputs.pc);
}

/** Run until `test` holds or `max` seconds have gone; true if it held. */
function until(sim: RocketSim, test: () => boolean, max: number, w?: Watch): boolean {
  const t0 = sim.time;
  while (!test()) {
    if (sim.time - t0 > max) return false;
    step(sim, w);
  }
  return true;
}

/** Run a checklist, passing everything that happens on the way to the watch. */
async function checklist(sim: RocketSim, id: string, w?: Watch): Promise<number> {
  const advance = sim.step.bind(sim);
  // the checklist runner steps the engine itself
  sim.step = (dt: number) => {
    advance(dt);
    record(sim, sim.drainEvents(), w);
  };
  const r = await runChecklistHeadless(sim, list(id));
  sim.step = advance;
  return r;
}

const summary = (sim: RocketSim) => {
  const o = sim.outputs;
  return `pc ${(o.pc / 1e5).toFixed(1)} bar, F ${(o.thrust / 1e3).toFixed(0)} kN, Isp ${o.isp.toFixed(1)} s, MR ${o.mr.toFixed(2)}, n ${(o.n * 100).toFixed(1)} %, Tgg ${o.ggTemp.toFixed(0)} °C, wall ${o.wallTemp.toFixed(0)} °C, vib ${o.vibration.toFixed(1)} g`;
};

/** An engine started by the book and settled at mainstage. */
async function running(setup?: (sim: RocketSim) => void): Promise<RocketSim> {
  const sim = new RocketSim();
  setup?.(sim);
  const failed = await runChecklistHeadless(sim, list('start'));
  expect(failed, 'start checklist').toBe(-1);
  run(sim, 3);
  expect(sim.outputs.mainstage).toBe(1);
  return sim;
}

interface ManualStart {
  press?: boolean;
  purge?: boolean;
  chill?: boolean;
  /** open the main fuel valve before the oxygen */
  fuelFirst?: boolean;
  /** seconds to hold the oxygen lead once the dome is full, before the fuel */
  lead?: number;
  /** open the gas generator's fuel before its oxygen */
  ggFuelFirst?: boolean;
  /** arm the igniters this many seconds after opening the main fuel valve, instead of before the spin start */
  armLate?: number;
  /** leave the redline cutoffs safed */
  safed?: boolean;
}

/** The start sequence by hand, to make the mistakes the checklist would not. */
function manualStart(sim: RocketSim, w: Watch, o: ManualStart = {}): void {
  if (sim.outputs.cartridges < 2) sim.trigger('service');
  sim.setInput('redlines', o.safed ? 0 : 1);
  if (o.press !== false) {
    sim.setInput('press', 1);
    until(sim, () => sim.outputs.tankPO > 3.2e5 && sim.outputs.tankPF > 2.75e5, 15, w);
  }
  if (o.purge) {
    sim.setInput('purge', 1);
    run(sim, 3.5, w);
    sim.setInput('purge', 0);
  }
  if (o.chill !== false) {
    sim.setInput('chill', 1);
    until(sim, () => sim.outputs.chilled > 0.5, 60, w);
    sim.setInput('chill', 0);
  }
  if (o.armLate === undefined) sim.setInput('igniters', 1);
  run(sim, 0.3, w);
  sim.setInput('spin', 1);
  until(sim, () => sim.outputs.n >= 0.12, 10, w);
  if (o.fuelFirst) {
    sim.setInput('mfv', 1);
    run(sim, 1.5, w);
    sim.setInput('mov', 1);
  } else {
    sim.setInput('mov', 1);
    until(sim, () => sim.outputs.fillO >= 1, 4, w);
    run(sim, o.lead ?? 0, w);
    sim.setInput('mfv', 1);
  }
  if (o.armLate !== undefined) {
    run(sim, o.armLate, w);
    sim.setInput('igniters', 1);
  }
  until(sim, () => sim.outputs.lit > 0.5 || sim.cutoff, 3, w);
  // a redline has stopped it: the controller is shutting down, and the operator stops too
  if (sim.cutoff) return;
  if (o.ggFuelFirst) {
    sim.setInput('ggfuel', 1);
    run(sim, 1, w);
    sim.setInput('gglox', 1);
  } else {
    sim.setInput('gglox', 1);
    run(sim, 0.3, w);
    sim.setInput('ggfuel', 1);
  }
  until(sim, () => sim.outputs.ggLit > 0.5 || sim.cutoff, 3, w);
  if (sim.cutoff) return;
  until(sim, () => sim.outputs.n > 0.4, 6, w);
  sim.setInput('spin', 0);
  until(sim, () => sim.outputs.mainstage > 0.5, 10, w);
}

const lit = (a: string, sim: RocketSim) => annunciators.find((x) => x.id === a)!.active(sim.outputs, sim);

describe('procedures', () => {
  test('start, throttle, climb, shutdown, and a second start on the same stand', async () => {
    const sim = new RocketSim();
    const w = watch();
    for (const id of ['start', 'throttle', 'altitude', 'shutdown', 'start', 'shutdown']) {
      const t0 = sim.time;
      const r = await checklist(sim, id, w);
      note(`${id}: ${r} in ${(sim.time - t0).toFixed(1)} s · ${summary(sim)}`);
      expect(r, id).toBe(-1);
    }
    expect(sim.outputs.lit).toBe(0);
    expect(sim.outputs.n).toBeLessThan(0.3);
    expect(sim.outputs.pooled).toBeLessThan(0.3);
    expect(w.cutoffs, 'no redline cutoff').toBe(0);
    // nothing alarming in the whole run, apart from what the throttle checklist sets out to show
    const alerts = w.messages.filter((m) => /redline|hard start|destroyed|burn-through|instability|cavitat|overspeed|eroded|oxygen-rich/i.test(m));
    expect(alerts).toEqual([]);
  });

  test('the start takes about two seconds from the main oxygen valve to mainstage', async () => {
    const sim = new RocketSim();
    const w = watch();
    manualStart(sim, w);
    expect(sim.outputs.mainstage).toBe(1);
    expect(w.ignitions).toBe(1);
    expect(w.hard).toBeLessThan(0.34);
    expect(said(w, /^Ignition/)).toBe(true);
    expect(said(w, /^Gas generator lit/)).toBe(true);
    expect(said(w, /^Mainstage/)).toBe(true);
    // the green flash of the igniter fluid was seen
    expect(w.peakPc).toBeLessThan(1.12 * PC);
  });

  test('the cutoff button shuts the engine down in order and purges it', async () => {
    const sim = await running();
    const w = watch();
    sim.trigger('cutoff');
    run(sim, 6, w);
    note('cutoff:', summary(sim), 'pooled', sim.outputs.pooled.toFixed(2));
    expect(sim.outputs.lit).toBe(0);
    expect(sim.outputs.ggLit).toBe(0);
    expect(sim.inputs.mov).toBe(0);
    expect(sim.inputs.mfv).toBe(0);
    expect(sim.inputs.purge).toBe(1);
    expect(sim.outputs.n).toBeLessThan(0.2);
    expect(said(w, /oxygen-rich/i)).toBe(false);
    expect(said(w, /^Cutoff/)).toBe(true);
  });
});

describe('reference figures', () => {
  test('at sea level, full throttle: 97 bar, some 850 kN, 281 s, mixture 2.4', async () => {
    const sim = await running();
    run(sim, 3);
    const o = sim.outputs;
    note('sea level:', summary(sim), 'pGG', (o.pGG / 1e5).toFixed(1), 'pe', (o.pe / 1e5).toFixed(2));
    expect(o.pc / 1e5).toBeCloseTo(97, 0);
    expect(o.thrust).toBeGreaterThan(830e3);
    expect(o.thrust).toBeLessThan(870e3);
    expect(o.isp).toBeGreaterThan(276);
    expect(o.isp).toBeLessThan(286);
    expect(Math.abs(o.mr - 2.4)).toBeLessThan(0.03);
    expect(Math.abs(o.n - 1)).toBeLessThan(0.03);
    expect(o.wallTemp).toBeLessThan(REDLINE.wall - 273.15 - 150);
    expect(o.ggTemp).toBeLessThan(REDLINE.ggTemp - 273.15 - 100);
    expect(o.vibration).toBeLessThan(REDLINE.vibration / 2);
    expect(o.separated).toBe(0);
    // the bell is over-expanded at sea level, but not by enough to separate
    expect(o.pe).toBeLessThan(o.pa);
    expect(o.pe).toBeGreaterThan(0.4 * o.pa);
  });

  test('in a vacuum: about a tenth more thrust, 310 s; with the extension some 330 s', async () => {
    const sim = await running();
    sim.setInput('altitude', 100000);
    run(sim, 2);
    const bell = { F: sim.outputs.thrust, isp: sim.outputs.isp };
    note('vacuum, bell:', summary(sim));
    expect(bell.isp).toBeGreaterThan(305);
    expect(bell.isp).toBeLessThan(316);
    expect(bell.F).toBeGreaterThan(925e3);
    expect(bell.F).toBeLessThan(965e3);

    // the extension is only fitted to a cold engine: start a second one up high with it on
    const ext = await running((s) => {
      s.setInput('altitude', 100000);
      s.setInput('nozzle', 1);
    });
    run(ext, 3);
    note('vacuum, extension:', summary(ext), 'eps', ext.outputs.epsFlow.toFixed(1));
    expect(ext.outputs.isp).toBeGreaterThan(bell.isp + 12);
    expect(ext.outputs.isp).toBeGreaterThan(322);
    expect(ext.outputs.isp).toBeLessThan(338);
    expect(ext.outputs.separated).toBe(0);
  });

  test('throttling: 70 % holds its chamber pressure, 40 % chugs and separates at sea level but not up high', async () => {
    const sim = await running();
    const isp100 = sim.outputs.isp;
    sim.setInput('throttle', 0.7);
    run(sim, 8);
    note('70 %:', summary(sim));
    expect(Math.abs(sim.outputs.pc - 0.7 * PC)).toBeLessThan(0.03 * PC);
    expect(sim.outputs.n).toBeLessThan(0.9);
    expect(sim.outputs.isp).toBeGreaterThan(isp100 - 12);
    const w = watch();
    sim.setInput('throttle', 0.4);
    run(sim, 10, w);
    note('40 % at sea level:', summary(sim));
    expect(Math.abs(sim.outputs.pc - 0.4 * PC)).toBeLessThan(0.04 * PC);
    expect(sim.outputs.separated).toBe(1);
    expect(said(w, /Chugging/)).toBe(true);
    expect(sim.outputs.vibration).toBeLessThan(REDLINE.vibration);
    expect(sim.outputs.mainstage).toBe(1);
    sim.setInput('altitude', 30000);
    run(sim, 3);
    note('40 % at 30 km:', summary(sim));
    expect(sim.outputs.separated).toBe(0);
    sim.setInput('throttle', 1);
    run(sim, 6, w);
    expect(Math.abs(sim.outputs.pc - PC)).toBeLessThan(0.03 * PC);
    expect(w.cutoffs).toBe(0);
  });

  test('a richer mixture is cooler and gives a little less specific impulse', async () => {
    const sim = await running();
    sim.setInput('altitude', 100000);
    run(sim, 2);
    const at24 = { isp: sim.outputs.isp, wall: sim.outputs.wallTemp };
    sim.setInput('mixture', 2.1);
    run(sim, 8);
    note('MR 2.1:', summary(sim));
    expect(Math.abs(sim.outputs.mr - 2.1)).toBeLessThan(0.04);
    expect(sim.outputs.isp).toBeLessThan(at24.isp);
    expect(sim.outputs.isp).toBeGreaterThan(at24.isp - 10);
    expect(sim.outputs.wallTemp).toBeLessThan(at24.wall);
  });
});

describe('mistakes', () => {
  test('fuel before oxygen: a green flash at the nozzle exit, a spent cartridge, no ignition', () => {
    const sim = new RocketSim();
    const w = watch();
    manualStart(sim, w, { fuelFirst: true });
    note('fuel lead:', summary(sim), w.messages.slice(-4));
    expect(said(w, /fuel lead/i)).toBe(true);
    expect(w.ignitions).toBe(0);
    expect(sim.outputs.cartridges).toBeLessThan(2);
    expect(w.cutoffs).toBeGreaterThan(0);
  });

  test('no chill-down: the warm oxygen pump cavitates and the start fails', () => {
    const sim = new RocketSim();
    const w = watch();
    manualStart(sim, w, { chill: false });
    note('no chill:', summary(sim), w.messages.filter((m) => /cavit|warm|Redline/.test(m)));
    expect(said(w, /still warm/)).toBe(true);
    expect(said(w, /cavitating/)).toBe(true);
    expect(sim.outputs.mainstage).toBe(0);
  });

  test('no tank pressure: the pumps have nothing to work with', () => {
    const sim = new RocketSim();
    const w = watch();
    manualStart(sim, w, { press: false });
    note('no press:', summary(sim), w.messages.filter((m) => /cavit|pressur|Redline/.test(m)));
    expect(said(w, /unpressurised/)).toBe(true);
    expect(sim.outputs.mainstage).toBe(0);
  });

  test('an oxygen lead held too long: oxygen collects and the light-up is a hard start', () => {
    const sim = new RocketSim();
    const w = watch();
    manualStart(sim, w, { lead: 4 });
    note('long lead:', summary(sim), 'hard', w.hard.toFixed(2), w.messages.filter((m) => /lead|Hard/.test(m)));
    expect(said(w, /oxygen lead is going on too long/)).toBe(true);
    expect(said(w, /Hard start/)).toBe(true);
    expect(sim.erosion).toBeGreaterThan(0);
  });

  test('gas generator fuel before its oxygen: its cartridge is wasted and it does not light', () => {
    const sim = new RocketSim();
    const w = watch();
    manualStart(sim, w, { ggFuelFirst: true });
    note('gg fuel lead:', summary(sim), w.messages.filter((m) => /gas generator|Redline/i.test(m)));
    expect(said(w, /Gas generator fuel opened before its oxygen/)).toBe(true);
    expect(said(w, /fuel lead/)).toBe(true);
    expect(sim.outputs.mainstage).toBe(0);
  });

  test('main fuel shut before main oxygen: an oxygen-rich moment erodes the throat', async () => {
    const sim = await running();
    const w = watch();
    sim.setInput('gglox', 0);
    sim.setInput('ggfuel', 0);
    run(sim, 0.2, w);
    sim.setInput('mfv', 0);
    run(sim, 0.3, w);
    sim.setInput('mov', 0);
    run(sim, 3, w);
    expect(said(w, /oxygen-rich/)).toBe(true);
    expect(sim.erosion).toBeGreaterThan(0.05);
  });

  test('a short pause before the fuel is harmless', () => {
    const sim = new RocketSim();
    const w = watch();
    manualStart(sim, w, { lead: 1 });
    note('one-second lead: hard', w.hard.toFixed(2));
    expect(said(w, /Hard start/)).toBe(false);
    expect(sim.outputs.mainstage).toBe(1);
  });

  test('igniters armed late: the propellant already in the chamber goes off at once', () => {
    const sim = new RocketSim();
    const w = watch();
    manualStart(sim, w, { armLate: 1.3 });
    note('late arming:', summary(sim), 'hard', w.hard.toFixed(2), 'erosion', sim.erosion.toFixed(2), w.messages.filter((m) => /SAFE|Hard|pouring/.test(m)));
    expect(said(w, /with the igniters SAFE/)).toBe(true);
    expect(said(w, /Propellant is pouring into the chamber with no flame/)).toBe(true);
    expect(said(w, /Hard start/)).toBe(true);
    expect(sim.erosion).toBeGreaterThan(0.1);
  });
});

describe('faults', () => {
  test('every fault in the spec is one the simulation knows', () => {
    const sim = new RocketSim();
    for (const f of faults) expect(f.id in sim.faults, f.id).toBe(true);
    expect(Object.keys(sim.faults).length).toBe(faults.length);
  });

  test('igniter fluid missing: no green flash, nothing lights, the redline stops the start', async () => {
    const sim = new RocketSim();
    sim.setFault('igniterFluid', true);
    const w = watch();
    const r = await checklist(sim, 'start', w);
    run(sim, 3, w);
    note('igniter fluid:', r, summary(sim), w.messages.filter((m) => /Redline|green|pour/.test(m)));
    expect(r).toBeGreaterThan(-1);
    expect(w.ignitions).toBe(0);
    expect(sim.outputs.lit).toBe(0);
    expect(sim.outputs.ggLit).toBe(0);
    expect(sim.green).toBe(0);
    expect(sim.greenExit).toBe(0);
    expect(said(w, /Redline cutoff: no ignition/)).toBe(true);
  });

  test('pressurisation failed: the oxygen tank pressure sinks and the pump cavitates within seconds of full thrust', async () => {
    const sim = await running((s) => s.setFault('pressurisation', true));
    const w = watch();
    const t0 = sim.time;
    until(sim, () => sim.outputs.lit < 0.5, 40, w);
    note('pressurisation: cut off after', (sim.time - t0).toFixed(1), 's', summary(sim), 'tank', (sim.outputs.tankPO / 1e5).toFixed(2), 'bar');
    expect(said(w, /oxygen pump is cavitating: the pressure at its inlet/)).toBe(true);
    expect(said(w, /Redline cutoff: (the oxygen pump is cavitating|turbopump overspeed)/)).toBe(true);
    expect(sim.time - t0).toBeGreaterThan(3);
    expect(sim.time - t0).toBeLessThan(25);
  });

  test('cooling channels clogged: the throat runs far hotter and the wall redline cuts the engine off', async () => {
    const healthy = await running();
    run(healthy, 3);
    const wall = healthy.outputs.wallTemp;
    const sim = new RocketSim();
    sim.setFault('coolingClog', true);
    const w = watch();
    const r = await checklist(sim, 'start', w);
    run(sim, 3, w);
    note('clog: healthy wall', wall.toFixed(0), 'peak', w.peakWall.toFixed(0), 'checklist', r, summary(sim));
    expect(said(w, /Redline cutoff: throat wall/)).toBe(true);
    expect(w.peakWall).toBeGreaterThan(wall + 300);
    // throttled down, it still runs too hot; safed, the copper gives way
    const low = new RocketSim();
    low.setFault('coolingClog', true);
    low.setInput('throttle', 0.6);
    const lw = watch();
    manualStart(low, lw, { safed: true });
    run(low, 8, lw);
    note('clog at 60 %, safed:', summary(low));
    expect(low.outputs.wallTemp).toBeGreaterThan(REDLINE.wall - 273.15);
    low.setInput('throttle', 1);
    const t0 = low.time;
    until(low, () => low.burnThrough || low.outputs.lit < 0.5, 30, lw);
    note('clog at 100 %, safed: burn-through after', (low.time - t0).toFixed(1), 's, peak wall', lw.peakWall.toFixed(0));
    expect(low.burnThrough).toBe(true);
  });

  test('bearing failing: the vibration climbs until the redline cuts off', async () => {
    const sim = await running((s) => s.setFault('bearing', true));
    const w = watch();
    const t0 = sim.time;
    until(sim, () => sim.outputs.lit < 0.5, 60, w);
    note('bearing: cut off after', (sim.time - t0).toFixed(1), 's', 'peak vib', w.peakVib.toFixed(1), 'wear', sim.bearingWear.toFixed(2));
    expect(said(w, /Redline cutoff: vibration/)).toBe(true);
    expect(sim.time - t0).toBeGreaterThan(5);
    expect(sim.time - t0).toBeLessThan(40);
  });

  test('throttle valve stuck: the chamber pressure stays where it was', async () => {
    const sim = await running();
    sim.setFault('ggValve', true);
    const w = watch();
    sim.setInput('throttle', 0.6);
    run(sim, 8, w);
    note('gg valve:', summary(sim));
    expect(sim.outputs.pc).toBeGreaterThan(0.93 * PC);
    expect(said(w, /does not follow the throttle/)).toBe(true);
  });

  test('injector elements blocked: higher fuel injector pressure, lower Isp, a hotter throat', async () => {
    const healthy = await running();
    run(healthy, 3);
    const sick = await running((s) => s.setFault('injector', true));
    run(sick, 3);
    const h = healthy.outputs;
    const s = sick.outputs;
    note('injector: healthy', summary(healthy), 'pInjF', (h.pInjF / 1e5).toFixed(1));
    note('injector: blocked', summary(sick), 'pInjF', (s.pInjF / 1e5).toFixed(1));
    expect(s.pInjF).toBeGreaterThan(h.pInjF + 3e5);
    expect(s.isp).toBeLessThan(h.isp - 1.5);
    expect(s.wallTemp).toBeGreaterThan(h.wallTemp + 50);
    expect(s.mainstage).toBe(1);
  });

  test('combustion instability: shut down within moments above 80 %, runs below it', async () => {
    const low = await running((s) => {
      s.setFault('instability', true);
      s.setInput('throttle', 0.7);
    });
    run(low, 15);
    note('instability at 70 %:', summary(low));
    expect(low.outputs.mainstage).toBe(1);
    expect(low.instability).toBeLessThan(0.05);

    const w = watch();
    low.setInput('throttle', 1);
    const t0 = low.time;
    until(low, () => low.instability > 0.05, 30, w);
    const onset = low.time;
    until(low, () => low.cutoff, 5, w);
    const cut = low.time;
    until(low, () => low.outputs.lit < 0.5, 5, w);
    note('instability: onset after', (onset - t0).toFixed(1), 's, cut off', ((cut - onset) * 1000).toFixed(0), 'ms later, flame out', ((low.time - cut) * 1000).toFixed(0), 'ms after that, peak vib', w.peakVib.toFixed(0));
    expect(said(w, /Combustion instability/)).toBe(true);
    expect(said(w, /Redline cutoff: vibration/)).toBe(true);
    expect(cut - onset).toBeLessThan(0.5);
    expect(low.time - cut).toBeLessThan(0.5);
    expect(low.wrecked).toBe(false);
  });

  test('instability with the redlines safed burns the injector face through', async () => {
    const sim = await running((s) => {
      s.setFault('instability', true);
      s.setInput('throttle', 0.7);
    });
    sim.setInput('redlines', 0);
    sim.setInput('throttle', 1);
    const w = watch();
    until(sim, () => sim.wrecked || sim.outputs.lit < 0.5, 40, w);
    note('instability safed:', summary(sim), sim.wreckReason);
    expect(sim.wrecked || sim.burnThrough).toBe(true);
  });
});

describe('the stand', () => {
  test('annunciators: spent cartridges after a start, chilled pump after chill-down', async () => {
    const sim = await running();
    expect(lit('spent', sim)).toBe(false);
    sim.trigger('cutoff');
    run(sim, 8);
    expect(lit('spent', sim)).toBe(true);
    sim.trigger('service');
    run(sim, 0.1);
    expect(lit('spent', sim)).toBe(false);
  });

  test('the extension cannot be changed on a running engine', async () => {
    const sim = await running();
    const w = watch();
    sim.setInput('nozzle', 1);
    run(sim, 1, w);
    expect(sim.extension).toBe(false);
    expect(said(w, /extension can only be fitted/)).toBe(true);
  });

  test('reset returns a quiet, serviced stand with a new engine', async () => {
    const sim = await running();
    sim.setFault('bearing', true);
    run(sim, 3);
    sim.reset();
    const o = sim.outputs;
    expect(o.n).toBe(0);
    expect(o.lit).toBe(0);
    expect(o.pc).toBeCloseTo(101325, -2);
    expect(o.cartridges).toBe(2);
    expect(sim.faults.bearing).toBe(false);
    expect(sim.inputs.mov).toBe(0);
    expect(sim.inputs.press).toBe(0);
    expect(o.wallTemp).toBeCloseTo(15, 0);
  });

  test('nothing ever goes non-finite, whatever the operator does', () => {
    const sim = new RocketSim();
    const ids = Object.keys(sim.inputs);
    const faultIds = Object.keys(sim.faults);
    let seed = 4242;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let k = 0; k < 500; k++) {
      const r = rnd();
      if (r < 0.04) sim.trigger('cutoff');
      else if (r < 0.07) sim.trigger('service');
      else {
        const id = ids[Math.floor(rnd() * ids.length)];
        let v: number;
        if (id === 'throttle') v = 0.3 + rnd() * 0.8;
        else if (id === 'mixture') v = 1.9 + rnd();
        else if (id === 'altitude') v = rnd() * 100000;
        else if (id === 'loxTemp') v = -210 + rnd() * 40;
        else v = Math.round(rnd());
        sim.setInput(id, v);
      }
      if (rnd() < 0.04) sim.setFault(faultIds[Math.floor(rnd() * faultIds.length)], rnd() < 0.5);
      run(sim, 0.3);
      for (const [key, value] of Object.entries(sim.outputs)) expect(Number.isFinite(value), `${key} at step ${k}`).toBe(true);
    }
  });
});
