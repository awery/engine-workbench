import type { AudioBus } from '../../core/AudioBus';
import { clamp, clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import { ATM, type SteamSim } from './sim';
import processorUrl from './audio/steam-processor.js?worker&url';

/**
 * Connects the simulation to the sound synthesiser on the audio thread:
 * forwards every beat of the exhaust with its exact time and the pressure
 * behind it, and a handful of slowly changing figures (speed, steam, the jets
 * of blower, cocks, safety valves and injectors, what is bent).
 */
export class SteamAudio implements EngineAudio {
  private voice: WorkletVoice;

  constructor(
    bus: AudioBus,
    private sim: SteamSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'steam-engine');
  }

  update(frame: FrameInfo, events: SimEvent[]): void {
    if (!this.voice.ready) return;
    const sim = this.sim;
    const rate = this.voice.sync(sim.time, frame);
    const o = sim.outputs;
    const revs = Math.abs(sim.wheelV) / (2 * Math.PI * 1.016);
    const out: number[][] = [];
    if (rate > 0) {
      for (const e of events) {
        if (!('t' in e)) continue;
        const t = this.voice.at(e.t as number);
        if (e.kind === 'beat') {
          // the time a cylinder takes to empty: long at a walk, and never so short that at speed the beats would stay apart
          const time = clamp(0.62 / Math.max(0.5, 6 * revs), 0.12, 0.42) / Math.max(0.12, rate);
          out.push([0, t, e.cyl as number, clamp(0.12 + 0.5 * Math.pow((e.p as number) / 2, 0.75), 0, 1.5), Math.min(1.2, time)]);
        } else if (e.kind === 'hammer') {
          out.push([1, t, e.intensity as number]);
        } else if (e.kind === 'blowback') {
          out.push([2, t]);
        } else if (e.kind === 'pop') {
          out.push([3, t, 0.7]);
        } else if (e.kind === 'plug') {
          out.push([3, t, 1.4]);
        }
      }
    }
    const pressure = clamp01((sim.boilerP - ATM) / 12e5);
    let inCylinders = 0;
    for (const c of sim.cyl) inCylinders += Math.max(0, c.front.p - ATM) + Math.max(0, c.back.p - ATM);
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        rpm: revs * 60,
        steam: clamp01(sim.steamFlow / 4),
        blower: clamp01(sim.inputs.blower) * pressure,
        safety: clamp01(sim.popped) * pressure,
        cocks: o.cocksOpen > 0.5 ? clamp01(inCylinders / 6 / 7e5) : 0,
        injector: o.injector > 0.5 ? 1 : 0,
        exhaustInjector: o.exhaustInjector > 0.5 ? 1 : 0,
        whistle: sim.whistle > 0 ? 0.55 + 0.45 * pressure : 0,
        draught: clamp01(sim.draught / 1800),
        train: clamp01(Math.abs(sim.v) / 40),
        plug: sim.plugGone ? pressure : 0,
        coast: sim.inputs.regulator < 0.03 ? 1 : 0,
        loose: clamp01(sim.damage),
        brake: clamp01(sim.inputs.brake) * clamp01(Math.abs(sim.v) / 3),
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
