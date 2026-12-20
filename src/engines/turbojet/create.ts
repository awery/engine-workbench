import type { BenchContext, EngineInstance } from '../../core/types';
import { TurbojetAudio } from './audio';
import { TurbojetSim } from './sim';
import { TurbojetView } from './view';

/** Builds the turbojet. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createTurbojet(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new TurbojetSim();
  const view = await TurbojetView.create(ctx, sim);
  const audio = new TurbojetAudio(ctx.audio, sim);
  return { sim, view, audio };
}
