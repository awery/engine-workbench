import type { EngineDefinition } from '../core/types';
import { flatFour } from './flat-four';
import { locomotive } from './locomotive';
import { marine } from './marine';
import { radial } from './radial';
import { turbofan } from './turbofan';
import { turbojet } from './turbojet';
import { turboprop } from './turboprop';
import { v8 } from './v8';

/**
 * Every engine the workbench knows about.
 *
 * To add one, write a folder like `flat-four/`, `v8/`, `locomotive/` or `turbojet/` that
 * exports an `EngineDefinition` (see `core/types.ts` and the README) and list
 * it here; `shared/` has the helpers the existing engines build on.
 * Entries marked `planned` show what the bench is designed to take next; they
 * appear in the engine picker but cannot be loaded yet. The picker groups the
 * engines by category, in the order the categories first appear here, and
 * shows the available ones first within each.
 */
const planned = (id: string, name: string, category: EngineDefinition['category'], summary: string, specs: [string, string][]): EngineDefinition => ({
  id,
  name,
  category,
  summary,
  specs: specs.map(([label, value]) => ({ label, value })),
  status: 'planned',
});

export const ENGINES: EngineDefinition[] = [
  flatFour,
  radial,
  v8,
  planned('inline-four-car', 'Inline-four car engine', 'automotive', 'Water-cooled, fuel-injected, twin overhead camshafts, with a clutch and a dynamometer brake as the load.', [
    ['Layout', '4 cylinders in line, 16 valves, liquid-cooled'],
    ['To explore', 'Injection and ignition maps, variable valve timing, cooling circuit, turbocharger'],
  ]),
  locomotive,
  turbojet,
  turbofan,
  turboprop,
  marine,
  planned('liquid-rocket', 'Liquid-propellant rocket engine', 'rocket', 'Turbopumps force fuel and oxidiser into a chamber at hundreds of bar; the nozzle turns heat into exhaust velocity.', [
    ['Layout', 'Gas-generator cycle, regeneratively cooled chamber and nozzle'],
    ['To explore', 'Start and shutdown sequence, mixture ratio, throttling, nozzle expansion at altitude'],
  ]),
];

export function findEngine(id: string): EngineDefinition | undefined {
  return ENGINES.find((e) => e.id === id);
}
