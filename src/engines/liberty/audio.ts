import type { AudioBus } from '../../core/AudioBus';
import { clamp, clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import { ATM, type LibertySim } from './sim';
import processorUrl from './audio/liberty-processor.js?worker&url';

/** how loud the steam of each cylinder is when it is let out, for a bar of pressure left in it */
const RUSH = [0.16, 0.22, 0.5];

/**
 * Connects the simulation to the sound synthesiser on the audio thread:
 * forwards every opening of a valve to the exhaust with its exact time and
 * the pressure behind it, and a handful of slowly changing figures.
 */
export class LibertyAudio implements EngineAudio {
  private voice: WorkletVoice;
  private lastGear = 0;

  constructor(
    bus: AudioBus,
    private sim: LibertySim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'liberty-engine');
  }

  update(frame: FrameInfo, events: SimEvent[]): void {
    if (!this.voice.ready) return;
    const sim = this.sim;
    const rate = this.voice.sync(sim.time, frame);
    const inp = sim.inputs;
    const revs = Math.abs(sim.omega) / (2 * Math.PI);
    const out: number[][] = [];
    if (rate > 0) {
      for (const e of events) {
        if (!('t' in e)) continue;
        const t = this.voice.at(e.t as number);
        if (e.kind === 'beat') {
          const k = e.cyl as number;
          // the big cylinder takes longer to empty than the small one
          const time = (clamp(0.34 / Math.max(0.35, revs), 0.16, 0.7) * [0.8, 1, 1.3][k]) / Math.max(0.12, rate);
          out.push([0, t, k, clamp(RUSH[k] * Math.pow(e.p as number, 0.7), 0.02, 0.9), Math.min(1.6, time)]);
          // the bucket of the air pump lifts its water once a turn, as the big piston comes down
          if (k === 2 && e.end === 0) out.push([5, t + 0.12 / Math.max(0.12, rate), clamp(0.35 + 0.5 * revs, 0, 1)]);
        } else if (e.kind === 'hammer') {
          out.push([1, t, e.intensity as number]);
        } else if (e.kind === 'bell') {
          out.push([2, t]);
        } else if (e.kind === 'relief') {
          out.push([3, t, clamp01(e.hard as number)]);
        } else if (e.kind === 'pop') {
          out.push([3, t, 0.35]);
        }
      }
    }
    const steam = inp.stopValve > 0.5 ? clamp01((sim.boilerP - ATM) / 15e5) : 0;
    let inCylinders = 0;
    for (const c of sim.cyl) inCylinders += c.purged * (Math.max(0, c.top.p - ATM) + Math.max(0, c.bottom.p - ATM));
    const shifting = Math.abs(sim.gear - this.lastGear) > 1e-4 ? 1 : 0;
    this.lastGear = sim.gear;
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        rpm: revs * 60,
        // a throttle that is hardly open whistles; wide open it only breathes
        throttle: steam * clamp01(sim.steamFlow / 3.4) * (inp.throttle > 0.01 ? 0.35 + 0.65 * (1 - clamp01(inp.throttle)) : 0),
        bypass: steam * clamp01(inp.bypass),
        drains: inp.drains > 0.5 ? clamp01(inCylinders / 6 / 5e5) : 0,
        relief: Math.max(...sim.relief),
        safety: clamp01(sim.popped),
        screw: clamp01(Math.abs(sim.thrust) / 280e3) * sim.immersion,
        air: 1 - clamp01(sim.immersion),
        circ: clamp01(sim.circFlow * 1.2),
        turning: inp.turning > 0.5 ? 1 : 0,
        shifting,
        boilers: clamp01(sim.lit / 8),
        load: clamp01(Math.abs(sim.outputs.power ?? 0) / 1.9e6),
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
