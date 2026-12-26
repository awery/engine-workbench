import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const v8: EngineDefinition = {
  id: 'v8-crossplane',
  name: 'Cross-plane V8',
  category: 'automotive',
  fuel: 'petrol',
  summary:
    'Two banks of four on a crankshaft with its pins at right angles, on a test bed with a dynamometer: fuel injection run by a control unit, liquid cooling, and the uneven exhaust beat that gives the engine its sound.',
  specs: [
    { label: 'Layout', value: '8 cylinders in a 90° V, liquid-cooled' },
    { label: 'Displacement', value: '6.2 L (376 cu in)' },
    { label: 'Bore × stroke', value: '103.25 × 92 mm' },
    { label: 'Compression ratio', value: '10.7 : 1' },
    { label: 'Rated power', value: '320 kW (430 hp) at 5900 rpm' },
    { label: 'Peak torque', value: '590 N·m (435 lb·ft) at 4000 to 4600 rpm' },
    { label: 'Firing order', value: '1-8-7-2-6-5-4-3; each bank fires at 180, 270, 180 and 90°' },
    { label: 'Valve gear', value: 'One camshaft in the block, chain driven; push rods, 2 valves per cylinder' },
    { label: 'Fuel system', value: 'Port injection at 4 bar, closed-loop on two oxygen sensors' },
    { label: 'Ignition', value: 'One coil per cylinder, knock sensing; limiter at 6600 rpm' },
    { label: 'Lubrication', value: 'Wet sump, 5.7 L' },
    { label: 'Load', value: 'Dynamometer: brake to 700 N·m, or speed hold' },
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
  create: async (ctx) => (await import('./create')).createV8(ctx),
};
