import type { BenchContext, EngineInstance } from '../../core/types';
import { V8Audio } from './audio';
import { V8Sim } from './sim';
import { V8View } from './view';

/** Builds the V8. Loaded on demand, so the 3D model is not part of the first page load. */
export async function createV8(ctx: BenchContext): Promise<EngineInstance> {
  const sim = new V8Sim();
  const view = await V8View.create(ctx, sim);
  const audio = new V8Audio(ctx.audio, sim);
  return { sim, view, audio };
}
