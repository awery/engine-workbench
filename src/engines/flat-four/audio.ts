import type { AudioBus } from '../../core/AudioBus';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import type { FlatFourSim } from './sim';
import processorUrl from './audio/engine-processor.js?worker&url';

/**
 * Connects the simulation to the sound synthesiser on the audio thread:
 * forwards each exhaust-valve opening, knock and afterfire with its exact
 * time, and a handful of slowly changing figures (speed, airflow, thrust).
 */
export class FlatFourAudio implements EngineAudio {
  private voice: WorkletVoice;

  constructor(
    bus: AudioBus,
    private sim: FlatFourSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'flat-four-engine');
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
          const amp = Math.sign(p) * Math.min(1.5, Math.pow(Math.abs(p) / 3.2e5, 0.72)) * (fired ? 1 : 0.5);
          out.push([0, t, e.cyl as number, amp, fired]);
        } else if (e.kind === 'knock') {
          out.push([1, t, e.cyl as number, e.intensity as number]);
        } else if (e.kind === 'afterfire') {
          out.push([2, t, e.cyl as number, e.strength as number]);
        } else if (e.kind === 'starterOn') {
          out.push([3, t]);
        }
      }
    }
    const o = sim.outputs;
    const busLive = sim.inputs.master > 0.5 && sim.busVolts > 8;
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        rpm: Math.abs(sim.omega) * 9.5493,
        air: Math.max(0, sim.airFlow),
        load: Math.min(1, Math.max(0, (o.map - 30e3) / 70e3)) * (sim.running ? 1 : 0.3),
        thrust: sim.prop.thrust,
        stall: sim.prop.stalled,
        starter: sim.starterOn ? 1 : 0,
        pump: busLive && sim.inputs.fuelPump > 0.5 ? 1 : 0,
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
