import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const marine: EngineDefinition = {
  id: 'marine-two-stroke',
  name: 'Low-speed marine diesel',
  category: 'marine',
  fuel: 'fuel-oil',
  summary:
    'A two-stroke crosshead diesel as tall as a three-storey house, bolted straight to the propeller of a cargo ship: no gearbox and no clutch. It turns twice a second at most, is started with compressed air, and to go astern it is stopped and started backwards.',
  specs: [
    { label: 'Layout', value: '6 cylinders in line, two-stroke, crosshead, uniflow scavenged' },
    { label: 'Bore × stroke', value: '500 × 2000 mm' },
    { label: 'Displacement', value: '2356 L (143,800 cu in), 393 L per cylinder' },
    { label: 'Compression ratio', value: '20 : 1' },
    { label: 'Rated power', value: '9480 kW (12,700 hp) at 127 rpm' },
    { label: 'Mean effective pressure', value: '19 bar' },
    { label: 'Speed', value: 'Dead slow 32 rpm; sea speed 127 rpm; overspeed shut-down at 139 rpm; reversible' },
    { label: 'Firing order', value: '1-5-3-4-2-6, every 60°' },
    { label: 'Exhaust valves', value: 'One in each cylinder cover, opened by oil pressure and closed by an air spring' },
    { label: 'Fuel system', value: 'A cam-driven pump for each cylinder, two fuel valves in each cover' },
    { label: 'Scavenge air', value: 'One exhaust turbocharger, 2.5 bar; two electric auxiliary blowers for starting and low load' },
    { label: 'Starting', value: 'Compressed air at 30 bar let into the cylinders' },
    { label: 'Load', value: 'A fixed four-bladed propeller, 5.6 m across, direct on the shaft of a 45,000 tonne ship' },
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
  create: async (ctx) => (await import('./create')).createMarine(ctx),
};
