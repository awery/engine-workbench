import type { BenchContext, EngineInstance } from '../../core/types';
import { SteamAudio } from './audio';
import { SteamSim } from './sim';
import { SteamView } from './view';

/** Builds the steam locomotive. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createSteam(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new SteamSim();
  const view = await SteamView.create(ctx, sim);
  const audio = new SteamAudio(ctx.audio, sim);
  return { sim, view, audio };
}
