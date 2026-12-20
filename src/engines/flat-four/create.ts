import type { BenchContext, EngineInstance } from '../../core/types';
import { FlatFourAudio } from './audio';
import { FlatFourSim } from './sim';
import { FlatFourView } from './view';

/** Builds the flat-four. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createFlatFour(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new FlatFourSim();
  const view = await FlatFourView.create(ctx, sim);
  const audio = new FlatFourAudio(ctx.audio, sim);
  return { sim, view, audio };
}
