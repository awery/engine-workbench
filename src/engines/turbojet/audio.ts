import type { AudioBus } from '../../core/AudioBus';
import { clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import { DESIGN } from './cycle';
import type { TurbojetSim } from './sim';
import processorUrl from './audio/turbojet-processor.js?worker&url';

/**
 * Connects the simulation to the sound synthesiser on the audio thread: a
 * handful of slowly changing figures (shaft speed, air flow, thrust), and the
 * sudden events (surge, light-up, flame-out) with their exact times.
 */
export class TurbojetAudio implements EngineAudio {
  private voice: WorkletVoice;

  constructor(
    bus: AudioBus,
    private sim: TurbojetSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'turbojet-engine');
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
        if (e.kind === 'surge') out.push([0, t, (e.intensity as number) ?? 1]);
        else if (e.kind === 'lightoff') out.push([1, t, (e.torch as number) ?? 0]);
        else if (e.kind === 'flameout') out.push([2, t]);
        else if (e.kind === 'starterOn' || e.kind === 'starterOff') out.push([3, t]);
        else if (e.kind === 'bleedOpen' || e.kind === 'bleedClose') out.push([4, t]);
      }
    }
    const c = sim.cycle;
    const busLive = sim.inputs.master > 0.5 && sim.busVolts > 10;
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        n: Math.abs(sim.n),
        air: Math.max(0, c.W2) / DESIGN.flow,
        jet: sim.lit ? clamp01(Math.max(0, c.thrust) / 15000) : 0,
        lit: sim.lit ? 1 : 0,
        starter: sim.starterOn ? 1 : 0,
        pump: busLive && sim.inputs.lpPump > 0.5 && !sim.faults.lpPump ? 1 : 0,
        bleed: sim.bleedOpen ? clamp01(Math.max(0, c.Wbleed) / 1.2) : 0,
        ign: sim.igniting ? 1 : 0,
        torch: clamp01(sim.torch),
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
