import type { AudioBus } from '../../core/AudioBus';
import { clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import { SIZING } from './cycle';
import type { RocketSim } from './sim';
import processorUrl from './audio/rocket-processor.js?worker&url';

/** The sudden events the synthesiser plays, by number. */
const EVENT: Record<string, number> = { valve: 0, ignition: 1, ggLight: 2, flameout: 3, ggOut: 3, cutoff: 4, instability: 5, burnThrough: 5, wreck: 6 };

/**
 * Connects the simulation to the sound synthesiser on the audio thread: the
 * slowly changing figures (thrust, air pressure, turbopump speed, gas
 * generator flow, the rough running), and the sudden events (valves, light-up,
 * cutoff) with their exact times.
 */
export class RocketAudio implements EngineAudio {
  private voice: WorkletVoice;

  constructor(
    bus: AudioBus,
    private sim: RocketSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'rocket-engine');
  }

  update(frame: FrameInfo, events: SimEvent[]): void {
    if (!this.voice.ready) return;
    const sim = this.sim;
    const rate = this.voice.sync(sim.time, frame);
    const out: number[][] = [];
    if (rate > 0) {
      for (const e of events) {
        if (!('t' in e)) continue;
        const type = EVENT[e.kind];
        if (type === undefined) continue;
        const t = this.voice.at(e.t as number);
        if (e.kind === 'valve') out.push([type, t, (e.open as number) ?? 1]);
        else if (e.kind === 'ignition') out.push([type, t, (e.hard as number) ?? 0]);
        else out.push([type, t, 1]);
      }
    }
    const [mo, mf, mgo, mgf] = sim.m;
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        jet: sim.lit ? clamp01(sim.thrust / 9.5e5) : 0,
        air: clamp01(sim.pa / 101325),
        n: Math.max(0, sim.n),
        gg: sim.ggLit ? clamp01((mgo + mgf) / SIZING.wgg) : 0,
        // oxygen and fuel pouring through a chamber that is not burning
        pour: sim.lit ? 0 : clamp01((mo + mf) / 120),
        chug: clamp01(sim.chug),
        scream: clamp01(sim.instability),
        sep: sim.nozzle.separated && sim.lit ? clamp01(sim.sideLoad / 3e5) : 0,
        helium: clamp01(sim.wSpin / 1.5) + (sim.inputs.purge > 0.5 ? 0.35 : 0),
        chill: clamp01(sim.wChill / 8),
        fire: clamp01(sim.fire),
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
