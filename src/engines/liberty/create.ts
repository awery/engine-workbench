import type { BenchContext, EngineInstance } from '../../core/types';
import { LibertyAudio } from './audio';
import { LibertySim } from './sim';
import { LibertyView } from './view';

/** Builds the Liberty ship's engine. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createLiberty(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new LibertySim();
  const view = await LibertyView.create(ctx, sim);
  const audio = new LibertyAudio(ctx.audio, sim);
  return { sim, view, audio };
}
