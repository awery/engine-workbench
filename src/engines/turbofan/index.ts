import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const turbofan: EngineDefinition = {
  id: 'turbofan',
  name: 'Two-spool turbofan',
  category: 'gas-turbine',
  fuel: 'kerosene',
  summary: 'A core engine driving a large fan through a second shaft: most of the thrust comes from air that never burns. In the pattern of the airliner engines of the 1980s.',
  specs: [
    { label: 'Layout', value: 'Two spools: fan, 3-stage booster and 4-stage turbine on one; 9-stage compressor and 1-stage turbine on the other' },
    { label: 'Thrust', value: '108 kN (24,300 lbf) at sea level, static; flat-rated to 30 °C' },
    { label: 'Bypass ratio', value: '5.3 : 1 at take-off: 285 kg/s round the core, 54 kg/s through it' },
    { label: 'Pressure ratio', value: '27 : 1 overall (fan root and booster 2.4, core compressor 11.3)' },
    { label: 'Spool speeds', value: 'Fan 5,200 rpm, core 14,460 rpm at 100 %; idle 60 % core speed' },
    { label: 'Turbine entry temperature', value: '1,250 °C at take-off; EGT limit 950 °C' },
    { label: 'Fuel', value: 'Kerosene, 20 nozzles; 4,100 kg/h at take-off, 300 kg/h at idle' },
    { label: 'Control', value: 'Full-authority electronic control, variable stators and bleed valves' },
    { label: 'Starting', value: 'Air turbine starter on cart or APU air, two igniters' },
    { label: 'Thrust reverser', value: 'Translating sleeve, cascades and 11 blocker doors' },
    { label: 'Size', value: 'Fan 1.57 m across; 3.4 m from intake lip to exhaust plug' },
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
  create: async (ctx) => (await import('./create')).createTurbofan(ctx),
};
