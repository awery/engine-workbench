import type { BenchContext, EngineInstance } from '../../core/types';
import { InlineFourAudio } from './audio';
import { InlineFourSim } from './sim';
import { InlineFourView } from './view';

/** Builds the inline four. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createInlineFour(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new InlineFourSim();
  const view = await InlineFourView.create(ctx, sim);
  const audio = new InlineFourAudio(ctx.audio, sim);
  return { sim, view, audio };
}
