import type { BenchContext, EngineInstance } from '../../core/types';
import { TgvAudio } from './audio';
import { TgvSim } from './sim';
import { TgvView } from './view';

/** Builds the TGV's power car. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createTgv(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new TgvSim();
  const view = await TgvView.create(ctx, sim);
  const audio = new TgvAudio(ctx.audio, sim);
  return { sim, view, audio };
}
