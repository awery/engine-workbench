import type { AudioBus } from '../../core/AudioBus';
import { clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import { BANK, RATED_POWER } from './params';
import type { DelticSim } from './sim';
import processorUrl from './audio/deltic-processor.js?worker&url';

/**
 * Connects the simulation to the sound synthesiser on the audio thread:
 * forwards each opening of a set of exhaust ports with its exact time, up to
 * 450 of them a second, and a handful of slowly changing figures (speed, air
 * flow, load, the speed of the blower, what the auxiliaries are doing).
 */
export class DelticAudio implements EngineAudio {
  private voice: WorkletVoice;
  private switches = '';

  constructor(
    bus: AudioBus,
    private sim: DelticSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'deltic-engine');
  }

  update(frame: FrameInfo, events: SimEvent[]): void {
    if (!this.voice.ready) return;
    const sim = this.sim;
    const rate = this.voice.sync(sim.time, frame);
    const out: number[][] = [];
    const onTrain = (sim.outputs.onTrain ?? 0) > 0.5;
    // contactors: the fuel pump, the priming pump, the field of the generator, and the switch between load bank and train
    const switches = `${sim.pumpOn}${sim.prelube}${sim.excited}${onTrain}`;
    if (rate > 0) {
      for (const e of events) {
        if (!('t' in e)) continue;
        const t = this.voice.at(e.t as number);
        if (e.kind === 'exhaust') {
          const fired = e.fired as number;
          const cyl = e.cyl as number;
          // what is left in the cylinder when the ports open lets go into the manifold of its bank
          const amp = Math.min(1.4, 0.08 + 0.8 * Math.pow(Math.max(0, (e.p as number) - sim.amb.p) / 6e5, 0.65)) * (fired ? 1 : 0.35);
          out.push([0, t, cyl, amp, fired, BANK[cyl], clamp01(e.knock as number)]);
        } else if (e.kind === 'starter') {
          out.push([1, t]);
        } else if (e.kind === 'stackFire') {
          out.push([2, t]);
        }
      }
      if (switches !== this.switches && this.switches) out.push([3, this.voice.at(sim.time)]);
    }
    this.switches = switches;
    const load = clamp01(sim.loadPower / RATED_POWER);
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        rpm: Math.abs(sim.omega) * 9.5493,
        air: Math.max(0, sim.airFlow),
        load: clamp01(0.12 * (sim.running ? 1 : 0) + 0.88 * sim.rack) * (sim.running ? 1 : 0.2),
        blower: sim.blowerW * 9.5493,
        starter: sim.starterOn ? 1 : 0,
        pump: (sim.pumpOn ? 0.6 : 0) + (sim.prelube ? 0.6 : 0),
        fan: clamp01(sim.fanSpeed),
        grid: onTrain ? 0 : clamp01(load / 0.08) * (0.5 + 0.5 * load),
        fire: clamp01(sim.fire),
        axle: onTrain ? Math.abs(sim.v) / 3.42 : 0,
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
