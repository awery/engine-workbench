import type { BenchContext, EngineInstance } from '../../core/types';
import { OlympusAudio } from './audio';
import { OlympusSim } from './sim';
import { OlympusView } from './view';

/** Builds the Olympus. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createOlympus(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new OlympusSim();
  const view = await OlympusView.create(ctx, sim);
  const audio = new OlympusAudio(ctx.audio, sim);
  return { sim, view, audio };
}
