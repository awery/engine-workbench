import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const radial: EngineDefinition = {
  id: 'radial-nine',
  name: 'Nine-cylinder radial',
  category: 'aircraft-piston',
  fuel: 'avgas',
  summary:
    'Air-cooled, nine cylinders in a star round a single crank throw, with a master rod, a gear-driven supercharger and a counterweight propeller, in the pattern of the 450 hp radials of bush planes and trainers.',
  specs: [
    { label: 'Layout', value: '9 cylinders, single row, air-cooled' },
    { label: 'Displacement', value: '16.2 L (985 cu in)' },
    { label: 'Bore × stroke', value: '131.8 × 131.8 mm' },
    { label: 'Compression ratio', value: '6.0 : 1' },
    { label: 'Take-off power', value: '336 kW (450 hp) at 2300 rpm, 36.5 inHg' },
    { label: 'Connecting rods', value: 'Master rod on cylinder 1, eight link rods' },
    { label: 'Valve gear', value: 'Cam ring at one-eighth crank speed, push rods, 2 valves per cylinder' },
    { label: 'Induction', value: 'Carburettor with automatic mixture control, centrifugal blower geared 10 : 1' },
    { label: 'Ignition', value: 'Two magnetos, two plugs per cylinder, booster coil for starting' },
    { label: 'Propeller', value: 'Two blades, 2.59 m, counterweight constant speed, direct drive' },
  ],
  status: 'available',
  controlGroups,
  controls,
  gaugeGroups,
  gauges,
  annunciators,
  faults,
  checklists,
  quick: { start: 'start', stop: 'shutdown', running: (sim) => sim.outputs.running > 0.5 },
  create: async (ctx) => (await import('./create')).createRadial(ctx),
};
