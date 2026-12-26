import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const turboprop: EngineDefinition = {
  id: 'turboprop',
  name: 'Free-turbine turboprop',
  category: 'gas-turbine',
  fuel: 'kerosene',
  summary:
    'A gas generator whose exhaust drives a separate power turbine, a reduction gearbox and a propeller. In the pattern of the small reverse-flow turboprops of commuter and utility aircraft.',
  specs: [
    { label: 'Layout', value: 'Reverse-flow gas generator: 3 axial stages and a centrifugal stage, annular reverse-flow combustion chamber, single-stage compressor turbine; separate single-stage power turbine' },
    { label: 'Power', value: '750 kW (1000 shp) at 2000 propeller rpm, sea level, static' },
    { label: 'Air flow', value: '3.6 kg/s at 100 % Ng' },
    { label: 'Pressure ratio', value: '8 : 1' },
    { label: 'Shaft speeds', value: 'Gas generator 37,500 rev/min at 100 %; power turbine 30,000 rev/min' },
    { label: 'Reduction gearbox', value: '15 : 1 in two planetary stages; torque limit 3600 N·m at the propeller' },
    { label: 'Propeller', value: '4 blades, 2.5 m across; constant speed, full feathering and reversing' },
    { label: 'Limits', value: 'ITT 805 °C running, 1000 °C for a few seconds while starting; Ng 102 %' },
    { label: 'Fuel', value: 'Kerosene, 14 nozzles; about 270 kg/h at full power' },
    { label: 'Starting', value: '24 V starter-generator, two igniter plugs' },
    { label: 'Size', value: '1.8 m long to the propeller flange, 0.5 m across the casing; propeller 2.5 m' },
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
  create: async (ctx) => (await import('./create')).createTurboprop(ctx),
};
