import type { AudioBus } from '../../core/AudioBus';
import { clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import processorUrl from './audio/olympus-processor.js?worker&url';
import { BUCKET, DESIGN } from './cycle';
import type { OlympusSim } from './sim';

/**
 * Connects the simulation to the sound synthesiser on the audio thread: a
 * handful of slowly changing figures (the two shaft speeds, the air flow, the
 * jet, the reheat), and the sudden events (surges, light-off, flame-out, the
 * reheat lighting) with their exact times.
 */
export class OlympusAudio implements EngineAudio {
  private voice: WorkletVoice;
  private valveWas: boolean;
  private cartWas: boolean;
  private bucketsWas: number;
  private moving = 0;

  constructor(
    bus: AudioBus,
    private sim: OlympusSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'olympus-engine');
    this.valveWas = sim.startValveOpen;
    this.cartWas = sim.inputs.startAir > 0.5;
    this.bucketsWas = sim.buckets;
  }

  update(frame: FrameInfo, events: SimEvent[]): void {
    const sim = this.sim;
    // valves and the motion of the buckets are read from the state, not from events
    const valveMoved = sim.startValveOpen !== this.valveWas;
    this.valveWas = sim.startValveOpen;
    const cart = sim.inputs.startAir > 0.5;
    const cartMoved = cart !== this.cartWas;
    this.cartWas = cart;
    const travel = Math.abs(sim.buckets - this.bucketsWas);
    this.bucketsWas = sim.buckets;
    this.moving = travel > 1e-3 ? 1 : Math.max(0, this.moving - 0.1);
    if (!this.voice.ready) return;
    const rate = this.voice.sync(sim.time, frame);
    const out: number[][] = [];
    if (rate > 0) {
      for (const e of events) {
        if (!('t' in e)) continue;
        const t = this.voice.at(e.t as number);
        if (e.kind === 'surge') out.push([(e.where as number) === 0 ? 1 : 0, t, (e.intensity as number) ?? 1]);
        else if (e.kind === 'lightoff') out.push([2, t, (e.torch as number) ?? 0]);
        else if (e.kind === 'flameout') out.push([3, t]);
        else if (e.kind === 'reverserIn' || e.kind === 'reverserStowed') out.push([4, t, 130]);
        else if (e.kind === 'reheatLight') out.push([5, t]);
        else if (e.kind === 'reheatOut') out.push([7, t]);
        else if (e.kind === 'seize') out.push([6, t]);
      }
      if (valveMoved) out.push([4, this.voice.at(sim.time), 260]);
      if (cartMoved) out.push([4, this.voice.at(sim.time), 120]);
    }
    const c = sim.cycle;
    // the loudness of a jet goes with a high power of its speed; what matters for the ear is roughly its thrust
    const push = clamp01(Math.max(0, c.grossPrimary) / 160e3);
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        n1: Math.abs(sim.n1),
        n2: Math.abs(sim.n2),
        air: Math.max(0, c.W2) / DESIGN.flow,
        jet: sim.lit ? push : 0,
        lit: sim.lit ? 1 : 0,
        reheat: clamp01(sim.reheatGlow),
        starter: sim.starterEngaged ? clamp01(sim.airPressure / 1.5e5) : 0,
        duct: sim.startValveOpen ? clamp01(sim.airPressure / 2e5) : 0,
        pump: (sim.busVolts > 10 && sim.inputs.fuelPumps > 0.5 ? 0.7 : 0) + (cart ? 0.5 : 0),
        ign: sim.igniting ? 1 : 0,
        torch: clamp01(sim.torch),
        spill: clamp01(sim.intake.spilled / 90),
        buzz: clamp01(sim.buzz),
        rev: clamp01((sim.buckets - BUCKET.takeoff) / (BUCKET.reverse - BUCKET.takeoff)),
        move: this.moving,
        wind: clamp01(sim.mach / 2) * clamp01(sim.amb.p / 3e4),
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
