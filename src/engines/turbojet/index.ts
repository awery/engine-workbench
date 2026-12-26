import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const turbojet: EngineDefinition = {
  id: 'turbojet',
  name: 'Single-spool turbojet',
  category: 'gas-turbine',
  fuel: 'kerosene',
  summary: 'Compressor, combustion chamber, turbine and nozzle on one shaft: continuous combustion instead of strokes. In the pattern of the small jet engines of the late 1950s.',
  specs: [
    { label: 'Layout', value: 'One shaft: 8-stage axial compressor, annular combustion chamber, single-stage turbine' },
    { label: 'Thrust', value: '15.3 kN (3440 lbf) at sea level, static' },
    { label: 'Air flow', value: '24 kg/s at 100 % rpm' },
    { label: 'Pressure ratio', value: '5.5 : 1' },
    { label: 'Shaft speed', value: '13,800 rpm at 100 %; idle 40 %' },
    { label: 'Turbine entry temperature', value: '880 °C at full power' },
    { label: 'Fuel', value: 'Kerosene, 12 burners; 1600 kg/h at full power' },
    { label: 'Fuel control', value: 'Hydromechanical: governor with acceleration control' },
    { label: 'Starting', value: 'Electric starter-generator, two high-energy igniters' },
    { label: 'Size', value: '2.0 m long, 0.55 m across' },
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
  create: async (ctx) => (await import('./create')).createTurbojet(ctx),
};
