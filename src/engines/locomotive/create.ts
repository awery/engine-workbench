import type { BenchContext, EngineInstance } from '../../core/types';
import { LocomotiveAudio } from './audio';
import { LocomotiveSim } from './sim';
import { LocomotiveView } from './view';

/** Builds the locomotive diesel. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createLocomotive(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new LocomotiveSim();
  const view = await LocomotiveView.create(ctx, sim);
  const audio = new LocomotiveAudio(ctx.audio, sim);
  return { sim, view, audio };
}
