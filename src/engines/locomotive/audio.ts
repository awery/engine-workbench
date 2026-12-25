import type { AudioBus } from '../../core/AudioBus';
import { clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import { RATED_POWER } from './params';
import type { LocomotiveSim } from './sim';
import processorUrl from './audio/loco-processor.js?worker&url';

/**
 * Connects the simulation to the sound synthesiser on the audio thread:
 * forwards each combustion blow and each exhaust-valve opening with its exact
 * time, and a handful of slowly changing figures (speed, air flow, load, the
 * speed of the turbocharger).
 */
export class LocomotiveAudio implements EngineAudio {
  private voice: WorkletVoice;
  private pumpWas = false;
  private fanWas = 0;

  constructor(
    bus: AudioBus,
    private sim: LocomotiveSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'loco-engine');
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
          // what is left in the cylinder when the valves open lets go into the manifold
          const amp = Math.min(1.5, 0.1 + 0.85 * Math.pow(Math.max(0, p - sim.amb.p) / 8e5, 0.6)) * (fired ? 1 : 0.4);
          out.push([0, t, e.cyl as number, amp, fired]);
        } else if (e.kind === 'knock') {
          // the fuel that gathered before it lit, as a share of a full charge
          out.push([1, t, e.cyl as number, 0.2 + 1.1 * Math.pow(clamp01((e.strength as number) / 0.2), 0.7)]);
        } else if (e.kind === 'starter') {
          out.push([2, t]);
        } else if (e.kind === 'surge') {
          out.push([3, t]);
        }
      }
      // contactors: the fuel pump, and each stage of the radiator fans
      const stage = Math.round(sim.fan * 2);
      if (sim.pumpOn !== this.pumpWas || stage !== this.fanWas) out.push([4, this.voice.at(sim.time)]);
    }
    this.pumpWas = sim.pumpOn;
    this.fanWas = Math.round(sim.fan * 2);
    const load = clamp01(sim.loadPower / RATED_POWER);
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        rpm: Math.abs(sim.omega) * 9.5493,
        air: Math.max(0, sim.airFlow),
        load: clamp01(0.15 * (sim.running ? 1 : 0) + 0.85 * sim.rack) * (sim.running ? 1 : 0.3),
        turbo: sim.turbo.rpm,
        starter: sim.starterOn ? 1 : 0,
        pump: (sim.pumpOn ? 0.6 : 0) + (sim.prelube ? 0.6 : 0),
        fan: clamp01(sim.fanSpeed),
        blower: clamp01(load / 0.08) * (0.5 + 0.5 * load),
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
