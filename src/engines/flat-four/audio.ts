import type { AudioBus } from '../../core/AudioBus';
import type { EngineAudio, FrameInfo, SimEvent } from '../../core/types';
import type { FlatFourSim } from './sim';
import processorUrl from './audio/engine-processor.js?url';

/** How far ahead of the audio clock events are scheduled, so none arrives late. */
const LOOKAHEAD = 0.09;

/**
 * Connects the simulation to the sound synthesiser on the audio thread:
 * forwards each exhaust-valve opening, knock and afterfire with its exact
 * time, and a handful of slowly changing figures (speed, airflow, thrust).
 */
export class FlatFourAudio implements EngineAudio {
  private node: AudioWorkletNode | null = null;
  private loading = false;
  private disposed = false;
  private unsubscribe: () => void;
  private anchorSim = 0;
  private anchorAudio = 0;
  private anchorRate = 0;

  constructor(
    private bus: AudioBus,
    private sim: FlatFourSim,
  ) {
    this.unsubscribe = bus.onChange(() => void this.connect());
    void this.connect();
  }

  private async connect(): Promise<void> {
    const ctx = this.bus.context;
    if (!ctx || this.node || this.loading || this.disposed) return;
    this.loading = true;
    try {
      await ctx.audioWorklet.addModule(processorUrl);
      if (this.disposed || !this.bus.output) return;
      this.node = new AudioWorkletNode(ctx, 'flat-four-engine', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      this.node.connect(this.bus.output);
    } catch (err) {
      console.warn('Engine sound is unavailable:', err);
    } finally {
      this.loading = false;
    }
  }

  update(frame: FrameInfo, events: SimEvent[]): void {
    const node = this.node;
    const ctx = this.bus.context;
    if (!node || !ctx) return;
    const sim = this.sim;
    const rate = frame.paused ? 0 : frame.timeScale;
    const out: number[][] = [];
    if (rate > 0) {
      // keep one mapping from simulation time to audio time for as long as it stays true
      const due = this.anchorAudio + (sim.time - this.anchorSim) / (this.anchorRate || 1);
      if (rate !== this.anchorRate || Math.abs(due - (ctx.currentTime + LOOKAHEAD)) > 0.05) {
        this.anchorSim = sim.time;
        this.anchorAudio = ctx.currentTime + LOOKAHEAD;
        this.anchorRate = rate;
      }
      for (const e of events) {
        if (!('t' in e)) continue;
        const t = this.anchorAudio + (e.t - this.anchorSim) / rate;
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
    node.port.postMessage({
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
    this.disposed = true;
    this.unsubscribe();
    if (this.node) {
      this.node.port.postMessage({ flush: true, p: { gain: 0 } });
      this.node.disconnect();
      this.node = null;
    }
  }
}
