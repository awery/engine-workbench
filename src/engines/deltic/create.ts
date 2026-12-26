import type { BenchContext, EngineInstance } from '../../core/types';
import { DelticAudio } from './audio';
import { DelticSim } from './sim';
import { DelticView } from './view';

/** Builds the Napier Deltic. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createDeltic(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new DelticSim();
  const view = await DelticView.create(ctx, sim);
  const audio = new DelticAudio(ctx.audio, sim);
  return { sim, view, audio };
}
