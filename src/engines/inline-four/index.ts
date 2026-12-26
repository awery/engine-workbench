import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const inlineFour: EngineDefinition = {
  id: 'inline-four-car',
  name: 'Turbocharged inline four',
  category: 'automotive',
  fuel: 'petrol',
  summary:
    'The engine of most cars today: two litres in four cylinders, a turbocharger to make it pull like a much larger one, fuel sprayed straight into the cylinders and a camshaft that shifts its own timing. A clutch joins it to a dynamometer that can also play the part of the car.',
  specs: [
    { label: 'Layout', value: '4 cylinders in line, 16 valves, liquid-cooled' },
    { label: 'Displacement', value: '2.0 L (122 cu in)' },
    { label: 'Bore × stroke', value: '84 × 90 mm' },
    { label: 'Compression ratio', value: '9.6 : 1' },
    { label: 'Rated power', value: '179 kW (240 hp) at 6000 rpm' },
    { label: 'Peak torque', value: '395 N·m (290 lb·ft) at 3500 rpm, over 375 from 2500 to 4000' },
    { label: 'Firing order', value: '1-3-4-2, one every 180°' },
    { label: 'Valve gear', value: 'Two overhead camshafts, chain driven; phaser on the intake camshaft (50°)' },
    { label: 'Charging', value: 'Exhaust turbocharger with wastegate and diverter valve, air-to-air intercooler; 1.2 bar of boost' },
    { label: 'Fuel system', value: 'Direct injection, 45 to 220 bar from a cam-driven pump' },
    { label: 'Ignition', value: 'One coil per cylinder, knock sensing; limiter at 6500 rpm' },
    { label: 'Load', value: 'Single-plate clutch, then a dynamometer: brake to 400 N·m, speed hold, or a car in six gears' },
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
  create: async (ctx) => (await import('./create')).createInlineFour(ctx),
};
