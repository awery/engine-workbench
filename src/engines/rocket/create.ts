import type { BenchContext, EngineInstance } from '../../core/types';
import { RocketAudio } from './audio';
import { RocketSim } from './sim';
import { RocketView } from './view';

/** Builds the rocket engine and its stand. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createRocket(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new RocketSim();
  const view = await RocketView.create(ctx, sim);
  const audio = new RocketAudio(ctx.audio, sim);
  return { sim, view, audio };
}
