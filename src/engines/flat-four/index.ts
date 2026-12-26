import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const flatFour: EngineDefinition = {
  id: 'flat-four',
  name: 'Flat-four aircraft engine',
  category: 'aircraft-piston',
  fuel: 'avgas',
  summary:
    'Air-cooled, horizontally opposed four-cylinder with a carburettor, twin magnetos and a constant-speed propeller, in the pattern of the engines that power most light aircraft.',
  specs: [
    { label: 'Layout', value: '4 cylinders, horizontally opposed, air-cooled' },
    { label: 'Displacement', value: '5.9 L (361 cu in)' },
    { label: 'Bore × stroke', value: '130.2 × 111.1 mm' },
    { label: 'Compression ratio', value: '8.5 : 1' },
    { label: 'Rated power', value: '134 kW (180 hp) at 2700 rpm' },
    { label: 'Valve gear', value: 'Pushrod overhead valves, 2 per cylinder' },
    { label: 'Fuel system', value: 'Updraught float carburettor, avgas' },
    { label: 'Ignition', value: 'Two magnetos, two plugs per cylinder' },
    { label: 'Lubrication', value: 'Wet sump, 7.5 L' },
    { label: 'Propeller', value: 'Two blades, 1.93 m, constant speed, direct drive' },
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
  create: async (ctx) => (await import('./create')).createFlatFour(ctx),
};
