import type { BenchContext, EngineInstance } from '../../core/types';
import { TurbofanAudio } from './audio';
import { TurbofanSim } from './sim';
import { TurbofanView } from './view';

/** Builds the turbofan. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createTurbofan(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new TurbofanSim();
  const view = await TurbofanView.create(ctx, sim);
  const audio = new TurbofanAudio(ctx.audio, sim);
  return { sim, view, audio };
}
