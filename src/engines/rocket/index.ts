import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const rocket: EngineDefinition = {
  id: 'liquid-rocket',
  name: 'Liquid-propellant rocket engine',
  category: 'rocket',
  fuel: 'kerosene-oxygen',
  summary: 'Kerosene and liquid oxygen, pumped into the chamber at a hundred bar by a turbopump that a small gas generator drives; fired downwards on a vertical test stand.',
  specs: [
    { label: 'Cycle', value: 'Gas generator: one turbopump, its turbine driven by a fuel-rich burner whose gas is dumped overboard' },
    { label: 'Thrust', value: '850 kN at sea level, 940 kN in vacuum' },
    { label: 'Specific impulse', value: '281 s at sea level, 311 s in vacuum; 327 s with the vacuum extension' },
    { label: 'Chamber pressure', value: '97 bar, throttleable from 40 % to 100 %' },
    { label: 'Propellants', value: 'Liquid oxygen and rocket kerosene, 2.4 : 1 by mass, 300 kg/s' },
    { label: 'Turbopump', value: '30,000 rev/min, 5.6 MW; oxygen pump 127 bar, fuel pump 139 bar' },
    { label: 'Gas generator', value: '8 kg/s at a mixture ratio of 0.34, about 715 °C' },
    { label: 'Nozzle', value: 'Area ratio 16, throat 263 mm, exit 1.05 m across; 45 with the vacuum extension' },
    { label: 'Cooling', value: 'The main kerosene flow, up through channels in the copper wall of the bell and the chamber' },
    { label: 'Starting', value: 'Helium spin start, igniter fluid that lights on contact with oxygen' },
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
  create: async (ctx) => (await import('./create')).createRocket(ctx),
};
