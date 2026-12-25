import type { AudioBus } from '../../core/AudioBus';
import { clamp, clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import type { InlineFourSim } from './sim';
import processorUrl from './audio/i4-processor.js?worker&url';

/**
 * Connects the simulation to the sound synthesiser on the audio thread:
 * forwards each exhaust-valve opening, knock, afterfire, compressor surge beat
 * and crunched gear with its exact time, and the slowly changing figures the
 * steady sounds follow (speed, air flow, load, the turbocharger's speed, flow
 * and pressure ratio, the gas through the turbine and round it, the charge
 * vented by the diverter valve).
 */
export class InlineFourAudio implements EngineAudio {
  private voice: WorkletVoice;

  constructor(
    bus: AudioBus,
    private sim: InlineFourSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'inline-four-engine');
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
          // even at idle the valve lets go with a thump; at full boost the cylinder blows down from ten bar and more
          const amp = Math.sign(p) * Math.min(1.5, 0.12 + 0.9 * Math.pow(Math.abs(p) / 6e5, 0.6)) * (fired ? 1 : 0.5);
          out.push([0, t, e.cyl as number, amp, fired]);
        } else if (e.kind === 'knock') {
          out.push([1, t, e.cyl as number, e.intensity as number]);
        } else if (e.kind === 'afterfire') {
          out.push([2, t, e.cyl as number, e.strength as number]);
        } else if (e.kind === 'starterOn') {
          out.push([3, t]);
        } else if (e.kind === 'pumpOn' || e.kind === 'pumpOff' || e.kind === 'fanOn' || e.kind === 'fanOff') {
          out.push([4, t]);
        } else if (e.kind === 'surge') {
          out.push([5, t, e.level as number]);
        } else if (e.kind === 'crunch') {
          out.push([6, t]);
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
        load: clamp01((sim.pMan - 30e3) / 170e3) * (sim.running ? 1 : 0.3),
        starter: sim.starterOn ? 1 : 0,
        pump: sim.pumpOn ? 1 : 0,
        fan: clamp01(sim.fanSpeed),
        turbo: Math.max(0, tb.rpm),
        cflow: Math.max(0, tb.flowC),
        pr: clamp((sim.pBoost + sim.coolerDrop) / p1, 0.5, 4),
        recirc: Math.max(0, sim.recircFlow),
        wg: Math.max(0, sim.wgFlow),
        tflow: Math.max(0, tb.flowT),
        rail: Math.max(0, sim.railPressure),
        running: sim.running ? 1 : 0,
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
