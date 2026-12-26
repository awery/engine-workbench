import type { BenchContext, EngineInstance } from '../../core/types';
import { WankelAudio } from './audio';
import { WankelSim } from './sim';
import { WankelView } from './view';

/** Builds the rotary engine. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createWankel(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new WankelSim();
  const view = await WankelView.create(ctx, sim);
  return { sim, view, audio: new WankelAudio(ctx.audio, sim) };
}
