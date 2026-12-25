import type { AudioBus } from '../../core/AudioBus';
import { clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import { DESIGN } from './cycle';
import type { TurbopropSim } from './sim';
import { PITCH, TORQUE_LIMIT } from './spec';
import processorUrl from './audio/turboprop-processor.js?worker&url';

/**
 * Connects the simulation to the sound synthesiser on the audio thread: the
 * speeds of the two shafts, how hard the propeller is working and whether its
 * blades are stalled, the flows of air and gas; and the sudden events (surge,
 * light-up, flame-out, the starter relay, the bleed valve) with their exact times.
 */
export class TurbopropAudio implements EngineAudio {
  private voice: WorkletVoice;

  constructor(
    bus: AudioBus,
    private sim: TurbopropSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'turboprop-engine');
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
    // below the flight idle stop the blades meet the air at a steep angle and the flow breaks away from them
    const beta = clamp01((PITCH.flightIdle - sim.pitch) / (PITCH.flightIdle - PITCH.reverse));
    const work = Math.abs(sim.prop.torque) / TORQUE_LIMIT;
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        n: Math.abs(sim.n),
        np: Math.abs(sim.omegaP) / (2 * Math.PI),
        load: Math.min(1.4, work),
        stall: clamp01(Math.max(sim.prop.stalled, beta * 0.9)),
        air: Math.max(0, c.W2) / DESIGN.flow,
        jet: sim.lit ? clamp01(Math.max(0, c.jetThrust) / 600) * 0.6 + clamp01(Math.max(0, c.W4) / DESIGN.flow) * 0.4 : 0,
        lit: sim.lit ? 1 : 0,
        starter: sim.starterOn ? 1 : 0,
        pump: busLive && sim.inputs.boostPump > 0.5 ? 1 : 0,
        bleed: sim.bleedOpen ? clamp01(Math.max(0, c.Wbleed) / (DESIGN.flow * DESIGN.bleedFraction)) : 0,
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
