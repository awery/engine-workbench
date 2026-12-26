import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const locomotive: EngineDefinition = {
  id: 'locomotive-diesel',
  name: 'Locomotive diesel',
  category: 'rail',
  fuel: 'diesel',
  summary:
    'A heavy medium-speed diesel that never touches the wheels: it turns an alternator, and electric motors on the axles do the pulling. The driver picks one of eight power notches; a governor holds the speed that goes with it and a load regulator gives the engine as much work as it can carry.',
  specs: [
    { label: 'Layout', value: '12 cylinders in a 45° V, four-stroke, water-cooled' },
    { label: 'Displacement', value: '132 L (8050 cu in), 11 L per cylinder' },
    { label: 'Bore × stroke', value: '229 × 267 mm' },
    { label: 'Compression ratio', value: '13.5 : 1' },
    { label: 'Rated power', value: '2400 kW (3220 hp) at 1050 rpm' },
    { label: 'Speed', value: 'Idle 450 rpm; eight notches up to 1050 rpm; overspeed trip at 1155 rpm' },
    { label: 'Firing order', value: 'A1-B5-A5-B3-A3-B6-A6-B2-A2-B4-A4-B1, at 45 and 75° by turns' },
    { label: 'Valve gear', value: 'One camshaft for each bank, gear driven; push rods, 4 valves per cylinder' },
    { label: 'Fuel system', value: 'A cam-driven injection pump for each cylinder, direct injection, hydraulic governor' },
    { label: 'Charge air', value: 'One exhaust turbocharger, 2.3 bar boost, intercooled' },
    { label: 'Lubrication', value: 'Wet sump, 1000 L, electric pre-lubrication pump' },
    { label: 'Load', value: 'Traction alternator feeding a bank of resistors' },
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
  create: async (ctx) => (await import('./create')).createLocomotive(ctx),
};
