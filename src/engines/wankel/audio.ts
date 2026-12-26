import type { AudioBus } from '../../core/AudioBus';
import { clamp, clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import type { WankelSim } from './sim';
import processorUrl from './audio/wankel-processor.js?worker&url';

/**
 * Connects the simulation to the sound synthesiser on the audio thread:
 * forwards each uncovering of an exhaust port, knock, afterfire and breaking
 * seal with its exact time, and the slowly changing figures the steady sounds
 * follow (speed, air flow, load, the turbocharger, the gas through the turbine
 * and round it, the oil film on the seals, the buzzer).
 */
export class WankelAudio implements EngineAudio {
  private voice: WorkletVoice;

  constructor(
    bus: AudioBus,
    private sim: WankelSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'wankel-engine');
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
          const amp = Math.sign(p) * Math.min(1.5, 0.1 + 0.95 * Math.pow(Math.abs(p) / 6e5, 0.6)) * (fired ? 1 : 0.5);
          out.push([0, t, e.rotor as number, amp, fired]);
        } else if (e.kind === 'knock') {
          out.push([1, t, e.rotor as number, e.intensity as number]);
        } else if (e.kind === 'afterfire') {
          out.push([2, t, e.rotor as number, e.strength as number]);
        } else if (e.kind === 'starterOn') {
          out.push([3, t]);
        } else if (e.kind === 'pumpOn' || e.kind === 'pumpOff' || e.kind === 'fanOn' || e.kind === 'fanOff') {
          out.push([4, t]);
        } else if (e.kind === 'sealBreaks') {
          out.push([5, t]);
        }
      }
    }
    const tb = sim.turbo;
    const p1 = Math.max(1, sim.amb.p - sim.filterDrop);
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        rpm: Math.abs(sim.omega) * 9.5493,
        air: Math.max(0, sim.airFlow),
        load: clamp01((sim.mapF - 30e3) / 130e3) * (sim.running ? 1 : 0.3),
        starter: sim.starterOn ? 1 : 0,
        pump: sim.pumpOn ? 1 : 0,
        fan: clamp01(sim.fanSpeed),
        turbo: Math.max(0, tb.rpm),
        cflow: Math.max(0, tb.flowC),
        pr: clamp(sim.boostF / p1, 0.5, 4),
        wg: Math.max(0, sim.wgFlow),
        tflow: Math.max(0, tb.flowT),
        running: sim.running ? 1 : 0,
        buzzer: sim.buzzer ? 1 : 0,
        dry: 1 - clamp01(Math.min(sim.rot[0].film, sim.rot[1].film)),
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
