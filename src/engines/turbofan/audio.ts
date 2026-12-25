import type { AudioBus } from '../../core/AudioBus';
import { clamp01 } from '../../core/mathx';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import { WorkletVoice } from '../shared/worklet';
import { DESIGN } from './cycle';
import type { TurbofanSim } from './sim';
import processorUrl from './audio/turbofan-processor.js?worker&url';

/**
 * Connects the simulation to the sound synthesiser on the audio thread: a
 * handful of slowly changing figures (the two shaft speeds, the air flows, the
 * two jets), and the sudden events (surge, light-off, flame-out, valves) with
 * their exact times.
 */
export class TurbofanAudio implements EngineAudio {
  private voice: WorkletVoice;
  private valveWas = false;
  private supplyWas = false;
  private reverserWas = 0;
  private reverserMoving = 0;

  constructor(
    bus: AudioBus,
    private sim: TurbofanSim,
  ) {
    this.voice = new WorkletVoice(bus, processorUrl, 'turbofan-engine');
    this.valveWas = sim.startValveOpen;
    this.supplyWas = sim.inputs.apuBleed > 0.5;
    this.reverserWas = sim.reverser;
  }

  update(frame: FrameInfo, events: SimEvent[]): void {
    const sim = this.sim;
    // valves and the reverser's motion are read from the state, not from events
    const valveMoved = sim.startValveOpen !== this.valveWas;
    this.valveWas = sim.startValveOpen;
    const supplyMoved = sim.inputs.apuBleed > 0.5 !== this.supplyWas;
    this.supplyWas = sim.inputs.apuBleed > 0.5;
    const travel = Math.abs(sim.reverser - this.reverserWas);
    this.reverserWas = sim.reverser;
    this.reverserMoving = travel > 1e-5 ? 1 : Math.max(0, this.reverserMoving - 0.1);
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
        else if (e.kind === 'reverserIn' || e.kind === 'reverserStowed') out.push([4, t, 160]);
        else if (e.kind === 'starterBurst') out.push([5, t]);
        else if (e.kind === 'seize') out.push([6, t]);
      }
      if (valveMoved) out.push([4, this.voice.at(sim.time), 260]);
      if (supplyMoved) out.push([4, this.voice.at(sim.time), 120]);
    }
    const c = sim.cycle;
    const busLive = sim.busVolts > 10;
    this.voice.post({
      ev: out.length ? out : undefined,
      p: {
        n1: Math.abs(sim.n1),
        n2: Math.abs(sim.n2),
        air: Math.max(0, c.W2) / (DESIGN.bypassFlow + DESIGN.coreFlow),
        core: Math.max(0, c.W25) / DESIGN.coreFlow,
        jetBy: clamp01(Math.max(0, c.thrustBypass) / 85000),
        jetCore: sim.lit ? clamp01(Math.max(0, c.thrustCore) / 24000) : 0,
        lit: sim.lit ? 1 : 0,
        starter: sim.starterEngaged && !sim.starterFailed ? clamp01(sim.ductPressure / 1.5e5) : 0,
        duct: sim.startValveOpen ? clamp01(sim.ductPressure / 2e5) : 0,
        pump: busLive && sim.inputs.fuelPumps > 0.5 ? 1 : 0,
        ign: sim.igniting ? 1 : 0,
        torch: clamp01(sim.torch),
        vbv: clamp01(Math.max(0, c.Wvbv) / 8),
        rev: clamp01(sim.reverser),
        revMove: this.reverserMoving,
        rate,
        gain: rate > 0 ? 1 : 0,
      },
    });
  }

  dispose(): void {
    this.voice.dispose();
  }
}
