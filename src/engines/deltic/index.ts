import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const deltic: EngineDefinition = {
  id: 'napier-deltic',
  name: 'Napier Deltic',
  category: 'rail',
  fuel: 'diesel',
  summary:
    'Eighteen cylinders in a triangle, thirty-six pistons and three crankshafts, one of which has to turn the other way for the geometry to work out. Two of these light two-stroke diesels made the Class 55 the strongest diesel locomotive of its day, a hundred miles an hour on the East Coast main line with a drone that could be heard from the next village.',
  specs: [
    { label: 'Layout', value: '18 cylinders, 36 opposed pistons, 3 crankshafts, in a triangle standing on its point' },
    { label: 'Working cycle', value: 'Two-stroke diesel, uniflow scavenged; ports only, no valves and no cylinder heads' },
    { label: 'Displacement', value: '88.3 L (5384 cu in)' },
    { label: 'Bore × stroke', value: '130.2 mm × 2 pistons of 184.15 mm' },
    { label: 'Compression ratio', value: '17.5 : 1' },
    { label: 'Rated power', value: '1230 kW (1650 hp) at 1500 rpm' },
    { label: 'Speed', value: 'Idle 600 rpm, any speed up to 1500 rpm; overspeed trip at 1725 rpm' },
    { label: 'Firing order', value: 'C1-A6-B1-C5-A1-B5-C3-A5-B3-C4-A3-B4-C2-A4-B2-C6-A2-B6, one every 20°' },
    { label: 'Port timing', value: 'Exhaust pistons 20° ahead of the inlet pistons' },
    { label: 'Scavenge air', value: 'Double-sided centrifugal blower, geared 5.72 : 1, about 0.26 bar at full speed' },
    { label: 'Fuel system', value: 'A cam-driven pump and one injector for each cylinder, hydraulic governor' },
    { label: 'Load', value: 'Main generator, feeding a load bank or the motors of a Class 55 with its train' },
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
  create: async (ctx) => (await import('./create')).createDeltic(ctx),
};
