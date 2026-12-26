import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const wankel: EngineDefinition = {
  id: 'wankel-rotary',
  name: 'Two-rotor Wankel',
  category: 'automotive',
  fuel: 'petrol',
  summary:
    'An engine without pistons or valves, in the pattern of the one in Mazda’s RX-7. Two three-sided rotors roll round inside housings shaped like a fat figure of eight, each doing the work of three pistons, and the shaft turns three times for every turn of a rotor. Small, light and as smooth as an electric motor, but thirsty, hard on its seals, and easily flooded.',
  specs: [
    { label: 'Layout', value: 'Two rotors on an eccentric shaft, side intake ports, peripheral exhaust ports, liquid-cooled' },
    { label: 'Displacement', value: '2 × 654 cc: 1.3 L (80 cu in) as the maker counts it' },
    { label: 'Rotor', value: 'Radius 105 mm, eccentricity 15 mm, width 80 mm' },
    { label: 'Compression ratio', value: '9.0 : 1' },
    { label: 'Rated power', value: '149 kW (200 hp) at 6500 rpm' },
    { label: 'Peak torque', value: '277 N·m (204 lb·ft) at 4000 rpm' },
    { label: 'Power strokes', value: 'Two for every turn of the shaft, one from each rotor' },
    { label: 'Gearing', value: '34 fixed teeth, 51 in the rotor: the rotor turns at a third of the shaft’s speed' },
    { label: 'Charging', value: 'Exhaust turbocharger with wastegate, air-to-air intercooler; 0.6 bar of boost' },
    { label: 'Ignition', value: 'Two plugs for each rotor, leading and trailing, with a coil each; limiter at 7400 rpm' },
    { label: 'Lubrication', value: '4.6 L of oil, which also cools the rotors; some of it is burned to lubricate the seals' },
    { label: 'Load', value: 'Dynamometer: brake to 300 N·m, or speed hold' },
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
  create: async (ctx) => (await import('./create')).createWankel(ctx),
};
