import type { AudioBus } from '../../core/AudioBus';
import { clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import processorUrl from './audio/tgv-processor.js?worker&url';
import { P_MAX, WHEEL_R } from './params';
import type { TgvSim } from './sim';

const KINDS: Record<string, number> = { breaker: 0, contactor: 1, arc: 2, touch: 3 };

/**
 * Connects the simulation to the sound synthesiser on the audio thread:
 * switches and arcs with their exact time, and a handful of slowly changing
 * figures (load of the transformer and the thyristors, speed, fans, brakes).
 */
export class TgvAudio implements EngineAudio {
  private voice: WorkletVoice;

  constructor(
    bus: AudioBus,
    private sim: TgvSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'tgv-train');
  }

  update(frame: FrameInfo, events: SimEvent[]): void {
    if (!this.voice.ready) return;
    const sim = this.sim;
    const rate = this.voice.sync(sim.time, frame);
    const out: number[][] = [];
    if (rate > 0)
      for (const e of events) {
        if (!('t' in e) || !(e.kind in KINDS)) continue;
        out.push([KINDS[e.kind], this.voice.at(e.t as number), (e.strength as number) ?? 1]);
      }
    const on = sim.outputs.breaker > 0.5 && sim.contact;
    const ac = on && sim.supply === 'ac';
    const b = sim.blocks[1].amps > 1 ? sim.blocks[1] : sim.blocks[0];
    const v = Math.abs(sim.v);
    const pulls = sim.mode === 'drive' && b.amps > 2;
    const horn = clamp01(sim.air / 6);
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        hum: ac ? sim.lineV / 25e3 : 0,
        load: pulls ? clamp01(b.amps / 840) : 0,
        angle: b.angle / Math.PI,
        limp: sim.faults.thyristor && pulls && ac ? 1 : 0,
        chop: pulls && on && !ac ? clamp01(b.amps / 840) : 0,
        duty: b.duty,
        revs: Math.abs(sim.blocks[0].wheelV) / (2 * Math.PI * WHEEL_R),
        speed: clamp01(v / 83),
        strain: b.amps > 2 ? 0.25 + 0.75 * clamp01((b.amps * b.volts) / P_MAX) : 0.12,
        blower: sim.blower * (sim.faults.blower ? 0.6 : 1),
        discs: clamp01(sim.friction / 3e5) * clamp01(v / 2),
        compressor: sim.outputs.compressor,
        hornHigh: sim.horn >= 0.62 ? horn : 0,
        hornLow: sim.horn > 0 && sim.horn < 0.62 ? horn : 0,
        leak: sim.faults.leak ? clamp01(sim.air / 6) : 0,
        sparks: clamp01(sim.sparks),
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
