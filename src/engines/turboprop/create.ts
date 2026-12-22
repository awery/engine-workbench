import type { BenchContext, EngineInstance } from '../../core/types';
import { TurbopropAudio } from './audio';
import { TurbopropSim } from './sim';
import { TurbopropView } from './view';

/** Builds the turboprop. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createTurboprop(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new TurbopropSim();
  const view = await TurbopropView.create(ctx, sim);
  const audio = new TurbopropAudio(ctx.audio, sim);
  return { sim, view, audio };
}
