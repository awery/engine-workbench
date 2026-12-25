import type { AudioBus } from '../../core/AudioBus';
import { clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import type { V8Sim } from './sim';
import processorUrl from './audio/v8-processor.js?worker&url';

/**
 * Connects the simulation to the sound synthesiser on the audio thread:
 * forwards each exhaust-valve opening, knock and afterfire with its exact
 * time, and a handful of slowly changing figures (speed, air flow, load).
 */
export class V8Audio implements EngineAudio {
  private voice: WorkletVoice;

  constructor(
    bus: AudioBus,
    private sim: V8Sim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'v8-engine');
  }

  update(frame: FrameInfo, events: SimEvent[]): void {
    if (!this.voice.ready) return;
    const sim = this.sim;
    const rate = this.voice.sync(sim.time, frame);
    const out: number[][] = [];
    if (rate > 0) {
      for (const e of events) {
        if (!('t' in e)) continue;
        const t = this.voice.at(e.t as number);
        if (e.kind === 'exhaust') {
          const p = e.p as number;
          const fired = e.fired as number;
          // even at idle, when the cylinder is hardly above the pressure in the pipe, the valve lets go with a thump
          const amp = Math.sign(p) * Math.min(1.5, 0.12 + 0.9 * Math.pow(Math.abs(p) / 4.2e5, 0.6)) * (fired ? 1 : 0.5);
          out.push([0, t, e.cyl as number, amp, fired]);
        } else if (e.kind === 'knock') {
          out.push([1, t, e.cyl as number, e.intensity as number]);
        } else if (e.kind === 'afterfire') {
          out.push([2, t, e.cyl as number, e.strength as number]);
        } else if (e.kind === 'starterOn') {
          out.push([3, t]);
        } else if (e.kind === 'pumpOn' || e.kind === 'pumpOff' || e.kind === 'fanOn' || e.kind === 'fanOff') {
          out.push([4, t]);
        }
      }
    }
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        rpm: Math.abs(sim.omega) * 9.5493,
        air: Math.max(0, sim.airFlow),
        load: clamp01((sim.pMan - 30e3) / 70e3) * (sim.running ? 1 : 0.3),
        starter: sim.starterOn ? 1 : 0,
        pump: sim.pumpOn ? 1 : 0,
        fan: clamp01(sim.fanSpeed),
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
