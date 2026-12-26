import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const liberty: EngineDefinition = {
  id: 'triple-expansion',
  name: 'Liberty Ship Triple-Expansion',
  category: 'marine',
  fuel: 'fuel-oil',
  summary:
    'The 2,500 horsepower steam engine of the Liberty ships, over 2,700 of which were built in the Second World War. The same steam works three times, in three cylinders each wider than the last, and ends in a condenser as water for the boilers. Everything is done by hand.',
  specs: [
    { label: 'Type', value: 'Vertical triple-expansion, three double-acting cylinders, three cranks at 120°' },
    { label: 'Cylinders', value: '622, 940 and 1,778 mm bore × 1,219 mm stroke (24½, 37 and 70 × 48 in)' },
    { label: 'Power', value: '1,864 kW (2,500 hp) at the pistons at 76 rpm' },
    { label: 'Steam', value: '15.2 bar (220 psi), up to 232 °C (450 °F), from two oil-fired water-tube boilers' },
    { label: 'Condenser', value: '26 inches of vacuum; air pump driven by beams from the LP crosshead' },
    { label: 'Valves', value: 'HP: piston valve; MP and LP: balanced slide valves; Stephenson link gear, reversed by a small steam engine' },
    { label: 'Weight', value: '137 t (135 long tons)' },
    { label: 'Fuel oil', value: 'About 170 barrels a day at 11 knots' },
    { label: 'Propeller', value: 'Four blades, 5.64 m (18 ft 6 in), straight on the shaft' },
    { label: 'Ship', value: 'EC2-S-C1: 134.6 m (441 ft 6 in), 14,470 t loaded; the first, Patrick Henry, was launched on 27 September 1941' },
    { label: 'Load', value: 'The ship itself, simulated: propeller, hull, sea' },
  ],
  status: 'available',
  controlGroups,
  controls,
  gaugeGroups,
  gauges,
  annunciators,
  faults,
  checklists,
  quick: { start: 'start', stop: 'stop', running: (sim) => sim.outputs.running > 0.5 },
  create: async (ctx) => (await import('./create')).createLiberty(ctx),
};
