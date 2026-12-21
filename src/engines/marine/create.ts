import type { BenchContext, EngineInstance } from '../../core/types';
import { MarineAudio } from './audio';
import { MarineSim } from './sim';
import { MarineView } from './view';

/** Builds the marine diesel. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createMarine(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new MarineSim();
  const view = await MarineView.create(ctx, sim);
  const audio = new MarineAudio(ctx.audio, sim);
  return { sim, view, audio };
}
