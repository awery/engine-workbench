import type { BenchContext, EngineInstance } from '../../core/types';
import { RadialAudio } from './audio';
import { RadialSim } from './sim';
import { RadialView } from './view';

/** Builds the radial. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createRadial(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new RadialSim();
  const view = await RadialView.create(ctx, sim);
  const audio = new RadialAudio(ctx.audio, sim);
  return { sim, view, audio };
}
