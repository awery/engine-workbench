import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const steam: EngineDefinition = {
  id: 'steam-locomotive',
  name: 'Flying Scotsman',
  category: 'rail',
  fuel: 'coal',
  summary:
    'Gresley’s three-cylinder express engine of the LNER, class A3: a coal fire, 7,700 litres of boiling water and a superheater, on wheels as tall as a door. It draws its own fire with its own exhaust, so the harder it works the more steam it makes.',
  specs: [
    { label: 'Layout', value: '4-6-2, three cylinders, cranks at 120°, all driving the middle coupled axle' },
    { label: 'Cylinders', value: '483 × 660 mm (19 × 26 in), double-acting, simple expansion' },
    { label: 'Driving wheels', value: '2.03 m (6 ft 8 in)' },
    { label: 'Boiler pressure', value: '15.2 bar (220 psi)' },
    { label: 'Tractive effort', value: '146 kN (32,910 lbf) at 85 % of boiler pressure' },
    { label: 'Fire grate', value: '3.83 m² (41.25 sq ft), fired by hand' },
    { label: 'Heating surface', value: '254 m² of tubes and firebox, 70 m² of superheater in 43 flues' },
    { label: 'Valve gear', value: 'Walschaerts outside; the inside valve by Gresley’s two levers; piston valves' },
    { label: 'Exhaust', value: 'Double Kylchap blast pipe and chimney, as fitted in 1958' },
    { label: 'Weight', value: '97.8 t (96¼ long tons) without the tender, 67 t on the coupled wheels' },
    { label: 'Speed', value: '161 km/h (100 mph) on 30 November 1934' },
    { label: 'Load', value: 'A stationary testing plant: rollers under the driving wheels, a brake on each, a weighed drawbar' },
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
  create: async (ctx) => (await import('./create')).createSteam(ctx),
};
