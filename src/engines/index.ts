import type { EngineDefinition } from '../core/types';
import { deltic } from './deltic';
import { flatFour } from './flat-four';
import { inlineFour } from './inline-four';
import { liberty } from './liberty';
import { locomotive } from './locomotive';
import { marine } from './marine';
import { olympus } from './olympus';
import { radial } from './radial';
import { rocket } from './rocket';
import { steam } from './steam';
import { tgv } from './tgv';
import { turbofan } from './turbofan';
import { turbojet } from './turbojet';
import { turboprop } from './turboprop';
import { v8 } from './v8';
import { wankel } from './wankel';

/**
 * Every engine the workbench knows about.
 *
 * To add one, write a folder like `flat-four/`, `v8/`, `locomotive/` or `turbojet/` that
 * exports an `EngineDefinition` (see `core/types.ts` and the README) and list
 * it here; `shared/` has the helpers the existing engines build on.
 * An entry made with `planned(...)` shows what the bench is designed to take
 * next: it appears in the engine picker but cannot be loaded yet. The picker groups the
 * engines by category, in the order the categories first appear here, and
 * shows the available ones first within each.
 */
const planned = (id: string, name: string, category: EngineDefinition['category'], fuel: EngineDefinition['fuel'], summary: string, specs: [string, string][]): EngineDefinition => ({
  id,
  name,
  category,
  fuel,
  summary,
  specs: specs.map(([label, value]) => ({ label, value })),
  status: 'planned',
});

export const ENGINES: EngineDefinition[] = [
  flatFour,
  radial,
  v8,
  inlineFour,
  wankel,
  locomotive,
  deltic,
  steam,
  tgv,
  turbojet,
  turbofan,
  turboprop,
  olympus,
  marine,
  liberty,
  rocket,
];

export function findEngine(id: string): EngineDefinition | undefined {
  return ENGINES.find((e) => e.id === id);
}
