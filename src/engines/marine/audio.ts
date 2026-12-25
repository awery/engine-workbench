import type { AudioBus } from '../../core/AudioBus';
import { clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import type { MarineSim } from './sim';
import processorUrl from './audio/marine-processor.js?worker&url';

/**
 * Connects the simulation to the sound synthesiser on the audio thread:
 * forwards each combustion blow, each opening of an exhaust valve and each
 * blast of starting air with its exact time, and a handful of slowly changing
 * figures (speed, air flow, fuel index, the speed of the turbocharger, what
 * the auxiliaries are doing).
 */
export class MarineAudio implements EngineAudio {
  private voice: WorkletVoice;
  private switches = '';

  constructor(
    bus: AudioBus,
    private sim: MarineSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'marine-engine');
  }

  update(frame: FrameInfo, events: SimEvent[]): void {
    if (!this.voice.ready) return;
    const sim = this.sim;
    const inp = sim.inputs;
    const rate = this.voice.sync(sim.time, frame);
    const out: number[][] = [];
    // contactors: pumps, blowers, the air compressor, the preheater
    const switches = `${inp.oilPump > 0.5}${inp.waterPump > 0.5}${inp.fuelPump > 0.5}${sim.blowerOn}${sim.compressorOn}${sim.heaterOn}`;
    if (rate > 0) {
      for (const e of events) {
        if (!('t' in e)) continue;
        const t = this.voice.at(e.t as number);
        if (e.kind === 'exhaust') {
          const fired = e.fired as number;
          // what is left in the cylinder when the valve opens lets go into the receiver
          const amp = Math.min(1.5, 0.1 + 0.9 * Math.pow(Math.max(0, (e.p as number) - sim.amb.p) / 9e5, 0.6)) * (fired ? 1 : 0.4);
          out.push([0, t, e.cyl as number, amp, fired]);
        } else if (e.kind === 'knock') {
          // the fuel that gathered before it lit, as a share of a full charge
          out.push([1, t, e.cyl as number, 0.3 + 0.9 * Math.pow(clamp01((e.strength as number) / 0.016), 0.7)]);
        } else if (e.kind === 'air') {
          out.push([2, t, e.cyl as number]);
        } else if (e.kind === 'airOn') {
          out.push([3, t]);
        } else if (e.kind === 'clunk') {
          out.push([4, t]);
        }
      }
      if (switches !== this.switches && this.switches) out.push([5, this.voice.at(sim.time)]);
    }
    this.switches = switches;
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        rpm: Math.abs(sim.rpmShown),
        air: Math.max(0, sim.airFlow),
        load: sim.running ? clamp01(0.1 + 0.9 * sim.index) : 0.03,
        turbo: sim.turbo.rpm,
        startAir: sim.airOn ? 1 : 0,
        blower: clamp01(sim.blowerSpeed),
        pump: (sim.oilPressure > 2e4 ? 0.6 : 0) + (sim.waterPressure > 2e4 ? 0.5 : 0) + (inp.fuelPump > 0.5 ? 0.4 : 0),
        comp: sim.compressorOn ? 1 : 0,
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
